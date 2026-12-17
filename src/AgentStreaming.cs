using System;
using System.Text;
using System.Collections.Generic;

namespace kok {
 internal static class AgentPartialReply {
  // Only a top-level JSON reply string is displayable. Tool names/arguments never become prose.
  internal static string Visible(string raw,string protocol){
   return ModuleContext.Text(AgentBusinessCore.Invoke<Dictionary<string,object>>("partial_reply_visible",new{raw=raw??"",protocol=protocol??""}),"text");
  }
 }
 public sealed partial class AgentTaskEngine {
  readonly StringBuilder delivered=new StringBuilder();string streamRequest,streamProtocol;int streamSteering;
  internal void BeginStream(string request,string protocol){lock(gate){InterruptStream("replaced");streamRequest=request;streamProtocol=protocol;streamSteering=State.steerVersion;delivered.Clear();}}
  internal void StreamDelta(string text){lock(gate){if(streamRequest!=null&&delivered.Length<64000)delivered.Append(text,0,Math.Min(text.Length,64000-delivered.Length));}}
  void ClearStream(){streamRequest=null;delivered.Clear();}
  internal void InterruptStream(string reason){lock(gate){if(streamRequest==null)return;string text=AgentPartialReply.Visible(delivered.ToString(),streamProtocol),request=streamRequest;ClearStream();if(!String.IsNullOrWhiteSpace(text))Emit("assistant.interrupted",new{requestId=request,text,reason,steering=streamSteering,protocol=streamProtocol});}}
 }
}
