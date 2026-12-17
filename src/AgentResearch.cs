using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    public partial class TranslationService {
        // Not exposed to the web UI or logs; consumed only by the native worker port over stdin.
        internal Dictionary<string,object> ResearchConnection(){
            AiConfig c=ConfigSnapshot();Uri address=Endpoint(c.endpoint);
            if(String.IsNullOrWhiteSpace(c.model))throw new InvalidDataException("请先配置 AI 服务和模型。");
            string endpoint=address.AbsoluteUri;
            endpoint=endpoint.Substring(0,endpoint.Length-"/chat/completions".Length);
            return new Dictionary<string,object>{{"endpoint",endpoint},{"model",c.model},{"apiKey",ReadKey(c)}};
        }
    }
    internal sealed class AgentResearchCall {public string interruptId,name;public Dictionary<string,object> args;}
    public partial class AgentService {
        sealed class ResearchSession {public AgentTaskEngine engine;public AgentResearchKernel kernel;}
        readonly Dictionary<string,ResearchSession> researchSessions=new Dictionary<string,ResearchSession>();
        readonly object researchGate=new object();
        AgentResearchKernel ResearchKernel(AgentTaskEngine engine){lock(researchGate){
            ResearchSession found;if(researchSessions.TryGetValue(engine.State.id,out found)&&found.engine==engine)return found.kernel;
            if(found!=null)found.kernel.Dispose();
            var session=new ResearchSession{engine=engine,kernel=new AgentResearchKernel(appDir)};researchSessions[engine.State.id]=session;
            return session.kernel;
        }}
        void CloseResearchKernel(AgentTaskEngine engine){lock(researchGate){ResearchSession found;if(researchSessions.TryGetValue(engine.State.id,out found)&&found.engine==engine){researchSessions.Remove(engine.State.id);found.kernel.Dispose();}}}
        void StopResearchKernels(){lock(researchGate){foreach(var session in researchSessions.Values)session.kernel.Dispose();researchSessions.Clear();}}
        internal static bool ResearchRuntime(AgentTaskState state){return state!=null&&state.options!=null&&(state.options.runtime=="research"||state.options.runtime=="deepagents");}
        object ResearchToolResult(AgentTaskState task,AgentCall call){
            string id=call.result!=null&&call.result.ContainsKey("id")?Convert.ToString(call.result["id"]):"";
            var reads=task.calls.Where(c=>c.hostGenerated&&c.status=="done"&&c.sequence>call.sequence&&(c.repairFor==call.id||c.sources.ContainsKey(id))&&EvidenceCurrentFor(c,task)).Select(c=>new{kok_call_id=c.id,c.tool,result=c.result}).ToArray();
            var result=AgentVideoProjectTools.IsCandidate(call.tool)&&call.result!=null
                ?call.result.Where(pair=>pair.Key!="recognizedTrack"&&pair.Key!="translatedTrack").ToDictionary(pair=>pair.Key,pair=>pair.Value):call.result;
            return new{kok_call_id=call.id,call.tool,status=call.status,result,error=call.error,errorKind=call.errorKind,hostReadBacks=reads};
        }
        object ProgressFacts(AgentTaskState task){
            if(task.options.businessVersion<1)return new object[0];
            int after=task.events.Where(e=>e.kind=="task.adjusted"||e.kind=="task.continued"||e.kind=="task.requirements_updated").Select(e=>e.sequence).DefaultIfEmpty(0).Max();
            var tail=task.calls.Where(c=>!c.hostGenerated&&(!AgentCognition.IsControl(c.tool)||AgentRequirementUpdates.IsTool(c.tool))&&c.sequence>after).Reverse().Take(8).ToArray();
            if(tail.Length<2||!tail.Skip(1).Take(3).Any(c=>c.tool==tail[0].tool))return new object[0];
            return Enumerable.Reverse(tail).Select(c=>new{tool=c.tool??"",turnId=c.turnId??c.id,failed=c.status=="failed",
                current=c.status=="done"&&EvidenceCurrentFor(c,task),fingerprint=Library.StudyHash(new{c.args,c.result,c.sources,c.status,c.errorKind,c.error})}).ToArray();
        }
        async Task<AgentModelTurn> RunResearchModel(AgentTaskEngine engine,CancellationToken token){
            var task=engine.State;ValidateTask(task);token.ThrowIfCancellationRequested();
            var checkpoint=task.researchCheckpoint;
            var input=translations.ResearchConnection();input["type"]="step";input["taskId"]=task.id;
            input["progressFacts"]=ProgressFacts(task);
            input["hold"]=task.calls.Any(c=>c.steering==task.steerVersion&&(c.status=="undone"||c.status=="skipped"&&!task.SupersededProposal(c)
                ||c.tool=="browser_action"&&c.status=="failed"&&c.result!=null&&AgentTaskState.Get<bool>(c.result,"actionApplied")));
            input["contextTokens"]=task.options.contextTokens;input["outputLimit"]=Math.Min(8000,Math.Max(4000,ReserveTokens(task)));
            var spec=AgentContracts.Task(task);var capabilities=AgentContracts.Capabilities(normalLibrary,appDir);
            input["protocolVersion"]=1;input["taskSpec"]=spec;input["assets"]=AgentContracts.Assets(task,normalLibrary);input["capabilities"]=capabilities;
            var o=task.options;bool visionEnabled=o.vision&&translations.VisionEnabled;
            input["systemPrompt"]=o.workspaceVersion==1?AgentCodeDelivery.Instructions(task):AgentDeliveryRules.Instructions(task);
            input["guidance"]=new {
                updates=o.requirementsVersion==1,specRevision=task.SpecRevision,userRevision=task.adjustments.Count,
                deliverables=Library.Json.Serialize(spec.deliverables),latestUser=task.adjustments.LastOrDefault()??o.goal,
                continuation=AgentContinuation.Guidance(o)??"",catalog=TaskCatalog(task)??"",project=o.projectBrief??"",workflow=o.workflowGuidance??"",
                instruction=o.instruction??"",personalSkill=!String.IsNullOrEmpty(o.personalSkillId),
                habits=o.useMemory?Memories.List().Where(r=>r.kind=="habit").Select(r=>r.text).ToArray():new string[0],
                availability=Library.Json.Serialize(capabilities.Where(c=>spec.capabilities.Contains(c.id)).ToArray()),
                remaining=o.requestLimit-task.requests,visionRequested=o.vision,visionEnabled
            };
            var visualReads=visionEnabled?AgentVision.RecentImageCalls(task):new HashSet<string>();
            var frames=visualReads.Count==0?new List<AgentVision.Attachment>():
                await Task.Run(()=>AgentVision.Attachments(normalLibrary,task.calls.Where(call=>visualReads.Contains(call.id)),token),token);
            if(frames.Count>0)input["visionFrames"]=frames;
            input["tools"]=TaskTools(task).Where(t=>t.Name!="finish_task"&&t.Name!="delegate_task"&&t.Name!="delegate_parallel").Select(t=>t.Schema()).ToArray();
            if(o.businessVersion>=1&&o.allowedToolsAuto&&o.businessEnvironment.discovery){
                var loaded=task.events.Where(e=>e.kind=="task.note"&&ModuleContext.Text(e.data,"category")=="discovery"&&AgentTaskState.Get<int>(e.data,"steering")==task.steerVersion)
                    .SelectMany(e=>AgentTaskState.Get<string[]>(e.data,"names")??new string[0]);
                input["deferredTools"]=AgentBusinessCore.Plan(o,task.adjustments).deferred.Except(loaded).ToArray();
            }
            if(checkpoint!=null)input["resumeTools"]=(AgentTaskState.Get<List<AgentResearchCall>>(checkpoint,"calls")??new List<AgentResearchCall>()).Select(c=>AgentRules.Tools.FirstOrDefault(t=>t.Name==c.name)).Where(t=>t!=null&&t.Name!="finish_task").Select(t=>t.Schema()).ToArray();
            if(task.plan.Count>0||o.businessVersion>=1)input["executionPlan"]=new {
                revision=task.planRevision,pairedRevision=!String.IsNullOrEmpty(o.revisionSpreadsheetId),
                automatic=task.plan.Count==0||task.automaticPlan,
                current=task.PlanCurrent, steps=task.plan,
                receipts=task.calls.Where(c=>!AgentCognition.IsControl(c.tool)&&c.status=="done"&&engine.Executed(c))
                    .Reverse().Take(24).Select(c=>new { kok_call_id=c.id,c.tool,c.hostGenerated,current=EvidenceCurrentFor(c,task),
                        verified=c.result!=null&&Object.Equals(c.result.ContainsKey("readBackVerified")?c.result["readBackVerified"]:null,true),
                        conditionVerified=c.result!=null&&c.result.ContainsKey("conditionVerified")&&Object.Equals(c.result["conditionVerified"],true),
                        outputId=AgentTaskState.ArtifactId(c)??AgentTaskState.EditTargetId(c),sources=c.sources.Keys.ToArray() }).Reverse().ToArray()
            };
            var messages=new List<object>();var resume=new Dictionary<string,object>();
            int previousSteering=checkpoint==null?0:AgentTaskState.Get<int>(checkpoint,"steering");
            if(checkpoint==null){
                foreach(var history in task.options.history??new List<ChatTurn>())messages.Add(new{role=history.role=="user"?"user":"assistant",content=history.content});
                messages.Add(new{role="user",content=task.options.goal});
            }else{
                input["snapshot"]=checkpoint.ContainsKey("snapshot")?checkpoint["snapshot"]:null;
                input["followThrough"]=previousSteering==task.steerVersion&&AgentTaskState.Get<string>(checkpoint,"kind")=="continue";
                foreach(var call in AgentTaskState.Get<List<AgentResearchCall>>(checkpoint,"calls")??new List<AgentResearchCall>()){
                    var native=task.calls.LastOrDefault(c=>c.providerId==call.interruptId);
                    resume[call.interruptId]=native==null?(object)new{status="superseded",text="The user changed requirements before this proposal was executed. Nothing was applied."}:
                        ResearchToolResult(task,native);
                }
                if(AgentTaskState.Get<string>(checkpoint,"kind")=="final"){
                    var rejected=task.calls.LastOrDefault(c=>c.tool=="finish_task"&&c.providerId=="research-final"&&c.status=="failed");
                    if(rejected!=null)messages.Add(new{role="user",content="[Host delivery verification] "+rejected.error+" Repair only the named missing item. Preserve the existing sources and saved artifacts."});
                }
            }
            foreach(string adjustment in task.adjustments.Skip(previousSteering))messages.Add(new{role="user",content=adjustment});
            input["messages"]=messages;input["resume"]=resume;
            var estimates=new Dictionary<string,Tuple<int,int,double>>();
            var result=await ResearchKernel(engine).Step(input,started=>{
                lock(budgetGate){
                    ValidateTask(task);token.ThrowIfCancellationRequested();var root=BudgetOwner(engine);
                    if(task.requests>=task.options.requestLimit||root.State.requests>=root.State.options.requestLimit)throw new AgentFailure("budget","已达到本次请求上限。");
                    if(frames.Count>0&&!translations.VisionEnabled)
                        throw new AgentFailure("permission","视觉输入已在 AI 设置中关闭，请继续任务以更新可用资料。",true);
                    if(frames.Any(frame=>!task.InScope(frame.sourceId)||!AgentVision.AttachmentCurrent(normalLibrary,frame)))
                        throw new AgentFailure("source_changed","视觉资料已有变化，请重新读取后继续。",true);
                    string id=AgentTaskState.Get<string>(started,"requestId");
                    int estimate=Math.Max(1,AgentTaskState.Get<int>(started,"inputCharacters")*2),output=AgentTaskState.Get<int>(started,"outputLimit");
                    // Reserve image input separately from text. Usage from the provider replaces this estimate when available.
                    string model=ModuleContext.Text(input,"model");
                    int imageEstimate=AgentTaskState.Get<int>(started,"inputImages")*(model.StartsWith("gpt-4o-mini",StringComparison.OrdinalIgnoreCase)?37000:4096);
                    int bound=estimate+imageEstimate;
                    double reserve=(bound*task.options.inputRate+output*task.options.outputRate)/1000000d;
                    if(root.State.options.costLimit>0&&root.State.cost+reserve>root.State.options.costLimit)throw new AgentFailure("budget","本次费用额度不足以开始下一轮。");
                    LiveEvaluationBudget.Spend();estimates[id]=Tuple.Create(bound,output,reserve);
                    RequestEvent(engine,"request.started",new{requestId=id,attempt=1,inputEstimate=bound,inputBound=bound,estimateMethod=imageEstimate>0?"deepagents-text-plus-vision-estimate-v1":"deepagents-json-characters-upper-bound-v1",outputLimit=output,reserve,protocol="deepagents",purpose="model"});engine.BeginStream(id,"tools");
                }
            },message=>{
                string type=AgentTaskState.Get<string>(message,"type");
                if(type=="auto_plan")engine.Emit("task.plan",new{automatic=true,steering=task.steerVersion,steps=message["steps"]});
                else if(type=="progress")engine.Emit("task.note",new{category="progress",action=ModuleContext.Text(message,"action"),repeats=AgentTaskState.Get<int>(message,"repeats")});
                else if(type=="discovery"){
                    var names=AgentTaskState.Get<string[]>(message,"names")??new string[0];
                    engine.Emit("task.note",new{category="discovery",steering=task.steerVersion,names,text=names.Length==0?"未找到匹配的可用工具。":"找到工具 · "+String.Join(" / ",names)});
                }else if(type=="delta"){
                    string text=AgentTaskState.Get<string>(message,"text");engine.StreamDelta(text);Notify("agentDelta",new{jobId=task.id,text,format="tools",request=task.requests});
                }else if(type=="context_projected"){
                    engine.Emit("task.note",new{category="context_projection",savedCharacters=AgentTaskState.Get<int>(message,"savedCharacters"),duplicates=AgentTaskState.Get<int>(message,"duplicates")});
                }else if(type=="model_finished"){
                    string id=AgentTaskState.Get<string>(message,"requestId");Tuple<int,int,double> estimate;
                    if(!estimates.TryGetValue(id,out estimate))return;
                    bool estimated=AgentTaskState.Get<bool>(message,"estimated");
                    int incoming=estimated?estimate.Item1:AgentTaskState.Get<int>(message,"inputTokens"),outgoing=estimated?estimate.Item2:AgentTaskState.Get<int>(message,"outputTokens");
                    RequestEvent(engine,"request.usage",new{requestId=id,inputTokens=incoming,outputTokens=outgoing,cachedTokens=AgentTaskState.Get<int>(message,"cachedTokens"),estimated,cost=(incoming*task.options.inputRate+outgoing*task.options.outputRate)/1000000d,reserve=estimate.Item3,purpose="model"});
                    RequestEvent(engine,"request.finished",new{requestId=id,attempt=1,outcome=AgentTaskState.Get<string>(message,"outcome"),httpStatus=AgentTaskState.Get<int>(message,"httpStatus"),durationMs=AgentTaskState.Get<int>(message,"durationMs"),firstTextMs=AgentTaskState.Get<int>(message,"firstTextMs"),errorKind=AgentTaskState.Get<string>(message,"errorKind")});
                }
            },token);
            var nativeCalls=AgentTaskState.Get<List<AgentResearchCall>>(result,"calls")??new List<AgentResearchCall>();
            if(!AgentTaskState.Get<bool>(result,"stopped"))engine.Emit("research.checkpoint",new{snapshot=result["snapshot"],calls=nativeCalls,kind=AgentTaskState.Get<string>(result,"kind"),steering=task.steerVersion});
            var turn=new AgentModelTurn{protocol="tools",reply=new AgentReply{reply=AgentTaskState.Get<string>(result,"text")??"",done=false}};
            if(AgentTaskState.Get<string>(result,"kind")=="continue")return turn;
            if(nativeCalls.Count>0){
                foreach(var request in nativeCalls){
                    var args=request.args??new Dictionary<string,object>();string why=args.ContainsKey("why")?Convert.ToString(args["why"]):"研究任务所需的资料读取或成果操作。";args.Remove("why");
                    turn.reply.actions.Add(new AgentAction{tool=request.name,args=args,why=why});turn.providerIds.Add(request.interruptId);
                }
                if(String.IsNullOrWhiteSpace(turn.reply.reply))turn.reply.reply="正在处理资料与研究结果。";
            }else{
                bool unresolved=AgentTaskState.Get<bool>(result,"partial")||task.calls.Any(c=>!AgentCognition.IsControl(c.tool)&&c.status!="done"&&!task.SupersededProposal(c)&&!(c.status=="failed"&&(task.FailureResolved(c)||AgentCodeDelivery.Resolved(normalLibrary,task,c))))||AgentCommandJobs.ActiveFor(normalLibrary,task.id);
                var evidence=task.calls.Where(c=>!AgentCognition.IsControl(c.tool)&&c.status=="done"&&EvidenceCurrentFor(c,task)).OrderByDescending(c=>c.sequence).Take(12).Select(c=>c.id).ToArray();
                string summary=String.IsNullOrWhiteSpace(turn.reply.reply)?"研究已结束，请查看工具结果与保存的成果。":turn.reply.reply;
                if(summary.Length>1200)summary=summary.Substring(0,1199)+"…";
                turn.reply.actions.Add(new AgentAction{tool="finish_task",why="宿主自动核对实际研究结果与已保存成果。",args=Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(new{status=AgentTaskState.Get<bool>(result,"needsInput")?"needs_input":unresolved?"partial":"completed",summary,checks=evidence.Length==0?new object[0]:new object[]{new{claim="已核对当前工具结果与交付文件",evidence}}}))});
                turn.providerIds.Add("research-final");
            }
            return turn;
        }
    }
}
