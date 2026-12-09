/**
 * Save — versioned save data persisted through bridge.storage (cloud or local,
 * decided by the SDK) with a localStorage fallback when the SDK is unavailable.
 * One key ('esd_save') holds the whole document to minimise cloud writes.
 */
import { GAME, DEFAULT_SETTINGS } from '../config.js';
import { bridgeAdapter } from '../platform/BridgeAdapter.js';

function defaults() {
  return {
    v: GAME.saveVersion,
    settings: { ...DEFAULT_SETTINGS },
    stats: {
      sessions: 0, drives: 0, jumps: 0, bestAir: 0, wrecks: 0, flips: 0, drifts: 0, bestDrift: 0, races: 0, canyonBest: 0,
      // Stage B records (Canyon Sprint): best stunt score, best drift score in a run, top speed, previous run.
      canyonBestStunt: 0, canyonBestDriftRun: 0, canyonBestCombo: 0, canyonTopSpeed: 0, nitroUses: 0,
      lastTime: 0, lastStunt: 0, lastDrift: 0,
    },
    tutorial: { drive: false, drift: false, stunt: false, nitro: false },
    // Stage C: events / stars / unlocks. Validated by gameplay/Progression.sanitizeProgress at boot.
    progress: {},
    // Stage C2: coins + paid-reward ledger, owned/selected cars. Validated by gameplay/Economy.js at boot.
    wallet: {},
    garage: {},
  };
}

const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

/** Upgrade older documents in place. Add a case per future version. */
export function migrate(doc) {
  const base = defaults();
  if (!doc || typeof doc !== 'object') return base;
  const out = {
    v: GAME.saveVersion,
    settings: { ...base.settings, ...(doc.settings || {}) },
    stats: { ...base.stats, ...(doc.stats || {}) },
    tutorial: { ...base.tutorial },
    progress: obj(doc.progress),
    wallet: obj(doc.wallet),
    garage: obj(doc.garage),
  };
  for (const k of Object.keys(base.tutorial)) out.tutorial[k] = !!(doc.tutorial && doc.tutorial[k]);
  // Sanitise enums so corrupt data can never break the game.
  if (!['buttons', 'drag'].includes(out.settings.steering)) out.settings.steering = base.settings.steering;
  if (!['auto', 'low', 'medium', 'high'].includes(out.settings.quality)) out.settings.quality = base.settings.quality;
  out.settings.sound = out.settings.sound !== false;
  for (const k of Object.keys(base.stats)) {
    const n = Number(out.stats[k]);
    out.stats[k] = Number.isFinite(n) && n >= 0 ? n : 0;
  }
  return out;
}

class Save {
  data = defaults();
  #timer = null;

  async load() {
    let doc = null;
    try {
      doc = await bridgeAdapter.storageGet(GAME.saveKey);
      if (typeof doc === 'string') { try { doc = JSON.parse(doc); } catch (e) { doc = null; } }
    } catch (e) { doc = null; }
    this.data = migrate(doc);
    this.data.stats.sessions += 1;
    this.commit(true);
    return this.data;
  }

  /** Debounced write (immediate when forced). */
  commit(immediate = false) {
    clearTimeout(this.#timer);
    const write = () => { bridgeAdapter.storageSet(GAME.saveKey, this.data); };
    if (immediate) write();
    else this.#timer = setTimeout(write, 1200);
  }

  flush() {
    clearTimeout(this.#timer);
    bridgeAdapter.storageSet(GAME.saveKey, this.data).then(() => bridgeAdapter.storageFlush());
  }
}

export const save = new Save();
