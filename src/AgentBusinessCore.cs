using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Collections.Generic;

namespace kok {
    public sealed class AgentBusinessEnvironment {
        public bool discovery,workspace,rendering,imageProject,videoProject,videoSubtitleGeneration,videoTranslation,videoExport,currentProject;
        public string projectRevision;
        public List<string> tools=new List<string>(),selectedFormats=new List<string>();
    }
    internal sealed class AgentBusinessPlan {
        public int version;public string language="";
        public string deliveryGuidance="";
        public AgentTaskContract contract;
        public List<string> tools=new List<string>(),deferred=new List<string>();
        public AgentBusinessContext context=new AgentBusinessContext();
        public bool coding,renderingRequired;
    }
    internal sealed class AgentBusinessContext {
        public string taskId="",goal="",domain="",workspaceId="";
        public List<string> files=new List<string>();
    }

    // Transport and native permission facts only. Business decisions run in the bundled TypeScript core.
    internal static class AgentBusinessCore {
        static string application=AppDomain.CurrentDomain.BaseDirectory;
        internal static string RuntimeDirectory {get{return Path.Combine(application,"runtime","research");}}
        internal static string NodePath {get{return LocalExecutors.Host(RuntimeDirectory);}}
        internal static void Configure(string directory){if(!String.IsNullOrWhiteSpace(directory))application=Path.GetFullPath(directory);}
        internal static bool Available(string directory){return File.Exists(Path.Combine(directory,"runtime","research","business.mjs"))&&File.Exists(LocalExecutors.Host(Path.Combine(directory,"runtime","research")));}
        static readonly object workerGate=new object();
        static Process worker;
        static StreamWriter workerInput;
        static string workerDirectory;
        static System.Threading.Timer workerIdle;
        static long workerLastUsed;
        static AgentBusinessCore(){AppDomain.CurrentDomain.ProcessExit+=(s,e)=>ResetWorker();}
        static void ResetWorker(){
            lock(workerGate){
                try{workerIdle?.Dispose();}catch{}
                try{workerInput?.Dispose();}catch{}
                try{if(worker!=null&&!worker.HasExited)worker.Kill();}catch{}
                try{worker?.Dispose();}catch{}
                workerIdle=null;workerInput=null;worker=null;workerDirectory=null;
            }
        }
        static Process EnsureWorker(){
            if(worker!=null&&!worker.HasExited&&workerDirectory==application)return worker;
            ResetWorker();
            var start=LocalExecutors.StartInfo("business.mjs","Agent",160);
            start.Arguments+=" --persistent";
            worker=Process.Start(start);
            worker.ErrorDataReceived+=(s,e)=>{};
            worker.BeginErrorReadLine();
            workerInput=new StreamWriter(worker.StandardInput.BaseStream,new UTF8Encoding(false)){AutoFlush=true};
            workerDirectory=application;
            workerIdle=new System.Threading.Timer(_=>{lock(workerGate){if(worker!=null&&DateTime.UtcNow.Ticks-workerLastUsed>=25*TimeSpan.TicksPerSecond)ResetWorker();}},null,System.Threading.Timeout.Infinite,System.Threading.Timeout.Infinite);
            return worker;
        }
        internal static T Invoke<T>(string operation,object input,int maxResultLength=4000000){
            if(!Available(application))throw new AgentFailure("runtime","TypeScript Agent 主体组件缺失，请完整解压新版安装包。",true);
            string payload=Library.Json.Serialize(new{version=1,operation=operation,input=input}),result;
            lock(workerGate){
                var process=EnsureWorker();
                workerIdle.Change(System.Threading.Timeout.Infinite,System.Threading.Timeout.Infinite);
                try{
                    workerInput.WriteLine(payload);
                    var read=process.StandardOutput.ReadLineAsync();
                    if(!read.Wait(8000)){ResetWorker();throw new TimeoutException("TypeScript Agent 业务计算超时。");}
                    result=read.GetAwaiter().GetResult();
                    if(result==null||result.Length>maxResultLength){ResetWorker();throw new AgentFailure("runtime","TypeScript Agent 主体未返回有效结果。",true);}
                }catch(IOException){ResetWorker();throw new AgentFailure("runtime","TypeScript Agent 主体未返回有效结果。",true);}
                finally{workerLastUsed=DateTime.UtcNow.Ticks;if(worker!=null&&workerIdle!=null)workerIdle.Change(30000,System.Threading.Timeout.Infinite);}
            }
            var response=Library.Json.Deserialize<Dictionary<string,object>>(result.TrimStart('\uFEFF'));
            if(AgentTaskState.Get<int>(response,"version")!=1||!AgentTaskState.Get<bool>(response,"ok"))throw new AgentFailure("runtime","TypeScript Agent 业务规则执行失败："+AgentWorkspaceTools.Redact(ModuleContext.Text(response,"error")),true);
            return AgentTaskState.Get<T>(response,"value");
        }

        internal static void Prepare(AgentTaskOptions options,Library library,string directory){
            Configure(directory);if(!Available(application))throw new AgentFailure("runtime","TypeScript Agent 主体组件缺失，请完整解压新版安装包。",true);
            options.businessVersion=1;
            options.businessEnvironment=EnvironmentFor(options,library);
            options.businessEnvironment.discovery=options.allowedTools==null&&String.IsNullOrEmpty(options.parentTaskId);
            options.businessCache=null;options.businessCacheKey=null;
            Plan(options,null);
        }
        internal static AgentBusinessEnvironment EnvironmentFor(AgentTaskOptions options,Library library){
            return new AgentBusinessEnvironment{
                workspace=AgentExecution.Configured(library),rendering=PresentationRenderer.Available,imageProject=AgentImageProjectTools.Target(options)!="",videoProject=AgentVideoProjectTools.Target(options)!="",videoSubtitleGeneration=options.videoSubtitleGeneration,
                videoTranslation=!String.IsNullOrEmpty(options.videoTranslationLanguage),videoExport=!String.IsNullOrEmpty(options.videoExportFormat),
                projectRevision=!String.IsNullOrEmpty(options.revisionSpreadsheetId)?"document+spreadsheet":String.IsNullOrEmpty(options.revisionArtifactId)?"":library.ProjectRevisionKind(options.revisionArtifactId),
                currentProject=!String.IsNullOrEmpty(options.projectId),
                tools=AgentRules.Tools.Where(tool=>ModuleRegistry.Builtins.ToolEnabled(tool.Name,library)).Select(tool=>tool.Name).ToList(),
                selectedFormats=options.scope.mode=="selected"?(options.scope.ids??new List<string>()).Select(id=>library.Find(id)).Where(item=>item!=null).Select(item=>item.ext).Distinct().ToList():new List<string>()};
        }
        internal static object Input(AgentTaskOptions options,IEnumerable<string> adjustments){
            if(options.businessEnvironment==null)throw new AgentFailure("runtime","Agent 业务环境尚未初始化。",false);
            return new{deliveryContext=AgentDeliveryRules.GuidanceContext(options),procedure=String.IsNullOrEmpty(options.personalSkillId)?"":options.instruction,goal=options.goal??"",adjustments=(adjustments??Enumerable.Empty<string>()).ToArray(),allowed=options.allowed??new List<string>(),intent=options.intent,approvalPolicy=options.approvalPolicy,scope=options.scope,requirementsVersion=options.requirementsVersion,requirementUpdates=options.requirementUpdates,
                features=new{memory=options.useMemory,delegation=options.allowDelegation,sandbox=options.allowSandbox,search=!String.IsNullOrEmpty(options.searchEndpoint),parent=!String.IsNullOrEmpty(options.parentTaskId)},
                explicitTools=options.allowedToolsAuto?null:options.allowedTools,environment=options.businessEnvironment,
                context=new{taskId=options.continuationTaskId??"",goal=options.continuationGoal??"",domain=options.continuationDomain??"",workspaceId=options.continuationWorkspaceId??"",files=options.continuationFiles??new List<string>()}};
        }
        internal static AgentBusinessPlan Plan(AgentTaskOptions options,IEnumerable<string> adjustments){
            var input=Input(options,adjustments);
            string key=Library.Json.Serialize(input);
            lock(options){
                if(options.businessCache!=null&&options.businessCacheKey==key)return options.businessCache;
                var plan=Invoke<AgentBusinessPlan>("plan",input);
                if(plan.version!=1||plan.language!="TypeScript"||plan.contract==null||plan.tools==null)throw new AgentFailure("runtime","Agent 业务主体协议不匹配。",false);
                // The portable core cannot widen the native source scope or expose unregistered capabilities.
                plan.contract.RequiredSourceIds=(plan.contract.RequiredSourceIds??new List<string>()).Where((options.allowed??new List<string>()).Contains).Distinct().ToList();
                plan.tools=plan.tools.Where(options.businessEnvironment.tools.Contains).Distinct().ToList();
                options.businessCacheKey=key;options.businessCache=plan;return plan;
            }
        }
    }
}
