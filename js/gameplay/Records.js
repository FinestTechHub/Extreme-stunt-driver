/**
 * Records — personal bests and previous-run comparison for a finished run.
 * Pure logic over the save's `stats` object (persisted by Save.js; no backend).
 */

const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Apply a finished run to `stats` (mutates) and describe what changed.
 * @param {object} st save.data.stats
 * @param {{time:number, splits:number[], points:number, driftPoints:number, bestCombo:number, topSpeed:number, bestAir:number, nitroUses:number, prevBestAir?:number}} run
 * @param {string} layoutId current track layout (split references from another layout are ignored)
 */
export function applyRun(st, run, layoutId) {
  const prevBest = st.canyonBest > 0 ? st.canyonBest : 0;
  const prevRun = st.lastTime > 0 ? { time: st.lastTime, stunt: st.lastStunt || 0, drift: st.lastDrift || 0 } : null;
  const prevStunt = st.canyonBestStunt || 0, prevDrift = st.canyonBestDriftRun || 0;
  const prevTop = st.canyonTopSpeed || 0, prevAir = run.prevBestAir ?? (st.bestAir || 0);
  const kmh = Math.round(run.topSpeed * 3.6);

  const pbTime = !(prevBest > 0) || run.time < prevBest;
  const pbStunt = run.points > 0 && run.points > prevStunt;
  const pbDrift = run.driftPoints > 0 && run.driftPoints > prevDrift;
  const pbTop = kmh > prevTop;

  st.races = (st.races || 0) + 1;
  if (pbTime) {
    st.canyonBest = r3(run.time);
    st.canyonSplits = run.splits.map(r3);
    st.canyonLayout = layoutId;
  } else if (st.canyonLayout !== layoutId) {
    // Old-layout splits are meaningless now; adopt this run's splits as the reference.
    st.canyonSplits = run.splits.map(r3);
    st.canyonLayout = layoutId;
  }
  if (pbStunt) st.canyonBestStunt = run.points;
  if (pbDrift) st.canyonBestDriftRun = run.driftPoints;
  st.canyonBestCombo = Math.max(st.canyonBestCombo || 0, run.bestCombo);
  st.canyonTopSpeed = Math.max(prevTop, kmh);
  st.nitroUses = (st.nitroUses || 0) + run.nitroUses;
  st.lastTime = r3(run.time); st.lastStunt = run.points; st.lastDrift = run.driftPoints;

  const gapToBest = prevBest > 0 ? run.time - prevBest : 0;
  const vsPrev = prevRun ? run.time - prevRun.time : null;
  let encourage;
  if (pbTime && prevBest > 0) encourage = `New record by ${(-gapToBest).toFixed(2)} s — the canyon is yours.`;
  else if (pbTime) encourage = 'First time on the board. Now go beat it.';
  else if (gapToBest < 1) encourage = `So close — just ${gapToBest.toFixed(2)} s off your best.`;
  else if (vsPrev !== null && vsPrev < 0) encourage = `${(-vsPrev).toFixed(2)} s faster than your last run. Keep pushing.`;
  else if (pbStunt) encourage = 'Stunt record! Chain flips and drifts for more nitro.';
  else encourage = 'Hit the ramps flat out and chain clean flips to fill your nitro.';

  return { pbTime, pbStunt, pbDrift, pbTop, pbAir: run.bestAir > prevAir + 1e-9 && run.bestAir >= 0.5,
    prevBest, prevRun, prevStunt, prevDrift, gapToBest, vsPrev, encourage, kmh };
}

/** Split reference times for the current layout, or null. */
export function splitRefs(st, layoutId) {
  return st.canyonLayout === layoutId && Array.isArray(st.canyonSplits) ? st.canyonSplits : null;
}
