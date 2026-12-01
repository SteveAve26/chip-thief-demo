// studio/web/core/timeline.js - time, tweens and cue timelines.
// One Ticker drives everything, so a test can step time by hand (ticker.advance) and get the same
// frames every run. Nothing here reads the wall clock except Ticker.start().

export const ease = {
  linear: k => k,
  in: k => k * k * k,
  out: k => 1 - Math.pow(1 - k, 3),
  inOut: k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  backOut: k => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2),
  elasticOut: k => (k === 0 || k === 1 ? k : Math.pow(2, -10 * k) * Math.sin((k * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  bounceOut: k => {
    const n = 7.5625, d = 2.75;
    if (k < 1 / d) return n * k * k;
    if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75;
    if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375;
    return n * (k -= 2.625 / d) * k + 0.984375;
  },
};
export const lerp = (a, b, k) => a + (b - a) * k;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smoothstep = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
// Frame-rate independent approach to a target: damp(current, target, 8, dt).
export const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));

export class Ticker {
  constructor({ maxStep = 1 / 20 } = {}) {
    this.time = 0; this.maxStep = maxStep; this.running = false; this.manual = false;
    this.listeners = new Set(); this.tweens = new Set(); this._last = 0;
  }
  add(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  // Advance by dt seconds: tweens first, then listeners (update + render).
  advance(dt) {
    this.time += dt;
    for (const t of [...this.tweens]) {
      t.t += dt;
      const k = Math.min(t.t / t.d, 1);
      t.fn(t.ease(k), k);
      if (k >= 1) { this.tweens.delete(t); t.resolve(); }
    }
    for (const fn of this.listeners) fn(dt, this.time);
  }
  start() {
    if (this.running) return;
    this.running = true; this._last = performance.now();
    const loop = now => {
      if (!this.running) return;
      const dt = Math.min((now - this._last) / 1000, this.maxStep);
      this._last = now;
      if (!this.manual) this.advance(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  stop() { this.running = false; }
  tween(d, fn, e = ease.inOut) { return new Promise(resolve => this.tweens.add({ t: 0, d: Math.max(d, 1e-4), fn, ease: e, resolve })); }
  wait(d) { return this.tween(d, () => {}); }
  to(obj, props, d, e = ease.inOut) {
    const from = {};
    for (const k in props) from[k] = obj[k];
    return this.tween(d, v => { for (const k in props) obj[k] = from[k] + (props[k] - from[k]) * v; }, e);
  }
}

// A list of cues on a clock: `at(seconds, fn)` fires once when the playhead passes; `span(t0, t1, fn)`
// calls fn(k) every frame while inside. Seek-safe, so a sequence can be scrubbed or replayed.
export class Timeline {
  constructor() { this.cues = []; this.spans = []; this.time = 0; this.playing = false; this.duration = 0; }
  at(t, fn) { this.cues.push({ t, fn, done: false }); this.duration = Math.max(this.duration, t); return this; }
  span(t0, t1, fn, e = ease.linear) { this.spans.push({ t0, t1, fn, e }); this.duration = Math.max(this.duration, t1); return this; }
  play(from = 0) { this.time = from; this.playing = true; for (const c of this.cues) c.done = c.t < from; return this; }
  update(dt) {
    if (!this.playing) return;
    this.time += dt;
    for (const c of this.cues) if (!c.done && this.time >= c.t) { c.done = true; c.fn(this.time - c.t); }
    for (const s of this.spans) {
      if (this.time >= s.t0 && this.time <= s.t1 + dt) s.fn(s.e(clamp((this.time - s.t0) / (s.t1 - s.t0), 0, 1)), this.time - s.t0);
    }
  }
}
