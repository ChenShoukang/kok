'use strict';
// Exercise the actual native bridge with a synthetic library. Simulate losing a write
// response after the native process has committed it, then terminate only that process.
const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const executable = path.resolve(process.argv[2] || 'dist/kok/kok-agent.exe');
const shell = process.argv[2] ? path.join(path.dirname(executable),'../app') : path.join(__dirname,'../shell');
const {BridgeClient} = require(path.join(shell,'bridge-client.cjs'));
const {libraryDirectory} = require(path.join(shell,'library-directory.cjs'));

async function verify() {
  const base = process.argv[3] || path.join(__dirname,'../.tmp');
  fs.mkdirSync(base, {recursive:true});
  const root = fs.mkdtempSync(path.join(base, 'windows-'));
  const local = path.join(root, '中文 [Local App Data]');
  const install = path.join(local, 'Programs', 'kok', '0.18.1-123456789abc', 'kok');
  const library = path.join(local, 'kok', 'Library');
  assert.equal(libraryDirectory(install, '', local), library);
  assert.equal(libraryDirectory(install, root, local), root);
  assert.equal(libraryDirectory(root, '', local), path.join(root, 'data'));
  const old = path.join(install, 'data');
  fs.mkdirSync(old, {recursive:true});
  fs.writeFileSync(path.join(old, 'library.json'), '{}');
  assert.equal(libraryDirectory(install, '', local), old);
  fs.mkdirSync(library, {recursive:true});
  fs.writeFileSync(path.join(library, 'library.json'), JSON.stringify({
    version:1, items:[], settings:{appMode:'smart',smartModeNoticeSeen:true}, collections:[], fonts:[], watchFolders:[], ignoredAutoPaths:[]
  }));
  const bridge = new BridgeClient({executable, dataDir:library, extraArgs:['--debug','--test-silent']});
  try {
    const [a,b] = await Promise.all([bridge.start(),bridge.start()]);
    assert.equal(a.pid,b.pid);
    const child = bridge.child;
    child.stdout.removeAllListeners('data');
    const lines = require('node:readline').createInterface({input:child.stdout});
    const reply = new Promise((resolve,reject)=>{
      const timeout = setTimeout(()=>reject(new Error('Missing native write reply')),15000);
      lines.on('line', line=>{
        const msg = JSON.parse(line);
        if (msg.requestId !== 'write-once') return;
        clearTimeout(timeout);
        resolve(msg);
      });
    });
    const interrupted = assert.rejects(bridge.call('createDocument', {
      name:'断线检查', format:'md', text:'committed once', collection:''
    }, 'write-once'), /stopped|connection lost/);
    const saved = await reply;
    assert.equal(saved.requestId,'write-once');
    assert(fs.existsSync(saved.result.path));
    const stopped = once(bridge, 'exit');
    child.kill();
    await stopped;
    await interrupted;
    assert.equal(bridge.pending.size,0);
    const pings = await Promise.all(Array.from({length:8},()=>bridge.call('bridge.ping')));
    assert.equal(new Set(pings.map(x=>x.pid)).size,1);
    assert.notEqual(pings[0].pid,a.pid);
    assert.equal(pings[0].dataDir,library);
    assert.equal(await bridge.call('bridge.setResearchDaemon', { port: 0, token: '' }), true);
    assert.equal(fs.readdirSync(path.dirname(saved.result.path)).filter(n=>n.endsWith('.md')).length,1);
    assert.match(fs.readFileSync(saved.result.path,'utf8'),/committed once/);
  } finally { await bridge.shutdown(); }
  await assert.rejects(bridge.call('bridge.ping'),/closing/);
  console.log('PASS: Unicode install paths, portable data, committed write without reply, single reconnect, no replay and clean shutdown.', root);
}
verify().catch(e=>{ console.error(e); process.exitCode=1; });
