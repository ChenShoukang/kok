using System;
using System.Collections.Generic;
using System.Linq;

namespace kok {
    public sealed class AgentExecutionState {
        public string status,phase,error,errorKind;
        public bool retryable,cancelRequested;
    }

    internal sealed class AgentTaskStep {
        public string action,id,kind,message,outcome,grantId,approval;
        public bool retryable,waitingForUser,eligible;
        public string[] ids,targets;
        public string[][] groups;

        internal void Check(){
            if(action!="fail")return;
            if(kind=="state")throw new InvalidOperationException(message);
            throw new AgentFailure(kind,message,retryable);
        }
    }

    internal sealed class AgentTaskReadiness {
        public bool resumable,respondable;
    }

    internal static class AgentTaskControl {
        static readonly HashSet<string> LifecycleEvents=new HashSet<string>(new[]{
            "task.created","task.running","task.phase","task.waiting","task.paused","task.stopped","task.failed",
            "task.cancel_requested","task.cancelled","task.completed","task.continued","task.adjusted",
            "task.requirements_updated","task.review_invalidated","tool.undone"
        });
        static readonly HashSet<string> ExternalApprovals=new HashSet<string>(new[]{
            "mcp_call","delegate_task","delegate_parallel","run_code","start_command_job","render_presentation","web_search","fetch_url"
        });

        static AgentExecutionState Lifecycle(AgentTaskState task){
            return new AgentExecutionState{status=task.status,phase=task.phase??"",error=task.error??"",errorKind=task.errorKind??"",
                retryable=task.retryable,cancelRequested=task.cancelRequested};
        }

        internal static AgentExecutionState Transition(AgentTaskState task,string kind,object data){
            if(!LifecycleEvents.Contains(kind))return null;
            var fields=Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(data));
            return AgentResearchKernel.Control<AgentExecutionState>(new{
                operation="transition",state=Lifecycle(task),@event=kind,verified=task.verification!=null,
                phase=AgentTaskState.Get<string>(fields,"phase"),outcome=AgentTaskState.Get<string>(fields,"outcome"),
                limited=AgentTaskState.Get<bool>(fields,"limited"),message=AgentTaskState.Get<string>(fields,"message"),
                errorKind=AgentTaskState.Get<string>(fields,"kind"),retryable=AgentTaskState.Get<bool>(fields,"retryable")
            });
        }

        static object Review(AgentTaskState task,bool foreground){
            return new{approvalPolicy=task.options.approvalPolicy??"each",project=!String.IsNullOrEmpty(task.options.projectId),
                planned=task.plan.Count>0||task.calls.Any(c=>c.tool=="update_plan"&&c.status!="failed"),
                child=!String.IsNullOrEmpty(task.options.parentTaskId),foreground,steering=task.steerVersion,grants=task.grants};
        }

        static string ApprovalGroup(string tool){
            if(tool=="propose_task_spec")return "requirements";
            if(SpreadsheetTools.IsWrite(tool))return "spreadsheet";
            if(tool==AgentImageProjectTools.Edit)return "image";
            if(AgentVideoProjectTools.IsTool(tool))return "video";
            return ShellAgentTools.Contains(tool)||ExternalApprovals.Contains(tool)?"external":"normal";
        }

        static object Call(AgentTaskState task,AgentCall call,bool includeReview=false,bool recover=false){
            if(call==null)return null;
            var targets=includeReview?AgentApproval.Targets(call):new List<string>();
            return new{id=call.id??"",tool=call.tool??"",status=call.status??"",call.error,call.errorKind,call.retryable,call.steering,call.attempt,
                readOnly=AgentRules.ReadTools.Contains(call.tool),
                serial=call.status=="queued"&&AgentRules.Tools.Any(tool=>tool.Name==call.tool&&tool.Mode=="serial"),
                approvedRequirement=recover&&call.status=="running"&&call.tool=="propose_task_spec"&&AgentRequirementUpdates.IndividuallyApproved(task,call),
                approval=includeReview?ApprovalGroup(call.tool):"normal",targets,targetsInScope=targets.All(task.InScope)};
        }

        internal static AgentTaskStep Approval(AgentTaskState task,AgentCall call,bool active,bool approve,bool batch,bool grant,bool automatic,bool foreground){
            return AgentResearchKernel.Control<AgentTaskStep>(new{operation="approval",review=Review(task,foreground),
                call=Call(task,call,true),active,approve,batch,grant,automatic});
        }

        internal static AgentTaskStep GrantInfo(AgentTaskState task,AgentCall call){
            return AgentResearchKernel.Control<AgentTaskStep>(new{operation="grant_info",review=Review(task,true),call=Call(task,call,true)});
        }

        internal static AgentTaskReadiness Readiness(AgentTaskState task){
            if(!AgentService.ResearchRuntime(task))return new AgentTaskReadiness();
            int continued=task.events.Where(e=>e.kind=="task.continued").Select(e=>e.sequence).DefaultIfEmpty(0).Max();
            bool progressStopped=task.status=="partial"&&task.options.businessVersion>=1&&task.events.Any(e=>
                e.sequence>continued&&e.kind=="task.note"&&AgentTaskState.Get<string>(e.data,"category")=="progress"&&
                AgentTaskState.Get<string>(e.data,"action")=="stop");
            return AgentResearchKernel.Control<AgentTaskReadiness>(new{
                operation="readiness",research=true,progressStopped,state=Lifecycle(task),task.requests,task.options.requestLimit,
                calls=task.calls.Select(call=>Call(task,call)).ToArray()
            });
        }

        internal static AgentTaskStep Recover(AgentTaskState task){
            return AgentResearchKernel.Control<AgentTaskStep>(new{operation="recover",
                calls=task.calls.Select(call=>Call(task,call,recover:true)).ToArray()});
        }

        internal static AgentTaskStep Next(AgentTaskState task,bool forced,bool writing,bool foreground){
            string completion=null;
            if(task.options.kernelVersion>=3&&task.verification!=null&&task.verification.steering==task.steerVersion)
                completion=task.verification.status;
            if(task.options.kernelVersion<3&&task.round>0&&task.modelDone&&task.steerVersion==task.replySteering){
                string last=task.dialogue.LastOrDefault(row=>row.role=="agent"&&!row.meta&&!row.interrupted)?.turnId;
                if(last==null||!task.calls.Any(call=>call.turnId==last&&call.status=="failed"))completion="completed";
            }
            var queued=task.QueuedInputs;
            return AgentResearchKernel.Control<AgentTaskStep>(new{operation="next",state=Lifecycle(task),review=Review(task,foreground),
                calls=task.calls.Select(call=>Call(task,call,includeReview:call.status=="pending"&&task.grants.Count>0)).ToArray(),
                task.requests,task.options.requestLimit,forced,writing,completion,
                steer=queued.FirstOrDefault(row=>row.mode=="steer")?.id,follow=queued.FirstOrDefault(row=>row.mode=="follow")?.id});
        }
    }
}
