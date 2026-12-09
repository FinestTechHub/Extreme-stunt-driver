/**
 * PieceMeshes — turns SurfaceSet pieces into a handful of merged meshes
 * (one draw call per material) so whole tracks render in ~8 draw calls.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { mergeGeometries, rockGeometry, asphaltTexture, chevronTexture, checkerTexture, verticalGradient } from '../core/gfx.js';

export function createTrackMaterials(aniso = 4) {
  return {
    asphalt: new THREE.MeshLambertMaterial({ map: asphaltTexture(aniso), vertexColors: true }),
    ramp: new THREE.MeshLambertMaterial({ map: chevronTexture(aniso) }),
    side: new THREE.MeshLambertMaterial({ vertexColors: true }),
    paint: new THREE.MeshLambertMaterial({ color: 0xe6dcff, emissive: 0x2a2244 }),
    rock: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
    neonCyan: new THREE.MeshBasicMaterial({ color: 0x2ee8ff, toneMapped: false, side: THREE.DoubleSide }),
    neonPink: new THREE.MeshBasicMaterial({ color: 0xff3fb4, toneMapped: false }),
    lip: new THREE.MeshBasicMaterial({ color: 0xffc21a, toneMapped: false }),
    checker: new THREE.MeshLambertMaterial({
      map: checkerTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  };
}

/**
 * Deck top as a 4×4 grid whose vertex colours darken toward the edges —
 * baked contact shading that makes the deck edge read clearly (no extra draw call).
 */
function deckTop(w, l, band = 1.6) {
  const xs = [-w / 2, -w / 2 + band, w / 2 - band, w / 2];
  const zs = [-l / 2, -l / 2 + band, l / 2 - band, l / 2];
  const pos = [], uv = [], col = [], idx = [];
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      pos.push(xs[i], 0, zs[j]);
      uv.push((xs[i] + w / 2) / 8, (zs[j] + l / 2) / 8);
      const edgeX = i === 0 || i === 3, edgeZ = j === 0 || j === 3;
      const c = edgeX && edgeZ ? 0.42 : edgeX || edgeZ ? 0.58 : 1;
      col.push(c, c, c);
    }
  }
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    const a = j * 4 + i;
    idx.push(a, a + 4, a + 1, a + 1, a + 4, a + 5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Place a local-space geometry onto a piece (rotate by yaw, move to origin). */
function place(geo, piece, y = 0) {
  geo.rotateY(piece.yaw);
  geo.translate(piece.x, y, piece.z);
  return geo;
}

function boxAt(w, h, d, lx, y, lz) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(lx, y, lz);
  return g;
}

/** Strip following a ramp profile between lx0..lx1, lifted by `lift`. */
function rampSurface(p, lx0, lx1, lift, segs, uvScaleV) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const lz = t * p.length;
    const y = p.base + p.height * Math.pow(t, p.power) + lift;
    pos.push(lx0, y, lz, lx1, y, lz);
    uv.push(0, lz / uvScaleV, 1, lz / uvScaleV);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Vertical side wall under a ramp profile at local x = lx. */
function rampSide(p, lx, segs, facing) {
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const lz = t * p.length;
    const y = p.base + p.height * Math.pow(t, p.power);
    pos.push(lx, p.base, lz, lx, y, lz);
    if (i < segs) {
      const a = i * 2;
      if (facing > 0) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      else idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Thin vertical neon band following the ramp profile at local x = lx. */
function rampEdge(p, lx, segs) {
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const lz = t * p.length;
    const y = p.base + p.height * Math.pow(t, p.power);
    pos.push(lx, y - 0.14, lz, lx, y + 0.02, lz);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Build merged meshes for every piece in the set.
 * @param {import('./Surfaces.js').SurfaceSet} set
 * @param {ReturnType<typeof createTrackMaterials>} mats
 * @returns {THREE.Group}
 */
export function buildPieceMeshes(set, mats, { startLine = null, seed = 3 } = {}) {
  const buckets = { asphalt: [], ramp: [], side: [], rock: [], neonCyan: [], neonPink: [], lip: [], checker: [], paint: [] };
  let s = seed;

  for (const p of set.pieces) {
    if (p.type === 'box') {
      const { width: w, length: l } = p;
      buckets.asphalt.push(place(deckTop(w, l), p, p.top));

      // Slab sides: lit top band fading to dark — gives the deck visible thickness.
      const slab = boxAt(w, 1.2, l, 0, -0.62, 0);
      buckets.side.push(verticalGradient(place(slab, p, p.top), 0x6e5c9e, 0x1c1430, p.top - 0.02, p.top - 1.22));
      const depth = Math.max(12, Math.min(42, Math.min(w, l) * 0.75));
      const rock = rockGeometry(w * 0.56, l * 0.56, depth, s++);
      buckets.rock.push(place(rock, p, p.top - 1.15));

      // Neon edge rails (visual only — physics ignores them).
      buckets.neonCyan.push(place(boxAt(0.36, 0.16, l, w / 2 - 0.18, 0.06, 0), p, p.top));
      buckets.neonCyan.push(place(boxAt(0.36, 0.16, l, -w / 2 + 0.18, 0.06, 0), p, p.top));
      buckets.neonPink.push(place(boxAt(w, 0.16, 0.36, 0, 0.06, l / 2 - 0.18), p, p.top));
      buckets.neonPink.push(place(boxAt(w, 0.16, 0.36, 0, 0.06, -l / 2 + 0.18), p, p.top));
      // Lane-edge paint lines 1.4 m inside the long edges (perspective lines → depth).
      for (const sx of [-1, 1]) {
        const line = new THREE.PlaneGeometry(0.22, l - 3);
        line.rotateX(-Math.PI / 2);
        line.translate(sx * (w / 2 - 1.4), 0.015, 0);
        buckets.paint.push(place(line, p, p.top));
      }
      // Edge light posts just outside the deck every 12 m (strong parallax cue).
      const n = Math.max(2, Math.floor(l / 12));
      for (let k = 0; k <= n; k++) {
        const lz = -l / 2 + 1 + ((l - 2) * k) / n;
        for (const sx of [-1, 1]) {
          const post = new THREE.BoxGeometry(0.2, 1.5, 0.2);
          post.translate(sx * (w / 2 + 0.14), -0.35, lz);
          buckets.neonCyan.push(place(post, p, p.top));
        }
      }
      // Corner pylons
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const py = new THREE.CylinderGeometry(0.18, 0.28, 2.4, 6);
        py.translate(sx * (w / 2 - 0.4), 1.2, sz * (l / 2 - 0.4));
        buckets.neonPink.push(place(py, p, p.top));
      }
    } else if (p.type === 'ramp') {
      const w = p.width, segs = 16;
      buckets.ramp.push(place(rampSurface(p, -w / 2, w / 2, 0, segs, 4), p));
      const top = p.base + p.height;
      buckets.side.push(verticalGradient(place(rampSide(p, w / 2, segs, 1), p), 0x7a68ad, 0x1c1430, top, p.base));
      buckets.side.push(verticalGradient(place(rampSide(p, -w / 2, segs, -1), p), 0x7a68ad, 0x1c1430, top, p.base));
      const back = new THREE.PlaneGeometry(w, p.height);
      back.translate(0, p.base + p.height / 2, p.length);
      buckets.side.push(verticalGradient(place(back, p), 0x7a68ad, 0x1c1430, top, p.base));
      buckets.neonCyan.push(place(rampSurface(p, w / 2 - 0.26, w / 2, 0.04, segs, 4), p));
      buckets.neonCyan.push(place(rampSurface(p, -w / 2, -w / 2 + 0.26, 0.04, segs, 4), p));
      // Neon contour along the top edge of both side walls (reads from any angle).
      for (const sx of [-1, 1]) buckets.neonCyan.push(place(rampEdge(p, sx * (w / 2 + 0.03), segs), p));
      const lip = new THREE.BoxGeometry(w, 0.1, 0.4);
      lip.rotateX(-p.lipAngle);
      lip.translate(0, p.base + p.height - 0.02, p.length - 0.2);
      buckets.lip.push(place(lip, p));
      // Back edge of the lip (vertical) in gold so the drop-off is obvious.
      const lipBack = new THREE.BoxGeometry(w, 0.14, 0.06);
      lipBack.translate(0, p.base + p.height - 0.1, p.length + 0.03);
      buckets.lip.push(place(lipBack, p));
    }
  }

  if (startLine) {
    const g = new THREE.PlaneGeometry(startLine.width, 2.4);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (startLine.width / 3), uv.getY(i));
    g.rotateY(startLine.yaw || 0);
    g.translate(startLine.x, startLine.y + 0.01, startLine.z);
    buckets.checker.push(g);
    // Start arch
    const hw = startLine.width / 2 - 1;
    for (const sx of [-1, 1]) {
      const post = new THREE.BoxGeometry(0.45, 8, 0.45);
      post.translate(startLine.x + sx * hw, startLine.y + 4, startLine.z);
      buckets.neonPink.push(post);
    }
    const beam = new THREE.BoxGeometry(hw * 2 + 0.45, 0.28, 0.3);
    beam.translate(startLine.x, startLine.y + 8, startLine.z);
    buckets.neonCyan.push(beam);
  }

  const group = new THREE.Group();
  group.name = 'track';
  for (const [key, geos] of Object.entries(buckets)) {
    if (!geos.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(geos), mats[key]);
    mesh.name = `track-${key}`;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
  }
  return group;
}
