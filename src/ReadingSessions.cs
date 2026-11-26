using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace kok {
    public partial class MainWindow {
        static readonly string[] ReadingSessionActions={"readTranslationView","saveTranslationView","deleteTranslationView"};
        string TranslationViewPath(Entry entry){using(var hash=System.Security.Cryptography.SHA256.Create())return Path.Combine(normalLibrary.DataDir,"translations","view-"+BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(entry.id))).Replace("-","").ToLowerInvariant()+".json");}
        async Task<object> HandleReadingSessionAction(string action,Dictionary<string,object> args){
            var entry=RequireEntry(args);string path=TranslationViewPath(entry);
            if(action=="deleteTranslationView"){if(File.Exists(path))File.Delete(path);return true;}
            var info=new FileInfo(entry.path);string stamp=info.Length+"|"+info.LastWriteTimeUtc.Ticks;using(var hash=System.Security.Cryptography.SHA256.Create())stamp+="|"+Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(Library.Json.Serialize(entry.chapterTexts))));
            if(action=="readTranslationView")return await Task.Run(()=>{if(!File.Exists(path)||new FileInfo(path).Length>24*1024*1024)return null;try{var document=Library.Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(path,Encoding.UTF8));return Convert.ToString(document["sourceStamp"])==stamp?document["view"]:null;}catch{return null;}});
            var view=Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(args["view"]));
            if(view==null||!view.ContainsKey("parts")||Convert.ToString(view.ContainsKey("itemId")?view["itemId"]:"")!=entry.id)throw new InvalidDataException("译文与原文件不匹配。");
            var allowed=new[]{"kind","itemId","name","title","titleIsUi","parts","originalParts","headings","headingUi","pages","pageRatios","format","rebuilt","marked","signature","indices","language","complete","scope","layout","readingMarks","comparisonPosition","comparisonMode","sourceIndex","cues"};view=view.Where(p=>allowed.Contains(p.Key)).ToDictionary(p=>p.Key,p=>p.Value);string json=Library.Json.Serialize(new{sourceStamp=stamp,view=view});if(json.Length>12*1024*1024)throw new InvalidDataException("译文文件过大，请按章节或页面导出。");
            backgroundLibraryWrites++;try{await Task.Run(()=>{Directory.CreateDirectory(Path.GetDirectoryName(path));string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";try{File.WriteAllText(temp,json,new UTF8Encoding(false));if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);}finally{if(File.Exists(temp))File.Delete(temp);}});}finally{backgroundLibraryWrites--;}return true;
        }
    }
}
