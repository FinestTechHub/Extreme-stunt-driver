/**
 * Game — state machine and orchestration.
 *
 * States: 'menu' → 'driving' ⇄ 'paused' → 'menu'; 'menu' ⇄ 'events' (Stage C1), 'menu' ⇄ 'garage' (Stage C2)
 * Suspension (independent of state): platform pause, ads, hidden tab,
 * portrait orientation, WebGL context loss. While suspended nothing is
 * simulated or rendered and audio is muted.
 */
import * as THREE from '../../vendor/three.module.min.js';
import { GAME, NITRO } from '../config.js';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
import { bridgeAdapter } from '../platform/BridgeAdapter.js';
import { ads } from '../platform/Ads.js';
import { ADS } from '../config.js';
import { save } from './Save.js';
import { Loop } from './Loop.js';
import { Input } from './Input.js';
import { AudioEngine } from './Audio.js';
import { CameraRig } from './CameraRig.js';
import { RenderContext } from './Renderer.js';
import { createDesertCanyon } from '../world/DesertCanyon.js';
import { loadSky } from '../world/Sky.js';
import { createCar } from '../vehicle/CarFactory.js';
import { loadCarModel } from '../vehicle/CarModel.js';
import { Race, formatTime, trackInfo } from '../gameplay/Race.js';
import { Vehicle } from '../vehicle/Vehicle.js';
import { CarShadow, SkidMarks, TireSmoke, SpeedLines, buildShowroomStage } from '../vehicle/Effects.js';
import { Onboarding } from '../gameplay/Onboarding.js';
import { StuntSystem } from '../gameplay/Stunts.js';
import { applyRun, splitRefs } from '../gameplay/Records.js';
import { Bot, gridSlots, placeLabel, playerPlace, rubberK } from '../gameplay/Ai.js';
import { MODE_LABEL, eventById, eventTrack, eventsOfWorld, goalLabel, jumpsInLayout, worldById } from '../gameplay/Events.js';
import { applyEventResult, isUnlocked, nextEvent, recommendedEvent, sanitizeProgress, totals, unlockHint, worldStats } from '../gameplay/Progression.js';
import { CARS, STARTER_CAR, carById, carSpec, carStats } from '../gameplay/Cars.js';
import { buyCar, carState, dayKey, reconcileAll, rewardPreview, sanitizeGarage, sanitizeWallet, selectCar, settleRun } from '../gameplay/Economy.js';

const _pos = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0), _qY = new THREE.Quaternion();
const _quat = new THREE.Quaternion();
const _w = new THREE.Vector3();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _n = new THREE.Vector3();
const _vel = new THREE.Vector3();
/** Tyre contact points in car-local space (rear L, rear R, front L, front R). */
const CONTACTS = [[0.82, 0, -1.3], [-0.82, 0, -1.3], [0.82, 0, 1.3], [-0.82, 0, 1.3]];
const _contacts = CONTACTS.map(() => new THREE.Vector3());
const _botPos = new THREE.Vector3();   // V3: bot rig interpolation (never touches the camera's _pos/_quat)
const _botQuat = new THREE.Quaternion();
/** Input after the finish line: lift off and brake gently to a stop. */
const COAST = { steer: 0, throttle: 0, brake: 0.35, handbrake: false, stunt: 0 };

export class Game {
  state = 'boot';
  #suspend = new Set();
  #dirty = true;
  #respawning = false;
  #wreckTimer = null;
  #settingsReturn = 'menu';
  #pausedByRotate = false;
  #time = 0;
  #smokeH = 0;
  #hitStop = 0;     // s of real time left in the current time-scale punch
  #hitScale = 1;
  #slowAcc = 0;
  #wasGrounded = true;
  #airAtStart = 0;
  #evRun = { cleanFlips: 0, wrecks: 0 }; // per-run counters for star goals (Stage C)
  #limitWarned = false;
  #briefTimer = null;
  // Stage C2: run tokens (one payout per run), lazily loaded car models, garage preview.
  #session = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  #runSeq = 0;
  #runId = '';
  #carOpts = null;
  #carCache = new Map();   // id → Promise<car rig>
  #carRigs = new Map();    // id → resolved rig
  #carId = '';
  // V3: AI opponents — created per race, rigs cached across races.
  #bots = [];
  #botPlace = 0;
  #placeTick = -1;
  #mapTick = -1;
  #mapTf = null;
  #mapStart = null;
  #menuQuat = null;   // V4: garage turntable rotates vehicle.quat — restore for the menu scene
  #previewId = '';
  #previewTok = 0;
  #bootCoins = 0;

  /** @param {import('../ui/UI.js').UI} ui */
  constructor(ui, canvas) {
    this.ui = ui;
    this.canvas = canvas;
    this.input = new Input();
    this.audio = new AudioEngine();
    this.isMobile = bridgeAdapter.isMobile;
  }

  /** Build everything. `progress(pct, label)` is awaited between heavy steps. */
  async build(progress) {
    this.gfx = new RenderContext(this.canvas, { isMobile: this.isMobile });
    this.scene = new THREE.Scene();
    this.camera = this.gfx.camera;
    this.rig = new CameraRig(this.camera);
    await progress(45, 'Painting the sky…');

    const t0 = performance.now();
    // Asset resolution follows the tier the player will start on (saved setting, else auto-detect).
    const q = save.data.settings.quality;
    const startTier = q && q !== 'auto' ? q : this.gfx.autoTier;
    const low = startTier === 'low';
    try {
      this.sky = await loadSky(this.gfx.renderer, { high: startTier === 'high' });
    } catch (e) {
      console.warn('[ESD] HDRI sky failed to load, using the procedural sky', e);
      this.sky = null;
    }
    this.track = await createDesertCanyon({
      aniso: this.gfx.maxAnisotropy, tier: this.gfx.tier, sky: this.sky, texMax: low ? 512 : 0,
      onMaterialsChanged: () => this.scene.traverse((m) => { if (m.material) m.material.needsUpdate = true; }),
    });
    this.scene.add(this.track.group);
    this.scene.fog = this.track.fog;
    this.scene.background = this.sky ? this.sky.background : new THREE.Color(this.track.fog.color);
    if (this.sky) this.scene.environment = this.sky.environment;
    this.rig.surfaces = this.track.set; // camera clearance / occlusion queries
    this.race = new Race(this.track);
    await progress(68, 'Rolling out the car…');

    // Stage C2: only the selected car's model is loaded at boot; others load on demand in the garage.
    save.data.wallet = sanitizeWallet(save.data.wallet);
    save.data.garage = sanitizeGarage(save.data.garage);
    const carId = save.data.garage.selected;
    const spec = carSpec(carId);
    this.#carOpts = { aniso: this.gfx.maxAnisotropy, quality: startTier, texMax: low ? 512 : 0 };
    let rig, shown = carId;
    try { rig = await this.#loadCar(carId); } catch (e) { rig = await this.#loadCar(STARTER_CAR); shown = STARTER_CAR; }
    this.car = rig; this.#carId = shown;
    this.scene.add(this.car.root);
    this.loadStats = { buildMs: Math.round(performance.now() - t0), trackTris: this.track.stats.tris, carTris: this.car.stats ? this.car.stats.triangles : 0 };
    this.shadow = new CarShadow(this.scene);
    this.#stage = buildShowroomStage();
    this.scene.add(this.#stage);
    this.skids = new SkidMarks(this.scene, 700);
    this.smoke = new TireSmoke(this.scene, 200);
    this.scene.add(this.camera); // camera-attached FX (nitro speed lines)
    this.speedLines = new SpeedLines(this.camera, low ? 28 : 44);
    this.stunts = new StuntSystem();
    this.stunts.onEvent = (type, d) => this.#stuntEvent(type, d);
    this.vehicle = new Vehicle(spec, this.track.set);
    this.vehicle.reset(this.track.spawn);
    this.#wireVehicleEvents();
    this.onboarding = new Onboarding(this);

    this.gfx.onTierChange = (tier) => {
      this.track.setTier(tier, this.gfx.renderer);
      this.smoke.density = tier.id === 'low' ? 0.5 : tier.id === 'medium' ? 0.8 : 1;
      this.#dirty = true;
    };
    this.gfx.setQuality(save.data.settings.quality);
    this.input.setSteeringMode(save.data.settings.steering);
    this.audio.setMuted('setting', !save.data.settings.sound);
    await progress(84, 'Warming up shaders…');

    this.#syncCarVisual(1);
    this.rig.update(1, this.vehicle.pos, this.vehicle);
    this.gfx.renderer.compile(this.scene, this.camera);
    this.loop = new Loop((dt) => this.#update(dt), (a, fdt) => this.#render(a, fdt));

    this.#wireUI();
    this.#wirePlatform();
    this.ui.syncSettings(save.data.settings);
    this.ui.setStats(save.data.stats);
    save.data.progress = sanitizeProgress(save.data.progress, save.data.stats);
    // One-time coins for progress that exists but was never paid (pre-C2 saves); idempotent.
    this.#bootCoins = reconcileAll(save.data.wallet, save.data.progress);
    const P = save.data.progress, pre = eventById(P.selected);
    this.#selectEvent(pre && isUnlocked(P, pre) ? pre : recommendedEvent(P));
    save.commit();
    this.ui.setFooter(GAME.version, bridgeAdapter.platformId);
    // V3: warm the rival-car cache in the background so race starts never hitch.
    for (const c of CARS) if (c.id !== save.data.garage.selected) this.#loadCar(c.id).catch(() => {});
    await progress(95, 'Ready');
  }

  start() {
    this.enterMenu();
    this.loop.start();
    this.#checkOrientation();
  }

  // ---------------------------------------------------------------- states
  enterMenu() {
    this.state = 'menu';
    clearTimeout(this.#wreckTimer);
    this.input.setEnabled(false);
    this.ui.hide('hud'); this.ui.hide('pause'); this.ui.hide('settings');
    this.ui.setTouchVisible(false);
    this.ui.setAir(false, 0);
    this.ui.setDrift(false);
    this.ui.setAirborne(false);
    this.onboarding && this.onboarding.stop();
    this.skids && this.skids.clear();
    this.ui.hide('events');
    this.ui.show('menu');
    this.ui.setStats(save.data.stats);
    this.#refreshMenu();
    this.ui.setCoins(save.data.wallet.coins);
    this.ui.setMenuCar(carById(save.data.garage.selected).name);
    if (this.#bootCoins > 0) {
      const n = this.#bootCoins; this.#bootCoins = 0;
      setTimeout(() => this.ui.notify(`+${n.toLocaleString('en-US')} COINS`, { tier: 2, cls: 'gold', sub: 'FOR STARS YOU ALREADY EARNED' }), 600);
      this.ui.setCoins(save.data.wallet.coins, true);
    }
    this.ui.hide('results');
    this.ui.setCountdown('');
    this.ui.setBrief('');
    this.#clearBots();
    this.ui.clearMap();
    this.ui.setLights(0);
    this.vehicle.reset(this.eventTrack ? this.eventTrack.spawn : this.track.spawn);
    this.race.reset();
    this.rig.mode = 'orbit';
    this.loop && (this.loop.simulate = false);
    this.audio.setMuted('pause', false);
    bridgeAdapter.gameplayStop();
    this.#dirty = true;
  }

  // ------------------------------------------------------------ events (Stage C)
  /** Make `ev` the active event: race view of the shared road, gates moved to its section. */
  #selectEvent(ev) {
    this.event = ev;
    this.track.use(ev.track || 'sprint');                     // V2: sprint road or circuit
    this.vehicle.surfaces = this.track.set;                   // physics follows the active road
    this.rig.surfaces = this.track.set;
    this.eventTrack = eventTrack(this.track, ev);
    this.race = new Race(this.eventTrack);
    if (this.track.gates && this.track.gates.setLayout) {
      // Lap tracks draw the finish banner ON the start line; gate positions stay within-lap.
      const gl = this.track.closed && ev.laps ? { start: ev.layout.start, finish: ev.layout.start, checkpoints: ev.layout.checkpoints } : ev.layout;
      this.track.gates.setLayout(gl);
    }
    save.data.progress.selected = ev.id;
    this.#refreshMenu();
    if (this.state === 'menu' || this.state === 'events' || !this.state) {
      this.vehicle.reset(this.eventTrack.spawn);
      this.#syncCarVisual(1);
    }
    this.#dirty = true;
  }

  #refreshMenu() {
    if (!this.event) return;
    const ev = this.event, P = save.data.progress;
    this.ui.setProgress(worldStats(P, ev.world));
    this.ui.setMenuEvent({ kicker: `EVENT ${String(ev.n).padStart(2, '0')} · ${MODE_LABEL[ev.mode]}`, name: ev.name });
    this.ui.setTrackInfo(trackInfo(this.eventTrack));
  }

  openEvents() {
    if (this.state !== 'menu') return;
    this.state = 'events';
    this.ui.hide('menu');
    this.ui.show('events');
    this.#renderEvents();
  }

  closeEvents() {
    if (this.state !== 'events') return;
    this.state = 'menu';
    this.ui.hide('events');
    this.ui.show('menu');
    this.#refreshMenu();
  }

  #renderEvents(note = '') {
    const P = save.data.progress, w = worldById(this.event.world), rec = recommendedEvent(P);
    const evs = eventsOfWorld(w.id).map((ev) => {
      const r = P.events[ev.id], open = isUnlocked(P, ev), L = ev.layout;
      const pb = r.pb || {};
      const best = ev.mode === 'stunt'
        ? (pb.canyonBestStunt > 0 ? `BEST ${Math.round(pb.canyonBestStunt).toLocaleString('en-US')} PTS` : '')
        : (pb.canyonBest > 0 ? `BEST ${formatTime(pb.canyonBest)}` : '');
      const jumps = jumpsInLayout(ev, this.track.features);
      return {
        id: ev.id, n: ev.n, name: ev.name, mode: ev.mode, modeLabel: MODE_LABEL[ev.mode], difficulty: ev.difficulty,
        meta: (ev.lapKm && ev.laps > 1
          ? `${(ev.lapKm * ev.laps).toFixed(1)} KM • ${ev.laps} LAPS`
          : `${((L.finish - L.start) / 1000).toFixed(1)} KM • ${L.checkpoints.length} CHECKPOINTS • ${jumps} ${jumps === 1 ? 'JUMP' : 'JUMPS'}`) + (ev.timeLimit ? ` • ${ev.timeLimit}s LIMIT` : ''),
        goals: ev.goals.map((g, i) => ({ label: goalLabel(g), done: !!r.goals[i] })),
        stars: r.stars, unlocked: open, hint: open ? '' : unlockHint(P, ev), best, recommended: ev.id === rec.id,
        reward: this.#rewardText(ev),
      };
    });
    const sel = this.event, open = isUnlocked(P, sel);
    this.ui.renderEvents({
      world: w, stats: worldStats(P, w.id), events: evs, selected: sel.id, canStart: open,
      blurb: note || `${sel.name.toUpperCase()} — ${sel.blurb}  ${this.#rewardDetail(sel)}`,
    });
  }

  #onEventTap(id) {
    const ev = eventById(id), P = save.data.progress;
    if (!ev || this.state !== 'events') return;
    if (!isUnlocked(P, ev)) { this.#renderEvents(`LOCKED — ${unlockHint(P, ev)}`); this.audio.playDenied(); return; }
    if (ev !== this.event) { this.#selectEvent(ev); save.commit(); }
    this.#renderEvents();
  }

  /** Short reward line for an event card. */
  #rewardText(ev) {
    const R = rewardPreview(save.data.wallet, save.data.progress, ev);
    const star = R.starsLeft > 0 ? ` · +${R.perStar}/★` : '';
    return `+${R.complete + R.first}${R.complete < ev.reward.complete ? ' REPLAY' : ''}${star}`;
  }
  /** Full reward breakdown for the selected event (event-list footer). */
  #rewardDetail(ev) {
    const R = rewardPreview(save.data.wallet, save.data.progress, ev);
    const parts = [`Finish ${R.complete}`];
    if (R.first) parts.push(`first clear +${R.first}`);
    if (R.starsLeft) parts.push(`each new star +${R.perStar}`);
    parts.push(R.capLeft > 0 ? `replays up to ${R.capLeft} more today` : 'replay coins maxed for today');
    return `REWARDS: ${parts.join(' · ')}.`;
  }

  // ------------------------------------------------------------ garage (Stage C2)
  /** Lazily load (and cache) a car model. The starter falls back to the procedural car. */
  #loadCar(id) {
    const def = carById(id) || carById(STARTER_CAR);
    if (!this.#carCache.has(def.id)) {
      const p = loadCarModel(def.dir, this.#carOpts).then((rig) => { this.#carRigs.set(def.id, rig); return rig; }).catch((e) => {
        console.warn(`[ESD] car model ${def.id} failed to load`, e);
        this.#carCache.delete(def.id);
        if (def.id !== STARTER_CAR) throw e;
        const rig = createCar(carSpec(STARTER_CAR));
        this.#carRigs.set(def.id, rig);
        return rig;
      });
      this.#carCache.set(def.id, p);
    }
    return this.#carCache.get(def.id);
  }

  /** Show a loaded rig in the scene (visual only) and free models that are neither shown nor selected. */
  #showCar(rig, id) {
    if (this.car !== rig) {
      this.scene.remove(this.car.root);
      this.car = rig;
      this.scene.add(rig.root);
    }
    this.#carId = id;
    this.#syncCarVisual(1);
    for (const [cid, r] of this.#carRigs) {
      if (cid === id || cid === save.data.garage.selected || r === rig) continue;
      r.root.traverse((m) => {
        if (m.geometry) m.geometry.dispose();
        if (m.material) for (const k of ['map', 'normalMap', 'metalnessMap', 'roughnessMap', 'clearcoatMap']) if (m.material[k]) m.material[k].dispose();
        if (m.material) m.material.dispose();
      });
      this.#carRigs.delete(cid); this.#carCache.delete(cid);
    }
    this.#dirty = true;
  }

  /** The selected car is never evicted, so it can be put back synchronously (before a race starts). */
  #ensureSelectedCar() {
    const sel = save.data.garage.selected;
    if (this.#carId === sel) return;
    const rig = this.#carRigs.get(sel);
    if (rig) this.#showCar(rig, sel);
    else this.#loadCar(sel).then((r) => { if (this.state !== 'driving' && this.state !== 'garage') this.#showCar(r, sel); }).catch(() => {});
  }

  openGarage() {
    if (this.state !== 'menu') return;
    this.#menuQuat = this.vehicle.quat.clone();
    this.state = 'garage';
    this.ui.hide('menu');
    this.ui.show('garage');
    this.ui.setCoins(save.data.wallet.coins);
    this.camera.setViewOffset(1000, 1000, 170, 0, 1000, 1000);   // car sits in the free left part of the screen
    this.#previewCar(save.data.garage.selected);
  }

  closeGarage() {
    if (this.state !== 'garage') return;
    this.ui.hideBuyConfirm();
    if (this.#menuQuat) { this.vehicle.quat.copy(this.#menuQuat); this.#menuQuat = null; }
    this.state = 'menu';
    this.ui.hide('garage');
    this.ui.show('menu');
    this.camera.clearViewOffset();
    const sel = save.data.garage.selected;
    this.#previewTok++;
    this.ui.setGarageLoading(false);
    this.#ensureSelectedCar();
    this.ui.setMenuCar(carById(sel).name);
    this.#refreshMenu();
    this.#dirty = true;
  }

  async #previewCar(id) {
    if (!carById(id)) return;
    this.#previewId = id;
    this.ui.hideBuyConfirm();
    this.#renderGarage();
    const tok = ++this.#previewTok;
    if (this.#carId === id) { this.ui.setGarageLoading(false); return; }
    this.ui.setGarageLoading(true);
    try {
      const rig = await this.#loadCar(id);
      if (tok !== this.#previewTok || this.state !== 'garage') return;
      this.#showCar(rig, id);
    } catch (e) {
      if (tok === this.#previewTok) this.ui.notify('PREVIEW UNAVAILABLE', { tier: 1, cls: 'bad', sub: 'CHECK YOUR CONNECTION' });
    }
    if (tok === this.#previewTok) this.ui.setGarageLoading(false);
  }

  #renderGarage() {
    const W = save.data.wallet, G = save.data.garage, stars = totals(save.data.progress).stars;
    const car = carById(this.#previewId) || carById(G.selected);
    const st = carState(W, G, car, stars);
    this.ui.$ad('btn-gar-ad', st === 'poor' && ads.canOfferReward); // only when short of coins for this car
    const fmt = (n) => n.toLocaleString('en-US');
    const coin = '<i class="coin"></i>';
    const view = {
      selected: { tag: 'DRIVING', tagKind: 'sel', req: 'Your current car', action: 'SELECTED' },
      owned: { tag: 'OWNED', tagKind: 'own', req: 'In your garage', action: 'SELECT' },
      buy: { tag: '', req: `PRICE ${coin}<b>${fmt(car.price)}</b>`, action: `BUY · ${fmt(car.price)}` },
      poor: { tag: '', req: `PRICE ${coin}<b>${fmt(car.price)}</b> · <span class="warn">NEED ${fmt(car.price - W.coins)} MORE</span>`, action: 'NOT ENOUGH COINS' },
      locked: { tag: 'LOCKED', tagKind: 'lock', req: `UNLOCKS AT <b>${car.stars}★</b> (YOU HAVE ${stars}★) · PRICE ${coin}<b>${fmt(car.price)}</b>`, action: `EARN ${car.stars}★` },
    }[st];
    this.ui.renderGarage({
      previewId: car.id, owned: G.owned.length, total: CARS.length,
      cars: CARS.map((c, i) => ({ id: c.id, name: c.name, cls: c.cls, swatch: c.swatch, thumb: i, price: c.price, stars: c.stars, state: carState(W, G, c, stars) })),
      preview: { name: car.name, cls: car.cls, blurb: car.blurb, stats: carStats(carSpec(car.id)), ...view, actionKind: st === 'owned' ? 'select' : st },
    });
  }

  #garageAction() {
    if (this.state !== 'garage') return;
    const W = save.data.wallet, G = save.data.garage, stars = totals(save.data.progress).stars;
    const car = carById(this.#previewId);
    if (!car) return;
    const st = carState(W, G, car, stars);
    if (st === 'owned') {
      selectCar(G, car.id);
      this.vehicle.spec = carSpec(car.id);
      save.commit(true);
      this.ui.notify(`${car.name} SELECTED`, { tier: 2, cls: 'gold' });
      this.audio.playReward(0.5);
    } else if (st === 'buy') {
      this.ui.showBuyConfirm({ name: car.name, price: car.price, balance: W.coins });
      return;
    } else if (st === 'poor') {
      this.ui.notify('NOT ENOUGH COINS', { tier: 2, cls: 'bad', sub: `NEED ${(car.price - W.coins).toLocaleString('en-US')} MORE — EARN COINS IN EVENTS` });
      this.audio.playDenied();
    } else if (st === 'locked') {
      this.ui.notify(`EARN ${car.stars}★ TO UNLOCK`, { tier: 2, cls: 'bad', sub: `YOU HAVE ${stars}★ — STARS COME FROM EVENT GOALS` });
      this.audio.playDenied();
    }
    this.#renderGarage();
  }

  #garageBuy() {
    if (this.state !== 'garage' || !this.ui.buyConfirmOpen) return;
    this.ui.hideBuyConfirm();
    const W = save.data.wallet, G = save.data.garage, car = carById(this.#previewId);
    const r = buyCar(W, G, car.id, totals(save.data.progress).stars);
    if (!r.ok) {
      this.ui.notify(r.reason === 'coins' ? 'NOT ENOUGH COINS' : r.reason === 'owned' ? 'ALREADY OWNED' : 'NOT AVAILABLE', { tier: 2, cls: 'bad' });
      this.audio.playDenied();
      this.#renderGarage();
      return;
    }
    selectCar(G, car.id);                 // a new car goes straight into use
    this.vehicle.spec = carSpec(car.id);
    save.commit(true);                    // purchase is written immediately (transaction)
    this.ui.setCoins(W.coins, true);
    this.ui.notify(`${car.name} UNLOCKED`, { tier: 3, cls: 'pb', sub: 'NOW IN YOUR GARAGE — SELECTED' });
    this.audio.playReward(1);
    this.#renderGarage();
  }

  /** HUD third cell: time limit for limited events, else the event's best time. */
  #bestCell() {
    const ev = this.event, pb = save.data.progress.events[ev.id].pb || {};
    return ev.timeLimit ? [formatTime(ev.timeLimit), 'LIMIT'] : [formatTime(pb.canyonBest), 'BEST'];
  }

  startDriving() {
    if (this.state !== 'menu' && this.state !== 'events') return;
    if (!isUnlocked(save.data.progress, this.event)) return;
    this.#ensureSelectedCar();
    this.vehicle.spec = carSpec(save.data.garage.selected);
    this.audio.unlock();
    this.state = 'driving';
    this.ui.hide('events');
    this.ui.hide('menu');
    this.ui.show('hud');
    this.ui.setTouchVisible(true);
    this.rig.mode = 'chase';
    this.rig.snap(this.vehicle.pos, this.vehicle.yaw);
    this.input.setEnabled(true);
    this.loop.resetClock();
    this.loop.simulate = true;
    save.data.stats.drives += 1;
    save.commit();
    this.#beginRace();
    this.onboarding.start();
    bridgeAdapter.gameplayStart();
    bridgeAdapter.sendMessage('LEVEL_STARTED');
  }

  /** Put the car on the grid and start the 3-2-1 countdown. */
  #beginRace() {
    this.race.reset();
    this.vehicle.reset(this.eventTrack.spawn);
    this.#spawnBots();
    this.skids.clear();
    this.rig.snap(this.vehicle.pos, this.vehicle.yaw);
    this.ui.hide('results');
    this.ui.setTouchVisible(true);
    this.ui.setRaceTime(formatTime(0.0001).replace(/\d/g, '0'));
    this.ui.setRaceInfo(0, this.race.totalCheckpoints, ...this.#bestCell());
    this.ui.setLap(this.race.laps > 1 ? 1 : 0, this.race.laps);
    this.ui.setLights(0);
    this.#buildMap();
    this.#placeTick = -1;
    this.ui.setPlace(this.#bots.length ? this.#bots.length + 1 : 0, this.#bots.length + 1);
    this.ui.setSplit('');
    this.#evRun = { cleanFlips: 0, wrecks: 0 };
    this.#runId = `${this.#session}:${++this.#runSeq}`;   // one payout per run (Economy.settleRun)
    this.#limitWarned = false;
    this.ui.setLimitWarn(false);
    {
      const ev = this.event, r = save.data.progress.events[ev.id];
      clearTimeout(this.#briefTimer);
      this.ui.setBrief(`EVENT ${String(ev.n).padStart(2, '0')} · ${ev.name.toUpperCase()}`,
        ev.goals.map((g, i) => ({ label: goalLabel(g), done: !!r.goals[i] })));
    }
    this.stunts.reset();
    this.#airAtStart = save.data.stats.bestAir || 0;
    this.vehicle.boost = 0;
    this.#hitStop = 0; this.#slowAcc = 0; this.#wasGrounded = true;
    this.input.consumeNitro();
    this.ui.setCombo(0, 1, 0, false);
    this.ui.setNitro(0, 0, false, NITRO.burstCost);
    this.#botPlace = 0;
    this.#syncCarVisual(1);
    this.#syncBots(1);
    this.#dirty = true;
  }

  #adWatched = false;
  #stage = null; // garage turntable
  #adBonus = 0;

  /** Midgame ad slot between two races. The game continues whether or not an ad is filled. */
  #betweenRuns(go) {
    if (ads.busy) return;
    const watched = this.#adWatched;
    this.#adWatched = false;
    if (this.state !== 'results' || watched) return go();
    ads.showInterstitial().then(go);
  }

  /** Opt-in reward: coins are added only if the SDK confirms the ad was watched. */
  async #watchForCoins(amount) {
    if (ads.busy || !amount) return;
    if (!(await ads.showRewarded())) {
      this.ui.notify('NO AD AVAILABLE', { tier: 2, cls: 'bad', sub: 'TRY AGAIN LATER' });
      return;
    }
    this.#adWatched = true;
    const W = save.data.wallet;
    W.coins += amount;
    W.earned += amount;
    save.commit(true);
    this.ui.setCoins(W.coins, true);
    this.ui.notify(`+${amount.toLocaleString('en-US')} COINS`, { tier: 3, cls: 'gold' });
    this.audio.playReward(1);
  }

  restartRace() {
    if (this.state !== 'driving' && this.state !== 'paused' && this.state !== 'results') return;
    if (this.state === 'paused') { this.ui.hide('pause'); this.audio.setMuted('pause', false); }
    this.ui.fadeThrough(async () => {
      this.state = 'driving';
      this.#respawning = false;
      clearTimeout(this.#wreckTimer);
      this.#beginRace();
      this.input.setEnabled(true);
      this.loop.resetClock();
      this.loop.simulate = true;
      bridgeAdapter.gameplayStart();
      bridgeAdapter.sendMessage('LEVEL_STARTED');
    });
  }

  #raceEvent(type, d) {
    const ui = this.ui, st = save.data.stats;
    if (type === 'count') { ui.setCountdown(String(d.n)); ui.setLights(4 - d.n); this.audio.playFlipTick(0); }
    else if (type === 'go') {
      ui.setCountdown('GO!'); ui.setLights('go'); this.audio.playReward(0.6);
      clearTimeout(this.#briefTimer);
      this.#briefTimer = setTimeout(() => ui.setBrief(''), 1400);
    }
    else if (type === 'checkpoint') {
      ui.setRaceInfo(d.index + 1, this.race.totalCheckpoints, ...this.#bestCell());
      const refs = splitRefs(save.data.progress.events[this.event.id].pb, this.eventTrack.layoutId);
      const ref = refs && refs[d.index];
      if (ref) {
        const dt = d.time - ref;
        ui.setSplit(`${dt <= 0 ? '−' : '+'}${Math.abs(dt).toFixed(2)}`, dt <= 0);
      } else ui.setSplit(formatTime(d.time), true);
      ui.toast(`CHECKPOINT ${d.index + 1}`, 'small cyan');
      this.audio.playReward(0.35);
    } else if (type === 'lap') {
      ui.setLap(d.lap, d.total);
      ui.toast(d.lap === d.total ? 'FINAL LAP' : `LAP ${d.lap} OF ${d.total}`, 'small cyan');
      this.audio.playReward(0.45);
    }
    else if (type === 'finish') this.#finishRace(d);
    else if (type === 'offtrack') {
      ui.notify(d.reason === 'wash' ? 'TOO SLOW FOR THE JUMP!' : 'OFF TRACK', { tier: 1, cls: 'bad', sub: d.reason === 'wash' ? 'HIT THE RAMP FLAT OUT' : '' });
      this.stunts.onFail(d.reason);
      this.respawn('offtrack');
    }
  }

  /** Presentation for stunt/nitro/combo events (logic lives in gameplay/Stunts.js). */
  #stuntEvent(type, d = {}) {
    const ui = this.ui;
    switch (type) {
      case 'award':
        if (d.kind === 'flip' && !d.sloppy) this.#evRun.cleanFlips += d.flips || 1;
        ui.notify(d.label, { pts: d.pts, tier: d.tier || 1, cls: d.sloppy ? 'bad' : '' });
        this.audio.playReward(d.sloppy ? 0.2 : Math.min(1, (d.tier || 1) / 3 + 0.15));
        break;
      case 'combo':
        ui.notify(`STUNT COMBO ×${d.mult}`, { tier: d.mult >= 4 ? 3 : 2, cls: 'gold' });
        this.audio.playCombo(d.mult);
        break;
      case 'comboLost':
        ui.comboLost();
        if ((d.chain || 0) >= 2) ui.notify('COMBO LOST', { tier: 1, cls: 'bad' });
        break;
      case 'comboDown':
        ui.comboLost();
        break;
      case 'nitroReady':
        ui.notify('NITRO READY', { tier: 1, cls: 'nos' });
        this.audio.playNitroReady();
        this.onboarding.onNitroReady();
        break;
      case 'nitroStart':
        this.audio.playNitroStart();
        this.rig.punch(0.7);
        this.onboarding.onNitroUsed();
        break;
      case 'nitroEmpty':
        ui.nitroDenied();
        this.audio.playDenied();
        break;
      default: break;
    }
  }

  // ------------------------------------------------------------- V4 HUD helpers
  /** Project the active road's centreline into the minimap canvas (once per layout). */
  #buildMap() {
    const S = this.track.road.samples, W = 110, PAD = 10;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < S.x.length; i++) {
      if (S.x[i] < minX) minX = S.x[i]; if (S.x[i] > maxX) maxX = S.x[i];
      if (S.z[i] < minZ) minZ = S.z[i]; if (S.z[i] > maxZ) maxZ = S.z[i];
    }
    const k = Math.min((W - PAD * 2) / (maxX - minX), (W - PAD * 2) / (maxZ - minZ));
    const ox = (W - (maxX - minX) * k) / 2, oy = (W - (maxZ - minZ) * k) / 2;
    this.#mapTf = { x0: minX, z0: minZ, k, ox, oy, w: W };
    const pts = [];
    const step = Math.max(1, Math.floor(S.x.length / 140));
    for (let i = 0; i < S.x.length; i += step) pts.push([ox + (S.x[i] - minX) * k, oy + (S.z[i] - minZ) * k]);
    const f0 = this.track.road.frameAt(this.eventTrack.spawn.s, {});
    this.#mapStart = { x: f0.x, z: f0.z };
    this.ui.setMap(pts, W, W, this.#mapTf);
  }

  // ------------------------------------------------------------- bots (V3)
  /** Spawn the rival grid for the active event (count capped by performance tier). */
  #spawnBots() {
    this.#clearBots();
    const ev = this.event;
    const want = Math.min(ev.bots ?? 3, this.gfx.tier.id === 'low' ? 2 : this.gfx.tier.id === 'medium' ? 3 : 5);
    if (!want) return;
    const sel = save.data.garage.selected;
    // V3.1: personalities come from the event (slowest → fastest authoring order); the
    // roster is sorted by top speed so the slowest car goes to the rookie and the fastest
    // to the last entry — car pace reinforces (never inverts) the skill hierarchy.
    const lineup = (ev.rivals || ['rookie', 'average', 'skilled']).slice(0, want);
    const roster = CARS.map((c) => c.id).filter((id) => id !== sel).slice(0, lineup.length)
      .sort((a, b) => carSpec(a).maxSpeed - carSpec(b).maxSpeed);
    const slots = gridSlots(roster.length, this.eventTrack.spawn.s);
    roster.forEach((id, i) => {
      const def = carById(id);
      const bot = new Bot({
        id, name: def.name, spec: carSpec(id),
        track: { road: this.track.road, set: this.track.set, features: this.track.features, lapLength: this.track.lapLength, closed: this.track.closed },
        personality: lineup[i], lane: slots[i].lx,
      });
      bot.place(slots[i]);
      this.#bots.push(bot);
      this.#loadCar(id).then((rig) => {
        if (!this.#bots.includes(bot)) return;              // race ended while loading
        bot.rig = rig;
        bot.shadow = new CarShadow(this.scene);
        this.scene.add(rig.root);
        this.#syncBots(1);
        this.#dirty = true;
      }).catch(() => {});
    });
  }

  /** Remove bots from the scene (rigs stay cached for the next race). */
  #clearBots() {
    for (const b of this.#bots) {
      if (b.rig) this.scene.remove(b.rig.root);
      if (b.shadow) this.scene.remove(b.shadow.mesh);
    }
    this.#bots = [];
  }

  /** Advance every bot after the player's step; sets the rubber-band factor per bot. */
  #updateBots(dt) {
    const road = this.track.road;
    const pl = road.toLocal(this.vehicle.pos.x, this.vehicle.pos.z, {});
    const ctx = {
      finishS: this.eventTrack.finish.s,
      time: this.race.time,
      lapLen: this.track.closed ? (this.track.lapLength || road.length) : 0,
      racers: [
        { id: 'player', s: pl.seg >= 0 ? pl.lz : 0, lx: pl.lx },
        ...this.#bots.map((b) => ({ id: b.id, s: b.lastS, lx: b.lx })),
      ],
    };
    for (const b of this.#bots) {
      b.brain.rubber = rubberK(this.race.progress, b.progress);
      b.step(dt, ctx);
    }
  }

  /**
   * Player's finishing position among all racers: everyone who finished earlier is
   * ahead, unfinished rivals count by accumulated progress at the finish moment.
   */
  #playerPlace(time) {
    return playerPlace(this.#bots, this.race.progress, time);
  }

  /** Interpolate bot rigs (same smoothing as the player car) + blob shadows. */
  #syncBots(alpha) {
    for (const b of this.#bots) {
      if (!b.rig) continue;
      const v = b.v, c = b.rig;
      _botPos.lerpVectors(v.prevPos, v.pos, alpha);
      _botQuat.slerpQuaternions(v.prevQuat, v.quat, alpha);
      c.root.position.copy(_botPos);
      c.root.quaternion.copy(_botQuat);
      c.body.position.y = v.susOffset;
      c.body.rotation.set(v.bodyPitch, 0, -v.bodyRoll);
      for (const w of c.wheels) {
        w.pivot.rotation.y = w.front ? -v.wheelSteer : 0;
        w.spin.rotation.x = v.wheelSpin;
      }
      if (c.lights && c.lights.brake) c.lights.brake.opacity = 0.22;
      b.shadow.update(v, _botPos, _botQuat);
    }
  }

  #finishRace({ time, splits }) {
    this.#botPlace = this.#playerPlace(time);   // before any UI reads it
    const st = save.data.stats, run = this.stunts.run, ev = this.event, P = save.data.progress;
    const rec = P.events[ev.id];
    if (this.stunts.nitro.active) { this.stunts.nitro.active = false; this.stunts.nitro.time = 0; }
    this.vehicle.boost = 0;
    // Per-event records (PB time / stunt / drift / top speed / splits / last run) via the Stage B Records logic.
    const res = applyRun(rec.pb, {
      time, splits, points: run.points, driftPoints: run.driftPoints, bestCombo: run.bestCombo,
      topSpeed: Math.max(this.raceTop || 0, run.maxSpeed), bestAir: run.bestAir, nitroUses: run.nitroUses, prevBestAir: this.#airAtStart,
    }, this.eventTrack.layoutId);
    st.races = (st.races || 0) + 1;
    st.nitroUses = (st.nitroUses || 0) + run.nitroUses;
    const runData = { finished: true, time, points: run.points, driftPoints: run.driftPoints, cleanFlips: this.#evRun.cleanFlips, wrecks: this.#evRun.wrecks };
    const pr = applyEventResult(P, ev, runData);
    // Coins (Stage C2): paid once per run token, in the same synchronous step as the stars, then saved.
    const pay = settleRun(save.data.wallet, P, ev, runData, { runId: this.#runId, today: dayKey(), pb: !!(ev.mode === 'stunt' ? res.pbStunt : res.pbTime) });
    save.commit(true);
    this.ui.setCoins(save.data.wallet.coins, pay.total > 0);
    this.state = 'results';
    this.input.setEnabled(false);
    this.ui.setTouchVisible(false);
    this.ui.setNitro(0, 0, false, NITRO.burstCost);
    this.ui.setLimitWarn(false);
    const stunt = ev.mode === 'stunt';
    const pb = stunt ? res.pbStunt : res.pbTime;
    if (this.#botPlace >= 1 && this.#botPlace <= this.#bots.length + 1 && this.#bots.length) {
      this.ui.notify(`FINISHED ${placeLabel(this.#botPlace)}`, { tier: 3, cls: this.#botPlace === 1 ? 'gold' : '' });
    } else if (pb) this.ui.notify(stunt ? 'STUNT RECORD!' : 'PERSONAL BEST!', { tier: 3, cls: 'pb' });
    else this.ui.notify('FINISH', { tier: 3, cls: 'gold' });
    if (pr.newGoals.length) {
      setTimeout(() => this.state === 'results' && this.ui.notify(`+${pr.newGoals.length} STAR${pr.newGoals.length > 1 ? 'S' : ''}`, { tier: 2, cls: 'gold' }), 450);
    } else if (!stunt && res.pbStunt) {
      setTimeout(() => this.state === 'results' && this.ui.notify('STUNT RECORD!', { tier: 2, cls: 'gold', pts: run.points }), 450);
    }
    if (pr.nextUnlocked) setTimeout(() => this.state === 'results' && this.ui.notify('EVENT UNLOCKED', { tier: 2, cls: 'nos', sub: pr.nextUnlocked.name.toUpperCase() }), 900);
    if (pay.total > 0) setTimeout(() => this.state === 'results' && this.ui.notify(`+${pay.total.toLocaleString('en-US')} COINS`, { tier: 2, cls: 'gold' }), 1250);
    this.audio.playReward(1);
    if (pb || pr.newGoals.length) this.#punch(0.12, 0.3);
    bridgeAdapter.gameplayStop();
    bridgeAdapter.sendMessage('LEVEL_COMPLETED');
    const pts = (n) => Math.round(n).toLocaleString('en-US');
    const tiles = [
      { label: 'TOP SPEED', value: String(res.kmh), unit: 'KM/H', hero: true, badge: res.pbTop ? { text: 'RECORD', cls: 'pb' } : null },
      { label: 'BEST AIR', value: run.bestAir > 0 ? run.bestAir.toFixed(2) : '—', unit: run.bestAir > 0 ? 'S' : '', hero: true, badge: res.pbAir ? { text: 'RECORD', cls: 'pb' } : null },
      stunt
        ? { label: 'TIME', value: formatTime(time), badge: res.pbTime ? { text: 'BEST', cls: 'pb' } : null }
        : { label: 'STUNT SCORE', value: pts(run.points), badge: res.pbStunt ? { text: 'BEST', cls: 'pb' } : res.prevRun ? this.#delta(run.points - res.prevRun.stunt, true) : null },
      { label: 'BEST COMBO', value: run.bestCombo > 1 ? `×${run.bestCombo}` : '—' },
      { label: 'FLIPS', value: `${run.frontFlips}F · ${run.backFlips}B` },
      { label: 'DRIFT', value: run.driftPoints > 0 ? pts(run.driftPoints) : '—', badge: res.pbDrift ? { text: 'BEST', cls: 'pb' } : run.driftTime > 0 ? { text: `${run.driftTime.toFixed(1)} S SLIDING`, cls: '' } : null },
    ];
    const prevTxt = res.prevRun ? (stunt
      ? `LAST RUN ${pts(res.prevRun.stunt)} PTS (${run.points - res.prevRun.stunt >= 0 ? '+' : '−'}${pts(Math.abs(run.points - res.prevRun.stunt))})`
      : `LAST RUN ${formatTime(res.prevRun.time)} (${res.vsPrev <= 0 ? '−' : '+'}${Math.abs(res.vsPrev).toFixed(2)})`) : '';
    const nextGoal = ev.goals.findIndex((_, i) => !rec.goals[i]);
    let encourage = res.encourage;
    if (stunt) encourage = res.pbStunt ? 'Stunt record! Chain flips and drifts inside 6 s to grow the multiplier.' : `Best ${pts(rec.pb.canyonBestStunt || 0)} pts — chain flips and drifts for a bigger multiplier.`;
    if (nextGoal >= 0) encourage += `\nNEXT STAR: ${goalLabel(ev.goals[nextGoal]).toUpperCase()}`;
    else if (pr.newGoals.length) encourage += '\nALL 3 STARS — EVENT MASTERED';
    const stats = [`NITRO ×${run.nitroUses}`, prevTxt].filter(Boolean).join('  ·  ') + `\n${encourage}`;
    const next = pr.next && isUnlocked(P, pr.next);
    const head = `${worldById(ev.world).name} · EVENT ${String(ev.n).padStart(2, '0')} · ${ev.name.toUpperCase()}`;
    const title = pr.firstCompletion ? 'EVENT COMPLETE!' : pb ? (stunt ? 'STUNT RECORD!' : 'NEW PERSONAL BEST!') : 'FINISH';
    const heroTxt = stunt ? `${pts(run.points)} PTS` : formatTime(time);
    const bestLine = stunt
      ? (res.pbStunt ? (res.prevStunt > 0 ? `PREVIOUS BEST ${pts(res.prevStunt)} PTS` : 'FIRST SCORE ON THE BOARD') : `BEST ${pts(rec.pb.canyonBestStunt || 0)} PTS`)
      : null;
    setTimeout(() => {
      if (this.state !== 'results') return;
      this.#adBonus = ads.canOfferReward && !pay.duplicate ? pay.total : 0;
      this.ui.showResults({
        adBonus: this.#adBonus,
        time: heroTxt, best: res.prevBest > 0 ? formatTime(res.prevBest) : null, pb, bestLine, head, title,
        place: this.#botPlace,
        goals: ev.goals.map((g, i) => ({ label: goalLabel(g), done: !!rec.goals[i], isNew: pr.newGoals.includes(i) })),
        next, splits: splits.map(formatTime), tiles, stats, coins: pay.duplicate ? null : pay,
      });
    }, 1400);
  }

  /** Time limit reached before the finish: no stars this run, previous stars are kept. */
  #timeUp() {
    const ev = this.event, P = save.data.progress, run = this.stunts.run, r = this.race;
    r.state = 'timeup';
    if (this.stunts.nitro.active) { this.stunts.nitro.active = false; this.stunts.nitro.time = 0; }
    this.vehicle.boost = 0;
    applyEventResult(P, ev, { finished: false, time: r.time, points: run.points, driftPoints: run.driftPoints, cleanFlips: this.#evRun.cleanFlips, wrecks: this.#evRun.wrecks });
    save.commit(true);
    this.state = 'results';
    this.input.setEnabled(false);
    this.ui.setTouchVisible(false);
    this.ui.setNitro(0, 0, false, NITRO.burstCost);
    this.ui.setLimitWarn(false);
    this.ui.notify('TIME UP', { tier: 3, cls: 'bad' });
    this.audio.playDenied();
    bridgeAdapter.sendMessage('LEVEL_FAILED');
    bridgeAdapter.gameplayStop();
    const rec = P.events[ev.id], pts = (n) => Math.round(n).toLocaleString('en-US');
    setTimeout(() => {
      if (this.state !== 'results') return;
      this.ui.showResults({
        time: formatTime(ev.timeLimit), pb: false, bestLine: `REACH THE FINISH WITHIN ${ev.timeLimit} S`, failed: true,
        head: `${worldById(ev.world).name} · EVENT ${String(ev.n).padStart(2, '0')} · ${ev.name.toUpperCase()}`, title: 'TIME UP',
        goals: ev.goals.map((g, i) => ({ label: goalLabel(g), done: !!rec.goals[i], isNew: false })), next: false,
        splits: r.splits.map(formatTime),
        tiles: [
          { label: 'STUNT SCORE', value: pts(run.points) }, { label: 'FLIPS', value: `${run.frontFlips}F · ${run.backFlips}B` },
          { label: 'DRIFT', value: run.driftPoints > 0 ? pts(run.driftPoints) : '—' }, { label: 'CHECKPOINTS', value: `${r.nextCp}/${r.totalCheckpoints}` },
        ],
        stats: 'Stars you already earned are kept.\nKeep moving — stunts still count, but only if you make the finish.',
        coins: { total: 0, lines: [], capped: false },
      });
    }, 1200);
  }

  /** Small ± badge vs the previous run. */
  #delta(d, higherIsBetter) {
    if (!d) return null;
    const good = higherIsBetter ? d > 0 : d < 0;
    return { text: `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d)).toLocaleString('en-US')}`, cls: good ? 'up' : 'down' };
  }

  pause() {
    if (this.state !== 'driving') return;
    this.state = 'paused';
    this.input.setEnabled(false);
    this.loop.simulate = false;
    this.ui.setTouchVisible(false);
    this.ui.show('pause');
    this.audio.setMuted('pause', true);
    bridgeAdapter.gameplayStop();
    save.flush();
    this.#dirty = true;
  }

  resume() {
    if (this.state !== 'paused' || this.#suspend.size) return;
    this.state = 'driving';
    this.ui.hide('pause'); this.ui.hide('settings');
    this.ui.setTouchVisible(true);
    this.input.setEnabled(!this.#respawning);
    this.loop.resetClock();
    this.loop.simulate = true;
    this.audio.unlock();
    this.audio.setMuted('pause', false);
    bridgeAdapter.gameplayStart();
  }

  openSettings(from) {
    this.#settingsReturn = from;
    this.ui.syncSettings(save.data.settings);
    if (from === 'pause') this.ui.hide('pause');
    this.ui.show('settings');
  }

  closeSettings() {
    this.ui.hide('settings');
    if (this.#settingsReturn === 'pause' && this.state === 'paused') this.ui.show('pause');
    save.commit(true);
  }

  // ------------------------------------------------------------ suspension
  setSuspended(reason, on) {
    const before = this.#suspend.size > 0;
    if (on) this.#suspend.add(reason); else this.#suspend.delete(reason);
    const after = this.#suspend.size > 0;
    this.audio.setMuted(`suspend:${reason}`, on);
    if (before === after) return;
    if (after) {
      if (this.state === 'driving') {
        this.pause();
        this.#pausedByRotate = reason === 'rotate';
      }
      if (this.loop) this.loop.simulate = false;
    } else {
      this.#dirty = true;
      this.loop && this.loop.resetClock();
    }
  }
  get suspended() { return this.#suspend.size > 0; }

  // ---------------------------------------------------------------- update
  #update(dt) {
    if (this.#suspend.size) return;
    if (this.state === 'results') { this.vehicle.step(dt, COAST); if (this.#bots.length) this.#updateBots(dt); return; }
    if (this.state !== 'driving') return;
    const r = this.race;
    if (r.state === 'countdown') {
      r.update(dt, this.vehicle, this.#onRace);
      this.raceTop = 0;
      this.input.consumeNitro(); // taps before GO are ignored
      return; // car held on the grid
    }
    // Time-scale punch (hit-stop): sim steps are skipped at a fractional rate for a few
    // hundredths of a second. Physics still runs at the fixed dt (deterministic), input is
    // read on every executed step, and the race clock only counts simulated time.
    if (this.#hitStop > 0) {
      this.#hitStop -= dt;
      this.#slowAcc += dt * this.#hitScale;
      if (this.#slowAcc < dt) {
        const v = this.vehicle;
        v.prevPos.copy(v.pos); v.prevQuat.copy(v.quat);
        return;
      }
      this.#slowAcc -= dt;
    }
    const v = this.vehicle, st = this.stunts;
    if (this.input.consumeNitro() && !v.wrecked && !this.#respawning) st.tryNitro();
    v.boost = v.wrecked ? 0 : st.boost;
    v.step(dt, this.input);
    st.update(dt, v);
    if (this.#wasGrounded && !v.grounded && v.launchPop > 0) this.audio.playLaunch(Math.min(1, v.launchPop / 8));
    this.#wasGrounded = v.grounded;
    this.raceTop = Math.max(this.raceTop || 0, v.speed);
    if (!this.#respawning) r.update(dt, v, this.#onRace);
    if (r.state === 'running') {
      this.#updateBots(dt);
      // V4: live position chip at 2 Hz (cheap ordering over accumulated progress).
      if (this.#bots.length) {
        const tick = Math.floor(r.time * 2);
        if (tick !== this.#placeTick) {
          this.#placeTick = tick;
          this.ui.setPlace(playerPlace(this.#bots, r.progress, r.time), this.#bots.length + 1);
        }
      }
    }
    const lim = this.event && this.event.timeLimit;
    if (lim && r.state === 'running' && this.state === 'driving') {
      const left = lim - r.time;
      if (left <= 10 && !this.#limitWarned) {
        this.#limitWarned = true;
        this.ui.setLimitWarn(true);
        this.ui.notify('10 SECONDS LEFT', { tier: 1, cls: 'bad' });
      }
      if (left <= 0) { this.#timeUp(); return; }
    }
    this.onboarding.update(dt);
  }

  /** Brief slow-motion punch for big moments (never longer than ~0.15 s; steering stays live). */
  #punch(seconds, scale) {
    if (this.#hitStop <= 0 || scale < this.#hitScale) this.#hitScale = scale;
    this.#hitStop = Math.max(this.#hitStop, seconds);
  }
  #onRace = (type, d) => this.#raceEvent(type, d);

  #render(alpha, frameDt) {
    if (this.#suspend.size) return;
    const active = this.state === 'driving' || this.state === 'menu' || this.state === 'events' || this.state === 'garage' || this.state === 'results';
    if (!active && !this.#dirty) return;
    this.#dirty = false;

    const dt = Math.min(frameDt, 0.05);
    this.#time += dt;
    this.#syncCarVisual(alpha);
    this.#syncBots(alpha);
    this.rig.update(dt, _pos, this.vehicle);
    this.track.update(this.camera.position, _pos);

    if (this.state === 'driving' || this.state === 'results') this.ui.setRaceTime(formatTime(Math.max(0.0001, this.race.time)).replace('—', '0:00.00'));
    if (this.state === 'driving' && this.#mapTf && Math.floor(this.#time * 10) !== this.#mapTick) {
      this.#mapTick = Math.floor(this.#time * 10);
      this.ui.updateMap(this.vehicle.pos, this.#bots.map((b) => b.v.pos), this.#mapStart);
    }
    if (this.state === 'garage' && this.car) {   // V4 showroom turntable (vehicle quat feeds #syncCarVisual)
      _qY.setFromAxisAngle(_UP, dt * 0.45);
      this.vehicle.quat.multiply(_qY);
    }
    if (this.state === 'driving') {
      const v = this.vehicle;
      this.#updateTyreFx(dt);
      this.ui.updateHUD(Math.abs(v.forwardSpeed) * 3.6, v.gear, Math.abs(v.forwardSpeed) / v.spec.maxSpeed, v.rpm);
      const flying = !v.grounded && !v.wrecked;
      this.ui.setAirborne(flying && v.airTime > 0.05);
      if (flying && v.airTime > 0.35) {
        // Attitude: full-circle pitch in the heading plane (+ = nose down) and landing alignment.
        _f.set(0, 0, 1).applyQuaternion(v.quat);
        const fh = _f.x * Math.sin(v.yaw) + _f.z * Math.cos(v.yaw);
        _u.set(0, 1, 0).applyQuaternion(v.quat);
        this.ui.setAir(true, v.airTime, Math.atan2(-_f.y, fh), _u.dot(v.surfaceNormal));
      } else {
        this.ui.setAir(false, 0);
      }
      this.ui.setDrift(v.drifting && v.driftTime > 0.15, v.driftScore, Math.abs(v.driftAngle) / 0.94);
      const st = this.stunts, nos = v.wrecked ? 0 : st.boost;
      this.ui.setCombo(st.run.points, st.mult, st.chain > 0 ? Math.max(0, st.comboTimer) / st.cfg.comboWindow : 0, st.run.points > 0 || st.chain > 0);
      this.ui.setNitro(st.nitro.charge, st.bursts, st.nitro.active, NITRO.burstCost);
      this.rig.nitroK += (nos - this.rig.nitroK) * (1 - Math.exp(-(nos > this.rig.nitroK ? 8 : 2.5) * dt));
      this.speedLines.update(dt, nos * (v.grounded ? 1 : 0.6), v.speed);
      this.audio.updateEngine({
        rpm: v.rpm, throttle: v.throttle, skid: v.skid,
        speedN: Math.min(1, v.speed / v.spec.maxSpeed), grounded: v.grounded, active: !v.wrecked, nitro: nos,
      });
    } else if (this.state === 'menu' || this.state === 'events' || this.state === 'garage') {
      this.audio.idle();
    }
    if (this.state !== 'driving') {
      if (this.rig.nitroK > 0.001) this.rig.nitroK *= Math.exp(-3 * dt);
      this.speedLines.update(dt, 0, 0);
      if (this.state === 'results') this.audio.updateEngine({ rpm: this.vehicle.rpm, throttle: 0, skid: 0, speedN: Math.min(1, this.vehicle.speed / 44), grounded: true, active: true, nitro: 0 });
    }
    this.smoke.update(dt);
    const h = this.gfx.renderer.domElement.height;
    if (h !== this.#smokeH) { this.#smokeH = h; this.smoke.setViewport(h, this.camera.fov); }

    this.gfx.render(this.scene);
    if (active) this.gfx.adapt(frameDt);
  }

  #syncCarVisual(alpha) {
    const v = this.vehicle, c = this.car;
    _pos.lerpVectors(v.prevPos, v.pos, alpha);
    _quat.slerpQuaternions(v.prevQuat, v.quat, alpha);
    c.root.position.copy(_pos);
    c.root.quaternion.copy(_quat);
    c.body.position.y = v.susOffset;
    c.body.rotation.set(v.bodyPitch, 0, -v.bodyRoll);
    for (const w of c.wheels) {
      w.pivot.rotation.y = w.front ? -v.wheelSteer : 0;
      w.spin.rotation.x = v.wheelSpin;
    }
    if (c.glow) {
      const gap = Math.max(0, v.pos.y - v.groundY);
      c.glow.material.opacity = 0.55 * Math.max(0, 1 - gap / 3);
    }
    if (c.lights && c.lights.brake) {
      const braking = (v.brake > 0 && v.forwardSpeed > 0.5) || v.handbrake || this.state === 'results';
      const target = braking ? 1 : 0.22;
      c.lights.brake.opacity += (target - c.lights.brake.opacity) * 0.35;
    }
    c.nitro?.(this.rig.nitroK);
    this.shadow.update(v, _pos, _quat);
    this.#stage.visible = this.state === 'garage';
    if (this.#stage.visible) this.#stage.position.set(_pos.x, v.groundY, _pos.z);
  }

  /** Skid marks + tyre smoke from the rear tyres (front too under hard braking). */
  #updateTyreFx(dt) {
    const v = this.vehicle;
    const on = v.grounded && !v.wrecked && v.groundY > -500;
    const k = on ? v.skid : 0;
    _n.copy(v.groundNormal);
    for (let i = 0; i < 2; i++) {
      const p = _contacts[i].set(...CONTACTS[i]).applyQuaternion(_quat).add(_pos);
      p.y = v.groundY + 0.02;
      this.skids.track(i, on ? p : null, _n, k);
    }
    _vel.copy(v.vel);
    const smokeK = v.drifting ? Math.min(1, 0.45 + Math.abs(v.driftAngle) * 0.9) : k > 0.6 ? (k - 0.6) * 2 : 0;
    // V1: off-road dust — sand/gravel surfaces kick up tan dust from all four wheels at speed.
    const offRoad = on && v.surfaceDrag > 0.25;
    const dustK = offRoad ? clamp((v.speed - 7) / 11, 0, 1) * Math.min(1, v.surfaceDrag / 1.1) : 0;
    for (let i = 0; i < 2; i++) {
      const du = dustK * 0.75;
      const mix = du > smokeK ? 1 : 0;
      this.smoke.wheel(i, on ? _contacts[i] : null, _vel, Math.max(smokeK, du), dt, mix, mix ? 24 : 14);
    }
    if (dustK > 0.05) {
      for (let i = 2; i < 4; i++) {
        const p = _contacts[i].set(...CONTACTS[i]).applyQuaternion(_quat).add(_pos);
        p.y = v.groundY + 0.02;
        this.smoke.wheel(i, p, _vel, dustK * 0.55, dt, 1, 20);
      }
    }
  }

  // ------------------------------------------------------------- respawn
  respawn(reason = 'manual') {
    if (this.state !== 'driving' && this.state !== 'paused') return;
    if (this.#respawning) return;
    this.#respawning = true;
    clearTimeout(this.#wreckTimer);
    this.input.setEnabled(false);
    if (reason === 'manual') this.stunts.onFail('reset');
    this.vehicle.boost = 0;
    const spawn = this.race ? this.race.respawnPoint(reason) : ((this.vehicle.lastPiece && this.vehicle.lastPiece.spawn) || this.track.spawn);
    this.ui.fadeThrough(async () => {
      this.vehicle.reset(spawn);
      this.skids.clear();
      this.ui.setDrift(false);
      this.ui.setAirborne(false);
      this.rig.snap(this.vehicle.pos, spawn.yaw);
      this.#syncCarVisual(1);
      this.#dirty = true;
    }).then(() => {
      this.#respawning = false;
      if (this.state === 'driving') this.input.setEnabled(true);
      if (reason === 'fall' || reason === 'wreck') this.ui.toast('BACK ON TRACK', 'small');
    });
  }

  #wireVehicleEvents() {
    const v = this.vehicle;
    v.onLand = (e) => {
      const { airTime, impact, flips, quality } = e;
      const st = save.data.stats;
      const clean = quality === 'perfect' || quality === 'normal';
      const big = airTime >= 0.5;
      // Landing feel: suspension (vehicle), camera dip + punch, dust, audio — stronger for clean stunt landings.
      this.rig.land(impact);
      this.rig.shake(Math.min(0.3, impact * 0.012) * (quality === 'sloppy' ? 1.6 : 1));
      if (big && clean) this.rig.punch(flips > 0 ? (quality === 'perfect' ? 0.9 : 0.6) : 0.3);
      this.audio.playLand(Math.min(1, impact / 18), big && clean);
      if (impact > 6) this.smoke.burst(_w.set(v.pos.x, v.groundY, v.pos.z), Math.min(1, impact / 20) * (flips > 0 && clean ? 1.25 : 1));
      if (!big) return;
      st.jumps += 1;
      this.stunts.onLand(e);
      if (flips > 0 && clean) {
        this.#punch(quality === 'perfect' ? 0.14 : 0.1, 0.3);
        st.flips += flips;
        this.onboarding.onFlipLanded();
      } else if (flips > 0) {
        st.flips += flips;
        this.ui.notify('SLOPPY LANDING', { tier: 1, cls: 'bad', sub: 'LAND FLATTER FOR NITRO' });
      } else if (quality === 'sloppy') {
        this.ui.notify('SLOPPY LANDING', { tier: 1, cls: 'bad' });
      }
      if (airTime > st.bestAir) {
        if (st.bestAir >= 0.8) this.ui.notify('NEW BEST AIR!', { tier: 1, cls: 'gold', sub: `${airTime.toFixed(1)} S` });
        st.bestAir = Math.round(airTime * 10) / 10;
      }
      save.commit();
    };
    v.onAirRotation = ({ flips, dir }) => {
      this.ui.setAirFlips(flips, dir);
      this.audio.playFlipTick(flips);
    };
    v.onDriftStart = () => {
      this.rig.shake(0.04);
    };
    v.onDriftEnd = (e) => {
      this.ui.setDrift(false);
      if (v.wrecked || e.time < 0.6) return;
      const st = save.data.stats;
      this.stunts.onDriftEnd(e);
      st.drifts += 1;
      const pts = Math.round(e.score);
      if (pts > st.bestDrift) st.bestDrift = pts;
      save.commit();
      this.onboarding.onDrift(e.time);
    };
    v.onWreck = (e = {}) => {
      save.data.stats.wrecks += 1;
      this.#evRun.wrecks += 1;
      save.commit();
      this.stunts.onFail('wreck');
      this.rig.shake(0.8);
      this.#punch(0.12, 0.25);
      this.audio.playCrash();
      this.smoke.burst(_w.set(v.pos.x, v.groundY > -500 ? v.groundY : v.pos.y, v.pos.z), 1);
      // Fair failure feedback: say WHY the landing failed.
      let why = '';
      if (e.landing) {
        const rot = e.rot || 0;
        if (rot < 0.25) why = 'BAD LANDING ANGLE';
        else if (rot < 1 || rot % 1 > 0.5) why = 'UNDER-ROTATED — HOLD A LITTLE LONGER';
        else why = 'OVER-ROTATED — RELEASE EARLIER';
      }
      this.ui.notify('WRECKED!', { tier: 2, cls: 'bad', sub: why });
      this.ui.setDrift(false);
      clearTimeout(this.#wreckTimer);
      this.#wreckTimer = setTimeout(() => this.respawn('wreck'), 1100);
    };
    v.onFall = () => { this.audio.playWhoosh(); this.stunts.onFail('fall'); this.respawn('fall'); };
    v.onBump = (impact) => {
      if (impact > 4) { this.rig.shake(Math.min(0.4, impact * 0.02)); this.audio.playLand(Math.min(0.8, impact / 25)); }
      this.stunts.onImpact(impact);
    };
  }

  // ------------------------------------------------------------- wiring
  #wireUI() {
    const ui = this.ui;
    ui.on('click', () => { this.audio.unlock(); this.audio.playClick(); });
    ui.on('drive', () => {
      // New players go straight into the first race (one tap); returning players pick an event.
      const fresh = Object.values(save.data.progress.events || {}).every((r) => !r.runs);
      this.openEvents();
      if (fresh && this.state === 'events') this.startDriving();
    });
    ui.on('coachSkip', () => this.onboarding.skip());
    ui.on('eventsBack', () => this.closeEvents());
    ui.on('eventSelect', (id) => this.#onEventTap(id));
    ui.on('eventStart', () => this.startDriving());
    ui.on('garage', () => this.openGarage());
    ui.on('garageBack', () => this.closeGarage());
    ui.on('garageSelect', (id) => { if (this.state === 'garage') this.#previewCar(id); });
    ui.on('garageAction', () => this.#garageAction());
    ui.on('garageCancel', () => ui.hideBuyConfirm());
    ui.on('garageBuy', () => this.#garageBuy());
    // Ads: one break between races (Next / Retry only, never on Menu or mid-race) and two opt-in rewards.
    ui.on('adBonus', () => { const n = this.#adBonus; this.#adBonus = 0; this.ui.$ad('btn-res-ad', false); this.#watchForCoins(n); });
    ui.on('adGarage', () => { this.ui.$ad('btn-gar-ad', false); this.#watchForCoins(ADS.garageCoins).then(() => this.state === 'garage' && this.#renderGarage()); });
    ui.on('next', () => this.#betweenRuns(() => {
      const nx = this.event && nextEvent(this.event);
      if (!nx || !isUnlocked(save.data.progress, nx) || this.state !== 'results') return;
      this.#selectEvent(nx);
      save.commit();
      this.restartRace();
    }));
    ui.on('events', () => {
      save.flush();
      ui.hide('results');
      ui.fadeThrough(async () => { this.enterMenu(); this.openEvents(); });
    });
    ui.on('restart', () => this.#betweenRuns(() => this.restartRace()));
    ui.on('settings', () => this.openSettings(this.state === 'paused' ? 'pause' : 'menu'));
    ui.on('settingsBack', () => this.closeSettings());
    ui.on('pause', () => this.pause());
    ui.on('resume', () => this.resume());
    ui.on('respawn', () => {
      if (this.state === 'paused') this.resume();
      this.respawn('manual');
    });
    ui.on('menu', () => {
      save.flush();
      ui.hide('results');
      ui.fadeThrough(async () => this.enterMenu());
    });
    ui.on('setting', (key, value) => {
      save.data.settings[key] = value;
      if (key === 'sound') this.audio.setMuted('setting', !value);
      if (key === 'quality') this.gfx.setQuality(value);
      if (key === 'steering') this.input.setSteeringMode(value);
      ui.syncSettings(save.data.settings);
      save.commit();
      this.#dirty = true;
    });

    this.input.setActions({
      respawn: () => this.respawn('manual'),
      pause: () => {
        if (ui.isShown('settings')) this.closeSettings();
        else if (this.state === 'driving') this.pause();
        else if (this.state === 'paused') this.resume();
        else if (this.state === 'events') this.closeEvents();   // Esc = back on the event list
        else if (this.state === 'garage') { if (ui.buyConfirmOpen) ui.hideBuyConfirm(); else this.closeGarage(); }
      },
      anyInput: () => this.audio.unlock(),
    });

    const resize = () => { this.#dirty = true; this.#applySafeArea(); this.#checkOrientation(); };
    window.addEventListener('resize', resize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 150));
    this.#applySafeArea();

    document.addEventListener('visibilitychange', () => {
      this.setSuspended('hidden', document.visibilityState === 'hidden');
      if (document.visibilityState === 'hidden') save.flush();
    });

    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.setSuspended('context', true); });
    this.canvas.addEventListener('webglcontextrestored', () => { this.setSuspended('context', false); this.#dirty = true; });
  }

  #wirePlatform() {
    // Verified SDK events (shared bus): pause_state_changed / audio_state_changed / orientation / screen size.
    this.setSuspended('platform', bridgeAdapter.isPaused);
    this.audio.setMuted('platform', !bridgeAdapter.isAudioEnabled);
    bridgeAdapter.onPauseChange((paused) => this.setSuspended('platform', paused));
    bridgeAdapter.onAudioChange((enabled) => this.audio.setMuted('platform', !enabled));
    bridgeAdapter.onOrientationChange(() => this.#checkOrientation());
    bridgeAdapter.onScreenSizeChange(() => { this.#dirty = true; this.#applySafeArea(); });

    ads.setHooks({
      // The blocker stops taps while an ad is loading or playing.
      onAdStart: () => { this.ui.$ad('ad-block', true); this.setSuspended('ad', true); },
      onAdEnd: () => { this.ui.$ad('ad-block', false); this.setSuspended('ad', false); },
    });
  }

  #applySafeArea() {
    const sa = bridgeAdapter.safeArea;
    const st = document.documentElement.style;
    st.setProperty('--bsa-t', `${sa.top || 0}px`);
    st.setProperty('--bsa-r', `${sa.right || 0}px`);
    st.setProperty('--bsa-b', `${sa.bottom || 0}px`);
    st.setProperty('--bsa-l', `${sa.left || 0}px`);
    // Size the whole interface to the area the player can actually see (same numbers the 3D canvas uses),
    // so in-app browsers and zoomed views can never push buttons off the right or bottom edge.
    const vv = window.visualViewport;
    st.setProperty('--app-w', `${Math.round(vv ? vv.width : window.innerWidth)}px`);
    st.setProperty('--app-h', `${Math.round(vv ? vv.height : window.innerHeight)}px`);
  }

  #checkOrientation() {
    const touchish = this.isMobile || document.body.classList.contains('touch-device');
    const portrait = window.innerHeight > window.innerWidth;
    const show = touchish && portrait;
    this.ui.setRotate(show);
    const wasRotate = this.#suspend.has('rotate');
    this.setSuspended('rotate', show);
    if (wasRotate && !show && this.#pausedByRotate) this.#pausedByRotate = false;
  }
}
