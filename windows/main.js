// Her for Windows: a desktop shell around her app that gives her real access to this PC.
const { app, BrowserWindow, protocol, net, ipcMain, shell, Tray, Menu, nativeImage, safeStorage, session, desktopCapturer } = require('electron');
const path = require('path'), os = require('os'), fs = require('fs'), http = require('http'), crypto = require('crypto');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

app.setAppUserModelId('Her');
app.commandLine.appendSwitch('enable-unsafe-webgpu');
protocol.registerSchemesAsPrivileged([{ scheme: 'her', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);

// Her app files live in a "web" folder next to Her.exe when present, so updates are a simple file copy.
const OUTSIDE = path.join(path.dirname(process.execPath), 'web');
const WEB = fs.existsSync(path.join(OUTSIDE, 'index.html')) ? OUTSIDE : path.join(__dirname, 'web');
const PREFS = path.join(app.getPath('userData'), 'native-prefs.json');
const readPrefs = () => { try { return JSON.parse(fs.readFileSync(PREFS, 'utf8')); } catch { return { stayInTray: true }; } };
const writePrefs = p => fs.writeFileSync(PREFS, JSON.stringify(p));
let win = null, tray = null, quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => show());

function show() { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function createWindow(hidden = false) {
  win = new BrowserWindow({
    width: 1240, height: 840, minWidth: 380, minHeight: 500, show: !hidden, backgroundColor: '#120f17',
    autoHideMenuBar: true, title: 'Her', icon: path.join(WEB, 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  win.loadURL('her://app/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('her://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('close', e => { if (!quitting && readPrefs().stayInTray) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  protocol.handle('her', req => {
    let p = decodeURIComponent(new URL(req.url).pathname);
    if (!p || p === '/') p = '/index.html';
    const f = path.normalize(path.join(WEB, p));
    if (!f.startsWith(WEB)) return new Response('not allowed', { status: 403 });
    return net.fetch(pathToFileURL(f).toString());
  });
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ['media', 'notifications', 'clipboard-sanitized-write', 'clipboard-read'].includes(perm));
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(['media', 'notifications', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen'].includes(perm)));
  tray = new Tray(nativeImage.createFromPath(path.join(WEB, 'icon-192.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Her');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open', click: show }, { type: 'separator' }, { label: 'Quit', click: () => { quitting = true; app.quit(); } }]));
  tray.on('click', show);
  createWindow(process.argv.includes('--hidden'));
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (!readPrefs().stayInTray) app.quit(); });

/* ---------- powers she gets on Windows ---------- */
function ps(script, timeout = 15000) {
  return new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout, windowsHide: true, maxBuffer: 4e6 }, (err, out) => res(err ? '' : String(out).trim())));
}
const GB = b => +(b / 1024 ** 3).toFixed(1);

ipcMain.handle('sys', async () => {
  const gpu = await app.getGPUInfo('basic').catch(() => null);
  const gpus = (gpu?.gpuDevice || []).map(g => g.deviceString || `${g.vendorId}:${g.deviceId}`).filter(Boolean);
  const disks = await ps("Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Used -ne $null} | ForEach-Object { '{0}: {1:N0} GB free of {2:N0} GB' -f $_.Name, ($_.Free/1GB), (($_.Used+$_.Free)/1GB) }");
  const battery = await ps("$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue; if ($b) { '{0}%{1}' -f $b.EstimatedChargeRemaining, $(if ($b.BatteryStatus -eq 2) {', charging'} else {''}) }");
  const gpuName = await ps("(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join ', '");
  const cpu = os.cpus();
  return {
    native: true, platform: `Windows ${os.release()}`, hostname: os.hostname(), totalRAM: GB(os.totalmem()), freeRAM: GB(os.freemem()),
    cpu: cpu[0]?.model?.trim(), threads: cpu.length, gpu: gpuName || gpus.join(', '), disks: disks.split(/\r?\n/).filter(Boolean),
    battery, uptimeHours: +(os.uptime() / 3600).toFixed(1), appRAM: GB(process.memoryUsage().rss),
  };
});

ipcMain.handle('apps', async () => {
  const out = await ps("Get-Process | Where-Object {$_.MainWindowTitle} | Sort-Object WorkingSet64 -Descending | Select-Object -First 25 | ForEach-Object { '{0} | {1} | {2:N0} MB' -f $_.ProcessName, $_.MainWindowTitle, ($_.WorkingSet64/1MB) }");
  return out.split(/\r?\n/).filter(Boolean);
});

ipcMain.handle('open', async (_e, target) => {
  target = String(target || '').trim().replace(/^["']|["']$/g, '');
  if (!target) return 'Nothing to open.';
  if (/^https?:\/\//i.test(target)) { await shell.openExternal(target); return 'Opened ' + target; }
  if (/^[a-z]:\\|^\\\\|^~[\\/]/i.test(target)) { const p = target.replace(/^~/, os.homedir()); const err = await shell.openPath(p); return err ? 'Could not open: ' + err : 'Opened ' + p; }
  if (!/^[\w .+\-]{1,60}$/.test(target)) return 'That name has characters I won\'t run.';
  // find an installed app by name (Start menu) and launch it
  const found = await ps(`$n = '${target.replace(/'/g, "''")}'; $a = Get-StartApps | Where-Object { $_.Name -like "*$n*" } | Select-Object -First 1; if ($a) { Start-Process ('shell:AppsFolder\\' + $a.AppID); 'Opened ' + $a.Name } else { 'not found' }`);
  return found && found !== 'not found' ? found : `I couldn't find an app called "${target}" on this PC.`;
});

/* ---------- her Workbench: save and run code (only when Zach presses Run) ---------- */
const WORK = path.resolve(path.dirname(process.execPath), '..', 'Workbench');
const safeName = n => /^[\w\-. ]{1,80}$/.test(n) && !n.startsWith('.') && !n.includes('..');
function run(cmd, args, opts = {}) {
  return new Promise(res => {
    const t0 = Date.now();
    execFile(cmd, args, { cwd: WORK, timeout: 60000, windowsHide: true, maxBuffer: 2e6, ...opts }, (err, out, errOut) => {
      const output = (String(out || '') + (errOut ? '\n' + errOut : '')).trim();
      if (err && err.code === 'ENOENT') return res({ ok: false, missing: true, output: '' });
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      res({ ok: !err, output, summary: err ? (err.killed ? 'Stopped after 60 seconds' : `Finished with an error (code ${err.code ?? '?'}) in ${secs}s`) : `Finished in ${secs}s` });
    });
  });
}
ipcMain.handle('saveFile', (_e, name, content) => {
  if (!safeName(name)) return { ok: false, error: 'That file name has characters I won\'t use.' };
  fs.mkdirSync(WORK, { recursive: true });
  const f = path.join(WORK, name); fs.writeFileSync(f, content, 'utf8');
  return { ok: true, path: f };
});
ipcMain.handle('runFile', async (_e, name) => {
  if (!safeName(name)) return { ok: false, summary: 'Bad file name', output: '' };
  const f = path.join(WORK, name), ext = path.extname(name).toLowerCase();
  if (!fs.existsSync(f)) return { ok: false, summary: 'File not found', output: '' };
  if (ext === '.html' || ext === '.htm') { await shell.openPath(f); return { ok: true, summary: 'Opened in your web browser', output: '' }; }
  if (ext === '.js' || ext === '.mjs') return run(process.execPath, [f], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (ext === '.ps1') return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f]);
  if (ext === '.bat' || ext === '.cmd') return run('cmd.exe', ['/d', '/c', f]);
  if (ext === '.py') {
    for (const [cmd, pre] of [['py', ['-3']], ['python', []], ['python3', []]]) {
      const r = await run(cmd, [...pre, '-u', f], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      if (!r.missing && !/Python was not found|App execution aliases/i.test(r.output)) return r;
    }
    return { ok: false, summary: 'Python isn\'t installed on this PC', output: 'Install it from python.org/downloads and tick "Add python.exe to PATH" during setup. Then try Run again.' };
  }
  return { ok: false, summary: 'I can\'t run that kind of file', output: '' };
});
ipcMain.handle('openWorkbench', () => { fs.mkdirSync(WORK, { recursive: true }); return shell.openPath(WORK); });

/* ---------- finding files anywhere on the PC ---------- */
// She keeps a list of every file on every drive (names only, stored on this PC) and refreshes it in the background.
const INDEX_FILE = path.join(app.getPath('userData'), 'file-index.txt');
const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'winsxs', 'node_modules', '.git', '__pycache__', 'windowsapps', 'installer', 'servicing', 'softwaredistribution', 'driverstore', 'assembly', 'microsoft.net', 'temp', 'inetcache', 'code cache', 'gpucache', 'cache', 'cache_data', 'service worker', 'indexeddb']);
let fileIndex = [], indexing = null, indexedAt = 0;
try { const st = fs.statSync(INDEX_FILE); fileIndex = fs.readFileSync(INDEX_FILE, 'utf8').split('\n').filter(Boolean); indexedAt = st.mtimeMs; } catch {}
async function drives() {
  const out = [];
  for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { try { await fs.promises.access(l + ':\\'); out.push(l + ':\\'); } catch {} }
  return out;
}
function buildIndex() {
  if (indexing) return indexing;
  indexing = (async () => {
    const found = [], stack = await drives();
    let n = 0;
    while (stack.length && found.length < 3_000_000) {
      const dir = stack.pop();
      let d; try { d = await fs.promises.opendir(dir); } catch { continue; }
      try {
        for await (const ent of d) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) { if (!SKIP_DIRS.has(ent.name.toLowerCase()) && !ent.isSymbolicLink()) { stack.push(full); found.push(full + path.sep); } }
          else if (ent.isFile()) found.push(full);
          if (++n % 5000 === 0) await new Promise(r => setImmediate(r));
        }
      } catch {}
    }
    fileIndex = found; indexedAt = Date.now();
    try { fs.writeFileSync(INDEX_FILE, found.join('\n')); } catch {}
    return found.length;
  })().finally(() => { indexing = null; });
  return indexing;
}
app.whenReady().then(() => setTimeout(() => { if (Date.now() - indexedAt > 6 * 3600e3) buildIndex(); }, 15000));
setInterval(() => buildIndex(), 6 * 3600e3);

ipcMain.handle('findFiles', async (_e, query) => {
  if (!fileIndex.length) { if (!indexing) buildIndex(); return { ok: false, indexing: true, results: [], note: 'I\'m still making my list of the files on this PC (the first time takes a few minutes). Ask me again shortly.' }; }
  const q = String(query || '').toLowerCase().replace(/["']/g, '').trim();
  const extM = q.match(/\b(pdf|docx?|xlsx?|pptx?|txt|jpe?g|png|gif|mp4|mkv|mov|mp3|wav|flac|zip|rar|7z|iso|exe|msi|apk|py|js|html?|json|csv|ini|cfg|sav|srm|chd|cue|bin|nds|3ds|gba|gbc|smc|sfc|n64|z64|nsp|xci|wbfs|rvz)\b/);
  const words = q.replace(/\b(files?|folders?|my|the|a|an|on|in|find|where|is|are|of|named|called)\b/g, ' ').split(/[\s,]+/).filter(w => w.length > 1);
  const scored = [];
  for (const p of fileIndex) {
    const base = path.basename(p.replace(/[\\/]$/, '')).toLowerCase();
    const low = p.toLowerCase();
    let sc = 0, all = true;
    for (const w of words) { if (base.includes(w)) sc += 3; else if (low.includes(w)) sc += 1; else { all = false; break; } }
    if (!all || !sc) continue;
    if (extM && !base.endsWith('.' + extM[1]) && !(extM[1] === 'jpg' && base.endsWith('.jpeg'))) sc -= 2;
    if (/\\(appdata|program files|windows)\\/i.test(p)) sc -= 1;
    scored.push([sc, p]);
    if (scored.length > 5000) break;
  }
  scored.sort((a, b) => b[0] - a[0]);
  const results = [];
  for (const [, p] of scored.slice(0, 25)) {
    try { const st = await fs.promises.stat(p); results.push({ path: p, folder: p.endsWith(path.sep), size: st.size, modified: st.mtimeMs }); } catch {}
  }
  return { ok: true, results, indexedAt, total: fileIndex.length };
});
ipcMain.handle('showInFolder', (_e, p) => { shell.showItemInFolder(String(p)); return true; });
ipcMain.handle('reindex', () => buildIndex());

/* ---------- media keys and volume ---------- */
const USER32 = `Add-Type -Namespace Her -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);'`;
const press = (vk, times = 1) => ps(`${USER32}; for ($i=0; $i -lt ${times}; $i++) { [Her.K]::keybd_event(${vk},0,0,[UIntPtr]::Zero); [Her.K]::keybd_event(${vk},0,2,[UIntPtr]::Zero); Start-Sleep -Milliseconds 15 }`);
ipcMain.handle('media', async (_e, cmd) => {
  cmd = String(cmd || '').toLowerCase().trim();
  const num = cmd.match(/(\d{1,3})/);
  if (/volume|vol\b|louder|quieter|turn (it )?(up|down)/.test(cmd) && num) {
    const v = Math.max(0, Math.min(100, +num[1]));
    await press(0xAE, 50); await press(0xAF, Math.round(v / 2));
    return `Volume set to about ${v}%`;
  }
  if (/mute|unmute/.test(cmd)) { await press(0xAD); return 'Toggled mute'; }
  if (/up|louder|raise/.test(cmd)) { await press(0xAF, 5); return 'Volume up'; }
  if (/down|quieter|lower/.test(cmd)) { await press(0xAE, 5); return 'Volume down'; }
  if (/next|skip/.test(cmd)) { await press(0xB0); return 'Skipped to the next track'; }
  if (/prev|back|last/.test(cmd)) { await press(0xB1); return 'Went back a track'; }
  if (/stop/.test(cmd)) { await press(0xB2); return 'Stopped playback'; }
  if (/play|pause|resume/.test(cmd)) { await press(0xB3); return 'Toggled play/pause'; }
  return 'I didn\'t understand that media command.';
});

/* ---------- seeing the program he's using ---------- */
// "The program he's using" = the top window that isn't Her herself.
const WINLIST = `Add-Type -Namespace Her -Name W -MemberDefinition '
public delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);'
$list = New-Object System.Collections.ArrayList
$cb = [Her.W+EnumProc]{ param($h, $l)
  if ([Her.W]::IsWindowVisible($h) -and -not [Her.W]::IsIconic($h)) {
    $sb = New-Object System.Text.StringBuilder 512; [void][Her.W]::GetWindowText($h, $sb, 512); $t = $sb.ToString()
    if ($t) { $p = 0; [void][Her.W]::GetWindowThreadProcessId($h, [ref]$p); [void]$list.Add("$($h.ToInt64())|$p|$t") }
  }; $true }
[void][Her.W]::EnumWindows($cb, [IntPtr]::Zero)
$list -join [char]10`;
async function targetWindow() {
  const out = await ps(WINLIST, 15000);
  const mine = new Set([process.pid, ...BrowserWindow.getAllWindows().map(w => w.webContents.getOSProcessId())]);
  const skip = /^(Program Manager|Windows Input Experience|Microsoft Text Input Application|Settings|NVIDIA GeForce Overlay|Her)$/i;
  for (const line of out.split(/\r?\n/)) {
    const [h, pid, ...t] = line.split('|'); const title = t.join('|');
    if (!h || mine.has(+pid) || skip.test(title)) continue;
    let proc = ''; try { proc = (await ps(`(Get-Process -Id ${+pid}).ProcessName`, 5000)).trim(); } catch {}
    return { hwnd: h, pid: +pid, title, proc };
  }
  return null;
}
ipcMain.handle('screenText', async () => {
  const w = await targetWindow();
  if (!w) return { ok: false, text: 'I couldn\'t find another program window on screen.' };
  const ui = await ps(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$el = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]${w.hwnd})
$all = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$out = New-Object System.Collections.Generic.List[string]; $seen = @{}
foreach ($e in $all) { try { $n = $e.Current.Name; if ($n -and $n.Length -lt 300 -and -not $seen.ContainsKey($n)) { $seen[$n] = 1; $out.Add(($e.Current.ControlType.ProgrammaticName -replace 'ControlType.', '') + ': ' + $n) } } catch {}; if ($out.Count -ge 300) { break } }
$out -join [char]10`, 20000);
  return { ok: true, title: w.title, program: w.proc, text: ui.slice(0, 9000) };
});
ipcMain.handle('screenshot', async () => {
  const w = await targetWindow();
  const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 1344, height: 1008 } });
  let src = w && sources.find(s => s.name === w.title);
  if (!src || src.thumbnail.isEmpty()) src = sources.find(s => s.id.startsWith('screen:'));
  if (!src) return { ok: false };
  return { ok: true, title: w?.title || 'whole screen', program: w?.proc || '', image: 'data:image/jpeg;base64,' + src.thumbnail.toJPEG(80).toString('base64') };
});

ipcMain.handle('quit', () => { quitting = true; app.quit(); });
ipcMain.handle('restart', () => { quitting = true; app.relaunch(); app.quit(); });

ipcMain.handle('prefs', (_e, patch) => {
  const p = { ...readPrefs(), ...(patch || {}) }; writePrefs(p);
  if (patch && 'startWithWindows' in patch) app.setLoginItemSettings({ openAtLogin: !!patch.startWithWindows, args: ['--hidden'] });
  return { ...p, startWithWindows: app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin };
});

/* ---------- Google Drive sign-in through your normal browser (Google blocks sign-in inside apps) ---------- */
const TOKENS = path.join(app.getPath('userData'), 'drive-token.bin');
function saveRefresh(rt) { const b = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(rt) : Buffer.from(rt); fs.writeFileSync(TOKENS, b); }
function loadRefresh() { try { const b = fs.readFileSync(TOKENS); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : b.toString(); } catch { return null; } }
async function tokenRequest(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || 'token error'); return j;
}
ipcMain.handle('driveToken', async (_e, { interactive, clientId, clientSecret }) => {
  if (!clientId) throw new Error('Add your Google desktop app ID first.');
  const rt = loadRefresh();
  if (rt) { try { const j = await tokenRequest({ client_id: clientId, client_secret: clientSecret || '', refresh_token: rt, grant_type: 'refresh_token' }); return { token: j.access_token, expiresIn: j.expires_in }; } catch (e) { if (!interactive) throw e; } }
  if (!interactive) return null;
  const verifier = crypto.randomBytes(32).toString('base64url'), challenge = crypto.createHash('sha256').update(verifier).digest('base64url'), state = crypto.randomBytes(12).toString('hex');
  const code = await new Promise((res, rej) => {
    const srv = http.createServer((req, resp) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/cb') { resp.end(); return; }
      resp.writeHead(200, { 'Content-Type': 'text/html' }); resp.end('<body style="font-family:sans-serif;background:#120f17;color:#fff;text-align:center;padding:60px"><h2>All set! You can close this tab and go back to Her.</h2></body>');
      srv.close(); show();
      if (u.searchParams.get('state') !== state) return rej(new Error('sign-in check failed'));
      u.searchParams.get('code') ? res({ code: u.searchParams.get('code'), port: srv.port }) : rej(new Error(u.searchParams.get('error') || 'sign-in cancelled'));
    });
    srv.listen(0, '127.0.0.1', () => {
      srv.port = srv.address().port;
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      Object.entries({ client_id: clientId, redirect_uri: `http://127.0.0.1:${srv.port}/cb`, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.appdata', code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent' }).forEach(([k, v]) => auth.searchParams.set(k, v));
      shell.openExternal(auth.toString());
    });
    setTimeout(() => { srv.close(); rej(new Error('sign-in timed out')); }, 5 * 60e3);
  });
  const j = await tokenRequest({ client_id: clientId, client_secret: clientSecret || '', code: code.code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: `http://127.0.0.1:${code.port}/cb` });
  if (j.refresh_token) saveRefresh(j.refresh_token);
  return { token: j.access_token, expiresIn: j.expires_in };
});
