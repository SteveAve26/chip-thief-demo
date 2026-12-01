// studio/web/vfx/effects.js - mesh-based effects: light shafts, shockwave rings, glow cards and
// flickering lights. All are additive, write no depth, and take colour, size and intensity.
import * as THREE from 'three';

const NOISE = `
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }`;

// A cone of "god rays": brightest along the axis and near the source, with slow streaks drifting
// through it. Fades where it meets the camera, so it never clips as a hard edge.
export function lightShaft({ color = '#cfe0ff', top = 0.4, bottom = 1.6, height = 6, intensity = 0.5, streaks = 9 } = {}) {
  const geo = new THREE.CylinderGeometry(top, bottom, height, 40, 1, true);
  geo.translate(0, -height / 2, 0);                         // origin at the source
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, intensity: { value: intensity }, time: { value: 0 }, streaks: { value: streaks }, height: { value: height } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 color; uniform float intensity, time, streaks; varying vec2 vUv; varying vec3 vN; varying vec3 vV; ${NOISE}
      void main(){ float rim = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float s = 0.55 + 0.45 * noise(vec2(vUv.x * streaks + time * 0.05, time * 0.12));
        float fall = smoothstep(0.0, 0.25, vUv.y) * (0.35 + 0.65 * vUv.y) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
        gl_FragColor = vec4(color * intensity * rim * s * fall, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 12; mesh.frustumCulled = false;
  mesh.userData.update = (dt) => { mat.uniforms.time.value += dt; };
  return mesh;
}

// A flat ring that expands and fades: the pressure wave from a burst. Call .fire() to play it.
export function shockwave({ color = '#ffd27a', radius = 3, duration = 0.7, width = 0.18, intensity = 2 } = {}) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, k: { value: 1 }, width: { value: width }, intensity: { value: intensity } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 color; uniform float k, width, intensity; varying vec2 vUv;
      void main(){ float r = length(vUv - 0.5) * 2.0; float ring = smoothstep(k - width, k, r) * (1.0 - smoothstep(k, k + 0.02, r));
        gl_FragColor = vec4(color * intensity * ring * (1.0 - k) * (1.0 - k), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
  mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 11;
  let t = -1;
  mesh.userData.fire = () => { t = 0; mesh.visible = true; };
  mesh.userData.update = (dt) => { if (t < 0) return; t += dt; const k = Math.min(t / duration, 1); mat.uniforms.k.value = 1 - Math.pow(1 - k, 2.2); if (k >= 1) { t = -1; mesh.visible = false; } };
  return mesh;
}

// A camera-facing soft glow, for the bloom of light around a source when real bloom is off.
export function glowCard({ color = '#ffd27a', size = 2, intensity = 1 } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.45)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(color).multiplyScalar(intensity), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(size); s.renderOrder = 13;
  s.userData.setIntensity = v => mat.color.set(color).multiplyScalar(v);
  return s;
}

// Makes a light flicker like fire: two layered sine waves plus a little noise, never fully dark.
export function flicker(light, { base = light.intensity, amount = 0.25, speed = 9 } = {}) {
  let t = Math.random() * 10;
  const f = { base, amount, speed, update(dt) { t += dt; light.intensity = f.base * (1 + f.amount * (Math.sin(t * f.speed) * 0.5 + Math.sin(t * f.speed * 2.3 + 1.7) * 0.3 + (Math.random() - 0.5) * 0.4)); } };
  return f;
}

// Decaying camera shake: add .offset to the camera position each frame after update().
export class Shake {
  constructor() { this.power = 0; this.offset = new THREE.Vector3(); this.t = 0; }
  kick(power = 0.1) { this.power = Math.max(this.power, power); }
  update(dt) { this.t += dt; this.power *= Math.exp(-dt * 6);
    this.offset.set(Math.sin(this.t * 61) * this.power, Math.sin(this.t * 53 + 1.3) * this.power, Math.sin(this.t * 47 + 2.1) * this.power * 0.5); }
}
