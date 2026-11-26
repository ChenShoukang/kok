using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;

namespace kok {
    public class KnowledgeLink { public string source,target,kind,title,section,context; public int start,count=1; }
    public partial class Library {
        readonly object knowledgeGate=new object();
        sealed class KnowledgeBody { public string stamp,text; public bool capped; }
        readonly Dictionary<string,KnowledgeBody> knowledgeBodies=new Dictionary<string,KnowledgeBody>();
        static string LinkKey(string text){string value=(text??"").Trim().Replace('\\','/').Normalize(NormalizationForm.FormKC);while(value.StartsWith("./"))value=value.Substring(2);return value.ToLowerInvariant();}
        string ReadKnowledgeBody(Entry entry,ref int skipped){
            bool capped;return ReadKnowledgeBody(entry,ref skipped,out capped);
        }
        string ReadKnowledgeBody(Entry entry,ref int skipped,out bool capped){
            capped=false;
            if(entry.ext=="PDF"||entry.kind=="photo")return IndexedBody(entry.id);
            if(entry.kind=="video"||entry.kind=="music"){try{var tracks=entry.generatedSubtitles!=null?new List<SubtitleTrack>{entry.generatedSubtitles}:Subtitles.Discover(entry.path);string body=String.Join("\n",tracks.Take(1).SelectMany(t=>t.cues).Select(c=>"["+TimeSpan.FromSeconds(c.start).ToString(@"hh\:mm\:ss")+"] "+c.text));if(body.Length>120000){skipped++;capped=true;body=body.Substring(0,120000);}return body;}catch{skipped++;return "";}}
            bool readable=new[]{"MD","MARKDOWN","TXT","CSV","JSON","LOG","HTML","HTM","DOCX","EPUB","PPTX"}.Contains(entry.ext);if(!readable)return "";
            try{var info=new FileInfo(entry.path);if(!info.Exists||info.Length>(entry.ext=="PPTX"?32*1024*1024:entry.ext=="DOCX"||entry.ext=="EPUB"?2*1024*1024:1024*1024)){skipped++;return "";}
                string stamp=info.Length+"|"+info.LastWriteTimeUtc.Ticks+"|"+DraftValue(entry.editDraft,"signature")+"|"+DraftValue(entry.editDraft,"recovery")+"|"+DraftValue(entry.editDraft,"text").GetHashCode();KnowledgeBody cached;if(knowledgeBodies.TryGetValue(entry.id,out cached)&&cached.stamp==stamp){capped=cached.capped;return cached.text;}
                string text=entry.ext=="PPTX"?String.Join("\n\n",PresentationFiles.Read(entry.path,false).slides.Select(slide=>String.Join("\n",slide.shapes.Select(shape=>shape.text))+"\n"+slide.notes)):entry.ownedDocument?DocumentSource(entry.id).text:entry.ext=="MD"||entry.ext=="MARKDOWN"?ReadText(entry.path):String.Join("\n\n",ReadBook(entry).chapters.Select(c=>c.text));
                if(text.Length>120000){text=text.Substring(0,120000);skipped++;capped=true;}knowledgeBodies[entry.id]=new KnowledgeBody{stamp=stamp,text=text,capped=capped};return text;
            }catch{skipped++;return "";}
        }
        void RefreshBacklinks(){
            lock(knowledgeGate){
                Entry[] entries;lock(gate)entries=Db.items.Take(3000).ToArray();
                var lookup=new Dictionary<string,List<string>>(StringComparer.OrdinalIgnoreCase);
                Action<string,string> addName=(name,id)=>{string key=LinkKey(name);if(key.Length==0)return;List<string> list;if(!lookup.TryGetValue(key,out list)){list=new List<string>();lookup[key]=list;}if(!list.Contains(id))list.Add(id);};
                foreach(var entry in entries)foreach(string name in new[]{entry.id,entry.name,Path.GetFileName(entry.path),Path.GetFileNameWithoutExtension(entry.path),entry.collection+"/"+entry.name,entry.collection+"/"+Path.GetFileName(entry.path)})addName(name,entry.id);
                var links=new List<KnowledgeLink>();int skipped=0;
                foreach(var entry in entries){
                    string text=(ReadKnowledgeBody(entry,ref skipped)+"\n"+(entry.notes??"")+"\n"+String.Join("\n",entry.annotations.Select(a=>a.note))).Replace("\r","");
                    var seen=new HashSet<string>();
                    foreach(Match m in Regex.Matches(text,@"(?<![\\!])\[\[([^\]\r\n]{1,200})\]\]")){
                        string raw=m.Groups[1].Value.Split('|')[0].Trim();if(raw.Length==0)continue;
                        string[] parts=raw.Split(new[]{'#'},2);string key=LinkKey(parts[0]);
                        List<string> hits;if(!lookup.TryGetValue(key,out hits)||hits.Count!=1)continue;
                        string target=hits[0];if(!seen.Add(target))continue;
                        links.Add(new KnowledgeLink{source=entry.id,target=target,kind="link",title=parts[0].Trim(),section=parts.Length>1?parts[1]:"",context="",start=m.Index});
                    }
                }
                lock(gate)store.RefreshKnowledgeLinks(entries.Select(e=>e.id),links);
            }
        }
        public List<KnowledgeLink> RelatedLinks(string id){if(Find(id)==null)throw new FileNotFoundException("资料已移除。");RefreshBacklinks();lock(gate)return store.Relations(id);}
    }
}
