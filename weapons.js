// Weapons, armor and the (single) default look. Models are CC BY 4.0 from Sketchfab — see assets/licenses/CREDITS.md

export const BUDGET = 80;

// view: where the weapon sits in first-person view space (metres, camera at origin looking down -z)
//   x = horizontal centre (+ = right), top = y of the top of the sights, rear = z of the rear end (+ = behind the camera plane)
export const WEAPONS = {
  akm: {
    id: 'akm', name: 'AKM', role: 'Assault rifle', slot: 'primary', cost: 20, sound: 'ak', drawSound: 'draw',
    // sound cues as a fraction of the reload, taken from the real animation keyframes (clip seconds / 4.35)
    reloadCues: [{ p: 0.069, s: 'release' }, { p: 0.287, s: 'magOut' }, { p: 0.379, s: 'magDrop' }, { p: 0.494, s: 'magIn' }, { p: 0.524, s: 'seat' }, { p: 0.782, s: 'boltPull' }, { p: 0.855, s: 'boltRelease' }],
    model: 'akm', kind: 'rig',            // skinned first-person rig with a real reload animation
    dmg: 28, delay: 0.1, auto: true, mag: 30, reserve: 120, reload: 2.9, reloadClip: 4.35,
    spread0: 0.003, spreadAdd: 0.14, kick: 0.006, range: 45, minMul: 0.6, flash: 1.0, adsZoom: 1.3,
    stats: [62, 58, 80, 50, 55],
    view: { hip: { x: 0.08, top: -0.0114, rear: 0.091 }, ads: { rear: 0.06 } },
  },
  akmn: {
    id: 'akmn', name: 'AKMN', role: 'Assault rifle · night rail', slot: 'primary', cost: 25, sound: 'ak', drawSound: 'draw',
    reloadCues: [{ p: 0.09, s: 'release' }, { p: 0.21, s: 'magOut' }, { p: 0.29, s: 'magDrop' }, { p: 0.62, s: 'magIn' }, { p: 0.72, s: 'seat' }, { p: 0.86, s: 'boltPull' }, { p: 0.95, s: 'boltRelease' }],
    model: 'akmn', kind: 'static', scale: 0.8,
    dmg: 33, delay: 0.12, auto: true, mag: 30, reserve: 120, reload: 2.4,
    spread0: 0.0025, spreadAdd: 0.12, kick: 0.007, range: 50, minMul: 0.65, flash: 1.0, adsZoom: 1.3,
    stats: [68, 52, 82, 45, 62],
    view: { hip: { x: 0.08, top: -0.0114, rear: 0.091 }, ads: { rear: 0.06 } },
  },
  peacemaker: {
    id: 'peacemaker', name: 'Colt Peacemaker', role: 'Single-action revolver', slot: 'secondary', cost: 10, sound: 'revolver',
    model: 'peacemaker', kind: 'static', scale: 1.15,
    dmg: 72, delay: 0.5, auto: false, mag: 6, reserve: 36, reload: 3.0,
    spread0: 0.002, spreadAdd: 0.3, kick: 0.03, range: 40, minMul: 0.7, flash: 1.3, adsZoom: 1.2,
    stats: [75, 25, 55, 70, 60],
    view: { hip: { x: 0.075, top: 0.03, rear: -0.19, yaw: 0.32 }, ads: { top: 0.0, rear: -0.22 }, reloadPose: { rx: -0.3, rz: 0.5, dy: 0.085, dz: 0.0 } },
  },
};

// One default look only (skins removed). Fields are used for tracer / muzzle flash / kill burst colours.
export const SKINS = {
  standard: { id: 'standard', name: 'Standard', tier: 'Standard', color: '#9AA7B4', accent: '#ff8a3a', glow: 0.5, tracer: 0xff8a3a, muzzle: 0xffb060, kill: null },
};

export const HELMETS = [
  { id: 0, name: 'No Helmet', cost: 0, red: 0 },
  { id: 1, name: 'Patrol Cap Helmet', cost: 5, red: 0.15 },
  { id: 2, name: 'Tactical Helmet', cost: 10, red: 0.30 },
  { id: 3, name: 'Combat Helmet Pro', cost: 20, red: 0.45 },
  { id: 4, name: 'Elite Warhelm', cost: 30, red: 0.60 },
];
export const VESTS = [
  { id: 0, name: 'No Vest', cost: 0, armor: 0 },
  { id: 1, name: 'Light Vest', cost: 5, armor: 25 },
  { id: 2, name: 'Plate Carrier', cost: 10, armor: 50 },
  { id: 3, name: 'Heavy Armor', cost: 20, armor: 75 },
  { id: 4, name: 'Exo Plate', cost: 35, armor: 100, regen: 5 },
];

export const STAT_NAMES = ['Damage', 'Fire rate', 'Range', 'Mobility', 'Control'];
