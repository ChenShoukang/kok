using System;
using System.Collections.Generic;

namespace kok {
 // Prompt token estimation and usage-calibrated bounds backed by the shared TypeScript runtime.
 internal static class AgentTokenBudget {
  internal const string Method="tiktoken-cl100k-v1";
  internal static int Estimate(string text){
   if(String.IsNullOrEmpty(text))return 0;
   return AgentResearchKernel.RunLocal<int>("token_estimate",new{text},64000);
  }
  internal static int[] EstimateBatch(IList<string> texts){
   if(texts==null||texts.Count==0)return new int[0];
   return AgentResearchKernel.RunLocal<int[]>("token_estimate",new{texts},256000);
  }
  internal static int ForTask(AgentTaskState task,int estimate){
   var reply=AgentResearchKernel.RunLocal<Dictionary<string,object>>("token_budget_for_task",new{events=task.events,estimate},64000);
   return AgentTaskState.Get<int>(reply,"tokens");
  }
 }
}
