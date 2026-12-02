using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Globalization;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace kok {
    public static class CreativeEdits {
        public static double Number(Dictionary<string,object> args,string key,double fallback,double min,double max){double result=args.ContainsKey(key)?Convert.ToDouble(args[key],CultureInfo.InvariantCulture):fallback;if(Double.IsNaN(result)||Double.IsInfinity(result)||result<min||result>max)throw new InvalidDataException("编辑参数超出有效范围。");return result;}
        public static List<string> MediaArguments(string source, string output, string kind, Dictionary<string,object> edit) {
            if (kind != "video" && kind != "music") throw new InvalidDataException("请选择音频或视频文件。");
            return VideoExecutor.Value<List<string>>("singleArguments", new { clip = new { source, edit }, output, video = kind == "video" });
        }
        internal static string SourceSignature(string path) {
            var info = new FileInfo(path);
            return info.Length + "|" + info.LastWriteTimeUtc.Ticks;
        }

        internal static List<MediaEditClip> ResolveClips(Library target, Entry entry, Dictionary<string, object> args, bool savedDraft = false) {
            var clips = AgentTaskState.Get<List<MediaEditClip>>(args, "clips");
            if (clips == null && !args.ContainsKey("clips") || savedDraft && clips?.Count == 0) {
                string sourceId = savedDraft ? ModuleContext.Text(args, "currentSourceId") : "";
                clips = new List<MediaEditClip> { new MediaEditClip { id = sourceId == "" ? entry.id : sourceId,
                    edit = AgentTaskState.Get<Dictionary<string, object>>(args, "edit") } };
            }
            if (clips == null || clips.Count < 1 || clips.Count > 50) throw new InvalidDataException("每个项目支持 1 至 50 个片段。");
            foreach (var clip in clips) {
                var source = clip == null ? null : target.Find(clip.id);
                if (source == null || source.kind != entry.kind || !File.Exists(source.path) || clip.edit == null)
                    throw new InvalidDataException("片段素材已移除或类型不匹配。");
                clip.source = source.path;
            }
            return clips;
        }

        public static Task ExportMedia(string encoder,string source,string destination,string kind,Dictionary<string,object> edit,CancellationToken token,Action<double> progress) {
            return MediaSequence.Export(encoder, null, new List<MediaEditClip> { new MediaEditClip { source = source, edit = edit } }, destination, kind, token, progress);
        }
    }
    public partial class MainWindow {
        static readonly string[] CreativeActions={"saveCreativeDraft","creativeSource","probeCreativeMedia","chooseMergePdfs","exportEditedAsset","creativeMediaState","chooseCreativeEncoder","exportMediaEdit","cancelMediaEdit","chooseVideoSubtitles","exportVideoSubtitles","previewVideoEdit","releaseVideoPreview"};
        readonly Dictionary<string,CancellationTokenSource> creativeJobs=new Dictionary<string,CancellationTokenSource>();
        readonly Dictionary<string,KeyValuePair<Library,string>> videoPreviews=new Dictionary<string,KeyValuePair<Library,string>>();
        void CancelCreativeJobs(){foreach(var cancel in creativeJobs.Values.ToArray())cancel.Cancel();foreach(string id in videoPreviews.Keys.ToArray())ReleaseVideoPreview(id);}
        string VideoPreviewPath(string id){
            KeyValuePair<Library,string> preview;
            return videoPreviews.TryGetValue(id,out preview)&&preview.Key==library?preview.Value:null;
        }
        static void DeleteVideoPreview(string path){
            try{File.Delete(path);}catch(IOException error){RuntimeLog.Write("video-preview-cleanup",error);}catch(UnauthorizedAccessException error){RuntimeLog.Write("video-preview-cleanup",error);}
        }
        void ReleaseVideoPreview(string id){
            KeyValuePair<Library,string> preview;
            if(!videoPreviews.TryGetValue(id,out preview))return;
            videoPreviews.Remove(id);DeleteVideoPreview(preview.Value);
        }
        string ChooseEditDestination(Form owner,Entry entry,string extension,string filter){
            string name=entry.name;foreach(char c in Path.GetInvalidFileNameChars())name=name.Replace(c,'_');
            using(var dialog=new SaveFileDialog{Title=L("另存编辑副本"),Filter=filter,FileName=name+"-edit"+extension,DefaultExt=extension.TrimStart('.'),AddExtension=true}){
                if(dialog.ShowDialog(owner)!=DialogResult.OK)return null;EnsureExportDestination(dialog.FileName);if(!String.Equals(Path.GetExtension(dialog.FileName),extension,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("请选择支持的导出格式。");return dialog.FileName;
            }
        }
        static void WriteEdits(string destination,byte[] bytes){
            string temp=destination+"."+Guid.NewGuid().ToString("N")+".tmp";
            try{File.WriteAllBytes(temp,bytes);if(File.Exists(destination))File.Replace(temp,destination,null);else File.Move(temp,destination);}
            finally{if(File.Exists(temp))File.Delete(temp);}
        }
        static void SaveVideoDraftSnapshot(Library target,Entry entry,Dictionary<string,object> edit,Dictionary<string,object> patch){
            if(entry.kind!="video"||!patch.ContainsKey("editDraft"))return;
            target.SaveVideoDraft(entry.id,AgentTaskState.Get<Dictionary<string,object>>(patch,"editDraft"),StringArg(edit,"draftVersion"));
            patch.Remove("editDraft");
        }
        LocalMediaTools mediaTools;
        void InitializeMediaTools(){mediaTools=new LocalMediaTools(normalLibrary.DataDir,appDir);}
        async Task<object> HandleCreativeAction(string action,Dictionary<string,object> args,Form owner){
            if(action=="cancelMediaEdit"){CancellationTokenSource active;if(creativeJobs.TryGetValue(StringArg(args,"jobId"),out active))active.Cancel();return true;}
            if(action=="releaseVideoPreview"){ReleaseVideoPreview(StringArg(args,"id"));return true;}
            if(action=="creativeMediaState")return new{available=mediaTools.LocalEncoder!=null,sequenceAvailable=mediaTools.LocalProbe!=null};
            if(action=="chooseMergePdfs"){using(var dialog=new OpenFileDialog{Title=L("添加 PDF 页面"),Filter="PDF|*.pdf",Multiselect=true}){if(dialog.ShowDialog(owner)!=DialogResult.OK)return new object[0];if(dialog.FileNames.Length>10||dialog.FileNames.Any(p=>!String.Equals(Path.GetExtension(p),".pdf",StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("每次最多添加 10 份 PDF。");library.Import(dialog.FileNames,null);Notify("libraryChanged",null);return library.Db.items.Where(i=>dialog.FileNames.Contains(i.path,StringComparer.OrdinalIgnoreCase)).Select(i=>new{id=i.id,name=i.name,size=i.size}).ToArray();}}
            if(action=="chooseCreativeEncoder"){using(var dialog=new FolderBrowserDialog{Description=L("选择包含 ffmpeg.exe 的文件夹"),ShowNewFolderButton=false}){if(dialog.ShowDialog(owner)!=DialogResult.OK)return new{cancelled=true};mediaTools.SetFfmpeg(dialog.SelectedPath);return new{available=true};}}
            var entry=RequireEntry(args);var target=library;
            if(action=="chooseVideoSubtitles"){
                if(entry.kind!="video")throw new InvalidDataException("请选择视频工程。");
                using(var dialog=new OpenFileDialog{Title=L("导入 SRT 字幕"),Filter="SRT|*.srt",CheckFileExists=true,Multiselect=false}){
                    if(dialog.ShowDialog(owner)!=DialogResult.OK)return new{cancelled=true};
                    if(library!=target)throw new OperationCanceledException();
                    return VideoTimeline.ImportSubtitles(dialog.FileName);
                }
            }
            if(action=="exportVideoSubtitles"){
                if(entry.kind!="video")throw new InvalidDataException("请选择视频工程。");
                var options=AgentTaskState.Get<Dictionary<string,object>>(args,"video");
                if(options==null)throw new InvalidDataException("视频工程参数无效。");
                var sequence=new VideoTimeline(options,CreativeEdits.ResolveClips(target,entry,args),false);
                var bytes=new UTF8Encoding(false).GetBytes(sequence.SubtitleText());
                string destination=ChooseEditDestination(owner,entry,".srt","SRT|*.srt");
                if(destination==null||library!=target)return new{cancelled=true};
                WriteEdits(destination,bytes);
                return new{saved=true,name=Path.GetFileName(destination)};
            }
            if(action=="probeCreativeMedia"){using(var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(20)))return await MediaSequence.Probe(mediaTools.LocalProbe,entry.path,timeout.Token);}
            if(action=="creativeSource"){
                if(entry.ownedDocument&&!target.IsPrivate)return new{signature=entry.ext=="PPTX"?target.PresentationSignature(entry.id):target.DocumentSource(entry.id).signature};
                if(entry.kind=="video")return target.ReadVideoDraftSource(entry);
                return new{signature=CreativeEdits.SourceSignature(entry.path)};
            }
            if(action=="saveCreativeDraft"){
                var draft=AgentTaskState.Get<Dictionary<string,object>>(args,"draft");
                if(entry.kind=="video")return new{draftVersion=target.SaveVideoDraft(entry.id,draft,StringArg(args,"draftVersion"))};
                if(draft==null||Library.Json.Serialize(draft).Length>2*1024*1024)throw new InvalidDataException("编辑草稿过大。");entry.editDraft=draft;target.Save();return true;
            }
            if(action=="exportEditedAsset"){
                string format=StringArg(args,"format");byte[] bytes;
                if(format=="pdf"){string encoded=StringArg(args,"base64");if(encoded.Length>44*1024*1024)throw new InvalidDataException("此 PDF 超过轻量编辑的大小限制。");bytes=Convert.FromBase64String(encoded);if(bytes.Length<8||Encoding.ASCII.GetString(bytes,0,5)!="%PDF-")throw new InvalidDataException("PDF 内容无效。");}
                else if(format=="docx"&&entry.ext=="DOCX"&&!args.ContainsKey("text"))bytes=SpreadsheetArtifactXml.ExportLinked(entry.path,true);
                else if(new[]{"md","txt","docx","epub"}.Contains(format)){string text=StringArg(args,"text");if(text.Length>16*1024*1024)throw new InvalidDataException("编辑正文过大。");bytes=format=="docx"||format=="epub"?TextDocumentExport.Export(text,entry.name,format,(int)CreativeEdits.Number(args,"columns",1,1,2)):new UTF8Encoding(false).GetBytes(text);}
                else throw new InvalidDataException("请选择支持的导出格式。");
                string destination=ChooseEditDestination(owner,entry,"."+format,format.ToUpperInvariant()+"|*."+format);if(destination==null)return new{cancelled=true};
                WriteEdits(destination,bytes);
                target.Import(new[]{destination},null);var saved=target.Db.items.FirstOrDefault(i=>String.Equals(i.path,destination,StringComparison.OrdinalIgnoreCase));
                if(format=="pdf"&&saved!=null&&args.ContainsKey("annotations"))target.Update(saved.id,new Dictionary<string,object>{{"annotations",args["annotations"]}});
                bool deliveryRecordFailed=!target.TryRecordProjectDelivery(entry,saved,bytes);
                Notify("libraryChanged",null);return new{saved=true,name=Path.GetFileName(destination),id=saved==null?"":saved.id,deliveryRecordFailed};
            }
            string job=StringArg(args,"jobId");if(job.Length<1||job.Length>80||creativeJobs.ContainsKey(job)||creativeJobs.Count>=2)throw new InvalidOperationException("请等待当前导出完成。");
            bool preview=action=="previewVideoEdit";
            if(preview&&entry.kind!="video")throw new InvalidDataException("请选择视频工程。");
            string extension=entry.kind=="video"?".mp4":"."+StringArg(args,"format");if(entry.kind=="music"&&!new[]{".wav",".mp3",".m4a"}.Contains(extension))throw new InvalidDataException("请选择支持的导出格式。");
            var clips=CreativeEdits.ResolveClips(target,entry,args);
            var settings=AgentTaskState.Get<Dictionary<string,object>>(args,"video");
            var timeline=entry.kind=="video"&&settings!=null?new VideoTimeline(settings,clips,preview):null;
            if(timeline==null)VideoExecutor.Value<double>("validateClips",new{clips});
            if(preview&&timeline==null)throw new InvalidDataException("视频工程参数无效。");
            string encoder=mediaTools.LocalEncoder;if(encoder==null)throw new InvalidOperationException("请先配置本地媒体组件。");
            string probe=mediaTools.LocalProbe;
            if((timeline?.NeedsRender==true||clips.Count>1)&&probe==null)throw new InvalidOperationException("请先配置本地 FFmpeg 和 FFprobe。");
            // Validate before opening a dialog or starting a process.
            string previewId=preview?Guid.NewGuid().ToString("N"):null;
            string output;
            if(preview){
                var directory=Directory.CreateDirectory(Path.Combine(target.DataDir,"video-previews"));
                if((directory.Attributes&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("视频预览目录不能是链接目录。");
                output=Path.Combine(directory.FullName,previewId+".mp4");
            }else{
                output=ChooseEditDestination(owner,entry,extension,extension.TrimStart('.').ToUpperInvariant()+"|*"+extension);
                if(output==null||library!=target)return new{cancelled=true};
                if(clips.Any(clip=>String.Equals(Path.GetFullPath(output),Path.GetFullPath(clip.source),StringComparison.OrdinalIgnoreCase)))
                    throw new InvalidDataException("请选择新的文件名，避免覆盖已收录的原文件。");
            }
            if(creativeJobs.ContainsKey(job)||creativeJobs.Count>=2)throw new InvalidOperationException("请等待当前导出完成。");
            using(var cancel=ModuleCancellation()){
                creativeJobs.Add(job,cancel);backgroundLibraryWrites++;
                try{
                    var renderTimeline=timeline!=null&&(timeline.NeedsRender||clips.Count>1)?timeline:null;
                    var cache=renderTimeline!=null&&!target.IsPrivate?Path.Combine(target.DataDir,"video-render-cache"):null;
                    var render=await MediaSequence.Export(encoder,probe,clips,output,entry.kind,cancel.Token,
                        p=>Notify("creativeExportProgress",new{jobId=job,progress=p}),renderTimeline,cache);
                    cancel.Token.ThrowIfCancellationRequested();if(library!=target)throw new OperationCanceledException();
                    if(preview){
                        videoPreviews.Add(previewId,new KeyValuePair<Library,string>(target,output));
                        return new{id=previewId,duration=timeline.Duration,render};
                    }
                    target.Import(new[]{output},null);Notify("libraryChanged",null);return new{saved=true,name=Path.GetFileName(output),render};
                }catch(OperationCanceledException){return new{cancelled=true};}
                finally{if(preview&&!videoPreviews.ContainsKey(previewId))DeleteVideoPreview(output);creativeJobs.Remove(job);backgroundLibraryWrites--;}
            }
        }
    }
}
