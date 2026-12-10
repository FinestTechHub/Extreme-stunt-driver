/**
 * Atmosphere — V1 realism layer (2 extra draw calls total).
 *
 *  - Sun glare: an additive radial-gradient billboard parked along the HDRI sun direction,
 *    repositioned to the camera every frame. It fakes the HDR bloom / lens glare the real
 *    sky image carries but the raw backdrop render loses (no post-processing available).
 *  - Distance dust: soft billboards hovering over the far desert around the mesas, tinted
 *    like the horizon haze. They break up the flat silhouette line and add depth parallax.
 *    All puffs are merged into ONE geometry that billboards in the vertex shader, so the
 *    whole layer costs a single draw call.
 *
 * Both layers fade in with distance (never near the player) and scale down on lower tiers.
 */
import * as THREE from '../../vendor/three.module.min.js';

/** Radial-gradient canvas texture: white core -> tinted edge -> transparent rim. */
function radialTex(stops) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  for (const [t, c] of stops) gr.addColorStop(t, c);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Mesa spots from buildMesas() — dust hangs over the same far landmarks. */
const MESA_SPOTS = [
  [-380, -260], [-520, 420], [-260, 900], [260, 1120], [980, 1060],
  [1260, 520], [1180, -120], [420, -420], [-700, 120], [880, -380], [60, 560], [400, 160],
];

/**
 * @param {object} sky  loadSky() result (sunDir, fogColor); may be null for the fallback sky.
 * @param {number} groundAt  fn(x,z) -> desert height (farH) so puffs sit ON the sand.
 */
export function buildAtmosphere(sky, groundAt) {
  const sunDir = sky ? sky.sunDir.clone().normalize() : new THREE.Vector3(-0.47, 0.47, -0.74).normalize();

  // ---- sun glare (additive sprite) ----
  const glareTex = radialTex([
    [0, 'rgba(255,240,205,0.95)'], [0.18, 'rgba(255,196,120,0.55)'],
    [0.45, 'rgba(255,214,150,0.16)'], [1, 'rgba(255,200,130,0)'],
  ]);
  const glare = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glareTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    toneMapped: false, fog: false, opacity: 0.85,
  }));
  glare.scale.set(300, 300, 1);
  glare.renderOrder = 30;

  // ---- far dust (one merged billboard mesh) ----
  const n = MESA_SPOTS.length;
  const center = [], corner = [], scaleA = [], alphaA = [], pos = [], idx = [];
  for (let i = 0; i < n; i++) {
    const [x, z] = MESA_SPOTS[i];
    const y = groundAt(x, z) + 26 + (i % 3) * 12;
    const sc = 120 + ((i * 37) % 5) * 22;
    const a = 0.3 + ((i * 13) % 4) * 0.06;
    const b = i * 4;
    for (const [cx, cy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      pos.push(x, y, z); center.push(x, y, z); corner.push(cx, cy); scaleA.push(sc); alphaA.push(a);
    }
    idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('center', new THREE.Float32BufferAttribute(center, 3));
  geo.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 2));
  geo.setAttribute('aScale', new THREE.Float32BufferAttribute(scaleA, 1));
  geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphaA, 1));
  geo.setIndex(idx);
  const hazeMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: sky ? sky.fogColor.clone().lerp(new THREE.Color(1, 0.93, 0.8), 0.35) : new THREE.Color(0.86, 0.8, 0.7) },
      uFade: { value: new THREE.Vector2(320, 700) },   // fade-in range (m)
      uGain: { value: 1 },
    },
    vertexShader: `
      attribute vec3 center;
      attribute vec2 corner;
      attribute float aScale;
      attribute float aAlpha;
      uniform vec2 uFade;
      uniform float uGain;
      varying vec2 vCorner;
      varying float vAlpha;
      void main() {
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = center + (right * corner.x + up * corner.y) * aScale;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        float d = -mv.z;
        vAlpha = aAlpha * uGain * smoothstep(uFade.x, uFade.y, d);
        vCorner = corner;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vCorner;
      varying float vAlpha;
      void main() {
        float r = length(vCorner);
        float a = vAlpha * smoothstep(1.0, 0.15, r);
        gl_FragColor = vec4(uColor, a);
      }`,
    transparent: true, depthWrite: false, depthTest: true, fog: false,
  });
  const haze = new THREE.Mesh(geo, hazeMat);
  haze.frustumCulled = false;
  haze.renderOrder = 29;

  // ---- airborne dust: a box of motes that wraps around the camera (one draw call) ----
  const dust = new Float32Array(260 * 3);
  for (let i = 0; i < dust.length; i++) dust[i] = (Math.abs(Math.sin(i * 91.7) * 43758.5453) % 1) * 60;
  const motes = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(dust, 3)), new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 } },
    vertexShader: `
      uniform float uT;
      varying float vA;
      void main() {
        vec3 p = mod(position + vec3(uT * 0.7, 0.0, uT * 0.25) - cameraPosition + 30.0, 60.0) - 30.0 + cameraPosition;
        p.y = cameraPosition.y - 3.0 + position.y * 0.14;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(55.0 / -mv.z, 1.0, 3.5);
        vA = smoothstep(2.0, 7.0, -mv.z) * (1.0 - smoothstep(18.0, 30.0, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vA;
      void main() { gl_FragColor = vec4(1.0, 0.76, 0.45, vA * 0.5 * (1.0 - smoothstep(0.2, 0.5, length(gl_PointCoord - 0.5)))); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  motes.frustumCulled = false;

  const group = new THREE.Group();
  group.add(haze, glare, motes);
  group.name = 'Atmosphere';

  /** Per-frame: keep the glare parked in the sun direction from the camera. */
  const update = (cameraPos) => {
    motes.material.uniforms.uT.value = (performance.now() / 1000) % 600;
    glare.position.set(
      cameraPos.x + sunDir.x * 900,
      cameraPos.y + sunDir.y * 900,
      cameraPos.z + sunDir.z * 900,
    );
    if (glare.position.y < cameraPos.y + 60) glare.position.y = cameraPos.y + 60; // keep it above the horizon wash
  };

  /** Quality tier: low hides the layer, medium halves it, high gets everything. */
  const setTier = (tier) => {
    const v = tier === 'high' ? 1 : tier === 'medium' ? 0.55 : 0;
    haze.visible = glare.visible = motes.visible = v > 0;
    hazeMat.uniforms.uGain.value = v;
    glare.material.opacity = 0.85 * v;
  };

  return { group, update, setTier };
}
