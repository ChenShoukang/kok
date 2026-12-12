using System;
using System.IO;
using System.Linq;
using System.Threading;

namespace kok {
    // One video frame at a requested timestamp, extracted by the optional, checksum-pinned FFmpeg
    // component. FFmpeg is not shipped in the ZIP; when it is unavailable the tool reports a clear
    // install path instead of guessing. The frame is decoded and re-encoded before use.
    internal static class VideoFrame {
        internal const int MaxSeconds = 86400;
        internal static readonly string[] VideoExtensions = { ".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi", ".wmv", ".ts", ".mpg", ".mpeg", ".flv" };
        internal static Func<string> FfmpegOverride;
        internal static Func<string,double,CancellationToken,byte[]> ExtractOverride;

        internal static bool IsVideo(Entry entry) {
            if (entry == null) return false;
            if (entry.kind == "video") return true;
            string ext = (entry.ext ?? "").Trim().ToLowerInvariant();
            if (ext.Length > 0 && ext[0] != '.') ext = "." + ext;
            return VideoExtensions.Contains(ext);
        }

        internal static string ResolveFfmpeg(Library library) {
            if (FfmpegOverride != null) return FfmpegOverride();
            try {
                var tools = new DownloadTools(library.DataDir, AppDomain.CurrentDomain.BaseDirectory);
                return tools.Ffmpeg;
            } catch { return null; }
        }

        internal static byte[] Extract(string path, double seconds, string ffmpeg, CancellationToken token) {
            token.ThrowIfCancellationRequested();
            if (ExtractOverride != null) return ExtractOverride(path, seconds, token);
            if (String.IsNullOrEmpty(ffmpeg) || !File.Exists(ffmpeg)) throw new InvalidDataException("Video frames need the optional FFmpeg media component; install it first.");
            string encoded = VideoExecutor.Run<string>("frame", new { source = path, seconds, encoder = ffmpeg }, token).GetAwaiter().GetResult();
            return Convert.FromBase64String(encoded);
        }
    }
}
