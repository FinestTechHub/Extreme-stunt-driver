/**
 * Progression — event unlocking, cumulative star goals and per-event records.
 * Pure logic over the save's `progress` object (persisted by Save.js; no backend, no DOM).
 *
 * progress = {
 *   v: 1,
 *   selected: 'dc1',                 // last selected event
 *   events: { [eventId]: {
 *     goals: boolean[],              // cumulative: a goal once met stays met
 *     stars: number,                 // = goals met (0–3)
 *     completed: boolean,            // finished at least once (within the time limit)
 *     runs: number, finishes: number,
 *     pb: { ...Records.applyRun fields: canyonBest, canyonSplits, canyonLayout, canyonBestStunt, … }
 *   } }
 * }
 */
import { EVENTS, WORLDS, eventById, eventsOfWorld, evaluateGoals, layoutKey, worldById } from './Events.js';

export const PROGRESS_VERSION = 1;

const num = (x) => { const n = Number(x); return Number.isFinite(n) && n >= 0 ? n : 0; };
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

export function newEventRecord(ev) {
  return { goals: ev.goals.map(() => false), stars: 0, completed: false, runs: 0, finishes: 0, pb: {} };
}

/** Records fields kept from Records.applyRun (numbers), plus splits/layout. */
const PB_NUM = ['canyonBest', 'canyonBestStunt', 'canyonBestDriftRun', 'canyonBestCombo', 'canyonTopSpeed', 'nitroUses',
  'lastTime', 'lastStunt', 'lastDrift', 'races'];

function cleanPb(pb) {
  const out = {};
  if (!isObj(pb)) return out;
  for (const k of PB_NUM) if (k in pb) out[k] = num(pb[k]);
  if (Array.isArray(pb.canyonSplits)) out.canyonSplits = pb.canyonSplits.map(num);
  if (typeof pb.canyonLayout === 'string') out.canyonLayout = pb.canyonLayout.slice(0, 80);
  return out;
}

/**
 * Normalise (and if needed create / migrate) the progress document. Never throws; corrupt
 * or unknown data is dropped. (`stats` is kept in the signature for compatibility.)
 */
export function sanitizeProgress(p, stats = null) {
  const src = isObj(p) ? p : {};
  const out = { v: PROGRESS_VERSION, selected: eventById(src.selected) ? src.selected : EVENTS[0].id, events: {} };
  const evs = isObj(src.events) ? src.events : {};
  for (const ev of EVENTS) {
    const r = evs[ev.id];
    const rec = newEventRecord(ev);
    if (isObj(r)) {
      rec.goals = ev.goals.map((_, i) => !!(Array.isArray(r.goals) && r.goals[i]));
      rec.completed = !!r.completed || rec.goals[0] && ev.goals[0].type === 'finish';
      rec.runs = Math.floor(num(r.runs));
      rec.finishes = Math.floor(num(r.finishes));
      rec.pb = cleanPb(r.pb);
    }
    // V2: when an event's layout changed (new road / gates), the stored personal best and
    // split references are for another road — drop them. Stars, goals and counters carry over.
    const key = layoutKey(ev);
    if (rec.pb.canyonLayout && rec.pb.canyonLayout !== key) {
      // Rebuild in canonical key order (old splits dropped) so a re-sanitise round-trips byte-identically.
      const { canyonSplits, ...rest } = rec.pb;
      rec.pb = cleanPb({ ...rest, canyonBest: 0, canyonBestStunt: 0, canyonBestDriftRun: 0, canyonBestCombo: 0, canyonLayout: key });
    }
    rec.stars = rec.goals.filter(Boolean).length;
    out.events[ev.id] = rec;
  }
  out.migrated = true;
  return out;
}

export const record = (progress, id) => progress.events[id];

export function worldStats(progress, worldId) {
  const evs = eventsOfWorld(worldId);
  let stars = 0, completed = 0, maxStars = 0;
  for (const ev of evs) {
    const r = progress.events[ev.id];
    maxStars += ev.goals.length;
    if (!r) continue;
    stars += r.stars;
    if (r.completed) completed++;
  }
  return { stars, maxStars, completed, total: evs.length, pct: maxStars ? Math.round((stars / maxStars) * 100) : 0 };
}

export function totals(progress) {
  let stars = 0, maxStars = 0, completed = 0;
  for (const ev of EVENTS) {
    const r = progress.events[ev.id];
    maxStars += ev.goals.length;
    if (r) { stars += r.stars; if (r.completed) completed++; }
  }
  return { stars, maxStars, completed, total: EVENTS.length };
}

export function worldUnlocked(progress, world) {
  if (!world || !world.available) return false;
  const u = world.unlock;
  if (!u) return true;
  const ws = worldStats(progress, u.world);
  const evOk = !u.event || !!(progress.events[u.event] && progress.events[u.event].completed);
  return ws.stars >= u.stars && evOk;
}

/** Event N of a world unlocks when event N−1 has at least one star. */
export function isUnlocked(progress, ev) {
  if (!ev || !worldUnlocked(progress, worldById(ev.world))) return false;
  if (ev.n === 1) return true;
  const prev = eventsOfWorld(ev.world).find((e) => e.n === ev.n - 1);
  return !!prev && (progress.events[prev.id]?.stars || 0) >= 1;
}

/** Plain-language requirement for a locked event. */
export function unlockHint(progress, ev) {
  const w = worldById(ev.world);
  if (!w.available) return 'Coming soon';
  if (!worldUnlocked(progress, w)) return `Earn ${w.unlock.stars}★ in ${worldById(w.unlock.world).name}`;
  const prev = eventsOfWorld(ev.world).find((e) => e.n === ev.n - 1);
  return prev ? `Earn 1★ in ${prev.name}` : '';
}

/** Next event in sequence (same world, else first event of the next world). */
export function nextEvent(ev) {
  const same = eventsOfWorld(ev.world).find((e) => e.n === ev.n + 1);
  if (same) return same;
  const w = worldById(ev.world);
  const nw = WORLDS.find((x) => x.index === w.index + 1);
  return nw ? eventsOfWorld(nw.id)[0] || null : null;
}

/** First unlocked event that still has stars to win, else the last unlocked one. */
export function recommendedEvent(progress) {
  const open = EVENTS.filter((e) => isUnlocked(progress, e));
  return open.find((e) => progress.events[e.id].stars < e.goals.length) || open[open.length - 1] || EVENTS[0];
}

/**
 * Apply one run of `ev` (mutates progress). Goals are OR-ed into the record (never lost).
 * @param {{finished:boolean, time:number, points:number, driftPoints:number, cleanFlips:number, wrecks:number}} run
 */
export function applyEventResult(progress, ev, run) {
  const rec = progress.events[ev.id] || (progress.events[ev.id] = newEventRecord(ev));
  const next = nextEvent(ev);
  const nextWasOpen = next ? isUnlocked(progress, next) : false;
  const goals = evaluateGoals(ev, run);
  const starsBefore = rec.stars;
  const newGoals = [];
  goals.forEach((ok, i) => { if (ok && !rec.goals[i]) { rec.goals[i] = true; newGoals.push(i); } });
  rec.stars = rec.goals.filter(Boolean).length;
  rec.runs += 1;
  const finished = !!run.finished && (!ev.timeLimit || run.time <= ev.timeLimit);
  const firstCompletion = finished && !rec.completed;
  if (finished) { rec.finishes += 1; rec.completed = true; }
  const nextUnlocked = next && !nextWasOpen && isUnlocked(progress, next) ? next : null;
  return { goals, newGoals, starsBefore, starsAfter: rec.stars, finished, firstCompletion, nextUnlocked, next };
}
