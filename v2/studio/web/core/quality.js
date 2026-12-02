// studio/web/core/quality.js - pick a quality tier for the device, then adapt to measured frame time.
// A tier is a plain settings object; games read it and never branch on the device directly.

export const TIERS = {
  high:   { name: 'high',   maxDpr: 2.0,  bloom: true,  shadows: true,  shadowSize: 2048, particles: 1.0, textureScale: 1,   instances: 1.0 },
  medium: { name: 'medium', maxDpr: 1.5,  bloom: true,  shadows: true,  shadowSize: 1024, particles: 0.6, textureScale: 1,   instances: 0.7 },
  low:    { name: 'low',    maxDpr: 1.25,  bloom: false, shadows: false, shadowSize: 512,  particles: 0.3, textureScale: 0.5, instances: 0.4 },
};

// Read what the browser will tell us. The GPU string is unreliable on iOS (always "Apple GPU"),
// so memory, cores and screen size carry most of the decision there.
export function detectDevice() {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') || c.getContext('webgl');
  let gpu = 'unknown', maxTexture = 0;
  if (gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  return {
    gpu: String(gpu), maxTexture, mobile, webgl2: !!c.getContext('webgl2'),
    cores: navigator.hardwareConcurrency || 4, memoryGb: navigator.deviceMemory || (mobile ? 4 : 8),
    dpr: window.devicePixelRatio || 1, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    saveData: !!(navigator.connection && navigator.connection.saveData),
  };
}

export function pickTier(d = detectDevice()) {
  const g = d.gpu.toLowerCase();
  const software = /swiftshader|llvmpipe|software|basic render/.test(g);
  const strong = /rtx|radeon rx|geforce gtx 1[06-9]|apple m\d|arc\(tm\)|apple gpu/.test(g) && !d.mobile;
  if (software || d.memoryGb <= 2 || d.cores <= 2 || d.saveData) return 'low';
  if (d.mobile) return d.memoryGb >= 6 && d.cores >= 6 ? 'medium' : 'low';
  if (strong) return 'high';
  return 'medium';           // integrated desktop graphics: start in the middle and let the governor decide
}

// Watches frame time and moves the pixel ratio, then the tier, to hold the target.
export class QualityGovernor {
  constructor({ tier = pickTier(), targetMs = 1000 / 60, onChange = () => {}, locked = false } = {}) {
    this.tierName = tier; this.targetMs = targetMs; this.onChange = onChange; this.locked = locked;
    this.dprScale = 1; this.samples = []; this.cooldown = 2; this.history = [];
  }
  get tier() { return TIERS[this.tierName]; }
  get dpr() { return Math.max(0.6, Math.min(window.devicePixelRatio || 1, this.tier.maxDpr) * this.dprScale); }
  setTier(name, lock = true) { this.tierName = name; this.locked = lock; this.dprScale = 1; this.onChange(this, 'tier'); }
  // Call once per rendered frame with the real frame time in milliseconds.
  sample(ms, dt) {
    this.samples.push(ms);
    if (this.samples.length > 90) this.samples.shift();
    this.cooldown -= dt;
    if (this.locked || this.cooldown > 0 || this.samples.length < 60) return;
    const sorted = [...this.samples].sort((a, b) => a - b), p75 = sorted[Math.floor(sorted.length * 0.75)];
    if (p75 > this.targetMs * 1.35) {
      if (this.dprScale > 0.7) { this.dprScale = Math.max(0.7, this.dprScale - 0.15); this._changed('dpr down', p75); }
      else if (this.tierName !== 'low') { this.tierName = this.tierName === 'high' ? 'medium' : 'low'; this.dprScale = 1; this._changed('tier down', p75, 'tier'); }
    } else if (p75 < this.targetMs * 0.8 && this.dprScale < 1) {
      this.dprScale = Math.min(1, this.dprScale + 0.1); this._changed('dpr up', p75);
    }
  }
  _changed(why, p75, kind = 'dpr') {
    this.history.push({ why, p75: +p75.toFixed(1), tier: this.tierName, dprScale: +this.dprScale.toFixed(2) });
    this.cooldown = 2.5; this.samples.length = 0; this.onChange(this, kind);
  }
}

// Rolling frame statistics for HUDs and benchmark reports.
export class FrameStats {
  constructor(size = 240) { this.size = size; this.ms = []; }
  push(ms) { this.ms.push(ms); if (this.ms.length > this.size) this.ms.shift(); }
  summary() {
    if (!this.ms.length) return { fps: 0, avg: 0, p95: 0, worst: 0, frames: 0 };
    const s = [...this.ms].sort((a, b) => a - b), avg = s.reduce((t, x) => t + x, 0) / s.length;
    return { fps: +(1000 / avg).toFixed(1), avg: +avg.toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2), worst: +s[s.length - 1].toFixed(2), frames: s.length };
  }
}
