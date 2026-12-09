/**
 * Fixed-timestep loop with render interpolation.
 * Physics runs at PHYSICS.fixedDt regardless of display refresh (30/60/90/120 Hz).
 */
import { PHYSICS } from '../config.js';

export class Loop {
  #acc = 0;
  #last = 0;
  #raf = 0;
  #running = false;

  /**
   * @param {(dt:number)=>void} update fixed-step simulation
   * @param {(alpha:number, frameDt:number)=>void} render
   */
  constructor(update, render) {
    this.update = update;
    this.render = render;
    this.simulate = true;
    this.frameMs = 16.7; // smoothed frame time for diagnostics/adaptive quality
    this.tick = this.tick.bind(this);
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#last = performance.now();
    this.#raf = requestAnimationFrame(this.tick);
  }

  stop() {
    this.#running = false;
    cancelAnimationFrame(this.#raf);
  }

  /** Drop accumulated time (after pauses) so the sim does not fast-forward. */
  resetClock() {
    this.#acc = 0;
    this.#last = performance.now();
  }

  tick(now) {
    if (!this.#running) return;
    this.#raf = requestAnimationFrame(this.tick);
    let frameDt = (now - this.#last) / 1000;
    this.#last = now;
    if (frameDt < 0) frameDt = 0;
    this.frameMs += (frameDt * 1000 - this.frameMs) * 0.08;
    frameDt = Math.min(frameDt, PHYSICS.maxFrameDt);

    const dt = PHYSICS.fixedDt;
    if (this.simulate) {
      this.#acc += frameDt;
      let steps = 0;
      while (this.#acc >= dt && steps < PHYSICS.maxSubSteps) {
        this.update(dt);
        this.#acc -= dt;
        steps++;
      }
      if (steps === PHYSICS.maxSubSteps) this.#acc = 0;
    } else {
      this.#acc = 0;
    }
    this.render(this.simulate ? this.#acc / dt : 1, frameDt);
  }
}
