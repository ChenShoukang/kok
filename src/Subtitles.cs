using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Collections.Generic;

namespace kok {
    public class Cue { public double start,end; public string text; }
    public class SubtitleTrack { public string name; public bool generated; public List<Cue> cues=new List<Cue>(); }
    public static class Subtitles {
        static readonly string[] extensions={".srt",".vtt",".ass",".ssa",".sub",".sbv",".lrc",".ttml",".dfxp",".smi"};
        public static List<SubtitleTrack> Discover(string video) {
            string stem=Path.GetFileNameWithoutExtension(video);
            var tracks=new List<SubtitleTrack>();
            foreach(string file in Directory.GetFiles(Path.GetDirectoryName(video)).Where(p=>extensions.Contains(Path.GetExtension(p).ToLowerInvariant())&&(Path.GetFileNameWithoutExtension(p).Equals(stem,StringComparison.OrdinalIgnoreCase)||Path.GetFileNameWithoutExtension(p).StartsWith(stem+".",StringComparison.OrdinalIgnoreCase))).OrderBy(p=>p).Take(20)) {
                try { var track=Read(file);if(track.cues.Count>0)tracks.Add(track); } catch { }
            }
            return tracks;
        }
        public static double Timestamp(string value) {
            return VideoExecutor.Value<double>("parseTime", new { text = value });
        }
        public static SubtitleTrack Read(string path) {
            if (new FileInfo(path).Length > 8 * 1024 * 1024) throw new InvalidDataException("字幕超过 8 MB。");
            return ParseText(Library.ReadText(path), Path.GetExtension(path).ToLowerInvariant(), Path.GetFileName(path));
        }
        public static SubtitleTrack ParseText(string text, string ext, string name = "") {
            // Preserve the Windows host's legacy HTML entity vocabulary for SAMI text.
            var entities = ext == ".smi" ? Regex.Matches(text, @"&(?:#x[\da-f]+|#\d+|[a-z][\da-z]*);", RegexOptions.IgnoreCase)
                .Cast<Match>().Select(m => m.Value).Distinct().ToDictionary(value => value, System.Net.WebUtility.HtmlDecode) : null;
            return VideoExecutor.Value<SubtitleTrack>("parseSubtitles", new { text, ext, name, entities });
        }
    }
}
