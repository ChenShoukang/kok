using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
 internal sealed class WorkspaceEdit {public string oldText="",newText="";}
 internal sealed class WorkspacePatch {public string before,after,afterHash,workspaceId;}
 internal static class AgentWorkspaceTools {
  internal static readonly string[] Names={"workspace_info","search_workspace","read_workspace_file","git_workspace","apply_workspace_patch"};
  static readonly UTF8Encoding Utf8=new UTF8Encoding(false,true);
  const int MaxBytes=4*1024*1024;
  internal static bool NeedsLibrary(string text){return Regex.IsMatch(text??"",@"资料库|所选资料|所选文档|根据[^。\n]{0,50}(?:资料|报告|文档)|library sources|selected documents",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);}
  internal static bool Sensitive(string path){return (path??"").Replace('\\','/').Split('/').Any(part=>Regex.IsMatch(part,@"^(?:\.env(?:\..*)?|\.git|\.aws|\.ssh|\.azure|\.codex|\.npmrc|\.pypirc|credentials(?:\..*)?|secrets?(?:\..*)?|id_rsa|id_ed25519)$|\.(?:pem|pfx|p12|key|kokvault|sealed)$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant));}
  internal static void SafePath(string path,bool empty=false){AgentExecution.ValidateRelative(path,empty);if(Sensitive(path))throw new InvalidDataException("工作区凭据和私密配置不提供给 Agent。");}
  internal static string Redact(string text){return Regex.Replace(text??"",@"(?<![A-Za-z0-9])(?:sk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})","[redacted]");}
  internal static string Hash(byte[] bytes){using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();}
  internal static string RootId(Library library){return Hash(Utf8.GetBytes(Path.GetFullPath(AgentExecution.Root(library)).TrimEnd('\\','/').ToUpperInvariant()));}
  internal static byte[] Bytes(Library library,string path){SafePath(path);string full=AgentExecution.Resolve(library,path,false);var info=new FileInfo(full);if(!info.Exists)throw new FileNotFoundException("工作区文件不存在。",path);if(info.Length>MaxBytes)throw new InvalidDataException("工作区文本读取最多支持 4 MB 文件。");return File.ReadAllBytes(full);}
  internal static List<Dictionary<string,object>> Inputs(Library library,Dictionary<string,object> args){var paths=AgentTaskState.Get<List<string>>(args,"inputs")??new List<string>();if(paths.Count>16)throw new InvalidDataException("inputs allows at most 16 files");string rootId=RootId(library);return paths.Distinct(StringComparer.OrdinalIgnoreCase).Select(p=>new Dictionary<string,object>{{"path",p},{"sha256",Hash(Bytes(library,p))},{"workspaceId",rootId}}).ToList();}
  internal static bool InputsCurrent(Library library,IEnumerable<Dictionary<string,object>> rows){try{return rows.All(r=>ModuleContext.Text(r,"workspaceId")==RootId(library)&&Hash(Bytes(library,ModuleContext.Text(r,"path")))==ModuleContext.Text(r,"sha256"));}catch{return false;}}
  static Dictionary<string,object> Run(Library library,string op,object args,CancellationToken token=default(CancellationToken),string bundledNode=null){
   return LocalExecutors.Run("workspace.cjs","工作区",op,new{root=AgentExecution.Configured(library)?AgentExecution.Root(library):"",args,bundledNode},token,timeoutMilliseconds:25000);
  }
  internal static Dictionary<string,object> Read(Library library,Dictionary<string,object> args){
   var result=Run(library,"read_workspace_file",args);
   result["assets"]=new[]{AgentExecution.WorkspaceAsset(library,ModuleContext.Text(args,"path"),"source")};
   return result;
  }
  internal static WorkspacePatch Plan(Library library,Dictionary<string,object> args){
   var p=Run(library,"plan_workspace_patch",args);
   return new WorkspacePatch{before=ModuleContext.Text(p,"beforeText"),after=ModuleContext.Text(p,"afterText"),afterHash=ModuleContext.Text(p,"resultHash"),workspaceId=ModuleContext.Text(p,"workspaceId")};
  }
  internal static void Prepare(Library library,AgentCall call){
   WorkspacePatch p;try{p=Plan(library,call.args);}catch(InvalidDataException error){throw new FormatException(error.Message);}
   call.beforeText=p.before;call.afterText=p.after;call.args["resultHash"]=p.afterHash;call.args["workspaceId"]=p.workspaceId;
  }
  internal static AgentToolReceipt Apply(ModuleContext context,AgentTaskState task,AgentCall call,CancellationToken token){
   context.Policy.Ensure(Need.NormalLibrary,"agent");
   var result=Run(context.Library,"apply_workspace_patch",call.args,token);
   result["assets"]=new[]{AgentExecution.WorkspaceAsset(context.Library,ModuleContext.Text(call.args,"path"),"artifact")};
   return new AgentToolReceipt{result=result};
  }
  internal static Dictionary<string,object> Search(Library library,Dictionary<string,object> args,CancellationToken token){return Run(library,"search_workspace",args,token);}
  internal static Dictionary<string,object> Git(Library library,Dictionary<string,object> args,CancellationToken token){return Run(library,"git_workspace",args,token);}
  internal static Dictionary<string,object> Info(Library library){return Run(library,"workspace_info",new{},CancellationToken.None,AgentBusinessCore.NodePath);}
  static AgentToolSpec ReadTool(string name,Func<Library,AgentTaskState,AgentCall,CancellationToken,Task<Dictionary<string,object>>> run){return ActionSchemas.Tool(name,capabilityId:"agent."+name,read:run,validate:(a,e)=>{if(a.args.ContainsKey("path"))SafePath(ModuleContext.Text(a.args,"path"),name!="read_workspace_file");});}
  internal static AgentToolSpec[] Tools(){return new[]{
   ReadTool(Names[0],(l,s,c,t)=>Task.Run(()=>Info(l),t)),
   ReadTool(Names[1],(l,s,c,t)=>Task.Run(()=>Search(l,c.args,t),t)),
   ReadTool(Names[2],(l,s,c,t)=>Task.Run(()=>Read(l,c.args),t)),
   ReadTool(Names[3],(l,s,c,t)=>Task.Run(()=>Git(l,c.args,t),t)),
   ActionSchemas.Tool(Names[4],write:true,capabilityId:"agent."+Names[4],validate:(a,e)=>{SafePath(ModuleContext.Text(a.args,"path"));if(!Regex.IsMatch(ModuleContext.Text(a.args,"expectedHash"),"^(?:[a-f0-9]{64}|missing)$"))throw new FormatException("expectedHash must be a raw SHA-256 or missing");},executeWithContext:(c,s,call,t)=>Task.FromResult(Apply(c,s,call,t)))
  };}
 }
}
