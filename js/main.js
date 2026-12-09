/**
 * Boot sequence
 *  1. Initialize Playgama Bridge (never blocks forever; falls back to offline)
 *  2. Load save (bridge.storage → localStorage fallback)
 *  3. Build renderer / world / car while reporting loading progress to the SDK
 *  4. Show the menu, render the first frame, then send GAME_READY exactly once
 */
import { GAME } from './config.js';
import { bridgeAdapter } from './platform/BridgeAdapter.js';
import { save } from './core/Save.js';
import { UI } from './ui/UI.js';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

async function boot() {
  const ui = new UI();
  const progress = async (pct, label) => {
    ui.bootProgress(pct, label);
    bridgeAdapter.setLoadingProgress(pct);
    await nextFrame();
  };

  ui.bootProgress(4, 'Connecting…');
  await bridgeAdapter.init();
  await progress(15, 'Loading save…');
  await save.load();
  await progress(30, 'Starting engine…');

  if (!webglAvailable()) {
    ui.bootError('Your browser or device does not support WebGL, which EXTREME STUNT DRIVER needs. Please try an up-to-date Chrome, Edge, Firefox or Safari.');
    await bridgeAdapter.gameReady(); // reveal the message instead of an endless loader
    return;
  }

  try {
    const { Game } = await import('./core/Game.js');
    const game = new Game(ui, document.getElementById('game'));
    await game.build(progress);

    game.start();
    await nextFrame();
    await nextFrame();
    ui.hide('boot');
    await bridgeAdapter.gameReady();
    window.__esd = { version: GAME.version, platform: bridgeAdapter.platformId };
  } catch (err) {
    console.error('[ESD] Boot failed', err);
    ui.bootError(`Something went wrong while starting the game. Please reload the page.\n(${err && err.message ? err.message : err})`);
    await bridgeAdapter.gameReady();
  }
}

boot();
