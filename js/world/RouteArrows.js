/**
 * RouteArrows — glowing chevrons painted on the deck that show the intended
 * route. A light pulse travels along the route in the driving direction.
 * One merged geometry, one draw call, additive, distance-faded (no fog chunk).
 *
 * Route format: array of { points: [[x,z],...], y, color, spacing }.
 * Arcs are expressed as densely sampled points (see arcPoints()).
 */
import * as THREE from '../../vendor/three.module.min.js';

const vert = /* glsl */`
attribute float aPhase;
attribute vec3 aColor;
varying float vPhase;
varying vec3 vColor;
varying float vDepth;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vPhase = aPhase;
  vColor = aColor;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const frag = /* glsl */`
uniform float uTime;
uniform float uOpacity;
varying float vPhase;
varying vec3 vColor;
varying float vDepth;
void main() {
  float w = fract(vPhase / 7.0 - uTime * 0.55);
  float pulse = 0.38 + 0.62 * pow(1.0 - w, 4.0);
  float fade = 1.0 - smoothstep(55.0, 130.0, vDepth);
  gl_FragColor = vec4(vColor * pulse * uOpacity * fade, 1.0);
}`;

/** Sample an arc: centre (cx,cz), radius r, from angle a0 to a1 (radians, 0 = +x, π/2 = +z). */
export function arcPoints(cx, cz, r, a0, a1, step = 1) {
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) * r) / step));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return out;
}

/** Walk a polyline and return evenly spaced samples with heading. */
function samplePath(points, spacing, offset) {
  const out = [];
  let carry = offset;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i], [x1, z1] = points[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1e-6) continue;
    const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
    let d = carry;
    while (d <= len) {
      out.push({ x: x0 + dx * d, z: z0 + dz * d, dx, dz });
      d += spacing;
    }
    carry = d - len;
  }
  return out;
}

export function buildRouteArrows(routes) {
  const pos = [], col = [], phase = [];
  let phaseBase = 0;
  for (const route of routes) {
    const c = new THREE.Color(route.color);
    const spacing = route.spacing || 6;
    const samples = samplePath(route.points, spacing, spacing * 0.5);
    const hw = (route.width || 2.6) / 2, depth = route.depth || 1.25, th = 0.42;
    samples.forEach((s, k) => {
      // Chevron ">" pointing along (dx,dz): two slanted bars meeting at the tip.
      const fx = s.dx, fz = s.dz, rx = fz, rz = -fx; // right vector on the ground
      const tip = [s.x + fx * depth * 0.5, s.z + fz * depth * 0.5];
      const quad = (side) => {
        const ox = s.x - fx * depth * 0.5 + rx * hw * side, oz = s.z - fz * depth * 0.5 + rz * hw * side;
        // bar from outer point (o) to tip, thickness along route direction
        const a = [ox, oz], b = tip;
        const a2 = [ox - fx * th, oz - fz * th], b2 = [tip[0] - fx * th, tip[1] - fz * th];
        const y = route.y + 0.03;
        pos.push(a[0], y, a[1], b[0], y, b[1], b2[0], y, b2[1], a[0], y, a[1], b2[0], y, b2[1], a2[0], y, a2[1]);
        for (let v = 0; v < 6; v++) { col.push(c.r, c.g, c.b); phase.push(phaseBase + k); }
      };
      quad(1); quad(-1);
    });
    phaseBase += samples.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0.9 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'route-arrows';
  mesh.renderOrder = 1;
  return {
    mesh,
    update(t) { mat.uniforms.uTime.value = t; },
  };
}
