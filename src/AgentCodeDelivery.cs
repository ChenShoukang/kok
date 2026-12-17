using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Collections.Generic;
namespace kok {
 internal static class AgentCodeDelivery {
  internal static bool Resolved(Library library,AgentTaskState task,AgentCall failed){
   if(failed.status!="failed"||failed.tool!="apply_workspace_patch"||!new[]{"validation","conflict"}.Contains(failed.errorKind))return false;
   return task.calls.Any(c=>c.sequence>failed.sequence&&c.tool==failed.tool&&c.status=="done"&&c.result!=null&&String.Equals(ModuleContext.Text(c.args,"path"),ModuleContext.Text(failed.args,"path"),StringComparison.OrdinalIgnoreCase)&&ModuleContext.Text(c.result,"workspaceId")==AgentWorkspaceTools.RootId(library)&&AgentWorkspaceTools.InputsCurrent(library,new[]{new Dictionary<string,object>{{"path",ModuleContext.Text(c.result,"path")},{"sha256",ModuleContext.Text(c.result,"sha256")},{"workspaceId",ModuleContext.Text(c.result,"workspaceId")}}}));
  }
  internal static string Instructions(AgentTaskState task){return
   "Work in the configured code workspace. Read workspace_info/git_workspace and relevant files as needed. Preserve the user's existing modifications. "+
   "Make the smallest coherent change that meets the current goal and verify it before expanding scope. Preserve existing public behavior unless a change is requested; avoid adding helpers, validation policies or test frameworks without a concrete need. "+
   "Use apply_workspace_patch with the current raw SHA-256 for targeted changes; it supplies actual host read-back. Use expectedHash=missing only for new files. "+
   "When tests/build/verification are requested, run start_command_job with inputs listing changed source files and wait for the actual result. For directly executable TypeScript without another project toolchain, use workspace_info.bundledNode as the exact command when available. kok-node runs the built-in Node runtime in approved workspace jobs only. "+
   "A successful check only proves those exact file versions; after editing them, run the relevant checks again. Failed or unavailable checks must be reported honestly. Do not create a kok document unless the user explicitly asks for one. "+
   "Browser tools verify local HTTP apps only; observe fresh pageVersion/control IDs and inspect the resulting state. Later user adjustments replace conflicting earlier requirements (including an earlier instruction not to run tests); preserve work already completed.\n[Initial user goal]\n"+task.options.goal+"\n[Later user adjustments, in chronological order]\n"+String.Join("\n",task.adjustments)+(task.options.requirementsVersion==1?"\n[Current code verification requirement]\n"+Convert.ToString(AgentBusinessCore.Plan(task.options,task.adjustments).contract.CodeVerification):"");}
  internal static string Problem(Library library,AgentTaskState task){
   var calls=new List<object>();var paths=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
   foreach(var call in task.calls.Where(call=>call.result!=null&&(AgentWorkspaceTools.Names.Contains(call.tool)||call.tool=="write_text_file"||call.tool=="run_command"||AgentCommandJobTools.Names.Contains(call.tool)))){
    var result=call.result;string state=ModuleContext.Text(result,"state");if(result.ContainsKey("result")&&result["result"]!=null)result=AgentTaskState.Get<Dictionary<string,object>>(result,"result");
    string path=ModuleContext.Text(result,"path");if(path!="")paths.Add(path);
    calls.Add(new{tool=call.tool,status=call.status,sequence=call.sequence,path=path,hash=ModuleContext.Text(result,"sha256"),workspaceId=ModuleContext.Text(result,"workspaceId"),jobState=state,
      exitCode=result.ContainsKey("exitCode")?(int?)Convert.ToInt32(result["exitCode"]):null,inputsCurrent=AgentTaskState.Get<bool>(result,"inputsCurrent"),outputsVerified=!result.ContainsKey("outputsVerified")||AgentTaskState.Get<bool>(result,"outputsVerified"),checkedInputs=AgentTaskState.Get<List<Dictionary<string,object>>>(result,"checkedInputs")??new List<Dictionary<string,object>>()});
   }
   if(calls.Count==0&&task.options.workspaceVersion!=1)return "";
   string workspace="";try{workspace=AgentWorkspaceTools.RootId(library);}catch(InvalidOperationException){}
   var files=paths.Select(path=>{string hash="";bool available=false;try{hash=AgentWorkspaceTools.Hash(AgentWorkspaceTools.Bytes(library,path));available=true;}catch(IOException){}catch(FormatException){}return new{path=path,hash=hash,available=available};}).ToArray();
   if(task.options.businessVersion>=1){
    return AgentBusinessCore.Invoke<string>("code_problem",new{goal=task.options.goal??"",adjustments=task.adjustments,intent=task.options.intent,approvalPolicy=task.options.approvalPolicy,workspaceVersion=task.options.workspaceVersion,workspaceId=workspace,calls=calls,files=files,verification=AgentBusinessCore.Plan(task.options,task.adjustments).contract.CodeVerification});
   }
   return AgentBusinessCore.Invoke<string>("legacy_code_problem",new{goal=task.options.goal??"",adjustments=task.adjustments,intent=task.options.intent,approvalPolicy=task.options.approvalPolicy,workspaceVersion=task.options.workspaceVersion,workspaceId=workspace,calls=calls,files=files});
  }
 }
}
