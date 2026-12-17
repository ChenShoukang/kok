using System;
using System.Linq;
using System.Collections.Generic;

namespace kok {
 public class AgentRequestMetric {public string id,protocol,outcome,errorKind,purpose,childTaskId;public int number,attempt,httpStatus,inputEstimate,inputBound,inputTokens,outputTokens,cachedTokens;public double cost;public long durationMs,firstTextMs=-1;public bool estimated;}
 public static class AgentTrace {
  static object[] Calls(AgentTaskState task){return task.calls.Select(c=>(object)new{c.id,c.tool,c.resultEventId,hasResult=c.result!=null}).ToArray();}
  public static object Performance(AgentTaskState task){
   return AgentResearchKernel.RunLocal<Dictionary<string,object>>("trace_performance",new{events=task.events,calls=Calls(task)});
  }
  public static List<AgentRequestMetric> Requests(AgentTaskState task){
   var r=AgentResearchKernel.RunLocal<Dictionary<string,object>>("trace_requests",new{events=task.events});
   return AgentTaskState.Get<List<AgentRequestMetric>>(r,"requests")??new List<AgentRequestMetric>();
  }
  // Diagnostic exports intentionally omit goals, prompts, filenames, arguments,
  // source/tool text, provider bodies, credentials, plan titles and user claims.
  public static object Export(AgentTaskState task){
   return AgentResearchKernel.RunLocal<Dictionary<string,object>>("trace_export",new{
    eventFormatVersion=AgentEventContract.CurrentVersion,tokenEstimateMethod=AgentTokenBudget.Method,
    taskId=task.id,kernelVersion=task.options.kernelVersion,status=task.status,
    pricingConfigured=task.options.inputRate>0&&task.options.outputRate>0,
    planCurrent=task.PlanCurrent,reviewInvalidated=task.reviewInvalidation!="",
    plan=task.plan.Select(p=>new{p.status,evidenceCount=p.evidence.Count}).ToArray(),
    verification=task.verification==null?null:new{task.verification.status,task.verification.level,checks=task.verification.checks.Count},
    calls=Calls(task),events=task.events
   });
  }
 }
}
