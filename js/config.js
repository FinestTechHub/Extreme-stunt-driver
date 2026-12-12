/**
 * EXTREME STUNT DRIVER — central tuning constants.
 * Gameplay feel lives here so it can be tuned without touching systems.
 */

export const GAME = Object.freeze({
  name: 'EXTREME STUNT DRIVER',
  version: '0.4.0',
  build: 'v4-hud',
  saveKey: 'esd_save',
  saveVersion: 1,
});

export const PHYSICS = Object.freeze({
  fixedDt: 1 / 120,      // simulation step (s) — identical behaviour at any frame rate
  maxSubSteps: 10,       // spiral-of-death guard
  maxFrameDt: 0.1,       // clamp long frames (tab switch, GC)
  gravity: 24,           // m/s² — heavier than real for punchy arcade jumps
  stepUp: 0.7,           // max height a surface can be above the car and still count as ground
  groundSnap: 0.32,      // distance the car sticks to ground while driving over crests
  killY: -45,            // below this the car is out of bounds
});

/**
 * Vehicle specs. Phase 0 ships the starter car only; the remaining five cars are
 * added in Phase 3 as additional entries using the same schema.
 */
export const CAR_SPECS = Object.freeze({
  volt: Object.freeze({
    id: 'volt',
    name: 'VOLT R1',
    color: 0xff3b5c,
    accentColor: 0x16e0ff,
    maxSpeed: 44,          // m/s (~158 km/h)
    reverseSpeed: 12,
    accel: 21,             // m/s² at standstill
    brake: 34,
    rollResistance: 1.2,
    airDrag: 0.0016,
    turnRate: 2.35,        // rad/s at low speed
    highSpeedSteer: 0.38,  // fraction of steering kept at top speed
    grip: 9.5,             // lateral velocity decay (1/s)
    driftGrip: 1.6,        // lateral decay while handbraking (no steer)
    handbrakeDecel: 7,
    driftTurnBoost: 1.45,
    // --- Drift (brake/handbrake + steer at speed) ---
    driftMinSpeed: 11,     // m/s (~40 km/h) needed to start a drift
    driftSteerMin: 0.35,   // |steer| needed to start a drift
    driftHoldGrip: 2.4,    // lateral decay while the drift key is held
    driftPowerGrip: 3.0,   // lateral decay on gas only (power slide)
    driftDecel: 2.6,       // m/s² speed loss while drifting with brake held (not full braking)
    driftAccel: 0.7,       // fraction of engine power available mid-drift
    driftTurnRate: 1.35,   // rad/s heading rate at full lock mid-drift
    driftRecover: 0.6,     // fraction of scrubbed lateral speed fed back into forward speed
    driftMaxAngle: 0.95,   // rad (~54°) — anti-spin cap
    driftKick: 0.07,       // rad heading kick on entry (snappy initiation)
    // --- Air control (dedicated stunt input only) ---
    airPitchAccel: 15,     // rad/s² flip control (a full flip ≈ 1.0 s of input + ~0.2 s settle)
    airSteerRate: 0.8,     // rad/s max yaw trim from steering in the air (no spins)
    airDamping: 1.0,       // angular damping while the player rotates
    airReleaseDamping: 5.5,// angular damping once input is released (controllable landings)
    airMaxPitchRate: 7.5,  // rad/s steady top flip rate → release timing error stays readable
    airAssist: 1.7,        // auto-levelling strength when no stunt input
    airAssistMaxRate: 1.1, // rad/s cap on auto-levelling (big errors are NOT auto-saved)
    crashAlignment: 0.3,   // up·normal below this on landing = wreck
    perfectAlignment: 0.96,// up·normal above this = PERFECT landing (~16°)
    sloppyAlignment: 0.75, // up·normal below this = SLOPPY landing (~41°), speed scrubbed
    // --- Stunt-ramp launch (only pieces tagged role:'takeoff'; road bumps never pop) ---
    launchPop: 0.74,       // extra fraction of the take-off vertical speed (scales with ramp angle × speed)
    launchPopMinSpeed: 14, // m/s: below this the ramp gives no pop (rolling off slowly = natural hop)
    launchPopFullSpeed: 28,// m/s: full pop from here on
    launchMaxVy: 19.5,     // m/s cap on take-off vertical speed (≈1.7–1.8 s of air at most)
    // --- Landing window: ease the last few degrees of a nearly-complete rotation ---
    landAssistAngle: 0.6,  // rad (~34°): only attitudes already this close get help (bad flips are NOT saved)
    landAssistRate: 1.8,   // rad/s cap on the correction
    landAssistTime: 0.35,  // s before predicted touchdown when the window opens
    // --- Nitro (charge is earned by stunts; see NITRO) ---
    nitroAccel: 0.6,       // extra fraction of engine force while boosting
    nitroSpeed: 0.16,      // extra fraction of top speed while boosting (44 → 51 m/s)
  }),
});

/**
 * Stage C2 economy rules (see gameplay/Economy.js). Per-event amounts live in
 * gameplay/Events.js `reward: {complete, perStar, first}`; these factors apply to every event.
 *  - first completion bonus + one payment per star: ONE-TIME per event (paid ledger, never twice)
 *  - completion / performance / personal-best coins: repeatable, capped per event per day
 */
export const ECONOMY = Object.freeze({
  startCoins: 0,
  replayFactor: 0.5,     // completion coins on repeat finishes (× reward.complete); first finish pays 100 %
  perfPerGoal: 0.1,      // × reward.complete for each star goal met in THIS run (rewards skill on replays)
  pbFactor: 0.5,         // × reward.complete for beating the event's personal best (not on the first finish)
  dailyCapFactor: 4,     // repeatable coins per event per local day ≤ dailyCapFactor × reward.complete
  maxCoins: 9999999,
});

/** Stunt scoring + combo (see gameplay/Stunts.js). */
export const STUNTS = Object.freeze({
  minAir: 0.5,           // s: shorter hops are not stunts
  flipPts: 250,          // per completed flip (× combo)
  perfectPts: 150,       // perfect landing after a flip (× combo)
  bigAirPts: 100,        // clean landing after big air without a flip
  bigAirTime: 1.2,       // s
  driftMinTime: 1.0,     // s for a drift to score / count in a combo
  driftMinScore: 150,
  driftMaxScore: 3000,   // one drift's base points are capped (no endless circling)
  comboWindow: 6,        // s to land the next stunt and keep the chain alive
  maxMult: 5,
  majorImpact: 9,        // m/s rail/wall impact that knocks the combo down a level
});

/** Nitro: earned by stunts, spent in taps (one burst = one tank segment). */
export const NITRO = Object.freeze({
  capacity: 1,           // full tank
  burstCost: 1 / 3,      // one tap = one of three segments
  burstTime: 1.6,        // s of boost per burst (tap again while boosting to chain one more)
  fadeTime: 0.3,         // s smooth tail at the end of a burst
  flip: 0.2,             // charge per clean flip
  perfect: 0.08,         // perfect-landing bonus charge
  chainBonus: 0.25,      // stunt charge × (1 + chainBonus·(mult−1)) — consecutive-stunt bonus
  driftRate: 0.1,        // charge per second of top-quality drifting
  driftMaxPerDrift: 0.34,// one long drift can earn at most ~one burst
  driftMinSpeed: 15,     // m/s: no drift charge below (~54 km/h) → no stationary/slow spins
  driftFullSpeed: 30,
  driftMinAngle: 0.2,    // rad slip needed to count (~11°)
  driftFullAngle: 0.6,
  driftMaxTurn: 3.5,     // rad of travel-direction change per drift that can charge (~200°): donuts don't
});

export const CAMERA = Object.freeze({
  fovBase: 60,
  fovMax: 75,
  nitroFov: 7,            // extra degrees of FOV at full nitro
  nitroDistance: 0.45,    // m of extra pull-back at full nitro
  distance: 8.4,          // m behind the car at rest
  distanceSpeedGain: 0.035,// extra metres per m/s
  height: 4.2,            // m above the car — reveals roof, hood and the road ahead
  lookAhead: 5.5,         // look-at point ahead of the car
  lookHeight: 0.55,       // look-at height → ~15° downward view angle
  posLerp: 7.5,
  heightLerp: 4.5,
  yawLerp: 5.5,
  fovLerp: 3,
  accelPull: 0.028,       // m of extra distance per m/s² (accelerate → pull back, brake → push in)
  accelPullMax: 0.75,
  driftYawFollow: 0.45,   // fraction of drift angle the camera swings to show the slide
  airLift: 1.1,           // extra height while airborne
  airDistance: 1.2,       // extra distance while airborne
  landDip: 0.22,          // landing dip spring velocity per m/s of impact
  landDipMax: 3.8,
  shakeAmp: 0.12,         // max positional shake (m) — only big hits/wrecks
  shakeDecay: 2.8,
  clearance: 0.9,         // min height above any surface under/near the camera
});

/**
 * Quality tiers. Antialiasing is fixed at renderer creation (desktop on, mobile off);
 * the tier controls resolution range and decorative density at runtime.
 */
export const QUALITY = Object.freeze({
  low:    Object.freeze({ id: 'low',    minPR: 0.6,  maxPR: 1.0, decor: 0.35 }),
  medium: Object.freeze({ id: 'medium', minPR: 0.75, maxPR: 1.5, decor: 0.7 }),
  high:   Object.freeze({ id: 'high',   minPR: 1.0,  maxPR: 2.0, decor: 1.0 }),
  targetFrameMs: 20.5,     // avg frame above this (≈49 fps) → lower resolution
  recoverFrameMs: 17.6,    // avg frame at vsync (60 Hz+) for 6 s → raise resolution
});

/** Ad policy — layered on top of the SDK's own delays. */
export const ADS = Object.freeze({
  interstitialPlacement: 'between_runs',
  rewardedPlacement: 'reward',
  minSessionSecondsBeforeInterstitial: 180,
  minSecondsBetweenInterstitials: 90,
  loadingTimeoutMs: 15000,
  rewardedCooldownSec: 150,   // the offer stays hidden this long after a watched ad
  garageCoins: 150,
  // CrazyGames Basic Launch has ads switched off and rejects ad buttons that do nothing.
  // Keep false for that upload; set true once the game is accepted into Full Launch.
  crazyFullLaunch: false,
});

export const DEFAULT_SETTINGS = Object.freeze({
  sound: true,
  steering: 'buttons',   // 'buttons' | 'drag'
  quality: 'auto',       // 'auto' | 'low' | 'medium' | 'high'
});
