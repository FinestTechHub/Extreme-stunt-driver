/**
 * Input — unified keyboard + multi-touch controls.
 * Output (read every sim step): steer [-1..1] (+ = right), throttle [0..1],
 * brake [0..1], handbrake (bool), stunt [-1..1] (+1 front flip, -1 back flip).
 * Edge actions (respawn/pause) fire callbacks.
 *
 * Control scheme (identical meaning on keyboard and touch):
 *   Ground: gas / brake-reverse / steer. Drift = hold BRAKE while steering at speed
 *           (keyboard: Space also works). No separate drift button is needed.
 *   Air:    dedicated stunt inputs only — FRONT FLIP (E / ↻ button) and
 *           BACK FLIP (Q / ↺ button). Gas/brake never rotate the car.
 *   Nitro:  tap NITRO (Shift / N on keyboard) — an edge action; the game
 *           consumes queued taps with consumeNitro() each sim step.
 */
export class Input {
  steer = 0;
  throttle = 0;
  brake = 0;
  handbrake = false;
  stunt = 0;
  #nitroTaps = 0;
  /** true once a touch was seen — used to show touch UI on hybrid devices */
  touchActive = false;

  #keys = new Set();
  #touchSteer = 0;
  #touchGas = new Set();
  #touchBrake = new Set();
  #touchFront = new Set();
  #touchBack = new Set();
  #steerPointer = null;
  #held = new Map(); // fingers on the steering side (id -> x), oldest first
  #dragOriginX = 0;
  #mode = 'buttons';
  #enabled = false;
  #actions = { respawn: () => {}, pause: () => {}, anyInput: () => {} };
  #els = {};

  constructor() {
    // Touch UI must be visible BEFORE the first touch on a control (otherwise phones deadlock).
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (coarse || ('ontouchstart' in window && navigator.maxTouchPoints > 0 && !window.matchMedia('(pointer: fine)').matches)) {
      this.#markTouchDevice();
    }
    // Hybrid devices (touch laptops): switch to touch UI on the first real touch anywhere.
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.#markTouchDevice(); }, { capture: true, passive: true });
    window.addEventListener('touchstart', () => this.#markTouchDevice(), { capture: true, passive: true });
    window.addEventListener('keydown', (e) => this.#onKey(e, true));
    window.addEventListener('keyup', (e) => this.#onKey(e, false));
    window.addEventListener('blur', () => this.clear());
    this.#bindTouch();
  }

  #markTouchDevice() {
    if (this.touchActive) return;
    this.touchActive = true;
    document.body.classList.add('touch-device');
  }

  setActions(actions) { this.#actions = { ...this.#actions, ...actions }; }

  setSteeringMode(mode) {
    this.#mode = mode === 'drag' ? 'drag' : 'buttons';
    const zone = this.#els.zone;
    if (zone) zone.dataset.mode = this.#mode;
    this.#releaseSteer();
  }

  /** Gameplay input only flows while enabled (driving, not paused). */
  setEnabled(on) {
    this.#enabled = on;
    if (!on) this.clear();
  }

  clear() {
    this.#keys.clear();
    this.#nitroTaps = 0;
    this.#touchGas.clear(); this.#touchBrake.clear(); this.#touchFront.clear(); this.#touchBack.clear();
    this.#releaseSteer();
    for (const el of [this.#els.gas, this.#els.brake, this.#els.front, this.#els.back]) el && el.classList.remove('on');
    this.#refresh();
  }

  #onKey(e, down) {
    const k = e.code;
    const gameKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight', 'KeyN'];
    if (gameKeys.includes(k)) e.preventDefault();
    if (down) {
      this.#actions.anyInput();
      if (!e.repeat) {
        if (k === 'Escape' || k === 'KeyP') this.#actions.pause();
        if (k === 'KeyR' && this.#enabled) this.#actions.respawn();
        if ((k === 'ShiftLeft' || k === 'ShiftRight' || k === 'KeyN') && this.#enabled) this.#nitroTaps++;
      }
      if (!this.#enabled) return;
      this.#keys.add(k);
    } else {
      this.#keys.delete(k);
    }
    this.#refresh();
  }

  #refresh() {
    const K = this.#keys;
    const left = K.has('ArrowLeft') || K.has('KeyA');
    const right = K.has('ArrowRight') || K.has('KeyD');
    const keySteer = (right ? 1 : 0) - (left ? 1 : 0);
    this.steer = Math.max(-1, Math.min(1, keySteer + this.#touchSteer));
    this.throttle = (K.has('ArrowUp') || K.has('KeyW') || this.#touchGas.size > 0) ? 1 : 0;
    this.brake = (K.has('ArrowDown') || K.has('KeyS') || this.#touchBrake.size > 0) ? 1 : 0;
    this.handbrake = K.has('Space');
    const front = K.has('KeyE') || this.#touchFront.size > 0;
    const back = K.has('KeyQ') || this.#touchBack.size > 0;
    this.stunt = (front ? 1 : 0) - (back ? 1 : 0);
  }

  /** Pending NITRO taps since the last call (edge-triggered; at most one is used per call). */
  consumeNitro() {
    const n = this.#nitroTaps;
    this.#nitroTaps = 0;
    return n > 0;
  }

  // ---------------- Touch ----------------
  #bindTouch() {
    const $ = (id) => document.getElementById(id);
    this.#els = {
      root: $('touch'), zone: $('steer-zone'), knob: $('steer-knob'),
      left: $('steer-left'), right: $('steer-right'),
      gas: $('btn-gas'), brake: $('btn-brake'),
      front: $('btn-flip-front'), back: $('btn-flip-back'), nitro: $('btn-nitro'),
    };
    const { zone, gas, brake, front, back } = this.#els;
    if (!zone) return;

    const markTouch = (e) => {
      if (e.pointerType === 'touch') this.#markTouchDevice();
      this.#actions.anyInput();
    };

    const bindPedal = (el, set) => {
      el.addEventListener('pointerdown', (e) => {
        markTouch(e);
        e.preventDefault();
        if (!this.#enabled) return;
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        set.add(e.pointerId); el.classList.add('on'); this.#refresh();
      });
      const up = (e) => {
        if (!set.delete(e.pointerId)) return;
        if (set.size === 0) el.classList.remove('on');
        this.#refresh();
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
    };
    bindPedal(gas, this.#touchGas);
    bindPedal(brake, this.#touchBrake);
    bindPedal(front, this.#touchFront);
    bindPedal(back, this.#touchBack);
    // NITRO: tap button (fires on press for zero latency; holding does nothing extra).
    const nitro = this.#els.nitro;
    if (nitro) {
      nitro.addEventListener('pointerdown', (e) => {
        markTouch(e);
        e.preventDefault();
        if (!this.#enabled) return;
        this.#nitroTaps++;
        nitro.classList.add('on');
      });
      const off = () => nitro.classList.remove('on');
      nitro.addEventListener('pointerup', off);
      nitro.addEventListener('pointercancel', off);
      nitro.addEventListener('pointerleave', off);
    }

    zone.addEventListener('pointerdown', (e) => {
      markTouch(e);
      e.preventDefault();
      // Buttons: the newest finger wins, so a quick left/right switch is never ignored.
      if (!this.#enabled || (this.#mode === 'drag' && this.#steerPointer !== null)) return;
      this.#held.set(e.pointerId, e.clientX);
      this.#steerPointer = e.pointerId;
      try { zone.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
      this.#dragOriginX = e.clientX;
      if (this.#mode === 'drag' && this.#els.knob) {
        const r = zone.getBoundingClientRect();
        this.#els.knob.style.left = `${e.clientX - r.left}px`;
        this.#els.knob.style.top = `${e.clientY - r.top}px`;
        this.#els.knob.classList.add('on');
      }
      this.#updateSteer(e);
    });
    zone.addEventListener('pointermove', (e) => {
      if (!this.#held.has(e.pointerId)) return;
      this.#held.set(e.pointerId, e.clientX);
      if (e.pointerId !== this.#steerPointer) return;
      e.preventDefault();
      this.#updateSteer(e);
    });
    const endSteer = (e) => {
      if (!this.#held.delete(e.pointerId) || e.pointerId !== this.#steerPointer) return;
      const prev = [...this.#held].pop(); // a finger still held takes over again
      if (!prev) { this.#releaseSteer(); return; }
      this.#steerPointer = prev[0];
      this.#updateSteer({ clientX: prev[1] });
    };
    zone.addEventListener('pointerup', endSteer);
    zone.addEventListener('pointercancel', endSteer);
    zone.addEventListener('lostpointercapture', endSteer);

    // Block browser gestures (scroll, zoom, long-press menu) over the game.
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
  }

  #updateSteer(e) {
    const { zone, left, right, knob } = this.#els;
    if (this.#mode === 'drag') {
      const dx = e.clientX - this.#dragOriginX;
      const range = Math.max(48, Math.min(90, window.innerWidth * 0.07));
      this.#touchSteer = Math.max(-1, Math.min(1, dx / range));
      if (knob) knob.style.setProperty('--dx', `${this.#touchSteer * range * 0.6}px`);
    } else {
      // Split halfway between the two arrows as drawn (not the middle of the wider touch zone).
      const l = left.getBoundingClientRect(), r = right.getBoundingClientRect();
      const mid = (l.left + l.right + r.left + r.right) / 4;
      const dead = 3;
      this.#touchSteer = e.clientX < mid - dead ? -1 : e.clientX > mid + dead ? 1 : 0;
      left.classList.toggle('on', this.#touchSteer < 0);
      right.classList.toggle('on', this.#touchSteer > 0);
    }
    this.#refresh();
  }

  #releaseSteer() {
    this.#held.clear();
    this.#steerPointer = null;
    this.#touchSteer = 0;
    const { left, right, knob } = this.#els;
    left && left.classList.remove('on');
    right && right.classList.remove('on');
    if (knob) { knob.classList.remove('on'); knob.style.setProperty('--dx', '0px'); }
    this.#refresh();
  }
}
