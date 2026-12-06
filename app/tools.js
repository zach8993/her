// Things she can do besides talking: exact math, web lookups, and checking the device she's on.

/* ---------- math ---------- */
const FUNCS = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  sin: x => Math.sin(x), cos: x => Math.cos(x), tan: x => Math.tan(x),
  asin: Math.asin, acos: Math.acos, atan: Math.atan, ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp,
};
const CONSTS = { pi: Math.PI, e: Math.E };

export function calc(input) {
  let s = String(input).toLowerCase()
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\bx\b/g, '*')
    .replace(/,(?=\d{3}\b)/g, '').replace(/(\d+(?:\.\d+)?)\s*% of\s*/g, '($1/100)*')
    .replace(/\s+/g, '');
  let i = 0;
  const peek = () => s[i];
  const eat = ch => { if (s[i] === ch) { i++; return true; } return false; };
  function expr() { let v = term(); for (;;) { if (eat('+')) v += term(); else if (eat('-')) v -= term(); else return v; } }
  function term() {
    let v = power();
    for (;;) {
      if (eat('*')) v *= power(); else if (eat('/')) v /= power();
      else if (peek() === '%' && !/[\d(]/.test(s[i + 1] ?? '')) { i++; v /= 100; }
      else if (eat('%')) v %= power();
      else if (peek() === '(' || /[a-z]/.test(peek() ?? '')) v *= power(); // implicit multiply: 2pi, 3(4)
      else return v;
    }
  }
  function power() { const b = unary(); if (eat('^') || (s.slice(i, i + 2) === '**' && (i += 2))) return Math.pow(b, power()); return b; }
  function unary() { if (eat('-')) return -unary(); if (eat('+')) return unary(); return postfix(atom()); }
  function postfix(v) { while (eat('!')) { if (v < 0 || v > 170 || v % 1) throw new Error('bad factorial'); let r = 1; for (let k = 2; k <= v; k++) r *= k; v = r; } return v; }
  function atom() {
    if (eat('(')) { const v = expr(); if (!eat(')')) throw new Error('missing )'); return v; }
    const num = s.slice(i).match(/^\d*\.?\d+(e[+-]?\d+)?/);
    if (num) { i += num[0].length; return parseFloat(num[0]); }
    const name = s.slice(i).match(/^[a-z]+\d?/);
    if (name) {
      i += name[0].length;
      if (name[0] in CONSTS) return CONSTS[name[0]];
      if (name[0] in FUNCS) { const a = atom(); return FUNCS[name[0]](a); }
      throw new Error('unknown word: ' + name[0]);
    }
    throw new Error('could not read the math at "' + s.slice(i, i + 8) + '"');
  }
  const v = expr();
  if (i < s.length) throw new Error('could not read the math at "' + s.slice(i, i + 8) + '"');
  if (!Number.isFinite(v)) throw new Error('the answer is not a finite number');
  return Number.isInteger(v) ? v : parseFloat(v.toPrecision(12));
}

// Is the whole message just a sum? ("what's 12*7", "15% of 80")
export function looksLikeMath(text) {
  const t = text.toLowerCase().replace(/^(what('|i)?s|what is|calculate|calc|how much is|solve)\s+/, '').replace(/[?=]\s*$/, '').trim();
  if (!/\d/.test(t) || !/[-+*/^×÷%!]|sqrt|of/.test(t)) return null;
  if (!/^[\d\s.,+\-*/^()%×÷!a-z]+$/.test(t) || /[a-z]{5,}/.test(t.replace(/sqrt|of/g, ''))) return null;
  try { return { expr: t, value: calc(t) }; } catch { return null; }
}

/* ---------- web lookups ---------- */
async function getJSON(url, ms = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}

export async function webSearch(query) {
  if (!navigator.onLine) return 'No internet connection right now, so I could not look that up.';
  const out = [];
  try {
    const ddg = await getJSON('https://api.duckduckgo.com/?format=json&no_html=1&skip_disambig=1&t=her-app&q=' + encodeURIComponent(query), 6000);
    if (ddg.Answer) out.push('Quick answer: ' + ddg.Answer);
    if (ddg.AbstractText) out.push(`${ddg.Heading}: ${ddg.AbstractText} (${ddg.AbstractURL})`);
  } catch { /* not always reachable from a browser; Wikipedia below */ }
  try {
    const base = 'https://en.wikipedia.org/w/api.php?format=json&origin=*';
    const s = await getJSON(`${base}&action=query&list=search&srlimit=3&srsearch=${encodeURIComponent(query)}`);
    const ids = (s.query?.search || []).map(r => r.pageid);
    if (ids.length) {
      const e = await getJSON(`${base}&action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exchars=900&pageids=${ids.join('|')}`);
      for (const id of ids) { const pg = e.query?.pages?.[id]; if (pg?.extract) out.push(`${pg.title}: ${pg.extract} (${pg.fullurl})`); }
    }
  } catch (err) { if (!out.length) return 'The lookup failed (' + err.message + ').'; }
  return out.length ? out.join('\n\n') : 'Nothing useful came up for that search.';
}

/* ---------- the device she's running on ---------- */
export function deviceKind() {
  const ua = navigator.userAgent;
  const mobile = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(ua);
  return mobile ? 'phone' : 'computer';
}

let gpuInfo = null;
export async function getGpuInfo() {
  if (gpuInfo) return gpuInfo;
  if (!navigator.gpu) return (gpuInfo = { ok: false, name: 'none (WebGPU not available)' });
  try {
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) return (gpuInfo = { ok: false, name: 'no graphics adapter found' });
    const info = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {});
    const name = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unknown graphics chip';
    return (gpuInfo = { ok: true, name, f16: a.features.has('shader-f16'), maxBuffer: a.limits.maxBufferSize });
  } catch (e) { return (gpuInfo = { ok: false, name: 'error: ' + e.message }); }
}

const gb = b => (b / 1024 ** 3).toFixed(1) + ' GB';
export async function deviceReport(extra = {}) {
  const lines = [];
  lines.push('Device type: ' + deviceKind());
  const plat = navigator.userAgentData?.platform || navigator.platform; if (plat) lines.push('System: ' + plat);
  if (navigator.hardwareConcurrency) lines.push('CPU threads: ' + navigator.hardwareConcurrency);
  if (navigator.deviceMemory) lines.push('RAM: at least ' + navigator.deviceMemory + ' GB (browsers cap this number at 8)');
  const g = await getGpuInfo(); lines.push('Graphics: ' + g.name);
  try {
    const est = await navigator.storage.estimate();
    lines.push(`Storage she can use: ${gb(est.usage || 0)} used of ${gb(est.quota || 0)} available to her`);
    const persisted = await navigator.storage.persisted?.(); lines.push('Storage protected from cleanup: ' + (persisted ? 'yes' : 'no'));
  } catch {}
  try {
    if (navigator.getBattery) { const b = await navigator.getBattery(); lines.push(`Battery: ${Math.round(b.level * 100)}%${b.charging ? ', charging' : ''}`); }
  } catch {}
  const c = navigator.connection;
  lines.push('Online: ' + (navigator.onLine ? 'yes' : 'no') + (c?.type ? ` (${c.type})` : '') + (c?.effectiveType ? `, ${c.effectiveType} speed` : ''));
  if (performance.memory) lines.push('This tab is using: ' + gb(performance.memory.usedJSHeapSize));
  for (const [k, v] of Object.entries(extra)) lines.push(`${k}: ${v}`);
  return lines.join('\n');
}

export function onCellular() {
  const c = navigator.connection;
  if (!c || !c.type) return false;          // desktops don't report it; treat as Wi-Fi/wired
  return c.type === 'cellular';
}
