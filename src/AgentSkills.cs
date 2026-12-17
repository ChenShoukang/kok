using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Collections.Generic;

namespace kok {
    // Pi / Agent-Skills compatible, text-only skills. workspace.cjs owns directory scanning,
    // revision hashing and SKILL.md frontmatter parsing; business core renders <available_skills> XML.
    public sealed class AgentSkill { public string name,description,path,source,body; public bool disabled; }
    public static class AgentSkills {
        public const int MaxSkills=100,MaxFiles=2000,MaxDepth=4,MaxName=64,MaxDescription=1024,MaxBody=20000;
        static readonly object gate=new object();
        static List<AgentSkill> cache;static string cacheKey,revision="";
        internal static string UserRootOverride="";
        public static string Revision {get{lock(gate)return revision;}}
        public static void Reload(){lock(gate){cache=null;cacheKey=null;revision="";}}
        public static List<AgentSkill> Discover(string appDir,string userDir,string libraryDir,IEnumerable<string> extraRoots=null){
            string user=String.IsNullOrWhiteSpace(UserRootOverride)?userDir:UserRootOverride;
            var roots=new List<KeyValuePair<string,string>>();
            if(!String.IsNullOrWhiteSpace(appDir))roots.Add(new KeyValuePair<string,string>("app",Path.Combine(appDir,"ui","skills")));
            if(!String.IsNullOrWhiteSpace(user))roots.Add(new KeyValuePair<string,string>("user",Path.Combine(user,".agents","skills")));
            if(!String.IsNullOrWhiteSpace(libraryDir))roots.Add(new KeyValuePair<string,string>("library",Path.Combine(libraryDir,".agents","skills")));
            if(extraRoots!=null)foreach(var extra in extraRoots){
                if(String.IsNullOrWhiteSpace(extra))continue;
                string path;try{path=Path.GetFullPath(extra);}catch{continue;}
                if(!roots.Any(r=>String.Equals(r.Value,path,StringComparison.OrdinalIgnoreCase)))roots.Add(new KeyValuePair<string,string>("plugin",path));
            }
            var reply=LocalExecutors.Run("workspace.cjs","扩展","discover_skills",new{
                roots=roots.Select(r=>new{key=r.Key,path=r.Value}).ToArray(),
                maxSkills=MaxSkills,maxFiles=MaxFiles,maxDepth=MaxDepth,maxBody=MaxBody
            },CancellationToken.None,maxResultLength:16000000);
            string next=ModuleContext.Text(reply,"revision");
            string key=String.Join("|",roots.Select(r=>r.Key+"="+r.Value));
            lock(gate){
                if(cache!=null&&cacheKey==key&&revision==next)return new List<AgentSkill>(cache);
                var parsed=AgentTaskState.Get<List<AgentSkill>>(reply,"skills")??new List<AgentSkill>();
                cache=parsed;cacheKey=key;revision=next;
                return new List<AgentSkill>(parsed);
            }
        }
        public static string IndexXml(List<AgentSkill> skills){
            if(skills==null||!skills.Any(skill=>skill!=null&&!skill.disabled))return "";
            return AgentResearchKernel.RunLocal<string>("skills_index_xml",new{skills});
        }
        public static AgentSkill Find(List<AgentSkill> skills,string name){
            return skills==null||String.IsNullOrEmpty(name)?null:skills.FirstOrDefault(skill=>skill!=null&&skill.name==name);
        }
        public static AgentToolSpec Tools(){
            return ActionSchemas.Tool("load_skill",requires:Need.None,validate:ActionSchemas.RuleValidator("load_skill"));
        }
        public static string LoadBody(string appDir,string userDir,string libraryDir,string name,IEnumerable<string> extraRoots=null){
            var skill=Find(Discover(appDir,userDir,libraryDir,extraRoots),name);
            if(skill==null)throw new InvalidDataException("找不到技能。");
            string body=skill.body??"";
            return body.Length>MaxBody?body.Substring(0,MaxBody):body;
        }
    }
}
