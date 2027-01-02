/* =========================================================================
   WEB SWINGER 3.0 — ws-core.js
   Renderer · procedural HDRI sky + PMREM IBL · time-of-day · HDR post FX
   (Unreal-style bloom chain · screen-space volumetric god rays ·
    speed-linked radial motion blur · FXAA · ACES filmic + color grading)
   ========================================================================= */
(function () {
'use strict';
const THREE = window.THREE;
if (!THREE) return;
const WS = window.WS3 = window.WS3 || {};

/* ------------------------------ constants ------------------------------ */
/* v3.1 avenue layout — the asphalt carriageway (차도, curb-to-curb) is exactly 15 m:
   15 m roadway + 5–7.5 m sidewalk each side → 25–30 m building-to-building avenue,
   68 m block pitch (was 64 m, 16 m roadway, ~0.5–6 m sidewalk). */
WS.CELL = 68;
WS.RADIUS = 4;
WS.DESPAWN = 6;
WS.ROAD_W = 15;                              // carriageway width, curb to curb (m)
WS.ROAD_HALF = WS.ROAD_W / 2;                // 7.5 m from the centre line to each curb
WS.LANE_W = WS.ROAD_W / 4;                   // 3.75 m lanes (two each way)
WS.SIDEWALK_W = 5;                           // minimum curb → building-face sidewalk (m)
WS.LOT_W = WS.CELL - 2 * (WS.ROAD_HALF + WS.SIDEWALK_W); // 43 m buildable lot per block
WS.LAMP_OFF = WS.ROAD_HALF + 1.5;            // streetlamps / signals 1.5 m behind the curb (9.0 m)
WS.LOBBY_H = 4.4;
WS.TILE_W = 24; WS.TILE_H = 25.6;
WS.GROUND_TILES = 64;
WS.GRAV = 35;
WS.MAX_SPEED = 94;

/* ------------------------------ utils ---------------------------------- */
const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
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
const rawCol = (r, g, b) => new THREE.Color(r, g, b);
Object.assign(WS, { clamp, lerp, damp, smoothstep, lerpAngle, easeInOut, easeOut, hash2, rngFrom, makeCanvas, rawCol });

/* ------------------------------ renderer ------------------------------- */
const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, alpha: false });
} catch (err) {
  WS.glError = err;
  return;
}
WS.renderer = renderer;
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.NoToneMapping;          // tone mapping done in the HDR grade pass
renderer.outputColorSpace = THREE.SRGBColorSpace;      // final pass encodes sRGB itself
renderer.autoClear = false;
renderer.debug.checkShaderErrors = true;
WS.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
WS.isWebGL2 = !!renderer.capabilities.isWebGL2;
let hdrType = THREE.UnsignedByteType;
try {
  if (WS.isWebGL2 && (renderer.extensions.has('EXT_color_buffer_half_float') || renderer.extensions.has('EXT_color_buffer_float'))) hdrType = THREE.HalfFloatType;
} catch (e) { /* keep byte */ }
WS.HDRType = hdrType;
WS.hdrOk = hdrType === THREE.HalfFloatType;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xf39a5e, 70, 460);
const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.3, 3600);
WS.scene = scene; WS.camera = camera;

/* ------------------------------ time-of-day presets -------------------- */
/* sky values are authored in display-referred space and converted to linear
   HDR inside the sky shader; grade runs after ACES in the final pass.        */
const TODS = {
  day: {
    icon: '☀️', label: 'DAY', short: '낮',
    sky: { top: [0.07, 0.28, 0.72], mid: [0.24, 0.53, 0.90], hor: [0.70, 0.86, 0.97], low: [0.52, 0.65, 0.78], haze: [0.80, 0.89, 0.96], sunCol: [1.0, 0.95, 0.84], sunGlow: 0.8, cloud: 1.0, star: 0.0, disc: 2.6 },
    sunDir: [-0.32, 0.72, -0.5],
    sunSprite: { color: 0xfff8e8, opacity: 0.5, scale: 300 },
    hemi: { sky: 0xe4f2ff, ground: 0x98a4bc, int: 1.25 },
    sun: { color: 0xfff3df, int: 2.55 }, rim: { color: 0xbdd4ff, int: 0.5 },
    fog: { color: 0xc4ddf2, near: 95, far: 640 },
    exposure: 1.06,
    facade: { tint: 0xffffff, tintK: 1.1, emissive: 0xffd9a0, int: 0.045, envInt: 0.66 },
    roof: 0x8b90a4, trim: 0x7d8298, lobby: 0x9094a0, lobbyInt: 0.12, dark: 0x2a2d3a,
    ground: { tint: 0xd7e4f2, wet: 0.62, refl: 0.42, spec: 0.35, amb: 0.95 },
    lamp: 0xb9c2d0, lampGlow: 0.0, ringHalo: 0.05, sign: 0.55, signHalo: 0.0, carF: [0.55, 0.55, 0.55], carR: [0.55, 0.12, 0.08],
    bloom: { threshold: 1.15, strength: 0.24, radius: 0.72 },
    rays: { strength: 0.42, threshold: 1.4, color: [1.0, 0.95, 0.84] },
    grade: { lift: [0.012, 0.008, 0.004], gamma: [1.0, 1.0, 1.0], gain: [1.0, 1.0, 1.0], contrast: 1.06, sat: 1.08, shadowTint: [0.0, 0.012, 0.034], highTint: [0.028, 0.018, 0.0], vignette: 0.24 }
  },
  sunset: {
    icon: '🌇', label: 'GOLDEN HOUR', short: '노을',
    sky: { top: [0.05, 0.06, 0.24], mid: [0.44, 0.23, 0.46], hor: [1.0, 0.62, 0.35], low: [0.22, 0.115, 0.19], haze: [0.95, 0.60, 0.37], sunCol: [1.0, 0.56, 0.27], sunGlow: 1.0, cloud: 0.2, star: 0.0, disc: 3.4 },
    sunDir: [-0.36, 0.135, -1],
    sunSprite: { color: 0xffe6c8, opacity: 0.55, scale: 500 },
    hemi: { sky: 0xffc89a, ground: 0x3a3054, int: 0.98 },
    sun: { color: 0xffae5e, int: 2.0 }, rim: { color: 0x9a7dff, int: 0.55 },
    fog: { color: 0xf39a5e, near: 70, far: 440 },
    exposure: 1.0,
    facade: { tint: 0xffffff, emissive: 0xffb466, int: 0.46, envInt: 0.5 },
    roof: 0x4d4759, trim: 0x403a52, lobby: 0xf2e2cf, lobbyInt: 1.25, dark: 0x1a1c28,
    ground: { tint: 0xf2e2d2, wet: 0.74, refl: 0.52, spec: 0.75, amb: 0.85 },
    lamp: 0xffdca6, lampGlow: 1.0, ringHalo: 0.3, sign: 1.15, signHalo: 0.16, carF: [3.4, 2.8, 1.5], carR: [3.6, 0.5, 0.25],
    bloom: { threshold: 1.22, strength: 0.3, radius: 0.74 },
    rays: { strength: 0.72, threshold: 1.2, color: [1.0, 0.62, 0.32] },
    grade: { lift: [0.022, 0.006, -0.012], gamma: [1.0, 0.99, 1.01], gain: [1.04, 1.0, 0.96], contrast: 1.08, sat: 1.12, shadowTint: [0.012, 0.0, 0.036], highTint: [0.036, 0.018, 0.0], vignette: 0.30 }
  },
  night: {
    icon: '🌙', label: 'NIGHT', short: '밤',
    sky: { top: [0.004, 0.008, 0.045], mid: [0.020, 0.040, 0.15], hor: [0.10, 0.125, 0.30], low: [0.02, 0.028, 0.08], haze: [0.07, 0.095, 0.23], sunCol: [0.42, 0.55, 0.9], sunGlow: 0.55, cloud: 0.06, star: 1.0, disc: 2.2 },
    sunDir: [0.42, 0.42, -0.80],
    sunSprite: { color: 0xcfe0ff, opacity: 0.55, scale: 240 },
    hemi: { sky: 0x8692cc, ground: 0x1e2038, int: 1.25 },
    sun: { color: 0xb4c2ff, int: 2.0 }, rim: { color: 0x7a68ff, int: 1.0 },
    fog: { color: 0x0e1532, near: 55, far: 420 },
    exposure: 1.24,
    facade: { tint: 0xb6b6da, tintK: 1.8, emissive: 0xffc27a, int: 1.55, envInt: 1.35 },
    roof: 0x232840, trim: 0x1c2036, lobby: 0xe6d0b2, lobbyInt: 1.9, dark: 0x0b0d16,
    ground: { tint: 0x9ba4cc, wet: 1.0, refl: 1.0, spec: 1.2, amb: 0.8 },
    lamp: 0xffe2a0, lampGlow: 1.9, ringHalo: 0.42, sign: 1.6, signHalo: 0.55, carF: [5.5, 5.2, 4.4], carR: [5.2, 0.55, 0.3],
    bloom: { threshold: 1.0, strength: 0.55, radius: 0.76 },
    rays: { strength: 0.4, threshold: 1.05, color: [0.5, 0.62, 1.0] },
    grade: { lift: [-0.004, 0.0, 0.018], gamma: [1.0, 1.0, 1.02], gain: [0.98, 1.0, 1.05], contrast: 1.1, sat: 1.1, shadowTint: [0.0, 0.008, 0.04], highTint: [0.02, 0.016, 0.0], vignette: 0.34 }
  }
};
WS.TODS = TODS;
const TOD_ORDER = ['day', 'sunset', 'night'];
WS.TOD_ORDER = TOD_ORDER;

/* ------------------------------ HDRI sky ------------------------------- */
const skyU = {
  uTop: { value: rawCol(0.06, 0.06, 0.24) },
  uMid: { value: rawCol(0.48, 0.22, 0.42) },
  uHor: { value: rawCol(1.0, 0.60, 0.33) },
  uLow: { value: rawCol(0.24, 0.12, 0.20) },
  uHaze: { value: rawCol(0.95, 0.60, 0.37) },
  uSunDir: { value: new THREE.Vector3(-0.36, 0.135, -1).normalize() },
  uSunCol: { value: rawCol(1.0, 0.55, 0.26) },
  uSunGlow: { value: 1.0 },
  uCloud: { value: 0.0 },
  uStar: { value: 0.0 },
  uTime: { value: 0 },
  uEnv: { value: 0.0 },
  uDisc: { value: 3.0 }
};
const SKY_VERT = `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const SKY_FRAG = `
  varying vec3 vDir;
  uniform vec3 uTop, uMid, uHor, uLow, uHaze, uSunDir, uSunCol;
  uniform float uCloud, uStar, uTime, uSunGlow, uEnv, uDisc;
  float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.55;
    for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.07 + vec2(11.3, 7.1); a *= 0.5; }
    return s;
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 sd3 = normalize(uSunDir);
    // ---- display-referred atmospheric gradient ----
    vec3 col = mix(uHor, uMid, smoothstep(0.0, 0.22, h));
    col = mix(col, uTop, smoothstep(0.14, 0.74, h));
    col = mix(uLow, col, smoothstep(-0.10, 0.015, h));
    float sd = max(dot(d, sd3), 0.0);
    // Rayleigh/Mie-inspired forward scattering around the sun
    float az = max(dot(normalize(vec3(d.x, 0.0001, d.z)), normalize(vec3(sd3.x, 0.0001, sd3.z))), 0.0);
    col += uSunCol * pow(az, 4.0) * (1.0 - smoothstep(0.0, 0.34, abs(h))) * 0.2 * uSunGlow;
    col += uSunCol * (pow(sd, 7.0) * 0.16 + pow(sd, 48.0) * 0.42) * uSunGlow;
    // horizon haze that meets the fog colour
    float haze = 1.0 - smoothstep(-0.02, 0.18, h);
    col = mix(col, uHaze, haze * haze * 0.62);
    // volumetric-looking cloud wisps
    if (uCloud > 0.001 && h > -0.02) {
      float hh = max(h, 0.0) + 0.2;
      vec2 cuv = d.xz / hh * 0.82 + vec2(uTime * 0.0045, uTime * 0.0012);
      float n = fbm(cuv * 1.15);
      float n2 = fbm(cuv * 2.9 + vec2(3.1, 1.7));
      float band = smoothstep(-0.01, 0.17, h) * (1.0 - smoothstep(0.5, 0.95, h));
      float c = smoothstep(0.42, 0.74, n) * band * uCloud;
      float lit = smoothstep(0.36, 0.8, n2) * 0.6 + 0.4;
      vec3 cc = mix(vec3(0.78, 0.85, 0.98), vec3(1.0, 0.99, 0.95), lit);
      cc = mix(cc, uSunCol * 1.25 + 0.2, pow(sd, 3.0) * 0.45 * uSunGlow);
      col = mix(col, cc, clamp(c, 0.0, 1.0));
    }
    // ---- convert to linear HDR ----
    vec3 lin = pow(max(col, vec3(0.0)), vec3(2.2));
    // HDR sun / moon disc + hot inner corona (feeds bloom + IBL speculars)
    float disc = pow(sd, 2400.0) * uDisc * mix(1.0, 2.4, uEnv)
               + pow(sd, 420.0) * 0.55 * mix(1.0, 1.8, uEnv);
    lin += uSunCol * disc * uSunGlow;
    // stars + milky dust at night
    if (uStar > 0.001 && h > 0.02) {
      vec3 g = floor(d * 260.0);
      float rnd = fract(sin(dot(g, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      float tw = 0.62 + 0.38 * sin(uTime * 2.4 + rnd * 80.0);
      lin += vec3(0.8, 0.88, 1.0) * step(0.9962, rnd) * tw * uStar * smoothstep(0.03, 0.22, h) * 1.5;
      float dust = fbm(d.xz / max(h, 0.06) * 3.0) * 0.035 * uStar * smoothstep(0.08, 0.5, h);
      lin += vec3(0.35, 0.45, 0.9) * dust;
    }
    // dithering to prevent banding in the smooth gradient
    lin += (hash21(gl_FragCoord.xy * 0.713) - 0.5) * 0.0035;
    gl_FragColor = vec4(max(lin, vec3(0.0)), 1.0);
  }`;

const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  uniforms: skyU, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 64, 32), skyMat);
sky.renderOrder = -10;
sky.frustumCulled = false;
scene.add(sky);

const sunDir = new THREE.Vector3(-0.36, 0.135, -1).normalize();
WS.skyMat = skyMat; WS.sky = sky; WS.sunDir = sunDir;

function makeSunTexture() {
  const c = makeCanvas(256, 256), g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0.0, 'rgba(255,236,190,1)');
  gr.addColorStop(0.14, 'rgba(255,212,148,1)');
  gr.addColorStop(0.24, 'rgba(255,165,92,0.78)');
  gr.addColorStop(0.52, 'rgba(255,120,62,0.22)');
  gr.addColorStop(1.0, 'rgba(255,110,60,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
  map: makeSunTexture(), color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false, opacity: 0.8, toneMapped: false
}));
sunSprite.scale.set(540, 540, 1);
sunSprite.renderOrder = -9;
scene.add(sunSprite);
WS.sunSprite = sunSprite;

const hemi = new THREE.HemisphereLight(0xffbe8c, 0x2d2544, 0.75);
scene.add(hemi);
const sunLight = new THREE.DirectionalLight(0xffb062, 2.8);
scene.add(sunLight); scene.add(sunLight.target);
const rim = new THREE.DirectionalLight(0x8f7bff, 0.6);
scene.add(rim); scene.add(rim.target);
WS.lights = { hemi, sun: sunLight, rim };

/* ------------------------------ PMREM IBL env -------------------------- */
const envU = {};
for (const k in skyU) envU[k] = { value: skyU[k].value.clone ? skyU[k].value.clone() : skyU[k].value };
envU.uEnv.value = 1.0;
const envSkyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  uniforms: envU, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG
});
const envScene = new THREE.Scene();
const envSky = new THREE.Mesh(new THREE.SphereGeometry(30, 48, 24), envSkyMat);
envScene.add(envSky);
const envRTs = {};
function syncSkyUniforms(T, env) {
  const U = env ? envU : skyU;
  const s = T.sky;
  U.uTop.value.setRGB(s.top[0], s.top[1], s.top[2]);
  U.uMid.value.setRGB(s.mid[0], s.mid[1], s.mid[2]);
  U.uHor.value.setRGB(s.hor[0], s.hor[1], s.hor[2]);
  U.uLow.value.setRGB(s.low[0], s.low[1], s.low[2]);
  U.uHaze.value.setRGB(s.haze[0], s.haze[1], s.haze[2]);
  U.uSunCol.value.setRGB(s.sunCol[0], s.sunCol[1], s.sunCol[2]);
  U.uSunGlow.value = s.sunGlow;
  U.uCloud.value = s.cloud;
  U.uStar.value = s.star;
  U.uDisc.value = s.disc || 3.0;
  U.uSunDir.value.set(T.sunDir[0], T.sunDir[1], T.sunDir[2]).normalize();
  if (env) U.uEnv.value = 1.0;
}
WS.bakeEnvs = function () {
  let pmrem;
  try { pmrem = new THREE.PMREMGenerator(renderer); } catch (e) { WS.envError = e; return; }
  const prevAuto = renderer.autoClear;
  renderer.autoClear = true;
  for (const name of TOD_ORDER) {
    syncSkyUniforms(TODS[name], true);
    envU.uTime.value = 0;
    try {
      const rt = pmrem.fromScene(envScene, 0.02, 0.1, 100);
      envRTs[name] = rt;
    } catch (e) { WS.envError = e; }
  }
  renderer.autoClear = prevAuto;
  try { pmrem.dispose(); } catch (e) { /* ignore */ }
  WS.envRTs = envRTs;
};
/* bake immediately so the very first frame already has IBL */
WS.bakeEnvs();

/* ------------------------------ TOD application ------------------------ */
WS.todHooks = [];
WS.applyTodCore = function (name) {
  const T = TODS[name];
  if (!T) return null;
  syncSkyUniforms(T, false);
  skyU.uEnv.value = 0.0;
  sunDir.set(T.sunDir[0], T.sunDir[1], T.sunDir[2]).normalize();
  sunSprite.material.color.setHex(T.sunSprite.color);
  sunSprite.material.opacity = T.sunSprite.opacity;
  sunSprite.scale.set(T.sunSprite.scale, T.sunSprite.scale, 1);
  hemi.color.setHex(T.hemi.sky); hemi.groundColor.setHex(T.hemi.ground); hemi.intensity = T.hemi.int;
  sunLight.color.setHex(T.sun.color); sunLight.intensity = T.sun.int;
  rim.color.setHex(T.rim.color); rim.intensity = T.rim.int;
  scene.fog.color.setHex(T.fog.color); scene.fog.near = T.fog.near; scene.fog.far = T.fog.far;
  if (envRTs[name]) scene.environment = envRTs[name].texture;
  if (WS.post) {
    const p = WS.post.p;
    p.exposure = T.exposure;
    p.bloomThreshold = T.bloom.threshold; p.bloomStrength = T.bloom.strength; p.bloomRadius = T.bloom.radius;
    p.raysStrength = T.rays.strength; p.raysThreshold = T.rays.threshold;
    p.raysColor[0] = T.rays.color[0]; p.raysColor[1] = T.rays.color[1]; p.raysColor[2] = T.rays.color[2];
    const g = T.grade;
    p.grade.lift[0] = g.lift[0]; p.grade.lift[1] = g.lift[1]; p.grade.lift[2] = g.lift[2];
    p.grade.gamma[0] = g.gamma[0]; p.grade.gamma[1] = g.gamma[1]; p.grade.gamma[2] = g.gamma[2];
    p.grade.gain[0] = g.gain[0]; p.grade.gain[1] = g.gain[1]; p.grade.gain[2] = g.gain[2];
    p.grade.contrast = g.contrast; p.grade.sat = g.sat;
    p.grade.shadowTint[0] = g.shadowTint[0]; p.grade.shadowTint[1] = g.shadowTint[1]; p.grade.shadowTint[2] = g.shadowTint[2];
    p.grade.highTint[0] = g.highTint[0]; p.grade.highTint[1] = g.highTint[1]; p.grade.highTint[2] = g.highTint[2];
    p.vignette = g.vignette;
  }
  for (const fn of WS.todHooks) { try { fn(T, name); } catch (e) { /* hook errors shouldn't break */ } }
  return T;
};

/* =======================================================================
   POST PROCESSING PIPELINE (HDR)
   ======================================================================= */
const FS_VERT = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const LUMA = 'vec3(0.2126, 0.7152, 0.0722)';

const fsScene = new THREE.Scene();
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
fsQuad.frustumCulled = false;
fsScene.add(fsQuad);
function fsMat(frag, uniforms) {
  return new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    vertexShader: FS_VERT, fragmentShader: frag, uniforms: uniforms
  });
}

/* ---- bright-pass prefilter (soft knee) ---- */
const brightMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee;
  vec3 pre(vec3 c) {
    float br = max(c.r, max(c.g, c.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 1e-4);
    float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
    return c * contrib;
  }
  void main() {
    vec3 c = pre(texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb)
           + pre(texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb)
           + pre(texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb)
           + pre(texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb);
    gl_FragColor = vec4(c * 0.25, 1.0);
  }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.0 }, uKnee: { value: 0.55 } });

/* ---- 9-tap tent downsample ---- */
const downMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tSrc; uniform vec2 uTexel;
  void main() {
    vec3 a = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
    vec3 b = texture2D(tSrc, vUv + uTexel * vec2( 0.0, -1.0)).rgb;
    vec3 c = texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
    vec3 d = texture2D(tSrc, vUv + uTexel * vec2(-1.0,  0.0)).rgb;
    vec3 e = texture2D(tSrc, vUv).rgb;
    vec3 f = texture2D(tSrc, vUv + uTexel * vec2( 1.0,  0.0)).rgb;
    vec3 g = texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
    vec3 h = texture2D(tSrc, vUv + uTexel * vec2( 0.0,  1.0)).rgb;
    vec3 i = texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
    vec3 col = e * 0.25 + (b + d + f + h) * 0.125 + (a + c + g + i) * 0.0625;
    gl_FragColor = vec4(col, 1.0);
  }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });

/* ---- tent upsample + accumulate ---- */
const upMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tLow, tHigh; uniform vec2 uTexel; uniform float uRadius, uHighW;
  void main() {
    vec3 up = texture2D(tLow, vUv + uTexel * vec2(-1.0, -1.0)).rgb
            + texture2D(tLow, vUv + uTexel * vec2( 0.0, -1.0)).rgb * 2.0
            + texture2D(tLow, vUv + uTexel * vec2( 1.0, -1.0)).rgb
            + texture2D(tLow, vUv + uTexel * vec2(-1.0,  0.0)).rgb * 2.0
            + texture2D(tLow, vUv).rgb * 4.0
            + texture2D(tLow, vUv + uTexel * vec2( 1.0,  0.0)).rgb * 2.0
            + texture2D(tLow, vUv + uTexel * vec2(-1.0,  1.0)).rgb
            + texture2D(tLow, vUv + uTexel * vec2( 0.0,  1.0)).rgb * 2.0
            + texture2D(tLow, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
    up /= 16.0;
    vec3 hi = texture2D(tHigh, vUv).rgb;
    gl_FragColor = vec4(hi * uHighW + up * uRadius, 1.0);
  }`, { tLow: { value: null }, tHigh: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1.0 }, uHighW: { value: 1.0 } });

/* ---- volumetric light mask (bright sky / sun only) ---- */
const raysMaskMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tSrc; uniform vec2 uTexel, uSunPos; uniform float uThreshold, uAspect;
  void main() {
    vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb
           + texture2D(tSrc, vUv + uTexel * vec2( 0.5, -0.5)).rgb
           + texture2D(tSrc, vUv + uTexel * vec2(-0.5,  0.5)).rgb
           + texture2D(tSrc, vUv + uTexel * vec2( 0.5,  0.5)).rgb;
    c *= 0.25;
    float lum = dot(c, ${LUMA});
    float m = max(lum - uThreshold, 0.0);
    vec2 d = vUv - uSunPos; d.x *= uAspect;
    float prox = exp(-dot(d, d) * 5.0);
    gl_FragColor = vec4(c * (m / max(lum, 1e-3)) * (0.3 + 0.7 * prox), 1.0);
  }`, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uSunPos: { value: new THREE.Vector2(0.5, 0.5) }, uThreshold: { value: 1.0 }, uAspect: { value: 1.0 } });

/* ---- radial god-ray march from the sun ---- */
const RAY_STEPS = 24;
const raysBlurMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tMask; uniform vec2 uSunPos; uniform float uDecay, uDensity;
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec2 delta = (vUv - uSunPos) * uDensity / float(${RAY_STEPS});
    float jitter = h21(gl_FragCoord.xy) - 0.5;
    vec2 uv = vUv - delta * jitter;
    vec3 acc = vec3(0.0);
    float illum = 1.0;
    for (int i = 0; i < ${RAY_STEPS}; i++) {
      uv -= delta;
      acc += texture2D(tMask, clamp(uv, vec2(0.001), vec2(0.999))).rgb * illum;
      illum *= uDecay;
    }
    gl_FragColor = vec4(acc / float(${RAY_STEPS}) * 4.2, 1.0);
  }`, { tMask: { value: null }, uSunPos: { value: new THREE.Vector2(0.5, 0.5) }, uDecay: { value: 0.955 }, uDensity: { value: 0.92 } });

/* ---- speed-linked radial motion blur ---- */
const MB_STEPS = 10;
const mbMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tSrc; uniform vec2 uCenter; uniform float uStrength, uAspect;
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec2 dir = vUv - uCenter;
    dir.x *= uAspect;
    float jitter = h21(gl_FragCoord.xy) - 0.5;
    vec3 acc = vec3(0.0); float wsum = 0.0;
    for (int i = 0; i < ${MB_STEPS}; i++) {
      float t = (float(i) + jitter) / float(${MB_STEPS - 1}) - 0.5;
      vec2 uv = vUv + dir * t * uStrength;
      uv.x = clamp(uv.x, 0.001, 0.999); uv.y = clamp(uv.y, 0.001, 0.999);
      float w = 1.0 - abs(t) * 0.75;
      acc += texture2D(tSrc, uv).rgb * w; wsum += w;
    }
    gl_FragColor = vec4(acc / wsum, 1.0);
  }`, { tSrc: { value: null }, uCenter: { value: new THREE.Vector2(0.5, 0.46) }, uStrength: { value: 0.0 }, uAspect: { value: 1.0 } });

/* ---- final composite: FXAA + bloom + god rays + CA + ACES + grade ---- */
const finalMat = fsMat(`
  varying vec2 vUv;
  uniform sampler2D tScene, tBloom, tRays;
  uniform vec2 uTexel; uniform float uAspect;
  uniform float uBloomStrength, uRaysStrength, uExposure;
  uniform vec3 uRaysColor;
  uniform float uCA, uCAStrength;
  uniform float uVignette, uGrain, uTime, uFxaa;
  uniform vec3 uLift, uGamma, uGain, uShadowTint, uHighTint;
  uniform float uContrast, uSat, uSaturation;

  const mat3 ACESInputMat = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 ACESOutputMat = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 RRTAndODTFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }
  vec3 aces(vec3 color) {
    color *= 0.6;
    color = ACESInputMat * color;
    color = RRTAndODTFit(color);
    color = ACESOutputMat * color;
    return clamp(color, 0.0, 1.0);
  }
  float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  vec3 srgb(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }
  vec3 fxaa(vec2 uv) {
    vec3 rgbM = texture2D(tScene, uv).rgb;
    float lumaM = dot(rgbM, ${LUMA});
    vec3 rgbNW = texture2D(tScene, uv + vec2(-1.0, -1.0) * uTexel).rgb;
    vec3 rgbNE = texture2D(tScene, uv + vec2( 1.0, -1.0) * uTexel).rgb;
    vec3 rgbSW = texture2D(tScene, uv + vec2(-1.0,  1.0) * uTexel).rgb;
    vec3 rgbSE = texture2D(tScene, uv + vec2( 1.0,  1.0) * uTexel).rgb;
    float lumaNW = dot(rgbNW, ${LUMA});
    float lumaNE = dot(rgbNE, ${LUMA});
    float lumaSW = dot(rgbSW, ${LUMA});
    float lumaSE = dot(rgbSE, ${LUMA});
    float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
    float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
    vec2 dir;
    dir.x = -((lumaNW + lumaNE) - (lumaSW + lumaSE));
    dir.y = ((lumaNW + lumaSW) - (lumaNE + lumaSE));
    float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.25 * 0.25, 1.0 / 128.0);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * uTexel;
    vec3 rgbA = 0.5 * (texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
    vec3 rgbB = rgbA * 0.5 + 0.25 * (texture2D(tScene, uv + dir * -0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
    float lumaB = dot(rgbB, ${LUMA});
    if (lumaB < lumaMin || lumaB > lumaMax) return rgbA;
    return rgbB;
  }
  void main() {
    vec2 uv = vUv;
    vec3 col;
    if (uFxaa > 0.5) col = fxaa(uv); else col = texture2D(tScene, uv).rgb;
    // chromatic aberration at peak speed: split channels radially
    if (uCA > 0.00001) {
      vec2 d = (uv - 0.5) * uCA;
      col.r = texture2D(tScene, uv + d).r;
      col.b = texture2D(tScene, uv - d).b;
    }
    // bloom + volumetric light
    col += texture2D(tBloom, uv).rgb * uBloomStrength;
    if (uRaysStrength > 0.0001) col += texture2D(tRays, uv).rgb * uRaysColor * uRaysStrength;
    // exposure + ACES filmic tone mapping
    col *= uExposure;
    col = aces(col);
    // color grading: lift / gamma / gain
    col = col * uGain + uLift * (1.0 - col);
    col = pow(max(col, vec3(0.0)), 1.0 / max(uGamma, vec3(0.05)));
    col = (col - 0.5) * uContrast + 0.5;
    float luma = dot(col, ${LUMA});
    col = mix(vec3(luma), col, uSat * uSaturation);
    // split toning
    col += uShadowTint * (1.0 - smoothstep(0.0, 0.55, luma));
    col += uHighTint * smoothstep(0.45, 1.0, luma);
    // vignette
    vec2 vv = (uv - 0.5) * vec2(1.0, mix(1.0, 0.82, step(1.0, uAspect)));
    float vig = 1.0 - smoothstep(0.28, 0.86, length(vv));
    col *= mix(1.0 - uVignette, 1.0, vig);
    col = clamp(col, 0.0, 1.0);
    // sRGB output + subtle film grain
    col = srgb(col);
    col += (h21(uv * 913.7 + fract(uTime) * 37.1) - 0.5) * uGrain;
    gl_FragColor = vec4(col, 1.0);
  }`, {
  tScene: { value: null }, tBloom: { value: null }, tRays: { value: null },
  uTexel: { value: new THREE.Vector2() }, uAspect: { value: 1.0 },
  uBloomStrength: { value: 0.5 }, uRaysStrength: { value: 0.7 }, uExposure: { value: 1.0 },
  uRaysColor: { value: new THREE.Vector3(1, 0.8, 0.6) },
  uCA: { value: 0 }, uCAStrength: { value: 0 }, uVignette: { value: 0.28 }, uGrain: { value: 0.018 }, uTime: { value: 0 }, uFxaa: { value: 1 },
  uLift: { value: new THREE.Vector3(0, 0, 0) }, uGamma: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
  uShadowTint: { value: new THREE.Vector3(0, 0, 0) }, uHighTint: { value: new THREE.Vector3(0, 0, 0) },
  uContrast: { value: 1.05 }, uSat: { value: 1.0 }, uSaturation: { value: 1.1 }
});

/* ---- presets ---- */
const PRESETS = {
  ULTRA: { dprCap: 2.0, renderScale: 1.0, maxPixels: 3.0e6, bloomLevels: 5, rays: true, raysDensity: 0.92, motionBlur: true, mbMax: 0.085, reflections: true, reflScale: 0.5, fxaa: true, anisotropy: 8, props: 1.0, motes: 1.0 },
  HIGH: { dprCap: 1.5, renderScale: 0.9, maxPixels: 1.9e6, bloomLevels: 4, rays: true, raysDensity: 0.92, motionBlur: true, mbMax: 0.07, reflections: true, reflScale: 0.4, fxaa: true, anisotropy: 4, props: 0.8, motes: 0.7 },
  PERF: { dprCap: 1.0, renderScale: 0.72, maxPixels: 0.75e6, bloomLevels: 3, rays: false, raysDensity: 0.9, motionBlur: false, mbMax: 0, reflections: false, reflScale: 0, fxaa: true, anisotropy: 2, props: 0.55, motes: 0.4 }
};
WS.QUALITY_PRESETS = PRESETS;

const post = WS.post = {
  preset: 'ULTRA',
  toggles: { motionBlur: true, reflections: true, rays: true },
  act: null,                 // active merged config
  rt: {},                    // render targets
  cssW: 1, cssH: 1, dpr: 1, outPR: 1,
  W: 1, H: 1,                // internal scene resolution
  reflW: 0, reflH: 0,
  dynScale: 1,
  autoScale: true,
  reflMatrix: new THREE.Matrix4(),
  reflCam: new THREE.PerspectiveCamera(),
  p: {
    exposure: 1.0, bloomThreshold: 1.0, bloomStrength: 0.5, bloomRadius: 0.74,
    raysStrength: 0.7, raysThreshold: 1.2, raysColor: [1, 0.8, 0.6],
    grade: { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], contrast: 1.05, sat: 1.08, shadowTint: [0, 0, 0], highTint: [0, 0, 0] },
    vignette: 0.28, grain: 0.018, ca: 0.0016
  },
  runtime: { speedK: 0, sunX: 0.5, sunY: 0.5, sunVis: 0 },
  reflection: { enabled: false, active: true },
  stats: { passes: 0 }
};

function effectiveConfig() {
  const base = PRESETS[post.preset] || PRESETS.ULTRA;
  const act = Object.assign({}, base);
  act.rays = base.rays && post.toggles.rays;
  act.motionBlur = base.motionBlur && post.toggles.motionBlur;
  act.reflections = base.reflections && post.toggles.reflections;
  return act;
}

function makeRT(w, h, opts) {
  const o = Object.assign({ type: WS.HDRType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false }, opts || {});
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), o);
  rt.texture.colorSpace = THREE.NoColorSpace;
  if (o.depthBuffer) { rt.depthBuffer = true; }
  return rt;
}
function disposeRTs() {
  const r = post.rt;
  const kill = (t) => { if (t && t.dispose) t.dispose(); };
  kill(r.scene); kill(r.refl); kill(r.raysMask); kill(r.raysBlur); kill(r.mb);
  if (r.down) for (const t of r.down) kill(t);
  if (r.up) for (const t of r.up) kill(t);
  post.rt = {};
}

post.setPreset = function (name) {
  if (!PRESETS[name]) return;
  post.preset = name;
  post.act = effectiveConfig();
  post.resize(post.cssW, post.cssH, post.dpr);
};
post.setToggle = function (k, v) {
  if (!(k in post.toggles)) return;
  post.toggles[k] = !!v;
  post.act = effectiveConfig();
  post.resize(post.cssW, post.cssH, post.dpr);
};

post.resize = function (cssW, cssH, dpr) {
  post.cssW = Math.max(1, cssW | 0); post.cssH = Math.max(1, cssH | 0); post.dpr = dpr || 1;
  post.act = effectiveConfig();
  const act = post.act;
  const outPR = Math.min(post.dpr, act.dprCap);
  post.outPR = outPR;
  renderer.setPixelRatio(outPR);
  renderer.setSize(post.cssW, post.cssH, false);
  canvas.style.width = post.cssW + 'px';
  canvas.style.height = post.cssH + 'px';
  // internal scene resolution
  let W = Math.round(post.cssW * outPR * act.renderScale * (post.autoScale ? post.dynScale : 1));
  let H = Math.round(post.cssH * outPR * act.renderScale * (post.autoScale ? post.dynScale : 1));
  const px = W * H;
  if (px > act.maxPixels) { const k = Math.sqrt(act.maxPixels / px); W = Math.round(W * k); H = Math.round(H * k); }
  W = Math.max(64, W); H = Math.max(64, H);
  post.W = W; post.H = H;
  disposeRTs();
  const r = post.rt;
  r.scene = makeRT(W, H, { depthBuffer: true });
  r.down = []; r.up = [];
  const levels = act.bloomLevels;
  for (let i = 0; i < levels; i++) {
    const lw = Math.max(2, W >> (i + 1)), lh = Math.max(2, H >> (i + 1));
    r.down.push(makeRT(lw, lh));
    if (i < levels - 1) r.up.push(makeRT(lw, lh));
  }
  r.raysMask = makeRT(Math.max(2, W >> 2), Math.max(2, H >> 2));
  r.raysBlur = makeRT(Math.max(2, W >> 2), Math.max(2, H >> 2));
  r.mb = makeRT(W, H);
  if (act.reflections && act.reflScale > 0) {
    post.reflW = Math.max(2, Math.round(W * act.reflScale));
    post.reflH = Math.max(2, Math.round(H * act.reflScale));
    r.refl = makeRT(post.reflW, post.reflH, { depthBuffer: true });
  } else { post.reflW = 0; post.reflH = 0; r.refl = null; }
  camera.aspect = post.cssW / post.cssH;
  camera.updateProjectionMatrix();
};

/* render the mirrored world into the planar reflection target */
const _reflCam = post.reflCam;
const _vRot = new THREE.Matrix4();
const _vPos = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vLook = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
post.renderReflection = function (sceneRef, cam, hiddenList, skyObjects) {
  const r = post.rt;
  if (!post.act.reflections || !r.refl) { post.reflection.active = false; return false; }
  post.reflection.active = true;
  // mirrored camera across the plane y = 0
  _vPos.setFromMatrixPosition(cam.matrixWorld);
  _vRot.extractRotation(cam.matrixWorld);
  _vLook.set(0, 0, -1).applyMatrix4(_vRot).add(_vPos);
  _vUp.set(0, 1, 0).applyMatrix4(_vRot);
  _reflCam.position.set(_vPos.x, -_vPos.y, _vPos.z);
  _reflCam.up.set(_vUp.x, -_vUp.y, _vUp.z).normalize();
  _vTarget.set(_vLook.x, -_vLook.y, _vLook.z);
  _reflCam.lookAt(_vTarget);
  _reflCam.fov = cam.fov; _reflCam.aspect = cam.aspect; _reflCam.near = cam.near; _reflCam.far = cam.far;
  _reflCam.updateProjectionMatrix();
  _reflCam.updateMatrixWorld(true);
  _reflCam.matrixWorldInverse.copy(_reflCam.matrixWorld).invert();
  post.reflMatrix.copy(_bias).multiply(_reflCam.projectionMatrix).multiply(_reflCam.matrixWorldInverse);
  // hide the mirror plane & friends
  const vis = [];
  for (const o of hiddenList) { vis.push(o.visible); o.visible = false; }
  // keep sky / sun centred on the mirrored camera
  const skySaved = [];
  for (const o of skyObjects) { skySaved.push(o.position.clone()); }
  for (const o of skyObjects) { if (o === sunSprite) o.position.copy(_reflCam.position).addScaledVector(sunDir, 1150); else o.position.copy(_reflCam.position); }
  renderer.setRenderTarget(r.refl);
  renderer.clear(true, true, true);
  renderer.render(sceneRef, _reflCam);
  renderer.setRenderTarget(null);
  for (let i = 0; i < hiddenList.length; i++) hiddenList[i].visible = vis[i];
  for (let i = 0; i < skyObjects.length; i++) skyObjects[i].position.copy(skySaved[i]);
  return true;
};

post.render = function (sceneRef, cam, time) {
  const r = post.rt;
  if (!r.scene) return;
  const act = post.act, p = post.p, rtm = post.runtime;
  const W = post.W, H = post.H;
  const run = (mat, target) => { fsQuad.material = mat; renderer.setRenderTarget(target); renderer.render(fsScene, fsCam); };
  post.stats.passes = 0;

  // 1) main scene -> HDR linear target
  renderer.setRenderTarget(r.scene);
  renderer.clear(true, true, true);
  renderer.render(sceneRef, cam);
  post.stats.passes++;

  // 2) bloom chain
  brightMat.uniforms.tSrc.value = r.scene.texture;
  brightMat.uniforms.uTexel.value.set(1 / W, 1 / H);
  brightMat.uniforms.uThreshold.value = p.bloomThreshold;
  brightMat.uniforms.uKnee.value = 0.5;
  run(brightMat, r.down[0]); post.stats.passes++;
  const L = r.down.length;
  for (let i = 1; i < L; i++) {
    downMat.uniforms.tSrc.value = r.down[i - 1].texture;
    downMat.uniforms.uTexel.value.set(1 / r.down[i - 1].width, 1 / r.down[i - 1].height);
    run(downMat, r.down[i]); post.stats.passes++;
  }
  let bloomTex = r.down[L - 1].texture;
  for (let i = L - 2; i >= 0; i--) {
    const lowRT = (i === L - 2) ? r.down[L - 1] : r.up[i + 1];
    upMat.uniforms.tLow.value = lowRT.texture;
    upMat.uniforms.tHigh.value = r.down[i].texture;
    upMat.uniforms.uTexel.value.set(1 / lowRT.width, 1 / lowRT.height);
    upMat.uniforms.uRadius.value = p.bloomRadius;
    upMat.uniforms.uHighW.value = 1.0;
    run(upMat, r.up[i]); post.stats.passes++;
    bloomTex = r.up[i].texture;
  }

  // 3) volumetric god rays (screen-space radial scatter from the sun)
  const raysOn = act.rays && rtm.sunVis > 0.01 && p.raysStrength > 0.001;
  if (raysOn) {
    raysMaskMat.uniforms.tSrc.value = r.scene.texture;
    raysMaskMat.uniforms.uTexel.value.set(1 / W, 1 / H);
    raysMaskMat.uniforms.uSunPos.value.set(rtm.sunX, rtm.sunY);
    raysMaskMat.uniforms.uThreshold.value = p.raysThreshold;
    raysMaskMat.uniforms.uAspect.value = W / H;
    run(raysMaskMat, r.raysMask); post.stats.passes++;
    raysBlurMat.uniforms.tMask.value = r.raysMask.texture;
    raysBlurMat.uniforms.uSunPos.value.set(rtm.sunX, rtm.sunY);
    raysBlurMat.uniforms.uDensity.value = act.raysDensity;
    run(raysBlurMat, r.raysBlur); post.stats.passes++;
  }

  // 4) speed-linked radial motion blur
  const mbK = act.motionBlur ? rtm.speedK : 0;
  let sceneTex = r.scene.texture;
  if (mbK > 0.02) {
    mbMat.uniforms.tSrc.value = r.scene.texture;
    mbMat.uniforms.uCenter.value.set(0.5, 0.46);
    mbMat.uniforms.uStrength.value = mbK * act.mbMax;
    mbMat.uniforms.uAspect.value = W / H;
    run(mbMat, r.mb); post.stats.passes++;
    sceneTex = r.mb.texture;
  }

  // 5) composite + grade to the canvas
  const U = finalMat.uniforms, g = p.grade;
  U.tScene.value = sceneTex;
  U.tBloom.value = bloomTex;
  U.tRays.value = r.raysBlur.texture;
  U.uTexel.value.set(1 / W, 1 / H);
  U.uAspect.value = post.cssW / post.cssH;
  U.uBloomStrength.value = p.bloomStrength;
  U.uRaysStrength.value = raysOn ? p.raysStrength : 0;
  U.uRaysColor.value.set(p.raysColor[0], p.raysColor[1], p.raysColor[2]);
  U.uExposure.value = p.exposure;
  const ca = rtm.speedK > 0.35 ? (rtm.speedK - 0.35) / 0.65 * p.ca : 0;
  U.uCA.value = ca;
  U.uVignette.value = p.vignette;
  U.uGrain.value = p.grain;
  U.uTime.value = time || 0;
  U.uFxaa.value = act.fxaa ? 1 : 0;
  U.uLift.value.set(g.lift[0], g.lift[1], g.lift[2]);
  U.uGamma.value.set(g.gamma[0], g.gamma[1], g.gamma[2]);
  U.uGain.value.set(g.gain[0], g.gain[1], g.gain[2]);
  U.uShadowTint.value.set(g.shadowTint[0], g.shadowTint[1], g.shadowTint[2]);
  U.uHighTint.value.set(g.highTint[0], g.highTint[1], g.highTint[2]);
  U.uContrast.value = g.contrast;
  U.uSat.value = g.sat;
  run(finalMat, null); post.stats.passes++;
  renderer.setRenderTarget(null);
};

post.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
post.act = effectiveConfig();

})();
