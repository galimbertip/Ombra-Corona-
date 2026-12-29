// GPverse — Ombra & Corona — territori in stile Northgard (dalla V.0.5.0)
// La mappa è divisa in regioni. Si costruisce solo nelle proprie regioni; quelle confinanti si colonizzano
// pagando cibo. Ogni regione dà un bonus in base a cosa contiene.
import * as THREE from '../lib/three.module.js';
import { MAP_SIZE, FACTIONS } from './config.js';

const NAMES = [
  'Colle del Vento', 'Piana Grigia', 'Valle dei Salici', 'Guado del Corvo', 'Campi d\'Ambra', 'Bosco Alto',
  'Rupe dell\'Eco', 'Prati di Lunafonda', 'Sentiero dei Pellegrini', 'Conca delle Nebbie', 'Brughiera Rossa',
  'Poggio del Re', 'Fossa dei Lupi', 'Radura Lucente', 'Terre del Tramonto', 'Pietrascura', 'Selva Muta',
  'Colli Dorati', 'Valico dell\'Aquila', 'Piana dei Tumuli', 'Fonte Chiara', 'Gola del Tuono', 'Pascoli Alti',
  'Bassopiano Cenere', 'Rocca Vecchia', 'Querceto Antico', 'Lande Sorde', 'Riva dei Giunchi',
];

export const BONUS = {
  foresta: { label: 'Foresta', desc: '+20% legno', res: 'wood', mul: 1.2 },
  miniera: { label: 'Miniere', desc: '+20% oro e pietra', res: ['gold', 'stone'], mul: 1.2 },
  pascolo: { label: 'Pascolo', desc: '+20% cibo', res: 'food', mul: 1.2 },
  pianura: { label: 'Pianura', desc: '+3 popolazione', pop: 3 },
};

const PX = 10; // pixel per cella nella texture dei confini

export class Territory {
  constructor(scene, rng, nodes, bases) {
    const N = MAP_SIZE;
    // semi delle regioni: uno su ogni base, gli altri a distanza minima tra loro
    const seeds = Object.values(bases).map(b => ({ x: b.x + 1.5, z: b.z + 1.5 }));
    for (let t = 0; t < 4000 && seeds.length < 22; t++) {
      const p = { x: 3 + rng() * (N - 6), z: 3 + rng() * (N - 6) };
      if (seeds.every(s => Math.hypot(s.x - p.x, s.z - p.z) > 10)) seeds.push(p);
    }
    // ogni cella va alla regione del seme più vicino (con un po' di rumore per confini naturali)
    this.cellRegion = new Int16Array(N * N);
    const ph = rng() * 10;
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      let best = 0, bd = Infinity;
      const nz = Math.sin(x * 0.35 + ph) * Math.cos(z * 0.29 - ph) * 1.6;
      seeds.forEach((s, i) => { const d = Math.hypot(s.x - x - 0.5, s.z - z - 0.5) + nz * (i % 2 ? 1 : -1); if (d < bd) { bd = d; best = i; } });
      this.cellRegion[z * N + x] = best;
    }
    const names = [...NAMES].sort(() => rng() - 0.5);
    this.regions = seeds.map((s, i) => ({ id: i, kind: 'region', alive: true, x: s.x, z: s.z, name: names[i % names.length], owner: null, cells: 0, nodes: { tree: 0, gold: 0, stone: 0, bush: 0 }, adj: new Set() }));
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const r = this.regions[this.cellRegion[z * N + x]]; r.cells++;
      if (x + 1 < N) { const o = this.cellRegion[z * N + x + 1]; if (o !== r.id) { r.adj.add(o); this.regions[o].adj.add(r.id); } }
      if (z + 1 < N) { const o = this.cellRegion[(z + 1) * N + x]; if (o !== r.id) { r.adj.add(o); this.regions[o].adj.add(r.id); } }
    }
    for (const n of nodes) this.regions[this.regionIdAt(n.x, n.z)].nodes[n.type]++;
    for (const r of this.regions) {
      const k = r.nodes;
      r.bonus = k.tree >= 14 ? 'foresta' : k.gold + k.stone >= 4 ? 'miniera' : k.bush >= 5 ? 'pascolo' : 'pianura';
    }
    // le regioni delle basi sono già dei rispettivi popoli
    for (const [f, b] of Object.entries(bases)) this.regionAt(b.x + 1.5, b.z + 1.5).owner = f;

    // sovrapposizione grafica: colori dei proprietari e confini
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = N * PX;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(N, N).rotateX(-Math.PI / 2).translate(N / 2, 0.01, N / 2),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false })
    );
    this.mesh.renderOrder = 0;
    scene.add(this.mesh);
    this.highlight = null;
    this.redraw();
  }

  regionIdAt(x, z) {
    const N = MAP_SIZE;
    const cx = Math.max(0, Math.min(N - 1, Math.floor(x))), cz = Math.max(0, Math.min(N - 1, Math.floor(z)));
    return this.cellRegion[cz * N + cx];
  }
  regionAt(x, z) { return this.regions[this.regionIdAt(x, z)]; }
  owned(f) { return this.regions.filter(r => r.owner === f); }
  ownsCell(f, x, z) { return this.regionAt(x + 0.5, z + 0.5).owner === f; }
  ownsArea(f, x0, z0, w, h) {
    for (let z = z0; z < z0 + h; z++) for (let x = x0; x < x0 + w; x++) if (!this.ownsCell(f, x, z)) return false;
    return true;
  }
  canColonize(f, r) { return !r.owner && [...r.adj].some(i => this.regions[i].owner === f); }
  colonizeCost(f) { return { food: 60 + 40 * (this.owned(f).length - 1) }; }
  claim(r, f) { r.owner = f; this.redraw(); }
  // moltiplicatore di raccolta per una risorsa raccolta in (x,z)
  gatherMul(f, res, x, z) {
    const r = this.regionAt(x + 0.5, z + 0.5);
    if (r.owner !== f) return 1;
    const b = BONUS[r.bonus];
    return b.res && [].concat(b.res).includes(res) ? b.mul : 1;
  }
  popBonus(f) { return this.owned(f).filter(r => r.bonus === 'pianura').length * BONUS.pianura.pop; }
  setHighlight(r) { if (this.highlight !== r) { this.highlight = r; this.redraw(); } }

  // per ogni pixel: regione più vicina (A), seconda (B) e distanza in celle dal confine tra le due.
  // I pesi sono sfumati su 4x4 celle (curva B-spline): i confini vengono curvi invece che a gradini.
  smoothBorders() {
    const N = MAP_SIZE, S = N * PX, id = this.cellRegion;
    this.pxA = new Uint8Array(S * S); this.pxB = new Uint8Array(S * S); this.pxD = new Float32Array(S * S);
    const ws = [], base = [];
    for (let i = 0; i < S; i++) {
      const u = (i + 0.5) / PX - 0.5, f = Math.floor(u), t = u - f;
      base.push(f - 1);
      ws.push([(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6]);
    }
    const lim = (v) => v < 0 ? 0 : v >= N ? N - 1 : v;
    const w = new Float32Array(this.regions.length), seen = [];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      seen.length = 0;
      for (let j = 0; j < 4; j++) {
        const row = lim(base[y] + j) * N, wy = ws[y][j];
        for (let i = 0; i < 4; i++) {
          const r = id[row + lim(base[x] + i)];
          if (w[r] === 0) seen.push(r);
          w[r] += wy * ws[x][i] + 1e-9;
        }
      }
      let a = seen[0], b = -1;
      for (let k = 1; k < seen.length; k++) { const r = seen[k]; if (w[r] > w[a]) { b = a; a = r; } else if (b < 0 || w[r] > w[b]) b = r; }
      const p = y * S + x;
      this.pxA[p] = a; this.pxB[p] = b < 0 ? a : b;
      this.pxD[p] = b < 0 ? 9 : (w[a] - w[b]) / 1.33;
      for (const r of seen) w[r] = 0;
    }
  }

  redraw() {
    if (!this.pxA) this.smoothBorders();
    const S = MAP_SIZE * PX, g = this.canvas.getContext('2d');
    const img = this.img || (this.img = g.createImageData(S, S)), d = img.data;
    d.fill(0);
    const rgb = this.regions.map(r => { const c = r.owner ? FACTIONS[r.owner].color : 0; return [c >> 16, (c >> 8) & 255, c & 255]; });
    const own = this.regions.map(r => r.owner), hl = this.highlight ? this.highlight.id : -1;
    for (let p = 0, i = 0; p < S * S; p++, i += 4) {
      const a = this.pxA[p], b = this.pxB[p], D = this.pxD[p];
      let R = 0, G = 0, B = 0, A = 0;
      if (a === hl || (b === hl && D < 0.12)) {
        // regione indicata: oro
        R = 255; G = 226; B = 130; A = D < 0.17 ? 245 : 45 + 90 * Math.max(0, 1 - D / 0.9);
      } else if (own[a]) {
        // territorio di un popolo: velo leggero, bordo netto e alone verso l'interno
        [R, G, B] = rgb[a]; A = 20;
        if (own[a] !== own[b] && D < 9) {
          // la linea sfuma in due pixel: niente bordi seghettati quando ci si avvicina
          const line = Math.max(0, Math.min(1, (0.24 - D) / 0.16)), l = 0.14 * line;
          R += (255 - R) * l; G += (255 - G) * l; B += (255 - B) * l;
          A = Math.max(235 * line, 20 + 100 * Math.max(0, 1 - D / 0.9) ** 2);
        }
      } else if (own[b]) { A = 95 * Math.max(0, 1 - D / 0.22); }     // filo scuro fuori dal confine: stacca dal prato
      else if (D < 0.16) { R = 30; G = 25; B = 10; A = 70 * (1 - D / 0.16); }   // tra regioni libere: solo un segno leggero
      d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = A;
    }
    g.putImageData(img, 0, 0);
    this.tex.needsUpdate = true;
  }
}
