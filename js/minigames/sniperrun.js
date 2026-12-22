// Minispiel „Sniper Run“ (alle gegen alle, 2–8 Spieler).
// Ein Frachthafen hoch über der Stadt. Oben auf dem Kontrollturm steht der SCHARFSCHÜTZE und sieht immer alles.
// Alle anderen sind Läufer: von Versteck zu Versteck rennen und unten durchs Tor des Turms ins Ziel.
//   Schütze:  wenige Magazine (je nach Spielerzahl), nach jedem Schuss repetieren, leeres Magazin nachladen. Die Kugel braucht
//             einen Moment bis ins Ziel, also vorhalten. Sind alle Magazine leer, ist Schluss mit Schießen.
//   Läufer:   Leertaste = Hechtrolle. Shift (oder C) halten = kriechen: langsam, aber hinter halben Hindernissen unsichtbar. Im Stehen duckt man sich dort von selbst.
//   Deckung:  Container und Barrieren halten alles aus. Kistenstapel: 1. Treffer halbiert, 2. Treffer zerstört.
//             Energietanks explodieren kurz nach einem Treffer. Schwebelaster fahren quer und sind bewegliche Deckung.
//   Geister:  Wer raus ist, fliegt herum und schickt Hologramme los, die dem Schützen Munition klauen.
// Zeitlimit. Der Schütze gewinnt, wenn weniger als die Hälfte der Läufer ins Ziel kommt.
//
// Benutzung (siehe sniperrun.html / js/sniperrun.js):
//   const mg = new SniperRun({ getVolume:()=>0.6 });      // renderPass.scene = mg.scene
//   mg.start({ players, difficulty:'normal', guard:'random'|'me'|'bot', onFinish:ranking=>…, onAgain, onExit });
//   jedes Frame: mg.update(dt, camera);   beenden: mg.stop();
//   players: [{ id, name, color, skin, bot, human:0|1|null }]   ranking: [{ id, name, color, place, role }]
//
// Online (für später): Strecke kommt aus this.seed; _logik() läuft nur beim Host, Schüsse schickt der Schütze als Strahl (_feuer).
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { showIntro, showPodium, isPodiumActive, pickAwards, getFx, announce } from './common.js';
import { leise, spielZeit, zeitlupe, zeitlupeAus, nxRoot, geisterLeiste, geisterLook, geistTasten, geistFlugText, geistAktionText, createEmotes, istTouch } from './neu.js';
import { lage, hier, anzeige } from './netzlage.js';
import { createZoom, hinterKopf } from './kamera.js';
import { ActionMusik } from './actionmusik.js';
import { ladeModelle, modell, instanzen } from './sniper-modelle.js';

export const INFO = {
  id:'sniperrun', name:'Sniper Run', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Einer ist der Scharfschütze auf dem Turm und sieht immer alles. Die anderen rennen von Versteck zu Versteck bis ins Tor unter ihm. Er hat nur wenige Magazine und muss nachladen. Kommt mindestens die Hälfte durch, gewinnen die Läufer.',
};

// ---------- Stellschrauben ----------
const V = (x,y,z)=>new THREE.Vector3(x,y,z), clamp = THREE.MathUtils.clamp;
const CHAR = 1.15;                         // Figuren gut 2 m groß
const R = 0.42;                            // Figur: Radius
const H_STEH = 2.0, H_DUCK = 1.05, H_KRIECH = 0.65;   // Höhe stehend / geduckt / kriechend
const TEMPO = 4.7;                         // Laufen (m/s)
const KRIECH = 1.75;                       // Kriechen (m/s)
const ROLLE_T = 0.44, ROLLE_V = 9.2, ROLLE_CD = 2.6;
const HALF_W = 13;                         // Strecke: x von -13 bis 13
const TOR = 3.7;                           // halbe Breite des Tors
const AUGE = V(0, 9.5, 1.3);               // Auge des Schützen, vorn am Balkon
const BALKON = V(0, 7.68, -0.75);
const KUGEL_V = 240, TREFF_R = 0.5;        // Kugel: Tempo (m/s), Trefferradius der Figur
const REPETIER = 1.05, NACHLADEN = 2.3;    // Sekunden
const TANK_ZEIT = 1.1, TANK_R = 4.2;
const HOLO_T = 3.4, HOLO_CD = 8;
const strecke = n => 47 + n*5;             // n Läufer: Startlinie → Tor in Metern (52 … 82)
const zeit = len => Math.round(24 + len*0.9);
/** Munition je nach Zahl der Läufer: wenige Spieler = weniger Schüsse */
export const munition = n => { const gr = n<=2 ? 3 : n<=4 ? 4 : 5; return { gr, mags:Math.max(2, Math.ceil((n*2.5+3)/gr)) }; };

// Bots. Läufer: mut (Geduld im Versteck in s), rolle (Chance, rechtzeitig zu hechten), tempo. Schütze: ziel (Zielzeit in s), streu (Fehler in m), blick (Reaktion), holo (fällt auf Hologramme rein)
const STUFE = {
  easy:   { geduld:[1.6,4.2], rolle:0.15, tempo:0.90, ziel:[1.2,1.9], streu:1.75, blick:0.55, holo:0.85, schlau:0.2 },
  normal: { geduld:[1.3,3.8], rolle:0.32, tempo:0.96, ziel:[0.95,1.5], streu:1.2, blick:0.38, holo:0.6,  schlau:0.5 },
  hard:   { geduld:[1.1,3.4], rolle:0.45, tempo:1.0,  ziel:[0.75,1.2], streu:1.1, blick:0.26, holo:0.35, schlau:0.8 },
  pro:    { geduld:[1.0,3.2], rolle:0.6,  tempo:1.0,  ziel:[0.55,0.95], streu:1.02, blick:0.18, holo:0.2,  schlau:1.0 },
};
const LACKE = ['#ff7a3d','#23b4c8','#8a5cff','#ffc23a','#ff5f8a','#3f7bff'];
const PITCH_MIN = -0.6, PITCH_MAX = 1.2;

function mulberry32(a){ return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
const rnd = (a,b)=>a+Math.random()*(b-a), gauss = ()=>{ let s=0; for(let i=0;i<4;i++) s+=Math.random()-0.5; return s*1.73; };
const canvasTex = (w,h,draw)=>{ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=8; return t; };
const glow = (c,k=1.7,o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(c).multiplyScalar(k), ...o });
const add = { transparent:true, depthWrite:false, blending:THREE.AdditiveBlending };
const winkel = d=>Math.atan2(Math.sin(d), Math.cos(d));
const S = (n, eins, viele)=>`${n} ${n===1 ? eins : viele}`;

// ---------- Ton ----------
class Ton {
  constructor(v){ this.v = v || (()=>0.6); this.ctx = null; }
  _c(){
    if(!this.ctx){ try{ const c = this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = c.createGain(); this.out.connect(c.destination);
      const d = c.createDelay(1), g = c.createGain(), f = c.createBiquadFilter(); d.delayTime.value = 0.21; g.gain.value = 0.36; f.type = 'lowpass'; f.frequency.value = 1300; this.hall = c.createGain(); this.hall.gain.value = 0.5; this.hall.connect(d); d.connect(f); f.connect(g); g.connect(d); f.connect(this.out);
    }catch(e){ return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.v()*leise(0.32); return this.ctx;
  }
  ton(f, dur, { type='triangle', vol=0.12, slide=0, delay=0, hall=false }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime+delay, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(28, f*slide), t+dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t+0.005); g.gain.exponentialRampToValueAtTime(0.0001, t+dur); o.connect(g); g.connect(this.out); if(hall) g.connect(this.hall); o.start(t); o.stop(t+dur+0.03);
  }
  rausch(dur, { vol=0.3, freq=1200, end=100, type='lowpass', delay=0, hall=false }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime+delay, n = Math.max(1, c.sampleRate*dur|0), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); for(let i=0;i<n;i++) d[i] = (Math.random()*2-1)*Math.pow(1-i/n, 2.2);
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = b; f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40,end), t+dur); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(this.out); if(hall) g.connect(this.hall); s.start(t);
  }
  schuss(){ this.rausch(0.07, { vol:0.7, freq:7000, end:2500 }); this.rausch(0.55, { vol:0.6, freq:1800, end:90, hall:true }); this.ton(130, 0.32, { type:'sine', vol:0.55, slide:0.3, hall:true }); }
  riegel(){ this.rausch(0.05, { vol:0.22, freq:3500, end:1800, type:'bandpass' }); this.ton(720, 0.04, { type:'square', vol:0.03 }); this.rausch(0.06, { vol:0.26, freq:2600, end:1200, type:'bandpass', delay:0.2 }); this.ton(520, 0.05, { type:'square', vol:0.035, delay:0.2 }); }
  magRaus(){ this.rausch(0.08, { vol:0.2, freq:1800, end:700, type:'bandpass' }); this.ton(300, 0.07, { type:'square', vol:0.03, slide:0.6 }); }
  magRein(){ this.rausch(0.09, { vol:0.32, freq:1500, end:600, type:'bandpass' }); this.ton(190, 0.09, { type:'square', vol:0.05, slide:1.5 }); }
  klick(){ this.ton(1500, 0.03, { type:'square', vol:0.04 }); }
  metall(){ this.ton(1900, 0.18, { type:'triangle', vol:0.07, slide:0.7 }); this.ton(2870, 0.12, { type:'sine', vol:0.05, slide:0.8 }); this.rausch(0.09, { vol:0.2, freq:4000, end:900 }); }
  boden(){ this.rausch(0.16, { vol:0.22, freq:1400, end:200 }); }
  bruch(){ this.rausch(0.4, { vol:0.42, freq:2600, end:200 }); this.ton(170, 0.2, { type:'square', vol:0.08, slide:0.5 }); for(let i=0;i<4;i++) this.ton(400+Math.random()*700, 0.06, { type:'triangle', vol:0.05, delay:0.05+i*0.05 }); }
  zisch(){ this.rausch(1.0, { vol:0.18, freq:5000, end:6500, type:'highpass' }); for(let i=0;i<5;i++) this.ton(880+i*120, 0.07, { type:'square', vol:0.045, delay:i*0.19 }); }
  knall(){ this.rausch(0.9, { vol:0.8, freq:1100, end:50, hall:true }); this.ton(75, 0.7, { type:'sine', vol:0.7, slide:0.4 }); }
  vorbei(){ this.rausch(0.22, { vol:0.25, freq:5200, end:900, type:'bandpass' }); }
  rolle(){ this.rausch(0.26, { vol:0.16, freq:900, end:300, type:'bandpass' }); }
  visier(){ this.ton(1250, 0.06, { type:'square', vol:0.035 }); this.ton(1250, 0.06, { type:'square', vol:0.035, delay:0.11 }); }
  raus(){ [620,440,300].forEach((f,i)=>this.ton(f, 0.16, { type:'sawtooth', vol:0.07, delay:i*0.08, slide:0.8 })); }
  treffer(){ this.ton(1320, 0.09, { vol:0.14 }); this.ton(1760, 0.16, { vol:0.12, delay:0.06 }); }
  ziel(){ [784,988,1175].forEach((f,i)=>this.ton(f, 0.2, { vol:0.13, delay:i*0.08 })); }
  holo(){ this.ton(500, 0.3, { type:'sine', vol:0.1, slide:2.4 }); this.ton(760, 0.25, { type:'sine', vol:0.05, slide:2, delay:0.06 }); }
  leer(){ this.ton(240, 0.4, { type:'square', vol:0.07, slide:0.5 }); }
  start(){ this.ton(196, 0.5, { type:'sawtooth', vol:0.08 }); this.ton(294, 0.6, { type:'sawtooth', vol:0.06, delay:0.04 }); }
  sieg(){ [523,659,784,1046].forEach((f,i)=>this.ton(f, 0.26, { vol:0.15, delay:i*0.12 })); }
}

// ---------- Kulisse: Stadt, Licht ----------
function buildWorld(){
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#5a3f8a'), 0.45), 0.0015);
  const city = buildCity(scene, { minDist:170 }); city.group.position.y -= 70;
  const world = new THREE.Group(); scene.add(world);
  scene.add(new THREE.HemisphereLight('#ffeedd', '#5d5a92', 1.25));
  const sun = new THREE.DirectionalLight('#ffe9cc', 2.4); sun.castShadow = true; sun.shadow.mapSize.set(2048,2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.035;
  const rahmen = w=>{ if(sun.userData.w===w) return; sun.userData.w = w; Object.assign(sun.shadow.camera, { left:-w, right:w, top:w, bottom:-w, near:5, far:140 }); sun.shadow.camera.updateProjectionMatrix(); }; rahmen(24);
  scene.add(sun, sun.target);
  const kante = new THREE.DirectionalLight('#9fb4ff', 0.7); kante.position.set(20,14,-22); scene.add(kante);
  const focus = V(0,0,20);
  return { scene, world, city, sun, setFocus(x, z, w=24){ rahmen(w); focus.set(clamp(x,-8,8), 0, z); },
    update(t, dt){ city.update(t, dt); sun.position.set(focus.x-18, 38, focus.z+16); sun.target.position.copy(focus); } };
}

// ---------- Boden: nasses Hafendeck mit Markierungen ----------
function bodenTexturen(zMin, zMax, spuren, len, rng){
  const W = HALF_W*2+3, D = zMax-zMin, px = 34, w = Math.round(W*px), h = Math.round(D*px), X = x=>(x+W/2)*px, Z = z=>(z-zMin)*px, r = (a,b)=>a+rng()*(b-a);
  const farbe = canvasTex(w, h, g=>{
    g.fillStyle = '#4b5178'; g.fillRect(0,0,w,h);
    for(let z=Math.ceil(zMin/4)*4-4; z<zMax; z+=4) for(let x=-16; x<16; x+=4){ const k = r(-9,9); g.fillStyle = `rgb(${72+k},${78+k},${116+k})`; g.fillRect(X(x)+1.5, Z(z)+1.5, 4*px-3, 4*px-3); }
    for(let i=0;i<900;i++){ g.fillStyle = rng()<0.5 ? 'rgba(20,24,52,.05)' : 'rgba(220,228,255,.035)'; const a = r(4,60); g.fillRect(r(0,w), r(0,h), a, r(1,3)); }
    g.strokeStyle = 'rgba(16,19,44,.75)'; g.lineWidth = 3; for(let z=Math.ceil(zMin/4)*4; z<zMax; z+=4){ g.beginPath(); g.moveTo(0,Z(z)); g.lineTo(w,Z(z)); g.stroke(); } for(let x=-16;x<=16;x+=4){ g.beginPath(); g.moveTo(X(x),0); g.lineTo(X(x),h); g.stroke(); }
    g.fillStyle = 'rgba(200,210,240,.4)'; for(let z=Math.ceil(zMin/4)*4; z<zMax; z+=4) for(let x=-12;x<=12;x+=4) for(const [a,b] of [[-.22,-.22],[.22,-.22],[-.22,.22],[.22,.22]]){ g.beginPath(); g.arc(X(x+a),Z(z+b),2.2,0,7); g.fill(); }
    const streifen = (z0,z1,c,x0=-W/2,x1=W/2)=>{ g.save(); g.beginPath(); g.rect(X(x0),Z(z0),(x1-x0)*px,(z1-z0)*px); g.clip(); g.fillStyle = '#23284a'; g.fillRect(0,Z(z0),w,(z1-z0)*px); g.fillStyle = c; const b = .55*px, hh = (z1-z0)*px; for(let x=-hh; x<w+hh; x+=b*2){ g.beginPath(); g.moveTo(x,Z(z1)); g.lineTo(x+b,Z(z1)); g.lineTo(x+b+hh,Z(z0)); g.lineTo(x+hh,Z(z0)); g.fill(); } g.restore(); };
    // Fahrspuren der Schwebelaster
    for(const z of spuren){ g.fillStyle = 'rgba(30,34,64,.6)'; g.fillRect(0,Z(z-1.7),w,3.4*px); streifen(z-1.95,z-1.65,'#ffb52e'); streifen(z+1.65,z+1.95,'#ffb52e'); g.fillStyle = 'rgba(255,255,255,.55)'; for(let x=-W/2;x<W/2;x+=2.4) g.fillRect(X(x),Z(z)-3,1.3*px,6); }
    // Laufrichtung: Pfeile zum Tor, Beschriftung
    const text = (s,x,z,gr,c)=>{ g.save(); g.translate(X(x),Z(z)); g.font = `900 ${gr*px}px Unbounded, Rubik, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = c; g.fillText(s,0,0); g.restore(); };
    const frei = z=>spuren.every(s=>Math.abs(s-z)>3.6);
    for(let z=9; z<len-6; z+=9) if(frei(z)) for(const x of [-8.5,0,8.5]){ g.strokeStyle = 'rgba(255,214,120,.5)'; g.lineWidth = .34*px; g.lineJoin = 'miter'; for(let i=0;i<2;i++){ g.beginPath(); g.moveTo(X(x-1),Z(z+1+i*.9)); g.lineTo(X(x),Z(z+i*.9)); g.lineTo(X(x+1),Z(z+1+i*.9)); g.stroke(); } }
    text('07', -8.6, 4.6, 3.2, 'rgba(255,255,255,.34)'); text('07', 8.6, 4.6, 3.2, 'rgba(255,255,255,.34)');
    g.fillStyle = 'rgba(255,196,60,.92)'; g.fillRect(X(-TOR-.4),Z(.6),(TOR*2+.8)*px,3.4*px*.08); streifen(1.0,1.5,'#ffc83a',-TOR-.4,TOR+.4);
    text('START', 0, len+3.3, 2.0, 'rgba(255,255,255,.42)'); g.fillStyle = '#f4f7ff'; g.fillRect(0,Z(len)-.12*px,w,.24*px); for(let i=0;i<W*2;i++) for(let j=0;j<2;j++) if((i+j)%2){ g.fillRect(i*.5*px,Z(len+.12+j*.5),.5*px,.5*px); }
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = .14*px; for(const s of [-1,1]){ g.beginPath(); g.moveTo(X(s*(HALF_W-.4)),0); g.lineTo(X(s*(HALF_W-.4)),h); g.stroke(); }
  });
  // Nässe: Pfützen spiegeln den Himmel
  const nass = canvasTex(w>>2, h>>2, (g,a,b)=>{ g.fillStyle = '#9a9a9a'; g.fillRect(0,0,a,b); g.filter = 'blur(5px)'; for(let i=0;i<D*1.1;i++){ const x = r(0,a), y = r(0,b), s = r(6,24); g.fillStyle = `rgba(20,20,20,${r(.5,1)})`; for(let k=0;k<4;k++){ g.beginPath(); g.ellipse(x+r(-s,s), y+r(-s,s)*.6, s*r(.5,1.2), s*r(.25,.7), r(0,3), 0, 7); g.fill(); } } g.filter = 'none'; }); nass.colorSpace = THREE.NoColorSpace;
  return { farbe, nass };
}

// ---------- Strecke ----------
function buildCourse(len, seed){
  const rng = mulberry32(seed), r = (a,b)=>a+rng()*(b-a), wahl = l=>l[(rng()*l.length)|0];
  const group = new THREE.Group(), weg = [], keep = x=>{ weg.push(x); return x; };
  const zMin = -9, zMax = len+8, D = zMax-zMin, mz = (zMin+zMax)/2, B = HALF_W*2+3;
  const spuren = len>72 ? [len*0.27, len*0.53, len*0.8] : len>56 ? [len*0.36, len*0.72] : [len*0.5];
  const plan = [], ob = [];                                                  // ob: Hindernisse { typ, x, z, minX, maxX, minZ, maxZ, h, r?, hp?, obj? }

  // Deck
  const metall = keep(new THREE.MeshStandardMaterial({ color:'#5a628f', metalness:0.4, roughness:0.45 })), dunkel = keep(new THREE.MeshStandardMaterial({ color:'#2a3058', metalness:0.4, roughness:0.45 }));
  const box = (w,h,d,x,y,z,m,schatten=false)=>{ const o = new THREE.Mesh(keep(new THREE.BoxGeometry(w,h,d)), m); o.position.set(x,y,z); o.castShadow = schatten; o.receiveShadow = true; group.add(o); return o; };
  const tex = bodenTexturen(zMin, zMax, spuren, len, rng); keep(tex.farbe); keep(tex.nass);
  const boden = new THREE.Mesh(keep(new THREE.PlaneGeometry(B, D)), keep(new THREE.MeshStandardMaterial({ map:tex.farbe, roughnessMap:tex.nass, roughness:0.95, metalness:0.22, envMapIntensity:1.5 }))); boden.rotation.x = -Math.PI/2; boden.position.z = mz; boden.receiveShadow = true; group.add(boden);
  box(B, 1.6, D, 0, -0.81, mz, metall); box(B*0.62, 2.6, D*0.92, 0, -2.8, mz, dunkel);
  for(const s of [-1,1]){ box(8.4, 1.2, D-6, s*(B/2+4.2), -0.95, mz, metall); box(8.4, 0.05, D-6, s*(B/2+4.2), -0.32, mz, dunkel); }
  for(const z of [zMin+8, mz, zMax-8]) for(const s of [-1,1]){ const t = new THREE.Mesh(keep(new THREE.CylinderGeometry(2.2,1.6,1.4,32)), dunkel); t.position.set(s*9,-4.4,z); group.add(t); const f = new THREE.Mesh(keep(new THREE.CylinderGeometry(1.5,1.2,0.3,32)), keep(glow('#59d8ff', 2))); f.position.set(s*9,-5.2,z); group.add(f); }
  // Leuchtkanten und Geländer, an den Laster-Spuren offen
  const licht = keep(glow('#59d8ff', 1.6)), gel = keep(new THREE.MeshStandardMaterial({ color:'#dfe6fb', metalness:0.5, roughness:0.3 }));
  const grenzen = [zMin, ...[...spuren].sort((a,b)=>a-b).flatMap(z=>[z-2.4, z+2.4]), zMax];
  for(let i=0;i<grenzen.length;i+=2){ const a = grenzen[i], b = grenzen[i+1], l = b-a, m = (a+b)/2; for(const s of [-1,1]){ box(0.16,0.1,l,s*(B/2-.12),0.05,m,licht); box(0.1,0.1,l,s*(B/2-.12),1.05,m,gel,true); box(0.05,0.05,l,s*(B/2-.12),0.6,m,gel); for(let z=a+.1; z<=b; z+=Math.max(1.5,(l-.2)/Math.round(l/3))) box(0.09,1.05,0.09,s*(B/2-.12),0.52,z,gel); } }

  // Deckung aufstellen. Oben am Start viele niedrige Barrieren, zum Turm hin hohe Container (der Schütze schaut steil herunter)
  const passt = (x,z,w,d,luft=2.0)=>Math.abs(x)+w/2 < HALF_W-0.3 && spuren.every(s=>Math.abs(s-z) > d/2+2.5) && ob.every(o=>x+w/2 < o.minX-luft || x-w/2 > o.maxX+luft || z+d/2 < o.minZ-luft || z-d/2 > o.maxZ+luft);
  const MASS = { container:[5.0,2.3,2.9], quer:[2.3,5.0,2.9], barriere:[3.2,0.8,1.35], kiste:[2.0,2.0,2.6], tank:[1.9,1.9,3.0] };
  const stelle = (art, x, z)=>{
    const [w,d,h] = MASS[art], typ = art==='quer' ? 'container' : art;
    const o = { typ, x, z, minX:x-w/2, maxX:x+w/2, minZ:z-d/2, maxZ:z+d/2, h, da:true }; ob.push(o);
    const lack = wahl(LACKE);
    if(typ==='kiste' || typ==='tank'){ o.obj = modell(typ, { lack, licht:typ==='kiste' ? '#8dffcf' : '#ffb14d' }); o.obj.position.set(x,0,z); if(typ==='kiste') o.obj.rotation.y = wahl([0,1,2,3])*Math.PI/2; group.add(o.obj); o.lack = lack; if(typ==='kiste') o.hp = 2; else o.r = 0.95; }
    else plan.push({ name:typ, x, y:0, z, dreh:art==='quer' ? wahl([1,-1])*Math.PI/2 : typ==='container' ? wahl([0,Math.PI]) : 0, lack, licht:typ==='container' ? '#aef0ff' : '#ffd27a' });
    return o;
  };
  for(let z = 8.2, reihe = 0; z < len-3.2; reihe++){
    const nah = z<20, n = (rng()<0.62 ? 3 : 4), versatz = r(-2,2);
    for(let i=0;i<n;i++) for(let v=0; v<14; v++){
      const w = rng(), art = nah ? (w<0.55 ? 'container' : w<0.7 ? 'quer' : w<0.9 ? 'kiste' : 'tank') : (w<0.2 ? 'container' : w<0.3 ? 'quer' : w<0.62 ? 'barriere' : w<0.87 ? 'kiste' : 'tank');
      if(art==='tank' && ob.filter(o=>o.typ==='tank').length >= 2+len/20) continue;
      const m = MASS[art], x = clamp(-HALF_W + (i+0.5)/n*HALF_W*2 + versatz + r(-2.2,2.2), -HALF_W+m[0]/2+.5, HALF_W-m[0]/2-.5), zz = z + r(-1,1) + (art==='quer' ? 1 : 0);
      if(zz-m[1]/2 < 6.4 || zz+m[1]/2 > len-2.2 || !passt(x,zz,m[0],m[1], art==='barriere' ? 1.7 : 1.9)) continue;
      stelle(art, x, zz); break;
    }
    z += r(5.2, 6.6);
  }
  // Rand: gestapelte Container und Masten, nur Kulisse
  for(const s of [-1,1]) for(let z=4; z<len+5; z+=5.6){
    if(spuren.some(q=>Math.abs(q-z)<5)) continue;
    const x = s*(B/2+2.6); if(rng()<0.72){ plan.push({ name:'container', x, y:-.3, z, dreh:Math.PI/2, lack:wahl(LACKE), licht:'#aef0ff' }); if(rng()<0.38) plan.push({ name:'container', x:x+s*.2, y:2.62, z:z+r(-.4,.4), dreh:Math.PI/2+r(-.05,.05), lack:wahl(LACKE), licht:'#aef0ff' }); }
    if(rng()<0.5) plan.push({ name:'container', x:x+s*3.0, y:-.3, z, dreh:Math.PI/2, lack:wahl(LACKE), licht:'#aef0ff' });
  }
  for(const s of [-1,1]) for(let z=12; z<len+4; z+=15) plan.push({ name:'mast', x:s*(B/2+.75), y:-.3, z:z+(spuren.some(q=>Math.abs(q-z)<3) ? 4 : 0), dreh:-s*Math.PI/2, licht:'#ffe9c0' });
  const fest = instanzen(plan); group.add(fest);

  // Turm mit Tor, Frachtschiff hinter dem Start
  const turm = modell('turm', { licht:'#ffcf4a' }); group.add(turm);
  const vorhang = new THREE.Mesh(keep(new THREE.PlaneGeometry(7.6, 4.4)), keep(new THREE.ShaderMaterial({ ...add, side:THREE.DoubleSide, uniforms:{ t:{ value:0 } },
    vertexShader:'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader:`varying vec2 u; uniform float t; void main(){ float x=abs(u.x-.5)*2.; if(u.y>1.-max(0.,x-.8)*1.2) discard; float w=.5+.5*sin(u.y*26.-t*3.2+sin(u.x*9.+t)*1.2); float r=smoothstep(.55,1.,x)+smoothstep(.75,1.,u.y); gl_FragColor=vec4(vec3(1.5,.95,.25)*(.10+.16*w*w+.5*r)*(1.-.35*u.y),1.); }` })));
  vorhang.position.set(0, 2.2, 0.05); group.add(vorhang);
  const zielTex = keep(canvasTex(512,96,(g,w,h)=>{ g.font = '900 78px Unbounded, Rubik, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#26305c'; g.fillText('ZIEL', w/2, h/2+4); }));
  const schild = new THREE.Mesh(keep(new THREE.PlaneGeometry(3.4,.64)), keep(new THREE.MeshBasicMaterial({ map:zielTex, transparent:true }))); schild.position.set(0,5.07,.315); group.add(schild);
  const hallenlicht = new THREE.PointLight('#ffcf7a', 30, 16, 1.6); hallenlicht.position.set(0,3.6,-3.2); group.add(hallenlicht);
  const schiffe = [[0,-.35,len+18.6,0,'#ff7a3d',1],[-46,17,30,1.2,'#23b4c8',1],[58,26,64,-2.0,'#8a5cff',1.2]].map(([x,y,z,d,lack,k],i)=>{ const m = modell('schiff', { lack, licht:'#9fe8ff', schatten:!i }); m.position.set(x,y,z); m.rotation.y = d; m.scale.setScalar(k); group.add(m); return { m, y, i }; });

  // Schwebelaster: je Spur zwei, abwechselnde Richtung
  const laster = [];
  spuren.forEach((z,i)=>{ const dir = i%2 ? -1 : 1, v = r(3.0,3.8); for(let k=0;k<2;k++){ const m = modell('laster', { lack:LACKE[(i*2+k+1)%LACKE.length], licht:'#9fe8ff' }); m.rotation.y = dir>0 ? 0 : Math.PI; group.add(m);
    const o = { typ:'laster', x:-25+k*25+r(-3,3), z, h:2.75, da:true, v:v*dir, obj:m }; ob.push(o); laster.push(o); } });
  const lasterSetzen = o=>{ o.minX = o.x-2.85; o.maxX = o.x+2.85; o.minZ = o.z-1.2; o.maxZ = o.z+1.2; }; laster.forEach(lasterSetzen);

  const K = {
    group, ob, laster, spuren, len, turm, zMin, zMax,
    /** Laster bewegen (Logik) */
    fahren(dt){ for(const o of laster){ o.x += o.v*dt; if(o.x>25) o.x -= 50; if(o.x<-25) o.x += 50; lasterSetzen(o); } },
    bild(t){ vorhang.material.uniforms.t.value = t;
      for(const o of laster){ const rand = clamp((25-Math.abs(o.x))/5, 0, 1); o.obj.position.set(o.x, 0.12+Math.sin(t*2.2+o.z)*.05 + (1-rand)*(1-rand)*7, o.z); o.obj.rotation.z = Math.sin(t*1.7+o.x*.1)*.012 + (1-rand)*.25*(o.x>0 ? 1 : -1)*(o.v>0 ? 1 : -1); o.obj.scale.setScalar(.35+.65*Math.min(1,rand*2.5)); }
      for(const o of ob) if(o.typ==='tank' && o.da && o.zuend==null) o.obj.userData.teile.korpus.children.forEach(m=>{ if(m.name==='Plasma') m.scale.x = m.scale.z = (m.userData.s ||= m.scale.x)*(1+Math.sin(t*3+o.x)*.03); });
      for(const s of schiffe) s.m.position.y = s.y + Math.sin(t*.6+s.i*2)*.22; },
    weg(){ group.parent?.remove(group); fest.userData.weg(); weg.forEach(x=>x.dispose?.()); },
  };
  return K;
}

// ---------- Hände des Schützen (Ego) ----------
function hand(farbe, s){
  const g = new THREE.Group(), m = new THREE.MeshPhysicalMaterial({ color:'#eef1fb', roughness:0.45, clearcoat:0.6 }), a = new THREE.MeshPhysicalMaterial({ color:farbe, roughness:0.5, clearcoat:0.5 });
  const kap = (r,l,x,y,z,rx,ry,rz,mat=m)=>{ const o = new THREE.Mesh(new THREE.CapsuleGeometry(r,l,6,14), mat); o.position.set(x,y,z); o.rotation.set(rx,ry,rz); g.add(o); };
  kap(.034,.035, 0,0,0, 0,0,Math.PI/2); for(let i=0;i<4;i++) kap(.0125,.045, s*.004+.012*0, .030-.0, .026-i*.021, 0,0,s*(1.25)); for(let i=0;i<4;i++) kap(.0125,.03, -s*.034, .028, .026-i*.021, 0,0,0);
  kap(.014,.04, s*.036,.026,.012, .5,0,0); kap(.037,.03, s*.02,-.045,-.035, .7,0,0, a); kap(.046,.30, s*.055,-.18,-.165, .75,0,s*.28, a);
  g.traverse(o=>{ o.castShadow = false; }); g.userData.weg = ()=>g.traverse(o=>{ o.geometry?.dispose(); }); return g;
}

const CSS = `
.sr{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.sr .hidden{display:none!important}
.sr-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:7px;width:min(70vw,780px)}
.sr-zeit{font:900 clamp(24px,4vh,36px)/1 Unbounded,Rubik,sans-serif;font-variant-numeric:tabular-nums;padding:7px 18px;border-radius:14px;background:rgba(10,14,38,.72);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}
.sr-zeit.knapp{color:#ff8a6a;animation:srPuls .8s infinite alternate} @keyframes srPuls{to{transform:scale(1.07)}}
.sr-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:5px}
.sr-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:9px;background:rgba(10,14,38,.62);font-size:13px;font-weight:600;transition:opacity .3s}
.sr-chip i{width:9px;height:9px;border-radius:50%;background:var(--c)} .sr-chip.schuetze{background:rgba(120,38,20,.82)} .sr-chip.ziel{background:rgba(112,80,8,.85)} .sr-chip.raus{opacity:.5;text-decoration:line-through}
.sr-chip b{font-weight:700}
.sr-banner{position:absolute;top:max(25%,128px);left:50%;transform:translateX(-50%);white-space:nowrap;text-align:center;font:900 clamp(20px,3.4vw,40px)/1.15 Unbounded,Rubik,sans-serif;text-shadow:0 2px 14px rgba(8,10,34,.8),0 0 3px rgba(8,10,34,.7);animation:srPop .35s cubic-bezier(.2,1.6,.4,1)}
.sr-banner small{display:block;margin-top:5px;font:600 clamp(13px,1.5vw,18px) Rubik,sans-serif;color:#dfe6ff} @keyframes srPop{from{transform:translateX(-50%) scale(.6);opacity:0}}
.sr-tag{position:absolute;transform:translate(-50%,-100%);font-weight:700;font-size:12px;padding:2px 8px;border-radius:7px;background:rgba(10,14,38,.6);border-bottom:2px solid var(--c);white-space:nowrap} .sr-tag.du{background:var(--c);color:#10142e}
.sr-rand{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 150px 30px #ff2f22;transition:opacity .12s}
.sr-ich{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);display:flex;align-items:center;gap:14px;padding:9px 16px;border-radius:14px;background:rgba(10,14,38,.74);font-weight:700;font-size:15px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12);white-space:nowrap}
.sr-ich.sicher{box-shadow:inset 0 0 0 2px #6dffa8} .sr-ich.visier{background:rgba(150,24,18,.9);box-shadow:inset 0 0 0 2px #ff8a76}
.sr-rolle{display:flex;align-items:center;gap:7px;font-size:13px;color:#cfd8f6} .sr-rolle u{display:block;width:54px;height:7px;border-radius:4px;background:rgba(255,255,255,.18);overflow:hidden} .sr-rolle u::before{content:"";display:block;height:100%;background:#59d8ff;transform-origin:left;transform:scaleX(var(--p,1))}
.sr-gegner{position:absolute;right:16px;top:14px;padding:9px 13px;border-radius:14px;background:rgba(10,14,38,.7);font-size:12px;font-weight:600;color:#cfd8f6;text-align:right} .sr-gegner b{display:block;font-size:13px;color:#fff;margin-bottom:5px} .sr-gegner.laedt{background:rgba(16,92,56,.88)}
.sr-mags{display:flex;gap:6px;justify-content:flex-end;align-items:flex-end}
.sr-mag{display:flex;flex-direction:column-reverse;gap:2px;padding:3px;border-radius:5px;background:rgba(255,255,255,.12)} .sr-mag i{width:13px;height:4px;border-radius:1.5px;background:#ffd23f} .sr-mag i.weg{background:rgba(255,255,255,.14)} .sr-mag.jetzt{box-shadow:0 0 0 2px #fff}
.sr-mun{position:absolute;right:20px;bottom:20px;display:flex;align-items:flex-end;gap:16px;padding:14px 18px;border-radius:18px;background:rgba(10,14,38,.74);box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.sr-mun .zahl{font:900 46px/0.9 Unbounded,Rubik,sans-serif;font-variant-numeric:tabular-nums} .sr-mun .zahl small{font-size:18px;color:#aeb9e2} .sr-mun .zahl.null{color:#ff7a63}
.sr-mun .sr-mag i{width:22px;height:6px} .sr-mun p{margin:6px 0 0;font-size:12px;font-weight:600;color:#cfd8f6} .sr-mun p.ruf{color:#ffd23f;font-size:14px}
.sr-hilfe{position:absolute;left:14px;bottom:14px;font-size:12px;line-height:1.5;color:#c3cdf0;background:rgba(10,14,38,.55);padding:8px 12px;border-radius:12px}
.sr-hilfe kbd{font:700 11px Rubik,sans-serif;padding:1px 6px;border-radius:5px;background:rgba(255,255,255,.16);color:#fff}
.sr-kreuz{position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px;transition:opacity .15s} .sr-kreuz.zu{opacity:.4} .sr-kreuz svg{width:100%;height:100%;overflow:visible;filter:drop-shadow(0 0 2px rgba(0,0,0,.8))}
.sr-kreuz circle.lade{stroke-dasharray:126;stroke-dashoffset:calc(126*(1 - var(--p,1)))}
.sr-rohr{position:absolute;inset:0;--r:min(43vh,43vw);background:radial-gradient(circle at 50% 50%,transparent calc(var(--r) - 26px),rgba(4,6,18,.55) calc(var(--r) - 6px),#04060f var(--r))} .sr-rohr svg{position:absolute;left:50%;top:50%;width:calc(var(--r)*2);height:calc(var(--r)*2);transform:translate(-50%,-50%)}
.sr-rohr .weite{position:absolute;left:calc(50% + var(--r)*.42);top:calc(50% + var(--r)*.36);font:700 15px Rubik,sans-serif;color:#ffe3a3;text-shadow:0 1px 4px #000;font-variant-numeric:tabular-nums;line-height:1.35}
.sr-treff{position:absolute;left:50%;top:50%;width:60px;height:60px;margin:-30px;opacity:0} .sr-treff.an{animation:srTreff .6s} @keyframes srTreff{0%{opacity:1;transform:scale(1.7)}30%{transform:scale(1)}100%{opacity:0}} .sr-treff svg{width:100%;height:100%}
.sr-btns{position:absolute;right:88px;bottom:130px;display:flex;flex-direction:column;gap:10px;align-items:flex-end} .sr-btn{pointer-events:auto;touch-action:none;width:88px;height:88px;border-radius:50%;display:grid;place-items:center;font:700 13px Unbounded,Rubik,sans-serif;background:rgba(214,72,40,.88);box-shadow:inset 0 0 0 2px rgba(255,255,255,.35)} .sr-btn.k{width:70px;height:70px;font-size:11px;background:rgba(40,84,180,.88)}
.sr-stick{position:absolute;left:24px;bottom:24px;width:130px;height:130px;border-radius:50%;background:rgba(10,14,38,.45);box-shadow:inset 0 0 0 2px rgba(255,255,255,.2);pointer-events:auto;touch-action:none} .sr-stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.4)}
@media (max-width:760px){ .sr-top{top:66px;width:94vw} .sr-chip{font-size:11px;padding:3px 7px} .sr-hilfe{display:none} .sr-gegner{top:auto;bottom:170px;right:10px} .sr-banner{white-space:normal;width:92vw} .sr-ich{bottom:166px;font-size:13px} }
.sr-btn.an{box-shadow:0 0 0 3px #7dffb0}
@media (max-width:1560px) and (pointer:fine){ .sr-ich{bottom:70px} } @media (pointer:coarse){ .sr-hilfe{display:none} } @media (pointer:coarse) and (max-height:480px){ .sr-btns{bottom:100px;gap:8px} .sr-btn{width:74px;height:74px} .sr-btn.k{width:60px;height:60px;font-size:11px} .sr-mun{padding:6px 12px} }
body.nx-ohne-hilfe .sr-hilfe{opacity:0}
@media (prefers-reduced-motion:reduce){ .sr *{animation-duration:.01s!important} }
`;

export class SniperRun {
  constructor({ getVolume }={}){
    this.w = buildWorld(); this.scene = this.w.scene; this.ton = new Ton(getVolume);
    this.musik = new ActionMusik(getVolume, 'sniper');
    this.players = []; this.fx = []; this.kugeln = []; this.keys = new Set(); this.touch = { x:0, z:0, an:false };
    this._v = V(0,0,0); this._w = V(0,0,0); this._u = V(0,0,0); this.ray = new THREE.Raycaster();
    this.camPos = V(0,30,60); this.camLook = V(0,0,20); this.camYaw = Math.PI; this.camPitch = 0.4;
    this.aim = { yaw:0, pitch:-0.4, zoom:false, stufe:1 };
    this.active = false; this.K = null; ladeModelle().catch(e=>console.warn('Sniper-Modelle:', e));
    this.zoom = createZoom({ key:'sniperrun', start:6.2, max:20, aktiv:()=>this.active && this._third() });
    this._onKey = e=>this._taste(e); this._onMouse = e=>this._maus(e);
  }
  get ctx(){ return this.ton.ctx; }

  // ---------- Hilfen ----------
  /** Sitzt der Schütze an diesem Gerät? (Online gilt es bei der Eingabe eines Spielers für dessen Gerät.) */
  _ichSchuetze(){ const g = this.guard, m = lage.modus; return !!g && (m && m!=='takt' ? g.m===m : hier(g)); }
  _runners(){ return this.players.filter(p=>p.role==='runner'); }
  _inPlay(){ return this.players.filter(p=>p.role==='runner' && p.alive && !p.done); }
  _third(){ if(this._ichSchuetze()) return false; const h = this.players.filter(q=>q.m.human!=null && q.role==='runner'); return h.length===1; }
  _ich(){ return this.players.find(p=>p.m.human===0 && p.role==='runner'); }
  _laeuft(){ return this.phase==='spiel'; }
  _ziel(){
    const me = this._ich(); if(me.done ? me.doneZeit<2.2 : (me.alive || me.outT<1.4 || me.geist)) return me;
    if(!this._folge || !this._folge.alive || this._folge.done){ const l = this._inPlay(); if(l.length) this._folge = l[(Math.random()*l.length)|0]; }
    return this._folge || me;
  }

  // ---------- Start / Ende ----------
  start(o){
    this.stop(); this.active = true; this.phase = 'laden'; this.t = this.phaseT = 0; const lauf = this._lauf = {};
    // Modelle sind im Code enthalten und meist sofort da; sonst einen Augenblick warten
    ladeModelle().then(()=>{ if(this._lauf===lauf && this.active) this._start(o); }).catch(e=>{ console.error('Sniper Run:', e); if(this._lauf===lauf){ this.stop(); o.onExit?.(); } });
  }
  _start({ players, difficulty='normal', guard='random', seed, onFinish, onAgain, onExit }){
    this.onFinish = onFinish; this.onAgain = onAgain; this.onExit = onExit; this.L = STUFE[difficulty] || STUFE.normal;
    this.phase = 'intro'; this.phaseT = 0; this.elapsed = 0; this._fertig = false; this.guardWins = false; this.seed = seed ?? ((Math.random()*1e9)|0);
    document.activeElement?.blur?.();
    const order = players.slice(0,8), humans = order.filter(m=>m.human!=null), bots = order.map((m,i)=>i).filter(i=>order[i].human==null), irgend = l=>l[(Math.random()*l.length)|0];
    // Schütze bestimmen. Mit zwei Menschen am Gerät laufen beide, der Schütze ist ein Bot.
    let gi = !lage.runde && humans.length>=2 || guard==='bot' ? (bots.length ? irgend(bots) : 0) : guard==='me' ? order.findIndex(m=>m.human===0) : (Math.random()*order.length)|0; if(gi<0) gi = 0;
    const n = order.length-1; this.len = strecke(n); this.repetier = REPETIER-Math.max(0,n-3)*0.045;      // viele Läufer: er schießt etwas schneller
    this.zeitRest = this.zeitGesamt = zeit(this.len);
    this.K = buildCourse(this.len, this.seed); this.w.world.add(this.K.group); this._gitter();
    this._hudBauen(); this.nx = nxRoot(); this.leiste = geisterLeiste(this.nx); zeitlupeAus();
    const plaetze = [...Array(n).keys()].map(i=>-HALF_W+2.5+(i+0.5)/n*(HALF_W*2-5)); for(let i=n-1;i>0;i--){ const j=(Math.random()*(i+1))|0; [plaetze[i],plaetze[j]]=[plaetze[j],plaetze[i]]; }
    this.players = order.map((m,i)=>{
      const istS = i===gi, c = createCharacter(m.color), body = new THREE.Group(); body.rotation.order = 'YXZ'; body.scale.setScalar(CHAR); body.add(c.root); c.setSkin(m.skin); this.scene.add(body);
      const tag = document.createElement('div'); tag.className = 'sr-tag'+(hier({ m }) ? ' du' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; tag.style.opacity = 0; this.hud.tags.append(tag);
      const chip = document.createElement('div'), pkt = document.createElement('i'), nm = document.createElement('span'); chip.className = 'sr-chip'+(istS ? ' schuetze' : ''); chip.style.setProperty('--c', m.color); nm.textContent = m.name; chip.append(pkt, nm); if(istS){ const b = document.createElement('b'); b.textContent = 'Schütze'; chip.append(b); } this.hud.chips.append(chip);
      const p = { m, c, body, tag, chip, bot:m.human==null, role:istS ? 'guard' : 'runner', alive:true, done:false, pos:V(0,0,0), vel:V(0,0,0), face:Math.PI, speed:0, hidden:false, duck:0, geduckt:false, kriecht:false, flach:0, schub:0, rolle:0, rolleCd:0, rolleX:0, rolleZ:0, outT:0, sicht:0, versteckt:0,
        st:{ rollen:0, knapp:0, deckung:0, hits:0, schuss:0, holo:0 }, ai:{ weg:null, i:0, warte:rnd(0.1,0.7), denk:0, steck:0 } };
      if(istS){ body.position.copy(BALKON); p.gewehr = modell('gewehr', { licht:m.color }); p.gewehr.position.set(0.24,1.12,0.30); body.add(p.gewehr); p.yaw = 0; p.pitch = -0.4; }
      else { p.pos.set(plaetze.pop(), 0, this.len+rnd(1.6,3.6)); body.position.copy(p.pos); body.rotation.y = Math.PI;
        p.ring = new THREE.Mesh(new THREE.RingGeometry(0.5,0.64,40), glow(m.color,1.8,{ transparent:true, opacity:0.85, depthWrite:false })); p.ring.rotation.x = -Math.PI/2; this.scene.add(p.ring); }
      return p;
    });
    this.guard = this.players.find(p=>p.role==='guard'); const mu = munition(n), g = this.guard;
    g.w = { gr:mu.gr, mags:Array(mu.mags).fill(mu.gr), i:0, pause:0, laden:0, ai:{ ziel:null, t:0, soll:0, blick:V(0,1,this.len*.6), wander:0, sucht:0 } }; this.zielPunkt = V(0,1,this.len*.6);
    this._magHud(); this._rolleHud();
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>({ x:p.body.position.x, y:p.body.position.y+2.7, z:p.body.position.z }), sichtbar:p=>p.alive && !(p.role==='guard' && this._ichSchuetze()), still:p=>p===this.guard });
    if(this._ichSchuetze()) anzeige(()=>this._egoBauen());
    this.players.forEach((p,i)=>setTimeout(()=>{ if(this.active) p.c.show(); }, 150+i*60));

    this._abort = new AbortController(); const ichS = this._ichSchuetze(), hum = this.players.filter(p=>p.m.human!=null).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human })), schuesse = mu.gr*mu.mags;
    showIntro({ title:'Sniper Run', accent:'#ff8a3d', tagline: ichS ? `Du bist der Scharfschütze! · ${S(n,'Läufer','Läufer')} · ${schuesse} Schuss · ${this.zeitGesamt} s` : `Scharfschütze: ${g.m.name} · ${schuesse} Schuss · ${this.zeitGesamt} s`,
      rules: ichS ? [ { title:'Schießen', text:'Du siehst immer alles. Die Kugel braucht einen Moment, also ziele ein Stück vor den Läufer.' }, { title:'Munition', text:`${mu.mags} Magazine mit je ${mu.gr} Schuss. Ist eins leer, musst du nachladen. In der Zeit rennen alle.` }, { title:'Deckung', text:'Kisten zerbrechen nach zwei Treffern, Energietanks explodieren. Container halten.' }, { title:'Gewinnen', text:'Weniger als die Hälfte darf es durchs Tor schaffen. Fall nicht auf Hologramme rein!' } ]
        : [ { title:'Lauf', text:'Renn von Versteck zu Versteck bis durchs goldene Tor unter dem Schützen.' }, { title:'Beobachte', text:`Er hat ${mu.mags} Magazine mit je ${mu.gr} Schuss. Nach einem Schuss oder beim Nachladen ist deine Chance.` }, { title:'Deckung', text:istTouch() ? 'Hinter halben Hindernissen: KRIECHEN antippen. Langsam, aber er sieht dich nicht. Kisten zerbrechen, Tanks explodieren!' : 'Hinter halben Hindernissen Shift halten und kriechen: langsam, aber er sieht dich nicht. Kisten zerbrechen, Tanks explodieren!' }, { title:'Rolle', text:'Siehst du seinen roten Laser auf dir: Leertaste, Hechtrolle!' } ],
      controls: ichS ? [['Maus','Zielen'],['Linksklick','Schießen'],['Rechtsklick','Zielfernrohr'],['Mausrad','Vergrößern'],['R','Nachladen']] : [['WASD','Laufen'],['Shift','Kriechen'],['Leertaste','Rolle'],['Maus','Umschauen'],['Mausrad','Zoom bis Ego'],...(hum.length>1 ? [['Pfeile, Enter, Shift rechts','Spieler 2']] : [])],
      touchControls: ichS ? [['Ziehen','Zielen'],['ZOOM','Zielfernrohr'],['SCHUSS','Schießen']] : [['Stick','Laufen'],['ROLLE','Hechten'],['KRIECHEN','An und aus']],
      humans:hum, botCount:this.players.length-hum.length, signal:this._abort.signal,
    }).then(()=>{ if(this.active && this.phase==='intro') this._los(); });
    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey); for(const ev of ['mousedown','mousemove','mouseup','contextmenu']) addEventListener(ev, this._onMouse); addEventListener('wheel', this._onMouse, { passive:true });
    this._mausWeg = ()=>{ if(this.maus) this.maus.in = false; }; document.documentElement.addEventListener('mouseleave', this._mausWeg); this._blur = ()=>{ this._mausWeg(); this.keys.clear(); this._setZoom(false); }; addEventListener('blur', this._blur);
    this.zoom.an(); this.camYaw = Math.PI; this.camPitch = 0.36; this._cy = this._cp = this._cf = undefined; this._kopf = null; this._folge = null; this._stoss = this._wackel = 0;
    Object.assign(this.aim, { zoom:false, haelt:false, stufe:1, yaw:0, pitch:this._grund().p }); this._ohneFang = false;
  }
  _los(){ if(this._ichSchuetze()) this._mausFangen(); this.phase = 'spiel'; this.phaseT = 0; this.ton.start(); announce('Los!'); this._banner(this._ichSchuetze() ? 'Halt sie auf!' : 'Lauf!', this._ichSchuetze() ? `Höchstens ${Math.ceil(this._runners().length/2)-1} dürfen durchs Tor` : 'Such dir die nächste Deckung', 1500); }
  stop(){
    this._lauf = null; this.musik.kill(); zeitlupeAus(); this.emotes?.dispose(); this.emotes = null; this.leiste?.weg(); this.nx?.remove(); this.nx = null;
    if(!this.active && !this.players.length && !this.K) return; this.active = false; this.zoom.aus();
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey); for(const ev of ['mousedown','mousemove','mouseup','contextmenu']) removeEventListener(ev, this._onMouse); removeEventListener('wheel', this._onMouse);
    if(this._mausWeg){ document.documentElement.removeEventListener('mouseleave', this._mausWeg); removeEventListener('blur', this._blur); }
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this._abort?.abort(); this.pod?.close(); this.pod = null; this._touchWeg?.(); this._touchWeg = null;
    for(const p of this.players){ p.body.parent?.remove(p.body); if(p.ring){ p.ring.parent?.remove(p.ring); p.ring.geometry.dispose(); p.ring.material.dispose(); } p.holo?.body.parent?.remove(p.holo.body); p.geistMats?.forEach(m=>m.dispose()); }
    this.players = []; this.guard = null; this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.dispose?.(); }); this.fx = []; this.kugeln.forEach(k=>k.obj?.parent?.remove(k.obj)); this.kugeln = [];
    this.laser?.parent?.remove(this.laser); this.blitz?.parent?.remove(this.blitz); if(this.ego){ this.ego.g.parent?.remove(this.ego.g); this.ego.l.userData.weg(); this.ego.r.userData.weg(); this.ego = null; }
    this.K?.weg(); this.K = null; this.hud?.root.remove(); this.hud = null; this.keys.clear(); clearTimeout(this._bannerT); document.body.style.cursor = '';
  }

  // ---------- Eingaben ----------
  _taste(e){
    if(e.target.closest?.('input,select,textarea')) return; const k = e.code;
    if(e.type==='keyup'){ this.keys.delete(k); if(k.startsWith('Shift') && this._ichSchuetze()){ this.aim.haelt = false; this._setZoom(false); } return; }
    if(this.phase==='ende') return;
    if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter','Slash'].includes(k) && this.phase==='spiel') e.preventDefault();
    this.keys.add(k); if(e.repeat || this.phase!=='spiel') return;
    if(this._ichSchuetze()){ if(k.startsWith('Shift')){ this.aim.haelt = true; this._setZoom(true); } if(k==='Space') this._ichSchiesse(); if(k==='KeyR') this._nachladen(true); return; }
    if(k==='Space') this._aktion(0); if(k==='Enter' || k==='NumpadEnter') this._aktion(this.players.some(q=>q.m.human===1) ? 1 : 0);
    if(k==='KeyF') this._geistAktion(0); if(k==='Slash' || k==='Numpad0') this._geistAktion(1);
  }
  _maus(e){
    if(!this.active || !this.guard || e.target.closest?.('button,select,input,.mgc,.sr-stick,.sr-btn,#setup,#back')) return;
    const g = this._ichSchuetze(), a = this.aim;
    if(e.type==='contextmenu'){ e.preventDefault(); return; }
    if(e.type==='wheel'){ if(g && this._laeuft()){ if(!a.zoom){ if(e.deltaY<0) this._setZoom(true); } else { const s = clamp(a.stufe*Math.exp(-clamp(e.deltaY,-120,120)*0.0022), 0.55, 2.2); if(s<=0.56 && e.deltaY>0) this._setZoom(false); else a.stufe = s; } } return; }
    if(e.type==='mousemove'){
      this.maus = { x:e.clientX, y:e.clientY, in:true }; const mx = clamp(e.movementX,-120,120), my = clamp(e.movementY,-120,120);
      if(g){ if(document.pointerLockElement) this._ohneFang = false; const s = a.zoom ? 0.0009/a.stufe : 0.0024; a.yaw -= mx*s; a.pitch -= my*s; this._aimKlemme(); }
      else { this.camYaw -= mx*0.0028; this.camPitch = clamp(this.camPitch+my*0.0022, PITCH_MIN, PITCH_MAX); }
      return;
    }
    if(e.type==='mouseup'){ if(g && e.button===2){ a.haelt = false; this._setZoom(false); } return; }
    if(g){
      // Maus nicht eingefangen (Rundenbeginn, Esc, Pause): Der erste Klick fängt sie nur ein und gibt keinen Schuss ab. Lässt der Browser das nicht zu, schießt der nächste Klick normal
      if(!document.pointerLockElement){ this._mausFangen(); if(e.button===0 && !this._ohneFang){ this._ohneFang = true; return; } }
      if(e.button===2){ a.haelt = true; this._setZoom(true); } if(e.button===0) this._ichSchiesse(); return; }
    if(e.button!==0) return; const me = this._ich(); if(me?.geist && this._laeuft()) this._holo(me);
    if(this._third()) this._mausFangen();
  }
  /** Maus einfangen, damit man sich ohne Rand frei umsehen kann. Klappt nur nach Klick oder Taste, sonst geht es ohne weiter. */
  _mausFangen(){
    if(istTouch() || document.pointerLockElement) return;
    try{ const r = document.body.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ document.body.requestPointerLock()?.catch?.(()=>{}); }catch(x){} }); }catch(x){}
  }
  _aktion(set){ const p = this.players.find(q=>q.m.human===set && q.role==='runner'); if(!p || p.done || !this._laeuft()) return; if(p.alive) this._rollen(p, p.vel.x, p.vel.z); }
  _geistAktion(set){ const p = this.players.find(q=>q.m.human===set); if(p?.geist && this._laeuft()) this._holo(p); }
  _willKriechen(p){
    const k = this.keys, zwei = this.players.filter(o=>o.m.human!=null && o.role==='runner').length>1;
    if(p.m.human===1) return k.has('ShiftRight');
    return k.has('ShiftLeft') || k.has('KeyC') || this.touch.kriech || (!zwei && k.has('ShiftRight'));
  }
  _eingabe(p){
    const k = this.keys, zwei = this.players.filter(o=>o.m.human!=null && o.role==='runner').length>1; let x = 0, z = 0;
    if(p.m.human===0){ if(k.has('KeyA')) x--; if(k.has('KeyD')) x++; if(k.has('KeyW')) z--; if(k.has('KeyS')) z++; if(this.touch.an){ x = this.touch.x; z = this.touch.z; } }
    if(p.m.human===1 || !zwei){ if(k.has('ArrowLeft')) x--; if(k.has('ArrowRight')) x++; if(k.has('ArrowUp')) z--; if(k.has('ArrowDown')) z++; }
    if(this._third()){ const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw); [x,z] = [-z*fx - x*fz, -z*fz + x*fx]; }
    const l = Math.hypot(x,z); return l>1 ? { x:x/l, z:z/l } : { x, z };
  }

  // ---------- Ablauf ----------
  update(dt, camera){
    if(!this.active) return; this._cam = camera; if(!this.guard){ this.w.update(this.t += dt, dt); return; }
    dt = spielZeit(dt); this.t += dt; this.phaseT += dt;
    this._logik(dt);
    if(!this.active) return;
    this.musik.laufen(this.phase!=='ende', this.phase==='spiel' ? clamp(0.15 + (1-this.zeitRest/this.zeitGesamt)*0.7, 0, 1) : 0);
    this.w.update(this.t, dt); this.K.bild(this.t); this._figuren(dt); this._schuetzeBild(dt); this._geistAnzeige(); this.emotes?.update(dt);
    for(let i=this.fx.length-1;i>=0;i--){ const f = this.fx[i]; f.t += dt; if(f.t>f.life || f.update(f.t/f.life, dt)===false){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
    if(this.pod) this.pod.update(dt); if(!this.pod || !isPodiumActive()) this._kamera(dt, camera);
    this._hudUpdate(dt);
  }
  /** Reine Spiellogik, ohne Bild (auch für Simulationen) */
  _logik(dt){
    this.K.fahren(dt);
    if(this.phase==='spiel'){
      this.elapsed += dt; this.zeitRest = Math.max(0, this.zeitRest-dt);
      this._schuetze(dt);
      if(this.zeitRest<=0 || !this._inPlay().length) this._ende(this.zeitRest<=0);
    } else if(this.phase==='ende' && this.phaseT>3.0 && !this._fertig) this._ergebnis();
    this._laeufer(dt); this._kugelFlug(dt); this._tanks(dt); this._holos(dt);
  }

  // ---------- Sichtlinien, Hindernisse ----------
  /** Erster Treffer der Strecke a→b mit einem Hindernis: { t 0…1, o } oder null. pad macht Hindernisse dicker. */
  _strahl(ax,ay,az, bx,by,bz, filter){
    const dx = bx-ax, dy = by-ay, dz = bz-az; let best = 1, wer = null;
    for(const o of this.K.ob){
      if(!o.da || filter && !filter(o)) continue; let t0 = 0, t1 = 1;
      if(o.r){ const fx = ax-o.x, fz = az-o.z, a = dx*dx+dz*dz, b = fx*dx+fz*dz, c = fx*fx+fz*fz-o.r*o.r, q = b*b-a*c; if(q<0 || a<1e-9) continue; const w = Math.sqrt(q); t0 = Math.max(t0,(-b-w)/a); t1 = Math.min(t1,(-b+w)/a); }
      else {
        if(Math.abs(dx)<1e-9){ if(ax<o.minX || ax>o.maxX) continue; } else { const u = (o.minX-ax)/dx, v = (o.maxX-ax)/dx; t0 = Math.max(t0,Math.min(u,v)); t1 = Math.min(t1,Math.max(u,v)); }
        if(t0>t1) continue;
        if(Math.abs(dz)<1e-9){ if(az<o.minZ || az>o.maxZ) continue; } else { const u = (o.minZ-az)/dz, v = (o.maxZ-az)/dz; t0 = Math.max(t0,Math.min(u,v)); t1 = Math.min(t1,Math.max(u,v)); }
      }
      if(Math.abs(dy)<1e-9){ if(ay>o.h) continue; } else { const u = (o.h-ay)/dy; if(dy<0) t0 = Math.max(t0,u); else t1 = Math.min(t1,u); }
      if(t0<=t1 && t0<best){ best = t0; wer = o; }
    }
    return wer && { t:best, o:wer };
  }
  /** Der Schütze steht oben: Ist der höchste Punkt verdeckt, ist auch alles darunter verdeckt. */
  _frei(x, h, z){ return !this._strahl(AUGE.x,AUGE.y,AUGE.z, x,h,z); }
  _sichtbar(x, z, h){ return this._frei(x-0.3,h,z) || this._frei(x+0.3,h,z) || this._frei(x,h,z); }
  /** Raster für die Bots: 0 offen, 1 geduckt sicher, 2 auch stehend sicher; zu = Hindernis */
  _gitter(){
    const C = 0.75, nx = Math.floor((HALF_W*2-0.8)/C), nz = Math.floor((this.len+4)/C), schutz = new Uint8Array(nx*nz), zu = new Uint8Array(nx*nz), ob = this.K.ob.filter(o=>o.da && o.typ!=='laster'), ohne = o=>o.typ!=='laster', x0 = -HALF_W+0.4+C/2, z0 = 0.4;
    for(let j=0;j<nz;j++) for(let i=0;i<nx;i++){
      const x = x0+i*C, z = z0+j*C, k = j*nx+i;
      if(ob.some(o=>x>o.minX-0.5 && x<o.maxX+0.5 && z>o.minZ-0.5 && z<o.maxZ+0.5) || (z<1.2 && Math.abs(x)>TOR-0.5)){ zu[k] = 1; continue; }
      const f = h=>!this._strahl(AUGE.x,AUGE.y,AUGE.z, x-0.3,h,z, ohne) || !this._strahl(AUGE.x,AUGE.y,AUGE.z, x+0.3,h,z, ohne);
      schutz[k] = f(H_DUCK+0.05) ? 0 : f(H_STEH) ? 1 : 2;
    }
    this.G = { C, nx, nz, schutz, zu, x0, z0, zelle:(x,z)=>clamp(Math.round((z-z0)/C),0,nz-1)*nx + clamp(Math.round((x-x0)/C),0,nx-1) };
  }

  // ---------- Läufer ----------
  _rollen(p, x, z){
    if(p.rolleCd>0 || p.rolle>0) return; let l = Math.hypot(x,z); if(l<0.5){ x = Math.sin(p.face); z = Math.cos(p.face); l = 1; }
    p.rolle = ROLLE_T; p.rolleCd = ROLLE_CD; p.rolleX = x/l; p.rolleZ = z/l; p.st.rollen++; if(hier(p)) this.ton.rolle(); this._staub(p.pos, 5);
  }
  _laeufer(dt){
    const spiel = this.phase==='spiel';
    for(const p of this.players){
      if(p.role!=='runner') continue;
      if(!p.alive){ p.outT += dt; if(!p.geist && p.outT>1.4 && spiel) this._geistWerden(p); if(p.geist) this._geistFlug(p, dt); continue; }
      if(p.done){ p.doneZeit += dt; const dx = p.zx-p.pos.x, dz = p.zz-p.pos.z, l = Math.hypot(dx,dz); if(l>0.15){ const s = Math.min(l, 3.6*dt); p.pos.x += dx/l*s; p.pos.z += dz/l*s; p.face = Math.atan2(dx,dz); p.speed = 3; } else { p.speed = 0; p.face = 0; if((p.jubel = (p.jubel||0)-dt)<0){ p.jubel = rnd(2.5,5); p.c.cheer(); } } p.duck = Math.max(0,p.duck-dt*6); p.flach = Math.max(0,p.flach-dt*6); continue; }
      const ax = p.pos.x, az = p.pos.z; p.rolleCd = Math.max(0, p.rolleCd-dt);
      const inp = spiel ? (p.bot ? this._botLauf(p, dt) : this._eingabe(p)) : { x:0, z:0 };
      p.kriecht = spiel && p.rolle<=0 && (p.bot ? !!p.ai.kriech : this._willKriechen(p)); p.flach += ((p.kriecht ? 1 : 0)-p.flach)*Math.min(1,dt*11);
      if(p.rolle>0){ p.rolle -= dt; const k = ROLLE_V*(0.72+0.28*Math.sin(clamp(p.rolle/ROLLE_T,0,1)*Math.PI)); p.vel.set(p.rolleX*k,0,p.rolleZ*k); }
      else { const v = (p.kriecht ? KRIECH : TEMPO)*(p.bot ? this.L.tempo : 1); this._w.set(inp.x*v,0,inp.z*v); p.vel.lerp(this._w, 1-Math.exp(-dt*13)); if(this._w.lengthSq()<0.01 && p.vel.lengthSq()<0.04) p.vel.set(0,0,0); }
      p.pos.addScaledVector(p.vel, dt); this._stossen(p);
      p.speed = Math.hypot(p.pos.x-ax, p.pos.z-az)/Math.max(dt,1e-4); if(Math.hypot(p.vel.x,p.vel.z)>0.4) p.face = Math.atan2(p.vel.x,p.vel.z);
      // Ducken: wer steht und nur geduckt sicher ist, macht sich klein
      p.sichtUhr = (p.sichtUhr||0)-dt;
      if(p.sichtUhr<=0){ p.sichtUhr = 0.06; const steht = p.rolle<=0 && !p.kriecht && Math.hypot(inp.x,inp.z)<0.2, st = this._sichtbar(p.pos.x,p.pos.z,H_STEH); p.geduckt = steht && st && this._anNiedriger(p); p.hidden = !(st && (!(p.geduckt || p.rolle>0 || p.kriecht) || this._sichtbar(p.pos.x,p.pos.z,p.kriecht ? H_KRIECH : H_DUCK))); }
      p.duck += ((p.geduckt ? 1 : 0)-p.duck)*Math.min(1,dt*14); p.h = p.kriecht ? H_KRIECH : p.rolle>0 || p.geduckt ? H_DUCK : H_STEH;
      if(spiel){ if(p.hidden){ p.sicht = 0; p.versteckt += dt; p.st.deckung += dt; } else { p.sicht += dt; p.versteckt = 0; } }
      if(p.pos.z<0.35 && Math.abs(p.pos.x)<TOR+0.3 && spiel) this._insZiel(p);
    }
    const l = this._inPlay(); for(let i=0;i<l.length;i++) for(let j=i+1;j<l.length;j++){ const a = l[i], b = l[j], dx = b.pos.x-a.pos.x, dz = b.pos.z-a.pos.z, d = Math.hypot(dx,dz); if(d<R*2 && d>1e-4){ const s = (R*2-d)/2; a.pos.x -= dx/d*s; a.pos.z -= dz/d*s; b.pos.x += dx/d*s; b.pos.z += dz/d*s; } }
  }
  _anNiedriger(p){ return this.K.ob.some(o=>o.da && o.h<1.6 && p.pos.x>o.minX-0.5 && p.pos.x<o.maxX+0.5 && p.pos.z>o.minZ-0.2 && p.pos.z<o.maxZ+1.9); }
  _stossen(p){
    for(const o of this.K.ob){
      if(!o.da) continue;
      if(o.r){ const dx = p.pos.x-o.x, dz = p.pos.z-o.z, d = Math.hypot(dx,dz), m = o.r+0.06+R; if(d<m && d>1e-4){ p.pos.x = o.x+dx/d*m; p.pos.z = o.z+dz/d*m; } continue; }
      const cx = clamp(p.pos.x,o.minX,o.maxX), cz = clamp(p.pos.z,o.minZ,o.maxZ), dx = p.pos.x-cx, dz = p.pos.z-cz, d = Math.hypot(dx,dz); if(d>=R) continue;
      if(d>1e-4){ p.pos.x = cx+dx/d*R; p.pos.z = cz+dz/d*R; }
      else { const w = [[o.minX-R-p.pos.x,0],[o.maxX+R-p.pos.x,0],[0,o.minZ-R-p.pos.z],[0,o.maxZ+R-p.pos.z]].sort((a,b)=>Math.abs(a[0]+a[1])-Math.abs(b[0]+b[1]))[0]; p.pos.x += w[0]; p.pos.z += w[1]; }
    }
    p.pos.x = clamp(p.pos.x,-HALF_W+0.4,HALF_W-0.4); p.pos.z = Math.min(p.pos.z,this.len+(this.phase==='spiel' ? 5 : 4)); if(p.pos.z<0.65 && Math.abs(p.pos.x)>TOR-R+0.2) p.pos.z = 0.65;
  }
  _insZiel(p){
    p.done = true; p.doneZeit = 0; p.finishT = this.elapsed; p.hidden = false; p.geduckt = p.kriecht = false; p.rolle = 0; const k = this.players.filter(q=>q.done).length-1; p.zx = ((k%4)-1.5)*1.7; p.zz = -2.2-Math.floor(k/4)*1.6; p.chip.classList.add('ziel');
    this.ton.ziel(); this._funken(V(p.pos.x,1,0.2),'#ffd23f',22); p.c.cheer(); if(hier(p)) this._banner('Geschafft!', `Im Ziel nach ${p.finishT.toFixed(1).replace('.',',')} s`, 1800); else this._banner(`${p.m.name} ist durch`, null, 1000); this.emotes?.bot(p,3,0.5,0.3);
  }
  _raus(p, wodurch){
    if(!p.alive || p.done) return; p.alive = false; p.outT = 0; p.rest = p.pos.z; p.chip.classList.add('raus'); p.tag.style.opacity = 0; const mensch = hier(p);
    if(this.phase==='spiel') this.guard.st.hits++;
    this.ton.raus(); this._funken(V(p.pos.x,1,p.pos.z),p.m.color,24); this._saeule(p.pos,p.m.color); this.emotes?.menge(2,p,0.12);
    if(!p.bot && !lage.runde) zeitlupe(0.6,0.3);
    if(mensch){ this._banner('Erwischt!', wodurch==='tank' ? 'Der Energietank ist explodiert' : 'Gleich fliegst du als Geist weiter', 1900); this._wackel = 0.7; }
    else { if(!this._ichSchuetze()) this._banner(`${p.m.name} ist raus`, null, 1100); else { this._banner(wodurch==='tank' ? `${p.m.name} mit dem Tank erwischt!` : `${p.m.name} getroffen!`, null, 1200); this.ton.treffer(); this._trefferZeichen(); } }
  }

  // ---------- Geister und Hologramme ----------
  _geistWerden(p){
    p.geist = true; p.holoCd = p.bot ? rnd(1,4) : 1.5; p.gy = 3.2; p.pos.z = Math.max(4,p.pos.z); p.vel.set(0,0,0); p.body.rotation.set(0,p.face,0); p.geistMats = geisterLook(p.body,'#9fe8ff',0.4); p.c.show();
    const c = createCharacter(p.m.color), body = new THREE.Group(); body.scale.setScalar(CHAR); body.add(c.root); c.setSkin(p.m.skin); c.show(); body.visible = false; this.scene.add(body);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5,0.8,32), glow('#59d8ff',2,{ ...add, opacity:0.8 })); ring.rotation.x = -Math.PI/2; ring.position.y = 0.05; body.add(ring); p.holo = { c, body, ring, an:false, pos:V(0,0,0), vel:V(0,0,-TEMPO), h:H_STEH, von:p, t:0, sicht:0 };
    if(hier(p)) this.zoom.mindestens(7);
    if(p.m.human===1) this._banner(`${p.m.name} ist ein Geist!`, `${geistFlugText(1)}. ${geistAktionText(1)}: Hologramm losschicken`, 3200);
  }
  _geistFlug(p, dt){
    p.holoCd -= dt; if(this.phase!=='spiel') return;
    if(p.bot){ p.pos.x += Math.sin(this.t*0.5+p.pos.z)*dt; if(p.holoCd<=0 && Math.random()<dt*1.2){ const v = this._inPlay(); const z = v.length ? clamp(v[(Math.random()*v.length)|0].pos.z+rnd(-5,5),12,this.len-2) : 20; p.pos.x = rnd(-HALF_W+2,HALF_W-2); p.pos.z = z; this._holo(p); } return; }
    const i = this._eingabe(p), v = 10; this._w.set(i.x*v,0,i.z*v); p.vel.lerp(this._w,1-Math.exp(-dt*7)); p.pos.addScaledVector(p.vel,dt); p.pos.x = clamp(p.pos.x,-HALF_W,HALF_W); p.pos.z = clamp(p.pos.z,3,this.len+4); if(p.vel.lengthSq()>0.5) p.face = Math.atan2(p.vel.x,p.vel.z);
    p.gy = clamp(p.gy+geistTasten(this.keys, p.m.human, this.players.filter(o=>o.m.human!=null && o.role==='runner').length>1).hoch*6*dt,1.6,12);
  }
  _holo(p){
    const h = p.holo; if(!h || h.an || p.holoCd>0) return; let x = p.pos.x, z = clamp(p.pos.z,8,this.len);
    for(let i=0;i<12;i++){ const G = this.G, k = G.zelle(x,z); if(!G.zu[k]) break; x = clamp(p.pos.x+rnd(-1,1)*(1+i*.5),-HALF_W+1,HALF_W-1); z = Math.min(this.len,z+0.5); }
    h.an = true; h.t = 0; h.sicht = 0; h.reiz = Math.random()<this.L.holo; h.pos.set(x,0,z); h.vel.set(rnd(-1.2,1.2),0,-TEMPO*0.95); h.body.visible = true; h.c.run(true,1.2); p.holoCd = HOLO_CD+(p.bot ? rnd(0,4) : 0); if(hier(p)) this.ton.holo();
  }
  _holos(dt){
    for(const p of this.players){ const h = p.holo; if(!h?.an) continue; h.t += dt; const ax = h.pos.x, az = h.pos.z; h.pos.addScaledVector(h.vel,dt); this._stossen(h);
      if(Math.abs(h.pos.z-az)<TEMPO*dt*0.3) h.pos.x += (h.seite ||= Math.random()<0.5 ? -1 : 1)*TEMPO*dt; else h.seite = 0;           // an Hindernissen vorbei
      h.pos.x = clamp(h.pos.x,-HALF_W+0.5,HALF_W-0.5); h.face = Math.atan2(h.pos.x-ax,h.pos.z-az); h.hidden = !this._sichtbar(h.pos.x,h.pos.z,H_STEH); h.sicht = h.hidden ? 0 : h.sicht+dt; if(h.t>HOLO_T || h.pos.z<3 || this.phase!=='spiel') this._holoWeg(h); }
  }
  _holoWeg(h){ h.an = false; h.body.visible = false; this._funken(V(h.pos.x,1,h.pos.z),'#59d8ff',8,0.5); }

  // ---------- Bot-Läufer ----------
  /** Günstigsten Weg zum nächsten guten Versteck suchen (Dijkstra; offene Felder sind teuer) */
  _botPlan(p, eilig){
    const G = this.G, { nx, nz, C } = G, N = nx*nz, dist = new Float32Array(N).fill(1e9), off = new Float32Array(N), von = new Int32Array(N).fill(-1), start = G.zelle(p.pos.x,p.pos.z), heap = [[0,start]]; dist[start] = 0;
    const rein = e=>{ let i = heap.push(e)-1; while(i){ const j = (i-1)>>1; if(heap[j][0]<=heap[i][0]) break; [heap[i],heap[j]] = [heap[j],heap[i]]; i = j; } };
    const raus = ()=>{ const a = heap[0], b = heap.pop(); if(heap.length){ heap[0] = b; let i = 0; for(;;){ let j = i*2+1; if(j>=heap.length) break; if(j+1<heap.length && heap[j+1][0]<heap[j][0]) j++; if(heap[i][0]<=heap[j][0]) break; [heap[i],heap[j]] = [heap[j],heap[i]]; i = j; } } return a; };
    const z0 = p.pos.z, max = eilig ? 200 : 26; let best = -1, wert = -1e9;
    while(heap.length){
      const [d,k] = raus(); if(d>dist[k]+1e-6) continue; if(d>max) break; const i = k%nx, j = (k/nx)|0, z = G.z0+j*C, x = G.x0+i*C, vor = z0-z;
      if(z<1.0 && Math.abs(x)<TOR-0.6){ const w = 9+Math.min(vor,9)-off[k]*(eilig ? 0.1 : 1.15)+rnd(0,3); if(w>wert){ wert = w; best = k; } }
      else if(!eilig && G.schutz[k] && vor>2.2){ const besetzt = this._inPlay().some(q=>q!==p && Math.hypot(q.pos.x-x,q.pos.z-z)<1.5 || q!==p && q.ai.fern && Math.hypot(q.ai.fern.x-x,q.ai.fern.z-z)<1.5), tank = this.K.ob.some(o=>o.da && o.typ==='tank' && Math.hypot(o.x-x,o.z-z)<3);
        const w = Math.min(vor,8)-off[k]*1.05-(besetzt ? 3 : 0)-(tank ? 2.5*this.L.schlau : 0)+(G.schutz[k]===2 ? 0.6 : 0)+rnd(0,3.2); if(w>wert){ wert = w; best = k; } }
      for(let a=-1;a<=1;a++) for(let b=-1;b<=1;b++){ if(!a && !b) continue; const ii = i+a, jj = j+b; if(ii<0 || jj<0 || ii>=nx || jj>=nz) continue; const kk = jj*nx+ii; if(G.zu[kk] || (a && b && (G.zu[j*nx+ii] || G.zu[jj*nx+i]))) continue; const l = (a && b ? 1.414 : 1)*C, nd = d+l*(G.schutz[kk] ? 0.6 : 1); if(nd<dist[kk]-1e-6){ dist[kk] = nd; off[kk] = off[k]+(G.schutz[kk] ? 0 : l); von[kk] = k; rein([nd,kk]); } }
    }
    if(best<0) return null; const weg = []; for(let k=best;k>=0 && k!==start;k=von[k]) weg.push({ x:G.x0+(k%nx)*C, z:G.z0+((k/nx)|0)*C }); weg.reverse(); const e = weg.at(-1); if(e && e.z<1) e.z = -0.8; return weg;   // durch das Tor hindurch, nicht davor stehen bleiben
  }
  _botLauf(p, dt){
    const ai = p.ai, L = this.L, W = this.guard.w, eilig = this.zeitRest<11+p.pos.z/TEMPO*0.9 || W.mags.every(m=>!m);
    // Laser auf mir? Hechten!
    const nah = Math.hypot(this.zielPunkt.x-p.pos.x,this.zielPunkt.z-p.pos.z)<1.7 && !p.hidden; ai.laser = nah ? (ai.laser||0)+dt : 0;
    if(ai.laser>0.42 && !ai.rolltest){ ai.rolltest = true; if(Math.random()<L.rolle && p.speed>1.5){ const s = Math.random()<0.5 ? 1 : -1; this._rollen(p, p.vel.x+p.vel.z*s*0.55, p.vel.z-p.vel.x*s*0.55); } } if(!nah) ai.rolltest = false;
    // Tank neben mir brennt: weg hier
    const feuer = this.K.ob.find(o=>o.da && o.zuend!=null && Math.hypot(o.x-p.pos.x,o.z-p.pos.z)<TANK_R+0.6);
    if(feuer){ const dx = p.pos.x-feuer.x, dz = p.pos.z-feuer.z, l = Math.hypot(dx,dz)||1; if(Math.random()<L.schlau*dt*4) this._rollen(p,dx,dz); ai.weg = null; ai.kriech = false; ai.warte = 0; return { x:dx/l, z:dz/l }; }
    if(!ai.weg){
      ai.kriech = false; ai.warte -= dt; if(!p.hidden) ai.warte -= dt*2.5;
      // Gute Gelegenheit: er repetiert, lädt nach oder zielt woanders hin
      const chance = W.laden>0.7 || W.pause>0.65 || Math.hypot(this.zielPunkt.x-p.pos.x,this.zielPunkt.z-p.pos.z)>13;
      if(ai.warte<=0 || eilig || (chance && Math.random()<L.schlau*dt*2.2)){ ai.weg = this._botPlan(p, eilig) || this._botPlan(p, true); ai.i = 0; ai.steck = 0; ai.eilig = eilig; if(ai.weg?.length) ai.fern = ai.weg[ai.weg.length-1]; else { ai.weg = null; ai.warte = 0.3; } }
      return { x:0, z:0 };
    }
    if(eilig && !ai.eilig){ ai.weg = null; ai.warte = 0; return { x:0, z:0 }; }
    while(ai.i<ai.weg.length-1 && Math.hypot(ai.weg[ai.i].x-p.pos.x,ai.weg[ai.i].z-p.pos.z)<0.6) ai.i++;
    const q = ai.weg[ai.i], dx = q.x-p.pos.x, dz = q.z-p.pos.z, l = Math.hypot(dx,dz);
    if(ai.i===ai.weg.length-1 && l<0.25 && q.z>1.1){ ai.weg = null; ai.fern = null; ai.warte = rnd(...L.geduld); return { x:0, z:0 }; }
    ai.kriech = !eilig && L.schlau>0.3 && this.G.schutz[this.G.zelle(p.pos.x,p.pos.z)]===1 && Math.hypot(this.zielPunkt.x-p.pos.x,this.zielPunkt.z-p.pos.z)<4.5;      // hinter halber Deckung flach machen, wenn er herschaut
    ai.steck += dt; if(p.speed>1) ai.steck = 0; if(ai.steck>0.7){ ai.weg = null; ai.fern = null; ai.warte = 0.05; }
    // Vor einem Laster warten statt dagegenzurennen
    for(const o of this.K.laster) if(Math.abs(p.pos.z-o.z)<3.2 && Math.abs(p.pos.z-o.z)>1.3 && (o.z-p.pos.z)*dz>0){ const vor = o.v>0 ? p.pos.x-o.maxX : o.minX-p.pos.x; if(vor>-6.2 && vor<2.6){ ai.steck = 0; return { x:0, z:0 }; } }
    return { x:dx/(l||1), z:dz/(l||1) };
  }

  // ---------- Schütze ----------
  _kannSchiessen(){ const w = this.guard.w; return this.phase==='spiel' && w.pause<=0 && w.laden<=0 && w.mags[w.i]>0; }
  _nachladen(taste=false){
    const w = this.guard.w; if(this.phase!=='spiel' || w.laden>0 || w.mags[w.i]>=w.gr) return; let b = -1; w.mags.forEach((m,i)=>{ if(i!==w.i && m>0 && (b<0 || m>w.mags[b])) b = i; });
    if(b<0 || (taste && w.mags[b]<=w.mags[w.i])){ if(taste) this.ton.leer(); return; }
    w.laden = NACHLADEN; w.naechstes = b; w.rein = false; this.ton.magRaus(); if(!this._ichSchuetze()) this._banner('Er lädt nach!', 'Jetzt rennen!', 1300);
  }
  _schuetze(dt){
    const g = this.guard, w = g.w; w.pause = Math.max(0,w.pause-dt);
    if(w.laden>0){ w.laden -= dt; if(!w.rein && w.laden<0.75){ w.rein = true; this.ton.magRein(); } if(w.laden<=0){ w.laden = 0; w.i = w.naechstes; w.pause = 0.15; this.ton.riegel(); if(this.aim.haelt) this._setZoom(true); } }
    if(w.mags[w.i]===0 && w.laden<=0 && w.pause<0.45){
      if(w.mags.some(m=>m>0)) this._nachladen();
      else if(!w.leer){ w.leer = true; const ich = this._ichSchuetze(); this.ton.leer(); this._banner(ich ? 'Keine Munition mehr!' : 'Er ist leer geschossen!', ich ? 'Jetzt hilft nur noch die Zeit' : 'Alle ins Tor!', 2000); }
    }
    if(g.bot) this._botSchuetze(dt);
    else if(lage.runde) this._zielVon(g.m.ein.cam);   // wohin er zielt, wissen auch die Bots
  }
  /** Schuss abgeben: Start im Auge, Richtung d (normiert) */
  _feuer(d){
    const g = this.guard, w = g.w; w.mags[w.i]--; w.pause = this.repetier; g.st.schuss++; this.ton.schuss(); setTimeout(()=>{ if(this.active && w.laden<=0) this.ton.riegel(); }, 380);
    this.kugeln.push({ x:AUGE.x, y:AUGE.y, z:AUGE.z, dx:d.x, dy:d.y, dz:d.z, t:0, nah:new Set() }); this._muendung(); this._stoss = 1;
  }
  _botSchuetze(dt){
    const g = this.guard, w = g.w, ai = w.ai, L = this.L, inPlay = this._inPlay(), holos = this.players.map(p=>p.holo).filter(h=>h?.an && h.reiz), vorrat = w.mags.reduce((a,b)=>a+b,0);
    const sieht = q=>!q.hidden && q.sicht>L.blick, lebt = q=>q && (q.von ? q.an : q.alive && !q.done);
    if(ai.ziel && (ai.ob ? !ai.ziel.da || ai.ziel.zuend!=null : !lebt(ai.ziel) || (ai.ziel.hidden && (ai.weg = (ai.weg||0)+dt)>0.35))){ ai.ziel = null; ai.weg = 0; }
    if(!ai.ziel && w.laden<=0 && vorrat>0){
      const l = [...inPlay,...holos].filter(sieht);
      if(l.length){ ai.ziel = l.sort((a,b)=>(a.pos.z*0.12-Math.min(a.sicht,2))-(b.pos.z*0.12-Math.min(b.sicht,2)))[Math.random()<0.75 ? 0 : (Math.random()*l.length)|0]; ai.ob = false; ai.t = 0; ai.weg = 0; ai.soll = rnd(...L.ziel); }
      else if(w.mags[w.i]<=1 && w.mags.some((m,i)=>i!==w.i && m>=3) && Math.random()<dt*1.5*L.schlau) this._nachladen();
      else if(vorrat>inPlay.length*1.6+1 && Math.random()<dt*0.45*L.schlau){   // Deckung wegschießen, wenn genug Munition da ist
        const o = this.K.ob.find(o=>o.da && o.zuend==null && (o.typ==='tank' ? inPlay.some(p=>Math.hypot(p.pos.x-o.x,p.pos.z-o.z)<TANK_R-0.8) : o.typ==='kiste' && inPlay.some(p=>p.versteckt>1.2 && Math.abs(p.pos.x-o.x)<1.4 && p.pos.z>o.z && p.pos.z-o.z<3.2)));
        if(o){ ai.ziel = o; ai.ob = true; ai.t = 0; ai.soll = rnd(...L.ziel); } }
    }
    let auf = this._w;
    if(ai.ziel){ const q = ai.ziel; ai.t += dt;
      if(ai.ob) auf.set(q.x,q.h*0.7,q.z); else { const fl = Math.hypot(q.pos.x-AUGE.x,AUGE.y-1,q.pos.z-AUGE.z)/KUGEL_V; auf.set(q.pos.x+q.vel.x*fl,Math.min(1.15,(q.h||2)*0.6),q.pos.z+q.vel.z*fl); }
      if(ai.t>=ai.soll && this._kannSchiessen() && (ai.ob || !q.hidden)){ const e = ai.ob ? 0.15 : L.streu*(1.16-this._runners().length*0.055)*(0.7+q.pos.z/this.len*0.5); this._v.set(auf.x+gauss()*e,auf.y+gauss()*e*0.4,auf.z+gauss()*e).sub(AUGE).normalize(); this._feuer(this._v); ai.ziel = Math.random()<0.6 && !ai.ob ? q : null; ai.t = 0; ai.soll = rnd(...L.ziel)*0.7; }
    } else { ai.wander -= dt; if(ai.wander<=0){ ai.wander = rnd(0.7,1.5); const p = inPlay[(Math.random()*inPlay.length)|0]; if(p && Math.random()<0.6) ai.blick.set(p.pos.x+rnd(-3,3),1,p.pos.z+rnd(-3,3)); else ai.blick.set(rnd(-HALF_W,HALF_W),1,rnd(8,this.len)); } auf.copy(ai.blick); }
    this.zielPunkt.lerp(auf,1-Math.exp(-dt*(ai.ziel ? 8 : 2.6)));
  }
  _kugelFlug(dt){
    for(let i=this.kugeln.length-1;i>=0;i--){
      const k = this.kugeln[i], s = KUGEL_V*dt, bx = k.x+k.dx*s, by = k.y+k.dy*s, bz = k.z+k.dz*s, h = this._strahl(k.x,k.y,k.z,bx,by,bz); let t = h ? h.t : 1, wer = h ? h.o : null, art = h ? 'ob' : null;
      if(by<0){ const u = k.y/(k.y-by); if(u<t){ t = u; wer = null; art = 'boden'; } }
      const pruef = (q,name)=>{ const u = this._trifft(k,bx,by,bz,q); if(u!=null && u<t){ t = u; wer = q; art = name; } };
      for(const p of this._inPlay()) pruef(p,'laeufer'); for(const p of this.players) if(p.holo?.an) pruef(p.holo,'holo');
      const ex = k.x+(bx-k.x)*t, ey = k.y+(by-k.y)*t, ez = k.z+(bz-k.z)*t;
      for(const p of this._inPlay()) if(p!==wer && !k.nah.has(p) && this._trifft(k,ex,ey,ez,p,1.35)!=null){ k.nah.add(p); }
      this._spur(k,ex,ey,ez); k.x = ex; k.y = ey; k.z = ez; k.t += dt;
      if(!art && k.t<1.2) continue; this.kugeln.splice(i,1); k.obj && this._spurEnde(k); const pos = V(ex,ey,ez);
      if(art==='laeufer') this._raus(wer,'schuss');
      else if(art==='holo'){ wer.von.st.holo++; this._holoWeg(wer); this.ton.holo(); this._banner('Reingelegt!', `Das war nur ein Hologramm von ${wer.von.m.name}`, 1500); this.emotes?.zeige(wer.von,0); }
      else if(art==='ob') this._obTreffer(wer,pos); else if(art==='boden'){ this.ton.boden(); this._funken(pos,'#ffe2b0',7,0.45); this._staub(pos,4); }
      for(const p of k.nah) if(p.alive && !p.done){ p.st.knapp++; if(hier(p)){ this.ton.vorbei(); this._wackel = Math.max(this._wackel,0.35); this._banner('Knapp vorbei!', null, 800); } else if(p.bot) this.emotes?.bot(p,2,0.45,0.1); }
    }
  }
  /** Schnitt der Strecke k→b mit der Figur (Zylinder) */
  _trifft(k,bx,by,bz,q,r=TREFF_R){
    if(!(q.flach>0.5)) return this._trifftAn(k,bx,by,bz,q,r,q.pos.x,q.pos.z);
    let t = null; for(const s of [0.45,-0.45]){ const u = this._trifftAn(k,bx,by,bz,q,r,q.pos.x+Math.sin(q.face)*s,q.pos.z+Math.cos(q.face)*s); if(u!=null && (t==null || u<t)) t = u; } return t;      // liegend länger als breit
  }
  _trifftAn(k,bx,by,bz,q,r,qx,qz){
    const dx = bx-k.x, dy = by-k.y, dz = bz-k.z, fx = k.x-qx, fz = k.z-qz, a = dx*dx+dz*dz, b = fx*dx+fz*dz, c = fx*fx+fz*fz-r*r, D = b*b-a*c; if(D<0 || a<1e-9) return null; const w = Math.sqrt(D); let t0 = Math.max(0,(-b-w)/a), t1 = Math.min(1,(-b+w)/a);
    const h = (q.h||H_STEH)+0.08; if(dy<0){ t0 = Math.max(t0,(h-k.y)/dy); t1 = Math.min(t1,(0-k.y)/dy); } return t0<=t1 ? t0 : null;
  }
  _obTreffer(o,pos){
    if(o.typ==='kiste'){ o.hp--; this.ton.bruch(); const teile = o.obj.userData.teile;
      if(o.hp===1){ teile.oben.visible = false; o.h = 1.3; this._truemmer(V(o.x,1.9,o.z),o.lack,16); } else { o.da = false; o.obj.visible = false; this._truemmer(V(o.x,0.7,o.z),o.lack,20); }
      this._gitter(); for(const p of this._inPlay()) if(p.bot && Math.hypot(p.pos.x-o.x,p.pos.z-o.z)<3 && !p.ai.weg) p.ai.warte = Math.min(p.ai.warte,rnd(0.1,0.5));
    } else if(o.typ==='tank' && o.zuend==null){ o.zuend = TANK_ZEIT; this.ton.zisch(); this._funken(pos,'#ffb14d',16); }
    else { this.ton.metall(); this._funken(pos,'#ffe9b0',10,0.5); }
  }
  _tanks(dt){
    for(const o of this.K.ob){ if(o.typ!=='tank' || o.zuend==null || !o.da) continue; o.zuend -= dt; const u = 1-o.zuend/TANK_ZEIT; o.obj.scale.setScalar(1+Math.abs(Math.sin(u*u*22))*0.07); if(!o.warn){ o.warn = true; this._warnkreis(o); }
      if(o.zuend>0) continue; o.da = false; o.obj.visible = false; this.ton.knall(); this._explosion(o); this._gitter(); const ich = this._ich(); if(ich) this._wackel = Math.max(this._wackel,clamp(1.2-Math.hypot(ich.pos.x-o.x,ich.pos.z-o.z)/14,0,1));
      for(const p of this._inPlay()) if(Math.hypot(p.pos.x-o.x,p.pos.z-o.z)<TANK_R) this._raus(p,'tank');
      for(const q of this.K.ob) if(q!==o && q.da){ const d = Math.hypot(q.x-o.x,q.z-o.z); if(d<TANK_R+0.8 && q.typ==='kiste'){ q.hp = 1; this._obTreffer(q,V(q.x,1,q.z)); } if(d<TANK_R+1 && q.typ==='tank' && q.zuend==null) q.zuend = 0.45; } }
  }

  // ---------- Ende ----------
  _ende(uhr){
    if(this.phase!=='spiel') return; this.phase = 'ende'; this.phaseT = 0; const l = this._runners(), fin = l.filter(p=>p.done).length; this.guardWins = fin*2<l.length; this._setZoom(false); this.leiste?.weg();
    for(const p of this._inPlay()) p.rest = p.pos.z; const g = this.guard;
    if(this.guardWins){ this._banner('Der Schütze gewinnt!', `${g.m.name} lässt ${fin ? `nur ${fin} von ${l.length}` : 'niemanden'} durch`); g.c.cheer(); this._konfetti(V(0,9,2)); } else { this._banner('Die Läufer gewinnen!', `${fin} von ${l.length} sind im Ziel${uhr ? ', die Zeit ist um' : ''}`); this._konfetti(V(0,2,4)); } this.ton.sieg();
  }
  ranking(){
    const l = this._runners(), fin = l.filter(p=>p.done).sort((a,b)=>a.finishT-b.finishT), rest = l.filter(p=>!p.done).sort((a,b)=>(a.rest??999)-(b.rest??999));
    return (this.guardWins ? [this.guard,...fin,...rest] : [...fin,this.guard,...rest]).map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, place:i+1, role:p.role==='guard' ? 'Schütze' : 'Läufer' }));
  }
  _ergebnis(){
    this._fertig = true; const r = this.ranking(); this.onFinish?.(r); if(!this.active) return; if(this.nx) this.nx.style.display = 'none'; clearTimeout(this._bannerT); this.hud.root.style.display = 'none'; if(this.ego) this.ego.g.visible = false; document.body.style.cursor = ''; try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){} this.zoom.zeigen(null);
    const k = v=>v.toFixed(1).replace('.',','), st = this.players.map(p=>{ const l = p.role==='runner'; return { id:p.m.id, name:p.m.name, color:p.m.color, ziel:p.done ? p.finishT : null, quote:!l && p.st.schuss>=3 && p.st.hits ? Math.min(100,Math.round(p.st.hits/p.st.schuss*100)) : null, holo:p.st.holo||null, knapp:p.st.knapp||null, rollen:p.st.rollen||null, deckung:l ? p.st.deckung : null }; });
    const awards = pickAwards([ { title:'🏃 Schnellster', stat:'ziel', low:true, text:v=>`nach ${k(v)} s durchs Tor` }, { title:'🎯 Adlerauge', stat:'quote', min:20, text:v=>`${v} % der Schüsse getroffen` }, { title:'👻 Trickser', stat:'holo', min:1, text:v=>`${S(v,'Schuss','Schüsse')} ins Hologramm gelockt` }, { title:'🍀 Glückskind', stat:'knapp', min:1, text:v=>`${v}× nur knapp verfehlt` }, { title:'🤸 Rollmeister', stat:'rollen', min:3, text:v=>`${v} Hechtrollen` }, { title:'📦 Versteckprofi', stat:'deckung', min:8, text:v=>`${k(v)} s in Deckung` } ], st).slice(0,4);
    this.pod = showPodium({ scene:this.scene, camera:this._cam, center:V(0,10,20), title:'Sniper Run', ranking:r.map(e=>({ ...e, kurz:e.name, name:e.role==='Schütze' ? `🎯 ${e.name}` : e.name, skin:this.players.find(p=>p.m.id===e.id)?.m.skin })), awards, again:this.onAgain ? 'Nochmal' : '', exit:'Zurück' });
    this.w.setFocus(0,20,24); this.pod.done.then(x=>{ if(x==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Figuren zeichnen ----------
  _figuren(dt){
    const t = this.t, gs = this._ichSchuetze(), cam = this._cam;
    for(const p of this.players){
      p.c.update(t,dt); if(p.role==='guard'){ p.body.visible = !gs || this.phase==='ende'; if(this.phase!=='ende') p.c.run(false); continue; }
      const b = p.body;
      if(!p.alive){ p.ring.visible = false;
        if(p.geist){ b.visible = !gs; b.scale.setScalar(CHAR); b.position.set(p.pos.x,p.gy-1+Math.sin(t*2.4+p.pos.x)*0.12,p.pos.z); b.rotation.set(0.12,b.rotation.y+winkel(p.face-b.rotation.y)*Math.min(1,dt*8),0); }
        else { const u = Math.min(1,p.outT/0.9); b.position.set(p.pos.x,Math.sin(u*Math.PI*0.6)*1.6,p.pos.z+u*1.6); b.rotation.x = -u*2.6; b.rotation.y = p.face; if(p.outT>0.75) p.c.hide(); }
      } else {
        const u = p.rolle>0 ? 1-p.rolle/ROLLE_T : 0, d = Math.max(p.duck,p.rolle>0 ? 0.55*Math.sin(Math.min(1,u*2.5)*Math.PI/2) : 0)*(1-p.flach), fl = p.rolle>0 ? 0 : p.flach;
        b.rotation.y += winkel(p.face-b.rotation.y)*Math.min(1,dt*(p.rolle>0 ? 26 : 14)); b.scale.set(CHAR*(1+0.10*d),CHAR*(1-0.44*d),CHAR*(1+0.10*d));
        const w = u*Math.PI*2, m = 0.62, fx = Math.sin(b.rotation.y), fz = Math.cos(b.rotation.y); b.rotation.x = w || 0.16*d+1.36*fl; b.rotation.z = fl*Math.sin(t*7)*0.09*Math.min(1,p.speed);
        // Liegend: Figur um ihre Mitte legen und vor einem Hindernis zurückschieben, damit der Kopf nicht hineinragt
        let schub = 0; if(fl>0.05){ const h = this._strahl(p.pos.x,0.4,p.pos.z,p.pos.x+fx*1.15,0.4,p.pos.z+fz*1.15); if(h) schub = (1-h.t)*1.15; } p.schub += (schub-p.schub)*Math.min(1,dt*12);
        const zur = Math.sin(w)*m+fl*(0.95+p.schub); b.position.set(p.pos.x-zur*fx,(w ? m-Math.cos(w)*m : 0.36*fl),p.pos.z-zur*fz);
        if(this.phase!=='ende' || p.done){ const an = p.speed>0.5; if(p._l!==an || an){ if(p._l!==an || Math.abs((p._s||0)-p.speed)>0.6){ p._l = an; p._s = p.speed; p.c.run(an,0.6+p.speed/TEMPO*(p.kriecht ? 1.3 : 0.75)); } } }
        p.ring.visible = !gs && !p.done; p.ring.position.set(p.pos.x,0.04,p.pos.z);
      }
      const zeig = cam && !gs && p.alive && !p.done && this.phase!=='ende' && this._ego!==p; if(!zeig){ p.tag.style.opacity = 0; } else { this._w.set(p.pos.x,2.45-0.8*p.duck-1.15*p.flach,p.pos.z).project(cam); p.tag.style.left = (this._w.x+1)/2*innerWidth+'px'; p.tag.style.top = (1-this._w.y)/2*innerHeight+'px'; p.tag.style.opacity = this._w.z>1 ? 0 : 1; }
    }
    for(const p of this.players){ const h = p.holo; if(!h?.an) continue; h.c.update(t,dt); h.body.position.copy(h.pos); h.body.rotation.y += winkel(h.face-h.body.rotation.y)*Math.min(1,dt*12); h.ring.visible = !gs; h.c.root.visible = Math.sin(h.t*31)+Math.sin(h.t*47)>-1.72; }
  }
  _geistAnzeige(){
    const p = this._ich(); if(!p?.geist || this.phase!=='spiel'){ this.leiste?.weg(); return; }
    if(istTouch() && !this._holoKnopf){ this._holoKnopf = true; this.leiste.knoepfe([['Hologramm', ()=>this._holo(p)]]); }
    this.leiste.zeige('Du bist ein Geist.', p.holo.an ? 'Dein Hologramm läuft! Fällt er drauf rein?' : p.holoCd>0 ? 'Nächstes Hologramm lädt …' : `${geistAktionText(p.m.human)}: Hologramm losschicken und ihm Munition klauen · ${geistFlugText(p.m.human)}`, 1-Math.max(0,p.holoCd)/HOLO_CD);
  }
  /** Bot-Schütze auf dem Balkon, sein Laser und das Blitzen im Fernrohr */
  _schuetzeBild(dt){
    const g = this.guard, L = this.zielPunkt, w = g.w;
    if(this._ichSchuetze()){ if(this._cam && this.phase==='spiel' && !lage.runde) this._zielVon(this._cam); return; }
    const yaw = Math.atan2(L.x-BALKON.x,L.z-BALKON.z), pitch = Math.atan2(L.y-(BALKON.y+1.3),Math.hypot(L.x-BALKON.x,L.z-BALKON.z)); g.yaw += winkel(yaw-g.yaw)*Math.min(1,dt*12); g.body.rotation.y = g.yaw; g.gewehr.scale.setScalar(1.15); this._stoss = Math.max(0,this._stoss-dt*3.2);
    const laden = w.laden>0; g.gewehr.rotation.x += ((laden ? 0.5 : -pitch)-g.gewehr.rotation.x-0)*Math.min(1,dt*10); g.gewehr.position.z = 0.30-this._stoss*0.12; this._gewehrTeile(g.gewehr,w); if(this.phase==='ende') g.gewehr.rotation.x = 0.7;
    if(!this.laser){ const m = new THREE.MeshBasicMaterial({ color:new THREE.Color(3,0.22,0.16), ...add, opacity:0.6 }), geo = new THREE.CylinderGeometry(0.018,0.018,1,6,1,true); geo.translate(0,0.5,0); geo.rotateX(Math.PI/2); this.laser = new THREE.Mesh(geo,m); this.punkt = new THREE.Mesh(new THREE.SphereGeometry(0.1,12,8), glow('#ff3a2a',4));
      this.scene.add(this.punkt); this.blitz = new THREE.Sprite(new THREE.SpriteMaterial({ map:canvasTex(128,128,c=>{ const a = c.createRadialGradient(64,64,0,64,64,60); a.addColorStop(0,'rgba(255,255,255,1)'); a.addColorStop(.12,'rgba(255,240,210,.8)'); a.addColorStop(.4,'rgba(255,190,120,.15)'); a.addColorStop(1,'rgba(255,160,90,0)'); c.fillStyle = a; c.fillRect(0,0,128,128); c.fillStyle = 'rgba(255,245,225,.75)'; c.beginPath(); c.ellipse(64,64,62,1.6,0,0,7); c.fill(); }), ...add, depthTest:false })); }
    const an = this.phase==='spiel' && !laden && w.mags.some(m=>m>0); this.punkt.visible = an; this.blitz.visible = false; if(!an){ this.laser.parent?.remove(this.laser); return; } if(!this.laser.parent) this.scene.add(this.laser); if(!this.blitz.parent) this.scene.add(this.blitz);
    const a = g.gewehr.localToWorld(V(0,0.02,0.74)), d = this._v.copy(L).sub(AUGE), s = 1.15, h = this._strahl(AUGE.x,AUGE.y,AUGE.z,AUGE.x+d.x*s,AUGE.y+d.y*s,AUGE.z+d.z*s); let e = h ? h.t*s : Math.min(s,AUGE.y/Math.max(0.01,-d.y)); for(const p of this._inPlay()){ const u = this._trifft(AUGE,AUGE.x+d.x*e,AUGE.y+d.y*e,AUGE.z+d.z*e,p); if(u!=null) e *= u; }
    const E = V(AUGE.x+d.x*e,AUGE.y+d.y*e,AUGE.z+d.z*e); this.laser.position.copy(a); this.laser.lookAt(E); this.laser.scale.set(1,1,a.distanceTo(E)); this.laser.material.opacity = 0.42+Math.sin(this.t*31)*0.1; this.punkt.position.copy(E);
    const me = this._ich(); if(me?.alive && !me.done){ const n = clamp(1-Math.hypot(L.x-me.pos.x,L.z-me.pos.z)/6,0,1); this.blitz.visible = n>0.02; this.blitz.position.copy(g.gewehr.localToWorld(V(0,0.17,0.25))); this.blitz.scale.setScalar(n*n*(4.2+Math.sin(this.t*17)*0.5)); }
  }
  _zielVon(cam){ const d = this._zielStrahl(this._u, cam), k = AUGE.y/Math.max(0.02,-d.y); this.zielPunkt.set(AUGE.x+d.x*k,1,AUGE.z+d.z*k); }
  /** Verschluss und Magazin bewegen */
  _gewehrTeile(m, w){
    const T = m.userData.teile; if(!T.riegel) return; const u = 1-w.pause/this.repetier, zug = w.pause>0 && u>0.3 && u<0.85 ? Math.sin((u-0.3)/0.55*Math.PI) : 0; T.riegel.position.z = -0.085*zug; T.riegel.rotation.z = 0;
    if(w.laden>0){ const l = 1-w.laden/NACHLADEN; T.magazin.visible = l<0.22 || l>0.42; const y = l<0.22 ? -0.42*(l/0.22)**2 : l>0.42 ? -(1-Math.min(1,(l-0.42)/0.24))*0.32 : 0; T.magazin.position.y = y; T.magazin.rotation.x = l<0.22 ? l*1.6 : 0; } else { T.magazin.visible = true; T.magazin.position.y = 0; T.magazin.rotation.x = 0; }
  }

  // ---------- Schütze als Mensch ----------
  _egoBauen(){
    const g = new THREE.Group(), waffe = new THREE.Group(), m = modell('gewehr', { licht:this.guard.m.color, schatten:false }); waffe.add(m); const l = hand(this.guard.m.color,1), r = hand(this.guard.m.color,-1); waffe.add(l,r); g.add(waffe); g.traverse(o=>{ o.frustumCulled = false; if(o.isMesh) o.receiveShadow = false; }); this.scene.add(g); this.ego = { g, waffe, m, l, r }; this.K.turm.userData.teile.bruestung.visible = false; this.K.turm.userData.teile.dach.visible = false;
  }
  _aimKlemme(){ const a = this.aim; a.yaw = clamp(a.yaw,-1.75,1.75); a.pitch = clamp(a.pitch,-1.35,0.6); }
  _setZoom(an){ const a = this.aim; if(!this._ichSchuetze() || a.zoom===an || (an && (this.phase!=='spiel' || this.guard.w.laden>0))) return; a.zoom = an; this.ton.klick(); }
  /** Strahl durchs Fadenkreuz (Bildmitte) */
  _zielStrahl(out, cam=this._cam){ cam.updateMatrixWorld(); return out.set(0, 0, 0.5).unproject(cam).sub(cam.position).normalize(); }
  _ichSchiesse(){
    if(!this._ichSchuetze() || !this._cam || this.phase!=='spiel') return; const w = this.guard.w; if(!this._kannSchiessen()){ if(w.pause<=0 && w.laden<=0){ if(w.mags.some(m=>m>0)) this._nachladen(); else this.ton.leer(); } return; }
    const d = this._zielStrahl(V(0,0,0)); this._schuss(d.x, d.y, d.z);
  }
  _schuss(x, y, z){ if(this._kannSchiessen()) this._feuer(V(x,y,z).normalize()); }
  /** Grundansicht: ganze Strecke im Bild */
  _grund(){ const aF = Math.atan2(AUGE.y,this.len+3-AUGE.z), aN = Math.atan2(AUGE.y,7), h = (aN-aF)/1.75; return { p:-(aF+0.72*h), fov:clamp(THREE.MathUtils.radToDeg(2*h),44,62) }; }
  _egoKamera(dt, cam){
    const a = this.aim, G = this._grund(), fein = !istTouch(), ms = this.maus, w = this.guard.w;
    // Ohne eingefangene Maus: am Bildrand schwenkt der Blick weiter
    if(ms?.in && fein && this.phase!=='ende' && !document.pointerLockElement){ const ex = ms.x/innerWidth, ey = ms.y/innerHeight, E = 0.09, v = a.zoom ? 0.5/a.stufe : 1.8, sx = ex<E ? 1-ex/E : ex>1-E ? -(1-(1-ex)/E) : 0, sy = ey<E ? 1-ey/E : ey>1-E ? -(1-(1-ey)/E) : 0; a.yaw += sx*v*dt; a.pitch += sy*v*dt*0.7; this._aimKlemme(); }
    let yaw = a.yaw, pitch = a.pitch, fov = G.fov; if(cam.aspect<1) fov = Math.min(95,fov*1.3); if(a.zoom){ yaw = a.yaw+Math.sin(this.t*0.9)*0.0011; pitch = a.pitch+Math.sin(this.t*1.35)*0.0009; fov = 15/a.stufe; }
    const k = 1-Math.exp(-dt*(istTouch() ? 22 : 45)); this._cy = (this._cy??yaw)+(yaw-(this._cy??yaw))*k; this._cp = (this._cp??pitch)+(pitch-(this._cp??pitch))*k; this._cf = (this._cf??fov)+(fov-(this._cf??fov))*(1-Math.exp(-dt*15));
    this._stoss = Math.max(0,this._stoss-dt*2.6); const st = this._stoss*this._stoss*(getFx().shake ? 1 : 0.3), p = this._cp+st*(a.zoom ? 0.012 : 0.03);
    cam.position.copy(AUGE); cam.lookAt(AUGE.x+Math.sin(this._cy)*Math.cos(p),AUGE.y+Math.sin(p),AUGE.z+Math.cos(this._cy)*Math.cos(p)); if(Math.abs(cam.fov-this._cf)>0.005){ cam.fov = this._cf; cam.updateProjectionMatrix(); } this.w.setFocus(0,this.len*0.5,Math.max(24,this.len*0.56));
    // Gewehr vor der Kamera, zeigt aufs Fadenkreuz
    const e = this.ego; if(!e) return; const zu = this._cf<G.fov*0.62; e.g.visible = !zu && this.phase!=='ende'; e.g.position.copy(cam.position); e.g.quaternion.copy(cam.quaternion);
    const tf = Math.tan(cam.fov*Math.PI/360), l = w.laden>0 ? Math.sin(clamp((1-w.laden/NACHLADEN)*1.15,0,1)*Math.PI)**0.5 : 0, zug = w.pause>0 && w.pause<this.repetier*0.7 && w.pause>this.repetier*0.15 ? Math.sin((w.pause/this.repetier-0.15)/0.55*Math.PI) : 0, wipp = Math.sin(this.t*1.6)*0.004, S0 = tf/0.5;
    e.waffe.position.set(0.19*S0,(-0.225+wipp-l*0.03)*S0,-0.36+st*0.09); e.waffe.scale.setScalar(S0>1 ? 1 : S0*0.5+0.5); e.waffe.rotation.set(0,0,0); e.waffe.rotation.order = 'YXZ'; e.waffe.rotation.y = Math.PI+l*0.35; e.waffe.rotation.x = -0.03-st*0.10-l*0.38; e.waffe.rotation.z = zug*0.10-l*0.30;
    this._gewehrTeile(e.m,w); const mag = e.m.userData.teile.magazin, tr = w.laden>0 && 1-w.laden/NACHLADEN>0.12 && 1-w.laden/NACHLADEN<0.7;
    e.l.position.lerp(tr ? this._v.set(0.0,-0.19+(mag?.visible ? mag.position.y : -0.42),0.17) : this._v.set(0.004,-0.022,0.47),1-Math.exp(-dt*14)); e.r.position.set(-0.004-zug*0.06,-0.105+zug*0.14,-0.105-zug*0.02); 
  }

  // ---------- Kamera der Läufer ----------
  _kamera(dt, cam){
    if(this.phase==='ende' && !this.pod){ this.zoom.zeigen(null); this._ego = null; const a = -0.5+this.phaseT*0.22, r = 24; cam.position.set(Math.sin(a)*r,8+this.phaseT,Math.cos(a)*r); cam.lookAt(0,5.6,0); if(cam.fov!==46){ cam.fov = 46; cam.updateProjectionMatrix(); } this.w.setFocus(0,9); if(this._ichSchuetze()){ const T = this.K.turm.userData.teile; T.bruestung.visible = T.dach.visible = true; if(this.ego) this.ego.g.visible = false; } return; }
    if(this._ichSchuetze()) return this._egoKamera(dt,cam);
    this._wackel = Math.max(0,this._wackel-dt*1.7); const wk = getFx().shake ? this._wackel*0.28 : 0, wackeln = ()=>{ if(wk){ cam.position.x += (Math.random()-0.5)*wk; cam.position.y += (Math.random()-0.5)*wk; } };
    if(!this._third()){                                                           // nur mit zwei Menschen am Gerät: gemeinsame Kamera
      this._ego = null; const m = this.players.filter(p=>p.m.human!=null && p.role==='runner' && p.alive && !p.done), l = m.length ? m : this._inPlay().length ? this._inPlay() : this._runners(), n = l.length; let x = 0, z = 0, sp = 0; l.forEach(p=>{ x += p.pos.x/n; z += p.pos.z/n; }); l.forEach(p=>{ sp = Math.max(sp,Math.hypot(p.pos.x-x,p.pos.z-z)); }); const f = (cam.aspect>=1.3 ? 1 : 1.3/cam.aspect)*(1+Math.max(0,sp-9)*0.055), k = 1-Math.exp(-dt*2.6);
      this.camPos.lerp(this._v.set(x*0.5,19*f,z+17*f),k); this.camLook.lerp(this._w.set(x*0.5,0,z-6),k); cam.position.copy(this.camPos); wackeln(); cam.lookAt(this.camLook); if(cam.fov!==48){ cam.fov = 48; cam.updateProjectionMatrix(); } this.w.setFocus(x,z-5,30); return; }
    const me = this._ziel(); if(istTouch() && me.speed>1 && !me.geist) this.camYaw += winkel(me.face-this.camYaw)*Math.min(1,dt*1.8);
    const hy = (me.geist ? me.gy+0.9 : 2.1-0.55*me.duck*(1-me.flach)-0.95*me.flach), kopf = this._kopf ||= V(me.pos.x,hy,me.pos.z), kh = 1-Math.exp(-dt*(me===this._ich() ? 16 : 6)); kopf.x += (me.pos.x-kopf.x)*kh; kopf.y += (hy-kopf.y)*kh*0.7; kopf.z += (me.pos.z-kopf.z)*kh;
    const ms = this.maus; if(ms?.in && !document.pointerLockElement && !istTouch()){ const ex = ms.x/innerWidth, ey = ms.y/innerHeight, E = 0.07; if(ex<E) this.camYaw += dt*2.4*(1-ex/E); else if(ex>1-E) this.camYaw -= dt*2.4*(1-(1-ex)/E); if(ey<E) this.camPitch = Math.max(PITCH_MIN,this.camPitch-dt*1.3*(1-ey/E)); else if(ey>1-E) this.camPitch = Math.min(PITCH_MAX,this.camPitch+dt*1.3*(1-(1-ey)/E)); }
    const f = { x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) }, pi = this.camPitch, z = this.zoom.update(dt), s = this.zoom.schulter, d = pi>=0 ? z : z*(1-Math.min(0.5,-pi*0.8)); this.zoom.zeigen(me.body); this._ego = this.zoom.ego ? me : null;
    const pos = this._tp ||= V(0,0,0), look = this._tl ||= V(0,0,0); hinterKopf(this.zoom,{ kopf, f, pitch:pi, seite:0.8, augen:0.25, pos, look, d }); const ex = look.x, ey = look.y, ez = look.z;
    if(z>1){ const h = this._strahl(kopf.x,kopf.y,kopf.z,pos.x,pos.y,pos.z); if(h){ const l = Math.max(0.01,pos.distanceTo(kopf)), u = Math.max(Math.min(1.1/l,1),h.t-0.3/l); pos.lerpVectors(kopf,pos,u); } } if(pos.y<0.4) pos.y = 0.4;
    const lp = pi*0.85, sh = 0.8*s; look.set(kopf.x+f.x*Math.cos(lp)*6-f.z*sh,kopf.y-0.2-Math.sin(lp)*6+Math.max(0,pi)*4.6,kopf.z+f.z*Math.cos(lp)*6+f.x*sh); if(s<1) look.set(look.x*s+ex*(1-s),look.y*s+ey*(1-s),look.z*s+ez*(1-s));
    const an = this.phase==='intro' ? Math.max(0,1-this.phaseT/2.4) : 0; cam.position.copy(pos); cam.position.y += an*an*9; cam.position.z += an*an*7; wackeln(); cam.lookAt(look); if(Math.abs(cam.fov-62)>0.01){ cam.fov = 62; cam.updateProjectionMatrix(); } this.camPos.copy(pos); this.camLook.copy(look); this.w.setFocus(me.pos.x,me.pos.z-9);
  }

  // ---------- Oberfläche ----------
  _hudBauen(){
    if(!document.getElementById('sr-css')){ const s = document.createElement('style'); s.id = 'sr-css'; s.textContent = CSS; document.head.append(s); }
    const r = document.createElement('div'); r.className = 'sr'; let mil = ''; for(let i=1;i<=6;i++){ mil += `<path d="M${50-1.1} ${50+i*5}h2.2M${50+i*5} ${50-1.1}v2.2M${50-i*5} ${50-1.1}v2.2"/>`; }
    r.innerHTML = `<div class="sr-rand"></div><div class="tags"></div>
      <div class="sr-rohr hidden"><svg viewBox="0 0 100 100" fill="none" stroke="#10131f" stroke-width=".28"><path d="M3 50H46M54 50H97M50 54V97" stroke-width=".32"/><path d="M3 50H22M78 50H97M50 78V97" stroke-width="1.1"/><path d="M50 3V46" stroke-width=".22"/>${mil}<circle cx="50" cy="50" r="49.4" stroke="#8fa3d8" stroke-opacity=".35" stroke-width=".5"/><circle cx="50" cy="50" r=".55" fill="#ff3b2a" stroke="none"/></svg><div class="weite"></div></div>
      <div class="sr-kreuz hidden"><svg viewBox="0 0 44 44" fill="none" stroke="#fff" stroke-width="2"><circle cx="22" cy="22" r="20" stroke="rgba(255,255,255,.25)"/><circle class="lade" cx="22" cy="22" r="20" transform="rotate(-90 22 22)" stroke="#ff8a3d" stroke-width="3"/><path d="M22 9v7M22 28v7M9 22h7M28 22h7"/><circle cx="22" cy="22" r="1.6" fill="#ff5a3a" stroke="none"/></svg></div>
      <div class="sr-treff"><svg viewBox="0 0 60 60" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M10 10l11 11M50 10L39 21M10 50l11-11M50 50L39 39"/></svg></div>
      <div class="sr-top"><div class="sr-zeit">0</div><div class="sr-chips"></div></div><div class="sr-banner hidden"></div>
      <div class="sr-gegner hidden"><b></b><div class="sr-mags"></div></div><div class="sr-mun hidden"><div><div class="zahl"></div><p></p></div><div class="sr-mags"></div></div>
      <div class="sr-ich hidden"><span></span><div class="sr-rolle">Rolle<u></u></div></div><div class="sr-hilfe"></div>`;
    document.body.append(r); const q = s=>r.querySelector(s);
    this.hud = { root:r, tags:q('.tags'), rand:q('.sr-rand'), rohr:q('.sr-rohr'), weite:q('.weite'), kreuz:q('.sr-kreuz'), treff:q('.sr-treff'), zeit:q('.sr-zeit'), chips:q('.sr-chips'), banner:q('.sr-banner'), gegner:q('.sr-gegner'), gText:q('.sr-gegner b'), gMags:q('.sr-gegner .sr-mags'), mun:q('.sr-mun'), zahl:q('.zahl'), mText:q('.sr-mun p'), mMags:q('.sr-mun .sr-mags'), ich:q('.sr-ich'), ichT:q('.sr-ich span'), rolle:q('.sr-rolle u'), hilfe:q('.sr-hilfe') };
  }
  _rolleHud(){
    const h = this.hud, g = this._ichSchuetze(); h.mun.classList.toggle('hidden',!g); h.gegner.classList.toggle('hidden',g);
    h.hilfe.innerHTML = g ? '<kbd>Maus</kbd> umsehen und zielen · <kbd>Linksklick</kbd> schießen<br><kbd>Rechtsklick</kbd> oder <kbd>Shift</kbd> Zielfernrohr · <kbd>Mausrad</kbd> vergrößern · <kbd>R</kbd> nachladen' : '<kbd>WASD</kbd> laufen · <kbd>Shift</kbd> kriechen · <kbd>Leertaste</kbd> Rolle · <kbd>Maus</kbd> umschauen · <kbd>Mausrad</kbd> Zoom'+(this.players.some(p=>p.m.human===1) ? '<br>Spieler 2: <kbd>Pfeile</kbd> laufen · <kbd>Enter</kbd> Rolle · <kbd>Shift rechts</kbd> kriechen' : '');
    if(!istTouch()) return; const kn = (t,k,f)=>{ const b = document.createElement('div'); b.className = 'sr-btn'+k; b.textContent = t; b.addEventListener('pointerdown',e=>{ e.preventDefault(); e.stopPropagation(); f(); }); return b; }, box = document.createElement('div'); box.className = 'sr-btns'; h.root.append(box); this._holoKnopf = false;
    if(g){ box.append(kn('LADEN',' k',()=>this._nachladen(true)),kn('ZOOM',' k',()=>this._setZoom(!this.aim.zoom)),kn('SCHUSS','',()=>this._ichSchiesse())); let id = null, lx = 0, ly = 0; const f = e=>{ if(e.target.closest?.('.sr-btn,.mgc,button')) return; if(e.type==='pointerdown'){ id = e.pointerId; lx = e.clientX; ly = e.clientY; } else if(e.type==='pointermove' && e.pointerId===id){ const a = this.aim, v = a.zoom ? 0.0011/a.stufe : 0.0042; a.yaw -= (e.clientX-lx)*v; a.pitch -= (e.clientY-ly)*v; this._aimKlemme(); lx = e.clientX; ly = e.clientY; } else if(e.type==='pointerup') id = null; }; for(const v of ['pointerdown','pointermove','pointerup']) addEventListener(v,f); this._touchWeg = ()=>{ for(const v of ['pointerdown','pointermove','pointerup']) removeEventListener(v,f); }; }
    else { const kr = kn('KRIECHEN',' k',()=>{ this.touch.kriech = !this.touch.kriech; kr.classList.toggle('an',this.touch.kriech); }); kr.style.fontSize = '10px'; this.touch.kriech = false; box.append(kr,kn('ROLLE',' k',()=>{ this._aktion(0); this._geistAktion(0); })); const s = document.createElement('div'), b = document.createElement('b'); s.className = 'sr-stick'; s.append(b); let id = null; const zug = e=>{ const r = s.getBoundingClientRect(); let x = (e.clientX-r.left-r.width/2)/(r.width/2), y = (e.clientY-r.top-r.height/2)/(r.height/2); const l = Math.hypot(x,y); if(l>1){ x /= l; y /= l; } this.touch.x = x; this.touch.z = y; b.style.transform = `translate(${x*37}px,${y*37}px)`; }; s.addEventListener('pointerdown',e=>{ id = e.pointerId; s.setPointerCapture(id); this.touch.an = true; zug(e); }); s.addEventListener('pointermove',e=>{ if(e.pointerId===id) zug(e); }); const aus = e=>{ if(e.pointerId!==id) return; id = null; this.touch.an = false; this.touch.x = this.touch.z = 0; b.style.transform = ''; }; s.addEventListener('pointerup',aus); s.addEventListener('pointercancel',aus); h.root.append(s); }
  }
  _magHud(){
    const w = this.guard.w, box = this._ichSchuetze() ? this.hud.mMags : this.hud.gMags, key = w.mags.join()+w.i+(w.laden>0); if(box.dataset.k===key) return; box.dataset.k = key;
    box.replaceChildren(...w.mags.map((m,i)=>{ const d = document.createElement('div'); d.className = 'sr-mag'+(i===w.i && w.laden<=0 ? ' jetzt' : ''); for(let k=0;k<w.gr;k++){ const p = document.createElement('i'); if(k>=m) p.className = 'weg'; d.append(p); } return d; }));
  }
  _banner(gross, klein, ms=0){ if(!this.hud) return; const b = this.hud.banner; b.textContent = gross; if(klein){ const s = document.createElement('small'); s.textContent = klein; b.append(s); } b.classList.add('hidden'); void b.offsetWidth; b.classList.remove('hidden'); clearTimeout(this._bannerT); if(ms) this._bannerT = setTimeout(()=>b.classList.add('hidden'),ms); }
  _trefferZeichen(){ const t = this.hud?.treff; if(!t) return; t.style.left = t.style.top = '50%'; t.classList.remove('an'); void t.offsetWidth; t.classList.add('an'); }
  _hudUpdate(){
    const h = this.hud; if(!h || this._fertig) return; const setz = (e,t)=>{ if(e.textContent!==t) e.textContent = t; }, spiel = this.phase==='spiel', w = this.guard.w, a = this.aim, z = Math.ceil(this.zeitRest);
    setz(h.zeit,`${z/60|0}:${String(z%60).padStart(2,'0')}`); h.zeit.classList.toggle('knapp',spiel && this.zeitRest<12); this._magHud(); const rest = w.mags.reduce((x,y)=>x+y,0);
    if(this._ichSchuetze()){
      setz(h.zahl,String(w.laden>0 ? '–' : w.mags[w.i])); h.zahl.classList.toggle('null',!w.mags[w.i]); const ruf = w.laden>0 ? `Nachladen … ${w.laden.toFixed(1).replace('.',',')} s` : !rest ? 'Keine Munition mehr' : ''; setz(h.mText,ruf || `noch ${rest} Schuss · ${this.guard.st.hits} erwischt`); h.mText.classList.toggle('ruf',!!ruf);
      const rohr = a.zoom && this._cf<22; h.rohr.classList.toggle('hidden',!rohr); h.kreuz.classList.toggle('hidden',rohr || this.phase==='ende' || this.phase==='intro'); h.kreuz.classList.toggle('zu',!this._kannSchiessen()); h.kreuz.style.setProperty('--p',(w.laden>0 ? 1-w.laden/NACHLADEN : 1-w.pause/this.repetier).toFixed(3)); if(rohr) setz(h.weite,`${Math.round(AUGE.distanceTo(this.zielPunkt))} m`); if(w.laden>0 && a.zoom) this._setZoom(false);
      document.body.style.cursor = spiel ? 'none' : ''; return;
    }
    const laedt = w.laden>0; h.gegner.classList.toggle('laedt',laedt || !rest); setz(h.gText,laedt ? 'Er lädt nach!' : !rest ? 'Keine Munition mehr!' : `Schütze: noch ${rest} Schuss`);
    const me = this._ich(), da = me && me.alive && !me.done && spiel && this._third(); h.ich.classList.toggle('hidden',!da); let im = false;
    if(da){ im = !me.hidden && !laedt && rest>0 && Math.hypot(this.zielPunkt.x-me.pos.x,this.zielPunkt.z-me.pos.z)<1.6; if(im && !this._im){ this.ton.visier(); } this._im = im; setz(h.ichT,im ? 'Er hat dich im Visier!' : me.hidden ? (me.kriecht ? 'Flach in Deckung' : me.geduckt ? 'Geduckt in Deckung' : 'In Deckung') : `Er sieht dich · noch ${Math.max(0,Math.round(me.pos.z))} m`); h.ich.classList.toggle('visier',im); h.ich.classList.toggle('sicher',me.hidden); h.rolle.style.setProperty('--p',(1-me.rolleCd/ROLLE_CD).toFixed(2)); }
    h.rand.style.opacity = im ? 0.5+Math.sin(this.t*14)*0.2 : 0; this._leiste();
  }
  _leiste(){
    if(!this.nx) return; if(!this.linie?.el.isConnected){ const el = document.createElement('div'), z = document.createElement('span'); el.className = 'nx-strecke'; z.textContent = '🏁'; el.append(z); this.nx.append(el); this.linie = { el, p:new Map(this._runners().map(p=>{ const d = document.createElement('i'); d.style.setProperty('--c',p.m.color); if(p.m.human!=null) d.className = 'ich'; el.append(d); return [p,d]; })) }; }
    this.linie.el.style.display = this.phase==='spiel' ? '' : 'none'; for(const [p,d] of this.linie.p){ d.style.bottom = (clamp(1-(p.done ? 0 : p.alive ? p.pos.z : p.rest)/this.len,0,1)*100).toFixed(1)+'%'; d.classList.toggle('raus',!p.alive); }
  }

  // ---------- Effekte ----------
  _fx(obj, life, update, dispose){ this.scene.add(obj); this.fx.push({ obj, t:0, life, update, dispose:dispose || (()=>{ obj.geometry?.dispose(); obj.material?.dispose(); }) }); }
  _spur(k,x,y,z){
    if(!k.obj){ const m = new THREE.MeshBasicMaterial({ color:new THREE.Color(4,2.4,1), ...add }), g = new THREE.CylinderGeometry(0.035,0.012,1,6,1,true); g.translate(0,-0.5,0); g.rotateX(Math.PI/2); k.obj = new THREE.Mesh(g,m); this.scene.add(k.obj); k.von = this._muendungOrt(); }
    const e = V(x,y,z), l = Math.min(14,e.distanceTo(k.von)); k.obj.position.copy(e); k.obj.lookAt(e.clone().multiplyScalar(2).sub(k.von)); k.obj.scale.set(1,1,Math.max(0.1,l));
  }
  _spurEnde(k){ const o = k.obj; this.scene.remove(o); const l = o.scale.z; this._fx(o,0.22,u=>{ o.material.opacity = 1-u; o.scale.z = l*(1-u*0.6); }); }
  _muendungOrt(){ const m = this.ego ? this.ego.m : this.guard.gewehr; m.updateWorldMatrix(true,false); if(this.ego && this.aim.zoom) return AUGE.clone().add(V(0,-0.12,0)); return m.localToWorld(V(0,0.05,1.18)); }
  _muendung(){
    const p = this._muendungOrt(), ego = !!this.ego; if(!(ego && this.aim.zoom)){ if(!this._flTex) this._flTex = canvasTex(128,128,c=>{ c.translate(64,64); const a = c.createRadialGradient(0,0,0,0,0,60); a.addColorStop(0,'#fff'); a.addColorStop(.25,'rgba(255,220,140,.9)'); a.addColorStop(1,'rgba(255,140,40,0)'); c.fillStyle = a; for(let i=0;i<9;i++){ c.rotate(Math.PI*2/9); c.beginPath(); c.moveTo(-7,0); c.lineTo(0,-(i%2 ? 60 : 40)); c.lineTo(7,0); c.fill(); } c.beginPath(); c.arc(0,0,22,0,7); c.fill(); }); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:this._flTex, ...add, color:new THREE.Color(2.2,1.8,1.3), rotation:Math.random()*6 })); s.position.copy(p); const g = ego ? 0.32 : 1.9; this._fx(s,0.09,u=>{ s.scale.setScalar(g*(0.7+u*0.6)); s.material.opacity = 1-u*u; },()=>s.material.dispose()); }
    // Hülse fliegt heraus
    setTimeout(()=>{ if(!this.active || !this.guard || (ego && this.aim.zoom)) return; const q = (ego ? this.ego.m : this.guard.gewehr).localToWorld(V(-0.05,0.09,0)), h = new THREE.Mesh(new THREE.CapsuleGeometry(0.009,0.05,4,10), new THREE.MeshStandardMaterial({ color:'#ffc861', metalness:0.9, roughness:0.25 })), v = V(ego ? -1.0 : 1,1.3,0.2); if(ego) v.x = -v.x*Math.cos(this._cy||0)*-1; h.position.copy(q); if(!ego) h.scale.setScalar(2); this._fx(h,0.7,(u,dt)=>{ v.y -= 6*dt; h.position.addScaledVector(v,dt); h.rotation.x += dt*16; h.rotation.z += dt*9; }); },430);
  }
  _funken(pos, farbe, n=10, life=0.7){
    const g = this._fg ||= new THREE.SphereGeometry(0.055,6,4), m = glow(farbe,2.4,{ transparent:true }), im = new THREE.InstancedMesh(g,m,n), P = [...Array(n)].map(()=>({ p:pos.clone(), v:V((Math.random()-0.5)*5.5,1+Math.random()*4,(Math.random()-0.5)*5.5), s:0.5+Math.random() })), q = new THREE.Matrix4(); im.frustumCulled = false;
    this._fx(im,life,(u,dt)=>{ P.forEach((e,i)=>{ e.v.y -= 9*dt; e.p.addScaledVector(e.v,dt); if(e.p.y<0.05 && e.v.y<0) e.v.y *= -0.4; const s = e.s*(1-u); q.makeScale(s,s,s).setPosition(e.p); im.setMatrixAt(i,q); }); im.instanceMatrix.needsUpdate = true; },()=>{ im.dispose(); m.dispose(); });
  }
  _rauchTex(){ return this._rt ||= canvasTex(96,96,c=>{ const a = c.createRadialGradient(48,48,2,48,48,46); a.addColorStop(0,'rgba(255,255,255,.8)'); a.addColorStop(.5,'rgba(255,255,255,.35)'); a.addColorStop(1,'rgba(255,255,255,0)'); c.fillStyle = a; c.fillRect(0,0,96,96); }); }
  _staub(pos, n=6, farbe='#c9cfee', gr=1, life=0.7){ for(let i=0;i<n;i++){ const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:this._rauchTex(), color:farbe, transparent:true, depthWrite:false, rotation:Math.random()*6 })), v = V((Math.random()-0.5)*2.2*gr,(0.3+Math.random()*0.9)*gr,(Math.random()-0.5)*2.2*gr), g0 = (0.4+Math.random()*0.4)*gr; s.position.set(pos.x,(pos.y||0)+0.2,pos.z); this._fx(s,life*(0.7+Math.random()*0.6),(u,dt)=>{ s.position.addScaledVector(v,dt*(1-u)); s.scale.setScalar(g0*(1+u*1.8)); s.material.opacity = 0.5*(1-u); },()=>s.material.dispose()); } }
  _truemmer(pos, lack, n=16){
    const geo = this._tg ||= new THREE.BoxGeometry(1,1,1), F = [lack,'#e4e9f7','#343b66']; const m = new THREE.MeshStandardMaterial({ roughness:0.45, metalness:0.1 }), im = new THREE.InstancedMesh(geo,m,n), c = new THREE.Color(), q = new THREE.Quaternion(), e = new THREE.Euler(), M4 = new THREE.Matrix4(), sk = V(1,1,1); im.castShadow = true; im.frustumCulled = false;
    const P = [...Array(n)].map((_,i)=>{ im.setColorAt(i,c.set(F[i%3])); return { p:pos.clone().add(V((Math.random()-0.5)*1.6,(Math.random()-0.5)*1,(Math.random()-0.5)*1.6)), v:V((Math.random()-0.5)*6,2+Math.random()*4.5,Math.random()*5-0.5), r:V(Math.random()*6,Math.random()*6,0), w:V((Math.random()-0.5)*14,(Math.random()-0.5)*14,0), s:V(0.15+Math.random()*0.6,0.06+Math.random()*0.14,0.15+Math.random()*0.5) }; });
    this._fx(im,2.6,(u,dt)=>{ const k = u>0.75 ? (1-u)*4 : 1; P.forEach((d,i)=>{ if(d.p.y>0.08 || d.v.y>0){ d.v.y -= 13*dt; d.p.addScaledVector(d.v,dt); d.r.addScaledVector(d.w,dt); if(d.p.y<0.08){ d.p.y = 0.08; if(d.v.y<-2){ d.v.y *= -0.35; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.5); } else { d.v.set(0,0,0); d.r.x = 0; } } } M4.compose(d.p,q.setFromEuler(e.set(d.r.x,d.r.y,0)),sk.copy(d.s).multiplyScalar(k)); im.setMatrixAt(i,M4); }); im.instanceMatrix.needsUpdate = true; },()=>{ im.dispose(); m.dispose(); }); this._staub(pos,7,'#cdd3ee',1.8,0.9);
  }
  _warnkreis(o){ const m = new THREE.Mesh(new THREE.RingGeometry(TANK_R-0.22,TANK_R,64), glow('#ff4a22',2.2,{ transparent:true, depthWrite:false })); m.rotation.x = -Math.PI/2; m.position.set(o.x,0.05,o.z); this._fx(m,Math.max(0.2,o.zuend),u=>{ m.material.opacity = 0.35+0.65*Math.abs(Math.sin(u*u*20)); }); }
  _explosion(o){
    const kugel = new THREE.Mesh(new THREE.IcosahedronGeometry(1,4), new THREE.MeshBasicMaterial({ color:new THREE.Color(4,2.2,0.7), ...add })); kugel.position.set(o.x,1.3,o.z); this._fx(kugel,0.42,u=>{ kugel.scale.setScalar(0.6+TANK_R*0.75*(1-(1-u)**3)); kugel.material.opacity = (1-u)**1.5; kugel.material.color.setRGB(4*(1-u*0.4),2.4*(1-u*0.8),0.9*(1-u)); });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86,1,72), glow('#ffcf8a',2.4,{ ...add, side:THREE.DoubleSide })); ring.rotation.x = -Math.PI/2; ring.position.set(o.x,0.12,o.z); this._fx(ring,0.55,u=>{ ring.scale.setScalar(1+u*(TANK_R+1)); ring.material.opacity = 1-u; });
    this._funken(V(o.x,1.4,o.z),'#ff9a3d',46,1.1); this._truemmer(V(o.x,1.2,o.z),'#e4e9f7',18); this._staub(V(o.x,1,o.z),12,'#54506e',3.2,1.6);
  }
  _saeule(pos, farbe){ const m = new THREE.Mesh(new THREE.CylinderGeometry(0.7,0.7,16,24,1,true), glow(farbe,2,{ ...add, opacity:0, side:THREE.DoubleSide })); m.position.set(pos.x,8,pos.z); this._fx(m,1.0,u=>{ m.material.opacity = Math.sin(u*Math.PI)*0.45; m.scale.x = m.scale.z = 1-u*0.7; }); }
  _konfetti(pos){
    const N = 170, geo = new THREE.PlaneGeometry(0.15,0.26), mat = new THREE.MeshBasicMaterial({ side:THREE.DoubleSide }), im = new THREE.InstancedMesh(geo,mat,N), F = ['#ff5fa2','#ffd23f','#3fd0ff','#7cff6b','#b18cff','#ff8a3d'], c = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), eins = V(1,1,1); im.frustumCulled = false;
    const P = [...Array(N)].map((_,i)=>{ im.setColorAt(i,c.set(F[i%6]).multiplyScalar(1.3)); return { p:V(pos.x+rnd(-5,5),pos.y+rnd(3,8),pos.z+rnd(-2,4)), v:V(rnd(-0.7,0.7),-rnd(1.2,2.6),rnd(-0.7,0.7)), a:rnd(0,6), w:rnd(2,8) }; });
    this._fx(im,5,(u,dt)=>{ P.forEach((d,i)=>{ if(d.p.y>0.05){ d.p.addScaledVector(d.v,dt); d.a += d.w*dt; } m4.compose(d.p,q.setFromEuler(e.set(d.a,d.a*0.7,0)),eins); im.setMatrixAt(i,m4); }); im.instanceMatrix.needsUpdate = true; },()=>{ geo.dispose(); mat.dispose(); im.dispose(); });
  }
}
