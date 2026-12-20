using System;

namespace kok {
    // Console entry point for Electron's native helper and the headless Agent CLI.
    public static class AgentCliEntry {
        [STAThread]
        public static int Main(string[] args) {
            if(args==null||args.Length==0)return AgentHeadless.Run(new[]{"agent","--help"});
            if(args.Length==1 && args[0]=="--sandbox-runtime")return SandboxRuntime.Serve();
            if(args[0]=="--bridge"){
                try { SandboxRuntime.Recover(); } catch(Exception e) { Console.Error.WriteLine(e.Message); }
                return ShellBridge.Run(args);
            }
            if(args.Length==2&&args[0]=="--render-ppt-job")return PresentationRenderer.RunWorker(args[1]);
            if(args.Length>=2&&args[0]=="--sandbox-exec")return OsSandbox.RunHelper(args[1]);
            if(Array.IndexOf(args,"--mcp")>=0){McpAccessHost.Run(args);return 0;}
            if(args[0]=="agent")return AgentHeadless.Run(args);
            var full=new string[args.Length+1];
            full[0]="agent";
            Array.Copy(args,0,full,1,args.Length);
            return AgentHeadless.Run(full);
        }
    }
}
