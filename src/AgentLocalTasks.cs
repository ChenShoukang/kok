using System;
using System.Globalization;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    // Deterministic, read-only library answers. The planner never calls a model, never uses
    // the network and never writes: it only reads entries that are already inside the scope.
    public sealed class AgentLocalTask {
        public bool handled;
        public string kind="",title="",summary="",reason="",scopeLabel="";
        public List<Dictionary<string,object>> stats=new List<Dictionary<string,object>>();
        public List<Dictionary<string,object>> items=new List<Dictionary<string,object>>();
        public int total;
        public bool truncated;
        public List<string> followups=new List<string>();
    }

    public static class AgentLocalTasks {
        public const int MaxItems=20;
        const int MaxRows=20;

        sealed class PlanReply {
            public bool handled=false,truncated=false;
            public string kind="",title="",summary="",reason="",scopeLabel="";
            public int total=0;
            public List<Dictionary<string,object>> stats=null;
            public List<string> followups=null,itemIds=null;
        }

        // The TypeScript business core owns query parsing, filtering (with BigInt 64-bit sizes),
        // grouping and summaries. The host supplies scoped metadata and hydrates full ItemRows.
        public static AgentLocalTask Plan(Library library,List<string> allowed,string scopeLabel,string goal) {
            if(String.IsNullOrWhiteSpace(goal))return new AgentLocalTask{reason="empty_goal"};
            if(library==null||library.Db==null)return new AgentLocalTask{reason="unavailable"};
            var allowedIds=new HashSet<string>(allowed??new List<string>(),StringComparer.Ordinal);
            var rows=(library.Db.items??new List<Entry>()).Where(e=>e!=null&&allowedIds.Contains(e.id)).ToList();
            var byId=rows.ToDictionary(e=>e.id);
            var entries=rows.Select(e=>new{
                id=e.id??"",name=e.name??"",kind=e.kind??"",ext=e.ext??"",collection=e.collection??"",
                added=e.added??"",sizeStr=e.size.ToString(CultureInfo.InvariantCulture),tags=e.tags,favorite=e.favorite
            }).ToArray();
            var reply=AgentResearchKernel.RunLocal<PlanReply>("plan_local_task",new{
                goal=goal.Trim(),scope=scopeLabel??"",collections=(library.Db.collections??new List<string>()).ToArray(),
                entries,maxItems=MaxItems,maxRows=MaxRows
            },8000000);
            var items=(reply.itemIds??new List<string>()).Where(byId.ContainsKey).Select(id=>ItemRow(byId[id])).ToList();
            return new AgentLocalTask{
                handled=reply.handled,kind=reply.kind??"",title=reply.title??"",summary=reply.summary??"",
                reason=reply.reason??"",scopeLabel=reply.scopeLabel??"",total=reply.total,truncated=reply.truncated,
                stats=reply.stats??new List<Dictionary<string,object>>(),items=items,followups=reply.followups??new List<string>()
            };
        }

        static Dictionary<string,object> ItemRow(Entry e) {
            return new Dictionary<string,object>{{"id",e.id??""},{"name",e.name??""},{"kind",e.kind??""},{"ext",e.ext??""},{"collection",e.collection??""},{"added",e.added??""},{"size",e.size},{"tags",e.tags==null?new List<string>():e.tags.ToList()},{"favorite",e.favorite}};
        }
    }
}
