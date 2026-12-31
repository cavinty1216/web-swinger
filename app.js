/* =========================================================================
   WEB SWINGER — 3D web-swinging arcade (Three.js + Web Audio)
   Golden-hour city · pendulum web physics · boost rings · web zip
   ========================================================================= */
(() => {
'use strict';

const THREE = window.THREE;
const $ = (id) => document.getElementById(id);

if (!THREE) { $('fatal').classList.remove('hidden'); return; }

/* ------------------------------ constants ------------------------------ */
const CELL = 46;          // city block grid (m)
const RADIUS = 4;         // cells generated around the focus
const DESPAWN = 6;
const GRAV = 36;          // m/s^2
const MAX_SPEED = 92;
const COMBO_TIME = 5.0;
const BEST_KEY = 'webswinger_best_v1';

const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

function hash2(ix, iz) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}
function rngFrom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/* ------------------------------ renderer ------------------------------- */
const canvas = $('scene');
const fxCanvas = $('fx');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (err) {
  $('fatal').classList.remove('hidden');
  $('title-screen').classList.add('hidden');
  return;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xf39a5e, 55, 330);
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.3, 3200);

const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);

/* ------------------------------ sky + lights --------------------------- */
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    varying vec3 vDir;
    void main() {
      float h = normalize(vDir).y;
      vec3 top = vec3(0.07, 0.07, 0.25);
      vec3 mid = vec3(0.48, 0.22, 0.42);
      vec3 hor = vec3(1.00, 0.62, 0.34);
      vec3 low = vec3(0.24, 0.13, 0.20);
      vec3 col = mix(hor, mid, smoothstep(0.02, 0.24, h));
      col = mix(col, top, smoothstep(0.20, 0.72, h));
      col = mix(low, col, smoothstep(-0.08, 0.01, h));
      gl_FragColor = vec4(col, 1.0);
    }`
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 24, 14), skyMat);
sky.renderOrder = -10;
sky.frustumCulled = false;
scene.add(sky);

const sunDir = new THREE.Vector3(-0.36, 0.135, -1).normalize();

function makeSunTexture() {
  const c = makeCanvas(256, 256), g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0.0, 'rgba(255,250,230,1)');
  gr.addColorStop(0.16, 'rgba(255,236,190,1)');
  gr.addColorStop(0.24, 'rgba(255,190,110,0.85)');
  gr.addColorStop(0.5, 'rgba(255,140,70,0.28)');
  gr.addColorStop(1.0, 'rgba(255,120,60,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: makeSunTexture(), blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false, opacity: 0.85
}));
sunSprite.scale.set(540, 540, 1);
sunSprite.renderOrder = -9;
scene.add(sunSprite);

const hemi = new THREE.HemisphereLight(0xffbe8c, 0x2d2544, 1.55);
scene.add(hemi);
const sunLight = new THREE.DirectionalLight(0xffb062, 2.6);
scene.add(sunLight);
scene.add(sunLight.target);
const rim = new THREE.DirectionalLight(0x8f7bff, 0.55);
scene.add(rim);

/* ------------------------------ facade textures ------------------------ */
const PALETTES = [
  { base: '#3a3350', glassTop: '#3a4a78', glassBot: '#1a2038', lit: 0.30 },
  { base: '#4c3a3a', glassTop: '#4a4a70', glassBot: '#1f1c30', lit: 0.26 },
  { base: '#2f3a4a', glassTop: '#3c5480', glassBot: '#152238', lit: 0.34 },
  { base: '#54443a', glassTop: '#5a5a80', glassBot: '#28203a', lit: 0.24 },
  { base: '#3d3a58', glassTop: '#44508a', glassBot: '#1c1e40', lit: 0.32 },
  { base: '#43404a', glassTop: '#4a5a7a', glassBot: '#202436', lit: 0.28 }
];

function makeFacadeTextures(seed, pal) {
  const rng = rngFrom(seed);
  const W = 256, H = 512, cols = 6, rows = 12;
  const mapC = makeCanvas(W, H), emC = makeCanvas(W, H);
  const g = mapC.getContext('2d'), e = emC.getContext('2d');
  g.fillStyle = pal.base; g.fillRect(0, 0, W, H);
  e.fillStyle = '#000000'; e.fillRect(0, 0, W, H);
  // subtle facade weathering
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + rng() * 0.04})`;
    g.fillRect(rng() * W, rng() * H, 2 + rng() * 20, 1 + rng() * 3);
  }
  const cw = W / cols, ch = H / rows;
  // floor ledges
  for (let r = 0; r < rows; r++) {
    g.fillStyle = 'rgba(0,0,0,0.24)'; g.fillRect(0, r * ch, W, 2.2);
    g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(0, r * ch + 2.2, W, 1.2);
  }
  for (let c = 1; c < cols; c++) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(c * cw - 1, 0, 2, H); }
  const warm = ['#ffd9a0', '#ffc978', '#ffe9c2', '#ffb85c', '#ffe2b0'];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const mx = cw * 0.17, my = ch * 0.2;
      const x = c * cw + mx, y = r * ch + my, ww = cw - mx * 2, hh = ch - my * 2;
      const gr = g.createLinearGradient(x, y, x, y + hh);
      gr.addColorStop(0, pal.glassTop); gr.addColorStop(1, pal.glassBot);
      g.fillStyle = gr; g.fillRect(x, y, ww, hh);
      g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(x + ww / 2 - 0.7, y, 1.4, hh);
      g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 1.4; g.strokeRect(x, y, ww, hh);
      if (rng() < pal.lit) {
        const col = warm[Math.floor(rng() * warm.length)];
        g.globalAlpha = 0.88; g.fillStyle = col; g.fillRect(x + 1, y + 1, ww - 2, hh - 2); g.globalAlpha = 1;
        e.globalAlpha = 0.55 + rng() * 0.45; e.fillStyle = col; e.fillRect(x, y, ww, hh); e.globalAlpha = 1;
        if (rng() < 0.45) {
          e.fillStyle = 'rgba(0,0,0,0.4)';
          for (let yy = y; yy < y + hh; yy += 3) e.fillRect(x, yy, ww, 1.2);
        }
        if (rng() < 0.3) { // silhouette in window
          e.fillStyle = 'rgba(0,0,0,0.5)'; e.fillRect(x + ww * (0.25 + rng() * 0.4), y + hh * 0.42, ww * 0.24, hh * 0.58);
        }
      } else {
        g.fillStyle = 'rgba(130,170,255,0.12)'; g.fillRect(x + 1, y + 1, ww - 2, hh * 0.42);
        if (rng() < 0.18) { e.fillStyle = 'rgba(120,170,255,0.35)'; e.fillRect(x + 2, y + 2, ww - 4, hh * 0.3); }
      }
    }
  }
  const map = new THREE.CanvasTexture(mapC);
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = maxAniso;
  const em = new THREE.CanvasTexture(emC);
  em.wrapS = em.wrapT = THREE.RepeatWrapping; em.colorSpace = THREE.SRGBColorSpace; em.anisotropy = maxAniso;
  return { map, em };
}

const variants = PALETTES.map((pal, i) => {
  const tx = makeFacadeTextures(1000 + i * 77, pal);
  const side = new THREE.MeshLambertMaterial({
    map: tx.map, emissiveMap: tx.em, emissive: 0xffb466, emissiveIntensity: 0.95
  });
  return { side };
});
const roofMat = new THREE.MeshLambertMaterial({ color: 0x4d4759 });
const beaconGeo = new THREE.SphereGeometry(0.85, 6, 4);
const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff4a3a, fog: false });

/* ------------------------------ ground + street lights ----------------- */
function makeGroundTexture() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = '#2a2734'; g.fillRect(0, 0, S, S);         // asphalt
  for (let i = 0; i < 520; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${0.02 + Math.random() * 0.05})`;
    g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 3, 1 + Math.random() * 3);
  }
  const p = S * 0.125;
  // sidewalk
  g.fillStyle = '#544e63'; g.fillRect(p, p, S - 2 * p, S - 2 * p);
  g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 1;
  for (let i = p; i <= S - p + 0.1; i += (S - 2 * p) / 8) {
    g.beginPath(); g.moveTo(i, p); g.lineTo(i, S - p); g.stroke();
    g.beginPath(); g.moveTo(p, i); g.lineTo(S - p, i); g.stroke();
  }
  g.strokeStyle = '#7a728f'; g.lineWidth = 4; g.strokeRect(p, p, S - 2 * p, S - 2 * p);
  // crosswalk + lane dashes near road center (tile boundary)
  g.strokeStyle = 'rgba(255,214,140,0.55)'; g.lineWidth = 2.4; g.setLineDash([13, 15]);
  g.beginPath(); g.moveTo(1, 0); g.lineTo(1, S); g.stroke();
  g.beginPath(); g.moveTo(0, 1); g.lineTo(S, 1); g.stroke();
  g.setLineDash([]);
  // corner crosswalks
  g.fillStyle = 'rgba(255,255,255,0.3)';
  for (let k = 0; k < 5; k++) {
    g.fillRect(1 + k * 6, p * 0.15, 3, p * 0.7);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  t.repeat.set(64, 64);
  return t;
}
const groundTex = makeGroundTexture();
const groundPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(CELL * 64, CELL * 64),
  new THREE.MeshLambertMaterial({ map: groundTex })
);
groundPlane.rotation.x = -Math.PI / 2;
groundPlane.position.y = 0;
scene.add(groundPlane);

// street lights (instanced)
const LIGHT_CAP = 220;
const poleGeo = new THREE.CylinderGeometry(0.16, 0.24, 11, 5); poleGeo.translate(0, 5.5, 0);
const lampGeo = new THREE.SphereGeometry(0.58, 8, 6); lampGeo.translate(0, 11.3, 0);
const poleInst = new THREE.InstancedMesh(poleGeo, new THREE.MeshLambertMaterial({ color: 0x2b2a36 }), LIGHT_CAP);
const lampInst = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ color: 0xffdca6 }), LIGHT_CAP);
poleInst.frustumCulled = false; lampInst.frustumCulled = false;
poleInst.count = 0; lampInst.count = 0;
scene.add(poleInst); scene.add(lampInst);

/* ------------------------------ ring + spark assets -------------------- */
const ringGeo = new THREE.TorusGeometry(5.4, 0.42, 8, 28);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffc44d });
const ringGlowGeo = new THREE.TorusGeometry(5.4, 1.45, 6, 22);
const ringGlowMat = new THREE.MeshBasicMaterial({
  color: 0xff9a3d, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false
});

function makeSparkTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.18, 'rgba(190,240,255,0.95)');
  gr.addColorStop(0.42, 'rgba(120,200,255,0.35)');
  gr.addColorStop(1, 'rgba(80,160,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const spark = new THREE.Sprite(new THREE.SpriteMaterial({
  map: makeSparkTexture(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
}));
spark.visible = false;
scene.add(spark);

/* ------------------------------ web line ------------------------------- */
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const webGeo = new THREE.CylinderGeometry(0.085, 0.085, 1, 5, 1, true); webGeo.translate(0, 0.5, 0);
const webMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.96, fog: false });
const web = new THREE.Mesh(webGeo, webMat); web.frustumCulled = false; web.visible = false; scene.add(web);
const webGlowGeo = new THREE.CylinderGeometry(0.3, 0.3, 1, 5, 1, true); webGlowGeo.translate(0, 0.5, 0);
const webGlowMat = new THREE.MeshBasicMaterial({
  color: 0x9fdcff, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
});
const webGlow = new THREE.Mesh(webGlowGeo, webGlowMat); webGlow.frustumCulled = false; webGlow.visible = false; scene.add(webGlow);

/* ------------------------------ hero avatar ---------------------------- */
function buildHero() {
  const g = new THREE.Group();
  const suit = new THREE.MeshLambertMaterial({ color: 0x2b3247, emissive: 0x0c1020, emissiveIntensity: 1 });
  const suit2 = new THREE.MeshLambertMaterial({ color: 0x414c6e, emissive: 0x0c1020, emissiveIntensity: 1 });
  const accent = new THREE.MeshBasicMaterial({ color: 0x8fe9ff, fog: false });
  const amber = new THREE.MeshBasicMaterial({ color: 0xffb347, fog: false });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.72, 4, 8), suit);
  torso.position.y = 0.28; g.add(torso);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.5), amber); belt.position.y = 0.08; g.add(belt);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.34, 0.06), accent); chest.position.set(0, 0.42, -0.34); g.add(chest);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), suit2); head.position.y = 1.02; g.add(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.14), accent); visor.position.set(0, 1.05, -0.21); g.add(visor);

  const legGeo = new THREE.CapsuleGeometry(0.13, 0.58, 3, 6);
  const legL = new THREE.Mesh(legGeo, suit); legL.position.set(-0.17, -0.66, 0); g.add(legL);
  const legR = new THREE.Mesh(legGeo, suit); legR.position.set(0.17, -0.66, 0); g.add(legR);

  const armGeo = new THREE.CapsuleGeometry(0.1, 0.6, 3, 6); armGeo.translate(0, -0.35, 0);
  const armL = new THREE.Group(); armL.position.set(-0.42, 0.62, 0); armL.add(new THREE.Mesh(armGeo, suit2)); g.add(armL);
  const armR = new THREE.Group(); armR.position.set(0.42, 0.62, 0); armR.add(new THREE.Mesh(armGeo, suit2)); g.add(armR);

  g.scale.setScalar(1.35);
  g.userData = { armL, armR };
  scene.add(g);
  return g;
}
const hero = buildHero();
hero.visible = false;

/* ------------------------------ state ---------------------------------- */
const state = {
  phase: 'title',      // 'title' | 'playing'
  t: 0,
  startZ: 0,
  distance: 0,
  best: 0,
  flash: 0,
  hintT: 0,
  titleZ: 40
};
try { state.best = parseFloat(localStorage.getItem(BEST_KEY)) || 0; } catch (e) { /* ignore */ }

const player = {
  pos: new THREE.Vector3(0, 42, 0),
  vel: new THREE.Vector3(0, 0, -24),
  mode: 'free',        // 'free' | 'swing' | 'zip'
  anchor: new THREE.Vector3(),
  rope: 0,
  zipT: 0,
  zipCooldown: 0,
  combo: 0,
  comboT: 0,
  rollInput: 0,
  fovKick: 0,
  attachCooldown: 0,
  lastAnchor: new THREE.Vector3(),
  lastAnchorT: 0,
  swingCount: 0,
  groundT: 0,
  wallT: 0
};

const keys = { left: false, right: false, up: false, down: false };
let pointerHeld = false;
let spaceHeld = false;
const holdingWanted = () => pointerHeld || spaceHeld;

const camDir = new THREE.Vector3(0, 0, -1);      // smoothed horizontal heading
const cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false };
const genCenter = new THREE.Vector3();

/* ------------------------------ city cells ----------------------------- */
const cells = new Map();
const keyOf = (ix, iz) => ix + ',' + iz;

function makeRing(ix, iz, rng, rec, group) {
  const cx = ix * CELL + (rng() - 0.5) * 10;
  const cz = iz * CELL + (rng() - 0.5) * 10;
  const b = rec.buildings[0];
  const base = b ? b.h + 9 : 20;
  const y = Math.min(140, base + rng() * 32);
  const yaw = (rng() - 0.5) * 0.7;
  const axis = new THREE.Vector3(Math.sin(yaw), (rng() - 0.5) * 0.12, -Math.cos(yaw)).normalize();

  const mesh = new THREE.Group();
  const core = new THREE.Mesh(ringGeo, ringMat);
  const glow = new THREE.Mesh(ringGlowGeo, ringGlowMat);
  mesh.add(core); mesh.add(glow);
  mesh.position.set(cx, y, cz);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
  group.add(mesh);
  return { mesh, baseY: y, axis, phase: rng() * 6.28, passed: false, core, glow };
}

function genBuilding(ix, iz, rng, group, rec) {
  const gap = 9 + rng() * 7;
  const w = CELL - gap - rng() * 3;
  const d = CELL - gap - rng() * 3;
  const cx = ix * CELL + (rng() - 0.5) * 3;
  const cz = iz * CELL + (rng() - 0.5) * 3;
  const r = rng();
  let h;
  if (r < 0.14) h = 118 + rng() * 64;
  else if (r < 0.52) h = 54 + rng() * 54;
  else h = 24 + rng() * 30;

  const v = variants[Math.floor(rng() * variants.length)];
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  const tileW = 18, tileH = 24;
  for (let f = 0; f < 6; f++) {
    let su, sv;
    if (f === 0 || f === 1) { su = d / tileW; sv = h / tileH; }
    else if (f === 4 || f === 5) { su = w / tileW; sv = h / tileH; }
    else { su = w / 8; sv = d / 8; }
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
  }
  uv.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, [v.side, v.side, roofMat, roofMat, v.side, v.side]);
  mesh.position.set(cx, h / 2, cz);
  mesh.userData.own = true;
  group.add(mesh);

  if (rng() < 0.62) {
    const rw = w * (0.24 + rng() * 0.2), rd = d * (0.24 + rng() * 0.2), rh = 2.6 + rng() * 4.5;
    const rg = new THREE.BoxGeometry(rw, rh, rd);
    const rm = new THREE.Mesh(rg, roofMat);
    rm.position.set(cx + (rng() - 0.5) * w * 0.35, h + rh / 2, cz + (rng() - 0.5) * d * 0.35);
    rm.userData.own = true;
    group.add(rm);
  }
  if (h > 95 && rng() < 0.72) {
    const ah = 9 + rng() * 16;
    const ag = new THREE.CylinderGeometry(0.22, 0.42, ah, 5);
    const am = new THREE.Mesh(ag, roofMat);
    am.position.set(cx, h + ah / 2, cz);
    am.userData.own = true;
    group.add(am);
    const bl = new THREE.Mesh(beaconGeo, beaconMat);
    bl.position.set(cx, h + ah + 0.7, cz);
    group.add(bl);
  }

  const pts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    pts.push(new THREE.Vector3(cx + sx * w / 2, h, cz + sz * d / 2));
  }
  pts.push(new THREE.Vector3(cx, h, cz - d / 2));
  pts.push(new THREE.Vector3(cx, h, cz + d / 2));
  pts.push(new THREE.Vector3(cx - w / 2, h, cz));
  pts.push(new THREE.Vector3(cx + w / 2, h, cz));

  rec.buildings.push({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, h, cx, cz, pts });
}

function createCell(ix, iz) {
  const rng = rngFrom(hash2(ix, iz));
  const group = new THREE.Group();
  const rec = { ix, iz, group, buildings: [], rings: [] };
  if (rng() < 0.93) genBuilding(ix, iz, rng, group, rec);
  if (rng() < 0.34) rec.rings.push(makeRing(ix, iz, rng, rec, group));
  scene.add(group);
  cells.set(keyOf(ix, iz), rec);
  return rec;
}

function removeCell(rec) {
  scene.remove(rec.group);
  rec.group.traverse((o) => { if (o.userData && o.userData.own && o.geometry) o.geometry.dispose(); });
}

let lastGenKey = '';
let streetDirty = true;
const tmpMat = new THREE.Matrix4();
let groundSnapX = 1e9, groundSnapZ = 1e9;

function rebuildStreetLights() {
  let n = 0;
  for (const rec of cells.values()) {
    if (n + 1 >= LIGHT_CAP) break;
    // two lamps per block, on opposite corners of the street intersection
    const lx = rec.ix * CELL + CELL / 2, lz = rec.iz * CELL + CELL / 2;
    tmpMat.makeTranslation(lx - 5.5, 0, lz - 5.5);
    poleInst.setMatrixAt(n, tmpMat); lampInst.setMatrixAt(n, tmpMat); n++;
    tmpMat.makeTranslation(lx + 5.5, 0, lz + 5.5);
    poleInst.setMatrixAt(n, tmpMat); lampInst.setMatrixAt(n, tmpMat); n++;
  }
  poleInst.count = n; lampInst.count = n;
  poleInst.instanceMatrix.needsUpdate = true;
  lampInst.instanceMatrix.needsUpdate = true;
}

function updateCells(center) {
  const cix = Math.round(center.x / CELL), ciz = Math.round(center.z / CELL);
  const gk = cix + ',' + ciz;
  if (gk !== lastGenKey) {
    lastGenKey = gk;
    for (let dz = -RADIUS; dz <= RADIUS; dz++) {
      for (let dx = -RADIUS; dx <= RADIUS; dx++) {
        const ix = cix + dx, iz = ciz + dz;
        if (!cells.has(keyOf(ix, iz))) createCell(ix, iz);
      }
    }
    for (const [k, rec] of cells) {
      if (Math.abs(rec.ix - cix) > DESPAWN || Math.abs(rec.iz - ciz) > DESPAWN) {
        removeCell(rec);
        cells.delete(k);
      }
    }
    streetDirty = true;
  }
  if (streetDirty) { streetDirty = false; rebuildStreetLights(); }
  const gx = cix * CELL, gz = ciz * CELL;
  if (gx !== groundSnapX || gz !== groundSnapZ) {
    groundSnapX = gx; groundSnapZ = gz;
    groundPlane.position.x = gx; groundPlane.position.z = gz;
  }
}

/* ------------------------------ target search -------------------------- */
const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpV4 = new THREE.Vector3();
const reticlePt = new THREE.Vector3();
let hasReticlePt = false;
const proj = new THREE.Vector3();

function heading(out) {
  const v = player.vel;
  let hx = v.x, hz = v.z;
  const l = Math.hypot(hx, hz);
  if (l < 2) { hx = camDir.x; hz = camDir.z; }
  else { hx /= l; hz /= l; }
  out.set(hx, 0, hz);
  return out;
}

function findAttachPoint(out) {
  const p = player.pos;
  heading(tmpV1);
  const hx = tmpV1.x, hz = tmpV1.z;
  let bestScore = -1e9, found = false;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  for (const rec of cells.values()) {
    if (Math.abs(rec.ix - pcx) > 3 || Math.abs(rec.iz - pcz) > 3) continue;
    for (const b of rec.buildings) {
      for (const pt of b.pts) {
        const dx = pt.x - p.x, dy = pt.y - p.y, dz = pt.z - p.z;
        const dh = Math.hypot(dx, dz);
        const dist = Math.sqrt(dh * dh + dy * dy);
        if (dist < 9 || dist > 58) continue;
        if (dy < -26) continue;
        if (player.mode === 'swing' && player.anchor.distanceToSquared(pt) < 9) continue;
        if (player.lastAnchorT > 0 && player.lastAnchor.distanceToSquared(pt) < 49) continue;
        const fdot = (dx * hx + dz * hz) / Math.max(dh, 0.01);
        if (fdot < -0.2) continue;
        const lateral = Math.abs(dx * hz - dz * hx); // sideways offset from the flight line
        let score = fdot * 1.7 + clamp(dy, -26, 40) / 42 * 0.55 - Math.abs(dist - 30) / 44 - lateral * 0.012;
        score += Math.min(dx * hx + dz * hz, 48) / 78;
        if (score > bestScore) { bestScore = score; out.copy(pt); found = true; }
      }
    }
  }
  return found;
}

function findZipTarget(out) {
  const p = player.pos;
  heading(tmpV1);
  const hx = tmpV1.x, hz = tmpV1.z;
  let bestScore = -1e9, found = false;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  for (const rec of cells.values()) {
    if (Math.abs(rec.ix - pcx) > 4 || Math.abs(rec.iz - pcz) > 4) continue;
    for (const b of rec.buildings) {
      const ty = clamp(p.y + 4, 10, Math.max(12, b.h - 1));
      const tx = clamp(p.x + hx * 30, b.x0, b.x1);
      const tz = clamp(p.z + hz * 30, b.z0, b.z1);
      const dx = tx - p.x, dy = ty - p.y, dz = tz - p.z;
      const dh = Math.hypot(dx, dz);
      const dist = Math.sqrt(dh * dh + dy * dy);
      if (dist < 20 || dist > 125) continue;
      const fdot = (dx * hx + dz * hz) / Math.max(dh, 0.01);
      if (fdot < 0.6) continue;
      let score = fdot * 2 - Math.abs(dy) / 45 - Math.abs(dist - 58) / 55;
      if (score > bestScore) { bestScore = score; out.set(tx, ty + 1.5, tz); found = true; }
    }
  }
  return found;
}

/* ------------------------------ audio ---------------------------------- */
const SFX = {
  ctx: null, master: null, windGain: null, windFilter: null, muted: false, noise: null,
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
    } catch (e) { this.ctx = null; }
  },
  resume() { if (this.ctx && this.ctx.state === 'suspended') { this.ctx.resume().catch(() => {}); } },
  setMute(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.04);
  },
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
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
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
  thwip() { this._noise(0.17, 2600, 650, 2.4, 0.5); this._tone(1300, 420, 0.13, 0.13, 'triangle'); },
  zip() { this._noise(0.34, 340, 3200, 1.5, 0.42); this._tone(200, 720, 0.3, 0.12, 'sawtooth'); },
  whoosh(k = 1) { this._noise(0.32, 480, 2600, 0.8, 0.3 * k, 'lowpass'); this._tone(300, 640, 0.24, 0.07 * k, 'sine'); },
  thud() { this._tone(120, 45, 0.2, 0.42, 'sine'); this._noise(0.12, 500, 120, 0.7, 0.25, 'lowpass'); },
  chime(combo) {
    const base = 640 * Math.pow(1.055, Math.min(combo, 10));
    this._tone(base, base, 0.28, 0.17, 'sine');
    this._tone(base * 1.5, base * 1.5, 0.34, 0.14, 'sine', 0.055);
    this._tone(base * 2, base * 2, 0.4, 0.1, 'triangle', 0.11);
    this._noise(0.26, 5200, 2600, 1, 0.12, 'highpass');
  },
  ui() { this._tone(520, 800, 0.13, 0.13, 'triangle'); },
  updateWind(speed) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const k = clamp((speed - 6) / 70, 0, 1);
    this.windGain.gain.setTargetAtTime(k * 0.3, t, 0.12);
    this.windFilter.frequency.setTargetAtTime(260 + k * 1100, t, 0.15);
  }
};

/* ------------------------------ DOM refs ------------------------------- */
const el = {
  title: $('title-screen'), btnPlay: $('btn-play'),
  hud: $('hud'), dist: $('dist'), best: $('best'),
  combo: $('combo'), comboX: $('combo-x'), comboFill: $('combo-fill'),
  speedNum: $('speed-num'), speedFill: $('speed-fill'),
  btnMute: $('btn-mute'), btnReset: $('btn-reset'), btnZip: $('btn-zip'),
  reticle: $('reticle'), flash: $('flash'), hint: $('hint')
};

/* ------------------------------ gameplay actions ----------------------- */
function probeAttach() {
  if (!findAttachPoint(reticlePt)) return false;
  return true;
}

function tryAttach() {
  if (state.phase !== 'playing') return false;
  if (player.mode === 'swing' || player.mode === 'zip') return true;
  if (!findAttachPoint(tmpV4)) return false;
  player.anchor.copy(tmpV4);
  const dist = player.pos.distanceTo(player.anchor);
  player.rope = clamp(dist, 9, 56);
  player.mode = 'swing';
  player.swingCount++;
  player.fovKick = Math.max(player.fovKick, 4);
  // snappy initial impulse; hop off the ground when launching a swing from street level
  const v = player.vel;
  if (player.pos.y < 2.2) v.y = Math.max(v.y, 10);
  else v.y += 3.2;
  const sp = v.length();
  if (sp < 22) {
    heading(tmpV2);
    v.addScaledVector(tmpV2, 22 - sp);
  }
  SFX.thwip();
  state.flash = Math.max(state.flash, 0.12);
  sparkFlash = 1;
  return true;
}

function releaseSwing() {
  if (player.mode !== 'swing') return;
  const v = player.vel;
  const speed = v.length();
  const rising = v.y > 0;
  const q = clamp(v.y / Math.max(speed, 1), 0, 1);
  const boost = rising ? 1 : 0.25;
  heading(tmpV2);
  v.addScaledVector(tmpV2, 4.5 * boost + 1.5);
  v.y += 6.2 * boost * (0.55 + 0.45 * q);
  if (v.length() < 24) v.addScaledVector(tmpV2, 24 - v.length());
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.mode = 'free';
  player.fovKick = Math.max(player.fovKick, 15 * boost + 4);
  player.rollInput = 0;
  SFX.whoosh(0.6 + 0.4 * boost);
  state.flash = Math.max(state.flash, 0.10 * boost);
}

function doZip() {
  if (state.phase !== 'playing') return;
  if (player.zipCooldown > 0 || player.mode === 'zip') return;
  if (!findZipTarget(tmpV4)) return;
  player.anchor.copy(tmpV4);
  player.mode = 'zip';
  player.zipT = 0.5;
  player.zipCooldown = 1.3;
  SFX.zip();
  sparkFlash = 1;
  state.flash = Math.max(state.flash, 0.16);
}

function endZip() {
  const v = player.vel;
  heading(tmpV2);
  const sp = Math.max(v.length(), 46);
  v.copy(tmpV2.multiplyScalar(Math.min(sp, MAX_SPEED))).add(tmpV3.set(0, 13.5, 0));
  player.mode = 'free';
  player.fovKick = Math.max(player.fovKick, 12);
  SFX.whoosh(1);
}

function passRing(ring) {
  ring.passed = true;
  ring.mesh.visible = false;
  const v = player.vel;
  heading(tmpV2);
  const sp = v.length();
  const ns = Math.min(MAX_SPEED, sp * 1.22 + 7);
  v.x = tmpV2.x * ns;
  v.z = tmpV2.z * ns;
  v.y = Math.max(v.y * 0.75, 0) + 5.5;
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.combo++;
  player.comboT = COMBO_TIME;
  player.fovKick = Math.max(player.fovKick, 10);
  state.flash = 0.34;
  SFX.chime(player.combo);
  if (el.combo) {
    el.combo.classList.remove('pop');
    void el.combo.offsetWidth;
    el.combo.classList.add('pop');
  }
}

/* ------------------------------ physics -------------------------------- */
function applyCollisions(dt) {
  const p = player.pos, v = player.vel;
  const R = 0.75;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  player.groundT -= dt;
  player.wallT -= dt;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const rec = cells.get(keyOf(pcx + dx, pcz + dz));
      if (!rec) continue;
      for (const b of rec.buildings) {
        if (p.x <= b.x0 - R || p.x >= b.x1 + R || p.z <= b.z0 - R || p.z >= b.z1 + R) continue;
        if (p.y >= b.h + R) continue;
        // landing on roof
        if (p.y > b.h - 0.9) {
          p.y = b.h + R;
          if (v.y < 0) v.y = 0;
          continue;
        }
        // horizontal push-out on the nearest face
        const penX1 = p.x - (b.x0 - R);
        const penX2 = (b.x1 + R) - p.x;
        const penZ1 = p.z - (b.z0 - R);
        const penZ2 = (b.z1 + R) - p.z;
        const m = Math.min(penX1, penX2, penZ1, penZ2);
        let nx = 0, nz = 0;
        if (m === penX1) { p.x = b.x0 - R; nx = -1; }
        else if (m === penX2) { p.x = b.x1 + R; nx = 1; }
        else if (m === penZ1) { p.z = b.z0 - R; nz = -1; }
        else { p.z = b.z1 + R; nz = 1; }
        const vn = v.x * nx + v.z * nz; // negative = moving into the wall
        if (vn < 0) { v.x -= nx * vn; v.z -= nz * vn; } // slide along the wall instead of stopping dead
        player.wallHits = (player.wallHits || 0) + 1;
        if (-vn > 4.5) {
          const sp = v.length();
          if (sp > 20 && player.wallT <= 0) { player.wallT = 0.35; SFX.thud(); state.flash = Math.max(state.flash, 0.08); }
          if (player.mode === 'swing') {
            // wall kick: let go of the web, push off and keep the run flowing
            player.mode = 'free';
            player.attachCooldown = 0.32;
            player.lastAnchor.copy(player.anchor);
            player.lastAnchorT = 1.1;
            player.rollInput = 0;
            v.x += nx * 7; v.z += nz * 7;
            v.y = Math.max(v.y, 7.5);
            if (Math.hypot(v.x, v.z) < 21) {
              heading(tmpV2);
              v.x = tmpV2.x * 21 + nx * 4; v.z = tmpV2.z * 21 + nz * 4;
            }
            player.fovKick = Math.max(player.fovKick, 6);
            SFX.whoosh(0.7);
          } else if (player.mode === 'zip') {
            endZip();
          }
        }
        v.multiplyScalar(0.97);
      }
    }
  }

  // ground
  if (p.y < 1.0) {
    p.y = 1.0;
    if (v.y < -15) {
      if (player.groundT <= 0) { player.groundT = 0.3; SFX.thud(); state.flash = Math.max(state.flash, 0.1); }
      v.y = -v.y * 0.4;
      if (v.y < 5) v.y = 5;
    } else if (v.y < 0) v.y = 0;
    const grounded = v.y <= 0.5;
    if (grounded) {
      const fr = Math.exp(-dt * (player.mode === 'swing' ? 0.6 : 1.7));
      v.x *= fr; v.z *= fr;
    }
  }
}

function simulate(dt) {
  const p = player.pos, v = player.vel;
  player.attachCooldown -= dt;
  player.zipCooldown = Math.max(0, player.zipCooldown - dt);
  if (player.lastAnchorT > 0) player.lastAnchorT -= dt;
  if (player.comboT > 0) {
    player.comboT -= dt;
    if (player.comboT <= 0) { player.combo = 0; player.comboT = 0; }
  }

  // hold-to-swing retry when no anchor existed at press time
  if (holdingWanted() && player.mode === 'free' && player.attachCooldown <= 0) {
    player.attachCooldown = 0.1;
    tryAttach();
  }

  let steer = 0, pump = 0;
  if (keys.left) steer -= 1;
  if (keys.right) steer += 1;
  if (keys.up) pump += 1;
  if (keys.down) pump -= 1;
  player.steer = steer;

  if (player.mode === 'swing') {
    if (pump !== 0) {
      player.rope = clamp(player.rope - pump * (pump > 0 ? 10 : 15) * dt, 8, 80);
    }
    v.y -= GRAV * dt;
    v.multiplyScalar(1 - 0.05 * dt);
    // rope tension constraint follows after integration
    if (pump > 0) {
      const n = tmpV1.subVectors(p, player.anchor);
      const nl = n.length();
      if (nl > 0.001) {
        n.multiplyScalar(1 / nl);
        const radial = v.dot(n);
        tmpV2.copy(v).addScaledVector(n, -radial); // tangential
        const tl = tmpV2.length();
        if (tl > 1) v.addScaledVector(tmpV2.multiplyScalar(1 / tl), 17 * dt);
      }
    }
    if (steer !== 0) {
      tmpV2.set(-v.z, 0, v.x);
      if (tmpV2.lengthSq() > 0.01) {
        tmpV2.normalize();
        v.addScaledVector(tmpV2, steer * 27 * dt);
      }
      player.rollInput = damp(player.rollInput, steer, 8, dt);
    } else {
      player.rollInput = damp(player.rollInput, 0, 6, dt);
    }
    if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
    p.addScaledVector(v, dt);
    // inextensible rope with a one-way ratchet: the line never goes slack on its own
    tmpV1.subVectors(p, player.anchor);
    const len = tmpV1.length();
    if (len > player.rope) {
      tmpV1.multiplyScalar(1 / len);
      p.copy(player.anchor).addScaledVector(tmpV1, player.rope);
      const radial = v.dot(tmpV1);
      if (radial > 0) v.addScaledVector(tmpV1, -radial);
    } else if (pump >= 0) {
      // reel in the slack so the rope stays taut through the swing
      player.rope = Math.max(7, len);
    }
  } else if (player.mode === 'zip') {
    player.zipT -= dt;
    tmpV1.subVectors(player.anchor, p);
    const dist = tmpV1.length();
    if (dist > 0.001) tmpV1.multiplyScalar(1 / dist);
    const spd = Math.max(v.length(), 66);
    tmpV2.copy(tmpV1).multiplyScalar(spd);
    const k = 1 - Math.exp(-dt * 15);
    v.lerp(tmpV2, k);
    p.addScaledVector(v, dt);
    if (dist < 8 || player.zipT <= 0) endZip();
  } else {
    v.y -= GRAV * 0.82 * dt;
    v.multiplyScalar(1 - 0.015 * dt);
    if (steer !== 0) {
      tmpV2.set(-v.z, 0, v.x);
      if (tmpV2.lengthSq() > 0.01) {
        tmpV2.normalize();
        v.addScaledVector(tmpV2, steer * 15 * dt);
      }
      player.rollInput = damp(player.rollInput, steer, 6, dt);
    } else {
      player.rollInput = damp(player.rollInput, 0, 5, dt);
    }
    if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
    p.addScaledVector(v, dt);
  }

  applyCollisions(dt);

  // boost rings
  if (state.phase === 'playing') {
    const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const rec = cells.get(keyOf(pcx + dx, pcz + dz));
        if (!rec || !rec.rings.length) continue;
        for (const ring of rec.rings) {
          if (ring.passed) continue;
          if (ring.mesh.position.distanceToSquared(p) < 5.2 * 5.2) passRing(ring);
        }
      }
    }
  }
}

function stepPhysics(dt) {
  const n = Math.min(4, Math.max(1, Math.ceil(dt / 0.022)));
  const h = dt / n;
  for (let i = 0; i < n; i++) simulate(h);
}

/* ------------------------------ camera -------------------------------- */
let fovNow = 65;
let rollNow = 0;

const tmpQ = new THREE.Quaternion();

function updatePlayCamera(dt) {
  const p = player.pos, v = player.vel;
  const sp = v.length();
  const hv = Math.hypot(v.x, v.z);
  let fx = camDir.x, fz = camDir.z;
  if (hv > 2.5) { fx = v.x / hv; fz = v.z / hv; }
  const k = 1 - Math.exp(-dt * 4.2);
  camDir.x = lerp(camDir.x, fx, k);
  camDir.z = lerp(camDir.z, fz, k);
  const cl = Math.hypot(camDir.x, camDir.z) || 1;
  camDir.x /= cl; camDir.z /= cl;

  const pull = 13.5 + clamp((sp - 18) / 70, 0, 1) * 5;
  const upOff = 4.4 - clamp(v.y * 0.02, -1.5, 2.2);
  tmpV1.set(p.x - camDir.x * pull, p.y + upOff, p.z - camDir.z * pull);
  if (!cam.init) { cam.pos.copy(tmpV1); cam.look.copy(p); cam.init = true; }
  const kc = 1 - Math.exp(-dt * 6.5);
  cam.pos.lerp(tmpV1, kc);
  cam.pos.y = Math.max(cam.pos.y, 2.2);

  tmpV2.set(p.x + camDir.x * 9, p.y + 1.4 + clamp(v.y * 0.06, -3, 3.5), p.z + camDir.z * 9);
  cam.look.lerp(tmpV2, 1 - Math.exp(-dt * 9));
  camera.position.copy(cam.pos);
  camera.lookAt(cam.look);

  // banking / roll
  const rightX = -camDir.z, rightZ = camDir.x;
  const latSpeed = v.x * rightX + v.z * rightZ;
  const rollTarget = clamp(-latSpeed / 85, -0.3, 0.3) - player.rollInput * 0.16;
  rollNow = damp(rollNow, rollTarget, 5, dt);
  camera.rotateZ(rollNow);

  // dynamic FOV
  player.fovKick = damp(player.fovKick, 0, 4.5, dt);
  const fovTarget = 65 + clamp((sp - 16) / 58, 0, 1) * 27 + player.fovKick;
  fovNow = damp(fovNow, fovTarget, 5, dt);
  if (Math.abs(camera.fov - fovNow) > 0.01) {
    camera.fov = fovNow;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}

function updateTitleCamera(dt) {
  const t = state.t;
  state.titleZ -= dt * 5.2;
  const cx = Math.sin(t * 0.21) * 15;
  const cy = 86 + Math.sin(t * 0.17) * 6;
  camera.position.set(cx, cy, state.titleZ);
  camera.lookAt(cx * 0.3, 64 + Math.sin(t * 0.11) * 4, state.titleZ - 95);
  camera.rotateZ(Math.sin(t * 0.12) * 0.035);
  if (camera.fov !== 62) { camera.fov = 62; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
  genCenter.set(cx, 0, state.titleZ - 50);
}

/* ------------------------------ visuals updates ------------------------ */
let sparkFlash = 0;
const handV = new THREE.Vector3();
const camRight = new THREE.Vector3();
const camUp = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

function updateWeb() {
  const on = state.phase === 'playing' && (player.mode === 'swing' || player.mode === 'zip');
  web.visible = on; webGlow.visible = on; spark.visible = on;
  if (!on) return;
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camUp.setFromMatrixColumn(camera.matrixWorld, 1);
  handV.copy(player.pos).addScaledVector(camRight, 0.8).addScaledVector(camUp, 0.55).addScaledVector(camDir, -0.2);
  tmpDir.subVectors(player.anchor, handV);
  const len = tmpDir.length() || 1;
  tmpDir.divideScalar(len);
  tmpQ.setFromUnitVectors(UP, tmpDir);
  web.position.copy(handV); web.quaternion.copy(tmpQ); web.scale.set(1, len, 1);
  webGlow.position.copy(handV); webGlow.quaternion.copy(tmpQ); webGlow.scale.set(1, len, 1);
  spark.position.copy(player.anchor).addScaledVector(tmpDir, -0.45);
  const s = 2.0 + Math.sin(state.t * 18) * 0.45 + sparkFlash * 3.4;
  spark.scale.set(s, s, 1);
  spark.material.rotation += 0.04;
  sparkFlash = Math.max(0, sparkFlash - 0.07);
}

const tmpEuler = new THREE.Euler();
const armTargetQ = new THREE.Quaternion();
const defaultArmQ = new THREE.Quaternion();

function updateHero(dt) {
  const v = player.vel;
  const sp = v.length();
  hero.position.copy(player.pos);
  const hv = Math.hypot(v.x, v.z);
  if (hv > 1.5) {
    const yaw = Math.atan2(-v.x, -v.z);
    hero.rotation.y = lerpAngle(hero.rotation.y, yaw, 1 - Math.exp(-dt * 10));
  } else if (sp < 1) {
    hero.rotation.y = lerpAngle(hero.rotation.y, Math.atan2(-camDir.x, -camDir.z), 1 - Math.exp(-dt * 5));
  }
  const tilt = -clamp(sp * 0.0032, 0, 0.38) + (player.mode === 'zip' ? -0.22 : 0);
  hero.rotation.x = damp(hero.rotation.x, tilt, 8, dt);
  hero.rotation.z = damp(hero.rotation.z, -player.rollInput * 0.32, 7, dt);

  // right arm reaches toward the web anchor
  const arms = hero.userData;
  const webOn = state.phase === 'playing' && (player.mode === 'swing' || player.mode === 'zip');
  if (webOn) {
    hero.updateMatrixWorld(true);
    tmpV1.copy(player.anchor);
    hero.worldToLocal(tmpV1);
    tmpV1.x -= 0.42; tmpV1.y -= 0.62; tmpV1.z -= 0;
    tmpV1.normalize();
    armTargetQ.setFromUnitVectors(DOWN, tmpV1);
    arms.armR.quaternion.slerp(armTargetQ, 1 - Math.exp(-dt * 16));
    armTargetQ.setFromEuler(tmpEuler.set(0.5, 0, 0.55));
    arms.armL.quaternion.slerp(armTargetQ, 1 - Math.exp(-dt * 8));
  } else {
    arms.armR.quaternion.slerp(defaultArmQ, 1 - Math.exp(-dt * 8));
    arms.armL.quaternion.slerp(defaultArmQ, 1 - Math.exp(-dt * 8));
  }
}

function updateWorld(dt) {
  sky.position.copy(camera.position);
  sunSprite.position.copy(camera.position).addScaledVector(sunDir, 1150);
  const focus = state.phase === 'playing' ? player.pos : genCenter;
  sunLight.position.set(focus.x + sunDir.x * 160, focus.y + sunDir.y * 160, focus.z + sunDir.z * 160);
  sunLight.target.position.copy(focus);
  rim.position.set(focus.x - sunDir.x * 120, focus.y + 60, focus.z - sunDir.z * 120);
  rim.target.position.copy(focus);

  // ring bob / pulse
  const t = state.t;
  const pcx = Math.round(focus.x / CELL), pcz = Math.round(focus.z / CELL);
  for (const rec of cells.values()) {
    if (!rec.rings.length) continue;
    if (Math.abs(rec.ix - pcx) > 3 || Math.abs(rec.iz - pcz) > 3) continue;
    for (const ring of rec.rings) {
      if (ring.passed) continue;
      ring.mesh.position.y = ring.baseY + Math.sin(t * 1.5 + ring.phase) * 1.3;
      const s = 1 + Math.sin(t * 3.1 + ring.phase) * 0.05;
      ring.mesh.scale.set(s, s, s);
    }
  }
}

/* ------------------------------ speed lines fx ------------------------- */
const fx = { ctx: fxCanvas.getContext('2d'), w: 0, h: 0, dpr: 1, seeds: [] };
for (let i = 0; i < 54; i++) {
  fx.seeds.push({ a: Math.random() * Math.PI * 2, p: Math.random(), sp: 0.5 + Math.random() * 0.8, len: 0.06 + Math.random() * 0.14, w: 1 + Math.random() * 1.6 });
}
function drawSpeedLines(speed) {
  const c = fx.ctx;
  if (!c) return;
  c.setTransform(fx.dpr, 0, 0, fx.dpr, 0, 0);
  c.clearRect(0, 0, fx.w, fx.h);
  const inten = clamp((speed - 14) / 38, 0, 1);
  if (inten <= 0.01) return;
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
    c.strokeStyle = `rgba(255,245,225,${(0.05 + 0.3 * inten) * fade})`;
    c.lineWidth = s.w * (0.6 + inten);
    c.beginPath();
    c.moveTo(cx + ca * r0, cy + sa * r0);
    c.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len));
    c.stroke();
  }
}

/* ------------------------------ HUD ------------------------------------ */
const last = { d: -1, b: -1, kmh: -1, combo: -1 };
let hintShown = false;

function updateHUD(dt) {
  const d = Math.round(state.distance);
  if (d !== last.d) { el.dist.textContent = d.toLocaleString('ko-KR') + ' m'; last.d = d; }
  const b = Math.round(state.best);
  if (b !== last.b) { el.best.textContent = b.toLocaleString('ko-KR') + ' m'; last.b = b; }
  const kmh = Math.round(player.vel.length() * 3.6);
  if (kmh !== last.kmh) {
    el.speedNum.textContent = kmh;
    el.speedFill.style.width = clamp(kmh / (MAX_SPEED * 3.6) * 100, 0, 100).toFixed(1) + '%';
    last.kmh = kmh;
  }
  const combo = player.combo;
  if (combo !== last.combo) {
    if (combo > 0) {
      el.combo.classList.remove('hidden');
      el.comboX.textContent = 'x' + combo;
    } else {
      el.combo.classList.add('hidden');
    }
    last.combo = combo;
  }
  if (combo > 0) {
    el.comboFill.style.width = clamp(player.comboT / COMBO_TIME * 100, 0, 100).toFixed(1) + '%';
  }
  // zip cooldown
  el.btnZip.classList.toggle('cool', player.zipCooldown > 0.05);

  // hint auto fade
  if (state.phase === 'playing') {
    state.hintT += dt;
    if (!hintShown) { hintShown = true; el.hint.classList.add('show'); }
    if (state.hintT > 6.5 && el.hint.classList.contains('show')) el.hint.classList.remove('show');
  }
}

function showReticle() {
  if (state.phase !== 'playing') { el.reticle.classList.add('hidden'); return; }
  if (!findAttachPoint(reticlePt)) { el.reticle.classList.add('hidden'); hasReticlePt = false; return; }
  hasReticlePt = true;
  proj.copy(reticlePt).project(camera);
  if (proj.z < 1 && proj.x > -1.02 && proj.x < 1.02 && proj.y > -1.02 && proj.y < 1.02) {
    el.reticle.style.left = ((proj.x * 0.5 + 0.5) * 100).toFixed(2) + '%';
    el.reticle.style.top = ((-proj.y * 0.5 + 0.5) * 100).toFixed(2) + '%';
    el.reticle.classList.remove('hidden');
    el.reticle.classList.toggle('swing', player.mode === 'swing');
  } else {
    el.reticle.classList.add('hidden');
  }
}

/* ------------------------------ flow ----------------------------------- */
function resetRun() {
  const ref = player.pos;
  const ix = Math.round(ref.x / CELL), iz = Math.round(ref.z / CELL);
  const sx = ix * CELL + CELL / 2, sz = iz * CELL + CELL / 2;
  player.pos.set(sx, 40, sz);
  player.vel.set(0, 0, -24);
  player.mode = 'free';
  player.rope = 0;
  player.zipT = 0;
  player.zipCooldown = 0;
  player.combo = 0;
  player.comboT = 0;
  player.rollInput = 0;
  player.fovKick = 0;
  player.attachCooldown = 0;
  player.lastAnchorT = 0;
  player.swingCount = 0;
  player.wallHits = 0;
  state.startZ = sz;
  state.distance = 0;
  camDir.set(0, 0, -1);
  cam.init = false;
  last.d = -1; last.kmh = -1; last.combo = -1;
  pointerHeld = false; spaceHeld = false;
  lastGenKey = '';
  updateCells(tmpV1.set(sx, 0, sz - 24));
}

function startGame() {
  if (state.phase === 'playing') return;
  state.phase = 'playing';
  el.title.classList.add('hidden');
  el.hud.classList.remove('hidden');
  SFX.init(); SFX.resume(); SFX.ui();
  // start from the street intersection nearest the title camera's focus
  player.pos.set(0, 40, state.titleZ - 40);
  resetRun();
  hero.visible = true;
  state.hintT = 0; hintShown = false;
  const coarse = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || window.innerWidth < 820;
  el.btnZip.classList.toggle('hidden', !coarse);
  fovNow = 65; rollNow = 0;
}

let bestSaveT = 0;
function persistBest() {
  try { localStorage.setItem(BEST_KEY, String(Math.round(state.best))); } catch (e) { /* ignore */ }
}

/* ------------------------------ input ---------------------------------- */
function pressSwing() {
  if (state.phase !== 'playing') return;
  if (player.mode === 'swing') return;
  if (player.mode === 'zip') return;
  player.attachCooldown = 0;
  tryAttach();
}

function onReleaseAll() {
  if (player.mode === 'swing') releaseSwing();
}

canvas.addEventListener('pointerdown', (e) => {
  if (state.phase !== 'playing') return;
  SFX.init(); SFX.resume();
  if (e.pointerType === 'mouse' && e.button === 2) { doZip(); return; }
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  pointerHeld = true;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (err) { /* ignore */ }
  pressSwing();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'mouse' && e.button === 2) return;
  pointerHeld = false;
  if (!holdingWanted()) onReleaseAll();
});
window.addEventListener('pointercancel', () => {
  pointerHeld = false;
  if (!holdingWanted()) onReleaseAll();
});
window.addEventListener('blur', () => {
  pointerHeld = false; spaceHeld = false;
  keys.left = keys.right = keys.up = keys.down = false;
  if (state.phase === 'playing') onReleaseAll();
});

window.addEventListener('keydown', (e) => {
  if (state.phase !== 'playing') {
    if (e.code === 'Enter' || e.code === 'Space') { if (state.phase === 'title') { e.preventDefault(); startGame(); } }
    return;
  }
  switch (e.code) {
    case 'Space':
      e.preventDefault();
      if (e.repeat) break;
      SFX.init(); SFX.resume();
      spaceHeld = true;
      pressSwing();
      break;
    case 'ShiftLeft': case 'ShiftRight':
      e.preventDefault();
      if (!e.repeat) doZip();
      break;
    case 'KeyW': case 'ArrowUp': e.preventDefault(); keys.up = true; break;
    case 'KeyS': case 'ArrowDown': e.preventDefault(); keys.down = true; break;
    case 'KeyA': case 'ArrowLeft': e.preventDefault(); keys.left = true; break;
    case 'KeyD': case 'ArrowRight': e.preventDefault(); keys.right = true; break;
    case 'KeyR': if (!e.repeat) resetRun(); break;
    case 'KeyM': if (!e.repeat) toggleMute(); break;
  }
});
window.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'Space':
      spaceHeld = false;
      if (!holdingWanted()) onReleaseAll();
      break;
    case 'KeyW': case 'ArrowUp': keys.up = false; break;
    case 'KeyS': case 'ArrowDown': keys.down = false; break;
    case 'KeyA': case 'ArrowLeft': keys.left = false; break;
    case 'KeyD': case 'ArrowRight': keys.right = false; break;
  }
});

function toggleMute() {
  SFX.init();
  SFX.setMute(!SFX.muted);
  el.btnMute.textContent = SFX.muted ? '🔇' : '🔊';
}
el.btnMute.addEventListener('click', () => { toggleMute(); });
el.btnReset.addEventListener('click', () => { if (state.phase === 'playing') resetRun(); });
el.btnZip.addEventListener('pointerdown', (e) => {
  e.preventDefault(); e.stopPropagation();
  SFX.init(); SFX.resume();
  doZip();
});
el.btnPlay.addEventListener('click', () => { startGame(); });

window.addEventListener('resize', resize);
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  fx.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  fx.w = w; fx.h = h;
  fxCanvas.width = Math.round(w * fx.dpr);
  fxCanvas.height = Math.round(h * fx.dpr);
}
resize();

/* ------------------------------ main loop ------------------------------ */
let prevNow = performance.now();
let frameNo = 0;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - prevNow) / 1000;
  prevNow = now;
  if (!(dt > 0)) dt = 0.016;
  dt = Math.min(dt, 0.05);
  state.t += dt;
  frameNo++;

  if (state.phase === 'title') {
    updateTitleCamera(dt);
  } else {
    stepPhysics(dt);
    const distNow = Math.max(0, state.startZ - player.pos.z);
    if (distNow > state.distance) state.distance = distNow;
    if (state.distance > state.best) {
      state.best = state.distance;
      bestSaveT += dt;
      if (bestSaveT > 0.7) { bestSaveT = 0; persistBest(); }
    }
    updatePlayCamera(dt);
    genCenter.copy(player.pos).addScaledVector(camDir, 24);
    genCenter.y = 0;
  }

  updateCells(genCenter);
  updateWorld(dt);

  if (state.phase === 'playing') {
    updateHero(dt);
    updateWeb();
    if (frameNo % 2 === 0) showReticle();
    updateHUD(dt);
    SFX.updateWind(player.vel.length());
    drawSpeedLines(player.vel.length());
  } else {
    updateWeb();
    drawSpeedLines(0);
  }

  // flash overlay
  if (state.flash > 0.005) {
    state.flash = Math.max(0, state.flash - dt * 1.9);
    el.flash.style.opacity = state.flash.toFixed(3);
  } else if (el.flash.style.opacity !== '0') {
    el.flash.style.opacity = '0';
  }

  renderer.render(scene, camera);
}

/* ------------------------------ boot ----------------------------------- */
el.best.textContent = Math.round(state.best).toLocaleString('ko-KR') + ' m';
updateTitleCamera(0);
updateCells(genCenter);
requestAnimationFrame(frame);
window.__WEB_SWINGER__ = {
  state, player, cells,
  start: startGame, reset: resetRun, zip: doZip,
  get speed() { return player.vel.length(); }
};
})();
