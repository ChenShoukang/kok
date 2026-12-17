using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace kok {
    // Declarative extension packages (v1): workspace.cjs owns directory scanning, revision hashing,
    // path-containment guards, plugin manifest parsing and prompt markdown templates.
    public sealed class KokPlugin { public string name,version="",description="",path; public List<string> skills=new List<string>(),prompts=new List<string>(); }
    public sealed class KokPrompt { public string name,description,template,path,plugin; }
    public static class AgentPlugins {
        public const int MaxPlugins=32,MaxManifestBytes=64*1024,MaxPrompts=32,MaxTemplate=8000,MaxName=64,MaxVersion=32,MaxDescription=200,MaxPaths=16;
        static readonly object gate=new object();
        static List<KokPlugin> cache;static string cacheKey,revision="";
        internal static string UserRootOverride="";
        public static string Revision {get{lock(gate)return revision;}}
        public static void Reload(){lock(gate){cache=null;cacheKey=null;revision="";}}

        public static List<KokPlugin> Discover(string appDir,string userDir,string libraryDir){
            string user=String.IsNullOrWhiteSpace(UserRootOverride)?userDir:UserRootOverride;
            var roots=new List<object>();
            if(!String.IsNullOrWhiteSpace(appDir))roots.Add(new{key="app",path=Path.Combine(appDir,"ui","plugins")});
            if(!String.IsNullOrWhiteSpace(user))roots.Add(new{key="user",path=Path.Combine(user,".kok","plugins")});
            if(!String.IsNullOrWhiteSpace(libraryDir))roots.Add(new{key="library",path=Path.Combine(libraryDir,".kok","plugins")});
            var reply=LocalExecutors.Run("workspace.cjs","扩展","discover_plugins",new{roots,maxPlugins=MaxPlugins,maxManifestBytes=MaxManifestBytes,maxPaths=MaxPaths},CancellationToken.None);
            string next=ModuleContext.Text(reply,"revision");
            string key=Library.Json.Serialize(roots);
            lock(gate){
                if(cache!=null&&cacheKey==key&&revision==next)return new List<KokPlugin>(cache);
                var parsed=AgentTaskState.Get<List<KokPlugin>>(reply,"plugins")??new List<KokPlugin>();
                cache=parsed;cacheKey=key;revision=next;
                return new List<KokPlugin>(parsed);
            }
        }
        public static List<string> SkillRoots(List<KokPlugin> plugins){
            var roots=new List<string>();if(plugins==null)return roots;
            foreach(var plugin in plugins.Where(p=>p?.skills!=null))foreach(var dir in plugin.skills){
                if(!String.IsNullOrWhiteSpace(dir)&&Directory.Exists(dir)&&!roots.Any(e=>String.Equals(e,dir,StringComparison.OrdinalIgnoreCase)))roots.Add(dir);
            }
            return roots;
        }
        public static List<KokPrompt> Prompts(List<KokPlugin> plugins){
            if(plugins==null||plugins.Count==0)return new List<KokPrompt>();
            var reply=LocalExecutors.Run("workspace.cjs","扩展","discover_prompts",new{plugins=plugins.Select(p=>new{p.name,p.prompts}).ToArray(),maxPrompts=MaxPrompts,maxTemplate=MaxTemplate},CancellationToken.None,maxResultLength:8000000);
            return AgentTaskState.Get<List<KokPrompt>>(reply,"prompts")??new List<KokPrompt>();
        }
        public static string ApplyArguments(string template,string arguments){
            template=template??"";arguments=arguments??"";
            if(template.IndexOf("$ARGUMENTS",StringComparison.OrdinalIgnoreCase)>=0)return Regex.Replace(template,@"\$ARGUMENTS",_=>arguments,RegexOptions.IgnoreCase);
            return arguments.Length==0?template:template+"\n\n"+arguments;
        }
    }
}
