/**
 * Cars (Stage C2) — the six-car garage roster.
 *
 * Every car is the starter's physics spec (config CAR_SPECS.volt) with a small set of overrides,
 * so all cars use the same Vehicle / drift / stunt / nitro code. Differences are deliberately
 * moderate (top speed −3 % … +7 %, accel −0 … +17 %) so the starter stays competitive:
 * every event's 3-star targets are calibrated on the starter (tools/sim-test.mjs test 54).
 *
 * Models are converted CC0 assets (assets/LICENSES.md), loaded lazily — only the selected car
 * at boot, and a garage preview on demand.
 */
import { CAR_SPECS } from '../config.js';

const BASE = CAR_SPECS.volt;

/**
 * @typedef {object} CarDef
 * @property {string} id
 * @property {string} name
 * @property {string} cls      short class tag shown in the garage
 * @property {string} dir      model folder (tools/assets/build-car*.py output)
 * @property {number} price    coins (0 = owned from the start)
 * @property {number} stars    total stars required before it can be bought
 * @property {string} swatch   UI colour chip
 * @property {string} blurb
 * @property {object} tune     overrides on the starter spec
 */
/** @type {CarDef[]} */
export const CARS = [
  {
    id: 'volt', name: 'VOLT R1', cls: 'ALL-ROUNDER', dir: 'assets/cars/sport02/', price: 0, stars: 0, swatch: '#c8202e',
    blurb: 'Balanced mid-engine starter. Every event can be 3-starred in it.',
    tune: {},
  },
  {
    id: 'dune', name: 'DUNE RUNNER', cls: 'RALLY · STUNT', dir: 'assets/cars/dune/', price: 400, stars: 0, swatch: '#2f86e8',
    blurb: 'Short-wheelbase rally hatch. Quick flips, forgiving landings, a little less top speed.',
    tune: {
      maxSpeed: 42.7, accel: 22.5, turnRate: 2.5, grip: 10.2, highSpeedSteer: 0.42,
      airPitchAccel: 16.5, airMaxPitchRate: 7.9, sloppyAlignment: 0.73, crashAlignment: 0.28, driftMinSpeed: 10,
    },
  },
  {
    id: 'kaze', name: 'KAZE DS', cls: 'DRIFT', dir: 'assets/cars/kaze/', price: 700, stars: 3, swatch: '#2fbf4a',
    blurb: 'Drift-spec coupe. Holds long, deep slides and keeps its speed through them.',
    tune: {
      maxSpeed: 44.5, accel: 21.5, turnRate: 2.4, grip: 9.3,
      driftHoldGrip: 2.0, driftPowerGrip: 2.6, driftTurnRate: 1.55, driftRecover: 0.7, driftDecel: 2.2,
      driftAccel: 0.8, driftMaxAngle: 1.0, driftKick: 0.085, driftMinSpeed: 10,
    },
  },
  {
    id: 'riot', name: 'RIOT V8', cls: 'MUSCLE', dir: 'assets/cars/riot/', price: 1100, stars: 6, swatch: '#7d4bc4',
    blurb: 'Supercharged muscle. Brutal launch and nitro punch, heavier in the corners and in the air.',
    tune: {
      maxSpeed: 45.5, accel: 24.5, brake: 32, turnRate: 2.2, grip: 9.0, highSpeedSteer: 0.35,
      airPitchAccel: 13.8, nitroAccel: 0.7,
    },
  },
  {
    id: 'hornet', name: 'HORNET GT-S', cls: 'TUNER', dir: 'assets/cars/hornet/', price: 1600, stars: 9, swatch: '#e7c21f',
    blurb: 'Street-tuned coupe. Faster and sharper than the starter, easy to slide.',
    tune: {
      maxSpeed: 46, accel: 22.5, turnRate: 2.45, grip: 10.0, highSpeedSteer: 0.4, driftTurnRate: 1.45,
    },
  },
  {
    id: 'nocturne', name: 'NOCTURNE X', cls: 'GRAND TOURER', dir: 'assets/cars/nocturne/', price: 2400, stars: 12, swatch: '#3a3f4a',
    blurb: 'Top of the garage. Highest top speed and planted grip — still beatable in the starter.',
    tune: {
      maxSpeed: 47, accel: 23, turnRate: 2.4, grip: 10.3, highSpeedSteer: 0.39, airPitchAccel: 15.5,
    },
  },
];

export const STARTER_CAR = 'volt';
const byId = new Map(CARS.map((c) => [c.id, c]));
const specs = new Map();

export function carById(id) { return byId.get(id) || null; }

/** Full frozen physics spec for a car (starter spec + overrides). */
export function carSpec(id) {
  const c = byId.get(id) || byId.get(STARTER_CAR);
  if (!specs.has(c.id)) specs.set(c.id, Object.freeze({ ...BASE, ...c.tune, id: c.id, name: c.name }));
  return specs.get(c.id);
}

const norm = (v, lo, hi) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
const r1 = (x) => Math.round(x * 10) / 10;

/**
 * Garage stat bars (0–10) derived from the physics spec, so the UI can never disagree with handling.
 * speed: top speed; accel: launch force; handling: steering rate + grip + high-speed steering;
 * drift: mid-drift turn rate + speed recovery + how loose the slide is.
 */
export function carStats(spec) {
  const speed = 2 + 8 * norm(spec.maxSpeed, 38, 50);
  const accel = 2 + 8 * norm(spec.accel, 17, 27);
  const handling = 2 + 8 * (0.4 * norm(spec.turnRate, 2.0, 2.7) + 0.4 * norm(spec.grip, 8, 11.5) + 0.2 * norm(spec.highSpeedSteer, 0.3, 0.46));
  const drift = 2 + 8 * (0.5 * norm(spec.driftTurnRate, 1.2, 1.65) + 0.3 * norm(spec.driftRecover, 0.5, 0.75) + 0.2 * (1 - norm(spec.driftHoldGrip, 1.8, 2.8)));
  return { speed: r1(speed), accel: r1(accel), handling: r1(handling), drift: r1(drift), kmh: Math.round(spec.maxSpeed * 3.6) };
}
