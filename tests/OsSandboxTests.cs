using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using kok;

static class OsSandboxTests {
 [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
 static extern bool SetFileSecurity(string lpFileName, uint SecurityInformation, byte[] pSecurityDescriptor);
 sealed class Result { public int exit; public string stdout = "", stderr = ""; }
 static Result RunHelper(string spec) {
  var start = OsSandbox.HelperStart(spec);
  using (var process = new Process { StartInfo = start }) {
   process.Start();
   var stdout = process.StandardOutput.ReadToEndAsync();
   var stderr = process.StandardError.ReadToEndAsync();
   if (!process.WaitForExit(30000)) { try { process.Kill(); } catch { } throw new Exception("sandbox helper did not exit"); }
   return new Result { exit = process.ExitCode, stdout = stdout.GetAwaiter().GetResult(), stderr = stderr.GetAwaiter().GetResult() };
  }
 }
 public static void Run(string root, Action<bool,string> check) {
  Directory.CreateDirectory(root);
  bool supported = OsSandbox.Supported;
  check(supported, "AppContainer sandbox is available for user-approved commands (" + OsSandbox.Status + ")");
  if (!supported) return;
  string workspace = Path.Combine(root, "workspace"); Directory.CreateDirectory(workspace);
  OsSandbox.GrantWorkspace(workspace); OsSandbox.GrantWorkspace(workspace);
  string shell = Environment.GetEnvironmentVariable("ComSpec");
  string spec = OsSandbox.WriteSpec(shell, new[] { "/c", "echo INSIDE>inside.txt" }, workspace);
  var inside = RunHelper(spec);
  string insideFile = Path.Combine(workspace, "inside.txt");
  check(inside.exit == 0 && File.Exists(insideFile) && File.ReadAllText(insideFile).Contains("INSIDE"), "the AppContainer sandbox lets an approved command write inside the permitted workspace");
  string outside = Path.Combine(Path.GetDirectoryName(root), "sandbox-outside-" + Guid.NewGuid().ToString("N") + ".txt");
  spec = OsSandbox.WriteSpec(shell, new[] { "/c", "echo OUTSIDE>\"" + outside + "\"" }, workspace);
  var denied = RunHelper(spec);
  check(!File.Exists(outside) && (denied.exit != 0 || denied.stderr.Contains("denied") || denied.stderr.Contains("拒绝")), "the AppContainer sandbox denies writes outside the workspace even when the command targets an absolute path");
  spec = OsSandbox.WriteSpec(Path.Combine(root, "missing.exe"), new string[0], workspace);
  var invalid = RunHelper(spec);
  check(invalid.exit != 0 && invalid.stderr.Contains("sandbox"), "the sandbox helper rejects invalid executables without running anything");
  string assets = Path.Combine(root, "runtime-fixture"), journal = Path.Combine(root, Guid.NewGuid().ToString("N") + ".acl");
  Directory.CreateDirectory(assets);
  foreach (string file in OsSandbox.NodeFiles) File.WriteAllText(Path.Combine(assets, file), "fixture");
  string runtimeProbe = Path.Combine(assets, "icudtl.dat");
  File.WriteAllText(runtimeProbe, "probe");
  var sid = new SecurityIdentifier(OsSandbox.AllApplicationPackagesSid);
  var original = File.GetAccessControl(runtimeProbe);
  string before = original.GetSecurityDescriptorSddlForm(AccessControlSections.Access);
  using (SandboxRuntime.Transition(assets, journal, true)) {
   using (SandboxRuntime.Transition(assets, journal, true)) {}
   bool refusedOtherProfile = false;
   try { using (SandboxRuntime.Transition(assets, journal + ".other", true)) {} }
   catch (IOException) { refusedOtherProfile = true; }
   check(refusedOtherProfile && !File.Exists(journal + ".other"), "another user journal cannot borrow temporary access");
   check(!SandboxRuntime.InheritedAccess(assets), "temporary explicit permissions do not trigger shared-install fast path");
   SandboxRuntime.Transition(assets, journal, false);
   var rules = File.GetAccessControl(runtimeProbe).GetAccessRules(true, true, typeof(SecurityIdentifier)).Cast<FileSystemAccessRule>();
   check(rules.Any(r => r.IdentityReference.Equals(sid) && (r.FileSystemRights & FileSystemRights.Read) == FileSystemRights.Read), "parallel runtime reader keeps access");
  }
  SandboxRuntime.Transition(assets, journal, false);
  check(!File.Exists(journal) && SandboxRuntime.SameAcl(File.GetAccessControl(runtimeProbe).GetSecurityDescriptorSddlForm(AccessControlSections.Access), before), "last runtime reader restores original ACL");
  // Regression: NTFS SetAccessControl may add the AI bookkeeping flag on files whose initial DACL lacks AI (e.g. D:P(...)).
  string noAiAssets = Path.Combine(root, "runtime-no-ai"), noAiJournal = Path.Combine(root, Guid.NewGuid().ToString("N") + ".acl");
  Directory.CreateDirectory(noAiAssets);
  string currentSid = WindowsIdentity.GetCurrent().User.Value;
  var noAiRaw = new RawSecurityDescriptor("D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;" + currentSid + ")");
  byte[] noAiBuf = new byte[noAiRaw.BinaryLength];
  noAiRaw.GetBinaryForm(noAiBuf, 0);
  foreach (string file in OsSandbox.NodeFiles) {
   string target = Path.Combine(noAiAssets, file);
   File.WriteAllText(target, "no-ai-fixture");
   if (!SetFileSecurity(target, 4, noAiBuf)) throw new IOException("SetFileSecurity failed: " + Marshal.GetLastWin32Error());
  }
  string noAiProbe = Path.Combine(noAiAssets, "icudtl.dat");
  string noAiBefore = File.GetAccessControl(noAiProbe).GetSecurityDescriptorSddlForm(AccessControlSections.Access);
  using (SandboxRuntime.Transition(noAiAssets, noAiJournal, true)) {}
  check(!File.Exists(noAiJournal) && SandboxRuntime.SameAcl(File.GetAccessControl(noAiProbe).GetSecurityDescriptorSddlForm(AccessControlSections.Access), noAiBefore), "non-AI protected DACL roundtrips cleanly through SandboxRuntime restore");
  original.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.ReadData, AccessControlType.Deny));
  File.SetAccessControl(runtimeProbe, original);
  bool refused = false;
  try { using (SandboxRuntime.Transition(assets, journal, true)) {} } catch (UnauthorizedAccessException) { refused = true; }
  check(refused, "explicit runtime deny is respected");
  string shared = Path.Combine(root, "共享 安装 [read-only]");
  Directory.CreateDirectory(shared);
  var parent = Directory.GetAccessControl(shared);
  parent.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.ReadAndExecute, InheritanceFlags.ObjectInherit, PropagationFlags.InheritOnly, AccessControlType.Allow));
  Directory.SetAccessControl(shared, parent);
  foreach (string name in OsSandbox.NodeFiles) File.WriteAllText(Path.Combine(shared, name), "shared");
  check(SandboxRuntime.InheritedAccess(shared), "inherited runtime access needs no temporary ACL or writer in shared directories");
  // Network isolation + abnormal termination cleanup using the bundled Node runtime.
  string nodeExe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime", "research", "node.exe");
  if (File.Exists(nodeExe)) {
   OsSandbox.GrantFile(nodeExe);
   var listener = new TcpListener(IPAddress.Loopback, 0);
   listener.Start();
   int port = ((IPEndPoint)listener.LocalEndpoint).Port;
   bool accepted = false;
   var acceptTask = listener.AcceptTcpClientAsync().ContinueWith(t => { if (t.Status == System.Threading.Tasks.TaskStatus.RanToCompletion) { accepted = true; t.Result.Dispose(); } });
   try {
    string netScript = Path.Combine(workspace, "net-probe.mjs");
    File.WriteAllText(netScript, "import net from 'node:net';const s=net.connect({host:'127.0.0.1',port:" + port + "});s.on('connect',()=>{console.log('CONNECTED');process.exit(0);});s.on('error',e=>{console.log('BLOCKED:'+e.code);process.exit(2);});setTimeout(()=>process.exit(3),3000);\n");
    string netSpec = OsSandbox.WriteSpec(nodeExe, new[] { "--preserve-symlinks-main", "--preserve-symlinks", netScript }, workspace);
    var netResult = RunHelper(netSpec);
    check(netResult.exit != 0 && !accepted && netResult.stdout.Contains("BLOCKED:"), "AppContainer sandbox blocks loopback TCP connections (no network capabilities)");
   } finally { listener.Stop(); }
   // Forced termination must leave no spec file and terminate the sandboxed child process via JobObject.
   string marker = Path.Combine(workspace, "child-pid.txt");
   string sleepScript = Path.Combine(workspace, "sleep-probe.mjs");
   File.WriteAllText(sleepScript, "import fs from 'node:fs';fs.writeFileSync(" + Library.Json.Serialize(marker) + ",String(process.pid));setTimeout(()=>{},30000);\n");
   string killSpec = OsSandbox.WriteSpec(nodeExe, new[] { "--preserve-symlinks-main", "--preserve-symlinks", sleepScript }, workspace);
   int childPid = 0;
   bool specDeletedWhileRunning = false;
   using (var group = new DownloadProcessGroup())
   using (var proc = new Process { StartInfo = OsSandbox.HelperStart(killSpec) }) {
    proc.StartInfo.RedirectStandardInput = true;
    proc.Start();
    group.Attach(proc);
    proc.StandardInput.Close();
    var deadline = DateTime.UtcNow.AddSeconds(10);
    while (DateTime.UtcNow < deadline && !File.Exists(marker)) Thread.Sleep(50);
    if (File.Exists(marker)) Int32.TryParse(File.ReadAllText(marker).Trim(), out childPid);
    specDeletedWhileRunning = !File.Exists(killSpec);
    group.Stop();
    proc.WaitForExit(5000);
   }
   bool childGone = childPid > 0;
   if (childPid > 0) {
    var deadline = DateTime.UtcNow.AddSeconds(5);
    while (DateTime.UtcNow < deadline) {
     try { using (var p = Process.GetProcessById(childPid)) { if (p.HasExited) break; } } catch (ArgumentException) { break; }
     Thread.Sleep(50);
    }
    try { using (var p = Process.GetProcessById(childPid)) { childGone = p.HasExited; } } catch (ArgumentException) { childGone = true; }
   }
   check(specDeletedWhileRunning && !File.Exists(killSpec) && childGone, "forced termination of a sandboxed job leaves no temporary spec file and terminates the sandboxed child process");
  }
  var library = new Library(Path.Combine(root, "library")); library.SetAppMode("smart", true);
  library.SaveAgentExecution(true, workspace, true);
  check(library.AgentExecutionEnabled && library.AgentSandboxEnabled && library.AgentExecutionRoot == workspace, "the execution sandbox setting is persisted with the workspace configuration");
  var config = Library.Json.Serialize(AgentExecution.Config(library));
  check(config.Contains("\"sandbox\":true") && config.Contains("AppContainer"), "execution configuration reports sandbox availability and the effective mode");
  library.SaveAgentExecution(true, workspace, false);
  check(!library.AgentSandboxEnabled, "turning the sandbox off is recorded explicitly instead of silently falling back");
 }
}
