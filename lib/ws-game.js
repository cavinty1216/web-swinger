/* =========================================================================
   WEB SWINGER 3.0 — ws-game.js
   Player state · smart anchor selection · rebuilt swing physics (energy
   conservation at the bottom · low-altitude slingshot cushion · heroic
   release launch · input buffering & coyote time) · jump / zip / wall-run /
   point-launch / air tricks · follow camera with manual orbit + anti-clip ·
   hero pose & web line visuals · particle bursts.
   ========================================================================= */
(function () {
'use strict';
const THREE = window.THREE;
if (!THREE) return;
const WS = window.WS3;
if (!WS || !WS.city) return;
const { CELL, GRAV, MAX_SPEED, LAMP_OFF, clamp, lerp, damp, lerpAngle, easeInOut } = WS;
const city = WS.city, cells = city.cells, keyOf = city.keyOf;
const scene = WS.scene, camera = WS.camera;
const A = WS.assets;

const G = WS.game = {};
const up = new THREE.Vector3(0, 1, 0);
const tmpV1 = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpV3 = new THREE.Vector3(), tmpV4 = new THREE.Vector3();
const aim3 = new THREE.Vector3();
const hd = new THREE.Vector3();

/* ------------------------------ state ---------------------------------- */
const ATTACK_DUR = 90;
const ZIP_MAX = 2;            // air Web Zip charges (PS ○)
const LAUNCH_WINDOW = 0.35;   // point-launch timing window after Zip to Point (PS ×)
const state = G.state = {
  phase: 'title', paused: false, mode: 'free', tod: 'sunset', t: 0,
  startZ: 0, distance: 0, best: 0, score: 0, bestScore: 0, bestAttack: 0,
  timeLeft: ATTACK_DUR, flash: 0, shake: 0, hitstopT: 0, zen: false, hintT: 0,
  titleZ: 40, result: null, speedK: 0
};
const player = G.player = {
  pos: new THREE.Vector3(0, 42, 0), vel: new THREE.Vector3(0, 0, -24),
  mode: 'free',
  anchor: new THREE.Vector3(), rope: 0,
  zipT: 0, zipCooldown: 0,
  zipCharges: ZIP_MAX, airZipCooldown: 0,
  diveEnergy: 0, diveGrace: 0, diving: false, diveT: 0,
  launchWindow: 0, pointZipCount: 0, releaseJumpCount: 0,
  combo: 0, comboT: 0, rollInput: 0, fovKick: 0,
  attachCooldown: 0, lastAnchor: new THREE.Vector3(), lastAnchorT: 0,
  swingCount: 0, bottomAge: 9, swingBoost: 0,
  groundT: 0, wallT: 0, wallHits: 0, grounded: false, airT: 0, coyoteT: 0, airJumpT: 0,
  wall: null, wallRunCooldown: 0, wallStepT: 0,
  trick: null, trickCooldown: 0, trickCount: 0,
  launchT: 0, launchAnchor: new THREE.Vector3(), launchDur: 0.34,
  skimT: 0, landPulse: 0, steer: 0,
  bufferSwing: 0, bufferZip: 0, bufferJump: 0,
  previewValid: false, previewType: 'swing', preview: new THREE.Vector3(), previewZip: new THREE.Vector3(),
  zipValid: false, jumpBufferT: 0, slingT: 0
};

const keys = G.keys = { left: false, right: false, up: false, down: false, lookL: false, lookR: false, lookUp: false, lookDown: false };
const input = G.input = { pointerHeld: false, spaceHeld: false, swingHeld: false, diveHeld: false, lookDX: 0, lookDY: 0 };
const holdingWanted = () => input.pointerHeld || input.spaceHeld || input.swingHeld;

const camDir = G.camDir = new THREE.Vector3(0, 0, -1);
const look = G.look = { pitch: 0, pitchAuto: 0, manualT: 0, yawOnly: 0 };
const cam = G.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false };
const genCenter = G.genCenter = new THREE.Vector3();
let fovNow = 64, rollNow = 0;

/* hooks into the app layer (SFX / score) */
G.sfx = {};
let awardFn = () => {}, awardFlatFn = () => {};
G.setAward = (a, af) => { awardFn = a; awardFlatFn = af || (() => {}); };
const sfx = (name, arg) => { const f = G.sfx[name]; if (f) { try { f(arg); } catch (e) { /* ignore */ } } };
const award = (base, label) => awardFn(base, label);
const awardFlat = (base, label) => awardFlatFn(base, label);

/* ------------------------------ particles ------------------------------ */
const PART_N = 320;
const partGeo = new THREE.BufferGeometry();
const partPos = new Float32Array(PART_N * 3);
const partCol = new Float32Array(PART_N * 3);
for (let i = 0; i < PART_N; i++) partPos[i * 3 + 1] = -9999;
partGeo.setAttribute('position', new THREE.BufferAttribute(partPos, 3));
partGeo.setAttribute('color', new THREE.BufferAttribute(partCol, 3));
const partMat = new THREE.PointsMaterial({
  size: 1.25, map: A.sparkTexture, vertexColors: true, transparent: true, opacity: 0.95,
  blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false, toneMapped: false
});
const partPoints = new THREE.Points(partGeo, partMat);
partPoints.frustumCulled = false;
scene.add(partPoints);
const parts = [];
for (let i = 0; i < PART_N; i++) parts.push({ life: 0, max: 1, x: 0, y: -9999, z: 0, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, grav: 8, drag: 0 });
let partCursor = 0;
function spawnParticle(x, y, z, vx, vy, vz, r, g, b, life, grav, drag) {
  const p = parts[partCursor]; partCursor = (partCursor + 1) % PART_N;
  p.life = life; p.max = life; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
  p.r = r; p.g = g; p.b = b; p.grav = grav == null ? 8 : grav; p.drag = drag || 0;
}
G.spawnParticle = spawnParticle;
function burst(x, y, z, n, spd, r, g, b, life, grav, upv) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * Math.PI - Math.PI / 2;
    const s = spd * (0.35 + Math.random() * 0.75);
    spawnParticle(x, y, z, Math.cos(e) * Math.cos(a) * s, Math.sin(e) * s + (upv || 0), Math.cos(e) * Math.sin(a) * s,
      r, g, b, life * (0.6 + Math.random() * 0.6), grav, 1.2);
  }
}
function ringBurst(x, y, z, n, radius, speed, r, g, b, life) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
    const ca = Math.cos(a), sa = Math.sin(a), sp = speed * (0.7 + Math.random() * 0.6);
    spawnParticle(x + ca * radius, y + (Math.random() - 0.5) * 0.5, z + sa * radius, ca * sp, 2 + Math.random() * 4, sa * sp,
      r, g, b, life * (0.7 + Math.random() * 0.5), 3, 1.6);
  }
}
function updateParticles(dt) {
  for (let i = 0; i < PART_N; i++) {
    const p = parts[i], o = i * 3;
    if (p.life > 0) {
      p.life -= dt;
      if (p.life <= 0) { p.y = -9999; partPos[o + 1] = -9999; partCol[o] = partCol[o + 1] = partCol[o + 2] = 0; continue; }
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; p.vz *= k; }
      p.vy -= p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const f = p.life / p.max;
      partPos[o] = p.x; partPos[o + 1] = p.y; partPos[o + 2] = p.z;
      partCol[o] = p.r * f; partCol[o + 1] = p.g * f; partCol[o + 2] = p.b * f;
    }
  }
  partGeo.attributes.position.needsUpdate = true;
  partGeo.attributes.color.needsUpdate = true;
}
G.updateParticles = updateParticles;

/* shockwave ring */
const shockMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
const shock = new THREE.Mesh(new THREE.TorusGeometry(1, 0.07, 8, 40), shockMat);
shock.visible = false; shock.frustumCulled = false;
scene.add(shock);
let shockT = 0;
/* point-launch timing cue: pulsing gold ring around the hero while the × window is open */
const cueMat = new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
const cue = new THREE.Mesh(new THREE.TorusGeometry(1, 0.07, 8, 36), cueMat);
cue.visible = false; cue.frustumCulled = false; scene.add(cue);
function shockwave(x, y, z, color) {
  shock.position.set(x, y, z); shock.rotation.set(Math.PI / 2, 0, 0);
  shockMat.color.setHex(color || 0xffd9a0); shockT = 1; shock.visible = true;
}

/* ------------------------------ web line ------------------------------- */
const webGeo = new THREE.CylinderGeometry(0.075, 0.075, 1, 8, 1, true); webGeo.translate(0, 0.5, 0);
const webMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.7, 1.9), transparent: true, opacity: 0.95, fog: false, toneMapped: false });
const web = new THREE.Mesh(webGeo, webMat); web.frustumCulled = false; web.visible = false; scene.add(web);
const webGlowGeo = new THREE.CylinderGeometry(0.28, 0.28, 1, 8, 1, true); webGlowGeo.translate(0, 0.5, 0);
const webGlowMat = new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
const webGlow = new THREE.Mesh(webGlowGeo, webGlowMat); webGlow.frustumCulled = false; webGlow.visible = false; scene.add(webGlow);
const sparkTexture = A.sparkTexture;
const spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTexture, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
spark.visible = false; scene.add(spark);
let sparkFlash = 0;

/* ------------------------------ hero hook ------------------------------ */
let hero = null;
G.setHero = (h) => { hero = h; };

/* ------------------------------ buffered input API --------------------- */
G.pressSwing = function () {
  if (state.phase !== 'playing' || state.paused) return;
  if (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'wallrun' || player.mode === 'launch') return;
  player.attachCooldown = 0;
  if (!doAttach()) player.bufferSwing = 0.2;
};
G.releaseSwing = function () { if (player.mode === 'swing') releaseSwing(true, false); };
/* WEB ZIP (PS ○ / PC E·우클릭 / touch ZIP): locked perch → Zip to Point, open air → Web Dash (2 charges) */
G.pressZip = function () {
  if (state.phase !== 'playing' || state.paused) return;
  if (doPointZip()) return;
  if (!doAirZip()) player.bufferZip = 0.22;
};
/* dedicated Zip to Point (PC F / reticle tap / debug) */
G.pressPoint = function () {
  if (state.phase !== 'playing' || state.paused) return;
  if (!doPointZip()) player.bufferZip = 0.22;
};
G.pressJump = function () {
  if (state.phase !== 'playing' || state.paused) return;
  if (!doJump()) player.bufferJump = 0.16;
};
G.doTrick = (k) => doTrick(k);
G.doPointLaunch = () => { G.pressPoint(); return player.mode === 'launch'; };
G.resetRun = resetRun;
G.startRun = function () {
  player.pos.set(0, 40, state.titleZ - 40);
  resetRun();
};

/* ------------------------------ aim / heading -------------------------- */
const getAimPitch = () => clamp(look.pitchAuto + look.pitch, -0.62, 0.82);
G.getAimPitch = getAimPitch;
function updateAim() {
  const pit = getAimPitch(), c = Math.cos(pit);
  aim3.set(camDir.x * c, Math.sin(pit), camDir.z * c);
}
G.getAim = () => aim3;
function heading(out) {
  const v = player.vel;
  let hx = v.x, hz = v.z; const l = Math.hypot(hx, hz);
  if (l < 2.5) { hx = camDir.x; hz = camDir.z; } else { hx /= l; hz /= l; }
  out.set(hx, 0, hz); return out;
}

/* ------------------------------ smart anchor search -------------------- */
const _cand = new THREE.Vector3();
function searchAnchors(out, relaxed) {
  const p = player.pos;
  const ax = camDir.x, az = camDir.z;
  // while diving the camera looks at the street — keep swing attach forgiving by aiming slightly up
  const diveAim = player.diving || player.diveEnergy > 0.08;
  const adx = aim3.x, ady = diveAim ? Math.max(aim3.y, 0.24) : aim3.y, adz = aim3.z;
  let bestScore = -1e9, found = false;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  for (const rec of cells.values()) {
    if (Math.abs(rec.ix - pcx) > 3 || Math.abs(rec.iz - pcz) > 3) continue;
    for (const b of rec.buildings) {
      for (let pi = 0; pi < b.pts.length; pi++) {
        const pt = b.pts[pi];
        const dx = pt.x - p.x, dy = pt.y - p.y, dz = pt.z - p.z;
        const dh = Math.hypot(dx, dz);
        if (dh < 1.0) continue;
        const dist = Math.sqrt(dh * dh + dy * dy);
        if (dist < 11 || dist > 74) continue;
        const fdot = (dx * ax + dz * az) / dh;                 // alignment with what the player is looking at
        if (fdot < (relaxed ? -0.02 : 0.22)) continue;         // never snap behind the player
        if (!relaxed) { if (dy < 2.5 || dy > 48) continue; }
        else if (dy < -24 || dy > 62) continue;
        if (player.mode === 'swing' && player.anchor.distanceToSquared(pt) < 16) continue;
        if (player.lastAnchorT > 0 && player.lastAnchor.distanceToSquared(pt) < 42) continue;
        const adot = (dx * adx + dy * ady + dz * adz) / dist;   // 3D alignment with the aim ray
        if (adot < 0.05) continue;
        // height preference: anchor above the player, around +15 m, below the peak arc
        let hScore;
        if (dy >= 0) hScore = 1 - Math.min(1, Math.abs(dy - 15) / 27);
        else hScore = -0.8 + dy / 26;
        const lat = Math.abs(dx * az - dz * ax);               // lateral clearance off the aim line
        const dScore = 1 - Math.min(1, Math.abs(dist - 31) / 36);
        let score = fdot * 1.25 + adot * 0.95 + hScore * 1.15 + dScore * 0.85 - lat * 0.02;
        score += Math.min(dh, 50) / 150;
        if (pt.y < 16) score -= 0.3;
        // while swinging: prefer anchors that continue the arc slightly ahead and above
        if (player.mode === 'swing') score += clamp((dy - 6) / 30, -0.3, 0.4);
        if (score > bestScore) { bestScore = score; _cand.copy(pt); found = true; }
      }
    }
  }
  if (found) out.copy(_cand);
  return found;
}
G.findAttachPoint = function (out) {
  if (searchAnchors(out, false)) return true;
  return searchAnchors(out, true);
};

/* zip target: intersection of the 3D aim with a facade ahead */
function findZipTarget(out) {
  const p = player.pos;
  const ax = aim3.x, ay = aim3.y, az = aim3.z;
  const hl = Math.hypot(ax, az) || 1;
  const hx = ax / hl, hz = az / hl;
  let bestScore = -1e9, found = false;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  for (const rec of cells.values()) {
    if (Math.abs(rec.ix - pcx) > 4 || Math.abs(rec.iz - pcz) > 4) continue;
    for (const b of rec.buildings) {
      // slab test of the horizontal ray against the building AABB
      let tmin = 0, tmax = 1e9;
      if (Math.abs(hx) < 1e-5) { if (p.x < b.x0 || p.x > b.x1) continue; }
      else {
        let t1 = (b.x0 - p.x) / hx, t2 = (b.x1 - p.x) / hx;
        if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      }
      if (Math.abs(hz) < 1e-5) { if (p.z < b.z0 || p.z > b.z1) continue; }
      else {
        let t1 = (b.z0 - p.z) / hz, t2 = (b.z1 - p.z) / hz;
        if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      }
      if (tmax < tmin || tmax < 14 || tmin > 145) continue;
      const d = Math.max(tmin, 14);
      const tx = p.x + hx * d, tz = p.z + hz * d;
      let ty = p.y + (ay / hl) * d;
      ty = clamp(ty, 5, Math.max(8, b.h - 0.6));
      // if the aim is well above this roof, prefer the roof edge (still a valid zip point)
      if (p.y + (ay / hl) * d > b.h) ty = Math.max(6, b.h - 0.6);
      const dy = ty - p.y;
      if (dy > 60 || dy < -40) continue;
      const score = 1 - Math.abs(d - 58) / 95 + (dy > -4 ? 0.15 : -0.2);
      if (score > bestScore) { bestScore = score; out.set(tx, ty, tz); found = true; }
    }
  }
  return found;
}

function updatePreview() {
  if (state.phase !== 'playing' || state.paused ||
      player.mode === 'swing' || player.mode === 'zip' || player.mode === 'wallrun' || player.mode === 'launch') {
    player.previewValid = false; player.zipValid = false; return;
  }
  updateAim();
  player.previewValid = G.findAttachPoint(player.preview);
  player.previewType = 'swing';
  player.zipValid = false;
}

/* ------------------------------ actions -------------------------------- */
function doAttach() {
  if (state.phase !== 'playing') return false;
  if (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'launch') return false;
  if (player.attachCooldown > 0 && player.bufferSwing <= 0) return false;
  let ok = false;
  if (player.previewValid) { tmpV4.copy(player.preview); ok = true; }
  else { updateAim(); ok = G.findAttachPoint(tmpV4); }
  if (!ok) return false;
  const p = player.pos, v = player.vel;
  player.anchor.copy(tmpV4);
  const dist = p.distanceTo(player.anchor);
  player.rope = clamp(dist, 10, 72);
  player.mode = 'swing';
  player.bottomAge = 9; player.swingBoost = 1;
  player.airJumpT = 0; player.coyoteT = 0; player.trick = null;
  player.swingCount++;
  player.launchWindow = 0;
  player.diving = false;
  player.zipCharges = ZIP_MAX;             // swinging refills the 2 Web Zip charges
  player.fovKick = Math.max(player.fovKick, 4.5);
  // ---- DIVE → SLINGSHOT: stored dive energy converts into a big horizontal speed burst ----
  if (player.diveEnergy > 0.08) {
    const de = player.diveEnergy;
    heading(tmpV2);
    const hb = 10 + 30 * de;
    v.x += tmpV2.x * hb; v.z += tmpV2.z * hb;
    v.y *= 0.32;
    player.diveEnergy = 0; player.diveGrace = 0; player.diveT = 0;
    player.fovKick = Math.max(player.fovKick, 14 + 14 * de);
    state.shake = Math.max(state.shake, 0.25 + 0.3 * de);
    state.flash = Math.max(state.flash, 0.2 + 0.2 * de);
    ringBurst(p.x, p.y, p.z, 16, 1.4, 8, 0.75, 0.95, 1.0, 0.36);
    sfx('whoosh', 1); sfx('launchCharge');
    player.slingT = 0.7;
    award(120, 'DIVE SLINGSHOT');
  }
  if (p.y < 3.2) v.y = Math.max(v.y, 11.5);
  else v.y += 3.4;
  const sp = v.length();
  if (sp < 25) { heading(tmpV2); v.addScaledVector(tmpV2, 25 - sp); }
  sfx('thwip');
  state.flash = Math.max(state.flash, 0.1);
  sparkFlash = 1;
  burst(player.anchor.x, player.anchor.y, player.anchor.z, 8, 4.5, 0.7, 0.95, 1.0, 0.35, 4, 0);
  return true;
}

function releaseSwing(manual, releaseJump) {
  if (player.mode !== 'swing') return;
  const p = player.pos, v = player.vel;
  // ---- heroic release launch: strongest at / just after the bottom of the arc ----
  let power;
  if (v.y > 1.2) power = 1.0 - Math.min(0.3, Math.max(0, player.bottomAge - 0.5) * 0.55);
  else if (v.y > -9.5) power = 0.74;
  else power = 0.26;
  heading(tmpV2);
  const hx = tmpV2.x, hz = tmpV2.z;
  const oldY = v.y;
  let fwd = 4.5 + 4.0 * power, up = 5.2 + 6.4 * power, minS = 25 + 5 * power;
  if (releaseJump) {                 // × Release Jump: crisper pop + forward boost than a plain let-go
    fwd += 5.0; up += 7.4; minS += 8;
  }
  v.x += hx * fwd;
  v.z += hz * fwd;
  v.y = oldY + up;
  const ns = v.length();
  if (ns < minS && ns > 0.01) v.multiplyScalar(minS / ns);
  if (ns < 0.01) v.set(hx * minS, 8, hz * minS);
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.mode = 'free';
  player.fovKick = Math.max(player.fovKick, (releaseJump ? 19 : 15 * power + 5));
  player.rollInput = 0;
  player.coyoteT = 0.14;
  player.lastAnchor.copy(player.anchor);
  player.lastAnchorT = 0.9;
  state.shake = Math.max(state.shake, (releaseJump ? 0.34 : 0.16 + 0.22 * power));
  sfx('whoosh', 0.6 + 0.4 * power);
  state.flash = Math.max(state.flash, 0.08 * power + 0.02);
  if (releaseJump) {
    player.releaseJumpCount = (player.releaseJumpCount || 0) + 1;
    state.flash = Math.max(state.flash, 0.22);
    sfx('hop'); sfx('whoosh', 1);
    ringBurst(p.x, p.y, p.z, 14, 1.0, 8, 0.75, 0.95, 1.0, 0.34);
    for (let i = 0; i < 12; i++) {
      const k = 1.5 + i * 1.3;
      spawnParticle(p.x - hx * k + (Math.random() - 0.5) * 0.8, p.y + 0.4 - k * 0.3 + (Math.random() - 0.5) * 0.8, p.z - hz * k + (Math.random() - 0.5) * 0.8,
        -hx * 6 + (Math.random() - 0.5) * 3, -1.5 + Math.random() * 2, -hz * 6 + (Math.random() - 0.5) * 3,
        0.7, 0.95, 1.0, 0.42, 0, 1.2);
    }
    award(90, 'RELEASE JUMP');
  }
  if (power >= 0.95 && manual) {
    award(80, 'PERFECT RELEASE');
    ringBurst(p.x, p.y, p.z, 8, 1.2, 6, 1.0, 0.8, 0.45, 0.3);
  }
}

/* ---- Air Web Zip (PS ○ / PC E·우클릭 / touch ZIP): snappy forward-up web pull, 2 charges ---- */
function doAirZip() {
  if (state.phase !== 'playing' || state.paused) return false;
  const p = player.pos, v = player.vel;
  if (player.mode !== 'free') return false;
  if (player.grounded || p.y <= 1.4) return false;          // open air only
  if (player.zipCharges <= 0 || player.airZipCooldown > 0) return false;
  updateAim();
  player.zipCharges--;
  player.airZipCooldown = 0.28;
  if (player.trick) player.trick = null;
  const ax = camDir.x, az = camDir.z;
  v.x += ax * 20 + aim3.x * 5;
  v.z += az * 20 + aim3.z * 5;
  v.y = Math.max(v.y * 0.5, 0) + 13.5;
  const minS = 34;
  if (v.length() < minS) v.setLength(minS);
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.fovKick = Math.max(player.fovKick, 11);
  state.flash = Math.max(state.flash, 0.1);
  sparkFlash = 1;
  sfx('zip'); sfx('whoosh', 0.85);
  burst(p.x + ax * 1.2, p.y + 0.2, p.z + az * 1.2, 12, 4.5, 0.7, 0.95, 1.0, 0.32, 3, 0);
  ringBurst(p.x, p.y - 0.2, p.z, 10, 0.9, 5, 0.75, 0.95, 1.0, 0.26);
  return true;
}

function endZip() {
  const v = player.vel;
  heading(tmpV2);
  const sp = Math.max(v.length(), 47);
  v.x = tmpV2.x * Math.min(sp, MAX_SPEED); v.z = tmpV2.z * Math.min(sp, MAX_SPEED);
  v.y = Math.max(v.y * 0.4, 0) + 13.5 + Math.max(0, aim3.y) * 6;
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.mode = 'free';
  player.fovKick = Math.max(player.fovKick, 12);
  player.coyoteT = 0.14;
  sfx('whoosh', 1);
}

function doJump() {
  if (state.phase !== 'playing' || state.paused) return false;
  const p = player.pos, v = player.vel;
  if (player.mode === 'launch') return false;
  if (player.launchWindow > 0) { pointLaunchBoost(); return true; }   // × just as you arrive on the perch
  if (player.mode === 'swing') { releaseSwing(true, true); return true; }
  if (player.mode === 'wallrun') { endWallRun('jump'); player.fovKick = Math.max(player.fovKick, 14); return true; }
  if (player.mode === 'zip') endZip();
  updateAim();
  const grounded = player.grounded || player.coyoteT > 0 || p.y <= 1.1;
  if (grounded) {
    v.y = Math.max(v.y, 0) + 13.8;
    heading(tmpV2);
    const hsp = Math.hypot(v.x, v.z);
    if (hsp < 15) { v.x += tmpV2.x * 7; v.z += tmpV2.z * 7; }
    player.grounded = false; player.coyoteT = 0; player.airJumpT = 0.26;
    player.fovKick = Math.max(player.fovKick, 5);
    sfx('jump');
    burst(p.x, p.y - 0.8, p.z, 8, 3.2, 0.9, 0.9, 1.0, 0.3, 5, 0.6);
    return true;
  }
  // air hop: a single mid-air leap toward the aim / locked anchor
  if (player.airJumpT <= 0) {
    v.y = Math.max(v.y + 6.2, 8.2);
    if (player.previewValid) {
      tmpV4.subVectors(player.preview, p).normalize();
      v.addScaledVector(tmpV4, 7.5);
    } else {
      v.x += aim3.x * 5.5; v.z += aim3.z * 5.5;
    }
    if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
    player.airJumpT = 0.3;
    player.fovKick = Math.max(player.fovKick, 6);
    sfx('hop');
    ringBurst(p.x, p.y - 0.4, p.z, 10, 0.9, 5, 0.7, 0.95, 1.0, 0.28);
    return true;
  }
  return false;
}

function passRing(ring) {
  ring.passed = true; ring.mesh.visible = false; ring.respawnT = 14;
  player.zipCharges = ZIP_MAX;
  const v = player.vel;
  heading(tmpV2);
  const sp = v.length();
  const ns = Math.min(MAX_SPEED, sp * 1.22 + 7);
  v.x = tmpV2.x * ns; v.z = tmpV2.z * ns;
  v.y = Math.max(v.y * 0.75, 0) + 5.5;
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.fovKick = Math.max(player.fovKick, 10);
  sfx('ring');
  state.flash = Math.max(state.flash, 0.2);
  ringBurst(ring.mesh.position.x, ring.mesh.position.y, ring.mesh.position.z, 18, 4.5, 7, 1.0, 0.8, 0.4, 0.45);
  award(120, 'SKY RING');
}

/* ---- Point Launch: perch on a rooftop corner / lamp top and explode skyward ---- */
function findPerch(out) {
  const p = player.pos;
  heading(hd);
  const hx = hd.x, hz = hd.z;
  let bestScore = -1e9, found = false;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  const consider = (px, py, pz, bonus) => {
    const dx = px - p.x, dy = py - p.y, dz = pz - p.z;
    const dh = Math.hypot(dx, dz), dist = Math.sqrt(dh * dh + dy * dy);
    if (dist < 6 || dist > 38) return;
    if (dy < -3 || dy > 28) return;
    const fdot = (dx * hx + dz * hz) / Math.max(dh, 0.01);
    if (fdot < 0.1) return;
    const score = fdot * 1.3 - Math.abs(dist - 19) / 26 - Math.abs(dy - 6) / 20 + bonus;
    if (score > bestScore) { bestScore = score; out.set(px, py, pz); found = true; }
  };
  for (const rec of cells.values()) {
    if (Math.abs(rec.ix - pcx) > 2 || Math.abs(rec.iz - pcz) > 2) continue;
    for (const b of rec.buildings) for (let k = 0; k < 8; k++) consider(b.pts[k].x, b.pts[k].y, b.pts[k].z, k < 4 ? 0.1 : 0);
    const lx = rec.ix * CELL + CELL / 2, lz = rec.iz * CELL + CELL / 2;
    // streetlamp heads sit 1.62 m diagonally from the pole (tracks LAMP_OFF, which follows the 15 m roadway)
    const arm = LAMP_OFF - 1.62;
    consider(lx - arm, 11.9, lz - arm, 0.05);
    consider(lx + arm, 11.9, lz + arm, 0.05);
  }
  return found;
}
G.findPerch = findPerch;
let perchLocked = false, perchPt = new THREE.Vector3();
G.getPerch = () => ({ locked: perchLocked, pt: perchPt });

/* ---- Zip to Point (PS L2+R2 / PC F / touch ZIP when locked): reel to the perch, then × = Point Launch ---- */
function doPointZip() {
  if (state.phase !== 'playing' || state.paused) return false;
  if (player.mode === 'launch' || player.mode === 'zip' || player.mode === 'swing' || player.mode === 'wallrun') return false;
  if (!findPerch(tmpV4)) return false;
  const p = player.pos;
  player.launchAnchor.copy(tmpV4);
  player.anchor.copy(tmpV4);
  player.mode = 'launch';
  const dist = p.distanceTo(tmpV4);
  player.launchT = clamp(dist / 140, 0.12, 0.46);
  player.launchDur = player.launchT;
  player.rope = 0; player.trick = null;
  player.launchWindow = 0;
  player.pointZipCount = (player.pointZipCount || 0) + 1;
  player.vel.multiplyScalar(0.2);
  player.fovKick = Math.max(player.fovKick, 6);
  sparkFlash = 1;
  sfx('zip'); sfx('launchCharge');
  state.flash = Math.max(state.flash, 0.12);
  burst(tmpV4.x, tmpV4.y, tmpV4.z, 12, 4.0, 0.75, 0.95, 1.0, 0.4, 4, 0);
  ringBurst(tmpV4.x, tmpV4.y, tmpV4.z, 12, 1.2, 5.2, 1.0, 0.82, 0.45, 0.4);
  return true;
}
function arriveAtPerch() {
  const p = player.pos, v = player.vel;
  p.copy(player.launchAnchor); p.y += 0.9;
  v.multiplyScalar(0.08);
  player.mode = 'free';
  player.launchT = 0;
  player.launchWindow = LAUNCH_WINDOW;
  player.fovKick = Math.max(player.fovKick, 9);
  state.hitstopT = 0.035;
  state.shake = Math.max(state.shake, 0.22);
  player.coyoteT = 0.12; player.airJumpT = 0;
  player.attachCooldown = 0.05; player.wallRunCooldown = 0.2;
  player.zipCharges = ZIP_MAX;
  sfx('launchCharge');
  burst(p.x, p.y, p.z, 14, 6, 1.0, 0.85, 0.5, 0.45, 5, 2);
  ringBurst(p.x, p.y - 0.4, p.z, 18, 1.4, 8, 1.0, 0.82, 0.45, 0.4);
}
function pointLaunchBoost() {
  const p = player.pos, v = player.vel;
  player.launchWindow = 0;
  heading(tmpV2);
  v.set(tmpV2.x * 44, 36, tmpV2.z * 44);
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.mode = 'free';
  player.launchT = 0;
  player.attachCooldown = 0.1; player.wallRunCooldown = 0.3;
  player.airJumpT = 0; player.coyoteT = 0.12;
  player.fovKick = Math.max(player.fovKick, 20);
  state.shake = Math.max(state.shake, 0.85);
  state.hitstopT = 0.06;
  state.flash = Math.max(state.flash, 0.5);
  shockwave(p.x, p.y - 0.6, p.z, 0xffe0a8);
  ringBurst(p.x, p.y, p.z, 34, 2.0, 17, 1.0, 0.85, 0.5, 0.65);
  burst(p.x, p.y, p.z, 18, 9, 0.6, 0.95, 1.0, 0.5, 6, 3);
  sfx('pointLaunch');
  award(200, 'POINT LAUNCH');
}

/* ---- Air tricks ---- */
const TRICK_NAMES = ['FRONT FLIP', 'SIDE FLIP', 'TWIST SPIN'];
function doTrick(kind) {
  if (state.phase !== 'playing' || state.paused) return false;
  if (player.mode !== 'free') return false;
  if (player.trick || player.trickCooldown > 0) return false;
  if (player.pos.y < 5 || player.grounded) return false;
  if (player.vel.length() < 9) return false;
  const k = (kind == null ? player.trickCount : kind) % 3;
  player.trickCount++;
  player.trick = { kind: k, t: 0, dur: 0.62, name: TRICK_NAMES[k] };
  player.trickCooldown = 1.1;
  player.fovKick = Math.max(player.fovKick, 5);
  sfx('trick');
  return true;
}

/* ---- Wall run ---- */
function tryStartWallRun() {
  const p = player.pos, v = player.vel;
  if (p.y < 5.5 || p.y > 170) return false;
  const spH = Math.hypot(v.x, v.z);
  if (spH < 16) return false;
  if (v.y < -11) return false;
  const R = 0.75, near = R + 0.95;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  let best = null;
  const cand = (nx, nz, fx, fz, min, max, d, h, b) => { if (!best || d < best.d) best = { nx, nz, fx, fz, min, max, d, h, b }; };
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const rec = cells.get(keyOf(pcx + dx, pcz + dz));
    if (!rec) continue;
    for (const b of rec.buildings) {
      if (b.h < 52) continue;
      if (p.y > b.h - 2.0) continue;
      if (p.z > b.z0 - 0.6 && p.z < b.z1 + 0.6) {
        const d0 = b.x0 - p.x; if (d0 > -0.4 && d0 < near) cand(-1, 0, b.x0, 0, b.z0, b.z1, Math.max(0, d0), b.h, b);
        const d1 = p.x - b.x1; if (d1 > -0.4 && d1 < near) cand(1, 0, b.x1, 0, b.z0, b.z1, Math.max(0, d1), b.h, b);
      }
      if (p.x > b.x0 - 0.6 && p.x < b.x1 + 0.6) {
        const d2 = b.z0 - p.z; if (d2 > -0.4 && d2 < near) cand(0, -1, 0, b.z0, b.x0, b.x1, Math.max(0, d2), b.h, b);
        const d3 = p.z - b.z1; if (d3 > -0.4 && d3 < near) cand(0, 1, 0, b.z1, b.x0, b.x1, Math.max(0, d3), b.h, b);
      }
    }
  }
  if (!best) return false;
  let tx = -best.nz, tz = best.nx;
  let s = v.x * tx + v.z * tz;
  if (Math.abs(s) < 14) return false;
  if (s < 0) { tx = -tx; tz = -tz; s = -s; }
  const speed = clamp(s * 1.06, 26, 74);
  player.mode = 'wallrun';
  player.wall = { nx: best.nx, nz: best.nz, tx, tz, fx: best.fx, fz: best.fz, min: best.min, max: best.max, h: best.h, t: 0, dur: 1.25, speed };
  if (best.nx !== 0) p.x = best.fx + best.nx * 0.81; else p.z = best.fz + best.nz * 0.81;
  player.vel.set(tx * speed, Math.max(v.y, 6.8), tz * speed);
  player.rope = 0; player.trick = null; player.wallStepT = 0; player.airJumpT = 0;
  player.zipCharges = ZIP_MAX; player.diving = false;
  player.fovKick = Math.max(player.fovKick, 8);
  state.shake = Math.max(state.shake, 0.15);
  burst(p.x - best.nx * 0.5, p.y - 0.3, p.z - best.nz * 0.5, 8, 4.5, 1.0, 0.8, 0.45, 0.4, 6, 1);
  sfx('whoosh', 0.8);
  award(80, 'WALL RUN');
  return true;
}
function endWallRun(kind) {
  const w = player.wall;
  if (!w) { player.mode = 'free'; return; }
  const p = player.pos, v = player.vel;
  player.wall = null; player.mode = 'free'; player.wallRunCooldown = 0.5;
  const sp = w.speed;
  if (kind === 'vault') { p.y = Math.max(p.y, w.h + 0.85); if (w.nx !== 0) p.x = w.fx - w.nx * 1.4; else p.z = w.fz - w.nz * 1.4; v.set(w.tx * sp * 0.8, 11, w.tz * sp * 0.8); }
  else if (kind === 'jump') { v.set(w.tx * sp + w.nx * 13, 15, w.tz * sp + w.nz * 13); }
  else if (kind === 'edge') { v.set(w.tx * sp + w.nx * 5, 9, w.tz * sp + w.nz * 5); }
  else { v.set(w.tx * sp + w.nx * 9, 10.5, w.tz * sp + w.nz * 9); }
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.fovKick = Math.max(player.fovKick, 10);
  player.airJumpT = 0; player.coyoteT = 0.14;
  state.shake = Math.max(state.shake, 0.2);
  burst(p.x + w.nx * 0.3, p.y, p.z + w.nz * 0.3, 14, 5, 1.0, 0.82, 0.5, 0.45, 5, 2);
  sfx('whoosh', 0.9);
  award(kind === 'jump' ? 70 : 50, kind === 'jump' ? 'WALL KICK' : kind === 'vault' ? 'ROOF VAULT' : 'WALL LEAP');
}

/* ------------------------------ collisions ----------------------------- */
function applyCollisions(dt) {
  const p = player.pos, v = player.vel;
  const R = 0.75;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  player.groundT -= dt; player.wallT -= dt;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const rec = cells.get(keyOf(pcx + dx, pcz + dz));
    if (!rec) continue;
    for (const b of rec.buildings) {
      if (p.x <= b.x0 - R || p.x >= b.x1 + R || p.z <= b.z0 - R || p.z >= b.z1 + R) continue;
      if (p.y >= b.h + R) continue;
      if (p.y > b.h - 0.9) {                      // landing on roof
        if (v.y < -9 && player.groundT <= 0) {
          player.groundT = 0.3; player.landPulse = Math.min(1, -v.y / 28);
          sfx('thud'); state.shake = Math.max(state.shake, 0.2);
          burst(p.x, p.y - 0.6, p.z, 8, 3, 0.9, 0.85, 0.8, 0.35, 4, 0.5);
        }
        p.y = b.h + R; if (v.y < 0) v.y = 0;
        player.grounded = true; player.airJumpT = 0; player.coyoteT = 0.15;
        continue;
      }
      const penX1 = p.x - (b.x0 - R), penX2 = (b.x1 + R) - p.x, penZ1 = p.z - (b.z0 - R), penZ2 = (b.z1 + R) - p.z;
      const m = Math.min(penX1, penX2, penZ1, penZ2);
      let nx = 0, nz = 0;
      if (m === penX1) { p.x = b.x0 - R; nx = -1; }
      else if (m === penX2) { p.x = b.x1 + R; nx = 1; }
      else if (m === penZ1) { p.z = b.z0 - R; nz = -1; }
      else { p.z = b.z1 + R; nz = 1; }
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) { v.x -= nx * vn; v.z -= nz * vn; }
      player.wallHits = (player.wallHits || 0) + 1;
      if (-vn > 4.5) {
        const sp = v.length();
        if (sp > 20 && player.wallT <= 0) {
          player.wallT = 0.35; sfx('thud'); state.shake = Math.max(state.shake, 0.18);
          burst(p.x + nx * 0.2, p.y, p.z + nz * 0.2, 8, 4, 0.95, 0.9, 0.85, 0.3, 5, 0.5);
        }
        if (player.mode === 'swing') {
          player.mode = 'free';
          player.attachCooldown = 0.22;
          player.lastAnchor.copy(player.anchor); player.lastAnchorT = 1.0;
          player.rollInput = 0; player.coyoteT = 0.14;
          v.x += nx * 7; v.z += nz * 7; v.y = Math.max(v.y, 8);
          if (Math.hypot(v.x, v.z) < 22) { heading(tmpV2); v.x = tmpV2.x * 22 + nx * 4; v.z = tmpV2.z * 22 + nz * 4; }
          player.fovKick = Math.max(player.fovKick, 6);
          sfx('whoosh', 0.7);
        } else if (player.mode === 'zip') endZip();
      }
      v.multiplyScalar(0.975);
    }
  }
  // ground: forgiving bounce & glide
  if (p.y < 1.0) {
    p.y = 1.0;
    if (v.y < -12) {
      if (player.groundT <= 0) {
        player.groundT = 0.3; player.landPulse = Math.min(1, -v.y / 30);
        sfx('thud'); state.shake = Math.max(state.shake, 0.22);
        burst(p.x, 0.4, p.z, 10, 4, 0.9, 0.85, 0.8, 0.35, 5, 0.6);
      }
      v.y = -v.y * 0.42; if (v.y < 6.5) v.y = 6.5;
    } else if (v.y < 0) v.y = 0;
    const grounded = v.y <= 0.6;
    if (grounded) {
      player.grounded = true; player.airJumpT = 0; player.coyoteT = 0.15;
      const fr = Math.exp(-dt * (player.mode === 'swing' ? 0.35 : 0.9));
      v.x *= fr; v.z *= fr;
      if (Math.hypot(v.x, v.z) < 6 && holdingWanted()) v.y = Math.max(v.y, 9);
    }
  }
}

/* ------------------------------ simulation ----------------------------- */
const COYOTE = 0.15;
function simulate(dt) {
  const p = player.pos, v = player.vel;
  if (player.attachCooldown > 0) player.attachCooldown -= dt;
  player.zipCooldown = Math.max(0, player.zipCooldown - dt);
  player.wallRunCooldown = Math.max(0, player.wallRunCooldown - dt);
  if (player.lastAnchorT > 0) player.lastAnchorT -= dt;
  if (player.coyoteT > 0) player.coyoteT -= dt;
  if (player.airJumpT > 0) player.airJumpT -= dt;
  if (player.comboT > 0) { player.comboT -= dt; if (player.comboT <= 0) { player.combo = 0; player.comboT = 0; } }
  player.trickCooldown = Math.max(0, player.trickCooldown - dt);
  if (player.landPulse > 0) player.landPulse = Math.max(0, player.landPulse - dt * 3.4);
  if (player.slingT > 0) player.slingT -= dt;
  if (player.airZipCooldown > 0) player.airZipCooldown -= dt;
  if (player.diveGrace > 0) player.diveGrace -= dt;
  else if (player.diveEnergy > 0) player.diveEnergy = Math.max(0, player.diveEnergy - dt * 1.1);
  if (player.launchWindow > 0) { player.launchWindow -= dt; if (player.launchWindow <= 0) player.launchWindow = 0; }
  const wasGrounded = player.grounded;
  player.grounded = false;

  // ---- Zip to Point (L2+R2): high-speed web reel toward the locked perch ----
  if (player.mode === 'launch') {
    player.diving = false;
    tmpV1.subVectors(player.launchAnchor, p);
    const d0 = tmpV1.length();
    if (d0 > 0.001) tmpV1.multiplyScalar(1 / d0);
    const spd = Math.max(70, d0 / Math.max(0.04, player.launchT));
    v.copy(tmpV1).multiplyScalar(Math.min(spd, 140));
    p.addScaledVector(v, dt);
    player.launchT -= dt;
    if (d0 < 1.8 || player.launchT <= 0) arriveAtPerch();
    return;
  }

  if (player.trick) {
    player.trick.t += dt;
    if (player.trick.t >= player.trick.dur) { if (p.y > 1.8) award(180, player.trick.name); player.trick = null; }
  }

  if (player.mode === 'wallrun') {
    const w = player.wall;
    if (!w) { player.mode = 'free'; return; }
    w.t += dt;
    const k = clamp(w.t / w.dur, 0, 1);
    const climb = lerp(11, 2.5, k);
    p.x += w.tx * w.speed * dt; p.z += w.tz * w.speed * dt; p.y += climb * dt;
    if (w.nx !== 0) p.x = w.fx + w.nx * 0.81; else p.z = w.fz + w.nz * 0.81;
    v.set(w.tx * w.speed, climb, w.tz * w.speed);
    player.wallStepT -= dt;
    if (player.wallStepT <= 0) {
      player.wallStepT = 0.13; sfx('wallStep');
      burst(p.x - w.nx * 0.45, p.y - 0.4, p.z - w.nz * 0.45, 3, 3.2, 1.0, 0.72, 0.35, 0.3, 3, 0.6);
    }
    const along = w.nx !== 0 ? p.z : p.x;
    if (p.y >= w.h - 1.2) endWallRun('vault');
    else if (along < w.min + 0.4 || along > w.max - 0.4) endWallRun('edge');
    else if (w.t >= w.dur) endWallRun('time');
    else if (holdingWanted() && w.t > 0.14) endWallRun('jump');
    return;
  }

  // buffered inputs (snappy chaining)
  if (player.bufferSwing > 0) {
    player.bufferSwing -= dt;
    if (player.mode === 'free' && player.attachCooldown <= 0 && doAttach()) player.bufferSwing = 0;
  }
  if (player.bufferZip > 0) { player.bufferZip -= dt; if (doPointZip() || doAirZip()) player.bufferZip = 0; }
  if (player.bufferJump > 0) { player.bufferJump -= dt; if (doJump()) player.bufferJump = 0; }

  // hold-to-swing retry when no anchor existed at press time
  if (holdingWanted() && player.mode === 'free' && player.attachCooldown <= 0 && player.bufferSwing <= 0) {
    player.attachCooldown = 0.08;
    doAttach();
  }

  let steer = 0, pump = 0;
  if (keys.left) steer -= 1;
  if (keys.right) steer += 1;
  if (keys.up) pump += 1;
  if (keys.down) pump -= 1;
  player.steer = steer;
  player.diving = false;

  if (player.mode === 'swing') {
    // ---- rope length control (W = reel in / pump, S = pay out) ----
    if (pump !== 0) player.rope = clamp(player.rope - pump * (pump > 0 ? 12 : 16) * dt, 8, 94);
    v.y -= GRAV * dt;
    v.multiplyScalar(1 - 0.04 * dt);
    // ---- bottom-of-arc energy conservation: a gentle flow boost so swings never die ----
    if (v.y > 0) player.bottomAge += dt; else player.bottomAge = 0;
    if (player.bottomAge < 0.55 && player.swingBoost > 0) {
      const sp0 = v.length();
      if (sp0 > 3) {
        const k = (1 - player.bottomAge / 0.55) * 4.4 * dt;
        v.multiplyScalar(1 + k / sp0);
        player.swingBoost -= dt;
      }
    }
    if (pump > 0) {
      tmpV1.subVectors(p, player.anchor);
      const nl = tmpV1.length();
      if (nl > 0.001) {
        tmpV1.multiplyScalar(1 / nl);
        const radial = v.dot(tmpV1);
        tmpV2.copy(v).addScaledVector(tmpV1, -radial);
        const tl = tmpV2.length();
        if (tl > 1) v.addScaledVector(tmpV2.multiplyScalar(1 / tl), 18 * dt);
      }
    }
    if (steer !== 0) {
      tmpV2.set(-v.z, 0, v.x);
      if (tmpV2.lengthSq() > 0.01) { tmpV2.normalize(); v.addScaledVector(tmpV2, steer * 30 * dt); }
      player.rollInput = damp(player.rollInput, steer, 8, dt);
    } else player.rollInput = damp(player.rollInput, 0, 6, dt);
    // keep the arc alive: never let a swing stall below 23 m/s
    const spA = v.length();
    if (spA > 0.5 && spA < 23) v.multiplyScalar(1 + (23 - spA) * 1.8 * dt / spA);
    if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
    p.addScaledVector(v, dt);
    // ---- rope constraint ----
    tmpV1.subVectors(p, player.anchor);
    const len = tmpV1.length();
    if (len > player.rope) {
      tmpV1.multiplyScalar(1 / len);
      p.copy(player.anchor).addScaledVector(tmpV1, player.rope);
      const radial = v.dot(tmpV1);
      if (radial > 0) v.addScaledVector(tmpV1, -radial);
    } else if (pump >= 0) {
      player.rope = Math.max(7, len);
    }
    // ---- low-altitude slingshot cushion: curve upward near street level ----
    if (p.y < 13) {
      const k = clamp((13 - p.y) / 10, 0, 1);
      if (v.y < 4) v.y += k * k * 58 * dt;
      if (p.y < 5.2) v.y += (5.2 - p.y) * 44 * dt;
      // hard floor while swinging: the rope may want to dip below the street — we never let it
      if (p.y < 3.5) {
        p.y = 3.5;
        if (v.y < 0) v.y *= -0.25;
        if (v.y < 7.5) {
          // auto slingshot release just above the asphalt
          player.bottomAge = 0.18;
          v.y = Math.max(v.y, 16.5);
          heading(tmpV2);
          v.x += tmpV2.x * 2.5; v.z += tmpV2.z * 2.5;
          releaseSwing(false);
          player.slingT = 0.7;
          state.flash = Math.max(state.flash, 0.24);
          state.shake = Math.max(state.shake, 0.25);
          award(100, 'SLINGSHOT');
          ringBurst(p.x, 0.5, p.z, 18, 1.5, 9, 1.0, 0.82, 0.5, 0.4);
        }
      }
    }
  } else if (player.mode === 'zip') {
    player.zipT -= dt;
    tmpV1.subVectors(player.anchor, p);
    const dist = tmpV1.length();
    if (dist > 0.001) tmpV1.multiplyScalar(1 / dist);
    const spd = Math.max(v.length(), 66);
    tmpV2.copy(tmpV1).multiplyScalar(spd);
    v.lerp(tmpV2, 1 - Math.exp(-dt * 15));
    p.addScaledVector(v, dt);
    if (dist < 8 || player.zipT <= 0) endZip();
  } else {
    // ---- free flight / ground glide ----
    const wantDive = !player.grounded && p.y > 1.6 && (input.diveHeld || pump < 0);
    player.diving = wantDive;
    v.y -= GRAV * (player.trick ? 0.55 : 0.8) * dt;
    v.multiplyScalar(1 - 0.014 * dt);
    if (steer !== 0) {
      tmpV2.set(-v.z, 0, v.x);
      if (tmpV2.lengthSq() > 0.01) { tmpV2.normalize(); v.addScaledVector(tmpV2, steer * 21 * dt); }
      player.rollInput = damp(player.rollInput, steer, 6, dt);
    } else player.rollInput = damp(player.rollInput, 0, 5, dt);
    if (wantDive) {
      // ---- Air Dive (L3 / C·Ctrl / S): nose down, steep accel, stores dive energy ----
      v.y -= (26 + 16 * Math.min(1, player.diveT)) * dt;
      v.y = Math.max(v.y, -MAX_SPEED * 0.96);
      player.diveT += dt;
      player.diveEnergy = Math.min(1.25, player.diveEnergy + clamp(-v.y / 60, 0, 1.6) * 1.15 * dt);
      player.diveGrace = 0.9;
      if (Math.random() < dt * 30) {
        spawnParticle(p.x + (Math.random() - 0.5) * 1.4, p.y + 0.4, p.z + (Math.random() - 0.5) * 1.4,
          -v.x * 0.08, -v.y * 0.10 + 1.5, -v.z * 0.08, 0.65, 0.9, 1.0, 0.3, 0, 1.0);
      }
    } else {
      player.diveT = 0;
      if (pump > 0 && v.y < 6) v.y += 7 * dt;     // W = nose up (tuck)
    }
    if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
    p.addScaledVector(v, dt);
  }

  applyCollisions(dt);
  if (player.grounded) {
    if (player.zipCharges < ZIP_MAX) player.zipCharges = ZIP_MAX;   // landing refills Web Zip charges
    if (player.diveEnergy > 0) player.diveEnergy = Math.max(0, player.diveEnergy - dt * 6);
  }
  if (wasGrounded && !player.grounded && player.mode === 'free') player.coyoteT = Math.max(player.coyoteT, COYOTE);

  if (player.grounded && player.trick) player.trick = null;

  // auto wall-run when skimming a skyscraper facade with flow
  if (player.mode === 'free' && player.wallRunCooldown <= 0) tryStartWallRun();

  // low-altitude skim bonus (Score Attack only)
  if (state.mode === 'attack' && player.mode === 'free' && p.y > 1.4 && p.y < 9 && Math.hypot(v.x, v.z) > 26) {
    player.skimT += dt;
    if (player.skimT > 0.5) { player.skimT = 0; awardFlat(30, 'LOW SKIM'); }
  } else player.skimT = 0;

  // boost rings
  if (state.phase === 'playing') {
    const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const rec = cells.get(keyOf(pcx + dx, pcz + dz));
      if (!rec || !rec.rings.length) continue;
      for (const ring of rec.rings) {
        if (ring.passed) continue;
        if (ring.mesh.position.distanceToSquared(p) < 5.8 * 5.8) passRing(ring);
      }
    }
  }
}
function stepPhysics(dt) {
  const n = Math.min(4, Math.max(1, Math.ceil(dt / 0.022)));
  const h = dt / n;
  for (let i = 0; i < n; i++) simulate(h);
}
G.stepPhysics = stepPhysics;
G.updatePreview = updatePreview;
G.finishLaunchIfDue = function () { /* point-zip travel & launch window are handled inside simulate */ };

/* ------------------------------ camera -------------------------------- */
let lookYawDrag = 0;
function rotateCamDir(deltaYaw) {
  const c = Math.cos(deltaYaw), s = Math.sin(deltaYaw);
  const x = camDir.x * c + camDir.z * s;
  const z = -camDir.x * s + camDir.z * c;
  camDir.set(x, 0, z).normalize();
}
/* segment vs building AABBs: returns fraction 0..1 of the first hit (or 1) */
function segClip(from, to, pad) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  let tHit = 1;
  const cx = Math.round((from.x + to.x) * 0.5 / CELL), cz = Math.round((from.z + to.z) * 0.5 / CELL);
  for (let dzz = -1; dzz <= 1; dzz++) for (let dxx = -1; dxx <= 1; dxx++) {
    const rec = cells.get(keyOf(cx + dxx, cz + dzz));
    if (!rec) continue;
    for (const b of rec.buildings) {
      const x0 = b.x0 - pad, x1 = b.x1 + pad, z0 = b.z0 - pad, z1 = b.z1 + pad, h = b.h + pad;
      let tmin = 0, tmax = 1, ok = true;
      // X slab
      if (Math.abs(dx) < 1e-6) { if (from.x < x0 || from.x > x1) ok = false; }
      else { let t1 = (x0 - from.x) / dx, t2 = (x1 - from.x) / dx; if (t1 > t2) { const s = t1; t1 = t2; t2 = s; } tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); }
      if (!ok || tmin > tmax) continue;
      // Z slab
      if (Math.abs(dz) < 1e-6) { if (from.z < z0 || from.z > z1) ok = false; }
      else { let t1 = (z0 - from.z) / dz, t2 = (z1 - from.z) / dz; if (t1 > t2) { const s = t1; t1 = t2; t2 = s; } tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); }
      if (!ok || tmin > tmax) continue;
      // Y slab (0 .. h)
      if (Math.abs(dy) < 1e-6) { if (from.y < 0 || from.y > h) ok = false; }
      else { let t1 = (0 - from.y) / dy, t2 = (h - from.y) / dy; if (t1 > t2) { const s = t1; t1 = t2; t2 = s; } tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); }
      if (!ok || tmin > tmax || tmax < 0) continue;
      if (tmin < tHit) tHit = tmin;
    }
  }
  return tHit;
}

function updatePlayCamera(dt) {
  const p = player.pos, v = player.vel;
  const sp = v.length();
  const hv = Math.hypot(v.x, v.z);

  // ---- manual orbit / drag look (inertial, never fights the player) ----
  if (input.lookDX !== 0 || input.lookDY !== 0) {
    if (input.lookDX !== 0) rotateCamDir(-input.lookDX * 0.0042);
    // v3.1: vertical drag/swipe inverted — drag DOWN (dy > 0) now tilts the view DOWN (pitch −),
    // drag UP (dy < 0) tilts the view UP (pitch +). Same line serves mouse drag and touch swipe.
    if (input.lookDY !== 0) look.pitch = clamp(look.pitch - input.lookDY * 0.0032, -0.55, 0.62);
    input.lookDX = 0; input.lookDY = 0;
    look.manualT = 1.15;
  }
  if (keys.lookL) { rotateCamDir(1.9 * dt); look.manualT = 0.7; }
  if (keys.lookR) { rotateCamDir(-1.9 * dt); look.manualT = 0.7; }
  if (keys.lookUp) { look.pitch = clamp(look.pitch + 1.1 * dt, -0.55, 0.62); look.manualT = 0.7; }
  if (keys.lookDown) { look.pitch = clamp(look.pitch - 1.1 * dt, -0.55, 0.62); look.manualT = 0.7; }
  if (look.manualT > 0) look.manualT -= dt;

  // ---- auto-align the camera behind the travel direction ----
  let targetYaw = null;
  if (player.mode === 'wallrun' && player.wall) targetYaw = Math.atan2(player.wall.tx, player.wall.tz);
  else if (player.mode === 'launch') targetYaw = null;
  else if (hv > 3.5) targetYaw = Math.atan2(v.x, v.z);
  if (targetYaw != null) {
    const cur = Math.atan2(camDir.x, camDir.z);
    let rate = (player.mode === 'swing' || player.mode === 'zip') ? 3.6 : 2.3;
    if (look.manualT > 0) rate = 0.45;
    const ny = lerpAngle(cur, targetYaw, 1 - Math.exp(-dt * rate));
    camDir.set(Math.sin(ny), 0, Math.cos(ny));
  }
  // auto pitch follows vertical velocity, manual pitch adds on top
  const pitchAutoTarget = clamp(v.y / 90, -0.3, 0.4);
  look.pitchAuto = damp(look.pitchAuto, pitchAutoTarget, 2.2, dt);
  const pitch = getAimPitch();
  updateAim();

  // ---- follow rig ----
  const lowAlt = clamp((16 - p.y) / 14, 0, 1);
  let pull = 9.8 + clamp((sp - 18) / 70, 0, 1) * 4.6 - lowAlt * 2.6;
  let upOff = 3.3 - clamp(v.y * 0.02, -1.5, 2.2) - lowAlt * 1.2;
  if (player.mode === 'launch') {
    const charge = 1 - clamp(player.launchT / player.launchDur, 0, 1);
    pull -= 3.4 * charge; upOff += 0.9;
  }
  const rightX = -camDir.z, rightZ = camDir.x;
  const latSpeed = v.x * rightX + v.z * rightZ;
  const lead = clamp(latSpeed * 0.07, -2.0, 2.0) * (player.mode === 'swing' ? 0.5 : 1);
  const cp = Math.cos(pitch), sp2 = Math.sin(pitch);
  tmpV1.set(
    p.x - camDir.x * pull * cp + rightX * lead,
    p.y + upOff - pull * sp2 * 0.82,
    p.z - camDir.z * pull * cp + rightZ * lead
  );
  if (tmpV1.y < 1.7) tmpV1.y = 1.7;
  // anti-clipping: keep the camera out of buildings
  tmpV3.set(p.x, p.y + 1.2, p.z);
  const tClip = segClip(tmpV3, tmpV1, 0.9);
  if (tClip < 1) tmpV1.lerpVectors(tmpV3, tmpV1, Math.max(0.12, tClip - 0.04));
  if (tmpV1.y < 1.7) tmpV1.y = 1.7;

  if (!cam.init) { cam.pos.copy(tmpV1); cam.look.copy(p); cam.init = true; }
  const kc = 1 - Math.exp(-dt * (player.mode === 'launch' ? 9 : 7.0));
  cam.pos.lerp(tmpV1, kc);
  camera.position.copy(cam.pos);
  // hard safety: if smoothing pushed us inside geometry, clip again
  const tClip2 = segClip(tmpV3, camera.position, 0.6);
  if (tClip2 < 1) camera.position.lerpVectors(tmpV3, camera.position, Math.max(0.1, tClip2 - 0.03));
  if (camera.position.y < 1.5) camera.position.y = 1.5;

  const lookAhead = player.mode === 'launch' ? 7 : 9.5;
  tmpV2.set(
    p.x + camDir.x * cp * lookAhead + aim3.x * lookAhead * 0.5 + rightX * lead * 0.6,
    p.y + 1.5 + aim3.y * lookAhead,
    p.z + camDir.z * cp * lookAhead + aim3.z * lookAhead * 0.5 + rightZ * lead * 0.6
  );
  cam.look.lerp(tmpV2, 1 - Math.exp(-dt * 10));
  camera.lookAt(cam.look);

  // banking roll + turn whip
  let rollTarget = clamp(-latSpeed / 85, -0.3, 0.3) - player.rollInput * 0.2;
  if (player.mode === 'wallrun' && player.wall) {
    const rightDotN = rightX * player.wall.nx + rightZ * player.wall.nz;
    rollTarget += clamp(rightDotN, -1, 1) * 0.16;
  }
  rollNow = damp(rollNow, rollTarget, 5, dt);
  camera.rotateZ(rollNow);

  // dynamic FOV: gentle speed zoom + dive + kick + launch charge
  player.fovKick = damp(player.fovKick, 0, 4.5, dt);
  const speedK = clamp((sp - 20) / 70, 0, 1);
  state.speedK = speedK;
  const dive = clamp((-v.y - 10) / 28, 0, 1) * 9 + (player.diving ? 5 : 0);
  const chargeZoom = player.mode === 'launch' ? -8 * (1 - clamp(player.launchT / player.launchDur, 0, 1)) : 0;
  const fovTarget = 64 + Math.pow(speedK, 1.2) * 23 + dive + player.fovKick + chargeZoom;
  fovNow = damp(fovNow, fovTarget, 5, dt);
  if (Math.abs(camera.fov - fovNow) > 0.01) { camera.fov = fovNow; camera.updateProjectionMatrix(); }

  // screen shake
  if (state.shake > 0.002) {
    const s = state.shake;
    tmpV4.set(
      (Math.sin(state.t * 71) + Math.sin(state.t * 43)) * 0.35,
      Math.sin(state.t * 67 + 1.3) * 0.45,
      Math.sin(state.t * 53 + 2.1) * 0.35
    ).multiplyScalar(s * 0.7);
    camera.position.add(tmpV4);
    camera.rotateZ(Math.sin(state.t * 61) * s * 0.02);
    state.shake = Math.max(0, state.shake - dt * 2.6);
  }
  camera.updateMatrixWorld();
}
G.updatePlayCamera = updatePlayCamera;

function updateTitleCamera(dt) {
  const t = state.t;
  state.titleZ -= dt * 3.4;
  const baseX = CELL * 0.5;
  const cx = baseX + Math.sin(t * 0.13) * 3.2;
  const cy = 74 + Math.sin(t * 0.11) * 3.5;
  camera.position.set(cx, cy, state.titleZ);
  camera.lookAt(baseX + Math.sin(t * 0.13) * 1.0, 62 + Math.sin(t * 0.08) * 3, state.titleZ - 115);
  camera.rotateZ(Math.sin(t * 0.09) * 0.025);
  if (camera.fov !== 60) { camera.fov = 60; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
  genCenter.set(baseX, 0, state.titleZ - 50);
  state.speedK = 0.12;
  camDir.set(0, 0, -1); look.pitch = 0; look.pitchAuto = 0;
}
G.updateTitleCamera = updateTitleCamera;

/* ------------------------------ web + hero visuals --------------------- */
const handV = new THREE.Vector3();
const camRight = new THREE.Vector3();
const camUp = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpArmQ = new THREE.Quaternion();
const tmpArmE = new THREE.Euler();
let runPhase = 0;

function updateWeb() {
  // point-launch timing cue: pulsing gold ring around the hero while the × window is open
  if (state.phase === 'playing' && player.launchWindow > 0) {
    cue.visible = true;
    cue.position.copy(player.pos);
    cue.quaternion.copy(camera.quaternion);
    const k = 1 - player.launchWindow / LAUNCH_WINDOW;
    const s = 1.0 + k * 1.5 + Math.sin(state.t * 30) * 0.16;
    cue.scale.set(s, s, s);
    cueMat.opacity = 0.55 + 0.45 * Math.abs(Math.sin(state.t * 22));
  } else if (cue.visible) cue.visible = false;
  const on = state.phase === 'playing' && (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'launch');
  web.visible = on; webGlow.visible = on; spark.visible = on;
  if (!on) return;
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camUp.setFromMatrixColumn(camera.matrixWorld, 1);
  handV.copy(player.pos).addScaledVector(camRight, 0.9).addScaledVector(camUp, 0.35).addScaledVector(camDir, -0.15);
  tmpDir.subVectors(player.anchor, handV);
  const len = tmpDir.length() || 1;
  tmpDir.divideScalar(len);
  tmpQ.setFromUnitVectors(up, tmpDir);
  web.position.copy(handV); web.quaternion.copy(tmpQ); web.scale.set(1, len, 1);
  webGlow.position.copy(handV); webGlow.quaternion.copy(tmpQ); webGlow.scale.set(1, len, 1);
  spark.position.copy(player.anchor).addScaledVector(tmpDir, -0.45);
  const s = 2.0 + Math.sin(state.t * 18) * 0.45 + sparkFlash * 3.6;
  spark.scale.set(s, s, 1);
  spark.material.rotation += 0.04;
  sparkFlash = Math.max(0, sparkFlash - 0.07);
}
G.updateWeb = updateWeb;
const tmpQ = new THREE.Quaternion();

const pose = {
  rigX: 0, rigZ: 0, rigY: 0.46, torsoX: 0, headX: 0,
  legLx: 0, legLz: -0.04, kneeL: -0.08, legRx: 0, legRz: 0.04, kneeR: -0.08,
  armLx: 0, armLz: -0.14, armRx: 0, armRz: 0.14, elbL: 0.3, elbR: 0.3
};
function resetPose() {
  pose.rigX = 0; pose.rigZ = 0; pose.rigY = 0.46; pose.torsoX = 0; pose.headX = 0;
  pose.legLx = 0; pose.legLz = -0.04; pose.kneeL = -0.08; pose.legRx = 0; pose.legRz = 0.04; pose.kneeR = -0.08;
  pose.armLx = 0; pose.armLz = -0.14; pose.armRx = 0; pose.armRz = 0.14; pose.elbL = 0.3; pose.elbR = 0.3;
}
function updateHero(dt) {
  if (!hero) return;
  const u = hero.userData;
  const v = player.vel, p = player.pos;
  const sp = v.length();
  hero.position.copy(p);
  const hv = Math.hypot(v.x, v.z);
  if (player.mode === 'wallrun' && player.wall) {
    hero.rotation.y = lerpAngle(hero.rotation.y, Math.atan2(-player.wall.tx, -player.wall.tz), 1 - Math.exp(-dt * 14));
  } else if (player.mode === 'launch') {
    hero.rotation.y = lerpAngle(hero.rotation.y, Math.atan2(-camDir.x, -camDir.z), 1 - Math.exp(-dt * 10));
  } else if (hv > 1.5) {
    hero.rotation.y = lerpAngle(hero.rotation.y, Math.atan2(-v.x, -v.z), 1 - Math.exp(-dt * 10));
  } else if (sp < 1) {
    hero.rotation.y = lerpAngle(hero.rotation.y, Math.atan2(-camDir.x, -camDir.z), 1 - Math.exp(-dt * 5));
  }
  resetPose();
  const speedK = clamp(sp / 62, 0, 1);
  if (player.mode === 'swing') {
    const rise = clamp(v.y / 24, -1, 1);
    pose.rigX = -0.34 - clamp(v.y * 0.010, -0.32, 0.28) - speedK * 0.12;
    pose.torsoX = 0.16; pose.headX = -0.06;
    pose.legLx = 0.98 + rise * 0.24 + speedK * 0.16; pose.kneeL = -1.62 - speedK * 0.28;
    pose.legRx = -0.42 + rise * 0.26 - speedK * 0.16; pose.kneeR = -0.92 - speedK * 0.26;
    pose.legLz = -0.06; pose.legRz = 0.10;
    pose.armLx = -0.98 - speedK * 0.12; pose.armLz = -(0.42 + speedK * 0.18); pose.elbL = 0.36; pose.elbR = 0.05;
  } else if (player.mode === 'zip') {
    pose.rigX = -0.62; pose.headX = 0.5;
    pose.legLx = -0.16; pose.kneeL = -0.16; pose.legRx = -0.08; pose.kneeR = -0.24;
    pose.armLx = 2.6; pose.armLz = -0.22; pose.elbL = 0.1; pose.elbR = 0.05;
  } else if (player.mode === 'wallrun' && player.wall) {
    const w = player.wall;
    runPhase += dt * 15;
    const s = Math.sin(runPhase), c = Math.cos(runPhase);
    const yaw = hero.rotation.y, rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const sdot = rx * w.nx + rz * w.nz;
    pose.rigX = -0.3; pose.rigZ = sdot * 0.4; pose.torsoX = -0.2; pose.headX = 0.25;
    pose.legLx = s * 0.9; pose.kneeL = -clamp(1 - c, 0.15, 1.45);
    pose.legRx = -s * 0.9; pose.kneeR = -clamp(1 + c, 0.15, 1.45);
    pose.armLx = -s * 0.9; pose.armRx = s * 0.9; pose.armLz = -0.3; pose.armRz = 0.3; pose.elbL = 0.9; pose.elbR = 0.9;
  } else if (player.mode === 'launch') {
    const c = 1 - clamp(player.launchT / player.launchDur, 0, 1);
    pose.rigY = 0.46 - 0.3 * c; pose.rigX = -0.22 - 0.28 * c; pose.torsoX = -0.3; pose.headX = 0.45;
    pose.legLx = 1.0 + 0.3 * c; pose.kneeL = -1.85 - 0.3 * c; pose.legRx = 0.85 + 0.3 * c; pose.kneeR = -1.65 - 0.3 * c;
    pose.armLx = -0.9; pose.armRx = -0.9; pose.armLz = -0.45; pose.armRz = 0.45; pose.elbL = 0.5; pose.elbR = 0.5;
  } else if (player.grounded) {
    const hsp = Math.hypot(v.x, v.z);
    if (hsp > 4) {
      runPhase += dt * (4 + hsp * 0.55);
      const s = Math.sin(runPhase), c = Math.cos(runPhase);
      pose.rigX = -0.28;
      pose.legLx = s * 0.95; pose.kneeL = -Math.max(0.12, 1.05 * Math.max(0, c));
      pose.legRx = -s * 0.95; pose.kneeR = -Math.max(0.12, 1.05 * Math.max(0, -c));
      pose.armLx = -s * 0.95; pose.armRx = s * 0.95; pose.elbL = 1.1; pose.elbR = 1.1; pose.torsoX = -0.12;
    } else {
      pose.rigY = 0.46 + Math.sin(state.t * 1.8) * 0.012; pose.elbL = 0.32; pose.elbR = 0.32;
    }
  } else {
    const fall = clamp(-v.y / 38, 0, 1), rise = clamp(v.y / 20, 0, 1);
    if (player.diving) {
      pose.rigX = -1.15; pose.torsoX = 0.12; pose.headX = 0.55;
      pose.legLx = 0.18; pose.kneeL = -0.25; pose.legRx = 0.32; pose.kneeR = -0.4;
      pose.legLz = -0.08; pose.legRz = 0.08;
      pose.armLx = 1.05; pose.armRx = 1.05; pose.armLz = -0.42; pose.armRz = 0.42; pose.elbL = 0.18; pose.elbR = 0.18;
    } else if (fall > 0.15) {
      pose.rigX = -0.32 - fall * 0.85; pose.torsoX = 0.10; pose.headX = 0.62;
      pose.legLx = -0.20 - fall * 0.20; pose.kneeL = -0.22; pose.legRx = 0.10; pose.kneeR = -0.46 - fall * 0.28;
      pose.legLz = -0.05; pose.legRz = 0.07;
      pose.armLx = -1.02 - (1 - fall) * 0.25; pose.armRx = -0.82; pose.armLz = -0.62 + fall * 0.2; pose.armRz = 0.62 - fall * 0.2; pose.elbL = 0.22; pose.elbR = 0.22;
    } else {
      pose.rigX = -0.2 - rise * 0.15; pose.headX = 0.2;
      pose.legLx = 0.35; pose.kneeL = -0.8; pose.legRx = -0.3; pose.kneeR = -0.35;
      pose.armLx = -0.35; pose.armRx = -0.25; pose.armLz = -0.85; pose.armRz = 0.85; pose.elbL = 0.55; pose.elbR = 0.55;
    }
  }
  if (player.landPulse > 0) {
    const lp = player.landPulse;
    pose.rigY -= lp * 0.26; pose.kneeL -= lp * 0.9; pose.kneeR -= lp * 0.9; pose.legLx += lp * 0.5; pose.legRx += lp * 0.5;
  }
  const rate = 12;
  const tr = (state.phase === 'playing' && !state.paused) ? player.trick : null;
  if (tr) {
    const k = clamp(tr.t / tr.dur, 0, 1), ang = easeInOut(k) * Math.PI * 2;
    if (tr.kind === 0) { u.rig.rotation.x = -ang; u.rig.rotation.z = damp(u.rig.rotation.z, 0, 10, dt); u.rig.rotation.y = damp(u.rig.rotation.y, 0, 10, dt); }
    else if (tr.kind === 1) { u.rig.rotation.z = ang; u.rig.rotation.x = damp(u.rig.rotation.x, 0, 10, dt); u.rig.rotation.y = damp(u.rig.rotation.y, 0, 10, dt); }
    else { u.rig.rotation.y = ang; u.rig.rotation.x = damp(u.rig.rotation.x, 0, 10, dt); u.rig.rotation.z = damp(u.rig.rotation.z, 0, 10, dt); }
    pose.legLx = 1.3; pose.kneeL = -2.0; pose.legRx = 1.3; pose.kneeR = -2.0;
    pose.armLx = 0.6; pose.armRx = 0.6; pose.armLz = 0.5; pose.armRz = -0.5; pose.elbL = 1.4; pose.elbR = 1.4;
  } else {
    if (Math.abs(u.rig.rotation.x) > Math.PI) u.rig.rotation.x = ((u.rig.rotation.x + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    if (Math.abs(u.rig.rotation.z) > Math.PI) u.rig.rotation.z = ((u.rig.rotation.z + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    if (Math.abs(u.rig.rotation.y) > Math.PI) u.rig.rotation.y = ((u.rig.rotation.y + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    u.rig.rotation.x = damp(u.rig.rotation.x, pose.rigX, rate, dt);
    u.rig.rotation.z = damp(u.rig.rotation.z, pose.rigZ, rate, dt);
    u.rig.rotation.y = damp(u.rig.rotation.y, 0, rate, dt);
  }
  u.rig.position.y = damp(u.rig.position.y, pose.rigY, 14, dt);
  u.torso.rotation.x = damp(u.torso.rotation.x, pose.torsoX, rate, dt);
  u.head.rotation.x = damp(u.head.rotation.x, pose.headX, rate, dt);
  u.legL.rotation.x = damp(u.legL.rotation.x, pose.legLx, rate, dt);
  u.legL.rotation.z = damp(u.legL.rotation.z, pose.legLz, rate, dt);
  u.kneeL.rotation.x = damp(u.kneeL.rotation.x, pose.kneeL, rate, dt);
  u.legR.rotation.x = damp(u.legR.rotation.x, pose.legRx, rate, dt);
  u.legR.rotation.z = damp(u.legR.rotation.z, pose.legRz, rate, dt);
  u.kneeR.rotation.x = damp(u.kneeR.rotation.x, pose.kneeR, rate, dt);
  u.elbowL.rotation.x = damp(u.elbowL.rotation.x, pose.elbL, rate, dt);
  u.elbowR.rotation.x = damp(u.elbowR.rotation.x, pose.elbR, rate, dt);
  tmpArmE.set(pose.armLx, 0, pose.armLz);
  tmpArmQ.setFromEuler(tmpArmE);
  u.armL.quaternion.slerp(tmpArmQ, 1 - Math.exp(-dt * 12));
  const webOn = state.phase === 'playing' && (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'launch');
  if (webOn) {
    hero.updateMatrixWorld(true);
    tmpV1.copy(player.anchor);
    u.torso.worldToLocal(tmpV1);
    tmpV1.sub(u.armR.position);
    if (tmpV1.lengthSq() > 0.0001) {
      tmpV1.normalize();
      tmpArmQ.setFromUnitVectors(new THREE.Vector3(0, -1, 0), tmpV1);
      u.armR.quaternion.slerp(tmpArmQ, 1 - Math.exp(-dt * 18));
    }
  } else {
    tmpArmE.set(pose.armRx, 0, pose.armRz);
    tmpArmQ.setFromEuler(tmpArmE);
    u.armR.quaternion.slerp(tmpArmQ, 1 - Math.exp(-dt * 12));
  }
}
G.updateHero = updateHero;

/* ------------------------------ reset ---------------------------------- */
function resetRun() {
  const ref = player.pos;
  const ix = Math.round(ref.x / CELL), iz = Math.round(ref.z / CELL);
  const sx = ix * CELL + CELL / 2, sz = iz * CELL + CELL / 2;
  player.pos.set(sx, 40, sz);
  player.vel.set(0, 0, -24);
  player.mode = 'free';
  player.rope = 0; player.zipT = 0; player.zipCooldown = 0;
  player.combo = 0; player.comboT = 0; player.rollInput = 0; player.fovKick = 0;
  player.attachCooldown = 0; player.lastAnchorT = 0; player.swingCount = 0; player.wallHits = 0;
  player.wall = null; player.wallRunCooldown = 0; player.wallStepT = 0;
  player.trick = null; player.trickCooldown = 0;
  player.launchT = 0; player.skimT = 0; player.landPulse = 0; player.grounded = false;
  player.bufferSwing = 0; player.bufferZip = 0; player.bufferJump = 0;
  player.coyoteT = 0; player.airJumpT = 0; player.bottomAge = 9; player.slingT = 0;
  player.zipCharges = ZIP_MAX; player.airZipCooldown = 0;
  player.diveEnergy = 0; player.diveGrace = 0; player.diving = false; player.diveT = 0;
  player.launchWindow = 0; player.pointZipCount = 0; player.releaseJumpCount = 0;
  cue.visible = false;
  player.previewValid = false; player.zipValid = false;
  state.startZ = sz; state.distance = 0;
  state.flash = 0; state.shake = 0; state.hitstopT = 0;
  state.score = 0; state.timeLeft = ATTACK_DUR; state.result = null; state.speedK = 0;
  perchLocked = false;
  camDir.set(0, 0, -1);
  look.pitch = 0; look.pitchAuto = 0; look.manualT = 0;
  input.pointerHeld = false; input.spaceHeld = false; input.swingHeld = false; input.lookDX = 0; input.lookDY = 0;
  cam.init = false;
  fovNow = 64; rollNow = 0;
  if (city.forceRescan) city.forceRescan();
  city.markDirty();
}

/* rings bob / respawn (called from app loop world update) */
G.updateRings = function (dt, focus) {
  const t = state.t;
  const pcx = Math.round(focus.x / CELL), pcz = Math.round(focus.z / CELL);
  for (const rec of cells.values()) {
    if (!rec.rings.length) continue;
    if (Math.abs(rec.ix - pcx) > 3 || Math.abs(rec.iz - pcz) > 3) continue;
    for (const ring of rec.rings) {
      if (ring.passed) {
        if (ring.respawnT > 0) { ring.respawnT -= dt; if (ring.respawnT <= 0) { ring.passed = false; ring.mesh.visible = true; } }
        else if (ring.respawnT == null) { ring.passed = false; ring.mesh.visible = true; }
        continue;
      }
      ring.mesh.position.y = ring.baseY + Math.sin(t * 1.5 + ring.phase) * 1.3;
      const s = 1 + Math.sin(t * 3.1 + ring.phase) * 0.05;
      ring.mesh.scale.set(s, s, s);
    }
  }
  if (shockT > 0) {
    shockT -= dt * 2.8;
    if (shockT <= 0) { shock.visible = false; shockT = 0; }
    else {
      const k = 1 - shockT, s = 1.2 + k * 11;
      shock.scale.set(s, s, s); shockMat.opacity = shockT * 0.5;
    }
  }
};

/* state/perch exports */
G.getPerchLock = () => { perchLocked = false; return perchLocked; };
G.updatePerchLock = function () {
  if (state.phase !== 'playing') { perchLocked = false; return; }
  if (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'wallrun' || player.mode === 'launch') { perchLocked = false; return; }
  if (player.launchWindow > 0) { perchLocked = false; return; }
  perchLocked = findPerch(perchPt);
};
G.perchPt = perchPt;
G.isPerchLocked = () => perchLocked;
G.setTimeLeft = (v) => { state.timeLeft = v; };
G.updateWindMotes = null;

})();
