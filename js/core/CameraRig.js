/**
 * CameraRig — third-person chase camera + menu orbit.
 *
 * Chase behaviour (Phase 1):
 *  - Raised, ~15° downward view: the roof, hood and the road ahead are visible.
 *  - Heading-follow on the ground; swings partly toward the direction of travel
 *    during drifts so the slide angle reads clearly; flight direction in the air
 *    (the camera never spins with flips).
 *  - Subtle dynamics: pulls back under acceleration, pushes in under braking,
 *    lifts and widens in the air, and a damped "dip" spring on landings.
 *  - Shake is reserved for big impacts/wrecks and is small.
 *  - Clearance & occlusion: the camera never sinks into a surface and rises when
 *    track geometry would hide the car; if the car falls into the void the
 *    camera holds near deck level and looks down at it.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { CAMERA } from '../config.js';

const _desired = new THREE.Vector3();
const _look = new THREE.Vector3();
const _dir = new THREE.Vector3();

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function lerpAngle(a, b, t) { return a + wrap(b - a) * t; }

export class CameraRig {
  mode = 'orbit';
  /** SurfaceSet used for clearance/occlusion (set by the game). */
  surfaces = null;
  #yaw = 0;
  #orbit = 0.6;
  #trauma = 0;
  #time = 0;
  #lookPos = new THREE.Vector3();
  #fov = CAMERA.fovBase;
  #pull = 0;
  #airK = 0;
  #dip = 0;
  #dipVel = 0;
  #occl = 0;
  #lastGroundY = 0;
  #punch = 0;
  /** 0..1 nitro intensity (set by the game): wider FOV + slight pull-back. */
  nitroK = 0;

  /** @param {THREE.PerspectiveCamera} camera */
  constructor(camera) {
    this.camera = camera;
  }

  /** Trauma shake (0..1) — use for big impacts only. */
  shake(amount) { this.#trauma = Math.min(1, this.#trauma + amount); }

  /** Landing: damped vertical dip proportional to impact speed (m/s). */
  land(impact) {
    this.#dipVel -= Math.min(impact * CAMERA.landDip, CAMERA.landDipMax);
  }

  /** Short camera impulse for big moments (clean landing, nitro ignition): FOV pump + push, decays fast. */
  punch(amount) { this.#punch = Math.min(1.5, this.#punch + amount); }

  /** Jump the camera behind the car instantly (respawn). */
  snap(pos, yaw) {
    this.#yaw = yaw;
    this.#pull = this.#airK = this.#dip = this.#dipVel = this.#occl = this.#trauma = this.#punch = 0;
    this.#lastGroundY = pos.y;
    _dir.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.camera.position.copy(pos).addScaledVector(_dir, -CAMERA.distance);
    this.camera.position.y += CAMERA.height;
    this.#lookPos.copy(pos).addScaledVector(_dir, CAMERA.lookAhead);
    this.#lookPos.y += CAMERA.lookHeight;
    this.camera.lookAt(this.#lookPos);
  }

  /**
   * @param {number} dt frame delta
   * @param {THREE.Vector3} carPos interpolated car position
   * @param {import('../vehicle/Vehicle.js').Vehicle} v
   */
  update(dt, carPos, v) {
    this.#time += dt;
    const cam = this.camera;

    if (this.mode === 'orbit') {
      this.#orbit += dt * 0.16;
      const r = 8.6;
      _desired.set(carPos.x + Math.sin(this.#orbit) * r, carPos.y + 2.9, carPos.z + Math.cos(this.#orbit) * r);
      cam.position.lerp(_desired, 1 - Math.exp(-3 * dt));
      _look.set(carPos.x, carPos.y + 0.7, carPos.z);
      this.#lookPos.lerp(_look, 1 - Math.exp(-6 * dt));
      this.#yaw = v.yaw;
      this.#setFov(54, dt);
      cam.lookAt(this.#lookPos);
      return;
    }

    const hasGround = v.groundY > -500;
    if (v.grounded) this.#lastGroundY = carPos.y;
    const falling = !v.grounded && (!hasGround || carPos.y < this.#lastGroundY - 6);

    // --- Yaw: heading, swung toward travel direction while sliding; flight path in the air.
    let targetYaw = v.yaw;
    const hx = Math.hypot(v.vel.x, v.vel.z);
    if (!v.grounded) {
      if (hx > 3) targetYaw = Math.atan2(v.vel.x, v.vel.z);
    } else if (v.forwardSpeed > 3 && hx > 3) {
      const velYaw = Math.atan2(v.vel.x, v.vel.z);
      targetYaw = v.yaw + wrap(velYaw - v.yaw) * CAMERA.driftYawFollow;
    }
    this.#yaw = lerpAngle(this.#yaw, targetYaw, 1 - Math.exp(-CAMERA.yawLerp * dt));

    // --- Smoothed dynamics
    this.#airK += ((v.grounded ? 0 : 1) - this.#airK) * (1 - Math.exp(-(v.grounded ? 5 : 2.5) * dt));
    const pullT = v.grounded ? clamp(v.accelLong * CAMERA.accelPull, -0.55, CAMERA.accelPullMax) : 0;
    this.#pull += (pullT - this.#pull) * (1 - Math.exp(-3 * dt));
    // Landing dip spring (critically-damped-ish)
    this.#dipVel += (-60 * this.#dip - 11 * this.#dipVel) * dt;
    this.#dip = clamp(this.#dip + this.#dipVel * dt, -0.7, 0.4);

    const speedN = Math.min(1, v.speed / v.spec.maxSpeed);
    this.#punch *= Math.exp(-7 * dt);
    const dist = CAMERA.distance + Math.min(v.speed, v.spec.maxSpeed) * CAMERA.distanceSpeedGain + this.#pull + CAMERA.airDistance * this.#airK
      + this.nitroK * CAMERA.nitroDistance - this.#punch * 0.35;
    _dir.set(Math.sin(this.#yaw), 0, Math.cos(this.#yaw));
    _desired.copy(carPos).addScaledVector(_dir, -dist);

    let targetY = carPos.y + CAMERA.height + CAMERA.airLift * this.#airK + this.#dip + this.#occl;
    if (falling) targetY = Math.max(targetY, this.#lastGroundY + CAMERA.height);

    const kPos = 1 - Math.exp(-CAMERA.posLerp * dt);
    cam.position.x += (_desired.x - cam.position.x) * kPos;
    cam.position.z += (_desired.z - cam.position.z) * kPos;
    cam.position.y += (targetY - cam.position.y) * (1 - Math.exp(-CAMERA.heightLerp * dt));

    // --- Clearance: never inside/under a surface near the camera.
    if (this.surfaces) {
      const h = this.surfaces.sample(cam.position.x, cam.position.z, cam.position.y + 6);
      if (h && cam.position.y < h.y + CAMERA.clearance) cam.position.y = h.y + CAMERA.clearance;
    }
    if (!falling) cam.position.y = Math.max(cam.position.y, carPos.y + 0.8);

    // --- Occlusion: raise when track geometry sits between the camera and the car.
    let need = 0;
    if (this.surfaces && !falling) {
      const ty = carPos.y + 0.9;
      for (const t of [0.3, 0.55, 0.8]) {
        const x = cam.position.x + (carPos.x - cam.position.x) * t;
        const z = cam.position.z + (carPos.z - cam.position.z) * t;
        const ly = cam.position.y + (ty - cam.position.y) * t;
        const h = this.surfaces.sample(x, z, ly + 8);
        if (h && h.y + 0.35 > ly) need = Math.max(need, (h.y + 0.35 - ly) / (1 - t));
      }
    }
    this.#occl += (Math.min(need, 6) - this.#occl) * (1 - Math.exp(-(need > this.#occl ? 8 : 1.5) * dt));

    // --- Look target
    if (falling) {
      _look.copy(carPos);
    } else {
      _look.copy(carPos).addScaledVector(_dir, CAMERA.lookAhead * (1 - 0.35 * this.#airK));
      _look.y += CAMERA.lookHeight + this.#dip * 0.45 - 0.5 * this.#airK;
    }
    this.#lookPos.lerp(_look, 1 - Math.exp(-12 * dt));

    const fovKick = v.grounded ? clamp(v.accelLong * 0.08, 0, 2.5) : 0;
    this.#setFov(CAMERA.fovBase + (CAMERA.fovMax - CAMERA.fovBase) * Math.pow(speedN, 1.4) + fovKick + this.nitroK * CAMERA.nitroFov + this.#punch * 3, dt);

    cam.lookAt(this.#lookPos);

    // Shake (small; big impacts only)
    if (this.#trauma > 0.001) {
      const t = this.#time * 30, s = this.#trauma * this.#trauma * CAMERA.shakeAmp;
      cam.position.x += Math.sin(t * 1.3) * s;
      cam.position.y += Math.sin(t * 1.9 + 1.7) * s;
      cam.rotation.z += Math.sin(t * 1.1 + 3.1) * s * 0.1;
      this.#trauma = Math.max(0, this.#trauma - CAMERA.shakeDecay * dt);
    }
  }

  #setFov(target, dt) {
    this.#fov += (target - this.#fov) * (1 - Math.exp(-CAMERA.fovLerp * dt));
    if (Math.abs(this.camera.fov - this.#fov) > 0.01) {
      this.camera.fov = this.#fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
