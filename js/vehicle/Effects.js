/**
 * Effects — lightweight vehicle VFX, each a single draw call:
 *  - CarShadow: soft rounded-rectangle shadow projected onto the surface below.
 *    Its footprint is the car's outline projected on the ground, so it
 *    shortens/narrows as the car flips or rolls, and it fades and spreads with
 *    height — a reliable landing cue while airborne.
 *  - SkidMarks: ring buffer of tyre-mark quads with per-vertex alpha.
 *  - TireSmoke: pooled point sprites (custom shader, no textures).
 * All buffers are preallocated; nothing allocates per frame.
 */
import * as THREE from '../../vendor/three.module.min.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _n = new THREE.Vector3();
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Soft rounded-rectangle alpha mask computed with a signed-distance field. */
function roundedShadowTexture() {
  const W = 64, H = 128;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const hx = 0.36, hy = 0.42, rad = 0.12, soft = 0.13; // in UV-ish units (0..0.5 half extents)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W - 0.5, v = (y + 0.5) / H - 0.5;
      const qx = Math.abs(u) - (hx - rad), qy = Math.abs(v) - (hy - rad);
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
      let a = clamp(0.5 - out / soft, 0, 1) * 0.85;
      a = Math.max(a, Math.exp(-(((Math.abs(u) - 0.33) / 0.1) ** 2) - (((Math.abs(v) - 0.29) / 0.075) ** 2))); // tyre contact
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = Math.round(a * a * (3 - 2 * a) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export class CarShadow {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2); // lies in XZ, normal +Y
    this.mat = new THREE.MeshBasicMaterial({
      map: roundedShadowTexture(), color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.lastF = new THREE.Vector3(0, 0, 1);
    scene.add(this.mesh);
  }

  /**
   * @param {import('./Vehicle.js').Vehicle} v
   * @param {THREE.Vector3} pos interpolated car position
   * @param {THREE.Quaternion} quat interpolated car orientation
   */
  update(v, pos, quat) {
    const m = this.mesh;
    const gap = pos.y - v.groundY;
    if (v.groundY < -500 || gap > 18 || gap < -1) { m.visible = false; return; }
    m.visible = true;
    _n.copy(v.surfaceNormal);
    // Project the car's forward/side axes onto the surface plane.
    _f.set(0, 0, 1).applyQuaternion(quat); _f.addScaledVector(_n, -_f.dot(_n));
    _r.set(1, 0, 0).applyQuaternion(quat); _r.addScaledVector(_n, -_r.dot(_n));
    const fl = _f.length(), rl = _r.length();
    if (fl > 0.15) this.lastF.copy(_f).divideScalar(fl);
    const fN = this.lastF;
    const rN = _s.crossVectors(_n, fN).normalize();
    const h = Math.max(0, gap);
    const spread = 1 + h * 0.05;
    const L = Math.max(fl * 4.7, 1.6) * spread; // car is 4.4 m long, 1.3 m tall
    const W = Math.max(rl * 2.25, 1.45) * spread;
    _p.set(pos.x, v.groundY, pos.z).addScaledVector(_n, 0.03);
    m.matrix.makeBasis(_d.copy(rN).multiplyScalar(W), _n, _r.copy(fN).multiplyScalar(L));
    m.matrix.setPosition(_p);
    m.matrixWorldNeedsUpdate = true;
    this.mat.opacity = 0.94 * clamp(1 - h / 16, 0, 1);
  }
}

export class SkidMarks {
  /** @param {THREE.Scene} scene */
  constructor(scene, maxSegments = 700) {
    this.max = maxSegments;
    this.cursor = 0;
    this.count = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(maxSegments * 4 * 3), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(maxSegments * 4 * 4), 4);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.col.setUsage(THREE.DynamicDrawUsage);
    const idx = new Uint16Array(maxSegments * 6);
    for (let i = 0; i < maxSegments; i++) {
      const a = i * 4;
      idx.set([a, a + 2, a + 1, a, a + 3, a + 2], i * 6);
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setDrawRange(0, 0);
    this.geo = g;
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    // Per-wheel strip state
    this.wheels = [0, 1].map(() => ({
      active: false, last: new THREE.Vector3(), l: new THREE.Vector3(), r: new THREE.Vector3(), hasEdge: false,
    }));
  }

  clear() {
    this.count = 0; this.cursor = 0;
    this.geo.setDrawRange(0, 0);
    for (const w of this.wheels) { w.active = false; w.hasEdge = false; }
  }

  /**
   * @param {number} i wheel index (0/1)
   * @param {THREE.Vector3|null} p wheel contact point on the surface (null = no ground)
   * @param {THREE.Vector3} normal surface normal
   * @param {number} intensity 0..1
   */
  track(i, p, normal, intensity) {
    const w = this.wheels[i];
    if (!p || intensity < 0.15) { w.active = false; w.hasEdge = false; return; }
    if (!w.active) { w.active = true; w.hasEdge = false; w.last.copy(p); return; }
    const d = p.distanceTo(w.last);
    if (d < 0.45) return;
    if (d > 4) { w.last.copy(p); w.hasEdge = false; return; } // teleport / respawn
    _d.subVectors(p, w.last).divideScalar(d);
    _s.crossVectors(_d, normal).normalize().multiplyScalar(0.14);
    if (!w.hasEdge) { w.l.copy(w.last).add(_s); w.r.copy(w.last).sub(_s); w.hasEdge = true; }
    const seg = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.count = Math.min(this.count + 1, this.max);
    const lift = 0.025;
    const P = this.pos.array, C = this.col.array, o = seg * 12, oc = seg * 16;
    const nl = _p.copy(p).add(_s), nr = _f.copy(p).sub(_s);
    const verts = [w.l, w.r, nr, nl];
    for (let k = 0; k < 4; k++) {
      P[o + k * 3] = verts[k].x + normal.x * lift;
      P[o + k * 3 + 1] = verts[k].y + normal.y * lift;
      P[o + k * 3 + 2] = verts[k].z + normal.z * lift;
      C[oc + k * 4] = 0.05; C[oc + k * 4 + 1] = 0.035; C[oc + k * 4 + 2] = 0.08;
      C[oc + k * 4 + 3] = clamp(intensity, 0, 1) * 0.62;
    }
    w.l.copy(nl); w.r.copy(nr); w.last.copy(p);
    this.pos.addUpdateRange(o, 12); this.pos.needsUpdate = true;
    this.col.addUpdateRange(oc, 16); this.col.needsUpdate = true;
    this.geo.setDrawRange(0, this.count * 6);
  }
}

const smokeVert = /* glsl */`
attribute float aSize;
attribute float aAlpha;
attribute float aMix;
uniform float uScale;
varying float vAlpha;
varying float vMix;
varying float vSeed;
void main() {
  vSeed = float(gl_VertexID) * 2.4;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(aSize * uScale / max(-mv.z, 0.5), 256.0);
  gl_Position = projectionMatrix * mv;
  vAlpha = aAlpha;
  vMix = aMix;
}`;
const smokeFrag = /* glsl */`
uniform vec3 uColor;
uniform vec3 uColor2;
varying float vAlpha;
varying float vMix;
varying float vSeed;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float ang = atan(q.y, q.x);
  float d = length(q) * 2.0 * (1.12 + 0.16 * sin(ang * 3.0 + vSeed) + 0.1 * sin(ang * 5.0 + vSeed * 2.0));
  float a = smoothstep(1.0, 0.1, d) * vAlpha;
  if (a < 0.01) discard;
  vec3 col = mix(uColor, uColor2, vMix) * mix(0.72, 1.12, smoothstep(0.35, -0.35, q.y)) + vec3(0.16, 0.07, 0.0) * smoothstep(0.05, -0.4, q.y);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class TireSmoke {
  /** @param {THREE.Scene} scene */
  constructor(scene, max = 140, spark = false) {
    this.spark = spark;
    this.max = max;
    this.next = 0;
    this.density = 1;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.age = new Float32Array(max).fill(1);
    this.life = new Float32Array(max).fill(1);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.mix = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.mixAttr = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('aSize', this.sizeAttr);
    g.setAttribute('aAlpha', this.alphaAttr);
    g.setAttribute('aMix', this.mixAttr);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: smokeVert, fragmentShader: smokeFrag,
      uniforms: { uScale: { value: 400 }, uColor: { value: new THREE.Color(0xf4e4ee) }, uColor2: { value: new THREE.Color(0xd7b98c) } },
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.alive = 0;
    scene.add(this.points);
    this._acc = [0, 0, 0, 0];
    if (spark) {
      this.mat.blending = THREE.AdditiveBlending;
      this.points.renderOrder = 3; // sparks stay visible over dust
      this.mat.uniforms.uColor.value.set(0xffc261);
      this.mat.uniforms.uColor2.value.set(0xff6a1f);
    } else this.sparks = new TireSmoke(scene, 72, true);
  }

  /** Perspective scale so aSize is in metres. */
  setViewport(heightPx, fovDeg) {
    this.sparks?.setViewport(heightPx, fovDeg);
    this.mat.uniforms.uScale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  emit(x, y, z, vx, vy, vz, size = 1.2, alpha = 0.5, life = 1.1, mix = 0) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.age[i] = 0; this.life[i] = life * (0.8 + Math.random() * 0.4);
    this.s0[i] = size * 0.45; this.s1[i] = size * (1.6 + Math.random() * 0.6);
    this.a0[i] = alpha;
    this.mix[i] = mix;
  }

  /** Continuous emission from a wheel (rate scales with intensity & quality). */
  wheel(i, p, carVel, intensity, dt, mix = 0, rate = 14) {
    if (!p || intensity < 0.3) { this._acc[i] = 0; return; }
    this._acc[i] += dt * rate * intensity * this.density;
    while (this._acc[i] >= 1) {
      this._acc[i] -= 1;
      const j = () => (Math.random() - 0.5);
      this.emit(p.x + j() * 0.3, p.y + 0.25, p.z + j() * 0.3,
        carVel.x * 0.25 + j() * 1.6, 0.6 + Math.random() * 0.8, carVel.z * 0.25 + j() * 1.6,
        (mix ? 1.0 + intensity * 0.6 : 0.7 + intensity * 0.5), (mix ? 0.13 + intensity * 0.2 : 0.07 + intensity * 0.1), (mix ? 1.0 : 0.7) + intensity * 0.4, mix);
    }
  }

  /** Landing / impact dust burst. */
  burst(p, strength, mix = 0.8) {
    if (this.sparks && strength > 0.3) {
      const r = () => Math.random() - 0.5;
      for (let k = 0; k < 24 * strength; k++) this.sparks.emit(p.x + r() * 1.6, p.y + 0.15, p.z + r() * 1.6, r() * 11, 2 + Math.random() * 4, r() * 11, 0.26, 1, 0.55, Math.random());
    }
    const n = Math.round(clamp(strength, 0, 1) * 6 * this.density);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 3 * strength;
      this.emit(p.x + Math.cos(a) * 1.2, p.y + 0.2, p.z + Math.sin(a) * 1.8,
        Math.cos(a) * sp, 0.3 + Math.random() * 0.6, Math.sin(a) * sp, 0.9 + strength * 0.6, 0.1 + strength * 0.1, 0.7, mix);
    }
  }

  update(dt) {
    this.sparks?.update(dt);
    const P = this.posAttr.array, S = this.sizeAttr.array, A = this.alphaAttr.array, M = this.mixAttr.array;
    const drag = Math.exp(-1.9 * dt);
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.age[i] >= this.life[i]) { if (A[i] !== 0) { A[i] = 0; S[i] = 0; M[i] = 0; } continue; }
      alive++;
      this.age[i] += dt;
      const t = Math.min(1, this.age[i] / this.life[i]);
      this.v[i * 3] *= drag; this.v[i * 3 + 2] *= drag;
      this.v[i * 3 + 1] = this.v[i * 3 + 1] * drag + (this.spark ? -14 : 0.5) * dt;
      this.p[i * 3] += this.v[i * 3] * dt;
      this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt;
      this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      P[i * 3] = this.p[i * 3]; P[i * 3 + 1] = this.p[i * 3 + 1]; P[i * 3 + 2] = this.p[i * 3 + 2];
      S[i] = this.spark ? this.s0[i] : this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      A[i] = this.a0[i] * Math.min(1, t * 8) * Math.pow(1 - t, 1.6);
      M[i] = this.mix[i];
    }
    if (alive || this.alive) {
      this.posAttr.needsUpdate = true; this.sizeAttr.needsUpdate = true; this.alphaAttr.needsUpdate = true;
    }
    this.alive = alive;
    this.points.visible = alive > 0;
  }
}

/**
 * SpeedLines — nitro streaks rushing past the camera. One draw call, additive,
 * hidden (zero cost) when intensity is 0. Parented to the camera; positions are
 * updated in a preallocated buffer (no per-frame allocation).
 */
export class SpeedLines {
  constructor(camera, count = 44) {
    this.count = count;
    this.k = 0;
    const pos = new Float32Array(count * 4 * 3);
    const alpha = new Float32Array(count * 4);
    const idx = new Uint16Array(count * 6);
    this.seed = [];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = { a, r: 0, z: 0, len: 0, w: 0, v: 0.8 + Math.random() * 0.5 };
      SpeedLines.respawn(s, -4 - Math.random() * 30);
      this.seed.push(s);
      for (let j = 0; j < 4; j++) alpha[i * 4 + j] = j < 2 ? 0 : 1; // tail transparent → head bright
      const b = i * 4;
      idx.set([b, b + 1, b + 2, b + 2, b + 1, b + 3], i * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -20), 40);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uK: { value: 0 }, uColor: { value: new THREE.Color(0xf2fbff) } },
      vertexShader: 'attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform float uK; uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA * uK); }',
      // normal blending: additive streaks vanish against the bright desert sky/sand
      transparent: true, depthWrite: false, depthTest: false, fog: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 999;
    this.mesh.visible = false;
    camera.add(this.mesh);
  }

  /** Streaks start in the screen periphery (radius ∝ depth) and fly outward — never across the car. */
  static respawn(s, z) {
    s.a = Math.random() * Math.PI * 2;
    s.z = z;
    s.r = Math.abs(z) * (0.4 + Math.random() * 0.25);
    s.len = 3 + Math.random() * 5;
    s.w = Math.abs(z) * (0.0025 + Math.random() * 0.004); // ~constant on-screen thickness
  }

  /** @param {number} dt frame delta @param {number} target 0..1 intensity @param {number} speed m/s */
  update(dt, target, speed) {
    this.k += (target - this.k) * (1 - Math.exp(-(target > this.k ? 10 : 3) * dt)); // fast in, smooth fade
    if (this.k < 0.01) { this.mesh.visible = false; return; }
    this.mesh.visible = true;
    this.mat.uniforms.uK.value = this.k * 0.45;
    const p = this.mesh.geometry.attributes.position.array;
    const flow = (25 + speed * 1.4) * dt;
    for (let i = 0; i < this.count; i++) {
      const s = this.seed[i];
      s.z += flow * s.v;
      // recycle once the bright head leaves the screen edge (radius ≈ depth), so the visible part is always the head
      if (s.z > -1.5 || s.r > -s.z * 0.95) SpeedLines.respawn(s, -14 - Math.random() * 22);
      const c = Math.cos(s.a), si = Math.sin(s.a);
      const x = c * s.r, y = si * s.r * 0.62, wx = -si * s.w, wy = c * s.w;
      const z0 = s.z - s.len, z1 = s.z, o = i * 12;
      p[o] = x - wx; p[o + 1] = y - wy; p[o + 2] = z0;
      p[o + 3] = x + wx; p[o + 4] = y + wy; p[o + 5] = z0;
      p[o + 6] = x - wx; p[o + 7] = y - wy; p[o + 8] = z1;
      p[o + 9] = x + wx; p[o + 10] = y + wy; p[o + 11] = z1;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}

/** Showroom turntable under the car in the garage: dark reflective disc, red LED ring, silver rim. Hidden otherwise. */
export function buildShowroomStage() {
  const g = new THREE.Group();
  const flat = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.position.y = y; return m; };
  const disc = flat(new THREE.CircleGeometry(3.7, 72), new THREE.MeshStandardMaterial({ color: 0x15171d, metalness: 0.75, roughness: 0.3, envMapIntensity: 1.1 }), 0.012);
  disc.receiveShadow = true;
  const ring = (a, b, color) => flat(new THREE.RingGeometry(a, b, 72), new THREE.MeshBasicMaterial({ color, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 0.014);
  g.add(disc, ring(3.36, 3.5, 0xff2a44), ring(3.7, 3.84, 0xc9ced8));
  g.visible = false;
  return g;
}
