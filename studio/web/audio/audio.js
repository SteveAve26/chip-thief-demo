// studio/web/audio/audio.js - audio manager on the Web Audio API: four buses (master, music, sfx,
// ambience) with their own volumes, sample playback, small synth voices, and the mobile rules:
// nothing sounds before a user gesture, and audio suspends while the tab is hidden.

const clamp01 = x => Math.min(1, Math.max(0, x));

export class AudioManager {
  constructor({ storageKey = 'studio.audio', basePath = './' } = {}) {
    this.ctx = null; this.buses = {}; this.buffers = new Map(); this.pending = new Map();
    this.basePath = basePath; this.storageKey = storageKey; this.noise = null; this.onUnlock = [];
    this.settings = { master: 0.9, music: 0.6, sfx: 1.0, ambience: 0.7, muted: false };
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem(storageKey) || '{}')); } catch { /* storage blocked */ }
    this._unlock = this._unlock.bind(this);
    for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, this._unlock, { passive: true });
    document.addEventListener('visibilitychange', () => { if (this.ctx) (document.hidden ? this.ctx.suspend() : this.ctx.resume()); });
  }
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }
  get now() { return this.ctx ? this.ctx.currentTime : 0; }

  _unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    comp.connect(this.ctx.destination);
    this.buses.master = this.ctx.createGain(); this.buses.master.connect(comp);
    for (const b of ['music', 'sfx', 'ambience']) { this.buses[b] = this.ctx.createGain(); this.buses[b].connect(this.buses.master); }
    this._applyVolumes(0);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = last * 6 + w * 0.2; }
    for (const [name, url] of this.pending) this._fetch(name, url);
    this.onUnlock.splice(0).forEach(fn => fn());
  }
  _applyVolumes(t = 0.03) {
    if (!this.ctx) return;
    const s = this.settings;
    this.buses.master.gain.setTargetAtTime(s.muted ? 0 : s.master, this.ctx.currentTime, t || 0.001);
    for (const b of ['music', 'sfx', 'ambience']) this.buses[b].gain.setTargetAtTime(s[b], this.ctx.currentTime, t || 0.001);
  }
  _save() { try { localStorage.setItem(this.storageKey, JSON.stringify(this.settings)); } catch { /* storage blocked */ } }
  setVolume(bus, v) { this.settings[bus] = clamp01(v); this._applyVolumes(); this._save(); }
  setMuted(m) { this.settings.muted = !!m; this._applyVolumes(); this._save(); }
  get muted() { return this.settings.muted; }

  // Register samples: { name: 'file.ogg' }. They download once audio is unlocked.
  load(map) {
    for (const [name, file] of Object.entries(map)) {
      const url = /^(\.|\/|https?:)/.test(file) ? file : this.basePath + file;
      this.pending.set(name, url);
      if (this.ctx) this._fetch(name, url);
    }
  }
  _fetch(name, url) {
    if (this.buffers.has(name)) return;
    this.buffers.set(name, null);
    fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(b => this.ctx.decodeAudioData(b)).then(buf => this.buffers.set(name, buf))
      .catch(e => { this.buffers.delete(name); console.warn('audio: failed to load', name, e); });
  }
  _out(bus, pan, vol) {
    const g = this.ctx.createGain(); g.gain.value = vol;
    if (pan && this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(this.buses[bus]); }
    else g.connect(this.buses[bus]);
    return g;
  }
  // Play a sample. `delay` schedules it on the audio clock, which is what keeps sound in step with
  // animation: schedule from the same cue that starts the motion.
  play(name, { bus = 'sfx', vol = 1, rate = 1, pan = 0, delay = 0, loop = false } = {}) {
    if (!this.ready || document.hidden) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.playbackRate.value = rate; s.loop = loop;
    const g = this._out(bus, pan, vol);
    s.connect(g); s.start(this.ctx.currentTime + delay);
    return { source: s, gain: g, stop: (fade = 0.05) => { g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3); s.stop(this.ctx.currentTime + fade + 0.05); } };
  }
  tone(freq, { bus = 'sfx', delay = 0, dur = 0.3, type = 'sine', vol = 0.15, pan = 0, slide = 0, attack = 0.008 } = {}) {
    if (!this.ready || document.hidden) return;
    const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(this._out(bus, pan, 1)); o.start(t); o.stop(t + dur + 0.05);
  }
  bell(freq, o = {}) {
    this.tone(freq, { type: 'sine', dur: 0.6, ...o });
    this.tone(freq * 2.01, { type: 'sine', dur: 0.36, ...o, vol: (o.vol ?? 0.15) * 0.35 });
    this.tone(freq * 3.02, { type: 'sine', dur: 0.2, ...o, vol: (o.vol ?? 0.15) * 0.15 });
  }
  noiseBurst({ bus = 'sfx', delay = 0, dur = 0.4, f0 = 800, f1 = 800, q = 1, vol = 0.2, pan = 0, type = 'bandpass', attack = 0.35 } = {}) {
    if (!this.ready || document.hidden) return;
    const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise; s.loop = true; f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * attack); g.gain.linearRampToValueAtTime(0, t + dur);
    s.connect(f); f.connect(g); g.connect(this._out(bus, pan, 1)); s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
  }
  // A looping filtered-noise bed (wind, room tone, fire). Returns a handle with stop() and a gain to automate.
  bed({ bus = 'ambience', freq = 400, type = 'lowpass', vol = 0.1, q = 0.7, wobble = 0.1, wobbleDepth = 0.5 } = {}) {
    if (!this.ctx) return null;
    const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain(), l = this.ctx.createOscillator(), lg = this.ctx.createGain();
    s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.value = vol; l.frequency.value = wobble; lg.gain.value = vol * wobbleDepth;
    l.connect(lg); lg.connect(g.gain); s.connect(f); f.connect(g); g.connect(this.buses[bus]);
    s.start(0, Math.random()); l.start();
    return { gain: g, filter: f, stop: () => { g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); s.stop(this.ctx.currentTime + 0.5); l.stop(this.ctx.currentTime + 0.5); } };
  }
}
