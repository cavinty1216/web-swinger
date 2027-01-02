/* =========================================================================
   WEB SWINGER 3.0 — ws-assets.js
   Procedural PBR texture suite (albedo · normal · roughness/metalness pack ·
   emissive) + PBR materials + planar-reflection wet asphalt shader
   ========================================================================= */
(function () {
'use strict';
const THREE = window.THREE;
if (!THREE) return;
const WS = window.WS3;
if (!WS || !WS.renderer) return;

const { clamp, lerp, rngFrom, makeCanvas, maxAniso, TILE_W, TILE_H, CELL, LOBBY_H, GROUND_TILES, ROAD_HALF, LANE_W } = WS;
const A = WS.assets = WS.assets || {};

/* ------------------------------ texture helpers ------------------------ */
function toTex(c, opts) {
  const o = opts || {};
  const t = new THREE.CanvasTexture(c);
  if (o.srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(maxAniso, o.aniso || maxAniso);
  return t;
}
/* derive a tangent-space normal map from a height canvas (luminance = height) */
function heightToNormal(heightCanvas, strength) {
  const w = heightCanvas.width, h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  const H = (x, y) => {
    x = (x + w) % w; y = (y + h) % h;
    const i = (y * w + x) * 4;
    return (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      let nx = -dx, ny = dy, nz = 1;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const o = (y * w + x) * 4;
      out[o] = (nx * 0.5 + 0.5) * 255;
      out[o + 1] = (ny * 0.5 + 0.5) * 255;
      out[o + 2] = (nz * 0.5 + 0.5) * 255;
      out[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = Math.min(maxAniso, 4);
  t.needsUpdate = true;
  return t;
}
A.heightToNormal = heightToNormal;

/* =======================================================================
   1. CURTAIN-WALL FACADES (PBR: albedo / emissive / rough-metal pack / normal)
   one tile = TILE_W x TILE_H metres (16 bays x 8 floors)
   ======================================================================= */
const PALETTES = [
  { base: '#2b3048', trim: '#12151f', glassTop: '#5b78ad', glassMid: '#2e4468', glassBot: '#172038', lit: 0.21, streak: '#a9c8f2', glassRough: 0.44, glassMetal: 0.36 },
  { base: '#3a3034', trim: '#171218', glassTop: '#7a7394', glassMid: '#413a5c', glassBot: '#1d1a2c', lit: 0.17, streak: '#d9b8a8', glassRough: 0.47, glassMetal: 0.34 },
  { base: '#243040', trim: '#0e141d', glassTop: '#4f7db6', glassMid: '#27486e', glassBot: '#102036', lit: 0.23, streak: '#9ed0f5', glassRough: 0.42, glassMetal: 0.38 },
  { base: '#3d352d', trim: '#18130f', glassTop: '#8f8869', glassMid: '#544c46', glassBot: '#221f30', lit: 0.16, streak: '#e6d2a4', glassRough: 0.5, glassMetal: 0.32 },
  { base: '#2c2c4b', trim: '#131127', glassTop: '#666fb4', glassMid: '#3a3e78', glassBot: '#191a3e', lit: 0.22, streak: '#b7b8ff', glassRough: 0.43, glassMetal: 0.36 },
  { base: '#2f333f', trim: '#13161e', glassTop: '#5b7198', glassMid: '#33435e', glassBot: '#1a2131', lit: 0.19, streak: '#aeccea', glassRough: 0.45, glassMetal: 0.35 }
];
const WARM_LIGHTS = ['#ffe4bd', '#ffd49b', '#ffe1ad', '#ffc98a', '#ffeed2', '#ffd9a6'];
const COOL_LIGHTS = ['#d3e9ff', '#c2e0ff', '#e4f2ff'];
const F_COLS = 16, F_ROWS = 8, F_GLASS = 0.66;

/* shared height map layout for the normal map (drawn at 256) */
function drawFacadeHeight(c, cols, rows, glassFrac) {
  const g = c.getContext('2d'), W = c.width, H = c.height;
  const cw = W / cols, ch = H / rows;
  g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, W, H);
  for (let r = 0; r < rows; r++) {
    const fy = r * ch, glassH = ch * glassFrac;
    // spandrel sits proud of the glass
    g.fillStyle = '#bcbcbc'; g.fillRect(0, fy + glassH, W, ch - glassH);
    for (let cix = 0; cix < cols; cix++) {
      const x = cix * cw + 1.5, y = fy + 2, ww = cw - 3, hh = glassH - 3;
      // recessed glass pane
      g.fillStyle = '#585858'; g.fillRect(x, y, ww, hh);
      // raised mullions around the pane
      g.strokeStyle = '#e2e2e2'; g.lineWidth = 1.4; g.strokeRect(x + 0.5, y + 0.5, ww - 1, hh - 1);
    }
    // structural piers every 4 bays
    for (let cix = 0; cix <= cols; cix += 4) { g.fillStyle = '#d6d6d6'; g.fillRect(cix * cw - 1.5, fy, 3, glassH); }
  }
  g.fillStyle = '#b0b0b0';
  for (let r = 0; r < rows; r++) g.fillRect(0, r * ch, W, 1.5);
}

function makeFacadeSet(seed, pal) {
  const rng = rngFrom(seed);
  const W = 512, H = 512, cols = F_COLS, rows = F_ROWS;
  const mapC = makeCanvas(W, H), emC = makeCanvas(W, H), pkC = makeCanvas(W, H);
  const g = mapC.getContext('2d'), e = emC.getContext('2d'), k = pkC.getContext('2d');
  g.fillStyle = pal.base; g.fillRect(0, 0, W, H);
  e.fillStyle = '#000000'; e.fillRect(0, 0, W, H);
  // pack: G = roughness, B = metalness
  const spandrelRGB = 'rgb(255,' + Math.round(150) + ',' + Math.round(60) + ')';
  k.fillStyle = spandrelRGB; k.fillRect(0, 0, W, H);
  const cw = W / cols, ch = H / rows;
  const glassFrac = F_GLASS;
  const glassPack = 'rgb(255,' + Math.round(pal.glassRough * 255) + ',' + Math.round(pal.glassMetal * 255) + ')';

  const floorLit = [];
  for (let r = 0; r < rows; r++) floorLit.push(rng() < 0.55 ? pal.lit * (0.85 + rng() * 0.9) : pal.lit * (0.12 + rng() * 0.3));

  for (let r = 0; r < rows; r++) {
    const fy = r * ch, glassH = ch * glassFrac, spY = fy + glassH, spH = ch - glassH;
    // ---- spandrel band (brushed metal / stone) ----
    const sg = g.createLinearGradient(0, spY, 0, spY + spH);
    sg.addColorStop(0, pal.trim); sg.addColorStop(0.18, pal.base); sg.addColorStop(1, pal.trim);
    g.fillStyle = sg; g.fillRect(0, spY, W, spH);
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, spY, W, 1.2);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, spY + spH - 1.6, W, 1.6);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    for (let c = 0; c < cols; c++) g.fillRect(c * cw, spY, 1, spH);

    for (let c = 0; c < cols; c++) {
      const x = c * cw + 1.2, y = fy + 1.5, ww = cw - 2.4, hh = glassH - 2.2;
      // ---- glass pane ----
      const gg = g.createLinearGradient(0, y, 0, y + hh);
      gg.addColorStop(0, pal.glassTop); gg.addColorStop(0.52, pal.glassMid); gg.addColorStop(1, pal.glassBot);
      g.fillStyle = gg; g.fillRect(x, y, ww, hh);
      g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,' + (rng() * 0.09).toFixed(3) + ')' : 'rgba(0,0,0,' + (rng() * 0.14).toFixed(3) + ')';
      g.fillRect(x, y, ww, hh);
      // sky reflection streak
      if (rng() < 0.32) {
        g.save(); g.beginPath(); g.rect(x, y, ww, hh); g.clip();
        g.fillStyle = pal.streak; g.globalAlpha = 0.10 + rng() * 0.12;
        const sx = x + (rng() - 0.2) * ww;
        g.beginPath(); g.moveTo(sx, y + hh); g.lineTo(sx + ww * 0.35, y); g.lineTo(sx + ww * 0.62, y); g.lineTo(sx + ww * 0.27, y + hh);
        g.closePath(); g.fill(); g.restore(); g.globalAlpha = 1;
      }
      // PBR pack: glass = low roughness, high metalness (mirror-like env reflections)
      k.fillStyle = glassPack; k.fillRect(x, y, ww, hh);
      // faint per-pane roughness variation so reflections shimmer naturally
      k.fillStyle = 'rgba(255,' + Math.round(clamp(pal.glassRough + (rng() - 0.5) * 0.1, 0.03, 0.4) * 255) + ',0)';
      if (rng() < 0.3) k.fillRect(x, y, ww, hh);

      const lit = rng() < floorLit[r];
      if (lit) {
        const cool = rng() < 0.12;
        const col = cool ? COOL_LIGHTS[Math.floor(rng() * COOL_LIGHTS.length)] : WARM_LIGHTS[Math.floor(rng() * WARM_LIGHTS.length)];
        const bright = 0.5 + rng() * 0.42;
        g.globalAlpha = 0.60; g.fillStyle = col; g.fillRect(x + 0.5, y + 0.5, ww - 1, hh - 1);
        const ig = g.createLinearGradient(0, y, 0, y + hh);
        ig.addColorStop(0, 'rgba(255,255,255,0.20)'); ig.addColorStop(0.35, 'rgba(255,255,255,0)'); ig.addColorStop(1, 'rgba(40,20,0,0.26)');
        g.globalAlpha = 1; g.fillStyle = ig; g.fillRect(x, y, ww, hh);
        const eg = e.createLinearGradient(0, y, 0, y + hh);
        eg.addColorStop(0, col); eg.addColorStop(0.55, col); eg.addColorStop(1, 'rgba(120,70,30,0.55)');
        e.globalAlpha = bright; e.fillStyle = eg; e.fillRect(x + 1, y + 1, ww - 2, hh - 2); e.globalAlpha = 1;
        if (rng() < 0.42) {
          e.fillStyle = 'rgba(0,0,0,0.30)';
          for (let yy = y + 3; yy < y + hh - 1; yy += 3) e.fillRect(x + 1, yy, ww - 2, 1.1);
          g.fillStyle = 'rgba(0,0,0,0.16)';
          for (let yy = y + 3; yy < y + hh - 1; yy += 3) g.fillRect(x + 1, yy, ww - 2, 1.1);
        }
        if (rng() < 0.24) {
          const px = x + ww * (0.18 + rng() * 0.5), pw = ww * (0.16 + rng() * 0.16);
          e.fillStyle = 'rgba(0,0,0,0.45)'; e.fillRect(px, y + hh * 0.48, pw, hh * 0.52);
          g.fillStyle = 'rgba(20,10,0,0.3)'; g.fillRect(px, y + hh * 0.48, pw, hh * 0.52);
        }
        e.fillStyle = 'rgba(255,250,235,0.35)'; e.fillRect(x + 2, y + 1.5, ww - 4, 2.4);
      } else {
        g.fillStyle = 'rgba(140,180,240,0.12)'; g.fillRect(x + 0.5, y + 0.5, ww - 1, hh * 0.38);
        e.fillStyle = 'rgba(70,110,190,0.16)'; e.fillRect(x + 1, y + 1, ww - 2, hh * 0.3);
      }
      g.strokeStyle = 'rgba(8,10,16,0.72)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, ww - 1, hh - 1);
      g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(x + 1, y + 1, ww - 2, 1);
    }
    for (let c = 0; c <= cols; c += 4) {
      g.fillStyle = 'rgba(6,8,14,0.55)'; g.fillRect(c * cw - 1.1, fy, 2.2, glassH);
      g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(c * cw + 1.1, fy, 0.8, glassH);
    }
  }
  g.fillStyle = 'rgba(6,8,14,0.38)';
  for (let c = 0; c < cols; c++) g.fillRect(c * cw - 0.5, 0, 1, H);
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let r = 0; r < rows; r++) g.fillRect(0, r * ch, W, 1.4);
  for (let i = 0; i < 26; i++) {
    g.fillStyle = 'rgba(' + (rng() < 0.5 ? '0,0,0' : '255,255,255') + ',' + (0.015 + rng() * 0.025).toFixed(3) + ')';
    g.fillRect(rng() * W, 0, 1 + rng() * 3, H);
  }
  for (let i = 0; i < 420; i++) {
    g.fillStyle = 'rgba(' + (rng() < 0.5 ? '0,0,0' : '255,255,255') + ',' + (0.02 + rng() * 0.03).toFixed(3) + ')';
    g.fillRect(rng() * W, rng() * H, 1 + rng() * 2, 1 + rng() * 2);
  }
  const hC = makeCanvas(256, 256);
  drawFacadeHeight(hC, cols, rows, glassFrac);
  return {
    map: toTex(mapC, { srgb: true }),
    em: toTex(emC, { srgb: true }),
    pack: toTex(pkC, { srgb: false, aniso: 4 }),
    normal: heightToNormal(hC, 1.35)
  };
}

const facadeVariants = PALETTES.map((pal, i) => {
  const tx = makeFacadeSet(1000 + i * 77, pal);
  const mat = new THREE.MeshStandardMaterial({
    map: tx.map, normalMap: tx.normal, normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: tx.pack, metalnessMap: tx.pack, roughness: 1.0, metalness: 1.0,
    emissiveMap: tx.em, emissive: 0xffb466, emissiveIntensity: 1.0,
    vertexColors: true, envMapIntensity: 1.0
  });
  return { side: mat, pal };
});
A.facadeVariants = facadeVariants;

/* =======================================================================
   2. SHARED UTILITY PBR MAPS (concrete roof, brushed metal trim, lobby)
   ======================================================================= */
function makeConcreteSet() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d');
  const p = makeCanvas(S, S), pg = p.getContext('2d');
  const hc = makeCanvas(S, S), hg = hc.getContext('2d');
  g.fillStyle = '#7c8090'; g.fillRect(0, 0, S, S);
  pg.fillStyle = 'rgb(255,205,20)'; pg.fillRect(0, 0, S, S);      // matte, non-metal
  hg.fillStyle = '#808080'; hg.fillRect(0, 0, S, S);
  const rng = rngFrom(4242);
  for (let i = 0; i < 2400; i++) {
    const x = rng() * S, y = rng() * S, r = 0.6 + rng() * 2.2;
    const d = rng() < 0.5 ? 'rgba(0,0,0,' : 'rgba(255,255,255,';
    g.fillStyle = d + (0.03 + rng() * 0.07).toFixed(3) + ')'; g.fillRect(x, y, r, r);
    const hv = Math.round(rng() * 50 + (rng() < 0.5 ? 78 : 150));
    hg.fillStyle = 'rgba(' + hv + ',' + hv + ',' + hv + ',0.25)'; hg.fillRect(x, y, r + 1, r + 1);
  }
  // expansion joints
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
  g.strokeRect(1, 1, S - 2, S - 2); g.beginPath(); g.moveTo(S / 2, 0); g.lineTo(S / 2, S); g.stroke();
  hg.strokeStyle = '#3c3c3c'; hg.lineWidth = 2; hg.strokeRect(1, 1, S - 2, S - 2); hg.beginPath(); hg.moveTo(S / 2, 0); hg.lineTo(S / 2, S); hg.stroke();
  return { map: toTex(c, { srgb: true }), pack: toTex(p, { aniso: 4 }), normal: heightToNormal(hc, 1.5) };
}
function makeBrushedMetalSet() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d');
  const p = makeCanvas(S, S), pg = p.getContext('2d');
  const hc = makeCanvas(S, S), hg = hc.getContext('2d');
  g.fillStyle = '#5a5f6e'; g.fillRect(0, 0, S, S);
  pg.fillStyle = 'rgb(255,88,215)'; pg.fillRect(0, 0, S, S);      // glossy-ish, metallic
  hg.fillStyle = '#808080'; hg.fillRect(0, 0, S, S);
  const rng = rngFrom(9191);
  for (let i = 0; i < 900; i++) {
    const y = rng() * S;
    const a = 0.03 + rng() * 0.07;
    g.fillStyle = (rng() < 0.5 ? 'rgba(255,255,255,' : 'rgba(0,0,0,') + a.toFixed(3) + ')';
    g.fillRect(rng() * S - 60, y, 60 + rng() * 180, 1 + rng() * 1.2);
    const hv = Math.round(120 + rng() * 40);
    hg.fillStyle = 'rgba(' + hv + ',' + hv + ',' + hv + ',0.5)'; hg.fillRect(0, y, S, 1.2);
  }
  return { map: toTex(c, { srgb: true }), pack: toTex(p, { aniso: 4 }), normal: heightToNormal(hc, 1.1) };
}
const concreteSet = makeConcreteSet();
const brushSet = makeBrushedMetalSet();

const roofMat = new THREE.MeshStandardMaterial({
  map: concreteSet.map, normalMap: concreteSet.normal, normalScale: new THREE.Vector2(0.5, 0.5),
  roughnessMap: concreteSet.pack, metalnessMap: concreteSet.pack, color: 0x6a6f80, roughness: 1, metalness: 1, envMapIntensity: 0.6
});
const trimInstMat = new THREE.MeshStandardMaterial({
  map: brushSet.map, normalMap: brushSet.normal, normalScale: new THREE.Vector2(0.4, 0.4),
  roughnessMap: brushSet.pack, metalnessMap: brushSet.pack, color: 0x565b6c, roughness: 1, metalness: 1, envMapIntensity: 0.9
});
const darkFrameMat = new THREE.MeshStandardMaterial({ color: 0x1a1d2a, roughness: 0.45, metalness: 0.75, envMapIntensity: 0.7 });
const metalDarkMat = new THREE.MeshStandardMaterial({ color: 0x23252f, roughness: 0.42, metalness: 0.8, envMapIntensity: 0.8 });
const concreteMat = new THREE.MeshStandardMaterial({
  map: concreteSet.map, normalMap: concreteSet.normal, roughnessMap: concreteSet.pack, metalnessMap: concreteSet.pack,
  color: 0x9a9cab, roughness: 1, metalness: 1, envMapIntensity: 0.5
});
Object.assign(A, { roofMat, trimInstMat, darkFrameMat, metalDarkMat, concreteMat });

/* ---- recessed glowing lobby band at street level ---- */
function makeLobbyTexture() {
  const W = 1024, H = 160, c = makeCanvas(W, H), g = c.getContext('2d');
  const rng = rngFrom(77123);
  const fg = g.createLinearGradient(0, 0, 0, H);
  fg.addColorStop(0, '#241f2e'); fg.addColorStop(0.16, '#191622'); fg.addColorStop(1, '#0e0c14');
  g.fillStyle = fg; g.fillRect(0, 0, W, H);
  g.fillStyle = '#0b0a10'; g.fillRect(0, 0, W, H * 0.16);
  g.fillStyle = 'rgba(255,220,170,0.32)'; g.fillRect(0, H * 0.16 - 2, W, 2);
  const bays = 12, bw = W / bays;
  const warmA = ['#ffe0b0', '#ffd095', '#ffe9cd', '#ffcf97', '#ffdca8'];
  for (let i = 0; i < bays; i++) {
    const x = i * bw + 5, y = H * 0.22, ww = bw - 10, hh = H * 0.66;
    const door = i === 5;
    const gr = g.createLinearGradient(0, y, 0, y + hh);
    if (door) { gr.addColorStop(0, '#ffe8c4'); gr.addColorStop(0.5, '#b98a58'); gr.addColorStop(1, '#3a2a1e'); }
    else {
      const col = warmA[Math.floor(rng() * warmA.length)];
      gr.addColorStop(0, col); gr.addColorStop(0.55, col); gr.addColorStop(1, 'rgba(120,80,40,0.85)');
    }
    g.fillStyle = gr; g.fillRect(x, y, ww, hh);
    g.fillStyle = 'rgba(20,10,5,0.42)';
    if (rng() < 0.6) g.fillRect(x + ww * (0.1 + rng() * 0.5), y + hh * (0.45 + rng() * 0.2), ww * 0.22, hh * 0.5);
    g.fillStyle = '#0d0b12'; g.fillRect(x - 4, y - 4, 4, hh + 8); g.fillRect(x + ww, y - 4, 4, hh + 8);
    if (door) g.fillRect(x + ww / 2 - 2, y, 4, hh);
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(x + 2, y + 2, ww - 4, 3);
  }
  g.fillStyle = '#0a0910'; g.fillRect(0, H * 0.9, W, H * 0.1);
  for (let i = 0; i < bays; i += 3) { g.fillStyle = 'rgba(180,40,50,0.72)'; g.fillRect(i * bw + 2, H * 0.17, bw - 4, 8); }
  return toTex(c, { srgb: true });
}
const lobbyTex = makeLobbyTexture();
const lobbyMat = new THREE.MeshStandardMaterial({
  map: lobbyTex, emissiveMap: lobbyTex, emissive: 0xffffff, emissiveIntensity: 1.2,
  color: 0x8a8a8a, roughness: 0.35, metalness: 0.1, envMapIntensity: 0.5
});
A.lobbyMat = lobbyMat;

/* =======================================================================
   3. WET ASPHALT GROUND (PBR albedo + packed wet/rough/metal + normal)
      + custom planar-reflection shader
   ======================================================================= */
function makeGroundTextures() {
  const S = 512;
  const c = makeCanvas(S, S), g = c.getContext('2d');
  const pk = makeCanvas(S, S), k = pk.getContext('2d');
  const hc = makeCanvas(S, S), h = hc.getContext('2d');
  const p = S * (ROAD_HALF / CELL);           // road strip width on each tile edge (2p = 15 m carriageway, v3.1)
  const pxPerM = S / CELL;                    // texture pixels per metre (7.53 px/m at CELL = 68)
  const rng = rngFrom(5150);

  // ---- wet asphalt albedo ----
  g.fillStyle = '#22212c'; g.fillRect(0, 0, S, S);
  h.fillStyle = '#808080'; h.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const x = rng() * S, y = rng() * S, w = 1 + rng() * 2.4, hh = 1 + rng() * 2.4;
    g.fillStyle = 'rgba(' + (rng() < 0.5 ? '255,255,255' : '0,0,0') + ',' + (0.02 + rng() * 0.045).toFixed(3) + ')';
    g.fillRect(x, y, w, hh);
    const hv = Math.round(110 + rng() * 70);
    h.fillStyle = 'rgba(' + hv + ',' + hv + ',' + hv + ',0.5)'; h.fillRect(x, y, w + 1, hh + 1);
  }
  for (let i = 0; i < 26; i++) {
    g.fillStyle = 'rgba(150,170,215,' + (0.015 + rng() * 0.02).toFixed(3) + ')';
    if (rng() < 0.5) g.fillRect(0, rng() * S, S, 2 + rng() * 14); else g.fillRect(rng() * S, 0, 2 + rng() * 14, S);
  }
  // ---- PBR pack: R = wetness/puddle mask, G = roughness, B = metalness ----
  // damp asphalt base: moderately wet, fairly smooth (wet sheen)
  k.fillStyle = 'rgb(118,112,0)'; k.fillRect(0, 0, S, S);
  // sidewalk block (centred in tile)
  const blk = g.createLinearGradient(p, p, S - p, S - p);
  blk.addColorStop(0, '#504c64'); blk.addColorStop(0.5, '#5a566f'); blk.addColorStop(1, '#4b4860');
  g.fillStyle = blk; g.fillRect(p, p, S - 2 * p, S - 2 * p);
  k.fillStyle = 'rgb(22,214,0)'; k.fillRect(p, p, S - 2 * p, S - 2 * p);     // dry pavement: barely reflective, rough
  h.fillStyle = '#b4b4b4'; h.fillRect(p, p, S - 2 * p, S - 2 * p);
  g.strokeStyle = 'rgba(0,0,0,0.16)'; g.lineWidth = 1.2;
  const cellsN = 12, step = (S - 2 * p) / cellsN;
  for (let i = 0; i <= cellsN; i++) {
    const q = p + i * step;
    g.beginPath(); g.moveTo(q, p); g.lineTo(q, S - p); g.stroke();
    g.beginPath(); g.moveTo(p, q); g.lineTo(S - p, q); g.stroke();
    h.strokeStyle = 'rgba(60,60,60,0.6)'; h.lineWidth = 1.2;
    h.beginPath(); h.moveTo(q, p); h.lineTo(q, S - p); h.stroke();
    h.beginPath(); h.moveTo(p, q); h.lineTo(S - p, q); h.stroke();
  }
  for (let i = 0; i < cellsN; i++) for (let j = 0; j < cellsN; j++) {
    if (rng() < 0.35) {
      g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
      g.fillRect(p + i * step + 1, p + j * step + 1, step - 2, step - 2);
    }
  }
  g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 3;
  g.strokeRect(p + step * 2, p + step * 2, (S - 2 * p) - step * 4, (S - 2 * p) - step * 4);
  // curb + gutter
  g.strokeStyle = '#8b86a6'; g.lineWidth = 4;
  g.strokeRect(p + 2, p + 2, S - 2 * p - 4, S - 2 * p - 4);
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 3;
  g.strokeRect(p - 2, p - 2, S - 2 * p + 4, S - 2 * p + 4);
  h.strokeStyle = '#f0f0f0'; h.lineWidth = 5; h.strokeRect(p + 2, p + 2, S - 2 * p - 4, S - 2 * p - 4);

  // puddles: soft wet blobs on the asphalt strips and along the gutters
  const puddle = (x, y, rx, ry, rot) => {
    for (let oy = -S; oy <= S; oy += S) for (let ox = -S; ox <= S; ox += S) {
      k.save(); k.translate(x + ox, y + oy); k.rotate(rot);
      k.scale(rx, ry);
      const gr = k.createRadialGradient(0, 0, 0.1, 0, 0, 1);
      gr.addColorStop(0, 'rgba(252,8,0,1)'); gr.addColorStop(0.62, 'rgba(244,10,0,1)'); gr.addColorStop(1, 'rgba(150,90,0,0)');
      k.fillStyle = gr; k.beginPath(); k.arc(0, 0, 1, 0, Math.PI * 2); k.fill(); k.restore();
      // puddles are mirror-flat → flatten the height map there
      h.save(); h.translate(x + ox, y + oy); h.rotate(rot); h.scale(rx, ry);
      h.fillStyle = 'rgba(128,128,128,0.85)'; h.beginPath(); h.arc(0, 0, 0.85, 0, Math.PI * 2); h.fill(); h.restore();
    }
  };
  for (let i = 0; i < 16; i++) {
    const onV = rng() < 0.5;
    const along = rng() * S;
    const across = onV ? (rng() < 0.5 ? p * (0.25 + rng() * 0.6) : S - p * (0.25 + rng() * 0.6)) : rng() * S;
    const x = onV ? across : along, y = onV ? along : across;
    puddle(x, y, 16 + rng() * 30, 10 + rng() * 18, onV ? 0.1 * (rng() - 0.5) : Math.PI / 2 + 0.1 * (rng() - 0.5));
  }

  // lane markings
  const drawWrapped = (fn) => { for (let oy = -S; oy <= S; oy += S) for (let ox = -S; ox <= S; ox += S) { g.save(); g.translate(ox, oy); fn(g); g.restore(); } };
  drawWrapped((ctx) => { ctx.strokeStyle = 'rgba(255,206,130,0.62)'; ctx.lineWidth = 3.4; ctx.setLineDash([30, 30]); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, S); ctx.stroke(); ctx.setLineDash([]); });
  drawWrapped((ctx) => { ctx.strokeStyle = 'rgba(255,206,130,0.62)'; ctx.lineWidth = 3.4; ctx.setLineDash([30, 30]); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(S, 0); ctx.stroke(); ctx.setLineDash([]); });
  const laneX = pxPerM * LANE_W;              // dashed lane divider at 3.75 m from the centre line (two 3.75 m lanes each way)
  drawWrapped((ctx) => {
    ctx.strokeStyle = 'rgba(235,240,250,0.34)'; ctx.lineWidth = 2.2; ctx.setLineDash([22, 34]);
    ctx.beginPath(); ctx.moveTo(laneX, 0); ctx.lineTo(laneX, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-laneX, 0); ctx.lineTo(-laneX, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, laneX); ctx.lineTo(S, laneX); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -laneX); ctx.lineTo(S, -laneX); ctx.stroke(); ctx.setLineDash([]);
  });
  drawWrapped((ctx) => {
    ctx.fillStyle = 'rgba(240,244,252,0.62)';
    for (let xx = -p + 4; xx < p - 2; xx += 11) { ctx.fillRect(xx, p + 4, 5.5, 34); ctx.fillRect(xx, -p - 38, 5.5, 34); }
    for (let yy = -p + 4; yy < p - 2; yy += 11) { ctx.fillRect(p + 4, yy, 34, 5.5); ctx.fillRect(-p - 38, yy, 34, 5.5); }
  });
  drawWrapped((ctx) => {
    ctx.fillStyle = 'rgba(240,244,252,0.5)';
    ctx.fillRect(-p, p + 42, p - 2, 4); ctx.fillRect(2, -p - 46, p - 2, 4);
    ctx.fillRect(p + 42, 2, 4, p - 2); ctx.fillRect(-p - 46, -p, 4, p - 2);
  });
  return {
    map: toTex(c, { srgb: true }),
    pack: toTex(pk, { srgb: false }),
    normal: heightToNormal(hc, 2.1)
  };
}
const gTex = makeGroundTextures();
A.groundTex = gTex;

const groundMat = new THREE.ShaderMaterial({
  fog: false,
  uniforms: {
    tAlbedo: { value: gTex.map }, tPack: { value: gTex.pack }, tNormal: { value: gTex.normal },
    tRefl: { value: null }, uReflMatrix: { value: new THREE.Matrix4() },
    uReflStrength: { value: 1.0 }, uWetMul: { value: 1.0 }, uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
    uAmbCol: { value: new THREE.Color(0.3, 0.3, 0.4) }, uTint: { value: new THREE.Color(1, 1, 1) },
    uFogColor: { value: new THREE.Color(0.9, 0.5, 0.3) }, uFogNear: { value: 70 }, uFogFar: { value: 440 },
    uSpecMul: { value: 1.0 }
  },
  vertexShader: `
    uniform mat4 uReflMatrix;
    varying vec3 vWorld;
    varying vec4 vRefl;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      vRefl = uReflMatrix * wp;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: `
    uniform sampler2D tAlbedo, tPack, tNormal, tRefl;
    uniform float uReflStrength, uWetMul, uTime, uFogNear, uFogFar, uSpecMul;
    uniform vec3 uSunDir, uSunCol, uAmbCol, uTint, uFogColor;
    varying vec3 vWorld;
    varying vec4 vRefl;
    float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main() {
      vec2 uv = vWorld.xz / ${CELL}.0 + 0.5;
      vec3 alb = texture2D(tAlbedo, uv).rgb;
      vec4 pk = texture2D(tPack, uv);
      vec3 nm = texture2D(tNormal, uv).xyz * 2.0 - 1.0;
      float wet = clamp(pk.r * uWetMul, 0.0, 1.0);
      // wet road normal: micro-ripples only where water pools
      float ripple = sin(vWorld.x * 1.7 + uTime * 1.3) * sin(vWorld.z * 2.1 - uTime * 1.1);
      vec3 N = normalize(vec3(nm.x * 0.55 * (1.0 - wet * 0.75) + ripple * 0.012 * wet, 1.0, nm.y * 0.55 * (1.0 - wet * 0.75)));
      vec3 V = normalize(cameraPosition - vWorld);
      vec3 L = normalize(uSunDir);
      float ndl = max(dot(N, L), 0.0);
      vec3 diff = alb * uTint * (uAmbCol + uSunCol * ndl * 0.42);
      // sun / moon glint on the wet film
      vec3 H = normalize(L + V);
      float gloss = mix(10.0, 220.0, wet);
      float spec = pow(max(dot(N, H), 0.0), gloss) * (0.03 + wet * 1.1) * ndl * uSpecMul;
      // planar reflection (projective lookup in mirrored camera space)
      vec2 ruv = vRefl.xy / max(vRefl.w, 0.0001);
      vec2 wob = nm.xy * (0.006 + 0.02 * (1.0 - wet));
      float blurY = 0.0035 + 0.011 * (1.0 - wet);
      vec2 suv = clamp(ruv + wob, vec2(0.002), vec2(0.998));
      vec3 refl = texture2D(tRefl, suv).rgb * 0.5
                + texture2D(tRefl, clamp(suv + vec2(0.0, blurY), vec2(0.002), vec2(0.998))).rgb * 0.25
                + texture2D(tRefl, clamp(suv - vec2(0.0, blurY), vec2(0.002), vec2(0.998))).rgb * 0.25;
      float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
      float k = (0.045 + 0.86 * fres) * smoothstep(0.1, 0.62, wet * 0.9 + 0.16) * uReflStrength;
      vec3 col = diff + uSunCol * spec * 1.2 + refl * k;
      // distance fog matching scene fog
      float dist = length(cameraPosition - vWorld);
      float f = smoothstep(uFogNear, uFogFar, dist);
      col = mix(col, uFogColor, f);
      gl_FragColor = vec4(col, 1.0);
    }`
});
const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(CELL * GROUND_TILES, CELL * GROUND_TILES, 1, 1), groundMat);
groundPlane.rotation.x = -Math.PI / 2;
groundPlane.position.y = 0;
groundPlane.renderOrder = 1;
WS.scene.add(groundPlane);
A.groundMat = groundMat; A.groundPlane = groundPlane;

/* =======================================================================
   4. HERO SUIT FABRIC NORMAL MAPS
   ======================================================================= */
function makeWeaveNormal(size, kind) {
  const c = makeCanvas(size, size), g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, size, size);
  if (kind === 'weave') {
    for (let y = 0; y < size; y += 4) { g.fillStyle = 'rgba(255,255,255,0.28)'; g.fillRect(0, y, size, 2); }
    for (let x = 0; x < size; x += 4) { g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, 0, 2, size); }
  } else if (kind === 'carbon') {
    for (let y = 0; y < size; y += 8) for (let x = 0; x < size; x += 8) {
      g.fillStyle = ((x / 8 + y / 8) % 2) ? 'rgba(255,255,255,0.34)' : 'rgba(0,0,0,0.34)';
      g.fillRect(x, y, 7, 7);
    }
  } else { // panel: subtle brushed grooves
    for (let y = 0; y < size; y += 3) { g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(0, y, size, 1); }
  }
  return heightToNormal(c, kind === 'weave' ? 2.4 : 2.0);
}
A.heroNormals = { weave: makeWeaveNormal(128, 'weave'), carbon: makeWeaveNormal(128, 'carbon'), panel: makeWeaveNormal(128, 'panel') };

/* =======================================================================
   5. SIGN / HALO / SPARK / MOTE SPRITES
   ======================================================================= */
const SIGN_DEFS = [
  ['NOVA', '#5fe9ff', '#0a1830'], ['KITE COLA', '#ff5d7a', '#2a0a16'], ['SKYLINE', '#ffd24a', '#2a1e06'],
  ['PULSE FM', '#b98cff', '#160b2a'], ['HYPER', '#5dff9b', '#062414'], ['ORBIT', '#ff8a3d', '#2a1206'],
  ['VOLT', '#ffe86b', '#221c05'], ['MIRAGE', '#ff6ad5', '#240a20']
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
  g.shadowColor = c1; g.shadowBlur = 26; g.fillStyle = c1; g.fillText(text, W / 2, H / 2 + 4);
  g.shadowBlur = 0; g.globalAlpha = 0.9; g.fillStyle = '#ffffff'; g.fillText(text, W / 2, H / 2 + 4);
  return toTex(c, { srgb: true });
}
function makeHaloTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.2)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return toTex(c, { srgb: true });
}
function makeSparkTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(190,240,255,0.95)');
  gr.addColorStop(0.42, 'rgba(120,200,255,0.35)'); gr.addColorStop(1, 'rgba(80,160,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return toTex(c, { srgb: true });
}
const haloTexture = makeHaloTexture();
const sparkTexture = makeSparkTexture();
A.haloTexture = haloTexture; A.sparkTexture = sparkTexture; A.SIGN_DEFS = SIGN_DEFS;

const signMats = SIGN_DEFS.map(([text, c1, c2]) => new THREE.MeshBasicMaterial({ map: makeSignTexture(text, c1, c2), toneMapped: false }));
const signHaloMats = SIGN_DEFS.map(([, c1]) => new THREE.MeshBasicMaterial({
  map: haloTexture, color: new THREE.Color(c1), transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false
}));
A.signMats = signMats; A.signHaloMats = signHaloMats;

/* =======================================================================
   6. TIME-OF-DAY HOOK (materials shared with city / hero / app)
   ======================================================================= */
const _c = new THREE.Color();
function setHdrColor(mat, r, g, b) { mat.color.setRGB(r, g, b); }
A.setHdrColor = setHdrColor;

WS.todHooks.push(function (T) {
  for (const v of facadeVariants) {
    v.side.color.setHex(T.facade.tint);
    if (T.facade.tintK) v.side.color.multiplyScalar(T.facade.tintK);
    v.side.emissive.setHex(T.facade.emissive);
    v.side.emissiveIntensity = T.facade.int;
    v.side.envMapIntensity = T.facade.envInt;
  }
  roofMat.color.setHex(T.roof);
  trimInstMat.color.setHex(T.trim);
  darkFrameMat.color.setHex(T.dark);
  lobbyMat.color.setHex(T.lobby);
  lobbyMat.emissiveIntensity = T.lobbyInt;

  const gu = groundMat.uniforms;
  gu.uSunDir.value.copy(WS.sunDir);
  gu.uSunCol.value.setHex(T.sun.color).multiplyScalar(T.sun.int * 0.42);
  gu.uAmbCol.value.setHex(T.hemi.sky).lerp(_c.setHex(T.hemi.ground), 0.5).multiplyScalar(T.hemi.int * 0.62 + 0.22);
  gu.uTint.value.setHex(T.ground.tint);
  gu.uFogColor.value.setHex(T.fog.color);
  gu.uFogNear.value = T.fog.near; gu.uFogFar.value = T.fog.far;
  gu.uWetMul.value = T.ground.wet;
  gu.uBaseRefl = WS.post.toggles.reflections ? T.ground.refl : 0;
  gu.uReflStrength.value = T.ground.refl;
  gu.uSpecMul.value = T.ground.spec;

  for (const m of signMats) m.color.setScalar(T.sign);
  for (const m of signHaloMats) m.opacity = T.signHalo;
});

})();
