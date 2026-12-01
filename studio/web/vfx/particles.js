// studio/web/vfx/particles.js - pooled point-sprite particles for three.js with named presets.
// One draw call per ParticleSystem. Simulation is on the CPU, which is right for the few
// thousand particles a slot or bonus scene needs; every preset scales with the quality tier.
import * as THREE from 'three';

const VERT = `
attribute float size; attribute vec4 tint; attribute float spin;
varying vec4 vTint; varying float vSpin; uniform float scale;
void main() { vTint = tint; vSpin = spin;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * scale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv; }`;
const FRAG = `
uniform sampler2D map; varying vec4 vTint; varying float vSpin;
void main() { vec2 p = gl_PointCoord - 0.5; float c = cos(vSpin), s = sin(vSpin);
  vec4 t = texture2D(map, vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5);
  gl_FragColor = vec4(vTint.rgb * t.rgb, vTint.a * t.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function sprite(draw, size = 64) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
export const SPRITES = {
  soft: () => sprite((g, s) => { const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); r.addColorStop(0, '#fff'); r.addColorStop(0.35, 'rgba(255,255,255,.55)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); }),
  spark: () => sprite((g, s) => { g.translate(s / 2, s / 2); const r = g.createRadialGradient(0, 0, 0, 0, 0, s / 2); r.addColorStop(0, '#fff'); r.addColorStop(0.15, 'rgba(255,255,255,.9)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r;
    for (let i = 0; i < 2; i++) { g.rotate(Math.PI / 2 * i); g.beginPath(); g.ellipse(0, 0, s / 2, s / 14, 0, 0, 7); g.fill(); } g.beginPath(); g.arc(0, 0, s / 7, 0, 7); g.fill(); }),
  smoke: () => sprite((g, s) => { for (let i = 0; i < 14; i++) { const x = s * (0.3 + Math.random() * 0.4), y = s * (0.3 + Math.random() * 0.4), rr = s * (0.15 + Math.random() * 0.2); const r = g.createRadialGradient(x, y, 0, x, y, rr); r.addColorStop(0, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s); } }, 128),
};

export class ParticleSystem {
  constructor({ max = 1500, blending = 'add', texture = SPRITES.soft(), depthTest = true } = {}) {
    this.max = max; this.live = [];
    this.pos = new Float32Array(max * 3); this.tint = new Float32Array(max * 4); this.size = new Float32Array(max); this.spin = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('spin', new THREE.BufferAttribute(this.spin, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { map: { value: texture }, scale: { value: 600 } }, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, depthTest, blending: blending === 'add' ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false; this.points.renderOrder = blending === 'add' ? 20 : 15;
    this.emitters = [];
  }
  get object() { return this.points; }
  // Point size is in world units; the renderer height sets the pixels-per-unit scale.
  setViewport(heightPx, fovDeg) { this.material.uniforms.scale.value = heightPx / (2 * Math.tan(fovDeg * Math.PI / 360)); }

  // Spawn one particle. Colours fade from c0 to c1 and alpha follows a rise-then-fall curve.
  spawn(p) {
    if (this.live.length >= this.max) return;
    this.live.push({ x: p.x, y: p.y, z: p.z, vx: p.vx || 0, vy: p.vy || 0, vz: p.vz || 0, life: p.life || 1, age: 0, s0: p.s0 ?? 0.1, s1: p.s1 ?? p.s0 ?? 0.1,
      c0: p.c0 || WHITE, c1: p.c1 || p.c0 || WHITE, a: p.a ?? 1, g: p.g ?? 0, drag: p.drag ?? 0, spin: Math.random() * 6.28, vs: p.vs ?? 0, fadeIn: p.fadeIn ?? 0.1, floor: p.floor });
  }
  burst(n, make) { for (let i = 0; i < n; i++) this.spawn(make(i)); }
  // A continuous source: rate per second, make() returns a particle. Returns a handle with .rate and .stop().
  emitter(rate, make) { const e = { rate, make, acc: 0, alive: true, stop() { this.alive = false; } }; this.emitters.push(e); return e; }

  update(dt) {
    for (const e of this.emitters) { if (!e.alive) continue; e.acc += e.rate * dt; while (e.acc >= 1) { e.acc -= 1; this.spawn(e.make()); } }
    this.emitters = this.emitters.filter(e => e.alive);
    let n = 0;
    const live = this.live;
    for (let i = live.length - 1; i >= 0; i--) {
      const p = live[i];
      p.age += dt;
      if (p.age >= p.life) { live[i] = live[live.length - 1]; live.pop(); continue; }
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy = p.vy * d - p.g * dt; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.spin += p.vs * dt;
      if (p.floor !== undefined && p.y < p.floor) { p.y = p.floor; p.vy = -p.vy * 0.35; p.vx *= 0.6; p.vz *= 0.6; }
    }
    for (const p of live) {
      const k = p.age / p.life, a = Math.min(1, k / p.fadeIn) * (1 - k) * (1 - k * 0.2);
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.tint[n * 4] = p.c0.r + (p.c1.r - p.c0.r) * k; this.tint[n * 4 + 1] = p.c0.g + (p.c1.g - p.c0.g) * k; this.tint[n * 4 + 2] = p.c0.b + (p.c1.b - p.c0.b) * k;
      this.tint[n * 4 + 3] = a * p.a; this.size[n] = p.s0 + (p.s1 - p.s0) * k; this.spin[n] = p.spin; n++;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    for (const k of ['position', 'tint', 'size', 'spin']) g.attributes[k].needsUpdate = true;
  }
  dispose() { this.points.geometry.dispose(); this.material.dispose(); }
}

const WHITE = new THREE.Color(1, 1, 1);
const rnd = (a, b) => a + Math.random() * (b - a);
const col = c => (c instanceof THREE.Color ? c : new THREE.Color(c));
function dir(spread = 1, up = 1) {            // random direction, biased upward
  const a = rnd(0, Math.PI * 2), e = rnd(0.15, 1);
  return { x: Math.cos(a) * (1 - e * 0.6) * spread, y: e * up, z: Math.sin(a) * (1 - e * 0.6) * spread };
}

// Presets. `sys` is a ParticleSystem using the matching sprite; `o` overrides the defaults.
export const presets = {
  // Fast bright streaks that arc and die: lock breaking, metal hits, win flashes. Additive, spark sprite.
  sparks(sys, at, o = {}) {
    const { count = 60, power = 4, color = '#ffd27a', hot = '#ffffff', life = 0.9, size = 0.09, gravity = 6, intensity = 1 } = o;
    const c0 = col(hot).multiplyScalar(2.2 * intensity), c1 = col(color).multiplyScalar(1.2 * intensity);
    sys.burst(count, () => { const d = dir(1, 1.2), s = rnd(0.35, 1) * power; return { x: at.x, y: at.y, z: at.z, vx: d.x * s, vy: d.y * s, vz: d.z * s, life: rnd(0.4, 1) * life, s0: size * rnd(0.6, 1.4), s1: size * 0.2, c0, c1, g: gravity, drag: 1.2, floor: o.floor }; });
  },
  // Soft expanding puff: dust kicked up, smoke after a burst. Normal blending, smoke sprite.
  puff(sys, at, o = {}) {
    const { count = 26, power = 1.6, color = '#b9a58a', life = 2.2, size = 0.9, rise = 0.5, alpha = 0.5, ring = true } = o;
    const c0 = col(color), c1 = col(color).multiplyScalar(0.6);
    sys.burst(count, i => { const a = (i / count) * Math.PI * 2 + rnd(-0.2, 0.2), s = rnd(0.5, 1) * power;
      return { x: at.x + Math.cos(a) * 0.2, y: at.y + rnd(0, 0.15), z: at.z + Math.sin(a) * 0.2, vx: Math.cos(a) * s * (ring ? 1 : rnd(0, 1)), vy: rnd(0.1, 1) * rise, vz: Math.sin(a) * s * (ring ? 1 : rnd(0, 1)),
        life: rnd(0.6, 1) * life, s0: size * 0.35, s1: size * rnd(1, 1.8), c0, c1, a: alpha, drag: 1.8, vs: rnd(-0.6, 0.6), fadeIn: 0.15 }; });
  },
  // Slow drifting motes in a volume: dust in a light shaft. Additive, soft sprite. Returns the emitter.
  motes(sys, box, o = {}) {
    const { rate = 14, color = '#cfe0ff', size = 0.035, life = 6, drift = 0.06, intensity = 0.8 } = o;
    const c = col(color).multiplyScalar(intensity);
    return sys.emitter(rate, () => ({ x: rnd(box.min.x, box.max.x), y: rnd(box.min.y, box.max.y), z: rnd(box.min.z, box.max.z), vx: rnd(-1, 1) * drift, vy: rnd(-0.3, 1) * drift, vz: rnd(-1, 1) * drift, life: rnd(0.6, 1) * life, s0: size * rnd(0.5, 1.6), c0: c, fadeIn: 0.3 }));
  },
  // Rising flame tongues and embers for a torch or brazier. Additive, soft sprite. Returns the emitter.
  flame(sys, at, o = {}) {
    const { rate = 34, size = 0.34, height = 0.9, inner = '#fff1b0', outer = '#ff5a12', embers = 0.12, intensity = 1 } = o;
    const c0 = col(inner).multiplyScalar(1.5 * intensity), c1 = col(outer).multiplyScalar(0.9 * intensity), ce = col('#ffb04a').multiplyScalar(2.5 * intensity);
    return sys.emitter(rate, () => (Math.random() < embers
      ? { x: at.x + rnd(-0.05, 0.05), y: at.y + 0.1, z: at.z + rnd(-0.05, 0.05), vx: rnd(-0.25, 0.25), vy: rnd(0.8, 1.6), vz: rnd(-0.25, 0.25), life: rnd(0.8, 1.8), s0: 0.03, s1: 0.012, c0: ce, c1: c1, g: -0.2, drag: 0.4 }
      : { x: at.x + rnd(-0.06, 0.06), y: at.y, z: at.z + rnd(-0.06, 0.06), vx: rnd(-0.08, 0.08), vy: height * rnd(0.8, 1.3), vz: rnd(-0.08, 0.08), life: rnd(0.45, 0.8), s0: size * rnd(0.8, 1.2), s1: size * 0.25, c0, c1, drag: 0.6, fadeIn: 0.2 }));
  },
  // Tiny glints that pop on and off around a surface: gold twinkling at rest. Additive, spark sprite. Returns the emitter.
  twinkle(sys, pick, o = {}) {
    const { rate = 5, size = 0.2, color = '#fff3c4', intensity = 1.6 } = o;
    const c = col(color).multiplyScalar(intensity);
    return sys.emitter(rate, () => { const p = pick(); return { x: p.x, y: p.y, z: p.z, life: rnd(0.35, 0.7), s0: size * 0.2, s1: size * rnd(0.7, 1.3), c0: c, vs: rnd(-2, 2), fadeIn: 0.45 }; });
  },
  // A column of glowing motes streaming upward: treasure light pouring out of a chest. Returns the emitter.
  fountain(sys, at, o = {}) {
    const { rate = 60, width = 0.35, speed = 2.6, color = '#ffd27a', size = 0.07, life = 1.4, intensity = 1.5 } = o;
    const c0 = col('#ffffff').multiplyScalar(intensity), c1 = col(color).multiplyScalar(intensity);
    return sys.emitter(rate, () => ({ x: at.x + rnd(-1, 1) * width, y: at.y, z: at.z + rnd(-1, 1) * width * 0.6, vx: rnd(-0.3, 0.3), vy: speed * rnd(0.6, 1.2), vz: rnd(-0.3, 0.3), life: rnd(0.5, 1) * life, s0: size * rnd(0.6, 1.5), s1: size * 0.3, c0, c1, drag: 0.5, fadeIn: 0.1 }));
  },
};
