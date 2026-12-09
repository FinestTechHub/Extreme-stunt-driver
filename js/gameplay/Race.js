/**
 * Race — sprint / lap-race timing for a RoadPiece track: countdown, checkpoints,
 * laps, finish, personal best, off-track / wash-fall detection and respawn points.
 * Pure logic (no DOM, no three.js); Game wires it to the UI.
 * Lap tracks (closed circuits) report `laps`/`lapLength`; progress accumulates
 * forward movement across the seam, so gates and the finish work per lap.
 */
const COUNTDOWN = 3;

export class Race {
  /** @param {{road:object, checkpoints:object[], finish:{s:number}, features:object[], spawn:object}} track */
  constructor(track) {
    this.track = track;
    this.road = track.road;
    this._L = {};
    this.reset();
  }

  reset() {
    this.state = 'countdown'; // countdown → running → finished
    this.countdown = COUNTDOWN;
    this.lastTick = COUNTDOWN + 1;
    this.time = 0;
    this.nextCp = 0;
    this.splits = [];
    this.progress = this.track.spawn.s ?? 0;
    this.offTimer = 0;
    this.washTimer = 0;
    this.lastLx = 0;
    // Lap state (point-to-point tracks are "1 lap" of their own length).
    this.laps = this.track.laps || 1;
    this.lapLength = this.track.lapLength || this.road.length;
    this.lap = 1;
    this.prevLz = null;
  }

  get lapInfo() { return { lap: this.lap, total: this.laps }; }

  get totalCheckpoints() { return this.track.checkpoints.length; }
  get running() { return this.state === 'running'; }

  /**
   * @param {number} dt
   * @param {{pos:{x,y,z}, grounded:boolean, wrecked:boolean}} v
   * @param {(type:string, data?:object)=>void} emit
   */
  update(dt, v, emit) {
    if (this.state === 'countdown') {
      this.countdown -= dt;
      const tick = Math.ceil(this.countdown);
      if (tick < this.lastTick && tick > 0) { this.lastTick = tick; emit('count', { n: tick }); }
      if (this.countdown <= 0) { this.state = 'running'; emit('go'); }
      return;
    }
    if (this.state !== 'running') return;
    this.time += dt;

    const L = this.road.toLocal(v.pos.x, v.pos.z, this._L);
    if (L.seg < 0) return;
    this.lastLx = L.lx;
    // Accumulated forward progress, seam-aware on lap tracks: a wrapped crossing
    // (L.lz jumps backwards) counts as distance driven, and completes a lap.
    if (this.prevLz !== null) {
      let d = L.lz - this.prevLz;
      if (d < -this.lapLength / 2) d += this.lapLength;
      else if (d > this.lapLength / 2) d -= this.lapLength;
      if (d > 0 && d < 40) {
        this.progress += d;
        if (this.lap < this.laps && this.progress >= this.lap * this.lapLength + (this.track.spawn.s ?? 0)) {
          this.lap++;
          emit('lap', { lap: this.lap, total: this.laps, time: this.time });
        }
      }
    }
    this.prevLz = L.lz;

    while (this.nextCp < this.track.checkpoints.length && this.progress >= this.track.checkpoints[this.nextCp].s) {
      this.splits.push(this.time);
      emit('checkpoint', { index: this.nextCp, time: this.time });
      this.nextCp++;
    }
    if (this.progress >= this.track.finish.s && Math.abs(L.lx) < this.road.barrier + 2) {
      this.state = 'finished';
      emit('finish', { time: this.time, splits: this.splits.slice() });
      return;
    }

    // Off-track: too far out into the desert.
    if (Math.abs(L.lx) > this.road.apron - 6 && !v.wrecked) {
      this.offTimer += dt;
      if (this.offTimer > 0.6) { this.offTimer = 0; emit('offtrack', { reason: 'bounds' }); }
    } else this.offTimer = 0;

    // Fell into a dry wash under a jump gap.
    if (v.grounded && v.pos.y < L.yc - 3 && !v.wrecked) {
      this.washTimer += dt;
      if (this.washTimer > 0.45) { this.washTimer = 0; emit('offtrack', { reason: 'wash' }); }
    } else this.washTimer = 0;
  }

  /** Where to put the car after a reset: on the centreline, never on a ramp, with a run-up before gap jumps. */
  respawnPoint(reason = 'manual') {
    // On lap tracks respawn on the CURRENT lap at the wrapped within-lap position.
    if (this.laps > 1) {
      const dist = Math.max(0, this.progress - (this.track.spawn.s ?? 0));
      let s = (reason === 'manual' ? dist - 5 : dist - 20);
      s = ((s % this.lapLength) + this.lapLength) % this.lapLength;
      for (const f of this.track.features) {
        const zoneA = f.s - f.rampLen - (f.kind === 'gap' ? 25 : 5);
        const zoneB = f.s + (f.gap || 0) + (f.landLen || 0) + 5;
        if (s > zoneA && s < zoneB) s = Math.max(0, f.s - f.rampLen - (f.kind === 'gap' ? 230 : 40));
      }
      const fr = this.road.frameAt(s, {});
      return { x: fr.x, y: fr.y + 0.05, z: fr.z, yaw: fr.yaw, s };
    }
    let s = Math.max(this.track.spawn.s ?? 0, this.progress - (reason === 'manual' ? 5 : 20));
    for (const f of this.track.features) {
      const runUp = f.kind === 'gap' ? 230 : 40;
      const zoneA = f.s - f.rampLen - (f.kind === 'gap' ? 25 : 5);
      const zoneB = f.s + (f.gap || 0) + (f.landLen || 0) + 5;
      if (s > zoneA && s < zoneB) s = f.s - f.rampLen - runUp;
    }
    const fr = this.road.frameAt(s, {});
    this.progress = Math.min(this.progress, s + 1);
    return { x: fr.x, y: fr.y + 0.05, z: fr.z, yaw: fr.yaw, s };
  }
}

/** Feature kinds that are jumps (launch ramps). */
const JUMP_KINDS = new Set(['gap', 'kicker']);

/**
 * Summary of a (section of a) built track for the menu, derived from the same data the race uses:
 * length start → finish, gate count, and jumps lying inside that section.
 * @param {{spawn:{s:number}, finish:{s:number}, checkpoints:object[], features:object[]}} track
 * @returns {{lengthM:number, checkpoints:number, jumps:number}}
 */
export function trackInfo(track) {
  const a = track.spawn.s || 0, b = track.finish.s;
  const laps = track.laps || 1;
  return {
    lengthM: laps > 1 ? track.lapLength : b - a,   // per lap on circuits (laps shown separately)
    laps,
    checkpoints: track.checkpoints.length,
    jumps: (track.features || []).filter((f) => JUMP_KINDS.has(f.kind) && f.s > a && f.s < Math.min(b, laps > 1 ? track.lapLength : Infinity)).length,
  };
}

/** 83.456 → "1:23.45". Whole ms first (records store r3(time)), then truncated to hundredths, so the
 *  live run time and the saved best of the same run always print identically (Stage C2 fix). */
export function formatTime(t) {
  if (!Number.isFinite(t) || t <= 0) return '—';
  const cs = Math.floor(Math.round(t * 1000) / 10);
  const m = Math.floor(cs / 6000), s = (cs - m * 6000) / 100;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
