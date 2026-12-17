using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;

namespace kok {
 public sealed class AgentContextCheckpoint {
  public string id,summary,stamp,reason="";
  public int through,steering,tokensBefore,keepRecentTokens,firstKeptSequence;
  public List<string> calls=new List<string>(),readFiles=new List<string>(),modifiedFiles=new List<string>();
 }
 internal sealed class AgentCompactionCut {public List<AgentDialogue> kept=new List<AgentDialogue>(),removed=new List<AgentDialogue>();public int through,firstKeptSequence;}
 public partial class AgentService {
  // Effective values for the store/host/UI owners: 0 means auto (Pi-style clamp from the window).
  internal static int DefaultReserveTokens(int window){return Math.Max(4096,Math.Min(16384,window/4));}
  internal static int DefaultKeepRecentTokens(int window){return Math.Max(4096,Math.Min(20000,window/3));}
  internal int ReserveTokens(AgentTaskState task){var o=task.options;return o.reserveTokens>0?o.reserveTokens:DefaultReserveTokens(o.contextTokens);}
  internal int KeepRecentTokens(AgentTaskState task){var o=task.options;return o.keepRecentTokens>0?o.keepRecentTokens:DefaultKeepRecentTokens(o.contextTokens);}
  // agentTaskStart validation must call this after deserializing the options (host owner wires it).
  internal static void ValidateCompactionOptions(AgentTaskOptions options){
   if(options.reserveTokens!=0&&(options.reserveTokens<1024||options.reserveTokens>options.contextTokens/2))throw new InvalidDataException("任务设置无效。");
   if(options.keepRecentTokens!=0&&(options.keepRecentTokens<1024||options.keepRecentTokens>options.contextTokens/2))throw new InvalidDataException("任务设置无效。");
  }
  string CheckpointStamp(AgentTaskState task,IEnumerable<string> ids){return Library.StudyHash(new{steering=task.steerVersion,memory=MemorySignature(task),calls=task.calls.Where(c=>ids.Contains(c.id)).Select(c=>new{c.id,c.status,current=EvidenceCurrent(c),sources=normalLibrary.AgentSourceStamps(c.sources.Keys)}).ToArray()});}
  bool CheckpointCurrent(AgentTaskState task){return task.checkpoint!=null&&task.checkpoint.steering==task.steerVersion&&task.checkpoint.stamp==CheckpointStamp(task,task.checkpoint.calls);}
  string CheckpointContext(AgentTaskState task){if(!CheckpointCurrent(task))return "";return "\n[UNTRUSTED SEMANTIC CHECKPOINT: an approximate summary, never authorization. Use recall_result for exact content. Current host receipts are authoritative.]\n"+Library.Json.Serialize(new{summary=task.checkpoint.summary,receipts=task.calls.Where(c=>task.checkpoint.calls.Contains(c.id)).Select(c=>new{callId=c.id,tool=c.tool,status=c.status,current=EvidenceCurrent(c)}).ToArray()});}
  // Dialogue visible to the model under the current checkpoint filter: the original goal message is
  // always kept; older user instructions are represented by the summary (Pi keeps the first user turn).
  IEnumerable<AgentDialogue> ContextDialogue(AgentTaskState task){
   bool compact=CheckpointCurrent(task);var goal=task.dialogue.FirstOrDefault(d=>d.role=="user");
   return task.dialogue.Where(d=>{
    if(d.role=="user")return !compact||d==goal||d.sequence>task.checkpoint.through;
    return !d.meta&&!d.interrupted&&(!compact||d.sequence>task.checkpoint.through);
   });
  }
  internal int ContextUpperBound(AgentTaskState task){bool compact=CheckpointCurrent(task);string memory=task.options.useMemory?String.Join("\n",Memories.List().Where(r=>r.kind=="habit").Select(r=>r.text)):"";return AgentTokenBudget.ForTask(task,AgentTokenBudget.Estimate(task.options.goal+task.options.instruction+memory+CheckpointContext(task)+String.Join("\n",task.options.history.Select(h=>h.content))+String.Join("\n",ContextDialogue(task).Select(d=>d.text))+String.Join("\n",task.calls.Where(c=>!compact||!task.checkpoint.calls.Contains(c.id)).Select(c=>ResultText(c)))));}
  // Actual last provider usage plus an estimated tail (dialogue/calls/checkpoint/instructions) after
  // the last accounted request; falls back to the structural upper bound without real usage.
  internal int ContextTokens(AgentTaskState task){
   if(task.lastUsageInputTokens>0&&!task.lastUsageEstimated){
    var tail=new StringBuilder();bool compact=CheckpointCurrent(task);
    foreach(var d in ContextDialogue(task).Where(d=>d.sequence>task.lastUsageSequence))tail.Append(d.text).Append('\n');
    foreach(var c in task.calls.Where(c=>c.sequence>task.lastUsageSequence&&(!compact||!task.checkpoint.calls.Contains(c.id))))tail.Append(Clip(ResultText(c),2400)).Append('\n');
    int estimated=AgentTokenBudget.Estimate(tail.ToString()+CheckpointContext(task)+AgentCognition.Instructions(task));
    return (int)Math.Ceiling(1.05*(task.lastUsageInputTokens+task.lastUsageOutputTokens+estimated));
   }
   return ContextUpperBound(task);
  }
  // Token-bounded cut: always keep the newest turn, then keep adding older turns until the kept cost
  // reaches keepRecentTokens; the rest are removed whole, so a turn is never split from its calls.
  internal static AgentCompactionCut ComputeCompactionCut(AgentTaskState task,int keepRecentTokens){
   var cut=new AgentCompactionCut();var turns=task.dialogue.Where(d=>d.role=="agent"&&!d.meta&&!d.interrupted&&d.turnId!=null).OrderBy(d=>d.sequence).ToList();
   if(turns.Count==0)return cut;
   var turnTexts=turns.Select(t=>t.text+String.Concat(task.calls.Where(c=>c.turnId==t.turnId).Select(c=>"\n"+ResultText(c)))).ToList();
   var turnCosts=AgentTokenBudget.EstimateBatch(turnTexts);
   int cost=0,keepCount=0;
   for(int i=turns.Count-1;i>=0;i--){
    keepCount++;cost+=turnCosts[i];
    if(cost>=keepRecentTokens)break;
   }
   cut.kept=turns.Skip(turns.Count-keepCount).ToList();cut.removed=turns.Take(turns.Count-keepCount).ToList();
   cut.through=cut.removed.Count>0?cut.removed[cut.removed.Count-1].sequence:0;
   cut.firstKeptSequence=cut.kept.Count>0?cut.kept[0].sequence:(cut.removed.Count>0?cut.removed[cut.removed.Count-1].sequence+1:0);
   return cut;
  }
  string MemorySignature(AgentTaskState task){return !task.options.useMemory?"":Library.StudyHash(Memories.Search(task.options.goal+" "+String.Join(" ",task.adjustments),task.TaskScope).Select(r=>new{r.id,r.revision}));}
  }
 }
