using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Linq;
using System.Threading;
using System.Collections.Generic;
using kok;

static class AgentWebTests {
 const int MaxPageBytes=2*1024*1024;
 sealed class Fixture : IDisposable {
  readonly TcpListener listener;readonly Thread thread;volatile bool running=true;
  readonly Dictionary<string,byte[]> bodies=new Dictionary<string,byte[]>();
  readonly Dictionary<string,string> types=new Dictionary<string,string>();
  readonly Dictionary<string,string> redirects=new Dictionary<string,string>();
  readonly HashSet<string> compressed=new HashSet<string>();
  volatile string lastTarget;
  int hits;
  public string LastTarget=>lastTarget;
  public int Hits=>Volatile.Read(ref hits);
  public int Port{get;private set;}
  public Fixture(){
   listener=new TcpListener(IPAddress.Loopback,0);listener.Start();Port=((IPEndPoint)listener.LocalEndpoint).Port;
   thread=new Thread(Loop){IsBackground=true};thread.Start();
  }
  public string Url(string path){return "http://127.0.0.1:"+Port+path;}
  public void Text(string path,string contentType,string text){types[path]=contentType;bodies[path]=Encoding.UTF8.GetBytes(text);}
  public void Raw(string path,string contentType,byte[] body){types[path]=contentType;bodies[path]=body;}
  public void Gzip(string path,string text){
   using(var buffer=new MemoryStream()){
    using(var gzip=new GZipStream(buffer,CompressionMode.Compress,true)){var bytes=Encoding.UTF8.GetBytes(text);gzip.Write(bytes,0,bytes.Length);}
    Raw(path,"text/plain; charset=utf-8",buffer.ToArray());compressed.Add(path);
   }
  }
  public void Redirect(string path,string location){redirects[path]=location;}
  void Loop(){
   while(running){
    try{
     using(var client=listener.AcceptTcpClient())using(var stream=client.GetStream()){
      var reader=new StreamReader(stream,Encoding.ASCII,false,1024,true);string request=reader.ReadLine()??"";string line;while(!String.IsNullOrEmpty(line=reader.ReadLine())){}
      string target=request.Split(' ').ElementAtOrDefault(1);if(String.IsNullOrEmpty(target))continue;
      lastTarget=target;Interlocked.Increment(ref hits);string path=target.Split('?')[0];
      string location;if(redirects.TryGetValue(path,out location)){Write(stream,"302 Found","text/plain",Encoding.UTF8.GetBytes("redirect"),location);continue;}
      byte[] body;string type;if(bodies.TryGetValue(path,out body)){types.TryGetValue(path,out type);Write(stream,"200 OK",type??"application/octet-stream",body,null,compressed.Contains(path));}else Write(stream,"404 Not Found","text/plain",Encoding.UTF8.GetBytes("missing"),null);
     }
    }catch{}
   }
  }
  static void Write(NetworkStream stream,string status,string type,byte[] body,string location,bool gzip=false){
   var header=new StringBuilder();header.Append("HTTP/1.1 ").Append(status).Append("\r\n");header.Append("Content-Type: ").Append(type).Append("\r\n");header.Append("Content-Length: ").Append(body.Length).Append("\r\n");if(location!=null)header.Append("Location: ").Append(location).Append("\r\n");if(gzip)header.Append("Content-Encoding: gzip\r\n");header.Append("Connection: close\r\n\r\n");
   var bytes=Encoding.ASCII.GetBytes(header.ToString());stream.Write(bytes,0,bytes.Length);stream.Write(body,0,body.Length);stream.Flush();
  }
  public void Dispose(){running=false;try{listener.Stop();}catch{}}
 }
 static bool Refused(Action action,string message){
  try{action();return false;}catch(InvalidDataException error){return error.Message.Contains(message);}
 }
 public static void Run(string root,Action<bool,string> check){
  Directory.CreateDirectory(root);
  using(var fixture=new Fixture())using(var outside=new Fixture()){
   var article=new StringBuilder();article.Append("<html><head><title>KOK TEST ARTICLE</title><meta property=\"og:site_name\" content=\"Evidence fixture\"></head><body><nav>NAVIGATION_JUNK</nav><article><h1>KOK TEST ARTICLE</h1>");article.Append("<p>SENTINEL_WEB_CONTENT the article body explains the topic in detail with enough prose for readability extraction.</p>");for(int paragraph=0;paragraph<6;paragraph++)article.Append("<p>Paragraph "+paragraph+" contains supporting evidence, a concrete example and a clear conclusion about the topic under discussion.</p>");article.Append("<p style=\"display:none\">HIDDEN_JUNK</p><script>SCRIPT_JUNK</script></article><footer>FOOTER_JUNK</footer></body></html>");
   fixture.Text("/article","text/html; charset=utf-8",article.ToString());
   fixture.Redirect("/redirect","/article");
   fixture.Redirect("/outside",outside.Url("/article"));
   fixture.Redirect("/loop","/loop");
   fixture.Raw("/legacy","text/html",Encoding.GetEncoding(54936).GetBytes(
    "<html><head><meta charset=\"gb18030\"><title>合成页面</title></head><body><main><p>本周合计 &amp; 说明</p></main></body></html>"));
   fixture.Text("/fragment","text/html","<nav>NAVIGATION_JUNK</nav><p>First &amp; literal</p><p>Second paragraph</p>");
   fixture.Text("/plain","text/plain; charset=utf-8","The comparison is <value> > 20.");
   fixture.Text("/feed","application/atom+xml","<feed><title>Example feed</title><entry><summary>Weekly total 94.</summary></entry></feed>");
   fixture.Text("/empty","text/html","<html><head><title>Title only</title></head><body><script>SCRIPT_JUNK</script></body></html>");
   fixture.Text("/limit","text/plain; charset=utf-8",new string('m',MaxPageBytes));
   fixture.Gzip("/gzip","Compressed weekly evidence.");
   fixture.Gzip("/big-gzip",new string('m',MaxPageBytes+1));
   fixture.Text("/binary","image/png","not really an image");
   fixture.Raw("/big","text/html; charset=utf-8",new byte[3*1024*1024]);
   fixture.Text("/search","application/json","\uFEFF{\"results\":[{\"title\":\"Invalid row\",\"url\":\"missing-host\"},{\"title\":\"First result\",\"url\":\"https://example.org/a\",\"content\":\"Snippet one\"},{\"title\":\"Second result\",\"url\":\"https://example.org/b\",\"content\":\"Snippet two\"}]}");
   fixture.Text("/invalid-search","application/json","{\"results\":false}");
   string previous=Environment.GetEnvironmentVariable("KOK_TEST_ALLOW_LOOPBACK_WEB");
   try{
    var lib=new Library(Path.Combine(root,"library"));lib.SetAppMode("smart",true);
    var ai=new TranslationService(lib.DataDir);
    var context=new ModuleContext(lib,ai,new ModulePolicy(lib),null,CancellationToken.None,null,new Operations(lib,null),null,appDirectory:AppDomain.CurrentDomain.BaseDirectory);
    var state=new AgentTaskState{id=Guid.NewGuid().ToString("N"),options=new AgentTaskOptions{sessionId=Guid.NewGuid().ToString("N"),goal="web fixture",allowed=new List<string>()}};
    var tools=AgentWeb.Tools();
    var fetch=tools.Single(t=>t.Name=="fetch_url");var search=tools.Single(t=>t.Name=="web_search");
    Func<string,AgentToolReceipt> readUrl=url=>fetch.ExecuteWithContext(context,state,new AgentCall {
     id=Guid.NewGuid().ToString("N"),tool="fetch_url",args=new Dictionary<string,object>{{"url",url}}
    },CancellationToken.None).GetAwaiter().GetResult();
    Func<string,AgentToolReceipt> read=path=>readUrl(fixture.Url(path));
    Environment.SetEnvironmentVariable("KOK_TEST_ALLOW_LOOPBACK_WEB",null);
    check(Refused(()=>read("/article"),"本机或内网")&&fixture.Hits==0,"web fetch refuses loopback before dispatch in normal profiles");
    check(new[]{"https://10.1.2.3/","https://169.254.1.1/","https://192.0.2.1/","https://[fc00::1]/","https://[::ffff:192.168.1.1]/"}
     .All(url=>Refused(()=>readUrl(url),"内网或保留")),"the web executor refuses private, link-local and reserved address ranges");
    Environment.SetEnvironmentVariable("KOK_TEST_ALLOW_LOOPBACK_WEB","1");
    check(AgentRules.WriteTools.Contains("fetch_url")&&AgentRules.WriteTools.Contains("web_search")&&!AgentRules.ReadTools.Contains("fetch_url"),"network reads are approval-only tools rather than silently running read tools");
    bool rejectedUrl=false;try{AgentRules.ValidateAction(new AgentAction{tool="fetch_url",args=new Dictionary<string,object>{{"url","file:///C:/secret.txt"}}},id=>true);}catch(FormatException){rejectedUrl=true;}check(rejectedUrl,"fetch_url rejects non-http schemes before a request is proposed");
    var receipt=read("/article");
    string text=Convert.ToString(receipt.result["text"]);
    check(text.Contains("SENTINEL_WEB_CONTENT")&&text.Contains("KOK TEST ARTICLE")&&!text.Contains("_JUNK")&&
     Convert.ToString(receipt.result["site"])=="Evidence fixture"&&DateTime.TryParse(Convert.ToString(receipt.result["fetchedAt"]),out var fetchedAt)&&
     Convert.ToInt64(receipt.result["bytes"])==Encoding.UTF8.GetByteCount(article.ToString()),
     "the local web executor extracts article text and metadata and drops navigation, scripts and hidden text");
    var redirected=read("/redirect");
    check(Convert.ToString(redirected.result["url"]).EndsWith("/article"),"fetch_url follows validated redirects and reports the final URL");
    check(Refused(()=>read("/outside"),"超出已确认的来源")&&outside.Hits==0,"a loopback page redirect cannot contact a second local origin");
    check(Refused(()=>read("/loop"),"重定向次数过多"),"the web executor stops redirect loops at the existing hop limit");
    check(Convert.ToString(read("/gzip").result["text"]).Contains("Compressed weekly evidence"),"the web executor decodes gzip before extracting text");
    check(Refused(()=>read("/big-gzip"),"MB"),"the web limit applies to decompressed bytes");
    var legacy=read("/legacy");
    check(Convert.ToString(legacy.result["title"])=="合成页面"&&Convert.ToString(legacy.result["text"]).Contains("本周合计 & 说明"),
     "the web executor uses a GB18030 HTML declaration and decodes escaped text");
    string fragment=Convert.ToString(read("/fragment").result["text"]);
    check(fragment.Contains("First & literal\nSecond paragraph")&&!fragment.Contains("NAVIGATION_JUNK"),
     "the HTML fallback keeps both paragraphs of a short fragment and drops navigation");
    check(Convert.ToString(read("/plain").result["text"]).Contains("The comparison is <value> > 20."),
     "a plain text response keeps literal angle brackets");
    string feed=Convert.ToString(read("/feed").result["text"]);
    check(feed.Contains("Weekly total 94.")&&!feed.Contains("<summary>"),
     "an approved XML feed still returns readable text");
    bool empty=false;try{read("/empty");}catch(InvalidDataException error){empty=error.Message.Contains("未能从该网页提取正文");}
    check(empty,"an HTML title and script alone cannot produce a successful article receipt");
    var maximum=read("/limit");
    check(Convert.ToInt64(maximum.result["bytes"])==MaxPageBytes&&Convert.ToString(maximum.result["text"]).Contains("Excerpt truncated"),
     "the web executor accepts the complete 2 MiB body and limits the returned excerpt");
    bool oversized=false;try{read("/big");}catch(InvalidDataException error){oversized=error.Message.Contains("MB");}
    check(oversized,"oversized web responses are rejected before entering the model context");
    bool binaryRejected=false;try{read("/binary");}catch(InvalidDataException){binaryRejected=true;}
    check(binaryRejected,"non-text web responses are rejected");
    ai.SaveConfig(new Dictionary<string,object>{{"endpoint","http://127.0.0.1:1/v1"},{"model","fixture-model"},{"language","简体中文"},{"searchEndpoint",fixture.Url("/search")}});
    state.options.searchEndpoint=ai.SearchEndpoint;
    check(ai.SearchEndpoint==fixture.Url("/search"),"search endpoint is stored encrypted-config-adjacent and exposed to approved web search");
    Func<string,int,AgentToolReceipt> find=(words,limit)=>search.ExecuteWithContext(context,state,new AgentCall{id=Guid.NewGuid().ToString("N"),tool="web_search",
     args=new Dictionary<string,object>{{"query",words},{"limit",limit}}},CancellationToken.None).GetAwaiter().GetResult();
    var found=find("kok & test",5);
    string results=Convert.ToString(found.result["text"]);
    check(results.Contains("First result")&&results.Contains("https://example.org/a")&&results.Contains("Second result")&&
     !results.Contains("Invalid row"),"the web executor reads SearXNG JSON with a BOM and skips rows without a usable URL");
    check(fixture.LastTarget=="/search?q=kok+%26+test&format=json"&&Convert.ToString(found.result["origin"])==fixture.Url(""),
     "the default search endpoint encodes the approved query and requests JSON from the recorded origin");
    ai.SaveConfig(new Dictionary<string,object>{{"searchEndpoint",fixture.Url("/search?q={query}&format=json")}});
    int hits=fixture.Hits;
    check(Refused(()=>find("kok test",1),"搜索服务地址已更改")&&fixture.Hits==hits,"changing search configuration invalidates a pending task's approved endpoint");
    state.options.searchEndpoint=ai.SearchEndpoint;
    var limited=find("kok & test",1);
    check(Convert.ToString(limited.result["text"]).Contains("First result")&&!Convert.ToString(limited.result["text"]).Contains("Second result"),
     "the search limit counts accepted results in their original order");
    check(fixture.LastTarget=="/search?q=kok%20%26%20test&format=json","existing search URL templates still substitute one encoded search string");
    ai.SaveConfig(new Dictionary<string,object>{{"searchEndpoint",fixture.Url("/outside")}});
    state.options.searchEndpoint=ai.SearchEndpoint;
    check(Refused(()=>find("kok test",5),"超出已确认的来源")&&outside.Hits==0,"search redirects cannot forward query traffic to another origin");
    ai.SaveConfig(new Dictionary<string,object>{{"searchEndpoint",fixture.Url("/invalid-search")}});
    state.options.searchEndpoint=ai.SearchEndpoint;
    check(Refused(()=>find("kok test",5),"SearXNG"),"invalid SearXNG response shapes return a readable failure");
   } finally {Environment.SetEnvironmentVariable("KOK_TEST_ALLOW_LOOPBACK_WEB",previous);}
  }
 }
}
