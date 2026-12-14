/**
 * RenderContext — WebGL renderer, responsive sizing, quality tiers and
 * adaptive resolution (keeps low/mid Android devices at a stable frame rate).
 */
import * as THREE from '../../vendor/three.module.min.js';
import { QUALITY } from '../config.js';

function detectTier(isMobile, gl) {
  if (!isMobile) { // 4 GB / 4-core laptops and Chromebooks start on Medium; the resolution scaler still adapts
    return (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4 ? 'medium' : 'high';
  }
  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
  } catch (e) { /* noop */ }
  const weakGpu = /Mali-(4|T6|T7|G3|G5[12])|Adreno \(TM\) (3|4|50[0-9]|51[0-9])|PowerVR|SGX/i.test(gpu);
  if (mem <= 3 || cores <= 4 || weakGpu) return 'low';
  return 'medium';
}

export class RenderContext {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{isMobile:boolean}} opts
   */
  constructor(canvas, { isMobile }) {
    this.isMobile = isMobile;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isMobile,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = false;

    this.autoTier = detectTier(isMobile, this.renderer.getContext());
    this.tierId = this.autoTier;
    this.tier = QUALITY[this.tierId];
    this.pixelRatio = 1;
    this.ceiling = Infinity;
    this.maxAnisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.2, 4000); // far: distant ridge rings at 2.3–3.1 km

    this.onTierChange = null;
    this._acc = 0; this._frames = 0; this._sum = 0; this._goodWindows = 0; this._cooldown = 0;

    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    window.addEventListener('orientationchange', () => setTimeout(this.resize, 120));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', this.resize);
  }

  /** @param {'auto'|'low'|'medium'|'high'} setting */
  setQuality(setting) {
    this.tierId = setting === 'auto' ? this.autoTier : setting;
    this.tier = QUALITY[this.tierId] || QUALITY.medium;
    this.ceiling = Infinity;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.tier.maxPR);
    this.resize();
    if (this.onTierChange) this.onTierChange(this.tier);
  }

  get maxPixelRatio() {
    return Math.min(window.devicePixelRatio || 1, this.tier.maxPR, this.ceiling);
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.pixelRatio = Math.max(this.tier.minPR, Math.min(this.pixelRatio, this.maxPixelRatio));
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Adaptive resolution. Called once per rendered frame while gameplay runs.
   * Lowers resolution when frames are slow; raises it slowly when at vsync.
   */
  adapt(frameDt) {
    this._acc += frameDt; this._sum += frameDt * 1000; this._frames++;
    if (this._cooldown > 0) this._cooldown -= frameDt;
    if (this._acc < 1.5) return;
    const avg = this._sum / this._frames;
    this._acc = 0; this._sum = 0; this._frames = 0;

    if (avg > QUALITY.targetFrameMs && this.pixelRatio > this.tier.minPR + 0.01) {
      this.ceiling = Math.max(this.tier.minPR, this.pixelRatio - 0.05);
      this.pixelRatio = Math.max(this.tier.minPR, this.pixelRatio - 0.15);
      this._goodWindows = 0;
      this._cooldown = 8;
      this.resize();
    } else if (avg < QUALITY.recoverFrameMs && this._cooldown <= 0 && this.pixelRatio < this.maxPixelRatio - 0.01) {
      if (++this._goodWindows >= 4) {
        this._goodWindows = 0;
        this.pixelRatio = Math.min(this.maxPixelRatio, this.pixelRatio + 0.1);
        this.resize();
      }
    } else {
      this._goodWindows = 0;
    }
  }

  render(scene) {
    this.renderer.render(scene, this.camera);
  }
}
