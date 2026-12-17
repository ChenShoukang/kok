using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Xml.Linq;
using System.IO.Compression;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace kok {
    public class Entry {
        public string id, path, name, kind, ext, added, opened;
        public string collection = "", album = "", artist = "本地音乐";
        public long size;
        public bool favorite;
        public bool ownedDocument;
        public string agentOperationId="";
        public CaptureOrigin sourceInfo;
        public double progress, position;
        public int chapter;
        public string notes = "";
        public bool hasCover;
        public string coverVersion = "";
        public string aiCategory = "", aiSummary = "", aiFingerprint = "";
        public List<string> tags = new List<string>();
        public string modified="";
        public int width,height;
        public List<ChatTurn> aiChat=new List<ChatTurn>();
        public List<StudyReport> aiStudies=new List<StudyReport>();
        public VideoOutline videoOutline;
        public AudioDetails audio=new AudioDetails();
        public Dictionary<string,object> editDraft=new Dictionary<string,object>();
        public SubtitleTrack generatedSubtitles;
        public List<Annotation> annotations = new List<Annotation>();
        public Dictionary<string,string> chapterTexts = new Dictionary<string,string>();
        public List<ReadingBookmark> bookmarks = new List<ReadingBookmark>();
    }
    public class ReadingBookmark { public string id,name; public int chapter,page; public double position; }
    public class Annotation { public string id,style,text,note,side; public int chapter,start,end,page,part; public double x,y; public List<MarkRect> rects = new List<MarkRect>(); }
    public class MarkRect { public double x,y,w,h; }
    public class FontAsset { public string id,name,path; }
    public class Database {
        public WorkspaceState workspace = new WorkspaceState();
        public List<Operation> operations = new List<Operation>();
        public int version = 1;
        public List<Entry> items = new List<Entry>();
        public Dictionary<string, object> settings = new Dictionary<string, object>();
        public List<string> collections = new List<string>();
        public List<CollectionLogo> collectionLogos = new List<CollectionLogo>();
        public List<FontAsset> fonts = new List<FontAsset>();
        public List<WatchFolder> watchFolders = new List<WatchFolder>();
        public List<string> ignoredAutoPaths = new List<string>();
    }
    public class Chapter { public string title, text,sourcePath=""; public bool placeholder,generatedTitle; }
    public class ReadingToc {public string title,source;public int chapter,start,depth;}
    public class Book { public string title; public List<Chapter> chapters = new List<Chapter>(); public List<ReadingToc> toc=new List<ReadingToc>(); }
    public class ImportResult { public int added, skipped; public List<string> errors = new List<string>(); }

    public partial class Library {
        public readonly string DataDir;
        readonly LibraryStore store;
        public string StoragePath {get{return store.FilePath;}}
        public bool IsPrivate {get{return false;}}
        public Database Db;
        private readonly object gate = new object();
        public static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024, RecursionLimit = 100 };
        private static readonly Dictionary<string,string> Formats = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        static Library() {
            foreach(var group in Compatibility.Groups) AddFormats(group.kind,group.extensions);
        }
        static void AddFormats(string kind, string extensions) { foreach (string x in extensions.Split(' ')) Formats["." + x] = kind; }
        public static string Classify(string path) { string kind; return Formats.TryGetValue(Path.GetExtension(path), out kind) ? kind : null; }
        public Library(string dataDir) {
            DataDir = dataDir;
            Directory.CreateDirectory(DataDir);
            Directory.CreateDirectory(Path.Combine(DataDir, "thumbs"));
            store=new LibraryStore(DataDir);
            string file = Path.Combine(DataDir, "library.json");
            bool migrate=false;
            if(store.Exists) {try{Db=store.Load();}catch(Exception ex){throw new InvalidDataException("资料库校验失败，原数据已保留。",ex);}}
            else if (File.Exists(file)) {
                try { Db=Json.Deserialize<Database>(File.ReadAllText(file,Encoding.UTF8));migrate=true; if (Db == null || Db.items == null || Db.settings == null) throw new InvalidDataException(); }
                catch (Exception ex) { throw new InvalidDataException("资料库无法读取。原文件已保留，请检查 data/library.json 或 library.json.bak 备份。", ex); }
            } else {Db = new Database();}
            if(Db.workspace==null)Db.workspace=new WorkspaceState();
            Db.collectionLogos=(Db.collectionLogos??new List<CollectionLogo>()).Where(logo=>CollectionLogo.Valid(logo)&&Db.collections.Contains(logo.name)).ToList();
            if(migrate){string backup=file+".pre-0.8.1";if(!File.Exists(backup))File.Copy(file,backup,false);}
            if(migrate||!store.Exists)store.Initialize(Db,migrate);
            foreach(var item in Db.items.Where(x=>x.kind=="video"))item.hasCover=File.Exists(ThumbnailPath(item));RememberItems();
        }
        public string Snapshot(bool includeOperations=true) { lock(gate) return includeOperations?Json.Serialize(new{Db.version,Db.items,Db.workspace,operations=store.AllOperations(),Db.settings,Db.collections,Db.collectionLogos,Db.fonts,Db.watchFolders,Db.ignoredAutoPaths}):Json.Serialize(new{Db.version,Db.items,Db.settings,Db.collections,Db.collectionLogos,Db.fonts,Db.watchFolders,Db.ignoredAutoPaths}); }
        public Entry Find(string id) { lock(gate) return Db.items.FirstOrDefault(x => x.id == id); }
        public void Save(bool recordChanges=true,IEnumerable<string> itemIds=null,IEnumerable<string> operationIds=null,bool workspaceChanges=false) {
            lock(gate) {
                HashSet<string> dirty=new HashSet<string>();var captured=recordChanges?CaptureChanges(out dirty):new List<Operation>();if(recordChanges&&itemIds==null)itemIds=dirty;if(operationIds==null)operationIds=captured.Select(o=>o.id).Concat(OperationRows.Where(o=>!committedOperations.Contains(o.id)).Select(o=>o.id)).Distinct().ToArray();foreach(var op in captured)CheckOpCapacity(op);OperationRows.AddRange(captured);try{store.Save(Db,false,itemIds,operationIds,workspaceChanges);RememberItems(itemIds);}catch{foreach(var op in captured)OperationRows.Remove(op);throw;}
            }
        }
        public ImportResult Import(IEnumerable<string> paths, Action<int> progress, System.Threading.CancellationToken token=default(System.Threading.CancellationToken)) {
            var result = new ImportResult();
            HashSet<string> known;
            lock(gate) known = new HashSet<string>(Db.items.Select(x => x.path), StringComparer.OrdinalIgnoreCase);
            int seen = 0;
            try{foreach (string input in paths) {
                token.ThrowIfCancellationRequested();
                try {
                    string path = Path.GetFullPath(input);
                    string kind = Classify(path);
                    if (kind == null || !File.Exists(path) || !known.Add(path)) { result.skipped++; continue; }
                    var info = new FileInfo(path);
                    string folder = new DirectoryInfo(Path.GetDirectoryName(path)).Name;
                    var entry = new Entry { id = Guid.NewGuid().ToString("N"), path = path, name = Path.GetFileNameWithoutExtension(path), kind = kind, ext = info.Extension.TrimStart('.').ToUpperInvariant(), size = info.Length, added = DateTime.UtcNow.ToString("o"), modified=info.LastWriteTimeUtc.ToString("o"), opened = "", collection = folder=="samples" ? "kok 示例" : folder, album = folder=="samples" ? "kok · 原创音景" : folder };
                    if(kind=="music")ReadAudioTags(entry);
                    lock(gate) { Db.items.Add(entry); Db.ignoredAutoPaths.RemoveAll(x=>String.Equals(x,path,StringComparison.OrdinalIgnoreCase)); if(!Db.collections.Contains(entry.collection)) Db.collections.Add(entry.collection); }
                    result.added++;
                    if (kind == "photo") MakeThumbnail(entry);
                } catch (Exception ex) { if (result.errors.Count < 20) result.errors.Add(Path.GetFileName(input) + ": " + ex.Message); }
                if (++seen % 25 == 0 && progress != null) progress(seen);
            }
            }finally{Save();}return result;
        }
        public ImportResult ImportDropped(IEnumerable<string> paths, Action<int> progress, System.Threading.CancellationToken token=default(System.Threading.CancellationToken)) {
            var errors = new List<string>();
            var result = Import(ExpandDropped(paths, errors), progress,token);
            result.errors.AddRange(errors.Take(Math.Max(0,20-result.errors.Count)));
            return result;
        }
        static IEnumerable<string> ExpandDropped(IEnumerable<string> paths, List<string> errors) {
            foreach(string path in paths) {
                if(Directory.Exists(path)) { foreach(string file in Walk(path,errors)) yield return file; }
                else yield return path;
            }
        }
        public static IEnumerable<string> Walk(string folder, List<string> errors) {
            var stack = new Stack<string>(); stack.Push(folder);
            while (stack.Count > 0) {
                string dir = stack.Pop(); string[] files, dirs;
                try { files = Directory.GetFiles(dir); dirs = Directory.GetDirectories(dir); }
                catch (Exception ex) { if(errors.Count < 20) errors.Add(dir + ": " + ex.Message); continue; }
                foreach (string file in files) yield return file;
                foreach (string child in dirs) {
                    try { if ((File.GetAttributes(child) & FileAttributes.ReparsePoint) == 0) stack.Push(child); }
                    catch (Exception ex) { if(errors.Count < 20) errors.Add(child + ": " + ex.Message); }
                }
            }
        }
        internal void ValidateAndAssign(Entry e,Dictionary<string,object> patch) {
                if(patch==null||patch.Keys.Any(k=>ModuleRegistry.Builtins.FieldOwner(k)==null))throw new InvalidDataException("字段未声明所属模块，未修改资料。");
                if(patch.ContainsKey("editDraft")){string json=Json.Serialize(patch["editDraft"]);if(json.Length>2*1024*1024)throw new InvalidDataException("编辑草稿过大。");e.editDraft=Json.Deserialize<Dictionary<string,object>>(json);}
                var checkedPatch=AgentResearchKernel.RunLocal<Dictionary<string,object>>("library_validate_patch",new{patch=patch.Where(p=>p.Key!="editDraft").ToDictionary(p=>p.Key,p=>p.Value)},32000000);
                if(!AgentTaskState.Get<bool>(checkedPatch,"ok"))throw new InvalidDataException(ModuleContext.Text(checkedPatch,"error"));
                if(patch.ContainsKey("favorite")) e.favorite = Convert.ToBoolean(patch["favorite"]);
                if(patch.ContainsKey("progress")) e.progress = Clamp(Convert.ToDouble(patch["progress"]),0,1);
                if(patch.ContainsKey("position")) e.position = Clamp(Convert.ToDouble(patch["position"]),0,1e10);
                if(patch.ContainsKey("chapter")) e.chapter = Math.Max(0, Convert.ToInt32(patch["chapter"]));
                if(patch.ContainsKey("notes")) e.notes = Convert.ToString(patch["notes"]);
                if(patch.ContainsKey("collection")) { e.collection = Convert.ToString(patch["collection"]); if(e.collection!=""&&!Db.collections.Contains(e.collection))Db.collections.Add(e.collection); }
                if(patch.ContainsKey("tags")) e.tags = AgentTaskState.Get<List<string>>(checkedPatch,"normalizedTags")??new List<string>();
                if(patch.ContainsKey("album")) {e.album=Convert.ToString(patch["album"]);if(e.audio!=null)e.audio.manual=true;}
                if(patch.ContainsKey("artist")) {e.artist=Convert.ToString(patch["artist"]);if(e.audio!=null)e.audio.manual=true;}
                if(patch.ContainsKey("width")&&patch.ContainsKey("height")){e.width=Convert.ToInt32(patch["width"]);e.height=Convert.ToInt32(patch["height"]);}
                if(patch.ContainsKey("annotations")) {
                    var annotations=Json.Deserialize<List<Annotation>>(Json.Serialize(patch["annotations"]));
                    foreach(var mark in annotations){mark.note=mark.note??"";mark.text=mark.text??"";}
                    e.annotations=annotations;
                }
                if(patch.ContainsKey("chapterTexts")) e.chapterTexts=Json.Deserialize<Dictionary<string,string>>(Json.Serialize(patch["chapterTexts"]));
                if(patch.ContainsKey("bookmarks")) {
                    var bookmarks=Json.Deserialize<List<ReadingBookmark>>(Json.Serialize(patch["bookmarks"]));
                    foreach(var bookmark in bookmarks){bookmark.name=bookmark.name??"";bookmark.position=Clamp(bookmark.position,0,1);}
                    e.bookmarks=bookmarks;
                }
                if(patch.ContainsKey("opened")) e.opened = DateTime.UtcNow.ToString("o");
        }
        public void Update(string id,Dictionary<string,object> patch) {
            lock(gate) {
                var original=Find(id);if(original==null)throw new FileNotFoundException("资料已移除。");
                var candidate=Json.Deserialize<Entry>(Json.Serialize(original));var collections=Db.collections.ToList();
                Operation op=null;Operation previous=null;bool added=false;
                try {
                    ValidateAndAssign(candidate,patch);
                    var before=new Dictionary<string,object>();var after=new Dictionary<string,object>();
                    foreach(var key in patch.Keys){var field=typeof(Entry).GetField(key);var a=field.GetValue(original);var b=field.GetValue(candidate);if(Json.Serialize(a)!=Json.Serialize(b)){before[key]=a;after[key]=b;}}
                    if(after.Count==0){Db.collections=collections;return;}before=Json.Deserialize<Dictionary<string,object>>(Json.Serialize(before));after=Json.Deserialize<Dictionary<string,object>>(Json.Serialize(after));
                    bool progress=after.Keys.All(k=>new[]{"opened","chapter","position","progress","width","height"}.Contains(k));
                    op=progress?OperationRows.LastOrDefault(o=>o.title=="阅读与播放进度"&&o.state=="applied"&&o.patches.Count==1&&o.patches[0].id==id&&String.CompareOrdinal(o.created,DateTime.UtcNow.AddMinutes(-5).ToString("o"))>=0):null;
                    if(op!=null){previous=Json.Deserialize<Operation>(Json.Serialize(op));foreach(var pair in before)if(!op.patches[0].before.ContainsKey(pair.Key))op.patches[0].before[pair.Key]=pair.Value;foreach(var pair in after)op.patches[0].after[pair.Key]=pair.Value;}
                    else {op=new Operation{id=Guid.NewGuid().ToString("N"),module="library",source="user",title=progress?"阅读与播放进度":"编辑资料",created=DateTime.UtcNow.ToString("o"),state="applied",patches=new List<AgentChange>{new AgentChange{id=id,before=before,after=after}}};CheckOpCapacity(op);OperationRows.Add(op);added=true;}
                    int index=Db.items.IndexOf(original);Db.items[index]=candidate;try{Save(false,new[]{id},new[]{op.id});}catch{Db.items[index]=original;throw;}
                    // Callers holding this item retain a live view after the transaction commits.
                    foreach(var field in typeof(Entry).GetFields())field.SetValue(original,field.GetValue(candidate));Db.items[index]=original;
                } catch {Db.collections=collections;if(added)OperationRows.Remove(op);else if(previous!=null){int at=OperationRows.IndexOf(op);OperationRows[at]=previous;}throw;}
            }
        }
        static string Limit(string value,int max) { if(value.Length>max)throw new InvalidDataException("内容过长。");return value; }
        public void AddCollection(string name) { name=Limit(name.Trim(),100);if(name=="")throw new InvalidDataException("请输入分类名称。");lock(gate){if(!Db.collections.Contains(name))Db.collections.Add(name);Save();} }
        public void DeleteCollection(string name) {
            lock(gate){
                var previousCollections=Db.collections.ToList();
                var previousLogos=Db.collectionLogos.ToList();
                var members=Db.items.Where(item=>item.collection==name).ToList();
                Db.collections.Remove(name);
                Db.collectionLogos.RemoveAll(logo=>logo.name==name);
                foreach(var item in members)item.collection="";
                try{Save();}
                catch{
                    Db.collections=previousCollections;
                    Db.collectionLogos=previousLogos;
                    foreach(var item in members)item.collection=name;
                    throw;
                }
            }
        }
        static double Clamp(double n,double a,double b) { return double.IsNaN(n) || double.IsInfinity(n) ? a : Math.Max(a,Math.Min(b,n)); }
        public void Remove(string id) { lock(gate) { var item=Find(id); if(item!=null&&!Db.ignoredAutoPaths.Contains(item.path))Db.ignoredAutoPaths.Add(item.path); Db.items.RemoveAll(x=>x.id==id); Save(); } }
        const string ProjectDeliveryPreferenceKey = "projectDeliveryPreference";

        internal string ProjectDeliveryPreference() {
            lock (gate) {
                return Db.settings.TryGetValue(ProjectDeliveryPreferenceKey, out var value) ? value as string ?? "" : "";
            }
        }

        public static readonly string[] AppearanceKeys={"customColorsEnabled","customLightBg","customLightGlass","customDarkBg","customDarkGlass","glassOpacity","glassBlur"};

        public void Settings(Dictionary<string,object> value) {
            lock (gate) {
                var previousSettings = Db.settings;
                Db.settings = new Dictionary<string,object>(previousSettings);
                try {
                    var reply = AgentResearchKernel.RunLocal<Dictionary<string,object>>("library_validate_settings", new { values = value });
                    if (!AgentTaskState.Get<bool>(reply, "ok")) throw new InvalidDataException(ModuleContext.Text(reply, "error"));
                    var updates = AgentTaskState.Get<Dictionary<string,object>>(reply, "updates") ?? new Dictionary<string,object>();
                    foreach (var pair in updates) Db.settings[pair.Key] = pair.Value;
                    foreach (var key in AgentTaskState.Get<List<string>>(reply, "removeKeys") ?? new List<string>()) Db.settings.Remove(key);
                    Save(false,new string[0],new string[0]);
                } catch {
                    Db.settings = previousSettings;
                    throw;
                }
            }
        }
        public FontAsset ImportFont(string source) {
            var info=new FileInfo(source);if(info.Length>20*1024*1024)throw new InvalidDataException("字体文件不可超过 20 MB。");
            using(var stream=File.OpenRead(source)){byte[] head=new byte[4];if(stream.Read(head,0,4)!=4||!((head[0]==0&&head[1]==1&&head[2]==0&&head[3]==0)||Encoding.ASCII.GetString(head)=="OTTO"))throw new InvalidDataException("请选择有效的 TTF 或 OTF 字体。");}
            var font=new FontAsset{id=Guid.NewGuid().ToString("N"),name=Path.GetFileNameWithoutExtension(source)};
            Directory.CreateDirectory(Path.Combine(DataDir,"fonts"));font.path=Path.Combine(DataDir,"fonts",font.id+Path.GetExtension(source).ToLowerInvariant());File.Copy(source,font.path);
            lock(gate){Db.fonts.Add(font);Save();}return font;
        }
        public string ThumbnailPath(Entry e) { return Path.Combine(DataDir,"thumbs",e.id + ".jpg"); }
        public Stream OpenThumbnail(Entry e){return File.OpenRead(ThumbnailPath(e));}
        void WriteThumbnail(string file,Entry item,byte[] image){File.WriteAllBytes(file,image);}
        public object SaveVideoCover(string id,string encoded) {
            var item=Find(id);if(item==null||item.kind!="video")throw new InvalidDataException("请选择资料库中的视频。");
            const string prefix="data:image/jpeg;base64,";
            if(encoded==null||!encoded.StartsWith(prefix,StringComparison.Ordinal)||encoded.Length>1024*1024)throw new InvalidDataException("视频封面数据无效。");
            byte[] bytes=Convert.FromBase64String(encoded.Substring(prefix.Length));
            string target=ThumbnailPath(item),temp=target+"."+Guid.NewGuid().ToString("N")+".tmp";
            try {
                using(var stream=new MemoryStream(bytes))using(var image=Image.FromStream(stream)) {
                    if(image.Width<1||image.Height<1||image.Width>640||image.Height>1280)throw new InvalidDataException("视频封面尺寸无效。");
                    using(var bitmap=new Bitmap(image.Width,image.Height))using(var graphics=Graphics.FromImage(bitmap)) {
                        graphics.Clear(Color.Black);graphics.DrawImage(image,0,0,image.Width,image.Height);using(var output=new MemoryStream()){bitmap.Save(output,System.Drawing.Imaging.ImageFormat.Jpeg);WriteThumbnail(temp,item,output.ToArray());}
                    }
                }
                lock(gate) {
                    if(!Db.items.Contains(item))return new { saved=false };
                    if(File.Exists(target))File.Replace(temp,target,null);else File.Move(temp,target);
                    item.hasCover=true;item.coverVersion=DateTime.UtcNow.Ticks.ToString();Save();
                    return new { saved=true,hasCover=true,coverVersion=item.coverVersion };
                }
            } finally { if(File.Exists(temp))File.Delete(temp); }
        }
        void MakeThumbnail(Entry e) {
            try {
                using(var source = Image.FromFile(e.path)) {
                    RotateOrientation(source);
                    double scale = Math.Min(1, 600.0 / Math.Max(source.Width,source.Height));
                    using(var image = new Bitmap(Math.Max(1,(int)(source.Width*scale)),Math.Max(1,(int)(source.Height*scale))))
                    using(var g = Graphics.FromImage(image)) {
                        g.Clear(Color.FromArgb(240,240,235)); g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(source,0,0,image.Width,image.Height);
                        using(var output=new MemoryStream()){image.Save(output,System.Drawing.Imaging.ImageFormat.Jpeg);WriteThumbnail(ThumbnailPath(e),e,output.ToArray());}
                    }
                }
            } catch { /* Unsupported images remain accessible through their system application. */ }
        }
        static void RotateOrientation(Image image) {
            try {
                if(!image.PropertyIdList.Contains(0x112)) return;
                int orientation = image.GetPropertyItem(0x112).Value[0];
                RotateFlipType[] transforms = { RotateFlipType.RotateNoneFlipNone, RotateFlipType.RotateNoneFlipNone, RotateFlipType.RotateNoneFlipX, RotateFlipType.Rotate180FlipNone, RotateFlipType.Rotate180FlipX, RotateFlipType.Rotate90FlipX, RotateFlipType.Rotate90FlipNone, RotateFlipType.Rotate270FlipX, RotateFlipType.Rotate270FlipNone };
                if(orientation > 0 && orientation < transforms.Length) image.RotateFlip(transforms[orientation]);
            } catch { }
        }
        public static string ReadText(string path) {
            if(new FileInfo(path).Length > 24*1024*1024) throw new InvalidDataException("文本超过 24 MB，请使用系统应用打开。");
            byte[] bytes = File.ReadAllBytes(path);
            if(bytes.Length >= 2 && bytes[0]==255 && bytes[1]==254) return Encoding.Unicode.GetString(bytes,2,bytes.Length-2);
            if(bytes.Length >= 2 && bytes[0]==254 && bytes[1]==255) return Encoding.BigEndianUnicode.GetString(bytes,2,bytes.Length-2);
            try { return new UTF8Encoding(false,true).GetString(bytes).TrimStart('\uFEFF'); }
            catch(DecoderFallbackException) { return Encoding.GetEncoding(54936).GetString(bytes); }
        }
        sealed class BookReply { public bool ok=false; public Book book=null; public string error=""; }
        static readonly string[] BookTextExts = {".txt",".md",".markdown",".csv",".json",".log",".html",".htm",".srt"};
        public static Book ReadBook(Entry e) {
            string ext=Path.GetExtension(e.path).ToLowerInvariant();
            if(ext==".epub"||ext==".docx") {
                var zipReply=LocalExecutors.Run("ooxml.cjs","阅读","read_book_zip",new{file=e.path,ext,name=e.name,chapterTexts=e.chapterTexts},System.Threading.CancellationToken.None,maxResultLength:48000000);
                return AgentTaskState.Get<Book>(zipReply,"book");
            }
            if(!BookTextExts.Contains(ext)) throw new InvalidDataException("此格式请使用系统应用打开。内置阅读支持 EPUB、TXT、DOCX、Markdown 和常见文本；PDF 使用内置预览。");
            var reply=AgentResearchKernel.RunLocal<BookReply>("parse_book_content",new{ext,name=e.name,text=ReadText(e.path),chapterTexts=e.chapterTexts},32000000);
            if(reply==null||!reply.ok||reply.book==null) throw new InvalidDataException(String.IsNullOrEmpty(reply?.error)?"文档结构不完整。":reply.error);
            return reply.book;
        }
    }
}
