using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace kok {
    internal sealed class VideoClipCache {
        const long MaxBytes = 512L * 1024 * 1024;
        const int MaxClips = 256;
        static readonly object gate = new object();
        static readonly Regex clipName = new Regex(@"\A[a-f0-9]{64}-[a-f0-9]{64}\.mp4\z");
        readonly string folder;

        internal VideoClipCache(string dataDir) { folder = Path.Combine(dataDir, "video-render-cache"); }

        static bool Regular(FileInfo file) { return file.Exists && (file.Attributes & FileAttributes.ReparsePoint) == 0; }
        static void Remove(string path) {
            try { File.Delete(path); }
            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) { RuntimeLog.Write("video-cache-cleanup", error); }
        }
        bool UsableFolder() {
            var directory = Directory.CreateDirectory(folder);
            return (directory.Attributes & FileAttributes.ReparsePoint) == 0;
        }

        internal bool TryReuse(string key, string destination) {
            lock (gate) {
                try {
                    if (!Directory.Exists(folder) || !UsableFolder()) return false;
                    foreach (var file in new DirectoryInfo(folder).EnumerateFiles(key + "-*.mp4")) {
                        if (!clipName.IsMatch(file.Name) || !Regular(file) || file.Length < 44 || file.Length > MaxBytes) continue;
                        File.Copy(file.FullName, destination);
                        if (DownloadTools.HashFile(destination) == file.Name.Substring(65, 64)) {
                            try { File.SetLastWriteTimeUtc(file.FullName, DateTime.UtcNow); }
                            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) { RuntimeLog.Write("video-cache-touch", error); }
                            return true;
                        }
                        Remove(destination);
                        Remove(file.FullName);
                    }
                } catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) {
                    Remove(destination);
                    RuntimeLog.Write("video-cache-read", error);
                }
                return false;
            }
        }

        internal void Store(string key, string segment) {
            lock (gate) {
                string temporary = null;
                try {
                    var info = new FileInfo(segment);
                    if (info.Length > MaxBytes || !UsableFolder()) return;
                    string file = Path.Combine(folder, key + "-" + DownloadTools.HashFile(segment) + ".mp4");
                    if (File.Exists(file)) return;
                    temporary = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
                    File.Copy(segment, temporary);
                    File.Move(temporary, file);
                    long bytes = 0;
                    int count = 0;
                    var cached = new DirectoryInfo(folder).EnumerateFiles("*.mp4")
                        .Where(row => clipName.IsMatch(row.Name) && Regular(row)).OrderByDescending(row => row.LastWriteTimeUtc);
                    foreach (var row in cached) {
                        bytes += row.Length;
                        if (++count > MaxClips || bytes > MaxBytes) row.Delete();
                    }
                } catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) {
                    RuntimeLog.Write("video-cache-write", error);
                } finally {
                    if (temporary != null) Remove(temporary);
                }
            }
        }
    }
}
