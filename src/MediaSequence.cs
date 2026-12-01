using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Globalization;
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
        const string LocalFormats="mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,flac,ogg,aac,asf,avi,mpegts,mpeg,mpegvideo,flv,aiff,ape,wv";
        static string N(double value){return value.ToString("0.######",CultureInfo.InvariantCulture);}
        public static async Task<StreamProbe> Probe(string executable,string source,CancellationToken token){
            if(String.IsNullOrEmpty(executable))throw new InvalidOperationException("请先配置本地媒体组件。");var text=new StringBuilder();int code=await DownloadTools.Run(executable,new[]{"-v","error","-protocol_whitelist","file,pipe","-format_whitelist",LocalFormats,"-i",source,"-show_entries","format=duration:stream=codec_type,width,height","-of","json"},line=>{if(text.Length<1024*1024)text.AppendLine(line);},line=>{},token);
            if(code!=0)throw new InvalidDataException("无法读取媒体信息。");return Library.Json.Deserialize<StreamProbe>(text.ToString());
        }
        static async Task<Dictionary<string,StreamProbe>> ProbeClips(string probe,List<MediaEditClip> clips,string kind,string extension,CancellationToken token){
            var details=new Dictionary<string,StreamProbe>(StringComparer.OrdinalIgnoreCase);
            foreach(var clip in clips){
                CreativeEdits.MediaArguments(clip.source,"check"+extension,kind,clip.edit);
                StreamProbe media;
                if(!details.TryGetValue(clip.source,out media))details[clip.source]=media=await Probe(probe,clip.source,token);
                if(kind=="video"&&!media.streams.Any(s=>s.codec_type=="video"))throw new InvalidDataException("素材没有视频轨道。");
                double start=CreativeEdits.Number(clip.edit,"start",0,0,86400),end=CreativeEdits.Number(clip.edit,"end",0,0,86400),sourceDuration;
                if(Double.TryParse(media.format.duration,NumberStyles.Float,CultureInfo.InvariantCulture,out sourceDuration)&&sourceDuration>0&&(start>=sourceDuration||end>sourceDuration+.25))
                    throw new InvalidDataException("片段范围超过原素材时长。");
            }
            return details;
        }
        static double ClipVolume(MediaEditClip clip){
            return clip.edit.ContainsKey("mute")&&Convert.ToBoolean(clip.edit["mute"])?0:CreativeEdits.Number(clip.edit,"volume",1,0,2);
        }
        static string AudioFilter(MediaEditClip clip,bool sourceAudio,int sampleRate,string layout,bool pad){
            double duration=VideoTimeline.ClipDuration(clip),speed=CreativeEdits.Number(clip.edit,"rate",1,.5,2);
            var filters=new List<string>{"atempo="+N(sourceAudio?speed:1),"volume="+N(ClipVolume(clip)),
                "aresample="+sampleRate,"aformat=channel_layouts="+layout,"asetpts=PTS-STARTPTS"};
            double fadeIn=CreativeEdits.Number(clip.edit,"fadeIn",0,0,5),fadeOut=CreativeEdits.Number(clip.edit,"fadeOut",0,0,5);
            if(fadeIn>0)filters.Add("afade=t=in:st=0:d="+N(Math.Min(duration/2,fadeIn)));
            if(fadeOut>0){double fade=Math.Min(duration/2,fadeOut);filters.Add("afade=t=out:st="+N(duration-fade)+":d="+N(fade));}
            if(pad)filters.Add("apad");
            return String.Join(",",filters);
        }
        static void WriteConcatList(string file,List<string> segments,List<MediaEditClip> durations){
            File.WriteAllLines(file,segments.Select((p,index)=>"file '"+Path.GetFileName(p)+"'"+(durations==null?"":"\nduration "+N(VideoTimeline.ClipDuration(durations[index])))),new UTF8Encoding(false));
        }
        internal static async Task ExtractTimelineAudio(string encoder,string probe,List<MediaEditClip> clips,string destination,CancellationToken token,Action<int,int> progress){
            var details=await ProbeClips(probe,clips,"video",".mp4",token);
            var audible=clips.Select(clip=>ClipVolume(clip)>0&&details[clip.source].streams.Any(s=>s.codec_type=="audio")).ToArray();
            if(!audible.Any(value=>value))throw new InvalidDataException("时间线没有可识别的音轨。");
            string root=Path.GetDirectoryName(destination),list=Path.Combine(root,"audio-segments.txt");
            var segments=new List<string>();
            try{
                for(int i=0;i<clips.Count;i++){
                    token.ThrowIfCancellationRequested();
                    var clip=clips[i];double duration=VideoTimeline.ClipDuration(clip);
                    var args=new List<string>{"-hide_banner","-nostdin","-v","error","-protocol_whitelist","file,pipe"};
                    if(audible[i]){
                        double start=CreativeEdits.Number(clip.edit,"start",0,0,86400),end=CreativeEdits.Number(clip.edit,"end",0,0,86400);
                        args.AddRange(new[]{"-format_whitelist",LocalFormats,"-ss",N(start),"-t",N(end-start),"-i",clip.source,
                            "-af",AudioFilter(clip,true,16000,"mono",true)});
                    }else args.AddRange(new[]{"-f","lavfi","-i","anullsrc=r=16000:cl=mono"});
                    string segment=Path.Combine(root,"audio-"+i.ToString(CultureInfo.InvariantCulture)+".wav");
                    segments.Add(segment);
                    args.AddRange(new[]{"-map","0:a:0","-vn","-ar","16000","-ac","1","-c:a","pcm_s16le","-t",N(duration),"-n",segment});
                    int code=await DownloadTools.Run(encoder,args,line=>{},line=>{},token,root);
                    if(code!=0||!File.Exists(segment)||new FileInfo(segment).Length<=44)throw new InvalidDataException("无法提取音轨，请检查本地媒体组件和文件格式。");
                    progress(i+1,clips.Count);
                }
                WriteConcatList(list,segments,clips);
                int finalCode=await DownloadTools.Run(encoder,new[]{"-hide_banner","-nostdin","-v","error","-protocol_whitelist","file,pipe",
                    "-f","concat","-safe","1","-i",list,"-c:a","copy","-n",destination},line=>{},line=>{},token,root);
                token.ThrowIfCancellationRequested();
                if(finalCode!=0||!File.Exists(destination)||new FileInfo(destination).Length<=44)throw new InvalidDataException("无法提取音轨，请检查本地媒体组件和文件格式。");
            }finally{
                foreach(string file in segments)if(File.Exists(file))File.Delete(file);
                if(File.Exists(list))File.Delete(list);
            }
        }
        public static async Task Export(string encoder,string probe,List<MediaEditClip> clips,string destination,string kind,CancellationToken token,Action<double> progress){
            await Export(encoder,probe,clips,destination,kind,token,progress,null,null);
        }
        internal static async Task<VideoRenderStatistics> Export(string encoder,string probe,List<MediaEditClip> clips,string destination,string kind,CancellationToken token,Action<double> progress,VideoTimeline timeline,VideoClipCache cache){
            if(clips==null||clips.Count<1||clips.Count>50)throw new InvalidDataException("每个项目支持 1 至 50 个片段。");
            if(clips.Count==1&&timeline==null){await CreativeEdits.ExportMedia(encoder,clips[0].source,destination,kind,clips[0].edit,token,progress);return null;}
            var versions=timeline==null?null:clips.Select(clip=>clip.source).Distinct(StringComparer.OrdinalIgnoreCase)
                .ToDictionary(source=>source,CreativeEdits.SourceSignature,StringComparer.OrdinalIgnoreCase);
            var statistics=timeline==null?null:new VideoRenderStatistics();
            string encoderVersion=cache==null?null:CreativeEdits.SourceSignature(encoder);
            var fingerprints=cache==null?null:await Task.Run(()=>versions.Keys.ToDictionary(path=>path,path=>{
                token.ThrowIfCancellationRequested();
                return DownloadTools.HashFile(path);
            },StringComparer.OrdinalIgnoreCase),token);
            var details=await ProbeClips(probe,clips,kind,Path.GetExtension(destination),token);
            var first=details[clips[0].source].streams.FirstOrDefault(s=>s.codec_type=="video");int width=first==null?1280:first.width,height=first==null?720:first.height;
            if((int)CreativeEdits.Number(clips[0].edit,"rotation",0,0,270)%180!=0){int swap=width;width=height;height=swap;}double scale=Math.Min(1,Math.Min((width>=height?1920.0:1080)/Math.Max(1,width),(width>=height?1080.0:1920)/Math.Max(1,height)));width=Math.Max(16,(int)(width*scale)/2*2);height=Math.Max(16,(int)(height*scale)/2*2);
            if(timeline?.Resolution=="1080p"){width=1920;height=1080;}
            if(timeline?.Proxy==true){width=Math.Max(16,width/4*2);height=Math.Max(16,height/4*2);}
            string preset=timeline?.Proxy==true?"ultrafast":"veryfast",quality=timeline?.Proxy==true?"28":"20";
            string root=Path.GetDirectoryName(destination),stamp="kok-sequence-"+Guid.NewGuid().ToString("N");var temporary=new List<string>();
            try{
                var segments=new List<string>();
                double offset=0;
                for(int index=0;index<clips.Count;index++){
                    token.ThrowIfCancellationRequested();
                    var clip=clips[index];double start=CreativeEdits.Number(clip.edit,"start",0,0,86400),end=CreativeEdits.Number(clip.edit,"end",0,0,86400),rate=CreativeEdits.Number(clip.edit,"rate",1,.5,2),duration=(end-start)/rate;
                    bool hasAudio=details[clip.source].streams.Any(s=>s.codec_type=="audio");
                    string segment=Path.Combine(root,stamp+"-"+index+(kind=="video"?".mp4":".wav"));temporary.Add(segment);segments.Add(segment);
                    string subtitles=timeline==null?"":timeline.SegmentSubtitles(offset,duration);
                    offset+=duration;
                    string key=cache==null?null:Library.StudyHash(new{version=1,clip.source,sourceVersion=fingerprints[clip.source],clip.edit,
                        width,height,preset,quality,subtitles,encoder,encoderVersion,hasAudio});
                    if(cache!=null&&await Task.Run(()=>cache.TryReuse(key,segment),token)){
                        statistics.reusedClips.Add(index+1);
                        progress((index+1)*85.0/clips.Count);
                        continue;
                    }
                    var args=new List<string>{"-hide_banner","-nostdin","-v","error","-protocol_whitelist","file,pipe","-format_whitelist",LocalFormats,"-ss",N(start),"-t",N(end-start),"-i",clip.source};
                    if(kind=="video"&&!hasAudio)args.AddRange(new[]{"-f","lavfi","-t",N(duration),"-i","anullsrc=r=48000:cl=stereo"});
                    string af=AudioFilter(clip,hasAudio,48000,"stereo",timeline!=null);
                    if(kind=="video"){
                        var vf=new List<string>{"setpts=(PTS-STARTPTS)/"+N(rate)};int rotation=(int)CreativeEdits.Number(clip.edit,"rotation",0,0,270);if(rotation==90)vf.Add("transpose=1");if(rotation==180)vf.AddRange(new[]{"hflip","vflip"});if(rotation==270)vf.Add("transpose=2");vf.Add("scale="+width+":"+height+":force_original_aspect_ratio=decrease");vf.Add("pad="+width+":"+height+":(ow-iw)/2:(oh-ih)/2");vf.Add("setsar=1");vf.Add("fps=30");
                        string caption=CreativeEdits.CaptionFilter(clip.edit,root,temporary);if(caption!=null)vf.Add(caption);
                        string subtitleFilter=VideoTimeline.SubtitleFilter(root,stamp+"-"+index,temporary,subtitles);
                        if(subtitleFilter!=null)vf.Add(subtitleFilter);
                        args.AddRange(new[]{"-map","0:v:0","-map",hasAudio?"0:a:0":"1:a:0","-vf",String.Join(",",vf),"-af",af,"-c:v","libx264","-preset",preset,"-crf",quality,"-pix_fmt","yuv420p","-c:a","aac","-ar","48000","-ac","2","-b:a","192k","-t",N(duration)});
                    }else{if(!hasAudio)throw new InvalidDataException("素材没有音轨。");args.AddRange(new[]{"-map","0:a:0","-vn","-af",af,"-c:a","pcm_s16le","-ar","48000","-ac","2"});}
                    args.AddRange(new[]{"-n",segment});
                    int code=await DownloadTools.Run(encoder,args,line=>{},line=>{},token,root);
                    if(code!=0||!File.Exists(segment)||new FileInfo(segment).Length<44)throw new InvalidDataException("导出失败，请检查媒体格式或调整参数。");
                    if(statistics!=null)statistics.encodedClips.Add(index+1);
                    if(cache!=null&&versions[clip.source]==CreativeEdits.SourceSignature(clip.source))
                        await Task.Run(()=>cache.Store(key,segment),token);
                    progress((index+1)*85.0/clips.Count);
                }
                string list=Path.Combine(root,stamp+".txt");temporary.Add(list);
                WriteConcatList(list,segments,timeline==null?null:clips);
                string output=Path.Combine(root,stamp+Path.GetExtension(destination));temporary.Add(output);
                var concat=new List<string>{"-hide_banner","-nostdin","-v","error","-protocol_whitelist","file,pipe","-f","concat","-safe","1","-i",list};
                if(kind=="video"){
                    concat.AddRange(new[]{"-c","copy"});
                    if(timeline!=null)concat.AddRange(new[]{"-t",N(timeline.Duration)});
                    concat.AddRange(new[]{"-movflags","+faststart"});
                }else if(Path.GetExtension(destination).Equals(".wav",StringComparison.OrdinalIgnoreCase))concat.AddRange(new[]{"-c:a","pcm_s16le"});else if(Path.GetExtension(destination).Equals(".mp3",StringComparison.OrdinalIgnoreCase))concat.AddRange(new[]{"-c:a","libmp3lame","-b:a","192k"});else concat.AddRange(new[]{"-c:a","aac","-b:a","192k"});concat.AddRange(new[]{"-n",output});
                int finalCode=await DownloadTools.Run(encoder,concat,line=>{},line=>{},token,root);
                token.ThrowIfCancellationRequested();
                if(finalCode!=0||!File.Exists(output)||new FileInfo(output).Length<44)throw new InvalidDataException("导出失败，请检查媒体格式或调整参数。");
                if(versions!=null&&versions.Any(row=>!File.Exists(row.Key)||row.Value!=CreativeEdits.SourceSignature(row.Key)))
                    throw new InvalidDataException("文件已变化，请重新分析后应用。");
                if(File.Exists(destination))File.Replace(output,destination,null);else File.Move(output,destination);
                progress(100);
                return statistics;
            }finally{foreach(string file in temporary)if(File.Exists(file))File.Delete(file);}
        }
    }
}
