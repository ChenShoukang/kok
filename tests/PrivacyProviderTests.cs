using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using kok;

static class PrivacyProviderTests {
    class Handler:HttpMessageHandler {
        public static int calls;public static string address,mode="ok";public static bool authenticated;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token){calls++;address=request.RequestUri.AbsoluteUri;authenticated=request.Headers.Authorization!=null;
            if(mode=="redirect")return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Redirect));
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(mode=="bad"?"untrusted server text":Library.Json.Serialize(new{data=new[]{new{id="vision-model"},new{id="text-model"},new{id="vision-model"}}}),Encoding.UTF8,"application/json")});}
    }
    public static void Run(string root,Action<bool,string> check){
        Directory.CreateDirectory(root);var service=new TranslationService(Path.Combine(root,"ai"),()=>new Handler());service.SaveConfig(new Dictionary<string,object>{{"endpoint","http://127.0.0.1:1234/v1"},{"model","test-model"},{"apiKey","synthetic-test-key"}});string config=File.ReadAllText(Path.Combine(root,"ai","ai-settings.json"));
        var models=service.ModelsAsync(new Dictionary<string,object>(),CancellationToken.None).GetAwaiter().GetResult();check(models.SequenceEqual(new[]{"text-model","vision-model"})&&Handler.address=="http://127.0.0.1:1234/v1/models"&&Handler.authenticated,"model discovery uses the selected API, authenticates natively and deduplicates IDs");
        bool rejected=false;int before=Handler.calls;try{service.ModelsAsync(new Dictionary<string,object>{{"endpoint","https://other.example/v1"}},CancellationToken.None).GetAwaiter().GetResult();}catch(InvalidDataException){rejected=true;}check(rejected&&Handler.calls==before,"model discovery never forwards an existing credential to a changed endpoint");
        service.ModelsAsync(new Dictionary<string,object>{{"endpoint","http://localhost:11434/v1"},{"clearKey",true}},CancellationToken.None).GetAwaiter().GetResult();check(!Handler.authenticated&&File.ReadAllText(Path.Combine(root,"ai","ai-settings.json"))==config,"local model discovery can omit authentication without overwriting saved configuration");
        Handler.mode="bad";rejected=false;try{service.ModelsAsync(new Dictionary<string,object>(),CancellationToken.None).GetAwaiter().GetResult();}catch(InvalidDataException ex){rejected=!ex.Message.Contains("untrusted");}check(rejected,"invalid model-list responses do not expose server content");Handler.mode="ok";
        var normal=new Library(Path.Combine(root,"normal"));rejected=false;try{normal.RequireAiMode();}catch(InvalidOperationException){rejected=true;}check(rejected,"an unconfigured application never enables AI implicitly");normal.SetAppMode("smart",true);normal.RequireAiMode();normal.SetAppMode("pure",false);check(!new Library(normal.DataDir).AiEnabled,"pure mode and AI request restrictions persist after restart");
    }
}
