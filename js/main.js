// ============================================================================
// GPverse — Ombra & Corona — avvio, camera, input e interfaccia
// Versione: vedi js/version.js (la storia delle versioni è in HISTORY e CHANGELOG.md)
// ============================================================================
import * as THREE from '../lib/three.module.js';
import { GAME_TITLE, BRAND, VERSION, HISTORY } from './version.js';
import { MAP_SIZE, RES, RES_LABEL, BUILDINGS, FACTIONS, NODES, ERAS, HEROES, XP_TABLE, CAM_YAW, CAM_PITCH, VIEW } from './config.js';
import { loadAssets, url, makeSprite, resetMaterials } from './assets.js';
import { MAPS, RANDOM_MAP } from './maps.js';
import { BONUS } from './territory.js';
import { CREATURES } from './config.js';
import { CROWN, HIRE_BJARN, MINE_AWAKEN, hireBlock, hireBjarn } from './creatures.js';
import { SEASONS } from './seasons.js';
import { TINT, applyTint } from './assets.js';
import { Game } from './game.js';
import * as audio from './audio.js';
import { CAMPAIGNS, findMission } from './campaign.js';
import { AI } from './ai.js';
import { updateBars } from './entities.js';
import * as fx from './fx.js';

const $ = (s) => document.querySelector(s);
const isTouch = matchMedia('(pointer: coarse)').matches;
let PLAYER = 'men';          // scelto nel menu a ogni partita
const SAVE_KEY = 'gpverse.ombra-corona.progress';

// ---- progressi salvati ------------------------------------------------------
function loadProgress() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch { return {}; }
}
function saveProgress(p) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(p)); } catch { /* storage non disponibile */ } }
let progress = Object.assign({ games: 0, wins: 0, losses: 0, bestWin: null, lastVersion: null, faction: 'men', map: 'valle' }, loadProgress());

// ---- renderer, scena, luci ----------------------------------------------------
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

let scene, game, ai;
// camera isometrica fissa (come in Age of Empires): niente rotazione, solo spostamento e zoom.
// cam.dist = quante celle si vedono in altezza
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
const cam = { tx: 12, tz: 50, yaw: CAM_YAW, pitch: CAM_PITCH, dist: 18 };
// audio (V.0.11.0): si sente ciò che è vicino al centro dell'inquadratura; si sblocca al primo gesto
audio.setListener(() => ({ x: cam.tx, z: cam.tz, r: cam.dist * 1.6 }));
for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, () => audio.unlock(), { capture: true });

function makeScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1d2416);
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  updateProjection();
}
function updateProjection() {
  const a = window.innerWidth / window.innerHeight, vh = cam.dist;
  Object.assign(camera, { left: -vh * a / 2, right: vh * a / 2, top: vh / 2, bottom: -vh / 2 });
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

function updateCamera() {
  cam.tx = Math.max(0, Math.min(MAP_SIZE, cam.tx));
  cam.tz = Math.max(0, Math.min(MAP_SIZE, cam.tz));
  cam.dist = Math.max(7, Math.min(34, cam.dist));
  if (cam.dist !== cam._lastDist) { cam._lastDist = cam.dist; updateProjection(); }
  const cp = Math.cos(cam.pitch), D = 120;
  camera.position.set(
    cam.tx + Math.sin(cam.yaw) * cp * D,
    Math.sin(cam.pitch) * D,
    cam.tz + Math.cos(cam.yaw) * cp * D
  );
  camera.lookAt(cam.tx, 0, cam.tz);
}
// sposta la camera rispetto allo schermo (dx destra, dz avanti)
function panCamera(dx, dz) {
  const s = Math.sin(cam.yaw), c = Math.cos(cam.yaw);
  cam.tx += dx * c - dz * s;
  cam.tz += -dx * s - dz * c;
}

// ---- raycast schermo → terreno ----------------------------------------------
const ray = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const ndc = new THREE.Vector2();
function screenToGround(sx, sy) {
  ndc.set((sx / window.innerWidth) * 2 - 1, -(sy / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const p = new THREE.Vector3();
  return ray.ray.intersectPlane(groundPlane, p) ? p : null;
}
const tmpV = new THREE.Vector3();
function toScreen(x, y, z) {
  tmpV.set(x, y, z).project(camera);
  return { x: (tmpV.x + 1) / 2 * window.innerWidth, y: (1 - tmpV.y) / 2 * window.innerHeight, front: tmpV.z < 1 };
}

// cosa c'è sotto il punto (unità → edificio → risorsa)
function pickAt(sx, sy) {
  let best = null, bd = isTouch ? 30 : 20;
  for (const u of game.units) {
    if (!u.alive) continue;
    const s = toScreen(u.x, 0.5, u.z);
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d < bd) { bd = d; best = u; }
  }
  if (best) return best;
  const p = screenToGround(sx, sy);
  if (!p) return null;
  // edifici: prima la pianta a terra, poi il disegno (tetti e torri)
  for (const b of game.buildings) {
    const r = b.rect;
    if (p.x >= r.x0 - 0.1 && p.x <= r.x1 + 1.1 && p.z >= r.z0 - 0.1 && p.z <= r.z1 + 1.1) return b;
  }
  for (const st of game.sites) {
    const r = st.rect;
    if (p.x >= r.x0 - 0.1 && p.x <= r.x1 + 1.1 && p.z >= r.z0 - 0.1 && p.z <= r.z1 + 1.1) return st;
  }
  const hits = ray.intersectObjects([...game.buildings.map(b => b.built ? b.sprite : b.site), ...game.sites.filter(x => x.sprite.visible).map(x => x.sprite)], false);
  if (hits.length) {
    hits.sort((a, c) => (c.object.parent.position.x + c.object.parent.position.z) - (a.object.parent.position.x + a.object.parent.position.z));
    return hits[0].object.parent.userData.entity;
  }
  const gx = Math.floor(p.x), gz = Math.floor(p.z);
  // tolleranza di una cella per le risorse (alberi piccoli su smartphone)
  for (const [dx, dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]) {
    if (!game.grid.inside(gx + dx, gz + dz)) continue;
    const o = game.grid.owner[game.grid.idx(gx + dx, gz + dz)];
    if (o && o.kind === 'node' && o.alive) return o;
    if (!isTouch) break;
  }
  // alberi: il disegno è alto, si può toccare anche la chioma
  const trees = ray.intersectObjects(game.nodes.filter(n => n.alive && n.sprite).map(n => n.sprite), false);
  if (trees.length) {
    trees.sort((a, c) => (c.object.position.x + c.object.position.z) - (a.object.position.x + a.object.position.z));
    return trees[0].object.userData.node;
  }
  return null;
}

// ---- selezione ------------------------------------------------------------------
let selection = [];
function setSelection(list) {
  selection.forEach(e => { if (e.ring) e.ring.visible = false; });
  selection = list.filter(Boolean);
  if (selection.some(e => e.faction === PLAYER)) audio.sfx('select');
  selection.forEach(e => {
    if (e.ring) {
      e.ring.visible = true;
      e.ring.material.color.setHex(e.faction === PLAYER ? 0x7dff7d : e.kind === 'node' || e.kind === 'site' ? 0xffe27a : e.faction === 'neutral' ? 0xffb347 : 0xff6b6b);
    }
  });
  if (selNodeMarker) selNodeMarker.visible = false;
  const n = selection.find(e => e.kind === 'node');
  if (n) showNodeMarker(n);
  refreshPanel(true);
}
let selNodeMarker = null;
function showNodeMarker(n) {
  if (!selNodeMarker) {
    selNodeMarker = fx.makeRing(0.55, 0xffe27a);
    scene.add(selNodeMarker);
  }
  selNodeMarker.position.set(n.x + 0.5, 0.04, n.z + 0.5);
  selNodeMarker.visible = true;
}
const myUnits = () => selection.filter(e => e.kind === 'unit' && e.faction === PLAYER && e.alive);

function selectInBox(x0, y0, x1, y1) {
  const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [c, d] = [Math.min(y0, y1), Math.max(y0, y1)];
  const list = game.units.filter(u => {
    if (!u.alive || u.faction !== PLAYER) return false;
    const s = toScreen(u.x, 0.5, u.z);
    return s.x >= a && s.x <= b && s.y >= c && s.y <= d;
  });
  // come in AoE: se ci sono soldati, seleziona prima i soldati
  const mil = list.filter(u => u.isMilitary);
  setSelection(mil.length && mil.length !== list.length && list.length > 6 ? mil : list);
}

// ---- piazzamento edifici -----------------------------------------------------------
let placing = null; // { type, ghost, cx, cz, ok }
function startPlacing(type) {
  if (!game.canAfford(PLAYER, BUILDINGS[type].cost)) { toast('Risorse insufficienti'); return; }
  cancelPlacing();
  const s = BUILDINGS[type].size;
  // anteprima: rombo colorato a terra + disegno semitrasparente dell'edificio
  const ghost = new THREE.Group();
  const base = new THREE.Mesh(new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x55ff55, transparent: true, opacity: 0.35, depthTest: false, depthWrite: false }));
  base.renderOrder = 1;
  const name = type === 'farm' || type === 'house' || type === 'barracks' ? `bld_${PLAYER}_${type}` : 'bld_construction';
  const pic = makeSprite(name, { width: s * Math.SQRT2 * 1.05, own: true });
  pic.center.set(0.5, (s / Math.SQRT2) * Math.sin(CAM_PITCH) / pic.scale.y);
  pic.material.opacity = 0.6;
  pic.renderOrder = 9;
  ghost.add(base, pic);
  ghost.userData.base = base;
  ghost.visible = false;
  scene.add(ghost);
  placing = { type, ghost, cx: 0, cz: 0, ok: false };
  toast(isTouch ? `Tocca il terreno per piazzare: ${FACTIONS[PLAYER].names[type]}` : `Clic per piazzare ${FACTIONS[PLAYER].names[type]} · tasto destro o Esc per annullare`);
}
function movePlacing(sx, sy) {
  if (!placing) return;
  const p = screenToGround(sx, sy);
  if (!p) return;
  const s = BUILDINGS[placing.type].size;
  placing.cx = Math.round(p.x - s / 2); placing.cz = Math.round(p.z - s / 2);
  placing.ok = game.canPlace(placing.type, placing.cx, placing.cz);
  placing.ghost.visible = true;
  placing.ghost.position.set(placing.cx + s / 2, 0, placing.cz + s / 2);
  placing.ghost.userData.base.material.color.setHex(placing.ok ? 0x55ff55 : 0xff4444);
}
function confirmPlacing() {
  if (!placing) return;
  if (!placing.ok) { toast(game.placeBlock(placing.type, placing.cx, placing.cz) || 'Non si può costruire qui'); return; }
  const b = game.placeBuilding(placing.type, PLAYER, placing.cx, placing.cz);
  if (b) {
    const v = myUnits().filter(u => u.type === 'villager');
    game.orderBuild(v, b);
    cancelPlacing();
  }
}
function cancelPlacing() {
  if (!placing) return;
  scene.remove(placing.ghost);
  placing = null;
}

// ---- territori ------------------------------------------------------------------------
function regionUnder(sx, sy) {
  const p = screenToGround(sx, sy);
  return p && p.x >= 0 && p.z >= 0 && p.x < MAP_SIZE && p.z < MAP_SIZE ? game.territory.regionAt(p.x, p.z) : null;
}
let colonizing = false;
function startColonize() {
  cancelPlacing();
  colonizing = true;
  const c = game.territory.colonizeCost(PLAYER);
  toast(`${isTouch ? 'Tocca' : 'Clicca'} una regione confinante da colonizzare · costo ${c.food} cibo`);
}
function stopColonize() { colonizing = false; game.territory.setHighlight(null); }
function hoverColonize(sx, sy) {
  const r = regionUnder(sx, sy);
  game.territory.setHighlight(r && !game.colonizeBlock(PLAYER, r) ? r : null);
  hoverColonize.last = r;
}
function confirmColonize() {
  const r = hoverColonize.last;
  const why = game.colonizeBlock(PLAYER, r);
  if (why) { toast(why); return; }
  if (explainMissing(game.territory.colonizeCost(PLAYER))) return;
  if (game.orderColonize(myUnits(), r)) {
    const b = BONUS[r.bonus];
    toast(`Un contadino parte per ${r.name} (${b.label}: ${b.desc})`);
    stopColonize();
  }
}

// ---- comandi ----------------------------------------------------------------------
function command(sx, sy) {
  const p = screenToGround(sx, sy);
  if (!p) return;
  audio.sfx('order');
  const target = pickAt(sx, sy);
  const units = myUnits();
  const b = selection.find(e => e.kind === 'building' && e.faction === PLAYER);
  if (!units.length && b && b.built) {
    b.rally = { x: p.x, z: p.z };
    toast('Punto di raccolta impostato');
    flagAt(p.x, p.z, 0x3b6fd6);
    return;
  }
  if (!units.length) return;
  game.smartOrder(units, target, p.x, p.z);
  const enemy = target && target.kind !== 'node' && target.faction !== PLAYER;
  flagAt(target ? target.x + (target.kind === 'node' ? 0.5 : 0) : p.x, target ? target.z + (target.kind === 'node' ? 0.5 : 0) : p.z, enemy ? 0xff4040 : 0x7dff7d);
}
// marcatore del comando che svanisce
const flags = [];
function flagAt(x, z, color) {
  const m = fx.makeRing(0.4, color);
  m.position.set(x, 0.05, z);
  scene.add(m);
  flags.push({ m, t: 0.7 });
}

// ---- input mouse / touch ---------------------------------------------------------
const pointers = new Map();
let drag = null;      // { x0, y0, mode: 'box'|'pan'|null, button }
let pinch = null;
let boxMode = false;
const boxEl = $('#selbox');

canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  if (!game) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: cam.dist };
    drag = null; boxEl.hidden = true;
    return;
  }
  drag = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, mode: null, button: e.button, touch: e.pointerType !== 'mouse', t: performance.now() };
});
canvas.addEventListener('pointermove', e => {
  if (!game) return;
  if (placing && e.pointerType === 'mouse') movePlacing(e.clientX, e.clientY);
  if (colonizing && e.pointerType === 'mouse') hoverColonize(e.clientX, e.clientY);
  if (!pointers.has(e.pointerId)) return;
  const prev = pointers.get(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    cam.dist = pinch.dist * (pinch.d / Math.max(d, 1));
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    panCamera(-(cx - pinch.cx) * cam.dist / innerHeight, (cy - pinch.cy) * cam.dist / innerHeight / Math.sin(CAM_PITCH));
    pinch.cx = cx; pinch.cy = cy;
    return;
  }
  if (!drag) return;
  drag.x = e.clientX; drag.y = e.clientY;
  const moved = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
  if (!drag.mode && moved > (drag.touch ? 10 : 6)) {
    // spostamento: tasto centrale, tasto destro trascinato, spazio + sinistro, un dito su touch
    if (drag.button === 1 || drag.button === 2 || (drag.button === 0 && keys.has(' ')) || (drag.touch && !boxMode)) drag.mode = 'pan';
    else if (drag.button === 0 && !placing) drag.mode = 'box';
    else drag.mode = 'none';
  }
  if (drag.mode === 'pan') {
    const k = cam.dist / innerHeight;
    panCamera(-(e.clientX - prev.x) * k, (e.clientY - prev.y) * k / Math.sin(CAM_PITCH));
  } else if (drag.mode === 'box') {
    Object.assign(boxEl.style, {
      left: Math.min(drag.x0, drag.x) + 'px', top: Math.min(drag.y0, drag.y) + 'px',
      width: Math.abs(drag.x - drag.x0) + 'px', height: Math.abs(drag.y - drag.y0) + 'px',
    });
    boxEl.hidden = false;
  }
});
let lastClick = { t: 0, e: null };
function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if (pinch) { if (pointers.size < 2) pinch = null; drag = null; return; }
  if (!drag || !game) return;
  const d = drag; drag = null;
  boxEl.hidden = true;
  if (d.mode === 'box') { selectInBox(d.x0, d.y0, d.x, d.y); if (boxMode) toggleBoxMode(false); return; }
  if (d.mode) return;
  // clic / tap
  if (d.touch) return tap(d.x, d.y);
  if (d.button === 2) { if (placing) cancelPlacing(); else if (colonizing) stopColonize(); else command(d.x, d.y); return; }
  if (d.button !== 0) return;
  if (placing) { movePlacing(d.x, d.y); confirmPlacing(); return; }
  if (colonizing) { hoverColonize(d.x, d.y); confirmColonize(); return; }
  const t = pickAt(d.x, d.y);
  const now = performance.now();
  // doppio clic: tutte le unità dello stesso tipo sullo schermo
  if (t && t.kind === 'unit' && t.faction === PLAYER && lastClick.e === t && now - lastClick.t < 350) {
    setSelection(game.units.filter(u => u.alive && u.faction === PLAYER && u.type === t.type && toScreen(u.x, 0.5, u.z).front &&
      (() => { const s = toScreen(u.x, 0.5, u.z); return s.x > 0 && s.y > 0 && s.x < innerWidth && s.y < innerHeight; })()));
  } else setSelection(t ? [t] : [regionUnder(d.x, d.y)]);
  lastClick = { t: now, e: t };
}
// su touch: un tap seleziona le proprie cose, altrimenti dà un ordine alla selezione
function tap(x, y) {
  if (placing) { movePlacing(x, y); confirmPlacing(); return; }
  if (colonizing) { hoverColonize(x, y); confirmColonize(); return; }
  const t = pickAt(x, y);
  const mine = t && t.kind !== 'node' && t.faction === PLAYER;
  const hasUnits = myUnits().length > 0;
  const hasBuilding = selection.some(e => e.kind === 'building' && e.faction === PLAYER);
  if (mine && !(hasUnits && t.kind === 'building' && !t.built)) { setSelection([t]); return; }
  if (hasUnits || (hasBuilding && !t)) { command(x, y); return; }
  setSelection(t ? [t] : [regionUnder(x, y)]);
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', e => { e.preventDefault(); cam.dist *= e.deltaY > 0 ? 1.1 : 0.9; }, { passive: false });

const keys = new Set();
window.addEventListener('keydown', e => {
  if (!game || e.target.tagName === 'INPUT') return;
  keys.add(e.key.toLowerCase());
  const k = e.key.toLowerCase();
  if (k === 'escape') { if (placing) cancelPlacing(); else if (colonizing) stopColonize(); else if ($('#history').open) $('#history').close(); else setSelection([]); }
  if (k === 'm') toggleMute();
  if (k === 'h') { const tc = game.buildings.find(b => b.faction === PLAYER && b.type === 'tc'); if (tc) { setSelection([tc]); cam.tx = tc.x; cam.tz = tc.z; } }
  if (k === 'p') togglePause();
  if (k === 'q') rotateView(-1);
  if (k === 'e') rotateView(1);
  if (k === ' ') e.preventDefault();
  if (k === '1' || k === '2' || k === '3') castAbility(+k - 1);
  if (k === 'r') selectHero();
  if (k === '.') selectIdle();
  if (k === 'c' && myUnits().some(u => u.type === 'villager')) startPlacing('house');
  if (k === 'b' && myUnits().some(u => u.type === 'villager')) startPlacing('barracks');
  if (k === 'f' && myUnits().some(u => u.type === 'villager')) startPlacing('farm');
  if (k === 't' && myUnits().some(u => u.type === 'villager')) startColonize();
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

function keyboardCamera(dt) {
  const sp = cam.dist * 1.1 * dt;
  let dx = 0, dz = 0;
  if (keys.has('w') || keys.has('arrowup')) dz += sp;
  if (keys.has('s') || keys.has('arrowdown')) dz -= sp;
  if (keys.has('a') || keys.has('arrowleft')) dx -= sp;
  if (keys.has('d') || keys.has('arrowright')) dx += sp;
  if (dx || dz) panCamera(dx, dz);
}

// pulsanti a schermo (utili soprattutto su smartphone)
$('#zoomIn').onclick = () => { cam.dist *= 0.8; };
$('#zoomOut').onclick = () => { cam.dist *= 1.25; };
// rotazione a scatti di 90° (gli sprite sono disegnati da un solo lato: si specchiano)
function rotateView(dir) {
  cam.yaw += dir * Math.PI / 2;
  VIEW.yaw = cam.yaw;
  fx.turnAllShadows(game);
  const quarter = ((Math.round((cam.yaw - CAM_YAW) / (Math.PI / 2)) % 4) + 4) % 4;
  toast(`Visuale ruotata: ${['Nord', 'Est', 'Sud', 'Ovest'][quarter]}`);
}
$('#rotL').onclick = () => rotateView(-1);
$('#rotR').onclick = () => rotateView(1);
function toggleBoxMode(v = !boxMode) { boxMode = v; $('#boxBtn').classList.toggle('on', boxMode); if (boxMode) toast('Trascina per selezionare un gruppo'); }
$('#boxBtn').onclick = () => toggleBoxMode();
if (!isTouch) $('#boxBtn').hidden = true;

// ---- interfaccia -------------------------------------------------------------------
let toastTimer = null;
function toast(text) {
  if (/insufficient|al massimo|Coda piena|Non puoi|non puoi/.test(text)) audio.sfx('error');
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// icone disegnate a tratto (al posto delle emoji, che cambiano aspetto su ogni telefono)
const SVG = {
  rotL: '<path d="M5 12a7 7 0 1 0 2.2-5.1"/><path d="M7.6 2.6v4.6h4.6"/>',
  rotR: '<path d="M19 12a7 7 0 1 1-2.2-5.1"/><path d="M16.4 2.6v4.6h-4.6"/>',
  hero: '<path class="fill" d="M3.5 8l4.3 3.4L12 5l4.2 6.4L20.5 8 19 17.5H5z"/><path d="M5.5 20.5h13"/>',
  pick: '<path d="M4.5 20L15 8.5"/><path class="fill" d="M8 3.5c7-.8 12.8 4.6 12.5 12C18 10.5 13.5 6 8 3.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  box: '<path stroke-dasharray="3.6 2.8" d="M4 5h16v14H4z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  sound: '<path class="fill" d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path class="fill" d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  repeat: '<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3"/>',
  spring: '<path d="M12 21v-9"/><path class="fill" d="M12 13C12 8 8.5 6 4 6c0 4.5 3 7 8 7zM12 11c0-4 3-6.5 8-6.5 0 4.5-3 6.5-8 6.5z"/>',
  summer: '<circle class="fill" cx="12" cy="12" r="4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
  autumn: '<path class="fill" d="M19.5 4.5C9 4.5 5 9.5 6.5 17.5c8 1 13-3 13-13z"/><path d="M4 20.5L14.5 9.5"/>',
  winter: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2L3.8 16.8M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
};
const svg = (k) => `<svg class="svg svg-${k}" viewBox="0 0 24 24" aria-hidden="true">${SVG[k]}</svg>`;
$('#rotL').innerHTML = svg('rotL'); $('#rotR').innerHTML = svg('rotR'); $('#heroBtn').innerHTML = svg('hero');
$('#zoomIn').innerHTML = svg('plus'); $('#zoomOut').innerHTML = svg('minus'); $('#boxBtn').innerHTML = svg('box'); $('#menuBtn').innerHTML = svg('menu');
$('#idleBtn').firstChild.replaceWith(document.createRange().createContextualFragment(svg('pick')));

const ico = (k, cls = 'ico') => `<img class="${cls}" src="${url('icon_' + k)}" alt="${RES_LABEL[k] || k}">`;
function costText(cost) {
  const res = game ? game.players[PLAYER].res : {};
  return Object.entries(cost).map(([k, v]) => `<span class="${res[k] < v ? 'miss' : ''}">${ico(k)}${v}</span>`).join(' ');
}
function renderTopBar() {
  const s = game.stats(PLAYER);
  $('#res').innerHTML = RES.map(r => `<span title="${RES_LABEL[r]}">${ico(r)}<b>${Math.floor(s.res[r])}</b></span>`).join('') +
    `<span title="Popolazione" class="${s.pop >= s.cap ? 'full' : ''}">${ico('pop')}<b>${s.pop}/${s.cap}</b></span>`;
  const t = Math.floor(game.time);
  $('#clock').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  $('#era').textContent = ERAS[game.players[PLAYER].era].name;
  const cr = game.crown;
  const chip = $('#crownInfo');
  if (cr && (cr.holder || cr.ground)) {
    chip.hidden = false;
    const mine = cr.holder && cr.holder.faction === PLAYER;
    chip.className = cr.holder ? (mine ? 'mine' : 'theirs') : '';
    chip.innerHTML = `${ico('crown')}${cr.holder ? (cr.holder.faction === 'shadow' ? `Dominio ${Math.floor(cr.dominion)}/${CROWN.dominion}s` : cr.ritual ? `Rito ${Math.floor(cr.ritual)}/${CROWN.ritual}s` : `Corruzione ${Math.floor((cr.holder.corruption || 0) * 100)}%`) : 'A terra'}`;
  } else chip.hidden = true;
  const se = game.seasons.current, lt = Math.ceil(game.seasons.left);
  $('#season').innerHTML = `${svg(se.id)} ${se.name} ${Math.floor(lt / 60)}:${String(lt % 60).padStart(2, '0')}`;
  $('#season').className = se.id + (game.players[PLAYER].starving ? ' starving' : '');
  const hero = myHero();
  $('#heroBtn').classList.toggle('dead', !hero);
  const idle = game.units.filter(u => u.alive && u.faction === PLAYER && u.type === 'villager' && u.state === 'idle').length;
  $('#idleCount').textContent = idle || '';
  $('#idleBtn').classList.toggle('dead', !idle);
}
const myHero = () => game && game.units.find(u => u.alive && u.faction === PLAYER && u.isHero);

const STATE_TEXT = { idle: 'In attesa', move: 'In marcia', attack: 'In combattimento', attackMove: 'Avanza all\'attacco', build: 'Costruisce' };
function unitStatus(u) {
  if (u.state === 'gather') {
    const what = NODES[u.gatherType]?.res;
    return u.phase === 'drop' ? `Porta ${RES_LABEL[u.carryRes] || ''} al centro` : `Raccoglie ${RES_LABEL[what] || ''} (${Math.floor(u.carry)}/10)`;
  }
  let t = STATE_TEXT[u.state] || u.state;
  if (u.buffUntil > game.time) t += ' · rinvigorito';
  if (u.slowUntil > game.time) t += ' · rallentato';
  return t;
}
// nome e popolo di qualunque cosa sulla mappa (anche creature e luoghi)
function entName(e) {
  if (e.kind === 'site') return e.name;
  if (e.isHero && e.faction === 'neutral') return `${FACTIONS[e.origFaction].names.hero} (corrotto)`;
  if (CREATURES[e.type]) return CREATURES[e.type].name;
  return FACTIONS[e.faction].names[e.type];
}
function facLabel(e) {
  if (e.faction === 'neutral') return e.kind === 'site' ? '<p class="fac">Luogo della mappa</p>' : '<p class="fac" style="color:#c9b28a">Creatura selvaggia</p>';
  const f = FACTIONS[e.faction];
  return `<p class="fac" style="color:color-mix(in srgb, #${f.color.toString(16).padStart(6, '0')} 55%, #fff)">${f.name}</p>`;
}
function siteInfo(e) {
  const alive = e.guards.filter(g => g.alive).length;
  const guard = e.guards.length ? (alive ? `<p class="warn">Sorvegliato da ${alive} × ${CREATURES[e.guards[0].type].name}</p>` : '') : '';
  const loot = e.treasure ? `<p>Tesoro: ${Object.entries(e.treasure).map(([k, v]) => `${ico(k)}${v}`).join(' ')}${alive ? '' : ' · mandaci un\'unità a prenderlo'}</p>` : (e.guards.length ? '<p>Il tesoro è già stato preso</p>' : '');
  switch (e.type) {
    case 'crown': return game.crown?.holder || game.crown?.ground ? '<p>Il piedistallo è vuoto: la Corona è in giro per la mappa.</p>'
      : `<p>La Corona d'Ombra riposa qui. Un eroe dalla ${ERAS[CROWN.pickEra].name} può prenderla: attacco +50% e si rigenera, ma lentamente lo corrompe (non i servi dell'Ombra).</p>`;
    case 'rift': return `<p>Qui si distrugge la Corona d'Ombra: l'eroe che la porta deve restare sull'orlo per ${CROWN.ritual} secondi, poi vince la partita.</p><p>Per l'Ombra vale il contrario: vince tenendola 90 secondi vicino alla sua base.</p>`;
    case 'eagle_nest': return e.used ? `<p>Le aquile si sono alleate con ${FACTIONS[e.used].name}.</p>` : '<p>Il primo eroe che arriva qui ottiene 3 Aquile dei Picchi alleate (volano sopra boschi e ostacoli).</p>';
    case 'deep_mine': return `<p>${ico('gold')} Oro infinito e veloce per i contadini.</p><p class="warn">Attenzione: scavando troppo (${Math.min(MINE_AWAKEN, Math.floor(e.mined))}/${MINE_AWAKEN}) si risveglia il Flagello di Fiamma, che attacca chi ha scavato di più.</p>${e.awake ? '<p class="warn"><b>Il Flagello è sveglio!</b></p>' : ''}`;
    case 'bear_hut': return e.hired ? `<p>Bjarn combatte per ${FACTIONS[e.hired].name}.</p>` : `<p>Qui vive Bjarn l'Uomo-Orso: si ingaggia con un'unità vicina alla capanna. Non combatte per l'Ombra.</p>`;
    default: return guard + loot;
  }
}
const queueLabel = (f, type) => type === 'era' ? `Avanzamento alla ${ERAS[game.players[f].era + 1]?.name || ''}` : FACTIONS[f].names[type];

let panelKey = '';
function refreshPanel(force = false) {
  const el = $('#panel');
  const sel = selection.filter(e => e.alive !== false);
  if (sel.length !== selection.length) { selection = sel; }
  if (!sel.length) {
    if (panelKey !== 'none' || force) {
      panelKey = 'none';
      el.innerHTML = `<div class="hint">${isTouch ? 'Tocca un\'unità per selezionarla, poi tocca il terreno per darle un ordine.' : 'Clic sinistro: seleziona · trascina: selezione a riquadro · clic destro: ordine · trascina col destro: sposta · Q/E: ruota · WASD/frecce: camera · .: contadino inattivo · H: centro città · R: eroe · 1/2/3: abilità · T: colonizza · M: audio · clic sul terreno: info regione'}</div>`;
    }
    return;
  }
  const e = sel[0];
  let info = '', buttons = [], qbar = null;
  const NODE_PIC = { tree: 'res_tree_1', bush: 'res_bush', stone: 'res_stone', gold: 'res_gold' };
  const portrait = e.kind === 'node' ? NODE_PIC[e.type] : e.spriteName;
  if (e.kind === 'region') {
    const b = BONUS[e.bonus], n = e.nodes;
    const owner = e.owner ? FACTIONS[e.owner].name : 'Libera';
    info = `<h3>${e.name}</h3><p class="fac">${owner}</p><p><b>${b.label}</b>: ${b.desc}</p>` +
      `<p>${ico('wood')}${n.tree} ${ico('food')}${n.bush} ${ico('gold')}${n.gold} ${ico('stone')}${n.stone}</p>`;
    if (!e.owner) info += `<p>${game.colonizeBlock(PLAYER, e) || `Colonizzabile: seleziona un contadino e premi Colonizza (${game.territory.colonizeCost(PLAYER).food} cibo)`}</p>`;
  } else if (e.kind === 'node') {
    info = `<h3>${NODES[e.type].label}</h3><p>${ico(e.res)} ${Math.ceil(e.amount)} rimasti</p>`;
  } else if (sel.length > 1) {
    const by = {};
    sel.forEach(u => { const n = entName(u); by[n] = (by[n] || 0) + 1; });
    info = `<h3>${sel.length} unità</h3><p>${Object.entries(by).map(([n, c]) => `${c} × ${n}`).join(' · ')}</p>`;
  } else if (e.kind === 'site') {
    info = `<h3>${e.name}</h3>${facLabel(e)}${siteInfo(e)}`;
    if (e.type === 'bear_hut' && !e.hired && PLAYER !== 'shadow')
      buttons.push({ id: 'hire', label: 'Ingaggia Bjarn', sub: hireBlock(game, PLAYER, e) || costText(HIRE_BJARN), ok: true, cls: 'ability', pic: url('creature_bjarn') });
  } else {
    const name = entName(e);
    info = `<h3>${name}</h3>${facLabel(e)}` +
      `<div class="hp"><i style="width:${Math.max(0, e.hp / e.maxHp * 100)}%"></i><span>${Math.ceil(e.hp)}/${e.maxHp}</span></div>`;
    if (e.kind === 'unit') info += `<p>${unitStatus(e)}</p>`;
    if (e.isHero && game.players[e.faction]) {
      const next = XP_TABLE[e.level + 1];
      const cap = game.maxLevel(e.faction);
      const xpTxt = e.level >= cap ? (cap < 10 ? `Livello massimo per questa era (${cap})` : 'Livello massimo') : `XP ${Math.floor(e.xp)}/${next}`;
      const pct = next && e.level < cap ? (e.xp - XP_TABLE[e.level]) / (next - XP_TABLE[e.level]) * 100 : 100;
      info += `<p>Livello <b>${e.level}</b> · Attacco ${e.attack}</p><div class="xp"><i style="width:${Math.min(100, pct)}%"></i><span>${xpTxt}</span></div>`;
      if (game.crown?.holder === e) {
        info += e.faction === 'shadow'
          ? `<p>${ico('crown')} Porta la Corona · dominio ${Math.floor(game.crown.dominion)}/${CROWN.dominion} s vicino alla base</p>`
          : `<div class="xp corr"><i style="width:${(e.corruption || 0) * 100}%"></i><span>${ico('corruption')} Corruzione ${Math.floor((e.corruption || 0) * 100)}%</span></div><p>${game.crown.ritual ? `Rito in corso: ${Math.floor(game.crown.ritual)}/${CROWN.ritual} s` : 'Portala alla Fenditura di Fuoco!'}</p>`;
      }
    }
    if (e.kind === 'building') {
      if (!e.built) info += `<p>In costruzione: ${Math.floor(e.progress * 100)}%</p>`;
      else if (e.type === 'farm') info += `<p>${ico('food')} Cibo infinito · contadini al lavoro: ${game.units.filter(u => u.alive && u.state === 'gather' && u.target === e).length}</p>`;
      else if (e.queue.length) {
        const q = e.queue[0];
        const pct = Math.min(100, q.t / q.time * 100);
        const blocked = q.type !== 'era' && game.pop(e.faction) >= game.popCap(e.faction);
        const left = Math.max(0, Math.ceil(q.time - q.t));
        // la barra si aggiorna da sola (vedi fine di refreshPanel) senza ridisegnare i pulsanti
        qbar = { pct, text: blocked ? 'In pausa' : `${Math.floor(pct)}% · ${left} s` };
        info += `<p>${q.type === 'era' ? '' : 'Addestra '}<b>${queueLabel(e.faction, q.type)}</b></p>` +
          `<div class="qbar ${blocked ? 'stop' : ''}"><i></i><span></span></div>`;
        if (blocked && e.faction === PLAYER) info += `<p class="warn">Popolazione al massimo (${game.pop(PLAYER)}/${game.popCap(PLAYER)}): fai costruire una Casa a un contadino.</p>`;
        if (e.faction === PLAYER) info += `<div class="queue">${e.queue.map((x, i) =>
          `<button data-cmd="unq-${i}" title="Annulla"><img src="${url(x.type === 'era' ? 'emblem' : `unit_${PLAYER}_${x.type}`)}" alt=""></button>`).join('')}</div>`;
      }
    }
  }
  if (e.faction === PLAYER) {
    const units = sel.filter(x => x.kind === 'unit');
    if (units.some(u => u.type === 'villager')) {
      const cc = game.territory.colonizeCost(PLAYER);
      buttons.push({ id: 'colonize', label: 'Colonizza regione', sub: costText(cc), key: 'T', ok: true, cls: game.canAfford(PLAYER, cc) ? '' : 'poor', pic: url('emblem') });
      for (const t of ['house', 'farm', 'barracks']) {
        const c = BUILDINGS[t].cost;
        buttons.push({ id: 'build-' + t, label: `Costruisci ${FACTIONS[PLAYER].names[t]}`, sub: costText(c), key: { house: 'C', farm: 'F', barracks: 'B' }[t], ok: true, cls: game.canAfford(PLAYER, c) ? '' : 'poor', pic: url(`bld_${PLAYER}_${t}`) });
      }
    }
    // abilità dell'eroe
    const hero = units.find(u => u.isHero);
    if (hero) {
      HEROES[PLAYER].abilities.forEach((a, i) => {
        const why = game.abilityReady(hero, i);
        buttons.push({ id: 'ab-' + i, label: a.name, sub: why || (isTouch ? 'Pronta' : a.desc), key: String(i + 1), ok: !why, cls: 'ability', pic: url(a.icon || 'ability_' + a.id) });
      });
    }
    if (units.length) buttons.push({ id: 'stop', label: 'Ferma', sub: '', ok: true });
    if (e.kind === 'building' && e.built && sel.length === 1) {
      const list = [...BUILDINGS[e.type].trains];
      if (e.type === 'tc') list.push('era');
      for (const t of list) {
        const block = game.trainBlock(e, t);
        if (t === 'era' && block === 'Era massima raggiunta') continue;
        const info = game.queueInfo(PLAYER, t);
        const revive = t === 'hero' && game.players[PLAYER].heroData;
        const label = t === 'era' ? `Avanza alla ${ERAS[game.players[PLAYER].era + 1].name}` : t === 'hero' ? `${revive ? 'Rianima' : 'Evoca'} ${FACTIONS[PLAYER].names.hero}` : `Addestra ${FACTIONS[PLAYER].names[t]}`;
        const locked = block && block.startsWith('Serve');
        if (t !== 'era' && t !== 'hero' && !block) buttons.push({ id: 'five-' + t, label: '×5', sub: '', ok: true, small: true, title: `Metti in coda 5 × ${FACTIONS[PLAYER].names[t]} (anche Maiuscolo + clic)` });
        buttons.push({ id: 'train-' + t, label, sub: block && t !== 'villager' ? block : costText(info.cost), ok: !block, cls: (t === 'era' ? 'era' : t === 'hero' ? 'ability' : locked ? 'locked' : '') + (game.canAfford(PLAYER, info.cost) ? '' : ' poor'), pic: url(t === 'era' ? 'emblem' : `unit_${PLAYER}_${t}`) });
      }
      if (e.queue.length) buttons.push({ id: 'cancel', label: 'Annulla ultimo', sub: '', ok: true });
      if (BUILDINGS[e.type].trains.some(t => t !== 'hero')) {
        const rt = e.repeat || e.lastType;
        buttons.push({ id: 'repeat', label: svg('repeat') + (e.repeat ? 'Continuo: attivo' : 'Continuo'), sub: rt ? FACTIONS[PLAYER].names[rt] : 'addestra prima un\'unità', ok: true, cls: e.repeat ? 'on' : '' });
      }
    }
  }
  buttons.push({ id: 'desel', label: '✕', sub: '', ok: true, small: true });
  const cmds = buttons.map(b =>
    `<button data-cmd="${b.id}" class="${b.small ? 'small' : ''} ${b.cls || ''}" ${b.title ? `title="${b.title}"` : ''} ${b.ok ? '' : 'disabled'}>${b.pic ? `<img class="pic" src="${b.pic}" alt="">` : ''}<span class="lbl">${b.label}${b.sub ? `<small>${b.sub}</small>` : ''}</span>${b.key && !isTouch ? `<kbd>${b.key}</kbd>` : ''}</button>`).join('');
  // si ridisegna solo la parte cambiata: così un clic non va perso mentre il pannello si aggiorna
  if (force || panelKey !== 'sel:' + portrait || !el.querySelector('.info')) {
    panelKey = 'sel:' + portrait;
    el.innerHTML = `${portrait ? `<img class="portrait" src="${url(portrait)}" alt="">` : ''}<div class="info"></div><div class="cmds"></div>`;
  }
  const infoEl = el.querySelector('.info'), cmdsEl = el.querySelector('.cmds');
  if (infoEl.dataset.html !== info) { infoEl.innerHTML = info; infoEl.dataset.html = info; }
  if (cmdsEl.dataset.html !== cmds) { cmdsEl.innerHTML = cmds; cmdsEl.dataset.html = cmds; }
  const qb = infoEl.querySelector('.qbar');
  if (qb && qbar) { qb.querySelector('i').style.width = qbar.pct + '%'; qb.querySelector('span').textContent = qbar.text; }
}
$('#panel').addEventListener('click', ev => {
  const btn = ev.target.closest('button[data-cmd]');
  if (!btn || !game) return;
  const cmd = btn.dataset.cmd;
  const b = selection[0];
  if (cmd.startsWith('build-')) {
    const t = cmd.slice(6);
    if (!explainMissing(BUILDINGS[t].cost)) startPlacing(t);
  } else if (cmd.startsWith('five-') || (cmd.startsWith('train-') && ev.shiftKey && !['era', 'hero'].includes(cmd.slice(6)))) {
    const t = cmd.replace(/^(five|train)-/, '');
    if (!explainMissing(game.queueInfo(PLAYER, t).cost)) {
      const n = game.trainMany(b, t, 5);
      toast(n === 5 ? `5 × ${queueLabel(PLAYER, t)} in coda` : n ? `${n} × ${queueLabel(PLAYER, t)} in coda (${b.queue.length >= 10 ? 'coda piena' : 'risorse finite'})` : 'Coda piena');
    }
  } else if (cmd === 'repeat') {
    if (b.repeat) { b.repeat = null; toast('Addestramento continuo spento'); }
    else if (b.lastType) { b.repeat = b.lastType; if (!b.queue.length) game.train(b, b.repeat, true); toast(`Addestramento continuo: ${queueLabel(PLAYER, b.repeat)} finché ci sono risorse`); }
    else toast('Addestra prima un\'unità: poi il continuo la ripeterà');
  } else if (cmd.startsWith('train-')) {
    const t = cmd.slice(6);
    if (!explainMissing(game.queueInfo(PLAYER, t).cost) && game.train(b, t)) {
      if (t !== 'era' && game.pop(PLAYER) + b.queue.length > game.popCap(PLAYER))
        toast(`In coda. Posti liberi: ${Math.max(0, game.popCap(PLAYER) - game.pop(PLAYER))} (${game.pop(PLAYER)}/${game.popCap(PLAYER)}): costruisci una Casa per gli altri`);
      else toast(`${queueLabel(PLAYER, t)} in coda`);
    }
  } else if (cmd.startsWith('unq-')) { game.cancelTrain(b, +cmd.slice(4)); toast('Annullato, risorse restituite'); }
  else if (cmd === 'cancel') game.cancelTrain(b);
  else if (cmd.startsWith('ab-')) castAbility(+cmd.slice(3));
  else if (cmd === 'hire') { if (!hireBlock(game, PLAYER, b) && !explainMissing(HIRE_BJARN)) hireBjarn(game, PLAYER, b); else toast(hireBlock(game, PLAYER, b) || 'Risorse insufficienti'); }
  else if (cmd === 'colonize') { if (!explainMissing(game.territory.colonizeCost(PLAYER))) startColonize(); }
  else if (cmd === 'stop') myUnits().forEach(u => { u.state = 'idle'; u.path = []; u.target = null; });
  else if (cmd === 'desel') { cancelPlacing(); setSelection([]); }
  refreshPanel(true);
});

// spiega cosa manca per pagare un costo; true se manca qualcosa
function explainMissing(cost) {
  const miss = game.missing(PLAYER, cost);
  const keys = Object.keys(miss);
  if (!keys.length) return false;
  toast(`Risorse insufficienti: mancano ${keys.map(k => `${miss[k]} ${RES_LABEL[k].toLowerCase()}`).join(', ')}`);
  return true;
}

// ---- eroe ------------------------------------------------------------------------------
function castAbility(i) {
  const h = myUnits().find(u => u.isHero) || myHero();
  if (!h) { toast('Nessun eroe in campo'); return; }
  const why = game.abilityReady(h, i);
  if (why) { toast(why); return; }
  game.cast(h, i);
  refreshPanel(true);
}
function selectHero() {
  const h = myHero();
  if (!h) {
    const pd = game.players[PLAYER];
    toast(pd.era < HEROES[PLAYER].era ? `L'eroe arriva nella ${ERAS[HEROES[PLAYER].era].name}` : pd.heroData ? 'L\'eroe è caduto: rianimalo dal Centro Città' : 'Evoca l\'eroe dal Centro Città');
    return;
  }
  setSelection([h]); cam.tx = h.x; cam.tz = h.z;
}
$('#heroBtn').onclick = selectHero;
$('#crownInfo').onclick = () => { const c = game?.crown; const p = c && (c.holder || c.ground); if (p) { cam.tx = p.x; cam.tz = p.z; if (c.holder) setSelection([c.holder]); } };
// contadini senza lavoro: un clic seleziona il prossimo e ci porta la camera
let idleI = 0;
function selectIdle() {
  const idle = game.units.filter(u => u.alive && u.faction === PLAYER && u.type === 'villager' && u.state === 'idle');
  if (!idle.length) { toast('Nessun contadino inattivo'); return; }
  const u = idle[idleI++ % idle.length];
  setSelection([u]); cam.tx = u.x; cam.tz = u.z;
}
$('#idleBtn').onclick = selectIdle;

// ---- stagioni: neve, tinta e annunci ---------------------------------------------------
let weather = null;
function makeWeather() {
  const snow = new THREE.Mesh(new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, map: fx.snowTex(), transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
  snow.material.map.repeat.set(fx.SNOW_REPEAT, fx.SNOW_REPEAT);
  snow.position.set(MAP_SIZE / 2, 0.005, MAP_SIZE / 2);
  snow.renderOrder = -1;
  const n = isTouch ? 350 : 700, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 60; pos[i * 3 + 1] = Math.random() * 14; pos[i * 3 + 2] = (Math.random() - 0.5) * 60; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const flakes = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, map: fx.flakeTex(), size: (isTouch ? 4 : 5) * renderer.getPixelRatio(), sizeAttenuation: false, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
  flakes.renderOrder = 20;
  scene.add(snow, flakes);
  return { snow, flakes, target: new THREE.Color(1, 1, 1) };
}
function updateWeather(dt) {
  if (!weather) return;
  const se = game.seasons.current;
  const winter = se.id === 'winter';
  weather.snow.visible = weather.snow.material.opacity > 0.01;   // senza neve non si disegna: meno lavoro per il telefono
  // la neve arriva e se ne va piano
  const k = Math.min(1, dt * 1.0);
  const snowBase = game.map.seasons?.snow || 0;   // Terre Gelide: un velo di neve tutto l'anno
  weather.snow.material.opacity += (Math.min(0.92, (winter ? 0.8 : 0) + snowBase * 1.6) - weather.snow.material.opacity) * k;
  weather.flakes.material.opacity += ((winter ? 0.85 : snowBase ? 0.3 : 0) - weather.flakes.material.opacity) * k;
  weather.flakes.visible = weather.flakes.material.opacity > 0.02;
  if (weather.flakes.visible) {
    const a = weather.flakes.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) {
      let y = a.getY(i) - dt * 2.2;
      if (y < 0) y += 14;
      a.setY(i, y); a.setX(i, a.getX(i) + Math.sin(y + i) * dt * 0.3);
    }
    a.needsUpdate = true;
    weather.flakes.position.set(cam.tx, 0, cam.tz);
  }
  weather.target.setRGB(...se.tint.map((v, i) => v * (game.map.tint?.[i] ?? 1)));
  TINT.lerp(weather.target, k);
  applyTint();
  for (const b of game.buildings) { b.sprite.material.color.copy(TINT); }
}

// effetti visivi delle abilità: un anello che si espande
const effects = [];
function abilityEffect(h, a, radius, color, target) {
  const m = fx.makeRing(1, color);
  const at = target || h;
  m.position.set(at.x, 0.08, at.z);
  scene.add(m);
  effects.push({ m, t: 0, life: 0.6, radius });
  if (target) { // fulmine: colonna di luce sul bersaglio
    const bolt = fx.makeBolt(color);
    bolt.renderOrder = 4;
    bolt.position.set(target.x, 0, target.z);
    scene.add(bolt);
    effects.push({ m: bolt, t: 0, life: 0.35, bolt: true });
  }
  if (h.faction === PLAYER || target?.faction === PLAYER) toast(`${FACTIONS[h.faction].names.hero}: ${a.name}!`);
}
function updateEffects(dt) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const f = effects[i]; f.t += dt;
    const k = f.t / f.life;
    if (!f.bolt) f.m.scale.setScalar(Math.max(0.01, 2.25 * f.radius * Math.min(1, k * 1.4)));
    f.m.material.opacity = Math.max(0, 0.9 * (1 - k));
    if (k >= 1) { scene.remove(f.m); if (!f.bolt) f.m.geometry.dispose(); f.m.material.dispose(); effects.splice(i, 1); }
  }
}
// annuncio grande (cambio d'era)
function banner(title, sub) {
  const el = $('#banner');
  el.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
}

// ---- minimappa ---------------------------------------------------------------------
const mini = $('#minimap');
const mctx = mini.getContext('2d');
let miniBase = null;      // terreno rimpicciolito una volta sola per partita
function drawMinimap() {
  const W = mini.width, k = W / MAP_SIZE, q = W / 160;   // q: i segni restano grandi uguali anche con più pixel
  if (miniBase?.game !== game) {
    // più passaggi a metà: niente disturbo puntinato
    let src = game.groundCanvas;
    while (src.width > W * 2) { const h = document.createElement('canvas'); h.width = h.height = src.width / 2; h.getContext('2d').drawImage(src, 0, 0, h.width, h.width); src = h; }
    miniBase = { game, src };
  }
  // sfondo: il terreno dipinto della partita, rimpicciolito
  mctx.drawImage(miniBase.src, 0, 0, W, W);
  mctx.fillStyle = 'rgba(0,0,0,0.12)'; mctx.fillRect(0, 0, W, W);
  mctx.drawImage(game.territory.canvas, 0, 0, W, W);
  const col = { tree: '#1f4424', bush: '#c23a4a', stone: '#9aa0a6', gold: '#f2c84b' };
  for (const n of game.nodes) { if (!n.alive) continue; mctx.fillStyle = col[n.type]; mctx.fillRect(n.x * k, n.z * k, k, k); }
  for (const b of game.buildings) {
    mctx.fillStyle = '#' + FACTIONS[b.faction].color.toString(16).padStart(6, '0');
    mctx.fillRect(b.cx * k, b.cz * k, b.size * k, b.size * k);
  }
  for (const st of game.sites) {
    mctx.fillStyle = st.type === 'crown' || st.type === 'rift' ? '#b45cff' : '#e8d9a8';
    mctx.fillRect(st.cx * k, st.cz * k, st.size * k, st.size * k);
  }
  const c = game.crown;
  if (c && (c.holder || c.ground)) { const p = c.holder || c.ground; mctx.fillStyle = '#b45cff'; mctx.beginPath(); mctx.arc(p.x * k, p.z * k, 4 * q, 0, 7); mctx.fill(); }
  for (const u of game.units) {
    if (u.faction === 'neutral') { mctx.fillStyle = '#c9b28a'; const z = (u.type === 'dragon' || u.type === 'flame' ? 5 : 3) * q; mctx.fillRect(u.x * k - z / 2, u.z * k - z / 2, z, z); continue; }
    mctx.fillStyle = u.isHero ? (u.faction === PLAYER ? '#ffd75e' : '#c9f3ff') : u.faction === PLAYER ? '#8fb6ff' : '#ff7a70';
    const sz = (u.isHero ? 6 : 3.4) * q;
    const fill = mctx.fillStyle; mctx.fillStyle = 'rgba(0,0,0,0.75)'; mctx.fillRect(u.x * k - sz / 2 - 1.5, u.z * k - sz / 2 - 1.5, sz + 3, sz + 3); mctx.fillStyle = fill;
    mctx.fillRect(u.x * k - sz / 2, u.z * k - sz / 2, sz, sz);
  }
  // area inquadrata
  const corners = [[0, 0], [innerWidth, 0], [innerWidth, innerHeight], [0, innerHeight]].map(([x, y]) => screenToGround(x, y));
  if (corners.every(Boolean)) {
    mctx.strokeStyle = '#fff'; mctx.lineWidth = 1.2 * q;
    mctx.beginPath();
    corners.forEach((p, i) => { const x = p.x * k, y = p.z * k; i ? mctx.lineTo(x, y) : mctx.moveTo(x, y); });
    mctx.closePath(); mctx.stroke();
  }
}
function miniJump(e) {
  const r = mini.getBoundingClientRect();
  cam.tx = (e.clientX - r.left) / r.width * MAP_SIZE;
  cam.tz = (e.clientY - r.top) / r.height * MAP_SIZE;
}
mini.addEventListener('pointerdown', e => { miniJump(e); mini.setPointerCapture(e.pointerId); mini.dataset.drag = '1'; });
mini.addEventListener('pointermove', e => { if (mini.dataset.drag) miniJump(e); });
mini.addEventListener('pointerup', () => { delete mini.dataset.drag; });

// ---- storia delle versioni ---------------------------------------------------------
function renderHistory() {
  $('#historyList').innerHTML = HISTORY.map(h => `
    <article>
      <header><b>${h.version}</b> <span>${h.title}</span> <time>${h.date}</time></header>
      <ul>${h.changes.map(c => `<li>${c}</li>`).join('')}</ul>
    </article>`).join('');
}
function openHistory() { renderHistory(); $('#history').showModal(); }
document.querySelectorAll('.version-badge').forEach(el => { el.textContent = VERSION; el.onclick = openHistory; });
$('#historyBtn').onclick = openHistory;
$('#historyClose').onclick = () => $('#history').close();

// ---- schermate --------------------------------------------------------------------------
document.title = `${GAME_TITLE} · ${BRAND} ${VERSION}`;
// file vecchi in cache? ricarico una volta la pagina saltando la cache
// (in try: in alcune pagine incorporate, come l'artifact di Claude, sessionStorage non è disponibile)
try {
  if (window.BUILD && window.BUILD !== VERSION && !sessionStorage.getItem('reloaded-' + VERSION)) {
    sessionStorage.setItem('reloaded-' + VERSION, '1');
    location.replace(location.pathname + '?r=' + Date.now());
  }
} catch (e) { /* niente ricarica */ }
function renderStats() {
  const p = progress;
  $('#stats').textContent = p.games
    ? `Partite: ${p.games} · Vittorie: ${p.wins} · Sconfitte: ${p.losses}${p.bestWin ? ` · Vittoria più rapida: ${fmtTime(p.bestWin)}` : ''}`
    : 'Nessuna partita giocata finora';
}
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
renderStats();
// novità: se è uscita una nuova versione dall'ultima volta, mostro la storia
if (progress.lastVersion && progress.lastVersion !== VERSION) { $('#newBadge').hidden = false; }
progress.lastVersion = VERSION; saveProgress(progress);

let paused = false;
function togglePause(v = !paused) {
  if (!game || game.over) return;
  paused = v;
  $('#pause').hidden = !paused;
}
$('#menuBtn').onclick = () => togglePause(true);
$('#resume').onclick = () => togglePause(false);
$('#quit').onclick = () => { togglePause(false); backToMenu(); };

let currentMission = null;   // missione in corso (null = partita libera)
function startGame(mission = null) {
  currentMission = mission;
  const difficulty = $('#difficulty').value;
  let map = $('#mapSel').value, enemy;
  if (mission) {
    PLAYER = findMission(mission.id).campaign.faction; enemy = mission.enemy;
  } else {
    PLAYER = selectedFaction;
    const others = Object.keys(FACTIONS).filter(f => f !== PLAYER);
    const enemySel = $('#enemySel').value;
    enemy = others.includes(enemySel) ? enemySel : others[Math.floor(Math.random() * others.length)];
    progress.faction = PLAYER; progress.map = map; progress.enemy = enemySel; saveProgress(progress);
  }
  if (game) disposeScene();
  makeScene();
  game = new Game(scene, { difficulty, player: PLAYER, enemy, map, mission });
  ai = new AI(game, game.enemy);
  game.on('message', toast);
  game.on('ability', abilityEffect);
  game.on('season', se => banner(se.name, se.news));
  game.on('territory', () => { if (selection[0]?.kind === 'region') refreshPanel(true); });
  TINT.setRGB(1, 1, 1);
  weather = makeWeather();
  fx.resetFx(scene);
  game.on('died', fx.fallen);
  game.on('hit', (t, a) => { if (a && t.sprite) fx.sparkAt(t.x, t.kind === 'building' ? 0.9 : 0.8 + (t.lift || 0), t.z); });
  colonizing = false;
  game.on('level', h => { if (h.faction === PLAYER) toast(`${FACTIONS[PLAYER].names.hero} sale al livello ${h.level}!`); });
  game.on('era', (f, era) => {
    if (f !== PLAYER) return;
    const unlock = era === 2 ? `Sbloccati: ${FACTIONS[PLAYER].names.archer} e ${FACTIONS[PLAYER].names.hero}` : `Sbloccati: ${FACTIONS[PLAYER].names.knight} · eroe fino al livello 10`;
    banner(ERAS[era].name, unlock);
  });
  game.on('died', e => { if (selection.includes(e)) setSelection(selection.filter(x => x !== e)); });
  game.on('alarm', (t, sub) => banner(t, sub));
  game.on('site', () => { if (selection[0]?.kind === 'site') refreshPanel(true); });
  game.on('objectives', m => { renderObjectives(); audio.sfx('bell'); });
  // ---- suoni (V.0.11.0) ----
  game.on('hit', (t, a) => {
    if (!a) return;
    if (t.kind === 'building') audio.sfx('thud', t.x, t.z);
    else if (a.ranged && !a.creature) return;                       // la freccia ha già il suo sibilo
    else audio.sfx(a.creature || a.type === 'knight' || a.type === 'villager' ? 'hit' : 'sword', t.x, t.z);
    if (t.faction === PLAYER || a.faction === PLAYER) audio.music.tension(0.25);
  });
  game.on('shoot', f => audio.sfx('arrow', f.x, f.z, 0.8));
  game.on('trained', u => { if (u?.faction === PLAYER) audio.sfx('bell', null, null, 0.7); });
  game.on('built', b => { if (b.faction === PLAYER) audio.sfx('built'); });
  game.on('died', e => {
    if (e.kind === 'building') audio.sfx('collapse', e.x, e.z);
    else if (['dragon', 'troll', 'flame'].includes(e.type)) audio.sfx('roar', e.x, e.z);
    else audio.sfx('death', e.x, e.z, 0.7);
  });
  game.on('alarm', () => audio.sfx('horn'));
  game.on('site', () => audio.sfx('coins'));
  game.on('ability', () => audio.sfx('magic'));
  game.on('level', h => { if (h.faction === PLAYER) audio.sfx('level'); });
  game.on('era', f => { if (f === PLAYER) audio.sfx('fanfare'); });
  game.on('season', se => { audio.sfx('season'); audio.music.setSeason(se.id); });
  game.on('over', (result, reason) => {
    audio.music.stop(); audio.sfx(result === 'win' ? 'win' : 'lose');
    $('#nextMission').hidden = true;
    if (currentMission && result === 'win') {
      const { campaign, index } = findMission(currentMission.id);
      progress.campaign = progress.campaign || {};
      progress.campaign[campaign.faction] = Math.max(progress.campaign[campaign.faction] || 0, index + 1);
      $('#nextMission').hidden = !campaign.missions[index + 1];
    }
    progress.games++;
    if (result === 'win') { progress.wins++; progress.bestWin = progress.bestWin ? Math.min(progress.bestWin, game.time) : game.time; }
    else progress.losses++;
    saveProgress(progress);
    $('#overTitle').textContent = currentMission ? (result === 'win' ? 'Missione compiuta!' : 'Missione fallita') : result === 'win' ? 'Vittoria!' : 'Sconfitta';
    $('#again').textContent = currentMission ? 'Riprova la missione' : 'Rigioca';
    $('#again').classList.toggle('primary', $('#nextMission').hidden);
    $('#overText').textContent = reason ? reason : result === 'win'
      ? `La base nemica (${FACTIONS[game.enemy].names.tc}) è caduta in ${fmtTime(game.time)}. ${FACTIONS[PLAYER].name}: vittoria!`
      : `La vostra base (${FACTIONS[PLAYER].names.tc}) è stata distrutta. Vince ${FACTIONS[game.enemy].name}.`;
    $('#over').hidden = false;
  });
  const tc = game.buildings.find(b => b.faction === PLAYER && b.type === 'tc');
  // sul telefono in verticale la base sta al centro dello spazio libero sopra il pannello
  const tall = innerWidth < innerHeight;
  Object.assign(cam, { tx: tc.x + (tall ? 1.8 : 3), tz: tc.z + (tall ? 1.2 : -1), yaw: CAM_YAW, dist: tall ? 22 : 16 });
  VIEW.yaw = CAM_YAW;
  selection = []; placing = null; paused = false; selNodeMarker = null; flags.length = 0; effects.length = 0;
  $('#start').hidden = true; $('#over').hidden = true; $('#hud').hidden = false;
  refreshPanel(true);
  if (mission) banner(mission.title, mission.place);
  else toast(`${game.map.name}: raccogli risorse, costruisci case e una caserma. Distruggi la base nemica (${FACTIONS[game.enemy].names.tc})!`);
  renderObjectives();
  audio.music.start(PLAYER);
  $('#mapInfo').textContent = mission ? `Missione: ${mission.title} · ${mission.place}` : `${game.map.name} · seme ${game.seed} · ${FACTIONS[PLAYER].name} contro ${FACTIONS[game.enemy].name}`;
}
function disposeScene() {
  resetMaterials();
  scene.traverse(o => { o.geometry?.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); });
}
function backToMenu() {
  $('#hud').hidden = true; $('#over').hidden = true; $('#start').hidden = false;
  renderStats();
  audio.music.start('menu');
  if (game) { disposeScene(); game = null; }
}
// scelta della fazione e della mappa
let selectedFaction = progress.faction || 'men';
function renderFactionPick() {
  $('#factionPick').innerHTML = Object.entries(FACTIONS).map(([id, f]) => `
    <button data-f="${id}" class="${id === selectedFaction ? 'on' : ''}" style="--fc:#${f.color.toString(16).padStart(6, '0')}">
      <img src="${url(`unit_${id}_hero`)}" alt=""><b>${f.name}</b><small>${f.style}</small>
    </button>`).join('');
}
$('#factionPick').addEventListener('click', ev => {
  const b = ev.target.closest('button[data-f]');
  if (!b) return;
  selectedFaction = b.dataset.f; renderFactionPick(); renderEnemyPick();
});
// avversario: casuale o un popolo preciso (diverso dal tuo)
function renderEnemyPick() {
  const keep = $('#enemySel').value || progress.enemy || 'casuale';
  $('#enemySel').innerHTML = `<option value="casuale">Casuale</option>` +
    Object.entries(FACTIONS).filter(([id]) => id !== selectedFaction).map(([id, f]) => `<option value="${id}">${f.name}</option>`).join('');
  $('#enemySel').value = [...$('#enemySel').options].some(o => o.value === keep) ? keep : 'casuale';
}
renderFactionPick();
renderEnemyPick();
$('#mapSel').innerHTML = MAPS.map(m => `<option value="${m.id}">${m.name}</option>`).join('') + `<option value="${RANDOM_MAP}">Casuale</option>`;
$('#mapSel').value = progress.map || 'valle';
const mapDesc = () => { const m = MAPS.find(x => x.id === $('#mapSel').value); $('#mapDesc').textContent = m ? m.desc : 'Un tipo di mappa a sorpresa'; };
$('#mapSel').onchange = mapDesc; mapDesc();
$('#play').onclick = () => startGame();
// la partita parte solo quando la grafica è caricata
$('#play').disabled = true;
$('#play').textContent = 'Caricamento grafica… 0%';
loadAssets(p => { $('#play').textContent = `Caricamento grafica… ${Math.round(p * 100)}%`; })
  .then(() => { $('#play').disabled = false; $('#play').textContent = 'Partita libera'; $('#campBtn').disabled = false; })
  .catch(err => { $('#play').textContent = 'Errore nel caricare la grafica'; console.error(err); });
$('#again').onclick = () => startGame(currentMission);

// ---- campagna (V.0.9.0) -------------------------------------------------------------
function renderObjectives() {
  const box = $('#objBox');
  box.hidden = !game?.mission;
  if (!game?.mission) return;
  $('#objTitle').textContent = game.mission.def.title;
  $('#objList').innerHTML = game.mission.objectives.map(o => `<li class="${o.done ? 'done' : ''}">${o.text}${o.optional ? ' <small>(facoltativo)</small>' : ''}</li>`).join('');
}
$('#objBox').onclick = () => $('#objBox').classList.toggle('min');
let campId = 'men';
function showCampaign(id = campId) {
  campId = id; progress.lastCamp = id; saveProgress(progress);
  const c = CAMPAIGNS[id], done = progress.campaign?.[id] || 0;
  // una scheda per popolo, con quante missioni sono state completate (V.0.10.0)
  $('#campTabs').innerHTML = Object.entries(CAMPAIGNS).map(([k, cc]) => `
    <button data-c="${k}" class="${k === id ? 'on' : ''}" style="--fc:#${FACTIONS[k].color.toString(16).padStart(6, '0')}">
      <img src="${url(`unit_${k}_hero`)}" alt=""><small>${progress.campaign?.[k] || 0}/${cc.missions.length}</small>
    </button>`).join('');
  $('#campTitle').textContent = c.name;
  $('#campDesc').textContent = `${FACTIONS[id].name} · ${c.desc}`;
  $('#missionList').innerHTML = c.missions.map((m, i) => `
    <button data-m="${m.id}" ${i > done ? 'disabled' : ''}>
      <span class="n">${i + 1}</span><span><b>${m.title}</b><small>${m.place}</small></span>
      <span class="st">${i < done ? '✓' : i > done ? '🔒' : '▶'}</span>
    </button>`).join('');
  $('#start').hidden = true; $('#over').hidden = true; $('#briefing').hidden = true; $('#hud').hidden = true;
  $('#campaign').hidden = false;
}
let briefed = null;
function showBriefing(mission) {
  briefed = mission;
  $('#briefPlace').textContent = mission.place;
  $('#briefTitle').textContent = mission.title;
  $('#briefText').innerHTML = mission.intro.map(p => `<p>${p}</p>`).join('');
  $('#briefObj').innerHTML = mission.objectives.map(o => `<li>${o.text}</li>`).join('');
  $('#campaign').hidden = true; $('#briefing').hidden = false;
}
$('#campBtn').onclick = () => showCampaign(progress.lastCamp || 'men');
$('#campTabs').addEventListener('click', ev => { const b = ev.target.closest('button[data-c]'); if (b) showCampaign(b.dataset.c); });
$('#campBack').onclick = () => { $('#campaign').hidden = true; $('#start').hidden = false; };
$('#missionList').addEventListener('click', ev => { const b = ev.target.closest('button[data-m]'); if (b && !b.disabled) showBriefing(findMission(b.dataset.m).mission); });
$('#briefBack').onclick = () => showCampaign();
$('#briefGo').onclick = () => { $('#briefing').hidden = true; startGame(briefed); };
$('#nextMission').onclick = () => {
  const { campaign, index } = findMission(currentMission.id);
  if (game) { disposeScene(); game = null; }
  $('#over').hidden = true;
  showCampaign(campaign.faction);
  showBriefing(campaign.missions[index + 1]);
};
$('#toMenu').onclick = backToMenu;

// ---- ciclo principale -------------------------------------------------------------
let last = performance.now(), uiT = 0, miniT = 0;
// rumori del lavoro e delle creature vicine all'inquadratura (V.0.11.0)
let ambT = 0;
const WORK_SFX = { tree: 'wood', gold: 'stone', stone: 'stone', bush: 'food', food: 'food' };
function ambientSounds(dt) {
  if ((ambT -= dt) > 0) return;
  ambT = 0.35 + Math.random() * 0.3;
  const near = game.units.filter(u => u.alive && Math.abs(u.x - cam.tx) + Math.abs(u.z - cam.tz) < cam.dist * 1.6);
  const workers = near.filter(u => u.state === 'gather' && u.swing > 0);
  if (workers.length) { const u = workers[Math.floor(Math.random() * workers.length)]; audio.sfx(WORK_SFX[u.gatherType] || 'food', u.x, u.z, 0.6); }
  if (Math.random() < 0.02) {
    const beast = near.find(u => u.faction === 'neutral' && ['wolf', 'troll', 'dragon'].includes(u.type));
    if (beast) audio.sfx(beast.type === 'wolf' ? 'howl' : 'roar', beast.x, beast.z, 0.5);
  }
}
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!game) return;
  keyboardCamera(dt);
  updateCamera();
  if (!paused) { game.update(dt); ai.update(dt); }
  if (!paused) ambientSounds(dt);
  for (const u of game.units) updateBars(u, camera, selection.includes(u));
  for (const b of game.buildings) updateBars(b, camera, selection.includes(b));
  updateEffects(dt);
  if (!paused) fx.burnBuildings(game.buildings, dt);
  fx.updateFx(dt);
  updateWeather(dt);
  for (let i = flags.length - 1; i >= 0; i--) {
    const f = flags[i]; f.t -= dt;
    f.m.material.opacity = Math.max(0, f.t / 0.7); f.m.scale.setScalar(0.9 * (0.5 + f.t));   // si stringe sul punto indicato
    if (f.t <= 0) { scene.remove(f.m); flags.splice(i, 1); }
  }
  if (selNodeMarker && selection[0]?.kind === 'node' && !selection[0].alive) setSelection([]);
  uiT -= dt; miniT -= dt;
  if (uiT <= 0) { uiT = 0.2; renderTopBar(); refreshPanel(); }
  if (miniT <= 0) { miniT = 0.25; drawMinimap(); }
  renderer.render(scene, camera);
}
requestAnimationFrame(loop);

// accesso per i test automatici
window.__ombra = { get game() { return game; }, get ai() { return ai; }, startGame, cam, setSelection, command, VERSION };

// ---- comandi dell'audio (V.0.11.0) ----------------------------------------------------
function toggleMute() { $('#muteBtn').innerHTML = svg(audio.toggleMute() ? 'mute' : 'sound'); }
$('#muteBtn').innerHTML = svg(audio.settings.muted ? 'mute' : 'sound');
$('#muteBtn').onclick = toggleMute;
$('#volSfx').value = audio.settings.sfx * 100;
$('#volMusic').value = audio.settings.music * 100;
$('#volSfx').oninput = e => { audio.setVolume('sfx', e.target.value / 100); audio.sfx('sword'); };
$('#volMusic').oninput = e => audio.setVolume('music', e.target.value / 100);
audio.music.start('menu');   // parte al primo clic (il browser lo richiede)
