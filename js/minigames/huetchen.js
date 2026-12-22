// Minispiel „Hütchenspiel“ (alle gegen alle, 2–8 Spieler).
// Ein Roboter-Zauberer versteckt eine Plasmakugel unter einem von mehreren Hightech-Bechern und mischt.
// Danach leuchten vor der Bühne Felder auf, eins pro Becher. Man stellt sich auf das Feld, unter dessen Becher
// man die Kugel vermutet. Solange man wählt, sind die anderen unsichtbar (kein Abgucken) und man kann sich nicht
// gegenseitig wegschieben. Unter falschen Feldern geht die Klappe auf.
// Fünf Runden: 3 Becher, 4 Becher, 4 Becher schneller, 4 Becher noch schneller, Finale mit 5 Bechern (kaum noch zu verfolgen).
//
// Benutzung (siehe huetchen.html / js/huetchen.js):
//   const mg = new ShellGame({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', onFinish:ranking=>…, seed? });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]
//   ranking: [{ id, name, color, place }] – Platz 1 zuerst
//
// Für den Online-Modus: Der Mischplan (_mischPlan) hängt nur am seed. Schickt der Host seed und Eingaben,
// sehen alle dieselben Bewegungen.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { spielZeit, zeitlupe, zeitlupeAus, nxRoot, createEmotes, istTouch } from './neu.js';
import { lage, hier } from './netzlage.js';
import { createZoom, hinterKopf } from './kamera.js';
import { modell, bodenMaterial, buehnenGlas, glanz, mitGlanz } from './huetchen-modell.js';
import { zeigeTafel, TAFEL_ZEIT } from './tafel.js';
import { showIntro, showPodium, isPodiumActive, pickAwards, announce } from './common.js';

export const INFO = {
  id:'huetchen', name:'Guess the Ball', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Merk dir, unter welchem Becher die Plasmakugel liegt. Stell dich nach dem Mischen auf das passende Feld. Wer nach fünf Runden die meisten Punkte hat, gewinnt.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);

// ---------- Zum Einstellen ----------
/** becher, zuege = Anzahl Bewegungen, dauer = Sekunden je Bewegung, wahl = Sekunden zum Hinstellen,
 *  doppelt / kreis = Anteil Doppeltausch und „alle rücken weiter“, farbe = Licht der Runde (HDR) */
export const RUNDEN = [
  { titel:'Runde 1', text:'3 Becher',               becher:3, zuege:6,  dauer:0.70, wahl:6.5, punkte:1, doppelt:0,    kreis:0,    farbe:[0.12,0.95,1.75],  css:'#59d8ff' },
  { titel:'Runde 2', text:'4 Becher',               becher:4, zuege:9,  dauer:0.52, wahl:6.5, punkte:2, doppelt:0,    kreis:0,    farbe:[0.85,0.45,1.95],   css:'#b18cff' },
  { titel:'Runde 3', text:'4 Becher, viel schneller', becher:4, zuege:15, dauer:0.31, wahl:6, punkte:3, doppelt:0.12, kreis:0,    farbe:[1.9,0.75,0.14],   css:'#ff9a4a' },
  { titel:'Runde 4', text:'4 Becher, noch schneller', becher:4, zuege:17, dauer:0.25, wahl:6, punkte:4, doppelt:0.15, kreis:0,    farbe:[1.9,0.35,1.1], css:'#ff6fc0' },
  { titel:'Finale',  text:'5 Becher, Höchsttempo',  becher:5, zuege:26, dauer:0.17, wahl:6, punkte:5, doppelt:0.3,  kreis:0.22, farbe:[2.0,0.2,0.38], css:'#ff5a7a' },
];
/** tempo: Faktor auf die Mischdauer, treffer: wie oft ein Bot die Kugel je Runde verfolgen kann */
const LEVEL = {
  easy:   { tempo:1.25, treffer:[0.70,0.48,0.32,0.26,0.20], denk:[0.6,1.6] },
  normal: { tempo:1.0,  treffer:[0.86,0.66,0.44,0.34,0.24], denk:[0.4,1.2] },
  hard:   { tempo:0.88, treffer:[0.94,0.80,0.58,0.44,0.29], denk:[0.3,0.9] },
  pro:    { tempo:0.78, treffer:[0.98,0.90,0.70,0.55,0.34], denk:[0.2,0.6] },
};

// ---------- Maße ----------
const R_ARENA = 13;
const ABSTAND = 2.7;                       // Becher zu Becher, Feld zu Feld
const BUEHNE = { y:1.0, z0:2.9, z1:8.9, w:15.4 };
const BECHER_Z = 5.9, BECHER_H = 1.75, BECHER_R = 0.8;
const FELD = { w:2.34, z0:-0.75, z1:2.05 };
// Auflösung: Kamera fährt zurück und zeigt alle (SPANNUNG), Kugel wird gezeigt, danach gehen die Klappen auf (Sekunden)
const SPANNUNG = 1.6, KLAPPE_AUF = 1.2;
const ZAUN_Z = -1.5;                       // bis zum Ende des Mischens bleibt man dahinter
const HINTEN = -10;
const CHAR_SCALE = 1.0, R_PLAYER = 0.38, WALK = 5.2, GRAV = 24;
/** Platz i von links (Blick zur Bühne, also Richtung +z: links ist +x) */
const platzX = (i, n)=>((n-1)/2 - i)*ABSTAND;

function zufall(seed){ let a = seed>>>0; return ()=>{ a = (a + 0x6D2B79F5)|0; let t = Math.imul(a ^ (a>>>15), 1|a); t = (t + Math.imul(t ^ (t>>>7), 61|t)) ^ t; return ((t ^ (t>>>14))>>>0)/4294967296; }; }

/**
 * Mischplan einer Runde: { start, zuege:[{ wege:[{ von, nach, z }], dauer }], ziel }
 * z = wie weit der Becher dabei nach hinten (+) oder vorn (−) ausweicht. start/ziel = Platz der Kugel.
 */
export function mischPlan(r, rnd, tempo=1){
  const n = r.becher, weite = d=>d===1 ? 1.0 : d===2 ? 1.9 : 2.1;
  const tausch = (a,b)=>{ const w = weite(Math.abs(a-b)), s = rnd()<0.5 ? 1 : -1; return [{ von:a, nach:b, z:w*s }, { von:b, nach:a, z:-w*s }]; };
  let plan = null;
  for(let versuch=0; versuch<60; versuch++){
    const start = (rnd()*n)|0; let ort = start, dabei = 0, alt = '';
    const zuege = [];
    while(zuege.length < r.zuege){
      const w = rnd(); let wege, key;
      if(w < r.kreis){
        const rechts = rnd()<0.5, s = rnd()<0.5 ? 1 : -1;
        wege = Array.from({ length:n }, (_,i)=>{ const j = rechts ? (i+1)%n : (i+n-1)%n; return { von:i, nach:j, z:Math.abs(i-j)>1 ? 2.1*s : 0 }; });
        key = 'k'+zuege.length;
      } else if(w < r.kreis + r.doppelt && n>=4){
        const a = n===5 && rnd()<0.5 ? 1 : 0, b = n===5 && a===0 && rnd()<0.5 ? 3 : a+2;
        wege = [...tausch(a,a+1), ...tausch(b,b+1)]; key = `d${a}${b}`;
      } else {
        const a = (rnd()*n)|0; let b = (rnd()*(n-1))|0; if(b>=a) b++;
        wege = tausch(a,b); key = Math.min(a,b)+'-'+Math.max(a,b);
      }
      if(key===alt) continue;            // nicht direkt wieder zurücktauschen
      alt = key;
      const weg = wege.find(x=>x.von===ort); if(weg){ ort = weg.nach; dabei++; }
      zuege.push({ wege, dauer:r.dauer*tempo*(Math.max(...wege.map(x=>Math.abs(x.von-x.nach)))>1 ? 1.12 : 1) });
    }
    plan = { start, zuege, ziel:ort };
    if(dabei >= r.zuege*0.45) break;
  }
  return plan;
}

// ---------- Ton ----------
class Ton {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; this.an = false; this.next = 0; this.step = 0; this.bpm = 96; this.dicht = 0; }
  _c(){
    if(!this.ctx){ try{ this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination); this.mus = this.ctx.createGain(); this.mus.gain.value = 0; this.mus.connect(this.out);
      const len = this.ctx.sampleRate; this.rausch = this.ctx.createBuffer(1, len, len); const d = this.rausch.getChannelData(0); for(let i=0;i<len;i++) d[i] = Math.random()*2-1; }catch(e){ return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*0.3;       // Jan: Sounds leise halten
    return this.ctx;
  }
  tone(freq, dur, { type='triangle', vol=0.12, slide=0, delay=0, pan=0, ziel=null, at=null }={}){
    const c = this._c(); if(!c) return; const t = at ?? c.currentTime+delay;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq*slide), t+dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur); o.connect(g); this._pan(g, pan, ziel); o.start(t); o.stop(t+dur+0.02);
  }
  noise(dur, { vol=0.2, freq=900, end=200, type='bandpass', delay=0, pan=0, ziel=null, at=null }={}){
    const c = this._c(); if(!c) return; const t = at ?? c.currentTime+delay;
    const s = c.createBufferSource(); s.buffer = this.rausch; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40,end), t+dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur); s.connect(f); f.connect(g); this._pan(g, pan, ziel); s.start(t, Math.random()*0.5); s.stop(t+dur+0.02);
  }
  _pan(g, pan, ziel){ if(pan && this.ctx.createStereoPanner){ const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-0.8, Math.min(0.8, pan)); g.connect(p); p.connect(ziel||this.out); } else g.connect(ziel||this.out); }
  wisch(dauer, pan){ this.noise(Math.max(0.09, dauer*0.8), { vol:0.2, freq:700, end:2600, pan }); this.tone(190, Math.max(0.06, dauer*0.5), { vol:0.06, slide:1.5, pan }); }
  klonk(pan=0){ this.tone(170, 0.16, { vol:0.22, slide:0.5, pan }); this.tone(880, 0.09, { type:'square', vol:0.025, pan }); }
  kugel(){ [523,784,1046].forEach((f,i)=>this.tone(f, 0.3, { type:'sine', vol:0.09, delay:i*0.08 })); this.tone(130, 0.7, { type:'sawtooth', vol:0.03, slide:2 }); }
  felder(){ [392,523,659,784].forEach((f,i)=>this.tone(f, 0.2, { vol:0.11, delay:i*0.06 })); }
  tick(eng){ this.tone(eng?1500:1000, 0.06, { type:'square', vol:eng?0.06:0.035 }); }
  wirbel(d){ const n = Math.round(d*22); for(let i=0;i<n;i++) this.noise(0.05, { vol:0.05+0.12*i/n, freq:1800, end:900, delay:i*d/n }); }
  richtig(){ [659,831,988,1319].forEach((f,i)=>this.tone(f, 0.3, { vol:0.13, delay:i*0.08 })); }
  klappe(){ this.noise(0.3, { vol:0.35, freq:500, end:90, type:'lowpass' }); this.tone(95, 0.35, { type:'sawtooth', vol:0.09, slide:0.5 }); }
  fall(){ this.tone(820, 1.1, { type:'sine', vol:0.09, slide:0.16 }); }
  daneben(){ this.tone(220, 0.35, { type:'sawtooth', vol:0.07, slide:0.6 }); }
  // Schleichmusik: gezupfter Bass, Besen, kleine Melodie. Je Runde schneller, beim Mischen dichter.
  musik(an, bpm=this.bpm, dicht=this.dicht){ const c = an ? this._c() : this.ctx; this.dicht = dicht; if(!c) { this.an = an; return; } if(an && !this.an){ this.next = c.currentTime+0.08; this.step = 0; } this.an = an; this.bpm = bpm; this.mus.gain.setTargetAtTime(an ? 0.8 : 0, c.currentTime, an?0.2:0.12); }
  aus(){ this.an = false; if(this.ctx){ this.mus.gain.cancelScheduledValues(this.ctx.currentTime); this.mus.gain.value = 0; } }
  update(){
    if(!this.an || !this.ctx) return; const c = this.ctx; this.out.gain.value = this.getVolume()*0.3;
    if(this.next < c.currentTime-0.5) this.next = c.currentTime;
    while(this.next < c.currentTime+0.14){
      const s = this.step%32, d = 60/this.bpm/2, t = this.next + (s%2 ? d*0.16 : 0), z = { ziel:this.mus, at:t };
      const bass = [45,0,52,0,48,0,52,51,50,0,57,0,53,0,52,0, 45,0,52,0,48,0,52,51,52,0,47,0,44,0,40,0][s], hz = m=>440*Math.pow(2,(m-69)/12);
      if(bass) this.tone(hz(bass), 0.26, { ...z, type:'triangle', vol:0.3 });
      if(s%2===0) this.noise(0.05, { ...z, vol:s%8===4 ? 0.16 : 0.05, freq:s%8===4 ? 2200 : 7000, end:3000 });
      else if(this.dicht) this.noise(0.03, { ...z, vol:0.05, freq:8000, end:5000 });
      const mel = this.dicht ? [69,0,0,72,0,71,69,0,0,65,0,0,64,0,0,0, 69,0,0,72,0,76,75,76,0,71,0,68,0,0,64,0][s] : 0;
      if(mel) this.tone(hz(mel), 0.16, { ...z, type:'square', vol:0.045 });
      this.step++; this.next += d;
    }
  }
}

// ---------- Hilfen ----------
function canvasTex(w,h,draw){ const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'),w,h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
const glowMat = (r,g,b,o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b), ...o });
const FONT = 'Unbounded, Rubik, Arial, sans-serif';
function weg(obj){ obj.parent?.remove(obj); obj.traverse(o=>{ if(o.userData.fest) return; o.geometry?.dispose(); if(o.material) for(const m of [].concat(o.material)){ m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); } }); }

// ---------- Welt ----------
function buildWorld(){
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#5a3f8a'),0.45), 0.0016);
  const city = buildCity(scene, { minDist:150 }); city.group.position.y -= 70;
  const world = new THREE.Group(); scene.add(world);
  const licht = new THREE.Color(0.35,1.5,2.3), lichtZiel = licht.clone();   // Farbe der Runde
  const farbig = [];                                                        // Materialien, die ihr folgen
  const folgt = (m, k=1)=>{ farbig.push([m, k]); return m; };

  // Licht
  scene.add(new THREE.HemisphereLight('#ffe6d8', '#5a4f8a', 1.35));
  const sun = new THREE.DirectionalLight('#fff0dc', 2.3); sun.position.set(-9, 20, -14); sun.target.position.set(0,0,2);
  sun.castShadow = true; sun.shadow.mapSize.set(2048,2048); Object.assign(sun.shadow.camera, { left:-15, right:15, top:15, bottom:-15, near:1, far:50 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const spot = new THREE.PointLight('#ffffff', 11, 16, 1.7); spot.position.set(0, 5.6, 3.6); scene.add(spot);

  // Schwebende Plattform: innen hohl, damit man durch die Klappen in die Stadt fällt
  world.add(modell('Rand', folgt(glowMat(1,1,1,{ side:THREE.DoubleSide }), 1.15), { schatten:false }));
  const duesen = []; for(let i=0;i<8;i++){ const a = i/8*Math.PI*2, d = new THREE.Mesh(new THREE.SphereGeometry(0.7, 16, 12), folgt(glowMat(1,1,1), 1)); d.position.set(Math.cos(a)*(R_ARENA-0.7), -2.9, Math.sin(a)*(R_ARENA-0.7)); world.add(d); duesen.push(d); }

  // Boden mit Löchern unter den Feldern (wird je Runde neu geschnitten)
  const bodenMat = mitGlanz(bodenMaterial(licht, R_ARENA), 0.8);
  let boden = null;
  function schneide(n){
    const s = new THREE.Shape(); s.absarc(0, 0, R_ARENA, 0, Math.PI*2, false);
    const loch = (x0,x1,z0,z1)=>{ const h = new THREE.Path(); h.moveTo(x0,-z0); h.lineTo(x1,-z0); h.lineTo(x1,-z1); h.lineTo(x0,-z1); h.closePath(); s.holes.push(h); };
    for(let i=0;i<n;i++){ const x = platzX(i,n); loch(x-FELD.w/2, x+FELD.w/2, FELD.z0, FELD.z1); }
    loch(-7.3, 7.3, BUEHNE.z0+0.3, BUEHNE.z1-0.3);                        // unter der Bühne liegen die Spiegelbilder
    const geo = new THREE.ShapeGeometry(s, 96);
    if(!boden){ boden = new THREE.Mesh(geo, bodenMat); boden.rotation.x = -Math.PI/2; boden.receiveShadow = true; world.add(boden); }
    else { boden.geometry.dispose(); boden.geometry = geo; }
  }

  // Glaskuppel
  const DR = R_ARENA+0.7, T0 = 0.16, KY = 0.74;
  const kuppelMat = new THREE.ShaderMaterial({ transparent:true, depthWrite:false, side:THREE.DoubleSide, uniforms:{ uTime:{value:0}, uTint:{value:licht} },
    vertexShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime; uniform vec3 uTint;
      void main(){ vec3 v=normalize(vW-cameraPosition); float fr=clamp(1.-abs(dot(v,normalize(vN))),0.,1.); fr=fr*fr*fr;
        float lu=abs(fract(vUv.x*32.)-.5), lv=abs(fract(vUv.y*6.)-.5), line=max(smoothstep(.46,.5,lu),smoothstep(.45,.5,lv));
        gl_FragColor=vec4(vec3(.55,.75,1.)*(.1+fr*.6)+mix(vec3(.7,.75,1.1),uTint,.4)*line*.45, clamp(.012+fr*.16+line*.07,0.,1.)); }` });
  const kuppel = new THREE.Mesh(new THREE.SphereGeometry(DR, 96, 32, 0, Math.PI*2, T0, Math.PI/2-T0), kuppelMat); kuppel.scale.y = KY; kuppel.renderOrder = 5; world.add(kuppel);
  const rippenLicht = folgt(glowMat(1,1,1), 0.55);
  for(let i=0;i<8;i++){ const a = (i+0.5)/8*Math.PI*2, bogen = d=>{ const p = []; for(let k=0;k<=16;k++){ const th = T0+(Math.PI/2-T0)*k/16; p.push(V(Math.sin(th)*Math.cos(a)*(DR-d), Math.cos(th)*(DR-d)*KY, Math.sin(th)*Math.sin(a)*(DR-d))); } return new THREE.CatmullRomCurve3(p); };
    world.add(new THREE.Mesh(new THREE.TubeGeometry(bogen(0), 40, 0.085, 8), MAT_RIPPE), new THREE.Mesh(new THREE.TubeGeometry(bogen(0.085), 40, 0.022, 5), rippenLicht)); }
  const kranz = new THREE.Mesh(new THREE.TorusGeometry(Math.sin(T0)*DR, 0.13, 10, 48), MAT_RIPPE); kranz.rotation.x = Math.PI/2; kranz.position.y = Math.cos(T0)*DR*KY; world.add(kranz);

  // Bühne
  const B = BUEHNE, bm = (B.z0+B.z1)/2, bt = B.z1-B.z0;
  const buehnenLicht = folgt(glowMat(1,1,1,{ side:THREE.DoubleSide }), 1.05);
  const buehne = modell('Buehne', buehnenLicht); buehne.position.z = bm; world.add(buehne);
  const kasten = new THREE.Mesh(new THREE.BoxGeometry(B.w-0.7, 3.4, bt-0.7), new THREE.MeshBasicMaterial({ color:'#0a0c24', side:THREE.BackSide })); kasten.position.set(0, B.y-1.72, bm); world.add(kasten);
  const platte = new THREE.Mesh(new THREE.PlaneGeometry(B.w-0.66, bt-0.66), mitGlanz(buehnenGlas(), 0.7)); platte.rotation.x = -Math.PI/2; platte.position.set(0, B.y-0.012, bm); platte.receiveShadow = true; platte.renderOrder = 1; world.add(platte);
  // Lautsprecher-Türme mit Hut
  for(const s of [-1,1]){
    const t = new THREE.Group(); t.position.set(s*9.1, 0, 5.4); world.add(t);
    t.add(modell('Turm', buehnenLicht));
    const h = zylinderhut(folgt); h.position.y = 3.45; h.scale.setScalar(1.25); h.rotation.z = -s*0.12; t.add(h);
  }

  // Zwei Anzeigetafeln neben der Bühne (die Mitte bleibt für den Zauberer und die Anzeige oben frei)
  const tafelMat = new THREE.MeshBasicMaterial({ transparent:true, depthWrite:false, side:THREE.DoubleSide });
  const tafeln = [-1,1].map(s=>{ const m = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.1), tafelMat); m.position.set(s*6.3, 4.6, 9.3); m.rotation.y = Math.PI + s*0.22; world.add(m); return m; });
  let tafelAlt = '';
  function schrift(gross, klein, farbe){
    const k = gross+klein+farbe; if(k===tafelAlt) return; tafelAlt = k; tafelMat.map?.dispose();
    tafelMat.map = canvasTex(1024, 208, (g,w,h)=>{ g.fillStyle = 'rgba(8,10,34,.55)'; g.beginPath(); g.roundRect(4,4,w-8,h-8,34); g.fill(); g.strokeStyle = farbe; g.lineWidth = 5; g.stroke(); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `900 84px ${FONT}`; g.shadowColor = farbe; g.shadowBlur = 22; g.fillStyle = '#fff'; g.fillText(gross, w/2, h*0.4); g.shadowBlur = 0; g.font = '700 38px Rubik, Arial, sans-serif'; g.fillStyle = farbe; g.fillText(klein, w/2, h*0.79); });
    tafelMat.needsUpdate = true;
  }
  schrift('GUESS THE BALL', 'Skynest Party · Neustadt 2099', '#59d8ff');

  // Zuschauer-Drohnen
  const drohnen = []; const dGeo = new THREE.SphereGeometry(0.3, 16, 10), aGeo = new THREE.SphereGeometry(0.11, 10, 8), dMat = new THREE.MeshStandardMaterial({ color:'#eef1ff', metalness:0.3, roughness:0.3 });
  for(let i=0;i<7;i++){ const d = new THREE.Group(), k = new THREE.Mesh(dGeo, dMat); k.scale.y = 0.65; d.add(k); const a = new THREE.Mesh(aGeo, folgt(glowMat(1,1,1), 1.2)); a.position.z = 0.25; d.add(a); world.add(d); drohnen.push({ d, w:Math.PI*(0.1 + i*0.133), ph:i*1.9 }); }

  function update(t, dt){
    city.update(t, dt); glanz(scene.environment); licht.lerp(lichtZiel, 1-Math.exp(-dt*3)); farbig.forEach(([m,k])=>m.color.copy(licht).multiplyScalar(k));
    bodenMat.userData.u.uTime.value = kuppelMat.uniforms.uTime.value = t; spot.color.copy(licht).lerp(new THREE.Color(1.6,1.6,1.6), 0.6);
    duesen.forEach((d,i)=>d.scale.setScalar(1+Math.sin(t*6+i)*0.1)); tafeln.forEach((m,i)=>m.position.y = 4.6 + Math.sin(t*0.9+i*2)*0.08);
    drohnen.forEach(o=>{ const w = o.w + Math.sin(t*0.15+o.ph)*0.06; o.d.position.set(Math.cos(w)*11.2, 6+Math.sin(t*1.1+o.ph)*0.5, Math.sin(w)*11.2); o.d.lookAt(0, 1.8, 5); });
  }
  schneide(3);
  return { scene, world, update, schneide, schrift, licht, folgt, setLicht:f=>lichtZiel.setRGB(...f) };
}
const MAT_RIPPE = mitGlanz(new THREE.MeshPhysicalMaterial({ color:'#dfe6ff', roughness:0.25, clearcoat:1 }), 0.8);
function zylinderhut(folgt){
  return modell('Hut', folgt(glowMat(1,1,1,{ side:THREE.DoubleSide }), 1.2));
}

// ---------- Becher, Kugel, Roboter ----------
function buildTisch(arena){
  const gruppe = new THREE.Group(); arena.world.add(gruppe);
  const f = arena.folgt, glut = f(glowMat(1,1,1,{ side:THREE.DoubleSide }), 1.15), spiegelLicht = f(glowMat(1,1,1,{ side:THREE.DoubleSide }), 0.9);
  // Alle Becher sind genau gleich (kein Wiedererkennen). bild = Spiegelbild unter der Glasplatte der Bühne
  const spiegel = new THREE.Group(); spiegel.scale.y = -1; spiegel.position.y = BUEHNE.y*2; gruppe.add(spiegel);
  const becher = Array.from({ length:5 }, ()=>{
    const g = modell('Becher', glut), bild = modell('Becher', spiegelLicht, { schatten:false, empfangen:false }); g.visible = bild.visible = false; gruppe.add(g); spiegel.add(bild); return { g, bild, platz:0, hoch:0 };
  });
  const kugelBild = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 16), glowMat(1.9,1.0,0.3)); spiegel.add(kugelBild);
  // Plasmakugel
  const kugel = new THREE.Group(); gruppe.add(kugel);
  const kern = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 20), new THREE.ShaderMaterial({ uniforms:{ uTime:{value:0} },
    vertexShader:`varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP=position; vN=normalMatrix*normal; vec4 m=modelViewMatrix*vec4(position,1.); vV=-m.xyz; gl_Position=projectionMatrix*m; }`,
    fragmentShader:`varying vec3 vP; varying vec3 vN; varying vec3 vV; uniform float uTime;
      void main(){ vec3 p=vP*13.; float w=sin(p.x+uTime*3.+sin(p.y*1.3+uTime*2.))+sin(p.y*1.2-uTime*2.4+sin(p.z+uTime))+sin(p.z*1.1+uTime*2.7); float blitz=pow(1.-abs(sin(w*1.4)),5.);
        float fr=1.-abs(dot(normalize(vN),normalize(vV))); gl_FragColor=vec4(vec3(1.,.55,.12)*.9+vec3(2.6,2.2,1.3)*blitz+vec3(2.2,.7,.2)*fr*fr,1.); }` })); kugel.add(kern);
  const gitter = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.43, 1)), new THREE.LineBasicMaterial({ color:new THREE.Color(1.8,1.3,0.5) })); kugel.add(gitter);
  const ringe = [0.47,0.53].map((r,i)=>{ const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.028, 10, 64), i ? new THREE.MeshStandardMaterial({ color:'#f3f5ff', metalness:0.5, roughness:0.2 }) : glowMat(2.4,1.5,0.4)); kugel.add(m); return m; });
  const schein = new THREE.PointLight('#ffb24a', 14, 7, 1.6); kugel.add(schein);
  // Roboter-Zauberer
  const robo = new THREE.Group(); robo.position.set(0, 3.5, 9.4); robo.rotation.y = Math.PI; gruppe.add(robo);
  const weiss = mitGlanz(new THREE.MeshPhysicalMaterial({ color:'#eef1ff', roughness:0.25, clearcoat:1, clearcoatRoughness:0.08 }), 0.75), schwarz = mitGlanz(new THREE.MeshPhysicalMaterial({ color:'#0b0f24', roughness:0.1, clearcoat:1 }), 1);
  const kopf = new THREE.Group(); kopf.position.y = 0.95; robo.add(kopf);
  const schaedel = new THREE.Mesh(new THREE.SphereGeometry(0.72, 40, 28), weiss); schaedel.scale.set(1.12,0.92,0.95); schaedel.castShadow = true; kopf.add(schaedel);
  const visier = new THREE.Mesh(new THREE.SphereGeometry(0.72, 40, 20, Math.PI*0.14, Math.PI*0.72, Math.PI*0.3, Math.PI*0.32), schwarz); visier.scale.set(1.15,0.95,1.02); kopf.add(visier);
  const augen = [-0.24,0.24].map(x=>{ const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.075,0.12,6,14), glut); a.position.set(x, 0.05, 0.71); kopf.add(a); return a; });
  const hut = zylinderhut(f); hut.position.set(0.06,0.58,0); hut.rotation.z = -0.12; hut.scale.setScalar(1.15); kopf.add(hut);
  const rumpf = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.16, 1.1, 32), schwarz); rumpf.position.y = -0.35; robo.add(rumpf);
  for(const s of [-1,1]){ const fl = new THREE.Mesh(new THREE.ConeGeometry(0.15,0.3,4), glut); fl.rotation.z = s*Math.PI/2; fl.position.set(s*0.15, 0.12, 0.5); robo.add(fl); }
  const strahl = new THREE.Mesh(new THREE.ConeGeometry(0.36,0.9,24,1,true), new THREE.MeshBasicMaterial({ color:'#9fd8ff', transparent:true, opacity:0.25, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide })); strahl.rotation.x = Math.PI; strahl.position.y = -1.3; robo.add(strahl);
  const haende = [-1,1].map(s=>{
    const g = new THREE.Group(), b = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 16), weiss); b.scale.set(1,0.6,1.1); b.castShadow = true; g.add(b);
    for(let i=0;i<4;i++){ const w = i===3 ? 0 : (i-1)*0.5, fi = new THREE.Mesh(new THREE.CapsuleGeometry(0.06,0.2,6,10), weiss); if(i===3){ fi.position.set(-s*0.24,-0.08,-0.05); fi.rotation.z = s*0.9; } else { fi.position.set(Math.sin(w)*0.26,-0.1,-Math.cos(w)*0.28); fi.rotation.x = 0.9; } g.add(fi); }
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.17,0.045,8,24), glut); m.position.set(0,0.05,0.24); g.add(m); gruppe.add(g); return { g, s, ziel:V(s*2,3.4,8) };
  });
  const blick = V(0,1,BECHER_Z);
  function update(t, dt){
    for(const b of becher){ b.bild.visible = b.g.visible; if(b.g.visible){ b.bild.position.copy(b.g.position); b.bild.rotation.copy(b.g.rotation); } } kugelBild.visible = kugel.visible; kugelBild.position.copy(kugel.position);
    kern.material.uniforms.uTime.value = t; gitter.rotation.set(t*0.7,t*0.9,0); ringe[0].rotation.set(t*1.7,t*0.6,0); ringe[1].rotation.set(0.6,t*1.3,t*0.8); schein.intensity = 13+Math.sin(t*9)*2;
    robo.position.y = 3.5 + Math.sin(t*1.6)*0.1; robo.position.x += (blick.x*0.12 - robo.position.x)*Math.min(1,dt*4);
    const dy = THREE.MathUtils.clamp((blick.x-robo.position.x)*0.11, -0.6, 0.6);
    kopf.rotation.y += (dy - kopf.rotation.y)*Math.min(1, dt*9); kopf.rotation.x = 0.2 + Math.sin(t*1.1)*0.03; augen.forEach(a=>a.scale.y = (t%3.7)<0.12 ? 0.15 : 1);
    haende.forEach(h=>{ h.g.position.lerp(h.ziel, 1-Math.exp(-dt*26)); h.g.rotation.y = Math.sin(t*2+h.s)*0.1; });
  }
  const ruhe = t=>haende.forEach(h=>h.ziel.set(robo.position.x + h.s*1.55, 3.3+Math.sin(t*1.8+h.s)*0.14, 8.6));
  return { gruppe, becher, kugel, robo, haende, blick, update, ruhe };
}

// ---------- Felder ----------
function buildFelder(n, arena){
  const g = new THREE.Group(); arena.world.add(g);
  const tiefe = FELD.z1-FELD.z0, mitte = (FELD.z0+FELD.z1)/2;
  const felder = Array.from({ length:n }, (_,i)=>{
    const x = platzX(i,n);
    const nr = canvasTex(256, 320, (c,w,h)=>{ const v = c.createRadialGradient(w/2,h/2,20,w/2,h/2,h*0.62); v.addColorStop(0,'#1c1c1c'); v.addColorStop(1,'#5a5a5a'); c.fillStyle = v; c.fillRect(0,0,w,h);
      c.strokeStyle = '#fff'; c.lineWidth = 7; const e = 46, m = 16; for(const [x,y,sx,sy] of [[m,m,1,1],[w-m,m,-1,1],[m,h-m,1,-1],[w-m,h-m,-1,-1]]){ c.beginPath(); c.moveTo(x+sx*e,y); c.lineTo(x,y); c.lineTo(x,y+sy*e); c.stroke(); }
      c.fillStyle = '#fff'; c.font = `900 150px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(i+1), w/2, h/2+8); });
    nr.center.set(0.5,0.5); nr.rotation = Math.PI;
    const oben = new THREE.MeshStandardMaterial({ color:'#0c1030', roughness:0.25, metalness:0.3, emissive:'#ffffff', emissiveMap:nr, emissiveIntensity:0 }), saum = glowMat(1,1,1,{ side:THREE.DoubleSide });
    // Klappe hängt an der Kante zur Bühne
    const angel = new THREE.Group(); angel.position.set(x, 0, FELD.z1);
    const klappe = modell('Klappe', saum, { schatten:false }); klappe.position.set(0, 0.006, -tiefe/2); angel.add(klappe); g.add(angel);
    const anzeige = new THREE.Mesh(new THREE.PlaneGeometry(FELD.w-0.52, tiefe-0.52), oben); anzeige.rotation.x = -Math.PI/2; anzeige.position.set(0, 0.008, -tiefe/2); anzeige.receiveShadow = true; angel.add(anzeige);
    const schacht = modell('Schacht', saum, { schatten:false }); schacht.position.set(x, 0, mitte); g.add(schacht);
    // Lichtvorhang und Nummer über dem Becher
    const vorhang = new THREE.Mesh(new THREE.BoxGeometry(FELD.w, 1.7, tiefe), new THREE.ShaderMaterial({ transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending, uniforms:{ uA:{value:0}, uCol:{value:new THREE.Color(1,1,1)} },
      vertexShader:`varying float vY; varying vec3 vN; void main(){ vY=position.y/1.7+.5; vN=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`, fragmentShader:`varying float vY; varying vec3 vN; uniform float uA; uniform vec3 uCol; void main(){ if(abs(vN.y)>.5) discard; gl_FragColor=vec4(uCol*pow(1.-vY,2.5)*uA,1.); }` })); vorhang.position.set(x,0.86,mitte); g.add(vorhang);
    const schild = new THREE.Mesh(new THREE.PlaneGeometry(0.8,0.8), new THREE.MeshBasicMaterial({ transparent:true, opacity:0, depthWrite:false, side:THREE.DoubleSide, map:canvasTex(160,160,(c,w,h)=>{ c.fillStyle = 'rgba(8,10,34,.75)'; c.beginPath(); c.arc(w/2,h/2,72,0,7); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 7; c.stroke(); c.fillStyle = '#fff'; c.font = `900 84px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(i+1), w/2, h/2+5); }) }));
    schild.rotation.y = Math.PI; schild.position.set(x, 0.52, BUEHNE.z0-0.09); g.add(schild);
    return { i, x, angel, oben, saum, vorhang, schild, offen:0, offenZiel:0, hell:0, hellZiel:0, farbe:new THREE.Color(1,1,1) };
  });
  return { felder, n,
    update(t, dt){ for(const f of felder){
      f.hell += (f.hellZiel-f.hell)*Math.min(1, dt*8); f.oben.emissive.copy(f.farbe); f.oben.emissiveIntensity = f.hell*(0.8+Math.sin(t*5)*0.1); f.saum.color.copy(arena.licht).multiplyScalar(0.3).lerp(f.farbe, f.hell); f.vorhang.material.uniforms.uA.value = f.hell*0.32*(1-f.offen); f.vorhang.material.uniforms.uCol.value.copy(f.farbe); f.schild.material.opacity = f.hell; f.schild.material.color.copy(f.farbe).lerp(new THREE.Color(1.3,1.3,1.3), 0.5);
      f.offen += (f.offenZiel-f.offen)*Math.min(1, dt*(f.offenZiel ? 14 : 6)); f.angel.rotation.x = -f.offen*1.62; } },
    weg(){ weg(g); } };
}

// ---------- CSS ----------
const CSS = `
.hs .hidden{display:none!important}
.hs{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff;--f:#59d8ff}
.hs .mg-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,860px)}
.hs .mg-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);background:linear-gradient(180deg,#fff,var(--f));-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 3px 10px rgba(8,10,34,.6))}
.hs .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.hs .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.16);font-size:13px;font-weight:600;transition:border-color .2s,background .2s}
.hs .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.hs .mg-chip b{font-family:Unbounded,sans-serif;font-size:12px;color:#ffd23f}
.hs .mg-chip.gut{border-color:#7cff9b;background:rgba(20,80,45,.8)} .hs .mg-chip.schlecht{border-color:#ff6b6b;background:rgba(90,20,32,.8)}
.hs .mg-row{display:flex;gap:8px;align-items:center}
.hs .mg-runden{display:flex;gap:5px} .hs .mg-runden i{width:22px;height:7px;border-radius:4px;background:rgba(255,255,255,.22)} .hs .mg-runden i.an{background:var(--f);box-shadow:0 0 8px var(--f)}
.hs .mg-status{font-weight:700;font-size:15px;padding:6px 16px;border-radius:99px;background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.14)}
.hs .mg-uhr{position:relative;width:min(72vw,420px);height:16px;border-radius:9px;background:rgba(8,12,34,.7);border:1px solid rgba(255,255,255,.25);overflow:hidden}
.hs .mg-uhr i{position:absolute;inset:0;transform-origin:left;background:linear-gradient(90deg,var(--f),#fff)} .hs .mg-uhr.eng i{background:#ff5a5a}
.hs .mg-uhr u{position:absolute;top:0;bottom:0;left:0;right:0;background:rgba(8,12,34,.82);transform-origin:right}
.hs .mg-banner{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;font-size:clamp(28px,6.5vw,78px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);white-space:pre-line;width:96vw}
.hs .mg-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:10px}
.hs .mg-banner.unten{top:80%;font-size:clamp(24px,4.4vw,54px)} body.nx-klein .hs .mg-banner.unten{top:82%!important}
.hs .mg-banner.pop{animation:hsPop .5s cubic-bezier(.2,1.6,.4,1)}
@keyframes hsPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.hs .mg-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.18)}
.hs .mg-tag::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:6px;vertical-align:1px}
.hs .mg-tag.you{border-color:#ffd23f}
.hs .mg-flash{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 180px 50px var(--fc,#ff3d3d)} .hs .mg-flash.on{animation:hsFlash 1s ease-out}
@keyframes hsFlash{0%{opacity:.5}100%{opacity:0}}
.hs .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#d4dcf5;background:rgba(8,12,34,.6);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.hs .mg-stick{position:absolute;left:24px;bottom:24px;width:130px;height:130px;border-radius:50%;background:rgba(8,12,34,.4);border:2px solid rgba(255,255,255,.2);pointer-events:auto;touch-action:none}
.hs .mg-stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.35)}
@media (max-width:700px){ .hs .mg-top{top:66px} .hs .mg-chip{font-size:11px;padding:3px 8px} .hs .mg-help{display:none} body.nx-klein .hs .mg-banner{top:36%!important} }
@media (pointer:coarse){ .hs .mg-help{display:none} }
@media (prefers-reduced-motion:reduce){ .hs *{animation:none!important} }
`;

// ---------- Das Minispiel ----------
export class ShellGame {
  constructor({ getVolume }={}){
    this.arena = buildWorld(); this.scene = this.arena.scene; this.tisch = buildTisch(this.arena); this.ton = new Ton(getVolume);
    this.players = []; this.fx = []; this.keys = new Set(); this.touch = { x:0, z:0, active:false };
    this.active = false; this.phase = 'aus'; this.t = 0; this.camYaw = 0; this.camPitch = 0.34; this._w = V(0,0,0); this._pos = V(0,8,-18); this._look = V(0,1,3);
    // Mausrad (Handy: zwei Finger): von der Ego-Perspektive bis 18 m hinter der Figur
    this.zoom = createZoom({ key:'huetchen', start:6.2, max:18, aktiv:()=>this.active && !this.pod && this._thirdActive() });
    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea') || this.phase==='ende' && e.target.closest?.('button')) return;
      const k = e.code;
      if(e.type!=='keydown'){ this.keys.delete(k); return; }
      if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(k)) e.preventDefault();
      this.keys.add(k);
    };
    this._onBlur = ()=>this.keys.clear();
    this._onMouse = e=>{
      if(!this.active || this.pod || e.target.closest?.('button,select,input,.mgc-pod,.mgc-intro,.mg-stick,#setup')) return;
      if(e.type==='contextmenu'){ e.preventDefault(); return; }
      if(e.type==='mousemove'){ this._mx = e.clientX/innerWidth; const c = THREE.MathUtils.clamp;
        this.camYaw -= c(e.movementX,-120,120)*0.0028; this.camPitch = c(this.camPitch + c(e.movementY,-120,120)*0.0022, -0.5, 1.25); return; }
      if(e.button===0 && this._thirdActive() && !document.pointerLockElement){ try{ const r = document.body.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ document.body.requestPointerLock(); }catch(e2){} }); }catch(err){} }
    };
    this._tischLeer();
  }
  _me(){ return this.players.find(p=>p.m.human===0); }
  _zwei(){ return this.players.some(p=>p.m.human===1); }
  _thirdActive(){ return !!this._me() && !this._zwei(); }
  /** Kulisse fürs Menü: drei angehobene Becher, die Kugel schwebt darunter */
  _tischLeer(){
    this._neueFelder(3); const T = this.tisch;
    T.becher.forEach((b,i)=>{ b.g.visible = i<3; b.platz = i; b.hoch = i===1 ? 1.5 : 0; b.g.position.set(platzX(i,3), BUEHNE.y+b.hoch, BECHER_Z); b.g.rotation.set(0,0,0); });
    T.kugel.visible = true; T.kugel.position.set(0, BUEHNE.y+0.6, BECHER_Z);
  }
  _neueFelder(n){ this.felder?.weg(); this.arena.schneide(n); this.felder = buildFelder(n, this.arena); }
  /** Bewegt nur die Kulisse (Menü) */
  menue(t, dt){ this.arena.update(t, dt); this.tisch.ruhe(t); this.tisch.update(t, dt); this.felder.update(t, dt); }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', onFinish, onAgain, onExit, seed=(Math.random()*2**32)>>>0 }){
    this.stop();
    Object.assign(this, { onFinish, onAgain, onExit, level:LEVEL[difficulty] || LEVEL.normal, active:true, t:0, phaseT:0, phase:'intro', runde:-1, _resultShown:false, seed, rnd:zufall(seed) });
    document.activeElement?.blur?.(); zeitlupeAus();
    this._buildHud(); this.nx = nxRoot();
    // Aufstellung: Menschen stehen hinten in der Mitte, damit ihnen niemand die Sicht verdeckt
    const leute = players.slice(0,8), vorn = leute.length>4 ? leute.length>>1 : 0, hinten = leute.length-vorn;
    const reihe = (n,z)=>Array.from({ length:n }, (_,i)=>V(((n-1)/2-i)*1.9, 0, z)).sort((a,b)=>Math.abs(a.x)-Math.abs(b.x));
    const frei = [...reihe(hinten, vorn ? -5.6 : -4.4), ...reihe(vorn, -3.3)], plaetze = [];
    for(const mensch of [true,false]) leute.forEach((m,i)=>{ if((m.human!=null)===mensch) plaetze[i] = frei.shift(); });
    this.players = leute.map((m,i)=>{
      const start = plaetze[i];
      const c = createCharacter(m.color), body = new THREE.Group(); body.scale.setScalar(CHAR_SCALE); body.add(c.root); body.position.copy(start); c.setSkin(m.skin); this.scene.add(body);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.4,0.54,40), new THREE.MeshBasicMaterial({ color:new THREE.Color(m.color).multiplyScalar(2.2), transparent:true, opacity:0.85, depthWrite:false })); ring.rotation.x = -Math.PI/2; this.scene.add(ring);
      const tag = document.createElement('div'); tag.className = 'mg-tag'+(hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color); const nm = document.createElement('span'); nm.textContent = m.name; const pk = document.createElement('b'); pk.textContent = '0'; chip.append(document.createElement('i'), nm, pk); this.hud.chips.append(chip);
      return { m, c, body, ring, tag, chip, pk, bot:m.human==null, start, pos:start.clone(), vel:V(0,0,0), face:0, state:'da', moving:false, feld:-1, weg:false, seitT:0, ai:{}, punkte:0, zeit:0,
        st:{ richtig:0, fall:0 } };
    });
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>({ x:p.pos.x, y:p.pos.y+2.3, z:p.pos.z }), sichtbar:p=>p.state==='da' && !p.weg });
    this.players.forEach((p,i)=>setTimeout(()=>{ if(this.active && this.players.includes(p)){ this._beam(p.pos, p.m.color); p.c.show(); } }, 250+i*130));
    this.arena.setLicht(RUNDEN[0].farbe); this.arena.schrift('GUESS THE BALL', 'Wo steckt die Kugel?', RUNDEN[0].css);
    this._abort = new AbortController();
    const humans = this.players.filter(p=>!p.bot).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human }));
    showIntro({ title:'Guess the Ball', tagline:'5 Runden · erst 3 Becher, im Finale 5', accent:'#ffc65a',
      rules:[
        { title:'🔮 Hinschauen', text:'Die Plasmakugel verschwindet unter einem Becher. Dann wird gemischt.' },
        { title:'🎯 Hinstellen', text:'Danach leuchten Felder auf, eins pro Becher. Stell dich auf das richtige.' },
        { title:'👻 Kein Abgucken', text:'Beim Auswählen sind die anderen unsichtbar. Erst bei der Auflösung siehst du, wer wo stand.' },
        { title:'🕳️ Klappe auf', text:'Falsches Feld? Dann geht es abwärts. In der nächsten Runde bist du wieder dabei.' },
      ],
      controls:[['WASD','Laufen'],['Maus','Umschauen'],['Mausrad','Zoom bis Ego'],...(this._zwei() ? [['Pfeile','Spieler 2']] : [])],
      touchControls:[['Stick','Laufen']], humans, botCount:this.players.length-humans.length, signal:this._abort.signal,
    }).then(()=>{ if(this.active && this.phase==='intro') this._rundeStart(0); });
    for(const n of ['keydown','keyup']) addEventListener(n, this._onKey); addEventListener('blur', this._onBlur);
    for(const n of ['mousedown','mousemove','contextmenu']) addEventListener(n, this._onMouse);
    this.zoom.an(); this.camYaw = 0; this.camPitch = 0.34; this._head = null; this._mx = null;
    this._status(`${this.players.length} Spieler · ${RUNDEN.length} Runden`);
  }
  stop(){
    this.ton.aus(); zeitlupeAus(); this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null;
    if(!this.active && !this.players.length) return;
    this.active = false; this.phase = 'aus'; this.zoom.aus(); this._ego = null;
    for(const n of ['keydown','keyup']) removeEventListener(n, this._onKey); removeEventListener('blur', this._onBlur);
    for(const n of ['mousedown','mousemove','contextmenu']) removeEventListener(n, this._onMouse);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this._abort?.abort(); this.pod?.close(); this.pod = null; clearTimeout(this._bannerT);
    this.players.forEach(p=>{ p.body.parent?.remove(p.body); p.ring.parent?.remove(p.ring); p.ring.geometry.dispose(); p.ring.material.dispose(); }); this.players = [];
    this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.dispose?.(); }); this.fx = [];
    this.hud?.root.remove(); this.hud = null; this.keys.clear(); this.touch.x = this.touch.z = 0; this.touch.active = false;
    if(this.zaun){ weg(this.zaun); this.zaun = null; }
    this._tischLeer();
  }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('mg-css-huetchen')){ const st = document.createElement('style'); st.id = 'mg-css-huetchen'; st.textContent = CSS; document.head.append(st); }
    const root = document.createElement('div'); root.className = 'hs';
    root.innerHTML = `<div class="mg-tags"></div>
      <div class="mg-top"><div class="mg-title">Guess the Ball</div><div class="mg-chips"></div><div class="mg-row"><div class="mg-runden">${RUNDEN.map(()=>'<i></i>').join('')}</div><div class="mg-status"></div></div>
      <div class="mg-uhr hidden"><i></i><u></u></div></div>
      <div class="mg-flash"></div><div class="mg-banner hidden"></div>
      <div class="mg-help">Laufen: WASD · Umschauen: Maus · Mausrad: Zoom<br>2. Spieler: Pfeiltasten</div>`;
    document.body.append(root); const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.mg-tags'), chips:q('.mg-chips'), status:q('.mg-status'), runden:q('.mg-runden'), uhr:q('.mg-uhr'), banner:q('.mg-banner'), flash:q('.mg-flash') };
    if(istTouch()) this._buildTouch(root);
  }
  _buildTouch(root){
    const stick = document.createElement('div'), knob = document.createElement('b'); stick.className = 'mg-stick'; stick.append(knob); let id = null;
    const move = e=>{ const r = stick.getBoundingClientRect(); let dx = (e.clientX-r.left-r.width/2)/(r.width/2), dy = (e.clientY-r.top-r.height/2)/(r.height/2); const l = Math.hypot(dx,dy); if(l>1){ dx/=l; dy/=l; } this.touch.x = dx; this.touch.z = dy; knob.style.transform = `translate(${dx*37}px,${dy*37}px)`; };
    stick.addEventListener('pointerdown', e=>{ id = e.pointerId; stick.setPointerCapture(id); this.touch.active = true; move(e); });
    stick.addEventListener('pointermove', e=>{ if(e.pointerId===id) move(e); });
    const end = e=>{ if(e.pointerId!==id) return; id = null; this.touch.x = this.touch.z = 0; this.touch.active = false; knob.style.transform = ''; };
    stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end); root.append(stick);
  }
  _status(t){ if(this.hud && this.hud.status.textContent!==t) this.hud.status.textContent = t; }
  _banner(gross, klein, ms=0){
    if(!this.hud) return; const b = this.hud.banner; b.textContent = gross; if(klein){ const s = document.createElement('small'); s.textContent = klein; b.append(s); }
    b.classList.remove('hidden','pop'); b.classList.toggle('unten', this.phase==='aufloesung'); void b.offsetWidth; b.classList.add('pop'); clearTimeout(this._bannerT); if(ms) this._bannerT = setTimeout(()=>b.classList.add('hidden'), ms);
  }
  _flash(farbe){ const f = this.hud?.flash; if(!f) return; f.style.setProperty('--fc', farbe); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }

  // ---------- Ablauf ----------
  _zu(phase){ this.phase = phase; this.phaseT = 0; }
  _rundeStart(i){
    const r = this.r = RUNDEN[i]; this.runde = i; this.plan = mischPlan(r, this.rnd, this.level.tempo); this.zug = -1; this.zugT = 0; this._geklonkt = false; this._letzterTick = -1;
    this._zu('zeigen'); this._neueFelder(r.becher); this.arena.setLicht(r.farbe); this.arena.schrift(r.titel.toUpperCase(), `${r.text} · ${r.punkte} ${r.punkte===1 ? 'Punkt' : 'Punkte'}`, r.css);
    this.hud.root.style.setProperty('--f', r.css); [...this.hud.runden.children].forEach((e,k)=>e.classList.toggle('an', k<=i)); this.hud.tafel?.remove();
    this._banner(r.titel, `${r.text} · ${r.punkte} ${r.punkte===1 ? 'Punkt' : 'Punkte'}`, 1700); if(i===RUNDEN.length-1) announce('Finale!');
    this._status('Merk dir den Becher mit der Kugel'); this.ton.musik(true, [96,108,122,134,148][i], 0);
    this.tisch.becher.forEach((b,k)=>{ b.g.visible = k<r.becher; b.platz = k; b.hoch = 1.9; });
    if(this.zaun) weg(this.zaun); this.zaun = this._bauZaun(r.farbe);
    for(const p of this.players){
      p.feld = -1; p.seitT = 0; p.chip.classList.remove('gut','schlecht'); p.vel.set(0,0,0);
      if(i>0){ const alt = p.state; p.pos.copy(p.start); p.face = 0; p.body.rotation.set(0,0,0); p.state = 'da'; if(alt!=='da') p.c.show(); this._beam(p.pos, p.m.color); }
      if(p.bot) this._botPlan(p);
    }
  }
  _bauZaun(f){
    const m = new THREE.Mesh(new THREE.PlaneGeometry(25.6, 1.0), new THREE.ShaderMaterial({ transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending, uniforms:{ uTime:{value:0}, uA:{value:1}, uCol:{value:new THREE.Color(...f)} },
      vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader:`varying vec2 vUv; uniform float uTime, uA; uniform vec3 uCol; void main(){ float l=smoothstep(.93,1.,vUv.y)+smoothstep(.06,0.,vUv.y); float s=smoothstep(.75,1.,abs(fract((vUv.x*60.+vUv.y)-uTime*.4)-.5)*2.); gl_FragColor=vec4(uCol*(l*.9+s*.10+.04)*uA,1.); }` }));
    m.position.set(0, 0.5, ZAUN_Z+0.25); this.arena.world.add(m); return m;
  }
  _wahlStart(){
    this._zu('wahl'); this.wahlRest = this.r.wahl; this.felder.felder.forEach(f=>{ f.hellZiel = 1; f.farbe.setRGB(...this.r.farbe); }); this.ton.felder(); this.ton.musik(true, this.ton.bpm, 0);
    this._status('Stell dich auf ein Feld'); this._banner('Wo ist die Kugel?', 'Stell dich auf ein Feld', 1300); this.hud.uhr.classList.remove('hidden'); this._verstecken(true);
  }
  /** Feld unter der Figur. rand: so weit daneben zählt noch */
  _feldVon(p, rand=0){
    if(p.state!=='da' || p.pos.z < FELD.z0-rand || p.pos.z > FELD.z1+rand) return -1; let best = -1, bd = FELD.w/2+rand;
    for(const f of this.felder.felder){ const d = Math.abs(p.pos.x-f.x); if(d<bd){ bd = d; best = f.i; } } return best;
  }
  /** Beim Auswählen sieht man nur sich selbst, damit niemand abgucken kann. (Zwei Menschen an einem Gerät: beide bleiben sichtbar.) */
  _verstecken(an){
    if(!this.players.some(p=>!p.bot)) return;
    for(const p of this.players){ if((lage.runde ? hier(p) : !p.bot) || p.weg===an) continue; p.weg = an; p.body.visible = !an; if(an && p.state==='da') this._beam(p.pos, p.m.color); }
  }
  _wahlEnde(){
    this._zu('spannung'); this._verstecken(false); this.hud.uhr.classList.add('hidden'); this.ton.musik(false); this.ton.wirbel(SPANNUNG-0.05);
    for(const p of this.players){ p.vel.set(0,0,0); p.moving = false; p.feld = this._feldVon(p, 0.3); }
    this._status('Und die Kugel ist …'); this.hud.banner.classList.add('hidden');
  }
  _aufloesen(){
    this._zu('aufloesung'); const ziel = this.plan.ziel, r = this.r; let dabei = 0;
    this.felder.felder.forEach(f=>{ const gut = f.i===ziel; f.farbe.setRGB(...(gut ? [0.4,2.4,0.8] : [2.6,0.3,0.3])); f.hellZiel = 1; if(!gut) f.auf = KLAPPE_AUF; });
    this.tisch.kugel.visible = true; this.ton.kugel(); if(this.runde===RUNDEN.length-1) zeitlupe(0.8, 0.35);
    this._funken(V(platzX(ziel,r.becher), BUEHNE.y+0.6, BECHER_Z-0.6), '#ffb24a', 18);
    for(const p of this.players){
      const gut = p.feld===ziel; p.gewinn = 0;
      if(gut){ dabei++; p.gewinn = r.punkte; p.punkte += p.gewinn; p.st.richtig++; p.zeit += p.seitT; setTimeout(()=>{ if(this.active && p.state==='da') p.c.cheer(); }, 350); this.emotes?.bot(p, 3, 0.3, 0.5); }
      else if(p.feld>=0){ p.fallT = KLAPPE_AUF; this.emotes?.bot(p, 2, 0.35, KLAPPE_AUF-0.45); }
      p.chip.classList.add(gut ? 'gut' : 'schlecht'); p.pk.textContent = p.punkte;
      if(hier(p) && !this._zwei()){
        if(gut) this._banner('Richtig!', `+${p.gewinn} ${p.gewinn===1 ? 'Punkt' : 'Punkte'}`, 1700); else this._banner(p.feld<0 ? 'Kein Feld!' : 'Daneben!', `Die Kugel war unter Becher ${ziel+1}`, 1700);
        this._flash(gut ? '#4dff8c' : '#ff3d3d'); gut ? this.ton.richtig() : this.ton.daneben();
      }
    }
    if(this._zwei() || !this._me()){ this._banner(`Becher ${ziel+1}!`, null, 1500); this.ton.richtig(); }
    this._status(dabei ? `${dabei} von ${this.players.length} lagen richtig` : 'Niemand lag richtig!');
  }
  _zeigeTafel(){
    this._zu('tafel'); this.camYaw = 0; const zwei = this._zwei();
    this.hud.tafel = zeigeTafel({ root:this.nx, titel:'Punktestand', runde:this.runde+1, runden:RUNDEN.length, farbe:this.r.css,
      zeilen:this.ranking().map(e=>{ const p = this.players.find(q=>q.m.id===e.id); return { id:e.id, name:e.name, color:e.color, skin:p.m.skin, ich:hier(p) && (zwei ? 'P'+(p.m.human+1) : true), vorher:p.punkte-(p.gewinn||0), plus:p.gewinn||0, punkte:p.punkte }; }) });
    this.hud.banner.classList.add('hidden');
  }
  _ende(){
    this._zu('ende'); const w = this.ranking()[0], p = this.players.find(q=>q.m.id===w.id); this._banner(`${w.name} gewinnt!`, `${p.punkte} Punkte`, 2300); if(p.state==='da') p.c.dance();
  }
  ranking(){
    // Gleichstand: öfter richtig, dann wer schneller auf dem richtigen Feld stand
    return [...this.players].sort((a,b)=>b.punkte-a.punkte || b.st.richtig-a.st.richtig || a.zeit-b.zeit).map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, place:i+1 }));
  }
  _showResult(){
    this._resultShown = true; const r = this.ranking(); this.onFinish?.(r); this.nx.style.display = 'none'; this.hud.root.style.display = 'none'; this.zoom.zeigen(null);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    const awards = pickAwards([
      { title:'🦅 Adlerauge', stat:'richtig', min:2, text:v=>`${v}× den richtigen Becher gefunden` },
      { title:'⚡ Schnellmerker', stat:'tempo', low:true, text:v=>`nach ${v.toFixed(1).replace('.',',')} s auf dem richtigen Feld` },
      { title:'🕳️ Fallobst', stat:'fall', min:2, text:v=>`${v}× durch die Klappe gefallen` },
    ], this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, ...p.st, tempo:p.st.richtig>=2 ? p.zeit/p.st.richtig : null })));
    this.pod = showPodium({ scene:this.scene, camera:this._cam, center:V(0,17,0), title:'Guess the Ball', ranking:r.map(e=>({ ...e, skin:this.players.find(p=>p.m.id===e.id).m.skin })), awards, again:this.onAgain ? 'Nochmal' : '', exit:'Zurück' });
    this.pod.done.then(x=>{ if(x==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  update(dt, camera){
    if(!this.active) return;
    dt = spielZeit(dt); this.t += dt; this.phaseT += dt; const t = this.t;
    this.arena.update(t, dt); this.ton.update();
    if(this.phase==='zeigen') this._zeigen(); else if(this.phase==='mischen') this._mischen(dt); else if(this.phase==='wahl') this._wahl(dt); else if(this.phase==='spannung'){ if(this.phaseT>SPANNUNG) this._aufloesen(); }
    else if(this.phase==='aufloesung'){
      const w = this.tisch.becher.filter((b,i)=>i<this.r.becher);
      for(const b of w) b.hoch = 2.35*THREE.MathUtils.smoothstep(this.phaseT, b.platz===this.plan.ziel ? 0 : 0.35, b.platz===this.plan.ziel ? 0.4 : 0.9);
      this.tisch.haende.forEach(h=>h.ziel.set(platzX(this.plan.ziel,this.r.becher)+h.s*1.1, BUEHNE.y+1.5+Math.sin(t*7)*0.1, BECHER_Z)); this.tisch.blick.x = platzX(this.plan.ziel,this.r.becher);
      for(const f of this.felder.felder) if(f.auf!=null && this.phaseT>f.auf){ f.auf = null; f.offenZiel = 1; this.ton.klappe(); }
      if(this.phaseT>KLAPPE_AUF+2.1){ if(this.runde>=RUNDEN.length-1) this._ende(); else this._zeigeTafel(); }
    } else if(this.phase==='tafel'){ if(this.phaseT>TAFEL_ZEIT) this._rundeStart(this.runde+1); }
    else if(this.phase==='ende'){ if(this.phaseT>2.3 && !this._resultShown) this._showResult(); }
    if(!this.active) return;
    if(['intro','ende','tafel','spannung'].includes(this.phase)) this.tisch.ruhe(t);
    this._tischSetzen(); this.tisch.update(t, dt); this.felder.update(t, dt);
    if(this.zaun){ const u = this.zaun.material.uniforms, z = ['zeigen','mischen'].includes(this.phase) ? 1 : 0; u.uTime.value = t; u.uA.value += (z-u.uA.value)*Math.min(1, dt*7); this.zaun.scale.y = Math.max(0.01, u.uA.value); this.zaun.position.y = 0.5*this.zaun.scale.y; }
    this._step(dt); this._visuals(dt); this.emotes?.update(dt);
    if(this.pod) this.pod.update(dt); if(!this.pod || !isPodiumActive()) this._kamera(dt, camera);
  }
  // Kugel zeigen: schwebt über der Bühne, fliegt an ihren Platz, die Becher senken sich
  _zeigen(){
    const u = this.phaseT, T = this.tisch, n = this.r.becher, zx = platzX(this.plan.start, n), k = T.kugel, S = THREE.MathUtils.smoothstep, flug = S(u, 0.9, 1.7);
    k.visible = u<2.75; k.scale.setScalar(Math.max(0.01, S(u,0.1,0.6))); k.position.set(zx*flug, BUEHNE.y+0.56 + (1-flug)*1.15 + Math.sin(flug*Math.PI)*0.35, THREE.MathUtils.lerp(BECHER_Z-2.2, BECHER_Z, flug));
    if(flug>0.5 && !this._kugelTon){ this._kugelTon = true; this.ton.kugel(); } if(u<0.5) this._kugelTon = false;
    const ab = S(u, 2.2, 2.75); T.becher.forEach((b,i)=>{ if(i<n) b.hoch = 1.9*(1-ab*ab); }); if(ab>=1 && !this._geklonkt){ this._geklonkt = true; this.ton.klonk(); }
    T.blick.x = k.position.x; T.haende.forEach(h=>h.ziel.set(zx*flug + h.s*(1.25-ab*0.6), BUEHNE.y+(ab>0 ? 1.95+1.9*(1-ab*ab) : 2.6), BECHER_Z+0.5));
    if(u>3.25){ this._zu('mischen'); this._status('Augen auf die Kugel!'); this.ton.musik(true, this.ton.bpm, 1); }
  }
  _mischen(dt){
    const P = this.plan.zuege; this.zugT += dt;
    while(this.zug<0 || this.zugT >= P[this.zug]?.dauer){
      if(this.zug>=0){ this.zugT -= P[this.zug].dauer; const w = P[this.zug].wege; this._wer.forEach((b,i)=>{ b.platz = w[i].nach; }); } else this.zugT = 0;
      this.zug++; if(this.zug>=P.length){ this._wer = null; this._wahlStart(); return; }
      this._wer = P[this.zug].wege.map(w=>this.tisch.becher.find((b,i)=>i<this.r.becher && b.platz===w.von)); this.ton.wisch(P[this.zug].dauer, -platzX(P[this.zug].wege[0].nach, this.r.becher)/8);
    }
  }
  /** Becher (und Zauberhände) an ihren Platz setzen, auch mitten im Tausch */
  _tischSetzen(){
    const n = this.r?.becher ?? 3, T = this.tisch; if(this.phase==='intro') return;
    for(let i=0;i<n;i++){ const b = T.becher[i]; b.g.position.set(platzX(b.platz,n), BUEHNE.y+0.01+b.hoch, BECHER_Z); b.g.rotation.set(0,0,0); }
    if(this.phase==='mischen' && this._wer){
      const Z = this.plan.zuege[this.zug], roh = Math.min(1, this.zugT/Z.dauer), s = this.runde<2 ? THREE.MathUtils.lerp(roh, roh*roh*(3-2*roh), 0.7) : roh, a = Math.PI*s, k = (1-Math.cos(a))/2;
      Z.wege.forEach((w,i)=>{ const b = this._wer[i], x0 = platzX(w.von,n), x1 = platzX(w.nach,n); b.g.position.x = x0+(x1-x0)*k; b.g.position.z = BECHER_Z + w.z*Math.sin(a); b.g.rotation.z = -(x1-x0)*0.02*Math.sin(a); });
      const h = [this._wer[0].g.position, this._wer[1].g.position].sort((p,q)=>p.x-q.x); T.haende.forEach((o,i)=>{ const p = h[i]; o.ziel.set(p.x, p.y+BECHER_H+0.24, p.z+0.12); }); T.blick.x = (h[0].x+h[1].x)/2;
    } else if(this.phase==='wahl'){ T.haende.forEach(h=>h.ziel.set(T.robo.position.x+h.s*(1.5+Math.sin(this.t*2)*0.2), 3.2+Math.sin(this.t*3+h.s)*0.2, 8.4)); T.blick.x = Math.sin(this.t*1.2)*5; }
    if(this.phase==='spannung'){ for(let i=0;i<n;i++){ const b = T.becher[i], w = Math.sin(this.t*42+i)*0.02*Math.min(1,this.phaseT); b.g.rotation.z = w; b.g.rotation.x = w*0.7; } }
    if(['mischen','wahl','spannung'].includes(this.phase)) T.kugel.visible = false;
    if(['aufloesung','tafel','ende'].includes(this.phase)){ const auf = this.phase==='aufloesung' ? THREE.MathUtils.smoothstep(this.phaseT,0.2,0.75) : 1; T.kugel.scale.setScalar(1+auf*0.25); T.kugel.position.set(platzX(this.plan.ziel,n), BUEHNE.y+0.56+auf*1.0+Math.sin(this.t*3)*0.05*auf, BECHER_Z-auf*0.5); }
  }
  _wahl(dt){
    this.wahlRest -= dt; const r = this.r, h = this.hud, s = Math.ceil(this.wahlRest);
    h.uhr.querySelector('u').style.transform = `scaleX(${THREE.MathUtils.clamp(this.phaseT/r.wahl,0,1)})`; h.uhr.classList.toggle('eng', this.wahlRest<2.5);
    if(s<=3 && s>0 && s!==this._letzterTick){ this._letzterTick = s; this.ton.tick(s===1); }
    for(const p of this.players){ const f = this._feldVon(p); if(f!==p._f){ p._f = f; p.seitT = this.phaseT; } }
    if(this.wahlRest<=0) this._wahlEnde();
  }

  // ---------- Bots ----------
  /** Schon beim Rundenstart auswürfeln, ob der Bot die Kugel verfolgen kann */
  _botPlan(p){
    const L = this.level, n = this.r.becher, ziel = this.plan.ziel, gut = Math.random()<L.treffer[this.runde]; let wahl = ziel; if(!gut) wahl = (ziel+1+((Math.random()*(n-1))|0))%n;
    // Unsichere Bots stellen sich erst auf ein anderes Feld und entscheiden sich noch um
    const zuerst = Math.random() < (gut ? 0.15 : 0.35) ? (Math.random()*n)|0 : wahl;
    p.ai = { wahl, zuerst, warte:L.denk[0]+Math.random()*(L.denk[1]-L.denk[0]), wechsel:this.r.wahl*(0.4+Math.random()*0.2),
      platz:V((Math.random()-0.5)*1.5, 0, FELD.z0+0.55+Math.random()*1.7), bummel:p.start.clone(), bummelT:Math.random()*2 };
  }
  _botDir(p, dt){
    const a = p.ai;
    if(this.phase!=='wahl'){
      if((a.bummelT-=dt)<0){ a.bummelT = 1.5+Math.random()*3; a.bummel.set(p.start.x+(Math.random()-0.5)*1.4, 0, Math.min(ZAUN_Z-0.6, p.start.z+(Math.random()-0.5)*1.2)); }
      return this._hin(p, a.bummel.x, a.bummel.z, 0.35, 0.5);
    }
    if(this.phaseT<a.warte) return { x:0, z:0 };
    const f = this.phaseT<a.wechsel ? a.zuerst : a.wahl;
    return this._hin(p, platzX(f,this.r.becher)+a.platz.x, a.platz.z, 0.2, 0.95);
  }
  _hin(p, x, z, tol, tempo){ const dx = x-p.pos.x, dz = z-p.pos.z, d = Math.hypot(dx,dz); if(d<tol) return { x:0, z:0 }; const s = Math.min(1, d/0.7)*tempo; return { x:dx/d*s, z:dz/d*s }; }

  // ---------- Bewegung ----------
  _dir(p){
    const k = this.keys, zwei = this._zwei(); let x = 0, z = 0; const pfeile = ()=>{ if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z+=1; if(k.has('ArrowDown')) z-=1; };
    if(p.m.human===0){ if(k.has('KeyA')) x-=1; if(k.has('KeyD')) x+=1; if(k.has('KeyW')) z+=1; if(k.has('KeyS')) z-=1; if(!zwei) pfeile(); if(this.touch.active){ x = this.touch.x; z = -this.touch.z; } } else pfeile();
    const l = Math.hypot(x,z); if(l>1){ x/=l; z/=l; } const y = zwei ? 0 : this.camYaw, fx = Math.sin(y), fz = Math.cos(y);
    return { x:z*fx - x*fz, z:z*fz + x*fx };
  }
  _step(dt){
    const frei = ['zeigen','mischen','wahl'].includes(this.phase), vorn = this.phase==='wahl' ? FELD.z1-0.05 : ZAUN_Z-0.25;
    for(const p of this.players){
      if(p.fallT>0 && (p.fallT-=dt)<=0){ p.state = 'fall'; p.vel.set((Math.random()-0.5)*0.4,0,-0.5); p.st.fall++; if(hier(p)) this.ton.fall(); }
      if(p.state==='fall'){ p.vel.y -= GRAV*dt; p.pos.addScaledVector(p.vel, dt); if(p.pos.y<-55){ p.state = 'weg'; p.c.hide(); } continue; }
      if(p.state!=='da') continue;
      const d = frei ? p.bot ? this._botDir(p, dt) : this._dir(p) : { x:0, z:0 }, k = 1-Math.exp(-dt*14);
      p.vel.x += (d.x*WALK-p.vel.x)*k; p.vel.z += (d.z*WALK-p.vel.z)*k; if(frei){ p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt; }
      const sp = frei ? Math.hypot(p.vel.x,p.vel.z) : 0; p.moving = sp>0.5; if(p.moving) p.face = Math.atan2(p.vel.x,p.vel.z); else if(p.bot || !frei) p.face = 0;
    }
    // Beim Auswählen geht man durch die (unsichtbaren) anderen hindurch, niemand wird vom Feld geschoben
    if(frei && this.phase!=='wahl') for(let i=0;i<this.players.length;i++) for(let j=i+1;j<this.players.length;j++){
      const a = this.players[i], b = this.players[j]; if(a.state!=='da' || b.state!=='da') continue; const dx = b.pos.x-a.pos.x, dz = b.pos.z-a.pos.z, d = Math.hypot(dx,dz)||0.001, u = (R_PLAYER*2-d)/2; if(u<=0) continue;
      a.pos.x -= dx/d*u; a.pos.z -= dz/d*u; b.pos.x += dx/d*u; b.pos.z += dz/d*u;
    }
    if(frei) for(const p of this.players) if(p.state==='da'){
      p.pos.z = THREE.MathUtils.clamp(p.pos.z, HINTEN, vorn); const r = Math.hypot(p.pos.x,p.pos.z), m = R_ARENA-0.9; if(r>m){ p.pos.x *= m/r; p.pos.z *= m/r; }
    }
  }
  _visuals(dt){
    const t = this.t;
    for(const p of this.players){
      p.c.update(t, dt); p.body.position.copy(p.pos);
      if(p.state==='da'){ let d = p.face-p.body.rotation.y; d = Math.atan2(Math.sin(d),Math.cos(d)); p.body.rotation.y += d*Math.min(1, dt*13); if(['zeigen','mischen','wahl'].includes(this.phase)){ p.c.run(p.moving, 0.6+Math.hypot(p.vel.x,p.vel.z)/WALK*0.7); p._stand = false; } else if(!p._stand){ p._stand = true; p.c.run(false); } }
      else { p.body.rotation.x += dt*2.4; p.body.rotation.z += dt*1.3; }
      p.ring.visible = p.state==='da' && !p.weg; p.ring.position.set(p.pos.x, 0.035, p.pos.z); 
      if(this._cam){ const w = this._w.set(p.pos.x, p.pos.y+2.15, p.pos.z).project(this._cam); p.tag.style.left = (w.x+1)/2*innerWidth+'px'; p.tag.style.top = (1-w.y)/2*innerHeight+'px'; p.tag.style.opacity = w.z>1 || p.state!=='da' || p.weg || this._ego===p || ['intro','tafel','ende'].includes(this.phase) ? 0 : ['zeigen','mischen'].includes(this.phase) ? 0.55 : 1; }
    }
    for(let i=this.fx.length-1;i>=0;i--){ const f = this.fx[i]; f.t += dt; f.update(f, dt); if(f.t>f.life){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
  }

  // ---------- Kamera ----------
  /** Wie weit die Kamera in der Übersicht ist: 0 = hinter der Figur, 1 = alle Felder und Becher im Bild */
  _uebersicht(){
    const S = THREE.MathUtils.smoothstep, u = this.phaseT;
    return this.phase==='spannung' ? S(u, 0, 0.85) : ['aufloesung','ende'].includes(this.phase) ? 1 : this.phase==='tafel' ? 1-S(u, TAFEL_ZEIT-1.3, TAFEL_ZEIT-0.2) : 0;
  }
  _kamera(dt, camera){
    this._cam = camera; const intro = this.phase==='intro' ? Math.max(0, 1-this.t/2.4) : 0; let fov = 60;
    if(this._thirdActive()){
      const me = this._me();
      if(!document.pointerLockElement && this._mx!=null){ const e = this._mx<0.06 ? -(0.06-this._mx)/0.06 : this._mx>0.94 ? (this._mx-0.94)/0.06 : 0; this.camYaw -= e*dt*2.4; }
      // Hochkant (Handy): weiter aufziehen, damit alle fünf Becher ins Bild passen
      const asp = camera.aspect||1.6; if(asp<1) fov = Math.min(80, Math.max(60, THREE.MathUtils.radToDeg(2*Math.atan(0.38/asp))));
      this.zoom.update(dt); const faellt = me.state!=='da' || this._uebersicht()>0.15; this.zoom.zeigen(faellt ? null : me.body); this._ego = this.zoom.ego && !faellt ? me : null;
      // Beim Sturz bleibt die Kamera oben an der Klappe und zeigt weiter die Bühne
      const h = this._head || (this._head = V(me.pos.x,1.75,me.pos.z)), k = 1-Math.exp(-dt*12); if(!faellt){ h.x += (me.pos.x-h.x)*k; h.z += (me.pos.z-h.z)*k; }
      hinterKopf(this.zoom, { kopf:h, f:{ x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) }, pitch:this.camPitch, seite:0.7, augen:0.15, schauY:-0.15, pos:this._pos, look:this._look }); if(this._pos.y<0.35) this._pos.y = 0.35;
    } else {
      // Zwei Menschen an einem Gerät (oder nur Bots): gemeinsame Kamera hinter allen, Bühne und Felder im Bild
      this._ego = null; const weit = Math.max(1, 1.5/(camera.aspect||1.6)), k = 1-Math.exp(-dt*2.5), vor = ['wahl','spannung','aufloesung'].includes(this.phase) ? 1.5 : 0;
      this._pos.lerp(V(0, 7.6*weit, -14.5*weit+vor), k); this._look.lerp(V(0, 0.9, 2.4), k); fov = 50;
    }
    camera.position.copy(this._pos); camera.position.y += intro*7; camera.position.z -= intro*9; camera.lookAt(this._look);
    const ue = this._thirdActive() ? this._uebersicht() : 0;
    if(ue>0){
      const asp = camera.aspect||1.6, f = asp<1 ? 65 : 50, halb = this.r.becher*ABSTAND/2+0.9, d = Math.max(14, halb/(Math.tan(THREE.MathUtils.degToRad(f/2))*asp));
      const q = this._q || (this._q = new THREE.Quaternion()), ziel = this._ueZiel || (this._ueZiel = V(0,0,0)); q.copy(camera.quaternion); ziel.set(0, 0.5*d+1, 1.8-0.866*d);
      camera.position.lerp(ziel, ue); const p = this._w.copy(camera.position); camera.position.copy(ziel); camera.lookAt(0, 1, 1.8); camera.quaternion.slerpQuaternions(q, camera.quaternion.clone(), ue); camera.position.copy(p);
      fov += (f-fov)*ue;
    }
    if(Math.abs(camera.fov-fov)>0.01){ camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }

  // ---------- Effekte ----------
  _beam(pos, farbe){
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.6,0.6,9,24,1,true), new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(2), transparent:true, opacity:0, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending })); m.position.set(pos.x,4.5,pos.z); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.9, update:f=>{ const u = Math.min(1,f.t/f.life); m.material.opacity = Math.sin(u*Math.PI)*0.45; m.scale.set(1-u*0.7,1,1-u*0.7); }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
  }
  _funken(pos, farbe, n){
    const geo = new THREE.SphereGeometry(0.06,6,4), mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(2.4), transparent:true }), g = new THREE.Group(); this.scene.add(g);
    const v = Array.from({ length:n }, ()=>{ const m = new THREE.Mesh(geo,mat); m.position.set(pos.x,pos.y+0.5,pos.z); g.add(m); return V((Math.random()-0.5)*4,2+Math.random()*3,(Math.random()-0.5)*4); });
    this.fx.push({ obj:g, t:0, life:0.85, update:(f,dt)=>{ v.forEach((q,i)=>{ q.y -= 9*dt; g.children[i].position.addScaledVector(q,dt); }); mat.opacity = Math.max(0,1-f.t/f.life); }, dispose:()=>{ geo.dispose(); mat.dispose(); } });
  }
}
