using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace kok {
    public class AgentAction { public string tool,why; public Dictionary<string,object> args=new Dictionary<string,object>(); }
    public class AgentReply { public string reply; public List<AgentAction> actions=new List<AgentAction>(); public bool done; }
    // Internal lifecycle/middleware seams (M0-4). All delegates are optional and null by default, so the
    // engine keeps byte-identical behavior unless the host explicitly registers them.
    public sealed class AgentToolHooks {
        public Func<AgentTaskEngine,AgentCall,string> BeforeToolCall;                                        // null/"" allow; non-empty reason blocks execution
        public Func<AgentTaskEngine,AgentCall,Dictionary<string,object>,Dictionary<string,object>> AfterToolCall; // null return keeps the original result
        public Action<AgentTaskEngine> PrepareRequest;                                                      // before the request context is built
        public Action<AgentTaskEngine,List<object>> TransformContext;                                       // after TaskMessages, before the provider call
        public Func<AgentTaskEngine,AgentModelTurn,string> FinishTurn;                                      // "continue" forces one extra model round (once per task)
    }
    // One registry drives the native provider schema, the compatible JSON protocol text and local validation.
    // Every action is validated here; writes only become proposals that the user confirms in the interface.
    public sealed class AgentToolSpec {
        public Func<ModuleContext,AgentTaskState,AgentCall,CancellationToken,Task<AgentToolReceipt>> ExecuteWithContext;public Action<AgentAction,Func<string,bool>> Validate;public Func<Library,AgentTaskState,AgentCall,CancellationToken,Task<Dictionary<string,object>>> Read;public Func<Library,AgentTaskState,AgentCall,CancellationToken,AgentToolReceipt> Execute;
        public string Name,Description,Signature,Module,CapabilityId,Title;public Need? Requires;public bool Write;public Dictionary<string,object> Properties;public string[] Required;
        // Execution hints: "" keeps the existing parallel read batch; "serial" runs this read tool alone in call order.
        public string Mode="";
        public object Schema(){var p=new Dictionary<string,object>(Properties){{"why",AgentRules.Str("One short reason shown to the user",300)}};return new{type="function",function=new{name=Name,description=Description,parameters=new Dictionary<string,object>{{"type","object"},{"properties",p},{"required",Required},{"additionalProperties",false}}}};}
    }
    public static class AgentRules {
        public const int MaxActions=4,MaxRounds=24,MaxRepairs=2,Version=3;
        internal static readonly string[] Kinds={"video","photo","music","document","book"};
        internal static Dictionary<string,object> Str(string d,int max,string[] values=null){var s=new Dictionary<string,object>{{"type","string"},{"description",d},{"maxLength",max}};if(values!=null)s["enum"]=values;return s;}
        internal static Dictionary<string,object> Arr(string d,int max,object items){return new Dictionary<string,object>{{"type","array"},{"description",d},{"maxItems",max},{"items",items}};}
        internal static Dictionary<string,object> Props(params object[] pairs){var p=new Dictionary<string,object>();for(int n=0;n<pairs.Length;n+=2)p[(string)pairs[n]]=pairs[n+1];return p;}
        internal static readonly object Id=Str("32-character file ID from the catalog or a tool result",32);
        public static AgentToolSpec[] Tools {get{return ModuleRegistry.Builtins.Tools;}}
        public static string[] ReadTools {get{return Tools.Where(t=>!t.Write).Select(t=>t.Name).ToArray();}}
        public static string[] WriteTools {get{return Tools.Where(t=>t.Write).Select(t=>t.Name).ToArray();}}
        public static object[] Schemas(bool writes,Library library=null,bool external=false){return Tools.Where(t=>(writes||!t.Write)&&(external||t.Module!="mcp")&&(library==null||ModuleRegistry.Builtins.ToolEnabled(t.Name,library))).Select(t=>t.Schema()).ToArray();}
        public static string NativeProtocol(bool english,bool modern=false){
            return ModuleContext.Text(AgentResearchKernel.RunLocal<Dictionary<string,object>>("agent_protocol",new{mode="native",english,modern}),"text");
        }
        public static string Protocol(bool english,Library library=null,bool external=false,Func<AgentToolSpec,bool> predicate=null){
            var available=Tools.Where(t=>(predicate==null||predicate(t))&&(external||t.Module!="mcp")&&(library==null||ModuleRegistry.Builtins.ToolEnabled(t.Name,library))).ToArray();
            return ModuleContext.Text(AgentResearchKernel.RunLocal<Dictionary<string,object>>("agent_protocol",new{
                mode="json",english,
                readSignatures=available.Where(t=>!t.Write).Select(t=>t.Signature).ToArray(),
                writeSignatures=available.Where(t=>t.Write).Select(t=>t.Signature).ToArray()
            }),"text");
        }
        public static void ValidateAction(AgentAction action,Func<string,bool> exists){
            if(action==null||action.tool==null||!ReadTools.Contains(action.tool)&&!WriteTools.Contains(action.tool))throw new FormatException("unknown tool "+(action==null?"":action.tool));
            if(action.why!=null&&action.why.Length>300)throw new FormatException("why is longer than 300 characters");var a=action.args??(action.args=new Dictionary<string,object>());
            var registered=Tools.First(t=>t.Name==action.tool);if(registered.Validate!=null){registered.Validate(action,exists);return;}
            var reply=AgentResearchKernel.RunLocal<Dictionary<string,object>>("agent_validate_builtin",new{action.tool,args=a});
            if(!AgentTaskState.Get<bool>(reply,"ok"))throw new FormatException(ModuleContext.Text(reply,"error"));
            foreach(string id in AgentTaskState.Get<List<string>>(reply,"idsToCheck")??new List<string>())
                if(!exists(id))throw new FormatException("unknown or out-of-scope file ID "+(id.Length>40?id.Substring(0,40):id));
        }
        // Problems are phrased for the model so a repair round can correct them; nothing runs from an invalid reply.
        public static bool TryParse(string answer,Func<string,bool> exists,out AgentReply reply,out string problem){
            reply=null;problem="";
            try{
                string text=(answer??"").Trim();if(text.StartsWith("```")){int first=text.IndexOf('\n'),last=text.LastIndexOf("```",StringComparison.Ordinal);if(first<0||last<=first)throw new FormatException("unterminated code fence");text=text.Substring(first+1,last-first-1).Trim();}
                AgentReply value;try{value=Library.Json.Deserialize<AgentReply>(text);}catch{throw new FormatException("the reply is not valid JSON");}
                if(value==null||String.IsNullOrWhiteSpace(value.reply))throw new FormatException("reply is missing");if(value.reply.Length>4000)throw new FormatException("reply is too long");
                value.actions=value.actions??new List<AgentAction>();if(value.actions.Count>MaxActions)throw new FormatException("at most "+MaxActions+" actions are allowed");
                for(int n=0;n<value.actions.Count;n++)try{ValidateAction(value.actions[n],exists);}catch(FormatException e){throw new FormatException("action "+(n+1)+" ("+(value.actions[n]==null?"":value.actions[n].tool)+"): "+e.Message);}
                if(!value.done&&value.actions.Count==0)value.done=true;reply=value;return true;
            }catch(Exception e){problem=e is FormatException?e.Message:"the reply is not valid JSON";return false;}
        }
        public static AgentReply Parse(string answer,Func<string,bool> exists){AgentReply value;string problem;if(!TryParse(answer,exists,out value,out problem))throw new InvalidDataException("Agent 返回的格式无效，未执行任何操作，请重试或换一种说法。");return value;}
    }
    public partial class Library {
        static string AgentLine(Entry e){return e.id+" | "+(e.name.Length>60?e.name.Substring(0,60):e.name)+" | "+e.kind+" "+e.ext+(String.IsNullOrEmpty(e.collection)?"":" | 分类:"+e.collection)+((e.tags??new List<string>()).Count>0?" | 标签:"+String.Join(",",e.tags.Take(6)):"");}
        public string AgentCatalog(List<string> contextIds,int recent){
            RequireAiMode();lock(gate){
                var focus=(contextIds??new List<string>()).Select(Find).Where(e=>e!=null).Take(24).ToList();
                var latest=Db.items.Where(e=>!focus.Contains(e)).OrderByDescending(e=>e.added,StringComparer.Ordinal).Take(recent).ToList();
                var text=new StringBuilder("资料库共 "+Db.items.Count+" 份。分类: "+String.Join(", ",Db.collections.Take(40))+"\n");
                if(focus.Count>0)text.Append("\n[用户选中的资料]\n"+String.Join("\n",focus.Select(AgentLine))+"\n");
                text.Append("\n[最近加入]\n"+String.Join("\n",latest.Select(AgentLine)));return text.ToString();
            }
        }
        public object AgentSearch(Dictionary<string,object> args,List<string> allowed=null){
            RequireAiMode();string query=Convert.ToString(args.ContainsKey("query")?args["query"]:"")??"",kind=Convert.ToString(args.ContainsKey("kind")?args["kind"]:"")??"",collection=Convert.ToString(args.ContainsKey("collection")?args["collection"]:"")??"",tag=Convert.ToString(args.ContainsKey("tag")?args["tag"]:"")??"";int limit=args.ContainsKey("limit")?Convert.ToInt32(args["limit"]):15;
            var indexed=String.IsNullOrWhiteSpace(query)?new HashSet<string>():new HashSet<string>(FullTextSearch(query));var allowedSet=allowed==null?null:new HashSet<string>(allowed);lock(gate){var rows=Db.items.Where(e=>(allowedSet==null||allowedSet.Contains(e.id))&&(kind==""||e.kind==kind)&&(collection==""||e.collection==collection)&&(tag==""||(e.tags??new List<string>()).Contains(tag))&&(query==""||indexed.Contains(e.id)||e.name.IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0||(e.notes??"").IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0)).OrderByDescending(e=>e.added,StringComparer.Ordinal).Take(limit).ToList();
                return new{text=rows.Count==0?"没有匹配的资料。":String.Join("\n",rows.Select(AgentLine)),ids=rows.Select(e=>e.id).ToList()};}
        }
        public bool AgentHas(string id){lock(gate)return Find(id)!=null;}
    }
}
