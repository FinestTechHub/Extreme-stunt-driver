/**
 * SurfaceSet — analytic drivable surfaces used by the arcade vehicle.
 *
 * Instead of a general physics engine, every drivable piece answers two cheap
 * questions: "what is the height/normal here?" and "is this point inside you?".
 * Phase 1/2 track segments (curves, loops, banking) plug in as new piece types
 * implementing the same sample()/inside() contract.
 */
import { PHYSICS } from '../config.js';

class Piece {
  constructor(type, opts) {
    this.type = type;
    this.x = opts.x; this.z = opts.z;
    this.yaw = opts.yaw || 0;
    this.width = opts.width;
    this.length = opts.length;
    this.thickness = opts.thickness ?? 2;
    this.spawn = opts.spawn || null;
    this.cos = Math.cos(this.yaw);
    this.sin = Math.sin(this.yaw);
    // Conservative bounding circle for fast rejection.
    this.radius = Math.hypot(this.width, this.length) * 0.5 + 0.5;
    this.cx = this.x; this.cz = this.z;
  }
  /** World → local (lx across, lz along). */
  toLocal(x, z, out) {
    const dx = x - this.x, dz = z - this.z;
    out.lx = dx * this.cos - dz * this.sin;
    out.lz = dx * this.sin + dz * this.cos;
    return out;
  }
  /** Local (lx, lz) → world. */
  toWorld(lx, lz) {
    return {
      x: this.x + lx * this.cos + lz * this.sin,
      z: this.z - lx * this.sin + lz * this.cos,
    };
  }
}

export class BoxPiece extends Piece {
  constructor(o) {
    super('box', o);
    this.top = o.top;
    this.bottom = o.top - this.thickness;
  }
  heightAt(L) {
    if (Math.abs(L.lx) > this.width / 2 || Math.abs(L.lz) > this.length / 2) return null;
    return this.top;
  }
  normalAt(L, out) { out.x = 0; out.y = 1; out.z = 0; return out; }
}

/**
 * Ramp rising along local +z from (x,z). Profile y = base + height * t^power,
 * which gives a smooth entry and a steeper launch lip.
 */
export class RampPiece extends Piece {
  constructor(o) {
    super('ramp', o);
    this.base = o.base;
    this.height = o.height;
    this.power = o.power ?? 1.7;
    this.bottom = o.base - 0.05;
    const mid = this.toWorld(0, this.length / 2);
    this.cx = mid.x; this.cz = mid.z;
  }
  heightAt(L) {
    if (Math.abs(L.lx) > this.width / 2 || L.lz < 0 || L.lz > this.length) return null;
    const t = L.lz / this.length;
    return this.base + this.height * Math.pow(t, this.power);
  }
  normalAt(L, out) {
    const t = Math.max(1e-4, Math.min(1, L.lz / this.length));
    const slope = (this.height * this.power * Math.pow(t, this.power - 1)) / this.length;
    const inv = 1 / Math.hypot(1, slope);
    out.x = -slope * this.sin * inv;
    out.y = inv;
    out.z = -slope * this.cos * inv;
    return out;
  }
  /** Launch angle at the lip (radians) — handy for level design. */
  get lipAngle() { return Math.atan((this.height * this.power) / this.length); }
}

const L = { lx: 0, lz: 0 };
const N = { x: 0, y: 1, z: 0 };

export class SurfaceSet {
  pieces = [];
  colliders = [];
  /** Reused result object — copy fields if you need to keep them. */
  hit = { y: 0, nx: 0, ny: 1, nz: 0, piece: null, drag: 0 };

  addBox(o) { const p = new BoxPiece(o); this.pieces.push(p); return p; }
  addRamp(o) { const p = new RampPiece(o); this.pieces.push(p); return p; }
  /** Add any piece implementing the surface contract (e.g. RoadPiece, TerrainPiece). */
  add(piece) { this.pieces.push(piece); if (piece.collide) this.colliders.push(piece); return piece; }

  /**
   * Barrier collision against pieces that provide collide() (road guardrails).
   * Mutates pos/vel. @returns {{impact:number, yaw:number}|null}
   */
  collide(pos, vel, halfWidth = 1.0) {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i].collide(pos, vel, halfWidth);
      if (c) return c;
    }
    return null;
  }

  /**
   * Highest surface at (x,z) whose height is <= maxY.
   * @returns {object|null} this.hit or null
   */
  sample(x, z, maxY) {
    let best = -Infinity, bestPiece = null;
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i];
      const dx = x - p.cx, dz = z - p.cz;
      if (dx * dx + dz * dz > p.radius * p.radius) continue;
      p.toLocal(x, z, L);
      const h = p.heightAt(L);
      if (h === null || h > maxY || h <= best) continue;
      best = h; bestPiece = p;
    }
    if (!bestPiece) return null;
    bestPiece.toLocal(x, z, L);
    bestPiece.normalAt(L, N);
    const r = this.hit;
    r.y = best; r.nx = N.x; r.ny = N.y; r.nz = N.z; r.piece = bestPiece;
    r.drag = bestPiece.dragAt ? bestPiece.dragAt(L) : 0;
    return r;
  }

  /**
   * Solid piece the point is buried inside (top more than stepUp above y,
   * and y above the piece bottom) — used to stop the car driving through
   * ramp sides / lips from behind.
   */
  blocking(x, z, y) {
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i];
      const dx = x - p.cx, dz = z - p.cz;
      if (dx * dx + dz * dz > p.radius * p.radius) continue;
      p.toLocal(x, z, L);
      const h = p.heightAt(L);
      if (h === null) continue;
      if (h > y + PHYSICS.stepUp && y > p.bottom) return p;
    }
    return null;
  }
}
