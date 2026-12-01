// Chip Thief - the stage. Real-time three.js scene on the studio library: a kiosk with lighting baked
// in Cycles for two moods (golden hour and dusk), gold and bulbs lit by HDR maps of the same scene,
// reels of Cycles-rendered symbols, and a rigged gull driven bone by bone.
// The stage only shows what the engine decided; it never decides an outcome.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Ticker, ease, lerp, clamp, damp, smoothstep } from 'studio/core/timeline.js';
import { QualityGovernor, FrameStats, detectDevice, pickTier } from 'studio/core/quality.js';
import { createStage as createRenderStage, loadGLB } from 'studio/render/stage.js';
import { ParticleSystem, SPRITES, presets } from 'studio/vfx/particles.js';
import { Shake } from 'studio/vfx/effects.js';
import { sfx, panAt } from './sound.js?v=20261201160816';

export { ease };
const CELL_H = 1.5, TOP = CELL_H * 1.5, BOTTOM = -TOP, SYM = 1.7;
let CELL_W = 2.22;                 // set from the kiosk artwork's reel window once it has loaded
const CLIP = [new THREE.Plane(new THREE.Vector3(0, -1, 0), TOP), new THREE.Plane(new THREE.Vector3(0, 1, 0), -BOTTOM)];
const reelX = r => (r - 2) * CELL_W, rowY = row => (1 - row) * CELL_H;
const rnd = (a, b) => a + Math.random() * (b - a);
const V = new THREE.Vector3(), V2 = new THREE.Vector3(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), Q3 = new THREE.Quaternion(), E = new THREE.Euler();
const A = './assets/', GULLS = '../../../studio/library/characters/chip-gull-v2/';

export async function createStage(canvas, { label, filler, onProgress = () => {} }) {
  const params = new URLSearchParams(location.search);
  const device = detectDevice();
  const governor = new QualityGovernor({ tier: params.get('tier') || pickTier(device), locked: params.has('tier'), onChange: () => { rs.resize(); fit(); } });
  const ticker = new Ticker();
  const rs = createRenderStage(canvas, { governor, exposure: 1.0, bloom: { strength: 0.2, radius: 0.5, threshold: 1.05 }, fov: 30 });
  const { scene, camera, renderer } = rs;
  renderer.localClippingEnabled = true;
  camera.far = 1200; camera.updateProjectionMatrix();
  renderer.toneMapping = THREE.NeutralToneMapping;      // keeps the colours of the rendered symbols and bakes as authored
  const low = governor.tier.textureScale < 1, symDir = A + 'symbols/' + (low ? '256/' : '384/');
  const texLoader = new THREE.TextureLoader();
  const loadTex = (url, srgb = true) => texLoader.loadAsync(url).then(t => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; });
  let done = 0; const TOTAL = 9;
  const step = p => p.then(v => { onProgress(++done / TOTAL); return v; });

  // ---------- load ----------
  const NAMES = ['10', 'J', 'Q', 'K', 'A', 'FLIP', 'BUCK', 'DECK', 'HUT', 'WILD', 'SCAT', 'GULL', 'FOOD1', 'FOOD2', 'FOOD3', 'FOOD5', 'FOOD10', 'FOOD25', 'FOOD50', 'FOOD100', 'FOOD1000'];
  const [tallDay, tallDusk, skyDay, skyDusk, hdrDay, hdrDusk, perchedGltf, flyingGltf, wideInfo, tallInfo, symFit, ...symTex] = await Promise.all([
    step(loadTex(A + 'scene_tall_day.webp')), step(loadTex(A + 'scene_tall_dusk.webp')),
    step(loadTex(A + 'scene_day.webp')), step(loadTex(A + 'scene_dusk.webp')),
    step(new HDRLoader().loadAsync(A + 'env_day.hdr')), step(new HDRLoader().loadAsync(A + 'env_dusk.hdr')),
    step(loadGLB(GULLS + 'gull_perched.glb')), step(loadGLB(GULLS + 'gull_flying.glb')),
    fetch(A + 'scene.json').then(r => r.json()), fetch(A + 'scene_tall.json').then(r => r.json()), fetch(A + 'symbols/fit.json').then(r => r.json()),
    ...NAMES.map(n => loadTex(symDir + n + '.webp')),
  ]);
  onProgress(1);
  // two paintings of the same scene: wide for landscape screens, tall for portrait. fit() picks one.
  const LAYOUTS = { wide: { info: wideInfo, day: skyDay, dusk: skyDusk }, tall: { info: tallInfo, day: tallDay, dusk: tallDusk } };
  let sceneLayout = null, info = wideInfo, PLANE = info.plane, GULL_TOP = 0;
  CELL_W = info.cellW;
  const symbolTex = Object.fromEntries(NAMES.map((n, i) => [n, symTex[i]]));
  const pm = new THREE.PMREMGenerator(renderer);
  const envs = [hdrDay, hdrDusk].map(h => { h.mapping = THREE.EquirectangularReflectionMapping; const t = pm.fromEquirectangular(h).texture; h.dispose(); return t; });
  pm.dispose();
  scene.environment = envs[0];

  // ---------- mood: 0 golden hour, 1 dusk ----------
  const mood = { v: 0 };
  const moodU = { mood: { value: 0 } };

  // The scene is one painting: kiosk and harbour together, with a night version cross-faded for Feeding
  // Frenzy. The reels are drawn over its empty window. Where the picture cannot fill the screen (tall
  // phones, or when room is needed above the sign for the gull) a blurred, darkened copy fills the rest
  // and the picture's edges are feathered into it.
  const SCENE_Z = -0.3;
  const sceneU = { a: { value: skyDay }, b: { value: skyDusk }, mood: moodU.mood, feather: { value: 0 }, blur: { value: 0 } };
  const sceneFrag = `uniform sampler2D a, b; uniform float mood, feather, blur; varying vec2 vUv;
      void main(){ vec3 c = mix(texture2D(a, vUv, blur).rgb, texture2D(b, vUv, blur).rgb, mood);
        float e = min(min(vUv.x, 1.0 - vUv.x) * 1.8, min(vUv.y, 1.0 - vUv.y));
        float alpha = mix(1.0, smoothstep(0.0, 0.07, e), feather);
        if (blur > 0.5) { c *= 0.5; alpha = 1.0; }
        gl_FragColor = vec4(c, alpha);
        #include <colorspace_fragment>
      }`;
  const sceneVert = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
  const fillPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ depthWrite: false, uniforms: { ...sceneU, feather: { value: 0 }, blur: { value: 5.5 } }, vertexShader: sceneVert, fragmentShader: sceneFrag }));
  fillPlane.renderOrder = -11; fillPlane.frustumCulled = false;
  const scenePlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: sceneU, vertexShader: sceneVert, fragmentShader: sceneFrag }));
  scenePlane.renderOrder = -10;
  scene.add(fillPlane, scenePlane);

  // halos on every bulb, which chase and twinkle (the bulbs themselves are one merged mesh)
  const haloTex = SPRITES.soft();
  let bulbPos = [], haloSize = new Float32Array(0);
  const haloGeo = new THREE.BufferGeometry();
  function setBulbs() {
    bulbPos = info.bulbs.map(b => new THREE.Vector3(b[0], b[1], -0.1));
    haloSize = new Float32Array(bulbPos.length).fill(1);
    haloGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bulbPos.flatMap(p => [p.x, p.y, p.z])), 3));
    haloGeo.setAttribute('k', new THREE.BufferAttribute(haloSize, 1));
  }
  setBulbs();
  const haloMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: haloTex }, scale: { value: 600 }, color: { value: new THREE.Color('#ffb85a') }, power: { value: 0.5 } },
    vertexShader: 'attribute float k; varying float vk; uniform float scale; void main(){ vk = k; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = (0.34 + 0.3 * k) * scale / -mv.z; gl_Position = projectionMatrix * mv; }',
    fragmentShader: `uniform sampler2D map; uniform vec3 color; uniform float power; varying float vk;
      void main(){ float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(color * a * power * (0.35 + vk), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const halos = new THREE.Points(haloGeo, haloMat); halos.frustumCulled = false; halos.renderOrder = 7;
  scene.add(halos);
  let chase = 0;                                   // seconds of fast bulb chase left (wins)

  // lights for the gull and anything else that moves
  // The painting's sun sets low on the right behind the kiosk: warm key from the right, hot rim from behind, violet sky fill from the left.
  const sun = new THREE.DirectionalLight('#ffb878', 2.0); sun.position.set(8, 3.5, 7);
  const rim = new THREE.DirectionalLight('#ff7a3c', 3.2); rim.position.set(7, 3, -6);
  const fill = new THREE.DirectionalLight('#8f8cff', 0.7); fill.position.set(-7, 4, 5);
  const under = new THREE.PointLight('#ffb060', 0, 14, 1.6); under.position.set(0, 2.2, 3.2);     // bulb glow at dusk
  const winLight = new THREE.PointLight('#ffd76a', 0, 16, 1.6); winLight.position.set(0, 0, 3.4);
  scene.add(sun, rim, fill, under, winLight);

  const gullGlow = { set value(v) { for (const m of gullMats) m.emissiveIntensity = v; } };
  function applyMood() {
    const k = mood.v;
    moodU.mood.value = k;
    scene.environment = k < 0.5 ? envs[0] : envs[1];
    scene.environmentIntensity = (0.55 + 0.6 * Math.abs(k - 0.5) * 2) * lerp(1.0, 1.25, k);
    sun.intensity = lerp(2.0, 0.15, k); sun.color.set('#ffb878').lerp(new THREE.Color('#8fa0ff'), k);
    rim.intensity = lerp(3.2, 1.6, k); rim.color.set('#ff7a3c').lerp(new THREE.Color('#d05cff'), k);
    fill.intensity = lerp(0.7, 0.5, k); fill.color.set('#8f8cff').lerp(new THREE.Color('#5a66ff'), k);
    under.intensity = lerp(5, 12, k);                // the frame's bulbs light the bird from below, day and night
    gullGlow.value = lerp(0.2, 0.14, k);
    haloMat.uniforms.power.value = lerp(0.14, 0.22, k);
    rs.bloom.strength = lerp(0.2, 0.26, k);
  }

  // ---------- reels ----------
  const reelRoot = new THREE.Group(); scene.add(reelRoot);
  const quad = new THREE.PlaneGeometry(1, 1);
  const symMat = new Map();
  function matFor(name) {
    let m = symMat.get(name);
    if (!m) { m = new THREE.MeshBasicMaterial({ map: symbolTex[name], transparent: true, depthWrite: false, clippingPlanes: CLIP, toneMapped: false }); symMat.set(name, m); }
    return m;
  }
  const shadowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(0,0,0,.55)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, clippingPlanes: CLIP });
  const glowMat = new THREE.MeshBasicMaterial({ map: haloTex, color: '#ffc45a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, clippingPlanes: CLIP, opacity: 0 });
  const badgeCache = new Map();
  function badge(text, gold) {
    const key = text + gold;
    let mat = badgeCache.get(key);
    if (!mat) {
      const c = document.createElement('canvas'); c.width = 256; c.height = 96;
      const g = c.getContext('2d');
      const grad = g.createLinearGradient(0, 0, 0, 96);
      grad.addColorStop(0, gold ? '#8a5200' : '#1a2f66'); grad.addColorStop(1, gold ? '#4a2a00' : '#0b1736');
      g.fillStyle = grad; g.beginPath(); g.roundRect(5, 5, 246, 86, 43); g.fill();
      g.strokeStyle = '#ffcf6b'; g.lineWidth = 6; g.stroke();
      g.fillStyle = gold ? '#ffe9a0' : '#fff6e0'; g.font = `800 ${text.length > 6 ? 44 : 54}px "Segoe UI", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, 128, 51);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, clippingPlanes: CLIP, toneMapped: false });
      badgeCache.set(key, mat);
    }
    const m = new THREE.Mesh(quad, mat); m.scale.set(1.08, 0.4, 1); m.position.set(0, -0.5, 0.06); m.renderOrder = 4; m.userData.badge = true;
    return m;
  }
  // Every symbol is scaled and centred from its measured artwork so it stays inside its own cell:
  // plain symbols in a box 1.85 x 1.3, food in 1.6 x 0.95 above its value plaque (cells are about 2.2 x 1.5).
  function fitArt(art, name, food) {
    const [w, h, cx, cy] = symFit[name] || [0.77, 0.76, 0, 0];
    const s = food ? Math.min(1.6 / w, 0.95 / h, 1.9) : Math.min(1.85 / w, 1.3 / h, 1.8);
    art.userData.s = s; art.scale.setScalar(s); art.position.set(-cx * s, cy * s + (food ? 0.17 : 0), 0);
  }
  function newSymbol(cell) {
    const h = new THREE.Group(), name = cell.s === 'FOOD' ? 'FOOD' + cell.v : cell.s;
    const sh = new THREE.Mesh(quad, shadowMat); sh.scale.set(1.3, 0.3, 1); sh.position.set(0.04, -0.58, -0.04); sh.renderOrder = 1;
    const gl = new THREE.Mesh(quad, glowMat.clone()); gl.scale.setScalar(2.3); gl.position.z = -0.03; gl.renderOrder = 2; gl.visible = false;
    const art = new THREE.Mesh(quad, matFor(name)); art.renderOrder = 3; fitArt(art, name, cell.s === 'FOOD');
    h.add(sh, gl, art);
    if (cell.s === 'FOOD') h.add(badge(label(cell.v), cell.v >= 1000));
    h.userData = { cell, art, glow: gl, shadow: sh };
    return h;
  }
  const SPEED = 25;
  const reels = [0, 1, 2, 3, 4].map(r => {
    const reel = { r, holders: [], scroll: 0, speed: 0, spinning: false, queue: null, bounce: 0, landed: null };
    for (let k = 0; k < 5; k++) { const h = newSymbol(filler()); reel.holders.push(h); reelRoot.add(h); }
    return reel;
  });
  function layout(reel) {
    const blur = reel.spinning ? Math.min(1, reel.speed / SPEED) : 0;
    reel.holders.forEach((h, k) => { h.position.set(reelX(reel.r), (2 - k) * CELL_H - reel.scroll + reel.bounce, 0); h.scale.set(1 - blur * 0.06, 1 + blur * 0.3, 1); });
  }
  function dropHolder(h) { reelRoot.remove(h); h.userData.glow.material.dispose(); }
  function recycle(reel, cell) { dropHolder(reel.holders.pop()); const h = newSymbol(cell); reel.holders.unshift(h); reelRoot.add(h); }
  function updateReel(reel, dt) {
    if (reel.spinning) {
      reel.speed = Math.min(SPEED, reel.speed + dt * 110);
      reel.scroll += reel.speed * dt;
      while (reel.scroll >= CELL_H) {
        reel.scroll -= CELL_H;
        recycle(reel, reel.queue && reel.queue.length ? reel.queue.shift() : filler());
        if (reel.queue && !reel.queue.length) {
          reel.spinning = false; reel.queue = null; reel.scroll = 0; reel.speed = 0;
          ticker.tween(0.36, (v, k) => { reel.bounce = -0.28 * Math.sin(Math.PI * k) * (1 - k); }, ease.linear);
          reel.landed && reel.landed();
          break;
        }
      }
    }
    layout(reel);
  }
  reels.forEach(layout);
  const holderAt = (reel, row) => reels[reel].holders[row + 1];
  const cellPos = (reel, row, z = 0) => new THREE.Vector3(reelX(reel), rowY(row), z);

  // ---------- particles ----------
  const P_ = governor.tier.particles;
  const sparks = new ParticleSystem({ max: Math.floor(700 * P_) + 150, blending: 'add', texture: SPRITES.spark(), depthTest: false });
  const puffs = new ParticleSystem({ max: Math.floor(160 * P_) + 40, blending: 'normal', texture: SPRITES.smoke(), depthTest: false });
  scene.add(puffs.object, sparks.object);
  function burst(pos, color = '#ffd76a', n = 26, power = 3.2) {
    presets.sparks(sparks, pos, { count: Math.ceil(n * P_) + 3, power, color, size: 0.2, life: 0.9, gravity: 5 });
  }
  function feathers(pos) { presets.puff(puffs, pos, { count: Math.ceil(7 * P_) + 3, power: 1.1, size: 0.7, color: '#ffffff', alpha: 0.55, life: 0.7, ring: false, rise: 0.6 }); }

  // ---------- win lines ----------
  const lineGroup = new THREE.Group(); scene.add(lineGroup);
  const lineCols = ['#ffd23f', '#ff7db5', '#5fe3ff', '#9cff6b', '#ffa14a'];
  function showLines(lines, d = 1.5) {
    const made = lines.map((l, i) => {
      const pts = l.rows.map((row, r) => new THREE.Vector3(reelX(r), rowY(row), 0.3));
      pts.unshift(new THREE.Vector3(reelX(0) - CELL_W * 0.5, rowY(l.rows[0]), 0.3)); pts.push(new THREE.Vector3(reelX(4) + CELL_W * 0.5, rowY(l.rows[4]), 0.3));
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.12), 80, 0.045, 8),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(lineCols[i % 5]).multiplyScalar(1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false }));
      m.renderOrder = 8; lineGroup.add(m); return m;
    });
    return ticker.tween(d, (v, k) => { const o = Math.min(1, k * 8, (1 - k) * 5) * (0.7 + 0.3 * Math.sin(k * d * 14)); made.forEach(m => { m.material.opacity = o; }); }, ease.linear)
      .then(() => made.forEach(m => { lineGroup.remove(m); m.geometry.dispose(); m.material.dispose(); }));
  }
  function celebrate(cells, big = false) {
    const seen = new Set();
    chase = Math.max(chase, big ? 2.2 : 1.4);
    return Promise.all(cells.map(({ reel, row }) => {
      const key = reel + ':' + row;
      if (seen.has(key)) return null;
      seen.add(key);
      const h = holderAt(reel, row), u = h.userData;
      u.glow.visible = true;
      return ticker.tween(big ? 1.3 : 1.0, (v, k) => {
        const s = 1 + Math.sin(k * Math.PI) * 0.16 + Math.sin(k * Math.PI * 4) * 0.035;
        u.art.scale.setScalar(u.art.userData.s * s); u.art.rotation.z = Math.sin(k * Math.PI * 4) * 0.05 * (1 - k);
        u.glow.material.opacity = Math.sin(k * Math.PI) * 0.75; u.glow.rotation.z = k * 2;
      }, ease.linear).then(() => { u.glow.visible = false; u.art.rotation.z = 0; });
    }));
  }

  // ---------- the gull ----------
  const PERCH_Z = -0.22, YAW = 0.42, FLY = 2.0; let GS = 2.5, BODY = GS * 0.44;   // BODY: height of the body centre above the feet
  // the gull stands on the kiosk roof above its reel (heights measured from the painting)
  const perchY = r => info.perch[r], perchX = r => reelX(r) + (info.perchX ? info.perchX[r] : 0);
  const gullMats = new Set();
  const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
  for (const g of [perchedGltf, flyingGltf]) g.scene.traverse(o => { if (o.isMesh) { o.frustumCulled = false; o.material.transparent = false; o.material.depthWrite = true; o.material.depthTest = true; o.material.alphaTest = 0; o.material.side = THREE.FrontSide; o.renderOrder = 6;
    o.material.envMapIntensity = 0.7; o.material.roughness = 0.8; o.material.metalness = 0; o.material.emissive = new THREE.Color('#ffffff'); o.material.emissiveMap = o.material.map; o.material.emissiveIntensity = 0.2; o.material.emissive.set('#ffe6cf'); gullMats.add(o.material); } });
  const flyCap = () => GULL_TOP - GS * 0.42;      // highest the flying bird's body may go and stay on screen
  class Gull {
    constructor() {
      this.root = new THREE.Group();
      this.perched = cloneSkinned(perchedGltf.scene); this.flying = cloneSkinned(flyingGltf.scene);
      this.perched.scale.setScalar(GS); this.flying.scale.setScalar(GS * FLY); this.flying.visible = false;
      this.root.add(this.perched, this.flying);
      // soft contact shadow on the roof under the feet
      this.shadow = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ map: haloTex, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
      this.shadow.rotation.y = -YAW; this.shadow.position.set(0, 0.03, -0.2); this.shadow.renderOrder = 1; this.root.add(this.shadow);
      this.pb = this._bones(this.perched); this.fb = this._bones(this.flying);
      // The flying model was generated from the perched bird's design, so head and body match once it is drawn at FLY
      // times the perched scale; the wings are shortened a little so the spread bird stays in proportion to the kiosk.
      for (const n of ['wing_a1', 'wing_b1']) if (this.fb[n]) this.fb[n].bone.scale.setScalar(0.85);
      this.root.updateWorldMatrix(true, true);
      this.pb.beak = this.pb.head.bone.worldToLocal(this.perched.localToWorld(new THREE.Vector3(0, 0.815, 0.335)));
      this.fb.beak = this.fb.head.bone.worldToLocal(this.flying.localToWorld(new THREE.Vector3(0, 0.135, 0.225)));
      this.p = { squash: 0, lean: 0, headPitch: 0.1, headYaw: 0, headTilt: 0, shake: 0, grow: 1, flap: 0, flapSpeed: 15, pitch: 0, bank: 0, tuck: 1, tail: 0 };
      this.t = rnd(0, 20); this.phase = rnd(0, 6); this.look = null; this.hy = 0; this.hp = 0.1; this.ihy = 0; this.ihp = 0.1; this.next = rnd(0.4, 1.6);
      this.home = new THREE.Vector3(); this.carry = null;
      this.root.rotation.y = YAW;
    }
    _bones(model) {
      const map = {};
      model.traverse(o => { if (o.isBone) map[o.name] = { bone: o, rest: o.quaternion.clone(), restPos: o.position.clone() }; });
      map._model = model;
      return map;
    }
    // Rotate a bone from its rest pose by angles about the model's own axes (x pitch, y yaw, z roll).
    _turn(set, name, x, y, z) {
      const b = set[name]; if (!b) return;
      const bone = b.bone;
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(Q); set._model.getWorldQuaternion(Q2);
      Q3.setFromEuler(E.set(x, y, z, 'YXZ'));
      // local = inv(parentWorld) * modelWorld * R * inv(modelWorld) * parentWorld * rest
      bone.quaternion.copy(Q).invert().multiply(Q2).multiply(Q3).multiply(Q2.clone().invert()).multiply(Q).multiply(b.rest);
    }
    place(x, y, z) { this.home.set(x, y, z); this.root.position.copy(this.home); this.root.rotation.set(0, YAW, 0); }
    setFlying(on) { if (this.flying.visible === on) return; this.flying.visible = on; this.perched.visible = !on;
      if (on) { this.p.grow = 0.8; ticker.to(this.p, { grow: 1 }, 0.16, ease.out); }      // wings unfold rather than pop
      feathers(this.root.position.clone().add(V.set(0, 0.7, 0.3))); }
    get beak() { const set = this.flying.visible ? this.fb : this.pb; set.head.bone.updateWorldMatrix(true, false); return set.head.bone.localToWorld(set.beak.clone()); }

    update(dt) {
      const p = this.p; this.t += dt; this.phase += dt * p.flapSpeed;
      const t = this.t, sh = p.shake * Math.sin(t * 44);
      this.shadow.visible = !this.flying.visible; this.shadow.scale.set(GS * 0.85, GS * 0.2, 1);
      if (!this.flying.visible) {
        this.next -= dt;
        if (this.next <= 0) { this.ihy = rnd(-0.9, 0.9); this.ihp = rnd(-0.1, 0.4); this.next = rnd(0.8, 2.8); }
        let ty = this.ihy, tp = this.ihp;
        if (this.look) {
          this.root.updateWorldMatrix(true, false);
          V.copy(this.look); this.root.worldToLocal(V); V.y -= 2.1; V.z -= 0.5;
          ty = clamp(Math.atan2(V.x, V.z), -1.5, 1.5); tp = clamp(-Math.atan2(V.y, Math.hypot(V.x, V.z)), -0.7, 1.0);
        }
        const snap = 1 - Math.exp(-dt * 15);
        this.hy += (ty - this.hy) * snap; this.hp += (tp - this.hp) * snap;
        const breathe = Math.sin(t * 2.1) * 0.012;
        this.perched.scale.set(GS * (1 + p.squash * 0.45), GS * (1 - p.squash + breathe), GS * (1 + p.squash * 0.45));
        this._turn(this.pb, 'body', p.lean + sh * 0.04, sh * 0.05, sh * 0.06);
        this._turn(this.pb, 'neck', (this.hp + p.headPitch) * 0.4, this.hy * 0.4, 0);
        this._turn(this.pb, 'head', (this.hp + p.headPitch) * 0.6, this.hy * 0.6 + sh * 0.12, p.headTilt + Math.sin(t * 0.9) * 0.03);
        this._turn(this.pb, 'tail', p.tail + Math.sin(t * 2.6) * 0.03, sh * 0.2, 0);
      } else {
        this.flying.scale.setScalar(GS * FLY * p.grow);
        const f = Math.sin(this.phase) * p.flap, f2 = Math.sin(this.phase - 0.9) * p.flap;
        this._turn(this.fb, 'body', p.pitch, 0, p.bank);
        this._turn(this.fb, 'head', -p.pitch * 0.5, 0, 0);
        this._turn(this.fb, 'wing_a1', 0, 0, 0.12 + f * 0.75); this._turn(this.fb, 'wing_a2', 0, 0, f2 * 0.5);
        this._turn(this.fb, 'wing_b1', 0, 0, -0.12 - f * 0.75); this._turn(this.fb, 'wing_b2', 0, 0, -f2 * 0.5);
        this._turn(this.fb, 'leg_a', -p.tuck * 0.7, 0, 0); this._turn(this.fb, 'leg_b', -p.tuck * 0.7, 0, 0);
        this._turn(this.fb, 'tail', Math.sin(this.phase) * 0.08, 0, 0);
      }
      if (this.carry) { this.carry.position.copy(this.beak); }
    }

    // ---- actions ----
    async hopTo(x, y = this.home.y) {
      const from = this.root.position.x, dist = Math.abs(x - from), dir = Math.sign(x - from) || 1, p = this.p, yFrom = this.home.y;
      this.home.x = x; this.home.y = y;
      await ticker.to(p, { squash: 0.22 }, 0.12, ease.out);
      sfx('hop', { pan: panAt(x) });
      p.squash = 0; this.setFlying(true); p.flap = 0.9; p.flapSpeed = 22; p.tuck = 0.3; p.pitch = -0.15;
      await ticker.tween(0.34 + dist * 0.05, k => {
        this.root.position.set(lerp(from, x, k), Math.min(lerp(yFrom, y, k) + BODY + Math.sin(Math.PI * k) * (0.6 + dist * 0.08), flyCap()), this.home.z);
        this.root.rotation.y = YAW + dir * Math.sin(Math.PI * k) * 1.0; p.bank = -dir * Math.sin(Math.PI * k) * 0.35;
      }, ease.inOut);
      this.root.position.copy(this.home); this.root.rotation.y = YAW; p.bank = 0; p.flap = 0;
      this.setFlying(false); sfx('land', { pan: panAt(x) });
      p.squash = 0.24; await ticker.to(p, { squash: 0 }, 0.34, ease.elasticOut);
    }
    // Fly a loop from the perch through `target`; `onGrab` fires as the beak reaches it.
    async swoop(target, onGrab) {
      const p = this.p, P = this.home.clone().add(V.set(0, BODY, 0)), d = target.x < 0 ? -1 : 1;
      const F = new THREE.Vector3(target.x, target.y + 0.25, 1.35);
      const curve = new THREE.CatmullRomCurve3([P, new THREE.Vector3(P.x + 0.9 * d, P.y + 0.15, 1.6), new THREE.Vector3(F.x - 1.6 * d, F.y + 0.8, 2.3), F,
        new THREE.Vector3(F.x + 1.5 * d, F.y + 0.9, 2.2), new THREE.Vector3(P.x + 0.5 * d, P.y + 0.25, 1.4), P], false, 'centripetal');
      this.look = target;
      await ticker.to(p, { squash: 0.24, lean: 0.25 }, 0.14, ease.out);
      sfx('swoop', { pan: panAt(target.x) });
      p.squash = 0; p.lean = 0; this.look = null; this.setFlying(true); p.flapSpeed = 16; p.tuck = 1;
      let grabbed = false;
      await ticker.tween(1.1, k => {
        const u = k < 0.5 ? (ease.in(k / 0.5) + k / 0.5) * 0.25 : 0.5 + (ease.out((k - 0.5) / 0.5) + (k - 0.5) / 0.5) * 0.25;
        curve.getPoint(clamp(u, 0, 1), V); this.root.position.copy(V);
        curve.getTangent(clamp(u, 0.001, 0.999), V2);
        const blend = Math.min(1, k / 0.14, (1 - k) / 0.14);
        const yaw = Math.atan2(V2.x, V2.z);
        this.root.rotation.y = YAW + Math.atan2(Math.sin(yaw - YAW), Math.cos(yaw - YAW)) * blend;
        p.pitch = -Math.asin(clamp(V2.y, -1, 1)) * 0.9 * blend; p.bank = -d * 0.45 * blend * Math.sin(Math.PI * k);
        p.flap = 0.35 + 0.6 * Math.abs(Math.cos(Math.PI * k));
        if (!grabbed && k >= 0.5) { grabbed = true; onGrab && onGrab(this); }
      }, ease.linear);
      this.root.position.copy(this.home); this.root.rotation.y = YAW; p.pitch = 0; p.bank = 0; p.flap = 0;
      this.setFlying(false); sfx('land', { pan: panAt(this.home.x) });
      p.squash = 0.22; ticker.to(p, { squash: 0 }, 0.3, ease.elasticOut);
    }
    async gulp() {
      const p = this.p, food = this.carry;
      sfx('gulp', { pan: panAt(this.home.x) });
      await ticker.to(p, { headPitch: -0.95 }, 0.16, ease.out);
      if (food) { const s = food.scale.x; await ticker.tween(0.22, k => food.scale.setScalar(s * (1 - k)), ease.in); scene.remove(food); this.carry = null; }
      await ticker.to(p, { headPitch: 0.25, squash: 0.1 }, 0.14);
      ticker.to(p, { squash: -0.05, headTilt: 0.3, headPitch: 0 }, 0.2, ease.backOut);
      await ticker.wait(0.32);
      ticker.to(p, { squash: 0, headTilt: 0 }, 0.3);
    }
    async squawk(target) {
      const p = this.p, y0 = this.home.y;
      this.look = target;
      await ticker.wait(0.16);
      sfx('squawk', { pan: panAt(this.home.x) });
      ticker.to(p, { shake: 1, lean: 0.3, tail: -0.5 }, 0.08);
      await ticker.tween(0.6, k => { this.root.position.y = y0 + Math.abs(Math.sin(k * Math.PI * 3)) * 0.16; }, ease.linear);
      this.root.position.y = y0; this.look = null;
      await ticker.to(p, { shake: 0, lean: 0, tail: 0 }, 0.2);
    }
    async cheer(d = 0.9) {
      const p = this.p, y0 = this.home.y;
      sfx('cheer', { pan: panAt(this.home.x) });
      this.setFlying(true); p.flap = 0.85; p.flapSpeed = 20; p.tuck = 0.2; p.pitch = -0.5;
      await ticker.tween(d, k => { this.root.position.y = Math.min(y0 + BODY + 0.1 + Math.abs(Math.sin(k * Math.PI * 2)) * 0.35, flyCap()); }, ease.linear);
      this.root.position.y = y0; p.flap = 0; p.pitch = 0; this.setFlying(false);
      p.squash = 0.2; await ticker.to(p, { squash: 0 }, 0.3, ease.elasticOut);
    }
    async flyTo(from, dest, d = 0.9, land = true) {
      const p = this.p;
      const mid = from.clone().lerp(dest, 0.5); mid.y = Math.min(mid.y + 1.3, flyCap()); mid.z = Math.max(from.z, dest.z) + 1.4;
      const end = land ? dest.clone().add(new THREE.Vector3(0, BODY, 0)) : dest.clone();
      const curve = new THREE.QuadraticBezierCurve3(from.clone(), mid, end);
      this.setFlying(true); p.flap = 0.9; p.flapSpeed = 18; p.tuck = 1;
      sfx('hop', { pan: panAt(from.x) });
      await ticker.tween(d, (v, k) => {
        curve.getPoint(v, V); this.root.position.copy(V); curve.getTangent(clamp(v, 0.001, 0.999), V2);
        const blend = land ? Math.min(1, (1 - k) / 0.2) : 1, yaw = Math.atan2(V2.x, V2.z);
        this.root.rotation.y = YAW + Math.atan2(Math.sin(yaw - YAW), Math.cos(yaw - YAW)) * blend;
        p.pitch = -Math.asin(clamp(V2.y, -1, 1)) * 0.7 * blend;
      }, ease.inOut);
      if (!land) return;
      this.home.copy(dest); this.root.position.copy(dest); this.root.rotation.y = YAW; p.flap = 0; p.pitch = 0;
      this.setFlying(false); sfx('land', { pan: panAt(dest.x) });
      p.squash = 0.22; ticker.to(p, { squash: 0 }, 0.3, ease.elasticOut);
    }
  }
  const gulls = new Map(), extras = new Set();
  function addGull(reel) { const g = new Gull(); g.place(perchX(reel), perchY(reel), PERCH_Z); scene.add(g.root); gulls.set(reel, g); return g; }

  // ---------- camera ----------
  const cam = { push: 0, px: 0, py: 0 }, shake = new Shake();
  let insetTop = 0, insetBottom = 0, camBase = new THREE.Vector3(0, 1, 30), sx = 0, sy = 0;
  function setLayout(name) {
    if (sceneLayout === name) return;
    sceneLayout = name; const L = LAYOUTS[name];
    info = L.info; PLANE = info.plane; CELL_W = info.cellW;
    sceneU.a.value = L.day; sceneU.b.value = L.dusk;
    scenePlane.scale.set(PLANE.w, PLANE.h, 1); scenePlane.position.set(PLANE.x, PLANE.y, SCENE_Z);
    GS = name === 'tall' ? 2.9 : 2.5; BODY = GS * 0.44;          // the bird is drawn larger on a phone, where the kiosk is small
    GULL_TOP = Math.max(...info.perch) + GS * 0.97 + 0.04;
    setBulbs();
    for (const g of [...gulls.values(), ...extras]) { g.perched.scale.setScalar(GS); g.flying.scale.setScalar(GS * FLY); }
    for (const [reel, g] of gulls) g.place(perchX(reel), perchY(reel), PERCH_Z);
  }
  function fit() {
    setLayout(camera.aspect < 0.85 ? 'tall' : 'wide');
    const w = rs.width, h = rs.height, tanF = Math.tan(camera.fov * Math.PI / 360);
    const dCover = Math.min(PLANE.h / 2 / tanF, PLANE.w / 2 / (tanF * camera.aspect)) * 0.99;      // picture just fills the view
    // far enough back that the whole kiosk fits across, and that everything from the gull's head down to
    // the bottom of the reel frame fits above the bottom bar
    const top = GULL_TOP + 0.3, low = BOTTOM - 0.42, free = 1 - insetBottom / h;
    // across: the whole kiosk on a wide screen; on a phone held upright only the reel frame, so the reels are as large as the screen allows
    const across = sceneLayout === 'tall' ? info.frameHalfWidth + 0.12 : info.kioskHalfWidth + 0.2;
    const dNeed = Math.max((top - low) / (2 * tanF * free), across / (tanF * camera.aspect));
    // sit exactly as close as that allows: the kiosk is as large as it can be, and scenery beyond it is cropped.
    // Past dCover the picture no longer fills the view and its edges are feathered into the blurred copy.
    const d = dNeed, boxed = d > dCover * 1.01;
    // aim so that span sits centred in the space above the bar, without looking past the picture's top or bottom
    const slack = Math.max(0, PLANE.h / 2 - d * tanF);
    let y = (top + low) / 2 - (insetBottom / 2 / h) * 2 * d * tanF;
    if (slack > 0) y = clamp(y, PLANE.y - slack, PLANE.y + slack);      // (a picture shorter than the view keeps the kiosk centred above the bar instead)
    camBase.set(PLANE.x, y, d + SCENE_Z);
    sceneU.feather.value = boxed ? 1 : 0;
    const fh = 2 * (d + 3) * tanF * 1.3, fw = Math.max(fh * info.aspect, fh * camera.aspect * 1.05);
    fillPlane.scale.set(fw, fw / info.aspect, 1); fillPlane.position.set(PLANE.x, y, SCENE_Z - 2.5);
    for (const s of [sparks, puffs]) s.setViewport(h * governor.dpr, camera.fov);
    haloMat.uniforms.scale.value = h * governor.dpr / (2 * tanF);
  }
  addEventListener('resize', () => { rs.resize(); fit(); });
  addEventListener('pointermove', e => { cam.px = (e.clientX / innerWidth - 0.5) * 2; cam.py = (e.clientY / innerHeight - 0.5) * 2; });

  // ---------- frame ----------
  const frames = new FrameStats();
  let last = performance.now();
  ticker.add((dt, time) => {
    reels.forEach(r => updateReel(r, dt));
    for (const g of gulls.values()) g.update(dt);
    for (const g of extras) g.update(dt);
    sparks.update(dt); puffs.update(dt);
    chase = Math.max(0, chase - dt);
    const speed = chase > 0 ? 14 : 2.2, n = bulbPos.length;
    for (let i = 0; i < n; i++) haloSize[i] = chase > 0 ? (Math.sin(time * speed - i * 0.9) > 0.3 ? 1.5 : 0.25) : 0.75 + 0.25 * Math.sin(time * speed + i * 1.7);
    haloGeo.attributes.k.needsUpdate = true;
    winLight.intensity *= Math.exp(-dt * 2.4);
    shake.update(dt);
    const rm = device.reducedMotion ? 0 : 0.14;      // the scene is one flat painting: only a breath of camera drift
    sx = damp(sx, cam.px, 3, dt); sy = damp(sy, cam.py, 3, dt);
    camera.position.set(camBase.x + (sx * 0.55 + Math.sin(time * 0.31) * 0.12) * rm, camBase.y + (-sy * 0.28 + Math.sin(time * 0.23) * 0.07) * rm, camBase.z * (1 - cam.push * 0.1)).add(shake.offset);
    camera.lookAt(sx * 0.14 * rm, camBase.y + cam.push * 0.25, 0);
    rs.render();
    if (!ticker.manual) { const now = performance.now(), ms = now - last; last = now; if (ms < 250) { frames.push(ms); governor.sample(ms, dt); } }
  });
  applyMood(); fit();
  ticker.start();

  // ---------- public API (what the game flow calls) ----------
  const stage = {
    ticker, governor, device,
    wait: d => ticker.wait(d), tween: (d, fn, e) => ticker.tween(d, fn, e),
    setInsets(top, bottom) { insetTop = top; insetBottom = bottom; rs.resize(); fit(); },
    project(v) { V.copy(v).project(camera); return { x: (V.x * 0.5 + 0.5) * rs.width, y: (-V.y * 0.5 + 0.5) * rs.height }; },
    cellPos, burst, showLines, celebrate, holderAt,
    setGull(reel) { for (const g of gulls.values()) scene.remove(g.root); gulls.clear(); addGull(reel); },
    relabel() { reels.forEach(reel => { const cells = reel.holders.map(h => h.userData.cell); for (let i = 4; i >= 0; i--) recycle(reel, cells[i]); layout(reel); }); },
    flash(i = 6) { winLight.intensity = i * 2.2; chase = Math.max(chase, 1.2); },
    shake(a = 0.12) { if (!device.reducedMotion) shake.kick(a); },
    push(v, d = 0.5) { return ticker.to(cam, { push: v }, d); },
    async startSpin() {
      for (const reel of reels) { ticker.to(reel, { bounce: 0.22 }, 0.12, ease.out).then(() => { reel.bounce = 0; reel.scroll = 0; reel.spinning = true; }); await ticker.wait(0.06); }
    },
    stopReel(r, cells) { const reel = reels[r]; return new Promise(res => { reel.landed = () => { reel.landed = null; res(); }; reel.queue = [cells[2], cells[1], cells[0], filler()]; }); },
    gullsWatch(on) { for (const [reel, g] of gulls) g.look = on ? new THREE.Vector3(reelX(reel), 0.4, 0.4) : null; },
    async hop(from, to) { const g = gulls.get(from); gulls.delete(from); gulls.set(to, g); await g.hopTo(perchX(to), perchY(to)); },
    // The gull on `reel` steals the food at `row`. `onGrab` fires at the moment of the snatch.
    async steal(reel, row, onGrab) {
      const g = gulls.get(reel), h = holderAt(reel, row), pos = cellPos(reel, row, 0.4);
      await g.swoop(pos, () => {
        const u = h.userData;
        h.children.filter(c => c.userData.badge).forEach(c => h.remove(c));
        u.shadow.visible = false; h.remove(u.art);
        const food = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ map: u.art.material.map, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
        food.scale.setScalar(SYM * 0.5); food.renderOrder = 12; scene.add(food); g.carry = food;
        burst(pos, '#fff1b8', 22, 3);
        onGrab && onGrab();
      });
      await g.gulp();
    },
    async miss(cells) {
      await Promise.all([...gulls].map(([reel, g]) => { const near = cells.slice().sort((a, b) => Math.abs(a.reel - reel) - Math.abs(b.reel - reel))[0]; return g.squawk(cellPos(near.reel, near.row, 0.3)); }));
    },
    cheer(d) { return Promise.all([...gulls.values()].map(g => g.cheer(d))); },
    async spawnGull(reel, row, toReel) {
      const h = holderAt(reel, row), from = cellPos(reel, row, 1.0);
      h.visible = false; burst(cellPos(reel, row, 0.5), '#ffffff', 18, 2.6);
      const g = new Gull(); scene.add(g.root);
      if (toReel < 0) { extras.add(g); await g.flyTo(from, new THREE.Vector3(from.x + (from.x < 0 ? -11 : 11), 8, 7), 1.0, false); extras.delete(g); scene.remove(g.root); return; }
      gulls.set(toReel, g);
      await g.flyTo(from, new THREE.Vector3(perchX(toReel), perchY(toReel), PERCH_Z), 0.9);
    },
    async dismissFlock(keep) {
      const leaving = [...gulls].filter(([reel]) => reel !== keep);
      await Promise.all(leaving.map(async ([reel, g], i) => {
        gulls.delete(reel); extras.add(g);
        await ticker.wait(i * 0.12);
        await g.flyTo(g.root.position.clone(), new THREE.Vector3(g.root.position.x + (i % 2 ? 12 : -12), 9, 6), 1.1, false);
        extras.delete(g); scene.remove(g.root);
      }));
    },
    mood(v, d = 1.6) { const s = mood.v; return ticker.tween(d, k => { mood.v = lerp(s, v, k); applyMood(); }, ease.inOut); },
    // test hooks
    async fastForward(seconds, stepSize = 1 / 30) { ticker.manual = true; for (let t = 0; t < seconds; t += stepSize) { ticker.advance(stepSize); await null; } },
    realtime() { ticker.manual = false; last = performance.now(); frames.ms.length = 0; },
    stats() { return { ...frames.summary(), ...rs.info(), tier: governor.tierName, dpr: +governor.dpr.toFixed(2), pixels: [renderer.domElement.width, renderer.domElement.height],
      particles: sparks.live.length + puffs.live.length, gulls: gulls.size, mood: +mood.v.toFixed(2), governor: governor.history,
      heapMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null, gpu: device.gpu }; },
  };
  return stage;
}
