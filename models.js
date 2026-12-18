// 3D assets: the three weapon models (CC BY 4.0, Sketchfab — see assets/licenses/CREDITS.md), their animation/hands,
// icon rendering, the procedural drone, and shared glow/FX textures.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { WEAPONS } from './weapons.js';

/* ---------- shared sprite textures ---------- */
function canvasTex(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export const tex = {
  glow: canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.55)'); r.addColorStop(0.6, 'rgba(255,255,255,.12)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, s, s);
  }),
  ring: canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, s * 0.30, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,255,0)'); r.addColorStop(0.7, 'rgba(255,255,255,.9)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, s, s);
  }),
  star: canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, s, s);
    g.fillStyle = 'rgba(255,255,255,.9)';
    g.fillRect(s / 2 - 1.5, 4, 3, s - 8); g.fillRect(4, s / 2 - 1.5, s - 8, 3);
  }),
};

export function sprite(map, color, size, opacity = 1) {
  const m = new THREE.SpriteMaterial({ map, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  const s = new THREE.Sprite(m); s.scale.setScalar(size); return s;
}
export const glow = (color, size, opacity = 0.9) => sprite(tex.glow, color, size, opacity);

export function makeEnv(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  const t = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();
  return t;
}

/* ---------- loading ---------- */
const gltfs = {};
export const failed = [];
export const grenadeModel = () => {
  if (gltfs['grenade-a']) return gltfs['grenade-a'].scene.clone(true);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffb020 })));
  return g;
};

export async function loadModels() {
  const loader = new GLTFLoader();
  const names = [...new Set(Object.values(WEAPONS).map((w) => w.model)), 'grenade-a'];
  await Promise.all(names.map(async (n) => {
    try { gltfs[n] = await loader.loadAsync(`assets/models/${n}.glb`); }
    catch (e) { failed.push(`${n}: ${(e && e.message) || e}`); }
  }));
  const missing = Object.values(WEAPONS).filter((w) => !gltfs[w.model]).map((w) => w.model);
  if (missing.length) throw new Error('missing weapon models: ' + missing.join(', ') + ' — ' + failed.join(' | '));
}

/* ---------- helpers ---------- */
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const UP = new THREE.Vector3(0, 1, 0);
const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
const matSleeve = new THREE.MeshStandardMaterial({ color: 0x1c2218, roughness: 0.85, metalness: 0.0 });
const matGlove = new THREE.MeshStandardMaterial({ color: 0x121417, roughness: 0.7, metalness: 0.1 });

// stretch a unit cylinder between two points
function placeSeg(m, a, b, r) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 1e-6) { m.visible = false; return; }
  m.visible = true;
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(UP, dir.multiplyScalar(1 / len));
  m.scale.set(r, len, r);
}

/* ---------- AKM rig: real reload animation, hands driven by the animated bones ---------- */
const S_RIG = 0.019;                                   // metres per rig unit (AK ≈ 0.75 m — slightly under real size so it fits a phone screen)
function setupRig(info, src) {
  const { root, pivot } = info;
  root.traverse((m) => {
    if (m.isMesh) {
      m.frustumCulled = false;
      // the exported arm meshes are ~1000x too large in the file; we draw our own hands from the animated bones instead
      if (m.name === 'Object_20' || m.name === 'Object_22' || m.name.startsWith('Parallax')) m.visible = false;
    }
  });
  pivot.scale.setScalar(S_RIG);
  info.bounds = new THREE.Box3(new THREE.Vector3(-5.6 * S_RIG, -11.8 * S_RIG, -4.8 * S_RIG), new THREE.Vector3(-2.8 * S_RIG, -0.6 * S_RIG, 34.7 * S_RIG));
  info.muzzle = new THREE.Vector3(-4.2 * S_RIG, -2.6 * S_RIG, 34.7 * S_RIG);
  info.eject = new THREE.Vector3(-3.4 * S_RIG, -3.0 * S_RIG, 12 * S_RIG);

  const clip = src.animations[0];
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clip).play();
  let lastT = -1;
  const setClipTime = (t) => { if (Math.abs(t - lastT) > 1e-4) { mixer.setTime(t); lastT = t; } };
  setClipTime(0);

  // hands: cylinder segments stretched between the animated bones
  const bones = {};
  root.traverse((o) => { if (o.name && /^[LR]_/.test(o.name)) bones[o.name] = o; });
  const find = (prefix, end = false) => { const k = Object.keys(bones).find((n) => n.startsWith(prefix) && (end ? n.includes('_end') : !n.includes('_end'))); return k ? bones[k] : null; };
  const hands = new THREE.Group(); pivot.add(hands);
  const segs = [];
  const add = (a, b, r, mat) => { if (!a || !b) return; const m = new THREE.Mesh(cylGeo, mat); m.frustumCulled = false; hands.add(m); segs.push({ a, b, r, m }); };
  for (const s of ['L', 'R']) {
    const up = find(`${s}_Upperarm_`), fa = find(`${s}_Forearm_`), hd = find(`${s}_Hand_`);
    add(up, fa, 1.45, matSleeve); add(fa, hd, 1.15, matSleeve);
    for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const chain = [hd, find(`${s}_${f}1_`), find(`${s}_${f}2_`), find(`${s}_${f}3_`), find(`${s}_${f}3_`, true)].filter(Boolean);
      for (let i = 0; i < chain.length - 1; i++) add(chain[i], chain[i + 1], i === 0 ? 1.15 : 0.62, matGlove);
    }
    const th = [hd, find(`${s}_Thumb1_`), find(`${s}_Thumb2_`), find(`${s}_Thumb3_`)].filter(Boolean);
    for (let i = 0; i < th.length - 1; i++) add(th[i], th[i + 1], 0.7, matGlove);
    add(hd, find(`${s}_Middle1_`), 1.25, matGlove);   // palm
  }
  const A = new THREE.Vector3(), B = new THREE.Vector3();
  info.handsGroup = hands;
  info.update = (dt, st) => {
    const t = st.reloading ? (1 - st.reloadLeft / st.reloadTotal) * clip.duration : 0;
    setClipTime(t);
    pivot.updateMatrixWorld(true);
    for (const s of segs) {
      A.setFromMatrixPosition(s.a.matrixWorld); B.setFromMatrixPosition(s.b.matrixWorld);
      hands.worldToLocal(A); hands.worldToLocal(B);
      placeSeg(s.m, A, B, s.r);
    }
  };
}

/* ---------- static weapons: generic hands + procedural animation ---------- */
function makeHand() {
  const g = new THREE.Group();
  const fist = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), matGlove); fist.scale.set(0.026, 0.024, 0.04); g.add(fist);
  const knuck = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.018, 0.05), matGlove); knuck.position.set(0, 0.016, 0.004); g.add(knuck);
  const arm = new THREE.Mesh(cylGeo, matSleeve);
  return { g, arm, elbow: new THREE.Vector3(), place(pos) { g.position.copy(pos); placeSeg(arm, pos, new THREE.Vector3().copy(pos).add(this.elbow), 0.021); } };
}

function meshBox(root, test) {
  const box = new THREE.Box3(); let n = 0;
  root.updateMatrixWorld(true);
  root.traverse((m) => { if (m.isMesh && test(m.name)) { box.union(new THREE.Box3().setFromObject(m)); n++; } });
  return n ? box : null;
}
function reparent(parent, root, test, pivotPos) {
  const g = new THREE.Group(); g.position.copy(pivotPos); parent.add(g); parent.updateMatrixWorld(true);
  const list = []; root.traverse((m) => { if (m.isMesh && test(m.name)) list.push(m); });
  for (const m of list) g.attach(m);
  return g;
}

function setupAkmn(info) {
  const { root, pivot, w } = info;
  root.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(root);
  info.bounds = bb.clone();
  const cx = (bb.min.x + bb.max.x) / 2;
  info.muzzle = new THREE.Vector3(cx, bb.max.y - 0.05, bb.max.z);
  info.eject = new THREE.Vector3(cx - 0.03, bb.max.y - 0.06, bb.min.z + 0.5 * (bb.max.z - bb.min.z));
  const grip = meshBox(root, (n) => n.startsWith('bGrip')), hg = meshBox(root, (n) => n.startsWith('wHg'));
  const magBox = meshBox(root, (n) => n.startsWith('akmMag'));
  const rightPos = grip ? grip.getCenter(new THREE.Vector3()).add(new THREE.Vector3(0, grip.getSize(new THREE.Vector3()).y * 0.15, 0)) : new THREE.Vector3(cx, bb.min.y + 0.1, bb.min.z + 0.35);
  const leftHold = hg ? hg.getCenter(new THREE.Vector3()).add(new THREE.Vector3(0, -0.02, 0)) : new THREE.Vector3(cx, bb.min.y + 0.12, bb.max.z - 0.3);
  const magTop = magBox ? new THREE.Vector3((magBox.min.x + magBox.max.x) / 2, magBox.max.y, (magBox.min.z + magBox.max.z) / 2) : null;
  const magPivot = magTop ? reparent(pivot, root, (n) => n.startsWith('akmMag'), magTop) : null;
  const magCenter = magBox ? magBox.getCenter(new THREE.Vector3()) : leftHold.clone();

  const hands = new THREE.Group(); pivot.add(hands);
  const R = makeHand(), L = makeHand();
  R.elbow.set(-0.1, -0.3, -0.45); L.elbow.set(0.09, -0.3, -0.45);
  for (const h of [R, L]) { hands.add(h.g); hands.add(h.arm); }
  R.place(rightPos); L.place(leftHold);
  info.handsGroup = hands;
  const D = magCenter.clone().add(new THREE.Vector3(0, -0.32, -0.06));
  const lp = new THREE.Vector3(), off = new THREE.Vector3();
  info.update = (dt, st) => {
    const t = st.reloading ? (1 - st.reloadLeft / st.reloadTotal) * w.reload : -1;
    let tilt = 0, vis = true; lp.copy(leftHold); off.set(0, 0, 0);
    if (t >= 0) {
      if (t < 0.25) lp.lerpVectors(leftHold, magCenter, ease(t / 0.25));
      else if (t < 0.7) { lp.lerpVectors(magCenter, D, ease((t - 0.25) / 0.45)); off.copy(lp).sub(magCenter); }
      else if (t < 1.0) { lp.copy(D); vis = false; }
      else if (t < 1.5) { const k = ease((t - 1.0) / 0.5); lp.lerpVectors(D, magCenter, k); off.copy(lp).sub(magCenter); tilt = -0.32 * (1 - k); }
      else if (t < 1.9) { lp.copy(magCenter); tilt = 0; }
      else lp.lerpVectors(magCenter, leftHold, ease((t - 1.9) / 0.5));
    }
    L.place(lp);
    if (magPivot) { magPivot.position.copy(magTop).add(off); magPivot.rotation.x = tilt; magPivot.visible = vis; }
  };
}

function setupPeacemaker(info) {
  const { root, pivot, w } = info;
  root.rotation.y = Math.PI;                           // the model's barrel points -z; we want +z
  root.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(root);
  info.bounds = bb.clone();
  const cx = (bb.min.x + bb.max.x) / 2;
  info.muzzle = new THREE.Vector3(cx, bb.max.y - 0.012, bb.max.z);
  info.eject = new THREE.Vector3(cx - 0.015, bb.max.y - 0.02, bb.min.z + 0.4 * (bb.max.z - bb.min.z));
  const cyl = meshBox(root, (n) => n.startsWith('Cylinder')), ham = meshBox(root, (n) => n.startsWith('hammer')), grip = meshBox(root, (n) => n.startsWith('handgrip'));
  const cylC = cyl ? cyl.getCenter(new THREE.Vector3()) : new THREE.Vector3(cx, bb.max.y - 0.03, bb.min.z + 0.1);
  const cylPivot = reparent(pivot, root, (n) => n.startsWith('Cylinder'), cylC);
  const hamH = ham ? ham.getSize(new THREE.Vector3()).y : 0.05;
  const hamPivot = ham ? reparent(pivot, root, (n) => n.startsWith('hammer'), new THREE.Vector3((ham.min.x + ham.max.x) / 2, ham.min.y + 0.18 * hamH, (ham.min.z + ham.max.z) / 2)) : null;
  const gripC = grip ? grip.getCenter(new THREE.Vector3()) : new THREE.Vector3(cx, bb.min.y + 0.05, bb.min.z + 0.05);
  const rightPos = gripC.clone().add(new THREE.Vector3(0, 0.03, 0.005));
  const leftHold = gripC.clone().add(new THREE.Vector3(0.034, -0.01, 0.0));
  const hands = new THREE.Group(); pivot.add(hands);
  const R = makeHand(), L = makeHand();
  R.elbow.set(-0.09, -0.3, -0.42); L.elbow.set(0.1, -0.28, -0.42);
  for (const h of [R, L]) { hands.add(h.g); hands.add(h.arm); }
  R.place(rightPos); L.place(leftHold);
  info.handsGroup = hands;
  const COCK = -0.6, STEP = Math.PI / 3;
  info.shots = 0; info.sinceFire = 9;
  info.onFire = () => { info.shots++; info.sinceFire = 0; };
  const C = cylC.clone().add(new THREE.Vector3(0.05, -0.03, 0)), P = cylC.clone().add(new THREE.Vector3(0.1, -0.14, -0.06));
  const lp = new THREE.Vector3();
  // the round the left hand carries to the cylinder
  const bullet = new THREE.Group();
  const brass = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.9, roughness: 0.3 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.026, 8), brass); bullet.add(body);
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.006, 0.012, 8), new THREE.MeshStandardMaterial({ color: 0x8a5a2a, metalness: 0.6, roughness: 0.4 })); tip.position.y = 0.019; bullet.add(tip);
  bullet.rotation.z = Math.PI / 2 * 0.0; bullet.visible = false; hands.add(bullet);
  info.pose = { k: 0 };
  info.update = (dt, st) => {
    info.sinceFire += dt;
    let hAng = COCK, cAng = -info.shots * STEP; lp.copy(leftHold);
    let pose = 0, showBullet = false;
    if (st.reloading) {
      const t = (1 - st.reloadLeft / st.reloadTotal) * w.reload;
      pose = ease(t / 0.35) * (t < 2.1 ? 1 : 1 - ease((t - 2.1) / 0.5));
      hAng = COCK + 0.3 * ease(t / 0.3) - (t > 2.1 ? 0.3 * ease((t - 2.1) / 0.4) : 0);
      const k = clamp01((t - 0.3) / 1.8) * 6, n = Math.min(5, Math.floor(k));
      cAng = -(info.shots + (k >= 6 ? 6 : n + ease(k - n))) * STEP;
      if (t < 0.3) lp.lerpVectors(leftHold, C, ease(t / 0.3));
      else if (t < 2.1) { const ph = (k % 1); lp.lerpVectors(C, P, ph < 0.5 ? ease(ph * 2) : ease((1 - ph) * 2)); showBullet = ph > 0.5 && k < 6; }
      else lp.lerpVectors(C, leftHold, ease((t - 2.1) / 0.5));
    } else {
      const f = info.sinceFire;
      if (f < 0.06) hAng = COCK * (1 - f / 0.06);
      else if (f < 0.15) hAng = 0;
      else if (f < 0.4) { const k = ease((f - 0.15) / 0.25); hAng = COCK * k; cAng = -(info.shots - 1 + k) * STEP; }
    }
    if (hamPivot) hamPivot.rotation.x = hAng;
    cylPivot.rotation.z = cAng;
    L.place(lp);
    info.pose.k = pose;
    bullet.visible = showBullet;
    if (showBullet) bullet.position.copy(lp).add(new THREE.Vector3(0.0, 0.02, 0.0));
  };
}

/* ---------- weapon factory ---------- */
// Returns { pivot, bounds, muzzle, eject, update(dt,state), onFire(), handsGroup, w }.
// pivot: barrel along +z, up +y, in metres. bounds/muzzle/eject are in the pivot's parent space (metres).
export function makeWeapon(wid) {
  const w = WEAPONS[wid], src = gltfs[w.model];
  const root = skClone(src.scene);
  const pivot = new THREE.Group(); pivot.add(root);
  const info = { w, root, pivot, bounds: null, muzzle: null, eject: null, handsGroup: null, update() {}, onFire() {} };
  if (w.kind === 'rig') setupRig(info, src);
  else if (wid === 'akmn') setupAkmn(info);
  else setupPeacemaker(info);
  if (w.scale) {                                      // static models: uniform scale, applied to everything in the pivot's parent space
    pivot.scale.setScalar(w.scale);
    info.bounds.min.multiplyScalar(w.scale); info.bounds.max.multiplyScalar(w.scale);
    info.muzzle.multiplyScalar(w.scale); info.eject.multiplyScalar(w.scale);
  }
  return info;
}

/* ---------- icon rendering (3D thumbnails for UI) ---------- */
let ir = null, iscene = null, icam = null, iholder = null, lastKey = '', lastW = 0, lastH = 0;
const iconInfos = {};
function initIcons() {
  ir = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  ir.setPixelRatio(1);
  ir.toneMapping = THREE.ACESFilmicToneMapping;
  iscene = new THREE.Scene();
  iscene.environment = makeEnv(ir); iscene.environmentIntensity = 1.1;
  const k = new THREE.DirectionalLight(0xffffff, 2.2); k.position.set(2, 3, 4); iscene.add(k);
  const rim = new THREE.DirectionalLight(0x6fd0ff, 1.4); rim.position.set(-3, 1, -2); iscene.add(rim);
  icam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 50);
  icam.position.set(0, 0.25, 3); icam.lookAt(0, 0, 0);
  iholder = new THREE.Group(); iscene.add(iholder);
}
export function renderIcon(ctx, wid, _skin, W, H, yaw = 0.35) {
  if (!ir) initIcons();
  const info = iconInfos[wid] || (iconInfos[wid] = (() => { const i = makeWeapon(wid); if (i.handsGroup) i.handsGroup.visible = false; i.update(0, { reloading: false, reloadLeft: 0, reloadTotal: 1 }); return i; })());
  if (wid !== lastKey) { while (iholder.children.length) iholder.remove(iholder.children[0]); iholder.add(info.pivot); lastKey = wid; }
  if (W !== lastW || H !== lastH) { ir.setSize(W, H, false); lastW = W; lastH = H; }
  const b = info.bounds, c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
  info.pivot.position.copy(c).negate();
  iholder.rotation.y = Math.PI / 2 - yaw;           // +z (muzzle) points right
  const hw = Math.max(s.z * 0.58, s.y * 0.62 * W / H), hh = hw * H / W;
  icam.left = -hw; icam.right = hw; icam.top = hh; icam.bottom = -hh; icam.updateProjectionMatrix();
  ir.render(iscene, icam);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(ir.domElement, 0, 0, W, H);
}

/* ---------- drone (procedural, hard-surface sci-fi) ---------- */
export function buildDrone(boss) {
  const g = new THREE.Group();
  const bodyC = boss ? 0x2a0d12 : 0x1b2430, armorC = boss ? 0x6a1522 : 0x3b4a5a, lensC = boss ? 0xff3050 : 0xffa000, trimC = boss ? 0xff3050 : 0x40e0ff;
  const body = new THREE.MeshStandardMaterial({ color: bodyC, metalness: 0.75, roughness: 0.35 });
  const armor = new THREE.MeshStandardMaterial({ color: armorC, metalness: 0.6, roughness: 0.4 });
  const trim = new THREE.MeshBasicMaterial({ color: trimC });
  const flashMats = [body, armor];

  const core = new THREE.Mesh(new THREE.SphereGeometry(0.26, 24, 16), body); core.scale.set(1, 0.78, 1.15); g.add(core);
  for (const sx of [-1, 1]) {
    const pl = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.3, 4, 10), armor);
    pl.rotation.x = Math.PI / 2; pl.position.set(sx * 0.25, 0.02, 0.02); g.add(pl);
  }
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.3), armor); top.position.set(0, 0.2, -0.02); g.add(top);
  const visor = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.028, 10, 28), body); visor.position.z = 0.27; g.add(visor);
  const lensMat = new THREE.MeshBasicMaterial({ color: lensC });
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12), lensMat); lens.position.z = 0.27; g.add(lens);
  const lensGlow = glow(lensC, 0.55, 0.85); lensGlow.position.z = 0.3; g.add(lensGlow);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.3, 10), body); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, -0.15, 0.2); g.add(barrel);
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.03, 10), trim); tip.rotation.x = Math.PI / 2; tip.position.set(0, -0.15, 0.36); g.add(tip);
  const rotors = [];
  const n = boss ? 6 : 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (boss ? 0 : Math.PI / 4);
    const ax = Math.cos(a), az = Math.sin(a);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.34, 8), armor);
    arm.position.set(ax * 0.2, 0.06, az * 0.2); arm.lookAt(ax * 0.4, 0.06, az * 0.4); arm.rotateX(Math.PI / 2); g.add(arm);
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.06, 12), body); motor.position.set(ax * 0.37, 0.08, az * 0.37); g.add(motor);
    const rot = new THREE.Group(); rot.position.set(ax * 0.37, 0.125, az * 0.37);
    for (let k = 0; k < 2; k++) { const bl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.006, 0.03), body); bl.rotation.y = k * Math.PI / 2; rot.add(bl); }
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.17, 20), new THREE.MeshBasicMaterial({ color: trimC, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    disc.rotation.x = -Math.PI / 2; rot.add(disc);
    g.add(rot); rotors.push(rot);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), trim); led.position.set(ax * 0.37, 0.05, az * 0.37); g.add(led);
  }
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.2, 6), body); ant.position.set(0.1, 0.3, -0.12); g.add(ant);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2040 })); beacon.position.set(0.1, 0.41, -0.12); g.add(beacon);
  if (boss) {
    for (const sx of [-1, 1]) { const wg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.34), armor); wg.position.set(sx * 0.3, -0.06, 0.1); g.add(wg); const t = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 8), body); t.rotation.x = Math.PI / 2; t.position.set(sx * 0.3, -0.06, 0.34); g.add(t); }
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.012, 8, 64), trim); halo.rotation.x = Math.PI / 2; g.add(halo);
    g.userData.halo = halo;
  }
  const s = boss ? 2.55 : 1; g.scale.setScalar(s);
  return { g, lensMat, lensColor: lensC, lensGlow, rotors, flashMats, beacon };
}
