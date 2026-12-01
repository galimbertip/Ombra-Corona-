// GPverse — Ombra & Corona — audio (dalla V.0.11.0)
// Niente file audio: tutti i suoni e la musica sono sintetizzati nel browser con la Web Audio API.
//   sfx(nome, x, z)  → un effetto; se ha una posizione, il volume cala con la distanza dalla camera
//   music.start(f)   → musica d'atmosfera generativa, con una scala diversa per ogni popolo
//   music.tension()  → durante le battaglie entrano i tamburi
// Il volume (effetti / musica) e il muto restano salvati nel browser.

let ctx = null, master, sfxBus, musicBus, verb;
const KEY = 'ombra-corona-audio';
export const settings = { sfx: 0.7, music: 0.45, muted: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* niente salvataggio */ }
function save() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* niente */ } }

let listener = () => null;          // posizione della camera (x, z, raggio udibile)
export function setListener(fn) { listener = fn; }

// il browser permette l'audio solo dopo un gesto dell'utente: si sblocca al primo clic o tasto
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.connect(master);
    musicBus = ctx.createGain(); musicBus.connect(master);
    verb = makeReverb(2.8);
    const wet = ctx.createGain(); wet.gain.value = 0.35;
    verb.connect(wet); wet.connect(master);
    applyVolumes();
    if (music.pending) { const f = music.pending; music.pending = null; music.start(f); }
  }
  if (ctx.state === 'suspended') ctx.resume();
}
function applyVolumes() {
  if (!ctx) return;
  master.gain.value = settings.muted ? 0 : 1;
  sfxBus.gain.value = settings.sfx;
  musicBus.gain.value = settings.music * 0.6;
}
export function setVolume(kind, v) { settings[kind] = v; applyVolumes(); save(); }
export function toggleMute() { settings.muted = !settings.muted; applyVolumes(); save(); return settings.muted; }

function makeReverb(sec) {
  const len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  }
  const cv = ctx.createConvolver(); cv.buffer = buf; return cv;
}
let noiseBuf = null;
function noise() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s;
}

// ---- mattoncini ----------------------------------------------------------------------
// inviluppo: attacco rapido e decadimento esponenziale
function env(g, t, peak, att, dec) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + att);
  g.gain.exponentialRampToValueAtTime(0.0001, t + att + dec);
}
function tone(out, { type = 'sine', f = 440, f2 = null, t = 0, peak = 0.3, att = 0.005, dec = 0.3, detune = 0, send = 0 }) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + att + dec);
  env(g, t, peak, att, dec);
  o.connect(g); g.connect(out);
  if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(verb); }
  o.start(t); o.stop(t + att + dec + 0.05);
}
function hiss(out, { t = 0, peak = 0.3, att = 0.003, dec = 0.15, type = 'bandpass', f = 2000, f2 = null, q = 1, send = 0 }) {
  const n = noise(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
  fl.type = type; fl.frequency.setValueAtTime(f, t); fl.Q.value = q;
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + att + dec);
  env(g, t, peak, att, dec);
  n.connect(fl); fl.connect(g); g.connect(out);
  if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(verb); }
  n.start(t, Math.random() * 0.5); n.stop(t + att + dec + 0.05);
}
const rnd = (a, b) => a + Math.random() * (b - a);

// ---- effetti -------------------------------------------------------------------------
const SFX = {
  sword(o, t) {        // lama contro lama
    hiss(o, { t, peak: 0.35, dec: 0.08, f: rnd(2500, 4000), q: 2 });
    tone(o, { type: 'triangle', f: rnd(1700, 2300), t, peak: 0.12, dec: 0.25, send: 0.2 });
    tone(o, { type: 'triangle', f: rnd(2900, 3400), t, peak: 0.06, dec: 0.18 });
  },
  hit(o, t) {          // colpo sordo (mazze, artigli)
    tone(o, { f: rnd(110, 150), f2: 50, t, peak: 0.5, dec: 0.15 });
    hiss(o, { t, peak: 0.2, dec: 0.06, type: 'lowpass', f: 900 });
  },
  arrow(o, t) {        // sibilo della freccia
    hiss(o, { t, peak: 0.16, att: 0.02, dec: 0.18, f: 3500, f2: 1200, q: 3 });
  },
  thud(o, t) {         // colpo su un edificio
    tone(o, { f: 90, f2: 40, t, peak: 0.45, dec: 0.25 });
    hiss(o, { t, peak: 0.15, dec: 0.12, type: 'lowpass', f: 500 });
  },
  wood(o, t) {         // ascia sul tronco
    tone(o, { f: rnd(180, 230), f2: 90, t, peak: 0.3, dec: 0.09 });
    hiss(o, { t, peak: 0.18, dec: 0.05, f: 900, q: 1.5 });
  },
  stone(o, t) {        // piccone sulla roccia
    tone(o, { type: 'triangle', f: rnd(2200, 2800), t, peak: 0.08, dec: 0.12, send: 0.15 });
    hiss(o, { t, peak: 0.15, dec: 0.04, f: 4000, q: 2 });
  },
  food(o, t) {         // fruscio di cespugli e campi
    hiss(o, { t, peak: 0.08, att: 0.03, dec: 0.12, f: 1800, q: 0.7 });
  },
  death(o, t) {
    tone(o, { type: 'sawtooth', f: rnd(160, 200), f2: 60, t, peak: 0.12, att: 0.01, dec: 0.4 });
    hiss(o, { t, peak: 0.2, dec: 0.2, type: 'lowpass', f: 700 });
  },
  collapse(o, t) {     // crollo di un edificio
    hiss(o, { t, peak: 0.5, att: 0.02, dec: 1.4, type: 'lowpass', f: 1200, f2: 200, send: 0.3 });
    tone(o, { f: 70, f2: 30, t, peak: 0.5, dec: 0.8 });
  },
  roar(o, t) {         // drago, troll, Flagello
    const g = ctx.createGain(); g.connect(o);
    tone(g, { type: 'sawtooth', f: 85, f2: 55, t, peak: 0.25, att: 0.15, dec: 1.1, send: 0.3 });
    tone(g, { type: 'sawtooth', f: 87, f2: 52, t, peak: 0.2, att: 0.2, dec: 1.0 });
    hiss(o, { t, peak: 0.2, att: 0.1, dec: 0.9, type: 'lowpass', f: 600 });
  },
  howl(o, t) {         // ululato dei lupi
    tone(o, { f: 420, f2: 640, t, peak: 0.07, att: 0.4, dec: 1.2, send: 0.5 });
  },
  bell(o, t) {         // unità pronta
    for (const [m, p] of [[1, 0.12], [2.4, 0.05], [3.9, 0.03]]) tone(o, { f: 660 * m, t, peak: p, dec: 0.9, send: 0.3 });
  },
  built(o, t) {        // martellate e campanella
    for (let i = 0; i < 3; i++) SFX.wood(o, t + i * 0.13);
    tone(o, { f: 880, t: t + 0.42, peak: 0.1, dec: 0.8, send: 0.4 });
    tone(o, { f: 1320, t: t + 0.5, peak: 0.07, dec: 0.8, send: 0.4 });
  },
  horn(o, t) {         // allarme: corno di guerra
    for (const [dt, f, d] of [[0, 196, 0.45], [0.5, 196, 0.25], [0.8, 262, 0.9]]) {
      const g = ctx.createGain(), fl = ctx.createBiquadFilter();
      fl.type = 'lowpass'; fl.frequency.value = 900; g.connect(fl); fl.connect(o);
      tone(g, { type: 'sawtooth', f, t: t + dt, peak: 0.16, att: 0.06, dec: d, send: 0.4 });
      tone(g, { type: 'sawtooth', f: f * 1.005, t: t + dt, peak: 0.1, att: 0.08, dec: d });
    }
  },
  fanfare(o, t) {      // nuova era
    [262, 330, 392, 523].forEach((f, i) => {
      const g = ctx.createGain(), fl = ctx.createBiquadFilter();
      fl.type = 'lowpass'; fl.frequency.value = 1400; g.connect(fl); fl.connect(o);
      tone(g, { type: 'sawtooth', f, t: t + i * 0.16, peak: 0.13, att: 0.03, dec: i === 3 ? 1.2 : 0.3, send: 0.4 });
    });
  },
  level(o, t) {        // l'eroe sale di livello
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(o, { type: 'triangle', f, t: t + i * 0.07, peak: 0.09, dec: 0.5, send: 0.5 }));
  },
  magic(o, t) {        // abilità dell'eroe
    hiss(o, { t, peak: 0.25, att: 0.05, dec: 0.5, f: 600, f2: 4000, q: 4, send: 0.4 });
    [880, 1109, 1319].forEach((f, i) => tone(o, { f, t: t + 0.05 + i * 0.05, peak: 0.07, dec: 0.6, send: 0.6 }));
  },
  coins(o, t) {        // tesori, ingaggi
    for (let i = 0; i < 6; i++) tone(o, { type: 'triangle', f: rnd(2500, 4200), t: t + i * rnd(0.04, 0.08), peak: 0.07, dec: 0.15, send: 0.2 });
  },
  season(o, t) {
    [392, 494, 587].forEach((f, i) => tone(o, { f, t: t + i * 0.25, peak: 0.07, att: 0.1, dec: 1.4, send: 0.6 }));
  },
  win(o, t) {
    [[392, 0], [523, 0.25], [659, 0.5], [784, 0.75], [1047, 1.1]].forEach(([f, dt], i) => {
      tone(o, { type: 'sawtooth', f, t: t + dt, peak: 0.1, att: 0.03, dec: i === 4 ? 2 : 0.4, send: 0.5 });
      tone(o, { type: 'triangle', f: f / 2, t: t + dt, peak: 0.12, dec: i === 4 ? 2 : 0.4 });
    });
  },
  lose(o, t) {
    [[294, 0], [262, 0.45], [233, 0.9], [196, 1.4]].forEach(([f, dt], i) => {
      tone(o, { type: 'sawtooth', f, t: t + dt, peak: 0.09, att: 0.08, dec: i === 3 ? 2.2 : 0.5, send: 0.6 });
    });
  },
  select(o, t) { tone(o, { type: 'triangle', f: 1200, t, peak: 0.05, dec: 0.06 }); },
  order(o, t) { tone(o, { type: 'triangle', f: 700, f2: 500, t, peak: 0.07, dec: 0.08 }); },
  error(o, t) { tone(o, { type: 'square', f: 180, t, peak: 0.04, dec: 0.12 }); tone(o, { type: 'square', f: 150, t: t + 0.1, peak: 0.04, dec: 0.15 }); },
  click(o, t) { tone(o, { f: 900, t, peak: 0.05, dec: 0.04 }); },
};

const last = {};                 // limita i suoni uguali troppo ravvicinati
const GAP = { sword: 0.07, hit: 0.07, arrow: 0.06, thud: 0.12, wood: 0.12, stone: 0.12, food: 0.15, death: 0.12, select: 0.05 };
export function sfx(name, x = null, z = null, vol = 1) {
  if (!ctx || settings.muted || ctx.state !== 'running' || !SFX[name]) return;
  const now = ctx.currentTime;
  if (now - (last[name] || -9) < (GAP[name] ?? 0.03)) return;
  if (x != null) {
    const L = listener();
    if (L) {
      const d = Math.hypot(x - L.x, z - L.z);
      if (d > L.r) return;
      vol *= 1 - (d / L.r) * 0.85;
    }
  }
  last[name] = now;
  const g = ctx.createGain(); g.gain.value = vol; g.connect(sfxBus);
  SFX[name](g, now + 0.01);
  setTimeout(() => g.disconnect(), 4000);
}

// ---- musica generativa -----------------------------------------------------------------
// un bordone (drone) sulla tonica + note di arpa sparse dalla scala del popolo; in battaglia, tamburi.
const SCALES = {
  men:     { root: 146.8, steps: [0, 2, 3, 5, 7, 9, 10], tempo: 2.2 },   // re dorico: epico, aperto
  elves:   { root: 164.8, steps: [0, 2, 4, 6, 7, 9, 11], tempo: 2.6 },   // mi lidio: luminoso, sospeso
  dwarves: { root: 110.0, steps: [0, 2, 3, 5, 7, 8, 10], tempo: 2.0 },   // la eolio: profondo, solenne
  shadow:  { root: 138.6, steps: [0, 1, 3, 5, 6, 8, 10], tempo: 2.4 },   // do# frigio con il tritono: cupo
  menu:    { root: 146.8, steps: [0, 2, 3, 5, 7, 9, 10], tempo: 2.8 },
};
const hz = (root, semis) => root * Math.pow(2, semis / 12);

export const music = {
  pending: null, on: false, scale: null, drone: [], timer: null, next: 0, heat: 0, winter: false, bar: 0,
  start(faction = 'menu') {
    if (!ctx) { this.pending = faction; return; }
    this.stop();
    this.scale = SCALES[faction] || SCALES.menu;
    this.on = true; this.next = ctx.currentTime + 0.5; this.heat = 0; this.bar = 0;
    // bordone: tonica e quinta, filtrate, con un lento respiro
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
    const dg = ctx.createGain(); dg.gain.setValueAtTime(0.0001, ctx.currentTime); dg.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + 4);
    lp.connect(dg); dg.connect(musicBus);
    const s = ctx.createGain(); s.gain.value = 0.5; dg.connect(s); s.connect(verb);
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 140; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
    const nodes = [lfo, lp, dg];
    for (const [semi, det] of [[-12, -6], [-12, 6], [-5, 0]]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(this.scale.root, semi); o.detune.value = det;
      o.connect(lp); o.start(); nodes.push(o);
    }
    this.drone = nodes; this.droneGain = dg; this.droneLp = lp;
    this.timer = setInterval(() => this.schedule(), 250);
  },
  stop() {
    if (!ctx) { this.pending = null; return; }
    this.on = false; clearInterval(this.timer);
    const old = this.drone, g = this.droneGain;
    if (g) { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setValueAtTime(g.gain.value, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.5); }
    setTimeout(() => old.forEach(n => { try { n.stop?.(); n.disconnect(); } catch (e) { /* già fermo */ } }), 1800);
    this.drone = [];
  },
  setSeason(id) { this.winter = id === 'winter'; if (this.droneLp) this.droneLp.frequency.value = this.winter ? 260 : 380; },
  tension(v = 1) { this.heat = Math.min(8, this.heat + v); },
  schedule() {
    if (!this.on || !ctx) return;
    this.heat = Math.max(0, this.heat - 0.12);
    const sc = this.scale;
    while (this.next < ctx.currentTime + 1) {
      const t = this.next, step = sc.tempo * (this.winter ? 1.3 : 1) * (this.heat > 3 ? 0.6 : 1);
      // arpa: 1-3 note dalla scala, a volte un accordo spezzato
      const n = Math.random() < 0.3 ? 3 : Math.random() < 0.6 ? 1 : 2;
      for (let i = 0; i < n; i++) {
        const deg = Math.floor(Math.random() * sc.steps.length), oct = Math.random() < 0.3 ? 12 : 0;
        const f = hz(sc.root * 2, sc.steps[deg] + oct);
        tone(musicBus, { type: 'triangle', f, t: t + i * 0.18, peak: 0.07, att: 0.005, dec: 2.2, send: 0.7 });
        tone(musicBus, { f: f * 2, t: t + i * 0.18, peak: 0.015, dec: 1.2 });
      }
      // in battaglia: tamburi sul tempo
      if (this.heat > 2) for (let b = 0; b < 4; b++) {
        const bt = t + b * step / 4;
        tone(musicBus, { f: b % 2 ? 90 : 70, f2: 40, t: bt, peak: b === 0 ? 0.3 : 0.16, dec: 0.3, send: 0.2 });
        if (b % 2) hiss(musicBus, { t: bt, peak: 0.05, dec: 0.08, type: 'lowpass', f: 1200 });
      }
      this.bar++;
      this.next += step * rnd(0.85, 1.3);
    }
  },
};
