/**
 * Stunts — skill scoring, combo chain and Nitro charge for one run.
 * Pure logic (no DOM, no three.js): the game feeds it vehicle events and reads
 * `boost`, `nitro`, `combo` and `run`; presentation happens via `onEvent`.
 *
 * Design rules (reward skill, not button mashing):
 *  - Points/charge only for COMPLETED stunts: a flip counts on a clean landing,
 *    a drift counts when it ends with enough time and angle at speed.
 *  - Drift charge accrues live but only above NITRO.driftMinSpeed with a real
 *    slip angle, and is capped per drift (no stationary spins / steer wiggling).
 *  - The combo multiplier grows with consecutive stunts inside a time window;
 *    a wreck, falling short, or a sloppy flip resets it; a major collision
 *    knocks it down one level.
 */
import { STUNTS, NITRO } from '../config.js';

const EPS = 1e-6;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class StuntSystem {
  /** @type {(type:string, data?:object)=>void} */
  onEvent = () => {};

  constructor(cfg = STUNTS, ncfg = NITRO) {
    this.cfg = cfg;
    this.ncfg = ncfg;
    this.reset();
  }

  reset() {
    this.chain = 0;            // consecutive stunts in the current combo
    this.comboTimer = 0;       // s left to land the next stunt
    this.nitro = { charge: 0, active: false, time: 0, ready: false };
    this._driftCharge = 0;     // charge gained by the current drift (cap)
    this._driftWasOn = false;
    this._driftTurn = 0;
    this._driftHead = null;
    this.run = {
      points: 0, frontFlips: 0, backFlips: 0, perfectLandings: 0, bestCombo: 0,
      driftTime: 0, driftPoints: 0, bestDrift: 0, nitroUses: 0, nitroTime: 0, wrecks: 0,
      maxSpeed: 0, bestAir: 0, bigAirs: 0,
    };
  }

  /** Current score multiplier (1 = no combo). */
  get mult() { return Math.max(1, Math.min(this.cfg.maxMult, this.chain)); }
  /** 0..1 engine boost for the vehicle (smooth tail at the end of a burst). */
  get boost() {
    const n = this.nitro;
    return n.active ? Math.min(1, n.time / this.ncfg.fadeTime) : 0;
  }
  get bursts() { return Math.floor((this.nitro.charge + EPS) / this.ncfg.burstCost); }
  get canFire() { return this.nitro.charge + EPS >= this.ncfg.burstCost; }

  /**
   * Fixed-step update.
   * @param {number} dt
   * @param {{drifting:boolean, grounded:boolean, wrecked:boolean, speed:number, forwardSpeed:number, driftAngle:number, airTime:number}} v
   */
  update(dt, v) {
    const r = this.run, n = this.nitro, N = this.ncfg;
    if (!v.wrecked) r.maxSpeed = Math.max(r.maxSpeed, v.speed);

    // Combo window
    if (this.chain > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        const chain = this.chain;
        this.chain = 0; this.comboTimer = 0;
        this.onEvent('comboEnd', { chain });
      }
    }

    // Live drift charge: quality = angle × speed, only while genuinely sliding at speed.
    const drifting = v.drifting && v.grounded && !v.wrecked;
    if (drifting && !this._driftWasOn) { this._driftCharge = 0; this._driftTurn = 0; this._driftHead = null; }
    this._driftWasOn = drifting;
    if (drifting) {
      // Travel-direction change during this drift: corners turn < ~200°, donuts keep turning → no charge.
      if (v.vel) {
        const h = Math.atan2(v.vel.x, v.vel.z);
        if (this._driftHead !== null) { let d = h - this._driftHead; d = Math.atan2(Math.sin(d), Math.cos(d)); this._driftTurn += d; }
        this._driftHead = h;
      }
      const q = Math.abs(this._driftTurn) > N.driftMaxTurn ? 0 : this.driftQuality(v);
      if (q > 0 && this._driftCharge < N.driftMaxPerDrift) {
        const add = Math.min(N.driftRate * q * dt, N.driftMaxPerDrift - this._driftCharge);
        this._driftCharge += add;
        this.#addCharge(add);
      }
    }

    // Nitro burn
    if (n.active) {
      n.time -= dt;
      r.nitroTime += dt;
      if (n.time <= 0) { n.active = false; n.time = 0; this.onEvent('nitroEnd'); }
    }
  }

  /** 0..1 drift quality from slip angle and forward speed (0 below the minimum speed/angle). */
  driftQuality(v) {
    const N = this.ncfg;
    const ang = Math.abs(v.driftAngle);
    if (v.forwardSpeed < N.driftMinSpeed || ang < N.driftMinAngle) return 0;
    const a = clamp01((ang - N.driftMinAngle) / (N.driftFullAngle - N.driftMinAngle));
    const s = clamp01((v.forwardSpeed - N.driftMinSpeed) / (N.driftFullSpeed - N.driftMinSpeed));
    return (0.35 + 0.65 * a) * (0.4 + 0.6 * s);
  }

  /** Tap: start (or extend) a burst. @returns {boolean} fired */
  tryNitro() {
    const n = this.nitro, N = this.ncfg;
    if (!this.canFire) { this.onEvent('nitroEmpty'); return false; }
    if (n.active && n.time > N.burstTime * 1.5) return false; // already queued one extra burst
    n.charge = Math.max(0, n.charge - N.burstCost);
    n.time = (n.active ? n.time : 0) + N.burstTime;
    n.active = true;
    this.run.nitroUses += 1;
    this.#syncReady();
    this.onEvent('nitroStart', { bursts: this.bursts });
    return true;
  }

  /** Landing from a jump (Vehicle.onLand payload). */
  onLand({ airTime, flips, quality, dir }) {
    const C = this.cfg, N = this.ncfg, r = this.run;
    if (airTime < C.minAir) return;
    r.bestAir = Math.max(r.bestAir, airTime);
    if (flips > 0) {
      const name = dir > 0 ? 'FRONT FLIP' : 'BACK FLIP';
      if (dir > 0) r.frontFlips += flips; else r.backFlips += flips;
      if (quality === 'sloppy') {
        // Survived, but scruffy: half points, no charge, combo broken.
        const pts = Math.round(C.flipPts * flips * 0.5);
        r.points += pts;
        this.#breakCombo('sloppy');
        this.onEvent('award', { label: flips > 1 ? `${name} ×${flips}` : name, pts, tier: 1, sloppy: true });
        return;
      }
      this.#extendChain();
      const m = this.mult;
      const chainK = 1 + N.chainBonus * (m - 1);
      const pts = C.flipPts * flips * m;
      r.points += pts;
      this.#addCharge(N.flip * flips * chainK);
      this.onEvent('award', { label: flips > 1 ? `${name} ×${flips}` : `CLEAN ${name}`, pts, tier: flips > 1 ? 3 : 2, mult: m, kind: 'flip', dir, flips });
      if (quality === 'perfect') {
        const pp = C.perfectPts * m;
        r.points += pp; r.perfectLandings += 1;
        this.#addCharge(N.perfect * chainK);
        this.onEvent('award', { label: 'PERFECT LANDING', pts: pp, tier: 2, mult: m, kind: 'perfect' });
      }
      if (m > 1) this.onEvent('combo', { mult: m, chain: this.chain });
      return;
    }
    if (airTime >= C.bigAirTime && quality !== 'sloppy') {
      // Big air keeps an active combo alive but does not grow it (jumps on the route are compulsory).
      const m = this.mult, pts = C.bigAirPts * m;
      r.points += pts; r.bigAirs += 1;
      if (this.chain > 0) this.comboTimer = Math.max(this.comboTimer, C.comboWindow * 0.6);
      this.onEvent('award', { label: `BIG AIR ${airTime.toFixed(1)}s`, pts, tier: 1, mult: m, kind: 'air' });
    } else if (quality === 'sloppy') {
      this.#breakCombo('sloppy');
    }
  }

  /** Drift finished (Vehicle.onDriftEnd payload). */
  onDriftEnd({ time, score }) {
    const C = this.cfg, r = this.run;
    r.driftTime += time;
    if (time < C.driftMinTime || score < C.driftMinScore) return;
    this.#extendChain();
    const m = this.mult;
    const pts = Math.round(Math.min(score, C.driftMaxScore)) * m;
    r.points += pts; r.driftPoints += pts;
    r.bestDrift = Math.max(r.bestDrift, pts);
    const label = score >= 1500 ? 'MEGA DRIFT' : score >= 600 ? 'GREAT DRIFT' : 'DRIFT';
    this.onEvent('award', { label: m > 1 ? `${label} ×${m}` : label, pts, tier: score >= 600 ? 2 : 1, mult: m, kind: 'drift' });
    if (m > 1) this.onEvent('combo', { mult: m, chain: this.chain });
  }

  /** Wreck / fall / off-track reset: combo lost. */
  onFail(reason = 'wreck') {
    if (reason === 'wreck') this.run.wrecks += 1;
    this.#breakCombo(reason);
  }

  /** Wall/rail hit: a major collision knocks the combo down one level. */
  onImpact(impact) {
    if (impact < this.cfg.majorImpact || this.chain === 0) return;
    this.chain -= 1;
    if (this.chain === 0) { this.comboTimer = 0; this.onEvent('comboLost', { reason: 'impact' }); }
    else this.onEvent('comboDown', { mult: this.mult });
  }

  #extendChain() {
    this.chain += 1;
    this.comboTimer = this.cfg.comboWindow;
    this.run.bestCombo = Math.max(this.run.bestCombo, this.mult);
  }

  #breakCombo(reason) {
    if (this.chain === 0) return;
    const chain = this.chain;
    this.chain = 0; this.comboTimer = 0;
    this.onEvent('comboLost', { reason, chain });
  }

  #addCharge(x) {
    const n = this.nitro;
    n.charge = Math.min(this.ncfg.capacity, n.charge + x);
    this.#syncReady();
  }

  #syncReady() {
    const ready = this.canFire;
    if (ready && !this.nitro.ready) this.onEvent('nitroReady', { bursts: this.bursts });
    this.nitro.ready = ready;
  }
}
