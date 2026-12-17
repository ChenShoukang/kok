using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Globalization;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    // Headless `kok agent` entry point: analysis-only tasks without a window or WebView.
    // CLI argument validation, scope merging and JSONL result projection run in TypeScript.
    internal sealed class AgentHeadlessOptions {
        public string goal="",dataDir="",scope="all",collection="",protocol="auto",sessionId="",title="";
        public List<string> ids=new List<string>();
        public int budget=14000,requestLimit=6,contextTokens=32000,timeoutSeconds=300;
        public bool json,rpc;
    }
    public static class AgentHeadless {
        sealed class ParseReply { public bool ok=false; public AgentHeadlessOptions options=null; public string error=""; }
        sealed class ResultReply { public int exitCode=1; public string reply=""; public Dictionary<string,object> payload=null; }

        public static int Run(string[] args){
            bool jsonRequested=args!=null&&args.Contains("--json");
            bool rpcRequested=args!=null&&args.Contains("--rpc");
            try{Console.OutputEncoding=new UTF8Encoding(false);}catch{}
            try{
                if(args==null||args.Length==0)return 2;
                if(args.Skip(1).Any(a=>a=="--help"||a=="-h")){Console.Out.Write(AgentResearchKernel.RunLocal<string>("headless_help",new{}));Console.Out.Flush();return 0;}
                AgentHeadlessOptions options;string error;
                if(!Parse(args,out options,out error)){WriteError(rpcRequested||jsonRequested,error);return 2;}
                if(options.rpc){
                    using(var cancel=new CancellationTokenSource()){
                        ConsoleCancelEventHandler onRpcCancel=(sender,cancelArgs)=>{cancelArgs.Cancel=true;try{cancel.Cancel();}catch{}};
                        Console.CancelKeyPress+=onRpcCancel;
                        try{return RunRpc(options,Console.In,Console.Out,Console.Error,cancel.Token).GetAwaiter().GetResult();}
                        finally{Console.CancelKeyPress-=onRpcCancel;}
                    }
                }
                string dir=options.dataDir!=""?options.dataDir:Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"data");
                Library library;TranslationService translations;
                try{library=new Library(dir);translations=new TranslationService(library.DataDir);}
                catch(Exception ex){WriteError(options.json,Message(ex));return 2;}
                using(var cancel=new CancellationTokenSource()){
                    ConsoleCancelEventHandler onCancel=(sender,args2)=>{args2.Cancel=true;try{cancel.Cancel();}catch{}};
                    Console.CancelKeyPress+=onCancel;
                    try{return Execute(options,library,translations,Console.Out,Console.Error,cancel.Token).GetAwaiter().GetResult();}
                    finally{Console.CancelKeyPress-=onCancel;}
                }
            }catch(Exception ex){WriteError(rpcRequested||jsonRequested,Message(ex));return 2;}
        }
        internal static bool Parse(string[] args,out AgentHeadlessOptions options,out string error){
            var reply=AgentResearchKernel.RunLocal<ParseReply>("headless_parse",new{args=args??new string[0],maxRounds=AgentRules.MaxRounds,maxTitle=AgentSessionStore.MaxTitle});
            options=reply?.options??new AgentHeadlessOptions();
            error=reply?.error??"参数解析失败。";
            if(reply==null||!reply.ok)return false;
            if(options.dataDir!=""){
                try{options.dataDir=Path.GetFullPath(options.dataDir);}
                catch{error="--data-dir 路径无效。";return false;}
            }
            return true;
        }
        internal static async Task<int> Execute(AgentHeadlessOptions options,Library library,TranslationService translations,TextWriter stdout,TextWriter stderr,CancellationToken cancellationToken){
            bool json=options.json;
            Action<string> fail=message=>{
                if(json)WriteJson(stdout,new Dictionary<string,object>{{"type","error"},{"message",message}});
                else stderr.WriteLine(message);
            };
            try{
                if(library.IsPrivate){fail("私密文件夹不启用 AI，请先返回普通资料库。");return 2;}
                if(!library.AiEnabled){fail("请先在 kok 中启用智能模式。");return 2;}
                var jobs=new Jobs(library.DataDir,null);
                var context=new ModuleContext(library,translations,new ModulePolicy(library),null,CancellationToken.None,null,new Operations(library,null),jobs,null,appDirectory:AppDomain.CurrentDomain.BaseDirectory);
                var service=new AgentService(context);
                string sessionId=options.sessionId!=""?options.sessionId:Guid.NewGuid().ToString("N");
                if(options.title!=""){service.SessionStore.Ensure(sessionId,options.title);service.SessionStore.Rename(sessionId,options.title);}
                var scope=new Dictionary<string,object>{{"mode",options.scope}};
                if(options.scope=="selected")scope["ids"]=options.ids;
                if(options.scope=="collection")scope["collection"]=options.collection;
                var startArgs=new Dictionary<string,object>{
                    {"sessionId",sessionId},{"goal",options.goal},{"scope",scope},{"budget",options.budget},
                    {"requestLimit",options.requestLimit},{"contextTokens",options.contextTokens},{"approvalPolicy","read_only"},
                    {"semanticCompression",true},{"intent","assist"},{"protocol",options.protocol},{"useMemory",false},
                    {"history",new List<ChatTurn>()},{"sessionLeafId",""}};
                Dictionary<string,object> snapshot;
                try{snapshot=Map(await service.HandleAgentTaskAction("agentTaskStart",startArgs));}
                catch(Exception error){fail(Message(error));return 2;}
                string taskId=Text(snapshot,"id");
                if(json)WriteJson(stdout,new Dictionary<string,object>{{"type","header"},{"version",1},{"taskId",taskId},{"sessionId",sessionId},{"model",ModelName(translations)},{"goal",options.goal}});
                var emitted=new HashSet<string>(StringComparer.Ordinal);var watch=Stopwatch.StartNew();bool timedOut=false,interrupted=false;
                while(true){
                    if(cancellationToken.IsCancellationRequested){interrupted=true;await StopTask(service,taskId);break;}
                    if(watch.Elapsed.TotalSeconds>options.timeoutSeconds){timedOut=true;await StopTask(service,taskId);break;}
                    snapshot=Map(await service.HandleAgentTaskAction("agentTaskRead",new Dictionary<string,object>{{"taskId",taskId}}));
                    if(json)await EmitEvents(service,taskId,stdout,emitted);
                    if(!Bool(snapshot,"running"))break;
                    try{await Task.Delay(120,cancellationToken);}catch(OperationCanceledException){}
                }
                if(timedOut||interrupted){
                    snapshot=await Settle(service,taskId);
                    if(json)await EmitEvents(service,taskId,stdout,emitted);
                }
                string status=Text(snapshot,"status");
                var projected=ProjectResult(taskId,status,snapshot);
                if(json)WriteJson(stdout,projected.payload);
                else{stdout.Write(projected.reply);stdout.Write('\n');if(status!="completed")stderr.WriteLine("任务状态："+status);}
                stdout.Flush();stderr.Flush();
                if(interrupted)return 130;
                if(timedOut)return 1;
                return projected.exitCode;
            }catch(Exception error){try{fail(Message(error));}catch{}return 2;}
        }

        internal static async Task<int> RunRpc(AgentHeadlessOptions options,TextReader input,TextWriter stdout,TextWriter stderr,CancellationToken cancellationToken){
            string dir=options.dataDir!=""?options.dataDir:Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"data");
            Library library;TranslationService translations;
            try{library=new Library(dir);translations=new TranslationService(library.DataDir);}
            catch(Exception error){WriteRpcError(stdout,Message(error));return 2;}
            return await RunRpc(options,library,translations,input,stdout,stderr,cancellationToken);
        }
        internal static async Task<int> RunRpc(AgentHeadlessOptions options,Library library,TranslationService translations,TextReader input,TextWriter stdout,TextWriter stderr,CancellationToken cancellationToken){
            await Task.Yield();
            var writeGate=new object();
            Action<object> write=value=>{lock(writeGate){stdout.Write(Library.Json.Serialize(value));stdout.Write('\n');stdout.Flush();}};
            Action<string> writeError=message=>write(new Dictionary<string,object>{{"type","error"},{"message",message}});
            Action<string,bool,object> respond=(id,ok,result)=>{
                var payload=new Dictionary<string,object>{{"type","response"},{"ok",ok}};
                if(!String.IsNullOrEmpty(id))payload["id"]=id;
                payload[ok?"result":"error"]=ok?(result??new Dictionary<string,object>()):Convert.ToString(result??"命令执行失败。");
                write(payload);
            };
            Action<string,string> fail=(id,message)=>respond(id,false,message);
            try{
                if(library.IsPrivate){writeError("私密文件夹不启用 AI，请先返回普通资料库。");return 2;}
                if(!library.AiEnabled){writeError("请先在 kok 中启用智能模式。");return 2;}
                var jobs=new Jobs(library.DataDir,null);
                var context=new ModuleContext(library,translations,new ModulePolicy(library),null,CancellationToken.None,null,new Operations(library,null),jobs,null,appDirectory:AppDomain.CurrentDomain.BaseDirectory);
                var service=new AgentService(context);
                var stateGate=new object();string activeTaskId=null,activeSessionId=null;Task activePoller=null;
                Func<string> activeTask=()=>{lock(stateGate)return activeTaskId;};
                async Task PollAsync(string taskId){
                    var emitted=new HashSet<string>(StringComparer.Ordinal);var watch=Stopwatch.StartNew();bool timedOut=false;
                    try{
                        while(true){
                            if(!timedOut&&options.timeoutSeconds>0&&watch.Elapsed.TotalSeconds>options.timeoutSeconds){
                                timedOut=true;
                                try{await service.HandleAgentTaskAction("agentTaskStop",new Dictionary<string,object>{{"taskId",taskId},{"cancel",true}});}catch{}
                            }
                            var snapshot=Map(await service.HandleAgentTaskAction("agentTaskRead",new Dictionary<string,object>{{"taskId",taskId}}));
                            await EmitEvents(service,taskId,stdout,emitted,writeGate);
                            if(!Bool(snapshot,"running")){
                                lock(stateGate){if(String.Equals(activeTaskId,taskId,StringComparison.Ordinal)){activeTaskId=null;activeSessionId=null;activePoller=null;}}
                                write(ProjectResult(taskId,Text(snapshot,"status"),snapshot).payload);
                                break;
                            }
                            await Task.Delay(80);
                        }
                    }catch(Exception error){writeError(Message(error));}
                    finally{lock(stateGate){if(String.Equals(activeTaskId,taskId,StringComparison.Ordinal)){activeTaskId=null;activeSessionId=null;activePoller=null;}}}
                }
                async Task StopActiveAsync(){
                    string taskId=activeTask();if(String.IsNullOrEmpty(taskId))return;
                    try{await service.HandleAgentTaskAction("agentTaskStop",new Dictionary<string,object>{{"taskId",taskId},{"cancel",true}});}catch{}
                    Task poller;lock(stateGate)poller=activePoller;
                    if(poller!=null)try{await Task.WhenAny(poller,Task.Delay(5000));}catch{}
                }
                async Task<bool> HandleCommand(Dictionary<string,object> row){
                    string method=Text(row,"method"),id=Text(row,"id");
                    switch(method){
                        case "ping":
                            respond(id,true,new Dictionary<string,object>{{"version",1},{"pid",Process.GetCurrentProcess().Id},{"taskId",activeTask()}});
                            return false;
                        case "prompt":{
                            if(activeTask()!=null){fail(id,"已有任务在运行。");return false;}
                            string goal=Text(row,"goal")??"";
                            string sessionId=options.sessionId!=""?options.sessionId:Guid.NewGuid().ToString("N");
                            string title=Text(row,"title");if(String.IsNullOrEmpty(title))title=options.title;
                            if(!String.IsNullOrEmpty(title)){try{service.SessionStore.Ensure(sessionId,title.Length>AgentSessionStore.MaxTitle?title.Substring(0,AgentSessionStore.MaxTitle):title);}catch{}}
                            var scope=AgentResearchKernel.RunLocal<Dictionary<string,object>>("headless_scope",new{row,defaults=new{options.scope,options.ids,options.collection}});
                            string protocol=Text(row,"protocol");
                            var startArgs=new Dictionary<string,object>{
                                {"sessionId",sessionId},{"goal",goal},{"scope",scope},
                                {"budget",IntOr(row,"budget",options.budget)},{"requestLimit",IntOr(row,"requestLimit",options.requestLimit)},
                                {"contextTokens",IntOr(row,"contextTokens",options.contextTokens)},{"protocol",String.IsNullOrEmpty(protocol)?options.protocol:protocol},
                                {"approvalPolicy","read_only"},{"semanticCompression",true},{"intent","assist"},{"useMemory",false},
                                {"history",new List<ChatTurn>()},{"sessionLeafId",""}};
                            try{
                                var snapshot=Map(await service.HandleAgentTaskAction("agentTaskStart",startArgs));
                                string taskId=Text(snapshot,"id");
                                lock(stateGate){activeTaskId=taskId;activeSessionId=sessionId;}
                                var poller=Task.Run(()=>PollAsync(taskId));lock(stateGate)activePoller=poller;
                                respond(id,true,new Dictionary<string,object>{{"taskId",taskId},{"sessionId",sessionId}});
                            }catch(Exception error){fail(id,Message(error));}
                            return false;
                        }
                        case "steer":case "follow_up":{
                            string taskId=Text(row,"taskId");if(String.IsNullOrEmpty(taskId))taskId=activeTask();
                            string text=Text(row,"text")??"";
                            try{
                                await service.HandleAgentTaskAction(method=="steer"?"agentTaskSteer":"agentTaskFollowUp",new Dictionary<string,object>{{"taskId",taskId},{"text",text}});
                                respond(id,true,new Dictionary<string,object>{{"taskId",taskId},{"queued",true}});
                            }catch(Exception error){fail(id,Message(error));}
                            return false;
                        }
                        case "abort":{
                            string taskId=Text(row,"taskId");if(String.IsNullOrEmpty(taskId))taskId=activeTask();
                            bool cancel=!row.ContainsKey("cancel")||Bool(row,"cancel");
                            try{
                                object stopped=await service.HandleAgentTaskAction("agentTaskStop",new Dictionary<string,object>{{"taskId",taskId},{"cancel",cancel}});
                                respond(id,true,new Dictionary<string,object>{{"taskId",taskId},{"stopped",Convert.ToBoolean(stopped)}});
                            }catch(Exception error){fail(id,Message(error));}
                            return false;
                        }
                        case "state":{
                            string taskId=Text(row,"taskId");if(String.IsNullOrEmpty(taskId))taskId=activeTask();
                            if(String.IsNullOrEmpty(taskId)){fail(id,"找不到任务记录。");return false;}
                            try{respond(id,true,Map(await service.HandleAgentTaskAction("agentTaskRead",new Dictionary<string,object>{{"taskId",taskId}})));}
                            catch(Exception error){fail(id,Message(error));}
                            return false;
                        }
                        case "compact":{
                            string taskId=Text(row,"taskId");if(String.IsNullOrEmpty(taskId))taskId=activeTask();
                            string instructions=Text(row,"instructions")??"";
                            try{respond(id,true,Map(await service.HandleAgentTaskAction("agentTaskCompact",new Dictionary<string,object>{{"taskId",taskId},{"instructions",instructions}})));}
                            catch(Exception error){fail(id,Message(error));}
                            return false;
                        }
                        case "shutdown":
                            respond(id,true,new Dictionary<string,object>{{"shutdown",true}});
                            await StopActiveAsync();
                            return true;
                        default:
                            fail(id,"未知命令。");
                            return false;
                    }
                }
                using(var commands=new System.Collections.Concurrent.BlockingCollection<string>(new System.Collections.Concurrent.ConcurrentQueue<string>())){
                    var reader=Task.Run(()=>{try{string line;while((line=input.ReadLine())!=null)commands.Add(line);}catch{}finally{try{commands.CompleteAdding();}catch{}}});
                    try{
                        while(true){
                            if(cancellationToken.IsCancellationRequested){await StopActiveAsync();return 130;}
                            string line;
                            if(!commands.TryTake(out line,100)){
                                if(commands.IsCompleted)break;
                                continue;
                            }
                            if(line==null||line.Trim().Length==0)continue;
                            Dictionary<string,object> row;
                            try{row=Library.Json.DeserializeObject(line) as Dictionary<string,object>;}
                            catch(Exception error){writeError(Message(error));continue;}
                            if(row==null){writeError("命令格式无效。");continue;}
                            bool shutdown;
                            try{shutdown=await HandleCommand(row);}catch(Exception error){fail(Text(row,"id"),Message(error));shutdown=false;}
                            if(shutdown)return 0;
                        }
                    }finally{try{commands.CompleteAdding();}catch{}}
                    if(activeTask()!=null){await StopActiveAsync();return 130;}
                    return 0;
                }
            }catch(Exception error){writeError(Message(error));return 2;}
        }

        static ResultReply ProjectResult(string taskId,string status,Dictionary<string,object> snapshot){
            return AgentResearchKernel.RunLocal<ResultReply>("headless_result",new{taskId,status,snapshot});
        }
        static int IntOr(Dictionary<string,object> row,string key,int fallback){object value;if(row==null||!row.TryGetValue(key,out value)||value==null)return fallback;try{return Convert.ToInt32(value,CultureInfo.InvariantCulture);}catch{return fallback;}}
        static void WriteRpcError(TextWriter output,string message){output.Write(Library.Json.Serialize(new Dictionary<string,object>{{"type","error"},{"message",message}}));output.Write('\n');output.Flush();}
        static async Task StopTask(AgentService service,string taskId){try{await service.HandleAgentTaskAction("agentTaskStop",new Dictionary<string,object>{{"taskId",taskId},{"cancel",true}});}catch{}}
        static async Task<Dictionary<string,object>> Settle(AgentService service,string taskId){
            Dictionary<string,object> snapshot=null;
            for(int n=0;n<50;n++){
                snapshot=Map(await service.HandleAgentTaskAction("agentTaskRead",new Dictionary<string,object>{{"taskId",taskId}}));
                if(!Bool(snapshot,"running"))return snapshot;
                await Task.Delay(100);
            }
            return snapshot;
        }
        static async Task EmitEvents(AgentService service,string taskId,TextWriter stdout,HashSet<string> emitted,object writeGate=null){
            object rowsValue=await service.HandleAgentTaskAction("agentTaskEvents",new Dictionary<string,object>{{"taskId",taskId}});
            var rows=Library.Json.Deserialize<List<Dictionary<string,object>>>(Library.Json.Serialize(rowsValue));
            if(rows==null)return;
            foreach(var row in rows.OrderBy(row=>Convert.ToInt32(row.ContainsKey("sequence")?row["sequence"]:0))){
                string id=Text(row,"id");if(String.IsNullOrEmpty(id)||emitted.Contains(id))continue;
                object detail=await service.HandleAgentTaskAction("agentTaskEvents",new Dictionary<string,object>{{"taskId",taskId},{"eventId",id}});
                var payload=new Dictionary<string,object>{{"type","event"},{"taskId",taskId},{"event",detail}};
                if(writeGate==null)WriteJson(stdout,payload);else WriteJsonLocked(stdout,writeGate,payload);
                emitted.Add(id);
            }
        }
        static void WriteJson(TextWriter writer,object value){writer.Write(Library.Json.Serialize(value));writer.Write('\n');}
        static void WriteJsonLocked(TextWriter writer,object writeGate,object value){lock(writeGate){writer.Write(Library.Json.Serialize(value));writer.Write('\n');writer.Flush();}}
        static void WriteError(bool json,string message){
            if(json){WriteJson(Console.Out,new Dictionary<string,object>{{"type","error"},{"message",message}});Console.Out.Flush();}
            else{Console.Error.WriteLine(message);Console.Error.Flush();}
        }
        static string ModelName(TranslationService translations){
            try{var config=Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(translations.PublicConfig()));return config!=null&&config.ContainsKey("model")?Convert.ToString(config["model"])??"":"";}catch{return "";}
        }
        static Dictionary<string,object> Map(object value){return Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(value));}
        static string Text(Dictionary<string,object> row,string key){object value;return row!=null&&row.TryGetValue(key,out value)&&value!=null?Convert.ToString(value,CultureInfo.InvariantCulture):null;}
        static bool Bool(Dictionary<string,object> row,string key){object value;if(row==null||!row.TryGetValue(key,out value)||value==null)return false;try{return Convert.ToBoolean(value,CultureInfo.InvariantCulture);}catch{return false;}}
        static string Message(Exception error){string message=(error==null?"未知错误。":error.Message)??"未知错误。";message=message.Trim();return message.Length>2000?message.Substring(0,2000):message;}
    }
}
