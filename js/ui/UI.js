/**
 * UI — DOM screens, HUD, toasts, settings and the portrait prompt.
 * Every button wired here performs a real action (no placeholder controls).
 */
import { assetURL } from '../core/Assets.js';

const $ = (id) => document.getElementById(id);

export class UI {
  #screens = {};
  #handlers = {};
  #hud = {};
  #lastSpeed = -1;
  #lastGear = -1;
  #lastRpm = -1;
  #map = null;
  #airOn = false;
  #driftOn = false;
  #airborne = false;
  #attClass = '';
  #lastAtt = 999;
  #lastDrift = -1;
  #coachTargets = [];
  #coachId = null;
  #notes = [];
  #noteNext = 0;
  #combo = { pts: -1, mult: -1, frac: -1, on: false, lost: false };
  #nos = { pct: -1, bursts: -1, active: null, ready: null, segs: '' };

  constructor() {
    for (const id of ['boot', 'menu', 'events', 'garage', 'hud', 'pause', 'settings', 'results']) this.#screens[id] = $(id);
    this.#hud = {
      speed: $('speed'), gear: $('gear'), fill: $('speed-fill'), arc: $('gauge-arc'),
      air: $('air'), airTime: $('air-time'), airFlips: $('air-flips'), attCar: $('att-car'),
      drift: $('drift'), driftScore: $('drift-score'), driftFill: $('drift-fill'),
      coach: $('coach'), coachIco: $('coach-ico'), coachTxt: $('coach-txt'),
      raceTime: $('race-time'), raceCp: $('race-cp'), raceBest: $('race-best'), raceProg: $('race-prog'), raceSplit: $('race-split'), countdown: $('countdown'),
      racePos: $('race-pos'), lights: $('lights'), map: $('minimap'),
    };
    this.touch = $('touch');
    // Rev-counter numbers 0-9 (x1000) around the dial; 8 and 9 are the redline.
    const dial = document.querySelector('.gauge');
    for (let k = 0; dial && k <= 9; k++) {
      const a = (135 + k * 30) * Math.PI / 180, t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', (60 + 39.5 * Math.cos(a)).toFixed(1));
      t.setAttribute('y', (62.5 + 39.5 * Math.sin(a)).toFixed(1));
      t.setAttribute('class', k >= 8 ? 'g-num red' : 'g-num');
      t.textContent = k;
      dial.appendChild(t);
    }
    window.addEventListener('resize', () => { if (this.#coachId) this.#placeCoach(); });
    this.rotateEl = $('rotate');
    this.fadeEl = $('fade');
    this.toasts = $('toasts');
    // Pooled floating notifications: no DOM creation during gameplay.
    for (let i = 0; i < 5; i++) {
      const el = document.createElement('div');
      el.className = 'note';
      el.innerHTML = '<span class="txt"></span><span class="pts"></span><span class="sub"></span>';
      el.addEventListener('animationend', () => el.classList.remove('show'));
      this.toasts.appendChild(el);
      this.#notes.push({ el, txt: el.children[0], pts: el.children[1], sub: el.children[2], t: 0 });
    }
    Object.assign(this.#hud, {
      combo: $('combo'), comboPts: $('combo-pts'), comboMult: $('combo-mult'), comboX: $('combo-x'), comboFill: $('combo-fill'),
      nitroBtn: $('btn-nitro'), nitroRing: $('nitro-ring'), nitroCount: $('nitro-count'), nitroMeter: $('nitro-meter'),
      nitroSegs: Array.from(document.querySelectorAll('#nitro-meter .nm-seg')), speedo: document.querySelector('.speedo'),
    });

    const bind = (id, name) => {
      const el = $(id);
      el.addEventListener('click', (e) => { e.preventDefault(); this.#emit('click'); this.#emit(name); });
    };
    bind('btn-drive', 'drive');
    bind('btn-settings', 'settings');
    bind('btn-pause', 'pause');
    bind('btn-respawn', 'respawn');
    bind('btn-resume', 'resume');
    bind('btn-pause-respawn', 'respawn');
    bind('btn-pause-settings', 'settings');
    bind('btn-menu', 'menu');
    bind('btn-settings-back', 'settingsBack');
    bind('btn-restart', 'restart');
    bind('btn-res-menu', 'menu');
    bind('btn-res-events', 'events');
    bind('btn-res-next', 'next');
    bind('coach-skip', 'coachSkip');
    bind('btn-res-ad', 'adBonus');
    bind('btn-gar-ad', 'adGarage');
    bind('btn-events-back', 'eventsBack');
    bind('btn-event-start', 'eventStart');
    bind('btn-garage', 'garage');
    bind('btn-garage-back', 'garageBack');
    bind('btn-gar-action', 'garageAction');
    bind('btn-gar-cancel', 'garageCancel');
    bind('btn-gar-buy', 'garageBuy');
    $('gar-list').addEventListener('click', (e) => {
      const card = e.target.closest('.gar-card');
      if (!card) return;
      e.preventDefault();
      this.#emit('click');
      this.#emit('garageSelect', card.dataset.id);
    });
    $('gar-confirm').addEventListener('click', (e) => { if (e.target.id === 'gar-confirm') { this.#emit('click'); this.#emit('garageCancel'); } });
    // Event cards are re-rendered; one delegated listener (no per-render binding).
    $('ev-list').addEventListener('click', (e) => {
      const card = e.target.closest('.ev-card');
      if (!card) return;
      e.preventDefault();
      this.#emit('click');
      this.#emit('eventSelect', card.dataset.id);
    });

    document.querySelectorAll('.seg').forEach((seg) => {
      seg.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        let v = b.dataset.value;
        if (v === 'true') v = true; else if (v === 'false') v = false;
        this.#emit('click');
        this.#emit('setting', seg.dataset.setting, v);
      });
    });
  }

  on(name, fn) { (this.#handlers[name] ||= []).push(fn); }
  #emit(name, ...args) { (this.#handlers[name] || []).forEach((fn) => fn(...args)); }

  show(id) { this.#screens[id].classList.add('show'); }
  hide(id) { this.#screens[id].classList.remove('show'); }
  isShown(id) { return this.#screens[id].classList.contains('show'); }

  // ---------- Boot ----------
  bootProgress(pct, text) {
    $('boot-fill').style.width = `${Math.round(pct)}%`;
    if (text) $('boot-status').textContent = text;
  }
  bootError(message) {
    const s = $('boot-status');
    s.textContent = message;
    s.classList.add('error');
  }

  // ---------- Menu ----------
  setStats(stats) {
    $('stat-air').textContent = stats.bestAir > 0 ? `${stats.bestAir.toFixed(1)}s` : '—';
  }

  /** Menu progression summary (world 1 in Phase C1). */
  setProgress({ stars, maxStars, completed, total }) {
    $('stat-stars').textContent = `${stars}/${maxStars}`;
    $('stat-events').textContent = `${completed}/${total}`;
  }

  /** Menu card: the currently selected event. */
  setMenuEvent({ kicker, name }) {
    $('menu-kicker').textContent = kicker.replace('·', '•');
    $('menu-event-name').textContent = name;
  }

  /**
   * Event select screen.
   * @param {{world:{index:number,name:string}, stats:object, selected:string, blurb:string, canStart:boolean,
   *   events:{id:string,n:number,name:string,mode:string,modeLabel:string,difficulty:number,meta:string,
   *   goals:{label:string,done:boolean}[],stars:number,unlocked:boolean,hint:string,best:string,recommended:boolean}[]}} m
   */
  renderEvents(m) {
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    $('ev-world-idx').textContent = `WORLD ${m.world.index}`;
    $('ev-world-name').textContent = m.world.name;
    $('ev-stars').textContent = `${m.stats.stars}/${m.stats.maxStars}`;
    $('ev-done').textContent = `${m.stats.completed}/${m.stats.total}`;
    $('ev-pct-fill').style.width = `${m.stats.pct}%`;
    const star = (on) => `<i class="st${on ? ' on' : ''}"></i>`;
    const pips = (d) => Array.from({ length: 5 }, (_, i) => `<i${i < d ? ' class="on"' : ''}></i>`).join('');
    $('ev-list').innerHTML = m.events.map((e) => `
      <div class="ev-card${e.unlocked ? '' : ' locked'}${e.id === m.selected ? ' sel' : ''}" data-id="${e.id}" role="listitem" aria-label="${esc(e.name)}">
        <div class="ev-top"><b class="ev-n">${String(e.n).padStart(2, '0')}</b><span class="ev-mode ${e.mode}">${esc(e.modeLabel)}</span></div>
        <div class="ev-name">${esc(e.name)}</div>
        <div class="ev-diff" aria-label="Difficulty ${e.difficulty} of 5">${pips(e.difficulty)}</div>
        <div class="ev-meta">${esc(e.meta)}</div>
        <ul class="ev-goals">${e.goals.map((g) => `<li class="${g.done ? 'done' : ''}">${star(g.done)}<span>${esc(g.label)}</span></li>`).join('')}</ul>
        ${e.unlocked && e.reward ? `<div class="ev-reward"><i class="coin"></i><b>${esc(e.reward)}</b></div>` : ''}
        <div class="ev-bot">${e.unlocked
          ? `<span class="ev-stars">${star(e.stars > 0)}${star(e.stars > 1)}${star(e.stars > 2)}</span><span class="ev-best">${esc(e.best || (e.recommended ? 'NEW' : ''))}</span>`
          : `<span class="ev-lock"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h1v11H6V10h1zm2 0h6V7a3 3 0 0 0-6 0v3z" fill="currentColor"/></svg>${esc(e.hint)}</span>`}</div>
      </div>`).join('');
    $('ev-blurb').textContent = m.blurb;
    $('btn-event-start').disabled = !m.canStart;
    const sel = $('ev-list').querySelector('.ev-card.sel');
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------- Coins / garage (Stage C2) ----------
  /** Every coin balance on screen (menu, event list, garage). */
  setCoins(n, pop = false) {
    const txt = Math.max(0, Math.floor(n)).toLocaleString('en-US');
    document.querySelectorAll('.coin-chip').forEach((el) => {
      el.querySelector('.coin-val').textContent = txt;
      if (pop) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
    });
  }
  setMenuCar(name) { $('menu-car').textContent = name; }

  /**
   * @param {{cars:{id,name,cls,swatch,state,price,stars}[], previewId:string, owned:number, total:number,
   *          preview:{name,cls,blurb,stats:{speed,accel,handling,drift,kmh},tag,req,action,actionKind}}} m
   */
  renderGarage(m) {
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const p = m.preview;
    $('gar-owned').textContent = `${m.owned}/${m.total} OWNED`;
    $('gar-cls').textContent = p.cls;
    $('gar-name').textContent = p.name;
    const tag = $('gar-tag');
    tag.textContent = p.tag; tag.className = `gar-tag ${p.tagKind || ''}`; tag.hidden = !p.tag;
    const bar = (v) => { const on = Math.round(v); return Array.from({ length: 10 }, (_, i) => `<i${i < on ? ' class="on"' : ''}></i>`).join(''); };
    const S = p.stats;
    $('gar-stats').innerHTML = [['SPEED', S.speed, `${S.kmh} KM/H`], ['ACCEL', S.accel, S.accel.toFixed(1)], ['HANDLING', S.handling, S.handling.toFixed(1)], ['DRIFT', S.drift, S.drift.toFixed(1)]]
      .map(([k, v, t]) => `<div class="gs-row"><small>${k}</small><span class="gs-bar">${bar(v)}</span><b>${t}</b></div>`).join('');
    $('gar-blurb').textContent = p.blurb;
    $('gar-req').innerHTML = p.req;
    const btn = $('btn-gar-action');
    $('gar-action-txt').textContent = p.action;
    btn.className = `btn ${p.actionKind === 'buy' || p.actionKind === 'select' ? 'primary' : ''} gar-act-${p.actionKind}`;
    btn.setAttribute('aria-disabled', p.actionKind === 'selected' || p.actionKind === 'poor' || p.actionKind === 'locked' ? 'true' : 'false');
    const lock = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h1v11H6V10h1zm2 0h6V7a3 3 0 0 0-6 0v3z" fill="currentColor"/></svg>';
    $('gar-list').innerHTML = m.cars.map((c) => {
      const st = c.state === 'selected' ? '<em class="sel">✓ DRIVING</em>'
        : c.state === 'owned' ? '<em class="own">OWNED</em>'
          : c.state === 'locked' ? `<em class="lock">${lock}${c.stars}★</em>`
            : `<em class="${c.state}"><i class="coin"></i>${c.price.toLocaleString('en-US')}</em>`;
      // V2: real car picture (3x2 atlas tile) instead of a plain colour swatch.
      const col = c.thumb % 3, row = Math.floor(c.thumb / 3);
      const pos = `${(col * 50).toFixed(0)}% ${(row * 100).toFixed(0)}%`;
      return `<div class="gar-card ${c.state}${c.id === m.previewId ? ' cur' : ''}" data-id="${c.id}" role="listitem" aria-label="${esc(c.name)}">`
        + `<i class="sw thumb" style="background-image:url('${assetURL('assets/cars/thumbs/atlas.jpg')}');background-position:${pos}"></i>`
        + `<b>${esc(c.name)}</b>${st}</div>`;
    }).join('');
    const cur = $('gar-list').querySelector('.gar-card.cur');
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  setGarageLoading(on) { $('gar-loading').hidden = !on; }
  /** Lap chip in the HUD race row (hidden on point-to-point events: total <= 1). */
  setLap(lap, total) {
    const el = $('race-lap');
    if (!el) return;
    el.hidden = !(total > 1 && lap > 0);
    el.textContent = `LAP ${lap}/${total}`;
  }
  showBuyConfirm({ name, price, balance }) {
    $('gar-confirm-name').textContent = name;
    $('gar-confirm-line').innerHTML = `Spend <b>${price.toLocaleString('en-US')}</b> coins? Balance after purchase: <b>${(balance - price).toLocaleString('en-US')}</b>`;
    $('gar-buy-txt').textContent = `BUY · ${price.toLocaleString('en-US')}`;
    $('gar-confirm').hidden = false;
  }
  hideBuyConfirm() { $('gar-confirm').hidden = true; }
  get buyConfirmOpen() { return !$('gar-confirm').hidden; }

  /** Pre-race brief during the countdown (pointer-events: none). */
  setBrief(head, goals) {
    const el = $('ev-brief');
    if (!head) { el.classList.remove('on'); return; }
    $('race-badge').textContent = head.replace('·', '•'); // stays on the HUD for the whole race
    $('ev-brief-head').textContent = head;
    $('ev-brief-goals').innerHTML = goals.map((g) => `<span class="${g.done ? 'done' : ''}"><i class="st${g.done ? ' on' : ''}"></i>${g.label.replace(/[&<>"]/g, '')}</span>`).join('');
    el.classList.add('on');
  }
  /**
   * Menu event subtitle, built from the live track data (no hard-coded counts).
   * @param {{lengthM:number, checkpoints:number, jumps:number}} info
   */
  setTrackInfo({ lengthM, checkpoints, jumps, laps = 1 }) {
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const len = $('ev-len'), cps = $('ev-cps'), jmp = $('ev-jumps');
    if (len) len.textContent = laps > 1 ? `${(lengthM / 1000).toFixed(1)} KM × ${laps} LAPS` : `${(lengthM / 1000).toFixed(1)} KM`;
    if (cps) cps.textContent = plural(checkpoints, 'CHECKPOINT', 'CHECKPOINTS');
    if (jmp) jmp.textContent = plural(jumps, 'JUMP', 'JUMPS');
  }
  setFooter(version, platform) {
    $('version').textContent = `v${version}`;
    // The platform name is a developer aid: visible only with ?dev in the address.
    $('platform-badge').textContent = /[?&]dev\b/.test(location.search) ? platform : '';
  }

  // ---------- Settings ----------
  syncSettings(settings) {
    document.querySelectorAll('.seg').forEach((seg) => {
      const cur = String(settings[seg.dataset.setting]);
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.value === cur));
    });
  }

  // ---------- HUD ----------
  setTouchVisible(on) { this.touch.classList.toggle('show', on); }

  updateHUD(kmh, gear, speedN, rpm = speedN) {
    const s = Math.round(kmh);
    if (s !== this.#lastSpeed) {
      this.#lastSpeed = s;
      this.#hud.speed.textContent = String(s);
      const pct = Math.min(100, speedN * 100);
      this.#hud.fill.style.width = `${pct.toFixed(1)}%`;
    }
    // The arc is a rev counter: full scale 9,000 RPM, redline above 8,000.
    const revs = Math.round(Math.max(0, Math.min(1, rpm)) * 100);
    if (revs !== this.#lastRpm && this.#hud.arc) {
      this.#lastRpm = revs;
      this.#hud.arc.style.strokeDashoffset = String(100 - revs);
      this.#hud.speedo.classList.toggle('redline', revs * 90 > 8000);
    }
    if (gear !== this.#lastGear) { this.#lastGear = gear; this.#hud.gear.textContent = String(gear); }
  }

  /**
   * AIR pill with attitude indicator.
   * @param {boolean} active
   * @param {number} seconds air time
   * @param {number} pitch car pitch in radians (+ = nose down)
   * @param {number} align car-up · surface-normal (landing safety)
   */
  setAir(active, seconds, pitch = 0, align = 1) {
    const h = this.#hud;
    if (active !== this.#airOn) {
      this.#airOn = active;
      h.air.classList.toggle('on', active);
      if (!active) { h.airFlips.textContent = ''; }
    }
    if (!active) return;
    h.airTime.textContent = seconds.toFixed(1);
    const deg = Math.round((pitch * 180) / Math.PI);
    if (deg !== this.#lastAtt) { this.#lastAtt = deg; h.attCar.setAttribute('transform', `rotate(${deg} 24 24)`); }
    const cls = align > 0.75 ? '' : align > 0.3 ? 'warn' : 'bad';
    if (cls !== this.#attClass) {
      if (this.#attClass) h.air.classList.remove(this.#attClass);
      if (cls) h.air.classList.add(cls);
      this.#attClass = cls;
    }
  }

  /** In-air rotation counter (↻ ×n / ↺ ×n). */
  setAirFlips(n, dir) {
    const el = this.#hud.airFlips;
    el.textContent = n > 0 ? `${dir > 0 ? '↻' : '↺'}×${n}` : '';
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  }

  /** Lights up the stunt buttons while airborne (touch). */
  setAirborne(on) {
    if (on === this.#airborne) return;
    this.#airborne = on;
    document.body.classList.toggle('airborne', on);
  }

  /** Drift meter. angleN 0..1 fills the bar. */
  setDrift(active, score = 0, angleN = 0) {
    const h = this.#hud;
    if (active !== this.#driftOn) { this.#driftOn = active; h.drift.classList.toggle('on', active); }
    if (!active) return;
    const sc = Math.round(score);
    if (sc !== this.#lastDrift) { this.#lastDrift = sc; h.driftScore.textContent = sc.toLocaleString('en-US'); }
    h.driftFill.style.width = `${Math.min(100, angleN * 100).toFixed(0)}%`;
  }

  /**
   * Coach card (onboarding). `keys` = [{label, cls}] key-cap icons; `html` = short text.
   * `targets` = element ids of touch controls to pulse.
   */
  coach(id, { title = '', html, keys = [], targets = [] }) {
    const h = this.#hud;
    if (this.#coachId === id && h.coach.classList.contains('on')) return;
    this.#coachId = id;
    clearTimeout(this._coachTimer);
    h.coach.classList.remove('done');
    h.coachIco.innerHTML = keys.map((k) => `<span class="k ${k.cls || ''}">${k.label}</span>`).join('');
    h.coachTxt.innerHTML = (title ? `<span class="t">${title}</span>` : '') + html;
    h.coach.classList.add('on');
    this.#placeCoach();
    this.#setCoachTargets(targets);
  }

  /** Pin the slim coach banner directly under the timer strip and drop the AIR/DRIFT pills below it. */
  #placeCoach() {
    const h = this.#hud, race = document.querySelector('#hud .race');
    const r = race ? race.getBoundingClientRect() : null;
    if (r && r.height > 0) h.coach.style.top = `${Math.round(r.bottom + 4)}px`;
    else h.coach.style.top = '';
    const top = h.coach.offsetTop || 0;
    document.body.style.setProperty('--coach-b', `${Math.round(top + h.coach.offsetHeight + 6)}px`);
    document.body.classList.add('coach-on');
  }

  /** Mark the current coach card complete (green tick), then hide it. */
  coachDone(id, html = 'Nice!') {
    const h = this.#hud;
    if (this.#coachId !== id) return;
    h.coachIco.innerHTML = '<span class="k ok">✓</span>';
    h.coachTxt.innerHTML = html;
    h.coach.classList.add('done', 'on');
    this.#placeCoach();
    this.#setCoachTargets([]);
    clearTimeout(this._coachTimer);
    this._coachTimer = setTimeout(() => this.hideCoach(id), 1600);
  }

  hideCoach(id = null) {
    if (id && this.#coachId !== id) return;
    clearTimeout(this._coachTimer);
    this.#coachId = null;
    this.#hud.coach.classList.remove('on');
    document.body.classList.remove('coach-on');
    this.#setCoachTargets([]);
  }

  get coachId() { return this.#coachId; }

  #setCoachTargets(ids) {
    for (const el of this.#coachTargets) el.classList.remove('coach-target');
    this.#coachTargets = ids.map((i) => $(i)).filter(Boolean);
    for (const el of this.#coachTargets) el.classList.add('coach-target');
  }

  // ------------------------------------------------------------ race (Stage A)
  setRaceTime(text) { if (this.#hud.raceTime.textContent !== text) this.#hud.raceTime.textContent = text; }
  setRaceInfo(cp, total, bestText, label = 'BEST') {
    this.#hud.raceCp.textContent = `${cp}/${total}`;
    this.#hud.raceBest.textContent = bestText;
    const lb = $('race-best-label');
    const title = label === 'LIMIT' ? 'TIME LIMIT' : label;
    if (lb && lb.textContent !== title) lb.textContent = title;
    if (this.#hud.raceProg) this.#hud.raceProg.style.width = `${total ? (cp / total) * 100 : 0}%`;
  }
  setSplit(text, good) {
    const el = this.#hud.raceSplit;
    el.textContent = text;
    el.className = 'race-split' + (text ? (good ? ' good' : ' bad') : '');
    clearTimeout(this._splitT);
    if (text) this._splitT = setTimeout(() => { el.textContent = ''; el.className = 'race-split'; }, 2600);
  }
  setCountdown(text) {
    const el = this.#hud.countdown;
    el.textContent = text;
    el.classList.remove('pop');
    if (text) { void el.offsetWidth; el.classList.add('pop'); }
  }
  /** V4: live race position ("P2/5") in the time cell; hidden when the event has no bots. */
  setPlace(place, total) {
    const el = this.#hud.racePos;
    if (!el) return;
    el.hidden = !(place > 0 && total > 1);
    el.closest('.race-cell').classList.toggle('has-pos', !el.hidden);
    if (!el.hidden) {
      el.innerHTML = `<b>${place}</b><i>/${total}</i>`;
      el.classList.toggle('lead', place === 1);
    }
  }
  /** V4: start lights — 0 hides, 1–3 lights that many red lamps, 'go' shows green then hides. */
  setLights(n) {
    const el = this.#hud.lights;
    if (!el) return;
    if (!n) { el.hidden = true; el.classList.remove('go'); return; }
    el.hidden = false;
    if (n === 'go') {
      el.classList.add('go');
      clearTimeout(this._lightsT);
      this._lightsT = setTimeout(() => { el.hidden = true; el.classList.remove('go'); }, 900);
      return;
    }
    clearTimeout(this._lightsT);
    el.classList.remove('go');
    el.hidden = false;
    for (let i = 0; i < 3; i++) el.children[i].classList.toggle('on', i < n);
  }
  /** V4 minimap: `pts` = pre-projected canvas polyline, `tf` = world→canvas transform. */
  setMap(pts, w, h, tf) {
    const cv = this.#hud.map;
    if (!cv) return;
    this.#map = { pts, w, h, tf, path: null };
    if (pts && pts.length > 1) {
      const path = new Path2D();
      path.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1]);
      path.closePath();
      this.#map.path = path;
    }
  }
  clearMap() { this.#map = null; }
  /** V4 minimap dots: player + rivals, world → map via the stored transform. ~10 Hz from Game. */
  updateMap(player, bots, start) {
    const m = this.#map, cv = this.#hud.map;
    if (!m || !m.path || !cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, m.w, m.h);
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(10, 12, 16, 0.72)'; ctx.lineJoin = 'round';
    ctx.stroke(m.path);
    ctx.lineWidth = 2.6; ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.stroke(m.path);
    if (start) { this.#mapDot(ctx, start, 2.6, '#ffb000'); }
    for (const b of bots || []) this.#mapDot(ctx, b, 3, '#3fb6ff');
    if (player) this.#mapDot(ctx, player, 3.6, '#ffffff');
  }
  #mapDot(ctx, p, r, color) {
    const m = this.#map.tf;
    const x = m.ox + (p.x - m.x0) * m.k, y = m.oy + (p.z - m.z0) * m.k;
    ctx.beginPath(); ctx.arc(x, y, r + 1.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10,12,16,0.8)'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
  }
  /**
   * Results card.
   * tiles: [{label, value, unit?, hero?, badge?:{text, cls:'up'|'down'|'pb'}}]
   */
  setLimitWarn(on) { $('race-best-cell').classList.toggle('warn', !!on); }

  /** Show or hide an ad button or the ad blocker. */
  $ad(id, on) { $(id).hidden = !on; }

  showResults({ adBonus = 0, time, best, pb, splits, stats = '', tiles = [], title, head = '', bestLine = null, goals = [], next = false, failed = false, coins = null, place = 0 }) {
    $('res-title').textContent = title || (pb ? 'NEW PERSONAL BEST!' : 'FINISH');
    $('res-head').textContent = head;
    // V3: rival finish position ("FINISHED 2ND"), hidden when the event has no bots.
    const rp = $('res-place');
    rp.hidden = !place;
    if (place) rp.textContent = `FINISHED ${place}${place === 1 ? 'ST' : place === 2 ? 'ND' : place === 3 ? 'RD' : 'TH'}`;
    rp.classList.toggle('won', place === 1);
    $('res-time').textContent = time;
    const b = $('res-best');
    b.textContent = bestLine !== null ? bestLine : pb ? (best ? `PREVIOUS BEST ${best}` : 'FIRST CLEAN RUN') : `BEST ${best}`;
    b.className = 'res-best' + (pb ? ' pb' : '');
    $('results').classList.toggle('failed', !!failed);
    $('res-goals').innerHTML = goals.map((g) => `<li class="${g.done ? 'done' : ''}${g.isNew ? ' new' : ''}"><i class="st${g.done ? ' on' : ''}"></i>`
      + `<span>${String(g.label).replace(/[&<>"]/g, '')}</span>${g.isNew ? '<em>NEW</em>' : ''}</li>`).join('');
    const rating = $('res-rating'), won = goals.filter((g) => g.done).length;
    rating.hidden = failed || !goals.length;
    rating.innerHTML = goals.map((_, i) => `<i class="st${i < won ? ' on' : ''}" style="animation-delay:${0.15 + i * 0.18}s"></i>`).join('');
    this.$ad('btn-res-ad', adBonus > 0);
    $('btn-res-ad').querySelector('span').textContent = `AD · +${adBonus.toLocaleString('en-US')}`;
    $('btn-res-next').hidden = !next;
    $('btn-restart').classList.toggle('primary', !next);
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    $('res-tiles').innerHTML = tiles.map((t) => `<div class="res-tile${t.hero ? ' hero' : ''}"><small>${esc(t.label)}</small>`
      + `<b>${esc(t.value)}${t.unit ? `<u>${esc(t.unit)}</u>` : ''}</b>${t.badge ? `<em class="${t.badge.cls}">${esc(t.badge.text)}</em>` : ''}</div>`).join('');
    $('res-splits').innerHTML = splits.map((t, i) => `<li><small>CP${i + 1}</small><b>${t}</b></li>`).join('');
    $('res-stats').textContent = stats;
    const rc = $('res-coins');
    rc.hidden = !coins;
    if (coins) {
      $('res-coins-total').textContent = `+${coins.total.toLocaleString('en-US')}`;
      $('res-coins-lines').textContent = coins.lines.length
        ? coins.lines.map((l) => `${l.label} ${l.coins}`).join(' · ') + (coins.capped ? ' · DAILY REPLAY LIMIT' : '')
        : (coins.capped ? 'DAILY REPLAY LIMIT REACHED — STARS STILL PAY' : 'NO COINS THIS RUN');
      rc.classList.toggle('zero', coins.total === 0);
    }
    this.show('results');
  }

  /** Legacy toast API → pooled notification. cls: 'small' | 'gold' | 'cyan' | 'bad' (combinable). */
  toast(text, cls = '') {
    const small = cls.includes('small');
    const tone = cls.includes('bad') ? 'bad' : cls.includes('gold') ? 'gold' : '';
    this.notify(text, { tier: small ? 1 : 2, cls: tone });
  }

  /**
   * Floating notification from a fixed pool (at most 3 visible; the oldest is recycled).
   * @param {string} text  @param {{pts?:number, tier?:1|2|3, cls?:string, sub?:string}} o
   */
  notify(text, { pts = 0, tier = 1, cls = '', sub = '' } = {}) {
    const now = performance.now();
    let visible = 0;
    for (const n of this.#notes) if (n.el.classList.contains('show')) visible++;
    if (visible >= 3) { // hide the oldest visible
      let old = null;
      for (const n of this.#notes) if (n.el.classList.contains('show') && (!old || n.t < old.t)) old = n;
      if (old) old.el.classList.remove('show');
    }
    const n = this.#notes[this.#noteNext];
    this.#noteNext = (this.#noteNext + 1) % this.#notes.length;
    n.t = now;
    n.txt.textContent = text;
    n.pts.textContent = pts ? `+${pts.toLocaleString('en-US')}` : '';
    n.sub.textContent = sub;
    n.el.className = `note t${tier}${cls ? ' ' + cls : ''}`;
    void n.el.offsetWidth; // restart the animation
    n.el.classList.add('show');
    this.toasts.appendChild(n.el); // newest at the bottom of the lane
  }

  /** Stunt points + combo multiplier chip. timerFrac 0..1 = combo window remaining. */
  setCombo(points, mult, timerFrac, show) {
    const h = this.#hud, c = this.#combo;
    if (!h.combo) return;
    if (show !== c.on) { c.on = show; h.combo.classList.toggle('on', show); }
    if (points !== c.pts) { c.pts = points; h.comboPts.textContent = points.toLocaleString('en-US'); }
    if (mult !== c.mult) {
      const up = mult > c.mult && mult > 1;
      c.mult = mult;
      h.combo.classList.toggle('chain', mult > 1);
      h.comboX.textContent = `×${mult}`;
      if (up) { h.comboMult.classList.remove('pop'); void h.comboMult.offsetWidth; h.comboMult.classList.add('pop'); }
    }
    const f = Math.round(timerFrac * 50) / 50;
    if (f !== c.frac) { c.frac = f; h.comboFill.style.width = `${(f * 100).toFixed(0)}%`; }
  }

  /** Flash the combo chip red when a combo is lost. */
  comboLost() {
    const h = this.#hud; if (!h.combo) return;
    h.combo.classList.add('lost');
    clearTimeout(this._lostT);
    this._lostT = setTimeout(() => h.combo.classList.remove('lost'), 700);
  }

  /** Nitro charge (0..1 tank), whole bursts available, active burn. */
  setNitro(charge, bursts, active, segCost) {
    const h = this.#hud, s = this.#nos;
    if (!h.nitroBtn && !h.nitroMeter) return;
    const pct = Math.round(charge * 100);
    if (pct !== s.pct) {
      s.pct = pct;
      if (h.nitroRing) h.nitroRing.style.strokeDashoffset = String(100 - pct);
      h.nitroSegs.forEach((seg, i) => {
        const k = Math.max(0, Math.min(1, (charge - i * segCost) / segCost));
        seg.firstElementChild.style.width = `${(k * 100).toFixed(0)}%`;
        seg.classList.toggle('full', k >= 0.999);
      });
    }
    if (bursts !== s.bursts) { s.bursts = bursts; if (h.nitroCount) h.nitroCount.textContent = `×${bursts}`; }
    const ready = bursts > 0;
    if (ready !== s.ready) {
      s.ready = ready;
      h.nitroBtn && h.nitroBtn.classList.toggle('ready', ready);
      h.nitroMeter && h.nitroMeter.classList.toggle('ready', ready);
      if (ready && h.nitroBtn) { h.nitroBtn.classList.remove('pop'); void h.nitroBtn.offsetWidth; h.nitroBtn.classList.add('pop'); }
    }
    if (active !== s.active) {
      s.active = active;
      h.nitroBtn && h.nitroBtn.classList.toggle('active', active);
      h.nitroMeter && h.nitroMeter.classList.toggle('active', active);
      h.speedo && h.speedo.classList.toggle('nos', active);
      document.body.classList.toggle('nos', active);
    }
  }

  nitroDenied() {
    const b = this.#hud.nitroBtn; if (!b) return;
    b.classList.remove('denied'); void b.offsetWidth; b.classList.add('denied');
  }

  /** Fade to black and back; `midway` runs while the screen is covered. */
  async fadeThrough(midway) {
    this.fadeEl.classList.add('on');
    await new Promise((r) => setTimeout(r, 300));
    await midway();
    this.fadeEl.classList.remove('on');
  }

  setRotate(on) { this.rotateEl.classList.toggle('show', on); }
}
