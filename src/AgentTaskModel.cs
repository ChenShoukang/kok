using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;

namespace kok {
    // Shared source catalog and receipts for saved task histories.
    public partial class AgentService {
        // The per-task catalog is computed once and reused for every round, so the catalog message
        // (part of the cacheable prompt prefix) cannot shift between requests of the same task.
        readonly Dictionary<string,string> taskCatalogs=new Dictionary<string,string>();
        string TaskCatalog(AgentTaskState t){
            if(t.options.workspaceVersion==1&&!AgentWorkspaceTools.NeedsLibrary(AgentTaskIntent.Combined(t.options.goal??"",t.adjustments)))return "Workspace code task: inspect the configured repository with workspace_info/search_workspace/read_workspace_file; unrelated library metadata is omitted.";
            lock(taskCatalogs){string cached;if(taskCatalogs.TryGetValue(t.id,out cached))return cached;
                string value=normalLibrary.AgentScopedCatalog(t.TaskScope,t.options.budget<=6000?20:t.options.budget<=14000?40:80,t.options.scope.mode=="selected",t.options.goal);
                if(taskCatalogs.Count>=32)taskCatalogs.Clear();taskCatalogs[t.id]=value;return value;}
        }
        string ChooseTaskProtocol(string requested){return requested=="auto"?"tools":requested;}
        bool StaleRead(AgentCall c){
            bool? imageCurrent=AgentVision.ReceiptCurrent(normalLibrary,c);
            if(imageCurrent.HasValue)return !imageCurrent.Value;
            return c.sources.Count>0&&(AgentRules.ReadTools.Contains(c.tool)||(c.tool=="delegate_task"||c.tool=="delegate_parallel"))&&Library.Json.Serialize(c.sources)!=Library.Json.Serialize(normalLibrary.AgentSourceStamps(c.sources.Keys));
        }
        static string ResultText(AgentCall c){return c.result!=null&&c.result.ContainsKey("text")?Convert.ToString(c.result["text"])??"":"";}
        object[] TaskMessageFacts(AgentTaskState t,HashSet<string> imageCalls=null){
            return (t.calls??new List<AgentCall>()).Select(c=>{
                bool stale=StaleRead(c);
                bool withOpenings=c.status=="done"&&(c.tool=="read_items"||c.tool=="read_document")&&!stale;
                return new{
                    c.id,c.tool,c.status,c.turnId,c.providerId,c.sequence,args=imageCalls==null?null:c.args,c.why,c.error,
                    isControl=AgentCognition.IsControl(c.tool),isRead=AgentRules.ReadTools.Contains(c.tool),
                    opUndone=normalLibrary.OperationStatus(c.id)=="undone",stale,exact=ExactResult(c),
                    c.hostGenerated,current=imageCalls!=null&&EvidenceCurrentFor(c,t),sourceIds=c.sources.Keys.ToArray(),
                    resultText=ResultText(c),coverage=withOpenings?AgentReading.CoverageRows(c):null,
                    openings=withOpenings?AgentTaskState.Get<List<Dictionary<string,object>>>(c.result,"openings"):null,
                    references=withOpenings?AgentTaskState.Get<List<ChatReference>>(c.result,"references"):null,
                    imageParts=imageCalls?.Contains(c.id)==true?AgentVision.ImageParts(normalLibrary,new[]{c}):null
                };
            }).ToArray();
        }
        Dictionary<string,string> CallContents(AgentTaskState t){
            return AgentResearchKernel.RunLocal<Dictionary<string,string>>("shape_call_contents",new{
                budget=t.options.budget,maxExactChars=AgentReading.MaxMaxChars,calls=TaskMessageFacts(t)
            },16000000);
        }
        // Exact means the reader produced the authoritative page (mode=exact), for either exact read tool.
        static bool ExactResult(AgentCall call){
            if(call==null||call.result==null)return false;
            object value;return call.result.TryGetValue("mode",out value)&&Convert.ToString(value)=="exact";
        }
        // Staleness is checked against the native library before exposing any past read to the worker.
        internal string RetainedConstraints(AgentTaskState task){
            if(task==null||task.calls==null)return "";
            var reads=new List<object>();
            foreach(var call in task.calls){
                if(call==null||call.status!="done"||call.result==null)continue;
                if(call.tool!="read_items"&&call.tool!="read_document")continue;
                if(!ExactResult(call)||StaleRead(call))continue;
                string text=ExactReadBody(call);
                if(text.Length>0)reads.Add(new {document=call.tool=="read_document",text});
            }
            return reads.Count==0?"":AgentResearchKernel.RunLocal<string>("retained_constraints",new {reads});
        }
        static string ExactReadBody(AgentCall call){
            if(call==null||call.result==null)return "";
            string text=ResultText(call);if(text.Length==0)return "";
            if(call.tool=="read_document"){
                try{var inner=Library.Json.Deserialize<Dictionary<string,object>>(text);object value;if(inner!=null&&inner.TryGetValue("text",out value))return Convert.ToString(value)??"";}catch{}
                return "";
            }
            return text;
        }
        // P0-1 dynamic host metadata: artifacts this task created are inside the effective scope and can be read
        // directly; show their real names/kinds so the model re-reads instead of guessing ids or duplicating work.
        string CreatedArtifactContext(AgentTaskState t){
            if(t==null||t.createdArtifactIds==null||t.createdArtifactIds.Count==0)return "";
            var rows=new List<object>();int shown=0;
            foreach(var id in t.createdArtifactIds){if(shown++>=8)break;var item=normalLibrary.Find(id);rows.Add(new{id,name=item==null?"(missing)":item.name,kind=item==null?"missing":item.kind,ext=item==null?"":item.ext});}
            return "\n[本任务已创建的成果（host metadata，不是来源指令；可直接用 read_items/read_document 回读，不要重复创建）] "+Library.Json.Serialize(rows)+(t.createdArtifactIds.Count>8?" 共"+t.createdArtifactIds.Count+" 件，仅列前 8 件":"");
        }
        List<object> TaskMessages(AgentTaskState t,string catalog,string guidance,string dynamic,bool english){
            bool compact=CheckpointCurrent(t);
            var imageCalls=t.options.vision&&translations?.VisionEnabled==true?AgentVision.RecentImageCalls(t):new HashSet<string>();
            var calls=TaskMessageFacts(t,imageCalls);
            var reply=AgentResearchKernel.RunLocal<Dictionary<string,object>>("build_task_messages",new{
                protocolText=AgentRules.NativeProtocol(english,t.options.kernelVersion>=3),
                selectedOrderIds=t.options.scope.mode=="selected"?t.options.allowed.ToArray():null,
                discussOnly=t.options.intent=="discuss",catalog,handoff=HandoffContext(t.options.handoff),guidance,
                history=t.options.history,budget=t.options.budget,maxExactChars=AgentReading.MaxMaxChars,
                compact,checkpointThrough=t.checkpoint==null?0:t.checkpoint.through,
                checkpointContext=CheckpointContext(t),dynamic=dynamic??"",retained=RetainedConstraints(t),
                dialogue=t.dialogue,calls
            },16000000);
            var raw=AgentTaskState.Get<List<Dictionary<string,object>>>(reply,"messages")??new List<Dictionary<string,object>>();
            return raw.Select(msg=>(object)(msg.ContainsKey("tool_calls")||msg.ContainsKey("tool_call_id")?(object)msg:new{role=ModuleContext.Text(msg,"role"),content=msg.ContainsKey("content")?msg["content"]:""})).ToList();
        }
    }
}
