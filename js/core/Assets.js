/**
 * Assets — tiny loader for the game's static files (car meshes, textures).
 * Paths are relative to index.html. When the single-file preview build inlines
 * assets, they are looked up in window.__ESD_ASSETS (path → data URI) first,
 * so the same code runs offline in a sandboxed viewer.
 */
import * as THREE from '../../vendor/three.module.min.js';

const inline = () => (typeof window !== 'undefined' && window.__ESD_ASSETS) || null;

export function assetURL(path) {
  const map = inline();
  return (map && map[path]) || path;
}

export async function loadJSON(path) {
  const r = await fetch(assetURL(path));
  if (!r.ok) throw new Error(`asset ${path}: HTTP ${r.status}`);
  return r.json();
}

export async function loadBinary(path) {
  const r = await fetch(assetURL(path));
  if (!r.ok) throw new Error(`asset ${path}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

/**
 * @param {string} path
 * @param {{srgb?:boolean, repeat?:boolean, aniso?:number, flipY?:boolean, maxSize?:number}} o
 *   maxSize: downscale larger images before upload (low-tier GPU memory).
 */
export function loadTexture(path, o = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      let src = img;
      if (o.maxSize && Math.max(img.naturalWidth, img.naturalHeight) > o.maxSize) {
        const k = o.maxSize / Math.max(img.naturalWidth, img.naturalHeight);
        src = document.createElement('canvas');
        src.width = Math.round(img.naturalWidth * k); src.height = Math.round(img.naturalHeight * k);
        const g = src.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, src.width, src.height);
      }
      const t = new THREE.Texture(src);
      t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (o.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = o.aniso || 1;
      t.flipY = o.flipY ?? false;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.needsUpdate = true;
      resolve(t);
    };
    img.onerror = () => reject(new Error(`texture ${path} failed to load`));
    img.src = assetURL(path);
  });
}
