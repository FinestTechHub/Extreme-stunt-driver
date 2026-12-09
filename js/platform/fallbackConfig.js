/**
 * Fallback Bridge options.
 *
 * Verified SDK v2.5.0 behaviour: `bridge.initialize(options)` first fetches
 * `./playgama-bridge-config.json`. The `options` object is used as the config
 * ONLY if that fetch or JSON parse fails. Keep this object identical to
 * playgama-bridge-config.json so behaviour never diverges.
 */
export const FALLBACK_BRIDGE_CONFIG = Object.freeze({
  debug: false,
  game: { adaptToSafeArea: false },
  device: {
    supportedOrientations: ['landscape'],
    useBuiltInOrientationPopup: false,
  },
  advertisement: {
    initialInterstitialDelay: 180,
    minimumDelayBetweenInterstitial: 90,
    interstitial: {
      placementFallback: 'between_runs',
      autoShow: [],
    },
    rewarded: {
      placementFallback: 'reward',
    },
    banner: {
      disable: true,
    },
  },
});
