/**
 * TrackSurfaces — drivable pieces for spline-based race tracks.
 * They implement the same contract as BoxPiece/RampPiece in Surfaces.js
 * (toLocal → heightAt / normalAt, cx/cz/radius, bottom), plus optional:
 *   dragAt(L)          surface drag (1/s) — gravel shoulders, sand
 *   collide(pos, vel)  barrier response → {impact, yaw} | null
 * Pure math, no rendering — shared by the game and the headless tests.
 */

const CELL = 16;

/**
 * Road ribbon along a sampled centreline.
 * Lateral offset d is positive to the car's RIGHT (Vehicle convention: right = -X when facing +Z).
 * Height across the road: y = yc + d * tan(bank).
 */
export class RoadPiece {
  /**
   * @param {object} o
   * @param {{x:Float32Array,y:Float32Array,z:Float32Array,s:Float32Array,bank:Float32Array}} o.samples
   * @param {number} o.halfWidth asphalt half width (m)
   * @param {number} o.shoulder gravel shoulder width beyond the asphalt (m)
   * @param {number} o.barrier lateral offset of the guardrails (m)
   * @param {{left:number[][], right:number[][]}} o.barriers s-ranges with rails
   * @param {number[][]} o.gaps s-ranges with no road (jumps)
   */
  constructor(o) {
    this.type = 'road';
    const S = (this.samples = o.samples);
    this.n = S.x.length;
    this.halfWidth = o.halfWidth;
    this.shoulder = o.shoulder;
    this.edge = o.halfWidth + o.shoulder;
    this.barrier = o.barrier;
    this.apron = o.apron ?? 40;       // drivable sand either side of the road
    this.washDepth = o.washDepth ?? 7; // depth of the dry wash under jump gaps
    this.barriers = o.barriers || { left: [], right: [] };
    this.gaps = o.gaps || [];
    this.spawn = o.spawn || null;
    this.bottom = -Infinity; // acts as a height field: wash banks block like walls
    this.length = S.s[this.n - 1];

    // Per-segment unit tangent (xz), length, slope.
    const m = this.n - 1;
    this.tx = new Float32Array(m); this.tz = new Float32Array(m);
    this.len = new Float32Array(m); this.slope = new Float32Array(m);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < m; i++) {
      const dx = S.x[i + 1] - S.x[i], dz = S.z[i + 1] - S.z[i];
      const l = Math.hypot(dx, dz) || 1e-6;
      this.tx[i] = dx / l; this.tz[i] = dz / l; this.len[i] = l;
      this.slope[i] = (S.y[i + 1] - S.y[i]) / l;
    }
    for (let i = 0; i < this.n; i++) {
      minX = Math.min(minX, S.x[i]); maxX = Math.max(maxX, S.x[i]);
      minZ = Math.min(minZ, S.z[i]); maxZ = Math.max(maxZ, S.z[i]);
    }
    this.cx = (minX + maxX) / 2; this.cz = (minZ + maxZ) / 2;
    this.radius = Math.hypot(maxX - minX, maxZ - minZ) / 2 + this.apron + 20;

    // Spatial grid of segments.
    const M = this.apron + 12;
    this.gx0 = minX - M; this.gz0 = minZ - M;
    this.gw = Math.ceil((maxX - minX + 2 * M) / CELL) + 1;
    this.gh = Math.ceil((maxZ - minZ + 2 * M) / CELL) + 1;
    const cells = Array.from({ length: this.gw * this.gh }, () => []);
    const pad = this.apron + 2;
    for (let i = 0; i < m; i++) {
      const x0 = Math.min(S.x[i], S.x[i + 1]) - pad, x1 = Math.max(S.x[i], S.x[i + 1]) + pad;
      const z0 = Math.min(S.z[i], S.z[i + 1]) - pad, z1 = Math.max(S.z[i], S.z[i + 1]) + pad;
      for (let gz = this.#cz(z0); gz <= this.#cz(z1); gz++) {
        for (let gx = this.#cx(x0); gx <= this.#cx(x1); gx++) cells[gz * this.gw + gx].push(i);
      }
    }
    this.cells = cells.map((c) => Int32Array.from(c));
    this._L = { lx: 0, lz: 0, seg: -1, t: 0, y: 0 };
    this._Q = { lx: 0, lz: 0, seg: -1, t: 0, y: 0 };
  }

  #cx(x) { return Math.max(0, Math.min(this.gw - 1, Math.floor((x - this.gx0) / CELL))); }
  #cz(z) { return Math.max(0, Math.min(this.gh - 1, Math.floor((z - this.gz0) / CELL))); }

  /**
   * Nearest centreline point. Fills L: seg, t, lx (signed lateral, + = right),
   * lz (distance along the road), dist (unsigned), yc (centre height).
   */
  toLocal(x, z, L) {
    const S = this.samples;
    const list = this.cells[this.#cz(z) * this.gw + this.#cx(x)];
    let best = Infinity;
    L.seg = -1; L.wx = x; L.wz = z;
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const ax = x - S.x[i], az = z - S.z[i];
      let t = (ax * this.tx[i] + az * this.tz[i]) / this.len[i];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = S.x[i] + this.tx[i] * this.len[i] * t, pz = S.z[i] + this.tz[i] * this.len[i] * t;
      const ddx = x - px, ddz = z - pz;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < best) {
        best = d2;
        L.seg = i; L.t = t;
        // right = (-tz, tx)
        L.lx = ddx * -this.tz[i] + ddz * this.tx[i];
      }
    }
    if (L.seg >= 0) {
      const i = L.seg, t = L.t;
      L.lz = S.s[i] + (S.s[i + 1] - S.s[i]) * t;
      L.yc = S.y[i] + (S.y[i + 1] - S.y[i]) * t;
      L.bank = S.bank[i] + (S.bank[i + 1] - S.bank[i]) * t;
      L.dist = Math.sqrt(best);
    }
    return L;
  }

  inGap(s) {
    for (const g of this.gaps) if (s >= g[0] && s <= g[1]) return true;
    return false;
  }

  hasBarrier(side, s) {
    const list = side > 0 ? this.barriers.right : this.barriers.left;
    for (const r of list) if (s >= r[0] && s <= r[1]) return true;
    return false;
  }

  /** Smooth pseudo-random dune undulation (deterministic, cheap). */
  static dune(x, z) {
    return 0.35 * Math.sin(x * 0.11 + z * 0.037) * Math.sin(z * 0.093 - x * 0.021) + 0.18 * Math.sin(x * 0.27 + 1.3) * Math.sin(z * 0.23);
  }

  /** Lateral profile height at L (road, shoulder, sand apron, wash bed), or null beyond the apron. */
  heightAt(L) {
    if (L.seg < 0) return null;
    const a = Math.abs(L.lx);
    if (a > this.apron) return null;
    if (this.inGap(L.lz)) return L.yc - this.washDepth;
    const tb = Math.tan(L.bank);
    if (a <= this.edge) return L.yc + L.lx * tb;
    // Sand apron: continuous with the road edge, drops ~0.25 m into a gentle dune field.
    const side = L.lx < 0 ? -1 : 1;
    const u = Math.min(1, (a - this.edge) / 6);
    const k = u * u * (3 - 2 * u);
    return L.yc + side * this.edge * tb - 0.25 * k + k * (RoadPiece.dune(L.wx, L.wz) + (a - this.edge) * 0.02);
  }

  normalAt(L, out) {
    const a = Math.abs(L.lx);
    if (a <= this.edge && !this.inGap(L.lz)) {
      const i = L.seg;
      const tb = Math.tan(L.bank);
      // fwd = (tx, slope, tz); right = (-tz, tb, tx); n = right × fwd
      const fx = this.tx[i], fy = this.slope[i], fz = this.tz[i];
      const rx = -fz, ry = tb, rz = fx;
      const nx = ry * fz - rz * fy, ny = rz * fx - rx * fz, nz = rx * fy - ry * fx;
      const l = Math.hypot(nx, ny, nz) || 1;
      out.x = nx / l; out.y = ny / l; out.z = nz / l;
      return out;
    }
    // Off the asphalt: finite differences of the profile.
    const x = L.wx, z = L.wz, e = 0.6, Q = this._Q;
    const h = (qx, qz) => { this.toLocal(qx, qz, Q); const v = this.heightAt(Q); return v === null ? 0 : v; };
    const hx0 = h(x - e, z), hx1 = h(x + e, z), hz0 = h(x, z - e), hz1 = h(x, z + e);
    const nx = hx0 - hx1, ny = 2 * e, nz = hz0 - hz1;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l; out.y = ny / l; out.z = nz / l;
    this.toLocal(x, z, L); // restore L for the caller
    return out;
  }

  dragAt(L) {
    const a = Math.abs(L.lx);
    if (this.inGap(L.lz)) return 1.5;
    if (a <= this.halfWidth + 0.3) return 0;
    if (a <= this.edge) return 0.55; // gravel shoulder
    return 1.1; // loose sand
  }

  /** Centreline frame at distance s: position, heading yaw, tangent. */
  frameAt(s, out = {}) {
    const S = this.samples;
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (S.s[mid] <= s) lo = mid; else hi = mid; }
    const i = Math.min(lo, this.n - 2);
    const t = (s - S.s[i]) / (S.s[i + 1] - S.s[i] || 1);
    out.x = S.x[i] + (S.x[i + 1] - S.x[i]) * t;
    out.y = S.y[i] + (S.y[i + 1] - S.y[i]) * t;
    out.z = S.z[i] + (S.z[i + 1] - S.z[i]) * t;
    out.tx = this.tx[i]; out.tz = this.tz[i];
    out.yaw = Math.atan2(this.tx[i], this.tz[i]);
    out.bank = S.bank[i] + (S.bank[i + 1] - S.bank[i]) * t;
    out.seg = i;
    return out;
  }

  /**
   * Guardrail collision. Pushes the car back inside the rail and removes the
   * velocity component into the rail (small restitution + speed scrub), so the
   * car glances off instead of stopping dead.
   * @returns {{impact:number, yaw:number}|null}
   */
  collide(pos, vel, halfWidth = 1.0) {
    const L = this.toLocal(pos.x, pos.z, this._L);
    if (L.seg < 0) return null;
    const lim = this.barrier - halfWidth;
    const a = Math.abs(L.lx);
    if (a <= lim || a > this.barrier + 6) return null;
    const side = Math.sign(L.lx);
    if (!this.hasBarrier(side, L.lz)) return null;
    const railY = L.yc + side * this.barrier * Math.tan(L.bank);
    if (pos.y > railY + 1.15 || pos.y < railY - 2.5) return null; // flying over / below the rail
    const i = L.seg;
    const rx = -this.tz[i], rz = this.tx[i];
    const pen = a - lim;
    pos.x -= rx * side * pen;
    pos.z -= rz * side * pen;
    const vl = (vel.x * rx + vel.z * rz) * side; // speed into the rail
    let impact = 0;
    if (vl > 0) {
      impact = vl;
      vel.x -= rx * side * vl * 1.15;
      vel.z -= rz * side * vl * 1.15;
      const scrub = 1 - Math.min(0.3, vl * 0.018);
      vel.x *= scrub; vel.z *= scrub;
    }
    this._hit = this._hit || { impact: 0, yaw: 0, side: 0 };
    this._hit.impact = impact;
    this._hit.yaw = Math.atan2(this.tx[i], this.tz[i]);
    this._hit.side = side;
    return this._hit;
  }
}

/**
 * Height-field terrain (desert floor, canyon walls). Drivable but draggy (sand);
 * steep walls block the car via SurfaceSet.blocking().
 */
export class TerrainPiece {
  /**
   * @param {{x0:number, z0:number, cell:number, nx:number, nz:number, heights:Float32Array}} f
   */
  constructor(f) {
    this.type = 'terrain';
    Object.assign(this, f);
    this.bottom = -Infinity;
    this.cx = f.x0 + (f.nx - 1) * f.cell / 2;
    this.cz = f.z0 + (f.nz - 1) * f.cell / 2;
    this.radius = Math.hypot(f.nx, f.nz) * f.cell / 2 + 1;
    this.spawn = f.spawn || null;
  }

  toLocal(x, z, L) { L.lx = x; L.lz = z; return L; }

  h(ix, iz) {
    ix = ix < 0 ? 0 : ix >= this.nx ? this.nx - 1 : ix;
    iz = iz < 0 ? 0 : iz >= this.nz ? this.nz - 1 : iz;
    return this.heights[iz * this.nx + ix];
  }

  heightAt(L) {
    const fx = (L.lx - this.x0) / this.cell, fz = (L.lz - this.z0) / this.cell;
    if (fx < 0 || fz < 0 || fx > this.nx - 1 || fz > this.nz - 1) return null;
    const ix = Math.floor(fx), iz = Math.floor(fz), ux = fx - ix, uz = fz - iz;
    const a = this.h(ix, iz), b = this.h(ix + 1, iz), c = this.h(ix, iz + 1), d = this.h(ix + 1, iz + 1);
    return (a * (1 - ux) + b * ux) * (1 - uz) + (c * (1 - ux) + d * ux) * uz;
  }

  normalAt(L, out) {
    const e = this.cell * 0.5;
    const hl = this.heightAt({ lx: L.lx - e, lz: L.lz }) ?? 0, hr = this.heightAt({ lx: L.lx + e, lz: L.lz }) ?? 0;
    const hd = this.heightAt({ lx: L.lx, lz: L.lz - e }) ?? 0, hu = this.heightAt({ lx: L.lx, lz: L.lz + e }) ?? 0;
    let nx = hl - hr, ny = 2 * e, nz = hd - hu;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l; out.y = ny / l; out.z = nz / l;
    return out;
  }

  dragAt() { return 1.1; } // loose sand
}
