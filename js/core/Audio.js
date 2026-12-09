/**
 * AudioEngine — 100% synthesized WebAudio (no audio files, no licensing risk).
 * Engine layers: idle sub (square), acceleration body (detuned saws through an
 * RPM/throttle low-pass) and a high-RPM rasp (band-passed square, fades in near
 * the limiter). Nitro: sustained band-passed noise roar + pitch lift.
 * Tyres: band-passed noise driven by lateral slip. Wind: low-passed noise by speed
 * (louder/brighter in the air). One-shots are rate-limited so events never spam.
 *
 * Mute sources are combined: user setting, platform audio state (bridge),
 * pause/ads, and tab visibility.
 */
export class AudioEngine {
  #ctx = null;
  #master = null;
  #nodes = null;
  #noiseBuf = null;
  #mutes = new Set();
  #volume = 0.8;
  #last = new Map(); // one-shot rate limiting (name → ctx time)

  get ready() { return !!this.#ctx; }

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    if (this.#ctx) {
      if (this.#ctx.state === 'suspended' && this.#mutes.size === 0) this.#ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.#ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { return; }
    const ctx = this.#ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.#master = ctx.createGain();
    this.#master.gain.value = 0;
    this.#master.connect(comp).connect(ctx.destination);

    // 1s white noise buffer shared by tyre + wind + impacts
    const len = ctx.sampleRate;
    this.#noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.#noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Engine
    const engGain = ctx.createGain(); engGain.gain.value = 0;
    const engFilter = ctx.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.Q.value = 3;
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth';
    const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.detune.value = 9;
    const sub = ctx.createOscillator(); sub.type = 'square';
    const subGain = ctx.createGain(); subGain.gain.value = 0.35;
    o1.connect(engFilter); o2.connect(engFilter); sub.connect(subGain).connect(engFilter);
    engFilter.connect(engGain).connect(this.#master);
    o1.start(); o2.start(); sub.start();
    // High-RPM rasp layer
    const hi = ctx.createOscillator(); hi.type = 'square';
    const hiBp = ctx.createBiquadFilter(); hiBp.type = 'bandpass'; hiBp.frequency.value = 1800; hiBp.Q.value = 1.4;
    const hiGain = ctx.createGain(); hiGain.gain.value = 0;
    hi.connect(hiBp).connect(hiGain).connect(this.#master);
    hi.start();
    // Nitro roar (sustained while boosting)
    const nosSrc = this.#noiseSource(true);
    const nosBp = ctx.createBiquadFilter(); nosBp.type = 'bandpass'; nosBp.frequency.value = 900; nosBp.Q.value = 0.9;
    const nosGain = ctx.createGain(); nosGain.gain.value = 0;
    nosSrc.connect(nosBp).connect(nosGain).connect(this.#master);

    // Tyre screech: two band-passed noise layers + a resonant, vibrato'd saw "squeal".
    const tyreSrc = this.#noiseSource(true);
    const tyreBp = ctx.createBiquadFilter(); tyreBp.type = 'bandpass'; tyreBp.frequency.value = 1800; tyreBp.Q.value = 2.6;
    const tyreBp2 = ctx.createBiquadFilter(); tyreBp2.type = 'bandpass'; tyreBp2.frequency.value = 3400; tyreBp2.Q.value = 5;
    const tyreGain = ctx.createGain(); tyreGain.gain.value = 0;
    tyreSrc.connect(tyreBp).connect(tyreGain);
    tyreSrc.connect(tyreBp2).connect(tyreGain);
    tyreGain.connect(this.#master);
    const squeal = ctx.createOscillator(); squeal.type = 'sawtooth'; squeal.frequency.value = 700;
    const vib = ctx.createOscillator(); vib.frequency.value = 7.5;
    const vibAmt = ctx.createGain(); vibAmt.gain.value = 22;
    vib.connect(vibAmt).connect(squeal.frequency);
    const squealBp = ctx.createBiquadFilter(); squealBp.type = 'bandpass'; squealBp.frequency.value = 1500; squealBp.Q.value = 7;
    const squealGain = ctx.createGain(); squealGain.gain.value = 0;
    squeal.connect(squealBp).connect(squealGain).connect(this.#master);
    squeal.start(); vib.start();

    // Wind
    const windSrc = this.#noiseSource(true);
    const windLp = ctx.createBiquadFilter(); windLp.type = 'lowpass'; windLp.frequency.value = 420;
    const windGain = ctx.createGain(); windGain.gain.value = 0;
    windSrc.connect(windLp).connect(windGain).connect(this.#master);

    this.#nodes = { engGain, engFilter, o1, o2, sub, hi, hiGain, hiBp, nosGain, nosBp, tyreGain, tyreBp, squeal, squealGain, windGain, windLp };
    this.#applyMute();
  }

  #noiseSource(loop) {
    const src = this.#ctx.createBufferSource();
    src.buffer = this.#noiseBuf;
    src.loop = loop;
    src.start();
    return src;
  }

  setMuted(reason, muted) {
    if (muted) this.#mutes.add(reason); else this.#mutes.delete(reason);
    this.#applyMute();
  }

  #applyMute() {
    if (!this.#ctx) return;
    const t = this.#ctx.currentTime;
    const target = this.#mutes.size ? 0 : this.#volume;
    this.#master.gain.cancelScheduledValues(t);
    this.#master.gain.setTargetAtTime(target, t, 0.06);
    if (this.#mutes.size) {
      clearTimeout(this._suspendTimer);
      this._suspendTimer = setTimeout(() => { if (this.#mutes.size && this.#ctx.state === 'running') this.#ctx.suspend().catch(() => {}); }, 250);
    } else if (this.#ctx.state === 'suspended') {
      this.#ctx.resume().catch(() => {});
    }
  }

  /**
   * Per-frame engine update.
   * @param {{rpm:number, throttle:number, skid:number, speedN:number, grounded:boolean, active:boolean, nitro?:number}} s
   */
  updateEngine(s) {
    if (!this.#nodes || this.#ctx.state !== 'running') return;
    const n = this.#nodes, t = this.#ctx.currentTime, k = 0.05;
    const nos = s.nitro || 0;
    const base = (48 + s.rpm * 170) * (1 + nos * 0.12);
    n.o1.frequency.setTargetAtTime(base, t, k);
    n.o2.frequency.setTargetAtTime(base * 1.005, t, k);
    n.sub.frequency.setTargetAtTime(base * 0.5, t, k);
    n.engFilter.frequency.setTargetAtTime(380 + s.rpm * 1500 + s.throttle * 700, t, k);
    n.engGain.gain.setTargetAtTime(s.active ? 0.07 + s.throttle * 0.06 + s.rpm * 0.03 + nos * 0.03 : 0.035, t, 0.08);
    const hiK = s.active ? Math.max(0, (s.rpm - 0.55) / 0.45) * (0.35 + 0.65 * s.throttle) : 0;
    n.hi.frequency.setTargetAtTime(base * 2, t, k);
    n.hiBp.frequency.setTargetAtTime(1300 + s.rpm * 1400, t, 0.1);
    n.hiGain.gain.setTargetAtTime(hiK * 0.035 + nos * 0.02, t, 0.08);
    n.nosGain.gain.setTargetAtTime(nos * 0.16, t, nos > 0 ? 0.05 : 0.25); // fast in, smooth fade-out
    n.nosBp.frequency.setTargetAtTime(700 + s.speedN * 700, t, 0.15);
    const skid = s.grounded ? Math.min(1, Math.max(0, s.skid || 0)) : 0;
    n.tyreGain.gain.setTargetAtTime(Math.pow(skid, 1.3) * 0.26, t, 0.04);
    n.tyreBp.frequency.setTargetAtTime(1500 + skid * 700, t, 0.1);
    n.squealGain.gain.setTargetAtTime(Math.max(0, skid - 0.35) * 0.16, t, 0.05);
    n.squeal.frequency.setTargetAtTime(620 + s.speedN * 260 + skid * 140, t, 0.08);
    n.windGain.gain.setTargetAtTime(s.speedN * s.speedN * (s.grounded ? 0.12 : 0.24), t, 0.15);
    n.windLp.frequency.setTargetAtTime(300 + s.speedN * 900 + (s.grounded ? 0 : 500), t, 0.2);
  }

  /** Idle the engine sound (menus). */
  idle() { this.updateEngine({ rpm: 0.05, throttle: 0, skid: 0, speedN: 0, grounded: true, active: false, nitro: 0 }); }

  /** Rate limiter for one-shots: false if `name` played less than `gap` s ago. */
  #ok(name, gap) {
    if (!this.#ctx || this.#ctx.state !== 'running') return false;
    const t = this.#ctx.currentTime, l = this.#last.get(name);
    if (l !== undefined && t - l < gap) return false;
    this.#last.set(name, t);
    return true;
  }

  #tone(type, f0, f1, dur, gain, delay = 0) {
    const ctx = this.#ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.#master); o.start(t); o.stop(t + dur + 0.02);
  }

  /** Nitro ignition: low boom + rising whoosh (the sustained roar follows updateEngine's nitro). */
  playNitroStart() {
    if (!this.#ok('nitro', 0.25)) return;
    this.#tone('sine', 90, 45, 0.35, 0.32);
    this.#burst(0.3, 700, 0.55, true);
  }

  /** Tapped NITRO with an empty tank: short, low "denied" blip. */
  playDenied() {
    if (!this.#ok('denied', 0.35)) return;
    this.#tone('square', 220, 150, 0.12, 0.05);
  }

  /** NITRO READY: two bright ascending blips. */
  playNitroReady() {
    if (!this.#ok('ready', 0.8)) return;
    this.#tone('triangle', 988, 1175, 0.12, 0.09);
    this.#tone('triangle', 1319, 1568, 0.16, 0.09, 0.09);
  }

  /** Ramp take-off: thump + air rush, scaled by launch strength 0..1. */
  playLaunch(k = 0.5) {
    if (!this.#ok('launch', 0.4)) return;
    this.#tone('sine', 140, 60, 0.22, 0.12 + 0.18 * k);
    this.#burst(0.08 + 0.14 * k, 1100, 0.5, true);
  }

  /** Combo step-up: arpeggio climbing with the multiplier. */
  playCombo(mult = 2) {
    if (!this.#ok('combo', 0.3)) return;
    const root = 523 * Math.pow(1.122, Math.min(mult, 6));
    [1, 1.26, 1.5].forEach((r, i) => this.#tone('triangle', root * r, root * r * 1.01, 0.18, 0.08, i * 0.05));
  }

  /** Short rising "tick" each time a full flip rotation completes in the air. */
  playFlipTick(n = 1) {
    if (!this.#ctx || this.#ctx.state !== 'running') return;
    const ctx = this.#ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'triangle';
    const f = 740 * Math.pow(1.19, Math.min(n - 1, 4));
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(this.#master); o.start(t); o.stop(t + 0.18);
  }

  /** Reward chime (drift banked, stunt landed). level 0..1 raises the interval. */
  playReward(level = 0.5) {
    if (!this.#ok('reward', 0.15)) return;
    const ctx = this.#ctx, t0 = ctx.currentTime;
    const notes = level > 0.66 ? [659, 831, 988, 1319] : level > 0.33 ? [659, 831, 988] : [659, 880];
    notes.forEach((f, i) => {
      const t = t0 + i * 0.07;
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.13, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(g).connect(this.#master); o.start(t); o.stop(t + 0.34);
    });
  }

  playLand(intensity = 0.5, clean = false) {
    if (!this.#ok('land', 0.12)) return;
    if (clean) this.#tone('square', 260, 180, 0.08, 0.04 + 0.04 * intensity, 0.05); // suspension "clunk" 
    const ctx = this.#ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5 * intensity + 0.1, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(this.#master); o.start(t); o.stop(t + 0.35);
    this.#burst(0.25 * intensity, 900, 0.18);
  }

  playCrash() {
    if (!this.#ok('crash', 0.5)) return;
    this.#burst(0.55, 600, 0.6);
    this.#last.delete('land');
    this.playLand(1);
  }

  playClick() {
    if (!this.#ctx || this.#ctx.state !== 'running') return;
    const ctx = this.#ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(880, t); o.frequency.exponentialRampToValueAtTime(1320, t + 0.05);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(g).connect(this.#master); o.start(t); o.stop(t + 0.1);
  }

  playWhoosh() {
    if (!this.#ctx || this.#ctx.state !== 'running') return;
    this.#burst(0.18, 1400, 0.45, true);
  }

  #burst(gain, freq, dur, sweep = false) {
    const ctx = this.#ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.#noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(freq * 3, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.#master);
    src.start(t); src.stop(t + dur + 0.05);
  }
}
