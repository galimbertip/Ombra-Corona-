// GPverse — Ombra & Corona — simulazione di gioco (aggiornata alla V.0.2.0)
import { FACTION_MODS, BUILDINGS, FACTIONS, START_RES, GATHER_RATE, CARRY_MAX, POP_LIMIT, AGGRO_RANGE, RES,
  unitDef, HEROES, HERO_REVIVE, HERO_PER_LEVEL, XP_TABLE, XP_VALUE, XP_RANGE, ERAS } from './config.js';
import { buildWorld, findPath, hideNode, makeRng } from './world.js';
import { Territory, BONUS } from './territory.js';
import { Seasons, UPKEEP_EVERY } from './seasons.js';
import { pickMap } from './maps.js';
import { Mission } from './campaign.js';
import { placeSites, spawnGuardians, createCrown, updateWild, onKilled, siteOf } from './creatures.js';
import { Unit, Building } from './entities.js';
import * as THREE from '../lib/three.module.js';

const ARROW_GEO = new THREE.CylinderGeometry(0.035, 0.035, 0.6, 4).rotateX(Math.PI / 2);
const ARROW_MAT = new THREE.MeshBasicMaterial({ color: 0xf0dfae, depthTest: false });

const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const QUEUE_MAX = 10;

// distanza da un punto al bordo di un rettangolo di celle
function distRect(x, z, r) {
  const dx = Math.max(r.x0 - x, 0, x - (r.x1 + 1));
  const dz = Math.max(r.z0 - z, 0, z - (r.z1 + 1));
  return Math.hypot(dx, dz);
}
function rectOf(t) {
  if (t.kind === 'building' || t.kind === 'site') return t.rect;
  if (t.kind === 'node') return { x0: t.x, z0: t.z, x1: t.x, z1: t.z };
  return null;
}
// distanza "utile" tra un'unità e un bersaglio
export function reach(u, t) {
  const r = rectOf(t);
  if (r) return distRect(u.x, u.z, r);
  return dist(u.x, u.z, t.x, t.z) - (t.radius || 0);
}

export class Game {
  constructor(scene, { seed = Math.floor(Math.random() * 1e6), difficulty = 'normal', player = 'men', enemy = null, map = 'valle', mission = null } = {}) {
    // missione della campagna (V.0.9.0): mappa, seme, avversario e difficoltà vengono da lei
    if (mission) { seed = mission.seed; difficulty = mission.difficulty || difficulty; enemy = mission.enemy; map = mission.map; }
    this.missionDef = mission;
    this.scene = scene;
    this.seed = seed;
    this.difficulty = difficulty;
    this.player = player;
    this.enemy = enemy && enemy !== player ? enemy : (player === 'shadow' ? 'men' : 'shadow');
    this.map = { ...pickMap(map, () => (seed % 997) / 997), ...(mission?.mapOverrides || {}) };
    this.time = 0;
    this.over = null;              // 'win' | 'lose'
    this.listeners = { message: [], over: [], died: [], era: [], level: [], ability: [], season: [], territory: [], alarm: [], site: [], objectives: [], hit: [], shoot: [], trained: [], built: [] };
    const w = buildWorld(scene, seed, this.map, [this.player, this.enemy]);
    this.grid = w.grid; this.nodes = w.nodes; this.ground = w.ground;
    this.bases = w.bases; this.groundCanvas = w.groundCanvas;
    this.sites = placeSites(this, makeRng(seed + 11));   // tane, rovine, Corona... (V.0.7.0)
    this.territory = new Territory(scene, makeRng(seed + 7), this.nodes, this.bases);
    this.seasons = new Seasons(this.map.seasons);
    this.upkeepT = 0;
    this.units = []; this.buildings = []; this.arrows = [];
    this.players = {};
    for (const f of Object.keys(FACTIONS)) this.players[f] = { res: { ...START_RES }, popCap: 0, era: 1, heroData: null };
    if (difficulty === 'hard') this.players[this.enemy].res = { food: 400, wood: 400, stone: 200, gold: 150 };

    // basi iniziali
    for (const f of [this.player, this.enemy]) {
      const b = this.bases[f];
      const tc = this.addBuilding('tc', f, b.x, b.z, true);
      for (let i = 0; i < 3; i++) this.spawnNear(tc, 'villager');
      if (f === this.player) this.spawnNear(tc, 'soldier');
    }
    spawnGuardians(this);
    this.crown = createCrown(this);
    this.mission = mission ? new Mission(mission, this) : null;
  }

  on(ev, fn) { this.listeners[ev].push(fn); }
  emit(ev, ...a) { this.listeners[ev].forEach(fn => fn(...a)); }
  msg(faction, text) { if (faction === this.player) this.emit('message', text); }

  // ---- economia ----------------------------------------------------------
  canAfford(f, cost) { const r = this.players[f].res; return Object.entries(cost).every(([k, v]) => r[k] >= v); }
  pay(f, cost) { const r = this.players[f].res; for (const [k, v] of Object.entries(cost)) r[k] -= v; }
  refund(f, cost) { const r = this.players[f].res; for (const [k, v] of Object.entries(cost)) r[k] += v; }
  pop(f) {
    let n = 0;
    for (const u of this.units) if (u.alive && u.faction === f) n++;
    for (const b of this.buildings) if (b.alive && b.faction === f) n += b.queue.length ? 0 : 0;
    return n;
  }
  popCap(f) {
    let c = 0;
    for (const b of this.buildings) if (b.alive && b.built && b.faction === f) c += BUILDINGS[b.type].popCap;
    return Math.min(c + this.territory.popBonus(f), POP_LIMIT);
  }

  // ---- creazione ----------------------------------------------------------
  addBuilding(type, faction, cx, cz, built = false) {
    const b = new Building(type, faction, cx, cz, built);
    this.grid.occupy(cx, cz, b.size, b.size, b);
    this.buildings.push(b);
    this.scene.add(b.mesh);
    // sposta le unità rimaste sotto l'edificio
    for (const u of this.units) {
      if (!u.alive) continue;
      if (!this.grid.isFree(Math.floor(u.x), Math.floor(u.z))) {
        const c = this.grid.nearestFree(u.x, u.z);
        if (c) { u.x = c.x + 0.5; u.z = c.z + 0.5; }
      }
    }
    return b;
  }
  canPlace(type, cx, cz, f = this.player) {
    const s = BUILDINGS[type].size;
    return this.grid.areaFree(cx, cz, s, s) && this.territory.ownsArea(f, cx, cz, s, s);
  }
  // perché non si può costruire lì (null = si può)
  placeBlock(type, cx, cz, f = this.player) {
    const s = BUILDINGS[type].size;
    if (!this.territory.ownsArea(f, cx, cz, s, s)) return 'Puoi costruire solo nei tuoi territori';
    if (!this.grid.areaFree(cx, cz, s, s)) return 'Lo spazio è occupato';
    return null;
  }
  // piazza un cantiere pagando il costo
  placeBuilding(type, faction, cx, cz) {
    const cost = BUILDINGS[type].cost;
    const why = this.placeBlock(type, cx, cz, faction);
    if (why) { this.msg(faction, why); return null; }
    if (!this.canAfford(faction, cost)) { this.msg(faction, 'Risorse insufficienti'); return null; }
    this.pay(faction, cost);
    return this.addBuilding(type, faction, cx, cz, false);
  }
  spawnNear(b, type) {
    const r = b.rect;
    const cells = [];
    for (let z = r.z0 - 1; z <= r.z1 + 1; z++) for (let x = r.x0 - 1; x <= r.x1 + 1; x++) {
      if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) continue;
      if (this.grid.isFree(x, z)) cells.push({ x, z });
    }
    // preferisci il lato verso il centro mappa
    // e le celle dove non c'è già qualcuno (così le unità nuove non si nascondono una dietro l'altra)
    const busy = (c) => this.units.some(u => u.alive && Math.floor(u.x) === c.x && Math.floor(u.z) === c.z);
    cells.sort((a, c) => (busy(a) - busy(c)) * 100 + dist(a.x, a.z, 32, 32) - dist(c.x, c.z, 32, 32));
    const c = cells[Math.floor(Math.random() * Math.min(3, cells.length))] || this.grid.nearestFree(b.x, b.z + b.size);
    const u = new Unit(type, b.faction, c.x + 0.5, c.z + 0.5);
    this.units.push(u);
    this.scene.add(u.mesh);
    if (u.isHero) {
      const hd = this.players[b.faction].heroData;
      if (hd) { u.xp = hd.xp; this.applyLevel(u, hd.level, true); }
      this.players[b.faction].heroData = { level: u.level, xp: u.xp, summoned: true };
      this.msg(b.faction, `${FACTIONS[b.faction].names.hero} ${FACTIONS[b.faction].names.hero.startsWith('la ') ? 'è scesa' : 'è sceso'} in campo!`);
    }
    if (b.rally) this.orderMove([u], b.rally.x, b.rally.z);
    return u;
  }
  // costo e tempo di un elemento in coda (unità, eroe, era)
  queueInfo(f, type) {
    const p = this.players[f];
    if (type === 'era') { const e = ERAS[p.era + 1]; return e ? { cost: e.cost, time: e.time } : null; }
    if (type === 'hero' && p.heroData) return { cost: HERO_REVIVE.cost, time: HERO_REVIVE.time };
    const d = unitDef(type, f);
    return { cost: d.cost, time: d.time };
  }
  // perché non si può mettere in coda? (null = si può)
  trainBlock(b, type) {
    const p = this.players[b.faction];
    if (!b.built) return 'Edificio non finito';
    if (type === 'era') {
      if (b.type !== 'tc') return 'Solo dal centro';
      if (!ERAS[p.era + 1]) return 'Era massima raggiunta';
      if (this.buildings.some(x => x.alive && x.faction === b.faction && x.queue.some(q => q.type === 'era'))) return 'Avanzamento già in corso';
      return null;
    }
    if (!BUILDINGS[b.type].trains.includes(type)) return 'Non addestrabile qui';
    const d = unitDef(type, b.faction);
    if (p.era < d.era) return `Serve la ${ERAS[d.era].name}`;
    if (type === 'hero') {
      if (this.units.some(u => u.alive && u.faction === b.faction && u.isHero)) return 'L\'eroe è già in campo';
      if (this.buildings.some(x => x.alive && x.faction === b.faction && x.queue.some(q => q.type === 'hero'))) return 'Eroe già in arrivo';
    }
    return null;
  }
  train(b, type, quiet = false) {
    const why = this.trainBlock(b, type);
    if (why) { if (!quiet) this.msg(b.faction, why); return false; }
    if (b.queue.length >= QUEUE_MAX) { if (!quiet) this.msg(b.faction, 'Coda piena'); return false; }
    const { cost } = this.queueInfo(b.faction, type);
    if (!this.canAfford(b.faction, cost)) { if (!quiet) this.msg(b.faction, 'Risorse insufficienti'); return false; }
    this.pay(b.faction, cost);
    if (type !== 'era' && type !== 'hero') b.lastType = type;
    b.queue.push({ type, t: 0, cost, time: this.queueInfo(b.faction, type).time });
    return true;
  }
  // più unità in un colpo (V.0.7.1): restituisce quante ne sono entrate in coda
  trainMany(b, type, n) {
    let k = 0;
    while (k < n && this.train(b, type, k > 0)) k++;
    return k;
  }
  cancelTrain(b, i = b.queue.length - 1) {
    const [q] = b.queue.splice(i, 1);
    if (q) this.refund(b.faction, q.cost);
  }
  // risorse che mancano per un costo (vuoto = si può pagare)
  missing(f, cost) {
    const r = this.players[f].res, out = {};
    for (const [k, v] of Object.entries(cost)) if (r[k] < v) out[k] = Math.ceil(v - r[k]);
    return out;
  }

  // ---- ere ---------------------------------------------------------------
  advanceEra(f) {
    const p = this.players[f];
    p.era++;
    // il Centro Città diventa più forte a ogni era
    for (const b of this.buildings) if (b.alive && b.faction === f && b.type === 'tc') { b.maxHp += 150; b.hp += 150; }
    for (const u of this.units) if (u.alive && u.faction === f && u.isHero) this.checkLevel(u);
    this.emit('era', f, p.era);
    if (f !== this.player) this.msg(this.player, `Il nemico è entrato nella ${ERAS[p.era].name}`);
  }

  // ---- eroi --------------------------------------------------------------
  applyLevel(h, level, silent = false) {
    const st = HEROES[h.faction];
    const gained = level - h.level;
    h.level = level;
    h.maxHp = st.hp + (level - 1) * HERO_PER_LEVEL.hp;
    h.attack = st.attack + (level - 1) * HERO_PER_LEVEL.attack;
    if (h.attackBase) { h.attackBase = h.attack; h.attack = Math.round(h.attack * 1.5); } // porta la Corona
    h.hp = Math.min(h.maxHp, h.hp + Math.max(0, gained) * HERO_PER_LEVEL.hp);
    if (silent) h.hp = h.maxHp;
    h.levelSprite.userData.draw(level);
    const hd = this.players[h.faction].heroData;
    if (hd) { hd.level = level; hd.xp = h.xp; }
    if (!silent && gained > 0) this.emit('level', h);
  }
  maxLevel(f) { return Math.max(1, ERAS[this.players[f].era].heroCap); }
  checkLevel(h) {
    let lv = h.level;
    const cap = this.maxLevel(h.faction);
    while (lv < cap && lv < XP_TABLE.length - 1 && h.xp >= XP_TABLE[lv + 1]) lv++;
    if (lv !== h.level) this.applyLevel(h, lv);
  }
  giveXp(victim) {
    const val = XP_VALUE[victim.type] || 10;
    for (const h of this.units) {
      if (!h.alive || !h.isHero || h.faction === victim.faction || !this.players[h.faction]) continue;
      if (dist(h.x, h.z, victim.x, victim.z) > XP_RANGE) continue;
      h.xp += val;
      const hd = this.players[h.faction].heroData; if (hd) hd.xp = h.xp;
      this.checkLevel(h);
    }
  }
  abilityReady(h, i) {
    const a = HEROES[h.faction].abilities[i];
    if (h.level < a.level) return `Sblocco al livello ${a.level}`;
    if (h.abilityCd[i] > 0) return `Pronta tra ${Math.ceil(h.abilityCd[i])} s`;
    return null;
  }
  enemiesNear(x, z, f, r) { return this.units.filter(u => u.alive && u.faction !== f && dist(u.x, u.z, x, z) <= r); }
  alliesNear(x, z, f, r) { return this.units.filter(u => u.alive && u.faction === f && dist(u.x, u.z, x, z) <= r); }
  cast(h, i) {
    if (!h.alive || this.abilityReady(h, i)) return false;
    const a = HEROES[h.faction].abilities[i];
    const lv = h.level;
    switch (a.id) {
      case 'cry':
        this.alliesNear(h.x, h.z, h.faction, 6).forEach(u => { u.buffUntil = this.time + 10; });
        this.emit('ability', h, a, 6, 0xe0b43a); break;
      case 'slam': {
        const foes = this.enemiesNear(h.x, h.z, h.faction, 2.4);
        if (!foes.length) { this.msg(h.faction, 'Nessun nemico vicino'); return false; }
        foes.forEach(e => this.damage(e, 35 + lv * 5, h));
        this.emit('ability', h, a, 2.4, 0xff9a3c); break;
      }
      case 'king':
        this.alliesNear(h.x, h.z, h.faction, 8).forEach(u => { u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.6); u.buffUntil = this.time + 10; });
        this.emit('ability', h, a, 8, 0x7dff7d); break;
      case 'bolt': {
        const foes = this.enemiesNear(h.x, h.z, h.faction, 6).sort((p, q) => dist(p.x, p.z, h.x, h.z) - dist(q.x, q.z, h.x, h.z));
        if (!foes.length) { this.msg(h.faction, 'Nessun nemico a portata'); return false; }
        this.damage(foes[0], 40 + lv * 6, h);
        this.emit('ability', h, a, 0.8, 0x9fe8ff, foes[0]); break;
      }
      case 'voice':
        this.enemiesNear(h.x, h.z, h.faction, 5).forEach(u => { u.slowUntil = this.time + 6; });
        this.emit('ability', h, a, 5, 0xb38cff); break;
      case 'storm':
        this.enemiesNear(h.x, h.z, h.faction, 4).forEach(e => this.damage(e, 50 + lv * 4, h));
        this.alliesNear(h.x, h.z, h.faction, 6).forEach(u => { u.buffUntil = this.time + 8; });
        this.emit('ability', h, a, 4, 0x6b8cff); break;
      // Elfi: la Signora del Bosco
      case 'star':
        this.alliesNear(h.x, h.z, h.faction, 6).forEach(u => { u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.4); });
        this.emit('ability', h, a, 6, 0xfff4b0); break;
      case 'arrows': {
        const foes = this.enemiesNear(h.x, h.z, h.faction, 7).sort((p, q) => dist(p.x, p.z, h.x, h.z) - dist(q.x, q.z, h.x, h.z));
        if (!foes.length) { this.msg(h.faction, 'Nessun nemico a portata'); return false; }
        const c = foes[0];
        this.enemiesNear(c.x, c.z, h.faction, 2.5).forEach(e => this.damage(e, 30 + lv * 5, h));
        this.emit('ability', h, a, 2.5, 0x9be38a, c); break;
      }
      case 'forest':
        this.alliesNear(h.x, h.z, h.faction, 7).forEach(u => { u.buffUntil = this.time + 10; });
        this.enemiesNear(h.x, h.z, h.faction, 7).forEach(u => { u.slowUntil = this.time + 8; });
        this.emit('ability', h, a, 7, 0x2e8b57); break;
      // Nani: il Re sotto la Montagna
      case 'quake': {
        const foes = this.enemiesNear(h.x, h.z, h.faction, 2.8);
        if (!foes.length) { this.msg(h.faction, 'Nessun nemico vicino'); return false; }
        foes.forEach(e => { this.damage(e, 40 + lv * 5, h); e.slowUntil = this.time + 3; });
        this.emit('ability', h, a, 2.8, 0xc8732a); break;
      }
      case 'shield':
        this.alliesNear(h.x, h.z, h.faction, 6).forEach(u => { u.armorUntil = this.time + 10; });
        this.emit('ability', h, a, 6, 0xb8c4d0); break;
      case 'forge':
        this.alliesNear(h.x, h.z, h.faction, 8).forEach(u => { u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.3); u.buffUntil = this.time + 12; });
        this.emit('ability', h, a, 8, 0xff8a2a); break;
    }
    h.abilityCd[i] = a.cd;
    h.swing = 0.4;
    return true;
  }

  // ---- ordini ------------------------------------------------------------
  setPath(u, goal) {
    if (u.flying) { // le aquile volano dritte
      const gx = goal.x0 !== undefined ? (goal.x0 + goal.x1 + 1) / 2 : goal.x + 0.5, gz = goal.z0 !== undefined ? (goal.z0 + goal.z1 + 1) / 2 : goal.z + 0.5;
      u.path = [{ x: gx, z: gz }]; u.repath = 0.5; return;
    }
    u.path = findPath(this.grid, u.x, u.z, goal) || [];
    u.repath = 0.6 + Math.random() * 0.3;
  }
  orderMove(units, x, z) {
    // formazione: le unità si dispongono a spirale intorno al punto
    const n = units.length;
    units.forEach((u, i) => {
      const ang = i * 2.4, rad = n > 1 ? 0.55 * Math.sqrt(i) : 0;
      const c = this.grid.nearestFree(x + Math.cos(ang) * rad, z + Math.sin(ang) * rad);
      if (!c) return;
      u.state = 'move'; u.target = null; u.dest = { x: c.x + 0.5, z: c.z + 0.5 };
      this.setPath(u, c);
    });
  }
  orderAttackMove(units, x, z) {
    this.orderMove(units, x, z);
    units.forEach(u => { u.state = 'attackMove'; u.amDest = { x, z }; });
  }
  orderAttack(units, target) {
    units.forEach(u => { u.state = 'attack'; u.target = target; u.amDest = null; u.path = []; u.repath = 0; });
  }
  orderGather(units, node) {
    units.filter(u => u.type === 'villager').forEach(u => {
      if (u.carryRes && u.carryRes !== node.res) { u.carry = 0; }
      u.state = 'gather'; u.target = node; u.gatherType = node.type; u.phase = 'go'; u.path = []; u.repath = 0;
    });
  }
  orderBuild(units, b) {
    units.filter(u => u.type === 'villager').forEach(u => { u.state = 'build'; u.target = b; u.path = []; u.repath = 0; });
  }
  // colonizzare una regione confinante: un contadino ci va e la reclama (paga cibo)
  colonizeBlock(f, r) {
    if (!r) return 'Nessuna regione';
    if (r.owner === f) return 'È già tua';
    if (r.owner) return 'Appartiene al nemico';
    if (!this.territory.canColonize(f, r)) return 'Si possono colonizzare solo regioni confinanti con le tue';
    if (r.claiming === f) return 'Un contadino ci sta già andando';
    return null;
  }
  orderColonize(units, r) {
    const vill = units.filter(u => u.type === 'villager');
    if (!vill.length) return false;
    const f = vill[0].faction;
    const why = this.colonizeBlock(f, r);
    if (why) { this.msg(f, why); return false; }
    const cost = this.territory.colonizeCost(f);
    if (!this.canAfford(f, cost)) { this.msg(f, 'Risorse insufficienti'); return false; }
    this.pay(f, cost);
    const u = vill.sort((a, b) => Math.hypot(a.x - r.x, a.z - r.z) - Math.hypot(b.x - r.x, b.z - r.z))[0];
    u.state = 'colonize'; u.target = r; u.colT = 0; u.colCost = cost; u.path = []; u.repath = 0;
    r.claiming = f;
    return true;
  }

  // ordine "intelligente" dato da clic destro / tap
  smartOrder(units, target, x, z) {
    if (!units.length) return;
    const f = units[0].faction;
    if (target && target.kind === 'site') {
      const vill = units.filter(u => u.type === 'villager');
      if (target.type === 'deep_mine' && vill.length) { this.orderGather(vill, target); const r = units.filter(u => u.type !== 'villager'); if (r.length) this.orderMove(r, x, z); return; }
      return this.orderMove(units, target.x, target.z);
    }
    if (target && target.kind !== 'node' && target.faction !== f) return this.orderAttack(units, target);
    if (target && target.kind === 'node') {
      const vill = units.filter(u => u.type === 'villager');
      if (vill.length) this.orderGather(vill, target);
      const rest = units.filter(u => u.type !== 'villager');
      if (rest.length) this.orderMove(rest, x, z);
      return;
    }
    if (target && target.kind === 'building' && target.faction === f) {
      const vill = units.filter(u => u.type === 'villager');
      if (target.built && target.type === 'farm' && vill.length) { this.orderGather(vill, target); const r = units.filter(u => u.type !== 'villager'); if (r.length) this.orderMove(r, x, z); return; }
      if (!target.built && vill.length) this.orderBuild(vill, target);
      else if (target.built && BUILDINGS[target.type].dropoff && vill.length) {
        vill.forEach(u => { if (u.carry > 0) { u.state = 'gather'; u.phase = 'drop'; u.target = null; u.path = []; u.repath = 0; } else this.orderMove([u], x, z); });
      }
      const rest = units.filter(u => u.type !== 'villager' || target.built && !BUILDINGS[target.type].dropoff);
      if (rest.length) this.orderMove(rest, x, z);
      return;
    }
    this.orderMove(units, x, z);
  }

  // ---- ricerche ----------------------------------------------------------
  nearestNode(type, x, z, maxD = 20, faction = null) {
    let best = null, bd = maxD;
    if (type === 'deep_mine') { const m = siteOf(this, 'deep_mine'); return m && dist(x, z, m.x, m.z) < maxD + 10 ? m : null; }
    if (type === 'farm') { // le fattorie sono edifici della propria fazione, cibo infinito
      for (const b of this.buildings) {
        if (!b.alive || !b.built || b.type !== 'farm' || b.faction !== faction) continue;
        const busy = this.units.filter(u => u.alive && u.state === 'gather' && u.target === b).length;
        const d = dist(x, z, b.x, b.z) + busy * 6;
        if (d < bd) { bd = d; best = b; }
      }
      return best;
    }
    for (const n of this.nodes) {
      if (!n.alive || n.type !== type) continue;
      const d = dist(x, z, n.x + 0.5, n.z + 0.5);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
  nearestDropoff(f, x, z) {
    let best = null, bd = Infinity;
    for (const b of this.buildings) {
      if (!b.alive || !b.built || b.faction !== f || !BUILDINGS[b.type].dropoff) continue;
      const d = dist(x, z, b.x, b.z);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  nearestEnemy(u, range) {
    let best = null, bd = range;
    for (const e of this.units) {
      if (!e.alive || e.faction === u.faction) continue;
      const d = dist(u.x, u.z, e.x, e.z);
      if (d < bd) { bd = d; best = e; }
    }
    if (best) return best;
    for (const b of this.buildings) {
      if (!b.alive || b.faction === u.faction) continue;
      const d = reach(u, b);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // ---- danni -------------------------------------------------------------
  damage(target, amount, attacker) {
    if (!target.alive) return;
    if (target.armorUntil > this.time) amount *= 0.5;                       // Muro di Scudi
    if (target.kind === 'building' && attacker && attacker.siege > 1) amount *= attacker.siege; // Arborei contro le mura
    target.hp -= amount;
    this.emit('hit', target, attacker);   // per i suoni (V.0.11.0)
    if (target.kind === 'unit') target.hitT = 0.15;
    if (target.kind === 'unit' && attacker && target.alive) {
      // reazione: i militari inattivi rispondono, i contadini scappano verso casa
      if (target.isMilitary && (target.state === 'idle' || target.state === 'move' && target.faction !== this.player)) this.orderAttack([target], attacker);
    }
    if (target.faction === this.player && attacker && this.time - (this._lastAlert || -99) > 8) {
      this._lastAlert = this.time; this.msg(this.player, 'Siamo sotto attacco!');
    }
    if (target.hp <= 0) this.kill(target);
  }
  kill(e) {
    e.alive = false;
    this.scene.remove(e.mesh);
    this.giveXp(e);
    onKilled(this, e);
    if (e.isHero && this.players[e.faction]) {
      this.players[e.faction].heroData = { level: e.level, xp: e.xp, summoned: true };
      this.msg(e.faction, `${FACTIONS[e.faction].names.hero} ${e.faction === 'elves' ? 'è caduta' : 'è caduto'}! Puoi rianimare l'eroe dal centro.`);
      if (e.faction !== this.player) this.msg(this.player, `${FACTIONS[e.faction].names.hero} ${e.faction === 'elves' ? 'è caduta' : 'è caduto'}!`);
    }
    if (e.kind === 'building') {
      this.grid.release(e.cx, e.cz, e.size, e.size);
      if (e.type === 'tc') {
        const others = this.buildings.some(b => b.alive && b.faction === e.faction && b.type === 'tc');
        if (!others) {
          // nelle missioni della campagna si vince con gli obiettivi: distruggere la base nemica non basta (V.0.9.0)
          if (e.faction !== this.player && this.mission && !this.mission.def.conquest) this.emit('alarm', 'La base nemica è caduta!', 'Ora completa gli obiettivi della missione');
          else this.finish(e.faction === this.player ? 'lose' : 'win');
        }
      }
    }
    this.emit('died', e);
  }
  finish(result, reason = null) {
    if (this.over) return;
    this.over = result;
    this.overReason = reason;
    this.emit('over', result, reason);
  }

  // ---- ciclo -------------------------------------------------------------
  gatherMul(f, res, x, z) {
    let m = this.territory.gatherMul(f, res, x, z);
    if (res === 'food') m *= this.seasons.current.food;
    m *= FACTION_MODS[f]?.gather?.[res] || 1;
    if (this.players[f].starving) m *= 0.7;
    return m;
  }

  update(dt) {
    if (this.over) return;
    this.time += dt;
    this.mission?.update(dt);

    // stagioni e consumo di cibo d'inverno
    const ns = this.seasons.update(dt);
    if (ns) { this.emit('season', ns); for (const f of [this.player, this.enemy]) this.players[f].starving = false; }
    if (this.seasons.current.upkeep) {
      this.upkeepT += dt;
      if (this.upkeepT >= UPKEEP_EVERY) {
        this.upkeepT -= UPKEEP_EVERY;
        for (const f of [this.player, this.enemy]) {
          const p = this.players[f];
          p.res.food = Math.max(0, p.res.food - this.pop(f));
          const was = p.starving; p.starving = p.res.food <= 0;
          if (p.starving && !was) this.msg(f, 'Il popolo ha fame: raccolta più lenta finché non c\'è cibo');
        }
      }
    } else this.upkeepT = 0;

    // code di addestramento
    for (const b of this.buildings) {
      if (b.repeat && b.alive && b.built && !b.queue.length && (this._repT = (this._repT || 0) + dt) > 1) this.train(b, b.repeat, true);
      if (!b.alive || !b.built || !b.queue.length) continue;
      const q = b.queue[0];
      if (q.type !== 'era') {
        const cap = this.popCap(b.faction), pop = this.pop(b.faction);
        if (pop >= cap) { if (!b._capWarn) { this.msg(b.faction, 'Popolazione al massimo: costruisci case'); b._capWarn = true; } continue; }
      }
      b._capWarn = false;
      q.t += dt;
      if (q.t >= q.time) {
        b.queue.shift();
        if (q.type === 'era') this.advanceEra(b.faction);
        else this.emit('trained', this.spawnNear(b, q.type));
        // addestramento continuo: appena finita un'unità ne riparte un'altra uguale, se ci sono risorse
        if (b.repeat && !b.queue.length) this.train(b, b.repeat, true);
      }
    }

    // il Centro Città scocca frecce sui nemici vicini (come in AoE)
    for (const b of this.buildings) {
      const st = BUILDINGS[b.type];
      if (!b.alive || !b.built || !st.arrows) continue;
      b.cd = (b.cd || 0) - dt;
      if (b.cd > 0) continue;
      let t = null, bd = st.arrows.range;
      for (const u of this.units) {
        if (!u.alive || u.faction === b.faction) continue;
        const d = Math.hypot(u.x - b.x, u.z - b.z) - b.size / 2;
        if (d < bd) { bd = d; t = u; }
      }
      if (t) { b.cd = st.arrows.cooldown; this.shoot(b, t, st.arrows.damage + (this.players[b.faction].era - 1) * 2); }
    }
    this.updateArrows(dt);

    for (const u of this.units) if (u.alive) this.updateUnit(u, dt);
    updateWild(this, dt);
    this.separate(dt);

    // pulizia
    if (this.units.some(u => !u.alive)) this.units = this.units.filter(u => u.alive);
    if (this.buildings.some(b => !b.alive)) this.buildings = this.buildings.filter(b => b.alive);
  }

  shoot(from, target, damage) {
    const m = new THREE.Mesh(ARROW_GEO, ARROW_MAT);
    m.renderOrder = 3;
    const y0 = from.kind === 'unit' ? 1.0 : 2.6;
    m.position.set(from.x, y0, from.z);
    this.scene.add(m);
    this.arrows.push({ m, from, target, damage, t: 0, sx: from.x, sz: from.z, y0 });
    this.emit('shoot', from);
  }
  updateArrows(dt) {
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.t += dt * (a.y0 > 2 ? 2.2 : 2.6);
      const tx = a.target.x, tz = a.target.z;
      const k = Math.min(1, a.t);
      const x = a.sx + (tx - a.sx) * k, z = a.sz + (tz - a.sz) * k, y = a.y0 * (1 - k) + 0.6 * k + Math.sin(k * Math.PI) * (a.y0 > 2 ? 1.2 : 0.8);
      a.m.lookAt(x, y, z);
      a.m.position.set(x, y, z);
      if (k >= 1) {
        this.scene.remove(a.m);
        this.arrows.splice(i, 1);
        if (a.target.alive) this.damage(a.target, a.damage, a.from.alive ? a.from : null);
      }
    }
  }

  followPath(u, dt) {
    if (!u.path.length) return true;
    const wp = u.path[0];
    const dx = wp.x - u.x, dz = wp.z - u.z, d = Math.hypot(dx, dz);
    const step = u.speed * (u.slowUntil > this.time ? 0.5 : 1) * this.seasons.current.speed * dt;
    u.moving = true;
    const by = u.flying ? null : this.inTheWay(u, dx / d, dz / d, d);
    if (by && d < 0.75) {
      // il punto da raggiungere è già occupato: se è una tappa si salta, se è l'arrivo ci si ferma accanto
      const taken = Math.hypot(by.o.x - wp.x, by.o.z - wp.z) < by.r;
      if (taken && u.path.length > 1) { u.path.shift(); return false; }
      if (taken && (u.state === 'move' || u.state === 'attackMove')) { u.path = []; return true; }
    }
    if (d <= step) { u.x = wp.x; u.z = wp.z; u.path.shift(); u.face = Math.atan2(dx, dz); return !u.path.length; }
    let vx = dx / d, vz = dz / d;
    if (by) {
      // gira attorno a chi è fermo; se da quel lato c'è un ostacolo prova dall'altro
      const c = Math.cos(by.ang), s = Math.sin(by.ang);
      for (const side of [by.side, -by.side]) {
        const nx = vx * c - vz * s * side, nz = vz * c + vx * s * side;
        if (!this.grid.isFree(Math.floor(u.x + nx * 0.3), Math.floor(u.z + nz * 0.3))) continue;
        u.avoid = side; u.avoidT = this.time + 0.5;
        vx = nx; vz = nz; break;
      }
    }
    let x = u.x + vx * step, z = u.z + vz * step;
    // dopo una deviazione la linea verso la tappa può sfiorare un ostacolo: ci si scivola accanto
    if (!u.flying && !this.grid.isFree(Math.floor(x), Math.floor(z)) && this.grid.isFree(Math.floor(u.x), Math.floor(u.z))) {
      if (Math.abs(vx) > 0.05 && this.grid.isFree(Math.floor(u.x + Math.sign(vx) * step), Math.floor(u.z))) { x = u.x + Math.sign(vx) * step; z = u.z; }
      else if (Math.abs(vz) > 0.05 && this.grid.isFree(Math.floor(u.x), Math.floor(u.z + Math.sign(vz) * step))) { x = u.x; z = u.z + Math.sign(vz) * step; }
    }
    u.face = Math.atan2(x - u.x, z - u.z);
    u.x = x; u.z = z;
    return false;
  }
  // l'unità ferma più vicina sulla strada di u (che va verso vx,vz), con lato e angolo per aggirarla
  inTheWay(u, vx, vz, far) {
    let best = null, bf = Math.min(1.1, far + 0.45);
    for (const o of this.units) {
      if (o === u || !o.alive || o.flying || !o.stillT || o === u.target) continue;
      const dx = o.x - u.x, dz = o.z - u.z;
      if (Math.abs(dx) > 1.6 || Math.abs(dz) > 1.6) continue;
      const f = dx * vx + dz * vz, l = dz * vx - dx * vz, r = 0.16 + Math.max(0.3, o.radius);
      if (f <= 0.02 || f - (r - 0.46) >= bf || Math.abs(l) >= r) continue;
      bf = f - (r - 0.46);
      const side = u.avoidT > this.time ? u.avoid : Math.abs(l) > 0.06 ? -Math.sign(l) : u.id % 2 ? 1 : -1;
      // quanto spostarsi di lato, passando dal lato scelto
      const off = r + l * side;
      best = { o, r, side, ang: Math.min(1.25, Math.atan2(off, Math.max(0.12, f - 0.1))) };
    }
    return best;
  }
  approach(u, target, dt) {
    u.repath -= dt;
    if (u.repath <= 0 || !u.path.length) {
      const r = rectOf(target);
      if (r) this.setPath(u, r);
      else { const c = this.grid.nearestFree(target.x, target.z); if (c) this.setPath(u, c); }
      if (!u.path.length && !r) { // stesso punto: muovi diretto
        const dx = target.x - u.x, dz = target.z - u.z, d = Math.hypot(dx, dz) || 1;
        u.x += dx / d * u.speed * dt; u.z += dz / d * u.speed * dt; u.moving = true;
      }
    }
    this.followPath(u, dt);
  }

  updateUnit(u, dt) {
    u.cd -= dt; u.moving = false;
    if (u.regen && u.faction !== 'neutral' && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + u.regen * dt);
    if (u.isHero) {
      for (let i = 0; i < u.abilityCd.length; i++) if (u.abilityCd[i] > 0) u.abilityCd[i] -= dt;
      if (u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + dt * 1.5); // l'eroe si rigenera lentamente
    }
    switch (u.state) {
      case 'idle':
        if (u.isMilitary && u.faction !== 'neutral') {   // le creature selvagge decidono da sole (creatures.js)
          const e = this.nearestEnemy(u, AGGRO_RANGE);
          if (e) this.orderAttack([u], e);
        }
        break;
      case 'move':
        if (this.followPath(u, dt)) u.state = 'idle';
        break;
      case 'attackMove': {
        const e = this.nearestEnemy(u, AGGRO_RANGE);
        if (e) { const am = u.amDest; this.orderAttack([u], e); u.amDest = am; break; }
        if (this.followPath(u, dt)) u.state = 'idle';
        break;
      }
      case 'attack': {
        const t = u.target;
        if (!t || !t.alive) {
          const e = u.isMilitary ? this.nearestEnemy(u, AGGRO_RANGE) : null;
          if (e) { u.target = e; break; }
          if (u.amDest) { const am = u.amDest; this.orderAttackMove([u], am.x, am.z); }
          else u.state = 'idle';
          break;
        }
        if (reach(u, t) <= u.range + 0.25) {
          u.path = [];
          u.face = Math.atan2(t.x - u.x, t.z - u.z);
          if (u.cd <= 0) {
            u.cd = u.cooldown; u.swing = 0.25;
            const atk = u.attack * (u.buffUntil > this.time ? 1.5 : 1);
            if (u.ranged && !u.creature) this.shoot(u, t, atk); else this.damage(t, atk, u);
            if (u.splash) for (const o of this.units) if (o !== t && o.alive && o.faction !== u.faction && dist(o.x, o.z, t.x, t.z) < u.splash) this.damage(o, atk * 0.5, u);
          }
        } else this.approach(u, t, dt);
        break;
      }
      case 'gather': this.updateGather(u, dt); break;
      case 'colonize': {
        const r = u.target;
        if (!r || r.owner) {
          if (r && r.owner !== u.faction && u.colCost) this.refund(u.faction, u.colCost);
          if (r && r.claiming === u.faction) r.claiming = null;
          u.state = 'idle'; u.target = null; break;
        }
        if (this.territory.regionAt(u.x, u.z) === r) {
          u.path = []; u.colT += dt; u.swing = u.swing > 0 ? u.swing : 0.3;
          if (u.colT >= 5) {
            r.claiming = null;
            this.territory.claim(r, u.faction);
            const b = BONUS[r.bonus];
            this.emit('territory', r, u.faction);
            this.msg(u.faction, `Nuovo territorio: ${r.name} · ${b.label} (${b.desc})`);
            if (u.faction !== this.player) this.msg(this.player, `Il nemico ha colonizzato ${r.name}`);
            u.state = 'idle'; u.target = null; u.colCost = null;
            if (u.gatherType) { const n = this.nearestNode(u.gatherType, u.x, u.z, 20, u.faction); if (n) this.orderGather([u], n); }
          }
        } else this.approach(u, r, dt);
        break;
      }
      case 'build': {
        const b = u.target;
        if (!b || !b.alive || b.built) {
          u.state = 'idle';
          // dopo una casa/caserma il contadino torna a raccogliere se aveva un lavoro
          if (b && b.alive && b.type === 'farm') { this.orderGather([u], b); break; }
          if (u.gatherType) { const n = this.nearestNode(u.gatherType, u.x, u.z, 20, u.faction); if (n) this.orderGather([u], n); }
          break;
        }
        if (reach(u, b) <= 0.8) {
          u.path = [];
          u.face = Math.atan2(b.x - u.x, b.z - u.z);
          u.swing = u.swing > 0 ? u.swing : 0.3;
          const st = BUILDINGS[b.type];
          b.progress = Math.min(1, b.progress + dt / st.time);
          b.hp = Math.max(b.hp, Math.floor(b.maxHp * b.progress));
          if (b.progress >= 1) { b.built = true; b.hp = b.maxHp; this.emit('built', b); this.msg(b.faction, `${FACTIONS[b.faction].names[b.type]} completata`); }
          b.updateConstructionLook();
        } else this.approach(u, b, dt);
        break;
      }
    }
    if (u.swing > 0) u.swing -= dt;
    u.mesh.position.set(u.x, 0, u.z);
    u.pose(dt);
  }

  updateGather(u, dt) {
    const p = this.players[u.faction];
    if (u.phase === 'drop' || u.carry >= CARRY_MAX) {
      u.phase = 'drop';
      const d = this.nearestDropoff(u.faction, u.x, u.z);
      if (!d) { u.state = 'idle'; return; }
      if (reach(u, d) <= 0.8) {
        if (u.carry > 0 && u.carryRes) p.res[u.carryRes] += Math.floor(u.carry);
        u.carry = 0; u.path = []; u.phase = 'go';
        if (!u.target || !u.target.alive) u.target = this.nearestNode(u.gatherType, u.x, u.z, 20, u.faction);
        if (!u.target) u.state = 'idle';
      } else this.approach(u, d, dt);
      return;
    }
    let n = u.target;
    if (!n || !n.alive) {
      n = u.target = this.nearestNode(u.gatherType, u.x, u.z, 14, u.faction);
      u.path = []; u.repath = 0;
      if (!n) { if (u.carry > 0) u.phase = 'drop'; else u.state = 'idle'; return; }
    }
    if (reach(u, n) <= 0.8) {
      u.path = [];
      const isFarm = n.kind !== 'node';   // fattoria o Miniera Profonda: non si esauriscono
      u.face = isFarm ? Math.atan2(n.x - u.x, n.z - u.z) : Math.atan2(n.x + 0.5 - u.x, n.z + 0.5 - u.z);
      if (u.swing <= 0) u.swing = 0.35;
      if (isFarm) {
        const res = n.res || 'food';
        const amt = GATHER_RATE * (n.kind === 'site' ? 1.3 : 0.8) * dt * this.gatherMul(u.faction, res, n.cx, n.cz);
        u.carry += amt; u.carryRes = res;
        if (n.kind === 'site') { n.mined += amt; n.minedBy = n.minedBy || {}; n.minedBy[u.faction] = (n.minedBy[u.faction] || 0) + amt; }
        return;
      }
      const take = Math.min(GATHER_RATE * dt, n.amount);
      n.amount -= take;
      u.carry += take * this.gatherMul(u.faction, n.res, n.x, n.z); u.carryRes = n.res;
      if (n.amount <= 0) {
        n.alive = false;
        this.grid.release(n.x, n.z, 1, 1);
        hideNode(n);
      }
    } else this.approach(u, n, dt);
  }

  // le unità non si sovrappongono
  // le unità che camminano aggirano quelle ferme (followPath): qui si separano solo quelle ferme e
  // sovrapposte, e si sposta chi è arrivato per ultimo, non chi era già lì
  separate(dt) {
    const us = this.units, free = (x, z) => this.grid.isFree(Math.floor(x), Math.floor(z));
    for (const u of us) u.stillT = u.moving ? 0 : (u.stillT || 0) + dt;
    for (let i = 0; i < us.length; i++) {
      const a = us[i]; if (!a.alive || a.moving) continue;
      for (let j = i + 1; j < us.length; j++) {
        const b = us[j]; if (!b.alive || b.moving) continue;
        let dx = b.x - a.x, dz = b.z - a.z;
        if (Math.abs(dx) > 0.5 || Math.abs(dz) > 0.5) continue;
        let d = Math.hypot(dx, dz);
        if (d >= 0.45) continue;
        if (d < 0.01) { const k = (a.id * 2.4 + b.id) % 6.28; dx = Math.cos(k); dz = Math.sin(k); d = 1; }
        const push = Math.min(0.45 - Math.min(d, 0.44), 1.2 * dt), px = dx / d * push, pz = dz / d * push;
        const lastB = b.stillT <= a.stillT;
        const moveA = () => free(a.x - px, a.z - pz) && (a.x -= px, a.z -= pz, true);
        const moveB = () => free(b.x + px, b.z + pz) && (b.x += px, b.z += pz, true);
        if (lastB) moveB() || moveA(); else moveA() || moveB();
      }
    }
  }

  stats(f) {
    return {
      res: this.players[f].res,
      pop: this.pop(f),
      cap: this.popCap(f),
    };
  }
}

export { RES };
