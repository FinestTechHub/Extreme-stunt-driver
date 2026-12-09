/**
 * Economy (Stage C2) — coins, event payouts and car purchases. Pure data logic, no DOM:
 * fully covered by tools/sim-test.mjs.
 *
 * Save documents (validated at boot, persisted through core/Save.js):
 *   wallet = { coins, earned, spent, lastRunId,
 *              events: { [eventId]: { first:bool, stars:0..3, finishes:int, day:'YYYY-MM-DD', dayCoins:int } } }
 *   garage = { owned: [carId…], selected: carId }
 *
 * Duplicate-reward rules
 *  - ONE-TIME coins (first-completion bonus, one payment per star) are paid by reconciling the
 *    event's progress (C1 stars / completed flag — already monotonic) against the paid ledger
 *    wallet.events[id].{first,stars}. Paying is idempotent: calling it again pays nothing.
 *  - REPEATABLE coins (completion, performance, personal best) are paid by settleRun() once per
 *    run token. Restarting, reloading or re-opening the results screen cannot pay a run twice.
 *  - Repeatable coins per event are capped per local day; the day never moves backwards (a clock
 *    rewind cannot reset the cap).
 *  - Time-up / unfinished runs pay nothing (stars already earned are kept by Progression).
 */
import { ECONOMY } from '../config.js';
import { EVENTS, evaluateGoals } from './Events.js';
import { CARS, STARTER_CAR, carById } from './Cars.js';

const int = (v, max = ECONOMY.maxCoins) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0; };
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Local calendar day 'YYYY-MM-DD'. */
export function dayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function newLedger() { return { first: false, stars: 0, finishes: 0, day: '', dayCoins: 0 }; }

export function sanitizeWallet(w) {
  const src = w && typeof w === 'object' && !Array.isArray(w) ? w : {};
  const out = {
    coins: src.coins === undefined ? ECONOMY.startCoins : int(src.coins),
    earned: int(src.earned), spent: int(src.spent),
    lastRunId: typeof src.lastRunId === 'string' ? src.lastRunId.slice(0, 64) : '',
    events: {},
  };
  const evs = src.events && typeof src.events === 'object' ? src.events : {};
  for (const ev of EVENTS) {
    const e = evs[ev.id] && typeof evs[ev.id] === 'object' ? evs[ev.id] : {};
    out.events[ev.id] = {
      first: e.first === true, stars: int(e.stars, ev.goals.length), finishes: int(e.finishes),
      day: isDay(e.day) ? e.day : '', dayCoins: int(e.dayCoins),
    };
  }
  return out;
}

export function sanitizeGarage(g) {
  const src = g && typeof g === 'object' && !Array.isArray(g) ? g : {};
  const owned = new Set([STARTER_CAR]);
  if (Array.isArray(src.owned)) for (const id of src.owned) if (carById(id)) owned.add(id);
  const list = CARS.map((c) => c.id).filter((id) => owned.has(id));   // roster order, no duplicates
  return { owned: list, selected: owned.has(src.selected) ? src.selected : STARTER_CAR };
}

function ledger(wallet, id) { return wallet.events[id] || (wallet.events[id] = newLedger()); }
function credit(wallet, n) {
  const add = Math.max(0, Math.min(int(n), ECONOMY.maxCoins - wallet.coins));
  wallet.coins += add; wallet.earned = int(wallet.earned + add);
  return add;
}

/**
 * One-time coins owed for one event's progress (first completion + new stars), paid now.
 * @returns {{first:number, stars:number, starCount:number}}
 */
export function reconcileEvent(wallet, progress, ev) {
  const rec = progress.events[ev.id], L = ledger(wallet, ev.id);
  const out = { first: 0, stars: 0, starCount: 0 };
  if (!rec) return out;
  if (rec.completed && !L.first) { L.first = true; out.first = credit(wallet, ev.reward.first); }
  const have = Math.min(ev.goals.length, int(rec.stars, ev.goals.length));
  if (have > L.stars) { out.starCount = have - L.stars; L.stars = have; out.stars = credit(wallet, out.starCount * ev.reward.perStar); }
  return out;
}

/** Boot-time catch-up for progress earned before the economy existed (or after a crash mid-save). */
export function reconcileAll(wallet, progress) {
  let total = 0;
  for (const ev of EVENTS) { const r = reconcileEvent(wallet, progress, ev); total += r.first + r.stars; }
  return total;
}

/**
 * Pay a finished run. Call AFTER Progression.applyEventResult (stars already updated).
 * @param {object} run  {finished, time, points, driftPoints, cleanFlips, wrecks}
 * @param {{runId:string, today?:string, pb?:boolean}} ctx  pb = beat this event's personal best
 * @returns {{lines:{key:string,label:string,coins:number}[], total:number, capped:boolean, duplicate:boolean, balance:number}}
 */
export function settleRun(wallet, progress, ev, run, ctx) {
  const res = { lines: [], total: 0, capped: false, duplicate: false, balance: wallet.coins };
  if (!ctx || !ctx.runId || ctx.runId === wallet.lastRunId) { res.duplicate = true; return res; }
  wallet.lastRunId = ctx.runId;
  const goals = evaluateGoals(ev, run);
  if (!goals[0]) return res;                                   // time up / not finished: no coins
  const L = ledger(wallet, ev.id), C = ev.reward.complete;
  let today = isDay(ctx.today) ? ctx.today : dayKey();
  if (L.day && today < L.day) today = L.day;                   // clock moved backwards: keep the cap
  if (today !== L.day) { L.day = today; L.dayCoins = 0; }

  const firstFinish = L.finishes === 0;
  const met = goals.filter(Boolean).length;
  const wants = [
    ['complete', firstFinish ? 'COMPLETION' : 'REPLAY', firstFinish ? C : Math.round(C * ECONOMY.replayFactor)],
    ['perf', `PERFORMANCE ${met}/${goals.length}`, Math.round(C * ECONOMY.perfPerGoal * met)],
    ['pb', 'PERSONAL BEST', !firstFinish && ctx.pb ? Math.round(C * ECONOMY.pbFactor) : 0],
  ];
  let room = Math.max(0, Math.round(C * ECONOMY.dailyCapFactor) - L.dayCoins);
  for (const [key, label, want] of wants) {
    if (want <= 0) continue;
    const pay = Math.min(want, room);
    if (pay < want) res.capped = true;
    room -= pay;
    if (pay > 0) { const got = credit(wallet, pay); L.dayCoins += got; res.lines.push({ key, label, coins: got }); }
  }
  L.finishes += 1;

  const one = reconcileEvent(wallet, progress, ev);
  if (one.first) res.lines.push({ key: 'first', label: 'FIRST COMPLETION', coins: one.first });
  if (one.stars) res.lines.push({ key: 'stars', label: `NEW STAR${one.starCount > 1 ? 'S' : ''} ×${one.starCount}`, coins: one.stars });
  res.total = res.lines.reduce((s, l) => s + l.coins, 0);
  res.balance = wallet.coins;
  return res;
}

/** Reward preview for the event list: what is still on the table. */
export function rewardPreview(wallet, progress, ev) {
  const L = wallet.events[ev.id] || newLedger(), rec = progress.events[ev.id];
  const C = ev.reward.complete;
  const starsLeft = ev.goals.length - Math.max(L.stars, rec ? rec.stars : 0);
  const today = dayKey();
  const usedToday = L.day === today ? L.dayCoins : 0;
  return {
    first: L.first ? 0 : ev.reward.first,
    complete: L.finishes === 0 ? C : Math.round(C * ECONOMY.replayFactor),
    perStar: ev.reward.perStar, starsLeft, starCoins: starsLeft * ev.reward.perStar,
    capLeft: Math.max(0, Math.round(C * ECONOMY.dailyCapFactor) - usedToday),
  };
}

/**
 * Car state for the garage.
 * @returns {'selected'|'owned'|'buy'|'poor'|'locked'}
 */
export function carState(wallet, garage, car, totalStars) {
  if (garage.selected === car.id) return 'selected';
  if (garage.owned.includes(car.id)) return 'owned';
  if (totalStars < car.stars) return 'locked';
  return wallet.coins >= car.price ? 'buy' : 'poor';
}

/**
 * Buy a car — validated and atomic (either everything changes or nothing does).
 * The caller commits the save immediately on success.
 * @returns {{ok:boolean, reason?:'unknown'|'owned'|'locked'|'coins', need?:number, balance:number}}
 */
export function buyCar(wallet, garage, carId, totalStars) {
  const car = carById(carId);
  if (!car) return { ok: false, reason: 'unknown', balance: wallet.coins };
  if (garage.owned.includes(car.id)) return { ok: false, reason: 'owned', balance: wallet.coins };
  if (totalStars < car.stars) return { ok: false, reason: 'locked', need: car.stars - totalStars, balance: wallet.coins };
  if (!(wallet.coins >= car.price)) return { ok: false, reason: 'coins', need: car.price - wallet.coins, balance: wallet.coins };
  wallet.coins -= car.price;
  wallet.spent = int(wallet.spent + car.price);
  garage.owned = CARS.map((c) => c.id).filter((id) => id === car.id || garage.owned.includes(id));
  return { ok: true, balance: wallet.coins };
}

/** Select an owned car. */
export function selectCar(garage, carId) {
  if (!garage.owned.includes(carId)) return false;
  garage.selected = carId;
  return true;
}

