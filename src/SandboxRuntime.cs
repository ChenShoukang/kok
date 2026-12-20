using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Collections.Generic;

namespace kok {
    // Each bridge keeps a pipe to a small guard outside the command's kill-on-close job.
    // Losing the bridge closes the pipe even if its finally blocks never run.
    internal sealed class SandboxRuntime : IDisposable {
        readonly Process guard;
        bool disposed;
        internal SandboxRuntime(string executable) {
            if (!String.Equals(Path.GetFullPath(executable), Host, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Unexpected sandbox host.");
            // Program Files and managed shared installs can already grant inherited access.
            // Never mistake another process's temporary explicit ACEs for permanent grants.
            if (InheritedAccess(Path.GetDirectoryName(Host))) return;
            var start = new ProcessStartInfo(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "kok-agent.exe"), "--sandbox-runtime") {
                UseShellExecute=false, CreateNoWindow=true, RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true
            };
            guard = Process.Start(start);
            bool readyOk = false;
            try {
                var ready = guard.StandardOutput.ReadLineAsync();
                readyOk = ready.Wait(15000) && ready.Result == "ready";
                if (!readyOk) throw new IOException("沙箱运行时授权失败。");
            } catch {
                if (!readyOk) KillGuard(guard);
                Dispose();
                throw;
            }
        }
        static void KillGuard(Process process) {
            if (process == null) return;
            try { if (!process.HasExited) { process.Kill(); process.WaitForExit(3000); } } catch { }
        }
        public void Dispose() {
            if (disposed || guard == null) return;
            disposed = true;
            using (guard) {
                try { guard.StandardInput.Close(); } catch { }
                if (!guard.WaitForExit(15000)) {
                    KillGuard(guard);
                    try { Recover(); } catch { }
                    throw new IOException("等待沙箱权限恢复超时。");
                }
                if (guard.ExitCode != 0) {
                    Recover();
                    throw new IOException("沙箱运行时权限检查失败。 " + guard.StandardError.ReadToEnd());
                }
            }
        }
        static string Host { get { return LocalExecutors.Host(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime", "research")); } }
        static string Journal(string root) {
            using (var hash = SHA256.Create())
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "kok", "sandbox",
                    BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(root.ToUpperInvariant()))).Replace("-", "") + ".acl");
        }
        internal static void Recover() {
            if (Path.GetFileName(Host) != "kok.exe") return;
            string root = Path.GetDirectoryName(Host), journal = Journal(root);
            if (File.Exists(journal)) Transition(root, journal, false);
        }
        internal static int Serve() {
            try {
                if (Path.GetFileName(Host) != "kok.exe") return 130;
                string root = Path.GetDirectoryName(Host), journal = Journal(root);
                var lease = Transition(root, journal, true);
                try {
                    Console.WriteLine("ready"); Console.Out.Flush();
                    Console.OpenStandardInput().ReadByte();
                } finally { lease.Dispose(); }
                return 0;
            } catch (Exception e) { Console.Error.WriteLine(e.Message); return 135; }
        }

        internal sealed class Entry {
            public string file, before, applied;
            public long created;
        }
        static string Acl(FileSecurity security) { return security.GetSecurityDescriptorSddlForm(AccessControlSections.Access); }
        internal static string NormalizeAcl(string sddl) {
            if (String.IsNullOrEmpty(sddl) || !sddl.StartsWith("D:", StringComparison.Ordinal)) return sddl ?? "";
            int open = sddl.IndexOf('(');
            if (open < 0) open = sddl.Length;
            string flags = sddl.Substring(2, open - 2).Replace("AI", "").Replace("AR", "");
            return "D:" + flags + sddl.Substring(open);
        }
        internal static bool SameAcl(string left, string right) {
            return String.Equals(NormalizeAcl(left), NormalizeAcl(right), StringComparison.Ordinal);
        }
        static void WriteJournal(string journal, byte[] bytes) {
            Directory.CreateDirectory(Path.GetDirectoryName(journal));
            string temp = journal + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try {
                using (var stream = File.Open(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    stream.Write(bytes, 0, bytes.Length); stream.Flush(true);
                }
                if (File.Exists(journal)) File.Replace(temp, journal, null, true);
                else File.Move(temp, journal);
            } finally { if (File.Exists(temp)) File.Delete(temp); }
        }
        static string CheckedPath(string root, string name) {
            if (!OsSandbox.NodeFiles.Contains(name)) throw new InvalidDataException("Unexpected runtime asset.");
            var path = Path.Combine(root, name);
            if ((File.GetAttributes(path) & (FileAttributes.ReparsePoint | FileAttributes.Directory)) != 0)
                throw new InvalidDataException("Invalid sandbox runtime file.");
            return path;
        }
        internal static bool InheritedAccess(string root) {
            return !File.Exists(Journal(root)) && Plan(root, true).Length == 0;
        }
        static Entry[] Plan(string root, bool inheritedOnly = false) {
            var changes = new List<Entry>();
            var sid = OsSandbox.RuntimeSid;
            foreach (string name in OsSandbox.NodeFiles) {
                string path = CheckedPath(root, name);
                var rights = name == "kok.exe" ? FileSystemRights.ReadAndExecute : FileSystemRights.Read;
                var security = File.GetAccessControl(path);
                var rules = security.GetAccessRules(true, true, typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>()
                    .Where(r => r.IdentityReference.Value == sid || r.IdentityReference.Value == OsSandbox.AllApplicationPackagesSid).ToArray();
                if (rules.Any(r => r.AccessControlType == AccessControlType.Deny && (r.FileSystemRights & rights) != 0))
                    throw new UnauthorizedAccessException("运行时权限明确拒绝沙箱访问。");
                // Only ICU needs Electron's restricted startup token to be able to read it.
                bool icu = name == "icudtl.dat";
                if (rules.Any(r => (!inheritedOnly || r.IsInherited) && (!icu || r.IdentityReference.Value == OsSandbox.AllApplicationPackagesSid) && (r.FileSystemRights & rights) == rights)) continue;
                var entry = new Entry { file=name, created=File.GetCreationTimeUtc(path).Ticks, before=Acl(security) };
                security.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(icu ? OsSandbox.AllApplicationPackagesSid : sid), rights, AccessControlType.Allow));
                entry.applied = Acl(security);
                changes.Add(entry);
            }
            return changes.ToArray();
        }
        static bool Set(string root, Entry entry, bool restore) {
            string path = CheckedPath(root, entry.file);
            var security = File.GetAccessControl(path);
            string current = Acl(security), desired = restore ? entry.before : entry.applied;
            if (SameAcl(current, desired)) return false;
            if (File.GetCreationTimeUtc(path).Ticks != entry.created || !SameAcl(current, restore ? entry.applied : entry.before))
                throw new IOException("运行文件或权限已被外部更改，未覆盖新的权限设置。");
            security.SetSecurityDescriptorSddlForm(desired, AccessControlSections.Access);
            File.SetAccessControl(path, security);
            if (!restore) {
                string observed = Acl(File.GetAccessControl(path));
                if (observed != entry.applied) { entry.applied = observed; return true; }
            }
            return false;
        }
        static void Restore(string root, string journal, Entry[] changes) {
            Exception failure = null;
            foreach (var entry in changes) try { Set(root, entry, true); } catch (Exception e) { failure = e; }
            if (failure != null) throw new IOException("无法恢复沙箱运行时权限。", failure);
            File.Delete(journal);
        }
        static FileStream Reader(string journal) { return File.Open(journal, FileMode.Open, FileAccess.Read, FileShare.Read); }

        // The mutex serializes transitions only. Shared reader handles are the live lease count,
        // so Windows drops dead readers without relying on PID reuse or heartbeat timeouts.
        sealed class Lease : IDisposable {
            internal FileStream reader;
            internal EventWaitHandle active;
            internal string root, journal;
            public void Dispose() {
                using (reader) using (active) Transition(root, journal, false, () => {
                    reader.Dispose();
                    active.Dispose();
                });
            }
        }
        internal static IDisposable Transition(string root, string journal, bool acquire, Action release = null) {
            // Different Windows profiles have separate DPAPI records. Only join an active
            // permission change if our own journal is present for this installation.
            const string otherUserMessage = "另一 Windows 用户正在使用此安装目录的临时沙箱权限。请稍后重试或使用独立安装目录。";
            string key = @"Global\kok-runtime-" + Path.GetFileName(Journal(root));
            Mutex mutex;
            try { mutex = new Mutex(false, key); }
            catch (UnauthorizedAccessException) { throw new IOException(otherUserMessage); }
            using (mutex) {
                try { if (!mutex.WaitOne(10000)) throw new TimeoutException("沙箱权限锁超时。"); }
                catch (AbandonedMutexException) { }
                try {
                    release?.Invoke();
                    if (!acquire) return Update(root, journal, false);
                    bool first;
                    EventWaitHandle active;
                    try { active = new EventWaitHandle(false, EventResetMode.ManualReset, key + "-active", out first); }
                    catch (UnauthorizedAccessException) { throw new IOException(otherUserMessage); }
                    try {
                        if (!first && !File.Exists(journal))
                            throw new IOException(otherUserMessage);
                        return new Lease { root=root, journal=journal, active=active, reader=Update(root, journal, true) };
                    } catch { active.Dispose(); throw; }
                } finally { mutex.ReleaseMutex(); }
            }
        }
        static FileStream Update(string root, string journal, bool acquire) {
            byte[] entropy = Encoding.UTF8.GetBytes(root.ToUpperInvariant());
            if (File.Exists(journal)) {
                try { using (File.Open(journal, FileMode.Open, FileAccess.Read, FileShare.None)) {} }
                catch (IOException e) when ((e.HResult & 65535) == 32) {
                    if (!acquire) return null;
                    if (Plan(root).Length != 0) throw new IOException("沙箱运行文件权限已改变。");
                    return Reader(journal);
                }
                var clear = ProtectedData.Unprotect(File.ReadAllBytes(journal), entropy, DataProtectionScope.CurrentUser);
                Restore(root, journal, Library.Json.Deserialize<Entry[]>(Encoding.UTF8.GetString(clear)));
            }
            if (!acquire) return null;
            var changes = Plan(root);
            WriteJournal(journal, ProtectedData.Protect(Encoding.UTF8.GetBytes(Library.Json.Serialize(changes)), entropy, DataProtectionScope.CurrentUser));
            try {
                bool canonicalized = false;
                foreach (var entry in changes) if (Set(root, entry, false)) canonicalized = true;
                if (canonicalized)
                    WriteJournal(journal, ProtectedData.Protect(Encoding.UTF8.GetBytes(Library.Json.Serialize(changes)), entropy, DataProtectionScope.CurrentUser));
                return Reader(journal);
            } catch { Restore(root, journal, changes); throw; }
        }
    }
}
