/**
 * BridgeAdapter — the ONLY module that touches the Playgama Bridge SDK (window.bridge).
 *
 * Every call below was verified against the supplied playgama-bridge.js v2.5.0:
 *   bridge.initialize(options)                → Promise (idempotent, rejects INITIALIZATION_FAILED)
 *   bridge.engine / bridge.gameVersion        → setters (engine copied to platform at init)
 *   bridge.setGameLoadingProgress(0..100)     → drives SDK loading overlay
 *   bridge.platform.sendMessage(msg, payload) → Promise; GAME_READY allowed once, completes loader
 *   bridge.platform.isPaused / isAudioEnabled / id / language
 *   bridge.platform.on(EVENT_NAME.PAUSE_STATE_CHANGED | AUDIO_STATE_CHANGED, cb)
 *   bridge.device.type / os / orientation / safeArea
 *   bridge.device.on(EVENT_NAME.ORIENTATION_STATE_CHANGED | SCREEN_SIZE_CHANGED, cb)
 *   bridge.storage.get(key) / set(key, value) / flush()  → Promises (JSON handled by SDK)
 *   bridge.advertisement.*                    → see Ads.js
 *   bridge.PLATFORM_MESSAGE / EVENT_NAME / DEVICE_TYPE / INTERSTITIAL_STATE / REWARDED_STATE
 *
 * If the SDK script is missing or initialization fails, the adapter switches to
 * OFFLINE mode: the game stays fully playable and saves go to localStorage.
 */
import { GAME } from '../config.js';
import { FALLBACK_BRIDGE_CONFIG } from './fallbackConfig.js';

const INIT_TIMEOUT_MS = 12000;
const STORAGE_TIMEOUT_MS = 5000;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

class BridgeAdapter {
  #bridge = null;
  #ready = false;
  #gameReadySent = false;
  #gameplayActive = false;
  #initError = null;

  /** True when the SDK is loaded AND initialized. */
  get available() { return this.#ready; }
  get initError() { return this.#initError; }
  get sdkVersion() { return this.#bridge ? this.#bridge.version : null; }
  get raw() { return this.#ready ? this.#bridge : null; }

  get platformId() { return this.#ready ? this.#bridge.platform.id : 'offline'; }
  get language() { return this.#ready ? this.#bridge.platform.language : (navigator.language || 'en').slice(0, 2); }

  get deviceType() {
    if (this.#ready) return this.#bridge.device.type;
    return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
  }
  get deviceOs() { return this.#ready ? this.#bridge.device.os : 'other'; }
  get isMobile() { const t = this.deviceType; return t === 'mobile' || t === 'tablet'; }

  get safeArea() {
    if (this.#ready) {
      const s = this.#bridge.device.safeArea;
      if (s) return s;
    }
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }

  get isPaused() { return this.#ready ? this.#bridge.platform.isPaused === true : false; }
  get isAudioEnabled() { return this.#ready ? this.#bridge.platform.isAudioEnabled !== false : true; }
  get gameplayActive() { return this.#gameplayActive; }

  /** Exposed for Ads.js only. */
  get advertisement() { return this.#ready ? this.#bridge.advertisement : null; }
  get constants() {
    const b = this.#bridge;
    return b ? {
      EVENT_NAME: b.EVENT_NAME,
      INTERSTITIAL_STATE: b.INTERSTITIAL_STATE,
      REWARDED_STATE: b.REWARDED_STATE,
      PLATFORM_MESSAGE: b.PLATFORM_MESSAGE,
    } : null;
  }

  /**
   * Initialize the SDK. Never throws — on failure the adapter runs offline.
   */
  async init() {
    const b = window.bridge || window.playgamaBridge || null;
    if (!b || typeof b.initialize !== 'function') {
      this.#initError = 'playgama-bridge.js not loaded';
      console.warn('[ESD] Bridge SDK not found — running offline.');
      return false;
    }
    this.#bridge = b;
    try {
      b.engine = 'three.js';
      b.gameVersion = GAME.version;
    } catch (e) { /* setters are optional metadata */ }

    try {
      await withTimeout(b.initialize(FALLBACK_BRIDGE_CONFIG), INIT_TIMEOUT_MS, 'bridge.initialize');
      this.#ready = b.isInitialized === true;
      if (!this.#ready) throw new Error('bridge.isInitialized is false after initialize()');
      console.info(`[ESD] Bridge ${b.version} ready · platform=${b.platform.id} · device=${b.device.type}`);
      return true;
    } catch (err) {
      this.#initError = err && err.message ? err.message : String(err);
      console.warn('[ESD] Bridge initialization failed — running offline:', this.#initError);
      // If initialize() resolves later (slow platform), adopt it.
      if (b.isInitialized !== true && typeof b.initialize === 'function') {
        b.initialize(FALLBACK_BRIDGE_CONFIG).then(() => {
          if (b.isInitialized === true && !this.#ready) {
            this.#ready = true;
            console.info('[ESD] Bridge became ready after timeout.');
          }
        }).catch(() => {});
      }
      return false;
    }
  }

  setLoadingProgress(percent) {
    if (!this.#ready) return;
    try { this.#bridge.setGameLoadingProgress(Math.max(0, Math.min(99, Math.round(percent)))); }
    catch (e) { console.warn('[ESD] setGameLoadingProgress failed', e); }
  }

  /** Sends GAME_READY exactly once (SDK rejects a second call). Completes the SDK loader. */
  async gameReady() {
    if (this.#gameReadySent) return;
    this.#gameReadySent = true;
    if (!this.#ready) return;
    try {
      await this.#bridge.platform.sendMessage(this.#bridge.PLATFORM_MESSAGE.GAME_READY);
    } catch (e) { console.warn('[ESD] GAME_READY failed', e); }
  }

  /** Idempotent gameplay tracking — never sends duplicate start/stop. */
  gameplayStart() {
    if (this.#gameplayActive) return;
    this.#gameplayActive = true;
    this.#send('GAMEPLAY_STARTED');
  }
  gameplayStop() {
    if (!this.#gameplayActive) return;
    this.#gameplayActive = false;
    this.#send('GAMEPLAY_STOPPED');
  }

  /** Generic lifecycle message by PLATFORM_MESSAGE key (e.g. 'LEVEL_STARTED'). */
  sendMessage(key, payload) { this.#send(key, payload); }

  #send(key, payload) {
    if (!this.#ready) return;
    const msg = this.#bridge.PLATFORM_MESSAGE && this.#bridge.PLATFORM_MESSAGE[key];
    if (!msg) { console.warn('[ESD] Unknown platform message', key); return; }
    try {
      const p = payload ? this.#bridge.platform.sendMessage(msg, payload) : this.#bridge.platform.sendMessage(msg);
      if (p && typeof p.catch === 'function') p.catch((e) => console.warn(`[ESD] ${msg} rejected`, e));
    } catch (e) { console.warn(`[ESD] ${msg} failed`, e); }
  }

  // ---------- Events ----------
  #on(module, eventKey, cb) {
    if (!this.#ready) return () => {};
    const name = this.#bridge.EVENT_NAME && this.#bridge.EVENT_NAME[eventKey];
    const mod = this.#bridge[module];
    if (!name || !mod || typeof mod.on !== 'function') return () => {};
    mod.on(name, cb);
    return () => { try { mod.off(name, cb); } catch (e) { /* noop */ } };
  }
  onPauseChange(cb) { return this.#on('platform', 'PAUSE_STATE_CHANGED', (v) => cb(v === true)); }
  onAudioChange(cb) { return this.#on('platform', 'AUDIO_STATE_CHANGED', (v) => cb(v !== false)); }
  onOrientationChange(cb) { return this.#on('device', 'ORIENTATION_STATE_CHANGED', cb); }
  onScreenSizeChange(cb) { return this.#on('device', 'SCREEN_SIZE_CHANGED', cb); }

  // ---------- Storage ----------
  async storageGet(key) {
    if (this.#ready) {
      try {
        return await withTimeout(this.#bridge.storage.get(key), STORAGE_TIMEOUT_MS, 'storage.get');
      } catch (e) {
        console.warn('[ESD] bridge.storage.get failed, using local fallback', e);
      }
    }
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  async storageSet(key, value) {
    if (this.#ready) {
      try {
        await withTimeout(this.#bridge.storage.set(key, value), STORAGE_TIMEOUT_MS, 'storage.set');
        return true;
      } catch (e) {
        console.warn('[ESD] bridge.storage.set failed, writing local fallback', e);
      }
    }
    try { window.localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { console.warn('[ESD] local save failed', e); return false; }
  }

  storageFlush() {
    if (!this.#ready) return;
    try {
      const p = this.#bridge.storage.flush();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* noop */ }
  }
}

export const bridgeAdapter = new BridgeAdapter();
