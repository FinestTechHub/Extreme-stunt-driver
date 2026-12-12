/**
 * Ads — promise-based wrapper over the SDK's state-driven advertisement module.
 *
 * Verified SDK v2.5.0 facts:
 *  - showInterstitial(placement?) / showRewarded(placement?) return undefined (NOT promises).
 *  - Outcome is reported through state events on the shared bus:
 *      interstitial_state_changed: loading → opened → closed | failed
 *      rewarded_state_changed:     loading → opened → rewarded → closed | failed
 *  - There is no isInterstitialReady / isRewardedReady. Use isInterstitialSupported /
 *    isRewardedSupported plus the state machine.
 *  - Interstitials fail until GAME_READY was sent and the initial / minimum delays passed.
 *  - Rewards must be granted ONLY after the 'rewarded' state.
 */
import { ADS } from '../config.js';
import { bridgeAdapter } from './BridgeAdapter.js';

class Ads {
  #busy = false;
  #rewardReadyAt = 0;
  #lastInterstitialAt = 0;
  #sessionStart = performance.now();
  #hooks = { onAdStart: () => {}, onAdEnd: () => {} };

  setHooks(hooks) { this.#hooks = { ...this.#hooks, ...hooks }; }

  get busy() { return this.#busy; }
  get isInterstitialSupported() { const a = bridgeAdapter.advertisement; return !!a && a.isInterstitialSupported === true; }
  get isRewardedSupported() { const a = bridgeAdapter.advertisement; return !!a && a.isRewardedSupported === true; }
  get interstitialState() { const a = bridgeAdapter.advertisement; return a ? a.interstitialState : 'unavailable'; }
  get rewardedState() { const a = bridgeAdapter.advertisement; return a ? a.rewardedState : 'unavailable'; }

  /** Show a "watch for coins" button only when it can actually do something. */
  get canOfferReward() {
    if (bridgeAdapter.platformId === 'crazy_games' && !ADS.crazyFullLaunch) return false;
    return this.isRewardedSupported && performance.now() >= this.#rewardReadyAt;
  }

  /** Our own retention policy, layered on top of SDK delays. */
  get interstitialPolicyAllows() {
    const now = performance.now();
    const sessionSec = (now - this.#sessionStart) / 1000;
    const sinceLast = (now - this.#lastInterstitialAt) / 1000;
    return sessionSec >= ADS.minSessionSecondsBeforeInterstitial &&
      (this.#lastInterstitialAt === 0 || sinceLast >= ADS.minSecondsBetweenInterstitials);
  }

  /**
   * @param {string} placement
   * @param {{ignorePolicy?: boolean}} opts ignorePolicy only bypasses OUR policy, never SDK gates.
   * @returns {Promise<'closed'|'failed'|'skipped'>}
   */
  showInterstitial(placement = ADS.interstitialPlacement, opts = {}) {
    if (this.#busy) return Promise.resolve('skipped');
    if (!this.isInterstitialSupported) return Promise.resolve('skipped');
    if (!opts.ignorePolicy && !this.interstitialPolicyAllows) return Promise.resolve('skipped');
    return this.#run('interstitial', placement).then((result) => {
      if (result === 'closed') this.#lastInterstitialAt = performance.now();
      return result;
    });
  }

  /** @returns {Promise<boolean>} true ONLY if the SDK reported the 'rewarded' state. */
  showRewarded(placement = ADS.rewardedPlacement) {
    if (this.#busy || !this.isRewardedSupported) return Promise.resolve(false);
    return this.#run('rewarded', placement).then((r) => {
      if (r !== 'rewarded') return false;
      const now = performance.now();
      this.#rewardReadyAt = now + ADS.rewardedCooldownSec * 1000;
      this.#lastInterstitialAt = now; // never follow a watched ad with a forced one
      return true;
    });
  }

  #run(kind, placement) {
    const ad = bridgeAdapter.advertisement;
    const C = bridgeAdapter.constants;
    if (!ad || !C) return Promise.resolve('failed');

    const eventName = kind === 'interstitial'
      ? C.EVENT_NAME.INTERSTITIAL_STATE_CHANGED
      : C.EVENT_NAME.REWARDED_STATE_CHANGED;
    const S = kind === 'interstitial' ? C.INTERSTITIAL_STATE : C.REWARDED_STATE;

    this.#busy = true;
    this.#hooks.onAdStart(kind);

    return new Promise((resolve) => {
      let rewarded = false;
      let opened = false;
      let done = false;

      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ad.off(eventName, onState);
        this.#busy = false;
        this.#hooks.onAdEnd(kind, result);
        resolve(result);
      };

      const onState = (state) => {
        if (state === S.OPENED) opened = true;
        else if (kind === 'rewarded' && state === S.REWARDED) rewarded = true;
        else if (state === S.CLOSED) finish(rewarded ? 'rewarded' : 'closed');
        else if (state === S.FAILED) finish(rewarded ? 'rewarded' : 'failed');
      };

      // Safety: if the ad never leaves 'loading', release the game.
      const timer = setTimeout(() => { if (!opened) finish(rewarded ? 'rewarded' : 'failed'); }, ADS.loadingTimeoutMs);

      ad.on(eventName, onState);
      try {
        if (kind === 'interstitial') ad.showInterstitial(placement);
        else ad.showRewarded(placement);
      } catch (e) {
        console.warn(`[ESD] show ${kind} threw`, e);
        finish('failed');
      }
    });
  }
}

export const ads = new Ads();
