// Chip Thief - sound. A few CC0 samples (Kenney, see audio/KENNEY-LICENSE.txt) plus synthesised
// gulls, sea, reels and win jingles. Nothing plays until the first tap or key press.
const FILES = {
  click: 'click_001', switch: 'switch_001', tick: 'tick_001', thud: 'impactPlank_medium_000', land: 'impactSoft_heavy_000',
  coins1: 'handleCoins', coins2: 'handleCoins2', flap1: 'cloth1', flap2: 'cloth2', flap3: 'cloth3', chip: 'chips-stack-1',
};
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];
const rnd = (a, b) => a + Math.random() * (b - a);
const reelPan = r => (r - 2) * 0.28;

let ctx = null, master = null, noiseBuf = null, whirr = null, gullTimer = 0;
const buffers = {};
let muted = false;
try { muted = localStorage.getItem('chipThiefMuted') === '1'; } catch { /* storage unavailable */ }

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('chipThiefMuted', m ? '1' : '0'); } catch { /* storage unavailable */ }
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.85, ctx.currentTime, 0.03);
}

function unlock() {
  if (ctx) { if (ctx.state === 'suspended' && !document.hidden) ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.85;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 4;
  master.connect(comp); comp.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = last * 6 + w * 0.15; }
  for (const [key, file] of Object.entries(FILES)) {
    fetch(`./audio/${file}.ogg`).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).then(buf => { buffers[key] = buf; }).catch(() => {});
  }
  startSea();
  gullTimer = setTimeout(distantGull, rnd(3000, 7000));
}
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, unlock, { passive: true });
document.addEventListener('visibilitychange', () => { if (ctx) (document.hidden ? ctx.suspend() : ctx.resume()); });

// ---------- building blocks ----------
function out(pan = 0, vol = 1) {
  const g = ctx.createGain(); g.gain.value = vol;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(master); }
  else g.connect(master);
  return g;
}
function sample(name, { vol = 1, rate = 1, pan = 0, delay = 0 } = {}) {
  const buf = buffers[name];
  if (!buf) return;
  const s = ctx.createBufferSource();
  s.buffer = buf; s.playbackRate.value = rate;
  s.connect(out(pan, vol)); s.start(ctx.currentTime + delay);
}
function tone(freq, delay, dur, { type = 'triangle', vol = 0.16, pan = 0, slide = 0, attack = 0.008 } = {}) {
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  o.connect(g); g.connect(out(pan)); o.start(t); o.stop(t + dur + 0.03);
}
function bell(freq, delay, dur, vol = 0.14, pan = 0) {
  tone(freq, delay, dur, { type: 'sine', vol, pan });
  tone(freq * 2.01, delay, dur * 0.6, { type: 'sine', vol: vol * 0.35, pan });
  tone(freq * 3.02, delay, dur * 0.3, { type: 'sine', vol: vol * 0.15, pan });
}
function noise(delay, dur, { f0 = 800, f1 = 800, q = 1, vol = 0.2, pan = 0, type = 'bandpass' } = {}) {
  const t = ctx.currentTime + delay, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true;
  f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + dur * 0.35); g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(f); f.connect(g); g.connect(out(pan)); s.start(t, rnd(0, 1.5)); s.stop(t + dur + 0.05);
}
// One gull note: a nasal, slightly rough voice whose pitch rises then falls.
function gullNote(delay, dur, f0, f1, f2, vol = 0.2, pan = 0, far = false) {
  const t = ctx.currentTime + delay, g = ctx.createGain(), bp = ctx.createBiquadFilter(), am = ctx.createGain(), lfo = ctx.createOscillator(), lfoG = ctx.createGain();
  bp.type = 'bandpass'; bp.frequency.value = far ? 1700 : 2300; bp.Q.value = far ? 3 : 1.6;
  for (const [type, mult, lvl] of [['sawtooth', 1, 1], ['square', 2.005, 0.35]]) {
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.type = type; og.gain.value = lvl;
    o.frequency.setValueAtTime(f0 * mult, t);
    o.frequency.linearRampToValueAtTime(f1 * mult, t + dur * 0.3);
    o.frequency.linearRampToValueAtTime(f2 * mult, t + dur);
    o.connect(og); og.connect(am); o.start(t); o.stop(t + dur + 0.05);
  }
  lfo.frequency.value = rnd(48, 62); lfoG.gain.value = 0.35; am.gain.value = 0.65;
  lfo.connect(lfoG); lfoG.connect(am.gain); lfo.start(t); lfo.stop(t + dur + 0.05);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(0.03, dur * 0.25));
  g.gain.setValueAtTime(vol, t + dur * 0.7); g.gain.linearRampToValueAtTime(0, t + dur);
  am.connect(bp); bp.connect(g); g.connect(out(pan));
}
function mew(vol = 0.16, pan = 0, pitch = 1) { gullNote(0, rnd(0.2, 0.3), 1050 * pitch, 1550 * pitch, 980 * pitch, vol, pan); }
function squawk(pan = 0) { for (let i = 0; i < 4; i++) gullNote(i * 0.125, 0.1, 1350, 1800 + i * 40, 1250, 0.26, pan); }
function laugh(vol = 0.2, pan = 0, pitch = 1) {
  gullNote(0, 0.36, 900 * pitch, 1500 * pitch, 1150 * pitch, vol, pan);
  gullNote(0.42, 0.32, 950 * pitch, 1550 * pitch, 1150 * pitch, vol, pan);
  let t = 0.8;
  for (let i = 0; i < 7; i++) { gullNote(t, 0.13, (1500 - i * 45) * pitch, (1650 - i * 45) * pitch, (1200 - i * 40) * pitch, vol * (1 - i * 0.07), pan); t += 0.17 - i * 0.008; }
}
function distantGull() {
  if (ctx && ctx.state === 'running' && !muted) {
    const pan = rnd(-0.9, 0.9), pitch = rnd(0.85, 1.1), n = Math.random() < 0.4 ? 3 : 1;
    for (let i = 0; i < n; i++) gullNote(i * 0.34, rnd(0.25, 0.4), 950 * pitch, 1400 * pitch, 1000 * pitch, 0.035, pan, true);
  }
  gullTimer = setTimeout(distantGull, rnd(6000, 16000));
}
// Sea: two layers of filtered noise swelling slowly out of step, like waves on shingle.
function startSea() {
  for (const [freq, type, rate, vol] of [[420, 'lowpass', 0.11, 0.1], [2600, 'highpass', 0.083, 0.012]]) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
    s.buffer = noiseBuf; s.loop = true; f.type = type; f.frequency.value = freq;
    g.gain.value = vol; lfo.frequency.value = rate; lg.gain.value = vol * 0.7;
    lfo.connect(lg); lg.connect(g.gain);
    s.connect(f); f.connect(g); g.connect(master); s.start(0, rnd(0, 1)); lfo.start();
  }
}
function arpeggio(notes, step, vol, chord) {
  notes.forEach((n, i) => bell(SCALE[n], i * step, 0.5, vol));
  if (chord) chord.forEach(n => bell(SCALE[n], notes.length * step, 1.3, vol * 0.8));
}

// ---------- events ----------
const EVENTS = {
  click() { sample('click', { vol: 0.5 }); },
  bet() { sample('switch', { vol: 0.5 }); },
  spin() {
    sample('click', { vol: 0.6 }); noise(0, 0.25, { f0: 300, f1: 900, q: 1.2, vol: 0.12 });
    if (whirr) whirr.stop();
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
    s.buffer = noiseBuf; s.loop = true; f.type = 'bandpass'; f.frequency.value = 520; f.Q.value = 1.4;
    g.gain.setValueAtTime(0, ctx.currentTime); g.gain.linearRampToValueAtTime(0.075, ctx.currentTime + 0.3);
    lfo.type = 'square'; lfo.frequency.value = 15; lg.gain.value = 0.03; lfo.connect(lg); lg.connect(g.gain);
    s.connect(f); f.connect(g); g.connect(master); s.start(); lfo.start();
    whirr = { g, level: 5, stop() { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setTargetAtTime(0, ctx.currentTime, 0.04); s.stop(ctx.currentTime + 0.3); lfo.stop(ctx.currentTime + 0.3); whirr = null; } };
  },
  stop({ reel }) {
    sample('thud', { vol: 0.55, rate: rnd(0.95, 1.08), pan: reelPan(reel) });
    sample('tick', { vol: 0.35, pan: reelPan(reel) });
    if (whirr) { whirr.level--; if (whirr.level <= 0) whirr.stop(); else whirr.g.gain.setTargetAtTime(0.075 * whirr.level / 5, ctx.currentTime, 0.05); }
  },
  scatter({ n, reel }) { bell(SCALE[2 + n * 2], 0, 0.9, 0.2, reelPan(reel)); bell(SCALE[4 + n * 2], 0.07, 0.9, 0.14, reelPan(reel)); },
  anticipation() { tone(220, 0, 0.85, { type: 'sawtooth', vol: 0.05, slide: 2.2, attack: 0.3 }); noise(0, 0.85, { f0: 500, f1: 3000, q: 3, vol: 0.06 }); },
  // Returns at or below the stake get a plain tick: no celebratory sound.
  quiet() { sample('chip', { vol: 0.35 }); },
  win({ x }) {
    if (x >= 20) { arpeggio([0, 2, 4, 5, 7, 9, 10], 0.085, 0.15, [5, 7, 9]); sample('coins1', { vol: 0.6, delay: 0.3 }); sample('coins2', { vol: 0.6, delay: 0.7 }); }
    else if (x >= 5) { arpeggio([0, 2, 4, 5, 7], 0.09, 0.14, [2, 4, 7]); sample('coins1', { vol: 0.45, delay: 0.2 }); }
    else arpeggio([2, 4, 5], 0.1, 0.12);
  },
  hop({ pan = 0 }) { sample('flap' + (1 + Math.floor(Math.random() * 3)), { vol: 0.5, rate: 1.3, pan }); sample('flap2', { vol: 0.4, rate: 1.5, pan, delay: 0.14 }); if (Math.random() < 0.3) mew(0.09, pan, rnd(0.95, 1.1)); },
  land({ pan = 0 }) { sample('land', { vol: 0.3, rate: 1.5, pan }); },
  swoop({ pan = 0 }) { noise(0.1, 0.55, { f0: 500, f1: 2400, q: 2.2, vol: 0.2, pan }); sample('flap1', { vol: 0.55, rate: 1.1, pan }); sample('flap3', { vol: 0.45, rate: 1.2, pan, delay: 0.6 }); },
  // The snatch. Only a steal worth more than the stake gets the bright, rising sound.
  steal({ x, pan = 0, win }) {
    sample('chip', { vol: 0.5, pan });
    if (!win) return;
    sample(x >= 10 ? 'coins2' : 'coins1', { vol: 0.6, pan });
    const n = x >= 25 ? 6 : x >= 5 ? 4 : 2;
    for (let i = 0; i < n; i++) bell(SCALE[3 + i], i * 0.06, 0.35, 0.13, pan);
  },
  gulp({ pan = 0 }) { tone(520, 0, 0.16, { type: 'sine', vol: 0.2, slide: 0.35, pan }); tone(300, 0.2, 0.12, { type: 'sine', vol: 0.12, slide: 1.6, pan }); },
  squawk({ pan = 0 }) { squawk(pan); sample('flap2', { vol: 0.4, rate: 1.6, pan }); },
  cheer({ pan = 0 }) { laugh(0.13, pan, rnd(0.92, 1.08)); },
  mew({ pan = 0 }) { mew(0.14, pan, rnd(0.9, 1.15)); },
  pop({ pan = 0 }) { tone(380, 0, 0.14, { type: 'sine', vol: 0.2, slide: 2.6, pan }); },
  frenzy() { arpeggio([0, 2, 4, 5, 4, 5, 7, 9], 0.1, 0.15, [4, 7, 9]); laugh(0.16, -0.4); setTimeout(() => ctx && laugh(0.12, 0.5, 1.08), 350); },
  level({ level }) { arpeggio([2 + level, 4 + level, 6 + level], 0.09, 0.16, [4 + level, 6 + level]); },
  frenzyEnd({ win }) { if (win) arpeggio([7, 5, 4, 5, 7], 0.12, 0.13, [2, 4, 7]); else tone(330, 0, 0.5, { type: 'sine', vol: 0.12, slide: 0.7 }); },
  jackpot() {
    arpeggio([0, 2, 4, 5, 7, 9, 10, 9, 10], 0.09, 0.17, [5, 7, 10]);
    for (let i = 0; i < 6; i++) sample(i % 2 ? 'coins1' : 'coins2', { vol: 0.6, delay: 0.25 + i * 0.32, pan: rnd(-0.6, 0.6), rate: rnd(0.9, 1.15) });
    for (let i = 0; i < 14; i++) bell(SCALE[5 + (i * 3) % 6], 1.0 + i * 0.11, 0.5, 0.07, rnd(-0.7, 0.7));
  },
};

export function sfx(name, o = {}) {
  if (!ctx || document.hidden) return;
  try { EVENTS[name] && EVENTS[name](o); } catch (e) { console.warn('sound', name, e); }   // never let audio break the game
}
export const panAt = x => x / 6;
