/**
 * Procedural graphics helpers: canvas textures and geometry merging.
 * Every texture is generated at runtime — the game ships zero image files.
 */
import * as THREE from '../../vendor/three.module.min.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function finish(c, { repeat = false, srgb = true, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Deterministic PRNG so procedural content is identical every load. */
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Dark asphalt with subtle aggregate and a 4 m grid for speed perception (1 tile = 8 m). */
export function asphaltTexture(aniso) {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#3b3552'; g.fillRect(0, 0, 256, 256);
  const r = rng(7);
  for (let i = 0; i < 2600; i++) {
    const v = 40 + r() * 50;
    g.fillStyle = `rgba(${v + 10},${v + 6},${v + 24},${0.25 + r() * 0.35})`;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 1.5, 1 + r() * 1.5);
  }
  g.strokeStyle = 'rgba(170,150,235,0.24)'; g.lineWidth = 2;
  for (const p of [0, 128]) {
    g.beginPath(); g.moveTo(p + 1, 0); g.lineTo(p + 1, 256); g.stroke();
    g.beginPath(); g.moveTo(0, p + 1); g.lineTo(256, p + 1); g.stroke();
  }
  return finish(c, { repeat: true, aniso });
}

/** Yellow/black chevrons pointing along +V for ramps. */
export function chevronTexture(aniso) {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#1d1a26'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffc21a';
  for (let k = 0; k < 2; k++) {
    const y = k * 64;
    g.beginPath();
    g.moveTo(0, y + 54); g.lineTo(64, y + 14); g.lineTo(128, y + 54);
    g.lineTo(128, y + 34); g.lineTo(64, y - 6); g.lineTo(0, y + 34);
    g.closePath(); g.fill();
  }
  return finish(c, { repeat: true, aniso });
}

/** Black/white checker for the start line. */
export function checkerTexture() {
  const [c, g] = canvas(64, 16);
  for (let x = 0; x < 8; x++) for (let y = 0; y < 2; y++) {
    g.fillStyle = (x + y) % 2 ? '#f4f4f8' : '#15131c';
    g.fillRect(x * 8, y * 8, 8, 8);
  }
  const t = finish(c, { repeat: true, aniso: 1 });
  t.magFilter = THREE.NearestFilter;
  return t;
}

/** Soft radial glow — underglow, sun flare, cloud puffs, blob shadow. */
export function glowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const [c, g] = canvas(128, 128);
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, inner);
  grd.addColorStop(1, outer);
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  return finish(c, { aniso: 1 });
}

/** Tileable cloud-sea texture made of soft overlapping puffs. */
export function cloudTexture() {
  const [c, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  const r = rng(21);
  for (let i = 0; i < 70; i++) {
    const x = r() * 256, y = r() * 256, rad = 18 + r() * 46, a = 0.08 + r() * 0.16;
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
      const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      grd.addColorStop(0, `rgba(255,236,245,${a})`);
      grd.addColorStop(1, 'rgba(255,236,245,0)');
      g.fillStyle = grd;
      g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  return finish(c, { repeat: true, aniso: 2 });
}

/**
 * Merge geometries into one non-indexed BufferGeometry.
 * Supports position / normal / uv / color; missing uv or color are zero/white filled.
 */
export function mergeGeometries(geos) {
  const list = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const hasColor = list.some((g) => g.attributes.color);
  let count = 0;
  for (const g of list) {
    if (!g.attributes.normal) g.computeVertexNormals();
    count += g.attributes.position.count;
  }
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = hasColor ? new Float32Array(count * 3) : null;
  let o = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), o * 2);
    if (col) {
      if (g.attributes.color) col.set(g.attributes.color.array.subarray(0, n * 3), o * 3);
      else col.fill(1, o * 3, (o + n) * 3);
    }
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

/** Paint a vertical colour gradient into a geometry's color attribute. */
export function verticalGradient(geo, top, bottom, yTop, yBottom) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position;
  const ct = new THREE.Color(top), cb = new THREE.Color(bottom), c = new THREE.Color();
  const arr = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.clamp((p.getY(i) - yBottom) / (yTop - yBottom), 0, 1);
    c.copy(cb).lerp(ct, t);
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/**
 * Low-poly floating-rock underside: an inverted, noise-displaced cone, flat shaded.
 * @returns non-indexed geometry with vertex colours, top at y=0
 */
export function rockGeometry(radiusX, radiusZ, depth, seed) {
  const r = rng(seed);
  const geo = new THREE.ConeGeometry(1, 1, 9, 4, false);
  geo.rotateX(Math.PI); // point down
  geo.translate(0, -0.5, 0); // top cap at y=0
  const p = geo.attributes.position;
  // Displace shared vertices consistently (key by rounded position) to keep it watertight.
  const cache = new Map();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let d = cache.get(key);
    if (!d) { d = [0.82 + r() * 0.36, (r() - 0.5) * 0.12]; cache.set(key, d); }
    const isTop = y > -0.001;
    const s = isTop ? 1 : d[0];
    p.setXYZ(i, x * s * radiusX, (y + (isTop ? 0 : d[1])) * depth, z * s * radiusZ);
  }
  const ni = geo.toNonIndexed();
  ni.computeVertexNormals();
  return verticalGradient(ni, 0x6b5a7d, 0x231a33, 0, -depth);
}
