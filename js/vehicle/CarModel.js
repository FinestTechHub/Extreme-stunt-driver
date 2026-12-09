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
  const high = o.quality === 'high';
  const MatClass = high ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const absolute = meta.materials === 'esd-pbr-1';
  const bodyMat = new MatClass({
    map: color, normalMap: normal, metalnessMap: mr, roughnessMap: mr,
    metalness: absolute ? 1 : 0.35, roughness: absolute ? 1 : 0.75, envMapIntensity: absolute ? 1.25 : 1.1,
  });
  if (high) {
    bodyMat.clearcoat = 1;
    bodyMat.clearcoatRoughness = 0.06;
    if (absolute) bodyMat.clearcoatMap = mr; // three.js samples the R channel
  }
  const wheelMat = new THREE.MeshStandardMaterial({
    map: color, normalMap: normal, metalnessMap: mr, roughnessMap: mr,
    metalness: absolute ? 1 : 0.9, roughness: 1, envMapIntensity: 1,
  });

  const root = new THREE.Group();
  root.name = 'car';
  const body = new THREE.Group();
  root.add(body);

  const wheels = [];
  for (const part of meta.parts) {
    const geo = buildGeometry(buf, part, meta.positionScale);
    if (part.name === 'body') {
      const m = new THREE.Mesh(geo, bodyMat);
      m.castShadow = true;
      body.add(m);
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
  for (const sx of [-1, 1]) lightGeo.push(quad(sx * tl.x, tl.y, tl.z, tl.w, tl.h, Math.PI));
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const merged = new THREE.BufferGeometry();
  {
    const pos = [], idx = [];
    let base = 0;
    for (const g of lightGeo) {
      const a = g.attributes.position.array;
      for (let i = 0; i < a.length; i++) pos.push(a[i]);
      for (const i of g.index.array) idx.push(i + base);
      base += a.length / 3;
    }
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    merged.setIndex(idx);
  }
  const brake = new THREE.Mesh(merged, lightMat);
  brake.renderOrder = 2;
  body.add(brake);

  return {
    root, body, wheels,
    wheelRadius: meta.wheelRadius,
    lights: { brake: lightMat },
    meta,
    stats: { triangles: meta.parts.reduce((s, p) => s + p.triangles, 0) },
  };
}
