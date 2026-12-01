// studio/web/render/stage.js - renderer setup for three.js scenes: tone mapping and colour space,
// HDR environment lighting, optional bloom, and resizing that follows the quality tier.
// Verified with three r187 (WebGLRenderer + EffectComposer). Pin the version: three changes names often.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function createStage(canvas, { governor, exposure = 1.0, bloom = { strength: 0.6, radius: 0.55, threshold: 0.9 }, fov = 45 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = governor.tier.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 200);

  // Bloom renders through a composer; without bloom we draw straight to the canvas (cheaper, and it keeps MSAA).
  let composer = null, bloomPass = null;
  function buildComposer() {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), bloom.strength, bloom.radius, bloom.threshold);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }
  const stage = {
    renderer, scene, camera, bloom: { ...bloom }, width: 1, height: 1, lost: false,
    get bloomPass() { return bloomPass; },
    resize() {
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, dpr = governor.dpr;
      stage.width = w; stage.height = h;
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      if (governor.tier.bloom) {
        if (!composer) buildComposer();
        composer.setPixelRatio(dpr); composer.setSize(w, h);
      }
      renderer.shadowMap.enabled = governor.tier.shadows;
    },
    render() {
      renderer.info.reset();
      if (governor.tier.bloom && composer) {
        bloomPass.strength = stage.bloom.strength; bloomPass.radius = stage.bloom.radius; bloomPass.threshold = stage.bloom.threshold;
        composer.render();
      } else renderer.render(scene, camera);
    },
    // Numbers for HUDs and benchmark reports.
    info() { const i = renderer.info; return { calls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries, programs: i.programs ? i.programs.length : 0 }; },
  };
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); stage.lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { stage.lost = false; stage.resize(); });
  addEventListener('resize', () => stage.resize());
  stage.resize();
  return stage;
}

// Load an equirectangular .hdr and install it as image-based lighting (and optionally the background).
export async function loadEnvironment(stage, url, { background = false, intensity = 1 } = {}) {
  const hdr = await new HDRLoader().loadAsync(url);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(stage.renderer);
  const env = pmrem.fromEquirectangular(hdr).texture;
  stage.scene.environment = env;
  stage.scene.environmentIntensity = intensity;
  if (background) stage.scene.background = env;
  hdr.dispose(); pmrem.dispose();
  return env;
}

let gltfLoader = null;
export function loadGLB(url) {
  if (!gltfLoader) { gltfLoader = new GLTFLoader(); gltfLoader.setMeshoptDecoder(MeshoptDecoder); }
  return gltfLoader.loadAsync(url);
}

// Fit a perspective camera so a box of the given half-width and half-height at `distance` stays in
// view on any aspect ratio: wide screens are limited by height, tall screens by width.
export function fitCamera(camera, { halfWidth, halfHeight, baseFov = 45, maxFov = 78 }) {
  const tanV = Math.tan(baseFov * Math.PI / 360);
  const tanForWidth = (tanV * (halfWidth / halfHeight)) / camera.aspect;     // vertical tan needed to show halfWidth
  camera.fov = Math.min(maxFov, Math.max(baseFov, Math.atan(tanForWidth) * 360 / Math.PI));
  camera.updateProjectionMatrix();
  return camera.fov;
}
