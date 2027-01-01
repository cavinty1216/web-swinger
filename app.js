/* =========================================================================
   WEB SWINGER 2.0 — Healing Skyline Swing (Three.js + Web Audio)
   Original third-person city-swinging sandbox · Day / Golden Hour / Night
   Free-flow healing mode + optional 90s Score Attack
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
const GRAV = 35;          // m/s^2 (slightly gentler for flow)
const MAX_SPEED = 94;
const COMBO_TIME = 4.6;
const BEST_DIST_KEY = 'webswinger_best_v1';
const BEST_SCORE_KEY = 'webswinger_bestscore_v2';
const BEST_ATTACK_KEY = 'webswinger_bestattack_v2';
const ATTACK_DUR = 90;
const TOD_ORDER = ['day', 'sunset', 'night'];

const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const lerpAngle = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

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
// raw linear-ish RGB colour for custom shaders
const rawCol = (r, g, b) => new THREE.Color(r, g, b);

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
  uniforms: {
    uTop: { value: rawCol(0.06, 0.06, 0.24) },
    uMid: { value: rawCol(0.48, 0.22, 0.42) },
    uHor: { value: rawCol(1.0, 0.60, 0.33) },
    uLow: { value: rawCol(0.24, 0.12, 0.20) },
    uSunDir: { value: new THREE.Vector3(-0.36, 0.135, -1).normalize() },
    uSunCol: { value: rawCol(1.0, 0.55, 0.26) },
    uSunGlow: { value: 1.0 },
    uCloud: { value: 0.0 },
    uStar: { value: 0.0 },
    uTime: { value: 0 }
  },
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    varying vec3 vDir;
    uniform vec3 uTop, uMid, uHor, uLow, uSunDir, uSunCol;
    uniform float uCloud, uStar, uTime, uSunGlow;
    float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vnoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float s = 0.0, a = 0.55;
      for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.07 + vec2(11.3, 7.1); a *= 0.5; }
      return s;
    }
    void main() {
      vec3 d = normalize(vDir);
      float h = d.y;
      vec3 col = mix(uHor, uMid, smoothstep(0.015, 0.24, h));
      col = mix(col, uTop, smoothstep(0.18, 0.78, h));
      col = mix(uLow, col, smoothstep(-0.12, 0.01, h));
      float sd = max(dot(d, normalize(uSunDir)), 0.0);
      col += uSunCol * (pow(sd, 340.0) * 1.3 + pow(sd, 22.0) * 0.2) * uSunGlow;
      if (uCloud > 0.001 && h > -0.02) {
        float hh = max(h, 0.0) + 0.22;
        vec2 uv = d.xz / hh * 0.9 + vec2(uTime * 0.004, 0.0);
        float n = fbm(uv * 1.1);
        float band = smoothstep(-0.01, 0.16, h) * (1.0 - smoothstep(0.48, 0.9, h));
        float c = smoothstep(0.40, 0.72, n) * band * uCloud;
        vec3 cc = mix(vec3(0.86, 0.92, 1.0), vec3(1.0, 1.0, 1.0), smoothstep(0.5, 0.85, n));
        col = mix(col, cc, clamp(c * 0.9, 0.0, 1.0));
      }
      if (uStar > 0.001 && h > 0.03) {
        vec3 g = floor(d * 240.0);
        float rnd = fract(sin(dot(g, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float tw = 0.65 + 0.35 * sin(uTime * 2.6 + rnd * 80.0);
        col += vec3(0.82, 0.88, 1.0) * step(0.9962, rnd) * tw * uStar * smoothstep(0.03, 0.22, h);
      }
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
scene.add(rim.target);
rim.target.position.set(0, 0, 0);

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
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + rng() * 0.04})`;
    g.fillRect(rng() * W, rng() * H, 2 + rng() * 20, 1 + rng() * 3);
  }
  const cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) {
    g.fillStyle = 'rgba(0,0,0,0.24)'; g.fillRect(0, r * ch, W, 2.2);
    g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(0, r * ch + 2.2, W, 1.2);
  }
  for (let c = 1; c < cols; c++) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(c * cw - 1, 0, 2, H); }
  const warm = ['#ffd9a0', '#ffc978', '#ffe9c2', '#ffb85c', '#ffe2b0'];
  const cool = ['#bfe4ff', '#d9f2ff', '#a8d8ff'];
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
        const col = rng() < 0.86 ? warm[Math.floor(rng() * warm.length)] : cool[Math.floor(rng() * cool.length)];
        g.globalAlpha = 0.88; g.fillStyle = col; g.fillRect(x + 1, y + 1, ww - 2, hh - 2); g.globalAlpha = 1;
        e.globalAlpha = 0.55 + rng() * 0.45; e.fillStyle = col; e.fillRect(x, y, ww, hh); e.globalAlpha = 1;
        if (rng() < 0.45) {
          e.fillStyle = 'rgba(0,0,0,0.4)';
          for (let yy = y; yy < y + hh; yy += 3) e.fillRect(x, yy, ww, 1.2);
        }
        if (rng() < 0.3) {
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
const darkFrameMat = new THREE.MeshLambertMaterial({ color: 0x181c2a });

/* ------------------------------ ground + street lights ----------------- */
function makeGroundTexture() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = '#2a2734'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 520; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${0.02 + Math.random() * 0.05})`;
    g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 3, 1 + Math.random() * 3);
  }
  const p = S * 0.125;
  g.fillStyle = '#544e63'; g.fillRect(p, p, S - 2 * p, S - 2 * p);
  g.strokeStyle = 'rgba(0,0,0,0.2)'; g.lineWidth = 1;
  for (let i = p; i <= S - p + 0.1; i += (S - 2 * p) / 8) {
    g.beginPath(); g.moveTo(i, p); g.lineTo(i, S - p); g.stroke();
    g.beginPath(); g.moveTo(p, i); g.lineTo(S - p, i); g.stroke();
  }
  g.strokeStyle = '#7a728f'; g.lineWidth = 4; g.strokeRect(p, p, S - 2 * p, S - 2 * p);
  g.strokeStyle = 'rgba(255,214,140,0.55)'; g.lineWidth = 2.4; g.setLineDash([13, 15]);
  g.beginPath(); g.moveTo(1, 0); g.lineTo(1, S); g.stroke();
  g.beginPath(); g.moveTo(0, 1); g.lineTo(S, 1); g.stroke();
  g.setLineDash([]);
  g.fillStyle = 'rgba(255,255,255,0.32)';
  for (let k = 0; k < 5; k++) g.fillRect(1 + k * 6, p * 0.15, 3, p * 0.7);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  t.repeat.set(64, 64);
  return t;
}
const groundTex = makeGroundTexture();
const groundMat = new THREE.MeshLambertMaterial({ map: groundTex });
const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(CELL * 64, CELL * 64), groundMat);
groundPlane.rotation.x = -Math.PI / 2;
groundPlane.position.y = 0;
scene.add(groundPlane);

// street lights (instanced)
const LIGHT_CAP = 220;
const poleGeo = new THREE.CylinderGeometry(0.16, 0.24, 11, 5); poleGeo.translate(0, 5.5, 0);
const lampGeo = new THREE.SphereGeometry(0.58, 8, 6); lampGeo.translate(0, 11.3, 0);
const poleInst = new THREE.InstancedMesh(poleGeo, new THREE.MeshLambertMaterial({ color: 0x2b2a36 }), LIGHT_CAP);
const lampMat = new THREE.MeshBasicMaterial({ color: 0xffdca6 });
const lampInst = new THREE.InstancedMesh(lampGeo, lampMat, LIGHT_CAP);
poleInst.frustumCulled = false; lampInst.frustumCulled = false;
poleInst.count = 0; lampInst.count = 0;
scene.add(poleInst); scene.add(lampInst);

/* ------------------------------ rooftop prop pools --------------------- */
const waterGeo = new THREE.CylinderGeometry(1.5, 1.75, 3.6, 8); waterGeo.translate(0, 1.8, 0);
const waterTopGeo = new THREE.ConeGeometry(2.0, 1.3, 8); waterTopGeo.translate(0, 0.65, 0);
const acGeo = new THREE.BoxGeometry(2.2, 1.1, 1.7);
const antGeo = new THREE.CylinderGeometry(0.22, 0.42, 1, 5); antGeo.translate(0, 0.5, 0);

function makeHelipadTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  g.fillStyle = '#1c2133'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#f2f5ff'; g.lineWidth = 7;
  g.beginPath(); g.arc(64, 64, 50, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 36, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#f2f5ff';
  g.fillRect(42, 40, 11, 48); g.fillRect(75, 40, 11, 48); g.fillRect(42, 58, 44, 11);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const heliGeo = new THREE.CircleGeometry(4.0, 20); heliGeo.rotateX(-Math.PI / 2);
const heliMat = new THREE.MeshBasicMaterial({ map: makeHelipadTexture() });

const waterInst = new THREE.InstancedMesh(waterGeo, new THREE.MeshLambertMaterial({ color: 0x6e4b36 }), 90);
const waterTopInst = new THREE.InstancedMesh(waterTopGeo, new THREE.MeshLambertMaterial({ color: 0x50372a }), 90);
const acInst = new THREE.InstancedMesh(acGeo, new THREE.MeshLambertMaterial({ color: 0xb8bcc8 }), 260);
const antInst = new THREE.InstancedMesh(antGeo, new THREE.MeshLambertMaterial({ color: 0x4a4759 }), 180);
const beaconInst = new THREE.InstancedMesh(beaconGeo, beaconMat, 180);
const heliInst = new THREE.InstancedMesh(heliGeo, heliMat, 30);
for (const m of [waterInst, waterTopInst, acInst, antInst, beaconInst, heliInst]) {
  m.frustumCulled = false; m.count = 0; scene.add(m);
}
const POOLS = {
  water: [waterInst, 90], top: [waterTopInst, 90], ac: [acInst, 260],
  ant: [antInst, 180], beacon: [beaconInst, 180], heli: [heliInst, 30]
};

/* ------------------------------ neon billboard assets ------------------ */
const SIGN_DEFS = [
  ['NOVA', '#5fe9ff', '#0a1830'],
  ['KITE COLA', '#ff5d7a', '#2a0a16'],
  ['SKYLINE', '#ffd24a', '#2a1e06'],
  ['PULSE FM', '#b98cff', '#160b2a'],
  ['HYPER', '#5dff9b', '#062414'],
  ['ORBIT', '#ff8a3d', '#2a1206'],
  ['VOLT', '#ffe86b', '#221c05'],
  ['MIRAGE', '#ff6ad5', '#240a20']
];
function makeSignTexture(text, c1, c2) {
  const W = 512, H = 160, c = makeCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = c2; g.fillRect(0, 0, W, H);
  const gr = g.createLinearGradient(0, 0, W, H);
  gr.addColorStop(0, '#05060c'); gr.addColorStop(0.5, c2); gr.addColorStop(1, '#05060c');
  g.globalAlpha = 0.85; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
  g.strokeStyle = c1; g.lineWidth = 8; g.strokeRect(8, 8, W - 16, H - 16);
  g.strokeStyle = 'rgba(255,255,255,0.32)'; g.lineWidth = 2; g.strokeRect(18, 18, W - 36, H - 36);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 86px Impact, "Arial Black", "Helvetica Neue", sans-serif';
  g.shadowColor = c1; g.shadowBlur = 26;
  g.fillStyle = c1; g.fillText(text, W / 2, H / 2 + 4);
  g.shadowBlur = 0; g.globalAlpha = 0.9; g.fillStyle = '#ffffff';
  g.fillText(text, W / 2, H / 2 + 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
}
function makeHaloTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.55)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.2)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const haloTexture = makeHaloTexture();
const SIGN_W = 12, SIGN_H = 4.2;
const signGeo = new THREE.PlaneGeometry(SIGN_W, SIGN_H);
const signFrameGeo = new THREE.BoxGeometry(SIGN_W + 0.8, SIGN_H + 0.8, 0.5);
const signHaloGeo = new THREE.PlaneGeometry(SIGN_W + 7, SIGN_H + 6);
const signMats = SIGN_DEFS.map(([text, c1, c2]) =>
  new THREE.MeshBasicMaterial({ map: makeSignTexture(text, c1, c2) })
);
const signHaloMats = SIGN_DEFS.map(([, c1]) =>
  new THREE.MeshBasicMaterial({ map: haloTexture, color: new THREE.Color(c1), transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
);
const signFrameMat = darkFrameMat;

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
const sparkTexture = makeSparkTexture();
const spark = new THREE.Sprite(new THREE.SpriteMaterial({
  map: sparkTexture, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
}));
spark.visible = false;
scene.add(spark);

/* ------------------------------ particle bursts ------------------------ */
const PART_N = 260;
const partGeo = new THREE.BufferGeometry();
const partPos = new Float32Array(PART_N * 3);
const partCol = new Float32Array(PART_N * 3);
for (let i = 0; i < PART_N; i++) { partPos[i * 3 + 1] = -9999; }
partGeo.setAttribute('position', new THREE.BufferAttribute(partPos, 3));
partGeo.setAttribute('color', new THREE.BufferAttribute(partCol, 3));
const partMat = new THREE.PointsMaterial({
  size: 1.3, map: sparkTexture, vertexColors: true, transparent: true, opacity: 0.95,
  blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, fog: false
});
const partPoints = new THREE.Points(partGeo, partMat);
partPoints.frustumCulled = false;
scene.add(partPoints);
const parts = [];
for (let i = 0; i < PART_N; i++) parts.push({ life: 0, max: 1, x: 0, y: -9999, z: 0, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, grav: 8, drag: 0 });
let partCursor = 0;

function spawnParticle(x, y, z, vx, vy, vz, r, g, b, life, grav, drag) {
  const p = parts[partCursor];
  partCursor = (partCursor + 1) % PART_N;
  p.life = life; p.max = life; p.x = x; p.y = y; p.z = z;
  p.vx = vx; p.vy = vy; p.vz = vz; p.r = r; p.g = g; p.b = b;
  p.grav = grav == null ? 8 : grav; p.drag = drag || 0;
}
function burst(x, y, z, n, spd, r, g, b, life, grav, up) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, e = Math.random() * Math.PI - Math.PI / 2;
    const s = spd * (0.35 + Math.random() * 0.75);
    spawnParticle(x, y, z, Math.cos(e) * Math.cos(a) * s, Math.sin(e) * s + (up || 0), Math.cos(e) * Math.sin(a) * s,
      r, g, b, life * (0.6 + Math.random() * 0.6), grav, 1.2);
  }
}
function ringBurst(x, y, z, n, radius, speed, r, g, b, life) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const sp = speed * (0.7 + Math.random() * 0.6);
    spawnParticle(x + ca * radius, y + (Math.random() - 0.5) * 0.5, z + sa * radius, ca * sp, 2 + Math.random() * 4, sa * sp,
      r, g, b, life * (0.7 + Math.random() * 0.5), 3, 1.6);
  }
}
function updateParticles(dt) {
  for (let i = 0; i < PART_N; i++) {
    const p = parts[i];
    const o = i * 3;
    if (p.life > 0) {
      p.life -= dt;
      if (p.life <= 0) {
        p.y = -9999; partPos[o + 1] = -9999; partCol[o] = partCol[o + 1] = partCol[o + 2] = 0;
        continue;
      }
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

// launch shockwave ring (reused)
const shockMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
const shock = new THREE.Mesh(new THREE.TorusGeometry(1, 0.07, 6, 34), shockMat);
shock.visible = false; shock.frustumCulled = false;
scene.add(shock);
let shockT = 0;
function shockwave(x, y, z, color) {
  shock.position.set(x, y, z);
  shock.rotation.set(Math.PI / 2, 0, 0);
  shockMat.color.setHex(color || 0xffd9a0);
  shockT = 1; shock.visible = true;
}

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

/* ------------------------------ original hero -------------------------- */
/* Original design: 'AERIS' graphite flight-suit with pearl guard panels,
   cyan chevron wing emblem and amber trims. Fully articulated limbs.     */
function buildHero() {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  rig.position.y = 0.46;
  rig.scale.setScalar(1.45);
  root.add(rig);

  const suit = new THREE.MeshLambertMaterial({ color: 0x1b2336, emissive: 0x0a1326, emissiveIntensity: 1 });
  const suit2 = new THREE.MeshLambertMaterial({ color: 0x2c3a58, emissive: 0x0a1224, emissiveIntensity: 1 });
  const panel = new THREE.MeshLambertMaterial({ color: 0xe6edf7, emissive: 0x232c40, emissiveIntensity: 1 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x0d111c });
  const cyan = new THREE.MeshBasicMaterial({ color: 0x59e8ff, fog: false });
  const amber = new THREE.MeshBasicMaterial({ color: 0xffa53a, fog: false });
  const visorMat = new THREE.MeshBasicMaterial({ color: 0xb6f7ff, fog: false });

  // pelvis + belt
  const hipsMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, 0.25), suit); hipsMesh.position.y = -0.02; rig.add(hipsMesh);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.28), amber); belt.position.y = 0.07; rig.add(belt);
  const pelvisV = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.11, 0.03), cyan); pelvisV.position.set(0, -0.01, -0.14); rig.add(pelvisV);

  // torso pivot at waist
  const torso = new THREE.Group(); torso.position.y = 0.1; rig.add(torso);
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.32, 4, 10), suit);
  chest.position.y = 0.27; chest.scale.z = 0.74; torso.add(chest);
  const chestPanel = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.06), panel);
  chestPanel.position.set(0, 0.31, -0.185); torso.add(chestPanel);
  // original chevron wing emblem (two angled cyan wings)
  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.03), cyan);
    wing.position.set(s * 0.065, 0.33, -0.228); wing.rotation.z = s * 0.58; torso.add(wing);
  }
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), amber); core.position.set(0, 0.27, -0.232); torso.add(core);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.32, 0.06), suit2); spine.position.set(0, 0.3, 0.19); torso.add(spine);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.1, 10), panel); collar.position.y = 0.58; torso.add(collar);
  for (const s of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.125, 8, 6), panel);
    pad.position.set(s * 0.31, 0.5, 0); pad.scale.set(1, 0.8, 0.9); torso.add(pad);
  }

  // head
  const head = new THREE.Group(); head.position.y = 0.7; torso.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.185, 12, 10), suit); skull.scale.set(0.92, 1.06, 0.98); head.add(skull);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.09, 0.12), visorMat); visor.position.set(0, 0.025, -0.135); head.add(visor);
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.028, 0.05), cyan); brow.position.set(0, 0.088, -0.152); head.add(brow);
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.1), panel); jaw.position.set(0, -0.085, -0.13); head.add(jaw);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.09), cyan); ear.position.set(s * 0.175, 0.01, 0.0); head.add(ear);
  }
  // small swept-back hood fin
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.2), suit2); fin.position.set(0, 0.12, 0.12); fin.rotation.x = 0.5; head.add(fin);

  function makeArm(side) {
    const shoulder = new THREE.Group(); shoulder.position.set(side * 0.34, 0.48, 0); torso.add(shoulder);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), panel); cap.position.y = -0.02; shoulder.add(cap);
    const up = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.2, 3, 7), suit); up.position.y = -0.16; shoulder.add(up);
    const elbow = new THREE.Group(); elbow.position.y = -0.31; shoulder.add(elbow);
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.2, 3, 7), suit2); fore.position.y = -0.16; elbow.add(fore);
    const bracer = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.14, 8), panel); bracer.position.y = -0.2; elbow.add(bracer);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.035, 8), cyan); cuff.position.y = -0.275; elbow.add(cuff);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.072, 8, 6), dark); hand.position.y = -0.34; elbow.add(hand);
    return { shoulder, elbow };
  }
  function makeLeg(side) {
    const hip = new THREE.Group(); hip.position.set(side * 0.13, -0.06, 0); rig.add(hip);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.108, 0.26, 3, 7), suit); thigh.position.y = -0.2; hip.add(thigh);
    const thighPanel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.03), panel); thighPanel.position.set(side * 0.06, -0.2, -0.095); hip.add(thighPanel);
    const knee = new THREE.Group(); knee.position.y = -0.42; hip.add(knee);
    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), panel); knee.add(kneeCap);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.086, 0.26, 3, 7), suit2); shin.position.y = -0.2; knee.add(shin);
    const calf = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.03), cyan); calf.position.set(0, -0.18, 0.085); knee.add(calf);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.12, 0.28), dark); boot.position.set(0, -0.43, -0.05); knee.add(boot);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.3), amber); sole.position.set(0, -0.5, -0.05); knee.add(sole);
    return { hip, knee };
  }
  const armL = makeArm(-1), armR = makeArm(1);
  const legL = makeLeg(-1), legR = makeLeg(1);

  root.userData = {
    rig, torso, head,
    armL: armL.shoulder, elbowL: armL.elbow, armR: armR.shoulder, elbowR: armR.elbow,
    legL: legL.hip, kneeL: legL.knee, legR: legR.hip, kneeR: legR.knee
  };
  scene.add(root);
  return root;
}
const hero = buildHero();
hero.visible = false;
/* ------------------------------ state ---------------------------------- */
const state = {
  phase: 'title',      // 'title' | 'playing' | 'result'
  paused: false,
  mode: 'free',        // 'free' (healing flow) | 'attack' (optional 90s score attack)
  tod: 'sunset',
  t: 0,
  startZ: 0,
  distance: 0,
  best: 0,
  score: 0,
  bestScore: 0,
  bestAttack: 0,
  timeLeft: ATTACK_DUR,
  flash: 0,
  shake: 0,
  hitstopT: 0,
  zen: false,
  hintT: 0,
  titleZ: 40,
  result: null
};
try {
  state.best = parseFloat(localStorage.getItem(BEST_DIST_KEY)) || 0;
  state.bestScore = parseFloat(localStorage.getItem(BEST_SCORE_KEY)) || 0;
  state.bestAttack = parseFloat(localStorage.getItem(BEST_ATTACK_KEY)) || 0;
} catch (e) { /* ignore */ }

const player = {
  pos: new THREE.Vector3(0, 42, 0),
  vel: new THREE.Vector3(0, 0, -24),
  mode: 'free',        // 'free' | 'swing' | 'zip' | 'wallrun' | 'launch'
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
  wallT: 0,
  wallHits: 0,
  grounded: false,
  wall: null,
  wallRunCooldown: 0,
  wallStepT: 0,
  trick: null,
  trickCooldown: 0,
  trickCount: 0,
  launchT: 0,
  launchAnchor: new THREE.Vector3(),
  launchDur: 0.34,
  skimT: 0,
  landPulse: 0,
  steer: 0
};

const keys = { left: false, right: false, up: false, down: false };
let pointerHeld = false;
let spaceHeld = false;
const holdingWanted = () => pointerHeld || spaceHeld;

const camDir = new THREE.Vector3(0, 0, -1);
const cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false };
const genCenter = new THREE.Vector3();

const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpV4 = new THREE.Vector3();
const tmpObj = new THREE.Object3D();
const tmpMat = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();
const shakeV = new THREE.Vector3();

/* ------------------------------ time-of-day presets -------------------- */
const TODS = {
  day: {
    icon: '☀️', label: 'DAY',
    sky: { top: [0.09, 0.33, 0.78], mid: [0.29, 0.58, 0.90], hor: [0.72, 0.87, 0.97], low: [0.55, 0.68, 0.80], sunCol: [1.0, 0.94, 0.78], sunGlow: 0.65, cloud: 1.0, star: 0.0 },
    sunDir: [-0.32, 0.72, -0.5], sunSprite: { color: 0xfff8e8, opacity: 0.7, scale: 330 },
    hemi: { sky: 0xeaf6ff, ground: 0xaab4c6, int: 2.35 },
    sun: { color: 0xfff5e2, int: 3.2 }, rim: { color: 0xb4d0ff, int: 0.7 },
    fog: { color: 0xcfe6f8, near: 95, far: 560 }, exposure: 1.18,
    facade: { tint: 0xffffff, emissive: 0xffe2b0, int: 0.07 }, roof: 0x8b90a4, ground: 0xe4edf7,
    lamp: 0xb9c2d0, heli: 0xbfc6d4, sign: 0x7d8698, halo: 0.0,
    carTint: 0xffffff, carF: 0x8a8a8a, carR: 0x8a3020
  },
  sunset: {
    icon: '🌇', label: 'GOLDEN HOUR',
    sky: { top: [0.06, 0.06, 0.24], mid: [0.48, 0.22, 0.42], hor: [1.0, 0.60, 0.33], low: [0.24, 0.12, 0.20], sunCol: [1.0, 0.55, 0.26], sunGlow: 1.0, cloud: 0.0, star: 0.0 },
    sunDir: [-0.36, 0.135, -1], sunSprite: { color: 0xffffff, opacity: 0.9, scale: 540 },
    hemi: { sky: 0xffbe8c, ground: 0x2d2544, int: 1.55 },
    sun: { color: 0xffb062, int: 2.6 }, rim: { color: 0x8f7bff, int: 0.55 },
    fog: { color: 0xf39a5e, near: 55, far: 330 }, exposure: 1.22,
    facade: { tint: 0xffffff, emissive: 0xffb466, int: 0.95 }, roof: 0x4d4759, ground: 0xffffff,
    lamp: 0xffdca6, heli: 0xffffff, sign: 0xffffff, halo: 0.16,
    carTint: 0xf2e6da, carF: 0xfff2cc, carR: 0xff3322
  },
  night: {
    icon: '🌙', label: 'NIGHT',
    sky: { top: [0.006, 0.012, 0.055], mid: [0.022, 0.04, 0.14], hor: [0.07, 0.085, 0.23], low: [0.012, 0.016, 0.05], sunCol: [0.45, 0.55, 0.85], sunGlow: 0.5, cloud: 0.06, star: 1.0 },
    sunDir: [0.42, 0.52, -0.74], sunSprite: { color: 0xcfe0ff, opacity: 0.55, scale: 260 },
    hemi: { sky: 0x6378c8, ground: 0x0f1220, int: 0.95 },
    sun: { color: 0x9fb8ff, int: 0.9 }, rim: { color: 0x6a5bff, int: 0.55 },
    fog: { color: 0x0b1028, near: 45, far: 330 }, exposure: 1.35,
    facade: { tint: 0x93a0cc, emissive: 0xffc27a, int: 1.6 }, roof: 0x2a2e45, ground: 0x6f78a0,
    lamp: 0xffe2a0, heli: 0xffffff, sign: 0xffffff, halo: 0.55,
    carTint: 0xb8c0e6, carF: 0xffffff, carR: 0xff2a1a
  }
};

function applyTod(name) {
  const T = TODS[name];
  if (!T) return;
  state.tod = name;
  const u = skyMat.uniforms;
  u.uTop.value.setRGB(T.sky.top[0], T.sky.top[1], T.sky.top[2]);
  u.uMid.value.setRGB(T.sky.mid[0], T.sky.mid[1], T.sky.mid[2]);
  u.uHor.value.setRGB(T.sky.hor[0], T.sky.hor[1], T.sky.hor[2]);
  u.uLow.value.setRGB(T.sky.low[0], T.sky.low[1], T.sky.low[2]);
  u.uSunCol.value.setRGB(T.sky.sunCol[0], T.sky.sunCol[1], T.sky.sunCol[2]);
  u.uSunGlow.value = T.sky.sunGlow;
  u.uCloud.value = T.sky.cloud;
  u.uStar.value = T.sky.star;
  sunDir.set(T.sunDir[0], T.sunDir[1], T.sunDir[2]).normalize();
  u.uSunDir.value.copy(sunDir);
  sunSprite.material.color.setHex(T.sunSprite.color);
  sunSprite.material.opacity = T.sunSprite.opacity;
  sunSprite.scale.set(T.sunSprite.scale, T.sunSprite.scale, 1);
  hemi.color.setHex(T.hemi.sky); hemi.groundColor.setHex(T.hemi.ground); hemi.intensity = T.hemi.int;
  sunLight.color.setHex(T.sun.color); sunLight.intensity = T.sun.int;
  rim.color.setHex(T.rim.color); rim.intensity = T.rim.int;
  scene.fog.color.setHex(T.fog.color); scene.fog.near = T.fog.near; scene.fog.far = T.fog.far;
  renderer.toneMappingExposure = T.exposure;
  for (const v of variants) {
    v.side.color.setHex(T.facade.tint);
    v.side.emissive.setHex(T.facade.emissive);
    v.side.emissiveIntensity = T.facade.int;
  }
  roofMat.color.setHex(T.roof);
  groundMat.color.setHex(T.ground);
  lampMat.color.setHex(T.lamp);
  heliMat.color.setHex(T.heli);
  for (const m of signMats) m.color.setHex(T.sign);
  for (const m of signHaloMats) m.opacity = T.halo;
  carBodyMat.color.setHex(T.carTint);
  carLightFMat.color.setHex(T.carF);
  carLightRMat.color.setHex(T.carR);
  if (typeof updateTodUI === 'function') updateTodUI();
}

/* ------------------------------ city cells ----------------------------- */
const cells = new Map();
const keyOf = (ix, iz) => ix + ',' + iz;

function makeBoxMesh(cx, cy, cz, w, h, d, v) {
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
  mesh.position.set(cx, cy, cz);
  mesh.userData.own = true;
  return mesh;
}

function makeRec(cx, cz, w, d, h) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  const pts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push(new THREE.Vector3(cx + sx * w / 2, h, cz + sz * d / 2));
  pts.push(new THREE.Vector3(cx, h, z0));
  pts.push(new THREE.Vector3(cx, h, z1));
  pts.push(new THREE.Vector3(x0, h, cz));
  pts.push(new THREE.Vector3(x1, h, cz));
  return { x0, x1, z0, z1, h, cx, cz, pts };
}

const signPostGeo = new THREE.BoxGeometry(0.35, 2.6, 0.35);

function addBillboard(rec, cx, cz, w, d, h, rng) {
  const side = Math.floor(rng() * 4);
  const idx = Math.floor(rng() * SIGN_DEFS.length);
  const grp = new THREE.Group();
  const frame = new THREE.Mesh(signFrameGeo, signFrameMat); frame.position.z = -0.28; grp.add(frame);
  const plane = new THREE.Mesh(signGeo, signMats[idx]); grp.add(plane);
  const halo = new THREE.Mesh(signHaloGeo, signHaloMats[idx]); halo.position.z = 0.08; grp.add(halo);
  const cy = h + 2.6 + SIGN_H / 2;
  if (side === 0) { grp.position.set(cx + (rng() - 0.5) * w * 0.2, cy, cz - d / 2 + 1.0); grp.rotation.y = Math.PI; }
  else if (side === 1) { grp.position.set(cx + (rng() - 0.5) * w * 0.2, cy, cz + d / 2 - 1.0); grp.rotation.y = 0; }
  else if (side === 2) { grp.position.set(cx - w / 2 + 1.0, cy, cz + (rng() - 0.5) * d * 0.2); grp.rotation.y = -Math.PI / 2; }
  else { grp.position.set(cx + w / 2 - 1.0, cy, cz + (rng() - 0.5) * d * 0.2); grp.rotation.y = Math.PI / 2; }
  rec.group.add(grp);
}

function genBuilding(ix, iz, rng, group, rec) {
  const gap = 9 + rng() * 7;
  const w = CELL - gap - rng() * 3;
  const d = CELL - gap - rng() * 3;
  const cx = ix * CELL + (rng() - 0.5) * 3;
  const cz = iz * CELL + (rng() - 0.5) * 3;
  const r = rng();
  let h;
  if (r < 0.16) h = 116 + rng() * 68;
  else if (r < 0.5) h = 56 + rng() * 56;
  else h = 24 + rng() * 30;

  const v = variants[Math.floor(rng() * variants.length)];
  group.add(makeBoxMesh(cx, h / 2, cz, w, h, d, v));
  const main = makeRec(cx, cz, w, d, h);
  rec.buildings.push(main);
  let topH = h, topW = w, topD = d;

  // setback crown tier
  if (h > 74 && rng() < 0.72) {
    topW = w * (0.5 + rng() * 0.16);
    topD = d * (0.5 + rng() * 0.16);
    const th = h + 10 + rng() * 24;
    group.add(makeBoxMesh(cx, (h + th) / 2, cz, topW, th - h, topD, v));
    rec.buildings.push(makeRec(cx, cz, topW, topD, th));
    topH = th;
  }
  // antenna + beacon
  if (topH > 96 && rng() < 0.75) {
    const ah = 9 + rng() * 16;
    rec.props.push({ t: 'ant', x: cx, y: topH, z: cz, sy: ah, ry: 0 });
    rec.props.push({ t: 'beacon', x: cx, y: topH + ah + 0.7, z: cz, sy: 1, ry: 0 });
  }
  // helipad on tall flat roofs
  if (topH > 100 && topW > 15 && rng() < 0.4) {
    rec.props.push({ t: 'heli', x: cx, y: topH + 0.12, z: cz, sy: 1, ry: 0 });
  }
  // water tower near a roof corner
  if (h < 100 && w > 21 && rng() < 0.32) {
    const sx = rng() < 0.5 ? -1 : 1, sz = rng() < 0.5 ? -1 : 1;
    const px = cx + sx * (w / 2 - 4.0), pz = cz + sz * (d / 2 - 4.0);
    rec.props.push({ t: 'water', x: px, y: h, z: pz, sy: 1, ry: rng() * 6.28 });
    rec.props.push({ t: 'top', x: px, y: h + 3.6, z: pz, sy: 1, ry: 0 });
  }
  // AC units near roof corners
  if (rng() < 0.6) {
    const n = 1 + Math.floor(rng() * 2);
    for (let k = 0; k < n; k++) {
      const sx = rng() < 0.5 ? -1 : 1, sz = rng() < 0.5 ? -1 : 1;
      rec.props.push({
        t: 'ac', x: cx + sx * (w / 2 - 3.2), y: h + 0.56, z: cz + sz * (d / 2 - 3.0),
        sy: 1, ry: rng() * 6.28
      });
    }
  }
  // neon rooftop billboard
  if (h > 58 && rng() < 0.36) addBillboard(rec, cx, cz, w, d, h, rng);
}

function makeRing(ix, iz, rng, rec, group) {
  const cx = ix * CELL + (rng() - 0.5) * 10;
  const cz = iz * CELL + (rng() - 0.5) * 10;
  let top = 20;
  for (const b of rec.buildings) top = Math.max(top, b.h);
  const y = Math.min(168, top + 10 + rng() * 26);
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

function createCell(ix, iz) {
  const rng = rngFrom(hash2(ix, iz));
  const group = new THREE.Group();
  const rec = { ix, iz, group, buildings: [], props: [], rings: [] };
  if (rng() < 0.94) genBuilding(ix, iz, rng, group, rec);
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
let groundSnapX = 1e9, groundSnapZ = 1e9;

function rebuildStreetLights() {
  let n = 0;
  for (const rec of cells.values()) {
    if (n + 2 > LIGHT_CAP) break;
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

function rebuildProps() {
  const counts = { water: 0, top: 0, ac: 0, ant: 0, beacon: 0, heli: 0 };
  for (const rec of cells.values()) {
    for (const p of rec.props) {
      const pool = POOLS[p.t];
      if (!pool) continue;
      const [mesh, cap] = pool;
      if (counts[p.t] >= cap) continue;
      tmpObj.position.set(p.x, p.y, p.z);
      tmpObj.rotation.set(0, p.ry || 0, 0);
      tmpObj.scale.set(1, p.sy || 1, 1);
      tmpObj.updateMatrix();
      mesh.setMatrixAt(counts[p.t]++, tmpObj.matrix);
    }
  }
  tmpObj.scale.set(1, 1, 1); tmpObj.rotation.set(0, 0, 0);
  for (const k in POOLS) {
    const [mesh] = POOLS[k];
    mesh.count = counts[k];
    mesh.instanceMatrix.needsUpdate = true;
  }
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
  if (streetDirty) {
    streetDirty = false;
    rebuildStreetLights();
    rebuildProps();
  }
  const gx = cix * CELL, gz = ciz * CELL;
  if (gx !== groundSnapX || gz !== groundSnapZ) {
    groundSnapX = gx; groundSnapZ = gz;
    groundPlane.position.x = gx; groundPlane.position.z = gz;
  }
}

/* ------------------------------ moving traffic ------------------------- */
const CAR_CAP = 82;
const CAR_COLORS = [0xf4f6fb, 0x2e3550, 0xe14b4b, 0xf2b134, 0x4fc3f7, 0xff8a3d, 0x9de3c8, 0x8a8fa8];
const carGeo = new THREE.BoxGeometry(2.2, 1.0, 4.4);
const cabinGeo = new THREE.BoxGeometry(1.9, 0.62, 2.2);
const lightBarGeo = new THREE.BoxGeometry(1.7, 0.16, 0.08);
const carBodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const carCabinMat = new THREE.MeshLambertMaterial({ color: 0x1a2233 });
const carLightFMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc, fog: false });
const carLightRMat = new THREE.MeshBasicMaterial({ color: 0xff3322, fog: false });
const carBodyInst = new THREE.InstancedMesh(carGeo, carBodyMat, CAR_CAP);
const carCabinInst = new THREE.InstancedMesh(cabinGeo, carCabinMat, CAR_CAP);
const carLightFInst = new THREE.InstancedMesh(lightBarGeo, carLightFMat, CAR_CAP);
const carLightRInst = new THREE.InstancedMesh(lightBarGeo, carLightRMat, CAR_CAP);
for (const m of [carBodyInst, carCabinInst, carLightFInst, carLightRInst]) {
  m.frustumCulled = false; m.count = CAR_CAP; scene.add(m);
}
const cars = [];
const carRng = rngFrom(90210);
const CAR_RANGE = 3.5 * CELL;
function initTraffic() {
  cars.length = 0;
  for (let i = 0; i < CAR_CAP; i++) {
    const axis = i % 2;
    const dir = (i % 4 < 2) ? 1 : -1;
    cars.push({
      axis, dir,
      lane: -2 + Math.floor(carRng() * 5),
      along: (carRng() * 2 - 1) * CAR_RANGE,
      speed: 11 + carRng() * 11,
      colorIdx: Math.floor(carRng() * CAR_COLORS.length)
    });
    tmpMat.makeScale(1, 1, 1);
    carBodyInst.setColorAt(i, new THREE.Color(CAR_COLORS[cars[i].colorIdx]));
  }
  if (carBodyInst.instanceColor) carBodyInst.instanceColor.needsUpdate = true;
}
function updateTraffic(dt, focus) {
  const cix = Math.round(focus.x / CELL), ciz = Math.round(focus.z / CELL);
  const cxw = cix * CELL, czw = ciz * CELL;
  for (let i = 0; i < CAR_CAP; i++) {
    const car = cars[i];
    car.along += car.dir * car.speed * dt;
    let x, z, yaw;
    if (car.axis === 0) {
      if (car.along > czw + CAR_RANGE) { car.along = czw - CAR_RANGE; car.lane = cix + Math.floor(carRng() * 5) - 2; }
      else if (car.along < czw - CAR_RANGE) { car.along = czw + CAR_RANGE; car.lane = cix + Math.floor(carRng() * 5) - 2; }
      if (Math.abs(car.lane - cix) > 2) car.lane = cix + Math.floor(carRng() * 5) - 2;
      x = (car.lane + 0.5) * CELL - car.dir * 2.15;
      z = car.along;
      yaw = car.dir > 0 ? 0 : Math.PI;
    } else {
      if (car.along > cxw + CAR_RANGE) { car.along = cxw - CAR_RANGE; car.lane = ciz + Math.floor(carRng() * 5) - 2; }
      else if (car.along < cxw - CAR_RANGE) { car.along = cxw + CAR_RANGE; car.lane = ciz + Math.floor(carRng() * 5) - 2; }
      if (Math.abs(car.lane - ciz) > 2) car.lane = ciz + Math.floor(carRng() * 5) - 2;
      z = (car.lane + 0.5) * CELL - car.dir * 2.15;
      x = car.along;
      yaw = car.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    tmpObj.rotation.set(0, yaw, 0);
    tmpObj.position.set(x, 0.56, z); tmpObj.updateMatrix();
    carBodyInst.setMatrixAt(i, tmpObj.matrix);
    tmpObj.position.set(x, 1.12, z); tmpObj.updateMatrix();
    carCabinInst.setMatrixAt(i, tmpObj.matrix);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    tmpObj.position.set(x + sy * 2.22, 0.62, z + cy * 2.22); tmpObj.updateMatrix();
    carLightFInst.setMatrixAt(i, tmpObj.matrix);
    tmpObj.position.set(x - sy * 2.22, 0.68, z - cy * 2.22); tmpObj.updateMatrix();
    carLightRInst.setMatrixAt(i, tmpObj.matrix);
  }
  carBodyInst.instanceMatrix.needsUpdate = true;
  carCabinInst.instanceMatrix.needsUpdate = true;
  carLightFInst.instanceMatrix.needsUpdate = true;
  carLightRInst.instanceMatrix.needsUpdate = true;
}
initTraffic();

/* ------------------------------ target search -------------------------- */
const reticlePt = new THREE.Vector3();
let hasReticlePt = false;
let perchLocked = false;
const perchPt = new THREE.Vector3();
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
        if (dist < 9 || dist > 60) continue;
        if (dy < -26) continue;
        if (player.mode === 'swing' && player.anchor.distanceToSquared(pt) < 9) continue;
        if (player.lastAnchorT > 0 && player.lastAnchor.distanceToSquared(pt) < 49) continue;
        const fdot = (dx * hx + dz * hz) / Math.max(dh, 0.01);
        if (fdot < -0.2) continue;
        const lateral = Math.abs(dx * hz - dz * hx);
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

// Point-launch perch: a rooftop corner/ledge or lamppost top close ahead
function findPerch(out) {
  const p = player.pos;
  heading(tmpV1);
  const hx = tmpV1.x, hz = tmpV1.z;
  let bestScore = -1e9, found = false;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  const consider = (px, py, pz, bonus) => {
    const dx = px - p.x, dy = py - p.y, dz = pz - p.z;
    const dh = Math.hypot(dx, dz);
    const dist = Math.sqrt(dh * dh + dy * dy);
    if (dist < 6 || dist > 30) return;
    if (dy < -2.5 || dy > 24) return;
    const fdot = (dx * hx + dz * hz) / Math.max(dh, 0.01);
    if (fdot < 0.18) return;
    let score = fdot * 1.3 - Math.abs(dist - 15) / 22 - Math.abs(dy - 6) / 18 + bonus;
    if (score > bestScore) { bestScore = score; out.set(px, py, pz); found = true; }
  };
  for (const rec of cells.values()) {
    if (Math.abs(rec.ix - pcx) > 2 || Math.abs(rec.iz - pcz) > 2) continue;
    for (const b of rec.buildings) {
      for (let k = 0; k < 8; k++) consider(b.pts[k].x, b.pts[k].y, b.pts[k].z, k < 4 ? 0.1 : 0);
    }
    const lx = rec.ix * CELL + CELL / 2, lz = rec.iz * CELL + CELL / 2;
    consider(lx - 5.5, 12.2, lz - 5.5, 0.05);
    consider(lx + 5.5, 12.2, lz + 5.5, 0.05);
  }
  return found;
}

function updatePerchLock() {
  if (state.phase !== 'playing') { perchLocked = false; return; }
  if (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'wallrun' || player.mode === 'launch') { perchLocked = false; return; }
  perchLocked = findPerch(perchPt);
}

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
    // gentle lo-fi ambient pad: warm slow chords + soft breeze bed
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
    // soft airy breeze bed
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
  chime(combo) {
    const base = 640 * Math.pow(1.055, Math.min(combo, 10));
    this._tone(base, base, 0.28, 0.14, 'sine');
    this._tone(base * 1.5, base * 1.5, 0.34, 0.11, 'sine', 0.055);
    this._tone(base * 2, base * 2, 0.4, 0.08, 'triangle', 0.11);
    this._noise(0.24, 5200, 2600, 1, 0.1, 'highpass');
  },
  ring() { this._tone(880, 1320, 0.3, 0.1, 'sine'); this._tone(1320, 1760, 0.36, 0.07, 'sine', 0.05); },
  trick() { this._tone(280, 920, 0.3, 0.1, 'triangle'); this._noise(0.34, 600, 2800, 1.2, 0.22, 'bandpass'); },
  launchCharge() { this._tone(180, 900, 0.32, 0.09, 'sine'); this._noise(0.3, 300, 1600, 1.4, 0.16); },
  pointLaunch() {
    this._tone(170, 36, 0.5, 0.5, 'sine');
    this._noise(0.45, 1400, 140, 0.7, 0.42, 'lowpass');
    this._tone(1800, 900, 0.14, 0.07, 'triangle', 0.03);
    this._noise(0.22, 5200, 1800, 1.2, 0.12, 'highpass');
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
/* ------------------------------ DOM refs ------------------------------- */
const el = {
  title: $('title-screen'), btnPlay: $('btn-play'), btnModeScore: $('btn-mode-score'),
  todChips: Array.from(document.querySelectorAll('.tod-chip')),
  hud: $('hud'), dist: $('dist'), modeChip: $('mode-chip'), timer: $('timer'),
  scoreBox: $('score-box'), score: $('score'), bestScore: $('best-score'),
  combo: $('combo'), comboX: $('combo-x'), comboFill: $('combo-fill'),
  speedNum: $('speed-num'), speedFill: $('speed-fill'),
  btnMute: $('btn-mute'), btnReset: $('btn-reset'), btnZip: $('btn-zip'), btnTod: $('btn-tod'),
  btnPause: $('btn-pause'), btnZen: $('btn-zen'), btnTrick: $('btn-trick'), btnLaunch: $('btn-launch'),
  actions: $('actions'),
  reticle: $('reticle'), flash: $('flash'), hint: $('hint'), feed: $('feed'),
  pause: $('pause-screen'), btnResume: $('btn-resume'), btnPRestart: $('btn-p-restart'),
  btnPFree: $('btn-p-free'), btnPScore: $('btn-p-score'),
  result: $('result-screen'), medal: $('medal'), resultScore: $('result-score'), resultSub: $('result-sub'),
  btnRetry: $('btn-retry'), btnFreeOut: $('btn-free-out')
};

function updateTodUI() {
  if (el.btnTod) el.btnTod.textContent = TODS[state.tod].icon;
  for (const c of el.todChips) c.classList.toggle('on', c.dataset.tod === state.tod);
  document.body.dataset.tod = state.tod;
}

function cycleTod() {
  const i = TOD_ORDER.indexOf(state.tod);
  applyTod(TOD_ORDER[(i + 1) % TOD_ORDER.length]);
  SFX.init(); SFX.ui();
}

/* ------------------------------ score + feed --------------------------- */
let bestSaveT = 0;
let bestScoreDirty = false;

function persistBest() {
  try {
    localStorage.setItem(BEST_DIST_KEY, String(Math.round(state.best)));
    localStorage.setItem(BEST_SCORE_KEY, String(Math.round(state.bestScore)));
    localStorage.setItem(BEST_ATTACK_KEY, String(Math.round(state.bestAttack)));
  } catch (e) { /* ignore */ }
}

function comboPop() {
  if (state.zen) return;
  el.combo.classList.remove('pop');
  void el.combo.offsetWidth;
  el.combo.classList.add('pop');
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

// Score Attack rewards (silent in Free Flow healing mode)
function award(base, label) {
  if (state.mode !== 'attack' || state.phase !== 'playing') return;
  player.combo++;
  player.comboT = COMBO_TIME;
  const mul = 1 + Math.min(player.combo, 9);
  const gain = Math.round(base * mul);
  state.score += gain;
  if (state.score > state.bestScore) { state.bestScore = state.score; bestScoreDirty = true; }
  if (state.score > state.bestAttack) { state.bestAttack = state.score; bestScoreDirty = true; }
  addFeed(label, gain, mul);
  comboPop();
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

/* ------------------------------ gameplay actions ----------------------- */
function tryAttach() {
  if (state.phase !== 'playing') return false;
  if (player.mode === 'swing' || player.mode === 'zip') return true;
  if (player.mode === 'launch') return false;
  if (!findAttachPoint(tmpV4)) return false;
  player.anchor.copy(tmpV4);
  const dist = player.pos.distanceTo(player.anchor);
  player.rope = clamp(dist, 9, 58);
  player.mode = 'swing';
  player.swingCount++;
  player.fovKick = Math.max(player.fovKick, 4);
  const v = player.vel;
  if (player.pos.y < 2.2) v.y = Math.max(v.y, 10.5);
  else v.y += 3.2;
  const sp = v.length();
  if (sp < 23) {
    heading(tmpV2);
    v.addScaledVector(tmpV2, 23 - sp);
  }
  SFX.thwip();
  state.flash = Math.max(state.flash, 0.1);
  sparkFlash = 1;
  burst(player.anchor.x, player.anchor.y, player.anchor.z, 7, 4.5, 0.7, 0.95, 1.0, 0.35, 4, 0);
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
  if (rising && v.y > 5 && speed > 28) award(80, 'PERFECT RELEASE');
  v.addScaledVector(tmpV2, 4.5 * boost + 1.5);
  v.y += 6.2 * boost * (0.55 + 0.45 * q);
  if (v.length() < 24) v.addScaledVector(tmpV2, 24 - v.length());
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.mode = 'free';
  player.fovKick = Math.max(player.fovKick, 15 * boost + 4);
  player.rollInput = 0;
  state.shake = Math.max(state.shake, 0.16 + 0.2 * boost);
  SFX.whoosh(0.6 + 0.4 * boost);
  state.flash = Math.max(state.flash, 0.08 * boost);
}

function doZip() {
  if (state.phase !== 'playing' || state.paused) return false;
  if (player.mode === 'launch') return false;
  if (player.zipCooldown > 0 || player.mode === 'zip') return false;
  if (!findZipTarget(tmpV4)) return false;
  if (player.trick) player.trick = null;
  player.anchor.copy(tmpV4);
  player.mode = 'zip';
  player.zipT = 0.5;
  player.zipCooldown = 1.3;
  SFX.zip();
  sparkFlash = 1;
  state.flash = Math.max(state.flash, 0.14);
  burst(tmpV4.x, tmpV4.y, tmpV4.z, 8, 4, 0.7, 0.95, 1.0, 0.35, 4, 0);
  return true;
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
  ring.respawnT = 14;
  const v = player.vel;
  heading(tmpV2);
  const sp = v.length();
  const ns = Math.min(MAX_SPEED, sp * 1.22 + 7);
  v.x = tmpV2.x * ns;
  v.z = tmpV2.z * ns;
  v.y = Math.max(v.y * 0.75, 0) + 5.5;
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.fovKick = Math.max(player.fovKick, 10);
  SFX.ring();
  state.flash = Math.max(state.flash, 0.2);
  ringBurst(ring.mesh.position.x, ring.mesh.position.y, ring.mesh.position.z, 16, 4.5, 7, 1.0, 0.8, 0.4, 0.45);
  award(120, 'SKY RING');
}

/* ---- Point Launch: perch on a glowing diamond, then explode skyward ---- */
function doPointLaunch() {
  if (state.phase !== 'playing' || state.paused) return false;
  if (player.mode === 'launch' || player.launchT > 0) return false;
  if (!findPerch(tmpV4)) return false;
  player.launchAnchor.copy(tmpV4);
  player.anchor.copy(tmpV4);
  player.mode = 'launch';
  player.launchT = player.launchDur;
  player.rope = 0;
  player.trick = null;
  player.vel.multiplyScalar(0.15);
  player.fovKick = Math.max(player.fovKick, 3);
  SFX.launchCharge();
  SFX.init(); SFX.resume();
  ringBurst(tmpV4.x, tmpV4.y, tmpV4.z, 12, 5.2, -4.5, 1.0, 0.82, 0.45, 0.55);
  return true;
}

function finishLaunch() {
  const p = player.pos, v = player.vel, a = player.launchAnchor;
  let dx = a.x - p.x, dz = a.z - p.z;
  const dh = Math.hypot(dx, dz) || 1;
  dx /= dh; dz /= dh;
  const dy = a.y - p.y;
  const up = clamp(30 + dy * 0.85, 26, 54);
  v.set(dx * 36, up, dz * 36);
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.mode = 'free';
  player.launchT = 0;
  player.attachCooldown = 0.12;
  player.wallRunCooldown = 0.3;
  player.fovKick = Math.max(player.fovKick, 20);
  state.shake = Math.max(state.shake, 0.85);
  state.hitstopT = 0.06;
  state.flash = Math.max(state.flash, 0.5);
  shockwave(p.x, p.y - 0.6, p.z, 0xffe0a8);
  ringBurst(p.x, p.y, p.z, 34, 2.0, 17, 1.0, 0.85, 0.5, 0.65);
  burst(p.x, p.y, p.z, 18, 9, 0.6, 0.95, 1.0, 0.5, 6, 3);
  SFX.pointLaunch();
  award(200, 'POINT LAUNCH');
}

/* ---- Air Tricks: flips / spins for combo flow ---- */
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
  SFX.trick();
  return true;
}

/* ---- Wall Run: skim a skyscraper facade and sprint along it ---- */
function tryStartWallRun() {
  const p = player.pos, v = player.vel;
  if (p.y < 5.5 || p.y > 170) return false;
  const spH = Math.hypot(v.x, v.z);
  if (spH < 16) return false;
  if (v.y < -11) return false;
  const R = 0.75;
  const near = R + 0.95;
  const pcx = Math.round(p.x / CELL), pcz = Math.round(p.z / CELL);
  let best = null;
  const cand = (nx, nz, fx, fz, min, max, d, h, b) => { if (!best || d < best.d) best = { nx, nz, fx, fz, min, max, d, h, b }; };
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const rec = cells.get(keyOf(pcx + dx, pcz + dz));
      if (!rec) continue;
      for (const b of rec.buildings) {
        if (b.h < 52) continue;
        if (p.y > b.h - 2.0) continue;
        if (p.z > b.z0 - 0.6 && p.z < b.z1 + 0.6) {
          const d0 = b.x0 - p.x;
          if (d0 > -0.4 && d0 < near) cand(-1, 0, b.x0, 0, b.z0, b.z1, Math.max(0, d0), b.h, b);
          const d1 = p.x - b.x1;
          if (d1 > -0.4 && d1 < near) cand(1, 0, b.x1, 0, b.z0, b.z1, Math.max(0, d1), b.h, b);
        }
        if (p.x > b.x0 - 0.6 && p.x < b.x1 + 0.6) {
          const d2 = b.z0 - p.z;
          if (d2 > -0.4 && d2 < near) cand(0, -1, 0, b.z0, b.x0, b.x1, Math.max(0, d2), b.h, b);
          const d3 = p.z - b.z1;
          if (d3 > -0.4 && d3 < near) cand(0, 1, 0, b.z1, b.x0, b.x1, Math.max(0, d3), b.h, b);
        }
      }
    }
  }
  if (!best) return false;
  let tx = -best.nz, tz = best.nx;
  let s = v.x * tx + v.z * tz;
  if (Math.abs(s) < 14) return false;
  if (s < 0) { tx = -tx; tz = -tz; s = -s; }
  // must not be already running along the wall away from it
  const speed = clamp(s * 1.06, 26, 72);
  player.mode = 'wallrun';
  player.wall = {
    nx: best.nx, nz: best.nz, tx, tz, fx: best.fx, fz: best.fz,
    min: best.min, max: best.max, h: best.h, t: 0, dur: 1.2, speed
  };
  if (best.nx !== 0) p.x = best.fx + best.nx * 0.81; else p.z = best.fz + best.nz * 0.81;
  player.vel.set(tx * speed, Math.max(v.y, 6.5), tz * speed);
  player.rope = 0;
  player.trick = null;
  player.wallStepT = 0;
  player.fovKick = Math.max(player.fovKick, 8);
  state.shake = Math.max(state.shake, 0.15);
  burst(p.x - best.nx * 0.5, p.y - 0.3, p.z - best.nz * 0.5, 8, 4.5, 1.0, 0.8, 0.45, 0.4, 6, 1);
  SFX.whoosh(0.8);
  award(80, 'WALL RUN');
  return true;
}

function endWallRun(kind) {
  const w = player.wall;
  if (!w) { player.mode = 'free'; return; }
  const p = player.pos, v = player.vel;
  player.wall = null;
  player.mode = 'free';
  player.wallRunCooldown = 0.5;
  const sp = w.speed;
  if (kind === 'vault') {
    p.y = Math.max(p.y, w.h + 0.85);
    if (w.nx !== 0) p.x = w.fx - w.nx * 1.4; else p.z = w.fz - w.nz * 1.4;
    v.set(w.tx * sp * 0.8, 11, w.tz * sp * 0.8);
  } else if (kind === 'jump') {
    v.set(w.tx * sp + w.nx * 13, 14.5, w.tz * sp + w.nz * 13);
  } else if (kind === 'edge') {
    v.set(w.tx * sp + w.nx * 5, 9, w.tz * sp + w.nz * 5);
  } else {
    v.set(w.tx * sp + w.nx * 9, 10.5, w.tz * sp + w.nz * 9);
  }
  if (v.length() > MAX_SPEED) v.setLength(MAX_SPEED);
  player.fovKick = Math.max(player.fovKick, 10);
  state.shake = Math.max(state.shake, 0.2);
  burst(p.x + w.nx * 0.3, p.y, p.z + w.nz * 0.3, 14, 5, 1.0, 0.82, 0.5, 0.45, 5, 2);
  SFX.whoosh(0.9);
  award(kind === 'jump' ? 70 : 50, kind === 'jump' ? 'WALL KICK' : kind === 'vault' ? 'ROOF VAULT' : 'WALL LEAP');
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
          if (v.y < -9 && player.groundT <= 0) {
            player.groundT = 0.3; player.landPulse = Math.min(1, -v.y / 28);
            SFX.thud(); state.shake = Math.max(state.shake, 0.2);
            burst(p.x, p.y - 0.6, p.z, 8, 3, 0.9, 0.85, 0.8, 0.35, 4, 0.5);
          }
          p.y = b.h + R;
          if (v.y < 0) v.y = 0;
          player.grounded = true;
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
        const vn = v.x * nx + v.z * nz;
        if (vn < 0) { v.x -= nx * vn; v.z -= nz * vn; }
        player.wallHits = (player.wallHits || 0) + 1;
        if (-vn > 4.5) {
          const sp = v.length();
          if (sp > 20 && player.wallT <= 0) {
            player.wallT = 0.35; SFX.thud(); state.shake = Math.max(state.shake, 0.18);
            burst(p.x + nx * 0.2, p.y, p.z + nz * 0.2, 8, 4, 0.95, 0.9, 0.85, 0.3, 5, 0.5);
          }
          if (player.mode === 'swing') {
            // soft wall-kick: let go of the web and flow onward
            player.mode = 'free';
            player.attachCooldown = 0.26;
            player.lastAnchor.copy(player.anchor);
            player.lastAnchorT = 1.1;
            player.rollInput = 0;
            v.x += nx * 7; v.z += nz * 7;
            v.y = Math.max(v.y, 8);
            if (Math.hypot(v.x, v.z) < 22) {
              heading(tmpV2);
              v.x = tmpV2.x * 22 + nx * 4; v.z = tmpV2.z * 22 + nz * 4;
            }
            player.fovKick = Math.max(player.fovKick, 6);
            SFX.whoosh(0.7);
          } else if (player.mode === 'zip') {
            endZip();
          }
        }
        v.multiplyScalar(0.975);
      }
    }
  }

  // ground: forgiving bounce & glide, never a dead stop
  if (p.y < 1.0) {
    p.y = 1.0;
    if (v.y < -12) {
      if (player.groundT <= 0) {
        player.groundT = 0.3; player.landPulse = Math.min(1, -v.y / 30);
        SFX.thud(); state.shake = Math.max(state.shake, 0.22);
        burst(p.x, 0.4, p.z, 10, 4, 0.9, 0.85, 0.8, 0.35, 5, 0.6);
      }
      v.y = -v.y * 0.42;
      if (v.y < 6.5) v.y = 6.5;
    } else if (v.y < 0) v.y = 0;
    const grounded = v.y <= 0.6;
    if (grounded) {
      player.grounded = true;
      // gentle low-friction glide so you can keep flowing
      const fr = Math.exp(-dt * (player.mode === 'swing' ? 0.35 : 0.9));
      v.x *= fr; v.z *= fr;
      if (Math.hypot(v.x, v.z) < 6 && holdingWanted()) { v.y = Math.max(v.y, 9); }
    }
  }
}

function simulate(dt) {
  const p = player.pos, v = player.vel;
  if (player.attachCooldown > 0) player.attachCooldown -= dt;
  player.zipCooldown = Math.max(0, player.zipCooldown - dt);
  player.wallRunCooldown = Math.max(0, player.wallRunCooldown - dt);
  if (player.lastAnchorT > 0) player.lastAnchorT -= dt;
  if (player.comboT > 0) {
    player.comboT -= dt;
    if (player.comboT <= 0) { player.combo = 0; player.comboT = 0; }
  }
  player.trickCooldown = Math.max(0, player.trickCooldown - dt);
  if (player.landPulse > 0) player.landPulse = Math.max(0, player.landPulse - dt * 3.4);
  player.grounded = false;

  if (player.mode === 'launch') return; // time-freezes for a breath during anticipation

  if (player.trick) {
    player.trick.t += dt;
    if (player.trick.t >= player.trick.dur) {
      if (p.y > 1.8) award(180, player.trick.name);
      player.trick = null;
    }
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
      player.wallStepT = 0.13;
      SFX.wallStep();
      burst(p.x - w.nx * 0.45, p.y - 0.4, p.z - w.nz * 0.45, 3, 3.2, 1.0, 0.72, 0.35, 0.3, 3, 0.6);
    }
    const along = w.nx !== 0 ? p.z : p.x;
    if (p.y >= w.h - 1.2) endWallRun('vault');
    else if (along < w.min + 0.4 || along > w.max - 0.4) endWallRun('edge');
    else if (w.t >= w.dur) endWallRun('time');
    else if (holdingWanted() && w.t > 0.14) endWallRun('jump');
    return;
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
    if (pump !== 0) player.rope = clamp(player.rope - pump * (pump > 0 ? 10 : 15) * dt, 8, 80);
    v.y -= GRAV * dt;
    v.multiplyScalar(1 - 0.05 * dt);
    if (pump > 0) {
      const n = tmpV1.subVectors(p, player.anchor);
      const nl = n.length();
      if (nl > 0.001) {
        n.multiplyScalar(1 / nl);
        const radial = v.dot(n);
        tmpV2.copy(v).addScaledVector(n, -radial);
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
    v.y -= GRAV * (player.trick ? 0.55 : 0.82) * dt;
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

  if (player.grounded && player.trick) player.trick = null;

  // auto wall-run when skimming a skyscraper facade with flow
  if (player.mode === 'free' && player.wallRunCooldown <= 0) tryStartWallRun();

  // low-altitude skim bonus (Score Attack only)
  if (state.mode === 'attack' && player.mode === 'free' && p.y > 1.4 && p.y < 9 && Math.hypot(v.x, v.z) > 26) {
    player.skimT += dt;
    if (player.skimT > 0.5) { player.skimT = 0; awardFlat(30, 'LOW SKIM'); }
  } else {
    player.skimT = 0;
  }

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

function updatePlayCamera(dt) {
  const p = player.pos, v = player.vel;
  const sp = v.length();
  const hv = Math.hypot(v.x, v.z);
  let fx = camDir.x, fz = camDir.z;
  if (hv > 2.5) { fx = v.x / hv; fz = v.z / hv; }
  const k = 1 - Math.exp(-dt * (player.mode === 'wallrun' ? 6.5 : 4.2));
  camDir.x = lerp(camDir.x, fx, k);
  camDir.z = lerp(camDir.z, fz, k);
  const cl = Math.hypot(camDir.x, camDir.z) || 1;
  camDir.x /= cl; camDir.z /= cl;

  // low-altitude ground-skim brings the camera closer for tension
  const lowAlt = clamp((16 - p.y) / 14, 0, 1);
  const pull = 10.2 + clamp((sp - 18) / 70, 0, 1) * 4.6 - lowAlt * 3.0;
  const upOff = 3.6 - clamp(v.y * 0.02, -1.5, 2.2) - lowAlt * 1.3;
  const rightX = -camDir.z, rightZ = camDir.x;
  const latSpeed = v.x * rightX + v.z * rightZ;
  const lead = clamp(latSpeed * 0.07, -2.0, 2.0) * (player.mode === 'swing' ? 0.5 : 1);

  tmpV1.set(p.x - camDir.x * pull + rightX * lead, p.y + upOff, p.z - camDir.z * pull + rightZ * lead);
  if (player.mode === 'launch') {
    const charge = 1 - clamp(player.launchT / player.launchDur, 0, 1);
    const cpull = pull - 3.2 * charge;
    tmpV1.set(p.x - camDir.x * cpull + rightX * lead, p.y + upOff + 0.9, p.z - camDir.z * cpull + rightZ * lead);
  }
  if (!cam.init) { cam.pos.copy(tmpV1); cam.look.copy(p); cam.init = true; }
  const kc = 1 - Math.exp(-dt * (player.mode === 'launch' ? 9 : 6.5));
  cam.pos.lerp(tmpV1, kc);
  cam.pos.y = Math.max(cam.pos.y, 2.0);

  const lookAhead = player.mode === 'launch' ? 7 : 9;
  tmpV2.set(
    p.x + camDir.x * lookAhead + rightX * lead * 0.6,
    p.y + 1.4 + clamp(v.y * 0.06, -3, 3.5),
    p.z + camDir.z * lookAhead + rightZ * lead * 0.6
  );
  cam.look.lerp(tmpV2, 1 - Math.exp(-dt * 9));
  camera.position.copy(cam.pos);
  camera.lookAt(cam.look);

  // banking roll + turn whip
  let rollTarget = clamp(-latSpeed / 85, -0.3, 0.3) - player.rollInput * 0.18;
  if (player.mode === 'wallrun' && player.wall) {
    const rightDotN = rightX * player.wall.nx + rightZ * player.wall.nz;
    rollTarget += clamp(rightDotN, -1, 1) * 0.16;
  }
  rollNow = damp(rollNow, rollTarget, 5, dt);
  camera.rotateZ(rollNow);

  // dynamic FOV: speed + dive-bomb widen + kick + launch zoom
  player.fovKick = damp(player.fovKick, 0, 4.5, dt);
  const dive = clamp((-v.y - 10) / 28, 0, 1) * 10;
  const chargeZoom = player.mode === 'launch' ? -8 * (1 - clamp(player.launchT / player.launchDur, 0, 1)) : 0;
  const fovTarget = 65 + clamp((sp - 16) / 58, 0, 1) * 27 + dive + player.fovKick + chargeZoom;
  fovNow = damp(fovNow, fovTarget, 5, dt);
  if (Math.abs(camera.fov - fovNow) > 0.01) {
    camera.fov = fovNow;
    camera.updateProjectionMatrix();
  }

  // screen shake (landing / release / point launch)
  if (state.shake > 0.002) {
    const s = state.shake;
    shakeV.set(
      (Math.sin(state.t * 71) + Math.sin(state.t * 43)) * 0.35,
      Math.sin(state.t * 67 + 1.3) * 0.45,
      Math.sin(state.t * 53 + 2.1) * 0.35
    ).multiplyScalar(s * 0.7);
    camera.position.add(shakeV);
    camera.rotateZ(Math.sin(state.t * 61) * s * 0.02);
    state.shake = Math.max(0, state.shake - dt * 2.6);
  }
  camera.updateMatrixWorld();
}

function updateTitleCamera(dt) {
  const t = state.t;
  state.titleZ -= dt * 3.4;
  const cx = Math.sin(t * 0.13) * 12;
  const cy = 78 + Math.sin(t * 0.11) * 5;
  camera.position.set(cx, cy, state.titleZ);
  camera.lookAt(cx * 0.25, 56 + Math.sin(t * 0.08) * 3, state.titleZ - 90);
  camera.rotateZ(Math.sin(t * 0.09) * 0.03);
  if (camera.fov !== 60) { camera.fov = 60; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
  genCenter.set(cx, 0, state.titleZ - 50);
}
/* ------------------------------ visuals updates ------------------------ */
let sparkFlash = 0;
const handV = new THREE.Vector3();
const camRight = new THREE.Vector3();
const camUp = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpArmQ = new THREE.Quaternion();
const tmpArmE = new THREE.Euler();
let runPhase = 0;

function updateWeb() {
  const on = state.phase === 'playing' && (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'launch');
  web.visible = on; webGlow.visible = on; spark.visible = on;
  if (!on) return;
  camRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camUp.setFromMatrixColumn(camera.matrixWorld, 1);
  handV.copy(player.pos).addScaledVector(camRight, 0.9).addScaledVector(camUp, 0.35).addScaledVector(camDir, -0.15);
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
  const u = hero.userData;
  const v = player.vel, p = player.pos;
  const sp = v.length();
  hero.position.copy(p);

  // yaw toward travel direction (wall tangent while wall-running)
  const hv = Math.hypot(v.x, v.z);
  if (player.mode === 'wallrun' && player.wall) {
    const yaw = Math.atan2(-player.wall.tx, -player.wall.tz);
    hero.rotation.y = lerpAngle(hero.rotation.y, yaw, 1 - Math.exp(-dt * 14));
  } else if (player.mode === 'launch') {
    const yaw = Math.atan2(-camDir.x, -camDir.z);
    hero.rotation.y = lerpAngle(hero.rotation.y, yaw, 1 - Math.exp(-dt * 10));
  } else if (hv > 1.5) {
    const yaw = Math.atan2(-v.x, -v.z);
    hero.rotation.y = lerpAngle(hero.rotation.y, yaw, 1 - Math.exp(-dt * 10));
  } else if (sp < 1) {
    hero.rotation.y = lerpAngle(hero.rotation.y, Math.atan2(-camDir.x, -camDir.z), 1 - Math.exp(-dt * 5));
  }

  resetPose();
  const speedK = clamp(sp / 62, 0, 1);

  if (player.mode === 'swing') {
    const rise = clamp(v.y / 24, -1, 1);
    pose.rigX = -0.24 - clamp(v.y * 0.012, -0.35, 0.3) - speedK * 0.12;
    pose.torsoX = -0.08;
    pose.headX = 0.2;
    pose.legLx = 0.72 + rise * 0.25 + speedK * 0.2;
    pose.kneeL = -1.3 - speedK * 0.28;
    pose.legRx = -0.32 + rise * 0.3 - speedK * 0.18;
    pose.kneeR = -0.72 - speedK * 0.3;
    pose.armLx = -0.5; pose.armLz = -(0.78 + speedK * 0.2); pose.elbL = 0.95;
    pose.elbR = 0.05;
  } else if (player.mode === 'zip') {
    pose.rigX = -0.62;
    pose.headX = 0.5;
    pose.legLx = -0.16; pose.kneeL = -0.16; pose.legRx = -0.08; pose.kneeR = -0.24;
    pose.armLx = 2.6; pose.armLz = -0.22; pose.elbL = 0.1; pose.elbR = 0.05;
  } else if (player.mode === 'wallrun' && player.wall) {
    const w = player.wall;
    runPhase += dt * 15;
    const s = Math.sin(runPhase), c = Math.cos(runPhase);
    const yaw = hero.rotation.y;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const sdot = rx * w.nx + rz * w.nz;
    pose.rigX = -0.3;
    pose.rigZ = sdot * 0.4;
    pose.torsoX = -0.2; pose.headX = 0.25;
    pose.legLx = s * 0.9; pose.kneeL = -clamp(1 - c, 0.15, 1.45);
    pose.legRx = -s * 0.9; pose.kneeR = -clamp(1 + c, 0.15, 1.45);
    pose.armLx = -s * 0.9; pose.armRx = s * 0.9;
    pose.armLz = -0.3; pose.armRz = 0.3; pose.elbL = 0.9; pose.elbR = 0.9;
  } else if (player.mode === 'launch') {
    const c = 1 - clamp(player.launchT / player.launchDur, 0, 1);
    pose.rigY = 0.46 - 0.3 * c;
    pose.rigX = -0.22 - 0.28 * c;
    pose.torsoX = -0.3; pose.headX = 0.45;
    pose.legLx = 1.0 + 0.3 * c; pose.kneeL = -1.85 - 0.3 * c;
    pose.legRx = 0.85 + 0.3 * c; pose.kneeR = -1.65 - 0.3 * c;
    pose.armLx = -0.9; pose.armRx = -0.9; pose.armLz = -0.45; pose.armRz = 0.45; pose.elbL = 0.5; pose.elbR = 0.5;
  } else if (player.grounded) {
    const hsp = Math.hypot(v.x, v.z);
    if (hsp > 4) {
      runPhase += dt * (4 + hsp * 0.55);
      const s = Math.sin(runPhase), c = Math.cos(runPhase);
      pose.rigX = -0.28;
      pose.legLx = s * 0.95; pose.kneeL = -Math.max(0.12, 1.05 * Math.max(0, c));
      pose.legRx = -s * 0.95; pose.kneeR = -Math.max(0.12, 1.05 * Math.max(0, -c));
      pose.armLx = -s * 0.95; pose.armRx = s * 0.95; pose.elbL = 1.1; pose.elbR = 1.1;
      pose.torsoX = -0.12;
    } else {
      pose.rigY = 0.46 + Math.sin(state.t * 1.8) * 0.012;
      pose.elbL = 0.32; pose.elbR = 0.32;
    }
  } else {
    // free flight: dive-bomb vs rising flow
    const fall = clamp(-v.y / 38, 0, 1);
    const rise = clamp(v.y / 20, 0, 1);
    if (fall > 0.15) {
      pose.rigX = -0.32 - fall * 0.78;
      pose.torsoX = -0.15; pose.headX = 0.65;
      pose.legLx = -0.22 - fall * 0.2; pose.kneeL = -0.25;
      pose.legRx = 0.14; pose.kneeR = -0.5 - fall * 0.3;
      pose.armLx = -0.75 - (1 - fall) * 0.35; pose.armRx = -0.75;
      pose.armLz = -0.75; pose.armRz = 0.75; pose.elbL = 0.25; pose.elbR = 0.25;
    } else {
      pose.rigX = -0.2 - rise * 0.15;
      pose.headX = 0.2;
      pose.legLx = 0.35; pose.kneeL = -0.8; pose.legRx = -0.3; pose.kneeR = -0.35;
      pose.armLx = -0.35; pose.armRx = -0.25;
      pose.armLz = -0.85; pose.armRz = 0.85; pose.elbL = 0.55; pose.elbR = 0.55;
    }
  }

  // landing squash
  if (player.landPulse > 0) {
    const lp = player.landPulse;
    pose.rigY -= lp * 0.26;
    pose.kneeL -= lp * 0.9; pose.kneeR -= lp * 0.9;
    pose.legLx += lp * 0.5; pose.legRx += lp * 0.5;
  }

  const rate = 12;
  const tr = (state.phase === 'playing' && !state.paused) ? player.trick : null;
  if (tr) {
    const k = clamp(tr.t / tr.dur, 0, 1);
    const ang = easeInOut(k) * Math.PI * 2;
    if (tr.kind === 0) { u.rig.rotation.x = -ang; u.rig.rotation.z = damp(u.rig.rotation.z, 0, 10, dt); u.rig.rotation.y = damp(u.rig.rotation.y, 0, 10, dt); }
    else if (tr.kind === 1) { u.rig.rotation.z = ang; u.rig.rotation.x = damp(u.rig.rotation.x, 0, 10, dt); u.rig.rotation.y = damp(u.rig.rotation.y, 0, 10, dt); }
    else { u.rig.rotation.y = ang; u.rig.rotation.x = damp(u.rig.rotation.x, 0, 10, dt); u.rig.rotation.z = damp(u.rig.rotation.z, 0, 10, dt); }
    pose.legLx = 1.3; pose.kneeL = -2.0; pose.legRx = 1.3; pose.kneeR = -2.0;
    pose.armLx = 0.6; pose.armRx = 0.6; pose.armLz = 0.5; pose.armRz = -0.5; pose.elbL = 1.4; pose.elbR = 1.4;
  } else {
    // wrap any full-turn rotations back to 0 cleanly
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

  // arms via quaternions (right arm aims at web anchor)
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
      tmpArmQ.setFromUnitVectors(DOWN, tmpV1);
      u.armR.quaternion.slerp(tmpArmQ, 1 - Math.exp(-dt * 18));
    }
  } else {
    tmpArmE.set(pose.armRx, 0, pose.armRz);
    tmpArmQ.setFromEuler(tmpArmE);
    u.armR.quaternion.slerp(tmpArmQ, 1 - Math.exp(-dt * 12));
  }
}

function updateWorld(dt, focus) {
  sky.position.copy(camera.position);
  skyMat.uniforms.uTime.value = state.t;
  sunSprite.position.copy(camera.position).addScaledVector(sunDir, 1150);
  sunLight.position.set(focus.x + sunDir.x * 160, focus.y + sunDir.y * 160, focus.z + sunDir.z * 160);
  sunLight.target.position.copy(focus);
  rim.position.set(focus.x - sunDir.x * 120, focus.y + 60, focus.z - sunDir.z * 120);
  rim.target.position.copy(focus);

  // ring bob / pulse / gentle respawn (toys stay available)
  const t = state.t;
  const pcx = Math.round(focus.x / CELL), pcz = Math.round(focus.z / CELL);
  for (const rec of cells.values()) {
    if (!rec.rings.length) continue;
    if (Math.abs(rec.ix - pcx) > 3 || Math.abs(rec.iz - pcz) > 3) continue;
    for (const ring of rec.rings) {
      if (ring.passed) {
        if (ring.respawnT > 0) {
          ring.respawnT -= dt;
          if (ring.respawnT <= 0) { ring.passed = false; ring.mesh.visible = true; }
        }
        continue;
      }
      ring.mesh.position.y = ring.baseY + Math.sin(t * 1.5 + ring.phase) * 1.3;
      const s = 1 + Math.sin(t * 3.1 + ring.phase) * 0.05;
      ring.mesh.scale.set(s, s, s);
    }
  }

  // shockwave ring expansion
  if (shockT > 0) {
    shockT -= dt * 2.8;
    if (shockT <= 0) { shock.visible = false; shockT = 0; }
    else {
      const k = 1 - shockT;
      const s = 1.2 + k * 11;
      shock.scale.set(s, s, s);
      shockMat.opacity = shockT * 0.5;
    }
  }

  // soft wind streak particles ahead of the hero
  if (state.phase === 'playing' && !state.paused) {
    const v = player.vel, sp = v.length();
    if (sp > 28) {
      camRight.setFromMatrixColumn(camera.matrixWorld, 0);
      camUp.setFromMatrixColumn(camera.matrixWorld, 1);
      for (let k = 0; k < 2; k++) {
        const ahead = 12 + Math.random() * 26;
        const rx = (Math.random() - 0.5) * 18, ry = (Math.random() - 0.5) * 10;
        const wx = player.pos.x + camDir.x * ahead + camRight.x * rx + camUp.x * ry;
        const wy = player.pos.y + camRight.y * rx + camUp.y * ry;
        const wz = player.pos.z + camDir.z * ahead + camRight.z * rx + camUp.z * ry;
        spawnParticle(wx, wy, wz, -v.x * 0.22, -v.y * 0.22, -v.z * 0.22, 0.75, 0.9, 1.0, 0.26, 0, 0);
      }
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
  const inten = clamp((speed - 14) / 40, 0, 1);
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
    c.strokeStyle = `rgba(255,246,230,${(0.04 + 0.26 * inten) * fade})`;
    c.lineWidth = s.w * (0.6 + inten);
    c.beginPath();
    c.moveTo(cx + ca * r0, cy + sa * r0);
    c.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len));
    c.stroke();
  }
}

/* ------------------------------ HUD ------------------------------------ */
const last = { d: -1, kmh: -1, combo: -1, score: -1, time: -1, mode: '', bs: -1 };
let hintShown = false;

function updateHUD(dt) {
  const attack = state.mode === 'attack';
  const d = Math.round(state.distance);
  if (d !== last.d) { el.dist.textContent = d.toLocaleString('ko-KR') + ' m'; last.d = d; }
  const kmh = Math.round(player.vel.length() * 3.6);
  if (kmh !== last.kmh) {
    el.speedNum.textContent = kmh;
    el.speedFill.style.width = clamp(kmh / (MAX_SPEED * 3.6) * 100, 0, 100).toFixed(1) + '%';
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
  el.btnZip.classList.toggle('cool', player.zipCooldown > 0.05);
  el.btnTrick.classList.toggle('cool', player.trickCooldown > 0.05 || player.mode !== 'free');
  el.btnLaunch.classList.toggle('ready', perchLocked);

  if (state.phase === 'playing' && !state.paused) {
    state.hintT += dt;
    if (state.hintT < 7.5) { if (!hintShown) hintShown = true; el.hint.classList.add('show'); }
    else if (el.hint.classList.contains('show')) el.hint.classList.remove('show');
  } else if (el.hint.classList.contains('show')) {
    el.hint.classList.remove('show');
  }
}

function showReticle() {
  if (state.phase !== 'playing' || state.paused) { el.reticle.classList.add('hidden'); return; }
  let pt = null, lock = false;
  if (player.mode === 'swing' || player.mode === 'zip') {
    if (findAttachPoint(reticlePt)) { pt = reticlePt; }
  }
  if (!pt && perchLocked) { pt = perchPt; lock = true; }
  if (!pt) { el.reticle.classList.add('hidden'); hasReticlePt = false; return; }
  hasReticlePt = true;
  proj.copy(pt).project(camera);
  if (proj.z < 1 && proj.x > -1.02 && proj.x < 1.02 && proj.y > -1.02 && proj.y < 1.02) {
    el.reticle.style.left = ((proj.x * 0.5 + 0.5) * 100).toFixed(2) + '%';
    el.reticle.style.top = ((-proj.y * 0.5 + 0.5) * 100).toFixed(2) + '%';
    el.reticle.classList.remove('hidden');
    el.reticle.classList.toggle('swing', !lock && player.mode === 'swing');
    el.reticle.classList.toggle('lock', lock);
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
  player.rope = 0; player.zipT = 0; player.zipCooldown = 0;
  player.combo = 0; player.comboT = 0; player.rollInput = 0; player.fovKick = 0;
  player.attachCooldown = 0; player.lastAnchorT = 0; player.swingCount = 0; player.wallHits = 0;
  player.wall = null; player.wallRunCooldown = 0; player.wallStepT = 0;
  player.trick = null; player.trickCooldown = 0;
  player.launchT = 0; player.skimT = 0; player.landPulse = 0; player.grounded = false;
  state.startZ = sz; state.distance = 0;
  state.flash = 0; state.shake = 0; state.hitstopT = 0;
  state.score = 0; state.timeLeft = ATTACK_DUR; state.result = null;
  perchLocked = false;
  camDir.set(0, 0, -1);
  cam.init = false;
  last.d = -1; last.kmh = -1; last.combo = -1; last.score = -1; last.time = -1; last.mode = '';
  pointerHeld = false; spaceHeld = false;
  lastGenKey = '';
  updateCells(tmpV1.set(sx, 0, sz - 24));
}

function isTouchLayout() {
  return (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || window.innerWidth <= 820;
}
function setupActionButtons() {
  el.actions.classList.toggle('show', isTouchLayout());
}

function startGame(mode) {
  if (typeof mode === 'string') state.mode = mode;
  if (state.phase === 'playing' && !state.paused && el.title.classList.contains('hidden')) {
    // restarting from pause/result: fall through to reset
  }
  state.phase = 'playing';
  state.paused = false;
  el.title.classList.add('hidden');
  el.pause.classList.add('hidden');
  el.result.classList.add('hidden');
  el.hud.classList.remove('hidden');
  SFX.init(); SFX.resume(); SFX.ui();
  player.pos.set(0, 40, state.titleZ - 40);
  resetRun();
  hero.visible = true;
  state.hintT = 0; hintShown = false;
  el.hint.classList.add('show');
  setupActionButtons();
  fovNow = 65; rollNow = 0;
  updatePerchLock();
}

function setPaused(p) {
  if (state.phase !== 'playing') return;
  if (state.paused === p) return;
  state.paused = p;
  el.pause.classList.toggle('hidden', !p);
  if (p) {
    pointerHeld = false; spaceHeld = false;
    keys.left = keys.right = keys.up = keys.down = false;
    if (player.mode === 'swing') releaseSwing();
  }
  SFX.init(); SFX.resume(); SFX.ui();
}

function toggleZen() {
  state.zen = !state.zen;
  document.body.classList.toggle('zen', state.zen);
  el.btnZen.classList.toggle('on', state.zen);
  SFX.init(); SFX.ui();
}

function endAttack() {
  if (state.phase !== 'playing' || state.mode !== 'attack') return;
  if (player.mode === 'swing') releaseSwing();
  state.phase = 'result';
  state.paused = false;
  perchLocked = false;
  pointerHeld = false; spaceHeld = false;
  el.reticle.classList.add('hidden');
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
  SFX.medal(tier);
}

/* ------------------------------ input ---------------------------------- */
function pressSwing() {
  if (state.phase !== 'playing' || state.paused) return;
  if (player.mode === 'swing' || player.mode === 'zip' || player.mode === 'wallrun' || player.mode === 'launch') return;
  player.attachCooldown = 0;
  tryAttach();
}

function onReleaseAll() {
  if (player.mode === 'swing') releaseSwing();
}

canvas.addEventListener('pointerdown', (e) => {
  if (state.phase !== 'playing' || state.paused) return;
  SFX.init(); SFX.resume();
  if (e.pointerType === 'mouse' && e.button === 2) { doZip(); return; }
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  pointerHeld = true;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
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
  if (state.phase === 'playing' && !state.paused) onReleaseAll();
});

window.addEventListener('keydown', (e) => {
  if (state.phase === 'title') {
    if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); startGame('free'); }
    else if (e.code === 'KeyT') cycleTod();
    return;
  }
  if (state.phase === 'result') {
    if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); startGame('attack'); }
    else if (e.code === 'Escape') startGame('free');
    return;
  }
  if (e.code === 'Escape' || (e.code === 'Slash' && e.shiftKey)) {
    e.preventDefault();
    if (!e.repeat) setPaused(!state.paused);
    return;
  }
  if (state.paused) {
    if (e.code === 'KeyR' && !e.repeat) { setPaused(false); resetRun(); }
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
    case 'KeyF':
      e.preventDefault();
      if (!e.repeat) doPointLaunch();
      break;
    case 'KeyQ': if (!e.repeat) { e.preventDefault(); doTrick(0); } break;
    case 'KeyE': if (!e.repeat) { e.preventDefault(); doTrick(1); } break;
    case 'KeyT': if (!e.repeat) cycleTod(); break;
    case 'KeyH': if (!e.repeat) toggleZen(); break;
    case 'KeyM': if (!e.repeat) toggleMute(); break;
    case 'KeyR': if (!e.repeat) resetRun(); break;
    case 'KeyW': case 'ArrowUp': e.preventDefault(); keys.up = true; break;
    case 'KeyS': case 'ArrowDown': e.preventDefault(); keys.down = true; break;
    case 'KeyA': case 'ArrowLeft': e.preventDefault(); keys.left = true; break;
    case 'KeyD': case 'ArrowRight': e.preventDefault(); keys.right = true; break;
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
  el.btnMute.classList.toggle('on', SFX.muted);
}
el.btnMute.addEventListener('click', () => toggleMute());
el.btnReset.addEventListener('click', () => { if (state.phase === 'playing') resetRun(); });
el.btnZip.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); SFX.init(); SFX.resume(); doZip(); });
el.btnTrick.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); SFX.init(); SFX.resume(); doTrick(null); });
el.btnLaunch.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); SFX.init(); SFX.resume(); doPointLaunch(); });
el.reticle.addEventListener('pointerdown', (e) => {
  e.preventDefault(); e.stopPropagation();
  SFX.init(); SFX.resume();
  doPointLaunch();
});
el.btnTod.addEventListener('click', () => cycleTod());
el.btnPause.addEventListener('click', () => setPaused(true));
el.btnZen.addEventListener('click', () => toggleZen());
el.btnPlay.addEventListener('click', () => { startGame('free'); });
el.btnModeScore.addEventListener('click', () => { startGame('attack'); });
for (const c of el.todChips) {
  c.addEventListener('click', () => { SFX.init(); SFX.resume(); applyTod(c.dataset.tod); SFX.ui(); });
}
el.btnResume.addEventListener('click', () => setPaused(false));
el.btnPRestart.addEventListener('click', () => { setPaused(false); resetRun(); });
el.btnPFree.addEventListener('click', () => { startGame('free'); });
el.btnPScore.addEventListener('click', () => { startGame('attack'); });
el.btnRetry.addEventListener('click', () => { startGame('attack'); });
el.btnFreeOut.addEventListener('click', () => { startGame('free'); });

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
  if (state.phase !== 'title') setupActionButtons();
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
    updateCells(genCenter);
    updateTraffic(dt, genCenter);
    updateWorld(dt, genCenter);
    updateWeb();
    updateParticles(dt);
    drawSpeedLines(0);
  } else if (state.phase === 'result') {
    updateCells(player.pos);
    updateTraffic(dt, player.pos);
    updateWorld(dt, player.pos);
    updateHero(dt);
    updateWeb();
    updateParticles(dt);
    drawSpeedLines(0);
  } else {
    if (!state.paused) {
      if (player.mode === 'launch') {
        player.launchT -= dt;
        if (player.launchT <= 0) finishLaunch();
      }
      if (state.hitstopT > 0) {
        state.hitstopT -= dt;
      } else if (state.phase === 'playing') {
        stepPhysics(dt);
      }
      if (state.mode === 'attack' && state.phase === 'playing') {
        state.timeLeft -= dt;
        if (state.timeLeft <= 0) { state.timeLeft = 0; endAttack(); }
      }
      if (state.phase === 'playing') {
        const distNow = Math.max(0, state.startZ - player.pos.z);
        if (distNow > state.distance) state.distance = distNow;
        if (state.distance > state.best) {
          state.best = state.distance;
          bestSaveT += dt;
          if (bestSaveT > 0.8) { bestSaveT = 0; persistBest(); }
        }
        updatePerchLock();
      }
    }
    if (state.phase === 'playing') {
      if (!state.paused) updatePlayCamera(dt);
      genCenter.copy(player.pos).addScaledVector(camDir, 24);
      genCenter.y = 0;
      updateCells(genCenter);
      updateTraffic(dt, player.pos);
      updateWorld(dt, player.pos);
      updateHero(dt);
      updateWeb();
      updateParticles(dt);
      if (frameNo % 2 === 0) showReticle();
      updateHUD(dt);
      SFX.updateWind(state.paused ? 0 : player.vel.length());
      drawSpeedLines(state.paused ? 0 : player.vel.length());
    }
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
applyTod('sunset');
updateTodUI();
updateTitleCamera(0);
updateCells(genCenter);
setupActionButtons();
requestAnimationFrame(frame);

window.__WEB_SWINGER__ = {
  state, player, cells, hero, TOD_ORDER, TODS,
  start: startGame, reset: resetRun, zip: doZip, launch: doPointLaunch, trick: doTrick,
  setTod: (n) => { applyTod(n); SFX.init(); SFX.ui(); },
  cycleTod,
  togglePause: () => setPaused(!state.paused),
  setZen: (v) => { if (!!v !== state.zen) toggleZen(); },
  setPaused,
  endAttack,
  audio() { return SFX.ctx ? { state: SFX.ctx.state, muted: SFX.muted, pad: !!SFX.padGain, padTimer: !!SFX.padTimer } : null; },
  get speed() { return player.vel.length(); },
  get perch() { return { locked: perchLocked, x: perchPt.x, y: perchPt.y, z: perchPt.z }; },
  findPerch: () => { const v = new THREE.Vector3(); const ok = findPerch(v); return ok ? { x: v.x, y: v.y, z: v.z } : null; },
  tp(x, y, z, vx, vy, vz) {
    player.pos.set(x, y, z);
    player.vel.set(vx || 0, vy || 0, vz || 0);
    player.mode = 'free'; player.trick = null; player.wall = null; player.rope = 0;
    player.trickCooldown = 0; player.wallRunCooldown = 0; player.attachCooldown = 0.35; player.zipCooldown = 0;
    player.grounded = false; player.launchT = 0;
    camDir.set(vx || 0, 0, (vz == null ? -1 : vz));
    const l = Math.hypot(camDir.x, camDir.z) || 1;
    camDir.x /= l; camDir.z /= l;
    cam.init = false;
  },
  info() {
    return {
      phase: state.phase, paused: state.paused, mode: state.mode, tod: state.tod, zen: state.zen,
      score: Math.round(state.score), timeLeft: +state.timeLeft.toFixed(2), combo: player.combo,
      pmode: player.mode, speed: +player.vel.length().toFixed(2), x: +player.pos.x.toFixed(1), y: +player.pos.y.toFixed(1), z: +player.pos.z.toFixed(1),
      vy: +player.vel.y.toFixed(1), rope: +player.rope.toFixed(1), wallHits: player.wallHits || 0,
      perch: perchLocked, trick: player.trick ? player.trick.kind : -1, trickT: player.trick ? +player.trick.t.toFixed(2) : -1,
      distance: +state.distance.toFixed(1), best: +state.best.toFixed(1), bestScore: Math.round(state.bestScore), bestAttack: Math.round(state.bestAttack),
      heroVisible: hero.visible, fov: +camera.fov.toFixed(1)
    };
  }
};
})();
