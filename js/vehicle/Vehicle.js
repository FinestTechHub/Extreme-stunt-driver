/**
 * Vehicle — custom lightweight arcade physics (no physics engine).
 *
 * Model:
 *  - Grounded: velocity split into forward / lateral components on the ground
 *    plane. Engine, brakes, rolling resistance and drag act on forward speed;
 *    lateral speed decays by a grip factor. Heading turns with speed-sensitive
 *    steering; slope gravity is applied.
 *  - Drift: brake (or handbrake) + steer above driftMinSpeed enters a drift
 *    state — low lateral grip, gentle speed scrub instead of full braking,
 *    scrubbed lateral speed partly fed forward, and an anti-spin angle cap.
 *  - Airborne: ballistic flight. Rotation comes ONLY from the dedicated stunt
 *    input (front/back flip). Gas/brake do nothing in the air; steering is a
 *    small yaw trim that cannot spin the car. A rate-limited auto-levelling
 *    assist helps small errors but cannot rescue a badly timed flip.
 *  - Landing: alignment between car-up and surface normal decides
 *    perfect / normal / sloppy landing or a wreck.
 * Fixed-step and allocation-free in the hot path.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { PHYSICS } from '../config.js';

const UP = new THREE.Vector3(0, 1, 0);
const _fwd0 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _left = new THREE.Vector3();
const _n = new THREE.Vector3();
const _up = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qT = new THREE.Quaternion();
const _axis = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const moveToward = (v, t, d) => (v < t ? Math.min(v + d, t) : Math.max(v - d, t));
const GEAR_EDGES = [0, 0.14, 0.3, 0.48, 0.68, 0.9, 1.25];

/**
 * Deterministic landing verdict from the attitude at touchdown.
 * @param {number} align up·surfaceNormal at contact
 * @returns {'wreck'|'sloppy'|'normal'|'perfect'}
 */
export function landingQuality(align, spec) {
  if (align < spec.crashAlignment) return 'wreck';
  if (align > spec.perfectAlignment) return 'perfect';
  if (align < spec.sloppyAlignment) return 'sloppy';
  return 'normal';
}
/** Completed rotations from an accumulated pitch angle (a flip counts once it is ≥ ~0.62 turn AND survived the landing). */
export function countFlips(flipAngle) { return Math.max(0, Math.round(Math.abs(flipAngle) / (Math.PI * 2) - 0.12)); }

export class Vehicle {
  /**
   * @param {object} spec CAR_SPECS entry
   * @param {import('../world/Surfaces.js').SurfaceSet} surfaces
   */
  constructor(spec, surfaces) {
    this.spec = spec;
    this.surfaces = surfaces;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.prevPos = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    this.angVel = new THREE.Vector3(); // local: x pitch (+ nose down), y yaw, z roll
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.surfaceNormal = new THREE.Vector3(0, 1, 0); // normal of the surface below (also in the air)

    this.yaw = 0;
    this.grounded = true;
    this.wrecked = false;
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = false;

    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.speed = 0;
    this.rpm = 0;
    this.gear = 1;
    this.airTime = 0;
    this.flipAngle = 0;
    this.lastPiece = null;
    this.groundY = 0;      // height of the surface below (for shadow)
    this.groundGap = 0;

    // Visual-only dynamics
    this.susOffset = 0; this.susVel = 0;
    this.bodyPitch = 0; this.bodyRoll = 0;
    this.wheelSpin = 0; this.wheelSteer = 0;
    this._prevVF = 0;
    this._turn = 0;
    this._steerIn = 0;
    this.stunt = 0;        // dedicated air-rotation input: +1 front flip, -1 back flip
    this.boost = 0;        // 0..1 nitro set by the game each step (accel + top speed)
    this.launchPop = 0;    // vertical m/s added by the last stunt-ramp take-off (telemetry/FX)
    this.landAssisting = false;
    this.accelLong = 0;    // smoothed longitudinal acceleration (camera)

    // Drift state
    this.drifting = false;
    this.driftAngle = 0;   // signed slip angle (rad), + = sliding with velocity to the car's right
    this.driftTime = 0;
    this.driftScore = 0;
    this.driftMaxAngle = 0;
    this._driftLow = 0;
    this.skid = 0;         // 0..1 tyre-slide intensity (skid marks, smoke, screech)
    this._flipsAnnounced = 0;

    /** Event hooks set by the game. */
    this.onLand = null;   // ({airTime, impact, align, flips, quality, dir})
    this.onWreck = null;
    this.onFall = null;
    this.onBump = null;
    this.onDriftStart = null; // ()
    this.onDriftEnd = null;   // ({time, score, maxAngle})
    this.onAirRotation = null;// ({flips, dir}) each completed rotation while airborne
  }

  reset(spawn) {
    this.pos.set(spawn.x, spawn.y, spawn.z);
    this.vel.set(0, 0, 0);
    this.yaw = spawn.yaw || 0;
    this.quat.setFromAxisAngle(UP, this.yaw);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.angVel.set(0, 0, 0);
    this.groundNormal.set(0, 1, 0);
    this.grounded = true;
    this.wrecked = false;
    this.steer = 0;
    this.airTime = 0;
    this.flipAngle = 0;
    this.forwardSpeed = this.lateralSpeed = this.speed = 0;
    this.susOffset = this.susVel = this.bodyPitch = this.bodyRoll = 0;
    this._prevVF = 0;
    this._fellOut = false;
    this.accelLong = 0;
    this.drifting = false;
    this.driftAngle = this.driftTime = this.driftScore = this.driftMaxAngle = 0;
    this.skid = 0;
    this.stunt = 0;
  }

  /** Unit forward vector of the current (simulated) orientation. */
  getForward(out) { return out.set(0, 0, 1).applyQuaternion(this.quat); }

  /**
   * @param {number} dt fixed step
   * @param {{steer:number, throttle:number, brake:number, handbrake:boolean}} input
   */
  step(dt, input) {
    const s = this.spec;
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);

    if (this.wrecked) {
      // Tumble briefly until the game respawns us.
      this.skid = 0;
      this.vel.multiplyScalar(Math.exp(-2.5 * dt));
      this.vel.y -= PHYSICS.gravity * 0.6 * dt;
      this.pos.addScaledVector(this.vel, dt);
      const h = this.surfaces.sample(this.pos.x, this.pos.z, this.pos.y + PHYSICS.stepUp);
      if (h) {
        this.groundY = h.y;
        this.groundGap = this.pos.y - h.y;
        if (this.pos.y < h.y) { this.pos.y = h.y; this.vel.y = Math.abs(this.vel.y) * 0.3; }
      }
      const spin = Math.min(4, 1 + this.speed * 0.15);
      _q.setFromAxisAngle(_axis.set(0.3, 0.2, 1).normalize(), spin * dt * Math.exp(-this.airTime));
      this.quat.multiply(_q);
      this.airTime += dt;
      this.#checkFall();
      return;
    }

    // --- Inputs (steering is rate-limited for analog feel on digital inputs) ---
    const target = clamp(input.steer, -1, 1);
    const returning = Math.abs(target) < Math.abs(this.steer) || Math.sign(target) !== Math.sign(this.steer);
    const rate = returning ? 7.5 : 4.5;
    this.steer = moveToward(this.steer, target, rate * dt);
    this._steerIn = target;
    this.throttle = input.throttle;
    this.brake = input.brake;
    this.handbrake = input.handbrake;
    this.stunt = clamp(input.stunt || 0, -1, 1);

    // --- Ground query ---
    const hit = this.surfaces.sample(this.pos.x, this.pos.z, this.pos.y + PHYSICS.stepUp);
    let contact = false;
    if (hit) {
      const gap = this.pos.y - hit.y;
      _n.set(hit.nx, hit.ny, hit.nz);
      if (this.grounded) contact = gap <= PHYSICS.groundSnap && this.vel.dot(_n) < 3.2;
      else contact = gap <= 0.02;
      this.groundY = hit.y;
      this.groundGap = gap;
      this.surfaceNormal.copy(_n);
    } else {
      this.groundY = -1000;
      this.groundGap = 1000;
    }

    if (contact) {
      if (!this.grounded && !this.#land(hit)) return;
      this.#driveGrounded(dt, hit);
    } else {
      this.#fly(dt);
    }

    // --- Solid pieces (ramp sides / lips from behind) ---
    const blocker = this.surfaces.blocking(this.pos.x, this.pos.z, this.pos.y);
    if (blocker) {
      this.pos.x = this.prevPos.x;
      this.pos.z = this.prevPos.z;
      const impact = Math.hypot(this.vel.x, this.vel.z);
      this.vel.x *= -0.25; this.vel.z *= -0.25;
      if (this.onBump) this.onBump(impact);
    }

    // --- Guardrails (track pieces only): glance off, align with the rail ---
    const rail = this.surfaces.collide ? this.surfaces.collide(this.pos, this.vel, 0.98) : null;
    if (rail) {
      let dy = rail.yaw - this.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      if (Math.abs(dy) > Math.PI / 2) dy = Math.atan2(Math.sin(dy + Math.PI), Math.cos(dy + Math.PI));
      this.yaw += dy * Math.min(0.45, 0.06 + rail.impact * 0.025);
      this.angVel.y *= 0.5;
      if (rail.impact > 1.5 && this.onBump) this.onBump(rail.impact, 'rail');
    }

    this.#visuals(dt);
    this.#checkFall();
  }

  #land(hit) {
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    const align = _up.dot(_n);
    const impact = Math.max(0, -this.vel.dot(_n));
    const flips = countFlips(this.flipAngle);
    const airTime = this.airTime;
    const verdict = landingQuality(align, this.spec);
    this.landAssisting = false;

    if (verdict === 'wreck') {
      this.wrecked = true;
      this.drifting = false;
      this.pos.y = hit.y;
      this.vel.multiplyScalar(0.35);
      this.vel.y = Math.abs(this.vel.y) * 0.3 + 2;
      this.airTime = 0;
      if (this.onWreck) this.onWreck({ airTime, impact, align, flips, landing: true, rot: Math.abs(this.flipAngle) / (Math.PI * 2), dir: Math.sign(this.flipAngle) });
      return false;
    }

    // Re-derive heading from the landed orientation.
    this.getForward(_fwd);
    _fwd.addScaledVector(_n, -_fwd.dot(_n));
    if (_fwd.lengthSq() > 1e-4) this.yaw = Math.atan2(_fwd.x, _fwd.z);

    const quality = verdict;
    if (quality === 'sloppy') this.vel.multiplyScalar(0.72); // sloppy landing scrubs speed
    this.susVel -= Math.min(impact, 25) * 0.09;
    this.groundNormal.copy(_n);
    this.angVel.set(0, 0, 0);
    this.grounded = true;
    if (this.onLand && airTime > 0.15) this.onLand({ airTime, impact, align, flips, quality, dir: Math.sign(this.flipAngle) });
    this.airTime = 0;
    this.flipAngle = 0;
    return true;
  }

  #driveGrounded(dt, hit) {
    const s = this.spec;
    this.grounded = true;
    this.lastPiece = hit.piece;

    // Smooth the normal so piece transitions do not jolt the camera.
    this.groundNormal.lerp(_n, 1 - Math.exp(-16 * dt)).normalize();
    const gN = this.groundNormal;

    this.pos.y = hit.y;
    const vn = this.vel.dot(_n);
    if (vn < 0) this.vel.addScaledVector(_n, -vn);

    // Basis on the ground plane: forward (+Z), right (-X), left (+X).
    _fwd0.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    _fwd.copy(_fwd0).addScaledVector(gN, -_fwd0.dot(gN)).normalize();
    _right.crossVectors(_fwd, gN);

    let vF = this.vel.dot(_fwd);
    let vR = this.vel.dot(_right);
    const driftKey = this.handbrake || this.brake > 0;
    // Nitro: more engine force and a higher top speed while boosting (still on the same grip model).
    const boost = clamp(this.boost, 0, 1);
    const topSpeed = s.maxSpeed * (1 + (s.nitroSpeed || 0) * boost);
    const accelMul = 1 + (s.nitroAccel || 0) * boost;
    // Surface drag (gravel shoulder, sand). 0 on asphalt and on the legacy box/ramp pieces.
    this.surfaceDrag = hit.drag || 0;
    if (this.surfaceDrag > 0) vF -= vF * Math.min(1, this.surfaceDrag * dt);

    // --- Drift entry: brake/handbrake + steer at speed (no extra button needed) ---
    if (!this.drifting && driftKey && vF > s.driftMinSpeed && Math.abs(this._steerIn) > s.driftSteerMin) {
      this.drifting = true;
      this.driftTime = this.driftScore = this.driftMaxAngle = 0;
      this._driftLow = 0;
      this.yaw -= Math.sign(this._steerIn) * s.driftKick; // snappy initiation
      if (this.onDriftStart) this.onDriftStart();
    }

    let turn;
    if (this.drifting) {
      // Engine (reduced) — gas sustains the slide.
      if (this.throttle > 0 && vF >= 0) {
        const k = 1 - Math.pow(clamp(vF / topSpeed, 0, 1), 1.6);
        vF += s.accel * s.driftAccel * accelMul * Math.max(0, k) * this.throttle * dt;
      }
      // Brake/handbrake held = drift, not full braking: only a gentle scrub.
      if (driftKey) vF = moveToward(vF, 0, s.driftDecel * dt);
      vF = moveToward(vF, 0, (s.rollResistance + s.airDrag * vF * vF) * dt);

      // Lateral: low grip; part of the scrubbed lateral speed is fed forward (keeps drifts fast).
      const grip = driftKey ? s.driftHoldGrip : this.throttle > 0 ? s.driftPowerGrip : s.grip * 0.6;
      const vR0 = vR;
      vR *= Math.exp(-grip * dt);
      if (vF > 0) vF += Math.abs(vR0 - vR) * s.driftRecover;

      turn = this.steer * s.driftTurnRate;
    } else {
      // Engine / brake / reverse
      if (this.throttle > 0) {
        if (vF >= -0.5) {
          const k = 1 - Math.pow(clamp(vF / topSpeed, 0, 1), 1.6);
          vF += s.accel * accelMul * Math.max(0, k) * this.throttle * dt;
        } else {
          vF = moveToward(vF, 0, s.brake * dt);
        }
      }
      if (this.brake > 0) {
        if (vF > 0.4) vF = Math.max(0, vF - s.brake * this.brake * dt);
        else if (this.throttle === 0) vF = Math.max(-s.reverseSpeed, vF - s.accel * 0.55 * this.brake * dt);
      }
      // Resistance (+ engine braking when coasting, + handbrake)
      let resist = s.rollResistance + s.airDrag * vF * vF;
      if (this.throttle === 0 && this.brake === 0) resist += 2.2;
      if (this.handbrake) resist += s.handbrakeDecel;
      vF = moveToward(vF, 0, resist * dt);

      // Lateral grip
      const slipLoss = 1 - 0.35 * clamp(Math.abs(vR) / 14, 0, 1);
      const grip = this.handbrake ? s.driftGrip : s.grip * slipLoss;
      vR *= Math.exp(-grip * dt);

      // Steering (speed sensitive, inverted in reverse)
      const speedN = clamp(Math.abs(vF) / s.maxSpeed, 0, 1);
      const steerScale = 1 + (s.highSpeedSteer - 1) * speedN;
      const lowSpeed = clamp(Math.abs(vF) / 4.5, 0, 1);
      const boost = this.handbrake ? s.driftTurnBoost : 1;
      turn = this.steer * s.turnRate * steerScale * lowSpeed * Math.sign(vF || 1) * boost;
    }
    this.yaw -= turn * dt;
    this._turn = turn;

    // Recompose + slope gravity
    this.vel.copy(_fwd).multiplyScalar(vF).addScaledVector(_right, vR);
    const g = PHYSICS.gravity;
    _tmp.set(0, -g, 0).addScaledVector(gN, g * gN.y);
    // Hold position on gentle slopes when stopped and braking.
    if (!(Math.abs(vF) < 0.6 && (this.brake > 0 || this.handbrake) && gN.y > 0.9)) this.vel.addScaledVector(_tmp, dt);

    this.pos.addScaledVector(this.vel, dt);

    // --- Drift bookkeeping: anti-spin cap, scoring, exit ---
    const slip = Math.atan2(vR, Math.max(Math.abs(vF), 1));
    const slipAbs = Math.abs(slip);
    if (this.drifting) {
      const hx = Math.hypot(this.vel.x, this.vel.z);
      if (hx > 2) {
        const velYaw = Math.atan2(this.vel.x, this.vel.z);
        let d = velYaw - this.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) > s.driftMaxAngle) this.yaw = velYaw - Math.sign(d) * s.driftMaxAngle;
      }
      this.driftTime += dt;
      this.driftMaxAngle = Math.max(this.driftMaxAngle, slipAbs);
      this.driftScore += Math.abs(vF) * Math.min(slipAbs, 0.8) / 0.8 * dt * 12;
      this._driftLow = slipAbs < 0.1 ? this._driftLow + dt : 0;
      const settled = this.driftTime > 0.4 && this._driftLow > 0.25;
      const released = !driftKey && this.throttle === 0 && slipAbs < 0.2 && this.driftTime > 0.3;
      if (vF < s.driftMinSpeed * 0.55 || settled || released) this.#endDrift();
    }
    this.driftAngle = slip;

    // Tyre slide intensity (skid marks / smoke / screech).
    let skid = 0;
    if (this.drifting) skid = clamp(0.4 + slipAbs * 1.1, 0, 1);
    else {
      skid = clamp((Math.abs(vR) - 3) / 8, 0, 1);
      if (this.brake > 0 && vF > 7) skid = Math.max(skid, 0.55);
      if (this.handbrake && vF > 5) skid = Math.max(skid, 0.7);
      if (this.throttle > 0 && vF >= 0 && vF < 6) skid = Math.max(skid, 0.45 * (1 - vF / 6));
    }
    this.skid = skid;

    // Orientation follows heading + ground normal
    _left.crossVectors(gN, _fwd);
    _m.makeBasis(_left, gN, _fwd);
    _qT.setFromRotationMatrix(_m);
    this.quat.slerp(_qT, 1 - Math.exp(-20 * dt));

    // Telemetry
    this.forwardSpeed = vF;
    this.lateralSpeed = vR;
    this.speed = this.vel.length();
    const accelLong = (vF - this._prevVF) / dt;
    this._prevVF = vF;
    this.accelLong += (clamp(accelLong, -40, 40) - this.accelLong) * (1 - Math.exp(-6 * dt));
    this.bodyPitch += (clamp(-accelLong * 0.0035, -0.05, 0.05) - this.bodyPitch) * (1 - Math.exp(-8 * dt));
    const rollT = clamp(turn * vF * 0.0028 - vR * 0.004, -0.08, 0.08);
    this.bodyRoll += (rollT - this.bodyRoll) * (1 - Math.exp(-8 * dt));
  }

  #endDrift() {
    if (!this.drifting) return;
    this.drifting = false;
    if (this.onDriftEnd) this.onDriftEnd({ time: this.driftTime, score: this.driftScore, maxAngle: this.driftMaxAngle });
  }

  #fly(dt) {
    const s = this.spec;
    if (this.grounded) {
      // Take-off: start counting air; any drift ends here.
      this.grounded = false;
      this.angVel.set(0, 0, 0);
      this.airTime = 0;
      this.flipAngle = 0;
      this._flipsAnnounced = 0;
      this.landAssisting = false;
      this.#endDrift();
      // Stunt-ramp pop: only from pieces tagged as take-off ramps. Proportional to the vertical
      // speed the ramp geometry already produced (lip angle × speed), faded in with speed.
      this.launchPop = 0;
      const lp = this.lastPiece;
      if (lp && lp.role === 'takeoff' && this.vel.y > 0 && s.launchPop) {
        const sp = this.vel.length();
        const gate = clamp((sp - s.launchPopMinSpeed) / (s.launchPopFullSpeed - s.launchPopMinSpeed), 0, 1);
        const k = (lp.launchPop ?? s.launchPop) * gate * gate * (3 - 2 * gate);
        const add = Math.max(0, Math.min(this.vel.y * k, s.launchMaxVy - this.vel.y));
        this.vel.y += add;
        this.launchPop = add;
      }
    }
    this.skid = 0;
    this.airTime += dt;
    this.vel.y -= PHYSICS.gravity * dt;
    this.pos.addScaledVector(this.vel, dt);

    // Stunt rotation: ONLY the dedicated stunt input (+ = nose down / front flip).
    const stuntIn = this.stunt;
    this.angVel.x += stuntIn * s.airPitchAccel * dt;
    const damp = Math.exp(-s.airDamping * dt);
    this.angVel.x *= Math.abs(stuntIn) > 0.01 ? damp : Math.exp(-s.airReleaseDamping * dt);
    // Steady top rotation rate: release timing errors stay small and readable on touch.
    if (s.airMaxPitchRate) this.angVel.x = clamp(this.angVel.x, -s.airMaxPitchRate, s.airMaxPitchRate);
    // Steering = small yaw trim (rate target, never accumulates into a spin).
    const yawT = -this.steer * s.airSteerRate;
    this.angVel.y += (yawT - this.angVel.y) * (1 - Math.exp(-6 * dt));
    this.angVel.z *= damp;

    const w = this.angVel.length();
    if (w > 1e-5) {
      _axis.copy(this.angVel).divideScalar(w);
      _q.setFromAxisAngle(_axis, w * dt);
      this.quat.multiply(_q);
    }
    this.flipAngle += this.angVel.x * dt;
    const done = Math.floor(Math.abs(this.flipAngle) / (Math.PI * 2) + 0.1);
    if (done > this._flipsAnnounced) {
      this._flipsAnnounced = done;
      if (this.onAirRotation) this.onAirRotation({ flips: done, dir: Math.sign(this.flipAngle) });
    }

    // Landing window: just before touchdown, a rotation that is ALREADY nearly complete
    // (within landAssistAngle of the surface) is eased flat at a capped rate. Anything
    // further off — an under/over-rotated flip — gets no help and is judged as-is.
    this.landAssisting = false;
    if (Math.abs(stuntIn) < 0.01 && this.groundGap < 60 && this.groundGap > 0) {
      const vy = this.vel.y, g = PHYSICS.gravity;
      const tHit = (vy + Math.sqrt(vy * vy + 2 * g * this.groundGap)) / g;
      if (tHit < s.landAssistTime) {
        _up.set(0, 1, 0).applyQuaternion(this.quat);
        const n = this.surfaceNormal;
        const err = Math.acos(clamp(_up.dot(n), -1, 1));
        if (err < s.landAssistAngle && err > 1e-3) {
          this.getForward(_fwd);
          _fwd.addScaledVector(n, -_fwd.dot(n));
          if (_fwd.lengthSq() > 1e-4) {
            _fwd.normalize();
            _left.crossVectors(n, _fwd);
            _m.makeBasis(_left, n, _fwd);
            _qT.setFromRotationMatrix(_m);
            const ang = this.quat.angleTo(_qT);
            if (ang > 1e-4) this.quat.slerp(_qT, Math.min(1, (s.landAssistRate * dt) / ang));
            this.angVel.x *= Math.exp(-8 * dt);
            this.landAssisting = true;
          }
        }
      }
    }

    // Assist: with no stunt input, ease pitch/roll toward the flight path — rate-limited,
    // so small errors are tidied up but a badly timed flip still crashes.
    if (!this.landAssisting && Math.abs(stuntIn) < 0.01 && Math.abs(this.angVel.x) < 1.6) {
      this.getForward(_fwd);
      const hx = Math.hypot(this.vel.x, this.vel.z);
      let yaw = Math.atan2(_fwd.x, _fwd.z);
      _up.set(0, 1, 0).applyQuaternion(this.quat);
      if (_up.y < 0.2 && hx > 2) yaw = Math.atan2(this.vel.x, this.vel.z);
      const pitch = clamp(-Math.atan2(this.vel.y, Math.max(hx, 1)) * 0.6, -0.35, 0.4);
      _e.set(pitch, yaw, 0, 'YXZ');
      _qT.setFromEuler(_e);
      const ang = this.quat.angleTo(_qT);
      if (ang > 1e-4) {
        const t = Math.min(1 - Math.exp(-s.airAssist * dt), (s.airAssistMaxRate * dt) / ang);
        this.quat.slerp(_qT, t);
      }
    }

    this.getForward(_fwd);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    if (_up.y > 0.3) this.yaw = Math.atan2(_fwd.x, _fwd.z);

    this.speed = this.vel.length();
    this.forwardSpeed = this.vel.dot(_fwd);
    this.lateralSpeed = 0;
    this.driftAngle = 0;
    this._prevVF = this.forwardSpeed;
    this.accelLong *= damp;
    this.bodyPitch *= damp; this.bodyRoll *= damp;
  }

  #visuals(dt) {
    // Suspension spring (visual only)
    const k = 220, c = 16;
    this.susVel += (-k * this.susOffset - c * this.susVel) * dt;
    this.susOffset = clamp(this.susOffset + this.susVel * dt, -0.2, 0.14);

    this.wheelSpin += (this.forwardSpeed / 0.36) * dt;
    if (!this.grounded && this.throttle > 0) this.wheelSpin += 40 * dt;
    const speedN = clamp(Math.abs(this.forwardSpeed) / this.spec.maxSpeed, 0, 1);
    let ws = this.steer * 0.55 * (1 - 0.6 * speedN);
    // Counter-steer: front wheels point along the direction of travel while sliding.
    if (this.grounded && Math.abs(this.forwardSpeed) > 2) ws += clamp(this.driftAngle, -0.7, 0.7) * 0.85;
    this.wheelSteer = clamp(ws, -0.65, 0.65);

    // Simulated gearbox for engine audio.
    const sn = clamp(Math.abs(this.forwardSpeed) / this.spec.maxSpeed, 0, 1.2);
    let g = 1;
    while (g < GEAR_EDGES.length - 1 && sn > GEAR_EDGES[g]) g++;
    const lo = GEAR_EDGES[g - 1], hi = GEAR_EDGES[g];
    let rpmT = 0.18 + 0.82 * clamp((sn - lo) / (hi - lo), 0, 1);
    if (!this.grounded) rpmT = this.throttle > 0 ? 0.95 : 0.4;
    else if (sn < 0.02) rpmT = 0.12 + this.throttle * 0.5;
    this.gear = g;
    this.rpm += (rpmT - this.rpm) * (1 - Math.exp(-10 * dt));
  }

  #checkFall() {
    if (this.pos.y < PHYSICS.killY && !this._fellOut) {
      this._fellOut = true;
      if (this.onFall) this.onFall();
    }
  }
}
