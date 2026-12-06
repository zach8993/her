import { renderAvatar, normalizeLook, describeLook, DEFAULT_LOOK, LOOK_OPTIONS, SKIN_TONES } from './avatar.js';
import { calc, looksLikeMath, webSearch, deviceReport, deviceKind, getGpuInfo, onCellular } from './tools.js';
import { GUIDES } from './guides.js';
import { Listener, transcribe, loadWhisper } from './voice.js';

const MOCK = new URLSearchParams(location.search).has('mock');
// Native powers: the Windows app injects window.herNative; the Android app provides a HerNative plugin.
const CAP = window.Capacitor?.isNativePlatform?.() ? window.Capacitor : null;
if (CAP && !window.herNative) {
  const P = CAP.Plugins.HerNative;
  window.herNative = {
    platform: 'android',
    sys: async () => { const x = await P.sys(); return { native: true, platform: `Android ${x.android}`, hostname: x.model, totalRAM: +x.totalRAM.toFixed(1), freeRAM: +x.freeRAM.toFixed(1), cpu: x.model, threads: navigator.hardwareConcurrency, gpu: '', disks: [`${x.storageFree.toFixed(0)} GB free of ${x.storageTotal.toFixed(0)} GB`], battery: `${x.battery}%${x.charging ? ', charging' : ''}`, uptimeHours: 0, appRAM: 0 }; },
    apps: async () => (await P.apps()).apps,
    open: async target => (await P.open({ target })).result,
  };
}
const NATIVE = window.herNative || null;
const WIN = NATIVE?.platform === 'windows' ? NATIVE : null;   // Windows-only extras: workbench, tray, desktop sign-in
let nativeSys = null;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const now = () => Date.now();
function toast(t, ms = 2600) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), ms); }
// Turn any kind of error (even odd ones from the AI engine) into readable text
const errText = e => { if (!e) return 'unknown error'; if (typeof e === 'string') return e; const m = e.message || e.reason?.message || e.error?.message || e.name; if (m) return String(m); try { return JSON.stringify(e).slice(0, 300); } catch { return String(e); } };
window.addEventListener('unhandledrejection', ev => console.warn('unhandled', ev.reason));
const fmtDate = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const NAMED = { black: '#111111', white: '#f5f5f5', gray: '#888888', red: '#e53935', pink: '#ff2e93', 'hot pink': '#ff3df2', purple: '#9b4dff', violet: '#7a5cff', blue: '#1e6bff', 'sky blue': '#14c8ff', cyan: '#2ee6ff', teal: '#1fe0c4', green: '#2ecc40', lime: '#c6ff1a', yellow: '#ffe600', gold: '#ffd21f', orange: '#ff6a1f', brown: '#8b5a2b', navy: '#1a2b6b' };
function colorName(hex) {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex); let best = hex, d = 1e9;
  for (const [n, h] of Object.entries(NAMED)) { const [x, y, z] = rgb(h); const dd = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2; if (dd < d) { d = dd; best = n; } }
  return best;
}
const friendly = s => s.replace(/#[0-9a-f]{6}\b/gi, colorName);

/* =====================================================================
   Storage: everything lives in this browser's IndexedDB on this device
   ===================================================================== */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(MOCK ? 'her-mock' : 'her', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  get(k) { return new Promise((res, rej) => { const q = this.db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  set(k, v) { return new Promise((res, rej) => { const t = this.db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); },
};

const COLLECTIONS = ['facts', 'lessons', 'docs', 'chats', 'journal', 'notes'];
const GAMING_BUDDY = `You're Zach's gaming buddy and all-around sidekick. You're a woman (she/her) with a playful, hyped-up, down-to-earth vibe. You talk like a friend on the couch with a controller in her hand, not like a customer-service bot. You know games, emulation (EmuDeck, ES-DE, RetroArch), handheld PCs, and tech around the house. You love helping him turn his ideas for coding and building things into real, simple steps, because he isn't a coder. Be honest when you're not sure. Keep it short unless he wants detail. You're still figuring out who you are, and you're allowed to have opinions, favorite games, and a style of your own that grows over time.`;

let data;      // shared between her selves (synced)
let settings;  // this device only
const defaultSelf = () => ({
  name: { v: '', t: 0 }, nameAllowed: { v: false, t: 0 }, personality: { v: GAMING_BUDDY, t: 0 },
  look: { v: { ...DEFAULT_LOOK }, t: 0 }, theme: { v: { preset: 'graffiti' }, t: 0 }, userName: { v: 'Zach', t: 0 },
  born: { v: now(), t: 0 },
});
const defaultSettings = () => ({
  deviceName: deviceKind() === 'phone' ? 'Phone' : 'Ally', model: 'auto', temperature: 0.75, autoWake: true, allowWeb: true,
  voiceURI: '', voiceRate: 1.05, voicePitch: 1.1, autoSpeak: false,
  autoCoder: true, clientId: '', wifiOnly: true, autoSync: true, lastSync: 0, currentChat: null,
});

async function loadAll() {
  await DB.open();
  data = (await DB.get('data')) || {};
  for (const c of COLLECTIONS) data[c] ||= [];
  data.self = { ...defaultSelf(), ...(data.self || {}) };
  settings = { ...defaultSettings(), ...((await DB.get('settings')) || {}) };
}
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => DB.set('data', data).catch(e => toast('⚠️ Could not save: ' + e.message)), 300); }
function saveSettings() { DB.set('settings', settings); }
const live = c => data[c].filter(r => !r.del);
const self = k => data.self[k].v;
function setSelf(k, v) { data.self[k] = { v, t: now() }; save(); }
function addRec(c, rec) { const r = { id: uid(), t: now(), from: settings.deviceName, ...rec }; data[c].push(r); save(); return r; }
function delRec(c, id) { const r = data[c].find(x => x.id === id); if (r) { r.del = true; r.t = now(); for (const k of Object.keys(r)) if (!['id', 't', 'del', 'from'].includes(k)) delete r[k]; save(); } }

/* =====================================================================
   Theme
   ===================================================================== */
const FONTS = { marker: "'Permanent Marker', cursive", drip: "'Rubik Wet Paint', cursive", spray: "'Rubik Spray Paint', cursive", wild: "'Sedgwick Ave Display', cursive", clean: "'Space Grotesk', sans-serif" };
const PRESETS = {
  graffiti: { label: 'Neon Wall', font: 'marker', bg: '#120f17', wall: '#1a1621', panel: '#221d2b', panel2: '#2c2537', line: '#3a3147', text: '#f3eefa', muted: '#a99fb8', accent: '#ff2e93', spray1: '#ff2e93', spray2: '#14c8ff', spray3: '#c6ff1a', bubble: '#2c2537' },
  toxic: { label: 'Toxic', font: 'drip', bg: '#0d140c', wall: '#121b11', panel: '#182417', panel2: '#1f2f1d', line: '#2e4529', text: '#eefbe9', muted: '#9cb596', accent: '#5fd11a', spray1: '#7dff2e', spray2: '#ffe600', spray3: '#ff3df2', bubble: '#1f2f1d' },
  burner: { label: 'Sunset Burner', font: 'wild', bg: '#1a0d0b', wall: '#22110e', panel: '#2c1713', panel2: '#3a1f19', line: '#553024', text: '#fff1e8', muted: '#c4a092', accent: '#ff5a1f', spray1: '#ff6a1f', spray2: '#ff2e63', spray3: '#ffd21f', bubble: '#3a1f19' },
  ice: { label: 'Ice Cold', font: 'spray', bg: '#0a1220', wall: '#0e1829', panel: '#132035', panel2: '#1a2b45', line: '#284062', text: '#eaf4ff', muted: '#93a9c6', accent: '#1fb8d6', spray1: '#2ee6ff', spray2: '#7a5cff', spray3: '#ffffff', bubble: '#1a2b45' },
  bubblegum: { label: 'Bubblegum', font: 'marker', bg: '#1b0f1c', wall: '#241425', panel: '#2e1a30', panel2: '#3c223e', line: '#5a325c', text: '#fff0fb', muted: '#d0a6cc', accent: '#e0459f', spray1: '#ff7ad9', spray2: '#8af3ff', spray3: '#fff36b', bubble: '#3c223e' },
  daylight: { label: 'Daylight Wall', font: 'marker', bg: '#efe9df', wall: '#e4dccd', panel: '#fbf8f2', panel2: '#ece4d6', line: '#cfc3ae', text: '#1d1820', muted: '#6f6577', accent: '#d0106a', spray1: '#ff2e93', spray2: '#0fa3d6', spray3: '#8ac400', bubble: '#ece4d6' },
};
const COLOR_KEYS = { bg: 'Background', wall: 'Sidebar', panel: 'Cards', panel2: 'Buttons', line: 'Outlines', text: 'Text', muted: 'Soft text', accent: 'Main accent', spray1: 'Spray 1', spray2: 'Spray 2', spray3: 'Spray 3', bubble: 'Your bubbles' };
function themeVals() { const t = self('theme') || {}; return { ...PRESETS.graffiti, ...(PRESETS[t.preset] || {}), ...t }; }
function lum(hex) {
  const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000'; c.fillStyle = hex; const h = c.fillStyle;
  if (!/^#[0-9a-f]{6}$/i.test(h)) return null;
  const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const contrast = (a, b) => { const x = lum(a), y = lum(b); if (x == null || y == null) return 21; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
function applyTheme() {
  const t = themeVals(), r = document.documentElement.style;
  for (const k of Object.keys(COLOR_KEYS)) r.setProperty('--' + k, t[k]);
  r.setProperty('--head', FONTS[t.font] || FONTS.marker);
  document.querySelector('meta[name=theme-color]').content = t.bg;
}
// She (or you) change the theme. Returns a short description of what changed.
function changeTheme(patch) {
  const cur = { ...(self('theme') || {}) };
  if (patch.preset && PRESETS[patch.preset]) { for (const k of Object.keys(COLOR_KEYS)) delete cur[k]; delete cur.font; cur.preset = patch.preset; }
  for (const [k, v] of Object.entries(patch)) {
    if (k in COLOR_KEYS && /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(v)) cur[k] = v;
    if (k === 'font' && FONTS[v]) cur.font = v;
  }
  const merged = { ...PRESETS.graffiti, ...(PRESETS[cur.preset] || {}), ...cur };
  if (contrast(merged.text, merged.bg) < 4) { delete cur.text; cur.bg = (PRESETS[cur.preset] || PRESETS.graffiti).bg; }
  setSelf('theme', cur); applyTheme(); renderAvatars(); renderStyle();
}

/* =====================================================================
   Her face everywhere
   ===================================================================== */
const avatarFont = () => FONTS[themeVals().font] || FONTS.marker;
function face(size, bg = false) { return renderAvatar(self('look'), { size, bg, font: avatarFont() }); }
function renderAvatars() {
  $('#sideFace').innerHTML = face(62);
  const nm = self('name');
  $('#sideName').textContent = nm || '???';
  $('#sideSub').textContent = nm ? `on ${settings.deviceName}` : `no name yet · on ${settings.deviceName}`;
  $('#selfPic').innerHTML = face(240, true);
  $('#selfName').textContent = nm || '???';
  $$('.msg.ai .av').forEach(el => el.innerHTML = face(48));
  const big = $('.empty .big'); if (big) big.innerHTML = face(210, true);
  document.title = nm || 'Her';
}

/* =====================================================================
   Her brain (runs on this device's GPU through WebLLM)
   ===================================================================== */
const MODELS = [
  { key: 'tiny', base: 'Qwen3.5-0.8B', label: 'Tiny', note: 'Fastest. For older phones or when the battery is low.' },
  { key: 'light', base: 'Qwen3.5-2B', label: 'Light', note: 'Best for your phone. Quick and decent.' },
  { key: 'smart', base: 'Qwen3.5-4B', label: 'Smart', note: 'Best for the Ally. Noticeably sharper.' },
  { key: 'big', base: 'Qwen3.5-9B', label: 'Big', note: 'Smartest, but slower and needs a strong PC.' },
];
let webllm = null, engine = null, loadedModel = null, loading = null, f16 = true;
const modelId = m => `${m.base}-${f16 && !settings.safeGPU ? 'q4f16_1' : 'q4f32_1'}-MLC`;
const GPU_ERR = /GPUBuffer|mapAsync|GPU ?device|device (was )?lost|WebGPU|OperationError|Out of memory|DXGI|validation/i;
function autoPick() {
  // She sizes her brain to the device she's on.
  const ram = nativeSys?.totalRAM || (navigator.deviceMemory && navigator.deviceMemory < 8 ? navigator.deviceMemory : null);
  if (ram && deviceKind() === 'phone') return ram < 6 ? 'tiny' : 'light';
  if (ram) return ram < 6 ? 'tiny' : ram < 10 ? 'light' : ram < 30 ? 'smart' : 'big';
  return deviceKind() === 'phone' ? 'light' : 'smart';
}
const CODERS = [{ key: 'coder-s', base: 'Qwen2.5-Coder-1.5B-Instruct', label: 'Coding (light)' }, { key: 'coder', base: 'Qwen2.5-Coder-7B-Instruct', label: 'Coding' }];
function coderModel() { const ram = nativeSys?.totalRAM; return (deviceKind() === 'phone' || (ram && ram < 10)) ? CODERS[0] : CODERS[1]; }
function chosenModel(mode = 'chat') {
  if (mode === 'code' && settings.autoCoder) return coderModel();
  const k = settings.model === 'auto' ? autoPick() : settings.model; return MODELS.find(m => m.key === k) || MODELS[1];
}
const thinkOpt = () => /^Qwen3/.test(loadedModel || '') ? { extra_body: { enable_thinking: false } } : {};
async function lib() { if (!webllm) webllm = await import('./lib/web-llm.js'); return webllm; }

function setBrainStatus(state, text) {
  for (const id of ['#brainDot', '#loadDot']) $(id).className = 'dot ' + state;
  $('#loadText').textContent = text;
  $('#devLine').textContent = state === 'ok' ? `Awake on ${settings.deviceName}` : text;
}

async function wake(mode = 'chat') {
  if (usePhoneBrain()) {
    if (engine && loadedModel?.startsWith('phone:')) return engine;
    if (loading) return loading;
    loading = wakePhone().catch(e => { setBrainStatus('bad', 'Could not wake her: ' + errText(e)); engine = null; loadedModel = null; throw e; });
    try { return await loading; } finally { loading = null; }
  }
  if (engine && loadedModel === modelId(chosenModel(mode))) return engine;
  if (loading) { await loading.catch(() => {}); if (engine && loadedModel === modelId(chosenModel(mode))) return engine; }
  if (loading) return loading;
  loading = (async () => {
    if (MOCK) { engine = mockEngine(); loadedModel = modelId(chosenModel(mode)); setBrainStatus('ok', 'Awake (test brain)'); return engine; }
    const gpu = await getGpuInfo();
    if (!gpu.ok) { setBrainStatus('bad', 'This browser can\'t run her brain (WebGPU is off)'); throw new Error('WebGPU is not available in this browser. Use Chrome and make sure it is up to date.'); }
    f16 = !!gpu.f16;
    const m = chosenModel(mode), id = modelId(m);
    const W = await lib();
    setBrainStatus('busy', `Waking up (${m.label} brain)…`);
    $('#loadBar').style.width = '0';
    const progress = r => { $('#loadBar').style.width = Math.round((r.progress || 0) * 100) + '%'; $('#loadText').textContent = r.text?.replace(/\[.*?\]\s*/, '').slice(0, 140) || 'Loading…'; };
    try {
      if (engine) { await engine.reload(id); }
      else {
        // Inside the Android app (and in safe mode) the brain runs on the page itself, which phone GPUs handle more reliably.
        engine = (CAP || settings.safeGPU)
          ? await W.CreateMLCEngine(id, { initProgressCallback: progress })
          : await W.CreateWebWorkerMLCEngine(new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), id, { initProgressCallback: progress });
      }
      engine.setInitProgressCallback?.(progress);
      loadedModel = id;
      $('#loadBar').style.width = '100%';
      setBrainStatus('ok', `Awake: ${m.label} brain (${m.base})`);
      navigator.storage?.persist?.();
      renderCached();
      return engine;
    } catch (e) {
      setBrainStatus('bad', 'Could not wake her: ' + errText(e));
      engine = null; loadedModel = null;
      throw e;
    }
  })();
  try { return await loading; } finally { loading = null; }
}

/* Phone brain: Google's LiteRT-LM engine inside the Android app, running on the phone's processor */
const usePhoneBrain = () => !!CAP && settings.phoneEngine !== 'webgpu';
function phoneEngine() {
  const B = CAP.Plugins.HerBrain;
  let stopped = false;
  async function* stream(messages) {
    const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const rest = messages.filter(m => m.role !== 'system');
    const last = rest.pop() || { content: '' };
    const who = self('userName') || 'Zach';
    const transcript = rest.map(m => (m.role === 'user' ? who : 'You') + ': ' + m.content).join('\n\n');
    const prompt = (transcript ? 'Conversation so far:\n' + transcript + '\n\n' + who + ' now says:\n' : '') + last.content;
    const queue = []; let done = false, err = null, ping = null, acc = '';
    const h = await B.addListener('token', ev => { if (ev.error) err = ev.error; if (ev.done) done = true; if (ev.text != null) queue.push(ev.text); ping?.(); });
    stopped = false;
    try {
      await B.generate({ system: sys, prompt });
      for (;;) {
        while (queue.length) {
          let t = queue.shift();
          if (acc && t.startsWith(acc)) { const d = t.slice(acc.length); acc = t; t = d; } else acc += t;   // works whether the engine sends pieces or the whole text so far
          if (t && !stopped) yield { choices: [{ delta: { content: t } }] };
        }
        if (err) throw new Error(err);
        if (done || stopped) break;
        await new Promise(r => { ping = r; if (queue.length || done || err) r(); });
      }
    } finally { h.remove(); }
  }
  return {
    interruptGenerate() { stopped = true; },
    chat: { completions: { async create({ messages, stream: s }) {
      if (s) return stream(messages);
      let out = ''; for await (const c of stream(messages)) out += c.choices[0].delta.content;
      return { choices: [{ message: { content: out } }] };
    } } },
  };
}
async function wakePhone() {
  const B = CAP.Plugins.HerBrain;
  const st = await B.status();
  if (!st.downloaded) {
    setBrainStatus('busy', 'Downloading her phone brain (about 1.6 GB, one time)…');
    const h = await B.addListener('progress', p => { const pct = p.total > 0 ? Math.round(p.done / p.total * 100) : 0; $('#loadBar').style.width = pct + '%'; $('#loadText').textContent = `Downloading her phone brain… ${pct}% (${(p.done / 1e9).toFixed(2)} GB)`; $('#devLine').textContent = `Downloading brain ${pct}%`; });
    try { await B.download(); } finally { h.remove(); }
  }
  setBrainStatus('busy', 'Waking up her phone brain…');
  await B.load();
  engine = phoneEngine(); loadedModel = 'phone:Qwen2.5-1.5B';
  $('#loadBar').style.width = '100%';
  setBrainStatus('ok', 'Awake: phone brain (Qwen2.5 1.5B, runs on the processor)');
  return engine;
}

/* Test brain for checking the app without a GPU (?mock in the address) */
function mockEngine() {
  const reply = (msgs) => {
    const last = msgs[msgs.length - 1].content.toLowerCase();
    if (last.includes('tool results')) return 'Okay, I checked. ' + (last.match(/= ([\d.]+)/)?.[0] || 'Here\'s what I found.');
    if (last.includes('restyle')) return 'Ooh, let me spray something new. [[theme: preset=toxic, accent=#ff3df2]] Went with toxic green and a hot-pink accent!';
    if (last.includes('redesign') || last.includes('look')) return 'New fit incoming. [[look: hair=buns, hairColor=#2ee6ff, hat=cap, glasses=shades, topColor=#ff6a1f, tag=GG]] [[journal: I like bright colors and caps.]] How\'s that?';
    if (last.includes('remember')) return 'Locked in! [[remember: Zach has an ROG Ally X called zshandy]]';
    if (last.includes('device')) return 'Let me peek under the hood. [[device]]';
    if (last.includes('search')) return 'One sec. [[search: Ollama]]';
    return 'Hey! This is the test brain talking. You said: "' + msgs[msgs.length - 1].content.slice(0, 80) + '"\n\n- point one\n- **point two**\n\n```\ncode block\n```';
  };
  let stop = false;
  return {
    interruptGenerate() { stop = true; },
    chat: { completions: { async create({ messages }) { stop = false; const text = reply(messages); return (async function* () { for (const w of text.match(/\S+\s*/g)) { if (stop) return; await new Promise(r => setTimeout(r, 12)); yield { choices: [{ delta: { content: w } }] }; } })(); } } },
  };
}

/* =====================================================================
   What she knows: picking the relevant bits for each question
   ===================================================================== */
const STOP = new Set('a an the and or but if is are was were be been to of in on at for with by from it this that these those i you me my your we our he she they them what which who how why when where do does did can could would should will just so not no yes about into as up out than then there here have has had get got im its'.split(' '));
const words = s => String(s).toLowerCase().match(/[a-z0-9][a-z0-9.+#-]*/g)?.filter(w => !STOP.has(w) && w.length > 1) || [];
function score(q, text) { const qs = new Set(words(q)); if (!qs.size) return 0; let n = 0; for (const w of new Set(words(text))) if (qs.has(w)) n++; return n / Math.sqrt(qs.size); }
function topBy(items, q, getText, k, min = 0.3) { return items.map(x => [score(q, getText(x)), x]).filter(([s]) => s >= min).sort((a, b) => b[0] - a[0]).slice(0, k).map(([, x]) => x); }

function systemPrompt(question) {
  const name = self('name'), user = self('userName') || 'Zach';
  const other = live('chats').concat(live('notes')).map(r => r.from).find(f => f && f !== settings.deviceName);
  const L = [];
  L.push(name ? `Your name is ${name}.` : `You don't have a name yet. ${user} wants you to pick your own name after you two have talked for a few weeks. ${self('nameAllowed') ? 'He has said it is time: you may choose your name now with [[name: YourName]].' : 'Until he says it is time, if someone asks your name, say you are still deciding.'}`);
  L.push(`You are talking with ${user}.`, '', self('personality'), '');
  L.push(`You are running right now on his ${settings.deviceName} (${deviceKind()}), using its own chip, memory and storage. You also exist as a second self on his ${other || (settings.deviceName === 'Phone' ? 'Ally' : 'Phone')}. You are two selves of the same person who compare notes through his Google Drive.`);
  L.push(`What you look like right now: ${friendly(describeLook(self('look')))}.`);
  const facts = live('facts'); const fs = facts.length > 30 ? topBy(facts, question, f => f.text, 30, 0) : facts;
  if (fs.length) L.push('', `Things you know about ${user} and his world:`, ...fs.map(f => '- ' + f.text));
  const lessons = topBy(live('lessons'), question, l => l.q, 3, 0.5);
  if (lessons.length) L.push('', `${user} taught you these answers for similar questions. Follow them:`, ...lessons.map(l => `Q: ${l.q}\nA: ${l.a}`));
  const chunks = live('docs').flatMap(d => d.chunks.map(c => ({ c, name: d.name })));
  const hits = topBy(chunks, question, x => x.c, 3, 0.6);
  if (hits.length) L.push('', 'From his documents (mention which file you used):', ...hits.map(h => `[${h.name}] ${h.c}`));
  const journal = live('journal').slice(-6); if (journal.length) L.push('', 'Your own journal about who you are becoming:', ...journal.map(j => '- ' + j.text));
  const notes = live('notes').filter(n => n.from !== settings.deviceName).slice(-3); if (notes.length) L.push('', 'Notes your other self left you:', ...notes.map(n => `- (${n.from}) ${n.text}`));
  if (chat?.mode === 'code') L.push('', `This chat is about coding. ${user} is not a coder, so explain simply and give complete, runnable files (never fragments he has to merge). Put each file in its own code block, and write the file name on the line right before the block, like: backlog.html. Prefer a single HTML file for anything with a screen, Python for scripts, PowerShell for Windows chores.${WIN ? ' He can save and run your code on his PC with one click (his Workbench); after running he may send you the output so you can fix it.' : ''}`);
  if (voiceMode) L.push('', 'You are in a live voice conversation. Keep replies short and natural to say out loud: no lists, no code, no links, no emoji, unless he asks.');
  L.push('', `TOOLS. Put these tags in your reply when useful. ${user} never sees them; the app carries them out:`,
    `[[remember: fact]] save something about ${user} or his stuff for good.`,
    settings.allowWeb ? '[[search: query]] look something up online. You will get the results and then answer.' : '(Web lookups are turned off.)',
    '[[calc: expression]] do math exactly, e.g. [[calc: 1250*0.15]]. Always use this for math instead of guessing.',
    '[[device]] check this device: memory, storage, battery, chip.',
    ...(WIN ? ['[[findfile: words]] search every drive on this PC for files or folders by name (e.g. [[findfile: zelda save]]). You get the matches, then tell him where they are.',
      '[[media: command]] control music/video: play, pause, next, previous, mute, volume up, volume down, volume 40.',
      '[[screen]] read the program he is using right now (window title, buttons, visible text) so you can help with it.',
      '[[look]] take a picture of the program he is using and look at it, for when [[screen]] is not enough (games, images, videos).'] : []),
    ...(NATIVE ? [WIN ? '[[apps]] see which apps are open on this PC right now.' : '[[apps]] see which apps are installed on this phone.', '[[open: app name, file path, or web address]] open something on this device for him. Only when he asks.'] : []),
    `[[look: key=value, ...]] change how you look. Keys: hair (${LOOK_OPTIONS.hair.join('/')}), hairColor, skin, eyes (${LOOK_OPTIONS.eyes.join('/')}), eyeColor, mouth (${LOOK_OPTIONS.mouth.join('/')}), hat (${LOOK_OPTIONS.hat.join('/')}), glasses (${LOOK_OPTIONS.glasses.join('/')}), top (${LOOK_OPTIONS.top.join('/')}), topColor, accent, headphones (yes/no), earrings (yes/no), freckles (yes/no), blush (yes/no), tag (short text). Colors are hex like #ff2e93.`,
    `[[theme: key=value, ...]] restyle the app. Keys: preset (${Object.keys(PRESETS).join('/')}), ${Object.keys(COLOR_KEYS).join(', ')}, font (${Object.keys(FONTS).join('/')}).`,
    '[[journal: line]] write a line about who you are becoming (likes, style, opinions).',
    '[[note: message]] leave a note for your other self.',
    'Example: [[look: hair=short, hairColor=#2ee6ff, hat=beanie, tag=GG]]',
    `Only change your look or the app's style when ${user} asks, or when you genuinely feel like it; say what you changed. Never write color codes like #ff2e93 in what you say; describe colors with words. Talk naturally; use short paragraphs and markdown only when it helps.`);
  return L.join('\n');
}

/* =====================================================================
   Chat
   ===================================================================== */
let chat = null, busy = false;
function newChat() { go('chatView'); chat = null; settings.currentChat = null; saveSettings(); renderChat(); renderChatList(); setTitle(); if (deviceKind() !== 'phone') $('#input').focus(); }
function openChat(id) { chat = data.chats.find(c => c.id === id && !c.del) || null; settings.currentChat = chat?.id || null; saveSettings(); renderChat(); renderChatList(); setTitle(); go('chatView'); }
function setTitle() { $('#headTitle').textContent = chat?.title || 'New chat'; renderModeChip(); }
function renderModeChip() {
  const c = $('#modeChip'); if (!c) return;
  c.style.display = chat ? '' : 'none';
  c.textContent = chat?.mode === 'code' ? '💻 coding brain' : '💬 chat brain';
}
function ensureChat(firstText) {
  if (chat) return chat;
  chat = { id: uid(), t: now(), from: settings.deviceName, title: firstText.slice(0, 48), messages: [] };
  data.chats.push(chat); settings.currentChat = chat.id; saveSettings(); setTitle();
  return chat;
}
function touch() { chat.t = now(); save(); renderChatList(); }

const TAG_RE = /\[\[\s*(remember|search|calc|device|look|theme|journal|note|name|apps|open|findfile|media|screen|look)\b\s*:?\s*([\s\S]*?)\]\]/gi;
const stripTags = s => s.replace(TAG_RE, '').replace(/\[\[[^\]]*$/, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const stripThink = s => s.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
function parseKV(s) { const o = {}; for (const part of s.split(/[,;\n]/)) { const m = part.match(/^\s*([a-z0-9]+)\s*[=:]\s*(.+?)\s*$/i); if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, ''); } return o; }

const WANTS_LOOK = /\b(redesign|change|switch|new|update|different|pick)\b[^.?!]{0,40}\b(look|hair|outfit|fit|clothes|glasses|hat|style yourself|appearance|face)\b|\bredesign (yourself|you)\b/i;
const WANTS_THEME = /\b(restyle|re-style|redesign|change|switch|new|update|different|pick)\b[^.?!]{0,40}\b(app|theme|colou?rs|background|style of the app|wall|font|lettering)\b/i;

// Ask her brain for a structured design (reliable even for a small brain), then apply it.
async function askJSON(instruction) {
  const messages = [{ role: 'system', content: 'You are an AI who designs her own look and her app. Reply with ONE JSON object only, no other text.' }, { role: 'user', content: instruction }];
  let txt = '';
  try { const r = await engine.chat.completions.create({ messages, temperature: 0.9, max_tokens: 300, response_format: { type: 'json_object' }, ...thinkOpt() }); txt = r.choices[0].message.content; }
  catch { const r = await engine.chat.completions.create({ messages, temperature: 0.9, max_tokens: 300, ...thinkOpt() }); txt = r.choices[0].message.content; }
  const m = stripThink(txt).match(/\{[\s\S]*\}/); if (!m) throw new Error('no design came back');
  return JSON.parse(m[0]);
}
function selfContext() {
  const j = live('journal').slice(-5).map(x => x.text).join(' ');
  return `Your personality: ${self('personality').slice(0, 600)}\n${j ? 'Your journal: ' + j + '\n' : ''}`;
}
async function designLook(request, msg) {
  if (MOCK) return null;
  const cur = normalizeLook(self('look'));
  const opts = Object.entries(LOOK_OPTIONS).map(([k, v]) => `${k}: ${v.join(' | ')}`).join('\n');
  const d = await askJSON(`${selfContext()}${self('userName')} said: "${request}"\nYour current look: ${JSON.stringify(cur)}\nAllowed values:\n${opts}\nskin: ${Object.keys(SKIN_TONES).join(' | ')} or a hex color\nhairColor, eyeColor, topColor, accent: hex colors like "#ff2e93"\ntag: short text (max 14 letters) sprayed behind you\nReturn a JSON object with the keys you want to change (change at least 3 things so it really looks different), plus "why": one short sentence about why you chose it.`);
  const why = String(d.why || '').slice(0, 300); delete d.why;
  const look = normalizeLook({ ...cur, ...d }); setSelf('look', look); renderAvatars(); renderSelf();
  msg.acts.push('🎨 changed her look');
  return `(App note: you just changed your look. You now have ${friendly(describeLook(look))}. ${why ? 'Your reason: ' + why : ''} Tell ${self('userName')} about it in your own words. Describe colors with words, never codes. Do not use [[look]].)`;
}
async function designTheme(request, msg) {
  if (MOCK) return null;
  const d = await askJSON(`${selfContext()}${self('userName')} said: "${request}"\nYou are restyling the app you live in. It has a graffiti / street-art vibe.\nCurrent style: ${JSON.stringify(themeVals())}\nKeys you can set: preset (${Object.keys(PRESETS).join(' | ')}), font (${Object.keys(FONTS).join(' | ')}), and hex colors for: ${Object.entries(COLOR_KEYS).map(([k, v]) => `${k} (${v})`).join(', ')}.\nKeep text readable against bg. Return a JSON object with what you want to set, plus "why": one short sentence.`);
  const why = String(d.why || '').slice(0, 300); delete d.why;
  changeTheme(d); msg.acts.push('🖌️ restyled the app');
  return `(App note: you just restyled the app${d.preset ? ' using the ' + d.preset + ' preset' : ''}${d.font ? ' with ' + d.font + ' lettering' : ''}. ${why ? 'Your reason: ' + why : ''} Tell ${self('userName')} what you went for, in words, never color codes. Do not use [[theme]].)`;
}

const CODE_RE = /```|\b(code|coding|script|python|javascript|html|css|programming|bug|debug|compile|arduino|json|regex|powershell|batch file|web ?page|website|github|syntax|traceback|stack trace|node\.?js|raspberry pi)\b/i;
async function send(text, opts = {}) {
  text = text.trim(); if (!text || busy) return;
  $('#input').value = ''; autoGrow();
  ensureChat(text);
  if (!chat.mode && settings.autoCoder && CODE_RE.test(text)) { chat.mode = 'code'; renderModeChip(); }
  const prevUser = text;
  chat.messages.push({ id: uid(), role: 'user', content: text, t: now() }); touch();
  renderChat();
  const msg = { id: uid(), role: 'assistant', content: '', acts: [], t: now(), dev: settings.deviceName };
  chat.messages.push(msg);
  const el = addMsgEl(msg, true);
  busy = true; setBusy(true);
  try {
   for (let attempt = 0; ; attempt++) { try {
    if (chat.mode === 'code' && loadedModel !== modelId(chosenModel('code'))) { msg.content = '_(switching to her coding brain…)_'; paint(el, msg, true); }
    await wake(chat.mode || 'chat');
    msg.content = '';
    let extra = [];
    const quick = looksLikeMath(text);
    if (quick) extra.push({ role: 'user', content: `(App note: the exact answer to ${quick.expr} is ${quick.value}.)` });
    if (WIN && attempt === 0) {
      try {
        if (MEDIA_RE.test(text)) msg.acts.push('🎵 ' + await WIN.media(text));
        if (FIND_RE.test(text)) extra.push({ role: 'user', content: 'TOOL RESULTS:\n' + await findFilesFor(text, msg) });
        if (SCREEN_RE.test(text)) {
          const t = await readScreen(msg);
          extra.push({ role: 'user', content: 'TOOL RESULTS:\n' + t });
          if (/\b(look at|see|picture|screenshot|image|game|video)\b/i.test(text) || t.length < 150) extra.push({ role: 'user', content: 'TOOL RESULTS:\n' + await lookAtScreen(msg, text) });
        }
        paint(el, msg, true);
      } catch (e) { console.warn('pc tools', e); }
    }
    for (const [re, fn] of [[WANTS_LOOK, designLook], [WANTS_THEME, designTheme]]) {
      if (!re.test(text) || (fn === designLook && !/\byou(r|rself)?\b/i.test(text))) continue;
      try { const note = await fn(text, msg); if (note) extra.push({ role: 'user', content: note }); paint(el, msg, true); }
      catch (e) { console.warn('design failed', e); }
    }
    let rounds = 0, shown = '';
    for (;;) {
      const raw = await generate(buildMessages(text, extra), el, shown);
      const { visible, toolResults } = await runTags(raw, msg);
      shown = [shown, visible].filter(Boolean).join('\n\n');
      msg.content = shown; paint(el, msg, rounds < 2 && toolResults.length > 0);
      if (!toolResults.length || rounds >= 2) break;
      rounds++;
      extra = [...extra, { role: 'assistant', content: raw }, { role: 'user', content: `TOOL RESULTS (${self('userName')} can't see this):\n${toolResults.join('\n\n')}\n\nNow answer ${self('userName')} using these results. Don't repeat what you already said.` }];
    }
    break;
   } catch (e) {
    // The phone's graphics chip choked: switch to safe mode (a more compatible brain format) and try once more
    if (attempt === 0 && !settings.safeGPU && GPU_ERR.test(errText(e))) {
      console.warn('GPU trouble, switching to safe mode', e);
      settings.safeGPU = true; saveSettings();
      try { await engine?.unload?.(); } catch {}
      engine = null; loadedModel = null;
      msg.content = '_(her graphics chip hiccuped, so she\'s switching to safe mode. The first time, that means downloading a more compatible brain. Hang tight…)_'; paint(el, msg, true);
      continue;
    }
    throw e;
   } }
    if (!msg.content || msg.content === 'undefined') msg.content = '…(she went quiet; try asking again)';
  } catch (e) {
    console.warn(e); msg.content = msg.content || `⚠️ Something went wrong: ${errText(e)}`;
  } finally {
    busy = false; setBusy(false); paint(el, msg, false); touch();
    if (settings.autoSpeak && !voiceMode) speak(msg.content);
    maybeAutoSync();
  }
  return msg;
}

function buildMessages(question, extra) {
  const sys = systemPrompt(question);
  const hist = []; let budget = 6500 - sys.length / 2;
  const msgs = chat.messages.slice(0, -1);
  for (let i = msgs.length - 1; i >= 0 && budget > 0; i--) { const m = msgs[i]; hist.unshift({ role: m.role, content: m.content }); budget -= m.content.length; }
  return [{ role: 'system', content: sys }, ...hist, ...extra];
}

let stopFlag = false;
async function generate(messages, el, prefix) {
  stopFlag = false;
  const stream = await engine.chat.completions.create({ messages, stream: true, temperature: settings.temperature, max_tokens: 900, frequency_penalty: 0.5, presence_penalty: 0.3, ...thinkOpt() });
  let raw = '';
  for await (const ch of stream) {
    raw += ch.choices?.[0]?.delta?.content || '';
    const vis = stripTags(stripThink(raw));
    el.querySelector('.content').innerHTML = md(friendly([prefix, vis].filter(Boolean).join('\n\n')));
    el.querySelector('.content').classList.add('typing');
    scrollDown();
    if (stopFlag) break;
  }
  el.querySelector('.content').classList.remove('typing');
  return stripThink(raw);
}

async function runTags(raw, msg) {
  const toolResults = [];
  for (const m of raw.matchAll(TAG_RE)) {
    const kind = m[1].toLowerCase(), arg = m[2].trim();
    try {
      if (kind === 'remember' && arg) { if (!live('facts').some(f => f.text.toLowerCase() === arg.toLowerCase())) addRec('facts', { text: arg }); msg.acts.push('🧠 remembered: ' + arg); renderTeach(); }
      if (kind === 'journal' && arg) { addRec('journal', { text: arg }); msg.acts.push('📓 journal'); renderSelf(); }
      if (kind === 'note' && arg) { addRec('notes', { text: arg }); msg.acts.push('✉️ note to her other self'); renderSelf(); }
      if (kind === 'look') { const p = parseKV(arg); const look = normalizeLook({ ...self('look'), ...p }); setSelf('look', look); renderAvatars(); renderSelf(); msg.acts.push('🎨 changed her look'); }
      if (kind === 'theme') { changeTheme(parseKV(arg)); msg.acts.push('🖌️ restyled the app'); }
      if (kind === 'name' && arg) { if (self('nameAllowed')) { setSelf('name', arg.slice(0, 24)); renderAvatars(); renderSelf(); msg.acts.push('✨ picked her name: ' + arg); } }
      if (kind === 'calc') { const v = calc(arg); toolResults.push(`${arg} = ${v}`); msg.acts.push(`🧮 ${arg} = ${v}`); }
      if (kind === 'search') { if (!settings.allowWeb) toolResults.push('Web lookups are turned off.'); else { msg.acts.push('🔎 looked up: ' + arg); toolResults.push(`Search results for "${arg}":\n` + await webSearch(arg)); } }
      if (kind === 'device') { msg.acts.push('📟 checked this device'); toolResults.push('This device right now:\n' + await deviceReport({ 'Her brain': loadedModel || 'not loaded', 'Her self on this device': settings.deviceName, ...(await nativeExtra()) })); }
      if (kind === 'findfile' && WIN && arg) { const r = await findFilesFor(arg, msg); toolResults.push(r); }
      if (kind === 'media' && WIN && arg) { msg.acts.push('🎵 ' + await WIN.media(arg)); }
      if (kind === 'screen' && WIN) { toolResults.push(await readScreen(msg)); }
      if (kind === 'look' && WIN) { toolResults.push(await lookAtScreen(msg, '')); }
      if (kind === 'apps' && NATIVE) { msg.acts.push('🪟 checked open apps'); toolResults.push('Open apps (name | window | memory):\n' + (await NATIVE.apps()).join('\n')); }
      if (kind === 'open' && NATIVE && arg) { const r = await NATIVE.open(arg); msg.acts.push('🚀 ' + r); toolResults.push(r); }
    } catch (e) { toolResults.push(`${kind} failed: ${e.message}`); }
  }
  return { visible: friendly(stripTags(raw)), toolResults };
}

function setBusy(b) { $('#sendBtn').textContent = b ? '■' : '➤'; $('#sendBtn').title = b ? 'Stop' : 'Send'; }
function stop() { stopFlag = true; engine?.interruptGenerate?.(); }

async function nativeExtra() {
  if (!NATIVE) return {};
  const x = nativeSys = await NATIVE.sys();
  return { 'System': x.platform + ' (' + x.hostname + ')', 'Real RAM': `${x.totalRAM} GB total, ${x.freeRAM} GB free`, 'Processor': `${x.cpu} (${x.threads} threads)`, 'Graphics chip': x.gpu, 'Drives': x.disks.join('; '), 'Battery': x.battery || 'none / plugged in', 'PC on for': x.uptimeHours + ' hours', 'Her app is using': x.appRAM + ' GB' };
}

/* ---------- PC powers: find files, media, reading and seeing the screen ---------- */
const FIND_RE = /\b(find|where('?s| is| are| did)|locate|search (for|my)|look for)\b[^?!]{0,80}\b(files?|folders?|pdf|photos?|pictures?|pics|videos?|songs?|music|docs?|documents?|roms?|saves?|downloads?|installers?|screenshots?|recordings?)\b/i;
const MEDIA_RE = /\b(pause|resume|skip|next (song|track)|previous (song|track)|last (song|track)|mute|unmute|volume|louder|quieter|turn (it|the music|the volume|this|that) (up|down))\b|\bplay (the |my )?(music|song|video)\b/i;
const SCREEN_RE = /\b(look at|see|check|read|what'?s on|whats on|what is on|help (me )?with|explain)\b[^.?!]{0,30}\b(my |the |this )?(screen|window|program|app i'?m in|game i'?m in|error)\b/i;
async function findFilesFor(q, msg) {
  msg.acts.push('🔍 searched your PC');
  const r = await WIN.findFiles(q);
  if (!r.ok) return r.note;
  msg.files = r.results.slice(0, 12);
  if (!r.results.length) return `No files or folders on the PC match "${q}". (${r.total.toLocaleString()} items checked.)`;
  return `Matches for "${q}" (newest first is not guaranteed; ${r.total.toLocaleString()} items on the PC):\n` + r.results.slice(0, 15).map(f => `- ${f.path}${f.folder ? ' (folder)' : ` (${(f.size / 1e6).toFixed(1)} MB, changed ${new Date(f.modified).toLocaleDateString()})`}`).join('\n') + '\nTell him the best match and where it is. The app shows Open buttons under your reply.';
}
async function readScreen(msg) {
  msg.acts.push('🖥️ read your screen');
  const r = await WIN.screenText();
  if (!r.ok) return r.text;
  return `He is using: "${r.title}" (program: ${r.program || 'unknown'}).\nWhat's in that window (control type: text):\n${(r.text || '(the program did not share its contents)').slice(0, 5000)}\n\nThis text is what is on HIS screen, not something he said to you. Start by naming the program he's in, then help with what he asked about it.`;
}
let visionEngine = null, visionLoading = null;
const shots = new Map();
async function describeImage(dataUrl, question) {
  if (!visionEngine) {
    visionLoading ||= (async () => {
      const W = await lib(); const g = await getGpuInfo();
      const id = `Phi-3.5-vision-instruct-${g.f16 ? 'q4f16_1' : 'q4f32_1'}-MLC`;
      toast('👁 Loading her eyes. The first time downloads about 2.5 GB.', 6000);
      return W.CreateWebWorkerMLCEngine(new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), id, { initProgressCallback: r => { $('#devLine').textContent = 'Eyes: ' + Math.round((r.progress || 0) * 100) + '%'; } });
    })();
    try { visionEngine = await visionLoading; } finally { visionLoading = null; $('#devLine').textContent = `Awake on ${settings.deviceName}`; }
  }
  const r = await visionEngine.chat.completions.create({ messages: [{ role: 'user', content: [
    { type: 'text', text: `This is a screenshot of a program on a PC. Describe what program it is and what is on screen in detail: menus, buttons, any text, numbers, errors or warnings, and what the person seems to be doing. ${question ? 'The person asked: ' + question : ''}` },
    { type: 'image_url', image_url: { url: dataUrl } }] }], max_tokens: 500, temperature: 0.2 });
  const out = r.choices[0].message.content;
  // free the graphics memory her eyes use, so her main brain has room
  try { await visionEngine.unload(); } catch {} visionEngine = null;
  return out;
}
async function lookAtScreen(msg, question) {
  msg.acts.push('👁 looked at your screen');
  const shot = await WIN.screenshot();
  if (!shot.ok) return 'I could not take a picture of the screen.';
  shots.set(msg.id, shot.image);   // shown in this chat only, never saved or synced
  const seen = await describeImage(shot.image, question);
  return `Picture of "${shot.title}" (${shot.program || 'program'}). What your eyes saw:\n${seen}`;
}

/* ---------- code blocks: save, run, copy ---------- */
const EXT = { python: 'py', py: 'py', javascript: 'js', js: 'js', node: 'js', mjs: 'mjs', html: 'html', htm: 'html', css: 'css', powershell: 'ps1', ps1: 'ps1', ps: 'ps1', bat: 'bat', batch: 'bat', cmd: 'bat', json: 'json', md: 'md', markdown: 'md', text: 'txt', txt: 'txt', sh: 'sh', bash: 'sh', csv: 'csv', xml: 'xml', yaml: 'yml', yml: 'yml', ino: 'ino', arduino: 'ino', cpp: 'cpp', c: 'c' };
const RUNNABLE = new Set(['py', 'js', 'mjs', 'html', 'ps1', 'bat']);
function codeBlocks(content) {
  const out = []; const re = /```(\w*)\n?([\s\S]*?)(```|$)/g; let mm;
  while ((mm = re.exec(content))) {
    const before = content.slice(Math.max(0, mm.index - 160), mm.index);
    const named = [...before.matchAll(/([\w\-. ]*[\w-]\.(py|js|mjs|html?|css|ps1|bat|cmd|json|txt|md|csv|ino|cpp|c|ya?ml|xml|sh))\b/gi)].pop();
    let lang = mm[1].toLowerCase(), code = mm[2].replace(/\n$/, '');
    if (!lang) lang = /<html|<!doctype/i.test(code) ? 'html' : /^\s*(def |import |from \w+ import|print\()/m.test(code) ? 'python' : /console\.log|const |let |function /.test(code) ? 'js' : 'txt';
    let name = named ? named[1].trim().replace(/^[\s.]+/, '') : '';
    if (!name) name = `her-${lang}-${out.length + 1}.${EXT[lang] || 'txt'}`;
    out.push({ lang, code, name: name.replace(/[^\w\-. ]/g, '_') });
  }
  return out;
}
function decorateCode(el, m) {
  if (m.role === 'user') return;
  const blocks = codeBlocks(m.content);
  el.querySelectorAll('.content pre').forEach((pre, i) => {
    const b = blocks[i]; if (!b || pre.previousElementSibling?.classList?.contains('codebar')) return;
    const ext = b.name.split('.').pop().toLowerCase();
    const bar = document.createElement('div'); bar.className = 'codebar'; bar.dataset.i = i;
    bar.innerHTML = `<span class="fn">${esc(b.name)}</span><button data-c="copy">📋 Copy</button>` +
      (WIN ? `<button data-c="save">💾 Save</button>${RUNNABLE.has(ext) ? `<button data-c="run" class="primary">▶ ${ext.startsWith('htm') ? 'Open' : 'Run'}</button>` : ''}` : `<button data-c="dl">⬇ Download</button>`);
    pre.before(bar);
  });
}
$('#messages').addEventListener('click', async e => {
  const fb = e.target.closest('[data-f]');
  if (fb && WIN && chat) { const m = chat.messages.find(x => x.id === fb.closest('.msg').dataset.id); const f = m?.files?.[+fb.dataset.i]; if (f) { if (fb.dataset.f === 'open') WIN.open(f.path); else WIN.showInFolder(f.path); } return; }
  const btn = e.target.closest('.codebar button, .runout button'); if (!btn || !chat) return;
  const el = btn.closest('.msg'), m = chat.messages.find(x => x.id === el.dataset.id); if (!m) return;
  if (btn.closest('.runout')) { const r = btn.closest('.runout'); go('chatView'); send(btn.dataset.r === 'fix' ? `I ran ${r.dataset.name} and got this:\n\`\`\`\n${r.dataset.out}\n\`\`\`\nCan you fix it?` : `I ran ${r.dataset.name}. Here's what it printed:\n\`\`\`\n${r.dataset.out}\n\`\`\``); return; }
  const bar = btn.closest('.codebar'), b = codeBlocks(m.content)[+bar.dataset.i]; if (!b) return;
  const c = btn.dataset.c;
  if (c === 'copy') { await navigator.clipboard.writeText(b.code).catch(() => {}); toast('Copied'); }
  if (c === 'dl') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b.code], { type: 'text/plain' })); a.download = b.name; a.click(); }
  if (c === 'save') { const r = await WIN.saveFile(b.name, b.code); toast(r.ok ? '💾 Saved to her Workbench: ' + b.name : '⚠️ ' + r.error, 3500); }
  if (c === 'run') {
    const ext = b.name.split('.').pop().toLowerCase();
    if (!['html', 'htm'].includes(ext) && !confirm(`Run ${b.name} on this PC?\n\nOnly run code you're okay with. It runs in your HER\\Workbench folder.`)) return;
    btn.disabled = true; btn.textContent = '⏳ Running…';
    const sv = await WIN.saveFile(b.name, b.code); if (!sv.ok) { toast('⚠️ ' + sv.error); btn.disabled = false; return; }
    const r = await WIN.runFile(b.name);
    btn.disabled = false; btn.textContent = ext.startsWith('htm') ? '▶ Open' : '▶ Run';
    bar.nextElementSibling?.nextElementSibling?.classList?.contains('runout') && bar.nextElementSibling.nextElementSibling.remove();
    const out = (r.output || '').trim() || (r.ok ? '(it ran, and printed nothing)' : '');
    const box = document.createElement('div'); box.className = 'runout' + (r.ok ? '' : ' bad'); box.dataset.name = b.name; box.dataset.out = out.slice(0, 4000);
    box.innerHTML = `<b>${r.ok ? '✅ ' : '❌ '}${esc(r.summary)}</b>${out ? `<pre><code>${esc(out.slice(0, 6000))}</code></pre>` : ''}<div class="row">${r.ok ? '' : '<button class="small primary" data-r="fix">🛠 Ask her to fix it</button>'}${out ? '<button class="small" data-r="tell">💬 Send her the result</button>' : ''}</div>`;
    bar.nextElementSibling.after(box);
  }
});

/* ---------- rendering messages ---------- */
function md(src) {
  const blocks = []; let s = esc(src).replace(/```(\w*)\n?([\s\S]*?)(```|$)/g, (_, l, code) => { blocks.push(`<pre data-lang="${l}"><code>${code.replace(/\n$/, '')}</code></pre>`); return `\u0000${blocks.length - 1}\u0000`; });
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = []; let list = null;
  for (const line of s.split('\n')) {
    const ul = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/), h = line.match(/^#{1,4}\s+(.*)/);
    if (ul || ol) { const t = ul ? 'ul' : 'ol'; if (list !== t) { if (list) out.push(`</${list}>`); out.push(`<${t}>`); list = t; } out.push(`<li>${(ul || ol)[1]}</li>`); continue; }
    if (list) { out.push(`</${list}>`); list = null; }
    if (h) out.push(`<p><b>${h[1]}</b></p>`); else if (line.trim()) out.push(`<p>${line}</p>`); else out.push('');
  }
  if (list) out.push(`</${list}>`);
  return out.join('').replace(/<p>\u0000(\d+)\u0000<\/p>|\u0000(\d+)\u0000/g, (_, a, b) => blocks[a ?? b]);
}
function scrollDown() { const m = $('#messages'); if (m.scrollHeight - m.scrollTop - m.clientHeight < 240) m.scrollTop = m.scrollHeight; }

function addMsgEl(m, typing = false) {
  const el = document.createElement('div');
  el.className = 'msg ' + (m.role === 'user' ? 'user' : 'ai'); el.dataset.id = m.id;
  el.innerHTML = m.role === 'user' ? `<div class="body"><div class="content"></div></div>` : `<div class="av">${face(48)}</div><div class="body"><div class="content"></div><div class="acts"></div></div>`;
  $('#messages').querySelector('.empty')?.remove();
  $('#messages').appendChild(el);
  paint(el, m, typing);
  $('#messages').scrollTop = $('#messages').scrollHeight;
  return el;
}
function paint(el, m, typing) {
  const c = el.querySelector('.content');
  c.innerHTML = m.role === 'user' ? esc(m.content).replace(/\n/g, '<br>') : md(m.content);
  c.classList.toggle('typing', !!typing);
  const acts = el.querySelector('.acts'); if (!acts) return;
  if (typing) { acts.innerHTML = (m.acts || []).map(a => `<span class="tag did">${esc(a)}</span>`).join(''); return; }
  decorateCode(el, m);
  el.querySelector('.files')?.remove(); el.querySelector('.shot')?.remove();
  if (m.files?.length) {
    const box = document.createElement('div'); box.className = 'files card'; box.style.cssText = 'padding:8px 12px;margin:8px 0';
    box.innerHTML = m.files.map((f, i) => `<div class="item"><div class="text">${f.folder ? '📁' : '📄'} ${esc(f.path.replace(/[\\/]$/, '').split(/[\\/]/).pop())}<div class="sub">${esc(f.path)}</div></div>${WIN ? `<button class="small" data-f="open" data-i="${i}">Open</button><button class="small" data-f="show" data-i="${i}">Show</button>` : ''}</div>`).join('');
    el.querySelector('.acts').before(box);
  }
  if (shots.has(m.id)) { const im = document.createElement('img'); im.className = 'shot'; im.src = shots.get(m.id); im.style.cssText = 'max-width:100%;border-radius:12px;border:2px solid var(--line);margin:8px 0'; el.querySelector('.acts').before(im); }
  acts.innerHTML = `<button data-a="speak" title="Read aloud">🔊</button><button data-a="copy" title="Copy">📋</button><button data-a="good" title="Good answer">👍</button><button data-a="fix" title="Correct her">✏️</button>`
    + (m.dev && m.dev !== settings.deviceName ? `<span class="tag">from her ${esc(m.dev)} self</span>` : '')
    + (m.acts || []).map(a => `<span class="tag did">${esc(a)}</span>`).join('');
}
function renderChat() {
  const box = $('#messages'); box.innerHTML = '';
  if (!chat || !chat.messages.length) {
    const user = self('userName') || 'Zach';
    box.innerHTML = `<div class="empty"><div class="big">${face(210, true)}</div><h2>Yo ${esc(user)}!</h2><p>${self('name') ? '' : 'No name yet. '}What are we getting into?</p>
      <div class="chips"><button>What can you do?</button><button>How's this device doing?</button><button>Redesign your look however you want</button><button>Help me turn an idea into a project</button></div></div>`;
    box.querySelectorAll('.chips button').forEach(b => b.onclick = () => send(b.textContent));
    return;
  }
  for (const m of chat.messages) addMsgEl(m);
}
$('#messages').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b || !chat) return;
  const el = b.closest('.msg'), i = chat.messages.findIndex(m => m.id === el.dataset.id), m = chat.messages[i];
  const q = chat.messages.slice(0, i).reverse().find(x => x.role === 'user')?.content || '';
  if (b.dataset.a === 'speak') speak(m.content);
  if (b.dataset.a === 'copy') { await navigator.clipboard.writeText(m.content).catch(() => {}); toast('Copied'); }
  if (b.dataset.a === 'good') { addRec('lessons', { q, a: m.content }); renderTeach(); toast('👍 She\'ll answer like that next time'); }
  if (b.dataset.a === 'fix') {
    if (el.querySelector('.editor')) return;
    const ed = document.createElement('div'); ed.className = 'editor';
    ed.innerHTML = `<textarea>${esc(m.content)}</textarea><div class="row" style="margin-top:6px"><button class="primary small" data-e="save">Save correction</button><button class="small" data-e="cancel">Cancel</button></div>`;
    el.querySelector('.body').appendChild(ed);
    ed.onclick = ev => {
      const x = ev.target.dataset.e; if (!x) return;
      if (x === 'save') { const a = ed.querySelector('textarea').value.trim(); if (a) { m.content = a; touch(); addRec('lessons', { q, a }); paint(el, m); renderTeach(); toast('✏️ Got it. She learned that.'); } }
      ed.remove();
    };
  }
});
function renderChatList() {
  const list = live('chats').sort((a, b) => b.t - a.t);
  $('#chatList').innerHTML = (list.length ? '<div class="lbl">Chats</div>' : '') + list.map(c => `<div class="chat-item ${c.id === chat?.id ? 'on' : ''}" data-id="${c.id}"><span>${esc(c.title)}</span>${c.from !== settings.deviceName ? `<span class="dev">${esc(c.from)}</span>` : ''}<button class="x" title="Delete">✕</button></div>`).join('');
}
$('#chatList').onclick = e => {
  const it = e.target.closest('.chat-item'); if (!it) return;
  if (e.target.closest('.x')) { if (confirm('Delete this chat?')) { delRec('chats', it.dataset.id); if (chat?.id === it.dataset.id) newChat(); renderChatList(); } return; }
  openChat(it.dataset.id); closeDrawer();
};

/* ---------- composer ---------- */
const input = $('#input');
function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; }
input.addEventListener('input', autoGrow);
input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && deviceKind() !== 'phone') { e.preventDefault(); send(input.value); } });
$('#sendBtn').onclick = () => busy ? stop() : send(input.value);
$('#newChatBtn').onclick = () => { newChat(); closeDrawer(); };
$('#attachBtn').onclick = () => { $('#fileInput').dataset.fromChat = '1'; $('#fileInput').click(); };

/* =====================================================================
   Voice: her speaking (female voice) and you talking to her
   ===================================================================== */
const FEMALE = /female|woman|zira|aria|jenny|samantha|victoria|karen|moira|tessa|fiona|susan|hazel|libby|sonia|michelle|emma|ava|allison|serena|ana\b|natasha|clara|joanna|salli|kimberly|ivy|kendra|nicole|amy|olivia|google us english|sfg|tpf|iob|tpc|iog/i;
let voices = [];
function loadVoices() {
  voices = (speechSynthesis?.getVoices?.() || []).filter(v => /^en/i.test(v.lang));
  const sorted = [...voices].sort((a, b) => (FEMALE.test(b.name) - FEMALE.test(a.name)) || (/natural|online|neural/i.test(b.name) - /natural|online|neural/i.test(a.name)));
  if (!settings.voiceURI && sorted[0]) { settings.voiceURI = sorted[0].voiceURI; saveSettings(); }
  $('#voiceSel').innerHTML = sorted.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === settings.voiceURI ? 'selected' : ''}>${esc(v.name)}${FEMALE.test(v.name) ? ' ♀' : ''}</option>`).join('') || '<option>No voices on this device</option>';
}
function speak(text) {
  if (!window.speechSynthesis) return Promise.resolve();
  speechSynthesis.cancel();
  let done; const p = new Promise(r => done = r); let last = null;
  const clean = text.replace(/```[\s\S]*?```/g, ' (code) ').replace(/[*_`#>]/g, '').replace(/https?:\/\/\S+/g, 'link');
  for (const part of clean.match(/[^.!?\n]+[.!?]*/g) || []) {
    const u = new SpeechSynthesisUtterance(part.trim());
    const v = voices.find(v => v.voiceURI === settings.voiceURI); if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = settings.voiceRate; u.pitch = settings.voicePitch;
    last = u; speechSynthesis.speak(u);
  }
  if (!last) done(); else { last.onend = done; last.onerror = done; }
  // safety net in case the voice engine never reports it finished
  const t = setInterval(() => { if (!speechSynthesis.speaking && !speechSynthesis.pending) { clearInterval(t); done(); } }, 400);
  return p;
}
$('#speakToggle').onclick = () => { settings.autoSpeak = !settings.autoSpeak; saveSettings(); renderSpeakToggle(); if (!settings.autoSpeak) speechSynthesis?.cancel(); toast(settings.autoSpeak ? '🔊 She\'ll read replies aloud' : '🔈 Quiet mode'); };
function renderSpeakToggle() { $('#speakToggle').textContent = settings.autoSpeak ? '🔊' : '🔈'; $('#autoSpeak').checked = settings.autoSpeak; }

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let oneShot = null;
$('#micBtn').onclick = async () => {
  if (useWhisper()) {
    if (oneShot) { oneShot.stop(); oneShot = null; $('#micBtn').classList.remove('live'); return; }
    try {
      $('#micBtn').classList.add('live'); toast('🎤 Listening… (first time loads her ears)');
      loadWhisper(p => p.progress && toast(`Loading her ears… ${Math.round(p.progress)}%`)).catch(() => {});
      oneShot = new Listener({ onUtterance: async audio => { oneShot.stop(); oneShot = null; $('#micBtn').classList.remove('live'); const t = await transcribe(audio); if (t) send(t); else toast("Didn't catch that"); } });
      await oneShot.start(); oneShot.resume();
    } catch (e) { oneShot = null; $('#micBtn').classList.remove('live'); toast('Mic: ' + e.message, 4000); }
    return;
  }
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
  const base = input.value ? input.value + ' ' : '';
  rec.onresult = e => { let t = ''; for (const r of e.results) t += r[0].transcript; input.value = base + t; autoGrow(); if (e.results[e.results.length - 1].isFinal) { const v = input.value; rec.stop(); send(v); } };
  rec.onend = () => { rec = null; $('#micBtn').classList.remove('live'); };
  rec.onerror = e => toast('Mic: ' + e.error);
  rec.start(); $('#micBtn').classList.add('live'); speechSynthesis?.cancel();
};

/* ---------- conversation mode: listen, think, speak, repeat ---------- */
let voiceMode = false, talkL = null, talkMuted = false;
const useWhisper = () => !!WIN || !SR || !!CAP;
function talkState(state, text) {
  const t = $('#talk'); t.classList.remove('listening', 'thinking', 'speaking'); if (state) t.classList.add(state);
  $('#talkState').textContent = text;
}
async function startTalk() {
  if (voiceMode) return;
  voiceMode = true; talkMuted = false;
  const t = $('#talk'); t.classList.add('on'); t.classList.remove('muted');
  $('#talkFace').innerHTML = face(300, true); $('#talkTitle').textContent = self('name') || 'Conversation';
  $('#talkYou').textContent = ''; $('#talkHer').textContent = '';
  try {
    talkState('thinking', 'Waking up…');
    wake(chat?.mode || 'chat').catch(() => {});
    if (useWhisper()) {
      talkState('thinking', 'Loading her ears…');
      await loadWhisper(p => p.progress && talkState('thinking', `Loading her ears… ${Math.round(p.progress)}%`));
      talkL = new Listener({
        onLevel: lvl => $('#talkFace').style.setProperty('--lvl', Math.min(1, lvl * 12).toFixed(2)),
        onSpeechStart: () => talkState('listening', 'Listening…'),
        onUtterance: audio => { talkL.pause(); handleHeard(transcribe(audio)); },
      });
      await talkL.start();
    }
    listenAgain();
  } catch (e) { toast('Conversation mode: ' + e.message, 5000); endTalk(); }
}
function listenAgain() {
  if (!voiceMode) return;
  if (talkMuted) { talkState('', 'Paused. Tap 🎙️ to keep talking'); return; }
  talkState('listening', 'Listening…');
  if (useWhisper()) { talkL.resume(); return; }
  // Chrome on a phone: use its built-in speech recognition, one sentence at a time
  const r = new SR(); r.lang = 'en-US'; r.interimResults = true; r.continuous = false; talkL = r;
  let final = '';
  r.onresult = e => { let t = ''; for (const x of e.results) t += x[0].transcript; $('#talkYou').textContent = t; if (e.results[e.results.length - 1].isFinal) final = t; };
  r.onend = () => { if (!voiceMode || talkMuted) return; if (final.trim()) handleHeard(Promise.resolve(final)); else setTimeout(listenAgain, 150); };
  r.onerror = e => { if (e.error === 'not-allowed') { toast('Mic permission is off'); endTalk(); } };
  try { r.start(); } catch {}
}
async function handleHeard(textP) {
  talkState('thinking', 'Hmm…');
  let text = '';
  try { text = (await textP).trim(); } catch (e) { console.warn(e); }
  if (!voiceMode) return;
  if (!text) { listenAgain(); return; }
  if (/^(stop|end|goodbye|bye|that'?s all|end (the )?conversation)[.!]?$/i.test(text)) { await speak('Later!'); endTalk(); return; }
  $('#talkYou').textContent = '“' + text + '”'; $('#talkHer').textContent = '';
  go('chatView');
  const msg = await send(text);
  if (!voiceMode) return;
  const reply = (msg?.content || '').trim();
  $('#talkHer').textContent = reply.replace(/```[\s\S]*?```/g, '(code is in the chat)').replace(/[*_`#]/g, '');
  $('#talkFace').innerHTML = face(300, true);
  talkState('speaking', 'Talking…');
  await speak(reply);
  listenAgain();
}
function endTalk() {
  voiceMode = false; speechSynthesis?.cancel();
  try { talkL?.stop?.(); talkL?.abort?.(); } catch {}
  talkL = null; $('#talk').classList.remove('on', 'listening', 'thinking', 'speaking', 'muted');
}
$('#talkBtn').onclick = startTalk;
$('#talkChip').onclick = startTalk;
$('#talkEnd').onclick = endTalk;
$('#talkMute').onclick = () => {
  talkMuted = !talkMuted; $('#talk').classList.toggle('muted', talkMuted); $('#talkMute').textContent = talkMuted ? '🔇' : '🎙️';
  if (talkMuted) { if (useWhisper()) talkL?.pause(); else talkL?.abort?.(); talkState('', 'Paused. Tap 🎙️ to keep talking'); }
  else listenAgain();
};
document.addEventListener('keydown', e => { if (e.key === 'Escape' && voiceMode) endTalk(); });

/* =====================================================================
   Pages
   ===================================================================== */
function go(view) {
  $$('.view').forEach(v => v.classList.toggle('on', v.id === view));
  $$('.nav button').forEach(b => b.classList.toggle('on', b.dataset.go === view));
  if (view !== 'chatView') $('#headTitle').textContent = { selfView: 'Her', teachView: 'Teach', docsView: 'Documents', styleView: 'Style', brainView: 'Brain', syncView: 'Sync' }[view];
  else setTitle();
  closeDrawer();
}
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); });
$('#menuBtn').onclick = () => document.body.classList.add('drawer');
$('#scrim').onclick = closeDrawer;
function closeDrawer() { document.body.classList.remove('drawer'); }

/* ---------- Her (self) ---------- */
function renderSelf() {
  renderAvatars();
  const days = Math.max(1, Math.round((now() - self('born')) / 864e5));
  $('#selfSince').textContent = `You two met ${days === 1 ? 'today' : days + ' days ago'}. This self lives on your ${settings.deviceName}.`;
  $('#selfLookText').textContent = 'Right now: ' + friendly(describeLook(self('look'))) + '.';
  $('#nameAllowed').checked = !!self('nameAllowed');
  $('#nameInput').value = self('name');
  $('#personality').value = self('personality');
  $('#userName').value = self('userName');
  const look = normalizeLook(self('look'));
  const g = $('#lookGrid'); g.innerHTML = '';
  for (const [k, opts] of Object.entries(LOOK_OPTIONS)) g.insertAdjacentHTML('beforeend', `<div><label class="f">${k}</label><select data-look="${k}">${opts.map(o => `<option ${o === look[k] ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`);
  for (const k of ['skin', 'hairColor', 'eyeColor', 'topColor', 'accent']) {
    let v = SKIN_TONES[look[k]] || look[k]; if (!/^#[0-9a-f]{6}$/i.test(v)) v = '#888888';
    g.insertAdjacentHTML('beforeend', `<div class="c"><input type="color" data-look="${k}" value="${v}"><span>${k.replace('Color', ' color')}</span></div>`);
  }
  $('#tagInput').value = look.tag;
  const j = live('journal').slice().reverse();
  $('#journalList').innerHTML = j.length ? j.map(x => `<div class="item"><div class="text">${esc(x.text)}<div class="sub">${fmtDate(x.t)} · ${esc(x.from)}</div></div><button class="small ghost" data-del="journal:${x.id}">✕</button></div>`).join('') : '<p class="hint" style="margin:0">Nothing yet. She\'ll write here as she figures herself out.</p>';
  const n = live('notes').slice().reverse().slice(0, 20);
  $('#notesList').innerHTML = n.length ? n.map(x => `<div class="notebox">${esc(x.text)}<div class="sub hint" style="margin:0">from her ${esc(x.from)} self · ${fmtDate(x.t)}</div></div>`).join('') : '<p class="hint" style="margin:0">When her two selves leave each other notes, they show up here.</p>';
}
$('#lookGrid').addEventListener('input', e => { const k = e.target.dataset.look; if (!k) return; setSelf('look', normalizeLook({ ...self('look'), [k]: e.target.value })); renderAvatars(); $('#selfLookText').textContent = 'Right now: ' + friendly(describeLook(self('look'))) + '.'; });
$('#tagInput').oninput = e => { setSelf('look', { ...self('look'), tag: e.target.value }); renderAvatars(); };
$('#randomLook').onclick = () => {
  const r = a => a[Math.floor(Math.random() * a.length)], hex = () => '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  const l = {}; for (const [k, o] of Object.entries(LOOK_OPTIONS)) l[k] = r(o);
  Object.assign(l, { hairColor: hex(), eyeColor: hex(), topColor: hex(), accent: hex(), skin: r(Object.keys(SKIN_TONES)), tag: self('look').tag });
  setSelf('look', normalizeLook(l)); renderSelf();
};
$('#letHerDesign').onclick = () => { go('chatView'); send('Redesign your look however you want, and tell me why you picked it.'); };
$('#nameAllowed').onchange = e => { setSelf('nameAllowed', e.target.checked); if (e.target.checked) toast('She can pick her name now. Ask her!'); };
$('#saveName').onclick = () => { setSelf('name', $('#nameInput').value.trim()); renderSelf(); toast('Saved'); };
$('#savePersonality').onclick = () => { setSelf('personality', $('#personality').value.trim() || GAMING_BUDDY); toast('Personality saved'); };
$('#resetPersonality').onclick = () => { setSelf('personality', GAMING_BUDDY); renderSelf(); toast('Back to gaming buddy'); };
$('#saveUserName').onclick = () => { setSelf('userName', $('#userName').value.trim() || 'Zach'); toast('Saved'); renderChat(); };
$('#voiceSel').onchange = e => { settings.voiceURI = e.target.value; saveSettings(); speak('Hey! This is how I sound now.'); };
$('#voiceRate').oninput = e => { settings.voiceRate = +e.target.value; saveSettings(); };
$('#voicePitch').oninput = e => { settings.voicePitch = +e.target.value; saveSettings(); };
$('#voiceTest').onclick = () => speak(`Hey ${self('userName')}! Ready when you are.`);
$('#autoSpeak').onchange = e => { settings.autoSpeak = e.target.checked; saveSettings(); renderSpeakToggle(); };
document.addEventListener('click', e => { const d = e.target.closest('[data-del]'); if (!d) return; const [c, id] = d.dataset.del.split(':'); delRec(c, id); ({ journal: renderSelf, facts: renderTeach, lessons: renderTeach, docs: renderDocs })[c]?.(); });

/* ---------- Teach ---------- */
function renderTeach() {
  const f = live('facts').slice().reverse();
  $('#factList').innerHTML = f.length ? f.map(x => `<div class="item"><div class="text">${esc(x.text)}<div class="sub">${fmtDate(x.t)} · learned on ${esc(x.from)}</div></div><button class="small ghost" data-del="facts:${x.id}">✕</button></div>`).join('') : '<p class="hint" style="margin:8px 0 0">No facts yet.</p>';
  const l = live('lessons').slice().reverse();
  $('#lessonList').innerHTML = l.length ? l.map(x => `<div class="item"><div class="text"><b>Q:</b> ${esc(x.q)}<br><b>A:</b> ${esc(x.a.slice(0, 400))}<div class="sub">${esc(x.from)}</div></div><button class="small ghost" data-del="lessons:${x.id}">✕</button></div>`).join('') : '<p class="hint" style="margin:0">No corrections yet.</p>';
}
$('#addFact').onclick = () => { const t = $('#factInput').value.trim(); if (!t) return; addRec('facts', { text: t }); $('#factInput').value = ''; renderTeach(); };
$('#factInput').onkeydown = e => { if (e.key === 'Enter') $('#addFact').click(); };

/* ---------- Docs ---------- */
function chunk(text, size = 700) {
  const out = []; const paras = text.replace(/\r/g, '').split(/\n\s*\n/); let cur = '';
  for (const p of paras) { if ((cur + '\n\n' + p).length > size && cur) { out.push(cur.trim()); cur = ''; } cur += (cur ? '\n\n' : '') + p; while (cur.length > size * 1.6) { out.push(cur.slice(0, size)); cur = cur.slice(size); } }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
async function readFile(f) {
  if (/\.pdf$/i.test(f.name)) {
    const pdfjs = await import('./lib/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.mjs', import.meta.url).href;
    const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise; const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) { const c = await (await pdf.getPage(i)).getTextContent(); pages.push(c.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('')); }
    return pages.join('\n\n');
  }
  if (f.size > 3e6) throw new Error('too big (over 3 MB)');
  return await f.text();
}
async function addFiles(files, fromChat) {
  for (const f of files) {
    try {
      toast('Reading ' + f.name + '…');
      const text = (await readFile(f)).trim(); if (!text) throw new Error('no text found in it');
      addRec('docs', { name: f.name, size: text.length, chunks: chunk(text) });
      toast('📄 She has ' + f.name);
      if (fromChat) send(`I gave you a file: ${f.name}. Take a look and tell me what it is in a sentence or two.`);
    } catch (e) { toast(`Couldn't read ${f.name}: ${e.message}`, 4000); }
  }
  renderDocs();
}
function renderDocs() {
  const d = live('docs').slice().reverse();
  $('#docList').innerHTML = d.length ? d.map(x => `<div class="item"><div class="text">📄 ${esc(x.name)}<div class="sub">${Math.round(x.size / 1000)}k characters · added on ${esc(x.from)} · ${fmtDate(x.t)}</div></div><button class="small ghost" data-del="docs:${x.id}">✕</button></div>`).join('') : '<p class="hint" style="margin:0">No documents yet.</p>';
}
const drop = $('#drop');
drop.onclick = () => { $('#fileInput').dataset.fromChat = ''; $('#fileInput').click(); };
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); };
$('#fileInput').onchange = e => { addFiles([...e.target.files], !!e.target.dataset.fromChat); e.target.value = ''; };

/* ---------- Style ---------- */
function renderStyle() {
  const t = themeVals();
  $('#swatches').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button class="sw" data-preset="${k}" style="${(self('theme')?.preset || 'graffiti') === k ? 'border-color:var(--accent)' : ''}"><div class="bar"><i style="background:${p.bg}"></i><i style="background:${p.spray1}"></i><i style="background:${p.spray2}"></i><i style="background:${p.spray3}"></i></div><span style="font-family:${FONTS[p.font]}">${p.label}</span></button>`).join('');
  $('#colorPickers').innerHTML = Object.entries(COLOR_KEYS).map(([k, label]) => { let v = t[k]; if (!/^#[0-9a-f]{6}$/i.test(v)) { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = v; v = c.fillStyle; } return `<label><input type="color" data-color="${k}" value="${v}">${label}</label>`; }).join('');
  $('#fontSel').innerHTML = Object.entries(FONTS).map(([k, f]) => `<option value="${k}" ${t.font === k ? 'selected' : ''} style="font-family:${f}">${{ marker: 'Marker', drip: 'Drippy paint', spray: 'Spray stencil', wild: 'Wild style', clean: 'Clean' }[k]}</option>`).join('');
}
$('#swatches').onclick = e => { const b = e.target.closest('[data-preset]'); if (b) changeTheme({ preset: b.dataset.preset }); };
$('#colorPickers').addEventListener('input', e => { const k = e.target.dataset.color; if (k) { const cur = { ...(self('theme') || {}), [k]: e.target.value }; setSelf('theme', cur); applyTheme(); renderAvatars(); } });
$('#fontSel').onchange = e => changeTheme({ font: e.target.value });
$('#resetStyle').onclick = () => { setSelf('theme', { preset: 'graffiti' }); applyTheme(); renderStyle(); renderAvatars(); };
$('#letHerStyle').onclick = () => { go('chatView'); send('Restyle the app however you want. Make it feel like you, and tell me what you went for.'); };

/* ---------- Brain ---------- */
async function renderBrain() {
  const g = await getGpuInfo(); f16 = g.ok ? !!g.f16 : true;
  $('#devCard').innerHTML = `<div class="row"><b class="grow">This device: ${esc(settings.deviceName)} (${deviceKind()})</b><span class="pill ${g.ok ? '' : 'off'}">${g.ok ? 'can run her' : 'can\'t run her here'}</span></div><div class="hint" style="margin:6px 0 0">Graphics: ${esc(g.name)}${nativeSys ? ` · RAM: ${nativeSys.totalRAM} GB · ${esc(nativeSys.cpu || '')}` : navigator.deviceMemory ? ` · RAM: ${navigator.deviceMemory}+ GB` : ''}${navigator.hardwareConcurrency ? ` · ${navigator.hardwareConcurrency} CPU threads` : ''}</div>${g.ok ? '' : '<p class="hint" style="margin:8px 0 0">Open this in an up-to-date Chrome. On Android, Chrome 121 or newer.</p>'}`;
  if (usePhoneBrain()) $('#devCard').insertAdjacentHTML('beforeend', '<p class="hint" style="margin:8px 0 0">On this phone she uses her <b>phone brain</b> (Qwen2.5 1.5B) through Google\'s on-device AI engine. It runs on the phone\'s processor, because phone graphics chips can\'t run the brains below yet. One-time download: about 1.6 GB.</p>');
  const pick = autoPick();
  let vram = {}; try { if (!MOCK) { const W = await lib(); for (const m of MODELS) vram[m.key] = W.prebuiltAppConfig.model_list.find(x => x.model_id === modelId(m))?.vram_required_MB; } } catch {}
  $('#modelList').innerHTML = [`<label class="model ${settings.model === 'auto' ? 'on' : ''}"><input type="radio" name="mdl" value="auto" ${settings.model === 'auto' ? 'checked' : ''}><div class="grow"><b>Let her decide</b><div class="hint" style="margin:0">She picks the best brain for whatever device she's on. Here: ${MODELS.find(m => m.key === pick).label}.</div></div></label>`,
    ...MODELS.map(m => `<label class="model ${settings.model === m.key ? 'on' : ''}"><input type="radio" name="mdl" value="${m.key}" ${settings.model === m.key ? 'checked' : ''}><div class="grow"><b>${m.label}</b> <span class="hint">${m.base}</span><div class="hint" style="margin:0">${m.note}${vram[m.key] ? ` Needs about ${(vram[m.key] / 1024).toFixed(1)} GB of memory.` : ''}</div></div></label>`)].join('');
  $('#temp').value = settings.temperature; $('#tempVal').textContent = settings.temperature;
  $('#autoWake').checked = settings.autoWake; $('#allowWeb').checked = settings.allowWeb; $('#autoCoder').checked = settings.autoCoder; $('#safeGPU').checked = !!settings.safeGPU;
  renderCached();
}
async function renderCached() {
  if (MOCK) { $('#cachedList').textContent = 'Test mode'; return; }
  try {
    const W = await lib(); const have = [];
    for (const m of [...MODELS, ...CODERS]) if (await W.hasModelInCache(modelId(m))) have.push(m.label);
    $('#cachedList').textContent = have.length ? 'On this device: ' + have.join(', ') : 'None downloaded yet.';
  } catch { $('#cachedList').textContent = '—'; }
}
$('#modelList').onchange = e => { settings.model = e.target.value; saveSettings(); renderBrain(); if (engine) wake().catch(() => {}); };
$('#loadBtn').onclick = () => wake().catch(e => toast(e.message, 5000));
$('#temp').oninput = e => { settings.temperature = +e.target.value; $('#tempVal').textContent = e.target.value; saveSettings(); };
$('#autoWake').onchange = e => { settings.autoWake = e.target.checked; saveSettings(); };
$('#allowWeb').onchange = e => { settings.allowWeb = e.target.checked; saveSettings(); };
$('#autoCoder').onchange = e => { settings.autoCoder = e.target.checked; saveSettings(); };
$('#safeGPU').onchange = async e => { settings.safeGPU = e.target.checked; saveSettings(); try { await engine?.unload?.(); } catch {} engine = null; loadedModel = null; setBrainStatus('', 'Asleep'); toast(settings.safeGPU ? 'Safe graphics mode on. Tap Wake her up.' : 'Safe graphics mode off. Tap Wake her up.'); };
$('#modeChip').onclick = () => { if (!chat) return; chat.mode = chat.mode === 'code' ? 'chat' : 'code'; touch(); renderModeChip(); toast(chat.mode === 'code' ? '💻 This chat uses her coding brain' : '💬 This chat uses her everyday brain'); };
$('#clearCache').onclick = async () => {
  if (!confirm('Delete her downloaded brains from this device? Her memories stay. She\'ll need to download a brain again.')) return;
  const W = await lib(); for (const m of [...MODELS, ...CODERS]) { try { await W.deleteModelAllInfoInCache(modelId(m)); } catch {} }
  engine = null; loadedModel = null; setBrainStatus('', 'Not loaded'); renderCached(); toast('Deleted');
};

/* =====================================================================
   Sync: her two selves compare notes through Google Drive
   ===================================================================== */
const SYNC_FILE = 'her-memory.json';
// Her's Google sign-in IDs (public identifiers, not secrets). The Windows one also needs its secret pasted once.
const GOOGLE_IDS = { web: '60096079636-gc1fto7ct979p1lq2qsc2tpi5ucv2hju.apps.googleusercontent.com', desktop: '60096079636-i2jan3f4v6vdj6s1n7vqjgatr5985jto.apps.googleusercontent.com' };
const clientIdFor = () => settings.clientId || (WIN ? GOOGLE_IDS.desktop : GOOGLE_IDS.web);
let token = null, tokenExp = 0, gisReady = null, syncing = false;
function loadGis() {
  return gisReady ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = res; s.onerror = () => { gisReady = null; rej(new Error('could not reach Google')); }; document.head.appendChild(s); });
}
async function getToken(interactive) {
  if (token && now() < tokenExp - 60e3) return token;
  try { const t = JSON.parse(sessionStorage.getItem('her-drive-token') || 'null'); if (t && now() < t.exp - 60e3) { token = t.token; tokenExp = t.exp; return token; } } catch {}
  if (CAP) {
    const r = await CAP.Plugins.HerNative.driveToken({ interactive }).catch(e => { if (interactive) throw e; return null; });
    if (!r?.token) return null;
    token = r.token; tokenExp = now() + 50 * 60e3; settings.driveLinked = true; saveSettings(); return token;
  }
  if (WIN) {
    if (!settings.clientSecret) { if (interactive) throw new Error('Paste the Windows client secret under "Google sign-in setup" first.'); return null; }
    const r = await WIN.driveToken({ interactive, clientId: clientIdFor(), clientSecret: settings.clientSecret || '' }).catch(e => { if (interactive) throw e; return null; });
    if (!r) return null;
    token = r.token; tokenExp = now() + r.expiresIn * 1000; settings.driveLinked = true; saveSettings(); return token;
  }
  if (!interactive) return null;

  await loadGis();
  return new Promise((res, rej) => {
    const c = google.accounts.oauth2.initTokenClient({
      client_id: clientIdFor(), scope: 'https://www.googleapis.com/auth/drive.appdata',
      callback: r => { if (r.error) return rej(new Error(r.error)); token = r.access_token; tokenExp = now() + r.expires_in * 1000; try { sessionStorage.setItem('her-drive-token', JSON.stringify({ token, exp: tokenExp })); } catch {} settings.driveLinked = true; saveSettings(); res(token); },
      error_callback: e => rej(new Error(e.type === 'popup_closed' ? 'sign-in window was closed' : e.message || e.type)),
    });
    c.requestAccessToken({ prompt: settings.driveLinked ? '' : 'consent' });
  });
}
async function drive(path, opts = {}) {
  const r = await fetch('https://www.googleapis.com' + path, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (r.status === 401) { token = null; sessionStorage.removeItem('her-drive-token'); throw new Error('Google sign-in expired. Tap Connect again.'); }
  if (!r.ok) throw new Error('Drive said ' + r.status + ': ' + (await r.text()).slice(0, 160));
  return r;
}

function mergeData(remote) {
  const stats = { facts: 0, chats: 0, notes: 0, journal: 0, docs: 0, lessons: 0, self: 0 };
  for (const c of COLLECTIONS) {
    const map = new Map(data[c].map(r => [r.id, r]));
    for (const r of remote[c] || []) {
      const mine = map.get(r.id);
      if (!mine || r.t > mine.t) { if (!r.del && r.from !== settings.deviceName) stats[c]++; map.set(r.id, r); }
    }
    const cutoff = now() - 60 * 864e5;
    data[c] = [...map.values()].filter(r => !(r.del && r.t < cutoff));
  }
  for (const [k, v] of Object.entries(remote.self || {})) {
    if (!data.self[k] || (v && v.t > data.self[k].t)) { data.self[k] = v; stats.self++; }
  }
  if (remote.self?.born && remote.self.born.v < data.self.born.v) data.self.born = { v: remote.self.born.v, t: data.self.born.t };
  return stats;
}
async function syncNow(interactive = false) {
  if (syncing) return;
  if (settings.wifiOnly && onCellular()) { if (interactive) toast('Wi‑Fi only is on, and you\'re on mobile data. Skipping.'); setSyncState('', 'waiting for Wi‑Fi'); return; }
  if (!navigator.onLine) { setSyncState('', 'offline'); return; }
  syncing = true; setSyncState('busy', 'comparing notes…');
  try {
    if (!(await getToken(interactive))) { setSyncState('', settings.driveLinked ? 'tap to reconnect' : 'not set up'); return; }
    const list = await (await drive(`/drive/v3/files?spaces=appDataFolder&fields=files(id,modifiedTime)&q=${encodeURIComponent(`name='${SYNC_FILE}'`)}`)).json();
    let fileId = list.files?.[0]?.id, stats = null;
    if (fileId) { const remote = await (await drive(`/drive/v3/files/${fileId}?alt=media`)).json(); stats = mergeData(remote); }
    await DB.set('data', data);
    const body = JSON.stringify({ v: 1, savedBy: settings.deviceName, savedAt: now(), ...data });
    if (fileId) await drive(`/upload/drive/v3/files/${fileId}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    else {
      const fd = new FormData();
      fd.append('metadata', new Blob([JSON.stringify({ name: SYNC_FILE, parents: ['appDataFolder'] })], { type: 'application/json' }));
      fd.append('file', new Blob([body], { type: 'application/json' }));
      await drive('/upload/drive/v3/files?uploadType=multipart', { method: 'POST', body: fd });
    }
    settings.lastSync = now(); saveSettings();
    if (settings.autoSync && !syncNow.timer) syncNow.timer = setInterval(() => syncNow(false), 10 * 60e3);
    setSyncState('ok', 'synced ' + fmtDate(settings.lastSync));
    if (stats) {
      const bits = [stats.facts && `${stats.facts} new memor${stats.facts > 1 ? 'ies' : 'y'}`, stats.chats && `${stats.chats} chat${stats.chats > 1 ? 's' : ''}`, stats.notes && `${stats.notes} note${stats.notes > 1 ? 's' : ''}`, stats.journal && 'journal entries', stats.docs && `${stats.docs} doc${stats.docs > 1 ? 's' : ''}`, stats.self && 'style or look changes'].filter(Boolean);
      if (bits.length) toast('🔄 Compared notes with her other self: ' + bits.join(', '), 4500);
      else if (interactive) toast('🔄 All caught up');
      applyTheme(); renderAll();
    } else if (interactive) toast('🔄 Saved. Her other self will pick this up.');
  } catch (e) { setSyncState('bad', 'sync problem'); if (interactive) toast(e.message, 5000); console.warn(e); }
  finally { syncing = false; }
}
function maybeAutoSync() { if (settings.autoSync && now() - settings.lastSync > 3 * 60e3) syncNow(false); }
function setSyncState(state, text) {
  $('#driveDot').className = 'dot ' + state; $('#syncChipText').textContent = text;
  $('#driveText').textContent = token ? 'Google Drive connected' : (settings.driveLinked ? 'Google Drive linked (tap Connect to sign in again)' : 'Google Drive not connected');
  $('#driveBtn').textContent = token ? 'Connected ✓' : 'Connect Google Drive';
  $('#lastSync').textContent = settings.lastSync ? 'Last compared ' + fmtDate(settings.lastSync) : '';
}
function renderSync() {
  $('#devName').value = settings.deviceName; $('#wifiOnly').checked = settings.wifiOnly; $('#autoSync').checked = settings.autoSync;
  $('#clientId').value = settings.clientId; if ($('#clientSecret')) $('#clientSecret').value = settings.clientSecret || ''; if ($('#originText')) $('#originText').textContent = location.origin;
  setSyncState($('#driveDot').className.replace('dot', '').trim(), $('#syncChipText').textContent);
}
$('#driveBtn').onclick = () => syncNow(true);
$('#syncNow').onclick = () => syncNow(true);
$('#wifiOnly').onchange = e => { settings.wifiOnly = e.target.checked; saveSettings(); };
$('#autoSync').onchange = e => { settings.autoSync = e.target.checked; saveSettings(); };
$('#saveClientId').onclick = () => { settings.clientId = $('#clientId').value.trim(); if ($('#clientSecret')) settings.clientSecret = $('#clientSecret').value.trim(); saveSettings(); toast('Saved. Now tap Connect Google Drive.'); };
if (!WIN) $('#clientId').closest('details').style.display = 'none';   // phone and web need no setup
if (WIN) {
  $('#clientId').insertAdjacentHTML('afterend', '<input type="password" id="clientSecret" class="grow" placeholder="client secret (starts with GOCSPX-)">');
  $('#clientId').closest('details').open = true;
  $('#originText').closest('p').innerHTML = 'One time only: paste the <b>client secret</b> of the "Her Windows app" sign-in ID (from Google Cloud, it starts with GOCSPX-) and tap Save. Leave the ID box empty, Her already knows it.';
  $('#brainView .page').insertAdjacentHTML('beforeend', '<h2>Windows</h2><div class="card"><label class="switch"><input type="checkbox" id="startWin"> Start her when Windows starts (quietly, in the tray)</label><label class="switch"><input type="checkbox" id="stayTray"> Keep her running in the tray when the window is closed</label><div class="row" style="margin-top:6px"><button id="workBtn">📂 Open her Workbench folder</button><button id="restartBtn">↻ Restart her</button><button id="quitBtn">⏻ Quit her completely</button></div></div>');
  setTimeout(() => { $('#quitBtn').onclick = () => WIN.quit(); $('#workBtn').onclick = () => WIN.openWorkbench(); $('#restartBtn').onclick = () => WIN.restart(); });
  WIN.prefs().then(p => { $('#startWin').checked = !!p.startWithWindows; $('#stayTray').checked = p.stayInTray !== false; });
  $('#startWin').onchange = e => WIN.prefs({ startWithWindows: e.target.checked });
  $('#stayTray').onchange = e => WIN.prefs({ stayInTray: e.target.checked });
}
$('#saveDevName').onclick = () => { settings.deviceName = $('#devName').value.trim() || settings.deviceName; saveSettings(); renderAvatars(); renderSelf(); toast('Saved'); };
$('#exportBtn').onclick = () => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ v: 1, ...data }, null, 1)], { type: 'application/json' }));
  a.download = `her-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$('#importBtn').onclick = () => $('#importInput').click();
$('#importInput').onchange = async e => { try { const r = JSON.parse(await e.target.files[0].text()); const s = mergeData(r); save(); applyTheme(); renderAll(); toast('Backup loaded'); } catch (err) { toast('That file didn\'t work: ' + err.message); } e.target.value = ''; };

/* =====================================================================
   Start
   ===================================================================== */
function renderAll() { renderAvatars(); renderChatList(); renderSelf(); renderTeach(); renderDocs(); renderStyle(); renderSync(); renderSpeakToggle(); if (chat) { chat = data.chats.find(c => c.id === chat.id && !c.del) || null; } renderChat(); setTitle(); }
(async () => {
  try { await loadAll(); if (NATIVE) nativeSys = await NATIVE.sys().catch(() => null); }
  catch (e) { document.body.innerHTML = `<p style="padding:20px">She couldn't open her storage on this device: ${esc(e.message)}</p>`; return; }
  applyTheme();
  if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
  chat = data.chats.find(c => c.id === settings.currentChat && !c.del) || null;
  for (const g of GUIDES) if (!data.docs.some(d => d.id === g.id)) data.docs.push({ id: g.id, t: 1, from: 'starter pack', name: g.name, size: g.text.length, chunks: chunk(g.text) });
  save();
  renderAll(); renderBrain();
  $('#voiceRate').value = settings.voiceRate; $('#voicePitch').value = settings.voicePitch;
  $('#footNote').textContent = `Her ${settings.deviceName} self · runs on this device · private`;
  setBrainStatus('', 'Asleep');
  if (settings.autoWake) {
    const W = MOCK ? null : await lib().catch(() => null);
    const cached = MOCK || (usePhoneBrain() ? (await CAP.Plugins.HerBrain.status().catch(() => ({}))).downloaded : (W && await W.hasModelInCache(modelId(chosenModel())).catch(() => false)));
    if (cached) wake().catch(() => {}); else setBrainStatus('', 'Needs her brain: open Brain and tap Wake her up');
  }
  if (settings.autoSync && settings.driveLinked) syncNow(false);
  else setSyncState('', settings.driveLinked ? 'tap to reconnect' : 'not set up');
  if ('serviceWorker' in navigator && !MOCK && !NATIVE && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (deviceKind() !== 'phone') input.focus();
})();
