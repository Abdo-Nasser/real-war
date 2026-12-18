import * as THREE from 'three';
import { WEAPONS, SKINS, HELMETS, VESTS } from './weapons.js';
import { loadModels, failed, makeWeapon, makeEnv, buildDrone, glow, sprite, tex, renderIcon, grenadeModel } from './models.js';
import { getLoadout, initLoadout, showLoadout } from './loadout.js';
import { net, hostRoom, joinRoom, sendHost, sendTo, bcast } from './net.js';

const $ = (id) => document.getElementById(id);
const RAD = Math.PI / 180;
const rnd = (a, b) => a + Math.random() * (b - a);

/* ------------------------------------------------------------------ */
/* Tuning                                                              */
/* ------------------------------------------------------------------ */
const CFG = {
  hp: 100,
  mag: 30,
  reserve: 120,
  fireDelay: 0.11,
  reloadTime: 1.5,
  dmg: 25,
  critMul: 2,
  critFrac: 0.38,       // core radius as fraction of drone radius
  grenadeCd: 8,
  grenadeRadius: 4.5,
  grenadeDmg: 140,
  droneHp: 50,
  bossHp: 700,
  shotSpeed: 5.2,
  bossShotSpeed: 4.2,
  shotDmg: 8,
  bossShotDmg: 14,
  radarRange: 16,
};

/* ------------------------------------------------------------------ */
/* Renderer / scene                                                    */
/* ------------------------------------------------------------------ */
/* ---- quality / low-end mode: 2 = HIGH, 1 = MEDIUM, 0 = LOW. AUTO measures the frame rate and steps down (and back up) by itself ---- */
const QCFG = [
  { name: 'LOW', pr: 0.75, fx: 0.34, casings: false, radarEvery: 3, roiEvery: 2, trackEvery: 4 },
  { name: 'MED', pr: 1.25, fx: 0.67, casings: true, radarEvery: 2, roiEvery: 1, trackEvery: 3 },
  { name: 'HIGH', pr: 2, fx: 1, casings: true, radarEvery: 1, roiEvery: 1, trackEvery: 2 },
];
const cores = navigator.hardwareConcurrency || 8, mem = navigator.deviceMemory || 4;
const guess = (cores <= 2 || mem <= 1) ? 0 : (cores <= 4 || mem <= 2) ? 1 : 2;   // first guess from the hardware; AUTO then corrects it from the real frame rate
const Q = { pref: localStorage.getItem('rw_q') || 'auto', level: guess, cap: guess, lowEvals: 0, highEvals: 0, acc: 0, frames: 0, radarN: 0 };
if (Q.pref !== 'auto') Q.level = Math.max(0, Math.min(2, Number(Q.pref)));
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), alpha: true, antialias: guess >= 2 });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QCFG[Q.level].pr));
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 120);
scene.add(camera);
scene.add(new THREE.AmbientLight(0xffffff, 0.35));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(3, 6, 2);
scene.add(sun);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
scene.environment = makeEnv(renderer);
scene.environmentIntensity = 0.9;
renderer.autoClear = false;
// first-person weapons are drawn in their own pass with their own (wider, fixed) camera, so they never clip into the world
const vmScene = new THREE.Scene();
const vmCam = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
vmScene.environment = scene.environment; vmScene.environmentIntensity = 1.0;
vmScene.add(new THREE.AmbientLight(0xffffff, 0.45));
const vmSun = new THREE.DirectionalLight(0xffffff, 2.4); vmSun.position.set(1.5, 2.5, 1.5); vmScene.add(vmSun);

let baseFov = 62, zoom = 1;
function applyFov() { camera.fov = (2 * Math.atan(Math.tan(baseFov * RAD / 2) / zoom)) / RAD; camera.updateProjectionMatrix(); }
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  baseFov = w > h ? 46 : 62; // vertical FOV; phone cams are narrower in landscape
  applyFov();
  vmCam.aspect = w / h; vmCam.fov = w > h ? 58 : 72; vmCam.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
function qLabel() { return 'GFX: ' + (Q.pref === 'auto' ? 'AUTO · ' : '') + QCFG[Q.level].name; }
function applyQuality() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QCFG[Q.level].pr));
  resize();
  const b = document.getElementById('qBtn'); if (b) b.textContent = qLabel();
}
// called every frame with the real (unclamped) frame time
function watchFps(dtReal) {
  if (Q.pref !== 'auto' || !G.running || document.hidden) { Q.acc = 0; Q.frames = 0; return; }
  Q.acc += dtReal; Q.frames++;
  if (Q.acc < 2.5) return;
  const fps = Q.frames / Q.acc; Q.acc = 0; Q.frames = 0; Q.fps = fps;
  if (fps < 24) { Q.highEvals = 0; if (++Q.lowEvals >= 2 && Q.level > 0) { Q.level--; Q.lowEvals = 0; applyQuality(); banner('GRAPHICS: ' + QCFG[Q.level].name + ' (AUTO)'); } }
  else if (fps > 56 && Q.level < Q.cap) { Q.lowEvals = 0; if (++Q.highEvals >= 3) { Q.level++; Q.highEvals = 0; applyQuality(); } }
  else { Q.lowEvals = 0; Q.highEvals = 0; }
}

/* ------------------------------------------------------------------ */
/* Look controls: gyro on phones, drag on desktop                      */
/* ------------------------------------------------------------------ */
const look = { gyro: false, yaw: 0, pitch: 0, data: null, kick: 0 };
const _q = new THREE.Quaternion(), _q0 = new THREE.Quaternion(), _qk = new THREE.Quaternion();
const _e = new THREE.Euler();
const Q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const ZEE = new THREE.Vector3(0, 0, 1);

window.addEventListener('deviceorientation', (e) => {
  if (e.alpha == null || e.beta == null) return;
  look.data = e;
  look.gyro = true;
});

function screenAngle() {
  if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
  return window.orientation || 0;
}

function updateCamera(dt) {
  if (look.gyro && look.data) {
    _e.set(look.data.beta * RAD, look.data.alpha * RAD, -look.data.gamma * RAD, 'YXZ');
    _q.setFromEuler(_e);
    _q.multiply(Q1);
    _q.multiply(_q0.setFromAxisAngle(ZEE, -screenAngle() * RAD));
    camera.quaternion.copy(_q);
  } else {
    camera.rotation.set(look.pitch, look.yaw, 0, 'YXZ');
  }
  look.kick = Math.max(0, look.kick - dt * 0.05);
  if (look.kick > 0) camera.quaternion.multiply(_qk.setFromAxisAngle(new THREE.Vector3(1, 0, 0), look.kick));
}

/* ------------------------------------------------------------------ */
/* Real-world alignment: GPS position + compass heading                */
/* ------------------------------------------------------------------ */
// The game frame is the gyro's arbitrary start direction. geo.off rotates it to true north:  compass bearing = game yaw + geo.off
const geo = { fix: null, off: 0, trim: 0, src: 'none', cx: 0, cy: 0, abs: null, manual: false, denied: false, watching: false, sq: null, sqT: 0, calN: 0 };
window.addEventListener('deviceorientationabsolute', (e) => { if (e.alpha != null) geo.abs = e; });
// Generic Sensor API (Chrome on Android): absolute (north-referenced) orientation, more reliable than comparing two alpha events
function startNorthSensor() {
  try {
    if (!window.AbsoluteOrientationSensor || geo.sensor) return;
    const sn = new window.AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'screen' });
    sn.addEventListener('reading', () => { geo.sq = sn.quaternion; geo.sqT = performance.now(); });
    sn.addEventListener('error', () => {});
    sn.start(); geo.sensor = sn;
  } catch (_) {}
}
function startGeo() {
  startNorthSensor();
  if (geo.watching || !navigator.geolocation) { if (!navigator.geolocation) geo.denied = true; return; }
  geo.watching = true;
  navigator.geolocation.watchPosition((p) => {
    const c = p.coords, f = geo.fix;
    // light smoothing against GPS jitter
    const prev = geo.fix;
    geo.fix = f && Date.now() - f.t < 5000 ? { lat: f.lat + (c.latitude - f.lat) * 0.5, lon: f.lon + (c.longitude - f.lon) * 0.5, acc: c.accuracy, alt: c.altitude, aacc: c.altitudeAccuracy, t: Date.now() } : { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, aacc: c.altitudeAccuracy, t: Date.now() };
    if (net.mode !== 'solo' && G.running) sendRel('*', { t: 'g', lat: +geo.fix.lat.toFixed(7), lon: +geo.fix.lon.toFixed(7), acc: Math.round(c.accuracy || 0), alt: typeof c.altitude === 'number' ? +c.altitude.toFixed(1) : null, aacc: typeof c.altitudeAccuracy === 'number' ? Math.round(c.altitudeAccuracy) : null });   // share every fix right away
  }, () => { geo.denied = true; }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}
function updateCompass() {
  if (geo.manual || !look.gyro || !look.data) return;
  let off = null;
  const d = look.data;
  if (geo.sq && performance.now() - geo.sqT < 1000) {                                   // Android: AbsoluteOrientationSensor (east, north, up frame)
    const wv = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(geo.sq[0], geo.sq[1], geo.sq[2], geo.sq[3]));
    if (Math.abs(wv.z) < 0.85) {
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      off = Math.atan2(wv.x, wv.y) - Math.atan2(f.x, -f.z);
    }
  } else if (geo.abs && !d.absolute) off = -(geo.abs.alpha - d.alpha) * RAD;                   // Android: absolute vs relative alpha
  else if (d.absolute) off = 0;                                                         // browser already reports north-based alpha
  else if (typeof d.webkitCompassHeading === 'number' && !(d.webkitCompassAccuracy < 0)) { // iOS
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    if (Math.abs(f.y) < 0.6) off = (d.webkitCompassHeading + screenAngle()) * RAD - Math.atan2(f.x, -f.z);
  }
  if (off == null) return;
  if (geo.src === 'none') { geo.cx = Math.cos(off); geo.cy = Math.sin(off); } else { geo.cx = geo.cx * 0.97 + Math.cos(off) * 0.03; geo.cy = geo.cy * 0.97 + Math.sin(off) * 0.03; }
  geo.off = Math.atan2(geo.cy, geo.cx); geo.src = 'compass';
}
// where a roster entry is, relative to me, in game-frame polar coordinates (null if either GPS or north is unknown)
function realPos(r) {
  if (!geo.fix || r.lat == null || r.lon == null || (geo.src === 'none' && !visionOn())) return null;   // no compass: with vision on, the beacon sightings supply the missing north
  const e = (r.lon - geo.fix.lon) * RAD * 6371000 * Math.cos(geo.fix.lat * RAD), n = (r.lat - geo.fix.lat) * RAD * 6371000;
  const d = Math.hypot(e, n);
  // 3rd axis: height difference, only trusted when BOTH phones report a decent GPS altitude (it is usually 10-30 m off, so it is rarely used)
  let dy = 0;
  if (typeof geo.fix.alt === 'number' && typeof r.alt === 'number' && geo.fix.aacc > 0 && geo.fix.aacc <= 6 && r.aacc > 0 && r.aacc <= 6) dy = Math.max(-15, Math.min(15, r.alt - geo.fix.alt));
  return { az: Math.atan2(e, n) - geo.off - geo.trim, dist: Math.min(80, Math.max(2.5, d)), d, dy };
}
// manual fix: point the crosshair at a friend and tap ALIGN -> their GPS bearing becomes "where I'm looking"
function alignTo() {
  const me = geo.fix; if (!me) return banner('NO GPS FIX YET');
  let best = null;
  for (const r of roster.values()) { if (r.id === net.id || r.lat == null) continue; const e = (r.lon - me.lon) * RAD * Math.cos(me.lat * RAD), n = (r.lat - me.lat) * RAD, d = Math.hypot(e, n) * 6371000; if (d > 6 && (!best || d < best.d)) best = { r, d, b: Math.atan2(e, n) }; }
  if (!best) return banner('NEED A FRIEND >6 m AWAY');
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  geo.off = best.b - Math.atan2(f.x, -f.z); geo.trim = 0; geo.manual = true; geo.src = 'manual';
  banner(`ALIGNED TO ${best.r.name}`);
  updateTeamHud();
}

// desktop drag-to-look
let drag = null;
$('gl').addEventListener('pointerdown', (e) => { if (!look.gyro) drag = { x: e.clientX, y: e.clientY }; });
window.addEventListener('pointerup', () => { drag = null; });
window.addEventListener('pointermove', (e) => {
  if (!drag || look.gyro) return;
  look.yaw -= (e.clientX - drag.x) * 0.005;
  look.pitch = Math.max(-1.4, Math.min(1.4, look.pitch - (e.clientY - drag.y) * 0.005));
  drag = { x: e.clientX, y: e.clientY };
});

/* ------------------------------------------------------------------ */
/* Audio (synth, no assets)                                            */
/* ------------------------------------------------------------------ */
let ac = null;
function initAudio() {
  try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); ensureBus(); } catch (_) {}
}
function tone(type, f0, f1, dur, vol = 0.15) {
  if (!ac) return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
}
let noiseBuf = null;
function noise(dur, vol = 0.2, freq = 2000, type = 'lowpass') {
  if (!ac) return;
  if (!noiseBuf) {
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(ac.destination); s.start(t); s.stop(t + dur);
}
const SFX = {
  shoot() { noise(0.09, 0.22, 3500, 'highpass'); tone('square', 260, 60, 0.09, 0.12); },
  hit() { tone('triangle', 900, 500, 0.06, 0.12); },
  crit() { tone('triangle', 1500, 900, 0.1, 0.16); },
  kill() { noise(0.35, 0.3, 900); tone('sawtooth', 300, 40, 0.3, 0.12); },
  boom() { noise(0.8, 0.5, 500); tone('sine', 120, 25, 0.7, 0.4); },
  hurt() { tone('sawtooth', 140, 50, 0.3, 0.25); noise(0.15, 0.25, 600); },
  dshoot() { tone('sawtooth', 700, 220, 0.25, 0.08); },
  reload() { tone('square', 420, 380, 0.05, 0.1); setTimeout(() => tone('square', 300, 280, 0.06, 0.1), 700); },
  click() { tone('square', 200, 180, 0.03, 0.08); },
  whoosh() { noise(0.2, 0.12, 1800, 'bandpass'); },
  wave() { tone('sine', 330, 330, 0.15, 0.15); setTimeout(() => tone('sine', 495, 495, 0.25, 0.15), 160); },
  down() { tone('sawtooth', 400, 30, 1.2, 0.3); },
};
const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (_) {} };

/* ---- AK sound set: layered synthesis through a compressor + a small room reverb (no audio files) ---- */
let bus = null, rev = null, sfxOff = 0, lastTink = 0;
function ensureBus() {
  if (!ac || bus) return;
  if (!noiseBuf) {
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  bus = ac.createDynamicsCompressor();                 // keeps full-auto fire from clipping
  bus.threshold.value = -14; bus.knee.value = 12; bus.ratio.value = 6; bus.attack.value = 0.002; bus.release.value = 0.12;
  const out = ac.createGain(); out.gain.value = 0.9; bus.connect(out); out.connect(ac.destination);
  rev = ac.createConvolver();                           // synthetic room impulse: decaying noise
  const len = Math.floor(ac.sampleRate * 0.55), ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
  rev.buffer = ir;
  const wet = ac.createGain(); wet.gain.value = 0.7; rev.connect(wet); wet.connect(bus);
}
function envGain(t, dur, vol, atk, o) {
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + (atk || 0.001)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(bus);
  if (o.send) { const sg = ac.createGain(); sg.gain.value = o.send; g.connect(sg); sg.connect(rev); }
  return g;
}
// filtered noise burst. o: hp / lp / bp (+bp2 sweep, q) / send / delay / atk
function N(dur, vol, o = {}) {
  if (!ac) return; ensureBus();
  const t = ac.currentTime + sfxOff + (o.delay || 0);
  const s = ac.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  let node = s;
  const chain = (type, f, q) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.setValueAtTime(f, t); if (q) b.Q.value = q; node.connect(b); node = b; return b; };
  if (o.hp) chain('highpass', o.hp);
  if (o.lp) chain('lowpass', o.lp);
  if (o.bp) { const b = chain('bandpass', o.bp, o.q || 1); if (o.bp2) b.frequency.exponentialRampToValueAtTime(o.bp2, t + dur); }
  node.connect(envGain(t, dur, vol, o.atk, o));
  s.start(t, Math.random() * 0.8); s.stop(t + dur + 0.03);
}
// pitched oscillator with a downward/upward sweep
function T(type, f0, f1, dur, vol, o = {}) {
  if (!ac) return; ensureBus();
  const t = ac.currentTime + sfxOff + (o.delay || 0);
  const os = ac.createOscillator(); os.type = type;
  os.frequency.setValueAtTime(f0, t); os.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  let node = os;
  if (o.lp) { const b = ac.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = o.lp; node.connect(b); node = b; }
  node.connect(envGain(t, dur, vol, o.atk, o));
  os.start(t); os.stop(t + dur + 0.03);
}
const AK = {
  shot() {
    const v = rnd(0.94, 1.06);                                          // slight variation so full-auto doesn't sound like a loop
    N(0.05, 0.55, { hp: 1800 * v, atk: 0.0005 });                       // supersonic crack
    N(0.16, 0.40, { bp: 1100 * v, bp2: 500, q: 0.7, send: 0.25 });     // body of the report
    T('sawtooth', 190 * v, 60, 0.14, 0.22, { lp: 900 });                // growl
    T('sine', 120 * v, 38, 0.20, 0.55);                                 // low thump
    N(0.55, 0.3, { lp: 900, send: 1.2, delay: 0.01, atk: 0.01 });        // tail into the reverb
    N(0.012, 0.18, { hp: 3500, delay: 0.028 });                         // bolt-carrier tick
  },
  release() { N(0.012, 0.35, { hp: 2500 }); T('triangle', 1700, 900, 0.04, 0.12); N(0.05, 0.12, { bp: 900, q: 2, delay: 0.03 }); },
  magOut() { N(0.22, 0.22, { bp: 900, bp2: 2600, q: 1.2 }); T('sine', 180, 120, 0.12, 0.15, { delay: 0.1 }); },
  magDrop() { T('sine', 150, 55, 0.12, 0.45); N(0.08, 0.3, { lp: 500 }); N(0.03, 0.2, { hp: 2000, delay: 0.04 }); },
  magIn() { N(0.14, 0.2, { bp: 2400, bp2: 900, q: 1 }); },
  seat() { T('square', 280, 140, 0.03, 0.2); N(0.025, 0.35, { hp: 1500 }); T('sine', 95, 50, 0.12, 0.45, { delay: 0.005 }); },
  boltPull() { N(0.16, 0.25, { bp: 1800, bp2: 3200, q: 1.5 }); T('square', 220, 150, 0.05, 0.12, { delay: 0.1 }); },
  boltRelease() { N(0.035, 0.5, { hp: 1200 }); T('square', 330, 110, 0.05, 0.25); T('sine', 75, 40, 0.18, 0.5); N(0.12, 0.12, { bp: 1400, q: 3, delay: 0.02, send: 0.4 }); },
  draw() { N(0.18, 0.14, { bp: 600, bp2: 1400, q: 0.8 }); N(0.015, 0.3, { hp: 2000, delay: 0.14 }); T('sine', 110, 70, 0.08, 0.2, { delay: 0.15 }); },
  tink() { T('sine', 3300 * rnd(0.9, 1.1), 3000, 0.09, 0.07); T('sine', 5200, 4800, 0.05, 0.04); },
};


/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */
const G = {
  running: false, alive: false,
  hp: CFG.hp, armor: 0, maxArmor: 0, headRed: 0, vestRegen: 0, sinceHit: 0,
  slots: [], cur: 0, scoped: false, scopeOverlay: false, swapT: 0, reloadTotal: 1, burstLeft: 0, burstT: 0, pressed: false,
  reloading: 0, fireCd: 0, spread: 0,
  gCd: 0, firing: false,
  score: 0, wave: 0, best: Number(localStorage.getItem('rw_best') || 0),
  toSpawn: 0, spawnT: 0, bossPending: false, interT: 0,
  kills: 0, time: 0,
  lives: 3, elim: false, respawnT: 0, invuln: 0, over: false, name: 'PLAYER', bc: 0, mode: 'coop', yaw0: 0, lastHit: null,
};
const LIVES = 3;
const roster = new Map();   // peer id -> {id,name,lives,elim,down,score,kills}
let droneSeq = 0, shotSeq = 0, netT = 0, roomMode = 'pvp';
const avatars = new Map();   // versus: opponent id -> {g, mat, ph, flash, id}
const drones = [], shots = [], fx = [], grenades = [], tracers = [];

/* ------------------------------------------------------------------ */
/* Entities                                                            */
/* ------------------------------------------------------------------ */
const matShot = new THREE.MeshBasicMaterial({ color: 0xff3050 });
const geoShot = new THREE.SphereGeometry(0.13, 10, 10);
const geoSpark = new THREE.SphereGeometry(1, 8, 8);
const geoCase = new THREE.CylinderGeometry(0.005, 0.0055, 0.026, 8);
const matBrass = new THREE.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.9, roughness: 0.3 });
const matShell = new THREE.MeshStandardMaterial({ color: 0xc0262b, metalness: 0.2, roughness: 0.6 });
const casings = [];

// p = spawn params. The host generates them (and tells everyone); clients just replay what the host sent.
function spawnDrone(boss, p) {
  const r = boss ? 1.15 : 0.45;
  if (!p) {
    const hpv = (boss ? CFG.bossHp : CFG.droneHp) * (1 + 0.07 * Math.max(0, G.wave - 1));
    p = { id: ++droneSeq, boss: !!boss, az: rnd(0, Math.PI * 2), dist: rnd(10, 15), tgt: boss ? rnd(7, 9) : rnd(4.8, 8),
      y: rnd(-0.6, 2.4), speed: rnd(0.18, 0.4) * (Math.random() < 0.5 ? -1 : 1) * (boss ? 0.6 : 1), ph: rnd(0, 6), hp: hpv, maxhp: hpv };
    bcast(Object.assign({ t: 'spawn' }, p));
  } else if (drones.some((x) => x.id === p.id)) return;
  const b = buildDrone(boss);
  const d = {
    id: p.id, g: b.g, r, boss, lensMat: b.lensMat, lensColor: b.lensColor, lensGlow: b.lensGlow, rotors: b.rotors, flashMats: b.flashMats, beacon: b.beacon,
    hp: p.hp, maxhp: p.maxhp,
    az: p.az, dist: p.dist, tgt: p.tgt,
    y: p.y, speed: p.speed,
    ph: p.ph, fireT: rnd(1.8, 4), burst: 0, burstT: 0, flash: 0,
  };
  place(d);
  scene.add(b.g);
  drones.push(d);
}

function place(d) {
  d.g.position.set(Math.sin(d.az) * d.dist, d.y + Math.sin(G.time * 1.3 + d.ph) * 0.35, -Math.cos(d.az) * d.dist);
  d.g.lookAt(0, 0, 0);
  d.rotors.forEach((rt, i) => { rt.rotation.y = G.time * 48 * (i % 2 ? -1 : 1); });
  if (d.g.userData.halo) d.g.userData.halo.rotation.z = G.time * 1.2;
  d.beacon.visible = Math.floor(G.time * 3 + d.ph) % 2 === 0;
}

// o = shot params from the host (id, dir, tg = which player it is aimed at); the host makes them up itself
function spawnShot(d, o) {
  if (!o) {
    const tg = pickTarget(); if (!tg) return false;
    const dir0 = new THREE.Vector3().copy(d.g.position).negate().add(new THREE.Vector3(rnd(-0.15, 0.15), rnd(-0.1, 0.1), rnd(-0.15, 0.15))).normalize();
    o = { id: ++shotSeq, did: d.id, dir: [dir0.x, dir0.y, dir0.z], tg };
    bcast(Object.assign({ t: 'shot' }, o));
  }
  const m = new THREE.Group();
  m.add(new THREE.Mesh(geoShot, matShot));
  const gl = glow(0xff4060, 0.95, 0.95); m.add(gl);
  m.position.copy(d.g.position);
  const dir = new THREE.Vector3(o.dir[0], o.dir[1], o.dir[2]);
  const sp = d.boss ? CFG.bossShotSpeed : CFG.shotSpeed;
  scene.add(m);
  shots.push({ id: o.id, tg: o.tg, m, gl, vel: dir.multiplyScalar(sp), dmg: d.boss ? CFG.bossShotDmg : CFG.shotDmg, near: false, from: d.g.position.clone() });
  addFx(tex.glow, d.lensColor, d.g.position, 0.4, 1.2, 0.25);
  SFX.dshoot();
  return true;
}

function addFx(map, color, p, s0, s1, life, vel = null, grav = 0, op = 1) {
  const m = sprite(map, color, s0, op);
  m.position.copy(p); scene.add(m);
  fx.push({ m, t: 0, life, s0, s1, vel, grav, op });
}

// glow flash + hot star + shockwave ring + flying sparks
function burst(pos, color, size, n = 1, life = 0.35) {
  addFx(tex.glow, color, pos, size * 0.5, size * 1.8, life);
  if (Q.level > 0) {
    addFx(tex.star, 0xffffff, pos, size * 0.35, size * 1.2, life * 0.6);
    addFx(tex.ring, color, pos, size * 0.2, size * (n > 1 ? 3.4 : 1.6), life * 1.3, null, 0, 0.8);
  }
  const cnt = Math.max(1, Math.round((n === 1 ? 4 : n * 2) * QCFG[Q.level].fx));
  for (let i = 0; i < cnt; i++) {
    const v = new THREE.Vector3(rnd(-1, 1), rnd(-0.6, 1.2), rnd(-1, 1)).normalize().multiplyScalar(size * rnd(1.2, n === 1 ? 2.5 : 4));
    addFx(tex.glow, i % 3 === 0 ? 0xffffff : color, pos, Math.max(0.05, size * 0.16), 0, life * rnd(0.8, 1.6), v, 4);
  }
}

const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
const UPV = new THREE.Vector3(0, 1, 0);
function tracer(from, to, color = 0x9dffd0) {
  const len = from.distanceTo(to);
  const l = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  l.scale.set(0.011, len, 0.011);
  l.position.copy(from).add(to).multiplyScalar(0.5);
  l.quaternion.setFromUnitVectors(UPV, to.clone().sub(from).normalize());
  scene.add(l);
  tracers.push({ l, t: 0 });
}

const sharedGeo = new Set([geoShot, geoSpark, beamGeo]);
function removeFrom(arr, item, obj3d) {
  const i = arr.indexOf(item); if (i >= 0) arr.splice(i, 1);
  if (obj3d) {
    scene.remove(obj3d);
    obj3d.traverse((o) => {
      if (o.material && o.material !== matShot && o.material.dispose) o.material.dispose();
      if (o.geometry && !o.isSprite && !sharedGeo.has(o.geometry)) o.geometry.dispose();
    });
  }
}

/* ------------------------------------------------------------------ */
/* Combat                                                              */
/* ------------------------------------------------------------------ */
const fwd = new THREE.Vector3(), rgt = new THREE.Vector3(), upv = new THREE.Vector3();

// ray from origin along dir vs sphere centre c radius R -> t or -1
function raySphere(dir, c, R) {
  const b = dir.dot(c);
  if (b <= 0) return -1;
  const cc = c.dot(c);
  const disc = b * b - (cc - R * R);
  if (disc < 0) return -1;
  return b - Math.sqrt(disc);
}

const curSlot = () => G.slots[G.cur];
const curSkin = () => (curSlot() ? curSlot().skin : SKINS.standard);
const tracerColor = (sk) => (sk.cycle ? new THREE.Color().setHSL((G.time * 0.3) % 1, 0.9, 0.65).getHex() : sk.tracer);

function shootSound(k) {
  switch (k) {
    case 'pistol': noise(0.08, 0.2, 3500, 'highpass'); tone('square', 300, 70, 0.08, 0.1); break;
    case 'smg': noise(0.05, 0.16, 4000, 'highpass'); tone('square', 240, 80, 0.05, 0.08); break;
    case 'ak': AK.shot(); break;
    case 'rifle': noise(0.12, 0.28, 2500, 'highpass'); tone('sawtooth', 180, 45, 0.12, 0.14); break;
    case 'sup': noise(0.06, 0.1, 1800, 'bandpass'); tone('triangle', 200, 70, 0.07, 0.07); break;
    case 'shotgun': noise(0.3, 0.45, 1200); tone('sine', 110, 30, 0.25, 0.3); break;
    case 'sniper': noise(0.5, 0.4, 1500); tone('sawtooth', 120, 25, 0.45, 0.25); break;
    case 'revolver': noise(0.25, 0.35, 1800); tone('square', 150, 40, 0.22, 0.2); break;
    case 'knife': SFX.whoosh(); break;
    default: SFX.shoot();
  }
}

// a point in viewmodel space -> the point ~dist m in front of the main camera that appears at the same screen position
const _ndc = new THREE.Vector3();
function viewToWorld(p, dist = 0.5) {
  _ndc.copy(p).project(vmCam);
  camera.updateMatrixWorld();
  return new THREE.Vector3(_ndc.x, _ndc.y, 0.5).unproject(camera).sub(camera.position).normalize().multiplyScalar(dist);
}
function viewPoint(local) {
  vm.group.updateMatrixWorld(true);
  return vm.info.pivot.localToWorld(local.clone());
}
function muzzlePos() {
  if (!vm.info) return new THREE.Vector3(0.1, -0.08, -0.5).applyQuaternion(camera.quaternion);
  return viewToWorld(viewPoint(vm.info.muzzle));
}

// returns true when the trigger press was consumed
function fire() {
  if (!G.alive) return false;
  const sl = curSlot();
  if (!sl) return false;
  const w = sl.w;
  if (G.reloading > 0 || G.fireCd > 0 || G.swapT > 0) return false;
  if (w.melee) return slash(w);
  if (sl.mag <= 0) { SFX.click(); G.fireCd = 0.3; reload(); return true; }
  sl.mag--; G.fireCd = w.delay;
  if (w.burst) { G.burstLeft = w.burst - 1; G.burstT = w.burstGap; }
  shotFx(w);
  fireRays(w, sl.skin);
  if (G.mode === 'pvp') sendRel('*', { t: 'pf' });
  return true;
}

function ejectCasing(w) {
  if (!vm.info || !QCFG[Q.level].casings) return;
  const m = new THREE.Mesh(geoCase, w.sound === 'revolver' ? matBrass : matBrass);
  m.position.copy(viewToWorld(viewPoint(vm.info.eject), 0.45)); scene.add(m);
  const v = new THREE.Vector3(rnd(0.8, 1.4), rnd(0.9, 1.7), rnd(0.2, 0.9)).applyQuaternion(camera.quaternion);
  casings.push({ m, vel: v, spin: new THREE.Vector3(rnd(-14, 14), rnd(-14, 14), rnd(-14, 14)), t: 0 });
}

function shotFx(w) {
  if (w.sound !== 'revolver') ejectCasing(w);
  if (vm.info) vm.info.onFire();
  G.spread = Math.min(1, G.spread + w.spreadAdd);
  look.kick = Math.min(0.09, look.kick + w.kick * (G.scoped ? 0.5 : 1));
  shootSound(w.sound); buzz(w.kick > 0.02 ? 25 : 8);
  flashScreen(0.03 + 0.05 * w.flash);
  vm.recoil = Math.min(1.5, vm.recoil + 0.5 + w.kick * 20);
  vm.flash = 0.06;
}

function fireRays(w, skin) {
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  rgt.set(1, 0, 0).applyQuaternion(camera.quaternion);
  upv.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const n = w.pellets || 1;
  const sp = (w.spread0 + G.spread * 0.035) * (G.scopeOverlay ? 0.25 : G.scoped ? 0.55 : 1);
  const a = sp + (n > 1 ? w.pelletSpread : 0);
  const muzzle = muzzlePos();
  const col = tracerColor(skin);
  const bt0 = visionOn() ? beaconTarget() : null;   // camera-based hit under the crosshair (Versus)
  for (let i = 0; i < n; i++) {
    const dir = fwd.clone().addScaledVector(rgt, rnd(-a, a)).addScaledVector(upv, rnd(-a, a)).normalize();
    let best = null, bt = 1e9, kind = null;
    for (const d of drones) {
      const t = raySphere(dir, d.g.position, d.r * 1.05);
      if (t > 0 && t < bt) { bt = t; best = d; kind = 'drone'; }
    }
    for (const s of shots) {
      const t = raySphere(dir, s.m.position, 0.32);
      if (t > 0 && t < bt) { bt = t; best = s; kind = 'shot'; }
    }
    let avHead = false;
    if (bt0 && i === 0) {                         // the camera saw this player's beacon where you aimed
      const a0 = avatars.get(bt0.id), rp0 = a0 ? realPos(roster.get(bt0.id)) : null;
      best = a0 || { id: bt0.id, flash: 0 }; kind = 'av'; avHead = false; bt = rp0 ? rp0.d : 8;
    } else if (!visionOn()) for (const a of avatars.values()) {   // GPS-hitbox fallback (no camera / vision turned off)
      const h = avatarHitT(a, dir);
      if (h && h.t < bt) { bt = h.t; best = a; kind = 'av'; avHead = h.head; }
    }
    const end = dir.clone().multiplyScalar(best ? bt : 40);
    tracer(muzzle, end, col);
    if (kind === 'drone') {
      const c = best.g.position;
      const perp2 = c.lengthSq() - Math.pow(dir.dot(c), 2);
      const crit = Math.sqrt(Math.max(0, perp2)) < best.r * CFG.critFrac;
      const falloff = 1 - (1 - w.minMul) * Math.min(1, bt / w.range);
      damageDrone(best, w.dmg * falloff * (crit ? CFG.critMul : 1), end, crit);
    } else if (kind === 'av') {
      avatarHit(best, w.dmg * (1 - (1 - w.minMul) * Math.min(1, bt / w.range)), avHead, end);
    } else if (kind === 'shot') {
      shotDown(best);
      G.score += 25; SFX.hit(); hitMarker(false);
    }
  }
}

// an enemy shot was shot out of the air (by anyone): remove it everywhere
function shotDown(s, silent) {
  burst(s.m.position, 0xffb0b8, 0.5, 1, 0.25);
  removeFrom(shots, s, s.m);
  if (!silent) { if (net.isHost) bcast({ t: 'sgone', id: s.id }); else sendHost({ t: 'sdown', id: s.id }); }
}

function extraShot(w, sl) {
  if (sl.mag <= 0) return;
  sl.mag--; shotFx(w); fireRays(w, sl.skin);
}

// melee: parry incoming shots in front of you
function slash(w) {
  G.fireCd = w.delay; vm.slash = 1; SFX.whoosh(); buzz(10);
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  let n = 0;
  for (const s of shots.slice()) {
    const p = s.m.position;
    if (p.length() < w.range && p.clone().normalize().dot(fwd) > 0.3) {
      burst(p, 0xffffff, 0.7, 1, 0.25); removeFrom(shots, s, s.m); G.score += 50; n++;
    }
  }
  if (n) { SFX.crit(); hitMarker(true); }
  return true;
}

function dmgNumber(pos, amt, crit) {
  const v = pos.clone().project(camera);
  if (v.z > 1) return;
  const e = document.createElement('div');
  e.className = 'dn' + (crit ? ' crit' : '');
  e.textContent = Math.round(amt);
  e.style.left = ((v.x * 0.5 + 0.5) * window.innerWidth + rnd(-14, 14)) + 'px';
  e.style.top = ((-v.y * 0.5 + 0.5) * window.innerHeight - 20) + 'px';
  $('dnums').appendChild(e);
  setTimeout(() => e.remove(), 800);
}

function addFeed(html, hs) {
  const f = $('feed');
  const e = document.createElement('div');
  e.className = 'kf' + (hs ? ' hs' : '');
  e.innerHTML = html;
  f.appendChild(e);
  while (f.children.length > 4) f.firstChild.remove();
  setTimeout(() => e.remove(), 4000);
}

function damageDrone(d, amt, pos, crit) {
  d.hp -= amt; d.flash = 0.12;
  burst(pos, crit ? 0xff5050 : 0xffe080, crit ? 0.5 : 0.3, 1, 0.2);
  dmgNumber(pos, amt, crit);
  hitMarker(crit); crit ? SFX.crit() : SFX.hit();
  G.score += crit ? 20 : 10;
  if (net.isHost) { if (d.hp <= 0) killDrone(d, crit, net.id); }
  else sendHost({ t: 'hit', id: d.id, amt, crit: !!crit });   // the host decides when a drone dies
}

function killDrone(d, crit, by) {
  if (!drones.includes(d)) return;
  if (net.isHost) bcast({ t: 'dead', id: d.id, by, crit: !!crit });
  const sk = curSkin();
  const big = sk.bigKill ? 1.5 : 1;
  burst(d.g.position, sk.kill || (d.boss ? 0xff4060 : 0xffa030), d.r * 3.4 * big, Math.round((d.boss ? 18 : 8) * big), 0.7);
  addFx(tex.glow, 0xffffff, d.g.position, d.r * 2, d.r * 7 * big, 0.25);
  SFX.kill();
  if (!by || by === net.id) {
    buzz(20);
    G.score += d.boss ? 1000 : 100; G.kills++;
    const w = curSlot() ? curSlot().w.name : '';
    addFeed(`<b>${w}</b> ${crit ? '⌖' : '✕'} ${d.boss ? 'GUNSHIP' : 'DRONE'} <em>+${d.boss ? 1000 : 100}</em>`, crit);
  } else {
    const r = roster.get(by);
    addFeed(`<b>${esc(r ? r.name : 'ALLY')}</b> ${crit ? '⌖' : '✕'} ${d.boss ? 'GUNSHIP' : 'DRONE'}`, crit);
  }
  removeFrom(drones, d, d.g);
}

function reload() {
  const sl = curSlot();
  if (!G.alive || !sl || sl.w.melee || G.reloading > 0 || sl.mag >= sl.w.mag || sl.reserve <= 0) return;
  setScope(false);
  G.reloading = G.reloadTotal = sl.w.reload; G.cueIdx = 0;
  if (!sl.w.reloadCues) SFX.reload();
  if (sl.w.sound === 'revolver') for (let i = 0; i < sl.w.mag - sl.mag; i++) ejectCasing(sl.w);   // dump the spent cases
}

function swapWeapon(to) {
  if (!G.alive || G.slots.length < 2) return;
  const next = typeof to === 'number' ? to : G.cur ^ 1;
  if (next === G.cur) return;
  G.cur = next; G.reloading = 0; G.swapT = 0.35; G.burstLeft = 0; G.fireCd = 0.2;
  setScope(false); buildViewmodel(); updateWeaponHud();
  if (curSlot().w.drawSound) AK[curSlot().w.drawSound](); else SFX.click();
}

function setScope(on) {
  const sl = curSlot();
  if (on && (!sl || sl.w.melee || G.reloading > 0 || G.swapT > 0)) return;
  G.scoped = !!on;
  G.scopeOverlay = !!(on && sl.w.zoom);          // full scope view only for optic weapons
  zoom = on ? (sl.w.zoom || sl.w.adsZoom || 1.25) : 1;   // iron-sight ADS gets a mild zoom
  applyFov();
  $('cam').style.transform = on ? `scale(${zoom})` : '';
  $('scope').style.display = G.scopeOverlay ? 'block' : 'none';
  $('cross').style.display = on ? 'none' : '';
}

function throwGrenade() {
  if (!G.alive || G.gCd > 0) return;
  G.gCd = CFG.grenadeCd;
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const m = grenadeModel(); m.scale.setScalar(0.5);
  m.position.set(0.15, -0.2, -0.3).applyQuaternion(camera.quaternion);
  m.add(glow(0xffb020, 0.4, 0.6));
  scene.add(m);
  grenades.push({ m, vel: fwd.clone().multiplyScalar(15).add(new THREE.Vector3(0, 1.5, 0)), t: 0 });
  SFX.whoosh(); buzz(15);
}

function explode(pos) {
  burst(pos, 0xffa040, CFG.grenadeRadius, 1, 0.5);
  burst(pos, 0xff5020, CFG.grenadeRadius * 0.6, 10, 0.7);
  SFX.boom(); buzz([40, 30, 80]);
  shake = 0.5;
  for (const d of drones.slice()) {
    const dist = d.g.position.distanceTo(pos);
    if (dist < CFG.grenadeRadius + d.r) {
      const f = 1 - Math.min(1, dist / (CFG.grenadeRadius + d.r));
      damageDrone(d, CFG.grenadeDmg * (0.3 + 0.7 * f), d.g.position, false);
    }
  }
  for (const a of avatars.values()) { const dist = a.g.position.distanceTo(pos); if (dist < CFG.grenadeRadius) avatarHit(a, 90 * (0.3 + 0.7 * (1 - dist / CFG.grenadeRadius)), false, a.g.position); }
  for (const s of shots.slice()) {
    if (s.m.position.distanceTo(pos) < CFG.grenadeRadius) { shotDown(s); G.score += 25; }
  }
}

/* ------------------------------------------------------------------ */
/* Waves                                                               */
/* ------------------------------------------------------------------ */
function startWave() {
  G.wave++;
  G.bossPending = G.wave % 3 === 0;
  G.toSpawn = Math.min(3 + G.wave, 11) - (G.bossPending ? 2 : 0);
  G.spawnT = 0.5;
  banner(G.bossPending ? `WAVE ${G.wave} — BOSS` : `WAVE ${G.wave}`);
  SFX.wave();
  bcast({ t: 'wave', n: G.wave, boss: G.bossPending });
}

// between waves everyone still in the fight is patched up
function waveClear() {
  if (G.alive) { G.hp = Math.min(CFG.hp, G.hp + 20); G.armor = Math.min(G.maxArmor, G.armor + 15); }
  for (const sl of G.slots) if (!sl.w.melee) sl.reserve += Math.ceil(sl.w.mag * 1.2);
  banner('WAVE CLEAR  +HP  +AMMO');
}

function waveLogic(dt) {
  if (G.over) return;
  if (G.interT > 0) {
    G.interT -= dt;
    if (G.interT <= 0) startWave();
    return;
  }
  if (G.toSpawn > 0 || G.bossPending) {
    G.spawnT -= dt;
    if (G.spawnT <= 0) {
      if (G.bossPending && G.toSpawn <= 1) { spawnDrone(true); G.bossPending = false; }
      else { spawnDrone(false); G.toSpawn--; }
      G.spawnT = rnd(0.7, 1.4);
    }
  } else if (drones.length === 0) {
    waveClear(); bcast({ t: 'clear' });
    G.interT = 3.5;
  }
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
let shake = 0, vigT = 0, hitT = 0, dmgT = 0, bannerT = 0;
const hud = {
  hp: $('hp'), armor: $('armor'), ammo: $('ammo'), score: $('score'), wave: $('wave'), gren: $('gren'), gcd: $('gcd'),
  vig: $('vig'), flash: $('flash'), hit: $('hit'), banner: $('banner'),
  dmgwrap: $('dmgwrap'), dmgring: $('dmgring'), radar: $('radar').getContext('2d'),
  cross: [...document.querySelectorAll('#cross i[data-s]')],
};

let tagT = 0;
function showTag(t) { const e = $('tag'); e.textContent = t; e.style.opacity = 1; tagT = 0.8; }
function banner(t) { hud.banner.textContent = t; hud.banner.style.opacity = 1; bannerT = 2.2; }
function hitMarker(crit) { hud.hit.className = crit ? 'crit' : ''; hud.hit.style.opacity = 1; hitT = 0.15; }
function flashScreen(a) { hud.flash.style.opacity = a; setTimeout(() => (hud.flash.style.opacity = 0), 30); }

function hurt(amount, fromPos, crit) {
  if (!G.alive || G.invuln > 0) return;
  const head = crit === undefined ? Math.random() < 0.28 : crit;
  let dmg = amount;
  if (head) { dmg = amount * (1 + 0.8 * (1 - G.headRed)); showTag('HEADSHOT'); }
  else if (G.armor > 0) {
    const ab = Math.min(G.armor, dmg * 0.66);
    G.armor -= ab; dmg -= ab;
    if (G.armor <= 0) showTag('ARMOR BROKEN');
  }
  G.hp -= dmg; G.sinceHit = 0; vigT = 0.5;
  hud.vig.style.boxShadow = 'inset 0 0 120px 40px rgba(255,0,30,.75)';
  SFX.hurt(); buzz([60, 40, 60]); shake = Math.max(shake, 0.25);
  if (fromPos) {
    const rel = relAngle(fromPos);
    hud.dmgring.style.transform = `rotate(${rel}rad)`;
    hud.dmgwrap.style.transition = 'none'; hud.dmgwrap.style.opacity = 1;
    requestAnimationFrame(() => { hud.dmgwrap.style.transition = 'opacity .9s'; hud.dmgwrap.style.opacity = 0; });
  }
  if (G.hp <= 0) die();
}

// angle of world point relative to where the camera looks (0 = ahead, +ve = right), radians
function relAngle(p) {
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const a = Math.atan2(p.x, -p.z);
  const f = Math.atan2(fwd.x, -fwd.z);
  let r = a - f;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function drawRadar() {
  const c = hud.radar, S = 208, R = S / 2;
  c.clearRect(0, 0, S, S);
  c.strokeStyle = 'rgba(125,255,176,.35)'; c.lineWidth = 1;
  c.beginPath(); c.arc(R, R, R - 2, 0, 7); c.moveTo(R, 2); c.lineTo(R, S - 2); c.moveTo(2, R); c.lineTo(S - 2, R);
  c.arc(R, R, (R - 2) / 2, 0, 7); c.stroke();
  const fovH = 2 * Math.atan(Math.tan(camera.fov * RAD / 2) * camera.aspect);
  c.fillStyle = 'rgba(125,255,176,.15)';
  c.beginPath(); c.moveTo(R, R); c.arc(R, R, R - 2, -Math.PI / 2 - fovH / 2, -Math.PI / 2 + fovH / 2); c.closePath(); c.fill();
  const plot = (p, col, sz) => {
    const rel = relAngle(p), d = Math.min(1, Math.hypot(p.x, p.z) / CFG.radarRange) * (R - 6);
    c.fillStyle = col; c.beginPath(); c.arc(R + Math.sin(rel) * d, R - Math.cos(rel) * d, sz, 0, 7); c.fill();
  };
  for (const d of drones) plot(d.g.position, d.boss ? '#ff3050' : '#ffa000', d.boss ? 9 : 6);
  for (const s of shots) plot(s.m.position, '#ff8090', 3);
  for (const a of avatars.values()) {
    const sn = visionOn() ? seenFresh(a.id) : null, col = BEACONS[(roster.get(a.id) || {}).bc | 0].hex;
    if (sn) {                       // camera has the beacon: exact bearing, distance from GPS
      const rp = realPos(roster.get(a.id)), dd = rp ? rp.d : 8;
      plot(new THREE.Vector3(Math.sin(sn.az) * dd, 0, -Math.cos(sn.az) * dd), col, 8);
      c.strokeStyle = col; c.lineWidth = 2; const rel = relAngle(new THREE.Vector3(Math.sin(sn.az), 0, -Math.cos(sn.az))), dr = Math.min(1, dd / CFG.radarRange) * (R - 6);
      c.beginPath(); c.arc(R + Math.sin(rel) * dr, R - Math.cos(rel) * dr, 12, 0, 7); c.stroke();
    } else if (!visionOn() || a.real) { c.globalAlpha = visionOn() ? 0.45 : 1; plot(a.g.position, col, 6); c.globalAlpha = 1; }   // GPS-only: approximate (never draw the made-up virtual layout in vision mode)
  }
  if (G.mode === 'coop') for (const r of roster.values()) { if (r.id === net.id || r.elim) continue; const rp = realPos(r); if (rp) plot(new THREE.Vector3(Math.sin(rp.az) * rp.dist, 0, -Math.cos(rp.az) * rp.dist), '#' + colorOf(r.id).toString(16).padStart(6, '0'), 6); }
  c.fillStyle = '#7dffb0'; c.beginPath(); c.arc(R, R, 4, 0, 7); c.fill();
}

function updateDown() {
  const dn = $('down');
  if (G.running && !G.alive && !G.over) {
    dn.style.display = 'block';
    dn.innerHTML = G.elim ? 'ELIMINATED<small>WATCH YOUR SQUAD</small>' : `DOWN<small>${G.lives} ${G.lives === 1 ? 'LIFE' : 'LIVES'} LEFT · RESPAWN ${Math.max(1, Math.ceil(G.respawnT))}</small>`;
  } else dn.style.display = 'none';
}
function updateHud(dt) {
  updateDown();
  hud.hp.style.width = Math.max(0, G.hp / CFG.hp * 100) + '%';
  const sl = curSlot();
  hud.ammo.innerHTML = !sl ? '' : sl.w.melee ? '—' : G.reloading > 0 ? '<small>RELOADING</small>' : `${sl.mag} <small>/ ${sl.reserve}</small>`;
  hud.armor.style.width = G.maxArmor ? Math.max(0, G.armor / G.maxArmor * 100) + '%' : '0%';
  $('armorbar').style.visibility = G.maxArmor ? 'visible' : 'hidden';
  $('hpnum').textContent = Math.max(0, Math.ceil(G.hp)); $('arnum').textContent = Math.ceil(G.armor);
  if (tagT > 0) { tagT -= dt; if (tagT <= 0) $('tag').style.opacity = 0; }
  hud.score.textContent = G.score;
  hud.wave.textContent = G.mode === 'pvp' ? 'VERSUS' : `TRAINING · WAVE ${Math.max(1, G.wave)}`;
  const gr = G.gCd > 0;
  hud.gren.textContent = gr ? `GRENADE ${G.gCd.toFixed(0)}s` : 'GRENADE READY';
  hud.gcd.style.clipPath = `inset(0 0 ${gr ? 100 - (G.gCd / CFG.grenadeCd) * 100 : 100}% 0)`;
  const off = 8 + G.spread * 26;
  for (const el of hud.cross) { const [x, y] = el.dataset.s.split(',').map(Number); el.style.transform = `translate(${x * (off - 8)}px,${y * (off - 8)}px)`; }
  if (vigT > 0) { vigT -= dt; if (vigT <= 0) hud.vig.style.boxShadow = 'inset 0 0 120px 30px rgba(255,0,30,0)'; }
  if (hitT > 0) { hitT -= dt; if (hitT <= 0) hud.hit.style.opacity = 0; }
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) hud.banner.style.opacity = 0; }
  if (Q.radarN++ % QCFG[Q.level].radarEvery === 0) drawRadar();
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Viewmodel (procedural placeholder for generated art)                */
/* ------------------------------------------------------------------ */
const vm = {
  group: new THREE.Group(), holder: new THREE.Group(), info: null, infos: {},
  recoil: 0, flash: 0, slash: 0, ads: 0, flashObj: null,
  light: new THREE.PointLight(0xffb060, 0, 2.5, 1.6),
  sway: new THREE.Vector2(), prev: new THREE.Vector3(0, 0, -1),
  hip: new THREE.Vector3(), adsPos: new THREE.Vector3(),
};
vm.holder.rotation.y = Math.PI;        // weapon assets have the barrel on +z; view space looks down -z
vm.group.add(vm.holder);
vmScene.add(vm.group); vmScene.add(vm.light);

// where the weapon holder sits so that: x-centre / top-of-sights / rear-end land at the configured view-space spots
function holderPos(info, mode) {
  const b = info.bounds, v = info.w.view, cx = (b.min.x + b.max.x) / 2;
  const hip = mode === 'hip';
  return new THREE.Vector3((hip ? v.hip.x : 0) + cx, (hip ? v.hip.top : (v.ads.top || 0)) - b.max.y, (hip ? v.hip.rear : v.ads.rear) + b.min.z);
}

function buildViewmodel() {
  while (vm.holder.children.length) vm.holder.remove(vm.holder.children[0]);
  if (vm.flashObj) { vm.group.remove(vm.flashObj); vm.flashObj = null; }
  vm.recoil = 0; vm.slash = 0;
  const sl = curSlot();
  if (!sl) { vm.info = null; return; }
  const w = sl.w, sk = sl.skin;
  const info = vm.infos[w.id] || (vm.infos[w.id] = makeWeapon(w.id));   // one instance per weapon for the whole session
  vm.info = info;
  vm.holder.add(info.pivot);
  vm.hip = holderPos(info, 'hip'); vm.adsPos = holderPos(info, 'ads');
  vm.holder.position.copy(vm.hip);
  vm.light.color.setHex(sk.muzzle);
  if (w.flash > 0) {
    const f = new THREE.Group();
    f.add(glow(sk.muzzle, 0.28 * w.flash, 1));
    f.add(sprite(tex.star, 0xffffff, 0.2 * w.flash, 1));
    const streak = sprite(tex.glow, sk.muzzle, 0.5 * w.flash, 0.9); streak.scale.set(0.7 * w.flash, 0.06 * w.flash, 1); f.add(streak);
    f.visible = false; vm.group.add(f); vm.flashObj = f;
  }
}

function updateViewmodel(dt) {
  const g = vm.group, info = vm.info, sl = curSlot();
  g.visible = G.running && !G.scopeOverlay && !!info && !!sl;
  if (!g.visible) { vm.light.intensity = 0; return; }
  const t = G.time;
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  rgt.set(1, 0, 0).applyQuaternion(camera.quaternion);
  upv.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const dx = fwd.clone().sub(vm.prev); vm.prev.copy(fwd);
  const tx = THREE.MathUtils.clamp(-dx.dot(rgt) * 0.6, -0.03, 0.03), ty = THREE.MathUtils.clamp(-dx.dot(upv) * 0.6, -0.03, 0.03);
  const k = Math.min(1, dt * 10);
  vm.sway.x += (tx - vm.sway.x) * k; vm.sway.y += (ty - vm.sway.y) * k;
  vm.recoil = Math.max(0, vm.recoil - dt * 8);
  const reloading = G.reloading > 0;
  info.update(dt, { reloading, reloadLeft: G.reloading, reloadTotal: G.reloadTotal });
  // only the static weapons tilt/dip during reload; the AKM rig has its own full animation
  let dip = 0;
  if (reloading && sl.w.kind !== 'rig') dip = Math.sin((1 - G.reloading / G.reloadTotal) * Math.PI);
  const sw = Math.max(0, G.swapT / 0.35);
  vm.ads += ((G.scoped ? 1 : 0) - vm.ads) * Math.min(1, dt * 12);
  const a = vm.ads, L = THREE.MathUtils.lerp;
  vm.holder.position.set(
    L(vm.hip.x + vm.sway.x, vm.adsPos.x + vm.sway.x * 0.2, a),
    L(vm.hip.y + vm.sway.y + Math.sin(t * 1.6) * 0.0015 - sw * 0.25 - dip * 0.015, vm.adsPos.y, a),
    L(vm.hip.z + vm.recoil * 0.04, vm.adsPos.z + vm.recoil * 0.025, a),
  );
  g.rotation.set(vm.recoil * 0.1 * (1 - a * 0.5) - dip * 0.1, 0, dip * 0.06);
  // weapons can tilt themselves for the reload (revolver: roll the cylinder toward the shooter)
  const rp = sl.w.view.reloadPose, pk = info.pose ? info.pose.k : 0;
  vm.holder.rotation.y = Math.PI + (sl.w.view.hip.yaw || 0) * (1 - a);   // pistols angle inward at the hip, straight when aiming
  if (rp) { info.pivot.rotation.set(rp.rx * pk, 0, rp.rz * pk); vm.holder.position.y += rp.dy * pk; vm.holder.position.z += rp.dz * pk; }
  if (vm.flashObj) {
    vm.flashObj.visible = vm.flash > 0;
    if (vm.flash > 0) {
      vm.flash -= dt;
      const p = viewPoint(info.muzzle); g.worldToLocal(p);
      vm.flashObj.position.copy(p); vm.flashObj.position.z -= 0.02;
      vm.flashObj.scale.setScalar(rnd(0.8, 1.3)); vm.flashObj.rotation.z = rnd(0, 3);
      vm.light.position.copy(vm.flashObj.position);
    }
  }
  vm.light.intensity = vm.flash > 0 ? 6 : 0;
}

function updateWeaponHud() {
  const sl = curSlot();
  if (!sl) return;
  renderIcon($('wicon').getContext('2d'), sl.w.id, sl.skin.id, 224, 92, 0.35);
  $('wname').textContent = sl.w.name.toUpperCase();
  $('wskin').textContent = sl.skin.id === 'standard' ? sl.w.role : `${sl.skin.name} · ${sl.skin.tier}`.toUpperCase();
  $('bScope').style.display = sl.w.melee ? 'none' : 'flex';
  $('bScope').querySelector('span').textContent = sl.w.zoom ? 'SCOPE' : 'AIM';
}

let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  watchFps((now - last) / 1000);
  last = now;
  const portrait = window.innerHeight > window.innerWidth && window.innerWidth <= 900;
  if (G.running && !portrait) step(dt);
  updateCamera(dt);
  updateCompass();
  updateRoi(dt);
  updateViewmodel(dt);
  if (shake > 0) { camera.position.set(rnd(-1, 1) * shake * 0.08, rnd(-1, 1) * shake * 0.08, 0); shake = Math.max(0, shake - dt * 1.5); } else camera.position.set(0, 0, 0);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.clearDepth();
  renderer.render(vmScene, vmCam);
}

function step(dt) {
  G.time += dt;
  if (G.alive) {
    const sl = curSlot(), w = sl.w;
    G.fireCd = Math.max(0, G.fireCd - dt);
    G.gCd = Math.max(0, G.gCd - dt);
    G.swapT = Math.max(0, G.swapT - dt);
    G.spread = Math.max(0, G.spread - dt * (G.scoped ? 2.5 : 1.4));
    G.sinceHit += dt;
    if (G.vestRegen && G.sinceHit > 4 && G.armor < G.maxArmor) G.armor = Math.min(G.maxArmor, G.armor + G.vestRegen * dt);
    if (G.reloading > 0) {
      G.reloading -= dt;
      if (w.reloadCues) {                                    // sounds synced to the reload animation
        const pr = 1 - Math.max(0, G.reloading) / G.reloadTotal;
        while (G.cueIdx < w.reloadCues.length && pr >= w.reloadCues[G.cueIdx].p) AK[w.reloadCues[G.cueIdx++].s]();
      }
      if (G.reloading <= 0) { const n = Math.min(w.mag - sl.mag, sl.reserve); sl.mag += n; sl.reserve -= n; G.reloading = 0; }
    }
    if (G.burstLeft > 0) { G.burstT -= dt; if (G.burstT <= 0) { G.burstLeft--; G.burstT = w.burstGap; extraShot(w, sl); } }
    if (G.firing && (w.auto || G.pressed)) { if (fire()) G.pressed = false; }
  }
  if (G.invuln > 0) G.invuln -= dt;
  if (!G.alive && !G.elim && !G.over && G.respawnT > 0) { G.respawnT -= dt; if (G.respawnT <= 0) respawn(); }
  if (net.isHost && G.mode === 'coop') waveLogic(dt);
  updateAvatars(dt);
  netTick(dt);

  for (const d of drones.slice()) {
    d.az += d.speed * dt;
    d.dist += (d.tgt - d.dist) * Math.min(1, dt * 0.5);
    place(d);
    if (d.flash > 0) { d.flash -= dt; for (const m of d.flashMats) m.emissive.setHex(0x777777); } else for (const m of d.flashMats) m.emissive.setHex(0x000000);
    if (!net.isHost || !hasTargets()) continue;     // only the host decides when drones shoot
    d.fireT -= dt;
    const tele = d.fireT < 0.7 && d.fireT > 0;
    d.lensMat.color.setHex(tele && Math.floor(G.time * 14) % 2 ? 0xffffff : d.lensColor);
    d.lensGlow.scale.setScalar(tele ? 0.9 + Math.sin(G.time * 40) * 0.2 : 0.55);
    if (d.fireT <= 0) {
      if (d.boss) {
        if (d.burst === 0) d.burst = 3;
        d.burstT -= dt;
        if (d.burstT <= 0) { spawnShot(d); d.burst--; d.burstT = 0.28; if (d.burst === 0) d.fireT = rnd(2.2, 3.4); }
      } else { spawnShot(d); d.fireT = rnd(2.2, 4.2) - Math.min(1.2, G.wave * 0.08); }
    }
  }

  for (const s of shots.slice()) {
    s.m.position.addScaledVector(s.vel, dt);
    s.gl.scale.setScalar(0.85 + Math.sin(G.time * 25) * 0.15);
    const dist = s.m.position.length();
    if (!s.near && dist < 1.6) { s.near = true; SFX.whoosh(); }
    if (dist < 0.4) {
      removeFrom(shots, s, s.m);
      if (!s.tg || s.tg === net.id) hurt(s.dmg, s.from);   // shots aimed at a friend just fade out here
    }
  }

  for (const g of grenades.slice()) {
    g.t += dt; g.vel.y -= 6 * dt; g.m.position.addScaledVector(g.vel, dt); g.m.rotation.x += dt * 9;
    let hit = g.t > 1.4 || g.m.position.y < -1.8;
    if (!hit) for (const d of drones) if (d.g.position.distanceTo(g.m.position) < d.r + 0.15) { hit = true; break; }
    if (!hit) for (const a of avatars.values()) if (a.g.position.distanceTo(g.m.position) < 0.7) { hit = true; break; }
    if (hit) { const p = g.m.position.clone(); removeFrom(grenades, g, g.m); explode(p); }
  }

  for (const c of casings.slice()) {
    c.t += dt; c.vel.y -= 9.8 * dt;
    c.m.position.addScaledVector(c.vel, dt);
    c.m.rotation.x += c.spin.x * dt; c.m.rotation.y += c.spin.y * dt; c.m.rotation.z += c.spin.z * dt;
    if (c.m.position.y < -1.7) { if (!c.hit && G.time - lastTink > 0.06) { c.hit = true; lastTink = G.time; AK.tink(); } c.m.position.y = -1.7; c.vel.y *= -0.35; c.vel.x *= 0.6; c.vel.z *= 0.6; c.spin.multiplyScalar(0.5); }
    if (c.t > 1.5) { scene.remove(c.m); casings.splice(casings.indexOf(c), 1); }
  }
  for (const f of fx.slice()) {
    f.t += dt; const k = f.t / f.life;
    if (k >= 1) { removeFrom(fx, f, f.m); continue; }
    f.m.scale.setScalar(Math.max(0.001, f.s0 + (f.s1 - f.s0) * k));
    f.m.material.opacity = f.op * (1 - k);
    if (f.vel) { f.m.position.addScaledVector(f.vel, dt); f.vel.y -= f.grav * dt; }
  }
  for (const t of tracers.slice()) {
    t.t += dt; t.l.material.opacity = Math.max(0, 1 - t.t / 0.1);
    t.l.scale.x = t.l.scale.z = 0.011 * (1 - t.t / 0.14);
    if (t.t > 0.1) removeFrom(tracers, t, t.l);
  }
  updateHud(dt);
}

/* ------------------------------------------------------------------ */
/* Start / end                                                         */
/* ------------------------------------------------------------------ */
function resetGame() {
  for (const arr of [drones, shots, fx, grenades, tracers]) for (const o of arr.slice()) removeFrom(arr, o, o.g || o.m || o.l);
  for (const c of casings.splice(0)) scene.remove(c.m);
  const lo = getLoadout();
  const mk = (id) => { const w = WEAPONS[id]; return { w, skin: SKINS.standard, mag: w.mag, reserve: w.reserve }; };
  const vest = VESTS[lo.vest], helm = HELMETS[lo.helmet];
  Object.assign(G, {
    hp: CFG.hp, armor: vest.armor, maxArmor: vest.armor, vestRegen: vest.regen || 0, headRed: helm.red, sinceHit: 0,
    slots: [mk(lo.primary), mk(lo.secondary)], cur: 0, scoped: false, swapT: 0, burstLeft: 0,
    reloading: 0, fireCd: 0, spread: 0, gCd: 0, firing: false, pressed: false,
    score: 0, wave: 0, toSpawn: 0, bossPending: false, interT: 1.5, kills: 0, alive: true, running: true,
    lives: LIVES, elim: false, respawnT: 0, invuln: 0, over: false,
  });
  droneSeq = 0; shotSeq = 0; netT = 0; G.lastHit = null; clearAvatars();
  if (net.mode === 'host') G.mode = roomMode; else if (net.mode === 'solo') G.mode = 'coop';
  fwd.set(0, 0, -1).applyQuaternion(camera.quaternion); G.yaw0 = Math.atan2(fwd.x, -fwd.z);
  const old = new Map(roster); roster.clear();
  roster.set(net.id, row());
  if (net.mode === 'host') for (const id of net.conns.keys()) roster.set(id, { id, name: (old.get(id) || {}).name || 'ALLY', lives: LIVES, elim: false, down: false, dep: false, bc: (old.get(id) || {}).bc ?? freeBeacon(), score: 0, kills: 0 });
  setScope(false); buildViewmodel(); updateWeaponHud();
  banner(G.mode === 'pvp' ? 'VERSUS — LAST ONE STANDING' : 'GET READY'); updateTeamHud();
  if (net.mode === 'host') { bcast({ t: 'new', mode: G.mode }); pushPlayers(); }
  if (net.mode === 'client') sendHost({ t: 'ready' });   // host answers with the drones that are already flying
}

/* ------------------------------------------------------------------ */
/* Camera beacon hits: a hit is what the shooter actually SEES          */
/* ------------------------------------------------------------------ */
// GPS can't do better than a few metres, so in Versus every player wears a bright coloured beacon (vest, LED, or a spare phone
// showing ?beacon=N). When you fire, the phone camera looks at the pixels under the crosshair: that colour = that player is hit.
const BEACONS = [
  { name: 'RED', hex: '#ff2030', h: 0, tol: 20 },
  { name: 'GREEN', hex: '#18e040', h: 125, tol: 30 },
  { name: 'BLUE', hex: '#2a6bff', h: 225, tol: 25 },
  { name: 'YELLOW', hex: '#ffd800', h: 52, tol: 16 },
];
const vis = { camOk: false, on: localStorage.getItem('rw_vision') !== '0', min: Number(localStorage.getItem('rw_vismin') || 0.004), sat: 0.55, val: 0.45, maxFrac: 0.25, blink: localStorage.getItem('rw_blink') !== '0', win: 0.9, last: null, lastT: 0 };
const bcv = document.createElement('canvas'); bcv.width = bcv.height = 64;
const bctx = bcv.getContext('2d', { willReadFrequently: true });
const visionOn = () => G.mode === 'pvp' && vis.camOk && vis.on;
// per-phone colour calibration: every camera sees the beacon colours a bit differently (white balance, bloom)
let cal = {}; try { cal = JSON.parse(localStorage.getItem('rw_cal') || '{}') || {}; } catch (_) {}
const prm = (k) => cal[k] || { h: BEACONS[k].h, tol: BEACONS[k].tol, sat: vis.sat, val: vis.val };
// colour index of an RGB pixel, or -1
function classify(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx < 60) return -1;
  const sat = (mx - mn) / mx, val = mx / 255, dl = mx - mn;
  if (sat < 0.25) return -1;
  let h = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4;
  h = (h * 60 + 360) % 360;
  for (let k = 0; k < 4; k++) {
    const q = prm(k);
    if (sat < q.sat || val < q.val) continue;
    let dh = Math.abs(h - q.h); if (dh > 180) dh = 360 - dh;
    if (dh <= q.tol) return k;
  }
  return -1;
}
const roiPx = () => Math.round(window.innerHeight * (G.scopeOverlay ? 0.1 : G.scoped ? 0.12 : 0.15));   // search box around the crosshair, in screen px
// -> fraction (0..1) of the search box showing each beacon colour, or null when there is no camera frame
function scanBeacons() {
  const v = $('cam');
  if (!v || !v.videoWidth || v.readyState < 2) return null;
  const vw = v.videoWidth, vh = v.videoHeight;
  const sc = Math.max(window.innerWidth / vw, window.innerHeight / vh) * (zoom || 1);   // screen px per video px (object-fit: cover + ADS zoom)
  const side = Math.max(16, Math.min(vh, vw, roiPx() / sc));
  try { bctx.drawImage(v, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, 64, 64); } catch (_) { return null; }
  const d = bctx.getImageData(0, 0, 64, 64).data, cnt = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) { const k = classify(d[i], d[i + 1], d[i + 2]); if (k >= 0) cnt[k]++; }
  return cnt.map((c) => c / 4096);
}
// ---- blinking beacons: a real beacon flashes (~3.3 Hz), a red shirt or a wall does not. We keep ~1 s of recent samples per colour and
// only accept a colour that is seen BOTH lit and dark inside the window (modulation), so steady same-coloured things never count.
const rhist = [[], [], [], []], thist = [[], [], [], []];
let lastSample = 0;
const push = (arr, o) => { const t = o.t; arr.push(o); while (arr.length && t - arr[0].t > 1500) arr.shift(); };
function sampleRoi() {
  const f = scanBeacons(); if (!f) return;
  const t = performance.now(); lastSample = t;
  for (let k = 0; k < 4; k++) push(rhist[k], { t, v: f[k] });
}
// {max,min,ok,n} of a series over the last vis.win seconds; ok = bright enough AND clearly flashing
function blinkState(arr, minOn) {
  const t1 = performance.now(), lim = t1 - vis.win * 1000;
  let mx = 0, mn = Infinity, n = 0, best = null;
  for (let i = arr.length - 1; i >= 0; i--) {
    const e = arr[i]; if (e.t < lim) break;
    n++; if (e.v > mx) { mx = e.v; best = e; } if (e.v < mn) mn = e.v;
  }
  if (!n) return { max: 0, min: 0, ok: false, n: 0, best: null };
  const fresh = t1 - arr[arr.length - 1].t < 400;
  return { max: mx, min: mn, n, best, ok: fresh && n >= 4 && mx >= minOn && mn <= mx * 0.3 };
}
// which opponent (if any) is under the crosshair right now
function beaconTarget() {
  let f = null;
  if (!vis.blink) { f = scanBeacons(); if (!f) return null; }
  let best = null;
  for (const r of roster.values()) {
    if (r.id === net.id || r.elim || r.down || !r.dep || r.bc == null) continue;
    let score = 0;
    if (vis.blink) { const st = blinkState(rhist[r.bc], vis.min); if (st.ok) score = st.max; } else if (f[r.bc] >= vis.min) score = f[r.bc];
    if (score > 0 && (!best || score > best.f)) best = { id: r.id, f: score };
  }
  return best;
}
// feed the detectors on every camera frame (requestVideoFrameCallback), so the blink pattern is sampled fast enough
let vloop = false, vtick = 0;
function startVisionLoop() {
  if (vloop) return; vloop = true;
  const v = $('cam');
  const tick = () => {
    if (visionOn()) { if (vtick % QCFG[Q.level].roiEvery === 0) sampleRoi(); if (vtick % QCFG[Q.level].trackEvery === 0) trackBeacons(); vtick++; }
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); else setTimeout(tick, 45);
  };
  if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); else setTimeout(tick, 45);
  setInterval(() => { if (visionOn() && performance.now() - lastSample > 300) { sampleRoi(); trackBeacons(); } }, 100);   // watchdog if frame callbacks stall
}
// point the crosshair at a friend's beacon and tap CAL COLOR: learns how THIS camera sees that colour
function calibrateColor() {
  const v = $('cam');
  if (!v || !v.videoWidth || v.readyState < 2) return banner('NO CAMERA FRAME');
  const vw = v.videoWidth, vh = v.videoHeight, sc = Math.max(window.innerWidth / vw, window.innerHeight / vh) * (zoom || 1);
  const side = Math.max(16, Math.min(vh, vw, roiPx() / sc));
  bctx.drawImage(v, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, 64, 64);
  const d = bctx.getImageData(0, 0, 64, 64).data, bins = new Float32Array(36), px = [];
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 70 || mx - mn < 0.3 * mx) continue;
    const dl = mx - mn; let h = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4; h = (h * 60 + 360) % 360;
    const sat = dl / mx, val = mx / 255; px.push([h, sat, val]); bins[Math.floor(h / 10) % 36] += sat * val;
  }
  let pk = 0; for (let b = 1; b < 36; b++) if (bins[b] + bins[(b + 35) % 36] * 0.5 + bins[(b + 1) % 36] * 0.5 > bins[pk] + bins[(pk + 35) % 36] * 0.5 + bins[(pk + 1) % 36] * 0.5) pk = b;
  const hc = pk * 10 + 5, near = px.filter(([h]) => { let dh = Math.abs(h - hc); if (dh > 180) dh = 360 - dh; return dh <= 18; });
  if (near.length < 25) return banner('NO BEACON COLOUR UNDER THE CROSSHAIR - tap again (it may be in its dark blink phase)');
  let sx2 = 0, sy2 = 0, ss = 0, sv = 0;
  for (const [h, sa, va] of near) { sx2 += Math.cos(h * RAD); sy2 += Math.sin(h * RAD); ss += sa; sv += va; }
  const h = (Math.atan2(sy2, sx2) / RAD + 360) % 360, sa = ss / near.length, va = sv / near.length;
  // which friend is this? the opponent whose colour is closest to what the camera sees
  let best = null;
  for (const r of roster.values()) {
    if (r.id === net.id || r.bc == null) continue;
    let dh = Math.abs(h - prm(r.bc).h); if (dh > 180) dh = 360 - dh;
    if (!best || dh < best.dh) best = { k: r.bc, dh };
  }
  if (!best) return banner('NO OPPONENT TO CALIBRATE');
  cal[best.k] = { h: Math.round(h), tol: 24, sat: Math.max(0.25, +(sa * 0.6).toFixed(2)), val: Math.max(0.25, +(va * 0.6).toFixed(2)) };
  localStorage.setItem('rw_cal', JSON.stringify(cal));
  banner(`${BEACONS[best.k].name} CALIBRATED · HUE ${Math.round(h)}°`);
  $('calRst').style.display = '';
}
function resetCal() { cal = {}; localStorage.removeItem('rw_cal'); $('calRst').style.display = 'none'; banner('COLOUR CALIBRATION RESET'); }

// ---- full-frame tracking: where on screen is each friend's beacon? That gives an EXACT bearing (gyro frame) for the radar,
// and, compared with their GPS bearing, a continuous correction of this phone's compass error (geo.trim).
const seen = new Map();   // player id -> { az, el, t }
const tcv = document.createElement('canvas'); tcv.width = 160; tcv.height = 90;
const tctx = tcv.getContext('2d', { willReadFrequently: true });
const _ray = new THREE.Vector3();
function trackBeacons() {
  const v = $('cam');
  if (!v || !v.videoWidth || v.readyState < 2) return null;
  const vw = v.videoWidth, vh = v.videoHeight, W = window.innerWidth, H = window.innerHeight;
  tctx.drawImage(v, 0, 0, 160, 90);
  const d = tctx.getImageData(0, 0, 160, 90).data;
  const n = [0, 0, 0, 0], sx = [0, 0, 0, 0], sy = [0, 0, 0, 0];
  for (let p = 0, i = 0; i < d.length; i += 4, p++) {
    const k = classify(d[i], d[i + 1], d[i + 2]);
    if (k >= 0) { n[k]++; sx[k] += p % 160; sy[k] += (p / 160) | 0; }
  }
  const tNow = performance.now();
  for (let k = 0; k < 4; k++) push(thist[k], { t: tNow, n: n[k], sx: sx[k], sy: sy[k] });
  const sc = Math.max(W / vw, H / vh) * (zoom || 1);
  camera.updateMatrixWorld();
  const out = [];
  for (const r of roster.values()) {
    if (r.id === net.id || r.elim || r.down || !r.dep || r.bc == null) continue;
    const k = r.bc;
    let u = { n: n[k], sx: sx[k], sy: sy[k] };
    if (vis.blink) {                                                          // use the brightest (lit) frame of the last second, and require flashing
      const st = blinkState(thist[k].map((e) => ({ t: e.t, v: e.n })), 5);
      if (!st.ok) continue;
      const e = thist[k].find((q) => q.t === st.best.t); u = e || u;
    }
    if (u.n < 5 || u.n > 160 * 90 * vis.maxFrac) continue;                    // too small = noise; too big = a coloured wall, not a person
    const px = (u.sx / u.n + 0.5) * (vw / 160), py = (u.sy / u.n + 0.5) * (vh / 90);
    const scx = W / 2 + (px - vw / 2) * sc, scy = H / 2 + (py - vh / 2) * sc;
    _ray.set((scx / W) * 2 - 1, -(scy / H) * 2 + 1, 0.5).unproject(camera).normalize();
    const az = Math.atan2(_ray.x, -_ray.z), el = Math.asin(Math.max(-1, Math.min(1, _ray.y)));
    seen.set(r.id, { az, el, t: performance.now() });
    out.push({ id: r.id, k, n: u.n, az });
    // compass correction: GPS says the friend is at bearing b (needs distance), the camera says it is at az -> shift the trim
    const rp = realPos(r);
    if (rp && rp.d >= 8) {
      let delta = rp.az - az; delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const w = Math.min(0.12, (rp.d - 6) / 30) * (Math.abs(delta) < 0.9 ? 1 : 0.5);   // big disagreements (bad compass) are corrected more slowly
      geo.trim = Math.atan2(Math.sin(geo.trim + delta * w), Math.cos(geo.trim + delta * w)); geo.calN++;
    }
  }
  return out;
}
const seenFresh = (id) => { const s2 = seen.get(id); return s2 && performance.now() - s2.t < 3000 ? s2 : null; };
function updateRoi(dt) {
  const roi = $('roi');
  if (!dbgOn || !visionOn()) { roi.style.display = 'none'; return; }
  const px = roiPx(); roi.style.display = 'block'; roi.style.width = roi.style.height = px + 'px'; roi.style.margin = `${-px / 2}px 0 0 ${-px / 2}px`;
  vis.lastT -= dt;
  if (vis.lastT <= 0) {
    vis.lastT = 0.12;
    const hit = beaconTarget();
    roi.style.borderColor = hit ? '#ff4655' : '#7dffb0';
    const cells = [0, 1, 2, 3].map((k) => { const st = blinkState(rhist[k], vis.min); const last = rhist[k].length ? rhist[k][rhist[k].length - 1].v : 0; return `<span style="color:${BEACONS[k].hex}">${(last * 100).toFixed(1)}${vis.blink ? (st.ok ? '~' : st.max >= vis.min ? '=' : '') : ''}</span>`; });
    $('roiTxt').innerHTML = cells.join(' · ') + (hit ? ' · HIT' : '') + `<br><small>${vis.blink ? '~ flashing ✓, = steady (ignored)' : 'steady mode'} · compass ${geo.src} ${(geo.off * 57.3).toFixed(0)}° trim ${(geo.trim * 57.3).toFixed(0)}° · seen ${[...seen.keys()].filter(seenFresh).length}</small>`;
  }
}

/* ------------------------------------------------------------------ */
/* Versus: opponents appear as virtual soldiers around you             */
/* ------------------------------------------------------------------ */
const AV_COL = [0x40e0ff, 0xff4655, 0xffb020, 0xc77dff];
const colorOf = (id) => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV_COL[h % AV_COL.length]; };
const avGeo = { body: new THREE.CapsuleGeometry(0.26, 0.5, 4, 12), head: new THREE.SphereGeometry(0.17, 16, 12), visor: new THREE.BoxGeometry(0.22, 0.06, 0.1), plate: new THREE.BoxGeometry(0.3, 0.26, 0.06) };
const HEAD_OFF = new THREE.Vector3(0, 0.68, 0), BODY_OFF = new THREE.Vector3(0, 0.05, 0);
function nameSprite(name, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const c = cv.getContext('2d'); c.font = '800 34px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineWidth = 6; c.strokeStyle = 'rgba(0,0,0,.85)'; c.strokeText(name, 128, 32);
  c.fillStyle = '#' + color.toString(16).padStart(6, '0'); c.fillText(name, 128, 32);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, toneMapped: false }));
  sp.scale.set(1.3, 0.33, 1); sp.position.y = 1.15;
  return sp;
}
function buildAvatar(id, name) {
  const color = colorOf(id), g = new THREE.Group(), bodyGrp = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x2f3f33, roughness: 0.65, metalness: 0.25, emissive: color, emissiveIntensity: 0.1 });
  bodyGrp.add(new THREE.Mesh(avGeo.body, mat));
  const head = new THREE.Mesh(avGeo.head, new THREE.MeshStandardMaterial({ color: 0x1b231d, roughness: 0.45, metalness: 0.35 }));
  head.position.copy(HEAD_OFF); bodyGrp.add(head);
  const visor = new THREE.Mesh(avGeo.visor, new THREE.MeshBasicMaterial({ color, toneMapped: false })); visor.position.set(0, 0.7, 0.13); bodyGrp.add(visor);
  const plate = new THREE.Mesh(avGeo.plate, new THREE.MeshStandardMaterial({ color: 0x151c17, roughness: 0.5, metalness: 0.4, emissive: color, emissiveIntensity: 0.25 })); plate.position.set(0, 0.12, 0.22); bodyGrp.add(plate);
  const gl = glow(color, 1.8, 0.28); gl.position.z = -0.1; bodyGrp.add(gl);
  const tag = nameSprite(name, color);
  g.add(bodyGrp); g.add(tag);
  g.scale.setScalar(1.25);
  return { id, g, mat, bodyGrp, tag, ph: rnd(0, 6), flash: 0, real: false };
}
/* ---- debug: draw the real hitboxes (wireframe) in 3D with axes, ground GPS-error ring and a distance label ---- */
let dbgOn = localStorage.getItem('rw_dbg') === '1';
const dbgMat = (c) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false });
const dbgGeo = {
  cap: new THREE.WireframeGeometry(new THREE.CapsuleGeometry(0.27, 1.23 - 0.0, 5, 14)),   // real body: radius .27, centres 1.23 apart
  head: new THREE.WireframeGeometry(new THREE.SphereGeometry(0.14, 12, 8)),
  vHead: new THREE.WireframeGeometry(new THREE.SphereGeometry(0.2, 12, 8)),
  vBody: new THREE.WireframeGeometry(new THREE.SphereGeometry(0.5, 16, 10)),
};
function dbgLine(points, color) { const g = new THREE.BufferGeometry().setFromPoints(points); const l = new THREE.Line(g, dbgMat(color)); l.renderOrder = 999; return l; }
function buildDebug(a) {
  const d = new THREE.Group(); d.renderOrder = 999;
  const mk = (geo, col, y) => { const m = new THREE.LineSegments(geo, dbgMat(col)); m.position.y = y; m.renderOrder = 999; return m; };
  const real = new THREE.Group();
  real.add(mk(dbgGeo.cap, 0x7dffb0, -0.035));                 // body: centre between -0.65 and +0.58
  real.add(mk(dbgGeo.head, 0xff4655, 0.8));                    // head
  const virt = new THREE.Group();
  virt.add(mk(dbgGeo.vBody, 0x7dffb0, BODY_OFF.y)); virt.add(mk(dbgGeo.vHead, 0xff4655, HEAD_OFF.y));
  d.add(real, virt);
  // world-aligned helpers live in the scene (the soldier group turns to face you)
  const w = new THREE.Group(); w.renderOrder = 999;
  const L = 0.7;
  w.add(dbgLine([new THREE.Vector3(-L, 0, 0), new THREE.Vector3(L, 0, 0)], 0xff5050));   // X (red)
  w.add(dbgLine([new THREE.Vector3(0, -L, 0), new THREE.Vector3(0, L, 0)], 0x50ff80));   // Y (green)
  w.add(dbgLine([new THREE.Vector3(0, 0, -L), new THREE.Vector3(0, 0, L)], 0x5090ff));   // Z (blue)
  const ring = []; for (let i = 0; i <= 48; i++) ring.push(new THREE.Vector3(Math.cos(i / 48 * 6.2832), 0, Math.sin(i / 48 * 6.2832)));
  const err = dbgLine(ring, 0xffb020); w.add(err);                                       // GPS uncertainty on the ground
  const drop = dbgLine([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)], 0x888888); w.add(drop);
  const cv = document.createElement('canvas'); cv.width = 384; cv.height = 96;
  const tex2 = new THREE.CanvasTexture(cv);
  const lab = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex2, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  lab.scale.set(1.9, 0.475, 1); lab.renderOrder = 1000; w.add(lab);
  a.dbg = { d, real, virt, w, err, drop, lab, cv, tex: tex2, txt: '' };
  a.g.add(d); scene.add(w);
}
function updateDebug(a, r) {
  if (!dbgOn) { if (a.dbg) { a.dbg.d.visible = false; a.dbg.w.visible = false; } return; }
  if (!a.dbg) buildDebug(a);
  const D = a.dbg; D.d.visible = D.w.visible = true;
  D.real.visible = a.real; D.virt.visible = !a.real;
  const p = a.g.position;
  const cy = a.real ? p.y + 0.1 : p.y + BODY_OFF.y * a.g.scale.x;
  D.w.position.set(p.x, cy, p.z);
  const acc = Math.min(40, Math.max(0.5, ((geo.fix && geo.fix.acc) || 0) + ((r && r.acc) || 0)));
  D.err.visible = D.drop.visible = a.real;
  D.err.scale.set(acc, 1, acc); D.err.position.y = -0.9;   // ground level (eye height 1.5 m)
  D.drop.scale.y = 0.9;
  const dist = Math.hypot(p.x, p.y, p.z), txt = a.real ? `${dist.toFixed(1)} m · GPS ±${Math.round(acc)} m${a.dy ? ' · Δh ' + a.dy.toFixed(1) : ''}` : 'VIRTUAL ' + dist.toFixed(1) + ' m';
  if (txt !== D.txt) {
    D.txt = txt; const c = D.cv.getContext('2d'); c.clearRect(0, 0, 384, 96);
    c.font = '800 34px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 6; c.strokeStyle = '#000'; c.strokeText(txt, 192, 48); c.fillStyle = '#7dffb0'; c.fillText(txt, 192, 48);
    D.tex.needsUpdate = true;
  }
  const ls = Math.min(8, Math.max(1.6, dist * 0.22)); D.lab.scale.set(ls, ls / 4, 1); D.lab.position.set(0, 0.9 + ls * 0.12, 0);   // roughly constant size on screen
}
function clearAvatars() { for (const a of avatars.values()) { scene.remove(a.g); if (a.dbg) scene.remove(a.dbg.w); } avatars.clear(); }
function updateAvatars(dt) {
  if (G.mode !== 'pvp' || !G.running || G.over) { if (avatars.size) clearAvatars(); return; }
  const others = [...roster.values()].filter((r) => r.id !== net.id).sort((a, b) => (a.id < b.id ? -1 : 1));
  const keep = new Set(), n = others.length;
  others.forEach((r, k) => {
    if (r.elim || r.down || !r.dep) return;
    keep.add(r.id);
    let a = avatars.get(r.id);
    if (!a) { a = buildAvatar(r.id, r.name); avatars.set(r.id, a); scene.add(a.g); }
    const t = G.time, rp = realPos(r);
    let az, dist, y = -0.35 + 0.12 * Math.sin(t * 1.7 + a.ph);
    if (rp) {   // real GPS + compass position, smoothed
      if (a.az == null) { a.az = rp.az; a.dist = rp.dist; }
      let da = rp.az - a.az; da = Math.atan2(Math.sin(da), Math.cos(da));
      a.az += da * Math.min(1, dt * 5); a.dist += (rp.dist - a.dist) * Math.min(1, dt * 5);
      a.dy = (a.dy == null ? rp.dy : a.dy + (rp.dy - a.dy) * Math.min(1, dt * 2));
      az = a.az; dist = a.dist; y = -0.7 + a.dy; a.real = true;
    } else {    // no fix: virtual layout in front of / around you
      az = G.yaw0 + (n > 1 ? (k * 2 * Math.PI) / n : 0) + 0.45 * Math.sin(t * 0.35 + a.ph);
      dist = 7 + 1.4 * Math.sin(t * 0.5 + a.ph * 2); a.az = null; a.real = false;
    }
    a.g.position.set(Math.sin(az) * dist, y, -Math.cos(az) * dist);
    a.bodyGrp.visible = !a.real && !visionOn();         // a real person is already visible through the camera: the hitbox itself is invisible
    a.tag.visible = !visionOn() || dbgOn;
    a.g.scale.setScalar(a.real ? 1 : 1.25);
    a.tag.position.y = a.real ? 1.25 : 1.15;
    updateDebug(a, r);
    a.g.lookAt(0, a.g.position.y, 0);
    a.flash = Math.max(0, a.flash - dt);
    a.mat.emissiveIntensity = a.flash > 0 ? 0.9 : 0.1;
  });
  for (const [id, a] of avatars) if (!keep.has(id)) { scene.remove(a.g); if (a.dbg) scene.remove(a.dbg.w); avatars.delete(id); }
}
// ray (from the camera at the origin) vs vertical capsule p0..p1 radius r -> distance or -1
const _w = new THREE.Vector3(), _v = new THREE.Vector3(), _q2 = new THREE.Vector3();
function rayCapsule(dir, p0, p1, r) {
  _v.subVectors(p1, p0); _w.copy(p0).negate();
  const b = dir.dot(_v), c = _v.dot(_v), d = dir.dot(_w), e = _v.dot(_w), den = c - b * b;
  let sc = den > 1e-9 ? (e - b * d) / den : 0;          // position along the segment closest to the ray
  sc = Math.max(0, Math.min(1, sc));
  _q2.copy(p0).addScaledVector(_v, sc);
  const t = dir.dot(_q2);
  if (t <= 0) return -1;
  return _q2.distanceTo(_w.copy(dir).multiplyScalar(t)) < r ? t : -1;
}
// human-sized hitbox of a tracked (real) player, relative to the camera at eye height ~1.5 m: feet -1.5, head centre +0.1
const P0 = new THREE.Vector3(), P1 = new THREE.Vector3();
function avatarHitT(a, dir) {
  const p = a.g.position;
  if (a.real) {   // p.y = body centre; head centre is 0.8 above it, the body capsule runs -0.65..+0.58 around it
    let bt = -1, head = false;
    const th = raySphere(dir, P0.set(p.x, p.y + 0.8, p.z), 0.14);
    if (th > 0) { bt = th; head = true; }
    const tb = rayCapsule(dir, P0.set(p.x, p.y - 0.65, p.z), P1.set(p.x, p.y + 0.58, p.z), 0.27);
    if (tb > 0 && (bt < 0 || tb < bt)) { bt = tb; head = false; }
    return bt > 0 ? { t: bt, head } : null;
  }
  const sc = a.g.scale.x;
  let t = raySphere(dir, P0.copy(p).addScaledVector(HEAD_OFF, sc), 0.2 * sc);
  if (t > 0) return { t, head: true };
  t = raySphere(dir, P0.copy(p).addScaledVector(BODY_OFF, sc), 0.5 * sc);
  return t > 0 ? { t, head: false } : null;
}
function avatarHit(a, dmg, head, pos) {
  a.flash = 0.12;
  burst(pos, head ? 0xff5050 : 0xffe080, head ? 0.5 : 0.3, 1, 0.2);
  dmgNumber(pos, dmg * (head ? CFG.critMul : 1), head);
  hitMarker(head); head ? SFX.crit() : SFX.hit();
  G.score += head ? 20 : 10;
  sendRel(a.id, { t: 'ph', dmg, head: !!head });
}
// send a message to one player (or '*' = everybody else) through the host
function sendRel(to, m) {
  if (net.mode === 'client') sendHost({ t: 'rel', to, m });
  else if (net.mode === 'host') { if (to === '*') bcast({ t: 'rel', to, from: net.id, m }); else sendTo(to, { t: 'rel', to, from: net.id, m }); }
}
function pvpKill(by, victim) {
  const nm = (id) => { const r = roster.get(id); return r ? r.name : 'ALLY'; };
  addFeed(`<b>${esc(nm(by))}</b> ✕ ${esc(nm(victim))}`, false);
  if (by === net.id) { G.kills++; G.score += 200; banner(`YOU ELIMINATED ${nm(victim)}`); SFX.kill(); pushMe(); }
}

/* ------------------------------------------------------------------ */
/* Lives, respawn, squad                                               */
/* ------------------------------------------------------------------ */
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const row = () => ({ id: net.id, name: G.name, lives: G.lives, elim: G.elim, down: !G.alive && !G.elim, dep: true, bc: G.bc, score: G.score, kills: G.kills, lat: geo.fix ? +geo.fix.lat.toFixed(6) : null, lon: geo.fix ? +geo.fix.lon.toFixed(6) : null, acc: geo.fix ? Math.round(geo.fix.acc || 0) : null, alt: geo.fix && typeof geo.fix.alt === 'number' ? +geo.fix.alt.toFixed(1) : null, aacc: geo.fix && typeof geo.fix.aacc === 'number' ? Math.round(geo.fix.aacc) : null });

function die() {
  G.alive = false; G.firing = false; G.pressed = false; G.reloading = 0; setScope(false);
  G.lives = Math.max(0, G.lives - 1);
  SFX.down(); buzz([200, 80, 300]);
  if (G.lives > 0) { G.respawnT = 3.5; }
  else { G.elim = true; G.respawnT = 0; banner('ELIMINATED'); }
  if (G.mode === 'pvp' && G.lastHit) { sendRel('*', { t: 'pk', by: G.lastHit, victim: net.id }); pvpKill(G.lastHit, net.id); }
  G.lastHit = null;
  pushMe();
}

function respawn() {
  const lo = getLoadout(), vest = VESTS[lo.vest];
  G.alive = true; G.hp = CFG.hp; G.armor = vest.armor; G.invuln = 2.5; G.sinceHit = 99;
  for (const sl of G.slots) { sl.mag = sl.w.mag; sl.reserve = Math.max(sl.reserve, sl.w.reserve); }
  G.reloading = 0; G.fireCd = 0.4;
  banner(`BACK IN — ${G.lives} ${G.lives === 1 ? 'LIFE' : 'LIVES'} LEFT`); SFX.wave();
  updateWeaponHud(); pushMe();
}

function freeBeacon() { const used = new Set([...roster.values()].map((r) => r.bc)); for (let k = 0; k < BEACONS.length; k++) if (!used.has(k)) return k; return 0; }
function pickTarget() {
  const ok = [...roster.values()].filter((r) => !r.elim && !r.down);
  return ok.length ? ok[Math.floor(Math.random() * ok.length)].id : null;
}
function hasTargets() { for (const r of roster.values()) if (!r.elim && !r.down) return true; return false; }

// tell everyone how I'm doing (host fans it out)
function pushMe() {
  roster.set(net.id, row());
  if (net.mode === 'client') sendHost(Object.assign({ t: 'me' }, row()));
  else { pushPlayers(); checkAllElim(); }
  updateTeamHud();
}
function pushPlayers() { bcast({ t: 'players', list: [...roster.values()] }); updateTeamHud(); }
function checkAllElim() {
  if (net.mode === 'client' || G.over || !G.running) return;
  const rows = [...roster.values()].filter((r) => r.dep), left = rows.filter((r) => !r.elim);
  let winner = null;
  if (G.mode === 'pvp') { if (rows.length < 2 || left.length > 1) return; winner = left.length ? left[0].id : null; }   // last one standing wins
  else if (!rows.length || left.length) return;
  bcast({ t: 'over', list: rows, winner }); gameOver(rows, null, winner);
}
function netTick(dt) {
  if (net.mode === 'solo') return;
  netT += dt;
  if (netT < 1) return;
  netT = 0;
  pushMe();
  if (net.mode === 'host') bcast({ t: 'sync', d: drones.map((d) => [d.id, +d.az.toFixed(3), +d.dist.toFixed(2), Math.round(d.hp)]) });
}

const pips = (n) => '♥'.repeat(n) + '<i>' + '♥'.repeat(Math.max(0, LIVES - n)) + '</i>';
function updateTeamHud() {
  $('lives').innerHTML = pips(G.lives);
  const tm = $('team');
  if (net.mode === 'solo' || roster.size < 1) { tm.innerHTML = ''; } else {
    tm.innerHTML = [...roster.values()].map((r) => `<div class="${r.elim ? 'x' : r.down ? 'd' : ''}${r.id === net.id ? ' me' : ''}"><u style="background:${BEACONS[r.bc | 0].hex}"></u><span>${esc(r.name)}</span><em>${pips(r.lives)}</em><b>${r.elim ? 'OUT' : r.score}</b></div>`).join('');
  }
  const mb = $('myBeacon');
  if (net.mode !== 'solo' && G.mode === 'pvp') { mb.style.display = ''; mb.textContent = 'MY BEACON: ' + BEACONS[G.bc | 0].name; mb.style.color = BEACONS[G.bc | 0].hex; mb.style.borderColor = BEACONS[G.bc | 0].hex; } else mb.style.display = 'none';
  const gl = $('geo');
  if (net.mode === 'solo') $('geoBox').style.display = 'none';
  else {
    $('geoBox').style.display = 'flex';
    const gps = geo.fix ? `GPS ±${Math.round(geo.fix.acc || 0)}m` : geo.denied ? 'GPS DENIED' : 'GPS…';
    let north = geo.src === 'compass' ? 'COMPASS' : geo.src === 'manual' ? 'ALIGNED' : 'NO COMPASS';
    if (visionOn() && geo.calN < 8) north += ` · NO BEACON SEEN YET (${geo.calN}/8) — aim at it, or tap CAL COLOR`; else if (geo.calN >= 8) north += ' + CAMERA ✓';
    gl.textContent = `${gps} · ${north}`;
    gl.style.color = geo.fix && (geo.src !== 'none' || geo.calN >= 8) && !(visionOn() && geo.calN < 8) ? 'var(--acc)' : 'var(--amb)';
  }
  const rt = $('roomTag');
  if (net.mode === 'solo') rt.style.display = 'none';
  else { rt.style.display = 'block'; rt.classList.toggle('hudm', $('hud').style.display === 'block'); rt.textContent = `ROOM ${net.code} · ${roster.size || 1} ${roster.size === 1 ? 'PLAYER' : 'PLAYERS'}`; }
}

function onNet(m, from) {
  if (!m || typeof m.t !== 'string') return;
  const host = net.mode === 'host';
  switch (m.t) {
    case 'hello': if (host) { roster.set(from, { id: from, name: String(m.name || 'ALLY').slice(0, 10), lives: LIVES, elim: false, down: false, dep: false, bc: freeBeacon(), score: 0, kills: 0 }); sendTo(from, { t: 'cfg', mode: roomMode }); pushPlayers(); if (G.running) banner(`${String(m.name || 'ALLY').slice(0, 10)} JOINED`); } break;
    case 'ready': if (host) { if (roster.has(from)) { roster.get(from).dep = true; pushPlayers(); } sendTo(from, { t: 'snap', mode: G.mode, wave: G.wave, list: [...roster.values()], drones: drones.map((d) => ({ id: d.id, boss: d.boss, az: d.az, dist: d.dist, tgt: d.tgt, y: d.y, speed: d.speed, ph: d.ph, hp: d.hp, maxhp: d.maxhp })) }); } break;
    case 'me': if (host && roster.has(from)) { roster.set(from, { id: from, name: roster.get(from).name, lives: m.lives | 0, elim: !!m.elim, down: !!m.down, score: m.score | 0, kills: m.kills | 0, dep: !!roster.get(from).dep, bc: roster.get(from).bc, ...(roster.get(from).gt && Date.now() - roster.get(from).gt < 2500 ? { lat: roster.get(from).lat, lon: roster.get(from).lon, acc: roster.get(from).acc, alt: roster.get(from).alt, aacc: roster.get(from).aacc, gt: roster.get(from).gt } : { lat: typeof m.lat === 'number' ? m.lat : null, lon: typeof m.lon === 'number' ? m.lon : null, acc: m.acc | 0, alt: typeof m.alt === 'number' ? m.alt : null, aacc: typeof m.aacc === 'number' ? m.aacc : null }) }); pushPlayers(); checkAllElim(); } break;
    case 'hit': if (host) { const d = drones.find((x) => x.id === m.id); if (d && m.amt > 0 && m.amt < 500) { d.hp -= m.amt; d.flash = 0.12; if (d.hp <= 0) killDrone(d, m.crit, from); } } break;
    case 'sdown': if (host) { const s = shots.find((x) => x.id === m.id); if (s) shotDown(s, true); bcast({ t: 'sgone', id: m.id }, from); } break;
    case 'sgone': { const s = shots.find((x) => x.id === m.id); if (s) shotDown(s, true); break; }
    case 'players': if (!host) { const old = new Map(roster); roster.clear(); for (const r of m.list) { if (r.id === net.id && r.bc != null) G.bc = r.bc; const o = old.get(r.id); if (o && o.gt && Date.now() - o.gt < 2500 && r.id !== net.id) { r.lat = o.lat; r.lon = o.lon; r.acc = o.acc; r.alt = o.alt; r.aacc = o.aacc; r.gt = o.gt; } roster.set(r.id, r); } updateTeamHud(); } break;
    case 'snap': if (!host && G.running) { G.mode = m.mode || 'coop'; G.wave = m.wave; roster.clear(); for (const r of m.list) { if (r.id === net.id && r.bc != null) G.bc = r.bc; roster.set(r.id, r); } for (const p of m.drones) spawnDrone(p.boss, p); updateTeamHud(); } break;
    case 'spawn': if (!host && G.running) spawnDrone(m.boss, m); break;
    case 'shot': if (!host && G.running) { const d = drones.find((x) => x.id === m.did); if (d && !shots.some((x) => x.id === m.id)) spawnShot(d, m); } break;
    case 'dead': if (!host) { const d = drones.find((x) => x.id === m.id); if (d) killDrone(d, m.crit, m.by); } break;
    case 'sync': if (!host) for (const [id, az, dist, hp] of m.d) { const d = drones.find((x) => x.id === id); if (d) { d.az = az; d.dist = dist; d.hp = hp; } } break;
    case 'wave': if (!host && G.running) { G.wave = m.n; banner(m.boss ? `WAVE ${m.n} — BOSS` : `WAVE ${m.n}`); SFX.wave(); } break;
    case 'clear': if (!host && G.running) waveClear(); break;
    case 'cfg': if (!host) G.mode = m.mode === 'pvp' ? 'pvp' : 'coop'; break;
    case 'new': if (!host && $('hud').style.display === 'block') { G.mode = m.mode === 'pvp' ? 'pvp' : 'coop'; $('over').style.display = 'none'; resetGame(); } break;
    case 'over': if (!host && G.running && !G.over) gameOver(m.list, null, m.winner); break;
    case 'rel':
      if (host) {
        if (m.to === '*') { bcast({ t: 'rel', to: '*', from, m: m.m }, from); onNet(m.m, from); }
        else if (m.to === net.id) onNet(m.m, from);
        else sendTo(m.to, { t: 'rel', to: m.to, from, m: m.m });
      } else onNet(m.m, m.from);
      break;
    case 'pf': { const a = avatars.get(from); if (a && G.running) { tracer(a.g.position, new THREE.Vector3(rnd(-0.5, 0.5), rnd(-0.4, 0.3), rnd(-0.5, 0.5)), 0xff6070); burst(a.g.position.clone().add(new THREE.Vector3(0, 0.2, 0)), 0xffb060, 0.2, 1, 0.1); SFX.dshoot(); } break; }
    case 'ph': if (G.running && G.mode === 'pvp' && m.dmg > 0 && m.dmg < 400) { G.lastHit = from; const a = avatars.get(from); hurt(m.dmg, a ? a.g.position : null, !!m.head); } break;
    case 'pk': if (G.running) pvpKill(m.by, m.victim); break;
    case 'g': { const r = roster.get(from); if (r && typeof m.lat === 'number' && typeof m.lon === 'number') { r.lat = m.lat; r.lon = m.lon; r.acc = m.acc | 0; r.alt = typeof m.alt === 'number' ? m.alt : null; r.aacc = typeof m.aacc === 'number' ? m.aacc : null; r.gt = Date.now(); } break; }
  }
}
net.onMsg = onNet;
net.onJoin = (id) => { /* wait for 'hello' so we know the name */ };
net.onLeave = (id) => { const r = roster.get(id); roster.delete(id); if (G.running && r) banner(`${r.name} LEFT`); pushPlayers(); checkAllElim(); };
net.onLost = (why) => {
  if (G.over) return;
  if (!G.running) { $('status').textContent = 'Disconnected: ' + why; return; }
  gameOver(null, why === 'host left the room' ? 'The host left the room.' : 'Disconnected: ' + why);
};

function gameOver(list, note, winner) {
  if (G.over) return;
  G.over = true; G.alive = false; G.firing = false; SFX.down(); buzz([200, 80, 300]);
  const newBest = G.score > G.best;
  if (newBest) { G.best = G.score; localStorage.setItem('rw_best', String(G.best)); }
  const multi = list && list.length > 1;
  const pvp = G.mode === 'pvp' && multi;
  $('overTitle').textContent = note ? 'DISCONNECTED' : pvp ? (winner === net.id ? 'VICTORY' : 'DEFEATED') : multi ? 'SQUAD DOWN' : 'DOWN';
  $('overTitle').style.color = pvp && winner === net.id ? 'var(--acc)' : '';
  let html = note ? esc(note) + '<br>' : '';
  if (multi) html += '<table id="board">' + list.slice().sort((a, b) => (pvp ? b.kills - a.kills : 0) || b.score - a.score).map((r) => `<tr class="${r.id === net.id ? 'me' : ''}"><td>${r.id === winner ? '★ ' : ''}${esc(r.name)}</td><td>${r.kills} kills</td><td>${r.score}</td></tr>`).join('') + '</table>';
  else html += `Score <b>${G.score}</b>${newBest ? ' — NEW BEST!' : ` · Best ${G.best}`}`;
  html += pvp ? `<br>${G.kills} eliminations` : `<br>Reached wave ${G.wave} · ${G.kills} drones destroyed`;
  $('overTxt').innerHTML = html;
  const guest = net.mode === 'client';
  $('againBtn').style.display = guest ? 'none' : '';
  $('waitHost').style.display = guest && !note ? 'block' : 'none';
  setTimeout(() => { $('over').style.display = 'flex'; }, 1200);
}

async function startCamera() {
  const v = $('cam');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'no camera API (need HTTPS)';
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    v.srcObject = s; await v.play(); return 'ok';
  } catch (e) { return 'camera blocked: ' + (e.name || e); }
}

async function requestMotion() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      return r === 'granted';
    }
  } catch (_) { return false; }
  return true;
}

let sensors = null;
const cleanName = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').trim().slice(0, 10);
async function begin(mode) {
  const btns = ['goBtn', 'hostBtn', 'joinBtn'].map($);
  btns.forEach((b) => (b.disabled = true));
  initAudio();
  G.name = cleanName($('callsign').value) || 'PLAYER' + Math.floor(10 + Math.random() * 89);
  localStorage.setItem('rw_name', G.name);
  const fail = (msg) => { $('status').textContent = msg; btns.forEach((b) => (b.disabled = false)); };
  if (!sensors) {
    $('status').textContent = 'Requesting sensors…';
    const within = (p, ms, fallback) => Promise.race([Promise.resolve(p).catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
    const motion = await within(requestMotion(), 8000, false);   // must be first await after the tap (iOS)
    const cam = await within(startCamera(), 8000, 'camera timed out');
    // non-critical extras: never block the game on these
    try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {}); } catch (_) {}
    // Android Chrome: lock to landscape (needs fullscreen). iOS can't lock; the #rotate overlay handles it.
    try { await within(screen.orientation && screen.orientation.lock ? screen.orientation.lock('landscape') : null, 1500, null); } catch (_) {}
    try { navigator.wakeLock && navigator.wakeLock.request('screen').catch(() => {}); } catch (_) {}
    await new Promise((r) => setTimeout(r, 400)); // let first deviceorientation event land
    vis.camOk = cam === 'ok'; if (vis.camOk) startVisionLoop();
    sensors = `camera: ${cam} · gyro: ${look.gyro ? 'ok' : motion ? 'none (drag to look)' : 'denied'}`;
  }
  if (mode !== 'solo') {
    $('status').textContent = mode === 'host' ? 'Creating room…' : 'Joining room…';
    try {
      if (mode === 'host') await hostRoom();
      else {
        await joinRoom($('roomCode').value);
        sendHost({ t: 'hello', name: G.name });
      }
    } catch (e) { return fail('Multiplayer: ' + ((e && e.message) || (e && e.type) || e)); }
    roster.set(net.id, row());
    startGeo();
  }
  $('status').textContent = mode === 'host' ? `Room ${net.code} is open — tap the room tag to share it · ${sensors}` : mode === 'client' || net.mode === 'client' ? `Joined room ${net.code} · ${sensors}` : sensors;
  $('start').style.display = 'none';
  updateTeamHud();
  resize();
  showLoadout();
}
$('modeBtn').addEventListener('click', () => { roomMode = roomMode === 'coop' ? 'pvp' : 'coop'; $('modeBtn').textContent = roomMode === 'pvp' ? 'MODE: VERSUS' : 'MODE: TRAINING (DRONES)'; });
$('alignBtn').addEventListener('click', alignTo);
const setDbg = (v) => { dbgOn = v; localStorage.setItem('rw_dbg', v ? '1' : '0'); $('dbgBtn').classList.toggle('on', v); banner(v ? 'HITBOX DEBUG ON' : 'HITBOX DEBUG OFF'); };
$('dbgBtn').classList.toggle('on', dbgOn);
$('dbgBtn').addEventListener('click', () => setDbg(!dbgOn));
const setVis = (v) => { vis.on = v; localStorage.setItem('rw_vision', v ? '1' : '0'); $('visBtn').textContent = v ? 'AIM: BEACON' : 'AIM: GPS'; updateTeamHud(); banner(v ? 'CAMERA BEACON HITS' : 'GPS HITBOX HITS'); };
$('visBtn').textContent = vis.on ? 'AIM: BEACON' : 'AIM: GPS';
$('visBtn').addEventListener('click', () => setVis(!vis.on));
const setBlink = (v) => { vis.blink = v; localStorage.setItem('rw_blink', v ? '1' : '0'); $('blinkBtn').textContent = v ? 'BLINK: ON' : 'BLINK: OFF'; for (const a of [...rhist, ...thist]) a.length = 0; banner(v ? 'FLASHING BEACONS REQUIRED' : 'STEADY BEACONS ALLOWED'); };
$('blinkBtn').textContent = vis.blink ? 'BLINK: ON' : 'BLINK: OFF';
$('blinkBtn').addEventListener('click', () => setBlink(!vis.blink));
$('qBtn').addEventListener('click', () => {   // AUTO -> HIGH -> MED -> LOW -> AUTO
  const order = ['auto', '2', '1', '0'], nx = order[(order.indexOf(String(Q.pref)) + 1) % 4];
  Q.pref = nx; localStorage.setItem('rw_q', nx);
  Q.level = nx === 'auto' ? Q.cap : Number(nx); Q.lowEvals = Q.highEvals = 0;
  applyQuality();
});
$('qBtn').textContent = qLabel();
$('calBtn').addEventListener('click', calibrateColor);
$('calRst').addEventListener('click', resetCal);
$('calRst').style.display = Object.keys(cal).length ? '' : 'none';
// share the link a spare phone/screen opens to act as my coloured beacon
$('myBeacon').addEventListener('click', async () => {
  const url = location.origin + location.pathname + '?beacon=' + (G.bc | 0);
  try { if (navigator.share) { await navigator.share({ title: 'Real War beacon', text: 'Open on a spare phone and wear it facing out', url }); return; } } catch (_) {}
  try { await navigator.clipboard.writeText(url); banner('BEACON LINK COPIED'); } catch (_) { $('myBeacon').textContent = url; }
});
$('goBtn').addEventListener('click', () => begin('solo'));
$('hostBtn').addEventListener('click', () => begin('host'));
$('joinBtn').addEventListener('click', () => begin('join'));
$('callsign').value = localStorage.getItem('rw_name') || '';
{ const q = new URLSearchParams(location.search).get('room'); if (q) $('roomCode').value = cleanName(q).replace(/[^A-Z0-9]/g, '').slice(0, 4); }
$('roomCode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); });
// tap the room tag to share the invite link
$('roomTag').addEventListener('click', async () => {
  if (!net.code) return;
  const url = location.origin + location.pathname + '?room=' + net.code;
  try { if (navigator.share) { await navigator.share({ title: 'Real War', text: 'Join my Real War room ' + net.code, url }); return; } } catch (_) {}
  try { await navigator.clipboard.writeText(url); banner('INVITE LINK COPIED'); } catch (_) { $('roomTag').textContent = url; }
});
initLoadout(() => { initAudio(); $('hud').style.display = 'block'; resize(); resetGame(); });
$('againBtn').addEventListener('click', () => { initAudio(); $('over').style.display = 'none'; resetGame(); });
$('loBtn').addEventListener('click', () => { $('over').style.display = 'none'; $('hud').style.display = 'none'; G.running = false; showLoadout(); });

/* buttons */
const hold = (el, on, off) => {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.classList.add('on'); on(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => { el.classList.remove('on'); off && off(); });
};
hold($('bFire'), () => { G.firing = true; G.pressed = true; }, () => { G.firing = false; G.pressed = false; });
hold($('bSwap'), () => swapWeapon());
hold($('bScope'), () => setScope(!G.scoped));
hold($('bGren'), throwGrenade);
hold($('bRel'), reload);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { if (!e.repeat) G.pressed = true; G.firing = true; e.preventDefault(); }
  if (e.code === 'KeyQ') swapWeapon();
  if (e.code === 'Digit1') swapWeapon(0);
  if (e.code === 'Digit2') swapWeapon(1);
  if (e.code === 'KeyZ') setScope(!G.scoped);
  if (e.code === 'KeyR') reload();
  if (e.code === 'KeyG') throwGrenade();
  if (e.code === 'KeyH') setDbg(!dbgOn);
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') { G.firing = false; G.pressed = false; } });
document.addEventListener('contextmenu', (e) => e.preventDefault());

$('goBtn').disabled = true;
loadModels().then(() => {
  for (const id of ['goBtn', 'hostBtn', 'joinBtn', 'modeBtn']) $(id).disabled = false; $('goBtn').textContent = 'TRAINING';
  if (failed.length) $('status').textContent = 'Some models failed to load (using simple shapes): ' + failed.join(' | ');
}).catch((e) => { $('goBtn').disabled = false; $('goBtn').textContent = 'START ANYWAY'; $('status').textContent = 'Asset error: ' + ((e && e.stack) || e); console.error(e); });

window.__audio = { AK, setCtx(c) { ac = c; bus = null; noiseBuf = null; ensureBus(); }, setOff(o) { sfxOff = o; } };
window.__rw = { watchFps, burst, fx, Q, QCFG, renderer, rhist, blinkState, sampleRoi, startVisionLoop, setBlink, calibrateColor, resetCal, cal: () => cal, seen, geo2: geo, trackBeacons, vis, BEACONS, scanBeacons, beaconTarget, setDbg, avatarHitT, geo, realPos, alignTo, avatars, sendRel, avatarHit, net, roster, die, respawn, onNet, G, drones, shots, camera, look, fire, startWave, step, throwGrenade, reload, swapWeapon, setScope, resetGame, getLoadout, curSlot, buildViewmodel, updateViewmodel }; // debug handle
requestAnimationFrame(loop);
