/**
 * DesertCanyon — Stage A environment + Canyon Sprint track visuals.
 *
 * Every visible ground surface is generated from the SAME RoadPiece height
 * function the physics uses, so what you see is what you drive on.
 *
 * Draw-call plan (typical view): sky 1, far desert 1, mesas 1, per visible
 * chunk (≈4): road 1 + terrain 1 + walls 1 + props (rocks/rails/posts/veg) 6,
 * ramps 1, gate pillars 1, signs/banners 1, atmosphere 2.
 * Chunks and their props beyond `VIEW_DIST` are hidden (distance visibility).
 * V2: builds BOTH desert roads (the 7.9 km Canyon Grand Run sprint and the 3.2 km
 * Dune Circuit loop) once at boot; `use(kind)` switches the active road — only the
 * shared scenery, lights and fog exist once, chunk trees are toggled per road.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { loadTexture } from '../core/Assets.js';
import { buildCanyonSprint, CANYON_SECTIONS } from './tracks/canyonSprint.js';
import { buildDuneCircuit } from './tracks/duneCircuit.js';
import { buildAtmosphere } from './Atmosphere.js';

const CHUNK = 250;          // m of road per chunk
const VIEW_DIST = 520;      // chunk visibility radius (fog hides the cut)
const PROP_DIST = 360;      // rocks/rails visibility radius
const SUN_DIR = new THREE.Vector3(-0.42, 0.62, -0.66).normalize(); // late-morning sun, behind-left at the start
const FOG = 0xd8c3a2;

// Deterministic hash noise.
function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const h = (a, b) => hash(a * 57 + b * 131);
  return (h(ix, iz) * (1 - u) + h(ix + 1, iz) * u) * (1 - v) + (h(ix, iz + 1) * (1 - u) + h(ix + 1, iz + 1) * u) * v;
}
/** Far desert height (large dunes / swells). */
function farH(x, z) {
  return 3 + 9 * (vnoise(x / 260, z / 260) - 0.5) + 3.5 * (vnoise(x / 90 + 7, z / 90 - 3) - 0.5);
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 0..1 canyon wall presence at distance s (fades in/out inside the guard-railed sections). */
export function canyonFactor(s) {
  let f = 0;
  for (const [a, b] of CANYON_SECTIONS) f = Math.max(f, Math.min(smooth(a + 5, a + 45, s), 1 - smooth(b - 45, b - 5, s)));
  return f;
}

function geom(pos, uv, idx, col, nrm) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  if (nrm) g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  else g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * @param {{aniso:number, tier:object, sky?:object, texMax?:number}} o
 *   sky: result of world/Sky.js loadSky() — HDRI backdrop/IBL; supplies sun direction and fog colour.
 */
export async function createDesertCanyon(o = {}) {
  const group = new THREE.Group();
  group.name = 'DesertCanyon';
  const aniso = o.aniso || 1;
  const sky = o.sky || null;
  if (sky) SUN_DIR.copy(sky.sunDir);
  const tm = o.texMax; // low tier: 512² uploads

  // ------------------------------------------------------------ materials
  const [aCol, aNrm, sCol, sNrm, rCol, rNrm] = await Promise.all([
    loadTexture('assets/textures/asphalt_col.jpg', { maxSize: tm, srgb: true, repeat: true, aniso }),
    loadTexture('assets/textures/asphalt_nrm.jpg', { maxSize: tm, repeat: true, aniso }),
    loadTexture('assets/textures/sand_col.jpg', { maxSize: tm, srgb: true, repeat: true, aniso }),
    loadTexture('assets/textures/sand_nrm.jpg', { maxSize: tm, repeat: true, aniso }),
    loadTexture('assets/textures/rock_col.jpg', { maxSize: tm, srgb: true, repeat: true, aniso }),
    loadTexture('assets/textures/rock_nrm.jpg', { maxSize: tm, repeat: true, aniso }),
  ]);
  const mats = {
    // Albedo comes from the colour-graded textures (tools/assets/build-textures.py); colour = 1.
    road: new THREE.MeshStandardMaterial({ map: aCol, normalMap: aNrm, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 1.35, roughnessMap: aNrm, metalness: 0, vertexColors: true, envMapIntensity: 0.75 }),
    sand: new THREE.MeshStandardMaterial({ map: sCol, normalMap: sNrm, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 1.85, roughnessMap: sNrm, metalness: 0, vertexColors: true, envMapIntensity: 0.5 }),
    rock: new THREE.MeshStandardMaterial({ map: rCol, normalMap: rNrm, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 1.65, roughnessMap: rNrm, metalness: 0, vertexColors: true, envMapIntensity: 0.55 }),
    farSand: new THREE.MeshStandardMaterial({ map: sCol, roughness: 1, metalness: 0, envMapIntensity: 0.5, vertexColors: true }),
    rail: new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: 0.5, roughness: 0.55 }),   // weathered galvanised steel
    pebble: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, metalness: 0, vertexColors: true }),
    post: new THREE.MeshStandardMaterial({ color: 0x6e7276, metalness: 0.45, roughness: 0.62 }),
    ramp: new THREE.MeshStandardMaterial({ map: aCol, roughness: 0.85, metalness: 0, vertexColors: true, side: THREE.DoubleSide, envMapIntensity: 0.5 }),
  };

  // Warm sunlit rim on cliff edges and boulders.
  mats.rock.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.55, 0.22, 0.07) * pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0) * 0.35;`);
  };

  // ------------------------------------------------------------- sky + light
  // With an HDRI the image-based light is the ambient term; the hemisphere light is only a weak fill.
  const skyDome = sky ? null : buildSky();
  if (skyDome) group.add(skyDome);
  const hemi = new THREE.HemisphereLight(0x9189e0, 0x8a5636, sky ? 0.5 : 1.05);
  group.add(hemi);
  const sun = new THREE.DirectionalLight(0xffbd73, sky ? sky.meta.sunIntensity : 2.7);
  sun.position.copy(SUN_DIR).multiplyScalar(60);
  sun.shadow.camera.left = -34; sun.shadow.camera.right = 34;
  sun.shadow.camera.top = 34; sun.shadow.camera.bottom = -34;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 140;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.08;
  group.add(sun, sun.target);
  const fog = sky ? new THREE.Fog(sky.fogColor.clone(), 140, 1400) : new THREE.Fog(FOG, 160, 1150);

  // ------------------------------------------------- roads (both, built once)
  const worlds = {};
  const vegAll = [];
  for (const kind of ['sprint', 'circuit']) {
  const T = kind === 'circuit' ? buildDuneCircuit() : buildCanyonSprint();
  const road = T.road;
  const wroot = new THREE.Group();
  wroot.name = `road-${kind}`;
  const chunks = [];
  const nChunks = Math.ceil(road.length / CHUNK);
  const gaps = road.gaps;
  for (let c = 0; c < nChunks; c++) {
    const s0 = c * CHUNK, s1 = Math.min(road.length, (c + 1) * CHUNK);
    const ch = { s0, s1, group: new THREE.Group(), props: new THREE.Group(), center: new THREE.Vector3() };
    const mid = road.frameAt((s0 + s1) / 2, {});
    ch.center.set(mid.x, mid.y, mid.z);
    // Row positions (fine for the road, coarser for terrain), plus exact gap edges.
    const rows = (step) => {
      const r = [];
      for (let s = s0; s < s1 - 0.01; s += step) r.push(s);
      r.push(s1);
      for (const [a, b] of gaps) for (const e of [a, b]) if (e > s0 && e < s1) r.push(e - 0.02, e + 0.02);
      return r.sort((x, y) => x - y);
    };
    ch.road = new THREE.Mesh(buildRoad(road, rows(2)), mats.road);
    ch.terrain = new THREE.Mesh(buildTerrain(road, rows(4)), mats.sand);
    ch.group.add(ch.road, ch.terrain);
    const wg = buildWalls(road, rows(2.5));
    if (wg) { ch.walls = new THREE.Mesh(wg, mats.rock); ch.walls.castShadow = ch.walls.receiveShadow = true; ch.group.add(ch.walls); }
    ch.road.receiveShadow = ch.terrain.receiveShadow = true;
    wroot.add(ch.group, ch.props);
    chunks.push(ch);
  }

  // ------------------------------------------------------- per-road props
  const rockGeo = makeRockGeometry();
  buildRocksAndRails(road, chunks, rockGeo, mats);
  const vegMeshes = buildVegetation(road, chunks);
  vegAll.push(...vegMeshes);
  const ramps = new THREE.Mesh(buildRamps(T.ramps), mats.ramp);
  ramps.receiveShadow = true;
  wroot.add(ramps);
  const gates = buildGatesAndSigns(T, road);
  wroot.add(gates.group);
  worlds[kind] = { kind, T, road, chunks, gates, root: wroot, layoutId: T.layoutId, spawn: T.spawn,
    checkpoints: T.checkpoints, finish: T.finish, features: T.features, ramps: T.ramps,
    set: T.set, closed: !!T.closed, lapLength: T.lapLength || 0 };
  }

  // ------------------------------------------------------- shared scenery
  // Distant relief: two hazy mountain ridge rings (with the HDRI) or the legacy mesas.
  const rockGeoShared = makeRockGeometry();
  const ridges = sky ? buildRidges(worlds.sprint.road, sky) : null;
  if (ridges) group.add(ridges);
  else group.add(buildMesas(worlds.sprint.road, rockGeoShared, mats.rock));
  // V3 fix: per-road far-desert sheets. A single sprint-built sheet spans the circuit's
  // corner of the map at base height and buries the circuit road under sand.
  for (const kind of ['sprint', 'circuit']) worlds[kind].root.add(buildFarDesert(worlds[kind].road, mats.farSand));
  const atmo = buildAtmosphere(sky, farH);
  group.add(atmo.group);
  for (const kind of ['sprint', 'circuit']) group.add(worlds[kind].root);

  // ------------------------------------------------------------- API
  let active = worlds[o.track || 'sprint'];
  const stats = { chunks: worlds.sprint.chunks.length + worlds.circuit.chunks.length, tris: 0 };
  group.traverse((m) => { if (m.isMesh) stats.tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3 * (m.isInstancedMesh ? m.count : 1); });
  const api = {
    group, fog, sun, stats,
    kind: active.kind,
    set: active.set, road: active.road, spawn: active.spawn, checkpoints: active.checkpoints,
    finish: active.finish, features: active.features, ramps: active.ramps,
    layoutId: active.layoutId, gates: active.gates, closed: active.closed, lapLength: active.lapLength,
    arrows: { update() {} }, // RouteArrows interface (the canyon uses gates/signs instead)
    /** V2: switch the active road ('sprint' | 'circuit'). Cheap: visibility + field swap. */
    use(kind) {
      if (!worlds[kind]) return;
      const changed = active.kind !== kind;
      active = worlds[kind];
      api.kind = kind;
      api.set = active.set; api.road = active.road; api.spawn = active.spawn;
      api.checkpoints = active.checkpoints; api.finish = active.finish;
      api.features = active.features; api.ramps = active.ramps;
      api.layoutId = active.layoutId; api.gates = active.gates;
      api.closed = active.closed; api.lapLength = active.lapLength;
      // Always enforce visibility (boot selects the same road it activated — the other
      // road must still be hidden, or it renders alongside and doubles the draw calls).
      for (const k of ['sprint', 'circuit']) worlds[k].root.visible = k === kind;
      if (changed) api._dirtyChunks = true;
    },
    /** Per-frame: sky follows camera, shadow box follows the car, chunk/prop distance visibility. */
    update(cameraPos, focus) {
      atmo.update(cameraPos);
      if (skyDome) skyDome.position.copy(cameraPos);
      if (focus) {
        sun.target.position.copy(focus);
        sun.position.copy(focus).addScaledVector(SUN_DIR, 60);
      }
      // Far, higher stretches of the loop would be seen from underneath (floating edges and rocks): hide them.
      const carS = focus ? active.road.toLocal(focus.x, focus.z, {}).lz : 0;
      for (const ch of active.chunks) {
        const under = focus && ch.center.y - focus.y > 12 && Math.min(Math.abs(ch.s0 - carS), Math.abs(ch.s1 - carS)) > 300;
        const d = Math.max(0, Math.hypot(cameraPos.x - ch.center.x, cameraPos.z - ch.center.z) - CHUNK / 2);
        ch.group.visible = d < VIEW_DIST && !under;
        ch.props.visible = d < PROP_DIST && !under;
      }
    },
    /** Shadows only on medium/high: one directional light, car casters only. */
    setTier(tier, renderer) {
      atmo.setTier(tier.id);
      const decor = tier.id === 'high' ? 1 : tier.id === 'medium' ? 0.7 : 0.4;   // QUALITY decor
      for (const im of vegAll) im.count = Math.max(1, Math.round(im.userData.base * decor));
      const size = tier.id === 'high' ? 2048 : tier.id === 'medium' ? 1024 : 0;
      const on = size > 0;
      const type = tier.id === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
      if (renderer.shadowMap.enabled !== on || (on && renderer.shadowMap.type !== type)) {
        renderer.shadowMap.enabled = on;
        renderer.shadowMap.type = type;
        if (o.onMaterialsChanged) o.onMaterialsChanged(); // car/effects outside this group recompile too
        group.traverse((m) => { if (m.material) m.material.needsUpdate = true; });
      }
      sun.castShadow = on;
      if (on && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      }
      api.shadows = on;
    },
  };
  return api;
}

// ======================================================================= builders

function buildSky() {
  const g = new THREE.SphereGeometry(1300, 32, 16);
  const pos = g.attributes.position, col = [];
  const zen = new THREE.Color(0x2f6fc0), mid = new THREE.Color(0x8ab8e8), hor = new THREE.Color(0xf0dcc0), sunC = new THREE.Color(0xfff6e0);
  const c = new THREE.Color(), v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const h = Math.max(0, v.y);
    if (h < 0.12) c.copy(hor).lerp(mid, h / 0.12); else c.copy(mid).lerp(zen, Math.min(1, (h - 0.12) / 0.6));
    if (v.y < 0) c.copy(hor);
    const sd = Math.max(0, v.dot(SUN_DIR));
    c.lerp(sunC, Math.pow(sd, 24) * 0.9 + Math.pow(sd, 4) * 0.12);
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

/** Road ribbon: shoulders + asphalt with painted lines (vertex-colour multipliers on the asphalt texture). */
function buildRoad(road, rows) {
  const pos = [], uv = [], col = [], nrm = [], idx = [];
  const hw = road.halfWidth, e = road.edge;
  const L = {}, N = {};
  const PAINT = [7.2, 7.2, 7.0], YELLOW = [8.6, 6.4, 1.6], GRAVEL = [1.75, 1.5, 1.2], ASPH = [1.0, 1.0, 1.0];
  const WEAR = [0.74, 0.74, 0.77];
  const DUST = [1.45, 1.22, 0.95]; // sand blown onto the road edges                       // darkened wheel paths (per-lane tyre polish)
  // Cross-section columns (lateral d, colour, isWear) — duplicated at colour changes so paint edges are crisp.
  // Wear band edges get a per-row lateral wobble so the strips weave like real traffic wear.
  const wIn = hw * 0.39, wOut = hw * 0.59;
  const cols = [
    [-e, GRAVEL, 0], [-hw - 0.15, GRAVEL, 0], [-hw - 0.15, PAINT, 0], [-hw + 0.1, PAINT, 0], [-hw + 0.1, DUST, 0], [-hw + 1.2, ASPH, 0],
    [-wOut, ASPH, 0], [-wOut, WEAR, 1], [-wIn, WEAR, 1], [-wIn, ASPH, 0], [-0.12, ASPH, 0],
    [0.12, ASPH, 0], [wIn, ASPH, 0], [wIn, WEAR, 1], [wOut, WEAR, 1], [wOut, ASPH, 0],
    [hw - 1.2, ASPH, 0], [hw - 0.1, DUST, 0], [hw - 0.1, PAINT, 0], [hw + 0.15, PAINT, 0], [hw + 0.15, GRAVEL, 0], [e, GRAVEL, 0],
  ];
  // All consecutive column pairs — the duplicated columns are crisp colour-change edges; every
  // pair must be emitted (zero-width ones draw nothing) or the wear wobble would open seams.
  const quads = cols.map((_, i) => i).slice(0, -1).map((i) => [i, i + 1]);
  const frame = {};
  let base = 0;
  for (let r = 0; r < rows.length; r++) {
    const s = rows[r];
    road.frameAt(s, frame);
    const rx = -frame.tz, rz = frame.tx;
    for (const [d, c, isWear] of cols) {
      // Weaving wear path: the whole wear zone on one side shifts together (mesh stays contiguous).
      const inWear = Math.abs(d) >= wIn - 0.001 && Math.abs(d) <= wOut + 0.001;
      const dd = d + (inWear ? (vnoise(s / 12 + (d < 0 ? 41 : 0), 7.3) - 0.5) * 0.9 : 0);
      const x = frame.x + rx * dd, z = frame.z + rz * dd;
      road.toLocal(x, z, L);
      let y = road.heightAt(L);
      if (y === null || road.inGap(s)) y = frame.y; // gap rows are skipped below
      road.normalAt(L, N);
      let cc = c;
      if (c === GRAVEL) { // mottled gravel; warm tyre-dust tint right against the asphalt edge
        const m = 0.9 + 0.2 * vnoise(s / 1.35 + d * 0.7, d * 1.1);
        const du = Math.abs(d) < hw + 1 ? [1.12, 1.02, 0.84] : [1, 1, 1];
        cc = [c[0] * m * du[0], c[1] * m * du[1], c[2] * m * du[2]];
      } else if (isWear) {
        const w = 0.86 + 0.28 * vnoise(s / 6.5 + d, d * 0.31);   // patchy wear along the strip
        cc = [c[0] * w, c[1] * w, c[2] * w];
      }
      pos.push(x, y + 0.005, z); nrm.push(N.x, N.y, N.z); col.push(...cc);
      uv.push(d / 5, s / 5);
    }
    if (r > 0 && !road.inGap((rows[r - 1] + s) / 2)) {
      const a = base - cols.length, b = base;
      for (const [i, j] of quads) idx.push(a + i, a + j, b + i, a + j, b + j, b + i); // CCW seen from above
    }
    base += cols.length;
  }
  // V1: red/white kerbs on tight, unbarricaded bends — visual only (2 cm above the surface).
  {
    const curv = [];
    for (let r = 0; r < rows.length; r++) {
      const s0 = rows[Math.max(0, r - 1)], s1 = rows[Math.min(rows.length - 1, r + 1)];
      const y0 = road.frameAt(s0, {}).yaw, y1 = road.frameAt(s1, {}).yaw;
      let dy = y1 - y0;
      if (dy > Math.PI) dy -= 2 * Math.PI; else if (dy < -Math.PI) dy += 2 * Math.PI;
      curv.push(dy / Math.max(0.5, s1 - s0));
    }
    const KRED = [6.4, 0.42, 0.38], KWHT = [6.6, 6.5, 6.3];   // paint-scale multipliers on the asphalt texture
    for (let r = 1; r < rows.length; r++) {
      const s = rows[r], sp = rows[r - 1];
      if (s - sp > 3 || Math.abs(curv[r]) < 0.013 || Math.abs(curv[Math.max(0, r - 2)]) < 0.009) continue;
      const side = curv[r] > 0 ? -1 : 1;                    // inside of the bend
      if (road.hasBarrier(side, s) || road.hasBarrier(-side, s) || road.inGap(s) || road.inGap(sp)) continue;
      const kc = Math.floor(s / 2) % 2 ? KRED : KWHT;
      const b = pos.length / 3;
      for (const [ss, dde] of [[sp, hw - 0.04], [sp, hw + 0.75], [s, hw - 0.04], [s, hw + 0.75]]) {
        road.frameAt(ss, frame);
        const rx2 = -frame.tz, rz2 = frame.tx;
        const x = frame.x + rx2 * dde * side, z = frame.z + rz2 * dde * side;
        road.toLocal(x, z, L);
        const y = (road.heightAt(L) ?? frame.y) + 0.02;
        road.normalAt(L, N);
        pos.push(x, y, z); nrm.push(N.x, N.y, N.z); col.push(...kc); uv.push(dde / 5, ss / 5);
      }
      // Winding (verified against the road strips): side>0 → (in,out) pairs run toward -right.
      if (side > 0) idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
      else idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }

  // Skid marks: pairs of fading tyre tracks scattered along the road.
  for (let k = Math.ceil(rows[0] / 85); k * 85 + 18 <= rows[rows.length - 1]; k++) {
    const start = k * 85, lane = (hash(k) - 0.5) * hw, drift = (hash(k + 9) - 0.5) * 2.4;
    if (road.inGap(start) || road.inGap(start + 18)) continue;
    for (const tyre of [-0.8, 0.8]) {
      const b0 = pos.length / 3;
      for (let j = 0; j <= 8; j++) {
        const s = start + j * 2.25, t = j / 8, dark = 1 - 0.55 * Math.sin(Math.PI * t);
        road.frameAt(s, frame);
        for (const w of [-0.14, 0.14]) {
          const d = lane + tyre + drift * t * t + w;
          road.toLocal(frame.x - frame.tz * d, frame.z + frame.tx * d, L);
          road.normalAt(L, N);
          pos.push(L.wx, (road.heightAt(L) ?? frame.y) + 0.012, L.wz); nrm.push(N.x, N.y, N.z); col.push(dark, dark, dark); uv.push(d / 5, s / 5);
        }
        if (j) { const a = b0 + (j - 1) * 2, b = a + 2; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      }
    }
  }

  // Centre dashes: 3 m painted every 9 m, separate quads 1 cm above the asphalt (same draw call).
  const s0 = rows[0], s1 = rows[rows.length - 1];
  for (let ds = Math.ceil(s0 / 9) * 9; ds + 3 <= s1; ds += 9) {
    if (road.inGap(ds) || road.inGap(ds + 3)) continue;
    const b0 = pos.length / 3;
    for (let k = 0; k <= 2; k++) {
      const s = ds + k * 1.5;
      road.frameAt(s, frame);
      const rx = -frame.tz, rz = frame.tx;
      for (const d of [-0.11, 0.11]) {
        const x = frame.x + rx * d, z = frame.z + rz * d;
        road.toLocal(x, z, L);
        const y = road.heightAt(L) ?? frame.y;
        road.normalAt(L, N);
        pos.push(x, y + 0.015, z); nrm.push(N.x, N.y, N.z); col.push(...YELLOW); uv.push(d / 5, s / 5);
      }
    }
    for (let k = 0; k < 2; k++) {
      const a = b0 + k * 2, b = a + 2;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  return geom(pos, uv, idx, col, nrm);
}

/** Sand apron + transition to the far desert, both sides, from the physics height function. */
function buildTerrain(road, rows) {
  const pos = [], uv = [], col = [], idx = [];
  const e = road.edge;
  const D = [e, e + 1, e + 3, e + 6, e + 10, e + 16, e + 24, e + 30, 40, 60, 90, 130];
  const L = {}, frame = {};
  const nc = D.length * 2;
  for (let r = 0; r < rows.length; r++) {
    const s = rows[r];
    road.frameAt(s, frame);
    const rx = -frame.tz, rz = frame.tx;
    const inGap = road.inGap(s);
    for (const side of [-1, 1]) {
      let lastX = frame.x + rx * e * side, lastZ = frame.z + rz * e * side, lastY = frame.y;
      for (let k = 0; k < D.length; k++) {
        const d = D[k];
        let x = frame.x + rx * d * side, z = frame.z + rz * d * side, y;
        road.toLocal(x, z, L);
        const foreign = L.seg < 0 || Math.abs(L.lz - s) > 25 + d * 0.3; // another part of the road is nearer
        if (foreign && k > 0) { x = lastX; z = lastZ; y = lastY - 0.5; }
        else if (d <= road.apron) {
          y = road.heightAt(L);
          if (y === null) y = lastY;
        } else {
          const h40 = lastY;
          y = h40 + (farH(x, z) - h40) * smooth(road.apron, 130, d);
        }
        if (inGap && d < road.apron) y = frame.y - road.washDepth + 0.02; // wash bed
        lastX = x; lastZ = z; lastY = y;
        pos.push(x, y, z);
        uv.push((x + y * 0.8) / 6, (z - y * 0.8) / 6);
        // Darker, redder sand right at the shoulder (tyre dust), lighter dunes further out.
        const t = smooth(e, e + 8, d);
        // Macro variation: grey-brown gravel pans vs pale wind-blown drifts, plus fine mottling.
        const pan = smooth(0.55, 0.8, vnoise(x / 47 + 3, z / 47 - 5));
        const drift = smooth(0.6, 0.85, vnoise(x / 23 - 8, z / 31 + 2));
        const g = inGap ? 0.74 : (0.86 + 0.12 * t + 0.07 * (vnoise(x / 9, z / 9) - 0.5)) * (1 - 0.2 * pan) + 0.07 * drift;
        const grey = 0.06 * pan; // gravel is less saturated
        // Red weathered-rock patches breaking up the sand; slope faces read darker (dust + shading).
        const red = smooth(0.72, 0.88, vnoise(x / 17 + 31, z / 17 - 9)) * t;
        const slope = Math.abs(farH(x + 3, z) - farH(x - 3, z)) + Math.abs(farH(x, z + 3) - farH(x, z - 3));
        const dk = 1 - 0.16 * smooth(0.3, 1.3, slope);
        col.push(g * (1 - grey * 0.4) * (1 + 0.13 * red) * dk, g * (0.97 + 0.03 * t) * (1 + 0.02 * red) * dk,
          g * (0.93 + 0.07 * t + grey) * (1 - 0.18 * red) * dk);
      }
    }
    if (r > 0) {
      const a = (r - 1) * nc, b = r * nc;
      for (let side = 0; side < 2; side++) {
        const o = side * D.length;
        for (let k = 0; k < D.length - 1; k++) {
          const p = a + o + k, q = b + o + k;
          if (side === 0) idx.push(p, q, p + 1, p + 1, q, q + 1); // CCW seen from above (left side: columns run toward +left)
          else idx.push(p, p + 1, q, q, p + 1, q + 1);
        }
      }
    }
  }
  return geom(pos, uv, idx, col);
}

/**
 * Canyon walls: layered sandstone cliffs beyond the guardrails inside canyon sections.
 * Cross-section (lateral m, height fraction, crag weight): talus rubble -> near-vertical lower
 * cliff -> ledge -> upper cliff -> mesa top. Multi-scale crag noise along s, horizontal strata
 * and dark "desert varnish" streaks are baked into vertex colours (no extra textures or draws).
 * Ground height comes from the road frame (never from heightAt far off the road, where another
 * part of the track may answer and lift vertices into the sky).
 */
const WALL_PROFILE = [
  [11.0, 0.00, 0.2], [11.9, 0.04, 0.4], [12.9, 0.12, 0.6],                 // talus
  [13.3, 0.18, 1.0], [13.6, 0.40, 1.0], [13.85, 0.60, 1.0],                // lower cliff
  [15.4, 0.64, 0.7], [15.9, 0.68, 0.8],                                    // ledge
  [16.2, 0.82, 1.0], [16.5, 0.97, 1.0],                                    // upper cliff
  [18.5, 1.02, 0.5], [25, 1.05, 0.3], [38, 1.04, 0.2],                     // mesa top
];
// V1 realism: the mesa no longer ends in a vertical box edge — it erodes down to the desert floor
// through a broken rim, a scree slope and a buried skirt. Lateral positions are fractions of the
// free space behind the mesa top (another part of the road nearby shortens the slope).
const OUTER_PROFILE = [
  [0.10, 0.99, 0.8], [0.22, 0.86, 1.0], [0.36, 0.64, 1.0], [0.52, 0.42, 0.9],  // broken rim → upper slope
  [0.68, 0.24, 0.8], [0.84, 0.09, 0.6], [1.00, 0.00, 0.4],                       // scree → desert floor
];
const OUTER_MIN = 54, OUTER_MAX = 104;   // m from the centreline where the slope meets the ground
function buildWalls(road, rows) {
  let any = false;
  for (const s of rows) if (canyonFactor(s) > 0.01) { any = true; break; }
  if (!any) return null;
  const pos = [], uv = [], col = [], idx = [];
  const P = WALL_PROFILE, NC = P.length + OUTER_PROFILE.length + 1;   // + buried skirt
  const top = P[P.length - 1][0];
  const frame = {}, L = {}, Q = {};
  const nc = NC * 2;
  for (let r = 0; r < rows.length; r++) {
    const s = rows[r];
    road.frameAt(s, frame);
    const rx = -frame.tz, rz = frame.tx;
    const f = canyonFactor(s);
    for (const side of [-1, 1]) {
      const so = side > 0 ? 9 : 0;
      // Base height at the barrier line (on-road answer), cliff height varies along the canyon.
      road.toLocal(frame.x + rx * road.barrier * side, frame.z + rz * road.barrier * side, L);
      const ground = (L.seg >= 0 && Math.abs(L.lz - s) < 6 ? road.heightAt(L) : null) ?? frame.y;
      const H = (15 + 17 * vnoise(s / 70 + so, 3.1)) * (0.25 + 0.75 * f) * Math.min(1, f * 3);
      // Crag displacement: large buttresses + medium fins + fine roughness.
      const big = (vnoise(s / 23 + so, 1.7) - 0.5) * 3.2;
      const mid = (vnoise(s / 6.5 + so, 5.3) - 0.5) * 1.5;
      // Free space behind the mesa: stop before another part of the road (hairpins, loops).
      let reach = OUTER_MAX;
      for (let d = OUTER_MIN; d <= OUTER_MAX; d += 5) {
        road.toLocal(frame.x + rx * (d + 16) * side, frame.z + rz * (d + 16) * side, Q);
        if (Q.seg >= 0 && Math.abs(Q.lz - s) > 30 + d * 0.3) { reach = d; break; }
      }
      reach = Math.max(top + 10, reach - 8 * vnoise(s / 31 + so, 7.7));
      for (let k = 0; k < NC; k++) {
        let d0, ph, cw;
        if (k < P.length) [d0, ph, cw] = P[k];
        else if (k < NC - 1) { const o = OUTER_PROFILE[k - P.length]; d0 = top + (reach - top) * o[0]; ph = o[1]; cw = o[2]; }
        else { d0 = reach + 2; ph = -6 / Math.max(H, 1); cw = 0; }        // skirt, buried below the sand
        const fine = (vnoise(s / 2.2 + k * 1.9, so + k) - 0.5) * 0.7;
        const crag = (big + mid + fine) * cw;
        const d = d0 + crag + (1 - f) * 3 + (road.halfWidth - 5);
        const x = frame.x + rx * d * side, z = frame.z + rz * d * side;
        const jag = (vnoise(s / 4 + k, so + 2.2) - 0.5) * 1.4 * cw; // uneven ledge/top heights
        const y = ground - 0.5 + H * ph + (k > 0 ? jag : 0);
        pos.push(x, y, z);
        uv.push(s / 6, (y - ground) / 6 + d * 0.15);
        // Colour: strata bands + varnish streaks (darker running down from the rim) + talus dust.
        const hy = y - ground;
        const strata = 0.9 + 0.1 * Math.sin(hy * 1.15 + vnoise(s / 40 + so, 2) * 4) + 0.05 * Math.sin(hy * 3.7 + 1.3);
        const streak = Math.pow(vnoise(s / 1.6 + so * 7, 9.1), 3) * smooth(0.15, 0.9, ph) * (ph < 1 ? 0.42 : 0.1);
        const dust = k < 3 ? 0.06 : k >= P.length + 3 ? 0.05 * (k - P.length - 2) : 0;   // talus + outer scree
        const tone = (strata * (1 - streak) + dust) * (0.6 + 0.4 * smooth(0, 7, hy)); // darker at the foot
        const warm = 0.98 + 0.06 * vnoise(s / 55 + so, 4.4);
        col.push(tone * warm, tone * (0.98 + 0.02 * strata), tone * (0.96 - 0.04 * (warm - 1)));
      }
    }
    if (r > 0) {
      const a = (r - 1) * nc, b = r * nc;
      for (let side = 0; side < 2; side++) {
        const o = side * NC;
        for (let k = 0; k < NC - 1; k++) {
          const p = a + o + k, q = b + o + k;
          if (side === 0) idx.push(p, q, p + 1, p + 1, q, q + 1); // faces the road (outer slope faces away: same winding)
          else idx.push(p, p + 1, q, q, p + 1, q + 1);
        }
      }
    }
  }
  return geom(pos, uv, idx, col);
}

/** Weathered boulder: subdivided icosphere, multi-octave noise, flattened base (sinks into sand). */
function makeRockGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const n3 = (x, y, z) => vnoise(x * 1.3 + z * 0.7 + 11, y * 1.3 - z * 0.4) ;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let k = 0.78 + 0.34 * n3(x, y, z) + 0.16 * n3(x * 2.7, y * 2.7, z * 2.7) + 0.06 * n3(x * 6, y * 6, z * 6);
    // a couple of flat fracture planes
    if (x * 0.6 + y * 0.3 + z * 0.74 > 0.62) k *= 0.88;
    if (-x * 0.7 + y * 0.2 + z * 0.1 > 0.6) k *= 0.9;
    const yy = y < 0 ? y * 0.45 : y * 0.72;
    p.setXYZ(i, x * k * 1.15, yy * k, z * k);
  }
  g.deleteAttribute('uv');
  const uv = [];
  for (let i = 0; i < p.count; i++) uv.push((p.getX(i) + p.getZ(i) * 0.6) * 0.7, p.getY(i) * 0.7);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // Darker underside / contact (ambient occlusion), lighter sun-bleached top.
  const c = [];
  for (let i = 0; i < p.count; i++) { const t = 0.72 + 0.32 * smooth(-0.35, 0.6, p.getY(i)); c.push(t, t * 0.98, t * 0.95); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

/** Merge non-indexed geometries with transforms into one indexed geometry (white vertex colours for instance tinting). */
function mergeGeoms(list) {
  const pos = [], nrm = [], col = [], idx = [];
  let off = 0;
  const v = new THREE.Vector3();
  for (const [src, m] of list) {
    const g = src.index ? src.toNonIndexed() : src;
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); nrm.push(v.x, v.y, v.z);
      col.push(1, 1, 1);
    }
    for (let i = 0; i < p.count; i += 3) idx.push(off + i, off + i + 1, off + i + 2);
    off += p.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/**
 * V1: desert scrub — dry shrubs (merged icosahedron blobs) and the occasional saguaro,
 * instanced per chunk inside the sand patches away from the road. Instance `count` is
 * trimmed by the quality tier's decor factor in setTier (no rebuild).
 */
function buildVegetation(road, chunks) {
  const ico = new THREE.IcosahedronGeometry(1, 0);
  const shrubGeo = mergeGeoms([
    [ico, new THREE.Matrix4().makeScale(1, 0.72, 1)],
    [ico, new THREE.Matrix4().makeScale(0.62, 0.52, 0.62).setPosition(0.6, 0.14, 0.22)],
    [ico, new THREE.Matrix4().makeScale(0.55, 0.46, 0.55).setPosition(-0.52, 0.1, -0.33)],
  ]);
  const shrubGeoLow = mergeGeoms([[ico, new THREE.Matrix4().makeScale(0.9, 0.6, 0.9)]]);
  const trunk = new THREE.CylinderGeometry(0.13, 0.17, 2.5, 7); trunk.translate(0, 1.25, 0);
  const a1 = new THREE.CylinderGeometry(0.085, 0.1, 0.55, 6); a1.rotateZ(Math.PI / 2); a1.translate(0.33, 1.0, 0);
  const a1v = new THREE.CylinderGeometry(0.085, 0.1, 0.8, 6); a1v.translate(0.56, 1.4, 0);
  const a2 = new THREE.CylinderGeometry(0.08, 0.09, 0.45, 6); a2.rotateZ(Math.PI / 2); a2.rotateY(Math.PI); a2.translate(-0.29, 1.55, 0.06);
  const a2v = new THREE.CylinderGeometry(0.08, 0.09, 0.62, 6); a2v.translate(-0.5, 1.85, 0.06);
  const cactusGeo = mergeGeoms([[trunk, new THREE.Matrix4()], [a1, new THREE.Matrix4()], [a1v, new THREE.Matrix4()],
    [a2, new THREE.Matrix4()], [a2v, new THREE.Matrix4()]]);
  const shrubMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, vertexColors: true, envMapIntensity: 0.4 });
  const cactusMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, vertexColors: true, envMapIntensity: 0.4 });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const c3 = new THREE.Color();
  const L = {}, f = {};
  let seed = 900;
  const veg = [];
  for (const ch of chunks) {
    const shrubs = [], shrubsLow = [], cacti = [];
    for (let s = ch.s0; s < ch.s1; s += 7) {
      if (canyonFactor(s) > 0.6) continue;                // rocky canyon floor stays clean
      road.frameAt(s + hash(seed) * 5, f);
      for (const side of [-1, 1]) {
        seed++;
        const d = 9.8 + (road.halfWidth - 5) + hash(seed * 3) * 28;               // terrain tracks heightAt exactly to 40 m
        const x = f.x - f.tz * d * side, z = f.z + f.tx * d * side;
        road.toLocal(x, z, L);
        if (L.seg < 0 || Math.abs(L.lx) < road.halfWidth + 4.2) continue;
        const y = road.heightAt(L);
        if (y === null) continue;
        const cluster = vnoise(x / 15 + 7, z / 15 - 4);    // shrubs grow in dry patches
        if (cluster < 0.46) continue;
        seed++;
        if (hash(seed * 5) > 0.8 * cluster) continue;
        const r = 0.4 + Math.pow(hash(seed * 7), 1.6) * 0.75;
        q.setFromAxisAngle(up, hash(seed * 11) * 6.28);
        sc.set(r * (0.9 + hash(seed * 13) * 0.4), r * (0.7 + hash(seed * 17) * 0.5), r);
        const tint = 0.5 + hash(seed * 19) * 0.3;
        const tgt = r > 0.62 ? shrubs : shrubsLow;         // big blobs get the 3-bush geometry
        tgt.push([m4.compose(p.set(x, y + r * 0.2, z), q, sc).clone(), tint]);
        if (d > 12 && hash(seed * 23) < 0.07) {            // the occasional saguaro beside a patch
          seed++;
          const r2 = 1.5 + hash(seed * 3) * 1.1;
          q.setFromAxisAngle(up, hash(seed * 7) * 6.28);
          sc.set(r2 * 0.5, r2, r2 * 0.5);
          cacti.push([m4.compose(p.set(x + (hash(seed * 9) - 0.5) * 3, y - 0.1, z + (hash(seed * 13) - 0.5) * 3), q, sc).clone(), 0.75 + hash(seed * 17) * 0.35]);
        }
      }
    }
    const addVeg = (geo, mat, list, tint) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach(([m, v], i) => { im.setMatrixAt(i, m); im.setColorAt(i, tint(c3, v)); });
      im.userData.base = list.length;
      im.computeBoundingSphere();
      ch.props.add(im);
      veg.push(im);
      return im;
    };
    addVeg(shrubGeo, shrubMat, shrubs, (c, v) => c.setRGB(v * 0.58, v * 0.56, v * 0.34));   // dry olive-tan
    addVeg(shrubGeoLow, shrubMat, shrubsLow, (c, v) => c.setRGB(v * 0.58, v * 0.56, v * 0.34));
    addVeg(cactusGeo, cactusMat, cacti, (c, v) => c.setRGB(v * 0.42, v * 0.88, v * 0.5));   // sage green
  }
  return veg;
}

/** Instanced boulders on the sand and guardrails/posts in canyon sections, grouped per chunk. */
function buildRocksAndRails(road, chunks, rockGeo, mats) {
  // V1: low-poly loose stones (20 tris) scattered on shoulders and open sand, per-instance tinted.
  const pebbleGeo = new THREE.IcosahedronGeometry(1, 0);
  { // per-instance colour needs a (white) vertex-colour attribute in this three build
    const n = pebbleGeo.attributes.position.count, w = [];
    for (let i = 0; i < n; i++) w.push(1, 1, 1);
    pebbleGeo.setAttribute('color', new THREE.Float32BufferAttribute(w, 3));
  }
  const railGeo = new THREE.BoxGeometry(0.06, 0.32, 4.02);
  railGeo.translate(0, 0.62, 0);
  const postGeo = new THREE.BoxGeometry(0.12, 0.78, 0.12);
  postGeo.translate(0, 0.39, 0);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  const L = {}, f0 = {}, f1 = {};
  let seed = 1;
  for (const ch of chunks) {
    const rocks = [], rails = [], posts = [];
    // Boulders: clusters on the sand, avoiding the drivable strip near the road.
    for (let s = ch.s0; s < ch.s1; s += 9) {
      const canyon = canyonFactor(s);
      const n = canyon > 0.5 ? 1 : 2;
      for (let k = 0; k < n; k++) {
        seed++;
        if (hash(seed) < 0.45) continue;
        const side = hash(seed * 3) < 0.5 ? -1 : 1;
        const d = canyon > 0.5 ? road.halfWidth + 4.6 + hash(seed * 5) * 1.6 : 13 + hash(seed * 7) * 55;
        road.frameAt(s + hash(seed * 11) * 9, f0);
        const x = f0.x - f0.tz * d * side, z = f0.z + f0.tx * d * side;
        road.toLocal(x, z, L);
        if (L.seg < 0 || Math.abs(L.lx) < road.halfWidth + 4.4) continue;
        const y = road.heightAt(L);
        if (y === null) continue;
        const r = canyon > 0.5 ? 0.5 + hash(seed * 13) * 0.9 : 0.4 + Math.pow(hash(seed * 13), 2.2) * 3.2;
        q.setFromEuler(new THREE.Euler(hash(seed) * 0.4, hash(seed * 17) * 6.28, hash(seed * 19) * 0.4));
        sc.set(r * (0.8 + hash(seed * 23) * 0.6), r, r * (0.8 + hash(seed * 29) * 0.6));
        rocks.push(m4.compose(p.set(x, y + r * 0.05, z), q, sc).clone());
      }
    }
    // Loose stones: a few per chunk near the drivable edges (clamped inside canyon talus).
    const pebbles = [];
    for (let s = ch.s0; s < ch.s1; s += 18) {
      const cf = canyonFactor(s);
      for (const side of [-1, 1]) {
        seed++;
        if (hash(seed) < 0.4) continue;
        const d = road.edge + (cf > 0.5 ? 0.9 + hash(seed * 3) * 1.4 : 1.6 + hash(seed * 3) * 6.5);
        road.frameAt(s + hash(seed * 5) * 12, f0);
        const x = f0.x - f0.tz * d * side, z = f0.z + f0.tx * d * side;
        road.toLocal(x, z, L);
        if (L.seg < 0 || Math.abs(L.lx) < road.edge - 0.6) continue;
        const y = road.heightAt(L);
        if (y === null) continue;
        const r = 0.09 + Math.pow(hash(seed * 7), 2) * 0.26;
        q.setFromEuler(new THREE.Euler(hash(seed * 11) * 6.28, hash(seed * 13) * 6.28, hash(seed * 17) * 6.28));
        sc.set(r * (0.9 + hash(seed * 19) * 0.5), r * 0.62, r * (0.9 + hash(seed * 23) * 0.5));
        pebbles.push([m4.compose(p.set(x, y + r * 0.3, z), q, sc).clone(), 0.21 + hash(seed * 29) * 0.19]);
      }
    }
    // Guardrails: 4 m segments where the road has barriers.
    for (let s = ch.s0; s < ch.s1 - 1; s += 4) {
      for (const side of [-1, 1]) {
        if (!road.hasBarrier(side, s + 2)) continue;
        road.frameAt(s, f0); road.frameAt(s + 4, f1);
        const pt = (f) => {
          const x = f.x - f.tz * road.barrier * side, z = f.z + f.tx * road.barrier * side;
          road.toLocal(x, z, L);
          return new THREE.Vector3(x, road.heightAt(L) ?? f.y, z);
        };
        const a = pt(f0), b = pt(f1);
        const dir = b.clone().sub(a);
        const len = dir.length();
        const yaw = Math.atan2(dir.x, dir.z), pitch = -Math.asin(dir.y / Math.max(len, 1e-3));
        q.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
        rails.push(m4.compose(a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, -0.02, 0)), q, sc.set(1, 1, len / 4)).clone());
        posts.push(m4.compose(a, q, sc.set(1, 1, 1)).clone());
      }
    }
    const add = (geo, mat, list, shadow) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.computeBoundingSphere();
      im.receiveShadow = shadow;
      ch.props.add(im);
    };
    add(rockGeo, mats.rock, rocks, true);
    add(railGeo, mats.rail, rails, true);
    add(postGeo, mats.post, posts, false);
    if (pebbles.length) {
      const im = new THREE.InstancedMesh(pebbleGeo, mats.pebble, pebbles.length);
      const c3 = new THREE.Color();
      pebbles.forEach(([m, v], i) => { im.setMatrixAt(i, m); im.setColorAt(i, c3.setRGB(v, v * 0.85, v * 0.66)); });   // warm, darker than the sand
      im.computeBoundingSphere();
      ch.props.add(im);
    }
  }
}

/**
 * Distant mountain ridges: two rings (near-ish 2.3 km, far 3.1 km) around the track, one draw call.
 * Colours are pre-hazed in display (sRGB) space toward the HDRI horizon (aerial perspective) and
 * shaded by the sun direction, then drawn unlit/unfogged/untone-mapped so they sit in the sky exactly.
 */
function buildRidges(road, sky) {
  const S = road.samples;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < S.x.length; i++) { minX = Math.min(minX, S.x[i]); maxX = Math.max(maxX, S.x[i]); minZ = Math.min(minZ, S.z[i]); maxZ = Math.max(maxZ, S.z[i]); }
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const hz = sky.meta.horizonSRGB;
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const pos = [], col = [], idx = [];
  const SEG = 720;
  const layers = [
    // radius, base height, crest height, roughness freq, haze amount, rock tint (display sRGB)
    { R: 3100, h0: -60, h1: 330, f: 4, haze: 0.66, rock: [0.60, 0.50, 0.42], seed: 11 },
    { R: 2300, h0: -60, h1: 190, f: 6, haze: 0.40, rock: [0.70, 0.55, 0.41], seed: 37 },
  ];
  const ridged = (x, o) => 1 - Math.abs(vnoise(x + o, o * 0.37) * 2 - 1);
  for (const Ly of layers) {
    const base = pos.length / 3;
    const ROWS = 4;
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const u = (i / SEG) * 64;
      // Mountain envelope: big massifs + ridged detail; some gaps where the plain shows through.
      const env = Math.pow(vnoise(u / 9, Ly.seed), 1.6);
      const crest = Ly.h1 * (0.15 + 0.85 * env) * (0.65 + 0.35 * ridged(u * Ly.f / 8, Ly.seed)) + 12 * vnoise(u * 3, Ly.seed);
      const dx = Math.cos(a), dz = Math.sin(a);
      // Face shading: slopes facing the sun are lit, the others in haze-blue shade.
      const slope = (vnoise((u + 0.15) * Ly.f / 8, Ly.seed) - vnoise((u - 0.15) * Ly.f / 8, Ly.seed));
      const tangentX = -dz, tangentZ = dx;
      const sunSide = Math.max(0, -(dx * sky.sunDir.x + dz * sky.sunDir.z)) * 0.5 + 0.5 + slope * (tangentX * sky.sunDir.x + tangentZ * sky.sunDir.z) * 2.5;
      for (let r = 0; r <= ROWS; r++) {
        const t = r / ROWS;              // 0 base .. 1 crest
        const y = Ly.h0 + (crest - Ly.h0) * Math.pow(t, 0.8);
        const R = Ly.R + (1 - t) * 160;  // slopes lean outward from the base
        pos.push(cx + dx * R, y, cz + dz * R);
        const lit = Math.min(1.15, Math.max(0.55, sunSide)) * (0.82 + 0.18 * t) * (0.9 + 0.2 * vnoise(u * 6 + r, Ly.seed + r));
        const hzk = Ly.haze + (1 - t) * 0.22; // the feet sink into the haze
        for (let c = 0; c < 3; c++) col.push(toLin(Math.min(1, Ly.rock[c] * lit * (1 - hzk) + hz[c] * hzk)));
      }
    }
    for (let i = 0; i < SEG; i++) for (let r = 0; r < ROWS; r++) {
      const a = base + i * (ROWS + 1) + r, b = a + ROWS + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1); // faces inward (toward the track)
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  m.renderOrder = -5;
  return m;
}

/** Distant mesas / buttes — one InstancedMesh, always visible (silhouettes through the haze). */
function buildMesas(road, rockGeo, mat) {
  const g = new THREE.CylinderGeometry(1, 1.25, 1, 9, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (hash(i * 7.3) - 0.5) * 0.18;
    p.setXYZ(i, x * k, y, z * k);
  }
  const uv = []; for (let i = 0; i < p.count; i++) uv.push(Math.atan2(p.getZ(i), p.getX(i)) * 2, p.getY(i) * 3);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const c = []; for (let i = 0; i < p.count; i++) { const b = 0.85 + 0.15 * Math.sin(p.getY(i) * 9); c.push(b, b * 0.96, b * 0.92); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.computeVertexNormals();
  const spots = [[-380, -260, 70, 110], [-520, 420, 90, 140], [-260, 900, 60, 90], [260, 1120, 110, 120], [980, 1060, 80, 150],
    [1260, 520, 120, 130], [1180, -120, 70, 100], [420, -420, 100, 80], [-700, 120, 60, 120], [880, -380, 50, 70], [60, 560, 45, 60], [400, 160, 40, 55]];
  const im = new THREE.InstancedMesh(g, mat, spots.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  spots.forEach(([x, z, r, h], i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(i) * 6.28);
    im.setMatrixAt(i, m4.compose(new THREE.Vector3(x, farH(x, z) + h * 0.5 - 4, z), q, new THREE.Vector3(r, h, r * (0.7 + hash(i * 3) * 0.6))));
  });
  im.computeBoundingSphere();
  im.frustumCulled = false;
  return im;
}

/** Large low-res desert floor out to the horizon, tucked under the road corridor. */
function buildFarDesert(road, mat) {
  const S = road.samples;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < S.x.length; i++) { minX = Math.min(minX, S.x[i]); maxX = Math.max(maxX, S.x[i]); minZ = Math.min(minZ, S.z[i]); maxZ = Math.max(maxZ, S.z[i]); }
  const M = 1100, N = 56;
  const x0 = minX - M, x1 = maxX + M, z0 = minZ - M, z1 = maxZ + M;
  const pos = [], uv = [], col = [], idx = [];
  const L = {};
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const x = x0 + (x1 - x0) * i / N, z = z0 + (z1 - z0) * j / N;
      let y = farH(x, z);
      road.toLocal(x, z, L);
      if (L.seg >= 0 && L.dist < 170) y = Math.min(y, L.yc - road.washDepth - 3 + (L.dist / 170) * 6);
      pos.push(x, y - 0.6, z);
      uv.push(x / 6, z / 6);
      const pan = smooth(0.55, 0.8, vnoise(x / 47 + 3, z / 47 - 5));
      const drift = smooth(0.6, 0.85, vnoise(x / 23 - 8, z / 31 + 2));
      const red = smooth(0.72, 0.88, vnoise(x / 17 + 31, z / 17 - 9));
      const g = (0.87 + 0.07 * (vnoise(x / 9, z / 9) - 0.5)) * (1 - 0.2 * pan) + 0.07 * drift;
      const grey = 0.06 * pan;
      col.push(g * (1 - grey * 0.4) * (1 + 0.13 * red), g * 0.97 * (1 + 0.02 * red), g * 0.95 * (1 - 0.18 * red));
    }
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i, b = a + N + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const m = new THREE.Mesh(geom(pos, uv, idx, col), mat);
  m.frustumCulled = false;
  return m;
}

/** Take-off and landing ramps (merged): concrete deck with yellow/black chevrons on the lip. */
function buildRamps(ramps) {
  const pos = [], uv = [], col = [], idx = [];
  const steps = 14;
  for (const r of ramps) {
    const base = pos.length / 3;
    const w = r.width / 2;
    const C = [1.9, 1.85, 1.75];
    for (let k = 0; k <= steps; k++) {
      const lz = (k / steps) * r.length;
      const y = r.heightAt({ lx: 0, lz });
      const stripe = k >= steps - 1;
      for (const lx of [-w, w, -w, w]) {
        const p = r.toWorld(lx, lz);
        pos.push(p.x, y + 0.01, p.z);
        uv.push(lx / 5, lz / 5);
        col.push(...(stripe ? [8, 6.2, 1.2] : C));
      }
    }
    // deck
    for (let k = 0; k < steps; k++) {
      const a = base + k * 4, b = a + 4;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    // sides (to the base) and lip face
    const sideBase = pos.length / 3;
    for (let k = 0; k <= steps; k++) {
      const lz = (k / steps) * r.length;
      const y = r.heightAt({ lx: 0, lz });
      for (const lx of [-w, w]) {
        const p = r.toWorld(lx, lz);
        pos.push(p.x, y, p.z, p.x, r.base - 0.3, p.z);
        uv.push(lz / 5, y / 5, lz / 5, 0);
        col.push(1.2, 1.15, 1.1, 1.0, 0.95, 0.9);
      }
    }
    for (let k = 0; k < steps; k++) {
      const a = sideBase + k * 4, b = a + 4;
      idx.push(a, a + 1, b, b, a + 1, b + 1);           // left
      idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3); // right
    }
    const lipBase = pos.length / 3;
    const top = r.heightAt({ lx: 0, lz: r.length });
    for (const [lx, y] of [[-w, top], [w, top], [-w, r.base - 0.3], [w, r.base - 0.3]]) {
      const p = r.toWorld(lx, r.length);
      pos.push(p.x, y, p.z); uv.push(lx / 5, y / 5);
      col.push(1.0, 0.98, 0.95);
    }
    idx.push(lipBase, lipBase + 2, lipBase + 1, lipBase + 1, lipBase + 2, lipBase + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Checkpoint / start / finish gates and jump warning signs. Canvas atlas, 2 draw calls total. */
function buildGatesAndSigns(T, road) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const g = cv.getContext('2d');
  const row = (i, bg, fg, text, sub) => {
    const y = i * 128;
    g.fillStyle = bg; g.fillRect(0, y, 512, 128);
    g.fillStyle = fg; g.font = '900 64px system-ui, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 256, y + (sub ? 54 : 66));
    if (sub) { g.font = '700 26px system-ui, Arial, sans-serif'; g.fillText(sub, 256, y + 102); }
  };
  row(0, '#15171b', '#ffffff', 'CHECKPOINT');
  row(1, '#15171b', '#ffffff', 'FINISH');
  // Red accent bands (top + bottom edge) on the gantry banners.
  g.fillStyle = '#e8102a';
  for (const y of [0, 118, 128, 246]) g.fillRect(0, y, 512, 10);
  row(2, '#ffb300', '#151515', 'JUMP', 'KEEP 100+ KM/H');
  // checker row
  for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : '#111'; g.fillRect(i * 32, 384 + j * 32, 32, 32); }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false, fog: true });
  let pos = [], uv = [], idx = [], pillars = [];
  const quad = (c, rx, rz, w, y0, y1, row, flat = false) => {
    const b = pos.length / 3;
    const v0 = 1 - (row + 1) / 4 + 0.004, v1 = 1 - row / 4 - 0.004;
    if (!flat) {
      pos.push(c.x - rx * w, y0, c.z - rz * w, c.x + rx * w, y0, c.z + rz * w, c.x - rx * w, y1, c.z - rz * w, c.x + rx * w, y1, c.z + rz * w);
    } else { // on the road: y0 = height, y1 = depth along travel
      const fx = rz, fz = -rx; // forward
      pos.push(c.x - rx * w - fx * y1, y0, c.z - rz * w - fz * y1, c.x + rx * w - fx * y1, y0, c.z + rz * w - fz * y1,
        c.x - rx * w + fx * y1, y0, c.z - rz * w + fz * y1, c.x + rx * w + fx * y1, y0, c.z + rz * w + fz * y1);
    }
    uv.push(0, v0, 1, v0, 0, v1, 1, v1);
    idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  };
  const gate = (s, row) => {
    const f = road.frameAt(s, {});
    const rx = -f.tz, rz = f.tx;
    const w = road.edge + 0.6;
    quad(f, rx, rz, w, f.y + 5.2, f.y + 6.6, row);
    quad(f, rx, rz, road.halfWidth, f.y + 0.03, 0.7, row === 1 ? 3 : 0, true);
    pillars.push([f.x - rx * w, f.y, f.z - rz * w, f.yaw], [f.x + rx * w, f.y, f.z + rz * w, f.yaw]);
  };
  /** Stage C: gates follow the selected event's section of the road (start strip, checkpoints, finish). */
  const build = (L, closed = false) => {
    pos = []; uv = []; idx = []; pillars = [];
    for (const s of L.checkpoints) gate(s, 0);
    gate(L.finish, 1);
    // Start line: checker strip only (skipped on lap tracks — the finish strip already marks the line).
    if (!closed && L.finish !== L.start) { const f = road.frameAt(L.start + 6, {}); quad(f, -f.tz, f.tx, road.halfWidth, f.y + 0.03, 0.7, 3, true); }
    // Jump warning signs, right side, 140 m and 70 m before each take-off.
    for (const ft of T.features) {
      if (ft.kind !== 'gap') continue;
      for (const back of [140, 70]) {
        const f = road.frameAt(ft.s - ft.rampLen - back, {});
        const rx = -f.tz, rz = f.tx;
        const c = { x: f.x + rx * (road.edge + 1.6) * -1, z: f.z + rz * (road.edge + 1.6) * -1 };
        // facing the driver: the sign plane runs across the road
        quad(c, rx, rz, 1.6, f.y + 1.6, f.y + 3.2, 2);
        pillars.push([c.x, f.y, c.z, f.yaw, 0.5]);
      }
    }
    return geom(pos, uv, idx);
  };
  const finishS = T.closed ? T.spawn.s : T.finish.s;   // closed loop: the banner IS the start line
  const signs = new THREE.Mesh(build({ start: T.spawn.s, finish: finishS, checkpoints: T.checkpoints.map((c) => c.s) }, T.closed), mat);
  const pg = new THREE.BoxGeometry(0.5, 6.6, 0.5); pg.translate(0, 3.3, 0);
  const pm = new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: 0.45, metalness: 0.6 });
  const MAX_PILLARS = 48;
  const im = new THREE.InstancedMesh(pg, pm, MAX_PILLARS);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const writePillars = () => {
    const list = pillars.slice(0, MAX_PILLARS);
    list.forEach(([x, y, z, yaw, s = 1], i) => {
      q.setFromAxisAngle(up, yaw);
      im.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s === 1 ? 1 : 0.42, s)));
    });
    im.count = list.length;
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
  };
  writePillars();
  const group = new THREE.Group();
  group.add(signs, im);
  /** @param {{start:number, finish:number, checkpoints:number[]}} L */
  const setLayout = (L) => {
    const old = signs.geometry;
    signs.geometry = build(L, T.closed);
    old.dispose();
    writePillars();
  };
  return { group, signs, pillars: im, setLayout };
}
