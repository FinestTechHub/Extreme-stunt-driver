/**
 * Environment — sunset sky dome, lighting, fog, cloud sea, distant floating
 * islands and a PMREM reflection map for glossy car paint. Fully procedural.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { cloudTexture, glowTexture, rockGeometry, rng, mergeGeometries } from '../core/gfx.js';

const SUN_DIR = new THREE.Vector3(0.28, 0.13, 1).normalize();
const FOG_COLOR = 0xe07a6c;

const skyVert = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const skyFrag = /* glsl */`
uniform vec3 uSun;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
  col = mix(col, uZenith, smoothstep(0.18, 0.75, h));
  col = mix(col, uBelow, smoothstep(0.0, -0.25, h));
  float s = max(dot(d, uSun), 0.0);
  col += vec3(1.0, 0.62, 0.32) * pow(s, 6.0) * 0.55;    // wide glow
  col += vec3(1.0, 0.85, 0.6) * pow(s, 64.0) * 0.9;     // halo
  col += vec3(1.0, 0.95, 0.85) * smoothstep(0.9975, 0.9988, s) * 2.2; // disc
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    vertexShader: skyVert,
    fragmentShader: skyFrag,
    uniforms: {
      uSun: { value: SUN_DIR.clone() },
      uZenith: { value: new THREE.Color(0x140c3a) },
      uMid: { value: new THREE.Color(0x5b2a7e) },
      uHorizon: { value: new THREE.Color(0xff8a5c) },
      uBelow: { value: new THREE.Color(0x3a1d46) },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export class Environment {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGLRenderer} renderer
   */
  constructor(scene, renderer) {
    this.scene = scene;
    scene.background = new THREE.Color(FOG_COLOR);
    scene.fog = new THREE.Fog(FOG_COLOR, 90, 640);

    this.sky = makeSky();
    scene.add(this.sky);

    // Reflection map for car paint: render the sky once into PMREM.
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      envScene.add(makeSky());
      this.envMap = pmrem.fromScene(envScene, 0, 1, 2000).texture;
      scene.environment = this.envMap;
      pmrem.dispose();
    } catch (e) {
      console.warn('[ESD] PMREM failed, continuing without reflections', e);
    }

    const hemi = new THREE.HemisphereLight(0xa8b8ff, 0x51284a, 1.15);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffc49a, 2.4);
    sun.position.copy(SUN_DIR).multiplyScalar(100);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x7d6bff, 0.7);
    rim.position.set(-0.4, 0.6, -1).multiplyScalar(100);
    scene.add(rim);

    this.#buildCloudSea();
    this.#buildIslands();
    this.#buildPuffs();
  }

  #buildCloudSea() {
    const tex = cloudTexture();
    tex.repeat.set(13, 13);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, opacity: 0.9, color: 0xffc7d8,
    });
    // Static (world-fixed) so it parallaxes correctly; large enough to fill the fog range.
    const geo = new THREE.PlaneGeometry(3200, 3200);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 100);
    this.cloudA = new THREE.Mesh(geo, mat);
    this.cloudA.position.y = -70;
    const matB = mat.clone();
    matB.map = tex.clone(); matB.map.repeat.set(8, 8); matB.opacity = 0.6; matB.color = new THREE.Color(0xd59ad8);
    this.cloudB = new THREE.Mesh(geo, matB);
    this.cloudB.position.y = -95;
    this.scene.add(this.cloudB, this.cloudA);
  }

  #buildIslands() {
    const r = rng(99);
    const rocks = [], tops = [];
    this.islandGroups = [];
    const count = 26;
    for (let i = 0; i < count; i++) {
      const ang = r() * Math.PI * 2;
      const dist = 260 + r() * 380;
      const x = Math.sin(ang) * dist, z = 100 + Math.cos(ang) * dist;
      const y = -30 + r() * 70;
      const rad = 10 + r() * 30;
      const rock = rockGeometry(rad, rad * (0.7 + r() * 0.5), rad * (1.4 + r()), 200 + i);
      rock.rotateY(r() * Math.PI);
      rock.translate(x, y, z);
      rocks.push(rock);
      const top = new THREE.CylinderGeometry(rad * 0.98, rad * 0.9, 1.6, 9);
      top.translate(x, y + 0.3, z);
      tops.push(top);
    }
    const rockMesh = new THREE.Mesh(mergeGeometries(rocks),
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    const topMesh = new THREE.Mesh(mergeGeometries(tops),
      new THREE.MeshLambertMaterial({ color: 0x3fb59a, flatShading: true }));
    rockMesh.matrixAutoUpdate = topMesh.matrixAutoUpdate = false;
    this.scene.add(rockMesh, topMesh);
  }

  #buildPuffs() {
    const tex = glowTexture('rgba(255,225,240,0.75)', 'rgba(255,225,240,0)');
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: true, color: 0xffd6e6 });
    const r = rng(5);
    this.puffs = [];
    for (let i = 0; i < 28; i++) {
      const s = new THREE.Sprite(mat);
      // Puffs are camera-facing billboards: keep them well outside the play volume
      // (track spans x ±35, z −110…300) and with their top edge below the track deck,
      // otherwise a billboard can slice through the plaza as a flat grey band.
      const ang = r() * Math.PI * 2, dist = 330 + r() * 300;
      const sc = 50 + r() * 90;
      s.position.set(Math.sin(ang) * dist, -18 - sc * 0.5 - r() * 30, 100 + Math.cos(ang) * dist);
      s.scale.set(sc * 1.8, sc, 1);
      this.puffs.push(s);
      this.scene.add(s);
    }
  }

  /** Decorative density per quality tier (0..1). */
  setDecor(level) {
    const n = Math.round(this.puffs.length * level);
    this.puffs.forEach((p, i) => { p.visible = i < n; });
    this.cloudB.visible = level > 0.5;
  }

  update(dt, cameraPos) {
    this.sky.position.copy(cameraPos);
    this.cloudA.material.map.offset.x += dt * 0.004;
    this.cloudB.material.map.offset.y += dt * 0.0025;
  }
}
