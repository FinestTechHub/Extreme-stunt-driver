/**
 * Events — Stage C world / event data model (pure data + pure helpers, no DOM, no three.js).
 *
 * World 1 (Desert Canyon) runs on two roads (V2): the ~7.9 km Canyon Grand Run point-to-point
 * and the ~3.2 km Dune Circuit closed loop. Each event is a section / lap count with its own
 * checkpoint gates, mode and three star goals. Events last ~3–5 minutes.
 * Worlds 2–3 are declared for progression gating but have no events until Phase C4.
 *
 * Star goals are evaluated per run and are CUMULATIVE: once a goal has been met it stays met,
 * so the event's stars = number of goals ever achieved (0–3). Goals are ordered easy → hard.
 * Goal types (all except 'finish' also require reaching the finish line within any time limit):
 *   finish                 – reach the finish line
 *   time    {max}          – finish time ≤ max seconds
 *   score   {min}          – total stunt points in the run ≥ min
 *   drift   {min}          – drift points in the run ≥ min
 *   cleanFlips {min}       – clean (non-sloppy) flips landed ≥ min
 *   noWreck                – finish without a single wreck
 */

/** @typedef {{type:string, max?:number, min?:number}} Goal */

export const WORLDS = Object.freeze([
  { id: 'desert', index: 1, name: 'DESERT CANYON', available: true, unlock: null },
  // Phase C4. Declared now so the unlock rule is part of the data model from day one.
  { id: 'neon', index: 2, name: 'NEON CITY', available: false, unlock: { world: 'desert', stars: 9, event: 'dc5' } },
  { id: 'inferno', index: 3, name: 'INFERNO RUSH', available: false, unlock: { world: 'neon', stars: 9, event: 'nc5' } },
]);

/**
 * Reward schema (consumed by the Phase C2 coin economy; NOT paid out in C1):
 *   complete – coins for a finished run (diminishing on repeats, see C2)
 *   perStar  – coins per NEW star (paid once per star, ever)
 *   first    – one-time first-completion bonus
 */
export const EVENTS = Object.freeze([
  {
    id: 'dc1', world: 'desert', n: 1, name: 'Canyon Cruise', mode: 'sprint', difficulty: 1,
    blurb: 'The grand tour, part 1: the first canyons, the south-west sweep and the long southern straight. Eight jumps to learn.',
    track: 'sprint',
    layout: { start: 14, finish: 6600, checkpoints: [480, 1100, 1650, 2200, 2750, 3170, 3850, 4460, 4980, 5500, 6080] },
    bots: 3, rivals: ['rookie', 'average', 'skilled'],
    goals: [{ type: 'finish' }, { type: 'time', max: 225.0 }, { type: 'time', max: 195.0 }],
    timeLimit: 300, reward: { complete: 100, perStar: 65, first: 150 },
  },
  {
    id: 'dc2', world: 'desert', n: 2, name: 'Dune Circuit', mode: 'race', difficulty: 2,
    blurb: 'Three flying laps of the 3.2 km desert speedway. Brake + steer to drift the bowl — style pays.',
    track: 'circuit', laps: 3, lapKm: 3.2,
    layout: { start: 20, finish: 0, checkpoints: [800, 1600, 2400] },
    bots: 4, rivals: ['rookie', 'average', 'elite', 'skilled'],
    goals: [{ type: 'finish' }, { type: 'drift', min: 4500 }, { type: 'time', max: 268.0 }],
    timeLimit: 400, reward: { complete: 125, perStar: 80, first: 190 },
  },
  {
    id: 'dc3', world: 'desert', n: 3, name: 'Stunt Rampage', mode: 'stunt', difficulty: 2,
    blurb: 'Six big jumps from the south-west sweep to the finish: 5.7 km of air time. Flip big, land clean.',
    track: 'sprint',
    layout: { start: 2200, finish: 7900, checkpoints: [2750, 3170, 3850, 4460, 4980, 5500, 6080, 6600, 7200, 7700] },
    bots: 3, rivals: ['rookie', 'average', 'skilled'],
    goals: [{ type: 'finish' }, { type: 'cleanFlips', min: 2 }, { type: 'score', min: 2200 }],
    // 3★ time calibrated: expert autopilot 152.7 s; base 158.2 s; casual players get 2★
    timeLimit: 300, reward: { complete: 125, perStar: 80, first: 190 },
  },
  {
    id: 'dc4', world: 'desert', n: 4, name: 'Canyon Grand Run', mode: 'sprint', difficulty: 3,
    blurb: 'The full 7.9 km point-to-point. Nine jumps, three canyons, one clock. Earn nitro and spend it wisely.',
    track: 'sprint',
    layout: { start: 14, finish: 7900, checkpoints: [480, 1100, 1650, 2200, 2750, 3170, 3850, 4460, 4980, 5500, 6080, 6600, 7200, 7700] },
    layoutKey: 'canyon-grand-1',
    bots: 4, rivals: ['rookie', 'average', 'elite', 'skilled'],
    goals: [{ type: 'finish' }, { type: 'time', max: 264.0 }, { type: 'time', max: 228.0 }],
    timeLimit: 380, reward: { complete: 175, perStar: 110, first: 250 },
  },
  {
    id: 'dc5', world: 'desert', n: 5, name: 'Desert Champion', mode: 'mixed', difficulty: 4,
    blurb: 'The whole desert, flat out. Nine jumps, big scores and a champion’s clock.',
    track: 'sprint',
    layout: { start: 14, finish: 7900, checkpoints: [480, 1100, 1650, 2200, 2750, 3170, 3850, 4460, 4980, 5500, 6080, 6600, 7200, 7700] },
    bots: 5, rivals: ['rookie', 'average', 'skilled', 'elite', 'skilled'],
    goals: [{ type: 'finish' }, { type: 'score', min: 4200 }, { type: 'time', max: 235.0 }],
    timeLimit: 360, reward: { complete: 200, perStar: 125, first: 300 },
  },
]);

export const MODE_LABEL = Object.freeze({ sprint: 'SPRINT', stunt: 'STUNT', mixed: 'SPRINT + STUNT', race: 'CIRCUIT RACE' });

export const eventById = (id) => EVENTS.find((e) => e.id === id) || null;
export const worldById = (id) => WORLDS.find((w) => w.id === id) || null;
export const eventsOfWorld = (worldId) => EVENTS.filter((e) => e.world === worldId).sort((a, b) => a.n - b.n);

/** Stable id for split references / records; changes whenever the gate layout changes. */
export function layoutKey(ev) {
  const L = ev.layout;
  return ev.layoutKey || `${ev.id}:${L.start}-${L.finish}:${L.checkpoints.join(',')}`;
}

const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const n0 = (x) => Math.round(x).toLocaleString('en-US');

/** Short human label for a goal (UI). */
export function goalLabel(g) {
  switch (g.type) {
    case 'finish': return 'Finish the event';
    case 'time': return `Finish in ${fmtT(g.max)}`;
    case 'score': return `Score ${n0(g.min)} stunt pts`;
    case 'drift': return `Drift ${n0(g.min)} pts`;
    case 'cleanFlips': return g.min === 1 ? 'Land a clean flip' : `Land ${g.min} clean flips`;
    case 'noWreck': return 'Finish without wrecking';
    default: return '';
  }
}

/**
 * Evaluate an event's goals for one run.
 * @param {object} ev event
 * @param {{finished:boolean, time:number, points:number, driftPoints:number, cleanFlips:number, wrecks:number}} run
 * @returns {boolean[]} one flag per goal
 */
export function evaluateGoals(ev, run) {
  const fin = !!run.finished && (!ev.timeLimit || run.time <= ev.timeLimit);
  return ev.goals.map((g) => {
    if (!fin) return false;
    switch (g.type) {
      case 'finish': return true;
      case 'time': return run.time <= g.max;
      case 'score': return run.points >= g.min;
      case 'drift': return run.driftPoints >= g.min;
      case 'cleanFlips': return run.cleanFlips >= g.min;
      case 'noWreck': return run.wrecks === 0;
      default: return false;
    }
  });
}

/** Jumps (launch ramps) inside an event's start → finish section. */
export function jumpsInLayout(ev, features) {
  const L = ev.layout;
  return features.filter((f) => (f.kind === 'gap' || f.kind === 'kicker') && f.s > L.start && f.s < L.finish).length;
}


/**
 * Build the race view of the shared track for one event (Race.js consumes it unchanged).
 * @param {{road:object, features:object[]}} track built track (DesertCanyon / buildCanyonSprint)
 */
export function eventTrack(track, ev) {
  const road = track.road, L = ev.layout;
  const laps = ev.laps && track.closed ? ev.laps : 1;
  const lapLen = track.lapLength || road.length;
  const spawnAt = (s) => {
    const f = road.frameAt(laps > 1 ? s % lapLen : s, {});
    return { x: f.x, y: f.y + 0.05, z: f.z, yaw: f.yaw, s: laps > 1 ? s % lapLen : s };
  };
  const cps = laps > 1
    ? L.checkpoints.flatMap((c, ci) => Array.from({ length: laps }, (_, lap) => ({
        index: 0, s: lap * lapLen + c, spawn: spawnAt(c), lap: lap + 1,
      }))).sort((a, b) => a.s - b.s).map((c, i) => ({ ...c, index: i }))
    : L.checkpoints.map((s, i) => ({ index: i, s, spawn: spawnAt(s) }));
  return {
    ...track,
    spawn: spawnAt(L.start),
    checkpoints: cps,
    finish: { s: laps > 1 ? L.start + laps * lapLen : L.finish },
    layoutId: layoutKey(ev),
    event: ev,
    laps, lapLength: lapLen,
  };
}
