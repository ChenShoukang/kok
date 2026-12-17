using System;
using System.Linq;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    public class AgentToolReceipt {public Dictionary<string,object> result;public string stamp;}
    // The native host executes capabilities and records receipts selected by TypeScript task control.
    public sealed partial class AgentTaskEngine {
        public readonly AgentTaskState State;public readonly CancellationTokenSource Cancellation=new CancellationTokenSource();
        // C1: host delivery acceptance hook, called by AgentCognition before a completed task is verified.
        // Null keeps the pre-0.12 behavior (probes and legacy engines).
        public Func<AgentTaskState,string> DeliveryCheck;
        readonly AgentJournal journal;readonly Action changed;readonly Action validate;
        internal Func<AgentTaskState,AgentCall,CancellationToken,Task> PrepareApproval;
        readonly Func<AgentTaskEngine,CancellationToken,Task<AgentModelTurn>> model;
        readonly Func<AgentTaskState,AgentCall,CancellationToken,Task<Dictionary<string,object>>> read;
        readonly Func<AgentTaskState,AgentCall,CancellationToken,Task<AgentToolReceipt>> write;
        readonly Func<AgentTaskState,AgentAction,string,string,AgentCall> prepare;
        readonly Func<AgentCall,bool> evidenceCurrent,historicalEvidence;
        readonly object gate=new object();readonly SemaphoreSlim decisions=new SemaphoreSlim(1,1);
        internal readonly AgentToolHooks Hooks;
        TaskCompletionSource<bool> wake=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);public Task Completion;public bool IsRunning;bool finishTurnForced,forcedRequest,writing;
        public AgentTaskEngine(AgentTaskState state,AgentJournal journal,Action validate,Func<AgentTaskEngine,CancellationToken,Task<AgentModelTurn>> model,Func<AgentTaskState,AgentCall,CancellationToken,Task<Dictionary<string,object>>> read,Func<AgentTaskState,AgentCall,CancellationToken,Task<AgentToolReceipt>> write,Func<AgentTaskState,AgentAction,string,string,AgentCall> prepare,Action changed,Func<AgentCall,bool> evidenceCurrent=null,Func<bool> automaticAllowed=null,Func<AgentCall,bool> historicalEvidence=null,AgentToolHooks hooks=null){State=state;this.journal=journal;this.validate=validate;this.model=model;this.read=read;this.write=write;this.prepare=prepare;this.changed=changed;this.evidenceCurrent=evidenceCurrent??(c=>c.status=="done");this.automaticAllowed=automaticAllowed;this.historicalEvidence=historicalEvidence;Hooks=hooks;}
        internal bool Executed(AgentCall call){return call.status=="done"&&(historicalEvidence==null||historicalEvidence(call));}
        // M0-4 middleware seams. With Hooks null every helper returns before touching state, so the
        // default execution path and its journal events stay byte-identical.
        bool Blocked(AgentCall call){
            var hook=Hooks==null?null:Hooks.BeforeToolCall;
            if(hook==null)return false;
            string reason=hook(this,call);
            if(String.IsNullOrWhiteSpace(reason))return false;
            Emit("tool.failed",new{callId=call.id,kind="blocked",message=reason,retryable=false});
            return true;
        }
        Dictionary<string,object> Patched(AgentCall call,Dictionary<string,object> result){
            var hook=Hooks==null?null:Hooks.AfterToolCall;
            if(hook==null)return result;
            var patched=hook(this,call,result);
            return patched??result;
        }
        public AgentEvent Emit(string kind,object data){lock(gate){
            var execution=AgentTaskControl.Transition(State,kind,data);
            var e=journal.Append(State.id,kind,data,State.options.sessionId,State.options.goal.Substring(0,Math.Min(48,State.options.goal.Length)),execution?.status??State.status,execution);State.Apply(e);if(kind=="assistant.reply")ClearStream();if(changed!=null)changed();return e;
        }}
        public void Start(){if(IsRunning)throw new InvalidOperationException("Agent 正在处理，请等待或停止当前任务。");if(State.Terminal)throw new InvalidOperationException("任务已结束，请开始新任务。");IsRunning=true;Completion=Run();}
        public void Stop(){Cancellation.Cancel();InterruptStream("cancelled");Signal();}
        public T ReadSnapshot<T>(Func<T> read){lock(gate)return read();}
        void Signal(){lock(gate){var previous=wake;wake=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);previous.TrySetResult(true);}}
        async Task Wait(Task pending){using(Cancellation.Token.Register(()=>Signal())){await pending;Cancellation.Token.ThrowIfCancellationRequested();}}
        public void Adjust(string text){lock(gate){
            validate();
            if(!IsRunning||String.IsNullOrWhiteSpace(text)||State.adjustments.Sum(t=>t.Length)+text.Length>400)throw new InvalidDataException("本次补充要求最多 400 字符。");
            Emit("task.adjusted",new{text=text.Trim()});
            foreach(var call in State.calls.Where(c=>c.status=="pending").ToList())Emit("tool.skipped",new{callId=call.id,reason="superseded"});
            Signal();
        }}
        const int MaxQueuedInputs=8,MaxQueuedInputChars=8000,MaxInputText=2000;
        // Pi-style native queues: steering enters the next turn boundary without cancelling the in-flight
        // model request; follow-up continues the same task only when the run would otherwise finish.
        // Adjust stays the separate urgent-correction path (it still cancels pending proposals).
        public void EnqueueInput(string text,string mode,string proposalId=null){
            if(!IsRunning)throw new InvalidOperationException("任务未在运行，无法加入队列。");
            validate();text=(text??"").Trim();mode=(mode??"").Trim();
            if(mode!="steer"&&mode!="follow")throw new InvalidDataException("输入类型无效。");
            if(text.Length==0||text.Length>MaxInputText)throw new InvalidDataException("补充输入不能为空且最多 2000 字符。");
            lock(gate){
                if(!IsRunning||Cancellation.IsCancellationRequested)throw new InvalidOperationException("任务未在运行，无法加入队列。");
                var queued=State.QueuedInputs;if(queued.Count>=MaxQueuedInputs)throw new InvalidDataException("待处理输入最多 8 条。");
                if(queued.Sum(i=>i.text.Length)+text.Length>MaxQueuedInputChars)throw new InvalidDataException("待处理输入总长度不能超过 8000 字符。");
                string keepTool=null;
                if(!String.IsNullOrEmpty(proposalId)){
                    var proposal=State.calls.FirstOrDefault(c=>c.id==proposalId&&c.status=="pending"&&c.steering==State.steerVersion);
                    if(mode!="steer"||String.IsNullOrEmpty(State.options.revisionSpreadsheetId)||queued.Any(i=>i.mode=="steer")||
                        proposal==null||proposal.tool!="edit_spreadsheet"&&proposal.tool!="replace_document_text")
                        throw new InvalidDataException("预览已更新，请重新选择。");
                    keepTool=proposal.tool=="edit_spreadsheet"?"replace_document_text":"edit_spreadsheet";
                }
                Emit("input.queued",new{inputId=Guid.NewGuid().ToString("N"),text,mode,keepTool});
                if(mode=="steer"&&!String.IsNullOrEmpty(State.options.revisionSpreadsheetId))Signal();
            }
        }
        internal bool ConsumeSteering(AgentTaskState task){return ConsumeInput(task,"steer");}
        internal bool ConsumeFollowUp(AgentTaskState task){return ConsumeInput(task,"follow");}
        bool ConsumeInput(AgentTaskState task,string mode,string inputId=null){lock(gate){
            var item=(task??State).QueuedInputs.FirstOrDefault(i=>i.mode==mode&&(inputId==null||i.id==inputId));
            if(item==null)return false;
            if(mode=="steer"&&!String.IsNullOrEmpty(State.options.revisionSpreadsheetId)){
                // Persist consumption and new instructions together so replay cannot lose a correction.
                Emit("task.adjusted",new{text=item.text,inputId=item.id,item.keepTool});
                RetireObsoleteRequirementProposals();
                return true;
            }
            Emit("input.consumed",new{inputId=item.id,mode=item.mode,turnId=(string)null});
            // task.adjusted is the proven injection path: user dialogue row, steerVersion++, plan and
            // verification invalidation, grant revocation. No tool.skipped: steering never cancels tools.
            Emit("task.adjusted",new{text=item.text});
            return true;
        }}
        internal void RestoreQueuedInputs(string reason){lock(gate){
            var queued=State.QueuedInputs;if(queued.Count==0)return;
            Emit("input.restored",new{inputIds=queued.Select(i=>i.id).ToArray(),reason});
        }}
        public async Task Decide(string callId,bool approve,bool batch=false,bool grant=false,bool automatic=false){
            await decisions.WaitAsync();
            try{
                AgentCall call;
                lock(gate){
                    validate();Cancellation.Token.ThrowIfCancellationRequested();
                    RetireObsoleteRequirementProposals();
                    call=State.calls.FirstOrDefault(c=>c.id==callId);
                    // A stale preview was already retired above. Never start it or record another decision.
                    if(State.SupersededProposal(call))return;
                    var decision=AgentTaskControl.Approval(State,call,IsRunning,approve,batch,grant,automatic,automaticAllowed?.Invoke()==true);
                    decision.Check();
                    if(decision.action=="wait")return;
                    if(decision.action=="reject"){RevokeGrants("rejected");Emit("tool.skipped",new{callId=call.id,reason="user"});return;}
                    if(decision.action!="apply"||String.IsNullOrEmpty(decision.approval)||call==null||call.status!="pending")
                        throw new InvalidOperationException("请先继续任务并重新确认操作。");
                    if(automatic&&automaticAllowed?.Invoke()!=true)return;
                    if(decision.targets!=null&&automaticAllowed?.Invoke()!=true)throw new AgentFailure("approval","此操作不能授予本任务许可。");
                    // A before-call hook can revise the task and retire this write while we hold the gate.
                    if(Blocked(call)||call.status!="pending")return;
                    journal.CheckCapacity(State.id,600000);
                    if(decision.grantId!=null)Emit("approval.used",new{grantId=decision.grantId,callId=call.id});
                    if(decision.targets!=null)Emit("approval.granted",new{grant=new AgentApprovalGrant{id=Guid.NewGuid().ToString("N"),tool=call.tool,ids=decision.targets.ToList(),steering=State.steerVersion}});
                    writing=true;
                    Emit("tool.started",new{callId=call.id,approval=decision.approval});
                }
                bool applied=false;try{var receipt=await write(State,call,Cancellation.Token);var result=Patched(call,receipt.result);Emit("tool.completed",new{callId=call.id,result,stamp=receipt.stamp});applied=true;}
                catch(OperationCanceledException){throw;}catch(Exception error){RevokeGrants("failed");var f=AgentFailure.Classify(error);var toolFailure=error as AgentToolFailure;Emit("tool.failed",new{callId=call.id,kind=f.kind,message=f.Message,retryable=false,result=toolFailure==null?null:toolFailure.result});}
                // Spreadsheet receipts already verify the saved cells through the workbook reader.
                if(applied&&State.options.kernelVersion>=3&&read!=null&&!SpreadsheetTools.IsWrite(call.tool)){
                    // This is an actual host read, with its own durable outcome; afterText is never a read receipt.
                    // P0-1: createdAtifact receipts are read back too, so the model (and delivery acceptance) sees
                    // the real saved content instead of guessing; scope validation uses the updated task scope.
                    var readback=new List<string>();
                    if(call.changes!=null)readback.AddRange(call.changes.Select(change=>change.id));
                    string artifactId=AgentTaskState.ArtifactId(call);if(artifactId!=null)readback.Add(artifactId);
                    // P0-3: in-place edits (replace_document_text / edit_presentation) are read back too so delivery
                    // acceptance can prove the changed content; the edited id never grants any extra scope.
                    string editTargetId=AgentTaskState.EditTargetId(call);if(editTargetId!=null&&State.InScope(editTargetId))readback.Add(editTargetId);
                    var ids=readback.Where(id=>!String.IsNullOrEmpty(id)).Distinct().ToList();
                    if(ids.Count>0)try{string why=artifactId!=null?"Host read-back after approved artifact creation":editTargetId!=null?"Host read-back after approved in-place edit":"Host read-back after approved metadata write";for(int n=0;n<ids.Count;n+=8){var back=prepare(State,new AgentAction{tool="read_items",args=new Dictionary<string,object>{{"ids",ids.Skip(n).Take(8).ToList()}},why=why},call.turnId,null);back.hostGenerated=true;Emit("tool.proposed",new{call=back});await ReadCall(back);}}
                    catch(OperationCanceledException){throw;}catch(AgentFailure f){Emit("task.note",new{text="Automatic read-back unavailable: "+f.Message});}
                    catch{Emit("task.note",new{text="Automatic read-back unavailable. Read the changed sources before completing."});}
                }
            }finally{
                lock(gate){writing=false;Signal();}
                decisions.Release();
            }
        }
        // Proposal rejected by policy/validation before execution: recorded like any other failed call so the
        // model sees the reason in the next tool result. Never executed and never blocks the run loop.
        static AgentCall RejectedProposal(AgentAction action,string turnId,string providerId,string kind,string message){
            return new AgentCall{id=Guid.NewGuid().ToString("N"),providerId=providerId,turnId=turnId,tool=action==null?null:action.tool,args=action==null||action.args==null?new Dictionary<string,object>():action.args,why=action==null?null:action.why,status="failed",errorKind=kind,error=message??"",retryable=false};
        }
        async Task ReadCall(AgentCall call){
            Cancellation.Token.ThrowIfCancellationRequested();validate();journal.CheckCapacity(State.id,70000);
            // Control tools (update_plan/finish_task) are host task-control, not middleware-executed tools.
            bool hooked=!AgentCognition.IsControl(call.tool);
            if(hooked&&Blocked(call))return;
            Emit("tool.started",new{callId=call.id});
            try{var result=AgentCognition.IsControl(call.tool)?AgentCognition.Run(this,call,evidenceCurrent):await read(State,call,Cancellation.Token);Cancellation.Token.ThrowIfCancellationRequested();validate();if(hooked&&Hooks!=null&&Hooks.AfterToolCall!=null)result=Patched(call,result);if(result.ContainsKey("_sourceStamps")){Emit("tool.sources",new{callId=call.id,sources=result["_sourceStamps"]});result.Remove("_sourceStamps");}if(result.ContainsKey("resultRef"))Emit("tool.reused",new{callId=call.id,resultRef=result["resultRef"]});else Emit("tool.completed",new{callId=call.id,result=result});}
            catch(OperationCanceledException){throw;}catch(Exception error){var f=AgentFailure.Classify(error);Emit("tool.failed",new{callId=call.id,kind=f.kind,message=f.Message,retryable=f.retryable});}
        }
        async Task Run(){
            try{
                validate();Emit("task.running",new{});
                lock(gate){
                    RetireObsoleteRequirementProposals();
                    var recovery=AgentTaskControl.Recover(State);recovery.Check();
                    foreach(var id in recovery.ids)Emit("tool.retry",new{callId=id});
                }
                while(true){
                    validate();Cancellation.Token.ThrowIfCancellationRequested();
                    AgentTaskStep step;Task pending=null;
                    lock(gate){
                        step=AgentTaskControl.Next(State,forcedRequest,writing,State.grants.Count>0&&automaticAllowed?.Invoke()==true);
                        step.Check();
                        if(step.action=="wait"){
                            if(step.waitingForUser&&State.status!="waiting")Emit("task.waiting",new{});
                            pending=wake.Task;
                        }
                    }
                    switch(step.action){
                        case "read":
                            Emit("task.phase",new{phase="阅读资料"});
                            foreach(var group in step.groups){
                                var calls=ReadSnapshot(()=>group.Select(id=>State.calls.First(call=>call.id==id)).ToArray());
                                await Task.WhenAll(calls.Select(ReadCall));
                            }
                            continue;
                        case "retry_read":Emit("tool.retry",new{callId=step.id});continue;
                        case "repair_read":{
                            var failed=State.calls.First(c=>c.id==step.id);
                            var action=new AgentAction{tool="read_items",args=new Dictionary<string,object>{{"ids",new[]{ModuleContext.Text(failed.args,"id")}}},why="原文读取范围无效，从同一份资料的开头重新读取。"};
                            var back=prepare(State,action,failed.turnId,null);
                            back.hostGenerated=true;back.repairFor=failed.id;Emit("tool.proposed",new{call=back});continue;
                        }
                        case "approve":await Decide(step.id,true,automatic:true);continue;
                        case "wait":await Wait(pending);continue;
                        case "steer":if(ConsumeInput(State,"steer",step.id))forcedRequest=true;continue;
                        case "follow":ConsumeInput(State,"follow",step.id);continue;
                        case "finish":Emit("task.completed",new{limited=false,outcome=step.outcome});return;
                        case "limit":RestoreQueuedInputs("limited");Emit("task.completed",new{limited=true});return;
                        case "model":forcedRequest=false;break;
                        default:throw new AgentFailure("runtime","TypeScript 任务状态或审批数据无效。");
                    }
                    journal.CheckCapacity(State.id,600000);Emit("task.phase",new{phase="生成方案"});int steering=State.steerVersion;
                    var turn=await model(this,Cancellation.Token);Cancellation.Token.ThrowIfCancellationRequested();validate();
                    if(steering!=State.steerVersion){InterruptStream("superseded");Emit("request.discarded",new{reason="new user instructions"});continue;}
                    string turnId=Guid.NewGuid().ToString("N");
                    var sources=State.calls.Where(c=>c.status=="done"&&c.result!=null).SelectMany(c=>AgentTaskState.Get<List<ChatReference>>(c.result,"references")??new List<ChatReference>()).Select(r=>r.fileId).Where(id=>id!=null&&State.InScope(id)).Distinct().ToList();
                    var proposals=new List<AgentCall>();
                    for(int n=0;n<turn.reply.actions.Count;n++){
                        var action=turn.reply.actions[n];string providerId=n<turn.providerIds.Count?turn.providerIds[n]:null;
                        // P1 safety net: a proposal refused by the tool allow-list (policy) or by its own
                        // parameter validation is recorded as a durable failed call instead of aborting the
                        // whole task. The next model round can reroute or finish partial; unknown exceptions
                        // still propagate so real bugs are never hidden.
                        try{
                            var proposed=prepare(State,action,turnId,providerId);
                            if(proposed.status=="pending"&&PrepareApproval!=null)await PrepareApproval(State,proposed,Cancellation.Token);
                            proposed.requirementRevision=State.RequirementRevision;proposals.Add(proposed);
                        }
                        catch(FormatException error){proposals.Add(RejectedProposal(action,turnId,providerId,"validation",error.Message));}
                        catch(AgentFailure failure)when(failure.kind=="policy"||failure.kind=="validation"){proposals.Add(RejectedProposal(action,turnId,providerId,failure.kind,failure.Message));}
                    }
                    Cancellation.Token.ThrowIfCancellationRequested();validate();
                    if(steering!=State.steerVersion){InterruptStream("superseded");Emit("request.discarded",new{reason="new user instructions"});continue;}
                    Emit("assistant.reply",new{text=turn.reply.reply,turnId=turnId,done=turn.reply.done,sources=sources,steering=steering});
                    foreach(var call in proposals){
                        Emit("tool.proposed",new{call=call});
                        if(call.status=="failed")Emit("tool.failed",new{callId=call.id,kind=call.errorKind,message=call.error,retryable=false});
                    }
                    // FinishTurn runs after the reply and its proposals. "continue" may force exactly one
                    // extra model request per task, and only when nothing queued/pending needs execution
                    // first; verification/approval/completion rules still run on the next iteration.
                    if(Hooks!=null&&Hooks.FinishTurn!=null){
                        string decision=Hooks.FinishTurn(this,turn);
                        if(!finishTurnForced&&decision=="continue"&&!State.calls.Any(c=>c.status=="pending"||c.status=="queued"||c.status=="running")){finishTurnForced=true;forcedRequest=true;continue;}
                    }
                }
            }catch(OperationCanceledException){try{InterruptStream("cancelled");RevokeGrants("stopped");RestoreQueuedInputs("aborted");Emit("task.stopped",new{});}catch{}}
            catch(Exception error){var f=AgentFailure.Classify(error);try{InterruptStream("failed");RevokeGrants("failed");bool limited=f.kind=="budget"&&State.requests>=State.options.requestLimit;RestoreQueuedInputs(limited?"limited":"failed");if(limited)Emit("task.completed",new{limited=true});else Emit("task.failed",new{kind=f.kind,message=f.Message,retryable=f.retryable});}catch{State.status="failed";State.error="任务记录保存失败，未继续执行。";State.retryable=false;}}
            finally{IsRunning=false;Signal();if(changed!=null)changed();}
        }
    }
}
