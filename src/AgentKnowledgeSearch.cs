using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
namespace kok {
 public partial class Library {
  // Fragment-level search: several anchored evidence snippets per source are returned so the
  // model can inspect different parts of one long file without a full read of every source.
  async Task<object> AgentSearchCurrent(Dictionary<string,object> args,List<string> allowed,CancellationToken token){
   RequireAiMode();string query=ModuleContext.Text(args,"query");if(String.IsNullOrWhiteSpace(query))return AgentSearch(args,allowed);
   int limit=args.ContainsKey("limit")?Convert.ToInt32(args["limit"]):12;limit=Math.Max(1,Math.Min(24,limit));
   string kind=ModuleContext.Text(args,"kind"),collection=ModuleContext.Text(args,"collection"),tag=ModuleContext.Text(args,"tag");
   var scope=new HashSet<string>(allowed);string[] ids;lock(gate)ids=Db.items.Where(e=>scope.Contains(e.id)&&(kind==""||e.kind==kind)&&(collection==""||e.collection==collection)&&(tag==""||e.tags.Contains(tag))).Select(e=>e.id).ToArray();
   var cfg=ReadEmbeddingConfig();var result=await SearchKnowledge(query,ids,cfg.enabled?"hybrid":"lexical",limit,token,validate:RequireAiMode,maxPerFile:3);
   token.ThrowIfCancellationRequested();RequireAiMode();
   lock(gate){
    var hits=result.hits.Where(h=>Find(h.itemId)!=null).Select(h=>{var e=Find(h.itemId);return new{h.itemId,h.name,h.kind,h.text,agentLine=AgentLine(e),entryName=e==null?h.itemId:e.name,h.anchor};}).ToArray();
    var formatted=AgentResearchKernel.RunLocal<Dictionary<string,object>>("format_knowledge_search",new{hits,notice=result.notice??""},4000000);
    var itemIds=AgentTaskState.Get<string[]>(formatted,"ids")??new string[0];
    var refs=AgentTaskState.Get<List<ChatReference>>(formatted,"references")??new List<ChatReference>();
    return new Dictionary<string,object>{{"text",ModuleContext.Text(formatted,"text")},{"ids",itemIds},{"references",refs},{"_sourceStamps",AgentSourceStamps(itemIds)}};
   }
  }
 }
}
