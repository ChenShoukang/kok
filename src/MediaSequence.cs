using System;
using System.IO;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    public class StreamTrack {public string codec_type="";public int width,height;}
    public class StreamFormat {public string duration="";}
    public class StreamProbe {public List<StreamTrack> streams=new List<StreamTrack>();public StreamFormat format=new StreamFormat();}
    public class MediaEditClip {public string id,source;public Dictionary<string,object> edit=new Dictionary<string,object>();}
    internal sealed class VideoRenderStatistics {
        public List<int> encodedClips = new List<int>();
        public List<int> reusedClips = new List<int>();
    }
    public static class MediaSequence {
        public static Task<StreamProbe> Probe(string executable, string source, CancellationToken token) {
            return VideoExecutor.Run<StreamProbe>("probe", new { executable, source }, token);
        }
        public static async Task Export(string encoder, string probe, List<MediaEditClip> clips, string destination, string kind,
            CancellationToken token, Action<double> progress) {
            await Export(encoder, probe, clips, destination, kind, token, progress, null, null);
        }
        internal static Task<VideoRenderStatistics> Export(string encoder, string probe, List<MediaEditClip> clips, string destination,
            string kind, CancellationToken token, Action<double> progress, VideoTimeline timeline, string cache) {
            string file = Path.GetFullPath(destination), extension = Path.GetExtension(file).ToLowerInvariant();
            return VideoExecutor.InWorkDirectory(Path.GetDirectoryName(file), async work => {
                var result = await VideoExecutor.Run<VideoRenderStatistics>("render",
                    new { encoder, probe, clips, work, extension, kind, timeline = timeline?.Options, cache }, token, p => progress(p.percent));
                token.ThrowIfCancellationRequested();
                string output = Path.Combine(work, "output" + extension);
                if (File.Exists(file)) File.Replace(output, file, null); else File.Move(output, file);
                return result;
            });
        }
    }
}
