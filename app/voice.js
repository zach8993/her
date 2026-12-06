// Her ears: records you while you talk and turns it into text.
// On the Windows app this runs fully on the device (Whisper). In Chrome on a phone it can use Chrome's speech service.

let sttPipe = null, sttLoading = null;
export async function loadWhisper(onProgress) {
  if (sttPipe) return sttPipe;
  if (sttLoading) return sttLoading;
  sttLoading = (async () => {
    const T = await import('./lib/stt.js');
    T.env.allowLocalModels = false;
    // The Windows app ships the speech engine files; elsewhere they come from a public CDN the first time.
    T.env.backends.onnx.wasm.wasmPaths = window.herNative?.platform === 'windows' ? new URL('./lib/ort/', import.meta.url).href : 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';
    const model = 'onnx-community/whisper-base';
    const progress_callback = p => { if (p.status === 'progress' && onProgress) onProgress(p); };
    try {
      if (!navigator.gpu) throw new Error('no webgpu');
      sttPipe = await T.pipeline('automatic-speech-recognition', model, { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback });
    } catch {
      sttPipe = await T.pipeline('automatic-speech-recognition', model, { device: 'wasm', dtype: 'q8', progress_callback });
    }
    return sttPipe;
  })();
  try { return await sttLoading; } finally { sttLoading = null; }
}

export async function transcribe(audio) {
  const p = await loadWhisper();
  const r = await p(audio, { language: 'english', task: 'transcribe' });
  const t = (r.text || '').trim();
  // Whisper sometimes "hears" these in silence
  if (/^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|\.+)$/i.test(t)) return '';
  return t;
}

// Records from the mic and hands back one chunk of audio each time you finish a sentence.
export class Listener {
  constructor({ onSpeechStart, onUtterance, onLevel } = {}) {
    Object.assign(this, { onSpeechStart, onUtterance, onLevel });
    this.paused = true; this.frames = []; this.speaking = false; this.silentMs = 0; this.loudFrames = 0; this.noise = 0.004;
  }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.ctx = new AudioContext({ sampleRate: 16000 });
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(1024, 1, 1);
    const frameMs = 1024 / this.ctx.sampleRate * 1000;
    this.node.onaudioprocess = e => {
      const x = e.inputBuffer.getChannelData(0);
      let sum = 0; for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
      const rms = Math.sqrt(sum / x.length);
      this.onLevel?.(rms);
      if (this.paused) { this.noise = this.noise * 0.95 + rms * 0.05; return; }
      const thresh = Math.max(0.012, this.noise * 3);
      if (!this.speaking) {
        this.pre = (this.pre || []).concat([new Float32Array(x)]).slice(-6);   // keep a little audio from just before you started
        if (rms > thresh) { if (++this.loudFrames >= 3) { this.speaking = true; this.frames = [...this.pre]; this.silentMs = 0; this.onSpeechStart?.(); } }
        else { this.loudFrames = 0; this.noise = this.noise * 0.98 + rms * 0.02; }
        return;
      }
      this.frames.push(new Float32Array(x));
      this.silentMs = rms < thresh * 0.8 ? this.silentMs + frameMs : 0;
      const total = this.frames.length * frameMs;
      if (this.silentMs > 950 || total > 28000) {
        const len = this.frames.reduce((n, f) => n + f.length, 0), out = new Float32Array(len);
        let o = 0; for (const f of this.frames) { out.set(f, o); o += f.length; }
        this.frames = []; this.speaking = false; this.loudFrames = 0; this.pre = [];
        if (total - this.silentMs > 350) this.onUtterance?.(out);
      }
    };
    src.connect(this.node); this.node.connect(this.ctx.destination);
  }
  pause() { this.paused = true; this.speaking = false; this.frames = []; }
  resume() { this.paused = false; this.loudFrames = 0; }
  stop() {
    this.paused = true;
    try { this.node?.disconnect(); this.ctx?.close(); } catch {}
    this.stream?.getTracks().forEach(t => t.stop());
  }
}
