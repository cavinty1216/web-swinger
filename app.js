/* =========================================================================
   WEB SWINGER 3.0 — app.js
   DOM / HUD / reticle / graphics drawer · audio (lo-fi pad + wind + SFX) ·
   input (keyboard · mouse · touch ergonomics) · aerial motes ·
   render orchestration (planar reflection → HDR post chain) · main loop
   ========================================================================= */
(function () {
'use strict';
const THREE = window.THREE;
const $ = (id) => document.getElementById(id);
const WS = window.WS3;
if (!THREE || !WS || !WS.renderer || !WS.game) {
  $('fatal').classList.remove('hidden');
  $('title-screen').classList.add('hidden');
  return;
}
const { clamp, lerp } = WS;
const G = WS.game;
const state = G.state, player = G.player;
const city = WS.city, cells = city.cells;
const scene = WS.scene, camera = WS.camera;
const post = WS.post;
const A = WS.assets;

/* ------------------------------ hero ----------------------------------- */
const hero = WS.buildHero();
hero.visible = false;
G.setHero(hero);

/* ------------------------------ DOM refs ------------------------------- */
const el = {
  title: $('title-screen'), btnPlay: $('btn-play'), btnModeScore: $('btn-mode-score'),
  todChips: Array.from(document.querySelectorAll('.tod-chip')),
  gfxChips: Array.from(document.querySelectorAll('.gfx-chip')),
  hud: $('hud'), dist: $('dist'), modeChip: $('mode-chip'), timer: $('timer'),
  scoreBox: $('score-box'), score: $('score'), bestScore: $('best-score'),
  combo: $('combo'), comboX: $('combo-x'), comboFill: $('combo-fill'),
  speedNum: $('speed-num'), speedFill: $('speed-fill'),
  btnMute: $('btn-mute'), btnReset: $('btn-reset'), btnZip: $('btn-zip'), btnTod: $('btn-tod'),
  btnPause: $('btn-pause'), btnZen: $('btn-zen'), btnTrick: $('btn-trick'), btnDive: $('btn-dive'),
  btnGfx: $('btn-gfx'), btnSwing: $('btn-swing'), btnJump: $('btn-jump'),
  zipPips: Array.from(document.querySelectorAll('#zip-pips i')), padPill: $('pad-pill'),
  actions: $('actions'), gfxPanel: $('gfx-panel'), gfxPresets: Array.from(document.querySelectorAll('#gfx-presets button')),
  gfxPresetLabel: $('gfx-preset-label'), gfxMeta: $('gfx-meta'),
  tgMb: $('tg-mb'), tgRefl: $('tg-refl'), tgRays: $('tg-rays'),
  reticle: $('reticle'), flash: $('flash'), hint: $('hint'), feed: $('feed'),
  pause: $('pause-screen'), btnResume: $('btn-resume'), btnPRestart: $('btn-p-restart'),
  btnPFree: $('btn-p-free'), btnPScore: $('btn-p-score'),
  result: $('result-screen'), medal: $('medal'), resultScore: $('result-score'), resultSub: $('result-sub'),
  btnRetry: $('btn-retry'), btnFreeOut: $('btn-free-out'),
  fx: $('fx')
};
const fxCanvas = $('fx');

/* ------------------------------ audio ---------------------------------- */
const PAD_CHORDS = [
  [130.81, 164.81, 196.00, 246.94, 293.66], // Cmaj9
  [110.00, 130.81, 164.81, 196.00, 246.94], // Am7
  [87.31, 130.81, 174.61, 220.00, 261.63],  // Fmaj7
  [98.00, 146.83, 196.00, 246.94, 293.66]   // G6/9
];
const PAD_PENTA = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.5];
const SFX = {
  ctx: null, master: null, windGain: null, windFilter: null, muted: false, noise: null,
  padGain: null, padFilter: null, padVoices: [], padTimer: null, padChord: 0,
  init() {
    if (this.ctx) { this.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.85;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'lowpass'; this.windFilter.frequency.value = 400; this.windFilter.Q.value = 0.7;
      this.windGain = this.ctx.createGain(); this.windGain.gain.value = 0;
      src.connect(this.windFilter).connect(this.windGain).connect(this.master);
      src.start();
      this.startPad();
    } catch (e) { this.ctx = null; }
  },
  startPad() {
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 760; lp.Q.value = 0.5;
    const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.06;
    const lfoG = this.ctx.createGain(); lfoG.gain.value = 240;
    lfo.connect(lfoG).connect(lp.frequency); lfo.start();
    const pg = this.ctx.createGain(); pg.gain.value = 0.0;
    lp.connect(pg).connect(this.master);
    this.padGain = pg; this.padFilter = lp;
    for (let i = 0; i < 5; i++) {
      const o = this.ctx.createOscillator(); o.type = i === 3 ? 'sine' : 'triangle';
      o.frequency.value = PAD_CHORDS[0][i];
      o.detune.value = (i - 2) * 4;
      const g = this.ctx.createGain(); g.gain.value = 0.0001;
      o.connect(g).connect(lp); o.start();
      this.padVoices.push({ osc: o, gain: g });
    }
    const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const nf = this.ctx.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 300; nf.Q.value = 0.4;
    const ng = this.ctx.createGain(); ng.gain.value = 0.05;
    src.connect(nf).connect(ng).connect(this.master); src.start();
    pg.gain.setTargetAtTime(0.075, this.ctx.currentTime, 2.2);
    this.padChord = 0;
    this.padStep();
    this.padTimer = setInterval(() => this.padStep(), 6400);
  },
  padStep() {
    if (!this.ctx) return;
    const chord = PAD_CHORDS[this.padChord % PAD_CHORDS.length];
    this.padChord++;
    const t = this.ctx.currentTime;
    for (let i = 0; i < this.padVoices.length; i++) {
      const v = this.padVoices[i];
      v.osc.frequency.setTargetAtTime(chord[i], t, 0.6);
      v.gain.gain.setTargetAtTime(0.05 * (i === 0 ? 1.25 : i === 1 ? 1.0 : 0.8), t, 1.6);
    }
    if (this.padChord > 1 && Math.random() < 0.7) {
      const f = PAD_PENTA[Math.floor(Math.random() * PAD_PENTA.length)];
      this._tone(f, f * 0.997, 2.8, 0.028, 'sine', 0.3 + Math.random() * 1.2);
      this._tone(f * 2, f * 2, 2.0, 0.012, 'sine', 0.5 + Math.random());
    }
  },
  resume() { if (this.ctx && this.ctx.state === 'suspended') { this.ctx.resume().catch(() => {}); } },
  setMute(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.04); },
  _noise(dur, f0, f1, q, vol, type = 'bandpass', delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    const off = Math.random() * 1.3;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, off, dur + 0.06);
  },
  _tone(f0, f1, dur, vol, type = 'sine', delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  },
  thwip() { this._noise(0.12, 4200, 900, 3.0, 0.5); this._tone(1500, 340, 0.09, 0.12, 'triangle'); this._noise(0.05, 6500, 3000, 1.5, 0.2, 'highpass', 0.015); },
  zip() { this._noise(0.32, 340, 3200, 1.5, 0.4); this._tone(200, 720, 0.28, 0.11, 'sawtooth'); },
  whoosh(k = 1) { this._noise(0.3, 480, 2600, 0.8, 0.26 * k, 'lowpass'); this._tone(300, 640, 0.22, 0.06 * k, 'sine'); },
  thud() { this._tone(120, 48, 0.18, 0.3, 'sine'); this._noise(0.1, 420, 120, 0.7, 0.16, 'lowpass'); },
  jump() { this._tone(240, 520, 0.16, 0.1, 'triangle'); this._noise(0.16, 500, 1400, 1.0, 0.16, 'bandpass'); },
  hop() { this._noise(0.2, 700, 2200, 1.0, 0.18, 'bandpass'); this._tone(400, 760, 0.14, 0.07, 'sine'); },
  chime(combo) {
    const base = 640 * Math.pow(1.055, Math.min(combo, 10));
    this._tone(base, base, 0.28, 0.14, 'sine'); this._tone(base * 1.5, base * 1.5, 0.34, 0.11, 'sine', 0.055);
    this._tone(base * 2, base * 2, 0.4, 0.08, 'triangle', 0.11); this._noise(0.24, 5200, 2600, 1, 0.1, 'highpass');
  },
  ring() { this._tone(880, 1320, 0.3, 0.1, 'sine'); this._tone(1320, 1760, 0.36, 0.07, 'sine', 0.05); },
  trick() { this._tone(280, 920, 0.3, 0.1, 'triangle'); this._noise(0.34, 600, 2800, 1.2, 0.22, 'bandpass'); },
  launchCharge() { this._tone(180, 900, 0.32, 0.09, 'sine'); this._noise(0.3, 300, 1600, 1.4, 0.16); },
  pointLaunch() {
    this._tone(170, 36, 0.5, 0.5, 'sine'); this._noise(0.45, 1400, 140, 0.7, 0.42, 'lowpass');
    this._tone(1800, 900, 0.14, 0.07, 'triangle', 0.03); this._noise(0.22, 5200, 1800, 1.2, 0.12, 'highpass');
  },
  wallStep() { this._noise(0.06, 1000, 380, 1.3, 0.16); this._tone(170, 110, 0.04, 0.05, 'sine'); },
  medal(tier) {
    const seq = tier >= 3 ? [523.25, 659.25, 783.99, 1046.5] : tier >= 2 ? [440, 523.25, 659.25] : [392, 493.88];
    seq.forEach((f, i) => this._tone(f, f, 0.5, 0.1, 'triangle', i * 0.13));
  },
  ui() { this._tone(520, 800, 0.13, 0.11, 'triangle'); },
  updateWind(speed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const k = clamp((speed - 6) / 70, 0, 1);
    this.windGain.gain.setTargetAtTime(k * 0.26, t, 0.12);
    this.windFilter.frequency.setTargetAtTime(260 + k * 1100, t, 0.15);
  }
};
G.sfx = {
  thwip: () => SFX.thwip(), zip: () => SFX.zip(), whoosh: (k) => SFX.whoosh(k), thud: () => SFX.thud(),
  jump: () => SFX.jump(), hop: () => SFX.hop(), ring: () => SFX.ring(), trick: () => SFX.trick(),
  launchCharge: () => SFX.launchCharge(), pointLaunch: () => SFX.pointLaunch(), wallStep: () => SFX.wallStep(),
  chime: (c) => SFX.chime(c), medal: (t) => SFX.medal(t)
};

/* ------------------------------ score + feed --------------------------- */
const BEST_DIST_KEY = 'webswinger_best_v1';
const BEST_SCORE_KEY = 'webswinger_bestscore_v2';
const BEST_ATTACK_KEY = 'webswinger_bestattack_v2';
const COMBO_TIME = 4.6;
try {
  state.best = parseFloat(localStorage.getItem(BEST_DIST_KEY)) || 0;
  state.bestScore = parseFloat(localStorage.getItem(BEST_SCORE_KEY)) || 0;
  state.bestAttack = parseFloat(localStorage.getItem(BEST_ATTACK_KEY)) || 0;
} catch (e) { /* ignore */ }
let bestSaveT = 0, bestScoreDirty = false;
function persistBest() {
  try {
    localStorage.setItem(BEST_DIST_KEY, String(Math.round(state.best)));
    localStorage.setItem(BEST_SCORE_KEY, String(Math.round(state.bestScore)));
    localStorage.setItem(BEST_ATTACK_KEY, String(Math.round(state.bestAttack)));
  } catch (e) { /* ignore */ }
}
function comboPop() {
  if (state.zen) return;
  el.combo.classList.remove('pop'); void el.combo.offsetWidth; el.combo.classList.add('pop');
}
function addFeed(label, gain, mul) {
  if (state.mode !== 'attack') return;
  const div = document.createElement('div');
  div.className = 'feed-item';
  div.innerHTML = '<b>+' + gain.toLocaleString('ko-KR') + '</b> ' + label + ' <span>×' + mul + '</span>';
  el.feed.appendChild(div);
  while (el.feed.children.length > 4) el.feed.removeChild(el.feed.firstChild);
  setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, 1700);
}
function award(base, label) {
  if (state.mode !== 'attack' || state.phase !== 'playing') return;
  player.combo++; player.comboT = COMBO_TIME;
  const mul = 1 + Math.min(player.combo, 9);
  const gain = Math.round(base * mul);
  state.score += gain;
  if (state.score > state.bestScore) { state.bestScore = state.score; bestScoreDirty = true; }
  if (state.score > state.bestAttack) { state.bestAttack = state.score; bestScoreDirty = true; }
  addFeed(label, gain, mul); comboPop();
  if (bestScoreDirty) { persistBest(); bestScoreDirty = false; }
}
function awardFlat(base, label) {
  if (state.mode !== 'attack' || state.phase !== 'playing') return;
  const mul = 1 + Math.min(player.combo, 9);
  const gain = Math.round(base * mul);
  state.score += gain;
  if (state.score > state.bestScore) state.bestScore = state.score;
  if (state.score > state.bestAttack) state.bestAttack = state.score;
  addFeed(label, gain, mul);
}
G.setAward(award, awardFlat);

/* ------------------------------ graphics preset / toggles ------------- */
const GFX_KEY = 'webswinger_gfx_v3';
function isTouchLayout() {
  return (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || (navigator.maxTouchPoints || 0) > 0 || window.innerWidth <= 820;
}
function loadGfx() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(GFX_KEY) || 'null'); } catch (e) { /* ignore */ }
  if (saved && WS.QUALITY_PRESETS[saved.preset]) {
    post.preset = saved.preset;
    if (saved.toggles) for (const k in saved.toggles) if (k in post.toggles) post.toggles[k] = !!saved.toggles[k];
  } else {
    post.preset = window.innerWidth <= 820 && isTouchLayout() ? 'HIGH' : 'ULTRA';
  }
  post.act = null;
  post.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  post.act = post.act || {};
}
function saveGfx() {
  try { localStorage.setItem(GFX_KEY, JSON.stringify({ preset: post.preset, toggles: post.toggles })); } catch (e) { /* ignore */ }
}
function applyPreset(name) {
  if (!WS.QUALITY_PRESETS[name]) return;
  post.setPreset(name);
  post.act = post.act || {};
  const pr = WS.QUALITY_PRESETS[name];
  city.setDensity(pr.props);
  motes.count = Math.max(1, Math.round(MOTE_N * pr.motes));
  WS.applyTodCore(state.tod);
  saveGfx();
  syncGfxUI();
}
function applyToggle(k, v) {
  post.setToggle(k, v);
  post.act = post.act || {};
  WS.applyTodCore(state.tod);
  saveGfx(); syncGfxUI();
}
function syncGfxUI() {
  el.gfxPresetLabel.textContent = post.preset;
  for (const b of el.gfxPresets) b.classList.toggle('on', b.dataset.preset === post.preset);
  for (const b of el.gfxChips) b.classList.toggle('on', b.dataset.preset === post.preset);
  el.tgMb.checked = !!post.toggles.motionBlur;
  el.tgRefl.checked = !!post.toggles.reflections;
  el.tgRays.checked = !!post.toggles.rays;
  const a = post.act || {};
  el.gfxMeta.textContent = (a.rays ? 'Volumetric rays ON' : 'Volumetric rays OFF') + ' · ' + post.W + '×' + post.H +
    '\nBloom ×' + (a.bloomLevels || 0) + ' · Reflection ' + (a.reflections ? Math.round(a.reflScale * 100) + '%' : 'off') +
    '\nHDRI IBL: ' + (WS.envRTs && Object.keys(WS.envRTs).length ? Object.keys(WS.envRTs).join(' / ') : 'fallback');
}

/* ------------------------------ TOD UI --------------------------------- */
function updateTodUI() {
  if (el.btnTod) el.btnTod.textContent = WS.TODS[state.tod].icon;
  for (const c of el.todChips) c.classList.toggle('on', c.dataset.tod === state.tod);
  document.body.dataset.tod = state.tod;
}
function applyTod(name) {
  if (!WS.TODS[name]) return;
  state.tod = name;
  WS.applyTodCore(name);
  updateTodUI();
}
function cycleTod() {
  const i = WS.TOD_ORDER.indexOf(state.tod);
  applyTod(WS.TOD_ORDER[(i + 1) % WS.TOD_ORDER.length]);
  SFX.init(); SFX.ui();
}

/* ------------------------------ aerial motes (InstancedMesh) ----------- */
const MOTE_N = 220;
const moteGeo = new THREE.PlaneGeometry(0.3, 0.3);
const moteMat = new THREE.MeshBasicMaterial({
  map: A.haloTexture, color: 0xffffff, transparent: true, opacity: 0.55,
  blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false
});
const motes = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_N);
motes.frustumCulled = false;
motes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const moteData = [];
{
  const r = WS.rngFrom(7771);
  const cWarm = new THREE.Color(1.9, 1.55, 1.1), cCool = new THREE.Color(0.85, 1.35, 1.8);
  for (let i = 0; i < MOTE_N; i++) {
    moteData.push({
      x: (r() - 0.5) * 90, y: 3 + r() * 55, z: (r() - 0.5) * 90,
      vx: (r() - 0.5) * 0.9, vy: 0.15 + r() * 0.5, vz: (r() - 0.5) * 0.9,
      s: 0.45 + r() * 1.35, ph: r() * 6.28
    });
    motes.setColorAt(i, r() < 0.6 ? cWarm : cCool);
  }
  if (motes.instanceColor) motes.instanceColor.needsUpdate = true;
}
scene.add(motes);
const _mo = new THREE.Object3D();
function updateMotes(dt) {
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
  const q = camera.quaternion, t = state.t;
  for (let i = 0; i < MOTE_N; i++) {
    const m = moteData[i];
    m.x += (m.vx + Math.sin(t * 0.6 + m.ph) * 0.35) * dt;
    m.y += m.vy * dt;
    m.z += (m.vz + Math.cos(t * 0.5 + m.ph) * 0.35) * dt;
    if (m.x - cx > 46) m.x -= 92; else if (m.x - cx < -46) m.x += 92;
    if (m.z - cz > 46) m.z -= 92; else if (m.z - cz < -46) m.z += 92;
    if (m.y > cy + 40) m.y -= 72; else if (m.y < cy - 32) m.y += 72;
    if (m.y < 1.5) m.y = 1.5;
    const tw = 0.75 + 0.25 * Math.sin(t * 1.7 + m.ph);
    _mo.position.set(m.x, m.y, m.z);
    _mo.quaternion.copy(q);
    _mo.scale.setScalar(m.s * tw);
    _mo.updateMatrix();
    motes.setMatrixAt(i, _mo.matrix);
  }
  motes.instanceMatrix.needsUpdate = true;
}

/* ------------------------------ speed lines fx ------------------------- */
const fx = { ctx: fxCanvas.getContext('2d'), w: 0, h: 0, dpr: 1, seeds: [] };
for (let i = 0; i < 54; i++) {
  fx.seeds.push({ a: Math.random() * Math.PI * 2, p: Math.random(), sp: 0.5 + Math.random() * 0.8, len: 0.06 + Math.random() * 0.14, w: 1 + Math.random() * 1.6 });
}
function drawSpeedLines(speed, diveK) {
  const c = fx.ctx;
  if (!c) return;
  c.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0);
  c.clearRect(0, 0, fx.w, fx.h);
  const inten = clamp(clamp((speed - 22) / 48, 0, 1) + (diveK || 0) * 0.42, 0, 1.2);
  if (inten <= 0.01 || state.zen) return;
  const cx = fx.w * 0.5, cy = fx.h * 0.46;
  const R = Math.max(fx.w, fx.h) * 0.62;
  c.lineCap = 'round';
  for (let i = 0; i < fx.seeds.length; i++) {
    const s = fx.seeds[i];
    const p = (s.p + state.t * (0.25 + s.sp * (0.6 + inten))) % 1;
    const r0 = (0.34 + p * 0.78) * R;
    const len = s.len * R * (0.5 + inten);
    const ca = Math.cos(s.a), sa = Math.sin(s.a);
    const fade = Math.sin(p * Math.PI);
    c.strokeStyle = 'rgba(255,246,230,' + ((0.04 + 0.24 * inten) * fade).toFixed(3) + ')';
    c.lineWidth = s.w * (0.6 + inten);
    c.beginPath(); c.moveTo(cx + ca * r0, cy + sa * r0); c.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len)); c.stroke();
  }
}

/* ------------------------------ HUD ------------------------------------ */
const last = { d: -1, kmh: -1, combo: -1, score: -1, time: -1, mode: '', bs: -1 };
let hintShown = false;
let gfxMetaT = 0;
function updateHUD(dt) {
  const attack = state.mode === 'attack';
  const d = Math.round(state.distance);
  if (d !== last.d) { el.dist.textContent = d.toLocaleString('ko-KR') + ' m'; last.d = d; }
  const kmh = Math.round(player.vel.length() * 3.6);
  if (kmh !== last.kmh) {
    el.speedNum.textContent = kmh;
    el.speedFill.style.width = clamp(kmh / (WS.MAX_SPEED * 3.6) * 100, 0, 100).toFixed(1) + '%';
    last.kmh = kmh;
  }
  if (state.mode !== last.mode) {
    last.mode = state.mode;
    el.scoreBox.classList.toggle('hidden', !attack);
    el.timer.classList.toggle('hidden', !attack);
    el.modeChip.textContent = attack ? 'SCORE ATTACK' : 'FREE FLOW';
    el.combo.classList.add('hidden');
    last.combo = -1; last.score = -1; last.time = -1; last.bs = -1;
  }
  if (attack) {
    const sc = Math.round(state.score);
    if (sc !== last.score) {
      el.score.textContent = sc.toLocaleString('ko-KR');
      if (last.score >= 0) { el.score.classList.remove('pop'); void el.score.offsetWidth; el.score.classList.add('pop'); }
      last.score = sc;
    }
    const bs = Math.round(state.bestScore);
    if (bs !== last.bs) { el.bestScore.textContent = bs.toLocaleString('ko-KR'); last.bs = bs; }
    const tl = Math.max(0, Math.ceil(state.timeLeft));
    if (tl !== last.time) {
      el.timer.textContent = Math.floor(tl / 60) + ':' + String(tl % 60).padStart(2, '0');
      el.timer.classList.toggle('low', tl <= 10);
      last.time = tl;
    }
    const combo = player.combo;
    if (combo !== last.combo) {
      if (combo > 0) { el.combo.classList.remove('hidden'); el.comboX.textContent = '×' + (1 + Math.min(combo, 9)); }
      else el.combo.classList.add('hidden');
      last.combo = combo;
    }
    if (combo > 0) el.comboFill.style.width = clamp(player.comboT / COMBO_TIME * 100, 0, 100).toFixed(1) + '%';
  }
  const locked = G.isPerchLocked();
  for (let i = 0; i < el.zipPips.length; i++) el.zipPips[i].classList.toggle('on', i < player.zipCharges);
  el.btnZip.classList.toggle('cool', player.zipCharges <= 0 && !locked && player.launchWindow <= 0);
  el.btnZip.classList.toggle('ready', locked);
  el.btnTrick.classList.toggle('cool', player.trickCooldown > 0.05 || player.mode !== 'free');
  el.btnJump.classList.toggle('ready', player.launchWindow > 0);
  el.btnDive.classList.toggle('active', !!player.diving);
  el.btnSwing.classList.toggle('pressing', !!(G.input.swingHeld || (G.input.pointerHeld && player.mode === 'swing')));

  if (state.phase === 'playing' && !state.paused) {
    state.hintT += dt;
    if (state.hintT < 8.5) { if (!hintShown) { hintShown = true; } el.hint.classList.add('show'); }
    else if (el.hint.classList.contains('show')) el.hint.classList.remove('show');
  } else if (el.hint.classList.contains('show')) el.hint.classList.remove('show');

  gfxMetaT += dt;
  if (gfxMetaT > 0.6 && !el.gfxPanel.classList.contains('hidden')) { gfxMetaT = 0; syncGfxUI(); }
}

/* ------------------------------ reticle -------------------------------- */
const proj = new THREE.Vector3();
function updateReticle() {
  const rel = el.reticle;
  if (state.phase !== 'playing' || state.paused || state.zen) { rel.className = 'hidden'; return; }
  let pt = null, cls = '';
  if (player.mode === 'swing') { pt = player.anchor; cls = 'swing'; }
  else if (player.mode === 'zip' || player.mode === 'launch') { pt = player.anchor; cls = 'zip'; }
  else if (player.previewValid) { pt = player.preview; cls = 'aim'; }
  else if (player.zipValid) { pt = player.previewZip; cls = 'orth'; }
  else if (G.isPerchLocked()) { pt = G.perchPt; cls = 'lock'; }
  if (!pt) { rel.className = 'hidden'; return; }
  proj.copy(pt).project(camera);
  if (proj.z < 1 && proj.z > -1 && proj.x > -1.04 && proj.x < 1.04 && proj.y > -1.04 && proj.y < 1.04) {
    rel.style.left = ((proj.x * 0.5 + 0.5) * 100).toFixed(2) + '%';
    rel.style.top = ((-proj.y * 0.5 + 0.5) * 100).toFixed(2) + '%';
    rel.className = cls;
  } else rel.className = 'hidden';
}

/* ------------------------------ world update --------------------------- */
const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
blackTex.needsUpdate = true;
const _projV = new THREE.Vector3(), _fwd = new THREE.Vector3();
const camRight = new THREE.Vector3(), camUp = new THREE.Vector3();

function updateWorld(dt, focus) {
  const sunDir = WS.sunDir;
  WS.sky.position.copy(camera.position);
  WS.skyMat.uniforms.uTime.value = state.t;
  WS.sunSprite.position.copy(camera.position).addScaledVector(sunDir, 1150);
  const L = WS.lights;
  L.sun.position.set(focus.x + sunDir.x * 160, focus.y + sunDir.y * 160, focus.z + sunDir.z * 160);
  L.sun.target.position.copy(focus);
  L.rim.position.set(focus.x - sunDir.x * 120, focus.y + 60, focus.z - sunDir.z * 120);
  L.rim.target.position.copy(focus);
  G.updateRings(dt, focus);
  updateMotes(dt);

  // soft wind streak particles ahead of the hero while flying fast
  if (state.phase === 'playing' && !state.paused) {
    const v = player.vel, sp = v.length();
    if (sp > 30) {
      camRight.setFromMatrixColumn(camera.matrixWorld, 0);
      camUp.setFromMatrixColumn(camera.matrixWorld, 1);
      const cd = G.camDir;
      for (let k = 0; k < 2; k++) {
        const ahead = 12 + Math.random() * 26;
        const rx = (Math.random() - 0.5) * 18, ry = (Math.random() - 0.5) * 10;
        const wx = player.pos.x + cd.x * ahead + camRight.x * rx + camUp.x * ry;
        const wy = player.pos.y + camRight.y * rx + camUp.y * ry;
        const wz = player.pos.z + cd.z * ahead + camRight.z * rx + camUp.z * ry;
        G.spawnParticle(wx, wy, wz, -v.x * 0.22, -v.y * 0.22, -v.z * 0.22, 0.75, 0.9, 1.0, 0.26, 0, 0);
      }
    }
  }
}

/* ------------------------------ render orchestration ------------------- */
function renderWorld() {
  const T = WS.TODS[state.tod];
  const gu = A.groundMat.uniforms;
  const reflOn = !!(post.act && post.act.reflections && post.rt.refl);
  if (reflOn) {
    post.renderReflection(scene, camera, [A.groundPlane, motes], [WS.sky, WS.sunSprite]);
    gu.tRefl.value = post.rt.refl.texture;
    gu.uReflMatrix.value.copy(post.reflMatrix);
    gu.uReflStrength.value = T.ground.refl;
  } else {
    gu.tRefl.value = blackTex;
    gu.uReflStrength.value = 0;
  }
  gu.uTime.value = state.t;

  // sun position on screen → volumetric god rays
  camera.getWorldDirection(_fwd);
  const facing = _fwd.dot(WS.sunDir);
  let sunVis = 0, sx = 0.5, sy = 0.5;
  if (facing > -0.08) {
    _projV.copy(camera.position).addScaledVector(WS.sunDir, 1200).project(camera);
    sx = _projV.x * 0.5 + 0.5; sy = _projV.y * 0.5 + 0.5;
    sunVis = WS.smoothstep(-0.08, 0.3, facing) * (1 - WS.smoothstep(0.72, 1.3, Math.max(Math.abs(_projV.x), Math.abs(_projV.y))));
  }
  post.runtime.sunX = sx; post.runtime.sunY = sy; post.runtime.sunVis = sunVis;
  post.runtime.speedK = state.phase === 'playing' ? state.speedK : (state.phase === 'title' ? 0.08 : 0);
  post.render(scene, camera, state.t);
}

/* ------------------------------ flow ----------------------------------- */
function setupActionButtons() {
  el.actions.classList.toggle('show', isTouchLayout() && state.phase === 'playing');
}
function setHintText() {
  el.hint.textContent = isTouchLayout()
    ? 'SWING(R2) 홀드 스윙 · JUMP(×) 릴리즈 점프·포인트 런치 · ZIP(L2+R2) 웹 짚 · DIVE(L3) 길게 · 왼쪽 드래그 시점'
    : '왼클릭/Shift 홀드 스윙 · Space 점프(스윙 중 릴리즈 점프/도착 시 포인트 런치) · 우클릭/E 웹 짚·포인트 · C/Ctrl 다이브 · Q 트릭 · 드래그 시점';
}
function startGame(mode) {
  if (typeof mode === 'string') state.mode = mode;
  state.phase = 'playing';
  state.paused = false;
  el.title.classList.add('hidden');
  el.pause.classList.add('hidden');
  el.result.classList.add('hidden');
  el.hud.classList.remove('hidden');
  SFX.init(); SFX.resume(); SFX.ui();
  G.startRun();
  hero.visible = true;
  state.hintT = 0; hintShown = false;
  setHintText();
  el.hint.classList.add('show');
  setupActionButtons();
  G.updatePerchLock();
  G.updatePreview();
}
function setPaused(p) {
  if (state.phase !== 'playing') return;
  if (state.paused === p) return;
  state.paused = p;
  el.pause.classList.toggle('hidden', !p);
  if (p) {
    G.input.pointerHeld = false; G.input.spaceHeld = false; G.input.swingHeld = false; G.input.diveHeld = false;
    G.keys.left = G.keys.right = G.keys.up = G.keys.down = false;
    G.keys.lookL = G.keys.lookR = false;
    if (player.mode === 'swing') G.releaseSwing();
  }
  SFX.init(); SFX.resume(); SFX.ui();
}
function toggleZen() {
  state.zen = !state.zen;
  document.body.classList.toggle('zen', state.zen);
  el.btnZen.classList.toggle('on', state.zen);
  SFX.init(); SFX.ui();
}
function toggleGfx() {
  el.gfxPanel.classList.toggle('hidden');
  if (!el.gfxPanel.classList.contains('hidden')) syncGfxUI();
  SFX.init(); SFX.ui();
}
function endAttack() {
  if (state.phase !== 'playing' || state.mode !== 'attack') return;
  if (player.mode === 'swing') G.releaseSwing();
  state.phase = 'result';
  state.paused = false;
  G.input.pointerHeld = false; G.input.spaceHeld = false; G.input.swingHeld = false; G.input.diveHeld = false;
  el.reticle.className = 'hidden';
  const score = Math.round(state.score);
  let tier = 0, name = 'ROOKIE', color = '#9fb0c8';
  if (score >= 15000) { tier = 4; name = 'DIAMOND'; color = '#7fe9ff'; }
  else if (score >= 8000) { tier = 3; name = 'GOLD'; color = '#ffd24a'; }
  else if (score >= 4000) { tier = 2; name = 'SILVER'; color = '#d6e0f0'; }
  else if (score >= 1500) { tier = 1; name = 'BRONZE'; color = '#ff9a5c'; }
  state.result = { score, tier, name };
  if (score > state.bestAttack) state.bestAttack = score;
  if (score > state.bestScore) state.bestScore = score;
  persistBest();
  el.medal.textContent = name;
  el.medal.style.color = color;
  el.resultScore.textContent = score.toLocaleString('ko-KR');
  el.resultSub.textContent = 'BEST ' + Math.round(state.bestAttack).toLocaleString('ko-KR') + ' · ' + Math.round(state.distance).toLocaleString('ko-KR') + ' m';
  el.result.classList.remove('hidden');
  setupActionButtons();
  SFX.medal(tier);
}
function toggleMute() {
  SFX.init(); SFX.setMute(!SFX.muted);
  el.btnMute.textContent = SFX.muted ? '🔇' : '🔊';
  el.btnMute.classList.toggle('on', SFX.muted);
}

/* ------------------------------ input ---------------------------------- */
const canvas = $('scene');
let lookPointer = null, lastPX = 0, lastPY = 0;
canvas.addEventListener('pointerdown', (e) => {
  if (state.phase !== 'playing' || state.paused) return;
  SFX.init(); SFX.resume();
  if (e.pointerType === 'mouse') {
    if (e.button === 2) { e.preventDefault(); G.pressZip(); return; }   // PS ○ : Zip to Point if locked, else Air Web Zip
    if (e.button !== 0) return;
    e.preventDefault();
    G.input.pointerHeld = true;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    lastPX = e.clientX; lastPY = e.clientY;
    G.pressSwing();
  } else {
    // touch / pen: drag on the open screen = look & steer
    e.preventDefault();
    lookPointer = e.pointerId; lastPX = e.clientX; lastPY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('pointermove', (e) => {
  if (state.phase !== 'playing' || state.paused) return;
  if (e.pointerType === 'mouse') {
    if (G.input.pointerHeld) {
      G.input.lookDX += e.movementX || 0;
      G.input.lookDY += e.movementY || 0;
    }
  } else if (lookPointer === e.pointerId) {
    G.input.lookDX += (e.clientX - lastPX) * 1.25;
    G.input.lookDY += (e.clientY - lastPY) * 1.0;
    lastPX = e.clientX; lastPY = e.clientY;
  }
});
function endPointer(e) {
  if (e.pointerType === 'mouse') {
    if (e.button === 2) return;
    if (G.input.pointerHeld) {
      G.input.pointerHeld = false;
      if (player.mode === 'swing') G.releaseSwing();
    }
  } else if (lookPointer === e.pointerId) {
    lookPointer = null;
  }
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);
window.addEventListener('blur', () => {
  G.input.pointerHeld = false; G.input.swingHeld = false; G.input.spaceHeld = false; G.input.diveHeld = false;
  G.keys.left = G.keys.right = G.keys.up = G.keys.down = G.keys.lookL = G.keys.lookR = false;
  if (state.phase === 'playing' && !state.paused && player.mode === 'swing') G.releaseSwing();
  lookPointer = null;
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (state.phase === 'title') {
    if (e.code === 'Enter') { e.preventDefault(); startGame('free'); }
    else if (e.code === 'KeyT') cycleTod();
    return;
  }
  if (state.phase === 'result') {
    if (e.code === 'Enter') { e.preventDefault(); startGame('attack'); }
    else if (e.code === 'Escape') startGame('free');
    return;
  }
  if (e.code === 'Escape') { e.preventDefault(); if (!e.repeat) setPaused(!state.paused); return; }
  if (state.paused) {
    if (e.code === 'KeyR' && !e.repeat) { setPaused(false); G.resetRun(); }
    return;
  }
  switch (e.code) {
    case 'Space': e.preventDefault(); if (!e.repeat) { SFX.init(); SFX.resume(); G.pressJump(); } break;
    // PS R2 — hold to swing, release to launch
    case 'ShiftLeft': case 'ShiftRight': e.preventDefault(); if (!e.repeat) { SFX.init(); SFX.resume(); G.input.swingHeld = true; G.pressSwing(); } break;
    // PS ○ — web zip (point if locked, air dash otherwise); F = dedicated Zip to Point
    case 'KeyE': case 'KeyF': e.preventDefault(); if (!e.repeat) { SFX.init(); SFX.resume(); G.pressZip(); } break;
    // PS L3 — hold to dive (slingshot build-up)
    case 'KeyC': case 'ControlLeft': case 'ControlRight': e.preventDefault(); G.input.diveHeld = true; break;
    // PS △ — air trick
    case 'KeyQ': if (!e.repeat) { e.preventDefault(); G.doTrick(null); } break;
    case 'KeyT': if (!e.repeat) cycleTod(); break;
    case 'KeyH': if (!e.repeat) toggleZen(); break;
    case 'KeyM': if (!e.repeat) toggleMute(); break;
    case 'KeyG': if (!e.repeat) toggleGfx(); break;
    case 'KeyR': if (!e.repeat) G.resetRun(); break;
    case 'KeyW': e.preventDefault(); G.keys.up = true; break;
    case 'KeyS': e.preventDefault(); G.keys.down = true; break;
    case 'KeyA': e.preventDefault(); G.keys.left = true; break;
    case 'KeyD': e.preventDefault(); G.keys.right = true; break;
    case 'ArrowUp': e.preventDefault(); G.keys.up = true; break;
    case 'ArrowDown': e.preventDefault(); G.keys.down = true; break;
    case 'ArrowLeft': e.preventDefault(); G.keys.lookL = true; break;
    case 'ArrowRight': e.preventDefault(); G.keys.lookR = true; break;
  }
});
window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'ShiftLeft': case 'ShiftRight': if (G.input.swingHeld) { G.input.swingHeld = false; G.releaseSwing(); } break;
    case 'KeyC': case 'ControlLeft': case 'ControlRight': G.input.diveHeld = false; break;
    case 'KeyW': case 'ArrowUp': G.keys.up = false; break;
    case 'KeyS': case 'ArrowDown': G.keys.down = false; break;
    case 'KeyA': G.keys.left = false; break;
    case 'KeyD': G.keys.right = false; break;
    case 'ArrowLeft': G.keys.lookL = false; break;
    case 'ArrowRight': G.keys.lookR = false; break;
  }
});

/* ---- touch action buttons ---- */
function bindHoldButton(btn, onDown, onUp) {
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    SFX.init(); SFX.resume();
    btn.classList.add('pressing');
    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    onDown();
  });
  const up = (e) => { if (e) { e.preventDefault(); e.stopPropagation(); } btn.classList.remove('pressing'); if (onUp) onUp(); };
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('lostpointercapture', () => { btn.classList.remove('pressing'); if (onUp) onUp(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindHoldButton(el.btnSwing, () => { G.input.swingHeld = true; G.pressSwing(); }, () => { if (G.input.swingHeld) { G.input.swingHeld = false; G.releaseSwing(); } });
bindHoldButton(el.btnJump, () => G.pressJump(), null);
bindHoldButton(el.btnZip, () => G.pressZip(), null);
bindHoldButton(el.btnDive, () => { G.input.diveHeld = true; }, () => { G.input.diveHeld = false; });
bindHoldButton(el.btnTrick, () => G.doTrick(null), null);

el.btnMute.addEventListener('click', () => toggleMute());
el.btnReset.addEventListener('click', () => { if (state.phase === 'playing') G.resetRun(); });
el.btnTod.addEventListener('click', () => cycleTod());
el.btnPause.addEventListener('click', () => setPaused(true));
el.btnZen.addEventListener('click', () => toggleZen());
el.btnGfx.addEventListener('click', () => toggleGfx());
el.btnPlay.addEventListener('click', () => { startGame('free'); });
el.btnModeScore.addEventListener('click', () => { startGame('attack'); });
for (const c of el.todChips) c.addEventListener('click', () => { SFX.init(); SFX.resume(); applyTod(c.dataset.tod); SFX.ui(); });
for (const b of el.gfxPresets) b.addEventListener('click', (e) => { e.stopPropagation(); applyPreset(b.dataset.preset); SFX.init(); SFX.ui(); });
for (const b of el.gfxChips) b.addEventListener('click', () => { applyPreset(b.dataset.preset); SFX.init(); SFX.ui(); });
el.tgMb.addEventListener('change', () => applyToggle('motionBlur', el.tgMb.checked));
el.tgRefl.addEventListener('change', () => applyToggle('reflections', el.tgRefl.checked));
el.tgRays.addEventListener('change', () => applyToggle('rays', el.tgRays.checked));
el.reticle.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); SFX.init(); SFX.resume(); G.pressPoint(); });
el.btnResume.addEventListener('click', () => setPaused(false));
el.btnPRestart.addEventListener('click', () => { setPaused(false); G.resetRun(); });
el.btnPFree.addEventListener('click', () => { startGame('free'); });
el.btnPScore.addEventListener('click', () => { startGame('attack'); });
el.btnRetry.addEventListener('click', () => { startGame('attack'); });
el.btnFreeOut.addEventListener('click', () => { startGame('free'); });

/* ------------------------------ gamepad (Web Gamepad API) -------------- */
const PAD = { connected: false, id: '', prev: {}, stickActive: false };
function padDown(gp, i, thr) {
  const b = gp.buttons && gp.buttons[i];
  if (!b) return false;
  return !!(b.pressed || (typeof b.value === 'number' && b.value > (thr == null ? 0.5 : thr)));
}
function padLabel(id) {
  if (/dualsense|dualshock|playstation|054c|wireless controller/i.test(id)) return 'PS';
  if (/xbox|xinput|045e/i.test(id)) return 'XBOX';
  return 'PAD';
}
function releasePadInputs() {
  if (G.input.swingHeld) { G.input.swingHeld = false; if (player.mode === 'swing') G.releaseSwing(); }
  G.input.diveHeld = false;
  if (PAD.stickActive) {
    G.keys.left = G.keys.right = G.keys.up = G.keys.down = false;
    PAD.stickActive = false;
  }
}
function pollGamepad(dt) {
  try {
    if (typeof navigator.getGamepads !== 'function') return;
    const pads = navigator.getGamepads();
    let gp = null;
    if (pads) for (let i = 0; i < pads.length; i++) { if (pads[i] && pads[i].connected) { gp = pads[i]; break; } }
    if (!gp) {
      if (PAD.connected) { PAD.connected = false; PAD.prev = {}; el.padPill.classList.add('hidden'); releasePadInputs(); }
      return;
    }
    if (!PAD.connected) {
      PAD.connected = true; PAD.id = gp.id || 'GAMEPAD';
      el.padPill.textContent = '🎮 ' + padLabel(PAD.id) + ' PAD';
      el.padPill.classList.remove('hidden');
    }
    const ax = gp.axes || [];
    const lx = ax[0] || 0, ly = ax[1] || 0, rx = ax[2] || 0, ry = ax[3] || 0;
    const r2 = padDown(gp, 7, 0.35), l2 = padDown(gp, 6, 0.35), l1 = padDown(gp, 4);
    const x = padDown(gp, 0), o = padDown(gp, 1), tri = padDown(gp, 3);
    const l3 = padDown(gp, 10), r3 = padDown(gp, 11);
    const pv = PAD.prev;
    const edge = (name, now) => now && !pv[name];
    const active = state.phase === 'playing' && !state.paused;
    if (state.phase === 'title' && edge('start', padDown(gp, 9))) { startGame('free'); }
    if (state.phase === 'result' && edge('start', padDown(gp, 9))) { startGame('free'); }
    if (active) {
      SFX.resume();
      // left stick = move / steer / pump (PS L3 direction)
      const dz = 0.24;
      if (Math.abs(lx) > dz || Math.abs(ly) > dz) {
        G.keys.left = lx < -dz; G.keys.right = lx > dz;
        G.keys.up = ly < -dz; G.keys.down = ly > dz;
        PAD.stickActive = true;
      } else if (PAD.stickActive) {
        G.keys.left = G.keys.right = G.keys.up = G.keys.down = false;
        PAD.stickActive = false;
      }
      // right stick = camera look (same inverted vertical feel as drag: stick down → look down)
      if (Math.abs(rx) > 0.16) G.input.lookDX += rx * 360 * dt;
      if (Math.abs(ry) > 0.16) G.input.lookDY += ry * 260 * dt;
      // L2 + R2 = Zip to Point / Point Launch (checked first so the combo never starts a plain R2 swing)
      const comboNow = r2 && l2;
      if (comboNow && !(pv.r2 && pv.l2)) {
        G.pressPoint();
      } else if (edge('r2', r2)) {
        G.input.swingHeld = true; G.pressSwing();
      } else if (!r2 && pv.r2 && G.input.swingHeld) {
        G.input.swingHeld = false; G.releaseSwing();
      }
      // L1 = Web Zip / Zip to Point
      if (edge('l1', l1)) G.pressZip();
      // × = Jump / Release Jump / Point Launch / Wall-Kick
      if (edge('x', x)) G.pressJump();
      // ○ = Web Zip (air dash / point)
      if (edge('o', o)) G.pressZip();
      // △ = Trick / Flip
      if (edge('tri', tri)) G.doTrick(null);
      // L3 / R3 = Dive hold
      G.input.diveHeld = !!(l3 || r3);
    } else if (state.phase === 'title' || state.phase === 'result' || state.paused) {
      releasePadInputs();
    }
    pv.r2 = r2; pv.l2 = l2; pv.l1 = l1; pv.x = x; pv.o = o; pv.tri = tri; pv.start = padDown(gp, 9);
  } catch (err) { /* gamepad errors never break the game */ }
}
window.addEventListener('gamepadconnected', () => { /* picked up on next poll */ });
window.addEventListener('gamepaddisconnected', () => { releasePadInputs(); PAD.connected = false; PAD.prev = {}; if (el.padPill) el.padPill.classList.add('hidden'); });

/* ------------------------------ resize --------------------------------- */
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  post.resize(w, h, window.devicePixelRatio || 1);
  post.act = post.act || {};
  fx.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  fx.w = w; fx.h = h;
  fxCanvas.width = Math.round(w * fx.dpr);
  fxCanvas.height = Math.round(h * fx.dpr);
  if (state.phase !== 'title') setupActionButtons();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));

/* ------------------------------ main loop ------------------------------ */
let prevNow = performance.now();
let frameNo = 0;
let ftEma = 16, lastScaleT = 0, fpsNow = 60, fpsAcc = 0, fpsCount = 0, fpsT = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - prevNow) / 1000;
  prevNow = now;
  let dt = rawDt;
  if (!(dt > 0)) dt = 0.016;
  dt = Math.min(dt, 0.05);
  state.t += dt;
  frameNo++;
  pollGamepad(dt);

  // fps meter + adaptive internal resolution
  fpsAcc += rawDt; fpsCount++;
  if (fpsAcc > 0.5) { fpsNow = fpsCount / fpsAcc; fpsAcc = 0; fpsCount = 0; window.__fps = Math.round(fpsNow); }
  ftEma = ftEma * 0.9 + Math.min(rawDt, 0.5) * 1000 * 0.1;

  if (state.phase === 'title') {
    G.updateTitleCamera(dt);
    city.updateCells(G.genCenter);
    city.updateTraffic(dt, G.genCenter);
    updateWorld(dt, G.genCenter);
    G.updateWeb();
    G.updateParticles(dt);
    drawSpeedLines(0);
    el.reticle.className = 'hidden';
  } else if (state.phase === 'result') {
    city.updateCells(player.pos);
    city.updateTraffic(dt, player.pos);
    updateWorld(dt, player.pos);
    G.updateHero(dt);
    G.updateWeb();
    G.updateParticles(dt);
    drawSpeedLines(0);
  } else {
    if (!state.paused) {
      G.finishLaunchIfDue(dt);
      if (state.hitstopT > 0) state.hitstopT -= dt;
      else if (state.phase === 'playing') G.stepPhysics(dt);
      if (state.mode === 'attack' && state.phase === 'playing') {
        state.timeLeft -= dt;
        if (state.timeLeft <= 0) { state.timeLeft = 0; endAttack(); }
      }
      if (state.phase === 'playing') {
        const distNow = Math.max(0, state.startZ - player.pos.z);
        if (distNow > state.distance) state.distance = distNow;
        if (state.distance > state.best) {
          state.best = state.distance; bestSaveT += dt;
          if (bestSaveT > 0.8) { bestSaveT = 0; persistBest(); }
        }
        G.updatePerchLock();
        G.updatePreview();
      }
    }
    if (state.phase === 'playing') {
      if (!state.paused) G.updatePlayCamera(dt);
      G.genCenter.copy(player.pos).addScaledVector(G.camDir, 24);
      G.genCenter.y = 0;
      city.updateCells(G.genCenter);
      city.updateTraffic(dt, player.pos);
      updateWorld(dt, player.pos);
      G.updateHero(dt);
      G.updateWeb();
      G.updateParticles(dt);
      updateReticle();
      updateHUD(dt);
      SFX.updateWind(state.paused ? 0 : player.vel.length());
      drawSpeedLines(state.paused || state.zen ? 0 : player.vel.length(), state.paused ? 0 : (player.diving ? 1 : 0));
    }
  }

  // flash overlay
  if (state.flash > 0.005) {
    state.flash = Math.max(0, state.flash - dt * 1.9);
    el.flash.style.opacity = state.flash.toFixed(3);
  } else if (el.flash.style.opacity !== '0') el.flash.style.opacity = '0';

  // adaptive resolution (keeps iPad M4 silky, falls back gracefully on slow GPUs)
  if (post.autoScale && rawDt < 0.6 && state.t - lastScaleT > 1.4 && frameNo > 8) {
    if (ftEma > 30 && post.dynScale > 0.61) { post.dynScale = Math.max(0.6, post.dynScale - 0.1); lastScaleT = state.t; resize(); }
    else if (ftEma < 15 && post.dynScale < 0.999) { post.dynScale = Math.min(1, post.dynScale + 0.05); lastScaleT = state.t; resize(); }
  }

  renderWorld();
}

/* ------------------------------ boot ----------------------------------- */
loadGfx();
city.setDensity(WS.QUALITY_PRESETS[post.preset].props);
motes.count = Math.max(1, Math.round(MOTE_N * WS.QUALITY_PRESETS[post.preset].motes));
applyTod('sunset');
updateTodUI();
syncGfxUI();
G.updateTitleCamera(0);
city.updateCells(G.genCenter);
setupActionButtons();
resize();
requestAnimationFrame(frame);

/* ------------------------------ debug / QA API ------------------------- */
window.__WEB_SWINGER__ = {
  state, player, cells, hero, TOD_ORDER: WS.TOD_ORDER, TODS: WS.TODS, post,
  start: startGame, reset: G.resetRun, zip: () => G.pressZip(), point: () => G.pressPoint(), launch: () => G.doPointLaunch(), trick: (k) => G.doTrick(k),
  jump: () => G.pressJump(), pressSwing: () => G.pressSwing(), releaseSwing: () => G.releaseSwing(),
  dive: (v) => { G.input.diveHeld = !!v; },
  holdSwing: (v) => { G.input.swingHeld = !!v; if (v) G.pressSwing(); else G.releaseSwing(); },
  pad: () => ({ connected: PAD.connected, id: PAD.id, label: el.padPill.textContent, shown: !el.padPill.classList.contains('hidden') }),
  setTod: (n) => { applyTod(n); SFX.init(); SFX.ui(); },
  cycleTod,
  togglePause: () => setPaused(!state.paused),
  setZen: (v) => { if (!!v !== state.zen) toggleZen(); },
  setPaused,
  setPreset: (n) => applyPreset(n),
  setToggle: (k, v) => applyToggle(k, v),
  setAutoScale: (v) => { post.autoScale = !!v; if (!v) { post.dynScale = 1; resize(); } },
  toggleGfx: () => toggleGfx(),
  endAttack,
  look(dx, dy) { G.input.lookDX += dx; G.input.lookDY += dy; },
  key(code, down) {
    const m = { KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', ArrowLeft: 'lookL', ArrowRight: 'lookR', ArrowUp: 'lookUp', ArrowDown: 'lookDown' };
    if (m[code]) G.keys[m[code]] = !!down;
    else if (code === 'KeyC' || code === 'Control') G.input.diveHeld = !!down;
  },
  audio() { return SFX.ctx ? { state: SFX.ctx.state, muted: SFX.muted, pad: !!SFX.padGain, padTimer: !!SFX.padTimer } : null; },
  get speed() { return player.vel.length(); },
  get perch() { return { locked: G.isPerchLocked(), x: G.perchPt.x, y: G.perchPt.y, z: G.perchPt.z }; },
  findPerch: () => { const v = new THREE.Vector3(); const ok = G.findPerch(v); return ok ? { x: v.x, y: v.y, z: v.z } : null; },
  findAttach: () => { const v = new THREE.Vector3(); const ok = G.findAttachPoint(v); return ok ? { x: v.x, y: v.y, z: v.z } : null; },
  tp(x, y, z, vx, vy, vz) {
    player.pos.set(x, y, z);
    player.vel.set(vx || 0, vy || 0, vz || -1);
    player.mode = 'free'; player.trick = null; player.wall = null; player.rope = 0;
    player.trickCooldown = 0; player.wallRunCooldown = 0; player.attachCooldown = 0.2; player.zipCooldown = 0;
    player.grounded = false; player.launchT = 0; player.airJumpT = 0;
    player.zipCharges = 2; player.airZipCooldown = 0; player.diveEnergy = 0; player.diveGrace = 0; player.diving = false; player.diveT = 0; player.launchWindow = 0;
    player.bufferSwing = 0; player.bufferZip = 0; player.bufferJump = 0;
    player.pointZipCount = 0; player.releaseJumpCount = 0;
    if (window.WS3 && WS3.game && WS3.game.updatePerchLock) window.WS3.game.updatePerchLock();
    const l = Math.hypot(vx || 0, vz == null ? -1 : vz) || 1;
    G.camDir.set((vx || 0) / l, 0, (vz == null ? -1 : vz) / l);
    G.look.pitch = 0.08; G.look.manualT = 0;
    G.cam.init = false;
  },
  gfx() {
    const a = post.act || {};
    return {
      preset: post.preset, W: post.W, H: post.H, cssW: post.cssW, cssH: post.cssH, dpr: post.dpr, outPR: post.outPR,
      hdr: WS.hdrOk, hdrType: WS.HDRType === THREE.HalfFloatType ? 'half-float' : 'byte', webgl2: WS.isWebGL2,
      levels: a.bloomLevels, rays: a.rays, motionBlur: a.motionBlur, reflections: a.reflections, reflScale: a.reflScale,
      reflActive: !!(post.rt.refl && post.reflection.active), raysActive: !!(post.runtime.sunVis > 0.01 && a.rays),
      env: WS.envRTs ? Object.keys(WS.envRTs) : [], envError: WS.envError ? String(WS.envError) : null,
      passes: post.stats.passes, autoScale: post.autoScale, dynScale: post.dynScale, fps: window.__fps || null,
      toggles: Object.assign({}, post.toggles),
      mem: { geo: WS.renderer.info.memory.geometries, tex: WS.renderer.info.memory.textures, prog: WS.renderer.info.programs ? WS.renderer.info.programs.length : 0 },
      ctxLost: WS.renderer.getContext().isContextLost()
    };
  },
  info() {
    return {
      phase: state.phase, paused: state.paused, mode: state.mode, tod: state.tod, zen: state.zen,
      score: Math.round(state.score), timeLeft: +state.timeLeft.toFixed(2), combo: player.combo,
      pmode: player.mode, speed: +player.vel.length().toFixed(2), x: +player.pos.x.toFixed(1), y: +player.pos.y.toFixed(1), z: +player.pos.z.toFixed(1),
      vy: +player.vel.y.toFixed(1), rope: +player.rope.toFixed(1), wallHits: player.wallHits || 0,
      perch: G.isPerchLocked(), trick: player.trick ? player.trick.kind : -1, trickT: player.trick ? +player.trick.t.toFixed(2) : -1,
      distance: +state.distance.toFixed(1), best: +state.best.toFixed(1), bestScore: Math.round(state.bestScore), bestAttack: Math.round(state.bestAttack),
      heroVisible: hero.visible, fov: +camera.fov.toFixed(1),
      camYaw: +Math.atan2(G.camDir.x, G.camDir.z).toFixed(3), camPitch: +G.look.pitch.toFixed(3),
      airJumpT: +player.airJumpT.toFixed(2), bufferSwing: +player.bufferSwing.toFixed(2),
      zipCharges: player.zipCharges, diveEnergy: +player.diveEnergy.toFixed(3), diving: !!player.diving,
      launchWindow: +player.launchWindow.toFixed(3), launchT: +player.launchT.toFixed(3),
      pointZipCount: player.pointZipCount || 0, releaseJumpCount: player.releaseJumpCount || 0,
      previewValid: player.previewValid, zipValid: player.zipValid,
      preview: player.previewValid ? [+player.preview.x.toFixed(1), +player.preview.y.toFixed(1), +player.preview.z.toFixed(1)] : null,
      reticle: el.reticle.className, gridCells: cells.size, built: !!post.rt.scene, fps: window.__fps || null
    };
  }
};

})();
