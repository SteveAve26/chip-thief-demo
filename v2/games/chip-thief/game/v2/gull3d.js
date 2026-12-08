// Chip Thief V2 - the gulls in real time (ANI-002, ANI-003, ANI-004). A transparent WebGL layer over the game that
// draws the rigged gull models: perched with folded wings, flying with spread wings, swapped inside take-off and
// landing (decision D-022). It is told where each gull stands and where to fly; it decides nothing about results.
//
// Units are screen pixels: an orthographic camera maps the layer one to one, so the stage can place a gull by the
// same numbers it uses for everything else. A gull is `size` pixels tall when perched.
//
//   const layer = await makeGullLayer({ canvas, lib });           // lib: folder holding gull.glb, gull_flying.glb and the blink textures
//   layer.resize(w, h); layer.birds([{ key, x, y, size }]);       // x, y: where the feet stand
//   layer.fly(key, x, y, ms, { land }); layer.carry(key, pictureUrl, 'beak' | 'claw'); layer.night(true);
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const HEIGHT = 0.9, FLY = 2.7;            // the perched model is 0.9 units tall; the flying model is drawn this much larger so head and body match
const ease = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
// 0 before a, rising to 1 at b, held to c, back to 0 at d (all as fractions of a clip)
const hold = (u, a, b, c, d) => (u <= a || u >= d ? 0 : u < b ? ease((u - a) / (b - a)) : u <= c ? 1 : 1 - ease((u - c) / (d - c)));

// Personality clips on the perch (ANI-002; names as in gull_states.js). Each returns what to add to the rest pose at
// fraction u of the clip. None is a reaction to a losing result: the idle ones are picked at random, the smirk is
// played only when the game says a win above the stake has been shown.
const TEST = { tail: -0.8, tuck: -0.3, reach: -0.75, chord: 1.5 };      // trial look, flying model: tail held down, feet trailing or reaching, wing breadth; set by eye from frame strips
const TUNE = { slideY: -0.035, slideZ: 0.03, tilt: 0.3, jaw: 0.3, out: -0.42 };      // set by eye from frame strips
export const ACTS = {
  // a nod slides the sunglasses down the beak, he looks over them at the player, a second nod puts them back
  glasses_adjust: { ms: 2100, at: u => ({ nod: 0.4 * hold(u, 0.02, 0.12, 0.14, 0.26) + 0.45 * hold(u, 0.7, 0.78, 0.8, 0.9), slide: hold(u, 0.06, 0.16, 0.74, 0.82), out: hold(u, 0.2, 0.34, 0.62, 0.74), pitch: 0.12 * hold(u, 0.2, 0.34, 0.62, 0.74) }) },
  // head tilts, the beak opens a little, the gold tooth shows and glints once
  smirk: { ms: 1700, at: u => ({ roll: 0.22 * hold(u, 0.05, 0.22, 0.75, 0.95), out: hold(u, 0.05, 0.22, 0.75, 0.95), jaw: hold(u, 0.12, 0.28, 0.72, 0.9), tooth: hold(u, 0.14, 0.26, 0.74, 0.88), glint: hold(u, 0.3, 0.4, 0.44, 0.62) }) },
  // turns to face out of the screen for a moment
  look_player: { ms: 1900, at: u => ({ out: hold(u, 0.05, 0.25, 0.7, 0.95), pitch: 0.06 * hold(u, 0.05, 0.25, 0.7, 0.95) }) },
  // two small steps along the rail and back, with a head bob
  walk: { ms: 2200, at: u => { const there = hold(u, 0.05, 0.4, 0.55, 0.92), stepping = hold(u, 0.05, 0.1, 0.36, 0.4) + hold(u, 0.55, 0.6, 0.88, 0.92), ph = u * Math.PI * 2 * 5;
    return { sx: 0.2 * there, hopY: 0.035 * stepping * Math.abs(Math.sin(ph)), legs: 0.35 * stepping * Math.sin(ph), nod: 0.1 * stepping * Math.sin(ph * 2), lean: 0.06 * stepping * Math.sin(ph) }; } },
  // feathers ruffled: he puffs up, lifts his wings off his sides, shakes himself and settles (trial look only: the first model's folded wings cannot lift)
  ruffle: { ms: 1500, at: u => { const on = hold(u, 0.04, 0.2, 0.58, 0.9), sh = Math.sin(u * Math.PI * 2 * 10) * hold(u, 0.14, 0.26, 0.56, 0.74);
    return { puff: on, shake: 0.16 * sh, wings: 0.34 * on + 0.1 * sh, nod: -0.14 * on + 0.05 * sh, tailUp: 0.25 * on, hopY: 0.012 * on }; } },
};

// quality: { maxDpr, antialias, idleHalfRate } from the game's quality tier (PERF-005). The low tier draws at a lower
// resolution without edge smoothing, and at every second frame while every gull is only standing and breathing.
// style: '' for the gull as first made; 'look3' for the trial look (index.html?look=3): the cartoon gull the owner chose
// from concept pictures (lib/look3/, tools/blender/gull3_smooth.py) on the same bones, so every movement here is shared;
// small gold sunglasses with violet lenses worn low, a gold chain, an ink outline, a room to mirror, a higher resolution.
export async function makeGullLayer({ canvas, lib, packed = false, quality = {}, style = '' }) {
  const L3 = style === 'look3', PLUMP = [1, 1], HEAD = 1;
  const Q = { maxDpr: 2, antialias: true, idleHalfRate: false, ...quality };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: Q.antialias, alpha: true, premultipliedAlpha: true });
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(0, 1, 1, 0, -2000, 2000);
  const hemi = new THREE.HemisphereLight('#ffffff', '#b9a48c', 2.1), key = new THREE.DirectionalLight('#fff1dc', 2.6), rim = new THREE.DirectionalLight('#9fc0ff', 1.0);
  key.position.set(-0.6, 0.9, 1.4); rim.position.set(1.2, 0.6, -1); scene.add(hemi, key, rim);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), tex = new THREE.TextureLoader();
  // `packed`: some hosts do not serve .glb files, so a bundle may carry each model as base64 text in a .json file beside it.
  const model = async name => { if (!packed) return loader.loadAsync(lib + name);
    const b64 = (await (await fetch(lib + name + '.json')).json()).base64, bin = atob(b64), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return loader.parseAsync(buf.buffer, lib); };
  const sub = L3 ? 'look3/' : '';
  /* the trial look has its own two models (tools/blender/gull3_smooth.py): the same rig, the bird generated from the concept the owner chose */
  const [perchSrc, flySrc, closedP, closedF] = await Promise.all([model(sub + 'gull.glb'), model(sub + 'gull_flying.glb'), tex.loadAsync(lib + sub + 'gull_blink.webp'), tex.loadAsync(lib + sub + 'gull_flying_blink.webp')]), openP = null, openF = null;
  for (const t of [closedP, closedF]) { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; if (L3) t.anisotropy = 8; }
  if (L3) { key.color.set('#ffe6c0'); rim.color.set('#ff9ad0'); rim.intensity = 1.5; hemi.intensity = 1.5;
    /* a studio room to mirror, so the glossy surfaces get the crisp highlights the rendered symbols have */
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55; pm.dispose(); }
  // carried pictures: sent to the graphics chip as soon as they have loaded, not in the frame that first shows them
  const pictures = new Map(), picture = url => { if (!pictures.has(url)) { const t = tex.load(url, x => renderer.initTexture(x)); t.colorSpace = THREE.SRGBColorSpace; pictures.set(url, t); } return pictures.get(url); };
  const q = new THREE.Quaternion(), e = new THREE.Euler(), AXIS = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0), OUT = new THREE.Vector3(0, 0, 1);
  let W = 1, H = 1, dark = 0, darkTo = 0, warmed = false; const birds = new Map();
  // the tooth glint: a small four-point star, drawn once
  const glintTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,250,225,1)'); g.addColorStop(0.18, 'rgba(255,225,140,.55)'); g.addColorStop(1, 'rgba(255,210,100,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    x.globalCompositeOperation = 'lighter'; x.fillStyle = 'rgba(255,248,220,.95)'; for (const r of [0, Math.PI / 2]) { x.save(); x.translate(64, 64); x.rotate(r); x.beginPath(); x.moveTo(-62, 0); x.quadraticCurveTo(0, -5, 62, 0); x.quadraticCurveTo(0, 5, -62, 0); x.fill(); x.restore(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();

  const ink = w => { const m = new THREE.MeshBasicMaterial({ color: '#2a1450', side: THREE.BackSide }); m.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normalize(normal) * ${w.toFixed(5)};`).replace('#include <project_vertex>', '#include <project_vertex>' + ' gl_Position.z += 0.005 * gl_Position.w;'); };      /* set back a little, so the line shows round the outside and where one part stands clear of another, not along every fold */ m.customProgramCacheKey = () => 'ink' + w; return m; };
  const INK_P = ink(0.0075), INK_F = ink(0.0075 / FLY);      /* the flying model is drawn FLY times larger, so its line is that much thinner in its own units */
  function part(src, closed, recoloured, INK) {
    const root = SkeletonUtils.clone(src.scene), bones = {}; let body = null;
    root.traverse(o => { if (o.isBone) bones[o.name] = o; if (o.isSkinnedMesh && !body) body = o; if (o.isMesh) { o.frustumCulled = false; o.material = o.material.clone(); } });
    const first = body.material.map, open = recoloured || first; closed.wrapS = open.wrapS = first.wrapS; closed.wrapT = open.wrapT = first.wrapT; body.material.map = open;
    if (L3) { body.material.roughness = 0.42; open.anisotropy = 8; root.traverse(o => { if (!o.isMesh) return; const m = o.material;
      if (m.name === 'gull_glasses_frame') { m.color.set('#ffb21a'); m.roughness = 0.22; m.metalness = 1; m.emissive.set('#3a2200'); }      // polished gold, mirroring the room
      if (m.name === 'gull_glasses_lens') { m.color.set('#3a1cc0'); m.roughness = 0.08; m.emissive.set('#170a58'); } }); }
    if (L3) { const todo = []; root.traverse(o => { if (o.isMesh) todo.push(o); });      /* the ink line of a cartoon: each part drawn again, a little larger, inside out, in one dark colour */
      for (const o of todo) { const line = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, INK) : new THREE.Mesh(o.geometry, INK); if (o.isSkinnedMesh) line.bind(o.skeleton, o.bindMatrix); line.frustumCulled = false; line.userData.ink = true; o.add(line); } }
    return { root, bones, body, open, closed, rest: Object.fromEntries(Object.entries(bones).map(([k, b]) => [k, { p: b.position.clone(), q: b.quaternion.clone() }])) };
  }
  // The gang (ANI-006): the same two models with a small difference in plumage tone and size, so three birds do not read as copies.
  const VARIANT = [{ tint: '#ffffff', k: 1 }, { tint: '#efe6d8', k: 0.94 }, { tint: '#dfe6f1', k: 0.97 }];
  // A gull that has left: free what the graphics chip holds for him. Each skeleton owns a bone texture and each mesh a
  // cloned material; the models' geometry and pictures are shared with the other gulls and stay.
  function drop(b) { scene.remove(b.g); b.g.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); if (o.material && !o.userData.ink) o.material.dispose(); }); birds.delete(b.key); }
  function makeBird(key, variant = 0) {
    const g = new THREE.Group(), P = part(perchSrc, closedP, openP, INK_P), F = part(flySrc, closedF, openF, INK_F), V = VARIANT[variant % VARIANT.length]; P.bones.head.scale.setScalar(HEAD); F.bones.head.scale.setScalar(HEAD);
    for (const m of [P.body, F.body]) m.material.color.set(V.tint);
    F.root.scale.setScalar(FLY); for (const n of ['wing_a1', 'wing_b1']) { if (L3) F.bones[n].scale.set(TEST.chord, 0.88, TEST.chord); else F.bones[n].scale.setScalar(0.85); }      /* trial look: broader wings, so they read as wings and not as blades at this size */ F.bones.tooth.scale.setScalar(0.001); P.bones.tooth.scale.setScalar(0.001);
    const item = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTex, transparent: true, depthTest: false })); item.visible = false; item.renderOrder = 10;      // a picture from the start: giving a material its first picture later rebuilds its shader, mid-flight
    const glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTex, transparent: true, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0 })); glint.renderOrder = 11; glint.scale.setScalar(0.0001); P.bones.tooth.add(glint);
    g.add(P.root, F.root, item); scene.add(g);
    // Prepare both models now (shader programs, textures): otherwise the first take-off stalls for a fifth of a second
    // or more while the flying model is made ready (seen as the worst frame of the first cascade, perf_cascade.mjs).
    if (!warmed) { warmed = true; P.root.visible = F.root.visible = item.visible = true; renderer.compile(scene, camera); for (const t of [P.open, F.open, closedP, closedF, glintTex]) if (t) renderer.initTexture(t);
      const w0 = performance.now(); renderer.render(scene, camera); renderer.getContext().finish(); warmMs = Math.round(performance.now() - w0); renderer.clear(); item.visible = false; }      // one real draw sends the meshes' buffers too; cleared at once, so nothing of it is seen
    return { key, g, P, F, item, k: V.k, variant, how: 'beak', size: 60, far: 1, x: 0, y: 0, tx: 0, ty: 0, move: null, air: 0, flap: 0, heading: 0, bank: 0, phase: Math.random() * 6, turn: 0, climb: 0, yaw: 0, pitch: 0, look: { yaw: 0, pitch: 0, until: 0 }, blinkAt: 1 + Math.random() * 4, blink: 0, clock: Math.random() * 3, act: null, actAt: 6 + Math.random() * 8, glint, fl: 1, up: 1, upT: 1, yv: 0, pv: 0, roll: 0, landedAt: -9, popAt: -9, wag0: -9, wagAt: 4 + Math.random() * 6 };
  }
  function pose(b, dt) {
    const s = b.size / HEIGHT * b.k * b.far; b.g.position.set(b.x, H - b.y, 0); b.g.scale.setScalar(s);
    const flying = b.air > 0.14, P = b.P, F = b.F; P.root.visible = !flying; F.root.visible = flying;
    // three-quarter view at rest; in the air he turns towards where he is going and banks into it
    // In the air he is tilted so the spread wings face the viewer (seen from a little above), turns part of the way
    // towards where he is going and banks into it. Side-on he would read as a much smaller bird than on the perch.
    // He is seen from above and behind, and turned in the plane of the screen so that his head leads along his path.
    b.g.rotation.order = 'ZXY';
    // Trial look: at the ends of a flight and while he hovers he rears up to face the viewer (b.up: 0 = flying along, seen
    // from above with his head leading; 1 = upright, wings spread to the sides, feet down), so take-off, braking and landing read.
    const up = L3 ? ease(Math.max(0, Math.min(1, b.up))) : 0, hn = Math.atan2(Math.sin(b.heading), Math.cos(b.heading));
    // Trial look, flying along: he stays the right way up and facing us, so his face and the full spread of his wings are
    // always seen. He turns towards where he is going, leans into it, tips forward going down and back going up.
    const gx = Math.sin(hn), gy = Math.cos(hn), go = 1 - up;      // direction of travel: gx right, gy down the screen
    if (flying && L3) b.g.rotation.set(0.18 + (gy > 0 ? 0.2 : 0.14) * gy * go, 0.36 * up + 0.8 * gx * go, -0.34 * gx * go - b.bank * 0.2 * go);
    else if (flying) b.g.rotation.set(0.8, b.bank * 0.5, b.heading); else b.g.rotation.set(-0.06, 0.42, 0);
    // perched: breathing, a crouch before take-off, the head following its target, a blink now and then
    const a = b.pose || NONE, breath = Math.sin(b.clock * 1.9) * 0.012, crouch = flying ? 0 : Math.max(b.air, b.squat || 0);
    // trial look: a touch-down is followed by a squash and a rebound that dies away; he shifts his weight slowly; his tail flicks now and then
    const ks = b.clock - b.landedAt, settle = L3 && ks < 0.8 ? -Math.sin(ks * 19) * Math.exp(-ks * 6) * 0.11 : 0, sway = L3 ? Math.sin(b.clock * 0.55) * 0.016 : 0, puff = 1 + (a.puff || 0) * 0.1 - settle * 0.5;
    const kw = b.clock - b.wag0, wag = L3 && kw < 0.5 ? Math.sin(kw * 30) * 0.24 * (1 - kw / 0.5) : 0, roll = (a.roll || 0) + (L3 ? b.roll : 0);
    const yaw = b.yaw + (a.out || 0) * TUNE.out, pitch = b.pitch + (a.pitch || 0) + (a.nod || 0) - settle * 1.6;
    P.root.scale.set(PLUMP[0] * (1 + crouch * 0.9) * puff, PLUMP[1] * (1 - crouch * 1.5 + breath + settle), PLUMP[0] * (1 + crouch * 0.9) * puff); P.root.position.set(a.sx || 0, a.hopY || 0, 0); P.root.rotation.z = (a.lean || 0) + sway; P.root.rotation.y = a.shake || 0;
    P.bones.neck.quaternion.copy(P.rest.neck.q).multiply(q.setFromEuler(e.set(pitch * 0.35, yaw * 0.4, roll * 0.3)));
    P.bones.head.quaternion.copy(P.rest.head.q).multiply(q.setFromEuler(e.set(pitch * 0.45, yaw * 0.6, roll * 0.7)));
    if (L3) for (const [n, sgn] of [['wing_a1', 1], ['wing_b1', -1]]) P.bones[n].quaternion.copy(P.rest[n].q).premultiply(q.setFromAxisAngle(OUT, sgn * (a.wings || 0)));
    // face parts: the sunglasses slide and tilt on their own bone; the lower beak opens; the tooth is scaled in
    P.bones.glasses.position.copy(P.rest.glasses.p); P.bones.glasses.position.y += (a.slide || 0) * TUNE.slideY; P.bones.glasses.position.z += (a.slide || 0) * TUNE.slideZ;
    P.bones.glasses.quaternion.copy(P.rest.glasses.q).multiply(q.setFromEuler(e.set((a.slide || 0) * TUNE.tilt, 0, 0)));
    P.bones.jaw.quaternion.copy(P.rest.jaw.q).multiply(q.setFromEuler(e.set((a.jaw || 0) * (L3 ? 0.19 : TUNE.jaw), 0, 0)));
    P.bones.tooth.scale.setScalar(0.001 + (a.tooth || 0)); b.glint.material.opacity = a.glint || 0; b.glint.scale.setScalar(0.0001 + (a.glint || 0) * 0.1); b.glint.material.rotation = b.clock * 1.5;
    for (const [n, sgn] of [['leg_a', 1], ['leg_b', -1]]) P.bones[n].quaternion.copy(P.rest[n].q).multiply(q.setFromEuler(e.set(sgn * (a.legs || 0), 0, 0)));
    P.bones.tail.quaternion.copy(P.rest.tail.q).multiply(q.setFromEuler(e.set(-breath * 2.2 + settle * 2.4 - (a.tailUp || 0), 0, wag)));
    P.body.material.map = b.blink ? P.closed : P.open; F.body.material.map = b.blink ? F.closed : F.open;
    // flying: the body rides the wing beat; the inner wing leads and the outer wing follows it
    const wing = (n, sgn, a) => F.bones[n].quaternion.copy(F.rest[n].q).premultiply(q.setFromAxisAngle(AXIS, sgn * a));
    if (!L3) {
    b.phase += dt * (8 + 9 * b.flap); const beat = Math.sin(b.phase) * (0.22 + 0.5 * b.flap), lag = Math.sin(b.phase - 0.9) * (0.1 + 0.3 * b.flap);
    F.root.position.set(0, 0.42 - Math.sin(b.phase) * 0.03 * b.flap, 0.05);
    wing('wing_a1', 1, beat); wing('wing_b1', -1, beat); wing('wing_a2', 1, lag); wing('wing_b2', -1, lag);
    F.bones.head.quaternion.copy(F.rest.head.q).multiply(q.setFromEuler(e.set(b.climb * 0.25, 0, 0)));
    } else {
    // Trial look. One beat: the wing is driven down fast (the power stroke) and comes up more slowly; the outer wing
    // follows the inner by a sixth of a beat and hangs on the way up, so the wing bends and whips instead of swinging as a
    // board. Beating hard: take-off, braking, hovering (fl near 1). Gliding (fl near 0): wings held a little raised, barely moving.
    const fl = b.fl; b.phase += dt * (6.5 + 9.5 * fl + 3 * up * fl); const w = b.phase - 0.45 * Math.sin(b.phase), sw = Math.sin(w), cw = Math.cos(w);
    const beat = sw * (0.1 + 0.52 * fl + 0.12 * up * fl) + 0.14 * (1 - fl), tip = Math.sin(w - 1.05) * (0.06 + 0.4 * fl) - Math.max(0, cw) * 0.3 * fl + 0.06 * (1 - fl);
    wing('wing_a1', 1, beat); wing('wing_b1', -1, beat); wing('wing_a2', 1, tip); wing('wing_b2', -1, tip);
    // the body is thrown up by each down-stroke and sinks on the up-stroke; it rocks a little with it; a small swell as he leaves the perch
    const kp = (b.clock - b.popAt) / 0.3, pop = kp > 0 && kp < 1 ? Math.sin(Math.PI * kp) * 0.1 : 0;
    F.root.position.set(0, 0.42 - sw * 0.06 * fl, 0.05); F.root.scale.setScalar(FLY * (1 + pop));
    F.bones.body.quaternion.copy(F.rest.body.q).multiply(q.setFromEuler(e.set(cw * 0.05 * fl - b.climb * 0.12 * (1 - up), 0, 0)));
    // the head stays level against the rocking and looks where he is going; the tail spreads down to brake; the feet trail when he flies along and come down and forward to land
    F.bones.head.quaternion.copy(F.rest.head.q).multiply(q.setFromEuler(e.set(b.climb * 0.25 * (1 - up) - cw * 0.05 * fl, 0, 0)));
    F.bones.tail.quaternion.copy(F.rest.tail.q).premultiply(q.setFromAxisAngle(SIDE, TEST.tail * (0.55 + 0.45 * up) + sw * 0.07 * fl));
    for (const n of ['leg_a', 'leg_b']) F.bones[n].quaternion.copy(F.rest[n].q).multiply(q.setFromEuler(e.set(TEST.tuck * (1 - up) + TEST.reach * up + cw * 0.06 * fl, 0, 0)));
    }
    // what he carries: by the beak (fries, ring) or under the body in his feet (wallet)
    if (b.item.visible) { const beak = b.how === 'beak'; b.item.position.set(beak ? 0.02 : 0, flying ? (beak ? 0.5 : 0.2) : 0.6, flying ? (beak ? 0.62 : 0.1) : 0.5); b.item.scale.setScalar(beak ? 0.42 : 0.5); }
  }
  function step(b, now, dt) {
    b.clock += dt;
    // personality clips: only while standing still on the perch; any flight ends one at once
    const still = !b.move && b.air === 0;
    if (b.act && (!still || now >= b.act.t0 + b.act.ms)) { if (!still && b.pose) b.fade = { from: b.pose, t0: now }; b.act = null; b.actAt = b.clock + 7 + Math.random() * 9; }      // cut short by a flight: ease the pose out, do not snap
    if (!b.act && still && idleActs && b.clock > b.actAt) { const r = Math.random(); b.act = { name: L3 ? (r < 0.28 ? 'look_player' : r < 0.52 ? 'glasses_adjust' : r < 0.8 ? 'ruffle' : 'walk') : r < 0.4 ? 'look_player' : r < 0.75 ? 'glasses_adjust' : 'walk', t0: now }; b.act.ms = ACTS[b.act.name].ms; }
    if (b.act) b.pose = ACTS[b.act.name].at((now - b.act.t0) / b.act.ms);
    else if (b.fade) { const k = 1 - (now - b.fade.t0) / 160; if (k <= 0) { b.fade = null; b.pose = null; } else b.pose = Object.fromEntries(Object.entries(b.fade.from).map(([n, v]) => [n, v * k])); }
    else b.pose = null;
    if (b.move) {
      const m = b.move; if (m.far0 === undefined) { m.far0 = b.far; m.far1 = 1; } const t = Math.max(0, Math.min(1, (now - m.t0) / m.ms)), k = ease(t), dx = m.x1 - m.x0, dy = m.y1 - m.y0, dist = Math.hypot(dx, dy) || 1;
      const lift = Math.min(b.size * 0.7, dist * 0.22) * Math.sin(Math.PI * k);
      b.x = m.x0 + dx * k; b.y = m.y0 + dy * k - lift; b.far = m.far0 + (m.far1 - m.far0) * k;      // far: drawn smaller where the stage says he is further off
      const up = m.fromGround ? Math.min(1, t / 0.22) : 1, down = m.land ? Math.min(1, (1 - t) / 0.2) : 1; b.air = m.hop ? 0 : Math.min(up, down);
      b.squat = m.hop ? 0.16 * (hold(t, 0, 0.12, 0.14, 0.3) + hold(t, 0.78, 0.9, 0.92, 1)) : 0;      // a hop: crouch, short arc, settle - still the perched model
      if (L3 && !m.hop) { if (m.h0 === undefined) m.h0 = b.up; const long = m.ms >= 620 && dist > b.size * 2.5;      // a long leg: beat away, glide, beat again to brake; a short one is beaten all the way
        b.fl += ((long ? (t < 0.3 ? 1 : t < 0.66 ? 0.08 : 0.95) : 1) - b.fl) * Math.min(1, dt * 8); b.upT = Math.max(0, Math.min(1, Math.max(m.h0 * (1 - t / 0.22), m.land ? (t - 0.68) / 0.24 : (t - 0.76) / 0.22))); }
      b.flap = t < 0.75 ? 1 : 0.35; b.turn += (Math.max(-1, Math.min(1, dx / dist)) - b.turn) * Math.min(1, dt * 14); b.climb += ((-dy / dist) * (1 - k) - b.climb) * Math.min(1, dt * 10);
      // heading: 0 points down the screen, a quarter turn points right. It follows the direction of travel (including the arc), by the short way round.
      const vx = dx, vy = dy - Math.min(b.size * 0.7, dist * 0.22) * Math.PI * Math.cos(Math.PI * k), want = Math.atan2(vx, vy); let d = want - b.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
      if (m.fresh) { b.heading = want; m.fresh = false; d = 0; if (L3 && m.fromGround && !m.hop) { b.phase = 1.3; b.popAt = b.clock + m.ms / 1000 * 0.03; b.fl = 1; } }      /* he leaves the perch with his wings up, about to drive them down */ const turnBy = d * Math.min(1, dt * 12); b.heading += turnBy; b.bank += (Math.max(-1, Math.min(1, turnBy / Math.max(dt, 0.001) * 0.25)) - b.bank) * Math.min(1, dt * 8);
      if (t >= 1) { b.x = m.x1; b.y = m.y1; b.move = null; b.squat = 0; if (m.land) { b.air = 0; b.turn = 0; b.climb = 0; b.landedAt = b.clock; b.up = b.upT = 1; } if (m.done) m.done(); }
    } else if (b.air > 0) { b.flap = 0.45; b.fl += (0.8 - b.fl) * Math.min(1, dt * 8); b.upT = 1; b.turn *= Math.exp(-dt * 6); b.climb *= Math.exp(-dt * 6); }      // hovering between two legs of a flight
    // idle life on the perch: look somewhere for a moment, come back, blink
    if (!b.move && b.air === 0 && now > b.look.until) { const rest = Math.random() < 0.45; b.look = { yaw: rest ? 0 : (Math.random() - 0.5) * 1.4, pitch: rest ? 0 : (Math.random() - 0.3) * 0.5, roll: !rest && Math.random() < 0.35 ? (Math.random() < 0.5 ? -0.3 : 0.3) : 0, until: now + (L3 ? 700 + Math.random() * 2200 : 900 + Math.random() * 2600) }; }
    const ty = b.move || b.air > 0 ? 0 : b.look.yaw, tp = b.move || b.air > 0 ? 0 : b.look.pitch;
    if (L3) { b.up += (b.upT - b.up) * Math.min(1, dt * 12);
      // a bird's head moves in quick jumps and then holds: a spring that arrives fast and overshoots a little, where the first look eases in
      const om = 17, zeta = 0.5; b.yv += ((ty - b.yaw) * om * om - 2 * zeta * om * b.yv) * dt; b.yaw += b.yv * dt; b.pv += ((tp - b.pitch) * om * om - 2 * zeta * om * b.pv) * dt; b.pitch += b.pv * dt;
      b.roll += ((b.move || b.air > 0 ? 0 : b.look.roll || 0) - b.roll) * (1 - Math.exp(-dt * 9));
      if (still && b.clock > b.wagAt) { b.wag0 = b.clock; b.wagAt = b.clock + 5 + Math.random() * 9; }
    } else { b.yaw += (ty - b.yaw) * (1 - Math.exp(-dt * 6)); b.pitch += (tp - b.pitch) * (1 - Math.exp(-dt * 6)); }
    if (b.clock > b.blinkAt) { b.blink = 1; if (b.clock > b.blinkAt + 0.12) { b.blink = 0; b.blinkAt = b.clock + 2 + Math.random() * 4; } }
    pose(b, dt);
  }
  let last = performance.now(), running = true, frames = 0, idleActs = true, slowest = 0, warmMs = 0, skipped = 0, peakTri = 0, peakCalls = 0; const NONE = {};      // slowest: the longest single draw so far, for tests
  function tick(now) {
    if (!running) return; const dt = Math.min(0.05, (now - last) / 1000); last = now; frames++;
    dark += (darkTo - dark) * (1 - Math.exp(-dt * 3)); hemi.intensity = (L3 ? 1.5 : 2.1) - 0.9 * dark; key.intensity = 2.6 - 1.6 * dark; key.color.set(dark > 0.5 ? '#cfdcff' : L3 ? '#ffe6c0' : '#fff1dc'); rim.intensity = (L3 ? 1.5 : 1.0) + 0.8 * dark;
    let busy = false; for (const b of birds.values()) { step(b, now, dt); if (b.move || b.air > 0 || b.act || b.fade) busy = true; }
    if (Q.idleHalfRate && !busy && (frames & 1)) { skipped++; requestAnimationFrame(tick); return; }
    const r0 = performance.now(); renderer.render(scene, camera); const rms = performance.now() - r0; if (rms > slowest) slowest = rms; if (renderer.info.render.triangles > peakTri) peakTri = renderer.info.render.triangles; if (renderer.info.render.calls > peakCalls) peakCalls = renderer.info.render.calls; requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  return {
    resize(w, h) { W = w; H = h; const dpr = globalThis.devicePixelRatio || 1; renderer.setPixelRatio(L3 && Q.maxDpr >= 1.5 ? Math.min(Math.max(dpr, 2), Q.maxDpr >= 2 ? 3 : 2.5) : Math.min(dpr, Q.maxDpr));      /* trial look: drawn at twice the screen's dots at least and up to 3 (2.5 on the middle tier), so he is as sharp as the pictures beside him; the low tier keeps its limit */ renderer.setSize(w, h, false); camera.left = 0; camera.right = w; camera.top = h; camera.bottom = 0; camera.updateProjectionMatrix(); },
    // Who is on stage, and where each stands. A gull that is already there walks nowhere: he is placed (the controller
    // moves gulls between games while the reels land, and a jump on the rail reads as a hop at this size).
    birds(list) {
      const keep = new Set(list.map(b => b.key)), now = performance.now(), had = [...birds.values()].some(b => !b.leaving);
      // A gull that is no longer wanted takes off and leaves over the nearer edge of the screen; he is removed when he is out of sight.
      for (const [k, b] of birds) if (!keep.has(k) && !b.leaving) { b.leaving = true; b.item.visible = false; b.act = null; const left = b.x < W / 2;
        b.move = { x0: b.x, y0: b.y, x1: left ? -b.size * 2.5 : W + b.size * 2.5, y1: b.y - b.size * 0.2, far0: b.far, far1: 0.5, t0: now, ms: 900, fromGround: b.air === 0, fresh: b.air === 0, land: false, done: () => { drop(b); } }; }
      let joined = 0;
      for (const d of list) { let b = birds.get(d.key); const fresh = !b; if (fresh) { b = makeBird(d.key, [0, 1, 2].find(v => ![...birds.values()].some(o => !o.leaving && o.variant === v)) || 0); birds.set(d.key, b); }
        // A gull joining others already on stage (The Gull Gang) flies in from the nearer side and lands on his reel, a little after the one before him.
        if (fresh && had) { const left = d.x < W / 2; b.size = d.size; b.tx = d.x; b.ty = d.y; b.x = left ? -d.size * 2.5 : W + d.size * 2.5; b.y = d.y - d.size * 0.3; b.far = 0.5; b.air = 1;      // low and small at the edge: on a tall screen the containers and their counts are just above the kiosk, and a gull must not cross them
         
          b.move = { x0: b.x, y0: b.y, x1: d.x, y1: d.y, t0: now + 180 * joined++, ms: 950, fromGround: false, fresh: true, land: true }; continue; }
        b.size = d.size; b.tx = d.x; b.ty = d.y;
        if (fresh || (!b.move && b.air === 0 && Math.hypot(b.x - d.x, b.y - d.y) < d.size * 0.5)) { b.x = d.x; b.y = d.y; }      // new, or the layout shifted under him (less than half a reel): no animation
        else if (!b.move && b.air === 0) { const near = Math.hypot(b.x - d.x, b.y - d.y) < d.size * 1.6;      // the next reel: a hop; further: a short flight
          b.move = { x0: b.x, y0: b.y, x1: d.x, y1: d.y, t0: performance.now(), ms: near ? 380 : 300, fromGround: true, fresh: true, land: true, hop: near }; }
        else if (!b.move) { b.x = d.x; b.y = d.y; b.air = 0; }
        else if (b.move.land) { b.move.x1 = d.x; b.move.y1 = d.y; }      // already on his way to a perch: it has moved, so he lands on the new one
        if (!b.move) b.item.visible = b.item.visible && b.air > 0; }
    },
    fly(key, x, y, ms, { land = false, far = 1 } = {}) { const b = birds.get(key); if (!b) return; b.move = { far0: b.far, far1: land ? 1 : far, x0: b.x, y0: b.y, x1: x, y1: y, t0: performance.now(), ms: Math.max(1, ms), fromGround: b.air === 0, fresh: b.air === 0, land }; if (land) b.item.visible = false; },
    carry(key, url, how = 'beak') { const b = birds.get(key); if (!b) return; b.how = how; b.item.visible = !!url; if (url) b.item.material.map = picture(url); },
    // Everything at rest at once (start-up, recovery, a cycle cut short): gulls on their way out are gone.
    settle() { for (const [k, b] of birds) if (b.leaving) { drop(b); } },
    place(key, x, y) { const b = birds.get(key); if (b) { b.x = x; b.y = y; b.far = 1; b.move = null; b.air = 0; b.turn = 0; b.climb = 0; b.item.visible = false; } },
    night(on) { darkTo = on ? 1 : 0; },
    warm(urls) { urls.forEach(picture); },      // fetch and prepare the pictures he will carry
    // Play a personality clip on one gull (or all, key = null) if he is standing still; `slow` stretches it for test captures.
    act(key, name, slow = 1) { let n = 0; for (const b of birds.values()) if ((key == null || b.key === key) && !b.move && b.air === 0 && ACTS[name]) { b.act = { name, t0: performance.now(), ms: ACTS[name].ms * slow }; n++; } return n; },
    idle(on) { idleActs = !!on; },
    stop() { running = false; },
    // What each gull covers on screen, as a box in layer pixels [left, top, right, bottom] (y down), including what he
    // carries. Used by tests to check that a gull is never over a figure at the moment it changes (QA-006). It is the box
    // round the joints of the model he is shown as, in their current pose, widened by a margin for the flesh and the
    // wing tips beyond the last joint (a fifth of his height perched, half of it flying).
    bounds() { const box = new THREE.Box3(), v = new THREE.Vector3(), out = []; for (const b of birds.values()) { const flying = b.F.root.visible, part = flying ? b.F : b.P; b.g.updateWorldMatrix(true, true); box.makeEmpty();
        for (const bone of Object.values(part.bones)) box.expandByPoint(bone.getWorldPosition(v)); box.expandByScalar(b.size * b.far * (flying ? 0.5 : 0.2)); if (b.item.visible) box.expandByObject(b.item);
        out.push({ key: b.key, flying, leaving: !!b.leaving, box: [box.min.x, H - box.max.y, box.max.x, H - box.min.y].map(Math.round) }); } return out; },
    // for tests: where each gull is and what it is doing
    state: () => [...birds.values()].filter(b => !b.leaving).map(b => ({ key: b.key, x: Math.round(b.x), y: Math.round(b.y), air: +b.air.toFixed(2), moving: !!b.move, carrying: b.item.visible, how: b.how, variant: b.variant, act: b.act ? b.act.name : null, flying: b.F.root.visible, size: b.size })),
    info: () => ({ slowestDrawMs: +slowest.toFixed(1), warmMs, skipped, peakTriangles: peakTri, peakCalls, pixelRatio: renderer.getPixelRatio(), antialias: Q.antialias, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, frames, birds: birds.size, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }),
  };
}
