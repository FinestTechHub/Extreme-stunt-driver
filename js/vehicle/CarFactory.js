/**
 * CarFactory — fully procedural low-poly sports cars (no model files).
 * Hierarchy:
 *   root (physics transform, origin = ground contact centre)
 *    ├─ body (suspension bob + visual pitch/roll)
 *    │   └─ shell, cabin glass, spoiler, lights, stripes
 *    ├─ wheels[4] (steer pivot → spinning tyre)
 *    └─ underglow
 * The ground shadow lives in world space (see vehicle/Effects.js CarShadow).
 */
import * as THREE from '../../vendor/three.module.min.js';
import { glowTexture, mergeGeometries } from '../core/gfx.js';

const WHEEL_R = 0.36;

function sideProfile() {
  const s = new THREE.Shape();
  s.moveTo(-2.1, 0.34);
  s.lineTo(-2.14, 0.8);
  s.quadraticCurveTo(-2.05, 0.9, -1.72, 0.9);
  s.lineTo(-1.12, 0.93);
  s.lineTo(1.0, 0.86);
  s.quadraticCurveTo(1.7, 0.78, 2.02, 0.62);
  s.quadraticCurveTo(2.2, 0.52, 2.16, 0.36);
  s.lineTo(1.74, 0.3);
  s.absarc(1.3, 0.34, 0.44, 0, Math.PI, false);
  s.lineTo(-0.86, 0.3);
  s.absarc(-1.3, 0.34, 0.44, 0, Math.PI, false);
  s.lineTo(-2.1, 0.34);
  return s;
}

function cabinProfile() {
  const s = new THREE.Shape();
  s.moveTo(-1.18, 0.9);
  s.quadraticCurveTo(-0.95, 1.22, -0.62, 1.25);
  s.lineTo(0.28, 1.26);
  s.quadraticCurveTo(0.62, 1.2, 1.02, 0.87);
  s.lineTo(-1.18, 0.9);
  return s;
}

function extrudeAlongX(shape, width, bevel) {
  const depth = Math.max(0.01, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 2, curveSegments: 10,
  });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2); // shape X (length) → car +Z, extrusion → X
  g.computeVertexNormals();
  return g;
}

export function createCar(spec) {
  const root = new THREE.Group();
  root.name = `car-${spec.id}`;
  const body = new THREE.Group();
  root.add(body);

  const paint = new THREE.MeshStandardMaterial({ color: spec.color, metalness: 0.55, roughness: 0.3, envMapIntensity: 1.25 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0b0f1e, metalness: 0.9, roughness: 0.08, envMapIntensity: 1.6 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15131c, metalness: 0.3, roughness: 0.6 });
  const accent = new THREE.MeshBasicMaterial({ color: spec.accentColor, toneMapped: false });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xe8f6ff, toneMapped: false });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff1e3c, toneMapped: false });

  // Body parts are merged per material: 6 draw calls for the whole body.
  const parts = { paint: [], glass: [], dark: [], accent: [], head: [], tail: [] };
  const part = (key, geo, x = 0, y = 0, z = 0, rx = 0) => {
    if (rx) geo.rotateX(rx);
    geo.translate(x, y, z);
    parts[key].push(geo);
  };
  part('paint', extrudeAlongX(sideProfile(), 1.86, 0.07));
  part('glass', extrudeAlongX(cabinProfile(), 1.42, 0.06));
  for (const sx of [-1, 1]) part('accent', new THREE.BoxGeometry(0.02, 0.06, 2.3), sx * 0.935, 0.56, 0.05); // side stripes
  part('dark', new THREE.BoxGeometry(1.8, 0.05, 0.3), 0, 0.3, 2.02);   // splitter
  part('dark', new THREE.BoxGeometry(1.7, 0.12, 0.25), 0, 0.36, -2.06); // diffuser
  part('paint', new THREE.BoxGeometry(1.75, 0.05, 0.36), 0, 1.12, -1.86, 0.08); // wing
  for (const sx of [-1, 1]) {
    part('dark', new THREE.BoxGeometry(0.06, 0.24, 0.12), sx * 0.55, 0.99, -1.82);   // struts
    part('accent', new THREE.BoxGeometry(0.03, 0.16, 0.42), sx * 0.885, 1.12, -1.86); // end plates
    part('head', new THREE.BoxGeometry(0.42, 0.07, 0.06), sx * 0.56, 0.64, 2.04, -0.45);
  }
  part('tail', new THREE.BoxGeometry(1.6, 0.07, 0.04), 0, 0.78, -2.16);
  const mats = { paint, glass, dark, accent, head: headMat, tail: tailMat };
  for (const [key, geos] of Object.entries(parts)) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), mats[key]);
    mesh.name = `car-${key}`;
    body.add(mesh);
  }

  // Wheels
  const tyreGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.3, 18);
  tyreGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(WHEEL_R * 0.64, WHEEL_R * 0.64, 0.32, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeA = new THREE.BoxGeometry(0.33, 0.07, WHEEL_R * 1.15);
  const spokeB = new THREE.BoxGeometry(0.33, 0.07, WHEEL_R * 1.15); spokeB.rotateX(Math.PI / 2);
  const spokeGeo = mergeGeometries([spokeA, spokeB]);
  const tyreMat = new THREE.MeshLambertMaterial({ color: 0x17151d });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd8, metalness: 0.85, roughness: 0.25 });
  const wheels = [];
  const layout = [[0.82, 1.3, true], [-0.82, 1.3, true], [0.82, -1.3, false], [-0.82, -1.3, false]];
  for (const [x, z, front] of layout) {
    const pivot = new THREE.Group();
    pivot.position.set(x, WHEEL_R, z);
    const spin = new THREE.Group();
    spin.add(new THREE.Mesh(tyreGeo, tyreMat));
    spin.add(new THREE.Mesh(rimGeo, rimMat));
    spin.add(new THREE.Mesh(spokeGeo, accent));
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, front });
  }

  // Underglow (additive, cheap fake bloom)
  const glowMat = new THREE.MeshBasicMaterial({
    map: glowTexture(), color: spec.accentColor, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5.6), glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.04;
  root.add(glow);

  return { root, body, wheels, glow, wheelRadius: WHEEL_R };
}
