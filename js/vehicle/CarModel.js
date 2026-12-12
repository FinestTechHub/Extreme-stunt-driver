/**
 * CarModel — loads a converted CC0 car (tools/assets/build-car.py output) and
 * returns the same rig shape as the procedural CarFactory:
 *   { root, body, wheels:[{pivot, spin, front}], wheelRadius, lights }
 * root origin = ground contact centre, car faces +z.
 *
 * Draw calls: body 1 + wheels 4 + brake/head light glows 1 (merged) = 6.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { loadJSON, loadBinary, loadTexture } from '../core/Assets.js';

function buildGeometry(buf, part, posScale) {
  const g = new THREE.BufferGeometry();
  const n = part.vertices;
  const p = new Int16Array(buf, part.position, n * 3);
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < pos.length; i++) pos[i] = p[i] * posScale;
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buf, part.normal, n * 3), 3, true));
  g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buf, part.uv, n * 2), 2, true));
  const idx = part.indexType === 'u16'
    ? new Uint16Array(buf, part.index, part.triangles * 3)
    : new Uint32Array(buf, part.index, part.triangles * 3);
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

const canvasTex = (w, h, draw) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
let studio, glow;
/** Sunset "studio" reflections: soft-box strips give the paint its crisp highlight lines. Painted in code, 0 KB. */
function studioEnv() {
  if (studio) return studio;
  studio = canvasTex(512, 256, (g) => {
    const sky = g.createLinearGradient(0, 0, 0, 256);
    for (const [t, c] of [[0, '#8fa0d8'], [0.3, '#4a508c'], [0.47, '#ffc796'], [0.5, '#fff0da'], [0.53, '#6e4a38'], [1, '#241a18']]) sky.addColorStop(t, c);
    g.fillStyle = sky; g.fillRect(0, 0, 512, 256);
    g.filter = 'blur(3px)'; g.fillStyle = '#fff';
    for (const [x, y, w, h] of [[20, 52, 90, 16], [180, 30, 46, 40], [300, 70, 120, 9], [440, 44, 40, 26], [0, 8, 512, 10]]) g.fillRect(x, y, w, h);
  });
  studio.mapping = THREE.EquirectangularReflectionMapping;
  return studio;
}
const glowTex = () => glow || (glow = canvasTex(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, '#fff'); r.addColorStop(0.35, 'rgba(255,255,255,0.7)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
}));
const additive = (color, opacity = 1) => new THREE.MeshBasicMaterial({ map: glowTex(), color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
/** Fine metallic flake in the paint; fades out with distance so it never shimmers. */
function addFlake(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFlake;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlake = position * 160.0;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFlake;').replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      float flk = fract(sin(dot(floor(vFlake), vec3(12.99, 78.23, 37.72))) * 43758.5453);
      diffuseColor.rgb *= 1.0 + (flk - 0.45) * 0.55 * metalnessFactor * (1.0 - smoothstep(0.4, 1.2, length(fwidth(vFlake))));`);
  };
}

/**
 * @param {string} dir e.g. 'assets/cars/sport01/'
 * @param {{aniso?:number, quality?:'low'|'medium'|'high', texMax?:number}} o  texMax: low-tier texture cap
 */
export async function loadCarModel(dir, o = {}) {
  const [meta, buf] = await Promise.all([loadJSON(dir + 'car.json'), loadBinary(dir + 'car.bin')]);
  const [color, normal, mr] = await Promise.all([
    loadTexture(dir + meta.textures.color, { srgb: true, aniso: o.aniso, maxSize: o.texMax }),
    loadTexture(dir + meta.textures.normal, {}),
    loadTexture(dir + meta.textures.metalRough, {}),
  ]);

  // Materials: tools/assets/car-materials.py writes absolute values into the MR map
  // (R = clear-coat mask, G = roughness, B = metalness) and darkens the windows to tinted glass,
  // so the scalar factors are 1 and the env map (HDRI PMREM) supplies the reflections.
  // Clear-coat (MeshPhysicalMaterial) only on the high tier.
  const high = o.quality !== 'low';
  const MatClass = high ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const absolute = meta.materials === 'esd-pbr-1';
  const bodyMat = new MatClass({
    map: color, normalMap: normal, metalnessMap: mr, roughnessMap: mr,
    metalness: absolute ? 1 : 0.85, roughness: absolute ? 0.62 : 0.3, envMap: studioEnv(), envMapIntensity: 1.4,
  });
  if (high) {
    bodyMat.clearcoat = 1;
    bodyMat.clearcoatRoughness = 0.03;
    if (absolute) bodyMat.clearcoatMap = mr; // three.js samples the R channel
  }
  addFlake(bodyMat);
  const wheelMat = new THREE.MeshStandardMaterial({
    map: color, normalMap: normal, metalnessMap: mr, roughnessMap: mr,
    metalness: absolute ? 1 : 0.9, roughness: 0.7, envMap: studioEnv(), envMapIntensity: 1.5,
  });

  const root = new THREE.Group();
  root.name = 'car';
  const body = new THREE.Group();
  root.add(body);

  const wheels = [];
  let shell = null;
  for (const part of meta.parts) {
    const geo = buildGeometry(buf, part, meta.positionScale);
    if (part.name === 'body') {
      const m = new THREE.Mesh(geo, bodyMat);
      m.castShadow = true;
      body.add(m);
      shell = m;
    } else {
      const w = meta.wheels[Number(part.name.slice(5))];
      const pivot = new THREE.Group();
      pivot.position.set(w.x, w.y, w.z);
      const spin = new THREE.Group();
      const m = new THREE.Mesh(geo, wheelMat);
      m.castShadow = true;
      spin.add(m);
      pivot.add(spin);
      root.add(pivot);
      wheels.push({ pivot, spin, front: w.front });
    }
  }

  // Brake + reverse light glows (additive quads just behind the tail lamps).
  const tl = meta.tailLights;
  const lightGeo = [];
  const quad = (x, y, z, w, h, ry = 0) => {
    const q = new THREE.PlaneGeometry(w, h);
    q.rotateY(ry);
    q.translate(x, y, z);
    return q;
  };
  for (const sx of [-1, 1]) lightGeo.push(quad(sx * tl.x, tl.y, tl.z - 0.02, tl.w * 1.3, tl.h * 2.2, Math.PI));
  const lightMat = new THREE.MeshBasicMaterial({ map: glowTex(), color: 0xff3333, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const merged = new THREE.BufferGeometry();
  {
    const pos = [], idx = [], uv = [];
    let base = 0;
    for (const g of lightGeo) {
      const a = g.attributes.position.array;
      for (let i = 0; i < a.length; i++) pos.push(a[i]);
      for (const i of g.index.array) idx.push(i + base);
      uv.push(...g.attributes.uv.array);
      base += a.length / 3;
    }
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    merged.setIndex(idx);
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  }
  const brake = new THREE.Mesh(merged, lightMat);
  brake.renderOrder = 2;
  body.add(brake);

  const plane = (mat, x, y, z, w, h, ry = 0) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    p.position.set(x, y, z); p.rotation.y = ry; p.renderOrder = 2;
    return p;
  };
  // Always-lit red LED bars, and headlights placed on the real bodywork by ray test.
  const led = additive(0xff1111, 0.9), lamp = additive(0xfff1d0, 0.85), ray = new THREE.Raycaster();
  for (const sx of [-1, 1]) {
    ray.set(new THREE.Vector3(sx * tl.x, tl.y, -6), new THREE.Vector3(0, 0, 1));
    const rear = shell && ray.intersectObject(shell)[0];
    body.add(plane(led, sx * tl.x, tl.y, rear ? rear.point.z - 0.02 : tl.z - 0.012, tl.w * 0.95, tl.h * 0.65, Math.PI));
    ray.set(new THREE.Vector3(sx * tl.x, tl.y * 0.8, 6), new THREE.Vector3(0, 0, -1));
    const hit = shell && ray.intersectObject(shell)[0];
    if (hit) body.add(plane(lamp, sx * tl.x, tl.y * 0.8, hit.point.z + 0.03, 0.3, 0.13));
  }

  // Nitro: blue plasma jets with a white core, nozzle glow and sparks. Hidden until boosting.
  const jets = new THREE.Group();
  jets.visible = false;
  const jetMat = (color) => new THREE.ShaderMaterial({
    uniforms: { c: { value: new THREE.Color(color) }, t: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 c; uniform float t; varying vec2 v; void main(){ float w = 0.75 + 0.25 * sin(v.y * 22.0 + t * 45.0 + v.x * 12.6); gl_FragColor = vec4(c, pow(1.0 - v.y, 1.4) * w); }',
  });
  const outer = jetMat(0x00a8ff), core = jetMat(0xdaf6ff), halo = additive(0x2bb8ff);
  const ey = tl.y * 0.55, ez = tl.z - 0.02, flames = [];
  for (const sx of [-0.34, 0.34]) {
    for (const [mat, r, len] of [[outer, 0.12, 1.15], [core, 0.06, 0.6]]) {
      const g = new THREE.ConeGeometry(r, len, 12, 1, true);
      g.translate(0, len / 2, 0); g.rotateX(-Math.PI / 2);
      const f = new THREE.Mesh(g, mat); f.position.set(sx, ey, ez); flames.push(f); jets.add(f);
    }
    jets.add(plane(halo, sx, ey, ez - 0.03, 0.55, 0.55, Math.PI));
  }
  const sp = new Float32Array(16 * 3);
  const sparks = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(sp, 3)),
    new THREE.PointsMaterial({ map: glowTex(), color: 0x4cc4ff, size: 0.07, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sparks.frustumCulled = false;
  jets.add(sparks);
  body.add(jets);
  const nitro = (k) => {
    jets.visible = k > 0.03;
    if (!jets.visible) return;
    const t = performance.now() / 1000;
    outer.uniforms.t.value = core.uniforms.t.value = t % 100;
    flames.forEach((f, i) => f.scale.set(1, 1, k * (0.85 + 0.3 * Math.abs(Math.sin(t * 38 + i)))));
    for (let i = 0; i < 16; i++) {
      const a = (t * 3.5 + i * 0.137) % 1;
      sp[i * 3] = (i % 2 ? 0.34 : -0.34) + Math.sin(i * 7.1) * a * 0.35;
      sp[i * 3 + 1] = ey + Math.cos(i * 4.3) * a * 0.25;
      sp[i * 3 + 2] = ez - a * 2.2 * k;
    }
    sparks.geometry.attributes.position.needsUpdate = true;
  };

  return {
    root, body, wheels,
    wheelRadius: meta.wheelRadius,
    lights: { brake: lightMat },
    nitro,
    meta,
    stats: { triangles: meta.parts.reduce((s, p) => s + p.triangles, 0) },
  };
}
