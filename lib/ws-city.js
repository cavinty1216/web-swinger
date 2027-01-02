/* =========================================================================
   WEB SWINGER 3.0 — ws-city.js
   Procedural city: high-poly towers (setback tiers, pilasters, cornices,
   penthouses, canopies), PBR facades, instanced street furniture
   (multi-part streetlamps · traffic signals · trees · rooftop equipment ·
   neon billboards), moving instanced traffic with emissive lights.
   ========================================================================= */
(function () {
'use strict';
const THREE = window.THREE;
if (!THREE) return;
const WS = window.WS3;
if (!WS || !WS.assets) return;
const A = WS.assets;
const { CELL, RADIUS, DESPAWN, LOBBY_H, LAMP_OFF, ROAD_HALF, LOT_W, LANE_W, TILE_W, TILE_H, clamp, rngFrom, hash2, makeCanvas, maxAniso } = WS;
const scene = WS.scene;

const C = WS.city = {};
const cells = C.cells = new Map();
const keyOf = (ix, iz) => ix + ',' + iz;
C.keyOf = keyOf;

/* ------------------------------ geometry merge helper ------------------ */
function mergeGeos(list) {
  const pos = [], nor = [], uv = [];
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(g.attributes.position.array);
    nor.push(g.attributes.normal.array);
    uv.push(g.attributes.uv ? g.attributes.uv.array : new Float32Array(g.attributes.position.count * 2));
  }
  const cat = (arrs) => { let n = 0; for (const a of arrs) n += a.length; const out = new Float32Array(n); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(cat(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(cat(nor), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(cat(uv), 2));
  return geo;
}
function tr(g, x, y, z, rx, ry, rz) { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); if (x || y || z) g.translate(x, y, z); return g; }

/* =======================================================================
   BUILDING GEOMETRY + FACADE MATERIALS
   ======================================================================= */
const facadeVariants = A.facadeVariants;
const roofMat = A.roofMat, trimInstMat = A.trimInstMat, darkFrameMat = A.darkFrameMat, metalDarkMat = A.metalDarkMat;
const lobbyMat = A.lobbyMat, concreteMat = A.concreteMat;

function makeBoxMesh(cx, cy, cz, w, h, d, v) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  for (let f = 0; f < 6; f++) {
    let su, sv;
    if (f === 0 || f === 1) { su = d / TILE_W; sv = h / TILE_H; }
    else if (f === 4 || f === 5) { su = w / TILE_W; sv = h / TILE_H; }
    else { su = w / 8; sv = d / 8; }
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
  }
  uv.needsUpdate = true;
  // vertical brightness gradient baked into vertex colours (darker street base → lighter crown)
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = clamp(pos.getY(i) / h + 0.5, 0, 1);
    const br = 0.74 + 0.34 * Math.pow(t, 0.8);
    colors[i * 3] = br; colors[i * 3 + 1] = br * (0.985 + 0.03 * t); colors[i * 3 + 2] = br * (0.97 + 0.06 * t);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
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

/* ---- neon billboard assets ---- */
const SIGN_W = 12, SIGN_H = 4.2;
const signGeo = new THREE.PlaneGeometry(SIGN_W, SIGN_H);
const signFrameGeo = new THREE.BoxGeometry(SIGN_W + 0.8, SIGN_H + 0.8, 0.5);
const signHaloGeo = new THREE.PlaneGeometry(SIGN_W + 7, SIGN_H + 6);
const signPostGeo = new THREE.BoxGeometry(0.35, 2.6, 0.35);
const signMats = A.signMats, signHaloMats = A.signHaloMats;

function addBillboard(rec, cx, cz, w, d, h, rng) {
  const side = Math.floor(rng() * 4);
  const idx = Math.floor(rng() * A.SIGN_DEFS.length);
  const grp = new THREE.Group();
  const frame = new THREE.Mesh(signFrameGeo, darkFrameMat); frame.position.z = -0.28; grp.add(frame);
  const plane = new THREE.Mesh(signGeo, signMats[idx]); grp.add(plane);
  const halo = new THREE.Mesh(signHaloGeo, signHaloMats[idx]); halo.position.z = 0.08; grp.add(halo);
  const p1 = new THREE.Mesh(signPostGeo, metalDarkMat); p1.position.set(-SIGN_W * 0.32, -SIGN_H / 2 - 1.0, -0.2); grp.add(p1);
  const p2 = new THREE.Mesh(signPostGeo, metalDarkMat); p2.position.set(SIGN_W * 0.32, -SIGN_H / 2 - 1.0, -0.2); grp.add(p2);
  const cy = h + 2.6 + SIGN_H / 2;
  if (side === 0) { grp.position.set(cx + (rng() - 0.5) * w * 0.2, cy, cz - d / 2 + 1.0); grp.rotation.y = Math.PI; }
  else if (side === 1) { grp.position.set(cx + (rng() - 0.5) * w * 0.2, cy, cz + d / 2 - 1.0); grp.rotation.y = 0; }
  else if (side === 2) { grp.position.set(cx - w / 2 + 1.0, cy, cz + (rng() - 0.5) * d * 0.2); grp.rotation.y = -Math.PI / 2; }
  else { grp.position.set(cx + w / 2 - 1.0, cy, cz + (rng() - 0.5) * d * 0.2); grp.rotation.y = Math.PI / 2; }
  rec.group.add(grp);
}

function genBuilding(ix, iz, rng, group, rec) {
  // v3.1 avenue layout: the building stays inside the 43 m lot so a 5–7.5 m sidewalk band is
  // always left between the facade and the 15 m carriageway curb (no façade ever overhangs a road).
  const w = LOT_W - rng() * 5.0;
  const d = LOT_W - rng() * 5.0;
  const cx = ix * CELL;
  const cz = iz * CELL;
  const r = rng();
  let h;
  if (r < 0.17) h = 118 + rng() * 66;
  else if (r < 0.5) h = 58 + rng() * 56;
  else h = 26 + rng() * 30;

  const v = facadeVariants[Math.floor(rng() * facadeVariants.length)];
  group.add(makeBoxMesh(cx, (LOBBY_H + h) / 2, cz, w, h - LOBBY_H, d, v));
  rec.props.push({ t: 'lobby', x: cx, y: LOBBY_H / 2, z: cz, w: w - 0.7, hh: LOBBY_H, d: d - 0.7, ry: 0 });
  rec.props.push({ t: 'ledge', x: cx, y: h - 0.05, z: cz, w: w + 1.0, hh: 0.62, d: d + 1.0, ry: 0 });
  // 4 corner pilasters (high-poly silhouette + facade depth)
  if (h > 40) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      rec.props.push({ t: 'fin', x: cx + sx * (w / 2), y: (LOBBY_H + h) / 2, z: cz + sz * (d / 2), w: 0.7, hh: h - LOBBY_H, d: 0.7, dens: 1 });
    }
  }
  // street-level entrance canopies (two sides)
  const sideX = rng() < 0.5 ? -1 : 1, sideZ = rng() < 0.5 ? -1 : 1;
  rec.props.push({ t: 'canopy', x: cx + sideX * (w / 2 + 0.85), y: LOBBY_H + 0.42, z: cz, w: 1.9, hh: 0.24, d: Math.min(w * 0.5, 11), dens: 0.9 });
  rec.props.push({ t: 'canopy', x: cx, y: LOBBY_H + 0.42, z: cz + sideZ * (d / 2 + 0.85), w: Math.min(d * 0.5, 11), hh: 0.24, d: 1.9, dens: 0.9 });

  const main = makeRec(cx, cz, w, d, h);
  rec.buildings.push(main);
  let topH = h, topW = w, topD = d, topCX = cx, topCZ = cz;

  // setback crown tier
  if (h > 74 && rng() < 0.74) {
    topW = w * (0.5 + rng() * 0.16);
    topD = d * (0.5 + rng() * 0.16);
    const th = h + 10 + rng() * 24;
    group.add(makeBoxMesh(cx, (h + th) / 2, cz, topW, th - h, topD, v));
    rec.props.push({ t: 'ledge', x: cx, y: th - 0.05, z: cz, w: topW + 0.9, hh: 0.55, d: topD + 0.9, ry: 0 });
    rec.buildings.push(makeRec(cx, cz, topW, topD, th));
    topH = th;
    // second slender spire tier on supertalls
    if (th > 132 && rng() < 0.7) {
      const w2 = topW * (0.46 + rng() * 0.18), d2 = topD * (0.46 + rng() * 0.18);
      const th2 = th + 8 + rng() * 16;
      group.add(makeBoxMesh(cx, (th + th2) / 2, cz, w2, th2 - th, d2, v));
      rec.props.push({ t: 'ledge', x: cx, y: th2 - 0.05, z: cz, w: w2 + 0.8, hh: 0.5, d: d2 + 0.8, ry: 0 });
      rec.buildings.push(makeRec(cx, cz, w2, d2, th2));
      topH = th2; topW = w2; topD = d2;
    }
  }
  // belt courses on tall towers (floor bands)
  if (h > 92) {
    rec.props.push({ t: 'ledge', x: cx, y: Math.round(h * 0.62), z: cz, w: w + 0.42, hh: 0.34, d: d + 0.42, ry: 0 });
    rec.props.push({ t: 'ledge', x: cx, y: Math.round(h * 0.3), z: cz, w: w + 0.34, hh: 0.28, d: d + 0.34, ry: 0 });
  }
  // rooftop mechanical penthouse
  if (topW > 12 && rng() < 0.62) {
    const pw = topW * (0.3 + rng() * 0.16), pd = topD * (0.28 + rng() * 0.16), ph = 2.6 + rng() * 2.4;
    const ox = (rng() - 0.5) * (topW - pw) * 0.55, oz = (rng() - 0.5) * (topD - pd) * 0.55;
    rec.props.push({ t: 'pent', x: cx + ox, y: topH + ph / 2, z: cz + oz, w: pw, hh: ph, d: pd, ry: 0 });
  }
  // antenna + beacon
  if (topH > 96 && rng() < 0.75) {
    const ah = 9 + rng() * 16;
    rec.props.push({ t: 'ant', x: cx, y: topH, z: cz, sy: ah, ry: 0 });
    rec.props.push({ t: 'beacon', x: cx, y: topH + ah + 0.7, z: cz, sy: 1, ry: 0 });
  }
  // helipad on tall flat roofs
  if (topH > 100 && topW > 15 && rng() < 0.4) {
    rec.props.push({ t: 'heli', x: cx, y: topH + 0.14, z: cz, sy: 1, ry: 0 });
  }
  // water tower near a roof corner
  if (h < 100 && w > 21 && rng() < 0.32) {
    const sx = rng() < 0.5 ? -1 : 1, sz = rng() < 0.5 ? -1 : 1;
    const px = cx + sx * (w / 2 - 4.0), pz = cz + sz * (d / 2 - 4.0);
    rec.props.push({ t: 'water', x: px, y: h, z: pz, sy: 1, ry: rng() * 6.28 });
    rec.props.push({ t: 'top', x: px, y: h + 3.6, z: pz, sy: 1, ry: 0 });
  }
  // AC units near roof corners
  if (rng() < 0.62) {
    const n = 1 + Math.floor(rng() * 2);
    for (let k = 0; k < n; k++) {
      const sx = rng() < 0.5 ? -1 : 1, sz = rng() < 0.5 ? -1 : 1;
      rec.props.push({ t: 'ac', x: cx + sx * (w / 2 - 3.2), y: h + 0.56, z: cz + sz * (d / 2 - 3.0), sy: 1, ry: rng() * 6.28 });
    }
  }
  // neon rooftop billboard
  if (h > 58 && rng() < 0.36) addBillboard(rec, cx, cz, w, d, h, rng);
}

/* =======================================================================
   INSTANCED POOLS (street furniture · rooftop kit · trees · signals)
   ======================================================================= */
const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);

/* ---- multi-part streetlamp: base + tapered pole + diagonal mast arm + head ---- */
const lampParts = [];
lampParts.push(tr(new THREE.CylinderGeometry(0.34, 0.46, 0.8, 14), 0, 0.4, 0));
lampParts.push(tr(new THREE.CylinderGeometry(0.2, 0.16, 1.2, 14), 0, 1.2, 0));
lampParts.push(tr(new THREE.CylinderGeometry(0.09, 0.14, 9.4, 12), 0, 6.2, 0));
// diagonal mast arm reaching over the intersection
{
  const armLen = 2.5;
  const arm = new THREE.CylinderGeometry(0.055, 0.07, armLen, 10);
  arm.rotateZ(-Math.PI / 2);                 // lay along +X
  arm.rotateY(-Math.PI / 4);                 // point to (+x, +z) diagonal
  arm.rotateZ(0.18);                         // slight upward sweep... (rotates in local X-Y)
  arm.translate(0.88, 10.95, 0.88);
  lampParts.push(arm);
}
lampParts.push(tr(new THREE.BoxGeometry(0.5, 0.15, 0.5), 1.62, 11.12, 1.62, 0, Math.PI / 4, 0));
const lampGeo = mergeGeos(lampParts);
const lampGlowGeo = mergeGeos([tr(new THREE.SphereGeometry(0.3, 16, 12), 1.62, 10.98, 1.62)]);
lampGlowGeo.scale(1, 0.55, 1);

/* ---- traffic signal: pole + diagonal mast arm + hanging housing ---- */
const sigParts = [];
sigParts.push(tr(new THREE.CylinderGeometry(0.2, 0.26, 0.7, 12), 0, 0.35, 0));
sigParts.push(tr(new THREE.CylinderGeometry(0.085, 0.13, 5.9, 12), 0, 3.3, 0));
{
  const arm = new THREE.CylinderGeometry(0.05, 0.065, 3.3, 10);
  arm.rotateZ(-Math.PI / 2); arm.rotateY(-Math.PI / 4); arm.rotateZ(-0.06);
  arm.translate(1.16, 5.86, 1.16);
  sigParts.push(arm);
}
// signal housing block hanging at the arm end (local origin at lens centre)
sigParts.push(tr(new THREE.BoxGeometry(0.46, 1.2, 0.4), 2.32, 5.05, 2.32, 0, Math.PI / 4, 0));
const sigGeo = mergeGeos(sigParts);
function lensGeoAt(yOff) {
  const y = 5.05 + yOff;
  return mergeGeos([
    tr(new THREE.SphereGeometry(0.105, 12, 10), 2.32 - 0.2, y, 2.32 + 0.2),
    tr(new THREE.SphereGeometry(0.105, 12, 10), 2.32 + 0.2, y, 2.32 - 0.2)
  ]);
}
const sigRedGeo = lensGeoAt(0.36), sigAmberGeo = lensGeoAt(0), sigGreenGeo = lensGeoAt(-0.36);

/* ---- tree: trunk + branches merged, 3-blob foliage ---- */
const treeTrunkGeo = mergeGeos([
  tr(new THREE.CylinderGeometry(0.14, 0.24, 3.0, 10), 0, 1.5, 0),
  tr(new THREE.CylinderGeometry(0.07, 0.11, 1.4, 8), 0.4, 3.3, 0.1, 0, 0, -0.55),
  tr(new THREE.CylinderGeometry(0.07, 0.1, 1.3, 8), -0.35, 3.25, -0.15, 0.2, 0, 0.6)
]);
const treeLeafGeo = mergeGeos([
  tr(new THREE.IcosahedronGeometry(1.9, 1), 0, 5.0, 0),
  tr(new THREE.IcosahedronGeometry(1.45, 1), 1.25, 4.1, 0.35),
  tr(new THREE.IcosahedronGeometry(1.35, 1), -1.1, 4.3, -0.5),
  tr(new THREE.IcosahedronGeometry(1.2, 1), 0.1, 6.3, -0.2)
]);

/* ---- rooftop kit ---- */
const waterGeo = tr(new THREE.CylinderGeometry(1.5, 1.75, 3.6, 16), 0, 1.8, 0);
waterGeo.setAttribute('uv', waterGeo.attributes.uv); // keep
const waterTopGeo = tr(new THREE.ConeGeometry(2.0, 1.3, 16), 0, 0.65, 0);
const acGeo = tr(new THREE.BoxGeometry(2.2, 1.1, 1.7), 0, 0, 0);
const acFanGeo = tr(new THREE.CylinderGeometry(0.55, 0.55, 0.12, 14), 0, 0.6, 0);
const acGeoFull = mergeGeos([acGeo, acFanGeo]);
const antGeo = tr(new THREE.CylinderGeometry(0.22, 0.42, 1, 8), 0, 0.5, 0);
const antTipGeo = tr(new THREE.SphereGeometry(0.3, 10, 8), 0, 1.02, 0);
const antGeoFull = mergeGeos([antGeo, antTipGeo]);
const beaconGeo = new THREE.SphereGeometry(0.85, 12, 10);

function makeHelipadTexture() {
  const c = makeCanvas(256, 256), g = c.getContext('2d');
  g.fillStyle = '#1c2133'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#f2f5ff'; g.lineWidth = 14; g.beginPath(); g.arc(128, 128, 104, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 6; g.beginPath(); g.arc(128, 128, 74, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#f2f5ff'; g.fillRect(84, 80, 22, 96); g.fillRect(150, 80, 22, 96); g.fillRect(84, 116, 88, 22);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
}
const heliGeo = new THREE.CircleGeometry(4.0, 32); heliGeo.rotateX(-Math.PI / 2);
const heliMat = new THREE.MeshBasicMaterial({ map: makeHelipadTexture() });

/* ---- materials for street furniture ---- */
const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xffdca6, toneMapped: false });
const sigRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b2a, toneMapped: false });
const sigAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb02e, toneMapped: false });
const sigGreenMat = new THREE.MeshBasicMaterial({ color: 0x35ff9a, toneMapped: false });
const beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.5, 0.35), fog: false, toneMapped: false });
const waterMat = new THREE.MeshStandardMaterial({ color: 0x6b4a35, roughness: 0.85, metalness: 0.05, envMapIntensity: 0.5 });
const waterTopMat = new THREE.MeshStandardMaterial({ color: 0x4d3528, roughness: 0.85, metalness: 0.05 });
const acMat = new THREE.MeshStandardMaterial({ color: 0xb4b9c6, roughness: 0.42, metalness: 0.7, envMapIntensity: 0.9 });
const antMat = new THREE.MeshStandardMaterial({ color: 0x4a4759, roughness: 0.45, metalness: 0.75 });
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4c3626, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.3 });
const leafMat = new THREE.MeshStandardMaterial({ color: 0x2e6b47, roughness: 0.82, metalness: 0.0, flatShading: true, envMapIntensity: 0.45 });

const POOLS = {
  lamp: [new THREE.InstancedMesh(lampGeo, metalDarkMat, 270), 270],
  lampGlow: [new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, 270), 270],
  tsig: [new THREE.InstancedMesh(sigGeo, metalDarkMat, 270), 270],
  tred: [new THREE.InstancedMesh(sigRedGeo, sigRedMat, 90), 90],
  tamber: [new THREE.InstancedMesh(sigAmberGeo, sigAmberMat, 90), 90],
  tgreen: [new THREE.InstancedMesh(sigGreenGeo, sigGreenMat, 90), 90],
  treeTrunk: [new THREE.InstancedMesh(treeTrunkGeo, trunkMat, 400), 400],
  treeLeaf: [new THREE.InstancedMesh(treeLeafGeo, leafMat, 400), 400],
  water: [new THREE.InstancedMesh(waterGeo, waterMat, 110), 110],
  top: [new THREE.InstancedMesh(waterTopGeo, waterTopMat, 110), 110],
  ac: [new THREE.InstancedMesh(acGeoFull, acMat, 300), 300],
  ant: [new THREE.InstancedMesh(antGeoFull, antMat, 210), 210],
  beacon: [new THREE.InstancedMesh(beaconGeo, beaconMat, 210), 210],
  heli: [new THREE.InstancedMesh(heliGeo, heliMat, 36), 36],
  lobby: [new THREE.InstancedMesh(unitBoxGeo, lobbyMat, 190), 190],
  ledge: [new THREE.InstancedMesh(unitBoxGeo, trimInstMat, 620), 620],
  pent: [new THREE.InstancedMesh(unitBoxGeo, concreteMat, 210), 210],
  fin: [new THREE.InstancedMesh(unitBoxGeo, trimInstMat, 760), 760],
  canopy: [new THREE.InstancedMesh(unitBoxGeo, darkFrameMat, 320), 320]
};
for (const k in POOLS) {
  const m = POOLS[k][0];
  m.frustumCulled = false; m.count = 0;
  scene.add(m);
}
C.pools = POOLS;

/* lamp halo points (soft additive bloom companion, 1 draw call) */
const LIGHT_CAP = 270;
const haloTexture = A.haloTexture;
const lampHaloGeo = new THREE.BufferGeometry();
const lampHaloPos = new Float32Array(LIGHT_CAP * 3);
lampHaloGeo.setAttribute('position', new THREE.BufferAttribute(lampHaloPos, 3));
const lampHaloMat = new THREE.PointsMaterial({
  map: haloTexture, color: 0xffd9a0, size: 4.6, sizeAttenuation: true, transparent: true,
  opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false
});
const lampHalo = new THREE.Points(lampHaloGeo, lampHaloMat);
lampHalo.frustumCulled = false;
lampHaloGeo.setDrawRange(0, 0);
scene.add(lampHalo);

/* =======================================================================
   RINGS
   ======================================================================= */
const ringGeo = new THREE.TorusGeometry(5.4, 0.42, 12, 44);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffc44d, toneMapped: false });
const ringGlowGeo = new THREE.TorusGeometry(5.4, 1.5, 8, 36);
const ringGlowMat = new THREE.MeshBasicMaterial({ color: 0xff9a3d, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const ringHaloMat = new THREE.SpriteMaterial({ map: haloTexture, color: 0xffb25a, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });

function makeRing(ix, iz, rng, rec, group) {
  const alongZ = rng() < 0.55;
  let cx, cz, yaw;
  if (alongZ) {
    cx = ix * CELL + CELL / 2 + (rng() - 0.5) * 2.2;
    cz = iz * CELL + (rng() - 0.5) * CELL * 0.34;
    yaw = (rng() - 0.5) * 0.42;
  } else {
    cz = iz * CELL + CELL / 2 + (rng() - 0.5) * 2.2;
    cx = ix * CELL + (rng() - 0.5) * CELL * 0.34;
    yaw = Math.PI / 2 + (rng() - 0.5) * 0.42;
  }
  const y = 24 + rng() * 46;
  const axis = new THREE.Vector3(Math.sin(yaw), (rng() - 0.5) * 0.12, -Math.cos(yaw)).normalize();
  const mesh = new THREE.Group();
  const core = new THREE.Mesh(ringGeo, ringMat);
  const glow = new THREE.Mesh(ringGlowGeo, ringGlowMat);
  const halo = new THREE.Sprite(ringHaloMat); halo.scale.set(17, 17, 1);
  mesh.add(core); mesh.add(glow); mesh.add(halo);
  mesh.position.set(cx, y, cz);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
  group.add(mesh);
  return { mesh, baseY: y, axis, phase: rng() * 6.28, passed: false, core, glow };
}

/* =======================================================================
   CELL LIFECYCLE
   ======================================================================= */
function createCell(ix, iz) {
  const rng = rngFrom(hash2(ix, iz));
  const group = new THREE.Group();
  const rec = { ix, iz, group, buildings: [], props: [], rings: [] };
  const hasBuilding = rng() < 0.92;
  if (hasBuilding) genBuilding(ix, iz, rng, group, rec);
  if (rng() < 0.40) rec.rings.push(makeRing(ix, iz, rng, rec, group));

  // ---- street furniture at the intersection corner of this cell (lx,lz = intersection centre) ----
  const lx = ix * CELL + CELL / 2, lz = iz * CELL + CELL / 2;
  // two streetlamps at the (-,-) and (+,+) corners, arms reaching over the junction
  rec.props.push({ t: 'lamp', x: lx - LAMP_OFF, y: 0, z: lz - LAMP_OFF, ry: 0 });
  rec.props.push({ t: 'lampGlow', x: lx - LAMP_OFF, y: 0, z: lz - LAMP_OFF, ry: 0 });
  rec.props.push({ t: 'lamp', x: lx + LAMP_OFF, y: 0, z: lz + LAMP_OFF, ry: Math.PI });
  rec.props.push({ t: 'lampGlow', x: lx + LAMP_OFF, y: 0, z: lz + LAMP_OFF, ry: Math.PI });
  // two traffic signals on the other corners (alternating red / amber / green by neighbourhood)
  const sigs = [
    { x: lx - LAMP_OFF, z: lz + LAMP_OFF, ry: Math.PI / 2 },
    { x: lx + LAMP_OFF, z: lz - LAMP_OFF, ry: -Math.PI / 2 }
  ];
  for (let s = 0; s < 2; s++) {
    const sg = sigs[s];
    rec.props.push({ t: 'tsig', x: sg.x, y: 0, z: sg.z, ry: sg.ry });
    const which = (hash2(ix * 7 + s, iz * 13) % 3);
    rec.props.push({ t: which === 0 ? 'tred' : which === 1 ? 'tamber' : 'tgreen', x: sg.x, y: 0, z: sg.z, ry: sg.ry });
  }
  // trees on the sidewalk band: 1.6 m behind the curb, mid-block so they stay clear of the
  // lamps / signals on the intersection corners (v3.1 — previously they stood in the roadway)
  const treeLat = CELL / 2 - ROAD_HALF - 1.6;      // 24.9 m from the block centre (0.8–1.6 m behind curb with jitter)
  const treeAlong = 9;
  const slots = [[treeLat, treeAlong], [treeLat, -treeAlong], [-treeLat, treeAlong], [-treeLat, -treeAlong], [treeAlong, treeLat], [-treeAlong, treeLat], [treeAlong, -treeLat], [-treeAlong, -treeLat]];
  let nTrees = 2 + (hash2(ix + 31, iz - 17) % 2);
  for (let k = 0; k < nTrees; k++) {
    const idx = (hash2(ix * 3 + k * 17, iz * 5 - k) >>> 0) % 8;
    const sl = slots[(idx + k) % 8];
    const tx = ix * CELL + sl[0] + (rng() - 0.5) * 1.6, tz = iz * CELL + sl[1] + (rng() - 0.5) * 1.6;
    const sc = 0.82 + rng() * 0.42;
    const ry = rng() * 6.28;
    rec.props.push({ t: 'treeTrunk', x: tx, y: 0, z: tz, ry, sc, dens: 1 });
    rec.props.push({ t: 'treeLeaf', x: tx, y: 0, z: tz, ry, sc, dens: 1 });
  }

  scene.add(group);
  cells.set(keyOf(ix, iz), rec);
  return rec;
}

function removeCell(rec) {
  scene.remove(rec.group);
  rec.group.traverse((o) => { if (o.userData && o.userData.own && o.geometry) o.geometry.dispose(); });
}

let lastGenKey = '';
let propsDirty = true;
let groundSnapX = 1e9, groundSnapZ = 1e9;
let density = 1.0;
C.setDensity = function (d) { if (d !== density) { density = d; propsDirty = true; } };
C.markDirty = function () { propsDirty = true; };
C.forceRescan = function () { lastGenKey = ''; propsDirty = true; };

function rebuildProps() {
  const counts = {};
  for (const k in POOLS) counts[k] = 0;
  let hn = 0;
  let densCounter = 0;
  const tmpObj = new THREE.Object3D();
  for (const rec of cells.values()) {
    for (const p of rec.props) {
      const pool = POOLS[p.t];
      if (!pool) continue;
      const cap = pool[1];
      if (counts[p.t] >= cap) continue;
      if (p.dens != null) {
        densCounter++;
        if (((densCounter * 2654435761) >>> 0) / 4294967296 > p.dens * density) continue;
      }
      tmpObj.position.set(p.x, p.y, p.z);
      tmpObj.rotation.set(0, p.ry || 0, 0);
      if (p.w != null) tmpObj.scale.set(p.w, p.hh != null ? p.hh : 1, p.d != null ? p.d : p.w);
      else if (p.sc != null) tmpObj.scale.set(p.sc, p.sc, p.sc);
      else tmpObj.scale.set(1, p.sy || 1, 1);
      tmpObj.updateMatrix();
      pool[0].setMatrixAt(counts[p.t]++, tmpObj.matrix);
      if (p.t === 'lampGlow' && hn < LIGHT_CAP) {
        // halo sits at the glowing lamp head in world space
        const c = Math.cos(p.ry || 0), s = Math.sin(p.ry || 0);
        const ax = 1.62, az = 1.62;
        lampHaloPos[hn * 3] = p.x + ax * c + az * s;
        lampHaloPos[hn * 3 + 1] = 10.95;
        lampHaloPos[hn * 3 + 2] = p.z - ax * s + az * c;
        hn++;
      }
    }
  }
  for (const k in POOLS) {
    const m = POOLS[k][0];
    m.count = counts[k];
    m.instanceMatrix.needsUpdate = true;
  }
  lampHaloGeo.setDrawRange(0, hn);
  lampHaloGeo.attributes.position.needsUpdate = true;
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
    propsDirty = true;
  }
  if (propsDirty) { propsDirty = false; rebuildProps(); }
  const gx = cix * CELL, gz = ciz * CELL;
  if (gx !== groundSnapX || gz !== groundSnapZ) {
    groundSnapX = gx; groundSnapZ = gz;
    // ground uses world-space UVs; only keep the plane centred near the player
    A.groundPlane.position.x = gx; A.groundPlane.position.z = gz;
  }
}
C.updateCells = updateCells;

/* =======================================================================
   MOVING TRAFFIC (instanced vehicles + wheels + emissive lights)
   ======================================================================= */
const CAR_CAP = 84;
const CAR_COLORS = [0xf4f6fb, 0x2e3550, 0xe14b4b, 0xf2b134, 0x4fc3f7, 0xff8a3d, 0x9de3c8, 0x8a8fa8];
// sculpted car: lower body + hood/trunk + cabin
const carBodyGeo = mergeGeos([
  tr(new THREE.BoxGeometry(2.16, 0.52, 4.5), 0, 0, 0),
  tr(new THREE.BoxGeometry(2.0, 0.26, 4.0), 0, 0.34, 0),
  tr(new THREE.BoxGeometry(1.86, 0.5, 2.05), 0, 0.62, 0.1)
]);
const carCabinGeo = tr(new THREE.BoxGeometry(1.74, 0.42, 1.72), 0, 0.8, 0.1);
const lightBarGeo = new THREE.BoxGeometry(1.55, 0.16, 0.1);
const wheelGeo = tr(new THREE.CylinderGeometry(0.36, 0.36, 0.28, 12), 0, 0, 0, 0, 0, Math.PI / 2);
const carBodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.55, envMapIntensity: 1.0 });
const carCabinMat = new THREE.MeshStandardMaterial({ color: 0x141b2a, roughness: 0.12, metalness: 0.85, envMapIntensity: 1.1 });
const carWheelMat = new THREE.MeshStandardMaterial({ color: 0x0c0d12, roughness: 0.75, metalness: 0.2 });
const carLightFMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc, fog: false, toneMapped: false });
const carLightRMat = new THREE.MeshBasicMaterial({ color: 0xff3322, fog: false, toneMapped: false });
const carBodyInst = new THREE.InstancedMesh(carBodyGeo, carBodyMat, CAR_CAP);
const carCabinInst = new THREE.InstancedMesh(carCabinGeo, carCabinMat, CAR_CAP);
const carWheelInst = new THREE.InstancedMesh(wheelGeo, carWheelMat, CAR_CAP * 4);
const carLightFInst = new THREE.InstancedMesh(lightBarGeo, carLightFMat, CAR_CAP);
const carLightRInst = new THREE.InstancedMesh(lightBarGeo, carLightRMat, CAR_CAP);
for (const m of [carBodyInst, carCabinInst, carWheelInst, carLightFInst, carLightRInst]) { m.frustumCulled = false; m.count = CAR_CAP; scene.add(m); }
carWheelInst.count = CAR_CAP * 4;
const cars = C.cars = [];
const carRng = rngFrom(90210);
const CAR_RANGE = 3.2 * CELL;
const CAR_LANES = [LANE_W * 0.5, LANE_W * 1.5];   // lane centres 1.875 m / 5.625 m from the centre line (3.75 m lanes, v3.1)
function initTraffic() {
  cars.length = 0;
  for (let i = 0; i < CAR_CAP; i++) {
    const axis = i % 2;
    const dir = (i % 4 < 2) ? 1 : -1;
    cars.push({
      axis, dir,
      lane: -1 + Math.floor(carRng() * 3),
      laneOff: CAR_LANES[Math.floor(carRng() * CAR_LANES.length)],
      along: (carRng() * 2 - 1) * CAR_RANGE,
      speed: 10 + carRng() * 12,
      colorIdx: Math.floor(carRng() * CAR_COLORS.length)
    });
    carBodyInst.setColorAt(i, new THREE.Color(CAR_COLORS[cars[i].colorIdx]));
  }
  if (carBodyInst.instanceColor) carBodyInst.instanceColor.needsUpdate = true;
}
initTraffic();

const _co = new THREE.Object3D();
function updateTraffic(dt, focus) {
  const cix = Math.round(focus.x / CELL), ciz = Math.round(focus.z / CELL);
  const cxw = cix * CELL, czw = ciz * CELL;
  for (let i = 0; i < CAR_CAP; i++) {
    const car = cars[i];
    car.along += car.dir * car.speed * dt;
    let x, z, yaw;
    if (car.axis === 0) {
      if (car.along > czw + CAR_RANGE) { car.along = czw - CAR_RANGE; car.lane = cix + Math.floor(carRng() * 3) - 1; car.laneOff = CAR_LANES[Math.floor(carRng() * CAR_LANES.length)]; }
      else if (car.along < czw - CAR_RANGE) { car.along = czw + CAR_RANGE; car.lane = cix + Math.floor(carRng() * 3) - 1; car.laneOff = CAR_LANES[Math.floor(carRng() * CAR_LANES.length)]; }
      if (Math.abs(car.lane - cix) > 1) car.lane = cix + Math.floor(carRng() * 3) - 1;
      x = (car.lane + 0.5) * CELL - car.dir * car.laneOff;
      z = car.along; yaw = car.dir > 0 ? 0 : Math.PI;
    } else {
      if (car.along > cxw + CAR_RANGE) { car.along = cxw - CAR_RANGE; car.lane = ciz + Math.floor(carRng() * 3) - 1; car.laneOff = CAR_LANES[Math.floor(carRng() * CAR_LANES.length)]; }
      else if (car.along < cxw - CAR_RANGE) { car.along = cxw + CAR_RANGE; car.lane = ciz + Math.floor(carRng() * 3) - 1; car.laneOff = CAR_LANES[Math.floor(carRng() * CAR_LANES.length)]; }
      if (Math.abs(car.lane - ciz) > 1) car.lane = ciz + Math.floor(carRng() * 3) - 1;
      z = (car.lane + 0.5) * CELL - car.dir * car.laneOff;
      x = car.along; yaw = car.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    _co.rotation.set(0, yaw, 0);
    _co.position.set(x, 0.62, z); _co.updateMatrix(); carBodyInst.setMatrixAt(i, _co.matrix);
    _co.position.set(x, 1.0, z); _co.updateMatrix(); carCabinInst.setMatrixAt(i, _co.matrix);
    _co.position.set(x + sy * 2.27, 0.66, z + cy * 2.27); _co.updateMatrix(); carLightFInst.setMatrixAt(i, _co.matrix);
    _co.position.set(x - sy * 2.27, 0.72, z - cy * 2.27); _co.updateMatrix(); carLightRInst.setMatrixAt(i, _co.matrix);
    // wheels: local (±0.98, 0.36, ±1.42)
    let w = 0;
    for (const wx of [-0.98, 0.98]) for (const wz of [-1.42, 1.42]) {
      _co.position.set(x + wx * cy + wz * sy, 0.38, z - wx * sy + wz * cy);
      _co.updateMatrix();
      carWheelInst.setMatrixAt(i * 4 + w, _co.matrix);
      w++;
    }
  }
  carBodyInst.instanceMatrix.needsUpdate = true;
  carCabinInst.instanceMatrix.needsUpdate = true;
  carWheelInst.instanceMatrix.needsUpdate = true;
  carLightFInst.instanceMatrix.needsUpdate = true;
  carLightRInst.instanceMatrix.needsUpdate = true;
}
C.updateTraffic = updateTraffic;

/* =======================================================================
   TOD HOOK (city materials)
   ======================================================================= */
const _tc = new THREE.Color();
function hdrMatColor(mat, hex, k) {
  mat.color.setHex(hex);
  _tc.copy(mat.color);
  mat.color.setRGB(_tc.r * k, _tc.g * k, _tc.b * k);
}
WS.todHooks.push(function (T) {
  hdrMatColor(lampGlowMat, T === WS.TODS.night ? 0xffb45c : T.lamp, Math.max(0.9, T.lampGlow * 2.1));
  lampHaloMat.color.setHex(T === WS.TODS.night ? 0xffc27a : T.lamp); lampHaloMat.opacity = T.lampGlow * 0.6;
  const dayK = (T === WS.TODS.night) ? 1.5 : (T === WS.TODS.day ? 0.75 : 1.15);
  sigRedMat.color.setRGB(5.2 * dayK, 0.5 * dayK, 0.3 * dayK);
  sigAmberMat.color.setRGB(5.0 * dayK, 2.3 * dayK, 0.25 * dayK);
  sigGreenMat.color.setRGB(0.4 * dayK, 4.8 * dayK, 1.7 * dayK);
  beaconMat.color.setRGB(2.8 * dayK, 0.5 * dayK, 0.35 * dayK);
  carLightFMat.color.setRGB(T.carF[0], T.carF[1], T.carF[2]);
  carLightRMat.color.setRGB(T.carR[0], T.carR[1], T.carR[2]);
  // ring HDR emissive
  _tc.setHex(0xffc44d); ringMat.color.setRGB(_tc.r * 2.1, _tc.g * 2.1, _tc.b * 2.1);
  ringHaloMat.opacity = T.ringHalo;
  leafMat.color.setHex(T === WS.TODS.day ? 0x2f7a4c : (T === WS.TODS.night ? 0x1c3a34 : 0x3a6a44));
  heliMat.color.setHex(T === WS.TODS.day ? 0xffffff : 0xffffff);
});

})();
