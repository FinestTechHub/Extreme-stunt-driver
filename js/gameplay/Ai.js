/**
 * Ai — V3 AI opponents (bots) for races.
 *
 * Each bot is a real physics Vehicle driven by the same controller logic the headless
 * sim autopilot uses (proven over every road by the test suite): a curvature-limited
 * speed profile with a backward braking pass, pure-pursuit steering, and capped
 * run-ups into jump ramps so every jump lands.
 *
 * Racing behaviour on top of the sim line:
 *  - lane preference + avoidance: bots steer off the shared line when a rival is close
 *    ahead, and ease off instead of fighting inside a few metres (no car-car contact
 *    physics in V3 — bots pass through each other, avoidance hides it);
 *  - rubber-banding: the race sets brain.rubber each frame from the progress gap to the
 *    player (clamped ±8 %) so the field stays competitive without cheating;
 *  - fair failure: a wrecked or fallen bot recovers onto its own racing line after a
 *    short pause, exactly like the player's respawn.
 */
import { Vehicle } from '../vehicle/Vehicle.js';

/** Input after a bot has finished: lift off and brake gently to a stop (same as the player). */
const COAST = { steer: 0, throttle: 0, brake: 0.35, handbrake: false, stunt: 0 };

/**
 * Racing-line controller. Speed profile is precomputed over the road's 2 m samples;
 * `lane` (lateral offset, + = right of centre) is set by the owning bot each frame.
 */
/**
 * V3.1 driver personalities — configurable skill profiles over the SAME racing brain.
 * maxV/aLat set raw pace (straight line / corners); `brake` scales the braking-pass
 * deceleration (lower = brakes earlier = conservative); `wobble` (m) is a slow lateral
 * wander on the racing line (inconsistent lines); `mistakeP` is the per-second chance of
 * a brief throttle lift (harmless mistake — never a wreck); `lag` is the throttle/steer
 * response rate (slower = sluggish reactions). The hierarchy never changes with tier —
 * device tier only caps how MANY bots race.
 */
export const PERSONALITIES = {
  elite:   { key: 'elite',   label: 'ELITE',   maxV: 44,   aLat: 13.5, brake: 1.00, jump: 33,   wobble: 0.0,  wobbleT: 0.0,  mistakeP: 0.0008, lag: 10 },
  skilled: { key: 'skilled', label: 'SKILLED', maxV: 40,   aLat: 11.0, brake: 0.94, jump: 33,   wobble: 0.45, wobbleT: 0.23, mistakeP: 0.0035, lag: 7 },
  average: { key: 'average', label: 'AVERAGE', maxV: 38,   aLat: 10.0, brake: 0.92, jump: 32.5, wobble: 0.8,  wobbleT: 0.17, mistakeP: 0.008,  lag: 5 },
  rookie:  { key: 'rookie',  label: 'ROOKIE',  maxV: 35.5, aLat: 9.0,  brake: 0.86, jump: 32,   wobble: 1.1,  wobbleT: 0.12, mistakeP: 0.016,  lag: 3.5 },
};

export class BotBrain {
  /** @param {object} road RoadPiece (`.samples` at 2 m spacing, `.frameAt`, `.toLocal`) */
  constructor(road, features, o = {}) {
    this.road = road;
    const S = road.samples, n = S.x.length;
    const aLat = o.aLat ?? 11, jumpSpeed = o.jumpSpeed ?? 33, maxV = o.maxV ?? 44;
    const brakeK = o.brake ?? 1;                          // braking-pass decel scale
    const vp = new Float32Array(n);
    for (let i = 0; i < n; i++) vp[i] = Math.min(maxV, Math.sqrt(aLat / Math.max(1e-4, Math.abs(S.curv[i]))));
    for (const f of features || []) {                     // steady, landable speed into take-offs
      for (let i = 0; i < n; i++) if (S.s[i] > f.s - 120 && S.s[i] <= f.s + 2) vp[i] = Math.min(vp[i], jumpSpeed);
    }
    for (let i = n - 2; i >= 0; i--) vp[i] = Math.min(vp[i], Math.sqrt(vp[i + 1] ** 2 + 2 * 9 * brakeK * 2));
    this.vp = vp; this.n = n;
    this.rubber = 1;     // catch-up / ease-off factor from the progress gap (race-set)
    this.lane = 0;       // lateral target, metres right of the road centre
    this._L = {};
  }

  /** Steering + speed control for one step. Mirrors tools/track-autopilot.mjs (steerSign −1). */
  input(v) {
    const road = this.road, L = road.toLocal(v.pos.x, v.pos.z, this._L);
    const s = L.seg >= 0 ? L.lz : 0;
    const look = 9 + Math.abs(v.forwardSpeed) * 0.45;
    const f = road.frameAt((s + look) % road.length, {});
    const rx = -f.tz, rz = f.tx;                          // unit right vector of the road frame
    const tx = f.x + rx * this.lane, tz = f.z + rz * this.lane;
    const ty = Math.atan2(tx - v.pos.x, tz - v.pos.z);
    let dy = ty - v.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const i = Math.min(this.n - 1, Math.max(0, Math.round(s / 2)));
    const target = this.vp[Math.min(this.n - 1, i + 3)] * this.rubber;
    const sp = v.forwardSpeed;
    const wide = Math.abs(L.lx) > road.apron - 10;        // safety: recover from a big slide wide
    return {
      steer: Math.max(-1, Math.min(1, -dy * 2.2)),
      throttle: wide ? 0.6 : sp < target - 0.5 ? 1 : 0,
      brake: !wide && sp > target + 2.5 ? 1 : 0,
      handbrake: false, stunt: 0, s, lx: L.lx,
    };
  }
}

/** Staggered 2-wide grid slots ahead of the player's start line. */
export function gridSlots(n, startS) {
  const slots = [];
  for (let k = 0; k < n; k++) {
    slots.push({ s: startS + 11 + Math.floor(k / 2) * 9, lx: k % 2 ? 2.3 : -2.3 });
  }
  return slots;
}

/** Rubber-band factor from the progress gap to the player: behind → up to +8 %, ahead → −8 %. */
export function rubberK(playerProgress, botProgress) {
  const k = 1 + (playerProgress - botProgress) * 0.0004;
  return Math.max(0.92, Math.min(1.08, k));
}

/**
 * Player's finishing position among all racers: everyone who finished earlier is
 * ahead; unfinished rivals count by accumulated progress at the finish moment.
 */
export function playerPlace(bots, playerProgress, playerTime) {
  let ahead = 0;
  for (const b of bots) if (b.finished ? b.finishTime < playerTime : b.progress > playerProgress) ahead++;
  return ahead + 1;
}

/** Ordinal suffix for finish labels (1ST, 2ND, 3RD, 4TH…). */
export const placeLabel = (n) => `${n}${n === 1 ? 'ST' : n === 2 ? 'ND' : n === 3 ? 'RD' : 'TH'}`;

/**
 * One opponent: physics vehicle + brain + race bookkeeping (progress, laps, finish).
 * Progress accumulates seam-aware forward movement — the exact math Race.js uses for
 * the player, so positions and "FINISHED Nth" are always comparable.
 */
export class Bot {
  /**
   * @param {{id:string,name:string,spec:object,track:object,personality:string,lane:number}} o
   *   track: the built world track (road/set/features/lapLength/closed) — NOT the per-event view.
   *   personality: a PERSONALITIES key ('elite' | 'skilled' | 'average' | 'rookie').
   */
  constructor(o) {
    this.id = o.id; this.name = o.name;
    this.p = PERSONALITIES[o.personality] || PERSONALITIES.average;
    this.road = o.track.road;
    this.lapLen = o.track.closed ? (o.track.lapLength || this.road.length) : this.road.length;
    this.halfW = this.road.halfWidth || 5;
    this.v = new Vehicle(o.spec, o.track.set);
    this.brain = new BotBrain(this.road, o.track.features, {
      aLat: this.p.aLat, maxV: this.p.maxV, jumpSpeed: this.p.jump, brake: this.p.brake,
    });
    this.laneBase = o.lane || 0;
    this.lane = this.laneBase;
    this.progress = 0; this.prevLz = null; this.lastS = 0; this.lx = 0;
    this.finished = false; this.finishTime = null;
    this.wreckT = 0;
    this.spawnS = 0;
    // Personality runtime: wobble phase, mistake timer, response smoothing.
    this.phase = Math.random() * Math.PI * 2;
    this.t = 0; this.mistakeT = 0; this.thr = 0; this.str = 0;
    this._L = {};
  }

  /** Put the bot on a grid slot (absolute road s + lateral offset). */
  place(slot) {
    const road = this.road;
    const f = road.frameAt(this.lapLen < road.length ? slot.s % this.lapLen : slot.s % road.length, {});
    const rx = -f.tz, rz = f.tx;
    this.v.reset({ x: f.x + rx * slot.lx, y: f.y + 0.05, z: f.z + rz * slot.lx, yaw: f.yaw });
    this.spawnS = slot.s;
    this.progress = slot.s;          // absolute road s — Race.js does the same for the player
    this.prevLz = null;
    this.lastS = slot.s;
    this.finished = false; this.finishTime = null;
    this.wreckT = 0;
    this.lane = this.laneBase = slot.lx;
    this.brain.lane = this.lane;
    this.brain.rubber = 1;
    this.t = 0; this.mistakeT = 0; this.thr = 0; this.str = 0;
    this.phase = Math.random() * Math.PI * 2;
  }

  /**
   * Advance the bot one sim step.
   * @param {{finishS:number, time:number, racers:{id:string,s:number,lx:number}[], lapLen:number}} ctx
   */
  step(dt, ctx) {
    const v = this.v;
    if (v.wrecked) {
      this.wreckT += dt;
      if (this.wreckT > 1.2) this.#recover();
      return;
    }
    if (v.pos.y < -40) { this.#recover(); return; }
    if (this.finished) { v.step(dt, COAST); this.#trackProgress(); return; }
    this.#avoid(ctx, dt);
    this.t += dt;
    // Personality: slow wander on the racing line (inconsistent lines, still on the road).
    const wob = Math.sin(this.t * this.p.wobbleT * Math.PI * 2 + this.phase) * this.p.wobble;
    const lim = this.halfW - 1.4;
    this.brain.lane = Math.max(-lim, Math.min(lim, this.lane + wob));
    const inp = this.brain.input(v);
    // Personality: occasional harmless mistake — a brief throttle lift, never a wreck.
    if (this.mistakeT > 0) {
      this.mistakeT -= dt;
      inp.throttle = Math.min(inp.throttle, 0.25);
      inp.brake = 0;
    } else if (Math.random() < this.p.mistakeP * dt) this.mistakeT = 0.8;
    // Personality: response lag — lower-skill drivers spool the throttle/steer up slowly.
    const r = Math.min(1, dt * this.p.lag);
    this.thr += (inp.throttle - this.thr) * r;
    this.str += (inp.steer - this.str) * r;
    inp.throttle = this.thr;
    inp.steer = this.str;
    v.step(dt, inp);
    this.#trackProgress();
    if (this.progress >= ctx.finishS && Math.abs(this.lx) < this.halfW + 4) {
      this.finished = true;
      this.finishTime = ctx.time;
    }
  }

  /** Steer away from rivals close ahead; ease off when side by side (no contact physics). */
  #avoid(ctx, dt) {
    let lane = this.laneBase;
    for (const o of ctx.racers) {
      if (o.id === this.id) continue;
      let ds = o.s - this.lastS;
      if (ctx.lapLen) { if (ds > ctx.lapLen / 2) ds -= ctx.lapLen; else if (ds < -ctx.lapLen / 2) ds += ctx.lapLen; }
      if (ds > 2 && ds < 22 && Math.abs(o.lx - this.lx) < 2.1) { lane = o.lx > this.lx ? this.lx - 2.0 : this.lx + 2.0; break; }
      if (ds > -1 && ds < 7 && Math.abs(o.lx - this.lx) < 1.6) this.brain.rubber *= 0.97;   // don't ram alongside
    }
    const lim = this.halfW - 1.4;
    lane = Math.max(-lim, Math.min(lim, lane));
    this.lane += (lane - this.lane) * Math.min(1, dt * 3);
    this.brain.lane = this.lane;
  }

  /** Seam-aware accumulated forward progress (identical to Race.js for the player). */
  #trackProgress() {
    const L = this.road.toLocal(this.v.pos.x, this.v.pos.z, this._L);
    if (L.seg < 0) return;
    if (this.prevLz !== null) {
      let d = L.lz - this.prevLz;
      if (d < -this.lapLen / 2) d += this.lapLen;
      else if (d > this.lapLen / 2) d -= this.lapLen;
      if (d > 0 && d < 40) this.progress += d;
    }
    this.prevLz = L.lz;
    this.lx = L.lx;
    this.lastS = L.lz;
  }

  /** Back onto the racing line at the bot's own progress point (its "respawn"). */
  #recover() {
    const road = this.road;
    const s = ((this.progress - 6) % this.lapLen + this.lapLen) % this.lapLen;
    const f = road.frameAt(s, {});
    this.v.reset({ x: f.x, y: f.y + 0.05, z: f.z, yaw: f.yaw });
    this.prevLz = null;
    this.wreckT = 0;
    this.lane = this.laneBase;
    this.brain.lane = this.lane;
  }
}
