using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;

namespace kok {
    // One extractable source for exact Agent reads: the complete readable text (document body plus
    // notes/annotations), a content digest used to prove that a recorded read still matches the
    // current source, and a bounded reason when nothing can be read.
    internal sealed class AgentReadableSource {
        public string id="",name="",ext="",text="",digest="",reason="";
        public bool readable,removed,capped;
        public int Length{get{return text==null?0:text.Length;}}
    }
    // P0-2 exact reading (v0.12.0). read_items must return the actual source text in deterministic
    // pages instead of keyword-matched 700-character samples, and the host must be able to prove that
    // every required source was read from character 0 to its end before a full-source task may finish.
    // This type owns validation, the paging instructions and the coverage check; the Library partial
    // below owns extraction. The TypeScript business worker builds bounded pages and excerpts.
    static class AgentReading {
        internal const int DefaultMaxChars=8000;   // one page normally stays inside the host's 8000-char result window
        internal const int MinMaxChars=200;
        internal const int MaxMaxChars=12000;      // matches read_document's maximum exact window
        internal const int MaxOffset=380000;       // matches the lightweight document text limit
        internal const int MaxReadableChars=120000; // ReadKnowledgeBody's own extraction cap
        internal const int OpeningChars=800;       // verbatim source opening kept for older exact-read results
        internal const int DefaultReadBackChars=8000; // artifact read-back must continuously cover this much (or the whole file)
        // Coverage domains: read_items covers the readable source (body plus notes/annotations), read_document
        // covers the managed document body only, read_presentation covers 1-based slide page ranges. All use the
        // same digest rules but different current text, so coverage rows name their domain and FullCoverage/
        // ReadBackSufficient/DeckCoverage validate against that domain.
        internal const string DomainReadable="readable";
        internal const string DomainDocument="document";
        internal const string DomainPresentation="presentation";
        // One digest formula shared by every exact reader (read_items and read_document). A recorded read only
        // proves current coverage while this digest still equals the freshly extracted text of the same domain.
        internal static string SourceDigest(string id,string text,bool capped){
            return Library.StudyHash(new{version=1,id=id??"",text=text??"",capped=capped});
        }
        // CRLF/CR folding used by the readable extraction; read_document maps its raw body offsets through the
        // same folding so its coverage rows line up with read_items ranges when both domains describe one text.
        internal static string NormalizeSourcePrefix(string text,int length){
            if(String.IsNullOrEmpty(text)||length<=0)return "";
            if(length>text.Length)length=text.Length;
            var builder=new StringBuilder(length);
            for(int n=0;n<length;n++){char c=text[n];if(c=='\r'){builder.Append('\n');if(n+1<length&&text[n+1]=='\n')n++;}else builder.Append(c);}
            return builder.ToString();
        }
        internal static string NormalizeSourceText(string text){
            return String.IsNullOrEmpty(text)?"":NormalizeSourcePrefix(text,text.Length).TrimEnd();
        }
        internal static int NormalizedOffset(string text,int offset){
            if(String.IsNullOrEmpty(text)||offset<=0)return 0;
            if(offset>text.Length)offset=text.Length;
            int count=0;
            for(int n=0;n<offset;n++){if(text[n]=='\r'){count++;if(n+1<offset&&text[n+1]=='\n')n++;}else count++;}
            return count;
        }

        internal static string DisplayName(string name,int max){
            name=(name??"").Trim();if(name.Length==0)name="未命名资料";
            if(name.Length>max){int length=max;if(length>0&&Char.IsHighSurrogate(name[length-1]))length--;name=name.Substring(0,length)+"…";}
            return name;
        }
        // read_items{ids[<=8],offset?,max_chars?,question?}. The question hint is accepted for prompt
        // compatibility but never samples or limits the returned exact text.
        internal static void ValidateReadItems(AgentAction action,Func<string,bool> exists){
            if(action==null)throw new FormatException("unknown tool");
            var args=action.args??(action.args=new Dictionary<string,object>());
            var reply=AgentResearchKernel.RunLocal<Dictionary<string,object>>("validate_read_items",new{args,maxOffset=MaxOffset,defaultMaxChars=DefaultMaxChars,minMaxChars=MinMaxChars,maxMaxChars=MaxMaxChars});
            if(!AgentTaskState.Get<bool>(reply,"ok"))throw new FormatException(ModuleContext.Text(reply,"error"));
            foreach(string id in AgentTaskState.Get<List<string>>(reply,"ids")??new List<string>())
                if(exists==null||!exists(id))throw new FormatException("unknown or out-of-scope file ID "+(id.Length>40?id.Substring(0,40):id));
        }
        // Coverage rows written by ReadAgentItemsExact (domain=readable), ReadAgentDocument (domain=document) and
        // ReadAgentPresentation (domain=presentation, digits are page indexes and digests are file signatures).
        // Only `mode=exact` rows count; readable/document rows need a 64-hex content digest.
        internal sealed class AgentCoverageRow {
            public string id="",name="",digest="",domain=DomainReadable;
            public int totalChars,readStart,readEnd;
            public bool hasMore,capped;
        }
        internal static List<AgentCoverageRow> CoverageRows(AgentCall call){
            var rows=new List<AgentCoverageRow>();
            if(call==null||call.result==null)return rows;
            object raw;if(!call.result.TryGetValue("coverage",out raw)||raw==null)return rows;
            List<Dictionary<string,object>> values=null;
            try{values=AgentTaskState.Get<List<Dictionary<string,object>>>(call.result,"coverage");}catch{}
            if(values==null){try{values=Library.Json.Deserialize<List<Dictionary<string,object>>>(Library.Json.Serialize(raw));}catch{}}
            if(values==null)return rows;
            foreach(var value in values){
                if(value==null)continue;
                string mode=TextValue(value,"mode");if(mode!=""&&mode!="exact")continue;
                string digest=TextValue(value,"digest");
                string domain=TextValue(value,"domain");if(domain!=DomainDocument&&domain!=DomainPresentation)domain=DomainReadable;
                if(domain==DomainPresentation){if(digest.Length==0)continue;}else if(digest.Length!=64)continue;
                int? total=IntValue(value,"totalChars"),start=IntValue(value,"readStart"),end=IntValue(value,"readEnd");
                if(!total.HasValue||!start.HasValue||!end.HasValue)continue;
                rows.Add(new AgentCoverageRow{id=TextValue(value,"id"),name=TextValue(value,"name"),digest=digest,domain=domain,totalChars=total.Value,readStart=start.Value,readEnd=end.Value,hasMore=BoolValue(value,"hasMore"),capped=BoolValue(value,"capped")});
            }
            return rows;
        }
        // The current text of one coverage domain plus the digest/length a recorded read must match.
        sealed class AgentCoverageView { public string domain="",text="",digest=""; public int total; }
        static AgentCoverageView ReadableView(Library lib,string id,AgentReadableSource known){
            var source=known??lib.AgentReadSourceText(id);
            if(source==null||source.removed||!source.readable)return null;
            return new AgentCoverageView{domain=DomainReadable,text=source.text,total=source.Length,digest=source.digest};
        }
        // read_document's coverage domain is the current managed document body (no notes/annotations).
        static AgentCoverageView DocumentView(Library lib,string id){
            try{
                var document=lib.DocumentSource(id);
                if(document==null)return null;
                string text=NormalizeSourceText(document.text);
                return new AgentCoverageView{domain=DomainDocument,text=text,total=text.Length,digest=SourceDigest(id,text,false)};
            }catch{return null;}
        }
        sealed class AgentPresentationView { public int totalPages; public string digest=""; }
        static AgentPresentationView PresentationView(Library lib,string id){
            try{
                var item=lib.Find(id);
                if(item==null||item.ext!="PPTX")return null;
                string digest=lib.PresentationCoverageDigest(id);
                int totalPages=lib.PresentationPageCount(id);
                if(String.IsNullOrEmpty(digest)||totalPages<=0)return null;
                return new AgentPresentationView{totalPages=totalPages,digest=digest};
            }catch{return null;}
        }
        sealed class CoverageReply { public bool ok=false; public int totalPages=0,coveredPages=0; public string detail=""; }
        static object ViewMeta(AgentCoverageView view){return view==null?null:new{view.domain,view.total,view.digest};}

        internal static bool DeckCoverage(Library lib,AgentTaskState task,string id,int afterSequence,out int totalPages,out int coveredPages,out string detail){
            detail="";totalPages=0;coveredPages=0;
            if(lib==null||task==null||String.IsNullOrEmpty(id)){detail="无法确认演示文稿回读：缺少资料库或任务状态。";return false;}
            var view=PresentationView(lib,id);
            if(view==null){detail="无法确认演示文稿覆盖：该成果不是可读取的 PPTX 演示文稿，或文件/版本暂时无法读取。";return false;}
            totalPages=view.totalPages;
            var rows=new List<AgentCoverageRow>();
            foreach(var call in task.calls){
                if(call==null||call.status!="done"||call.result==null||call.sequence<=afterSequence||call.tool!="read_presentation")continue;
                foreach(var row in CoverageRows(call))if(row.id==id&&row.domain==DomainPresentation)rows.Add(row);
            }
            var item=lib.Find(id);
            var reply=AgentResearchKernel.RunLocal<CoverageReply>("reading_coverage",new{
                mode="deck",id,name=item!=null?item.name:"",totalPages=view.totalPages,digest=view.digest,rows
            });
            coveredPages=reply.coveredPages;detail=reply.detail??"";return reply.ok;
        }

        static Dictionary<string,List<AgentCoverageRow>> CollectReads(AgentTaskState task){
            var reads=new Dictionary<string,List<AgentCoverageRow>>(StringComparer.Ordinal);
            if(task==null)return reads;
            foreach(var call in task.calls){
                if(call==null||call.status!="done"||call.result==null)continue;
                if(call.tool!="read_items"&&call.tool!="read_document"&&call.tool!="read_presentation")continue;
                foreach(var row in CoverageRows(call)){
                    if(row.id.Length==0||row.digest.Length==0)continue;
                    List<AgentCoverageRow> list;if(!reads.TryGetValue(row.id,out list)){list=new List<AgentCoverageRow>();reads[row.id]=list;}list.Add(row);
                }
            }
            return reads;
        }

        internal static bool FullCoverage(Library lib,AgentTaskState task,IEnumerable<string> ids,out string detail){
            detail="";
            if(lib==null)return true;
            var wanted=(ids??Enumerable.Empty<string>()).Where(id=>!String.IsNullOrEmpty(id)).Distinct(StringComparer.Ordinal).ToList();
            if(wanted.Count==0)return true;
            var reads=CollectReads(task);
            var targets=wanted.Select(id=>{
                List<AgentCoverageRow> rows;reads.TryGetValue(id,out rows);
                var source=lib.AgentReadSourceText(id);
                return new{
                    id,source.name,source.removed,source.readable,source.capped,source.reason,
                    readableView=ViewMeta(ReadableView(lib,id,source)),
                    documentView=ViewMeta(DocumentView(lib,id)),
                    presentationView=PresentationView(lib,id),
                    rows=rows??new List<AgentCoverageRow>()
                };
            }).ToArray();
            var reply=AgentResearchKernel.RunLocal<CoverageReply>("reading_coverage",new{mode="full",maxReadableChars=MaxReadableChars,targets});
            detail=reply.detail??"";return reply.ok;
        }

        internal static object ClaimSource(Library lib,AgentTaskState task,string id){
            var source=lib.AgentReadSourceText(id);var readable=ReadableView(lib,id,source);var document=DocumentView(lib,id);
            var calls=task.calls.Where(call=>call.status=="done"&&new[]{"read_items","read_document"}.Contains(call.tool))
                .Select(call=>new{call.id,rows=CoverageRows(call)}).ToArray();
            return AgentResearchKernel.RunLocal<Dictionary<string,object>>("reading_claim_source",new{
                id,source.name,role=task.createdArtifactIds.Contains(id)?"artifact":"input",source.removed,readable,document,calls
            },16000000);
        }

        internal static List<Dictionary<string,object>> ReviewSources(Library lib,AgentTaskState task,IEnumerable<string> ids){
            var wanted=ids.Distinct().Take(24).ToList();
            var reads=CollectReads(task);
            var targets=wanted.Select(id=>{
                List<AgentCoverageRow> rows;reads.TryGetValue(id,out rows);
                var source=lib.AgentReadSourceText(id);
                return new{id,source.name,source.removed,source.readable,source.capped,source.reason,
                    readableView=ViewMeta(ReadableView(lib,id,source)),documentView=ViewMeta(DocumentView(lib,id)),
                    presentationView=PresentationView(lib,id),rows=rows??new List<AgentCoverageRow>()};
            }).ToArray();
            return AgentResearchKernel.RunLocal<List<Dictionary<string,object>>>("reading_review_sources",new{maxReadableChars=MaxReadableChars,targets});
        }

        internal static bool ReadBackSufficient(Library lib,AgentTaskState task,string id,int afterSequence,int minChars,out string detail){
            detail="";
            int minimum=minChars>0?minChars:DefaultReadBackChars;
            if(lib==null||task==null||String.IsNullOrEmpty(id)){detail="回读不足：缺少资料库或任务状态，无法确认成果内容。";return false;}
            var source=lib.AgentReadSourceText(id);
            var document=DocumentView(lib,id);
            var readable=ReadableView(lib,id,source);
            var rows=new List<AgentCoverageRow>();
            foreach(var call in task.calls){
                if(call==null||call.status!="done"||call.result==null||call.sequence<=afterSequence)continue;
                if(call.tool!="read_items"&&call.tool!="read_document")continue;
                foreach(var row in CoverageRows(call))if(row.id==id&&row.digest.Length==64)rows.Add(row);
            }
            var reply=AgentResearchKernel.RunLocal<CoverageReply>("reading_coverage",new{
                mode="readback",id,source.name,source.removed,source.readable,source.reason,minChars=minimum,
                readableView=ViewMeta(readable),documentView=ViewMeta(document),rows
            });
            detail=reply.detail??"";return reply.ok;
        }
        internal static bool ReadBackSufficient(Library lib,AgentTaskState task,string id,int afterSequence,out string detail){
            return ReadBackSufficient(lib,task,id,afterSequence,DefaultReadBackChars,out detail);
        }

        internal static string Instructions(AgentTaskState task){
            AgentCall last=null;
            if(task!=null&&task.calls!=null)
                foreach(var call in task.calls)if(call!=null&&call.status=="done"&&(call.tool=="read_items"||call.tool=="read_document"||call.tool=="read_presentation")&&call.result!=null&&call.result.ContainsKey("coverage"))last=call;
            return AgentResearchKernel.RunLocal<string>("reading_instructions",new{maxMaxChars=MaxMaxChars,lastRows=last==null?new List<AgentCoverageRow>():CoverageRows(last)});
        }
        static string TextValue(Dictionary<string,object> row,string key){object value;if(row==null||!row.TryGetValue(key,out value)||value==null)return "";return Convert.ToString(value)??"";}
        static int? IntValue(Dictionary<string,object> row,string key){object value;if(row==null||!row.TryGetValue(key,out value)||value==null)return null;try{double number=Convert.ToDouble(value);if(Double.IsNaN(number)||Double.IsInfinity(number)||number<Int32.MinValue||number>Int32.MaxValue)return null;return (int)number;}catch{return null;}}
        static bool BoolValue(Dictionary<string,object> row,string key){object value;if(row==null||!row.TryGetValue(key,out value)||value==null)return false;try{return Convert.ToBoolean(value);}catch{return false;}}
    }
    public partial class Library {
        // Extract one source exactly once and digest it. The digest covers the exact text handed to the
        // model so FullCoverage can reject reads recorded before a content change.
        internal AgentReadableSource AgentReadSourceText(string id){
            var source=new AgentReadableSource{id=id??""};
            Entry item=null;
            lock(gate){
                var live=Find(id);
                if(live!=null)item=new Entry{id=live.id,path=live.path,name=live.name,kind=live.kind,ext=live.ext,notes=live.notes,ownedDocument=live.ownedDocument,generatedSubtitles=live.generatedSubtitles,chapterTexts=live.chapterTexts,
                    editDraft=live.editDraft==null?null:new Dictionary<string,object>(live.editDraft),
                    annotations=(live.annotations??new List<Annotation>()).Take(40).Select(a=>new Annotation{text=a.text,note=a.note}).ToList()};
            }
            if(item==null){source.removed=true;source.reason="资料已移除或不在资料库中";return source;}
            source.name=item.name??"";source.ext=item.ext??"";
            string body="";
            try{lock(knowledgeGate){int skipped=0;bool capped;body=ReadKnowledgeBody(item,ref skipped,out capped)??"";source.capped=capped;}}
            catch(Exception error){source.reason=String.IsNullOrWhiteSpace(error.Message)?"无法读取正文":error.Message;return source;}
            string text=body,notes=AgentReadNotes(item);
            if(!String.IsNullOrWhiteSpace(notes))text=(text.Length>0?text+"\n\n":"")+notes;
            text=AgentReading.NormalizeSourceText(text);
            if(text.Length>AgentReading.MaxReadableChars){text=text.Substring(0,AgentReading.MaxReadableChars);source.capped=true;}
            source.text=text;source.readable=!String.IsNullOrWhiteSpace(text);
            if(!source.readable&&String.IsNullOrEmpty(source.reason))source.reason="无可读正文或笔记（文件缺失、过大或格式不支持）";
            source.digest=AgentReading.SourceDigest(source.id,text,source.capped);
            return source;
        }
        static string AgentReadNotes(Entry item){
            var parts=new List<string>();
            if(!String.IsNullOrWhiteSpace(item.notes))parts.Add(item.notes);
            foreach(var annotation in (item.annotations??new List<Annotation>()).Take(40)){
                if(annotation==null)continue;
                string text=(annotation.text??"")+"\n"+(annotation.note??"");
                if(!String.IsNullOrWhiteSpace(text))parts.Add(text);
            }
            return String.Join("\n",parts);
        }
        // read_items exact implementation, called by AgentTools.ReadAgentTool in place of the old
        // BuildKnowledgeContext sampling branch. Scope is validated before this call by the tool layer
        // against the effective task scope (original sources plus artifacts created by this task).
        internal Dictionary<string,object> ReadAgentItemsExact(AgentTaskState state,AgentCall call){
            var args=call!=null&&call.args!=null?call.args:new Dictionary<string,object>();
            var ids=AgentTaskState.Get<List<string>>(args,"ids");
            if(ids==null||ids.Count==0||ids.Count>8||ids.Distinct().Count()!=ids.Count)throw new InvalidDataException("read_items 需要 1 至 8 个不重复的资料 ID。");
            int offset=AgentDocumentTools.Number(args,"offset",0,0,AgentReading.MaxOffset);
            int maxChars=AgentDocumentTools.Number(args,"max_chars",AgentReading.DefaultMaxChars,AgentReading.MinMaxChars,AgentReading.MaxMaxChars);
            // Share this turn's result budget across queued reads. Otherwise three parallel exact
            // reads can each record 12k of coverage while CallContents only sends 14k in total.
            if(state!=null&&state.options!=null){
                int used=0,pending=1;
                if(call!=null&&!String.IsNullOrEmpty(call.turnId)){
                    var round=state.calls.Where(c=>c.turnId==call.turnId).ToList();
                    used=round.Where(c=>c!=call&&c.status=="done"&&c.result!=null&&c.result.ContainsKey("text")).Sum(c=>(Convert.ToString(c.result["text"])??"").Length);
                    pending=Math.Max(1,round.Count(c=>(c.tool=="read_items"||c.tool=="read_document")&&(c.status=="queued"||c.status=="running")));
                }
                maxChars=Math.Min(maxChars,Math.Max(AgentReading.MinMaxChars,(state.options.budget-512-used)/pending));
            }
            var sources=new List<AgentReadableSource>();var skipped=new List<string>();var skippedLabels=new List<string>();
            foreach(string id in ids){
                var source=AgentReadSourceText(id);
                if(source.readable&&!source.removed)sources.Add(source);
                else{
                    skipped.Add(id);
                    skippedLabels.Add(AgentReading.DisplayName(source.name.Length==0?id:source.name,32)+" ["+id+"]: "+(String.IsNullOrEmpty(source.reason)?"无法读取正文或笔记":source.reason));
                }
            }
            if(sources.Count==0)throw new InvalidDataException("这些资料没有可读取的正文或笔记："+String.Join("；",skippedLabels));
            // Only the possible page, a one-character lookaround and the existing opening excerpt
            // enter the local worker. Host-side digests remain bound to the full source text.
            var windows=sources.Select(source=>{
                int start=Math.Max(0,Math.Min(offset,source.Length)-1);
                return new {
                    source.id,source.name,source.digest,source.capped,total=source.Length,@base=start,
                    window=source.text.Substring(start,Math.Min(source.Length-start,maxChars+2)),
                    opening=source.text.Substring(0,Math.Min(source.Length,AgentReading.OpeningChars))
                };
            }).ToArray();
            return AgentResearchKernel.RunLocal<Dictionary<string,object>>("read_page",new {
                sources=windows,skipped,skippedLabels,offset,maxChars,requested=ids.Count,domain=AgentReading.DomainReadable
            });
        }
    }
}
