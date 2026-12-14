/**
 * Onboarding — minimal, contextual coaching inside the first playable level.
 *
 * Three one-line coach cards, each shown only where it is useful and only until
 * the player has actually performed the action (progress persists in the save):
 *   drive — on start: gas + steer + "follow the arrows"; done at 50 km/h.
 *   stunt — approaching a launch ramp / while airborne from it; done when a flip
 *           is landed.
 *   drift — approaching a tight corner; done after a ≥0.8 s drift.
 *   nitro — the first time a nitro burst is ready; done when nitro is fired.
 * On touch devices the relevant on-screen buttons pulse while a card is shown.
 * No modal tutorial, no blocking — the player can ignore it and just play.
 */
import { save } from '../core/Save.js';

function inZone(z, v) {
  const p = v.pos;
  if (p.x < z.x0 || p.x > z.x1 || p.z < z.z0 || p.z > z.z1 || p.y < z.y0 || p.y > z.y1) return false;
  if (!z.dir) return true;
  return Math.cos(v.yaw) * z.dir > 0.35;
}

const KEYS = {};
try {
  navigator.keyboard?.getLayoutMap?.().then((map) => {
    for (const c of ['KeyW', 'KeyA', 'KeyD', 'KeyS', 'KeyE', 'KeyQ', 'KeyN']) { const v = map.get(c); if (v) KEYS[c[3]] = v.toUpperCase(); }
  }).catch(() => {});
} catch (e) { /* QWERTY labels */ }

export class Onboarding {
  #driveFast = 0;
  #active = null;
  #holdAfterLand = 0;
  #nitroReady = false;

  /**
   * @param {import('../core/Game.js').Game} game
   */
  constructor(game) {
    this.game = game;
    this.zones = game.track.zones || { stunt: [], drift: [] };
    this.launchRamps = [game.track.bigRamp, game.track.returnRamp].filter(Boolean);
    // Spline tracks (Canyon Sprint): take-off ramps + approach windows by distance; tight corners from curvature.
    const T = game.track;
    if (T.ramps) this.launchRamps.push(...T.ramps.filter((r) => r.role === 'takeoff'));
    this.approach = (T.features || []).map((f) => [f.s - f.rampLen - 110, f.s]);
    this.samples = T.road && T.road.samples ? T.road.samples : null;
  }

  /** Track distance of the car (race progress) or -1. */
  #s() { const r = this.game.race; return r ? r.progress : -1; }
  #tightAhead(s) {
    const S = this.samples; if (!S || !S.curv || s < 0) return false;
    for (let d = 15; d <= 60; d += 15) {
      const i = Math.min(S.curv.length - 1, Math.round((s + d) / 2));
      if (Math.abs(S.curv[i]) > 1 / 75) return true;
    }
    return false;
  }

  get flags() { return save.data.tutorial; }
  get isTouch() { return document.body.classList.contains('touch-device'); }
  get allDone() { const f = this.flags; return f.drive && f.stunt && f.drift && f.nitro; }

  /** Called whenever a drive starts. */
  start() {
    this.#driveFast = 0;
    this.#active = null;
    this.#nitroReady = false;
    if (!this.flags.drive) this.#show('drive');
  }

  stop() {
    this.#active = null;
    this.game.ui.hideCoach();
  }

  /** Per-frame while driving. */
  update(dt) {
    const v = this.game.vehicle, f = this.flags;
    if (v.wrecked) return;

    if (!f.drive) {
      this.#driveFast = Math.abs(v.forwardSpeed) * 3.6 > 50 ? this.#driveFast + dt : 0;
      if (this.#driveFast > 0.8) this.#complete('drive', 'Nice — race through the checkpoints');
    }

    const s = this.#s();
    if (!f.stunt) {
      const approach = v.grounded && (this.zones.stunt.some((z) => inZone(z, v)) || this.approach.some(([a, b]) => s > a && s < b));
      const launched = !v.grounded && v.airTime > 0.1 && this.launchRamps.includes(v.lastPiece);
      if (approach || launched) {
        this.#show('stunt');
        this.#holdAfterLand = 1.2;
      } else if (this.#active === 'stunt') {
        this.#holdAfterLand -= dt;
        if (this.#holdAfterLand <= 0) this.#hide('stunt');
      }
    }

    if (!f.drift && this.#active !== 'stunt') {
      const near = v.grounded && v.speed > 14 && !this.approach.some(([a, b]) => s > a - 40 && s < b + 60)
        && (this.zones.drift.some((z) => inZone(z, v)) || this.#tightAhead(s));
      if (near) this.#show('drift');
      else if (this.#active === 'drift' && !v.drifting) this.#hide('drift');
    }

    if (!f.nitro && this.#nitroReady && !this.#active) this.#show('nitro');

    // The drive card yields once its job is done or another card takes over.
    if (this.#active === 'drive' && f.drive) this.#active = null;
  }

  /** First nitro burst became available. */
  onNitroReady() { this.#nitroReady = true; }
  /** Nitro fired. */
  onNitroUsed() { this.#nitroReady = false; if (!this.flags.nitro) this.#complete('nitro', 'Boost! Earn more with flips & drifts'); }

  /** A flip was landed successfully. */
  onFlipLanded() {
    if (!this.flags.stunt) this.#complete('stunt', 'Flip landed!');
  }

  /** A drift ended. */
  onDrift(time) {
    if (!this.flags.drift && time >= 0.8) this.#complete('drift', 'Great drift — brake + steer anytime');
  }

  /** Show the player's own key labels (AZERTY, QWERTZ ...) where the browser can tell us. */
  #local(c) {
    const m = (t) => t.replace(/\b[WADSEQN]\b/g, (ch) => KEYS[ch] || ch);
    return { ...c, html: c.html.replace(/<b>([^<]*)<\/b>/g, (_, t) => `<b>${m(t)}</b>`), keys: c.keys && c.keys.map((k) => ({ ...k, label: m(k.label) })) };
  }

  /** Marks every control tip as seen, so the coach never shows again. */
  skip() {
    Object.assign(this.flags, { drive: true, stunt: true, drift: true, nitro: true });
    save.commit();
    const id = this.game.ui.coachId;
    this.#active = null;
    if (id) this.game.ui.hideCoach(id);
  }

  #show(id) {
    if (this.#active === id && this.game.ui.coachId === id) return;
    this.#active = id;
    this.game.ui.coach(id, this.#local(this.#content(id)));
  }

  #hide(id) {
    if (this.#active !== id) return;
    this.#active = null;
    this.game.ui.hideCoach(id);
  }

  #complete(id, msg) {
    this.flags[id] = true;
    save.commit();
    const ui = this.game.ui;
    if (ui.coachId === id) ui.coachDone(id, msg);
    if (this.#active === id) this.#active = null;
    if (this.allDone) setTimeout(() => ui.toast('CONTROLS MASTERED', 'small cyan'), 900);
  }

  #content(id) {
    const t = this.isTouch;
    switch (id) {
      case 'drive':
        return t
          ? { title: 'DRIVE', keys: [{ label: '▲', cls: 'pink' }, { label: '◀ ▶' }],
            html: 'Hold <b>GAS</b> · tap <b>◀ ▶</b> to steer · beat the clock', targets: ['btn-gas', 'steer-zone'] }
          : { title: 'DRIVE', keys: [{ label: 'W' }, { label: 'A' }, { label: 'D' }],
            html: 'Hold <b>W</b> / <b>↑</b> to go · <b>A D</b> to steer · beat the clock' };
      case 'stunt':
        return t
          ? { title: 'AIR STUNT', keys: [{ label: '↻', cls: 'cyan' }, { label: '↺', cls: 'cyan' }],
            html: 'In the air hold <b>FRONT FLIP</b> or <b>BACK FLIP</b> · release to land', targets: ['btn-flip-front', 'btn-flip-back'] }
          : { title: 'AIR STUNT', keys: [{ label: 'E', cls: 'cyan' }, { label: 'Q', cls: 'cyan' }],
            html: 'In the air hold <b>E</b> front flip · <b>Q</b> back flip · release to land' };
      case 'drift':
        return t
          ? { title: 'DRIFT', keys: [{ label: '▼', cls: 'gold' }, { label: '◀ ▶' }],
            html: 'Hold <b>BRAKE</b> + steer in a corner to drift', targets: ['btn-brake', 'steer-zone'] }
          : { title: 'DRIFT', keys: [{ label: 'S', cls: 'gold' }, { label: '+' }, { label: 'A/D' }],
            html: 'Hold <b>S</b> (or <b>Space</b>) + steer in a corner to drift' };
      case 'nitro':
        return t
          ? { title: 'NITRO READY', keys: [{ label: '⚡', cls: 'cyan' }],
            html: 'Tap <b>NITRO</b> for a burst of speed', targets: ['btn-nitro'] }
          : { title: 'NITRO READY', keys: [{ label: 'SHIFT', cls: 'cyan' }],
            html: 'Press <b>Shift</b> (or <b>N</b>) for a burst of speed' };
      default:
        return { html: '' };
    }
  }
}
