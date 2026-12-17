using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;

namespace kok {
 public class AgentPlanStep {public string id,title,status="pending",kind="tool";public List<string> evidence=new List<string>();}
 public class AgentCheck {public string claim;public List<string> evidence=new List<string>();}
 public class AgentVerification {public string status,summary,level;public int steering;public List<AgentCheck> checks=new List<AgentCheck>();}
 internal static class AgentCognition {
  sealed class FinishReply { public bool ok=false; public string errorKind="",error=""; public AgentVerification verification=null; }

  internal static AgentToolSpec[] Tools(){
   return new[]{Control("update_plan"),Control("finish_task")};
  }
  static AgentToolSpec Control(string name){
   var check=ActionSchemas.SchemaValidator(name);
   return ActionSchemas.Tool(name,validate:(a,exists)=>{try{check(a,exists);}catch{throw new FormatException("Invalid task-control arguments");}});
  }
  internal static bool IsControl(string tool){return tool=="update_plan"||tool=="finish_task"||AgentRequirementUpdates.IsTool(tool);}

  static string MissingMetadataReadBack(AgentTaskState s,List<AgentCall> operations,AgentCall write,Func<AgentCall,bool> current){
   if(write.status!="done"||write.changes==null)return null;
   int applied=s.events.Where(e=>e.kind=="tool.completed"&&AgentTaskState.Get<string>(e.data,"callId")==write.id).Select(e=>e.sequence).DefaultIfEmpty(Int32.MaxValue).Max();
   foreach(var id in write.changes.Select(c=>c.id)){
    if(!operations.Any(c=>c.tool=="read_items"&&c.status=="done"&&c.sources.ContainsKey(id)&&current(c)&&s.events.Any(e=>(e.kind=="tool.completed"||e.kind=="tool.reused")&&AgentTaskState.Get<string>(e.data,"callId")==c.id&&e.sequence>applied)))
     return id;
   }
   return null;
  }

  internal static Dictionary<string,object> Run(AgentTaskEngine engine,AgentCall call,Func<AgentCall,bool> current){
   var s=engine.State;
   if(call.tool=="update_task_spec")return engine.UpdateTaskSpec(call);
   if(call.tool=="propose_task_spec")return engine.ConfirmTaskSpec(call);
   if(call.steering!=s.steerVersion)throw new AgentFailure("superseded","任务要求已更新，请重新规划和核对。");
   if(call.tool=="update_plan"){
    var plan=AgentResearchKernel.Control<AgentTaskStep>(new{operation="update_plan",current=s.PlanCurrent,revision=s.planRevision,previous=s.plan,update=call.args});
    plan.Check();
    foreach(var step in plan.steps)foreach(var id in step.evidence){
     var receipt=s.calls.FirstOrDefault(c=>c.id==id&&!IsControl(c.tool));
     if(!AgentJournal.ValidId(id)||receipt==null)throw new AgentFailure("verification","Unknown evidence ID "+id+". Use an actual kok_call_id from the HOST RECEIPT INDEX.");
     if(receipt.status!="done")throw new AgentFailure("verification","Evidence "+id+" has status "+receipt.status+". Rejected/failed calls cannot be successful evidence, including for partial outcomes. Describe rejection in summary; set that check evidence=[] and finish partial without another proposal.");
     if(!engine.Executed(receipt))throw new AgentFailure("verification","Evidence "+id+" was undone outside this task and cannot prove a completed plan step.");
    }
    engine.Emit("task.plan",new{steps=plan.steps,steering=s.steerVersion});return new Dictionary<string,object>{{"text","Task plan saved. Plan completion alone does not finish the task."},{"revision",s.planRevision},{"steps",plan.steps}};
   }
   var operations=s.calls.Where(c=>!IsControl(c.tool)).ToList();
   string status=Convert.ToString(call.args["status"]),summary=Convert.ToString(call.args["summary"]);
   var checks=AgentTaskState.Get<List<AgentCheck>>(call.args,"checks");
   var receipts=operations.Select(c=>new{
    c.id,c.tool,c.status,c.error,c.hostGenerated,
    executed=engine.Executed(c),current=current(c),superseded=s.SupersededProposal(c),repaired=Repaired(engine,c),
    missingReadBackId=status=="completed"?MissingMetadataReadBack(s,operations,c,current):null
   }).ToArray();
   var reply=AgentResearchKernel.RunLocal<FinishReply>("cognition_finish",new{
    status,summary,checks,receipts,plan=s.plan,planCurrent=s.PlanCurrent,
    researchRuntime=AgentService.ResearchRuntime(s),steering=s.steerVersion
   });
   if(reply==null||!reply.ok)throw new AgentFailure(string.IsNullOrEmpty(reply?.errorKind)?"verification":reply.errorKind,reply?.error??"任务核对失败。");
   if(status=="completed"&&engine.DeliveryCheck!=null){
    string problem=engine.DeliveryCheck(s);
    if(!String.IsNullOrWhiteSpace(problem))throw new AgentFailure("verification",problem);
   }
   engine.Emit("task.verified",new{verification=reply.verification});
   return new Dictionary<string,object>{{"text","Task result recorded as "+status+". Evidence references were checked locally; semantic claims remain the model's assessment."}};
  }
  static bool Repaired(AgentTaskEngine engine,AgentCall failed){
   var s=engine.State;
   if(failed==null||failed.status!="failed"||!s.FailureResolved(failed))return false;
   string resolverId;
   if(s.resolvedBy==null||!s.resolvedBy.TryGetValue(failed.id,out resolverId))return false;
   var resolver=s.calls.FirstOrDefault(c=>c.id==resolverId);
   return resolver!=null&&engine.Executed(resolver);
  }
  internal static string Instructions(AgentTaskState task){
   if(task.options.kernelVersion<3)return "";
   bool presentation=false;
   try{presentation=AgentTaskIntent.IsPresentation(AgentTaskIntent.Combined(task.options.goal??"",task.adjustments));}catch{}
   presentation|=task.calls.Any(c=>c.tool.EndsWith("_presentation",StringComparison.Ordinal));
   return AgentResearchKernel.RunLocal<string>("cognition_instructions",new{
    task.options.kernelVersion,presentation,
    deliveryInstructions=AgentDeliveryRules.Instructions(task),
    readingInstructions=AgentReading.Instructions(task),
    task.options.allowSandbox,task.requests,task.options.requestLimit,
    stateJson=Library.Json.Serialize(new{plan=task.plan,planCurrent=task.PlanCurrent,planInvalidation=task.planInvalidation,reviewInvalidation=task.reviewInvalidation,verification=task.verification,steering=task.steerVersion})
   });
  }
 }
}
