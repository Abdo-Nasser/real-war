import { WEAPONS, SKINS, HELMETS, VESTS, BUDGET, STAT_NAMES } from './weapons.js';
import { renderIcon } from './models.js';

const KEY = 'rw_loadout_v1';
const DEFAULT = { primary: 'akm', secondary: 'peacemaker', helmet: 2, vest: 2, skins: {} };
const $ = (id) => document.getElementById(id);

function load() {
  try {
    const o = JSON.parse(localStorage.getItem(KEY));
    if (o && WEAPONS[o.primary]?.slot === 'primary' && WEAPONS[o.secondary]?.slot === 'secondary') {
      return { ...DEFAULT, ...o, skins: o.skins || {} };
    }
  } catch (_) {}
  return { ...DEFAULT, skins: {} };
}

let L = load();
let tab = 'primary';
let timer = null;
let onDeploy = () => {};

export const getLoadout = () => L;
export const costOf = (l = L) => WEAPONS[l.primary].cost + WEAPONS[l.secondary].cost + HELMETS[l.helmet].cost + VESTS[l.vest].cost;
const skinOf = () => SKINS.standard;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(L)); } catch (_) {} };

function iconCanvas(w, skin, W = 216, H = 88) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  renderIcon(c.getContext('2d'), w.id, skin.id, W, H, 0.35);
  return c;
}

function previewWeapon() {
  if (tab === 'secondary') return WEAPONS[L.secondary];
  return WEAPONS[L.primary];
}

function drawPreview() {
  const w = previewWeapon();
  const c = $('loPrev');
  const t = performance.now() / 1000;
  renderIcon(c.getContext('2d'), w.id, skinOf(w.id).id, c.width, c.height, 0.2 + Math.sin(t * 0.9) * 0.55, (t * 0.3) % 1);
}

function renderRight() {
  const w = previewWeapon();
  $('loName').textContent = w.name;
  $('loRole').textContent = `${w.role}${w.melee ? '' : ` · ${w.mag} rd · ${w.pellets ? w.pellets + ' pellets' : w.dmg + ' dmg'}`}`;
  $('loStats').innerHTML = STAT_NAMES.map((n, i) => `<div class="stat"><span>${n}</span><div><i style="width:${w.stats[i]}%"></i></div></div>`).join('');
  const cost = costOf();
  $('loCost').textContent = `${cost} / ${BUDGET}`;
  $('loCost').style.color = cost > BUDGET ? '#ff4a3a' : '#ffb020';
  $('loBar').firstElementChild.style.width = Math.min(100, (cost / BUDGET) * 100) + '%';
  $('loBar').firstElementChild.style.background = cost > BUDGET ? '#ff4a3a' : '#ffb020';
  $('loGo').disabled = cost > BUDGET;
  $('loGo').textContent = cost > BUDGET ? 'OVER BUDGET' : 'DEPLOY';
  drawPreview();
}

function weaponCard(w, slot) {
  const b = document.createElement('button');
  b.className = 'wcard' + (L[slot] === w.id ? ' on' : '');
  b.appendChild(iconCanvas(w, skinOf(w.id)));
  const t = document.createElement('div');
  t.innerHTML = `<b>${w.name}</b><small>${w.role}</small>`;
  b.appendChild(t);
  const c = document.createElement('span'); c.className = 'cost'; c.textContent = w.cost ? w.cost : 'FREE';
  b.appendChild(c);
  b.onclick = () => { L[slot] = w.id; save(); render(); };
  return b;
}

function chip(label, sub, on, fn, color) {
  const b = document.createElement('button');
  b.className = 'chip' + (on ? ' on' : '');
  b.innerHTML = `${label}<small>${sub}</small>`;
  if (color && !on) b.style.borderColor = color;
  b.onclick = fn;
  return b;
}

function renderList() {
  const list = $('loList');
  list.innerHTML = '';
  if (tab === 'primary' || tab === 'secondary') {
    Object.values(WEAPONS).filter((w) => w.slot === tab).forEach((w) => list.appendChild(weaponCard(w, tab)));
  } else if (tab === 'armor') {
    const g1 = document.createElement('div'); g1.className = 'grp'; g1.textContent = 'HELMET — reduces headshot damage'; list.appendChild(g1);
    const r1 = document.createElement('div'); r1.className = 'row';
    HELMETS.forEach((h) => r1.appendChild(chip(h.name, `${h.red ? '-' + h.red * 100 + '% head' : 'none'} · ${h.cost || 'FREE'}`, L.helmet === h.id, () => { L.helmet = h.id; save(); render(); })));
    list.appendChild(r1);
    const g2 = document.createElement('div'); g2.className = 'grp'; g2.textContent = 'VEST — absorbs body damage'; list.appendChild(g2);
    const r2 = document.createElement('div'); r2.className = 'row';
    VESTS.forEach((v) => r2.appendChild(chip(v.name, `${v.armor ? '+' + v.armor + ' armor' + (v.regen ? ' · regen' : '') : 'none'} · ${v.cost || 'FREE'}`, L.vest === v.id, () => { L.vest = v.id; save(); render(); })));
    list.appendChild(r2);
  }
}

function render() {
  document.querySelectorAll('#loTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
  renderList();
  renderRight();
}

export function showLoadout() {
  $('loadout').style.display = 'flex';
  render();
  clearInterval(timer);
  timer = setInterval(drawPreview, 70);
}
export function hideLoadout() { $('loadout').style.display = 'none'; clearInterval(timer); }

export function initLoadout(deployFn) {
  onDeploy = deployFn;
  document.querySelectorAll('#loTabs button').forEach((b) => { b.onclick = () => { tab = b.dataset.t; render(); }; });
  $('loGo').onclick = () => { if (costOf() <= BUDGET) { hideLoadout(); onDeploy(L); } };
}
