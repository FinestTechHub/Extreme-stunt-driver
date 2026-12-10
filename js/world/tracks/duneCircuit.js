/**
 * Dune Circuit — Desert Canyon's closed race circuit (V2). A ~3.2 km flowing lap
 * east of the sprint road: fast start straight, sweeping bowl with a rising east
 * side, a kinked north section and an inward-bending west return to the line.
 * Pure data + physics construction (no three.js) so the headless tests use the
 * exact same layout as the game.
 */
import { SurfaceSet } from '../Surfaces.js';
import { RoadPiece } from '../TrackSurfaces.js';
import { sampleTrack } from '../TrackSpline.js';

/** Centreline control points [x, y, z] — closed loop (checked: min radius ≈ 100 m, no self-crossing). */
export const CIRCUIT_POINTS = [
  [1150, 2, 1000], [1400, 2, 1040], [1620, 3, 1010], [1820, 4, 1140], [1955, 5, 1330],
  [2010, 6, 1540], [1955, 7, 1745], [1850, 7, 1895], [1660, 6, 1955], [1450, 5, 1935],
  [1300, 5, 1960], [1180, 4, 1880], [1090, 4, 1720], [1040, 4, 1540], [1075, 3, 1360], [1120, 3, 1170],
];

export const ROAD = { halfWidth: 6.5, shoulder: 2, barrier: 9.5, apron: 40, washDepth: 7 };

/** No jumps on the circuit — it is the drift/race venue. */
export const FEATURES = [];

/** Checkpoint gates within ONE lap (s, m). */
export const CHECKPOINTS = [800, 1600, 2400];
export const LAYOUT_ID = 'dune-circuit-1';
export const START_S = 20;

/**
 * Build the physics description of the circuit.
 * @returns {{set:SurfaceSet, road:RoadPiece, samples:object, ramps:object[], spawn:object,
 *            checkpoints:object[], finish:object, features:object[], layoutId:string,
 *            closed:boolean, lapLength:number}}
 */
export function buildDuneCircuit() {
  const samples = sampleTrack(CIRCUIT_POINTS, { step: 2, bankScale: 5, maxBank: 0.1, closed: true });
  const road = new RoadPiece({
    samples, halfWidth: ROAD.halfWidth, shoulder: ROAD.shoulder, barrier: ROAD.barrier,
    apron: ROAD.apron, washDepth: ROAD.washDepth, barriers: { left: [], right: [] }, gaps: [],
  });

  const set = new SurfaceSet();
  set.add(road);

  const spawnAt = (s) => {
    const fr = road.frameAt(s % road.length, {});
    return { x: fr.x, y: fr.y + 0.05, z: fr.z, yaw: fr.yaw, s: s % road.length };
  };
  const spawn = spawnAt(START_S);
  const checkpoints = CHECKPOINTS.map((s, i) => ({ index: i, s, spawn: spawnAt(s), frame: road.frameAt(s, {}) }));
  const finish = { s: START_S + road.length, frame: road.frameAt(START_S, {}) };   // one lap for the raw track
  return {
    set, road, samples, ramps: [], spawn, checkpoints, finish, features: FEATURES,
    layoutId: LAYOUT_ID, closed: true, lapLength: road.length,
  };
}
