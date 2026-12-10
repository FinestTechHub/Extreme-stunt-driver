/**
 * Canyon Grand Run — Desert Canyon's point-to-point road (V2: extended from the
 * Stage A ~2 km prototype to a ~7.9 km grand tour through the southern desert,
 * across the north rim and back along the far west corridor).
 * Pure data + physics construction (no three.js) so the headless tests use the
 * exact same layout as the game.
 */
import { SurfaceSet } from '../Surfaces.js';
import { RoadPiece } from '../TrackSurfaces.js';
import { sampleTrack } from '../TrackSpline.js';

/** Centreline control points [x, y, z] (m). Layout checked: no self-crossing, min radius ≈ 41 m, max grade 3.3 %. */
export const CANYON_POINTS = [
  // Stage A section (start plateau, first canyon, mesa S-curves, east canyon, home leg).
  [0, 0, 0], [0, 0, 140], [14, 1, 235], [70, 3, 305], [160, 5, 338], [260, 6, 348], [350, 7, 348],
  [440, 5, 346], [520, 5, 335], [580, 6, 295], [612, 8, 225], [622, 10, 155], [648, 12, 100],
  [700, 13, 88], [742, 14, 130], [750, 15, 200], [784, 15, 262], [766, 14, 330], [790, 12, 398],
  [805, 10, 475], [806, 8, 555], [782, 6, 628], [722, 4, 668], [640, 3, 690], [560, 2, 700], [490, 1, 702],
  // V2 extension: south-west sweep → long southern corridor → east climb → north rim →
  // north-west turn-around → far west return corridor → deep south loop to the finish.
  [430, 2, 770], [355, 3, 855], [325, 4, 970], [350, 6, 1090], [445, 8, 1180], [575, 10, 1215],
  [720, 12, 1195], [850, 14, 1120], [950, 16, 1010], [1010, 18, 870], [1030, 20, 730], [1000, 22, 595],
  [940, 24, 470], [890, 25, 340], [875, 26, 210], [820, 27, 95], [755, 27, 15], [690, 26, -55],
  [585, 25, -95], [480, 24, -115], [405, 23, -60], [360, 23, 40], [285, 23, 15], [195, 23, -40],
  [95, 23, -60], [-60, 23, -100], [-180, 23, -40], [-260, 23, 80], [-320, 23, 220], [-350, 22, 430],
  [-355, 22, 610], [-345, 22, 810], [-325, 23, 1020], [-305, 23, 1230], [-280, 24, 1410], [-220, 24, 1540],
  [-115, 25, 1625], [40, 25, 1670], [210, 25, 1675], [380, 25, 1660], [530, 25, 1620], [660, 24, 1570],
];

export const ROAD = { halfWidth: 6.5, shoulder: 2, barrier: 9.5, apron: 40, washDepth: 7 };

/**
 * Stunt features, by distance along the road (s, metres).
 *  gap:    lip at s, wash gap of `gap` m, descending landing ramp after it.
 *  kicker: ramp on the road, road continues (free air for flips).
 */
export const FEATURES = [
  { kind: 'gap', name: 'Wash Jump', s: 600, rampLen: 14, rampH: 2.6, gap: 18, landLen: 40, landH: 1.4 },
  { kind: 'kicker', name: 'Mesa Kicker', s: 1560, rampLen: 12, rampH: 2.4 },
  { kind: 'gap', name: 'Canyon Leap', s: 1925, rampLen: 16, rampH: 3.4, gap: 24, landLen: 42, landH: 2.0 },
  // V2 jumps along the extension (s measured on the 7.9 km layout).
  { kind: 'gap', name: 'Dune Gap', s: 2450, rampLen: 14, rampH: 2.8, gap: 20, landLen: 42, landH: 1.6 },
  { kind: 'kicker', name: 'Ridge Kicker', s: 3300, rampLen: 12, rampH: 2.4 },
  { kind: 'gap', name: 'Mesa Leap', s: 4080, rampLen: 16, rampH: 3.2, gap: 22, landLen: 44, landH: 1.8 },
  { kind: 'kicker', name: 'West Kicker', s: 4910, rampLen: 12, rampH: 2.6 },
  { kind: 'gap', name: 'Rim Gap', s: 5970, rampLen: 16, rampH: 3.0, gap: 22, landLen: 44, landH: 1.8 },
  { kind: 'kicker', name: 'Finish Kicker', s: 7350, rampLen: 12, rampH: 2.4 },
];

/** Checkpoint gates (s, m): ~420–680 m apart, none inside a jump's run-up/landing zone. */
export const CHECKPOINTS = [480, 1100, 1650, 2200, 2750, 3170, 3850, 4460, 4980, 5500, 6080, 6600, 7200, 7700];
/** Bump when checkpoint positions change so stored split references from an old layout are ignored. */
export const LAYOUT_ID = 'canyon-grand-1';
export const START_S = 14;
export const FINISH_S = 7900;

/** Canyon sections (both-side guardrails, close rock walls). Open desert elsewhere. */
export const CANYON_SECTIONS = [
  [170, 420], [740, 1110], [1190, 1470],                       // Stage A canyons
  [2200, 2560], [3000, 3250], [3700, 4020],                    // V2: south-west sweep + southern S
  [4400, 4780], [6250, 6600], [7350, 7830],                    // north rim + west corridor + finish sweep
];

/** Bank multiplier: flatten the road around ramps so they sit cleanly on it. */
function bankMul(s) {
  for (const f of FEATURES) {
    const a = f.s - f.rampLen - 40, b = f.s + (f.gap || 0) + (f.landLen || 0) + 40;
    if (s > a && s < b) return 1 - Math.min(1, Math.min(s - a, b - s) / 30); // 1 at the window edge → 0 near the ramp
  }
  return 1;
}

/**
 * Build the physics description of the track.
 * @returns {{set:SurfaceSet, road:RoadPiece, samples:object, ramps:object[], spawn:object, checkpoints:object[], finish:object}}
 */
export function buildCanyonSprint() {
  const samples = sampleTrack(CANYON_POINTS, { step: 2, bankScale: 5, maxBank: 0.1, bankMul });
  const gaps = FEATURES.filter((f) => f.kind === 'gap').map((f) => [f.s, f.s + f.gap]);
  const rails = [];
  for (const [a, b] of CANYON_SECTIONS) {
    // Rails stop short of any gap.
    let segs = [[a, b]];
    for (const g of gaps) {
      segs = segs.flatMap(([x, y]) => (g[1] < x || g[0] > y ? [[x, y]] : [[x, g[0] - 2], [g[1] + 2, y]].filter((r) => r[1] > r[0])));
    }
    rails.push(...segs);
  }
  const road = new RoadPiece({
    samples, halfWidth: ROAD.halfWidth, shoulder: ROAD.shoulder, barrier: ROAD.barrier,
    apron: ROAD.apron, washDepth: ROAD.washDepth, barriers: { left: rails, right: rails }, gaps,
  });

  const set = new SurfaceSet();
  set.add(road);
  const frame = (s, back = 0) => road.frameAt(s - back, {});
  const ramps = [];
  for (const f of FEATURES) {
    // Take-off ramp: rises along travel from s - rampLen to the lip at s.
    const a = frame(f.s - f.rampLen);
    const lip = frame(f.s);
    const r = set.addRamp({
      x: a.x, z: a.z, yaw: a.yaw, width: (ROAD.halfWidth + ROAD.shoulder) * 2, length: f.rampLen,
      base: Math.max(a.y, lip.y) - 0.02, height: f.rampH, power: 1.7,
    });
    r.feature = f; r.role = 'takeoff';
    ramps.push(r);
    if (f.kind === 'gap') {
      // Landing ramp: highest at the far bank, descending along travel to road level.
      const e = frame(f.s + f.gap + f.landLen);
      const top = frame(f.s + f.gap);
      const l = set.addRamp({
        x: e.x, z: e.z, yaw: e.yaw + Math.PI, width: (ROAD.halfWidth + ROAD.shoulder) * 2, length: f.landLen,
        base: Math.max(e.y, top.y) - 0.02, height: f.landH, power: 1.25,
      });
      l.feature = f; l.role = 'landing';
      ramps.push(l);
    }
  }

  const spawnAt = (s, back = 0) => {
    const fr = frame(s, back);
    return { x: fr.x, y: fr.y + 0.05, z: fr.z, yaw: fr.yaw, s: s - back };
  };
  const spawn = spawnAt(START_S);
  const checkpoints = CHECKPOINTS.map((s, i) => ({ index: i, s, spawn: spawnAt(s, 0), frame: frame(s) }));
  const finish = { s: FINISH_S, frame: frame(FINISH_S) };
  return { set, road, samples, ramps, spawn, checkpoints, finish, features: FEATURES, layoutId: LAYOUT_ID };
}
