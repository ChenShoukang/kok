using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
    // Long-lived JSONL worker. When running under Electron, connects to the persistent
    // Node utilityProcess daemon over loopback TCP (zero per-task cold start); otherwise
    // starts worker.mjs with the packaged runtime.
    internal sealed class AgentResearchKernel : IDisposable {
        readonly Process process;
        readonly TcpClient socket;
        readonly StreamWriter input;
        readonly StreamReader output;
        readonly SemaphoreSlim steps=new SemaphoreSlim(1,1);
        bool disposed;
        static readonly object daemonGate=new object();
        static bool daemonOverridden;
        static int daemonPort;
        static string daemonToken="";
        internal static void SetDaemon(int? port,string token){
            lock(daemonGate){
                if(!port.HasValue){daemonOverridden=false;daemonPort=0;daemonToken="";return;}
                bool valid=port.Value>0&&port.Value<65536&&!String.IsNullOrEmpty(token)&&token.Length>=16;
                daemonOverridden=true;daemonPort=valid?port.Value:0;daemonToken=valid?token:"";
            }
        }
        static bool DaemonConfigured(out int port,out string token){
            lock(daemonGate){if(daemonOverridden){port=daemonPort;token=daemonToken;return port>0&&token.Length>=16;}}
            port=0;token=Environment.GetEnvironmentVariable("KOK_RESEARCH_DAEMON_TOKEN")??"";
            string rawPort=Environment.GetEnvironmentVariable("KOK_RESEARCH_DAEMON_PORT")??"";
            return token.Length>=16&&Int32.TryParse(rawPort,out port)&&port>0&&port<65536;
        }
        internal static bool Available(string appDirectory){
            int port;string token;if(DaemonConfigured(out port,out token))return true;
            string root=Path.Combine(appDirectory,"runtime","research");
            return File.Exists(LocalExecutors.Host(root))&&File.Exists(Path.Combine(root,"worker.mjs"));
        }
        internal static T Control<T>(object command){
            return RunLocal<T>("task_control",command);
        }

        // The Electron daemon is already authenticated for this process. Pure rules use a fresh
        // request socket and no session state. A headless invocation uses the same bundled rules.
        internal static T RunLocal<T>(string operation,object command,int maxResultLength=4000000){
            int port;string token;
            if(!DaemonConfigured(out port,out token))return AgentBusinessCore.Invoke<T>(operation,command,maxResultLength);
            bool control=operation=="task_control";
            string type=control?"task_control":"desktop_rule";
            int timeout=control?4000:8000;
            try{
                using(var client=new TcpClient{NoDelay=true,ReceiveTimeout=timeout,SendTimeout=timeout}){
                    client.Connect("127.0.0.1",port);
                    using(var stream=client.GetStream())
                    using(var writer=new StreamWriter(stream,new UTF8Encoding(false),1024,true))
                    using(var reader=new StreamReader(stream,new UTF8Encoding(false),false,1024,true)){
                        writer.WriteLine(Library.Json.Serialize(new{type="auth",token}));
                        writer.WriteLine(Library.Json.Serialize(new{type,version=1,operation,input=command}));
                        writer.Flush();
                        string line=reader.ReadLine();
                        if(line==null)throw new IOException("Local worker closed the connection.");
                        if(!control&&line.Length>maxResultLength)throw new AgentFailure("runtime","TypeScript 业务结果过大。",true);
                        var response=Library.Json.Deserialize<Dictionary<string,object>>(line);
                        if(AgentTaskState.Get<string>(response,"type")!=type+"_result")
                            throw new AgentFailure("runtime",control?"TypeScript 任务状态或审批数据无效。":"TypeScript 本地业务计算失败。");
                        return AgentTaskState.Get<T>(response,"value");
                    }
                }
            }catch(IOException){return AgentBusinessCore.Invoke<T>(operation,command,maxResultLength);}
            catch(SocketException){return AgentBusinessCore.Invoke<T>(operation,command,maxResultLength);}
        }

        internal AgentResearchKernel(string appDirectory){
            int port;string token;
            if(DaemonConfigured(out port,out token)){
                TcpClient client=null;StreamWriter writer=null;StreamReader reader=null;
                try{
                    client=new TcpClient{NoDelay=true};
                    client.Connect("127.0.0.1",port);
                    var stream=client.GetStream();
                    writer=new StreamWriter(stream,new UTF8Encoding(false)){AutoFlush=true};
                    reader=new StreamReader(stream,new UTF8Encoding(false));
                    writer.WriteLine(Library.Json.Serialize(new{type="auth",token=token}));
                    writer.Flush();
                    socket=client;input=writer;output=reader;
                    return;
                }catch(Exception ex)when(ex is SocketException||ex is IOException){
                    try{writer?.Dispose();}catch{}
                    try{reader?.Dispose();}catch{}
                    try{client?.Close();}catch{}
                    RuntimeLog.Write("research-daemon-fallback",ex);
                }
            }
            string root=Path.Combine(appDirectory,"runtime","research");
            if(!Available(appDirectory))throw new AgentFailure("runtime","研究内核运行组件缺失，请完整解压新版安装包。",true);
            var start=LocalExecutors.StartInfo("worker.mjs","Agent",0,root);
            // Provider keys enter only over stdin. Disable ambient tracing for local private source text.
            start.EnvironmentVariables.Remove("LANGCHAIN_API_KEY");start.EnvironmentVariables.Remove("LANGSMITH_API_KEY");
            start.EnvironmentVariables["LANGCHAIN_TRACING_V2"]="false";start.EnvironmentVariables["LANGSMITH_TRACING"]="false";
            process=new Process{StartInfo=start};
            process.ErrorDataReceived+=(s,e)=>{};
            if(!process.Start())throw new AgentFailure("runtime","研究内核无法启动。",true);
            process.BeginErrorReadLine();
            input=new StreamWriter(process.StandardInput.BaseStream,new UTF8Encoding(false)){AutoFlush=true};
            output=process.StandardOutput;
        }
        void Send(object message){input.WriteLine(Library.Json.Serialize(message));input.Flush();}
        internal async Task<Dictionary<string,object>> Step(Dictionary<string,object> input,Action<Dictionary<string,object>> onModelStart,Action<Dictionary<string,object>> onEvent,CancellationToken token){
            await steps.WaitAsync(token);
            try{
                token.ThrowIfCancellationRequested();if(disposed)throw new ObjectDisposedException("research kernel");
                using(token.Register(Dispose)){
                    Send(input);
                    for(;;){
                        string line=await output.ReadLineAsync();token.ThrowIfCancellationRequested();
                        if(line==null)throw new AgentFailure("runtime","研究内核已退出，已有资料读取和操作记录已保留，请继续任务。",true);
                        if(line.Length>2000000)throw new AgentFailure("runtime","研究内核结果超过大小上限。",false);
                        Dictionary<string,object> message;
                        try{message=Library.Json.Deserialize<Dictionary<string,object>>(line);}catch{throw new AgentFailure("runtime","研究内核返回了无效事件。",false);}
                        string type=AgentTaskState.Get<string>(message,"type");
                        if(type=="model_start"){
                            try{onModelStart(message);Send(new{type="model_permit",requestId=AgentTaskState.Get<string>(message,"requestId"),allow=true});}
                            catch{try{Send(new{type="model_permit",requestId=AgentTaskState.Get<string>(message,"requestId"),allow=false,reason="宿主请求或费用上限已达到。"});}catch{}Dispose();throw;}
                        }else if(type=="result")return message;
                        else if(type=="error")throw new AgentFailure("service",AgentTaskState.Get<string>(message,"message"),true);
                        else onEvent(message);
                    }
                }
            }catch(Exception)when(token.IsCancellationRequested){token.ThrowIfCancellationRequested();throw;}
            finally{steps.Release();}
        }
        public void Dispose(){
            if(disposed)return;disposed=true;
            try{if(process!=null&&!process.HasExited)process.Kill();}catch{}
            try{input?.Dispose();}catch{}
            try{if(socket!=null)output?.Dispose();}catch{}
            try{socket?.Close();}catch{}
            try{process?.Dispose();}catch{}
        }
    }
}
