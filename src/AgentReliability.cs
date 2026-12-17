using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;

namespace kok {
 public sealed class AgentHttpFailure:AgentFailure {
  public AgentHttpFailure(string kind,string message,int status,bool retryable=false,int retryAfterMs=0):base(kind,message,retryable,status,retryAfterMs){}
  public static async Task<AgentHttpFailure> Read(HttpResponseMessage response,CancellationToken token){
   string bodyText="";int status=(int)response.StatusCode,after=0;
   var retry=response.Headers.RetryAfter;if(retry!=null){double seconds=retry.Delta.HasValue?retry.Delta.Value.TotalSeconds:retry.Date.HasValue?(retry.Date.Value-DateTimeOffset.UtcNow).TotalSeconds:0;after=(int)Math.Max(0,Math.Min(3600000,seconds*1000));}
   // Provider error text is inspected in memory only. It may echo prompts, paths or secrets.
   try{using(var stream=await response.Content.ReadAsStreamAsync())using(token.Register(()=>stream.Dispose()))using(var reader=new StreamReader(stream,Encoding.UTF8)){
    var text=new StringBuilder();var buffer=new char[1024];while(text.Length<8192){int n=await reader.ReadAsync(buffer,0,Math.Min(buffer.Length,8192-text.Length));if(n==0)break;text.Append(buffer,0,n);}
    bodyText=text.ToString();
   }}catch(OperationCanceledException){throw;}catch{token.ThrowIfCancellationRequested();}
   var c=AgentBusinessCore.Invoke<Dictionary<string,object>>("classify_http_failure",new{status,retryAfterMs=after,bodyText});
   return new AgentHttpFailure(ModuleContext.Text(c,"kind"),ModuleContext.Text(c,"message"),status,AgentTaskState.Get<bool>(c,"retryable"),AgentTaskState.Get<int>(c,"retryAfterMs"));
  }
 }
 public static class AgentRetry {
  public const int MaxRetries=2;
  public static int Delay(AgentFailure failure,int retry){return Math.Max(failure.retryAfterMs,500*(1<<Math.Min(retry,3))+Math.Abs(Guid.NewGuid().GetHashCode()%151));}
  public static bool Allowed(AgentFailure failure,int retry,int requests,int limit){return failure.retryable&&retry<MaxRetries&&requests<limit&&failure.retryAfterMs<=30000;}
 }
 public sealed class AgentConflictException:InvalidOperationException {public AgentConflictException(string message):base(message){}}
}
