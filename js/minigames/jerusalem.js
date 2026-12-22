// Minispiel „Reise nach Jerusalem“ (alle gegen alle, 2–8 Spieler).
// Kleine Arena unter einer Glaskuppel hoch über der Stadt. In der Mitte stehen leuchtende Sitz-Pods,
// immer einer weniger als Spieler. Solange die Musik läuft, laufen alle im Kreis drumherum.
// Erst wenn die Musik AUS ist, darf man sich setzen (Leertaste). Wer sich zu früh setzt, ist sofort raus.
// Wer keinen Platz bekommt, auch. Danach verschwindet ein Pod. Der Letzte gewinnt.
//
// Benutzung (siehe reise.html / js/reise.js):
//   const mg = new MusicalSeats({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', onFinish:ranking=>… });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]
//   ranking: [{ id, name, color, place }] – Platz 1 zuerst
//
// Die Spiellogik (_step) arbeitet nur mit Eingaben pro Spieler. Für den Online-Modus läuft sie später
// nur beim Host; die Musik-Zeitpunkte (Start, Fehlalarme, Stopp) schickt der Host an alle.
// Online-Fairness (für später): Der Host plant Start/Stopp mit einer gemeinsamen Uhrzeit (Server-Zeit + Vorlauf
// von ca. 0,3 s), damit die Musik auf allen Geräten gleichzeitig ausgeht. Ein Tastendruck zählt mit dem
// Zeitstempel des Geräts (korrigiert um die Ping-Zeit), nicht mit dem Zeitpunkt, an dem er beim Host ankommt.
//
// Ablauf einer Runde: Vorbereitung (blaues Licht) → Trommelwirbel → Musik (bunt, ab Runde 2 mit Effekt je Lied)
// → Musik aus (grünes Signal) → Auswertung. Bei 2 Spielern: Finale mit goldenem Thron.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { showIntro, showPodium, isPodiumActive, pickAwards, getFx, announce } from './common.js';
import { neu, leise, spielZeit, zeitlupe, zeitlupeAus, nxRoot, geisterLeiste, createEmotes, istTouch } from './neu.js';
import { lage, hier, hier0, anzeige } from './netzlage.js';
import { createZoom, hinterKopf } from './kamera.js';
// Ansagen laufen über announce() aus common.js: nur hinterlegte Aufnahmen (registerVoice), sonst stumm.
// Jan liefert dafür die Game-Master-Stimme (dieselbe wie die Spielansage im Hauptspiel).

export const INFO = {
  id:'jerusalem', name:'Reise nach Jerusalem', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Lauf im Kreis um die Sitzplätze, solange die Musik läuft. Erst wenn sie aus ist: Leertaste und hinsetzen! Wer zu früh sitzt oder keinen Platz bekommt, ist raus.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const R_ARENA = 11;
const CHAR_SCALE = 1.3;
const R_PLAYER = 0.5;
const SEAT_SCALE = 1.25;
const SEAT_TOP = 0.66*SEAT_SCALE;     // Oberkante Sitzkissen
const SEAT_HIT = 1.0;                 // ab diesem Abstand „landet“ man auf dem Pod
const SIT_RANGE = 1.7;                // so nah muss man am Pod stehen, damit die Leertaste wirkt
const WALK = 4.3;                     // freies Laufen (m/s)
const CONVEYOR = 2.6;                 // das Laufband dreht alle im Kreis, solange die Musik läuft
const BACK = 0.45;                    // gegen die Laufrichtung: 4.3*0.45 ≈ 1.9 m/s < Laufband → man wird immer etwas mitgeschoben
const DASH = 9.5;                     // Sprint zum Pod
const seatRadius = n => n<=1 ? 0 : n===2 ? 1.5 : 1.15 + n*0.47;
const bandInner = n => seatRadius(n) + 1.9;          // Sperre: näher an die Pods kommt man erst nach dem Stopp
const bandOuter = n => Math.min(9.0, bandInner(n) + 3.4);
// Rempeln (J3): Linksklick schubst den Nächsten vor einem weg
const REMPEL_CD = 3, REMPEL_WEIT = 2.6, REMPEL_KRAFT = 14, REMPEL_STOLPERN = 0.5, REMPEL_SCHUTZ = 2;
const GOLD_TEMPO = 1.28;              // Goldener Platz (J2): so viel schneller läuft man beim nächsten Musikstopp
const REMPEL_BOT = { easy:0.15, normal:0.35, hard:0.55, pro:0.75 };

const BOT_LEVEL = {
  easy:   { react:[0.55,0.95], fake:0.30, pos:0.15, pick:0.6, speed:0.8,  think:0.8 },
  normal: { react:[0.36,0.62], fake:0.1,  pos:0.45, pick:0.3, speed:0.9,  think:0.55 },
  hard:   { react:[0.24,0.42], fake:0.06, pos:0.7,  pick:0.1, speed:0.97, think:0.35 },
  pro:    { react:[0.16,0.30], fake:0.02, pos:0.9,  pick:0.0, speed:1.0,  think:0.25 },
};

// ---------- Musik: Disco-Funk, live per Web Audio ----------
const BPM = 124;
const READY_T = 1.6;                  // Trommelwirbel vor dem Einsatz
const mtof = m => 440*Math.pow(2,(m-69)/12);
const CHILL_BPM = 92;
const CHILL_PROG = [[45,'min'],[41,'maj'],[48,'maj'],[43,'maj']];
// Lieder für die Spielmusik: jede Runde ein anderes. Je Lied: Tempo, Akkorde (je Takt), Ohrwurm (je Takt [16tel, MIDI, Länge]) und Stil.
// fx = Arena-Effekt, der ab Runde 2 zum Lied gehört (siehe MusicalSeats._roundFx).
const chordNotes = ([r,t]) => [r, r+(t==='min'?3:4), r+7];
const SONGS = [
  { name:'Disco-Funk', fx:'disco', bpm:124,
    prog:[[57,'min'],[53,'maj'],[48,'maj'],[55,'maj']],        // Am – F – C – G
    hook:[
      [[0,76,2],[2,76,1],[3,79,1],[4,81,2],[6,79,2],[8,76,2],[10,74,2],[12,72,3]],
      [[0,72,2],[2,74,2],[4,76,2],[6,72,2],[8,69,4],[12,72,2],[14,74,2]],
      [[0,76,2],[2,79,2],[4,84,2],[6,83,1],[7,81,1],[8,79,2],[10,76,2],[12,79,4]],
      [[0,81,2],[2,79,2],[4,76,2],[6,74,2],[8,71,2],[10,74,2],[12,76,4]],
    ],
    kick:'four', hat:'off', bass:'octave', stab:true, lead:{ type:'square', cutoff:3800, vib:4, vol:0.07 }, arp:'triangle' },
  { name:'Techno', fx:'techno', bpm:132,
    prog:[[45,'min'],[45,'min'],[41,'maj'],[43,'maj']],        // Am – Am – F – G
    hook:[
      [[0,69,1],[3,69,1],[6,72,1],[8,69,1],[11,76,1],[14,74,1]],
      [[0,69,1],[3,69,1],[6,72,1],[8,69,1],[11,79,1],[14,76,1]],
      [[0,65,1],[3,65,1],[6,69,1],[8,65,1],[11,72,1],[14,74,1]],
      [[0,67,1],[3,67,1],[6,71,1],[8,74,1],[10,79,2],[12,76,2]],
    ],
    kick:'four', hat:'16', bass:'rolling', stab:false, lead:{ type:'sawtooth', cutoff:1700, vib:0, vol:0.06 }, arp:'sawtooth' },
  { name:'Hip-Hop', fx:'hiphop', bpm:92,
    prog:[[50,'min'],[50,'min'],[46,'maj'],[45,'maj']],        // Dm – Dm – B – A
    hook:[
      [[0,74,2],[3,77,1],[4,76,2],[8,74,2],[10,72,2],[12,69,4]],
      [[0,74,2],[3,77,1],[4,79,2],[8,77,2],[10,76,2],[12,74,4]],
      [[0,70,2],[2,74,2],[4,77,3],[8,74,2],[12,70,4]],
      [[0,69,3],[4,73,2],[6,76,2],[8,79,4],[12,76,4]],
    ],
    kick:'boom', hat:'8', bass:'sub', stab:true, lead:{ type:'triangle', cutoff:0, vib:3, vol:0.1 }, arp:'triangle' },
  { name:'Neon-Synthwave', fx:'synth', bpm:108,
    prog:[[50,'min'],[46,'maj'],[53,'maj'],[48,'maj']],        // Dm – B – F – C
    hook:[
      [[0,74,4],[4,77,2],[6,81,2],[8,79,4],[12,77,4]],
      [[0,74,4],[4,70,2],[6,74,2],[8,77,6],[14,74,2]],
      [[0,72,4],[4,77,2],[6,81,2],[8,84,4],[12,81,4]],
      [[0,79,6],[6,76,2],[8,72,4],[12,74,4]],
    ],
    kick:'four', hat:'off', bass:'pulse', stab:false, lead:{ type:'triangle', cutoff:0, vib:7, vol:0.11 }, arp:'sawtooth' },
  { name:'Klassik-Remix', fx:'klassik', bpm:112,
    prog:[[48,'maj'],[53,'maj'],[55,'maj'],[48,'maj']],        // C – F – G – C
    hook:[
      [[0,79,2],[2,76,1],[3,77,1],[4,79,2],[6,76,1],[7,77,1],[8,79,1],[9,67,1],[10,69,1],[11,71,1],[12,72,1],[13,74,1],[14,76,1],[15,77,1]],
      [[0,76,2],[2,72,1],[3,74,1],[4,76,2],[6,64,1],[7,65,1],[8,67,1],[9,69,1],[10,67,1],[11,65,1],[12,67,2],[14,72,2]],
      [[0,74,2],[2,77,1],[3,76,1],[4,74,2],[6,72,1],[7,71,1],[8,72,1],[9,74,1],[10,76,1],[11,77,1],[12,79,4]],
      [[0,76,2],[2,74,2],[4,72,4],[8,67,2],[10,71,2],[12,72,4]],
    ],
    kick:'none', hat:'none', bass:'alberti', stab:false, lead:{ type:'square', cutoff:2400, vib:0, vol:0.055 }, arp:'square' },
  { name:'Elektro-Swing', fx:'swing', bpm:128, swing:0.36,
    prog:[[50,'min'],[55,'min'],[45,'maj'],[50,'min']],        // Dm – Gm – A – Dm
    hook:[
      [[0,74,2],[2,77,2],[4,81,2],[6,80,1],[7,81,1],[8,77,2],[10,74,2],[12,73,4]],
      [[0,79,2],[2,82,2],[4,79,2],[6,77,2],[8,74,4],[12,70,4]],
      [[0,73,2],[2,76,2],[4,79,2],[6,81,2],[8,79,2],[10,76,2],[12,73,2],[14,69,2]],
      [[0,74,3],[3,77,1],[4,76,2],[6,74,2],[8,73,2],[10,76,2],[12,74,4]],
    ],
    kick:'half', hat:'16', bass:'oompah', stab:true, lead:{ type:'sawtooth', cutoff:2600, vib:6, vol:0.055 }, arp:'square' },
];
// Extra-Lied fürs Finale (nur noch 2 Spieler, goldener Thron)
const FINAL_SONG = { name:'Finale', fx:'final', bpm:136,
  prog:[[50,'min'],[46,'maj'],[48,'maj'],[45,'maj']],          // Dm – B – C – A
  hook:[
    [[0,74,3],[3,74,1],[4,77,2],[6,74,2],[8,81,4],[12,79,2],[14,77,2]],
    [[0,77,3],[3,77,1],[4,79,2],[6,77,2],[8,74,4],[12,70,4]],
    [[0,72,3],[3,72,1],[4,76,2],[6,79,2],[8,84,4],[12,81,2],[14,79,2]],
    [[0,81,2],[2,79,2],[4,76,2],[6,73,2],[8,76,4],[12,69,4]],
  ],
  kick:'four', hat:'16', bass:'octave', stab:true, lead:{ type:'sawtooth', cutoff:3200, vib:5, vol:0.075 }, arp:'sawtooth' };

class PartyMusic {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; this.on = false; this.running = false; this.mode = 'party'; this.rate = 1; this.rateTo = 1; this.tempo = 1; this.tempoTo = 1; this.step = 0; this.song = SONGS[0]; }
  _init(){
    if(this.ctx) return true;
    try{
      const c = this.ctx = new (window.AudioContext||window.webkitAudioContext)();
      this.vol = c.createGain(); this.vol.connect(c.destination);
      // Analyser vor der Lautstärke: der Equalizer tanzt auch bei leisem Ton
      this.an = c.createAnalyser(); this.an.fftSize = 128; this.an.smoothingTimeConstant = 0.55; this.an.connect(this.vol);
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.connect(this.an);
      this.filt = c.createBiquadFilter(); this.filt.type = 'lowpass'; this.filt.frequency.value = 18000; this.filt.Q.value = 0.9; this.filt.connect(comp);
      this.bus = c.createGain(); this.bus.gain.value = 0; this.bus.connect(this.filt);
      // Echo für die Melodie
      this.echo = c.createDelay(1); this.echo.delayTime.value = 60/BPM*0.75;
      const fb = c.createGain(); fb.gain.value = 0.28; this.echo.connect(fb); fb.connect(this.echo);
      const eg = c.createGain(); eg.gain.value = 0.35; this.echo.connect(eg); eg.connect(this.bus);
      // Effekte (Riser, Plattenbremse) laufen am Filter vorbei
      this.fxOut = c.createGain(); this.fxOut.gain.value = 1; this.fxOut.connect(comp);
      // Rauschen für Snare/HiHat
      const len = c.sampleRate*0.5; this.noise = c.createBuffer(1, len, c.sampleRate);
      const ch = this.noise.getChannelData(0); for(let i=0;i<len;i++) ch[i] = Math.random()*2-1;
      this.freq = new Uint8Array(this.an.frequencyBinCount);
      return true;
    }catch(e){ this.ctx = null; return false; }
  }
  resume(){ if(this._init() && this.ctx.state==='suspended') this.ctx.resume(); }
  /** true nur, solange die Reise-nach-Jerusalem-Musik läuft (Spiel-Logik). */
  get playing(){ return this.on; }
  get bpm(){ return this.mode==='chill' ? CHILL_BPM : this.song.bpm*this.tempo; }
  /** Position im Takt (in Vierteln), für Effekte im Rhythmus. */
  beatPos(){ return this.step/4; }
  _run(){ this.running = true; clearInterval(this.timer); this.timer = setInterval(()=>this._sched(), 25); }
  _ramp(param, to, dur, exp){
    const t = this.ctx.currentTime; param.cancelScheduledValues(t); param.setValueAtTime(Math.max(0.0001, param.value), t);
    exp ? param.exponentialRampToValueAtTime(Math.max(0.0001,to), t+dur) : param.linearRampToValueAtTime(to, t+dur);
  }

  /** Ruhige Warte-Musik (Intro und zwischen den Runden). */
  chill(){
    if(!this._init()) return;
    this.resume();
    if(this.running && this.mode==='chill') return;
    this.on = false; this.mode = 'chill'; this.rate = this.rateTo = 1; this.tempo = this.tempoTo = 1;
    this._ramp(this.bus.gain, 0.6, 0.8, true);
    this._ramp(this.filt.frequency, 2800, 0.3, true);
    this.step = 0; this.next = this.ctx.currentTime + 0.05;
    this._run();
  }
  /** Ansage vor dem Einsatz: Trommelwirbel + aufsteigendes Rauschen über `dur` Sekunden. */
  riser(dur){
    if(!this._init()) return;
    this.resume();
    const c = this.ctx, t = c.currentTime;
    this._ramp(this.bus.gain, 0.25, dur*0.8, true);          // Warte-Musik tritt zurück
    const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(7000, t+dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t+dur*0.95); g.gain.linearRampToValueAtTime(0, t+dur+0.02);
    s.connect(f); f.connect(g); g.connect(this.fxOut); s.start(t); s.stop(t+dur+0.05);
    // Trommelwirbel, der immer schneller wird
    let x = 0;
    while(x < dur-0.02){
      const u = x/dur, step = 0.22 - u*0.17;
      const n = c.createBufferSource(); n.buffer = this.noise;
      const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 1800; nf.Q.value = 0.9;
      const ng = c.createGain(); ng.gain.setValueAtTime(0.12 + u*0.3, t+x); ng.gain.exponentialRampToValueAtTime(0.0001, t+x+0.09);
      n.connect(nf); nf.connect(ng); ng.connect(this.fxOut); n.start(t+x, Math.random()*0.3); n.stop(t+x+0.1);
      x += step;
    }
  }
  /** Die eigentliche Spielmusik setzt ein (mit Becken-Schlag). `song` kommt vom Spiel (jede Runde ein anderes). */
  start(song){
    this.song = song || SONGS[0];
    if(!this._init()) { this.on = true; return; }
    this.resume();
    const c = this.ctx, t = c.currentTime;
    this.on = true; this.mode = 'party'; this.rate = this.rateTo = 1; this.tempo = this.tempoTo = 1;
    this.echo.delayTime.setValueAtTime(60/this.song.bpm*0.75, t);
    this.bus.gain.cancelScheduledValues(t); this.bus.gain.setValueAtTime(0.0001, t); this.bus.gain.exponentialRampToValueAtTime(0.9, t+0.05);
    this.filt.frequency.cancelScheduledValues(t); this.filt.frequency.setValueAtTime(18000, t);
    // Becken
    const s = c.createBufferSource(); s.buffer = this.noise; const hf = c.createBiquadFilter(); hf.type='highpass'; hf.frequency.value = 5000;
    const g = c.createGain(); g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.0001, t+1.2);
    s.connect(hf); hf.connect(g); g.connect(this.fxOut); s.start(t); s.stop(t+1.25);
    this.step = ((Math.random()*4)|0)*64;   // an einer zufälligen Stelle einsteigen
    this.next = t + 0.01;
    this._run();
  }
  /** Musik bricht ab, mit „Platte bremst“-Geräusch. */
  stop(){
    if(!this.on) return; this.on = false; this.running = false;
    clearInterval(this.timer); this.timer = null;
    if(!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    this.bus.gain.cancelScheduledValues(t); this.bus.gain.setValueAtTime(this.bus.gain.value, t); this.bus.gain.linearRampToValueAtTime(0, t+0.32);
    this.filt.frequency.cancelScheduledValues(t); this.filt.frequency.setValueAtTime(this.filt.frequency.value, t); this.filt.frequency.exponentialRampToValueAtTime(160, t+0.32);
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(330, t); o.frequency.exponentialRampToValueAtTime(38, t+0.38);
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t+0.4);
    const lp = c.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value = 1200;
    o.connect(lp); lp.connect(g); g.connect(this.vol); o.start(t); o.stop(t+0.42);
  }
  /** Fehlalarm: Musik wird kurz langsam und dumpf, läuft dann aber weiter. */
  fake(dur){
    this.rateTo = 0.62; this.fakeEnd = dur;
    if(!this.ctx) return;
    const t = this.ctx.currentTime, f = this.filt.frequency;
    f.cancelScheduledValues(t); f.setValueAtTime(f.value, t); f.exponentialRampToValueAtTime(700, t+0.18);
    f.setValueAtTime(700, t+dur); f.exponentialRampToValueAtTime(18000, t+dur+0.25);
  }
  /** Komplett leise (beim Beenden des Minispiels). */
  kill(){ this.on = false; this.running = false; clearInterval(this.timer); this.timer = null; if(this.ctx){ const t=this.ctx.currentTime; this.bus.gain.cancelScheduledValues(t); this.bus.gain.setValueAtTime(0,t); } }
  /** Tempo ändern, ohne die Tonhöhe (Klassik-Runde). */
  setTempo(k){ this.tempoTo = k; }
  /** Kurzer Warnton (z. B. vor dem Richtungswechsel). */
  warn(){
    if(!this.ctx) return; const c = this.ctx, t = c.currentTime;
    [0,0.16,0.32].forEach((d,i)=>{ const o=c.createOscillator(), g=c.createGain(); o.type='square'; o.frequency.setValueAtTime(i===2?1320:990, t+d);
      g.gain.setValueAtTime(0.0001,t+d); g.gain.exponentialRampToValueAtTime(0.07,t+d+0.01); g.gain.exponentialRampToValueAtTime(0.0001,t+d+0.12);
      o.connect(g); g.connect(this.fxOut); o.start(t+d); o.stop(t+d+0.14); });
  }
  update(dt){
    this.tempo += (this.tempoTo-this.tempo)*Math.min(1, dt*2.2);
    if(this.fakeEnd>0){ this.fakeEnd -= dt; if(this.fakeEnd<=0) this.rateTo = 1; }
    this.rate += (this.rateTo-this.rate)*Math.min(1, dt*(this.rateTo<this.rate ? 9 : 6));
    if(this.ctx) this.vol.gain.value = this.getVolume()*leise(0.45);
  }
  /** Frequenzdaten für die Equalizer-Säulen (null = Stille). */
  bands(){
    if(!this.ctx || !this.running) return null;
    this.an.getByteFrequencyData(this.freq); return this.freq;
  }

  // ----- Sequenzer -----
  _sched(){
    const c = this.ctx; if(!c || !this.running) return;
    while(this.next < c.currentTime + 0.12){
      if(this.mode==='chill') this._playChill(this.step, this.next);
      else this._play(this.step, this.next + (this.song.swing && this.step%2 ? this.song.swing*60/this.bpm/4/this.rate : 0));
      this.next += 60/this.bpm/4/this.rate;
      this.step++;
    }
  }
  _tone(type, midi, t, dur, vol, { cutoff=0, attack=0.005, dest=null, echo=false, vib=0 }={}){
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(mtof(midi)*this.rate, t);
    if(vib){ const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 5.5; lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t+dur+0.05); }
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t+attack); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
    let node = o;
    if(cutoff){ const f = c.createBiquadFilter(); f.type='lowpass'; f.frequency.setValueAtTime(cutoff, t); f.frequency.exponentialRampToValueAtTime(Math.max(120,cutoff*0.3), t+dur); f.Q.value = 4; o.connect(f); node = f; }
    node.connect(g); g.connect(dest||this.bus); if(echo) g.connect(this.echo);
    o.start(t); o.stop(t+dur+0.02);
  }
  _noise(t, dur, vol, type, freq, q=0.8){
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
    s.connect(f); f.connect(g); g.connect(this.bus); s.start(t, Math.random()*0.3); s.stop(t+dur+0.02);
  }
  _kick(t){
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(150*this.rate, t); o.frequency.exponentialRampToValueAtTime(42*this.rate, t+0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.95, t+0.004); g.gain.exponentialRampToValueAtTime(0.0001, t+0.32);
    o.connect(g); g.connect(this.bus); o.start(t); o.stop(t+0.34);
  }
  // Warte-Musik: weiche Flächen, Glöckchen-Arpeggio, leiser Shaker, kein Bass-Drum
  _playChill(step, t){
    const s = step%16, bar = Math.floor(step/16)%8, chord = CHILL_PROG[bar%4];
    const st = 60/CHILL_BPM/4;
    if(s===0){
      [...chordNotes(chord), chord[0]+10+(chord[1]==='min'?0:1)].forEach(n=>this._tone('triangle', n, t, st*16, 0.03, { attack:0.6 }));
      this._tone('sine', chord[0]-12, t, st*14, 0.12, { attack:0.15 });
    }
    if(s%2===1) this._noise(t, 0.05, 0.035, 'highpass', 8000);
    if(s===8) this._noise(t, 0.12, 0.08, 'bandpass', 2400, 1.5);
    const pat = [0,null,2,null,1,null,3,2, null,1,null,2,0,null,3,null];
    const k = pat[s];
    if(k!=null && (bar%2===0 || s<8)){ const cn = [...chordNotes(chord), chord[0]+12]; this._tone('sine', cn[k]+24, t, st*3, 0.05, { echo:true }); }
  }
  _play(step, t){
    const S = this.song, s = step%16, bar = Math.floor(step/16)%16, chord = S.prog[bar%4];
    const sec = bar<8 ? 'A' : 'B';
    const st = 60/this.bpm/4/this.rate;
    // Schlagzeug
    const kick = S.kick==='four' ? s%4===0 : S.kick==='half' ? (s===0 || s===8 || s===10) : S.kick==='boom' ? (s===0 || s===7 || s===10) : false;
    if(kick) this._kick(t);
    if(S.kick!=='none' && (s===4 || s===12)){
      if(S.kick==='boom') this._noise(t, 0.24, 0.62, 'bandpass', 1500, 0.7);
      else { this._noise(t, 0.18, 0.5, 'bandpass', 1900, 0.9); this._tone('triangle', 62, t, 0.08, 0.12); }
    }
    if(S.hat==='off'){
      if(s%4===2) this._noise(t, 0.16, 0.16, 'highpass', 7500);
      else if(s%2===1) this._noise(t, 0.04, 0.07, 'highpass', 9000);
    } else if(S.hat==='16') this._noise(t, 0.035, s%4===2 ? 0.14 : 0.06, 'highpass', 8500);
    else if(S.hat==='8'){ if(s%2===0) this._noise(t, 0.05, s%4===2 ? 0.1 : 0.06, 'highpass', 8000); }
    if(S.kick!=='none' && bar%8===7 && s>=12) this._noise(t, 0.1, 0.32, 'bandpass', 1400+s*120, 1.2);   // kleiner Fill
    // Bass
    const r = chord[0]-24;
    if(S.bass==='octave'){ if(s%2===0) this._tone('sawtooth', r + (s%4===2 ? 12 : 0), t, st*1.7, 0.2, { cutoff:900 }); }
    else if(S.bass==='oompah'){ if(s%4===0) this._tone('triangle', s%8===0 ? r : r+7, t, st*2.5, 0.32); if(s%4===2) chordNotes(chord).forEach(n=>this._tone('square', n, t, st*0.9, 0.03, { cutoff:2000 })); }
    else if(S.bass==='pulse'){ if(s%2===0) this._tone('sawtooth', r, t, st*1.2, 0.18, { cutoff:600 }); }
    else if(S.bass==='rolling'){ if(s%4!==0) this._tone('sawtooth', r + 12, t, st*0.8, 0.16, { cutoff:700 + (bar%4)*250 }); }
    else if(S.bass==='sub'){ if(s===0 || s===7 || s===10) this._tone('sine', r + 12, t, st*(s===0?5:2.5), 0.4, { attack:0.01 }); }
    else if(S.bass==='alberti'){ const cn = chordNotes(chord), pat = [0,2,1,2]; this._tone('square', cn[pat[s%4]] - 12 + (s%8>=4 ? 12 : 0), t, st*0.9, 0.04, { cutoff:2200 }); if(s===0) this._tone('triangle', r, t, st*8, 0.22); }
    // Akkord-Stabs auf dem Offbeat
    if(S.stab && s%4===2) chordNotes(chord).forEach(n=>this._tone('square', n+12, t, st*1.2, 0.035, { cutoff:2600 }));
    // Synthwave: lange Flächen
    if(S.bass==='pulse' && s===0) chordNotes(chord).forEach(n=>this._tone('sawtooth', n+12, t, st*16, 0.022, { cutoff:1800, attack:0.2 }));
    // Melodie oder Arpeggio
    if(sec==='A'){
      const L = S.lead;
      for(const [ps, m, len] of S.hook[bar%4]) if(ps===s) this._tone(L.type, m, t, st*len*0.95, L.vol, { cutoff:L.cutoff, echo:true, vib:L.vib });
    } else {
      const cn = chordNotes(chord), n = cn[s%3] + 24 + (s%6>=3 ? 0 : -12);
      this._tone(S.arp, n, t, st*0.9, S.arp==='triangle' ? 0.06 : 0.035, { echo:s%4===0, cutoff:S.arp==='triangle' ? 0 : 3000 });
      if(s===0 && S.bass!=='pulse') this._tone('sawtooth', chord[0], t, st*15, 0.035, { cutoff:1500, attack:0.25 });
    }
  }
}

// ---------- Geräusche ----------
class Sfx {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; }
  _c(){
    if(!this.ctx){ try{ this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination); }catch(e){ return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*leise(0.35);
    return this.ctx;
  }
  tone(freq, dur, { type='square', vol=0.12, slide=0, delay=0 }={}){
    const c=this._c(); if(!c) return; const t=c.currentTime+delay;
    const o=c.createOscillator(), g=c.createGain(); o.type=type; o.frequency.setValueAtTime(freq,t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30,freq*slide), t+dur);
    g.gain.setValueAtTime(vol,t); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t+dur+0.02);
  }
  noise(dur, { vol=0.4, freq=900 }={}){
    const c=this._c(); if(!c) return; const t=c.currentTime;
    const len=Math.floor(c.sampleRate*dur), b=c.createBuffer(1,len,c.sampleRate), ch=b.getChannelData(0);
    for(let i=0;i<len;i++) ch[i]=(Math.random()*2-1)*Math.pow(1-i/len,2);
    const s=c.createBufferSource(); s.buffer=b; const f=c.createBiquadFilter(); f.type='lowpass'; f.frequency.setValueAtTime(freq,t); f.frequency.exponentialRampToValueAtTime(80,t+dur);
    const g=c.createGain(); g.gain.value=vol; s.connect(f); f.connect(g); g.connect(this.out); s.start(t);
  }
  plop(){ this.tone(320,0.14,{type:'sine',vol:0.3,slide:0.5}); this.tone(660,0.08,{type:'triangle',vol:0.12,delay:0.03}); }
  bump(){ this.tone(140,0.2,{type:'square',vol:0.12,slide:0.6}); this.noise(0.12,{vol:0.25,freq:1500}); }
  zap(){ for(let i=0;i<5;i++) this.tone(900+Math.random()*900,0.07,{type:'sawtooth',vol:0.07,delay:i*0.05}); this.noise(0.4,{vol:0.3,freq:4000}); }
  gone(){ this.tone(300,0.7,{type:'triangle',vol:0.16,slide:4}); }
  jump(){ this.tone(260,0.18,{type:'triangle',vol:0.12,slide:2}); }
  seatGone(){ this.tone(500,0.5,{type:'sine',vol:0.12,slide:0.3}); }
  count(go){ this.tone(go?880:440, go?0.4:0.18, { type:'triangle', vol:0.2 }); }
  win(){ [523,659,784,1046].forEach((f,i)=>this.tone(f,0.25,{type:'triangle',vol:0.18,delay:i*0.12})); }
}

// ---------- Hilfen ----------
function canvasTex(w,h,draw){ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t; }
const glowMat = (r,g,b,o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b), ...o });

// ---------- Arena ----------
function buildArena(){
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#5a3f8a'),0.45), 0.0016);
  const city = buildCity(scene, { minDist:150 });
  city.group.position.y -= 70;
  const world = new THREE.Group(); scene.add(world);
  const anim = [];
  const beat = { bass:0, mid:0, high:0, on:0, phase:0, pos:0, spin:1, laser:0, cheer:0, snap:false };

  // schwebende Plattform
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(R_ARENA+1.4, R_ARENA-2.5, 3, 96), new THREE.MeshStandardMaterial({ color:'#cfd6f2', metalness:0.55, roughness:0.35 }));
  plat.position.y = -1.52; plat.receiveShadow = true; world.add(plat);
  const under = new THREE.Mesh(new THREE.ConeGeometry(R_ARENA-2.5, 8, 64), new THREE.MeshStandardMaterial({ color:'#8e97c8', metalness:0.5, roughness:0.4 }));
  under.rotation.x = Math.PI; under.position.y = -7; world.add(under);
  const thruster = new THREE.Mesh(new THREE.SphereGeometry(1.4, 24, 16), glowMat(2.6,1.2,3.2)); thruster.position.y = -11; world.add(thruster);
  anim.push(t=>{ thruster.scale.setScalar(1+Math.sin(t*6)*0.1 + beat.bass*0.25); });

  // Tanzboden: Sechsecke, pulsieren im Takt
  const floorMat = new THREE.ShaderMaterial({
    uniforms:{ uTime:{value:0}, uBass:{value:0}, uOn:{value:0}, uTint:{value:new THREE.Color(0.75,0.45,1.3)}, uSpin:{value:0} },
    vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; uniform float uTime, uBass, uOn, uSpin; uniform vec3 uTint;
      float hexd(vec2 p){ p=abs(p); return max(dot(p,normalize(vec2(1.,1.732))),p.x); }
      vec3 hue(float h){ return clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.); }
      void main(){
        vec2 p = vW.xz*0.62; vec2 r=vec2(1.,1.732), h=r*.5;
        vec2 a=mod(p,r)-h, b=mod(p-h,r)-h; vec2 g = dot(a,a)<dot(b,b)?a:b;
        vec2 id = p-g;
        float edge = smoothstep(.44,.5,hexd(g));
        float d = length(vW.xz);
        float rnd = fract(sin(dot(id,vec2(12.9898,78.233)))*43758.5453);
        // Disco: einzelne Kacheln leuchten bunt im Takt
        float lit = step(0.9, fract(rnd + floor(uSpin)*0.37)) * uOn;
        vec3 base = mix(vec3(.15,.13,.34), vec3(.24,.2,.5), smoothstep(11.,0.,d));
        vec3 col = base + hue(rnd)*lit*(0.12+uBass*0.22)*(1.-smoothstep(.3,.5,hexd(g)));
        col += uTint*edge*(0.22+uBass*0.25*uOn);
        col += mix(vec3(1.,.4,.9), uTint, .6)*smoothstep(10.2,11.,d)*1.2;
        gl_FragColor = vec4(col,1.);
      }`
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R_ARENA, 96), floorMat);
  floor.rotation.x = -Math.PI/2; world.add(floor);
  const shadowCatcher = new THREE.Mesh(new THREE.CircleGeometry(R_ARENA, 96), new THREE.ShadowMaterial({ opacity:0.32 }));
  shadowCatcher.rotation.x = -Math.PI/2; shadowCatcher.position.y = 0.01; shadowCatcher.receiveShadow = true; world.add(shadowCatcher);
  anim.push((t,dt)=>{ floorMat.uniforms.uTime.value = t; floorMat.uniforms.uSpin.value += dt*2.066*beat.spin; floorMat.uniforms.uBass.value = beat.bass; floorMat.uniforms.uOn.value = beat.on; });

  // Rand
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R_ARENA+0.3, 0.45, 16, 128), new THREE.MeshStandardMaterial({ color:'#e9eeff', metalness:0.7, roughness:0.25 }));
  rim.rotation.x = Math.PI/2; rim.position.y = 0.2; world.add(rim);
  const rimGlow = new THREE.Mesh(new THREE.TorusGeometry(R_ARENA+0.3, 0.12, 8, 128), glowMat(2.6,1,3)); rimGlow.rotation.x = Math.PI/2; rimGlow.position.y = 0.62; world.add(rimGlow);

  // Glaskuppel
  const DR = R_ARENA+0.6, T0 = 0.16;
  const domeMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, uniforms:{ uTime:{value:0}, uBass:{value:0}, uA:{value:1}, uTint:{value:new THREE.Color(0.75,0.45,1.3)} },
    vertexShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime, uBass, uA; uniform vec3 uTint;
      void main(){
        vec3 v = normalize(vW-cameraPosition);
        float fr = clamp(1.-abs(dot(v,normalize(vN))),0.,1.); fr = fr*fr*fr;
        float lu = abs(fract(vUv.x*32.)-.5), lv = abs(fract(vUv.y*6.)-.5);
        float line = max(smoothstep(.45,.5,lu), smoothstep(.44,.5,lv));
        float sweep = smoothstep(.97,1.,sin(vUv.y*6.-uTime*0.8+vUv.x*12.566))*0.5;
        vec3 col = (vec3(.55,.75,1.)*(0.1+fr*0.7) + mix(vec3(.85,.8,1.25), uTint, .55)*line*(0.5+sweep+uBass*0.3))*uA;
        float a = clamp(0.015 + fr*0.2 + line*(0.1+uBass*0.05), 0., 1.)*uA;
        gl_FragColor = vec4(col, a);
      }`
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(DR, 96, 32, 0, Math.PI*2, T0, Math.PI/2-T0), domeMat);
  dome.scale.y = 0.72; dome.renderOrder = 5; world.add(dome);
  anim.push(t=>{ domeMat.uniforms.uTime.value = t; domeMat.uniforms.uBass.value = beat.bass*beat.on; });
  const ribMat = new THREE.MeshStandardMaterial({ color:'#dfe6ff', metalness:0.7, roughness:0.3, transparent:true });
  for(let i=0;i<8;i++){
    const a = (i+0.5)/8*Math.PI*2, pts=[];
    for(let k=0;k<=16;k++){ const th = T0+(Math.PI/2-T0)*k/16; pts.push(V(Math.sin(th)*Math.cos(a)*DR, Math.cos(th)*DR*0.72, Math.sin(th)*Math.sin(a)*DR)); }
    world.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.07, 6), ribMat));
  }
  // Aufhängung oben für die Discokugel
  const topY = Math.cos(T0)*DR*0.72;
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.035,0.035, topY-7.6, 6), ribMat); cable.position.y = (topY+7.6)/2; world.add(cable);

  // Discokugel mit Lichtkegeln
  const ballGeo = new THREE.IcosahedronGeometry(0.72, 2);
  const ball = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({ color:'#e8ecff', metalness:1, roughness:0.12, flatShading:true, envMapIntensity:1.6 }));
  ball.position.y = 7.6; ball.castShadow = true; world.add(ball);
  const ballGlow = new THREE.Mesh(new THREE.SphereGeometry(0.9, 24, 16), new THREE.MeshBasicMaterial({ color:new THREE.Color(1.2,0.8,2), transparent:true, opacity:0.12, depthWrite:false, blending:THREE.AdditiveBlending }));
  ballGlow.position.copy(ball.position); world.add(ballGlow);
  const beams = new THREE.Group(); beams.position.copy(ball.position); world.add(beams);
  const beamCols = ['#ff5fa2','#3fd0ff','#ffcc33','#7cff6b','#b18cff','#ff8a3d'];
  const beamMats = beamCols.map((c,i)=>{
    const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(c).multiplyScalar(1.4), transparent:true, opacity:0.12, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.5, 9, 24, 1, true), mat);
    cone.geometry.translate(0, -4.5, 0);
    const piv = new THREE.Group(); piv.rotation.y = i/6*Math.PI*2; cone.rotation.x = 0.55; piv.add(cone); beams.add(piv);
    // Lichtfleck auf dem Boden
    return mat;
  });
  const spots = beamCols.map(c=>{
    const m = new THREE.Mesh(new THREE.CircleGeometry(1.7, 32), new THREE.MeshBasicMaterial({ color:new THREE.Color(c).multiplyScalar(1.2), transparent:true, opacity:0.2, depthWrite:false, blending:THREE.AdditiveBlending }));
    m.rotation.x = -Math.PI/2; m.position.y = 0.03; world.add(m); return m;
  });
  anim.push((t,dt)=>{
    beat.phase += dt*(0.25 + beat.on*0.9*beat.spin);
    ball.rotation.y = beat.phase*0.8; ballGlow.material.opacity = 0.04 + beat.on*(0.04+beat.high*0.1);
    beams.rotation.y = beat.phase;
    beamMats.forEach((m,i)=>{ m.opacity = beat.on*(0.03 + (i%2 ? beat.mid : beat.bass)*0.05); });
    spots.forEach((s,i)=>{
      // Kegel zeigt mit 0.55 rad nach außen → Fleck liegt bei tan(0.55)*Höhe
      const a = beams.rotation.y + i/6*Math.PI*2, r = Math.tan(0.55)*7.6;
      s.position.x = Math.sin(a)*r; s.position.z = Math.cos(a)*r;
      s.material.opacity = beat.on*(0.06 + (i%2 ? beat.mid : beat.bass)*0.1);
    });
  });

  // Equalizer-Säulen am Rand
  const EQ = 36, eqGeo = new THREE.BoxGeometry(0.42, 1, 0.42); eqGeo.translate(0, 0.5, 0);
  const eq = [];
  for(let i=0;i<EQ;i++){
    const a = i/EQ*Math.PI*2;
    if([0.25,0.75,1.25,1.75].some(k=>Math.abs(Math.atan2(Math.sin(a-k*Math.PI), Math.cos(a-k*Math.PI))) < 0.16)){ eq.push(null); continue; }   // Platz für die Boxen
    const c = new THREE.Color().setHSL(i/EQ, 0.8, 0.55).multiplyScalar(1.25);
    const m = new THREE.Mesh(eqGeo, new THREE.MeshBasicMaterial({ color:c }));
    m.position.set(Math.cos(a)*9.9, 0.05, Math.sin(a)*9.9); m.scale.y = 0.1; world.add(m);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.32,0.38,0.12,12), new THREE.MeshStandardMaterial({ color:'#2a2a55', metalness:0.6, roughness:0.4 }));
    foot.position.copy(m.position); world.add(foot);
    eq.push(m);
  }

  // Laufbahn: leuchtender Ring mit Pfeilen in Laufrichtung (bewegen sich nur mit der Musik)
  const trackMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{ uR:{value:6}, uW:{value:0.85}, uN:{value:24}, uPhase:{value:0}, uOn:{value:0}, uDir:{value:1} },
    vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; uniform float uR, uW, uN, uPhase, uOn, uDir;
      void main(){
        float d = length(vW.xz), rr = (d-uR)/uW;            // -1 … 1 quer zum Laufband
        if(abs(rr)>1.) discard;
        float ang = atan(vW.z, vW.x)/6.28318;
        float u = fract(uDir*ang*uN - abs(rr)*0.45 - uPhase);
        float chev = smoothstep(0.0,0.06,u)*(1.-smoothstep(0.16,0.24,u));
        float edges = smoothstep(0.8,0.92,abs(rr))*(1.-smoothstep(0.96,1.,abs(rr)));
        vec3 col = vec3(.55,.85,1.4)*edges*0.9 + vec3(1.,.5,1.3)*chev*(0.18+0.4*uOn)*(1.-smoothstep(.8,.95,abs(rr)));
        gl_FragColor = vec4(col, 1.);
      }`
  });
  const track = new THREE.Mesh(new THREE.CircleGeometry(R_ARENA-0.5, 128), trackMat);
  track.rotation.x = -Math.PI/2; track.position.y = 0.02; world.add(track);

  // ===== Disco-Deko =====
  const tint = new THREE.Color(0.75,0.45,1.3), tintTo = tint.clone();
  const holoMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide,
    uniforms:{ uTime:{value:0}, uA:{value:1}, uCol:{value:new THREE.Color(0.35,1.3,1.8)} },
    vertexShader:`varying vec3 vW; varying vec3 vN; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; varying vec3 vN; uniform float uTime, uA; uniform vec3 uCol;
      void main(){
        vec3 v = normalize(vW-cameraPosition);
        float fr = 1.-abs(dot(v,normalize(vN)));
        float scan = 0.55 + 0.45*step(0.45, fract(vW.y*9. - uTime*1.6));
        float flick = 0.9 + 0.1*sin(uTime*37.)*sin(uTime*13.);
        gl_FragColor = vec4(uCol*(0.16 + fr*fr*0.75)*scan*flick*uA, 1.);
      }`
  });
  // Holo-DJ-Roboter über der Mitte (nickt im Takt, dreht sich langsam, damit ihn jeder sieht)
  const dj = new THREE.Group(); dj.position.y = 4.35; world.add(dj);
  const djDisc = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.05, 8, 64), holoMat); djDisc.rotation.x = Math.PI/2; dj.add(djDisc);
  const desk = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.62, 0.9), holoMat); desk.position.set(0, 0.31, 0.55); dj.add(desk);
  const plates = [-0.55, 0.55].map(x=>{ const g = new THREE.Mesh(new THREE.CylinderGeometry(0.36,0.36,0.05,24), holoMat); g.position.set(x, 0.66, 0.55); dj.add(g);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04,0.03,0.4), holoMat); arm.position.set(0.25,0.06,0.1); arm.rotation.y = 0.4; g.add(arm); return g; });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.95, 16), holoMat); torso.position.set(0, 0.8, -0.15); dj.add(torso);
  const headPiv = new THREE.Group(); headPiv.position.set(0, 1.3, -0.15); dj.add(headPiv);
  const headM = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.56, 0.62), holoMat); headM.position.y = 0.3; headPiv.add(headM);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.05), glowMat(2.6,0.6,2.0)); visor.position.set(0, 0.32, 0.32); headPiv.add(visor);
  const phones = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.06, 8, 24, Math.PI), holoMat); phones.position.y = 0.32; headPiv.add(phones);
  const ant = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), glowMat(2.6,0.6,2.0)); ant.position.y = 0.78; headPiv.add(ant);
  const arms = [-1,1].map(sd=>{ const piv = new THREE.Group(); piv.position.set(sd*0.5, 1.15, -0.15); dj.add(piv);
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.7, 0.16), holoMat); a.position.y = -0.33; piv.add(a); piv.rotation.x = -0.9; return piv; });
  let djA = 1;
  anim.push((t,dt)=>{
    holoMat.uniforms.uTime.value = t; holoMat.uniforms.uA.value = djA;
    visor.visible = ant.visible = djA>0.3;
    dj.rotation.y += dt*0.35;
    dj.position.y = 4.35 + Math.sin(t*1.3)*0.08;
    const bob = Math.abs(Math.sin(Math.PI*beat.pos))*beat.on;
    headPiv.rotation.x = 0.05 + bob*0.32;
    plates.forEach((g,i)=>g.rotation.y += dt*(2 + beat.on*5)*(i?1:-1));
    arms[0].rotation.x = -0.9 + Math.sin(t*9)*0.12*beat.on;                          // kratzt auf der Platte
    arms[1].rotation.x = beat.cheer>0.1 ? -2.8 + Math.sin(t*10)*0.3 : -0.9 - bob*0.9*beat.on;   // pumpt im Takt
  });

  // Vier große Boxen am Rand (Membranen pumpen mit dem Bass) + Laser
  const SPK_A = [0.25,0.75,1.25,1.75].map(k=>k*Math.PI);
  const spkMat = new THREE.MeshStandardMaterial({ color:'#1d1e3c', metalness:0.6, roughness:0.35 });
  const ringMats = [];
  const woofers = [];
  const lasers = [];
  SPK_A.forEach((a,si)=>{
    const g = new THREE.Group(); g.position.set(Math.cos(a)*10.35, 0, Math.sin(a)*10.35); g.lookAt(0, 0, 0); world.add(g);
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.6, 0.95), spkMat); box.position.y = 1.3; box.castShadow = true; g.add(box);
    const rm = glowMat(0.75,0.45,1.3); ringMats.push(rm);
    [[0.75,0.48],[1.85,0.34]].forEach(([y,r])=>{
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.045, 8, 32), rm); ring.position.set(0, y, 0.49); g.add(ring);
      const cone = new THREE.Mesh(new THREE.SphereGeometry(r*0.92, 20, 10, 0, Math.PI*2, 0, Math.PI/2), new THREE.MeshStandardMaterial({ color:'#0d0d1e', metalness:0.3, roughness:0.6 }));
      cone.rotation.x = Math.PI/2; cone.position.set(0, y, 0.46); cone.scale.y = 0.25; g.add(cone); woofers.push({ cone, k:r });
    });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 1.05), rm); top.position.y = 2.64; g.add(top);
    // zwei Laser pro Box
    for(let j=0;j<2;j++){
      const col = ['#ff3d6e','#3dffb0','#4fc8ff','#ffd23f'][(si+j*2)%4];
      const lm = new THREE.MeshBasicMaterial({ color:new THREE.Color(col).multiplyScalar(2), transparent:true, opacity:0, depthWrite:false, blending:THREE.AdditiveBlending });
      const geo = new THREE.CylinderGeometry(0.022, 0.022, 9, 5, 1, true); geo.translate(0, 4.5, 0);
      const l = new THREE.Mesh(geo, lm); l.position.set(Math.cos(a)*10.1, 2.7, Math.sin(a)*10.1); world.add(l);
      lasers.push({ l, lm, a, ph:si*1.7 + j*3.1 });
    }
  });
  const _up = V(0,1,0), _dir = V(0,0,0);
  anim.push((t,dt)=>{
    woofers.forEach(w=>{ w.cone.scale.y = 0.25 + beat.bass*0.5*beat.on; });
    lasers.forEach(L=>{
      const s = t*(0.45 + beat.spin*0.25) + L.ph;
      _dir.set(-Math.cos(L.a)*7 + Math.cos(s)*4.5, 5.2 + Math.sin(s*1.3)*1.2, -Math.sin(L.a)*7 + Math.sin(s)*4.5).normalize();
      L.l.quaternion.setFromUnitVectors(_up, _dir);
      L.lm.opacity = beat.laser*(0.18 + beat.high*0.5);
      L.l.visible = L.lm.opacity > 0.01;
    });
  });
  // Equalizer-Säulen vor den Boxen weglassen
  const nearSpeaker = a => SPK_A.some(s=>Math.abs(Math.atan2(Math.sin(a-s), Math.cos(a-s))) < 0.16);

  // weiche Nebelschwaden am Boden
  const fogTex = canvasTex(128,128,(g,w,h)=>{ const gr = g.createRadialGradient(64,64,0,64,64,64); gr.addColorStop(0,'rgba(255,255,255,1)'); gr.addColorStop(0.5,'rgba(255,255,255,.35)'); gr.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0,0,w,h); });
  const fogs = [];
  for(let i=0;i<7;i++){
    const m = new THREE.SpriteMaterial({ map:fogTex, color:tint.clone(), transparent:true, opacity:0, depthWrite:false, blending:THREE.AdditiveBlending });
    const sp = new THREE.Sprite(m); sp.scale.set(6.5, 2.6, 1); world.add(sp);
    fogs.push({ sp, m, a:i/7*Math.PI*2, r:6 + (i%3)*1.4, ph:i*1.9 });
  }
  anim.push((t,dt)=>{
    fogs.forEach(f=>{ const a = f.a + t*0.05; f.sp.position.set(Math.cos(a)*f.r, 0.55 + Math.sin(t*0.4+f.ph)*0.15, Math.sin(a)*f.r);
      f.m.color.copy(tint); f.m.opacity = 0.035 + beat.on*0.035; });
  });

  // Zuschauer-Roboter auf einem Ring draußen hinter dem Glas
  const ringPlat = new THREE.Mesh(new THREE.CylinderGeometry(15.2, 14.6, 1.2, 96, 1, true), new THREE.MeshStandardMaterial({ color:'#b7bfe6', metalness:0.55, roughness:0.35, side:THREE.DoubleSide }));
  ringPlat.position.y = -0.62; world.add(ringPlat);
  const ringTop = new THREE.Mesh(new THREE.RingGeometry(12.3, 15.2, 96), new THREE.MeshStandardMaterial({ color:'#d7dcf6', metalness:0.5, roughness:0.4 }));
  ringTop.rotation.x = -Math.PI/2; ringTop.position.y = -0.03; ringTop.receiveShadow = true; world.add(ringTop);
  const ringLed = new THREE.Mesh(new THREE.TorusGeometry(15.2, 0.07, 6, 160), glowMat(0.75,0.45,1.3)); ringLed.rotation.x = Math.PI/2; world.add(ringLed);
  const fanBody = new THREE.CapsuleGeometry(0.26, 0.38, 4, 10), fanHead = new THREE.SphereGeometry(0.25, 14, 10), fanEye = new THREE.BoxGeometry(0.3, 0.07, 0.04);
  const fanHeadMat = new THREE.MeshStandardMaterial({ color:'#eef1ff', metalness:0.4, roughness:0.35 });
  const eyeMat = glowMat(0.6,1.8,2.2);
  const fans = [];
  const NF = 26;
  for(let i=0;i<NF;i++){
    const a = (i+0.5)/NF*Math.PI*2;
    if(SPK_A.some(s=>Math.abs(Math.atan2(Math.sin(a-s), Math.cos(a-s))) < 0.05)) continue;
    const r = 13.3 + (i%2)*0.9;
    const g = new THREE.Group(); g.position.set(Math.cos(a)*r, 0, Math.sin(a)*r); g.lookAt(0, 0, 0); world.add(g);
    const b = new THREE.Mesh(fanBody, new THREE.MeshStandardMaterial({ color:new THREE.Color().setHSL(i/NF, 0.65, 0.58), metalness:0.3, roughness:0.4 }));
    b.position.y = 0.45; b.castShadow = true; g.add(b);
    const h = new THREE.Mesh(fanHead, fanHeadMat); h.position.y = 1.05; g.add(h);
    const e = new THREE.Mesh(fanEye, eyeMat); e.position.set(0, 1.07, 0.23); g.add(e);
    const armG = new THREE.BoxGeometry(0.09, 0.42, 0.09); armG.translate(0, 0.2, 0);
    const al = new THREE.Mesh(armG, b.material), ar = new THREE.Mesh(armG, b.material);
    al.position.set(-0.32, 0.65, 0); ar.position.set(0.32, 0.65, 0); g.add(al, ar);
    fans.push({ g, al, ar, off:Math.random(), sc:0.9 + Math.random()*0.25 });
    g.scale.setScalar(fans[fans.length-1].sc);
  }
  anim.push((t,dt)=>{
    fans.forEach(f=>{
      const hop = Math.abs(Math.sin(Math.PI*(beat.pos + f.off*0.5)));
      f.g.position.y = hop*(0.04 + beat.on*0.16 + beat.cheer*0.55);
      const up = Math.min(1, beat.cheer + beat.on*0.35*hop);
      f.al.rotation.z = THREE.MathUtils.lerp(Math.PI-0.15, 0.4, up) + (beat.cheer>0.2 ? Math.sin(t*12+f.off*6)*0.3 : 0);
      f.ar.rotation.z = -f.al.rotation.z;
    });
  });

  // Holo-Werbetafeln draußen
  const boards = [['NEUSTADT','#3fd0ff'],['SKYNEST PARTY','#ff5fa2'],['DISCO 2099','#ffd23f']].map(([txt,col],i)=>{
    const tex = canvasTex(1024, 256, (g,w,h)=>{
      g.strokeStyle = col; g.lineWidth = 10; g.globalAlpha = 0.85; g.beginPath(); g.roundRect(14,14,w-28,h-28,40); g.stroke();
      g.globalAlpha = 1; g.fillStyle = col; g.font = '900 120px Unbounded, Rubik, Arial Black, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = col; g.shadowBlur = 30; g.fillText(txt, w/2, h/2+6);
      g.globalAlpha = 0.18; g.fillStyle = '#fff'; for(let y=0;y<h;y+=8) g.fillRect(0,y,w,2);
    });
    const m = new THREE.MeshBasicMaterial({ map:tex, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide, opacity:0.85 });
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), m);
    const a = (i/3)*Math.PI*2 + 0.5;
    pl.position.set(Math.cos(a)*20, 7.5 + i*0.6, Math.sin(a)*20); pl.lookAt(0, 6, 0); world.add(pl);
    return { m, ph:i*2.3 };
  });
  anim.push(t=>{ boards.forEach(b=>{ b.m.opacity = 0.7 + Math.sin(t*1.7+b.ph)*0.08 + (Math.sin(t*31+b.ph*7)>0.97 ? -0.4 : 0); }); });

  anim.push((t,dt)=>{
    tint.lerp(tintTo, 1-Math.exp(-dt*(beat.snap ? 30 : 4))); beat.snap = false;
    floorMat.uniforms.uTint.value.copy(tint);
    domeMat.uniforms.uTint.value.copy(tint);
    rimGlow.material.color.copy(tint).multiplyScalar(2.6);
    ringLed.material.color.copy(tint).multiplyScalar(1.8);
    ringMats.forEach(m=>m.color.copy(tint).multiplyScalar(1.4 + beat.bass*1.6*beat.on));
  });

  // Licht
  scene.add(new THREE.HemisphereLight('#fff1e0', '#6c5a8c', 1.15));
  const sun = new THREE.DirectionalLight('#fff0dc', 2.4);
  sun.position.set(-14, 28, 12); sun.castShadow = true; sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-14, right:14, top:14, bottom:-14, near:5, far:70 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const rimL = new THREE.DirectionalLight('#c9a8ff', 0.7); rimL.position.set(18,14,-22); scene.add(rimL);
  const discoLight = new THREE.PointLight('#ff7ad8', 0, 22, 1.4); discoLight.position.set(0, 6, 0); scene.add(discoLight);

  let lastT = 0;
  function update(t, dt){
    city.update(t, dt);
    anim.forEach(f=>f(t,dt));
    discoLight.intensity = beat.on*(1.2 + beat.bass*5);
    discoLight.color.copy(tint).multiplyScalar(0.8);
    lastT = t;
  }
  /** Equalizer mit Frequenzdaten füttern (oder null = Ruhe). */
  function feed(bins, dt){
    let bass=0, mid=0, high=0;
    if(bins){
      for(let i=1;i<5;i++) bass += bins[i]; bass /= 4*255;
      for(let i=6;i<18;i++) mid += bins[i]; mid /= 12*255;
      for(let i=20;i<40;i++) high += bins[i]; high /= 20*255;
    }
    beat.bass += (bass-beat.bass)*Math.min(1, dt*18);
    beat.mid += (mid-beat.mid)*Math.min(1, dt*14);
    beat.high += (high-beat.high)*Math.min(1, dt*14);
    for(let i=0;i<EQ;i++){
      if(!eq[i]) continue;
      const k = Math.min(EQ/2, i<EQ/2 ? i : EQ-i);         // gespiegelt: tiefe Töne vorne
      const v = bins ? bins[2 + Math.floor(k*1.6)]/255 : 0;
      const h = 0.15 + Math.pow(v, 1.3)*3.6;
      eq[i].scale.y += (h - eq[i].scale.y)*Math.min(1, dt*(h>eq[i].scale.y ? 25 : 7));
    }
  }
  // Sperre um die Pods: leuchtender Zaun aus Licht, fällt beim Musikstopp weg
  const fenceMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending,
    uniforms:{ uTime:{value:0}, uA:{value:1} },
    vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec2 vUv; uniform float uTime, uA;
      void main(){
        float stripes = smoothstep(.35,.5,abs(fract(vUv.x*90.+vUv.y*1.5-uTime*0.6)-.5));
        float fade = (1.-vUv.y);
        float top = smoothstep(.9,1.,vUv.y)*0.0 + smoothstep(.0,.08,vUv.y)*0.;
        vec3 col = vec3(.4,.85,1.5)*(0.4+stripes*0.9)*fade + vec3(.6,1.,1.6)*smoothstep(.97,1.,1.-vUv.y)*1.2;
        gl_FragColor = vec4(col*uA, 1.);
      }`
  });
  const fence = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.9, 128, 1, true), fenceMat);
  fence.position.y = 0.45; world.add(fence);
  anim.push(t=>{ fenceMat.uniforms.uTime.value = t; });

  function setTrack(rIn, rOut, phase, on, fenceA, dir=1){
    trackMat.uniforms.uDir.value = dir;
    const mid = (rIn+rOut)/2, half = (rOut-rIn)/2;
    trackMat.uniforms.uR.value = mid; trackMat.uniforms.uW.value = half;
    trackMat.uniforms.uN.value = Math.max(10, Math.round(mid*2*Math.PI/1.6)); trackMat.uniforms.uPhase.value = phase; trackMat.uniforms.uOn.value = on;
    fence.scale.set(Math.max(0.3,rIn-0.55), 1, Math.max(0.3,rIn-0.55)); fenceMat.uniforms.uA.value = fenceA; fence.visible = fenceA>0.01;
  }
  /** Kuppel durchsichtiger machen (0…1), z. B. wenn weit herausgezoomt ist */
  function setDome(a, ribs){ domeMat.uniforms.uA.value = a; ribMat.opacity = ribs; ribMat.depthWrite = ribs>0.9; djA = ribs>0.9 ? 1 : 0.18; }
  /** Grundfarbe des Lichts (Phasen: blau / bunt / grün / gold). snap = sofort umschalten. */
  function setMood(col, snap){ tintTo.copy(col); if(snap) beat.snap = true; }
  return { scene, update, feed, setTrack, setDome, setMood, beat, sun, world };
}

// ---------- Sitz-Pod ----------
const seatGeo = {};
function buildSeat(){
  if(!seatGeo.base){
    seatGeo.base = new THREE.CylinderGeometry(0.5, 0.62, 0.4, 36);
    seatGeo.ring = new THREE.TorusGeometry(0.55, 0.05, 8, 48);
    seatGeo.cush = new THREE.SphereGeometry(0.56, 36, 18);
    seatGeo.foot = new THREE.CircleGeometry(0.95, 36);
    seatGeo.button = new THREE.SphereGeometry(0.08, 12, 8);
  }
  const g = new THREE.Group();
  const base = new THREE.Mesh(seatGeo.base, new THREE.MeshPhysicalMaterial({ color:'#f1f3ff', roughness:0.3, metalness:0.1, clearcoat:0.8 }));
  base.position.y = 0.2; base.castShadow = true; base.receiveShadow = true; g.add(base);
  const ringMat = glowMat(0.8,2.2,3.2);
  const ring = new THREE.Mesh(seatGeo.ring, ringMat); ring.rotation.x = Math.PI/2; ring.position.y = 0.4; g.add(ring);
  const cushMat = new THREE.MeshPhysicalMaterial({ color:'#a678ff', roughness:0.45, clearcoat:0.6, sheen:1, sheenColor:new THREE.Color('#ffc6f0') });
  const cush = new THREE.Mesh(seatGeo.cush, cushMat); cush.scale.set(1, 0.34, 1); cush.position.y = 0.47; cush.castShadow = true; g.add(cush);
  const btn = new THREE.Mesh(seatGeo.button, new THREE.MeshStandardMaterial({ color:'#7a4fd6', roughness:0.5 })); btn.position.y = 0.66; btn.scale.y = 0.5; g.add(btn);
  const footMat = glowMat(0.8,2.2,3.2,{ transparent:true, opacity:0.22, depthWrite:false, blending:THREE.AdditiveBlending });
  const foot = new THREE.Mesh(seatGeo.foot, footMat); foot.rotation.x = -Math.PI/2; foot.position.y = 0.025; g.add(foot);
  g.scale.setScalar(SEAT_SCALE);
  return { group:g, ringMat, footMat, cushMat };
}

// ---------- Goldener Thron fürs Finale ----------
function buildThrone(){
  const s = buildSeat();
  const gold = new THREE.MeshPhysicalMaterial({ color:'#ffc93d', metalness:1, roughness:0.22, clearcoat:1 });
  s.group.children.forEach(m=>{ if(m.material && m.material.type==='MeshPhysicalMaterial' && m.material!==s.cushMat) m.material = gold; });
  s.cushMat.color.set('#d4243f'); s.cushMat.sheenColor.set('#ffb3c0');
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 1.25, 36, 1, true, Math.PI*0.6, Math.PI*0.8), gold);
  back.position.y = 1.05; back.material.side = THREE.DoubleSide; s.group.add(back);
  const spikes = [];
  for(let i=0;i<5;i++){
    const a = Math.PI*0.6 + (i+0.5)/5*Math.PI*0.8;
    const sp = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 8), gold); sp.position.set(Math.sin(a)*0.62, 1.82, Math.cos(a)*0.62); s.group.add(sp);
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), glowMat(2.4, 0.5, 1.4)); gem.position.copy(sp.position).setY(1.98); s.group.add(gem); spikes.push(gem);
  }
  s.ringMat.color.setRGB(2.4,1.7,0.5); s.footMat.color.setRGB(2.4,1.7,0.5);
  s.throne = true;
  return s;
}
// Krone für den Sieger
function buildCrown(){
  const g = new THREE.Group();
  const gold = new THREE.MeshPhysicalMaterial({ color:'#ffd23f', metalness:1, roughness:0.2, clearcoat:1, emissive:'#7a4b00', emissiveIntensity:0.5 });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.16, 24, 1, true), gold); band.material.side = THREE.DoubleSide; g.add(band);
  for(let i=0;i<6;i++){
    const a = i/6*Math.PI*2;
    const sp = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 6), gold); sp.position.set(Math.cos(a)*0.28, 0.18, Math.sin(a)*0.28); g.add(sp);
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), glowMat(...[[2.4,0.4,0.6],[0.4,1.6,2.4],[0.5,2.2,0.7]][i%3])); gem.position.set(Math.cos(a)*0.3, 0.02, Math.sin(a)*0.3); g.add(gem);
  }
  return g;
}
// schwebendes Tasten-Symbol über dem Sitz („Leertaste“ / „Enter“ / „Sitzen“)
function keyTex(label){
  return canvasTex(256, 96, (g,w,h)=>{
    g.fillStyle = 'rgba(10,14,40,.85)'; g.strokeStyle = '#ffffff'; g.lineWidth = 6;
    g.beginPath(); g.roundRect(6,6,w-12,h-12,22); g.fill(); g.stroke();
    g.fillStyle = '#ffffff'; g.font = '800 40px Rubik, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, w/2, h/2+2);
  });
}

// ---------- CSS ----------
const CSS = `
.mg .hidden{display:none!important}
.mg{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.mg .mg-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,820px)}
.mg .mg-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);
  background:linear-gradient(180deg,#ffe066,#ff8a3d 55%,#ff5fa2);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 14px rgba(255,95,162,.5))}
.mg .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.mg .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);font-size:13px;font-weight:600;transition:opacity .3s,transform .3s,border-color .2s}
.mg .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.mg .mg-chip.seat{border-color:#7cff6b;background:rgba(20,70,40,.7)}
.mg .mg-chip.out{opacity:.4;text-decoration:line-through}
.mg .mg-status{font-weight:700;font-size:15px;padding:6px 16px;border-radius:99px;background:rgba(8,12,34,.55);border:1px solid rgba(255,255,255,.14)}
.mg .mg-banner{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;
  font-size:clamp(30px,7vw,84px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);white-space:pre-line;width:96vw}
.mg .mg-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:10px;opacity:.9}
.mg .mg-banner.pop{animation:mgPop .5s cubic-bezier(.2,1.6,.4,1)}
@keyframes mgPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.mg .mg-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;
  background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.18)}
.mg .mg-tag::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:6px;vertical-align:1px}
.mg .mg-tag.you{border-color:#ffd23f}
.mg .mg-tag.seat{background:rgba(20,80,40,.8);border-color:#7cff6b}
.mg .mg-tag.seat::after,.mg .mg-chip.seat span::after{content:" ✓";color:#7cff6b;font-weight:900}
.mg .mg-flash{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 180px 50px var(--fc,#3dff7a)}
.mg .mg-flash.on{animation:mgFlash 1s ease-out}
@keyframes mgFlash{0%{opacity:1}100%{opacity:0}}
.mg .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#b9c4e6;background:rgba(8,12,34,.5);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.mg .mg-sit{position:absolute;right:20px;bottom:20px;width:110px;height:110px;border-radius:50%;border:2px solid rgba(255,255,255,.35);background:radial-gradient(circle at 50% 35%,rgba(166,120,255,.75),rgba(60,30,120,.8));
  display:grid;place-items:center;font-family:Unbounded,sans-serif;font-weight:700;font-size:14px;pointer-events:auto;touch-action:none;color:#fff}
.mg .mg-remp{right:138px;bottom:24px;width:80px;height:80px;font-size:11px;background:radial-gradient(circle at 50% 35%,rgba(255,150,90,.75),rgba(120,50,20,.8))}
.mg .mg-sit:active{transform:scale(.94)}
.mg .mg-stick{position:absolute;left:24px;bottom:24px;width:130px;height:130px;border-radius:50%;background:rgba(8,12,34,.4);border:2px solid rgba(255,255,255,.2);pointer-events:auto;touch-action:none}
.mg .mg-stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.35)}
.mg .mg-result{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,8,24,.55);backdrop-filter:blur(4px);pointer-events:auto}
.mg .mg-card{width:min(92vw,420px);background:rgba(16,22,48,.92);border:1px solid rgba(170,200,255,.25);border-radius:22px;padding:22px}
.mg .mg-card h2{margin:0 0 12px;font-family:Unbounded,sans-serif;font-size:22px}
.mg .mg-card ol{margin:0 0 16px;padding:0;list-style:none;display:grid;gap:6px}
.mg .mg-card li{display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:12px;background:rgba(255,255,255,.06);font-weight:600}
.mg .mg-card li b{font-family:Unbounded,sans-serif;width:28px}
.mg .mg-card li i{width:10px;height:10px;border-radius:50%;background:var(--c)}
.mg .mg-card li:first-child{background:linear-gradient(90deg,rgba(255,210,63,.35),rgba(255,255,255,.05))}
.mg .mg-btns{display:flex;gap:10px}
.mg .mg-btns button{flex:1;min-height:46px;border-radius:14px;border:1px solid rgba(170,200,255,.3);background:rgba(255,255,255,.1);font-weight:700;color:#fff}
.mg .mg-btns button.main{background:linear-gradient(180deg,#ffd23f,#ff8a3d);color:#2a1300;border:0}
@media (max-width:700px){ .mg .mg-top{top:70px} .mg .mg-chip{font-size:11px;padding:3px 8px} .mg .mg-help{display:none} }
@media (pointer:coarse){ .mg .mg-help{display:none} }
`;

// Lichtstimmung je Phase
const MOOD = {
  calm:new THREE.Color(0.3,0.6,1.5),      // Vorbereitung: ruhiges Blau
  party:[new THREE.Color(1.0,0.3,1.6), new THREE.Color(1.6,0.35,0.85), new THREE.Color(0.25,1.35,1.45)],   // Musik: Lila / Pink / Türkis
  go:new THREE.Color(0.3,1.9,0.55),       // Musik aus: Grün
  gold:new THREE.Color(1.9,1.3,0.32),     // Finale
};
// ---------- Das Minispiel ----------
export class MusicalSeats {
  constructor({ getVolume }={}){
    this.arena = buildArena();
    this.scene = this.arena.scene;
    this.music = new PartyMusic(getVolume);
    this.sfx = new Sfx(getVolume);
    this.players = []; this.seats = []; this.fx = [];
    this.keys = new Set(); this.presses = []; this.rempler = [];
    this.touch = { x:0, z:0, active:false };
    this.camPos = V(0, 26, 22); this.camLook = V(0, 0, 0.5);
    this._v = V(0,0,0); this._w = V(0,0,0);
    this.bandIn = this.bandInCur = 6; this.bandOut = this.bandOutCur = 9; this.trackPhase = 0; this.fenceA = 1; this.conv = 0; this.dir = 1;
    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea')) return;
      if(this.phase==='end' && e.target.closest?.('button')) return;   // Ergebnis-Knöpfe
      const k = e.code;
      if(e.type==='keydown'){
        if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(k) && this.active) e.preventDefault();
        if(!e.repeat){
          const two = this.players.some(o=>o.m.human===1);
          if(k==='Space') this.presses.push(0);
          if(k==='Enter' || k==='NumpadEnter') this.presses.push(two ? 1 : 0);
          if(k==='KeyE') this.rempler.push(0);
          if(k==='ShiftRight') this.rempler.push(two ? 1 : 0);
        }
        this.keys.add(k);
      } else this.keys.delete(k);
    };
    // Maus: in Third Person dreht die Maus die Kamera (Zeiger wird beim ersten Klick ins Bild gefangen)
    this.camYaw = 0; this.camPitch = 0.45;
    // Mausrad (Handy: zwei Finger): von der Ego-Perspektive bis 20 m hinter der Figur
    this.zoom = createZoom({ key:'jerusalem', start:6.2, max:20, aktiv:()=>this.active && this._thirdActive() });
    this._onMouse = e=>{
      if(!this.active || e.target.closest?.('button,select,input,.mg-result,.mg-stick,.mg-sit,#setup')) return;
      if(e.type==='mousemove'){
        this._mx = e.clientX/innerWidth; this._my = e.clientY/innerHeight;
        // Umschauen mit der Maus: klappt auch ohne Klick/Zeigerfang (z. B. in der Vorschau)
        {
          const mx = THREE.MathUtils.clamp(e.movementX, -120, 120), my = THREE.MathUtils.clamp(e.movementY, -120, 120);
          this.camYaw -= mx*0.0028; this.camPitch = THREE.MathUtils.clamp(this.camPitch + my*0.0022, -0.5, 1.2);
        }
        return;
      }
      if(e.button!==0) return;
      this.rempler.push(0);
      if(this._thirdActive() && !document.pointerLockElement){ try{ const el = document.body; const r = el.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ el.requestPointerLock(); }catch(e2){} }); }catch(err){} }
    };
    this.active = false;
  }

  _thirdActive(){ return !this.players.some(q=>q.m.human===1) && this.players.some(q=>q.m.human===0); }
  /** Wem die Kamera folgt: der eigenen Figur, nach dem Ausscheiden einem, der noch dabei ist */
  _ziel(){
    const me = this.players.find(q=>q.m.human===0); if(me.alive) return me;
    if(!this._folge?.alive){ const l = this.players.filter(q=>q.alive); if(l.length) this._folge = l[(Math.random()*l.length)|0]; }
    return this._folge || me;
  }
  _camFwd(){ return { x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) }; }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', onFinish, onAgain, onExit }){
    this.stop();
    this.onFinish = onFinish; this.onAgain = onAgain; this.onExit = onExit;
    this.level = BOT_LEVEL[difficulty] || BOT_LEVEL.normal;
    this.diff = difficulty;
    this.final = false; this.rfx = null; this.lastSong = -1; this.dir = 1; this.events = []; this.crown = null;
    this.active = true; this.t = 0; this.round = 0;
    this.phase = 'intro'; this.phaseT = 0; this._lastCount = -1; this._resultShown = false;
    this.out = [];
    this.music.resume();
    document.activeElement?.blur?.();
    this._buildHud();
    const order = players.slice(0, 8);
    this._djKnopf = false;
    this.nx = nxRoot(); this.leiste = geisterLeiste(this.nx); zeitlupeAus(); this.rempler = []; this._knapp = null; this._stoerer = null;
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>({ x:p.body.position.x, y:p.body.position.y+3.2, z:p.body.position.z }), sichtbar:p=>p.alive, still:p=>p.state==='seat' || p.state==='sitdown' });
    const nSeats = order.length - 1;
    this.bandIn = this.bandInCur = bandInner(nSeats); this.bandOut = this.bandOutCur = bandOuter(nSeats);
    const r0 = (this.bandIn + this.bandOut)/2;
    this.players = order.map((m,i)=>{
      const a = Math.PI/2 + i/order.length*Math.PI*2;
      const c = createCharacter(m.color);
      const body = new THREE.Group(); body.scale.setScalar(CHAR_SCALE); body.add(c.root);
      const pos = V(Math.cos(a)*r0, 0, Math.sin(a)*r0);
      body.position.copy(pos);
      c.setSkin(m.skin);
      this.scene.add(body);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.72, 40), new THREE.MeshBasicMaterial({ color:new THREE.Color(m.color).multiplyScalar(2.2), transparent:true, opacity:0.85, depthWrite:false }));
      ring.rotation.x = -Math.PI/2; this.scene.add(ring);
      const tag = document.createElement('div'); tag.className = 'mg-tag' + (hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color);
      const dot = document.createElement('i'); const nm = document.createElement('span'); nm.textContent = m.name; chip.append(dot, nm); this.hud.chips.append(chip);
      const p = {
        m, c, body, ring, tag, chip, bot:m.human==null,
        alive:true, state:'walk', a,
        pos, vel:V(0,0,0), y:0, face:0, seat:null, target:null, stunT:0, sitT:0, from:V(0,0,0),
        early:false, outT:0, moving:false, sitBlend:0,
        ai:{ react:-1, t:Math.random()*0.3, goal:pos.clone() },
        bones:null, boneCheck:0, hipY:null,
      };
      p.face = this._tangentYaw(a);
      body.rotation.y = p.face;
      return p;
    });
    // Sitze
    this.seatAngle = Math.random()*Math.PI*2;
    if(nSeats===1){ this.final = true; this._addThrone(); }
    else for(let i=0;i<nSeats;i++) this._addSeat();
    this._arrangeSeats(true);
    // Hilfe beim Hinsetzen: Ring um den nächsten freien Platz + Tasten-Symbol, sobald man nah genug ist
    const touchUI = matchMedia('(pointer:coarse)').matches;
    anzeige(()=>{ for(const p of this.players) if(hier(p)){
      const ring = new THREE.Mesh(new THREE.RingGeometry(SIT_RANGE-0.1, SIT_RANGE, 64), new THREE.MeshBasicMaterial({ color:new THREE.Color(p.m.color).multiplyScalar(2), transparent:true, opacity:0, depthWrite:false }));
      ring.rotation.x = -Math.PI/2; ring.position.y = 0.05; ring.visible = false; this.scene.add(ring);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map:keyTex(touchUI ? '🪑 SITZEN' : p.m.human===1 ? 'ENTER' : '␣ LEERTASTE'), depthTest:false, transparent:true }));
      sp.scale.set(1.9, 0.71, 1); sp.renderOrder = 10; sp.visible = false; this.scene.add(sp);
      p.hint = { ring, sp };
    } });
    this.players.forEach((p,i)=>setTimeout(()=>{ if(!this.active) return; this._beam(p.pos, p.m.color); p.c.show(); }, 250 + i*180));
    // Statistik für die Auszeichnungen
    for(const p of this.players){
      p.st = { sit:[], early:0, dist:0, seats:0, rempel:0, stoer:0 };
      p.knock = V(0,0,0); p.rempelCd = 1; p.schutz = 0; p.turbo = false; p.dj = false;
    }
    // gemeinsamer Titelbildschirm mit Countdown; bei „Los!“ setzt die Musik ein
    this._abort = new AbortController();
    const humans = this.players.filter(p=>p.m.human!=null).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human }));
    const pen = this._penalty();
    showIntro({
      title:'Reise nach Jerusalem', tagline:'Disco unter der Glaskuppel · einer weniger Plätze als Spieler', accent:'#b18cff',
      rules:[
        { title:'🎵 Musik an', text:'Lauf um die Plätze herum. Das Laufband schiebt dich weiter.' },
        { title:'🟢 Musik aus', text:'Jetzt schnell direkt an einen freien Platz und hinsetzen!' },
        { title:'⚡ Zu früh', text:pen ? `Wer vor dem Stopp drückt, ist ${String(pen).replace('.',',')} s eingefroren.` : 'Wer vor dem Stopp drückt, fliegt sofort raus.' },
        { title:'👑 Finale', text:'Die letzten zwei kämpfen um den goldenen Thron.' },
      ],
      controls:[['WASD','Laufen'],['Leertaste','Hinsetzen'],...(neu('J3') ? [['Linksklick','Rempeln']] : []),['Mausrad','Zoom bis Ego'],['Pfeile + Enter','Spieler 2']],
      touchControls:[['Stick','Laufen'],['SITZEN','Hinsetzen'],...(neu('J3') ? [['REMPELN','Wegschubsen']] : [])],
      humans, botCount:this.players.length - humans.length,
      onCount:n=>{ if(n===3) this.music.riser(2.4); },
      signal:this._abort.signal,
    }).then(()=>{ if(this.active && this.phase==='intro') this._startRound(); });
    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey);
    this.zoom.an();
    { const me = this.players.find(hier0); this.camYaw = me ? Math.atan2(-me.pos.x, -me.pos.z) : 0; this.camPitch = 0.45; }
    addEventListener('mousedown', this._onMouse); addEventListener('mousemove', this._onMouse);
    this._status(`${this.players.length} Spieler · ${nSeats} Plätze`);
    this.music.chill();
  }

  stop(){
    this.music.kill();
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null; zeitlupeAus();
    if(!this.active && !this.players.length) return;
    this.active = false;
    this.zoom.aus(); this._folge = null;
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey);
    removeEventListener('mousedown', this._onMouse); removeEventListener('mousemove', this._onMouse);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this.players.forEach(p=>{ p.body.parent?.remove(p.body); p.ring.parent?.remove(p.ring); p.ring.geometry.dispose(); p.ring.material.dispose();
      if(p.hint){ p.hint.ring.parent?.remove(p.hint.ring); p.hint.sp.parent?.remove(p.hint.sp); p.hint.sp.material.map.dispose(); } });
    if(this.crown){ this.crown.obj.parent?.remove(this.crown.obj); this.crown = null; }
    this._abort?.abort(); this.pod?.close(); this.pod = null;
    this.players.forEach(p=>p.marker?.dispose());
    this.arena.beat.cheer = 0; this.arena.beat.laser = 0; this.arena.beat.spin = 1; this.dir = 1;
    this.players = [];
    this.seats.forEach(s=>s.group.parent?.remove(s.group)); this.seats = [];
    this.fx.forEach(f=>f.obj.parent?.remove(f.obj)); this.fx = [];
    this.hud?.root.remove(); this.hud = null;
    clearTimeout(this._bannerT);
    this.keys.clear(); this.presses = [];
  }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('mg-css-jerusalem')){ const st = document.createElement('style'); st.id = 'mg-css-jerusalem'; st.textContent = CSS; document.head.append(st); }
    const root = document.createElement('div'); root.className = 'mg';
    root.innerHTML = `<div class="mg-tags"></div>
      <div class="mg-top"><div class="mg-title">Reise nach Jerusalem</div><div class="mg-chips"></div><div class="mg-status"></div></div>
      <div class="mg-flash"></div>
      <div class="mg-banner hidden"></div>
      <div class="mg-help">Laufen: WASD · Hinsetzen: Leertaste direkt am Platz (erst wenn die Musik AUS ist!)${neu('J3') ? ' · Rempeln: Linksklick' : ''} · Mausrad: Zoom<br>2. Spieler: Pfeiltasten · Hinsetzen: Enter${neu('J3') ? ' · Rempeln: rechte Umschalttaste' : ''}</div>`;
    document.body.append(root);
    const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.mg-tags'), chips:q('.mg-chips'), status:q('.mg-status'), banner:q('.mg-banner'), flash:q('.mg-flash') };
    if(matchMedia('(pointer:coarse)').matches) this._buildTouch(root);
  }
  _buildTouch(root){
    const sit = document.createElement('div'); sit.className = 'mg-sit'; sit.textContent = 'SITZEN';
    sit.addEventListener('pointerdown', e=>{ e.preventDefault(); this.presses.push(0); });
    const stick = document.createElement('div'); stick.className = 'mg-stick'; const knob = document.createElement('b'); stick.append(knob);
    let id = null;
    const move = e=>{
      const r = stick.getBoundingClientRect(); const cx = r.left+r.width/2, cy = r.top+r.height/2;
      let dx = (e.clientX-cx)/(r.width/2), dy = (e.clientY-cy)/(r.height/2); const l = Math.hypot(dx,dy); if(l>1){ dx/=l; dy/=l; }
      this.touch.x = dx; this.touch.z = dy; knob.style.transform = `translate(${dx*37}px,${dy*37}px)`;
    };
    stick.addEventListener('pointerdown', e=>{ id = e.pointerId; stick.setPointerCapture(id); this.touch.active = true; move(e); });
    stick.addEventListener('pointermove', e=>{ if(e.pointerId===id) move(e); });
    const end = e=>{ if(e.pointerId!==id) return; id=null; this.touch.x=this.touch.z=0; this.touch.active=false; knob.style.transform=''; };
    stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
    root.append(stick, sit);
    if(neu('J3')){ const re = document.createElement('div'); re.className = 'mg-sit mg-remp'; re.textContent = 'REMPELN'; re.addEventListener('pointerdown', e=>{ e.preventDefault(); this.rempler.push(0); }); root.append(re); }
  }
  _status(text){ if(this.hud && this.hud.status.textContent!==text) this.hud.status.textContent = text; }
  _banner(big, small, ms=0){
    if(!this.hud) return;
    const b = this.hud.banner; b.textContent = big;
    if(small){ const s = document.createElement('small'); s.textContent = small; b.append(s); }
    b.classList.remove('hidden','pop'); void b.offsetWidth; b.classList.add('pop');
    clearTimeout(this._bannerT);
    if(ms) this._bannerT = setTimeout(()=>b.classList.add('hidden'), ms);
  }
  _hideBanner(){ this.hud?.banner.classList.add('hidden'); }
  _flash(color){ const f = this.hud?.flash; if(!f) return; f.style.setProperty('--fc', color); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }

  // ---------- Sitze ----------
  _addSeat(){
    const s = buildSeat();
    const seat = { ...s, pos:V(0,0,0), to:V(0,0,0), owner:null, appear:0, gone:false, goneT:0 };
    seat.group.scale.setScalar(0.001);
    this.scene.add(seat.group);
    this.seats.push(seat);
    return seat;
  }
  _addThrone(){
    const s = buildThrone();
    const seat = { ...s, pos:V(0,0,0), to:V(0,0,0), owner:null, appear:1, gone:false, goneT:0, rise:0 };
    seat.group.position.y = -2; this.scene.add(seat.group); this.seats.push(seat);
    return seat;
  }
  _liveSeats(){ return this.seats.filter(s=>!s.gone); }
  _arrangeSeats(instant, wobble=0){
    const live = this._liveSeats(), n = live.length, r = seatRadius(n);
    live.forEach((s,i)=>{
      const a = this.seatAngle + i/n*Math.PI*2, rr = r*(1 + wobble*Math.sin(this.t*1.2 + i*2.1));
      s.to.set(Math.cos(a)*rr, 0, Math.sin(a)*rr);
      if(instant) s.pos.copy(s.to);
    });
    this.bandIn = bandInner(n); this.bandOut = bandOuter(n);
  }
  _removeSeat(){
    const live = this._liveSeats(); if(!live.length) return;
    const s = live[(Math.random()*live.length)|0];
    s.gone = true; s.goneT = 0; s.owner = null;
    this.sfx.seatGone();
    this._sparkle(s.pos, '#b18cff', 16);
  }

  // ---------- Ablauf ----------
  update(dt, camera){
    if(!this.active) return;
    dt = spielZeit(dt);
    this.t += dt; this.phaseT += dt;
    this.music.update(dt);
    this.arena.update(this.t, dt);
    const bins = this.music.bands();
    this.arena.feed(bins, dt);
    const party = this.music.playing ? Math.min(1, this.music.rate*1.4-0.4) : 0;
    const on = this.music.playing ? party : this.music.running ? 0.3 : 0;
    const B = this.arena.beat;
    B.on += (on - B.on)*Math.min(1, dt*10);
    B.pos = this.music.beatPos();
    // Arena-Effekt des Liedes (ab Runde 2)
    const fx = this.phase==='music' ? this.rfx : null;
    let mul = 1, convK = 6;
    if(fx==='techno') mul = 1.45;
    else if(fx==='hiphop'){ mul = 0.85 + 0.95*Math.exp(-((lage.runde ? this.phaseT*this.music.song.bpm/60 : B.pos)%1)*5); convK = 16; }   // Schub auf jedem Schlag
    else if(fx==='klassik') mul = this.music.tempo;
    B.spin += ((fx==='disco' ? 2.8 : 1) - B.spin)*Math.min(1, dt*3);
    const lightsFx = getFx().lights;
    if(!lightsFx) B.spin = 1;
    B.laser += ((this.phase==='music' && lightsFx ? B.on : 0) - B.laser)*Math.min(1, dt*(this.phase==='music' ? 3 : 14));
    const cheer = (this.final && ['prep','ready'].includes(this.phase)) || (this.phase==='end' && this.phaseT>0.6) ? 1 : 0;
    B.cheer += (cheer - B.cheer)*Math.min(1, dt*4);
    // Laufband dreht nur zur Spielmusik (bei Fehlalarm langsamer)
    this.conv += (CONVEYOR*party*mul - this.conv)*Math.min(1, dt*convK);
    this.trackPhase += dt*this.conv/1.6;
    // Sperre vor den Pods: weg, sobald die Musik aus ist; flackert bei Fehlalarm
    const fence = ['stop','judge'].includes(this.phase) ? 0 : this.phase==='music' ? 0.45 + party*0.55 : 1;
    this.fenceA += (fence - this.fenceA)*Math.min(1, dt*(fence<this.fenceA ? 20 : 4));
    // Sitze drehen sich ab Runde 3 langsam mit (Synthwave: schneller und sie wandern), stoppen mit der Musik
    if(this.phase==='music' && !this.final && (this.round>=3 || fx==='synth')){
      this.seatAngle += dt*(fx==='synth' ? 0.42 : 0.2)*this.dir*party;
      this._arrangeSeats(true, fx==='synth' ? 0.13 : 0);
    }
    this._mood(dt);

    const P = this.phase;
    if(P==='intro'){
      // wartet auf den gemeinsamen Countdown (showIntro)
    } else if(P==='ready'){
      if(this.phaseT>=READY_T) this._startRound();
    } else if(P==='music'){
      // Fehlalarme, Richtungswechsel, Tempowechsel
      while(this.fakes.length && this.phaseT >= this.fakes[0].at){
        const f = this.fakes.shift(); this.music.fake(f.dur); this._botsFakeout(f.dur);
      }
      while(this.events.length && this.phaseT >= this.events[0].at) this._roundEvent(this.events.shift());
      if(this.phaseT >= this.musicDur){
        this.music.stop(); this.phase = 'stop'; this.phaseT = 0; this._botsReact();
        // ohne Ton erkennbar: sofort grünes Licht + Rand blinkt grün
        this.arena.setMood(MOOD.go, true); this._flash('#3dff7a');
        this._banner('🟢 JETZT!', null, 800);
      }
    } else if(P==='stop'){
      const free = this._liveSeats().filter(s=>!s.owner).length;
      const can = this._alive().filter(p=>p.state!=='seat' && p.state!=='sitdown').length;
      if(free===0 || can===0 || this.phaseT>3.5){ this.phase = 'judge'; this.phaseT = 0; }
      else this._status(`🟢 Musik aus! ${this._liveSeats().length-free} von ${this._liveSeats().length} Plätzen besetzt`);
    } else if(P==='judge'){
      if(this.phaseT>0.5 && !this._judged){ this._judged = true; this._judge(); }
    } else if(P==='between'){
      if(this.phaseT>1.6){ this._standUp(); this.phase = 'prep'; this.phaseT = 0; this._orbitA = Math.random()*Math.PI*2; }
    } else if(P==='prep'){
      if(this.phaseT>(this.final ? 3.0 : 1.0)) this._ready();
    } else if(P==='end'){
      if(this.phaseT>3.4 && !this._resultShown) this._showResult();
    }

    this._handlePresses();
    this._djUndRempeln(dt);
    this._step(dt);
    this._updateSeats(dt);
    this._updateVisuals(dt);
    this.emotes?.update(dt);
    if(this.pod) this.pod.update(dt);
    if(!this.pod || !isPodiumActive()) this._updateCamera(dt, camera);
  }

  _alive(){ return this.players.filter(p=>p.alive); }

  _ready(){
    // Trommelwirbel – gleich geht die Musik los
    this.phase = 'ready'; this.phaseT = 0;
    this.music.riser(READY_T);
    this._banner('Achtung …', 'Gleich geht die Musik los!', READY_T*1000);
    this._status('🥁 Gleich geht’s los …');
  }
  _penalty(){ return this.diff==='easy' ? 0.6 : this.diff==='normal' || !this.diff ? 1.0 : 0; }
  _penaltyText(){ return String(this._penalty()).replace('.',',') + ' s'; }
  _mood(dt){
    const A = this.arena, P = this.phase;
    if(P==='stop' || P==='judge') return;                    // bleibt grün bis zur Auswertung
    if(this.final || P==='end'){ const c = this._mc || (this._mc = new THREE.Color()); c.copy(MOOD.gold).multiplyScalar(P==='music' ? 0.8 + A.beat.bass*0.6 : 1); A.setMood(c); return; }
    if(P==='music'){
      const c = this._mc || (this._mc = new THREE.Color());
      const u = (this.t*0.35)%3, i = Math.floor(u), k = u-i;
      c.copy(MOOD.party[i]).lerp(MOOD.party[(i+1)%3], k);
      if(this.music.rate<0.9) c.multiplyScalar(0.35);      // Fehlalarm: kurz gedimmt, der Takt bleibt sichtbar
      A.setMood(c, this.music.rate<0.9);
      return;
    }
    A.setMood(MOOD.calm);
  }
  /** Ereignisse während der Musik: Richtungswechsel (Elektro-Swing) und Tempowechsel (Klassik). */
  _roundEvent(e){
    if(e.type==='warn'){ this.music.warn(); this._banner('↺ Richtungswechsel!', null, 1000); this._flash('#ffd23f'); }
    else if(e.type==='flip'){ this.dir *= -1; this.players.forEach(p=>{ if(p.bot) p.ai.t = 0; }); }
    else if(e.type==='tempo'){ this.music.setTempo(e.k); this._status(e.k>1 ? '🎻 Schneller!' : '🎻 Langsamer …'); }
  }
  _startRound(){
    this.round++;
    // Lied: Runde 1 immer Disco ohne Effekt, danach jedes Mal ein anderes; im Finale das Finallied
    let song;
    if(this.final) song = FINAL_SONG;
    else if(this.round===1){ song = SONGS[0]; this.lastSong = 0; }
    else { let k; do k = (Math.random()*SONGS.length)|0; while(k===this.lastSong); this.lastSong = k; song = SONGS[k]; }
    this.rfx = this.round>=2 && !this.final ? song.fx : null;
    // Dauer: kurz und unberechenbar (ganzes Spiel ca. 60–90 s)
    this.musicDur = this.final ? 4 + Math.random()*4 : this.round===1 ? 5 + Math.random()*3 : 3 + Math.random()*3.5;
    if(this.rfx==='swing' || this.rfx==='klassik') this.musicDur = Math.max(this.musicDur, 4.6);
    // 0–2 Fehlalarme, nicht ganz am Anfang und nicht direkt vor dem echten Stopp
    this.fakes = [];
    const nf = this.musicDur<3.6 || Math.random()<0.4 ? 0 : Math.random()<0.75 ? 1 : 2;
    for(let i=0;i<nf;i++){
      const at = 1.4 + Math.random()*Math.max(0.3, this.musicDur-2.6);
      if(this.fakes.every(f=>Math.abs(f.at-at)>1.5)) this.fakes.push({ at, dur:0.5+Math.random()*0.45 });
    }
    this.fakes.sort((a,b)=>a.at-b.at);
    this.events = [];
    if(this.rfx==='swing'){
      // Richtungswechsel mit 1 s Vorwarnung
      let at = 2.2 + Math.random()*0.8;
      while(at < this.musicDur-0.4){ this.events.push({ at:at-1, type:'warn' }, { at, type:'flip' }); at += 2.4 + Math.random()*1.5; }
    } else if(this.rfx==='klassik'){
      let at = 1.2 + Math.random()*0.6, fast = Math.random()<0.6;
      while(at < this.musicDur-0.3){ this.events.push({ at, type:'tempo', k:fast ? 1.4 : 0.8 }); fast = !fast; at += 1.3 + Math.random()*1.2; }
    }
    this.events.sort((a,b)=>a.at-b.at);
    this.phase = 'music'; this.phaseT = 0; this._judged = false; this.dir = 1; this._knapp = null; this._stoerer = null; this._djBot = null;
    for(const p of this.players) p.dj = false;
    { const b = this.players.filter(p=>!p.alive && p.bot); if(neu('J1') && b.length && Math.random()<0.45) this._djBot = { p:b[(Math.random()*b.length)|0], t:1.2 + Math.random()*Math.max(0.2, this.musicDur-2) }; }
    const frei = this._liveSeats(); frei.forEach(s=>s.gold = false);
    if(neu('J2') && this.round>=2 && !this.final && frei.length>1) frei[(Math.random()*frei.length)|0].gold = true;
    this.music.start(song);
    this.players.forEach(p=>{ p.ai.react = -1; p.ai.fakeDone = -1; p.early = false; });
    const FXTXT = { techno:'Laufband schneller!', disco:'Lichter drehen durch!', hiphop:'Laufband im Takt!', synth:'Die Plätze wandern!', klassik:'Tempo wechselt!', swing:'Achtung, Richtungswechsel!' };
    const seatsTxt = `${this._liveSeats().length} ${this._liveSeats().length===1?'Platz':'Plätze'}`;
    const head = this.final ? '👑 Finale!' : this.round===1 ? '🎵 Musik an!' : `🎵 Runde ${this.round}`;
    const sub = this.final ? `♪ ${song.name} · Wer sitzt, gewinnt!` : `${this._alive().length} Spieler · ${seatsTxt} · ♪ ${song.name}` + (this.rfx ? ` · ${FXTXT[this.rfx]}` : '') + (this.round>=3 && this.rfx!=='synth' ? ' · Plätze drehen sich' : '') + (!this.final && this._liveSeats().some(s=>s.gold) ? ' · ⭐ ein goldener Platz' : '');
    this._banner(head, sub, 1700);
    this._status('🎵 Lauf herum … und warte, bis die Musik aus ist!');
  }

  _judge(){
    const before = this._alive();
    const losers = before.length<=1 ? [] : before.filter(p=>p.state!=='seat');
    if(losers.length && losers.length===before.length){
      // keiner sitzt → Runde wiederholen
      this.phase = 'between'; this.phaseT = 0;
      this.music.chill();
      this._banner('Keiner sitzt?', 'Nochmal!', 1800);
      return;
    }
    losers.forEach(p=>this._eliminate(p, 'kein Platz'));
    losers.forEach(p=>this.emotes?.menge(0, p, 0.15));
    // Goldener Platz: Belohnung fürs nächste Mal
    for(const p of this.players){ p.turbo = false; if(p.alive && p.seat?.gold){ p.turbo = true; this._sparkle(p.pos, '#ffd23f', 16, 0.9); if(hier(p)) this.sfx.tone(1046, 0.4, { type:'triangle', vol:0.14, slide:1.5 }); } }
    const knapp = neu('J4') && losers.length===1 && this._knapp?.p===losers[0] && this._knapp.t<0.9 ? `Nur ${this._knapp.t.toFixed(2).replace('.',',')} s zu spät!` : null;
    this._knapp = null;
    const alive = this._alive();
    if(alive.length<=1){
      this.phase = 'end'; this.phaseT = 0; this._resultShown = false;
      const w = alive[0];
      if(w){
        announce(`${w.m.name} gewinnt!`);
        this._banner(`👑 ${w.m.name} gewinnt!`, this.final ? 'Der goldene Thron gehört dir' : 'Letzter Platz erobert');
        this._giveCrown(w);
        setTimeout(()=>{ if(this.active){ w.c.cheer(); this.sfx.win(); this._confetti(w.pos); } }, 500);
      }
      this._status('Fertig!');
      return;
    }
    this.phase = 'between'; this.phaseT = 0;
    setTimeout(()=>{ if(this.active && this.phase!=='stop' && this.phase!=='music') this.music.chill(); }, 900);
    const names = losers.map(p=>p.m.name);
    if(names.length){ const txt = names.length===1 ? `${names[0]} ist raus!` : `${names.join(' & ')} sind raus!`; this._banner(txt, knapp || `Noch ${alive.length} im Spiel`, 2000); announce(txt); }
    else this._banner('Alle sitzen!', `Noch ${alive.length} im Spiel`, 2000);
    this._status(`Noch ${alive.length} Spieler`);
  }

  _eliminate(p, why){
    if(!p.alive) return;
    p.alive = false; p.outT = 0; p.why = why;
    if(p.seat && p.seat.owner===p) p.seat.owner = null;
    p.seat = null; p.target = null;
    this.out.push(p);
    p.chip.classList.add('out'); p.chip.classList.remove('seat'); p.tag.style.opacity = 0;
    this.sfx.gone();
    this._beam(p.pos, p.m.color);
  }

  _standUp(){
    // alle stehen auf, ein Pod verschwindet, die übrigen rücken zusammen
    for(const p of this._alive()){
      if(p.seat) p.seat.owner = null;
      p.seat = null; p.target = null;
      p.a = Math.atan2(p.pos.z, p.pos.x);
      p.state = 'return';
    }
    const need = this._alive().length - 1;
    if(need===1 && !this.final){
      // Finale: alle Pods verschwinden, ein goldener Thron fährt aus dem Boden
      this.final = true;
      while(this._liveSeats().length) this._removeSeat();
      this._addThrone();
      this._arrangeSeats(true);
      this._banner('👑 FINALE', 'Nur noch ein Thron!', 2400); announce('Finale!');
      [392,523,659,784].forEach((fq,i)=>this.sfx.tone(fq, 0.35, { type:'sawtooth', vol:0.07, delay:0.4+i*0.14 }));
      return;
    }
    while(this._liveSeats().length > need) this._removeSeat();
    this.seatAngle += Math.random()*1.2 - 0.6;
    this._arrangeSeats(false);
    this._banner(`${need} ${need===1?'Platz':'Plätze'} übrig`, null, 1200);
  }

  // ---------- Eingaben ----------
  // ---------- Stör-DJ (J1) und Rempeln (J3) ----------
  _stoere(p){
    if(!neu('J1') || p.alive || p.dj || this.phase!=='music' || this.phaseT<1 || this.music.rate<0.9) return;
    p.dj = true; p.st.stoer++; const dauer = 0.5 + Math.random()*0.35;
    this.music.fake(dauer); this._botsFakeout(dauer);
    this._stoerer = { p, t:dauer + 0.45 };   // wer es war, sieht man erst danach
  }
  _djUndRempeln(dt){
    const m = this.phase==='music';
    if(this._stoerer && (this._stoerer.t -= dt)<=0){ const p = this._stoerer.p; this._stoerer = null; if(m){ this._banner('📻 Reingelegt!', `Fehlalarm von ${p.m.name}`, 1000); this.emotes?.zeige(p, 0); } }
    const raus = this.players.filter(p=>!p.alive);
    if(m && this._djBot && this.phaseT>=this._djBot.t){ const p = this._djBot.p; this._djBot = null; if(!p.alive) this._stoere(p); }
    const ich = raus.find(hier0) || raus.find(hier);
    if(neu('J1') && ich && this.phase!=='end' && ich.outT>1.4){
      if(istTouch() && !this._djKnopf){ this._djKnopf = true; this.leiste.knoepfe([['📻 Fehlalarm', ()=>this._stoere(ich)]]); }
      this.leiste.zeige('📻 Stör-DJ', ich.dj ? 'Benutzt. Nächste Runde wieder!' : m ? (istTouch() ? 'Jetzt die anderen reinlegen!' : `${ich.m.human===1 ? 'Enter' : 'Leertaste'}: Fehlalarm auslösen (1× pro Runde)`) : 'Warte auf die Musik …');
    } else this.leiste?.weg();
    // Rempeln
    for(const p of this.players){ p.rempelCd -= dt; p.schutz -= dt; p.knock.multiplyScalar(Math.exp(-dt*6)); }
    const list = this.rempler; this.rempler = [];
    if(!neu('J3') || !(m || this.phase==='stop')) return;
    for(const h of list){ const p = this.players.find(o=>o.m.human===h); if(p) this._rempeln(p); }
    for(const p of this._alive()) if(p.bot && p.state==='walk' && p.rempelCd<0){
      // Bots rempeln vor allem beim Kampf um einen Platz
      const o = this._rempelZiel(p); const lust = REMPEL_BOT[this.diff] ?? 0.35;
      if(o && Math.random() < dt*lust*(this.phase==='stop' ? 7 : 0.5)) this._rempeln(p);
    }
  }
  _rempelZiel(p){
    let best = null, bd = REMPEL_WEIT; const fx = Math.sin(p.face), fz = Math.cos(p.face);
    for(const o of this.players){
      if(o===p || !o.alive || o.state!=='walk' || o.schutz>0) continue;
      const dx = o.pos.x-p.pos.x, dz = o.pos.z-p.pos.z, d = Math.hypot(dx,dz);
      if(d<bd && (d<1.15 || (dx*fx+dz*fz)/d > 0.1)){ bd = d; best = o; }
    }
    return best;
  }
  _rempeln(p){
    if(!p.alive || p.state!=='walk' || p.stunT>0 || p.rempelCd>0) return;
    p.rempelCd = REMPEL_CD * (p.bot ? 1.6 : 1);
    const o = this._rempelZiel(p);
    if(!o){ p.rempelCd = 0.8; p.knock.set(Math.sin(p.face)*3, 0, Math.cos(p.face)*3); this.sfx.jump(); return; }
    let dx = o.pos.x-p.pos.x, dz = o.pos.z-p.pos.z; const d = Math.hypot(dx,dz)||1; dx/=d; dz/=d;
    o.knock.set(dx*REMPEL_KRAFT, 0, dz*REMPEL_KRAFT); p.knock.set(dx*3, 0, dz*3);
    o.stunT = Math.max(o.stunT, REMPEL_STOLPERN); o.vel.set(0,0,0); o.schutz = REMPEL_SCHUTZ; o.ai.t = 0; p.face = Math.atan2(dx, dz); p.st.rempel++;
    this.sfx.bump(); this._sparkle(o.pos, '#ffd23f', 14, 0.8);
    if(hier0(o)) this._banner(`${p.m.name} rempelt dich!`, null, 700);
    if(this.phase==='music') this.emotes?.bot(p, 0, 0.35, 0.2);
  }

  _handlePresses(){
    if(!this.presses.length) return;
    const list = this.presses; this.presses = [];
    for(const h of list){
      const p = this.players.find(o=>o.m.human===h);
      if(p) this._trySit(p);
    }
  }
  _trySit(p){
    if(!p.alive) this._stoere(p);
    if(!p.alive || p.stunT>0 || p.state!=='walk') return;
    if(this.phase==='music'){                                   // zu früh!
      if(!this._penalty()) p.st.early++;
      const fr = this._penalty();
      if(!fr){ this._zap(p, null); return; }                    // Schwer/Profi: sofort raus
      // Einfach/Normal: kurz eingefroren (das Laufband schiebt einen trotzdem weiter)
      p.st.early++; p.stunT = fr; this.sfx.zap(); this._sparkle(p.pos, '#6fe8ff', 14, 0.7);
      if(hier(p)) this._flash('#6fe8ff');
      this._banner('⚡ Zu früh!', `${p.m.name} ist ${this._penaltyText()} eingefroren`, 1200);
      return;
    }
    if(this.phase!=='stop') return;
    // nur, wenn man direkt an einem freien Pod steht
    let best = null, bd = SIT_RANGE;
    for(const s of this._liveSeats()){ if(s.owner) continue; const d = p.pos.distanceTo(s.pos); if(d<bd){ bd = d; best = s; } }
    if(!best){
      if(hier(p)){ this._banner('Zu weit weg!', 'Lauf direkt an einen freien Platz', 900); this._sparkle(p.pos, '#ffffff', 3, 0.4); this.sfx.bump(); }
      return;
    }
    best.owner = p; p.seat = best; p.state = 'sitdown'; p.sitT = 0; p.from.copy(p.pos); p.ai.seek = null;
    p.st.sit.push(this.phaseT); p.st.seats++;
    this.sfx.jump();
    // Letzter Platz weg: wie knapp war es für die anderen?
    if(!this._liveSeats().some(s=>!s.owner)){
      this._knapp = this._alive().filter(o=>o!==p && o.state==='walk').map(o=>({ p:o, t:Math.max(0.02, (o.pos.distanceTo(best.pos) - SIT_RANGE)/WALK) })).sort((a,b)=>a.t-b.t)[0] || null;
      if(this.final) zeitlupe(0.9, 0.3);
    }
  }
  _pickSeat(p, noise){
    let best = null, bd = Infinity;
    for(const s of this._liveSeats()){
      if(s.owner) continue;
      let d = p.pos.distanceTo(s.pos);
      // Bots meiden Pods, die ein anderer schon näher anpeilt
      if(p.bot) for(const o of this.players) if(o!==p && o.alive && !o.seat && o.state==='walk' && o.pos.distanceTo(s.pos) < d) d += 2;
      d += Math.random()*noise*3;
      if(d<bd){ bd = d; best = s; }
    }
    return best;
  }
  _humanInput(p){
    const k = this.keys, set = p.m.human;
    let x=0, z=0;
    const two = this.players.some(o=>o.m.human===1);
    if(set===0){
      if(k.has('KeyA')) x-=1; if(k.has('KeyD')) x+=1; if(k.has('KeyW')) z-=1; if(k.has('KeyS')) z+=1;
      if(!two){ if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z-=1; if(k.has('ArrowDown')) z+=1; }
      if(this.touch.active){ x = this.touch.x; z = this.touch.z; }
      if(this._thirdActive()){
        // Third Person: W = vorwärts in Blickrichtung der Kamera
        const f = this._camFwd(), rx = -f.z, rz = f.x;
        const fx = -z*f.x + x*rx, fz = -z*f.z + x*rz; x = fx; z = fz;
      }
    } else {
      if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z-=1; if(k.has('ArrowDown')) z+=1;
    }
    const l = Math.hypot(x,z); if(l>1){ x/=l; z/=l; }
    return { x, z };
  }

  // ---------- Bots ----------
  _botsFakeout(dur){
    for(const p of this._alive()) if(p.bot && p.state==='walk' && Math.random()<this.level.fake){
      const [a,b] = this.level.react; p.ai.react = a + Math.random()*(b-a); p.ai.fake = true;
    }
  }
  _botsReact(){
    for(const p of this._alive()) if(p.bot){
      const [a,b] = this.level.react; p.ai.react = a + Math.random()*(b-a); p.ai.fake = false;
    }
  }
  _botInput(p, dt){
    const ai = p.ai, L = this.level;
    if(this.phase==='stop' && ai.seek){
      let x = ai.seek.pos.x - p.pos.x, z = ai.seek.pos.z - p.pos.z; const l = Math.hypot(x,z)||1;
      x/=l; z/=l;
      // um andere Pods herumlaufen, die im Weg stehen
      let ax = 0, az = 0;
      for(const s of this._liveSeats()){
        if(s===ai.seek) continue;
        const sx = s.pos.x-p.pos.x, sz = s.pos.z-p.pos.z, along = sx*x + sz*z;
        if(along<0 || along>l) continue;
        const px = sx - x*along, pz = sz - z*along, perp = Math.hypot(px,pz);
        if(perp<1.6){ const w = (1.6-perp)/1.6*2.2, side = perp>1e-3 ? 1/perp : 1; ax -= (perp>1e-3 ? px : -z)*side*w; az -= (perp>1e-3 ? pz : x)*side*w; }
      }
      x += ax; z += az; const m = Math.hypot(x,z)||1;
      return { x:x/m*L.speed, z:z/m*L.speed };
    }
    if(this.phase!=='stop') ai.seek = null;
    ai.t -= dt;
    if(ai.t<=0){
      ai.t = L.think*(0.7+Math.random()*0.6);
      const live = this._liveSeats();
      const a = Math.atan2(p.pos.z, p.pos.x);
      if(this.phase==='music' && live.length && Math.random()<L.pos){
        // Gute Bots halten sich nah an einem Pod (gegen das Laufband) – aber nicht alle am selben
        let best = null, bd = Infinity;
        for(const s of live){
          const sa = Math.atan2(s.to.z, s.to.x);
          let d = Math.abs(Math.atan2(Math.sin(sa-a), Math.cos(sa-a)));
          for(const o of this.players) if(o!==p && o.alive && o.ai.guard===s) d += 0.5;
          if(d<bd){ bd = d; best = s; }
        }
        ai.guard = best;
        const sa = Math.atan2(best.to.z, best.to.x) + (Math.random()-0.5)*0.25;
        const r = this.bandIn + 0.35 + Math.random()*0.4;
        ai.goal.set(Math.cos(sa)*r, 0, Math.sin(sa)*r);
      } else {
        // locker herumlaufen, meist in Laufrichtung
        ai.guard = null;
        const na = a + this.dir*(0.3 + Math.random()*1.2*(Math.random()<0.8 ? 1 : -0.6));
        const r = THREE.MathUtils.lerp(this.bandIn, this.bandOut, 0.15+Math.random()*0.7);
        ai.goal.set(Math.cos(na)*r, 0, Math.sin(na)*r);
      }
    }
    let x = ai.goal.x - p.pos.x, z = ai.goal.z - p.pos.z;
    const l = Math.hypot(x,z);
    if(l<0.3){ x=0; z=0; } else { const k = Math.min(1, l/1.2)/l; x*=k; z*=k; }
    const sp = this.phase==='music' || this.phase==='stop' ? L.speed : L.speed*0.55;
    return { x:x*sp, z:z*sp };
  }
  _botThink(p, dt){
    if(p.ai.react>=0){
      p.ai.react -= dt;
      if(p.ai.react<0){
        if(p.ai.fake){ if(this.phase==='music') this._trySit(p); }
        else if(this.phase==='stop') this._botSit(p);
      }
    }
    // zum Pod laufen, dort hinsetzen; ist er weg, einen anderen suchen
    const sk = p.ai.seek;
    if(this.phase==='stop' && sk && p.state==='walk'){
      if(sk.owner || sk.gone){ p.ai.seek = Math.random()>this.level.pick ? this._pickSeat(p, this.level.pick) : null; if(!p.ai.seek){ const [a,b] = this.level.react; p.ai.react = (a + Math.random()*(b-a))*0.7; p.ai.fake = false; } }
      else if(p.pos.distanceTo(sk.pos) < SIT_RANGE*0.85) this._trySit(p);
    }
  }
  _botSit(p){
    if(p.state!=='walk') return;
    p.ai.seek = this._pickSeat(p, this.level.pick);
  }

  // ---------- Simulation ----------
  _tangentYaw(a){ return Math.atan2(-Math.sin(a), Math.cos(a)); }   // Laufrichtung: Winkel wird größer
  _step(dt){
    this.bandInCur += (this.bandIn - this.bandInCur)*Math.min(1, dt*2.5);
    this.bandOutCur += (this.bandOut - this.bandOutCur)*Math.min(1, dt*2.5);
    const rIn = this.bandInCur, rOut = this.bandOutCur;
    const fenced = this.fenceA > 0.2;
    const canMove = this.phase!=='intro';
    for(const p of this.players){
      if(!p.alive){
        // Rausgeflogen: im Lichtstrahl nach oben gebeamt
        p.outT += dt; p.y += dt*(2 + p.outT*6);
        p.body.rotation.y += dt*10;
        p.body.position.set(p.pos.x, p.y, p.pos.z);
        if(p.outT>0.6) p.c.hide();
        p.ring.visible = false;
        continue;
      }
      p.stunT -= dt;
      if(p.bot) this._botThink(p, dt);
      if(p.state==='walk'){
        const inp = !canMove || p.stunT>0 ? { x:0, z:0 } : p.bot ? this._botInput(p, dt) : this._humanInput(p);
        const wk = WALK*(p.turbo && this.phase==='stop' ? GOLD_TEMPO : 1);
        if(p.turbo && this.phase==='stop' && Math.random()<dt*30) this._sparkle(p.pos, '#ffd23f', 1, 0.4);
        const want = this._w.set(inp.x*wk, 0, inp.z*wk);
        // Tangente in Laufrichtung (Winkel wird größer)
        const r0 = Math.hypot(p.pos.x, p.pos.z) || 1, tx = -p.pos.z/r0*this.dir, tz = p.pos.x/r0*this.dir;   // dir = -1 nach Richtungswechsel
        const along = want.x*tx + want.z*tz;
        if(along<0 && this.conv>0.1){ want.x -= tx*along*(1-BACK); want.z -= tz*along*(1-BACK); }
        p.vel.lerp(want, 1-Math.exp(-dt*12));
        p.pos.x += (p.vel.x + p.knock.x + tx*this.conv)*dt; p.pos.z += (p.vel.z + p.knock.z + tz*this.conv)*dt;
        const r = Math.hypot(p.pos.x, p.pos.z);
        if(fenced && r < rIn && r>1e-4){ const nr = Math.min(rIn, r + Math.max(0.02, (rIn-r)*0.5)*Math.min(1, dt*20)); p.pos.x *= nr/r; p.pos.z *= nr/r; }
        const mx = Math.max(rOut, rIn+0.5);
        if(r > mx){ p.pos.x *= mx/r; p.pos.z *= mx/r; }
        const mvx = p.vel.x + tx*this.conv, mvz = p.vel.z + tz*this.conv, sp = Math.hypot(mvx, mvz);
        if(this.phase==='music') p.st.dist += Math.hypot(p.vel.x, p.vel.z)*dt;   // eigene Schritte (ohne Laufband)
        p.moving = sp > 0.5; p.runSpeed = 0.5 + sp/WALK*0.7;
        if(Math.hypot(p.vel.x,p.vel.z) > 0.4) p.face = Math.atan2(p.vel.x, p.vel.z);
        else if(this.conv>0.3) p.face = Math.atan2(tx, tz);
        if(lage.runde ? p.m.ein.ego && !p.bot : this._ego===p) p.face = lage.runde ? p.m.ein.yaw : this.camYaw;   // Ego: Rempeln geht dahin, wo man hinschaut
      } else if(p.state==='return'){
        // vom Pod aufstehen und raus aufs Laufband
        const to = this._w.set(Math.cos(p.a)*(rIn+0.8), 0, Math.sin(p.a)*(rIn+0.8));
        const d = this._v.subVectors(to, p.pos); const l = d.length();
        if(l<0.2){ p.state = 'walk'; p.vel.set(0,0,0); p.moving = false; }
        else { d.multiplyScalar(Math.min(l, 6*dt)/l); p.pos.add(d); p.face = Math.atan2(d.x, d.z); p.moving = true; p.runSpeed = 1.1; }
      } else if(p.state==='dash'){
        const s = p.target;
        if(!s || s.gone){ p.state = 'loose'; p.target = null; continue; }
        const d = this._v.subVectors(s.pos, p.pos).setY(0); const l = d.length();
        if(p.early && this.fenceA>0.2 && Math.hypot(p.pos.x,p.pos.z) < rIn-0.3){ this._zap(p, s); continue; }
        if(l < SEAT_HIT){
          if(p.early){ this._zap(p, s); continue; }
          if(!s.owner){ s.owner = p; p.seat = s; p.state = 'sitdown'; p.sitT = 0; p.from.copy(p.pos); p.target = null; continue; }
          // besetzt → abprallen
          d.normalize(); p.vel.copy(d).multiplyScalar(-6.5); p.state = 'loose'; p.stunT = 0.45; p.target = null;
          this.sfx.bump(); this._sparkle(p.pos, '#ffffff', 6);
          continue;
        }
        d.multiplyScalar(1/l);
        p.vel.lerp(d.multiplyScalar(DASH), 1-Math.exp(-dt*14));
        p.pos.addScaledVector(p.vel, dt);
        p.face = Math.atan2(p.vel.x, p.vel.z); p.moving = true; p.runSpeed = 1.6;
      } else if(p.state==='loose'){
        p.vel.multiplyScalar(Math.exp(-dt*5));
        p.pos.addScaledVector(p.vel, dt);
        if(p.stunT<=0){ p.state = 'walk'; p.ai.retry = true; }
        p.moving = p.vel.lengthSq() > 0.5; p.runSpeed = 1;
      } else if(p.state==='sitdown'){
        p.sitT += dt; const u = Math.min(1, p.sitT/0.26);
        p.pos.lerpVectors(p.from, p.seat.pos, u);
        p.y = Math.sin(u*Math.PI)*0.7;
        const out = p.seat.pos.lengthSq()>0.01 ? Math.atan2(p.seat.pos.x, p.seat.pos.z) : 0;
        p.face = out;
        if(u>=1){ p.state = 'seat'; p.y = 0; this.sfx.plop(); this._sparkle(p.seat.pos, p.m.color, 10); }
        p.moving = false;
      } else if(p.state==='seat'){
        p.pos.copy(p.seat.pos); p.moving = false;
      }
      if(!['sitdown','seat'].includes(p.state)) this._collideSeats(p);
      const R_MAX = R_ARENA - 1.2; const dd = Math.hypot(p.pos.x, p.pos.z); if(dd>R_MAX){ p.pos.x *= R_MAX/dd; p.pos.z *= R_MAX/dd; }
    }
    // Spieler schubsen sich gegenseitig weg
    const ps = this.players;
    for(let i=0;i<ps.length;i++) for(let j=i+1;j<ps.length;j++){
      const a=ps[i], b=ps[j]; if(!a.alive||!b.alive) continue;
      if(a.state==='seat'||b.state==='seat'||a.state==='sitdown'||b.state==='sitdown') continue;
      const dx=b.pos.x-a.pos.x, dz=b.pos.z-a.pos.z, d=Math.hypot(dx,dz);
      if(d>=R_PLAYER*2 || d<1e-4) continue;
      const push = (R_PLAYER*2-d)/2, nx=dx/d, nz=dz/d;
      a.pos.x-=nx*push; a.pos.z-=nz*push; b.pos.x+=nx*push; b.pos.z+=nz*push;
    }
  }
  _collideSeats(p){
    for(const s of this._liveSeats()){
      if(s===p.target && !s.owner) continue;
      const dx=p.pos.x-s.pos.x, dz=p.pos.z-s.pos.z, d=Math.hypot(dx,dz), m=0.62*SEAT_SCALE+R_PLAYER*0.8;
      if(d<m && d>1e-4){ p.pos.x = s.pos.x+dx/d*m; p.pos.z = s.pos.z+dz/d*m; }
    }
  }
  _zap(p, s){
    // Zu früh hingesetzt: der Lichtzaun gibt einen Schlag
    this.sfx.zap(); this._sparkle(s ? s.pos : p.pos, '#6fe8ff', 22, 0.9); this._sparkle(p.pos, '#ffffff', 10);
    this._banner('⚡ Zu früh!', `${p.m.name} hat sich vor dem Musikstopp gesetzt`, 1700);
    this._eliminate(p, 'zu früh');
    // Gibt es jetzt nur noch einen? Dann direkt Ende
    if(this._alive().length<=1){
      this.music.stop();
      this.phase = 'judge'; this.phaseT = 0; this._judged = false;
    }
  }

  // ---------- Darstellung ----------
  _updateSeats(dt){
    for(let i=this.seats.length-1;i>=0;i--){
      const s = this.seats[i];
      if(s.gone){
        s.goneT += dt; const u = Math.min(1, s.goneT/0.7);
        s.group.scale.setScalar(SEAT_SCALE*(1-u)); s.group.position.y = -u*0.6;
        if(u>=1){ s.group.parent?.remove(s.group); this.seats.splice(i,1); }
        continue;
      }
      s.appear = Math.min(1, s.appear + dt*1.6);
      const e = s.appear<1 ? 1 + Math.sin(s.appear*Math.PI*2.5)*(1-s.appear)*0.4 : 1;
      s.group.scale.setScalar(SEAT_SCALE*Math.max(0.001, Math.min(1, s.appear*3))*e);
      s.pos.lerp(s.to, 1-Math.exp(-dt*3));
      let y = 0;
      if(s.rise!=null && s.rise<1){ s.rise = Math.min(1, s.rise + dt/1.8); y = -1.9*Math.pow(1-s.rise, 3); if(Math.random()<dt*30) this._sparkle(s.pos, '#ffd23f', 1, 0.6); }
      s.group.position.set(s.pos.x, y, s.pos.z);
      // Farbe: frei = türkis (Thron: gold), besetzt = Spielerfarbe, Musik läuft = sanftes Pulsieren
      const c = s.owner ? this._col(s.owner.m.color, 2.4) : this._col(s.throne || s.gold ? '#ffc93d' : '#5fd8ff', 1.6 + this.arena.beat.bass*1.8*this.arena.beat.on);
      s.ringMat.color.copy(c); s.footMat.color.copy(c);
      s.footMat.opacity = s.owner ? 0.35 : 0.18 + this.arena.beat.bass*0.25*this.arena.beat.on;
      if(s.gold){ s.footMat.opacity = 0.6; if(!s.owner && Math.random()<dt*7) this._sparkle(s.pos, '#ffd23f', 1, 0.8); }
    }
  }
  _col(hex, k){ return (this._tc || (this._tc = new THREE.Color())).set(hex).multiplyScalar(k); }

  _findBones(p){
    p.boneCheck -= 1;
    if(p.bones && p.boneCheck>0) return p.bones;
    p.boneCheck = 30;
    const legL = p.c.root.getObjectByName('LegL'), legR = p.c.root.getObjectByName('LegR');
    if(legL && legR){
      if(!p.bones || p.bones.legL!==legL){ p.bones = { legL, legR, armL:p.c.root.getObjectByName('ArmL'), armR:p.c.root.getObjectByName('ArmR') }; p.hipY = null; }
    } else p.bones = null;
    return p.bones;
  }
  _updateVisuals(dt){
    const t = this.t;
    for(const p of this.players){
      p.c.update(t, dt);
      if(!p.alive) continue;
      // Sitzhaltung: Beine nach vorn, Körper runter aufs Kissen
      const bones = this._findBones(p);
      const sitting = p.state==='seat' || (p.state==='sitdown' && p.sitT>0.13);
      p.sitBlend += ((sitting?1:0) - p.sitBlend)*Math.min(1, dt*16);
      if(bones && p.hipY==null && p.sitBlend<0.01 && p.c.root.scale.x>0.98){
        bones.legL.getWorldPosition(this._v); p.hipY = this._v.y - p.body.position.y;
      }
      let yOff = 0;
      if(p.sitBlend>0.001){
        const hip = p.hipY ?? 0.8*CHAR_SCALE;
        yOff = (SEAT_TOP + 0.08 - hip)*p.sitBlend;
        if(bones){
          const b = p.sitBlend;
          bones.legL.rotation.set(THREE.MathUtils.lerp(bones.legL.rotation.x, -1.45, b), 0, -0.12*b);
          bones.legR.rotation.set(THREE.MathUtils.lerp(bones.legR.rotation.x, -1.45, b), 0, 0.12*b);
        }
      }
      p.body.position.set(p.pos.x, p.y + yOff, p.pos.z);
      let d = p.face - p.body.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
      p.body.rotation.y += d*Math.min(1, dt*14);
      p.body.rotation.z = p.stunT>0 ? Math.sin(t*40)*0.12 : 0;
      if(this.phase!=='end') p.c.run(p.moving, p.runSpeed||1);
      p.ring.visible = p.state!=='seat' && p.state!=='sitdown';
      p.ring.position.set(p.pos.x, 0.04, p.pos.z);
      const seated = p.state==='seat';
      p.chip.classList.toggle('seat', seated); p.tag.classList.toggle('seat', seated);
    }
    this.arena.setTrack(this.bandInCur, this.bandOutCur, this.trackPhase, this.arena.beat.on, this.fenceA, this.dir);
    // Sitz-Hilfe: Ring um den nächsten freien Platz, Tasten-Symbol erst wenn nah genug
    for(const p of this.players){
      if(!p.hint) continue;
      const h = p.hint; let best = null, bd = SIT_RANGE + 3.5;
      if(this.phase==='stop' && p.alive && p.state==='walk') for(const s of this._liveSeats()){ if(s.owner) continue; const d = p.pos.distanceTo(s.pos); if(d<bd){ bd = d; best = s; } }
      h.ring.visible = !!best; h.sp.visible = !!best && bd<SIT_RANGE;
      if(best){
        const inR = bd<SIT_RANGE;
        h.ring.position.set(best.pos.x, 0.05, best.pos.z);
        h.ring.material.opacity = inR ? 0.75 + Math.sin(t*14)*0.25 : 0.28;
        h.ring.scale.setScalar(inR ? 1 + Math.sin(t*14)*0.03 : 1);
        h.sp.position.set(best.pos.x, 2.55 + Math.sin(t*6)*0.08, best.pos.z);
      }
    }
    for(const p of this.players) if(p.marker) p.marker.update(t, p.body.position, 3.3, p.alive && this.phase!=='end');
    if(this.crown){
      const w = this.crown.p, k = Math.min(1, (this.crown.t += dt)/0.6);
      this.crown.obj.position.set(w.body.position.x, w.body.position.y + this.crown.y + (1-k)*2.5 + Math.sin(t*3)*0.04, w.body.position.z);
      this.crown.obj.rotation.y += dt*1.2;
    }

    if(this.hud && this._cam){
      for(const p of this.players){
        if(!p.alive) continue;
        this._w.set(p.pos.x, p.body.position.y + 2.9, p.pos.z).project(this._cam);
        p.tag.style.left = ((this._w.x+1)/2*innerWidth)+'px'; p.tag.style.top = ((1-this._w.y)/2*innerHeight)+'px';
        p.tag.style.opacity = (this.phase==='intro' && this.phaseT<1.2) || this._w.z>1 || this._ego===p ? 0 : 1;
      }
    }
    for(let i=this.fx.length-1;i>=0;i--){ const f=this.fx[i]; f.t+=dt; if(f.update(f, dt)===false || f.t>f.life){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
  }

  _updateCamera(dt, camera){
    this._cam = camera;
    const third = this._thirdActive();
    // Finale: Kamera fährt kurz um beide Spieler und den Thron
    if(this.final && this.phase==='prep' && this.phaseT<2.9){
      this.arena.setDome(0.5, 1);
      const a = (this._orbitA||0) + this.phaseT*0.85, r = 7.5 - this.phaseT*0.5;
      camera.position.set(Math.cos(a)*r, 3.6 - this.phaseT*0.3, Math.sin(a)*r); camera.lookAt(0, 1.2, 0);
      this.camPos.copy(camera.position); this.camLook.set(0, 1.2, 0); this.zoom.zeigen(null); this._ego = null;
      if(Math.abs(camera.fov-55)>0.01){ camera.fov = 55; camera.updateProjectionMatrix(); }
      return;
    }
    // je weiter draußen, desto durchsichtiger die Kuppel
    const weit = third ? THREE.MathUtils.clamp((this.zoom.ist-7)/6, 0, 1) : 1;
    this.arena.setDome(0.55 - weit*0.25, 1 - weit*0.88);
    if(third){ this._thirdCamera(dt, camera); return; }
    // Nur mit zwei Menschen am selben Gerät: ganze Arena im Bild, leicht zum eigenen Spieler hin verschoben. Hochformat → weiter weg.
    const aspect = camera.aspect || 1.6;
    const dist = aspect >= 1.5 ? 30 : 30 * Math.min(2.4, 1.5/aspect*0.95);
    const me = this.players.find(p=>p.m.human===0 && p.alive);
    let fx = 0, fz = 0;
    if(me){ fx = me.pos.x; fz = me.pos.z; }
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.4) : 0;
    const look = V(fx*0.18, 0, fz*0.18 + 0.4);
    const pos = V(look.x, dist*0.9 + intro*18, look.z + dist*0.5 + intro*12);
    const k = 1 - Math.exp(-dt*2.2);
    this.camPos.lerp(pos, k); this.camLook.lerp(look, k);
    camera.position.copy(this.camPos); camera.lookAt(this.camLook);
    if(Math.abs(camera.fov-40)>0.01){ camera.fov = 40; camera.updateProjectionMatrix(); }
  }

  /** Third Person: Kamera hinter der eigenen Figur, Maus dreht. Auf dem Handy dreht sie langsam hinter die Laufrichtung. */
  _thirdCamera(dt, camera){
    const me = this._ziel();
    // ohne Zeigerfang: Maus am linken/rechten Bildrand dreht die Kamera weiter
    if(!document.pointerLockElement && this._mx!=null && !this.pod){
      const e = this._mx<0.06 ? -(0.06-this._mx)/0.06 : this._mx>0.94 ? (this._mx-0.94)/0.06 : 0;
      this.camYaw -= e*dt*2.4;
    }
    if(matchMedia('(pointer:coarse)').matches && me.moving){ let d = me.face - this.camYaw; d = Math.atan2(Math.sin(d),Math.cos(d)); this.camYaw += d*Math.min(1, dt*1.8); }
    const hy = me.body.position.y + 1.9;
    const head = this._head || (this._head = V(me.pos.x, hy, me.pos.z));
    const kh = 1 - Math.exp(-dt*14);
    head.x += (me.pos.x-head.x)*kh; head.z += (me.pos.z-head.z)*kh; head.y += (hy-head.y)*kh;
    const f = this._camFwd(), d = this.zoom.update(dt), pos = this._tp || (this._tp = V(0,0,0)), look = this._tl || (this._tl = V(0,0,0));
    this.zoom.zeigen(me.body); this._ego = this.zoom.ego ? me : null;
    hinterKopf(this.zoom, { kopf:head, f, pitch:this.camPitch, seite:0.9, pos, look });
    const r = Math.hypot(pos.x,pos.z), rc = R_ARENA + 0.2 + Math.max(0, d-6.2)*1.2; if(r > rc){ pos.x *= rc/r; pos.z *= rc/r; }
    if(pos.y < 0.8) pos.y = 0.8;
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.4) : 0;
    camera.position.copy(pos); camera.position.y += intro*12;
    camera.lookAt(look);
    this.camPos.copy(camera.position); this.camLook.copy(look);
    if(Math.abs(camera.fov-62)>0.01){ camera.fov = 62; camera.updateProjectionMatrix(); }
  }

  ranking(){
    const alive = this._alive();
    const order = [...alive, ...this.out.slice().reverse()];
    return order.map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, place:i+1 }));
  }
  _showResult(){
    this._resultShown = true;
    const r = this.ranking();
    this.onFinish?.(r);
    this._hideBanner();
    if(this.crown){ this.crown.obj.visible = false; }
    if(this.nx) this.nx.style.display = 'none';
    for(const sel of ['.mg-top','.mg-tags','.mg-help','.mg-stick','.mg-sit']){ const e = this.hud?.root.querySelector(sel); if(e) e.style.display = 'none'; }
    // Auszeichnungen aus der Statistik
    const stats = this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color,
      sitAvg: p.st.sit.length ? p.st.sit.reduce((a,b)=>a+b,0)/p.st.sit.length : null,
      early: p.st.early || null, dist: p.st.dist, rempel:p.st.rempel || null, stoer:p.st.stoer || null }));
    const awards = pickAwards([
      { title:'⚡ Blitzreaktion', stat:'sitAvg', low:true, text:v=>`im Schnitt nach ${v.toFixed(2).replace('.',',')} s gesessen` },
      { title:'🍀 Pechvogel', stat:'early', min:1, text:v=>`${v}× zu früh gedrückt` },
      { title:'💥 Rempler', stat:'rempel', min:2, text:v=>`${v}× jemanden weggerempelt` },
      { title:'📻 Störsender', stat:'stoer', min:1, text:v=>`${v} Fehlalarm${v>1 ? 'e' : ''} ausgelöst` },
      { title:'🕺 Tanzkönig', stat:'dist', min:5, text:v=>`${Math.round(v)} m getanzt` },
    ], stats);
    this.arena.setDome(0.15, 0.12);
    this.pod = showPodium({ scene:this.scene, camera:this._cam, center:V(0, 11.5, 0), title:'Reise nach Jerusalem',
      ranking:r.map(e=>({ ...e, skin:this.players.find(p=>p.m.id===e.id)?.m.skin })), awards, again:this.onAgain ? 'Nochmal' : '', exit:'Zurück' });
    this.pod.done.then(x=>{ if(x==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Effekte ----------
  _giveCrown(w){
    const box = new THREE.Box3().setFromObject(w.c.root);
    const obj = buildCrown(); obj.scale.setScalar(CHAR_SCALE*0.9); this.scene.add(obj);
    this.crown = { obj, p:w, t:0, y:Math.max(1.2, box.max.y - w.body.position.y) + 0.05 };
  }
  _confetti(pos){
    const N = 180, geo = new THREE.PlaneGeometry(0.13, 0.22), mat = new THREE.MeshBasicMaterial({ side:THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, mat, N); im.frustumCulled = false; this.scene.add(im);
    const cols = ['#ff5fa2','#ffd23f','#3fd0ff','#7cff6b','#b18cff','#ff8a3d'], col = new THREE.Color();
    const P = [];
    for(let i=0;i<N;i++){
      const a = Math.random()*Math.PI*2, r = Math.random()*3.2;
      P.push({ p:V(pos.x+Math.cos(a)*r, 5 + Math.random()*4, pos.z+Math.sin(a)*r), v:V((Math.random()-0.5)*1.2, -1.2-Math.random()*1.4, (Math.random()-0.5)*1.2), r:V(Math.random()*6, Math.random()*6, 0), w:V(2+Math.random()*6, 1+Math.random()*5, 0) });
      im.setColorAt(i, col.set(cols[i%cols.length]).multiplyScalar(1.4));
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = V(1,1,1);
    this.fx.push({ obj:im, t:0, life:5, update:(f,dt)=>{
      P.forEach((c,i)=>{ c.p.addScaledVector(c.v, dt); c.p.x += Math.sin(f.t*3+i)*dt*0.4; if(c.p.y<0.05){ c.p.y = 0.05; c.v.set(0,0,0); } else c.r.addScaledVector(c.w, dt);
        m4.compose(c.p, q.setFromEuler(e.set(c.r.x, c.r.y, 0)), one); im.setMatrixAt(i, m4); });
      im.instanceMatrix.needsUpdate = true;
    }, dispose:()=>{ geo.dispose(); mat.dispose(); im.dispose(); } });
  }
  _beam(pos, color){
    const c = new THREE.Color(color).multiplyScalar(2.5);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.9,0.9,20,24,1,true), new THREE.MeshBasicMaterial({ color:c, transparent:true, opacity:0.0, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending }));
    m.position.set(pos.x, 10, pos.z); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:1.4, update:f=>{ const u=f.t/f.life; m.material.opacity = Math.sin(u*Math.PI)*0.6; m.scale.set(1-u*0.6,1,1-u*0.6); }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
  }
  _sparkle(pos, color, n=8, life=0.7){
    if(!this._sparkGeo) this._sparkGeo = new THREE.SphereGeometry(0.07, 6, 4);
    const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(color).multiplyScalar(2.5), transparent:true });
    for(let i=0;i<n;i++){
      const m = new THREE.Mesh(this._sparkGeo, mat); m.position.set(pos.x, (pos.y||0)+0.6, pos.z); this.scene.add(m);
      const v = V((Math.random()-0.5)*4, 2+Math.random()*3, (Math.random()-0.5)*4);
      this.fx.push({ obj:m, t:0, life:life*(0.6+Math.random()*0.6), update:(f,dt)=>{ v.y-=9*dt; m.position.addScaledVector(v,dt); mat.opacity = Math.max(0,1-f.t/f.life); } });
    }
  }
}
