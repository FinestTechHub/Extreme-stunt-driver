/**
 * Sky — photographic daylight from a CC0 Poly Haven HDRI (Goegap, Greg Zaal).
 *
 *  - Backdrop: pre-tone-mapped sRGB equirect (2k on high, 1k otherwise) used as
 *    scene.background (three.js skips tone mapping for sRGB backgrounds, so it
 *    shows exactly as baked).
 *  - Lighting: a 512x256 log-encoded HDR is decoded to a half-float texture and
 *    pre-filtered once with PMREM -> scene.environment (diffuse + reflections on
 *    every PBR material). The sun disc is clamped out of it; the DirectionalLight
 *    is the sun, aligned with the HDRI's sun (meta.sunDir).
 * One-off cost at load; zero extra draw calls while racing.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { loadJSON, assetURL } from '../core/Assets.js';

function loadImage(path) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`image ${path} failed to load`));
    img.src = assetURL(path);
  });
}

async function decodeLogHDR(path, logMin, logRange) {
  const img = await loadImage(path);
  const w = img.naturalWidth, h = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const src = g.getImageData(0, 0, w, h).data;
  // Lookup table byte -> half float.
  const lut = new Uint16Array(256);
  for (let i = 0; i < 256; i++) lut[i] = THREE.DataUtils.toHalfFloat(Math.pow(2, logMin + (i / 255) * logRange));
  const data = new Uint16Array(w * h * 4);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w; // DataTexture row 0 is the bottom (v = 0)
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4, di = (row + x) * 4;
      data[di] = lut[src[si]]; data[di + 1] = lut[src[si + 1]]; data[di + 2] = lut[src[si + 2]]; data[di + 3] = one;
    }
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {{high?:boolean, base?:string}} o  base: path prefix to the game root (dev tools only)
 * @returns {Promise<{background:THREE.Texture, environment:THREE.Texture, meta:object, sunDir:THREE.Vector3, fogColor:THREE.Color, dispose():void}>}
 */
export async function loadSky(renderer, o = {}) {
  const b = o.base || '';
  const meta = await loadJSON(b + 'assets/env/env.json');
  const [bgImg, hdr] = await Promise.all([
    loadImage(b + (o.high ? 'assets/env/sky_2k.jpg' : 'assets/env/sky_1k.jpg')),
    decodeLogHDR(b + 'assets/env/env.png', meta.envLogMin, meta.envLogRange),
  ]);
  const background = new THREE.Texture(bgImg);
  background.mapping = THREE.EquirectangularReflectionMapping;
  background.colorSpace = THREE.SRGBColorSpace;
  background.flipY = true;
  background.generateMipmaps = false;
  background.minFilter = THREE.LinearFilter;
  background.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromEquirectangular(hdr);
  pmrem.dispose();
  hdr.dispose();

  const sunDir = new THREE.Vector3().fromArray(meta.sunDir).normalize();
  // Fog is blended after sRGB encoding in r160 -> pass the displayed sRGB value through untouched.
  const h = meta.horizonSRGB, z = meta.hazeSRGB;
  const fogColor = new THREE.Color().setRGB((h[0] + z[0]) / 2, (h[1] + z[1]) / 2, (h[2] + z[2]) / 2, THREE.LinearSRGBColorSpace);

  return {
    background, environment: rt.texture, meta, sunDir, fogColor,
    dispose() { background.dispose(); rt.dispose(); },
  };
}
