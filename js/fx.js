// GPverse — Ombra & Corona — ombre, anelli, fumo e scintille (tutto disegnato dal codice, senza immagini)
import * as THREE from '../lib/three.module.js';
import { VIEW, CAM_YAW, FACTIONS } from './config.js';
import { tex } from './assets.js';

// --- piccole immagini fatte in casa ------------------------------------------------
const cache = {};
function drawTex(key, size, draw) {
  if (cache[key]) return cache[key];
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return (cache[key] = t);
}
const radial = (g, x, y, r, stops) => {
  const grd = g.createRadialGradient(x, y, 0, x, y, r);
  for (const [k, c] of stops) grd.addColorStop(k, c);
  g.fillStyle = grd; g.fillRect(x - r, y - r, r * 2, r * 2);
};
const css = (hex, a) => `rgba(${hex >> 16},${(hex >> 8) & 255},${hex & 255},${a})`;

// anello chiaro con bordo scuro: si legge su erba, cenere e neve. Il colore lo dà il materiale
const ringTex = () => drawTex('ring', 128, (g) => {
  radial(g, 64, 64, 62, [[0, 'rgba(255,255,255,0)'], [0.62, 'rgba(255,255,255,0.02)'], [0.84, 'rgba(255,255,255,0.3)'], [0.86, 'rgba(255,255,255,0)'], [1, 'rgba(255,255,255,0)']]);
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 10; g.beginPath(); g.arc(64, 64, 57, 0, 7); g.stroke();
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
});
// contorno quadrato con angoli tondi: sul terreno diventa il rombo della pianta dell'edificio
const squareTex = () => drawTex('square', 256, (g) => {
  const box = () => { g.beginPath(); g.roundRect(9, 9, 238, 238, 26); };
  box(); g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 11; g.stroke();
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
});
// base delle unità: ombra morbida sotto i piedi e cerchietto col colore del popolo
const baseTex = (faction) => drawTex('base_' + faction, 128, (g) => {
  radial(g, 64, 64, 60, [[0, 'rgba(0,0,0,0.6)'], [0.45, 'rgba(0,0,0,0.38)'], [1, 'rgba(0,0,0,0)']]);
  const f = FACTIONS[faction];
  if (!f) return;
  g.beginPath(); g.arc(64, 64, 52, 0, 7);
  g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 11; g.stroke();
  g.strokeStyle = css(f.color, 1); g.lineWidth = 7; g.stroke();
});
const puffTex = () => drawTex('puff', 64, (g) => {
  for (const [x, y, r] of [[32, 34, 26], [22, 28, 16], [42, 26, 17], [30, 42, 16]])
    radial(g, x, y, r, [[0, 'rgba(255,255,255,0.7)'], [0.6, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
});
const flameTex = () => drawTex('flame', 64, (g) => {
  radial(g, 32, 40, 24, [[0, 'rgba(255,150,40,0.55)'], [1, 'rgba(200,50,0,0)']]);
  // tre lingue di fuoco una dentro l'altra: rosso, arancio, giallo chiaro
  for (const [k, c] of [[1, 'rgba(214,62,16,0.9)'], [0.7, 'rgba(255,150,34,0.95)'], [0.4, 'rgba(255,240,170,1)']]) {
    const w = 15 * k, h = 52 * k, y = 58;
    g.fillStyle = c; g.beginPath(); g.moveTo(32, y);
    g.bezierCurveTo(32 - w * 1.5, y - h * 0.15, 32 - w * 0.9, y - h * 0.5, 32 - w * 0.2, y - h * 0.65);
    g.bezierCurveTo(32 + w * 0.1, y - h * 0.8, 32, y - h * 0.9, 32 + w * 0.25, y - h);
    g.bezierCurveTo(32 + w * 0.5, y - h * 0.7, 32 + w * 1.7, y - h * 0.35, 32, y); g.fill();
  }
});
const sparkTex = () => drawTex('spark', 64, (g) => {
  g.translate(32, 32);
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 17 : 30;
    g.rotate(Math.PI / 4);
    g.fillStyle = 'rgba(255,236,170,0.95)';
    g.beginPath(); g.moveTo(0, -3.4); g.lineTo(r, 0); g.lineTo(0, 3.4); g.fill();
  }
  radial(g, 0, 0, 13, [[0, '#fff'], [0.5, 'rgba(255,250,220,0.8)'], [1, 'rgba(255,220,120,0)']]);
});
export const flakeTex = () => drawTex('flake', 32, (g) =>
  radial(g, 16, 16, 16, [[0, 'rgba(255,255,255,1)'], [0.45, 'rgba(255,255,255,0.85)'], [1, 'rgba(255,255,255,0)']]));
const boltTex = () => drawTex('bolt', 256, (g) => {
  const pts = [[128, 0]];
  for (let y = 28; y < 250; y += 28) pts.push([128 + ((y / 28) % 2 ? 1 : -1) * (14 + (y * 7) % 17), y]);
  pts.push([128, 256]);
  const line = (w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); };
  line(34, 'rgba(255,255,255,0.12)'); line(18, 'rgba(255,255,255,0.3)'); line(7, '#fff');
});

// manto di neve a chiazze, così il terreno traspare qua e là invece di diventare tutto grigio
export const SNOW_REPEAT = 260 / 15;
export const snowTex = () => {
  const t = drawTex('snow', 256, (g, S) => {
    const N = 16, v = Array.from({ length: N * N }, (_, i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); });
    const at = (x, y, n) => {              // rumore morbido che si ripete senza giunture
      const fx = x / S * n, fy = y / S * n, x0 = Math.floor(fx), y0 = Math.floor(fy), k = (t) => t * t * (3 - 2 * t);
      const p = (a, b) => v[(b % n) * N + (a % n)], u = k(fx - x0), w = k(fy - y0);
      return (p(x0, y0) * (1 - u) + p(x0 + 1, y0) * u) * (1 - w) + (p(x0, y0 + 1) * (1 - u) + p(x0 + 1, y0 + 1) * u) * w;
    };
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const n = at(x, y, 4) * 0.55 + at(x, y, 8) * 0.3 + at(x, y, 16) * 0.15, i = (y * S + x) * 4;
      const a = Math.max(0, Math.min(1, (n - 0.24) * 3.2)), sh = 232 + at(x, y, 16) * 23;
      img.data[i] = sh - 8; img.data[i + 1] = sh - 2; img.data[i + 2] = 255; img.data[i + 3] = 70 + a * 185;
    }
    g.putImageData(img, 0, 0);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};

// --- disegni appoggiati a terra -----------------------------------------------------
export function decal(map, w, order, { color = 0xffffff, opacity = 1 } = {}) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map, color, transparent: true, opacity, depthTest: false, depthWrite: false }));
  m.position.y = 0.02; m.scale.set(w, 1, w); m.renderOrder = order;
  return m;
}
export const makeRing = (radius, color = 0x7dff7d) => decal(ringTex(), radius * 2.25, 1, { color });
export const makeSquareRing = (size, color = 0x7dff7d) => decal(squareTex(), size + 0.35, 1, { color });
export const makeBase = (faction, w) => decal(baseTex(faction), w, 0.7);

// --- ombre portate ------------------------------------------------------------------
// La luce viene da sinistra: le ombre si allungano verso destra, un po' verso il fondo.
// Sono sagome vere del disegno, coricate sul terreno; quando si ruota la visuale girano con lei.
const SHADOW = 0.36, LEN = 0.6, AWAY = 0.25;
const flat = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
const shadowMat = (name) => new THREE.MeshBasicMaterial({ map: tex[name], color: 0x000000, transparent: true, opacity: SHADOW, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const mR = new THREE.Vector3(), mS = new THREE.Vector3(), mU = new THREE.Vector3(0, 1, 0);
function layMatrix(out, x, z, w, h, footV, lift = 0) {
  const s = Math.sin(VIEW.yaw), c = Math.cos(VIEW.yaw);
  mR.set(c * w, 0, -s * w);
  mS.set(c * LEN - s * AWAY, 0, -s * LEN - c * AWAY).multiplyScalar(h);
  const k = lift / h - footV;                          // i piedi del disegno coincidono con i piedi dell'ombra
  out.makeBasis(mR, mS, mU);
  return out.setPosition(x + mS.x * k, 0.02, z + mS.z * k);
}
// ombra di un'unità: segue verso e rotazione, si ricalcola solo quando cambiano
export function makeCastShadow(name) {
  const m = new THREE.Mesh(flat, shadowMat(name));
  m.renderOrder = 0.6; m.matrixAutoUpdate = false; m.frustumCulled = false;
  return m;
}
export function layCastShadow(m, w, h, footV, lift) {
  const key = w + '|' + VIEW.yaw;
  if (m.userData.key === key) return;
  m.userData.key = key;
  layMatrix(m.matrix, 0, 0, w, h, footV, lift);
  m.matrixWorldNeedsUpdate = true;
}
// ombre delle risorse (centinaia di alberi): un solo passaggio di disegno per ogni immagine
let nodeSets = [];
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0), tmpM = new THREE.Matrix4();
export function makeNodeShadows(scene, nodes) {
  nodeSets = [];
  const by = {};
  for (const n of nodes) if (n.sprite) (by[n.spriteName] ||= []).push(n);
  for (const [name, list] of Object.entries(by)) {
    const m = new THREE.InstancedMesh(flat, shadowMat(name), list.length);
    m.renderOrder = 0.6; m.frustumCulled = false;
    list.forEach((n, i) => { n.shadow = { m, i }; });
    nodeSets.push({ m, list });
    scene.add(m);
  }
  layNodeShadows();
}
function layNodeShadows() {
  for (const { m, list } of nodeSets) {
    list.forEach((n, i) => m.setMatrixAt(i, n.alive ? layMatrix(tmpM, n.sprite.position.x, n.sprite.position.z, n.sprite.scale.x, n.sprite.scale.y, n.sprite.center.y) : HIDDEN));
    m.instanceMatrix.needsUpdate = true;
  }
}
export function hideNodeShadow(n) {
  if (!n.shadow) return;
  n.shadow.m.setMatrixAt(n.shadow.i, HIDDEN);
  n.shadow.m.instanceMatrix.needsUpdate = true;
}
// ombra di un edificio: la pianta quadrata "tirata" nella direzione della luce, coi bordi sfumati
export function makeBuildingShadow(size, height) {
  const h = Math.round(height * 4) / 4;
  const dx = (LEN - AWAY) * Math.SQRT1_2 * h, dz = -(LEN + AWAY) * Math.SQRT1_2 * h;
  const L = size + 2 * (Math.max(Math.abs(dx), Math.abs(dz)) + 0.7);
  const t = drawTex(`bld_${size}_${h}`, 128, (g, S) => {
    const k = S / L, a = size / 2, P = (x, z) => [(x + L / 2) * k, (z + L / 2) * k];
    const blurred = (pts, blur, alpha) => {            // sagoma fuori quadro: resta solo la sua ombra sfumata
      g.save(); g.shadowColor = `rgba(0,0,0,${alpha})`; g.shadowBlur = blur * k; g.shadowOffsetX = S * 2; g.fillStyle = '#000';
      g.beginPath(); pts.forEach(([x, z], i) => { const [u, v] = P(x, z); i ? g.lineTo(u - S * 2, v) : g.moveTo(u - S * 2, v); }); g.fill(); g.restore();
    };
    blurred([[-a, -a], [-a + dx, -a + dz], [a + dx, -a + dz], [a + dx, a + dz], [a, a], [-a, a]], 0.3, 0.42);
    const b = a + 0.08;
    blurred([[-b, -b], [b, -b], [b, b], [-b, b]], 0.55, 0.55);   // contatto col terreno
  });
  const m = decal(t, L, 0.6);
  turnShadow(m);
  return m;
}
export const turnShadow = (m) => { m.rotation.y = VIEW.yaw - CAM_YAW; };
export function turnAllShadows(game) {
  layNodeShadows();
  for (const e of [...game.buildings, ...game.sites]) turnShadow(e.shadow);
}

// --- fumo, scintille, fiamme e cadute -------------------------------------------------
let parts = [], fxScene = null;
const MAX_PARTS = 90;
export function resetFx(scene) { parts = []; fxScene = scene; }
function add(map, x, y, z, size, life, o = {}) {
  if (!fxScene || parts.length >= MAX_PARTS) return;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: o.color ?? 0xffffff, transparent: true, depthTest: false, depthWrite: false, rotation: o.rot ?? 0,
    blending: o.glow ? THREE.AdditiveBlending : THREE.NormalBlending }));
  sp.renderOrder = o.order ?? 5;
  sp.position.set(x, y, z); sp.scale.set(size, size, 1);
  fxScene.add(sp);
  parts.push({ sp, t: 0, life, size, vx: 0, vy: 0, vz: 0, grow: 0, alpha: 1, ...o });
}
const rnd = (a) => (Math.random() - 0.5) * a;
export function sparkAt(x, y, z) { add(sparkTex(), x + rnd(0.3), y + rnd(0.3), z + rnd(0.3), 0.55, 0.2, { rot: Math.random() * 3, grow: 1.6 }); }
export function dustAt(x, z, n = 4, spread = 0.5, size = 0.6) {
  for (let i = 0; i < n; i++) add(puffTex(), x + rnd(spread), 0.15, z + rnd(spread), size * (0.8 + Math.random() * 0.5), 0.8 + Math.random() * 0.5,
    { color: 0xcdb994, vx: rnd(0.8), vz: rnd(0.8), vy: 0.5, grow: 1.2, alpha: 0.75 });
}
// edifici malridotti: prima fumo, poi anche fiamme
export function burnBuildings(buildings, dt) {
  for (const b of buildings) {
    const r = b.hp / b.maxHp;
    if (!b.built || r > 0.5) continue;
    b.fxT = (b.fxT || 0) - dt;
    if (b.fxT > 0) continue;
    b.fxT = 0.2;
    // focolai fissi sull'edificio: due punti di fiamma, il fumo sale dalla cima
    const i = (b.fxN = (b.fxN || 0) + 1) % 2, o = (i ? 0.14 : -0.2) * b.size;
    const x = b.x + o + rnd(0.3), z = b.z - o + rnd(0.3), y = b.shadowHeight * 0.55;
    add(puffTex(), x, y + 0.8, z, 1.4, 2.2, { color: i ? 0x2c2725 : 0x5a524d, vy: 1.1, vx: 0.18, vz: -0.18, grow: 1.2, alpha: 1 });
    if (r < 0.3) for (let j = 0; j < 2; j++) add(flameTex(), x + rnd(0.4), y + rnd(0.3), z + rnd(0.4), 1.15, 0.7, { vy: 0.5, grow: -0.6, order: 6 });
  }
}
// chi cade si piega e svanisce, invece di sparire di colpo; gli edifici sprofondano nella polvere
export function fallen(e) {
  if (!fxScene || !e.sprite) return;
  const sp = e.sprite, building = e.kind === 'building';
  if (building && !sp.visible) { dustAt(e.x, e.z, 6, e.size, 1.2); return; }
  e.mesh.remove(sp);
  sp.position.add(e.mesh.position);
  fxScene.add(sp);
  parts.push({ sp, t: 0, life: building ? 1.3 : 0.8, fall: building ? 'sink' : 'tilt', w: sp.scale.x, h: sp.scale.y, rot0: sp.material.rotation || 0, dir: sp.scale.x < 0 ? -1 : 1 });
  dustAt(e.x, e.z, building ? 12 : 3, building ? e.size : 0.4, building ? 1.5 : 0.5);
}
export function updateFx(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.t += dt;
    const k = Math.min(1, p.t / p.life), m = p.sp.material;
    if (p.fall) {
      if (p.fall === 'tilt') m.rotation = p.rot0 + p.dir * Math.min(1, k * 2.2) * 1.25;
      else p.sp.scale.y = p.h * (1 - k * 0.75);
      m.opacity = 1 - Math.max(0, k - 0.35) / 0.65;
    } else {
      p.sp.position.x += p.vx * dt; p.sp.position.y += p.vy * dt; p.sp.position.z += p.vz * dt;
      const s = p.size * Math.max(0.1, 1 + p.grow * k);
      p.sp.scale.set(s, s, 1);
      m.opacity = p.alpha * (1 - k) * Math.min(1, k * 8 + 0.3);
    }
    if (k >= 1) { fxScene.remove(p.sp); m.dispose(); parts.splice(i, 1); }
  }
}
// fulmine: una saetta spezzata al posto del cilindro
export function makeBolt(color) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: boltTex(), color, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.center.set(0.5, 0); s.scale.set(3.2, 7, 1);
  return s;
}

// --- terreno: dettagli dipinti sopra le texture -----------------------------------------
// sottobosco scuro, ciuffi d'erba, fiori e sassi, bordo della mappa sfumato nel buio
export function detailGround(g, size, PX, rng, nodes, look, isAsh) {
  const grass = (look.base || 'grass') === 'grass';
  for (const n of nodes) {
    const x = (n.x + 0.5) * PX, y = (n.z + 0.5) * PX, tree = n.type === 'tree', r = (tree ? 1.15 : 0.8) * PX;
    radial(g, x, y, r, [[0, tree ? 'rgba(24,26,8,0.34)' : 'rgba(20,18,10,0.42)'], [0.5, tree ? 'rgba(24,26,8,0.2)' : 'rgba(20,18,10,0.22)'], [1, 'rgba(20,20,8,0)']]);
  }
  const flowers = ['#f4efe0', '#f2cf4a', '#d9685a', '#9fb4ee'];
  for (let i = 0; i < 1500; i++) {
    const x = rng() * size, y = rng() * size, k = rng(), a = rng(), b = rng();
    if (!grass || isAsh(x / PX, y / PX)) {             // sassolini con luce e ombra
      if (k > 0.45) continue;
      const r = 1.5 + a * 3;
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.ellipse(x + r * 0.6, y - r * 0.5, r * 1.2, r, 0, 0, 7); g.fill();
      g.fillStyle = b < 0.5 ? 'rgba(128,122,114,0.8)' : 'rgba(92,86,82,0.85)'; g.beginPath(); g.ellipse(x, y, r * 1.1, r, a * 3, 0, 7); g.fill();
    } else if (k < 0.7) {                              // ciuffo: i fili puntano verso il fondo, come visti dalla camera
      g.lineWidth = 1.3;
      for (let j = 0; j < 5; j++) {
        const o = (j - 2) * 2, l = 6 + ((j * 7 + i) % 4) * 1.6;
        g.strokeStyle = j % 2 ? 'rgba(42,74,20,0.75)' : 'rgba(150,176,62,0.75)';
        g.beginPath(); g.moveTo(x + o * 0.7, y - o * 0.7); g.lineTo(x + o * 1.3 - l * 0.7, y - o * 1.3 - l * 0.7); g.stroke();
      }
    } else if (k < 0.86) {                             // macchia di fiori dello stesso colore
      for (let j = 0; j < 4 + a * 4; j++) {
        const fx = x + (rng() - 0.5) * PX * 0.9, fy = y + (rng() - 0.5) * PX * 0.9;
        g.fillStyle = 'rgba(20,40,8,0.4)'; g.beginPath(); g.arc(fx + 1, fy + 1, 2.1, 0, 7); g.fill();
        g.fillStyle = flowers[Math.floor(b * 4)]; g.beginPath(); g.arc(fx, fy, 1.8, 0, 7); g.fill();
      }
    }
  }
  const e = 3 * PX;
  for (const [x0, y0, x1, y1] of [[0, 0, e, 0], [size, 0, size - e, 0], [0, 0, 0, e], [0, size, 0, size - e]]) {
    const grd = g.createLinearGradient(x0, y0, x1, y1);
    grd.addColorStop(0, 'rgba(12,16,8,0.8)'); grd.addColorStop(0.35, 'rgba(12,16,8,0.4)'); grd.addColorStop(1, 'rgba(12,16,8,0)');
    g.fillStyle = grd; g.fillRect(0, 0, size, size);
  }
}
