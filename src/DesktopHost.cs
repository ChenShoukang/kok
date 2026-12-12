using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Diagnostics;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace kok {
    // Hidden STA owner for Windows dialogs and native capabilities used by Electron.
    public partial class MainWindow : Form {
        Library library;
        readonly Library normalLibrary;
        readonly TranslationService translations;
        readonly System.Windows.Forms.Timer folderTimer=new System.Windows.Forms.Timer { Interval=5000 };
        CancellationTokenSource folderCancellation,organizationCancellation;
        List<OrganizeSuggestion> organizationPreview;
        CancellationTokenSource fileChatCancellation,modelListCancellation;
        string fileChatJob="";
        readonly Dictionary<string,CancellationTokenSource> translationJobs=new Dictionary<string,CancellationTokenSource>();
        readonly string appDir = AppDomain.CurrentDomain.BaseDirectory;
        bool importing;
        readonly bool debug,silentTest;
        readonly FileStream databaseLock;
        bool closingPending;
        public const int MediaResponseLimit=4*1024*1024;

        internal MainWindow(string[] args) {
            ShowInTaskbar=false;
            Opacity=0;
            FormBorderStyle=FormBorderStyle.None;
            MinimumSize=Size.Empty;
            Size=new Size(1,1);
            StartPosition=FormStartPosition.Manual;
            Location=new Point(-32000,-32000);
            debug=args.Contains("--debug");
            silentTest=debug&&args.Contains("--test-silent");
            string dataDir=Path.Combine(appDir,"data");
            int dataIndex=Array.IndexOf(args,"--data-dir");
            if(dataIndex>=0 && dataIndex+1<args.Length) dataDir=Path.GetFullPath(args[dataIndex+1]);
            Directory.CreateDirectory(dataDir);
            RuntimeLog.Configure(dataDir);
            RuntimeLog.Write("startup","version="+AppVersion.Current+" process="+Process.GetCurrentProcess().Id+" mode=bridge");
            try { databaseLock=new FileStream(Path.Combine(dataDir,".kok.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None); }
            catch(IOException) { throw new InvalidOperationException("这个资料库已经在另一个 kok 窗口中打开，请使用原窗口。\n如需独立窗口，请通过 --data-dir 指定其他资料库。"); }
            try {
                library=normalLibrary=new Library(dataDir);
                translations=new TranslationService(dataDir);
                InitializeMediaTools();
                folderTimer.Tick+=async delegate {
                    folderTimer.Interval=45000;
                    if(library.AiEnabled&&!importing&&!closingPending&&library.HasEnabledFolders())
                        try{await ScanSources();}catch(Exception error){RuntimeLog.Write("folder-scan-error",error.GetType().Name);}
                };
                folderTimer.Start();
            } catch {
                databaseLock.Dispose();
                folderTimer.Dispose();
                throw;
            }
        }

        protected override void Dispose(bool disposing) {
            if(disposing){
                if(normalLibrary!=null)normalLibrary.StopConnections();
                folderTimer.Dispose();
                if(databaseLock!=null)databaseLock.Dispose();
                if(trayIcon!=null)trayIcon.Dispose();
            }
            base.Dispose(disposing);
        }

        int backgroundLibraryWrites;
        void EnsureExportDestination(string destination){
            string full=Path.GetFullPath(destination),data=Path.GetFullPath(normalLibrary.DataDir).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
            if(full.StartsWith(data,StringComparison.OrdinalIgnoreCase)||normalLibrary.Db.items.Any(item=>String.Equals(Path.GetFullPath(item.path),full,StringComparison.OrdinalIgnoreCase)))throw new InvalidDataException("请选择新的文件名，避免覆盖已收录的原文件。");
        }
        System.Windows.Forms.NotifyIcon trayIcon;
        void MaybeNotifyAgent(string name,object value){
            try{
                if(name!="agentTaskChanged"||value==null||Environment.GetCommandLineArgs().Any(a=>a=="--test-silent"))return;
                var data=Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(value));
                string status=data!=null&&data.ContainsKey("status")?Convert.ToString(data["status"]):"";
                string text=status=="completed"?"任务已完成，请查看结果。":status=="partial"?"任务部分完成，请核对。":status=="needs_input"?"任务需要补充信息。":status=="failed"?"任务失败，请查看原因。":status=="limited"?"已达到本次请求上限。":status=="review_required"?"结果需要重新核对。":"";
                if(text.Length==0||ContainsFocus)return;
                if(trayIcon==null){trayIcon=new NotifyIcon{Icon=SystemIcons.Application,Visible=true,Text="kok"};trayIcon.DoubleClick+=(s,e)=>{if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;Activate();};}
                trayIcon.BalloonTipTitle="kok Agent";trayIcon.BalloonTipText=text;trayIcon.ShowBalloonTip(4000);
            }catch(Exception error){RuntimeLog.Write("agent-notify",error);}
        }
        void Notify(string name,object value) {
            if(jobs!=null)jobs.Observe(name,value);
            if(name=="privateLocking"&&jobs!=null)jobs.StopScope();
            MaybeNotifyAgent(name,value);
            BridgeWrite(new {eventName=name,data=value});
        }

        Task<object> OpenItemInShell(Dictionary<string,object> args) {
            var item=RequireEntry(args);
            Notify("openItemRequested",new {id=item.id,play=args.ContainsKey("play")&&Convert.ToBoolean(args["play"])});
            return Task.FromResult((object)new {id=item.id,opened=true});
        }

        string L(string value) { return Localization.Translate(value,library!=null&&library.Db.settings.ContainsKey("uiLanguage")&&Convert.ToString(library.Db.settings["uiLanguage"])=="en"); }
        static string StringArg(Dictionary<string,object> a,string key) { return a.ContainsKey(key) ? Convert.ToString(a[key]) : ""; }
        Entry RequireEntry(Dictionary<string,object> a) { Entry item=library.Find(StringArg(a,"id")); if(item==null || !File.Exists(item.path)) throw new FileNotFoundException("找不到原文件，文件可能已移动。请从资料库移除后重新导入。"); return item; }
        async Task<ImportResult> ScanSources() {
            if(importing)throw new InvalidOperationException("正在导入，请稍候。");
            importing=true;Notify("sourceScan",new{busy=true});
            using(var cancel=ModuleCancellation()){folderCancellation=cancel;
                try{var report=await Task.Run(()=>library.ScanFolders(appDir,cancel.Token,n=>BeginInvoke((Action)(()=>Notify("sourceScan",new{busy=true,count=n})))));Notify("sourceScan",new{busy=false,added=report.added,errors=report.errors});if(report.added>0)Notify("libraryChanged",null);return report;}
                catch(OperationCanceledException){library.Save();Notify("sourceScan",new{busy=false,cancelled=true});Notify("libraryChanged",null);return new ImportResult();}
                catch{Notify("sourceScan",new{busy=false});throw;}
                finally{importing=false;folderCancellation=null;}
            }
        }
        static string Mime(string ext) {
            switch(ext.ToLowerInvariant()) {
                case "mp4": case "m4v": return "video/mp4"; case "webm": return "video/webm"; case "mov": return "video/quicktime";
                case "mp3": return "audio/mpeg"; case "m4a": return "audio/mp4"; case "aac": return "audio/aac"; case "flac": return "audio/flac"; case "wav": return "audio/wav"; case "ogg": case "oga": case "opus": return "audio/ogg";
                case "jpg": case "jpeg": return "image/jpeg"; case "png": return "image/png"; case "gif": return "image/gif"; case "webp": return "image/webp"; case "avif": return "image/avif"; case "bmp": return "image/bmp";
                case "pdf": return "application/pdf"; default: return "application/octet-stream";
            }
        }
    }
}
