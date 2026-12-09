/**
 * Proving Ground — the Phase 0/1 floating test arena.
 * A large plaza with kicker ramps, a launch ramp over a 28 m void to a lower
 * island, and a return ramp back. Validates driving, drifting, jumping, flips,
 * landing, falling/respawn, camera and controls on real devices.
 *
 * The guided route is a closed loop:
 *   main straight → big ramp (first stunt) → island straight → island U-turn
 *   (drift) → return ramp → plaza return straight → south U-turn (drift) → …
 */
import { SurfaceSet } from './Surfaces.js';
import { buildPieceMeshes, createTrackMaterials } from './PieceMeshes.js';
import { buildRouteArrows, arcPoints } from './RouteArrows.js';

const CYAN = 0x2ee8ff;
const GOLD = 0xffc21a;

/** Pure level data (no rendering) — also used by the headless physics tests. */
export function provingGroundData() {
  const set = new SurfaceSet();

  const plazaSpawn = { x: 0, y: 0, z: -88, yaw: 0 };
  const islandSpawn = { x: -21, y: -4, z: 292, yaw: Math.PI };

  // Main plaza (z -110 → 110)
  set.addBox({ x: 0, z: 0, top: 0, width: 70, length: 220, thickness: 3, spawn: plazaSpawn });

  // Warm-up kickers — kept clear of the guided route (x = 0 out, x = -21 back).
  set.addRamp({ x: -12, z: -52, base: 0, width: 8, length: 10, height: 1.4, power: 1.8, spawn: plazaSpawn });
  set.addRamp({ x: 16, z: -30, base: 0, width: 8, length: 14, height: 2.8, power: 1.8, spawn: plazaSpawn });
  set.addRamp({ x: 14, z: 0, base: 0, width: 10, length: 16, height: 3.6, power: 1.9, spawn: plazaSpawn });
  // Sideways kicker for drift-jump practice
  set.addRamp({ x: 22, z: 40, base: 0, width: 8, length: 12, height: 2.2, power: 1.8, yaw: -Math.PI / 2, spawn: plazaSpawn });

  // Big launch ramp to the island (lip at z=100, y=5)
  const bigRamp = set.addRamp({ x: 0, z: 78, base: 0, width: 16, length: 22, height: 5, power: 1.6, spawn: plazaSpawn });

  // Lower island (z 128 → 298)
  set.addBox({ x: 0, z: 213, top: -4, width: 60, length: 170, thickness: 3, spawn: islandSpawn });
  set.addRamp({ x: 16, z: 250, base: -4, width: 8, length: 12, height: 2.2, power: 1.8, spawn: islandSpawn });
  set.addRamp({ x: 16, z: 214, base: -4, width: 8, length: 12, height: 2.2, power: 1.8, yaw: Math.PI, spawn: islandSpawn });

  // Return ramp back to the plaza (faces -z, lip at z=134, y=3). Offset from the
  // landing zone so long jumps from the plaza never hit its lip wall.
  const returnRamp = set.addRamp({ x: -21, z: 158, base: -4, width: 16, length: 24, height: 7, power: 1.6, yaw: Math.PI, spawn: islandSpawn });

  // Guided route (closed loop). Gold = drift turns.
  const route = [
    { points: [[0, -94], [0, 74]], y: 0, color: CYAN },
    { points: [[0, 166], [1, 214]], y: -4, color: CYAN },
    { points: [[1, 214], ...arcPoints(-10, 216, 11, 0, Math.PI), [-21, 214]], y: -4, color: GOLD, spacing: 4.5 },
    { points: [[-21, 210], [-21, 162]], y: -4, color: CYAN },
    { points: [[-21, 20], [-21, -94]], y: 0, color: CYAN },
    { points: [[-21, -94], ...arcPoints(-10.5, -96, 10.5, Math.PI, Math.PI * 2), [0, -94]], y: 0, color: GOLD, spacing: 4.5 },
  ];

  // Onboarding trigger zones (axis-aligned; `dir` = required heading sign along z).
  const zones = {
    stunt: [
      { x0: -12, x1: 12, z0: 25, z1: 99, y0: -1, y1: 8, dir: +1 },
      { x0: -32, x1: -10, z0: 136, z1: 205, y0: -5, y1: 4, dir: -1 },
    ],
    drift: [
      { x0: -30, x1: 30, z0: 182, z1: 298, y0: -5, y1: -2, dir: +1 },
      { x0: -35, x1: -8, z0: -110, z1: -35, y0: -1, y1: 1, dir: -1 },
    ],
  };

  return { set, spawn: plazaSpawn, islandSpawn, route, zones, bigRamp, returnRamp };
}

export function createProvingGround(aniso) {
  const data = provingGroundData();
  const mats = createTrackMaterials(aniso);
  const group = buildPieceMeshes(data.set, mats, {
    startLine: { x: 0, y: 0, z: -72, width: 70 },
  });
  const arrows = buildRouteArrows(data.route);
  group.add(arrows.mesh);
  return { ...data, group, materials: mats, arrows };
}
