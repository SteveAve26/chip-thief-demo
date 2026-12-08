// studio/web/audio/audio.js - audio manager on the Web Audio API: four buses (master, music, sfx,
// ambience) with their own volumes, sample playback, small synth voices, and the mobile rules:
// nothing sounds before a user gesture, and audio suspends while the tab is hidden.
// Also: files fetched before the gesture (`load(map, { early: true })`), parts of one file played as separate sounds
// (`play(name, { offset, dur })`), seamless loops of a region of a file (`loop`), lowering a bus under something else
// (`duck`), a choice of file type by what the browser can decode (`AudioManager.format()`), and a record of what was
// started and a level meter for tests (`log`, `meter()`).

const clamp01 = x => Math.min(1, Math.max(0, x));

export class AudioManager {
  constructor({ storageKey = 'studio.audio', basePath = './', defaults = {}, outputTrim = 1 } = {}) {
    this.outputTrim = outputTrim;      // gain after the compressor. The browser's compressor adds make-up gain of its own (about +5 dB at these settings): a game that sets levels by measurement passes about 0.5 here
    this.ctx = null; this.buses = {}; this.buffers = new Map(); this.pending = new Map();
    this.basePath = basePath; this.storageKey = storageKey; this.noise = null; this.onUnlock = [];
    this.settings = { master: 0.9, music: 0.6, sfx: 1.0, ambience: 0.7, muted: false, ...defaults };
    this.bytes = new Map(); this.waiters = new Map(); this.ducks = {}; this.log = []; this.count = 0; this.failed = []; this.alts = new Map(); this.usedAlt = [];
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem(storageKey) || '{}')); } catch { /* storage blocked */ }
    this._unlock = this._unlock.bind(this);
    // Safari on iPhone lets audio start only from touchend, click or a key, not from pointerdown: every one is listened
    // to, for the whole life of the page, so a context that is suspended or interrupted (a call, another app) is
    // resumed by the next touch.
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'click', 'keydown']) addEventListener(ev, this._unlock, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => { if (this.ctx) { const p = document.hidden ? this.ctx.suspend() : this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } });
  }
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }
  get now() { return this.ctx ? this.ctx.currentTime : 0; }
  // The file type to ask for: Ogg Vorbis where the browser decodes it, otherwise AAC in .m4a (older Safari).
  static format() { try { const a = document.createElement('audio'); return a.canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'm4a'; } catch { return 'm4a'; } }

  _unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running' && !document.hidden) { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } return; }      // 'suspended', or Safari's 'interrupted'
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
    const trim = this.ctx.createGain(); trim.gain.value = this.outputTrim; comp.connect(trim); trim.connect(this.ctx.destination); this.output = trim;      // the last node before the speakers (tests measure here)
    this.buses.master = this.ctx.createGain(); this.buses.master.connect(comp);
    for (const b of ['music', 'sfx', 'ambience']) { this.buses[b] = this.ctx.createGain(); this.buses[b].connect(this.buses.master); }
    this._applyVolumes(0);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = last * 6 + w * 0.2; }
    for (const [name, url] of this.pending) this._fetch(name, url);
    // onUnlock runs when sound can really be heard. A context made in an event Safari does not accept starts suspended:
    // the callbacks then wait for it to run (the next accepted event resumes it).
    const go = () => { if (this.ctx.state === 'running') this.onUnlock.splice(0).forEach(fn => fn()); };
    this.ctx.addEventListener('statechange', go);
    if (this.ctx.state !== 'running') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    go();
  }
  // Decode with the callback form as well as the promise, for Safari versions that return no promise.
  _decode(bytes) { return new Promise((ok, no) => { let p; try { p = this.ctx.decodeAudioData(bytes, ok, no); } catch (e) { no(e); return; } if (p && p.then) p.then(ok, no); }); }
  _applyVolumes(t = 0.03) {
    if (!this.ctx) return;
    const s = this.settings;
    this.buses.master.gain.setTargetAtTime(s.muted ? 0 : s.master, this.ctx.currentTime, t || 0.001);
    for (const b of ['music', 'sfx', 'ambience']) this.buses[b].gain.setTargetAtTime(s[b] * (this.ducks[b] ?? 1), this.ctx.currentTime, t || 0.001);
  }
  _save() { try { localStorage.setItem(this.storageKey, JSON.stringify(this.settings)); } catch { /* storage blocked */ } }
  setVolume(bus, v) { this.settings[bus] = clamp01(v); this._applyVolumes(); this._save(); }
  setMuted(m) { this.settings.muted = !!m; this._applyVolumes(); this._save(); }
  get muted() { return this.settings.muted; }
  // Lower a bus to `factor` of its level (1 restores it), over about `t` seconds. Used to put music under a panel.
  duck(bus, factor = 0.5, t = 0.12) { this.ducks[bus] = factor; this._applyVolumes(t); }

  // Register samples: { name: 'file.ogg' }. They download once audio is unlocked.
  // With { early: true } the bytes are fetched now and only decoded at the gesture, so the first sounds are not late.
  // `alt` gives a second file for a name ({ name: 'file.m4a' }), tried if the first cannot be fetched or decoded:
  // a browser can say it plays a type and still fail to decode it.
  load(map, { early = false, alt = null } = {}) {
    const full = file => /^(\.|\/|https?:|blob:|data:)/.test(file) ? file : this.basePath + file;
    for (const [name, file] of Object.entries(map)) {
      const url = full(file);
      this.pending.set(name, url); if (alt && alt[name]) this.alts.set(name, full(alt[name]));
      if (this.ctx) this._fetch(name, url);
      else if (early && !this.bytes.has(name)) { const got = fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }); got.catch(() => {}); this.bytes.set(name, got); }
    }
  }
  // Resolves with true once `name` can be played (after the gesture), false if it could not be loaded.
  whenLoaded(name) { if (this.buffers.get(name)) return Promise.resolve(true); return new Promise(done => { const l = this.waiters.get(name) || []; l.push(done); this.waiters.set(name, l); }); }
  _settle(name, ok) { for (const f of this.waiters.get(name) || []) f(ok); this.waiters.delete(name); }
  _fetch(name, url) {
    if (this.buffers.has(name)) return;
    this.buffers.set(name, null);
    (this.bytes.get(name) || fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }))
      .then(b => this._decode(b)).then(buf => { this.buffers.set(name, buf); this.bytes.delete(name); this._settle(name, true); })
      .catch(e => { this.buffers.delete(name); this.bytes.delete(name);
        const other = this.alts.get(name); if (other && other !== url) { this.alts.delete(name); this.usedAlt.push(name); this.pending.set(name, other); this._fetch(name, other); return; }
        this.failed.push(name); this._settle(name, false); console.warn('audio: failed to load', name, e); });
  }
  _out(bus, pan, vol) {
    const g = this.ctx.createGain(); g.gain.value = vol;
    if (pan && this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(this.buses[bus]); }
    else g.connect(this.buses[bus]);
    return g;
  }
  // Play a sample. `delay` schedules it on the audio clock, which is what keeps sound in step with
  // animation: schedule from the same cue that starts the motion.
  // `offset` and `dur` (seconds) play one part of a file that holds many sounds; `as` is the name written to the log.
  play(name, { bus = 'sfx', vol = 1, rate = 1, pan = 0, delay = 0, loop = false, offset = 0, dur = null, as = name } = {}) {
    if (!this.ready || document.hidden) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.playbackRate.value = rate; s.loop = loop;
    const g = this._out(bus, pan, vol);
    s.connect(g); if (dur == null) s.start(this.ctx.currentTime + delay, offset); else s.start(this.ctx.currentTime + delay, offset, dur);
    this._note(as, bus, delay, vol);
    return { source: s, gain: g, stop: (fade = 0.05) => { g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3); s.stop(this.ctx.currentTime + fade + 0.05); } };
  }
  _note(name, bus, delay = 0, vol = 1) { this.log.push({ n: ++this.count, name, bus, vol, t: this.ctx.currentTime + delay, wall: performance.now() + delay * 1000 }); if (this.log.length > 600) this.log.splice(0, 200); }
  // Repeat the region [start, start + period] seconds of a file for ever, fading in. If the file's content repeats with
  // that period and carries a little of its beginning again after the region, the loop has no seam whatever padding
  // the decoder adds. Returns a handle: stop(fade) and the gain node.
  loop(name, { bus = 'music', vol = 1, start = 0, period = null, fadeIn = 0.5, delay = 0, as = name } = {}) {
    if (!this.ready) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain(), t = this.ctx.currentTime + delay;
    s.buffer = buf; s.loop = true; s.loopStart = start; s.loopEnd = period ? Math.min(buf.duration, start + period) : buf.duration;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.max(0.01, fadeIn)); s.connect(g); g.connect(this.buses[bus]); s.start(t, start);
    this._note(as, bus, delay, vol);
    let stopped = false;
    return { source: s, gain: g, name: as, get stopped() { return stopped; }, stop: (fade = 0.5) => { if (stopped) return; stopped = true; const n = this.ctx.currentTime; g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0, n, Math.max(0.01, fade) / 3); try { s.stop(Math.max(n, t) + fade + 0.1); } catch { /* already stopped */ } } };
  }
  // For tests: the level (RMS, 0 to 1) at the end of the chain, measured over the last few milliseconds.
  meter() {
    if (!this.ctx) return 0;
    if (!this._an) { this._an = this.ctx.createAnalyser(); this._an.fftSize = 2048; this.output.connect(this._an); this._buf = new Float32Array(2048); }
    this._an.getFloatTimeDomainData(this._buf); let e = 0; for (const v of this._buf) e += v * v; return Math.sqrt(e / this._buf.length);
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
