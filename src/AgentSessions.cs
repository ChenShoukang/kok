using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Globalization;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace kok {
    public class AgentSessionEntry {public string type,id,parentId,created;public Dictionary<string,object> data;}
    public class AgentSessionMeta {public string id,title,created,updated,leafId;public int entries;public long bytes;}
    // Projection row with its native entry id so the UI can switch/fork from a specific message.
    public class AgentSessionMessage {public string id,role,content;}
    internal sealed class AgentSessionView {
        public string title,leafId;
        public List<AgentSessionMessage> messages;
        public List<Dictionary<string,object>> artifacts;
    }
    // Append-only Pi-style session tree. Line 1 is the session header; every further line is one entry.
    // Each line is an individually DPAPI-sealed JSON object under the current Windows account, base64 encoded.
    // Reads fail closed: a corrupt or short file is reported and never rewritten. Writes are atomic or append+flush.
    public sealed class AgentSessionStore {
        public const int MaxSessions=64,MaxEntries=4096,MaxMessageText=24000,MaxTitle=64;
        public const int MaxArtifacts=200,MaxTaskArtifacts=20,MaxArtifactName=200;
        public const long MaxBytes=8L*1024*1024;
        const string Corrupt="Agent 会话无法读取，原记录已保留。",BadSession="Agent 会话无效。",MissingSession="Agent 会话不存在。",MissingEntry="找不到会话条目。";
        const string Space="Agent 会话记录空间不足，请新建会话继续。",TooMany="Agent 会话数量已达上限，请先删除不需要的会话。";
        const string TooLong="消息内容过长，请缩短后重试。",TitleTooLong="会话标题过长，请缩短后重试。",ExistsMessage="Agent 会话已存在。";
        readonly string root;readonly object gate=new object();
        public AgentSessionStore(string dataDir){if(String.IsNullOrWhiteSpace(dataDir))throw new InvalidDataException(BadSession);root=Path.Combine(dataDir,"agent-sessions");}
        public string Root{get{return root;}}
        public static bool ValidId(string id){return id!=null&&Regex.IsMatch(id,"^[a-f0-9]{32}$");}

        public List<AgentSessionMeta> List(){lock(gate){
            var result=new List<AgentSessionMeta>();
            foreach(var file in SessionFiles())try{
                byte[] bytes=File.ReadAllBytes(file);if(bytes.Length==0||bytes.Length>MaxBytes)continue;
                string[] lines=SplitLines(bytes);if(lines.Length==0||lines.Length-1>MaxEntries)continue;
                var rows=lines.Select(Open).ToArray();
                var reply=AgentResearchKernel.RunLocal<SessionFileReply>("session_validate_file",new{id=SessionIdOf(file),mode="meta",rows,fallbackUpdated=File.GetLastWriteTimeUtc(file).ToString("o",CultureInfo.InvariantCulture),bytes=bytes.LongLength},16000000);
                if(reply!=null&&reply.ok&&reply.meta!=null)result.Add(reply.meta);
            }catch{}
            return result.OrderByDescending(meta=>ParseTime(meta.updated)).ThenBy(meta=>meta.id,StringComparer.Ordinal).ToList();
        }}
        public bool Exists(string id){lock(gate){return ValidId(id)&&File.Exists(SessionPath(id));}}
        public List<AgentSessionEntry> Entries(string id){lock(gate){return Read(id).Entries;}}
        public List<AgentSessionEntry> Tree(string id){lock(gate){return Read(id).Entries;}}
        public List<AgentSessionEntry> BranchEntries(string id,string leafId=null){lock(gate){
            var source=Read(id);
            var path=History<List<string>>(source,"branch",String.IsNullOrEmpty(leafId)?LeafOf(source.Entries):leafId);
            var entries=source.Entries.ToDictionary(entry=>entry.id,StringComparer.Ordinal);
            return path.Select(entryId=>entries[entryId]).ToList();
        }}
        public List<Dictionary<string,object>> Artifacts(string id,string leafId=null){return View(id,String.IsNullOrEmpty(leafId)?null:leafId).artifacts;}

        internal object TreeView(string id){lock(gate){
            var source=Read(id);
            return new{sessionId=id,title=Text(source.Header,"title")??"",leaf=LeafOf(source.Entries),
                entries=History<List<Dictionary<string,object>>>(source,"tree")};
        }}
        internal AgentSessionView View(string id,string leafId=null){lock(gate){return View(Read(id),leafId);}}
        internal AgentSessionView SwitchView(string id,string leafId){lock(gate){
            if(!ValidId(leafId))throw new InvalidDataException(BadSession);
            var view=View(Read(id),leafId);
            Append(id,"leaf",null,new Dictionary<string,object>{{"entryId",leafId}});
            return view;
        }}
        static AgentSessionView View(SessionData source,string leafId){
            if(leafId!=null&&(!ValidId(leafId)||!source.Entries.Any(entry=>entry.id==leafId)))throw new InvalidDataException(BadSession);
            var view=History<AgentSessionView>(source,"view",leafId??LeafOf(source.Entries));
            view.title=Text(source.Header,"title")??"";
            return view;
        }

        public AgentSessionEntry Append(string id,string type,string parentId,object data,string entryId=null){lock(gate){
            string path=SessionPath(id);if(!File.Exists(path))throw new InvalidDataException(MissingSession);
            if(String.IsNullOrEmpty(type)||type=="session")throw new InvalidDataException("会话条目类型无效。");
            if(entryId==null)entryId=Guid.NewGuid().ToString("N");else if(!ValidId(entryId))throw new InvalidDataException(BadSession);
            if(parentId!=null&&parentId.Length==0)parentId=null;
            if(parentId!=null&&!ValidId(parentId))throw new InvalidDataException(BadSession);
            var payload=ValidateEntryData(type,Copy(data));
            byte[] existing;try{existing=File.ReadAllBytes(path);}catch{throw new InvalidDataException(Corrupt);}
            if(existing.Length>MaxBytes)throw new InvalidDataException(Space);
            string[] lines=SplitLines(existing);ValidateAppendFile(id,lines);
            var entry=new AgentSessionEntry{type=type,id=entryId,parentId=parentId,created=Now(),data=payload};
            byte[] encoded=new UTF8Encoding(false).GetBytes(Seal(entry)+"\n");
            if(existing.Length+encoded.Length>MaxBytes)throw new InvalidDataException(Space);
            using(var stream=new FileStream(path,FileMode.Append,FileAccess.Write,FileShare.None)){stream.Write(encoded,0,encoded.Length);stream.Flush(true);}
            return entry;
        }}
        public string Leaf(string id){lock(gate){return LeafOf(Read(id).Entries);}}
        public void SetLeaf(string id,string entryId){lock(gate){
            if(!ValidId(entryId))throw new InvalidDataException(BadSession);
            var source=Read(id);if(!source.Entries.Any(entry=>entry.id==entryId))throw new InvalidDataException(MissingEntry);
            Append(id,"leaf",null,new Dictionary<string,object>{{"entryId",entryId}});
        }}
        public void Ensure(string id,string title,string cwd=""){lock(gate){
            string path=SessionPath(id);if(title==null)title="";
            if(title.Length>MaxTitle)throw new InvalidDataException(TitleTooLong);
            if(File.Exists(path))return;
            if(SessionFiles().Length>=MaxSessions)throw new InvalidDataException(TooMany);
            var header=new Dictionary<string,object>{{"type","session"},{"version",1},{"id",id},{"created",Now()},{"title",title},{"cwd",cwd??""}};
            WriteNew(path,new List<string>{Seal(header)});
        }}
        public void Rename(string id,string title){lock(gate){
            if(title==null||title.Length>MaxTitle)throw new InvalidDataException(TitleTooLong);
            var source=Read(id);var header=new Dictionary<string,object>(source.Header);header["title"]=title;
            var lines=new List<string>{Seal(header)};for(int n=1;n<source.Lines.Length;n++)lines.Add(source.Lines[n]);
            WriteReplace(SessionPath(id),lines);
        }}
        public void Delete(string id){lock(gate){
            string path=SessionPath(id);if(File.Exists(path))File.Delete(path);
            string temp=path+".tmp";if(File.Exists(temp))File.Delete(temp);
        }}
        public string Fork(string id,string fromEntryId,string newId,string title=null){lock(gate){
            if(!ValidId(newId)||!ValidId(fromEntryId))throw new InvalidDataException(BadSession);
            var source=Read(id);
            return CreateBranch(source,newId,History<ForkPlan>(source,"fork",fromEntryId,title));
        }}
        public string Clone(string id,string newId,string title=null){lock(gate){
            if(!ValidId(newId))throw new InvalidDataException(BadSession);
            var source=Read(id);
            return CreateBranch(source,newId,History<ForkPlan>(source,"fork",LeafOf(source.Entries),title));
        }}
        public List<ChatTurn> Projection(string id,string leafId=null){
            return ProjectionMessages(id,leafId).Select(message=>new ChatTurn{role=message.role,content=message.content}).ToList();
        }
        public List<AgentSessionMessage> ProjectionMessages(string id,string leafId=null){return View(id,leafId).messages;}

        sealed class HistoryReply<T> {public T result=default(T);public string error="";}
        sealed class ForkPlan {public string title="";public List<ForkRow> entries=null;}
        sealed class ForkRow {public string sourceId="",id="",parentId="",firstKeptEntryId="";}
        static T History<T>(SessionData source,string operation,string leafId=null,string title=null) where T:class {
            // A valid sealed session may project more text than the smaller business-rule replies.
            var reply=AgentBusinessCore.Invoke<HistoryReply<T>>("session_history",new{operation,entries=source.Entries,leafId,title,
                sourceTitle=Text(source.Header,"title"),limits=new{title=MaxTitle,artifacts=MaxArtifacts,artifactName=MaxArtifactName}},16000000);
            if(!String.IsNullOrEmpty(reply?.error))throw new InvalidDataException(reply.error);
            return reply?.result??throw new InvalidDataException(Corrupt);
        }
        sealed class SessionData{public Dictionary<string,object> Header;public string[] Lines;public List<AgentSessionEntry> Entries;}
        string SessionPath(string id){
            if(!ValidId(id))throw new InvalidDataException(BadSession);
            string path=Path.GetFullPath(Path.Combine(root,id+".jsonl.sealed"));
            string dir=Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
            if(!path.StartsWith(dir,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException(BadSession);
            return path;
        }
        string[] SessionFiles(){
            if(!Directory.Exists(root))return new string[0];
            return Directory.GetFiles(root).Where(file=>ValidId(SessionIdOf(file))&&Path.GetFileName(file).EndsWith(".jsonl.sealed",StringComparison.OrdinalIgnoreCase)).ToArray();
        }
        static string SessionIdOf(string file){
            string name=Path.GetFileName(file);
            return name.EndsWith(".jsonl.sealed",StringComparison.OrdinalIgnoreCase)?name.Substring(0,name.Length-".jsonl.sealed".Length):"";
        }
        static string Now(){return DateTime.UtcNow.ToString("o",CultureInfo.InvariantCulture);}
        static string Seal(object value){
            byte[] bytes=ProtectedData.Protect(Encoding.UTF8.GetBytes(Library.Json.Serialize(value)),null,DataProtectionScope.CurrentUser);
            return Convert.ToBase64String(bytes);
        }
        static Dictionary<string,object> Open(string line){
            object value;
            try{value=Library.Json.DeserializeObject(Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(line),null,DataProtectionScope.CurrentUser)));}
            catch{throw new InvalidDataException(Corrupt);}
            var row=value as Dictionary<string,object>;if(row==null)throw new InvalidDataException(Corrupt);
            return row;
        }
        static string[] SplitLines(byte[] bytes){
            string[] lines=Encoding.UTF8.GetString(bytes).Split('\n');
            if(lines.Length>0&&lines[lines.Length-1].Length==0)Array.Resize(ref lines,lines.Length-1);
            return lines;
        }
        static string Text(Dictionary<string,object> value,string key){
            object raw;if(value==null||!value.TryGetValue(key,out raw)||raw==null)return null;
            var text=raw as string;return text??Convert.ToString(raw,CultureInfo.InvariantCulture);
        }
        static DateTime ParseTime(string value){
            DateTime parsed;
            return DateTime.TryParse(value,CultureInfo.InvariantCulture,DateTimeStyles.AdjustToUniversal|DateTimeStyles.AssumeUniversal,out parsed)?parsed:DateTime.MinValue;
        }
        static Dictionary<string,object> Copy(object data){
            if(data==null)return new Dictionary<string,object>();
            try{return Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(data))??new Dictionary<string,object>();}
            catch{throw new InvalidDataException("会话条目无效。");}
        }
        sealed class EntryDataReply { public bool ok = false, normalizeAgentRole = false, clearFirstKept = false; public string error = ""; }
        sealed class SessionFileReply { public bool ok = false; public string error = ""; public AgentSessionMeta meta = null; }

        static Dictionary<string,object> ValidateEntryData(string type,Dictionary<string,object> data){
            var reply=AgentResearchKernel.RunLocal<EntryDataReply>("session_validate_entry",new{type,data,read=false},16000000);
            if(reply==null||!reply.ok)throw new InvalidDataException(String.IsNullOrEmpty(reply?.error)?Corrupt:reply.error);
            if(reply.normalizeAgentRole)data["role"]="assistant";
            if(reply.clearFirstKept)data["firstKeptEntryId"]=null;
            return data;
        }
        SessionData Read(string id){
            string path=SessionPath(id);byte[] bytes;
            try{bytes=File.ReadAllBytes(path);}
            catch(FileNotFoundException){throw new InvalidDataException(MissingSession);}
            catch(DirectoryNotFoundException){throw new InvalidDataException(MissingSession);}
            catch{throw new InvalidDataException(Corrupt);}
            return ParseFile(id,bytes);
        }
        static SessionData ParseFile(string id,byte[] bytes){
            if(bytes.Length==0||bytes.Length>MaxBytes)throw new InvalidDataException(Corrupt);
            string[] lines=SplitLines(bytes);
            if(lines.Length==0||lines.Length-1>MaxEntries||lines.Any(l=>l.Length==0))throw new InvalidDataException(Corrupt);
            var rows=lines.Select(Open).ToArray();
            var reply=AgentResearchKernel.RunLocal<SessionFileReply>("session_validate_file",new{id,mode="read",rows},16000000);
            if(reply==null||!reply.ok)throw new InvalidDataException(String.IsNullOrEmpty(reply?.error)?Corrupt:reply.error);
            // Keep original decrypted dictionaries so 64-bit integers outside JS safe-integer range survive verbatim.
            var entries=new List<AgentSessionEntry>(rows.Length-1);
            for(int n=1;n<rows.Length;n++){
                var row=rows[n];
                entries.Add(new AgentSessionEntry{type=Text(row,"type"),id=Text(row,"id"),parentId=Text(row,"parentId"),created=Text(row,"created"),data=row["data"] as Dictionary<string,object>});
            }
            return new SessionData{Header=rows[0],Lines=lines,Entries=entries};
        }
        static void ValidateAppendFile(string id,string[] lines){
            if(lines.Length==0||lines.Any(l=>l.Length==0))throw new InvalidDataException(Corrupt);
            var sample=lines.Length==1?new[]{Open(lines[0])}:new[]{Open(lines[0]),Open(lines[lines.Length-1])};
            var reply=AgentResearchKernel.RunLocal<SessionFileReply>("session_validate_file",new{id,mode="append",rows=sample},16000000);
            if(reply==null||!reply.ok)throw new InvalidDataException(String.IsNullOrEmpty(reply?.error)?Corrupt:reply.error);
            if(lines.Length-1>=MaxEntries)throw new InvalidDataException(Space);
        }
        static string LeafOf(List<AgentSessionEntry> entries){
            string fallback=null;
            for(int n=entries.Count-1;n>=0;n--){
                var entry=entries[n];
                if(entry.type=="leaf")return Text(entry.data,"entryId");
                if(fallback==null&&(entry.type=="message"||entry.type=="tool"))fallback=entry.id;
            }
            return fallback;
        }
        string CreateBranch(SessionData source,string newId,ForkPlan plan){
            string path=SessionPath(newId);if(File.Exists(path))throw new InvalidDataException(ExistsMessage);
            if(SessionFiles().Length>=MaxSessions)throw new InvalidDataException(TooMany);
            if(plan.entries.Count+1>MaxEntries)throw new InvalidDataException(Space);
            string leafId=plan.entries.LastOrDefault()?.id;
            var lines=new List<string>{Seal(new Dictionary<string,object>{{"type","session"},{"version",1},{"id",newId},{"created",Now()},{"title",plan.title},{"cwd",Text(source.Header,"cwd")??""}})};
            var entries=source.Entries.ToDictionary(entry=>entry.id,StringComparer.Ordinal);
            foreach(var copy in plan.entries){
                // Copy the original decrypted payload so integer and unknown legacy fields stay intact.
                var entry=entries[copy.sourceId];
                var data=new Dictionary<string,object>(entry.data,StringComparer.Ordinal);
                if(copy.firstKeptEntryId!=null)data["firstKeptEntryId"]=copy.firstKeptEntryId;
                lines.Add(Seal(new AgentSessionEntry{type=entry.type,id=copy.id,parentId=copy.parentId,created=entry.created,data=data}));
            }
            if(leafId!=null)lines.Add(Seal(new AgentSessionEntry{type="leaf",id=Guid.NewGuid().ToString("N"),parentId=null,created=Now(),data=new Dictionary<string,object>{{"entryId",leafId}}}));
            long size=lines.Sum(line=>(long)Encoding.UTF8.GetByteCount(line)+1);
            if(size>MaxBytes)throw new InvalidDataException(Space);
            WriteNew(path,lines);return leafId;
        }
        static void WriteNew(string file,List<string> lines){
            string temp=file+".tmp";Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(temp,String.Join("\n",lines)+"\n",new UTF8Encoding(false));
            if(File.Exists(file)){try{File.Delete(temp);}catch{}throw new InvalidDataException(ExistsMessage);}
            File.Move(temp,file);
        }
        static void WriteReplace(string file,List<string> lines){
            string temp=file+".tmp";Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(temp,String.Join("\n",lines)+"\n",new UTF8Encoding(false));
            if(File.Exists(file))File.Replace(temp,file,null);else File.Move(temp,file);
        }
    }
}
