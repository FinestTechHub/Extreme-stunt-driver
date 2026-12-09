/**
 * TrackSpline — centripetal Catmull-Rom through 3D control points, resampled
 * at a fixed arc length, with banking derived from curvature.
 * Pure math (no three.js) so the physics tests can import it.
 */

function catmull(p0, p1, p2, p3, t, alpha = 0.5) {
  // Centripetal parameterisation (no cusps / self-intersections in tight turns).
  const d = (a, b) => Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1e-4, alpha);
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const A1 = ((t1 - u) * p0[k] + (u - t0) * p1[k]) / (t1 - t0);
    const A2 = ((t2 - u) * p1[k] + (u - t1) * p2[k]) / (t2 - t1);
    const A3 = ((t3 - u) * p2[k] + (u - t2) * p3[k]) / (t3 - t2);
    const B1 = ((t2 - u) * A1 + (u - t0) * A2) / (t2 - t0);
    const B2 = ((t3 - u) * A2 + (u - t1) * A3) / (t3 - t1);
    out[k] = ((t2 - u) * B1 + (u - t1) * B2) / (t2 - t1);
  }
  return out;
}

/**
 * @param {number[][]} pts control points [x, y, z]
 * @param {object} o
 * @param {boolean} [o.closed=false] closed circuit: the path wraps back to pts[0]
 * @param {number} [o.step=2] resample spacing (m)
 * @param {number} [o.bankScale=5] bank (rad) per unit curvature (1/m)
 * @param {number} [o.maxBank=0.12] rad
 * @param {(s:number)=>number} [o.bankMul] optional per-distance multiplier (0 = flat, e.g. on ramps)
 */
export function sampleTrack(pts, o = {}) {
  const step = o.step ?? 2;
  const closed = !!o.closed;
  // Dense polyline first. Open paths extrapolate the end handles; closed paths wrap them.
  const dense = [];
  const P = closed
    ? [pts[pts.length - 1], ...pts, pts[0], pts[1]]
    : [pts[0].map((v, k) => 2 * v - pts[1][k]), ...pts, pts[pts.length - 1].map((v, k) => 2 * v - pts[pts.length - 2][k])];
  for (let i = 1; i < P.length - 2; i++) {
    for (let j = 0; j < 40; j++) dense.push(catmull(P[i - 1], P[i], P[i + 1], P[i + 2], j / 40));
  }
  dense.push((closed ? pts[0] : pts[pts.length - 1]).slice());
  // Arc length (horizontal) of the dense polyline.
  const acc = [0];
  for (let i = 1; i < dense.length; i++) {
    acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][2] - dense[i - 1][2]));
  }
  const total = acc[acc.length - 1];
  const n = Math.floor(total / step) + 1;
  const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n), s = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = i * step;
    while (j < acc.length - 2 && acc[j + 1] < target) j++;
    const t = (target - acc[j]) / (acc[j + 1] - acc[j] || 1);
    x[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t;
    y[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t;
    z[i] = dense[j][2] + (dense[j + 1][2] - dense[j][2]) * t;
    s[i] = target;
  }
  // Curvature → bank (outside of the turn raised). Smoothed. On closed loops the
  // neighbour windows wrap past the seam so banking stays continuous at the join.
  const bankRaw = new Float32Array(n);
  const k = 6; // samples each side for the heading difference
  const curv = new Float32Array(n);
  const wrapIdx = (i) => (closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i)));
  for (let i = 0; i < n; i++) {
    const a = wrapIdx(i - k), b = wrapIdx(i + k);
    const a2 = wrapIdx(a + 1), b2 = wrapIdx(b - 1);
    const h0 = Math.atan2(x[a2] - x[a], z[a2] - z[a]);
    const h1 = Math.atan2(x[b] - x[b2], z[b] - z[b2]);
    let dh = h1 - h0;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    const ds = closed ? ((b > a ? s[b] - s[a] : s[b] + total - s[a]) || 1) : Math.max(1, s[b] - s[a]);
    const c = dh / Math.max(1, ds); // + = turning left (yaw increasing → toward +x… see sign below)
    curv[i] = c;
    const mul = o.bankMul ? o.bankMul(s[i]) : 1;
    // Heading yaw = atan2(x, z): increasing yaw turns toward +x, which is the car's LEFT
    // (right = -X when facing +Z). A left turn must raise the right side → bank > 0.
    bankRaw[i] = Math.max(-(o.maxBank ?? 0.12), Math.min(o.maxBank ?? 0.12, c * (o.bankScale ?? 5))) * mul;
  }
  const bank = new Float32Array(n);
  const r = 8;
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let q = -r; q <= r; q++) { sum += bankRaw[wrapIdx(i + q)]; cnt++; }
    bank[i] = sum / cnt;
  }
  return { x, y, z, s, bank, curv, length: total, closed };
}
