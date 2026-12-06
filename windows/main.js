// Her for Windows: a desktop shell around her app that gives her real access to this PC.
const { app, BrowserWindow, protocol, net, ipcMain, shell, Tray, Menu, nativeImage, safeStorage, session } = require('electron');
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
