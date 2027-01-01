/* =========================================================================
   WEB SWINGER 3.0 — ws-hero.js
   High-poly original hero 'AERIS' (v3): sculpted lathe torso, articulated
   limbs with fingers/boots/armor plates, PBR suit materials (fabric weave
   normal · clearcoat gloss panels · brushed pearl armor · emissive cyan).
   Original design — no spider emblem or third-party marks.
   ========================================================================= */
(function () {
'use strict';
const THREE = window.THREE;
if (!THREE) return;
const WS = window.WS3;
if (!WS || !WS.assets) return;
const A = WS.assets;

WS.buildHero = function () {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  rig.position.y = 0.46;
  rig.scale.setScalar(1.45);
  root.add(rig);

  const HN = A.heroNormals;
  const navy = new THREE.MeshPhysicalMaterial({
    color: 0x1a2342, roughness: 0.62, metalness: 0.08, normalMap: HN.weave, normalScale: new THREE.Vector2(0.55, 0.55),
    clearcoat: 0.16, clearcoatRoughness: 0.62, envMapIntensity: 1.0
  });
  const navyDark = new THREE.MeshStandardMaterial({
    color: 0x0b0f20, roughness: 0.4, metalness: 0.38, normalMap: HN.carbon, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 1.05
  });
  const crimson = new THREE.MeshPhysicalMaterial({
    color: 0xb81d2b, roughness: 0.36, metalness: 0.12, clearcoat: 0.6, clearcoatRoughness: 0.22,
    normalMap: HN.panel, normalScale: new THREE.Vector2(0.32, 0.32), envMapIntensity: 1.15
  });
  const pearl = new THREE.MeshPhysicalMaterial({
    color: 0xe9eef7, roughness: 0.2, metalness: 0.55, clearcoat: 0.7, clearcoatRoughness: 0.1, envMapIntensity: 1.25
  });
  const cyan = new THREE.MeshStandardMaterial({ color: 0x0a1a22, emissive: 0x63e2ff, emissiveIntensity: 3.4, roughness: 0.4, metalness: 0.0 });
  const lens = new THREE.MeshStandardMaterial({ color: 0x0e1418, emissive: 0xeaf6ff, emissiveIntensity: 3.0, roughness: 0.15, metalness: 0.3 });

  const sphere = (r, w, h, mat) => new THREE.Mesh(new THREE.SphereGeometry(r, w || 28, h || 20), mat);
  const cyl = (rt, rb, h, seg, mat) => new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 20), mat);
  const torus = (r, t, rs, ts, mat) => new THREE.Mesh(new THREE.TorusGeometry(r, t, rs || 10, ts || 32), mat);

  /* ---- pelvis ---- */
  const pelvis = sphere(0.2, 32, 24, navy);
  pelvis.scale.set(1.0, 0.78, 0.74); pelvis.position.y = -0.02; rig.add(pelvis);
  const belt = torus(0.14, 0.011, 10, 40, pearl);
  belt.rotation.x = Math.PI / 2; belt.position.y = 0.075; belt.scale.set(1, 1, 0.72); rig.add(belt);
  const beltGlow = torus(0.144, 0.0045, 8, 40, cyan);
  beltGlow.rotation.x = Math.PI / 2; beltGlow.position.y = 0.075; beltGlow.scale.set(1, 1, 0.72); rig.add(beltGlow);

  /* ---- torso (V-taper lathe, 36 segments) ---- */
  const torso = new THREE.Group(); torso.position.y = 0.1; rig.add(torso);
  const latheOf = (pts, seg) => {
    const v = pts.map((p) => new THREE.Vector2(p[0], p[1]));
    const geo = new THREE.LatheGeometry(v, seg || 36);
    geo.computeVertexNormals();
    geo.scale(1, 1, 0.62);
    return geo;
  };
  const lowerTorso = new THREE.Mesh(latheOf([
    [0.001, -0.045], [0.112, -0.045], [0.118, 0.005], [0.114, 0.05], [0.108, 0.08],
    [0.112, 0.12], [0.122, 0.16], [0.135, 0.205], [0.001, 0.205]
  ], 36), navy);
  torso.add(lowerTorso);
  const upperTorso = new THREE.Mesh(latheOf([
    [0.001, 0.165], [0.128, 0.165], [0.146, 0.2], [0.163, 0.245], [0.183, 0.29], [0.2, 0.33],
    [0.214, 0.38], [0.232, 0.43], [0.248, 0.475], [0.244, 0.52], [0.224, 0.56], [0.176, 0.60],
    [0.118, 0.632], [0.095, 0.645], [0.001, 0.652]
  ], 40), crimson);
  torso.add(upperTorso);
  // sculpted pectoral / abdominal panels (pearl trim strips)
  for (const s of [-1, 1]) {
    const pec = sphere(0.085, 20, 14, crimson);
    pec.scale.set(1.15, 0.8, 0.55); pec.position.set(s * 0.105, 0.44, -0.105); pec.rotation.y = s * 0.22; torso.add(pec);
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.13, 0.012), pearl);
    rib.position.set(s * 0.075, 0.255, -0.118); rib.rotation.z = -s * 0.14; rib.rotation.x = -0.12; torso.add(rib);
    // shoulder-blade plates on the back
    const scap = sphere(0.07, 16, 12, navyDark);
    scap.scale.set(1.2, 1.25, 0.45); scap.position.set(s * 0.1, 0.45, 0.117); scap.rotation.y = -s * 0.2; torso.add(scap);
  }
  const waistSeam = torus(0.142, 0.0055, 8, 40, cyan);
  waistSeam.rotation.x = Math.PI / 2; waistSeam.position.y = 0.185; waistSeam.scale.set(1, 1, 0.63); torso.add(waistSeam);
  const collar = torus(0.105, 0.013, 10, 32, pearl);
  collar.rotation.x = Math.PI / 2; collar.position.y = 0.628; collar.scale.set(1, 1, 0.72); torso.add(collar);
  const chestSeam = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.3, 0.016), cyan);
  chestSeam.position.set(0, 0.365, -0.128); chestSeam.rotation.x = -0.2; torso.add(chestSeam);
  const spineRidge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.32, 0.03), navyDark);
  spineRidge.position.set(0, 0.4, 0.128); spineRidge.rotation.x = 0.12; torso.add(spineRidge);
  const neck = cyl(0.062, 0.076, 0.1, 18, navyDark);
  neck.position.y = 0.675; torso.add(neck);

  /* ---- head (rounded ovoid helmet + angled pearl lenses) ---- */
  const head = new THREE.Group(); head.position.y = 0.755; torso.add(head);
  const skull = sphere(0.158, 36, 26, navy);
  skull.scale.set(0.94, 1.10, 1.0); head.add(skull);
  const nape = sphere(0.11, 22, 16, navyDark);
  nape.position.set(0, -0.055, 0.035); nape.scale.set(0.88, 1.0, 0.92); head.add(nape);
  const jaw = sphere(0.072, 20, 14, navyDark);
  jaw.position.set(0, -0.075, -0.062); jaw.scale.set(1.02, 0.72, 0.92); head.add(jaw);
  for (const s of [-1, 1]) {
    const trim = sphere(0.05, 18, 12, navyDark);
    trim.scale.set(2.12, 1.0, 0.40); trim.position.set(s * 0.062, 0.03, -0.124); trim.rotation.z = s * 0.42; head.add(trim);
    const eye = sphere(0.05, 18, 12, lens);
    eye.scale.set(1.86, 0.72, 0.40); eye.position.set(s * 0.061, 0.031, -0.134); eye.rotation.z = s * 0.42; head.add(eye);
    const temple = sphere(0.022, 10, 8, cyan);
    temple.scale.set(0.42, 1.35, 0.9); temple.position.set(s * 0.146, 0.012, 0.012); head.add(temple);
    // ear pods
    const pod = cyl(0.034, 0.03, 0.028, 16, pearl);
    pod.rotation.z = Math.PI / 2; pod.position.set(s * 0.148, -0.008, 0.02); head.add(pod);
  }
  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.02, 0.16), pearl);
  crest.position.set(0, 0.168, 0.03); crest.rotation.x = 0.18; head.add(crest);
  // subtle brow ridge
  const brow = torus(0.128, 0.007, 8, 32, navyDark);
  brow.rotation.x = Math.PI / 2 + 0.3; brow.position.set(0, 0.062, -0.02); brow.scale.set(1, 1, 1.02); head.add(brow);

  /* ---- arms: mesh joints + fingers ---- */
  function makeArm(side) {
    const shoulder = new THREE.Group(); shoulder.position.set(side * 0.285, 0.475, 0); torso.add(shoulder);
    const cap = sphere(0.104, 26, 18, crimson);
    cap.scale.set(1.06, 0.98, 1.0); cap.position.y = -0.004; shoulder.add(cap);
    const capTrim = torus(0.09, 0.006, 8, 28, pearl);
    capTrim.rotation.x = Math.PI / 2; capTrim.position.y = -0.062; capTrim.scale.set(1, 0.86, 1); shoulder.add(capTrim);
    const upper = cyl(0.076, 0.06, 0.25, 20, navy);
    upper.position.y = -0.158; shoulder.add(upper);
    const elbow = new THREE.Group(); elbow.position.y = -0.30; shoulder.add(elbow);
    elbow.add(sphere(0.063, 18, 14, navyDark));
    const elbowPad = sphere(0.05, 14, 10, crimson);
    elbowPad.scale.set(0.95, 0.95, 0.7); elbowPad.position.set(0, 0, 0.035); elbow.add(elbowPad);
    const fore = cyl(0.063, 0.049, 0.22, 20, navy);
    fore.position.y = -0.128; elbow.add(fore);
    const cuff = torus(0.052, 0.013, 8, 24, pearl);
    cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.244; elbow.add(cuff);
    if (side === 1) { // web-shooter band on the right wrist
      const band = torus(0.053, 0.009, 8, 24, cyan);
      band.rotation.x = Math.PI / 2; band.position.y = -0.222; elbow.add(band);
    }
    const hand = sphere(0.058, 20, 14, crimson);
    hand.scale.set(0.92, 1.14, 0.92); hand.position.y = -0.303; elbow.add(hand);
    // knuckles / fingers curled into a loose grip
    for (let f = 0; f < 4; f++) {
      const finger = cyl(0.0145, 0.012, 0.062, 10, crimson);
      finger.position.set((f - 1.5) * 0.024, -0.365, -0.012 + Math.abs(f - 1.5) * 0.008);
      finger.rotation.x = -0.55; elbow.add(finger);
      const tip = sphere(0.013, 10, 8, crimson);
      tip.position.set((f - 1.5) * 0.024, -0.392, -0.033 + Math.abs(f - 1.5) * 0.008); elbow.add(tip);
    }
    const thumb = cyl(0.015, 0.012, 0.05, 10, crimson);
    thumb.position.set(side * -0.048, -0.33, -0.02); thumb.rotation.z = side * 0.7; thumb.rotation.x = -0.3; elbow.add(thumb);
    return { shoulder, elbow };
  }

  /* ---- legs: thigh / knee guard / calf / sculpted boot with sole ---- */
  function makeLeg(side) {
    const hip = new THREE.Group(); hip.position.set(side * 0.105, -0.075, 0); rig.add(hip);
    hip.add(sphere(0.096, 20, 14, navyDark));
    const thigh = cyl(0.098, 0.072, 0.32, 22, navy);
    thigh.position.y = -0.195; hip.add(thigh);
    const thighPlate = sphere(0.062, 16, 12, crimson);
    thighPlate.scale.set(0.9, 1.9, 0.55); thighPlate.position.set(side * 0.032, -0.17, -0.05); hip.add(thighPlate);
    const knee = new THREE.Group(); knee.position.y = -0.40; hip.add(knee);
    knee.add(sphere(0.073, 20, 14, navyDark));
    const guard = sphere(0.05, 16, 12, crimson);
    guard.scale.set(0.95, 1.02, 0.62); guard.position.set(0, 0.004, -0.046); knee.add(guard);
    const shin = cyl(0.073, 0.054, 0.30, 22, navy);
    shin.position.y = -0.185; knee.add(shin);
    const cuff = torus(0.052, 0.014, 8, 24, pearl);
    cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.322; knee.add(cuff);
    const boot = sphere(0.074, 24, 16, crimson);
    boot.scale.set(0.96, 0.88, 2.2); boot.position.set(0, -0.40, -0.05); knee.add(boot);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.022, 0.3), navyDark);
    sole.position.set(0, -0.445, -0.05); knee.add(sole);
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.2, 0.014), cyan);
    seam.position.set(side * 0.058, -0.175, 0.012); knee.add(seam);
    const ankle = torus(0.05, 0.008, 8, 22, pearl);
    ankle.rotation.x = Math.PI / 2; ankle.position.y = -0.355; knee.add(ankle);
    return { hip, knee };
  }
  const armL = makeArm(-1), armR = makeArm(1);
  const legL = makeLeg(-1), legR = makeLeg(1);

  // night / sunset suit readability: subtle emissive lift + stronger IBL on the suit
  WS.todHooks.push(function (T) {
    const night = T === WS.TODS.night, day = T === WS.TODS.day;
    navy.emissive.setHex(night ? 0x142a5c : (day ? 0x000000 : 0x0a1226));
    navy.emissiveIntensity = night ? 1.1 : (day ? 0.0 : 0.32);
    navy.envMapIntensity = night ? 1.5 : 1.0;
    navyDark.emissive.setHex(night ? 0x101a36 : 0x000000);
    navyDark.emissiveIntensity = night ? 0.7 : 0.0;
    navyDark.envMapIntensity = night ? 1.5 : 1.05;
    crimson.emissive.setHex(night ? 0x5a0c14 : (day ? 0x000000 : 0x28060a));
    crimson.emissiveIntensity = night ? 1.05 : (day ? 0.0 : 0.32);
    crimson.envMapIntensity = night ? 1.45 : 1.15;
    pearl.envMapIntensity = night ? 1.5 : 1.25;
  });

  root.userData = {
    rig, torso, head,
    armL: armL.shoulder, elbowL: armL.elbow, armR: armR.shoulder, elbowR: armR.elbow,
    legL: legL.hip, kneeL: legL.knee, legR: legR.hip, kneeR: legR.knee
  };
  WS.scene.add(root);
  return root;
};

})();
