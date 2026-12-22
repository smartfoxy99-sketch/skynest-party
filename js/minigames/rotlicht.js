// Minispiel „Rotlicht-Lauf“ (alle gegen alle, 2–8 Spieler).
// Eine lange Neon-Allee schwebt über der Stadt. Am Ende steht ein Turm, oben der WÄCHTER mit Präzisionsgewehr.
// Ein Spieler wird zufällig zum Wächter, alle anderen sind Läufer und müssen in den Zielkreis unter dem Turm.
//   GRÜN:  Der Wächter dreht sich weg und sieht nichts (Visier zu). Läufer rennen los.
//   ACHTUNG (orange): gleich wird es rot.
//   ROT:   Der Wächter dreht sich um und sieht alles. Er darf jeden Läufer abschießen, auch wenn er stillsteht –
//          er muss aber erst erkennen, wer echt ist (wer sich bewegt hat oder plötzlich woanders steht).
// Überall auf der Strecke stehen Statisten-Bots, die sich nie bewegen. Der Wächter weiß nicht, wer echt ist.
// Hinter Deckungswänden sieht er niemanden: dort darf man sich auch bei Rot bewegen.
// Trifft er einen Statisten, fällt der um und das Visier ist bis zur nächsten Grünphase gesperrt.
// Zeitlimit. Der Wächter gewinnt, wenn weniger als die Hälfte der Läufer ins Ziel kommt.
//
// Benutzung (siehe rotlicht.html / js/rotlicht.js):
//   const mg = new RedLightGuard({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', guard:'random'|'me'|'bot', view:'third', onFinish:ranking=>… });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]
//   ranking: [{ id, name, color, place, role }] – Platz 1 zuerst
//
// Online (für später): Strecke und Statisten kommen aus einem Seed (this.seed), den der Host verschickt.
// _step() und die Ampel laufen nur beim Host; Schüsse schickt das Gerät des Wächters als Strahl (Ursprung + Richtung),
// der Host prüft den Treffer und meldet ihn an alle.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { SKINS } from '../skins.js';
import { showIntro, showPodium, isPodiumActive, pickAwards, getFx, announce } from './common.js';
import { neu, leise, spielZeit, zeitlupe, zeitlupeAus, nxRoot, geisterLeiste, createEmotes, istTouch, gemischt, nachWert } from './neu.js';
import { lage, hier, anzeige } from './netzlage.js';
import { createZoom, hinterKopf } from './kamera.js';
// Ansagen laufen über announce() aus common.js: nur hinterlegte Aufnahmen (registerVoice), sonst stumm.

export const INFO = {
  id:'rotlicht', name:'Red Light, Green Light', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Einer ist der Wächter auf dem Turm, alle anderen laufen ins Ziel unter ihm. Bei Grün laufen, bei Rot stehen bleiben – der Wächter darf jeden Läufer abschießen, den er erkennt. Wer sich bewegt, verrät sich. Deckungswände schützen, Statisten-Bots tarnen.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const CHAR_SCALE = 1.15;            // Figuren ca. 2 m groß
const R_PLAYER = 0.42;
const WALK = 4.2;                   // Laufen (m/s)
const HALF_W = 12;                  // Laufbahn: x von -12 bis 12
const GOAL_R = 6.5;                 // Zielkreis um den Turm (Turm steht bei 0,0)
const TOWER_R = 1.7;
const TOWER_H = 12;
const EYE = V(0, TOWER_H + 2.1, 2.75);          // Kamera des Wächters (vorn an der Turmkante, damit die Plattform nicht im Bild ist)
const MUZZLE = V(0.25, TOWER_H + 1.6, 1.9);
const WARN = 0.6;                   // Achtung-Phase (orange)
const GRACE = 0.35;                 // so lange nach dem Umschalten auf Rot darf man noch ausrollen
const MOVE_EPS = 0.35;              // ab dieser Geschwindigkeit gilt man als „bewegt“
const RAUCH_R = 3.2, RAUCH_T = 4.0;        // Rauchbombe (R2): Radius und Dauer
const SPUK_CD = 1.6, SPUK_T = 0.7;         // Spuk-Statist (R1): Pause und Dauer eines Zappelns
const SPUK_REIZ = { easy:0.7, normal:0.5, hard:0.3, pro:0.18 };   // so oft fällt der Bot-Wächter aufs Zappeln rein
const KNAPP = 2.4;                         // Knapp vorbei (R4): Einschlag so nah am Läufer
const PITCH_MIN = -0.6, PITCH_MAX = 1.2;   // Läufer-Kamera: negativ = von unten nach oben schauen (z. B. hoch zum Turm)
const courseLen = runners => 40 + runners*4;         // Startlinie → Zielkreis (44 … 68 m)
const timeLimit = len => Math.round(24 + len*0.78);  // 58 … 77 s

const BOT_LEVEL = {
  easy:   { react:[0.4,1.1],   late:0.18, fake:0.3,  cover:0.15, aim:[1.5,2.1],  hit:0.42, speed:0.85, think:0.6 },
  normal: { react:[0.22,0.7],  late:0.08, fake:0.12, cover:0.5,  aim:[1.05,1.5], hit:0.54, speed:0.92, think:0.4 },
  hard:   { react:[0.15,0.55], late:0.06, fake:0.05, cover:0.8,  aim:[0.7,1.05], hit:0.74, speed:0.97, think:0.3 },
  pro:    { react:[0.08,0.35], late:0.02, fake:0.0,  cover:1.0,  aim:[0.5,0.8],hit:0.86, speed:1.0,  think:0.22 },
};
const TINT = {
  idle:new THREE.Color(0.35,0.6,1.5),
  green:new THREE.Color(0.3,1.9,0.55),
  warn:new THREE.Color(2.0,1.05,0.15),
  red:new THREE.Color(2.3,0.22,0.3),
  gold:new THREE.Color(1.9,1.3,0.32),
};

function mulberry32(a){ return ()=>{ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
const rnd = (a,b)=>a+Math.random()*(b-a);
function canvasTex(w,h,draw){ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t; }
const glowMat = (col,o={})=>new THREE.MeshBasicMaterial({ color:col instanceof THREE.Color ? col : new THREE.Color(col), ...o });
function textSprite(text, color, w=6){
  const tex = canvasTex(512, 128, (g,W,H)=>{
    g.font = '900 86px Unbounded, Rubik, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = color; g.shadowBlur = 26; g.fillStyle = color; g.fillText(text, W/2, H/2+4);
    g.shadowBlur = 0; g.fillStyle = '#ffffff'; g.globalAlpha = 0.85; g.fillText(text, W/2, H/2+4);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:tex, transparent:true, depthWrite:false }));
  s.scale.set(w, w/4, 1); return s;
}

// ---------- Ton: Lauf-Musik bei Grün, Herzschlag bei Rot, Effekte (alles live per Web Audio) ----------
class Sound {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; this.run = false; this.heart = false; }
  _c(){
    if(!this.ctx){ try{ this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination); }catch(e){ return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*leise(0.35);
    return this.ctx;
  }
  tone(freq, dur, { type='square', vol=0.12, slide=0, delay=0, at=null }={}){
    const c=this._c(); if(!c) return; const t=(at ?? c.currentTime)+delay;
    const o=c.createOscillator(), g=c.createGain(); o.type=type; o.frequency.setValueAtTime(freq,t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30,freq*slide), t+dur);
    g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(vol,t+0.005); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t+dur+0.03);
  }
  noise(dur, { vol=0.4, freq=900, at=null, type='lowpass', end=80 }={}){
    const c=this._c(); if(!c) return; const t=at ?? c.currentTime;
    const len=Math.max(1,Math.floor(c.sampleRate*dur)), b=c.createBuffer(1,len,c.sampleRate), ch=b.getChannelData(0);
    for(let i=0;i<len;i++) ch[i]=(Math.random()*2-1)*Math.pow(1-i/len,2);
    const s=c.createBufferSource(); s.buffer=b; const f=c.createBiquadFilter(); f.type=type; f.frequency.setValueAtTime(freq,t); f.frequency.exponentialRampToValueAtTime(Math.max(40,end),t+dur);
    const g=c.createGain(); g.gain.value=vol; s.connect(f); f.connect(g); g.connect(this.out); s.start(t);
  }
  // Lauf-Musik: 128 BPM, Bass-Arpeggio + Beat, jede Grünphase leicht anders
  startRun(variant=0){ const c=this._c(); if(!c) return; this.run = true; this.heart = false; this.step = 0; this.next = c.currentTime+0.04; this.variant = variant; }
  stopRun(){ if(!this.run) return; this.run = false; this.tone(420, 0.35, { type:'sawtooth', vol:0.08, slide:0.25 }); }
  startHeart(){ const c=this._c(); if(!c) return; this.heart = true; this.hnext = c.currentTime+0.1; }
  stopHeart(){ this.heart = false; }
  update(){
    const c=this.ctx; if(!c) return;
    this.out.gain.value = this.getVolume()*leise(0.35);
    if(this.run){
      const sp = 60/128/4;
      const roots = [[45,45,48,43],[50,48,45,47],[43,43,46,41]][this.variant%3];
      while(this.next < c.currentTime+0.12){
        const s = this.step%16, bar = Math.floor(this.step/16)%4, t = this.next, r = roots[bar];
        const mtof = m=>440*Math.pow(2,(m-69)/12);
        if(s%4===0){ this.tone(150, 0.16, { type:'sine', vol:0.5, slide:0.3, at:t }); }
        if(s%4===2) this.noise(0.05, { vol:0.16, freq:9000, type:'highpass', end:7000, at:t });
        if(s%8===4) this.noise(0.12, { vol:0.22, freq:2500, type:'bandpass', end:1200, at:t });
        const arp = [0,12,7,12,3,12,7,15][s%8];
        this.tone(mtof(r+arp-12), sp*0.9, { type:'sawtooth', vol:0.05, at:t });
        if(s===0 || s===10) this.tone(mtof(r+24+[0,3,7][bar%3]), sp*3, { type:'triangle', vol:0.05, at:t });
        this.step++; this.next += sp;
      }
    }
    if(this.heart){
      while(this.hnext < c.currentTime+0.12){
        this.tone(62, 0.18, { type:'sine', vol:0.55, slide:0.6, at:this.hnext });
        this.tone(58, 0.16, { type:'sine', vol:0.4, slide:0.6, at:this.hnext+0.22 });
        this.hnext += 0.85;
      }
    }
  }
  warn(){ [0,0.25,0.5].forEach((d,i)=>this.tone(i===2?1100:880, 0.16, { type:'square', vol:0.1, delay:d })); }
  red(){ this.tone(110, 0.7, { type:'sawtooth', vol:0.16, slide:0.7 }); this.tone(220, 0.4, { type:'square', vol:0.06 }); }
  green(){ this.tone(660, 0.12, { type:'triangle', vol:0.16 }); this.tone(990, 0.2, { type:'triangle', vol:0.14, delay:0.1 }); }
  flicker(){ this.tone(900, 0.08, { type:'square', vol:0.07 }); this.tone(900, 0.08, { type:'square', vol:0.07, delay:0.12 }); }
  shot(){ this.noise(0.35, { vol:0.9, freq:5000, end:200 }); this.tone(90, 0.3, { type:'sine', vol:0.5, slide:0.4 }); }
  shield(){ this.tone(1500, 0.25, { type:'sine', vol:0.14, slide:1.6 }); this.tone(2200, 0.18, { type:'triangle', vol:0.06, delay:0.04 }); }
  wall(){ this.noise(0.12, { vol:0.3, freq:2000 }); this.tone(300, 0.1, { type:'square', vol:0.06, slide:0.5 }); }
  zap(){ for(let i=0;i<5;i++) this.tone(900+Math.random()*900,0.07,{type:'sawtooth',vol:0.07,delay:i*0.05}); this.noise(0.4,{vol:0.3,freq:4000}); }
  lock(){ this.tone(240, 0.5, { type:'square', vol:0.1, slide:0.5 }); }
  seen(){ this.tone(1400, 0.08, { type:'square', vol:0.06 }); }
  finish(){ [784,988,1175].forEach((f,i)=>this.tone(f,0.18,{type:'triangle',vol:0.15,delay:i*0.08})); }
  win(){ [523,659,784,1046].forEach((f,i)=>this.tone(f,0.25,{type:'triangle',vol:0.18,delay:i*0.12})); }
  kill(){ this.run = false; this.heart = false; }
}

// ---------- Feste Umgebung: Stadt, Licht, Turm mit Wächter-Auge ----------
function buildWorld(){
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#5a3f8a'),0.45), 0.0015);
  const city = buildCity(scene, { minDist:160 });
  city.group.position.y -= 70;
  const world = new THREE.Group(); scene.add(world);
  const anim = [];
  const tint = TINT.idle.clone(), tintTo = TINT.idle.clone();
  let snap = false;

  // Turm
  const metal = new THREE.MeshStandardMaterial({ color:'#d6dcf5', metalness:0.6, roughness:0.3 });
  const dark = new THREE.MeshStandardMaterial({ color:'#2a2f5c', metalness:0.5, roughness:0.35 });
  const tower = new THREE.Group(); world.add(tower);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(TOWER_R*0.78, TOWER_R, TOWER_H, 40), metal);
  shaft.position.y = TOWER_H/2; shaft.castShadow = shaft.receiveShadow = true; tower.add(shaft);
  const bands = [];
  for(let i=0;i<5;i++){
    const b = new THREE.Mesh(new THREE.TorusGeometry(TOWER_R*(0.98-i*0.045), 0.07, 8, 48), glowMat('#ffffff'));
    b.rotation.x = Math.PI/2; b.position.y = 1.4 + i*2.2; tower.add(b); bands.push(b);
  }
  const top = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 1.6, 0.7, 48), dark);
  top.position.y = TOWER_H + 0.0; top.castShadow = true; tower.add(top);
  const topRim = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.09, 8, 64), glowMat('#ffffff'));
  topRim.rotation.x = Math.PI/2; topRim.position.y = TOWER_H + 0.36; tower.add(topRim);
  const railG = new THREE.Group(); tower.add(railG);
  const rail = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.05, 8, 64), metal);
  rail.rotation.x = Math.PI/2; rail.position.y = TOWER_H + 1.3; railG.add(rail);
  for(let i=0;i<10;i++){ const a=i/10*Math.PI*2; const post=new THREE.Mesh(new THREE.CylinderGeometry(0.04,0.04,0.95,6), metal); post.position.set(Math.cos(a)*2.35, TOWER_H+0.85, Math.sin(a)*2.35); railG.add(post); }
  // Wächter-Auge: großer Ring hinter dem Wächter, zeigt die Ampelfarbe
  const eye = new THREE.Group(); eye.position.set(0, TOWER_H + 4.6, -1.3); tower.add(eye);
  const eyeRing = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.28, 16, 72), metal); eye.add(eyeRing);
  const eyeGlow = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.1, 8, 72), glowMat('#ffffff')); eyeGlow.position.z = 0.22; eye.add(eyeGlow);
  const iris = new THREE.Mesh(new THREE.CircleGeometry(1.9, 64), glowMat('#ffffff', { transparent:true, opacity:0.9 })); iris.position.z = 0.05; eye.add(iris);
  const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.7, 48), glowMat('#0b0f24')); pupil.position.z = 0.08; eye.add(pupil);
  const irisBack = new THREE.Mesh(new THREE.CircleGeometry(1.9, 64), glowMat('#ffffff')); irisBack.position.z = -0.05; irisBack.rotation.y = Math.PI; eye.add(irisBack);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.6, 10), metal); mast.position.set(0, TOWER_H + 1.9, -1.3); tower.add(mast);
  // Rotes Suchlicht vom Turm auf die Strecke (nur bei Rot)
  const spot = new THREE.SpotLight('#ff3040', 0, 90, 0.5, 0.6, 1.0); spot.position.set(0, TOWER_H + 3, 0.5); spot.target.position.set(0, 0, 30); world.add(spot, spot.target);
  const towerLight = new THREE.PointLight('#ffffff', 0, 30, 1.4); towerLight.position.set(0, TOWER_H + 4.6, 1.2); world.add(towerLight);

  // schwebende Drohnen als Deko
  const drones = [];
  for(let i=0;i<5;i++){
    const d = new THREE.Group();
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 12), metal); d.add(body);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.06, 6, 32), glowMat('#ffffff')); ring.rotation.x = Math.PI/2; d.add(ring);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), glowMat('#ffffff')); lens.position.z = 0.4; d.add(lens);
    world.add(d); drones.push({ d, ring, lens, a:Math.random()*6.28, r:16+Math.random()*6, h:8+Math.random()*7, s:(Math.random()<0.5?-1:1)*(0.08+Math.random()*0.06), z0:10+i*10 });
  }

  // Licht
  scene.add(new THREE.HemisphereLight('#fff1e0', '#6c5a8c', 1.2));
  const sun = new THREE.DirectionalLight('#fff0dc', 2.3);
  sun.castShadow = true; sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-22, right:22, top:22, bottom:-22, near:5, far:110 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const rimL = new THREE.DirectionalLight('#c9a8ff', 0.6); rimL.position.set(18,14,-22); scene.add(rimL);
  const focus = V(0,0,20);
  function setFocus(x, z){ focus.set(THREE.MathUtils.clamp(x,-8,8), 0, z); }

  let redA = 0;
  function update(t, dt){
    city.update(t, dt);
    const k = snap ? 1 : Math.min(1, dt*6); snap = false;
    tint.lerp(tintTo, k);
    const col = tint.clone();
    iris.material.color.copy(col).multiplyScalar(1.2); irisBack.material.color.copy(col);
    eyeGlow.material.color.copy(col).multiplyScalar(1.4);
    topRim.material.color.copy(col).multiplyScalar(1.3);
    bands.forEach((b,i)=>b.material.color.copy(col).multiplyScalar(0.8 + 0.6*Math.max(0, Math.sin(t*4 - i*0.9))));
    towerLight.color.copy(col).multiplyScalar(0.4); towerLight.intensity = 6;
    spot.intensity = redA*60;
    drones.forEach(o=>{ o.a += dt*o.s; o.d.position.set(Math.cos(o.a)*o.r*0.6, o.h + Math.sin(t*1.3+o.a)*0.6, o.z0 + Math.sin(o.a)*o.r*0.5); o.d.rotation.y = -o.a; o.ring.material.color.copy(col); o.lens.material.color.copy(col).multiplyScalar(1.5); });
    anim.forEach(f=>f(t,dt));
    sun.position.set(focus.x - 16, 34, focus.z + 14); sun.target.position.copy(focus);
  }
  function setTint(c, s){ tintTo.copy(c); if(s) snap = true; }
  function setRed(a){ redA = a; }
  /** Wächter-Ansicht: Geländer ausblenden, damit es nicht vor der Kamera hängt */
  function setGuardView(on){ railG.visible = !on; }
  return { scene, world, sun, update, setTint, setRed, setFocus, setGuardView, tint, eye, spot, anim };
}

// ---------- Strecke: Boden, Deckung, Start, Ziel (wird je Spiel neu gebaut) ----------
function buildCourse(len, seed){
  const rng = mulberry32(seed);
  const R = (a,b)=>a+rng()*(b-a);
  const group = new THREE.Group();
  const startZ = GOAL_R + len;
  const zMin = -9, zMax = startZ + 7, D = zMax - zMin, cz = (zMin+zMax)/2;
  const disp = [];
  const keep = x=>{ disp.push(x); return x; };

  // Plattform
  const plat = new THREE.Mesh(keep(new THREE.BoxGeometry(HALF_W*2+3, 2.4, D)), keep(new THREE.MeshStandardMaterial({ color:'#cfd6f2', metalness:0.55, roughness:0.35 })));
  plat.position.set(0, -1.21, cz); plat.receiveShadow = true; group.add(plat);
  const keel = new THREE.Mesh(keep(new THREE.BoxGeometry(HALF_W*1.2, 3, D*0.9)), keep(new THREE.MeshStandardMaterial({ color:'#8e97c8', metalness:0.5, roughness:0.4 })));
  keel.position.set(0, -3.5, cz); group.add(keel);
  for(const z of [zMin+8, cz, zMax-8]){
    const th = new THREE.Mesh(keep(new THREE.SphereGeometry(1.3, 20, 12)), keep(glowMat(new THREE.Color(2.4,1.2,3.0))));
    th.position.set(0, -5.3, z); group.add(th);
  }

  // Boden mit Raster, Bahnen und Scanner-Welle (Farbe = Ampel)
  const floorMat = keep(new THREE.ShaderMaterial({
    uniforms:{ uTime:{value:0}, uTint:{value:new THREE.Color(0.35,0.6,1.5)}, uScan:{value:-100}, uStart:{value:startZ}, uRed:{value:0} },
    vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; uniform float uTime, uScan, uStart, uRed; uniform vec3 uTint;
      void main(){
        vec2 p = vW.xz;
        vec2 g = abs(fract(p/2.0)-0.5);
        float grid = smoothstep(0.47,0.5,max(g.x,g.y));
        float lane = smoothstep(0.06,0.0,abs(fract((p.x+12.)/4.)-0.5)-0.44)*0.0;
        float edge = smoothstep(${(HALF_W-0.6).toFixed(1)}, ${(HALF_W+0.2).toFixed(1)}, abs(p.x));
        float startLine = smoothstep(0.35,0.0,abs(p.y-uStart));
        float checker = step(0.5, fract(floor(p.x)*0.5 + floor(p.y)*0.5)) * step(uStart, p.y) * step(p.y, uStart+2.0);
        float d = length(p);
        float goal = smoothstep(${(GOAL_R+0.25).toFixed(2)}, ${(GOAL_R-0.05).toFixed(2)}, d) * (0.18 + 0.12*sin(d*3.0 - uTime*3.0));
        float goalRim = smoothstep(0.22,0.0,abs(d-${GOAL_R.toFixed(2)}));
        float scan = smoothstep(1.6,0.0,abs(p.y-uScan))*uRed;
        vec3 base = vec3(.16,.15,.36) + vec3(.05,.04,.1)*sin(p.y*0.25);
        vec3 col = base + uTint*grid*0.16 + uTint*edge*0.9 + vec3(1.)*startLine*1.2 + vec3(.9)*checker*0.25;
        col += vec3(1.9,1.35,.35)*(goal + goalRim*1.3);
        col += vec3(2.3,.25,.3)*scan*0.6;
        gl_FragColor = vec4(col,1.);
      }`
  }));
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(HALF_W*2+3, D)), floorMat);
  floor.rotation.x = -Math.PI/2; floor.position.set(0, 0.005, cz); group.add(floor);
  const shadowCatcher = new THREE.Mesh(keep(new THREE.PlaneGeometry(HALF_W*2+3, D)), keep(new THREE.ShadowMaterial({ opacity:0.3 })));
  shadowCatcher.rotation.x = -Math.PI/2; shadowCatcher.position.set(0, 0.02, cz); shadowCatcher.receiveShadow = true; group.add(shadowCatcher);

  // Seitliche Leuchtbanden (Ampelfarbe) + Geländer
  const sideMat = keep(glowMat('#ffffff'));
  const railMat = keep(new THREE.MeshStandardMaterial({ color:'#e9eeff', metalness:0.7, roughness:0.25, transparent:true, opacity:0.9 }));
  for(const s of [-1,1]){
    const strip = new THREE.Mesh(keep(new THREE.BoxGeometry(0.18, 0.18, D)), sideMat); strip.position.set(s*(HALF_W+1.2), 0.1, cz); group.add(strip);
    const rail = new THREE.Mesh(keep(new THREE.BoxGeometry(0.12, 0.12, D)), railMat); rail.position.set(s*(HALF_W+1.35), 1.0, cz); group.add(rail);
    for(let z=zMin+1; z<zMax; z+=4){ const post = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.05,0.05,1.0,6)), railMat); post.position.set(s*(HALF_W+1.35), 0.5, z); group.add(post); }
  }

  // Startbogen
  const arch = new THREE.Mesh(keep(new THREE.TorusGeometry(HALF_W+0.6, 0.25, 12, 80, Math.PI)), keep(new THREE.MeshStandardMaterial({ color:'#e9eeff', metalness:0.7, roughness:0.25 })));
  arch.position.set(0, 0, startZ+1); arch.scale.y = 0.42; group.add(arch);
  const archGlow = new THREE.Mesh(keep(new THREE.TorusGeometry(HALF_W+0.6, 0.08, 8, 80, Math.PI)), sideMat); archGlow.position.set(0, 0, startZ+0.75); archGlow.scale.y = 0.42; group.add(archGlow);
  const startTxt = textSprite('START', '#7dfcff', 7); startTxt.position.set(0, 6.2, startZ+1); group.add(startTxt); disp.push(startTxt.material.map, startTxt.material);
  const goalTxt = textSprite('ZIEL', '#ffd23f', 5); goalTxt.position.set(0, 2.0, GOAL_R+0.5); goalTxt.material.depthTest = true; group.add(goalTxt); disp.push(goalTxt.material.map, goalTxt.material);

  // Deckung: Reihen aus Wänden, Säulen und Kisten. Achsenparallele Boxen (Kollision + Sichtlinien).
  const obstacles = [], colliders = [];
  const wallMat = keep(new THREE.MeshStandardMaterial({ color:'#cdd4f0', metalness:0.45, roughness:0.38 }));
  const panelMat = keep(new THREE.MeshStandardMaterial({ color:'#343a74', metalness:0.5, roughness:0.3 }));
  const crateMat = keep(new THREE.MeshStandardMaterial({ color:'#ff9a5a', metalness:0.3, roughness:0.45 }));
  const edgeMat = keep(glowMat('#ffffff'));
  const boxGeo = keep(new THREE.BoxGeometry(1,1,1));
  const cylGeo = keep(new THREE.CylinderGeometry(1,1,1,28));
  const edgeMats = [];
  const colorsA = [new THREE.Color(0.4,1.6,2.2), new THREE.Color(2.0,0.5,1.6), new THREE.Color(1.2,0.6,2.4)];
  function addBox(x, z, w, d, h, kind){
    const g = new THREE.Group(); g.position.set(x, 0, z); group.add(g);
    const body = new THREE.Mesh(boxGeo, kind==='crate' ? crateMat : wallMat); body.scale.set(w, h, d); body.position.y = h/2; body.castShadow = body.receiveShadow = true; g.add(body);
    const em = keep(glowMat(colorsA[(rng()*colorsA.length)|0])); edgeMats.push(em);
    const topE = new THREE.Mesh(boxGeo, em); topE.scale.set(w+0.04, 0.08, d+0.04); topE.position.y = h; g.add(topE);
    if(kind==='wall'){
      for(const s of [-1,1]){ const pan = new THREE.Mesh(boxGeo, panelMat); pan.scale.set(w*0.84, h*0.62, 0.05); pan.position.set(0, h*0.48, s*(d/2+0.02)); g.add(pan);
        const stripe = new THREE.Mesh(boxGeo, em); stripe.scale.set(w*0.84, 0.07, 0.06); stripe.position.set(0, h*0.2, s*(d/2+0.03)); g.add(stripe); }
      const footE = new THREE.Mesh(boxGeo, em); footE.scale.set(w+0.06, 0.06, d+0.06); footE.position.y = 0.04; g.add(footE);
    } else {
      for(const s of [-1,1]){ const band = new THREE.Mesh(boxGeo, em); band.scale.set(w+0.03, 0.08, d+0.03); band.position.y = h*(s<0?0.33:0.66); g.add(band); }
    }
    body.userData.wall = true; colliders.push(body);
    obstacles.push({ kind, x, z, minX:x-w/2, maxX:x+w/2, minZ:z-d/2, maxZ:z+d/2, h });
  }
  function addPillar(x, z, r, h){
    const g = new THREE.Group(); g.position.set(x, 0, z); group.add(g);
    const body = new THREE.Mesh(cylGeo, wallMat); body.scale.set(r, h, r); body.position.y = h/2; body.castShadow = body.receiveShadow = true; g.add(body);
    const em = keep(glowMat(colorsA[(rng()*colorsA.length)|0])); edgeMats.push(em);
    for(let i=0;i<3;i++){ const ring = new THREE.Mesh(keep(new THREE.TorusGeometry(r+0.02, 0.05, 6, 32)), em); ring.rotation.x = Math.PI/2; ring.position.y = 0.3 + i*(h-0.4)/2; g.add(ring); }
    const cap = new THREE.Mesh(keep(new THREE.SphereGeometry(r*0.6, 16, 8, 0, Math.PI*2, 0, Math.PI/2)), em); cap.position.y = h; g.add(cap);
    body.userData.wall = true; colliders.push(body);
    obstacles.push({ kind:'pillar', x, z, r, minX:x-r, maxX:x+r, minZ:z-r, maxZ:z+r, h });
  }
  const fits = (minX,maxX,minZ,maxZ)=>obstacles.every(o=>maxX < o.minX-2.2 || minX > o.maxX+2.2 || maxZ < o.minZ-2.2 || minZ > o.maxZ+2.2);
  let z = GOAL_R + 5.5;
  while(z < startZ - 4.5){
    const n = 2 + (rng() < 0.55 ? 1 : 0) + (rng() < 0.2 ? 1 : 0);
    for(let i=0;i<n;i++){
      for(let tries=0; tries<12; tries++){
        const kind = rng()<0.55 ? 'wall' : rng()<0.55 ? 'pillar' : 'crate';
        const zz = z + R(-1.2, 1.2);
        if(kind==='wall'){
          const w = R(3.0, 5.0), d = 0.7, h = R(2.6, 3.0), x = R(-HALF_W+w/2+0.6, HALF_W-w/2-0.6);
          if(fits(x-w/2,x+w/2,zz-d/2,zz+d/2)){ addBox(x, zz, w, d, h, 'wall'); break; }
        } else if(kind==='crate'){
          const w = R(1.7, 2.3), h = R(2.4, 2.7), x = R(-HALF_W+w/2+0.6, HALF_W-w/2-0.6);
          if(fits(x-w/2,x+w/2,zz-w/2,zz+w/2)){ addBox(x, zz, w, w, h, 'crate'); break; }
        } else {
          const r = R(0.8, 1.05), h = R(3.0, 3.6), x = R(-HALF_W+r+0.6, HALF_W-r-0.6);
          if(fits(x-r,x+r,zz-r,zz+r)){ addPillar(x, zz, r, h); break; }
        }
      }
    }
    z += R(5.5, 7.5);
  }
  // Holo-Tafeln am Rand
  const boards = [];
  for(let i=0;i<4;i++){
    const zz = GOAL_R + 6 + i*(len-6)/3, s = i%2 ? 1 : -1;
    const txt = ['NEUSTADT 2099','ROT = STOPP','SKYNEST PARTY','LAUF!'][i];
    const tex = keep(canvasTex(512, 160, (g,W,H)=>{ g.fillStyle='rgba(20,30,80,.55)'; g.fillRect(0,0,W,H); g.strokeStyle='#7dfcff'; g.lineWidth=6; g.strokeRect(6,6,W-12,H-12);
      g.font='900 58px Unbounded, Rubik, sans-serif'; g.textAlign='center'; g.textBaseline='middle'; g.fillStyle='#ffffff'; g.shadowColor='#3fd0ff'; g.shadowBlur=18; g.fillText(txt, W/2, H/2+3); }));
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(6.4, 2)), keep(new THREE.MeshBasicMaterial({ map:tex, transparent:true, side:THREE.DoubleSide, depthWrite:false })));
    m.position.set(s*(HALF_W+4.5), 4.2, zz); m.rotation.y = -s*Math.PI/2.4; group.add(m); boards.push(m);
  }

  function update(t, tint, scanZ, red){
    floorMat.uniforms.uTime.value = t; floorMat.uniforms.uTint.value.copy(tint); floorMat.uniforms.uScan.value = scanZ; floorMat.uniforms.uRed.value = red;
    sideMat.color.copy(tint).multiplyScalar(1.3);
    boards.forEach((b,i)=>{ b.position.y = 4.2 + Math.sin(t*0.9+i)*0.2; });
  }
  function dispose(){ group.parent?.remove(group); disp.forEach(x=>x.dispose?.()); }
  return { group, obstacles, colliders, startZ, zMin, zMax, update, dispose };
}

// ---------- Präzisionsgewehr für die Wächter-Figur ----------
function buildRifle(color){
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color:'#1d2146', metalness:0.7, roughness:0.3 });
  const light = new THREE.MeshStandardMaterial({ color:'#dfe6ff', metalness:0.7, roughness:0.25 });
  const glow = glowMat(new THREE.Color(color).multiplyScalar(2.2));
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.9), light); body.position.z = 0.1; g.add(body);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.22, 0.45), dark); stock.position.set(0, -0.04, -0.5); g.add(stock);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.1, 12), dark); barrel.rotation.x = Math.PI/2; barrel.position.z = 1.05; g.add(barrel);
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 12), glow); muzzle.rotation.x = Math.PI/2; muzzle.position.z = 1.6; g.add(muzzle);
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.42, 14), dark); scope.rotation.x = Math.PI/2; scope.position.set(0, 0.17, 0.15); g.add(scope);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.055, 14), glowMat(new THREE.Color(2.5,0.3,0.4))); lens.position.set(0, 0.17, 0.365); g.add(lens);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.04, 0.7), glow); stripe.position.set(0, 0.02, 0.1); g.add(stripe);
  g.traverse(o=>{ if(o.isMesh) o.castShadow = true; });
  return g;
}

const CSS = `
.rl .hidden{display:none!important}
.rl{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.rl .rl-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,820px)}
.rl .rl-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);
  background:linear-gradient(180deg,#ffe066,#ff8a3d 55%,#ff4d5e);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 14px rgba(255,77,94,.5))}
.rl .rl-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.rl .rl-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);font-size:13px;font-weight:600;transition:opacity .3s}
.rl .rl-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.rl .rl-chip.guard{border-color:#ff4d5e;background:rgba(80,14,24,.7)}
.rl .rl-chip.guard span::before{content:"🎯 "}
.rl .rl-chip.done{border-color:#ffd23f;background:rgba(80,60,10,.7)}
.rl .rl-chip.done span::after{content:" ✓";color:#ffd23f;font-weight:900}
.rl .rl-chip.out{opacity:.4;text-decoration:line-through}
.rl .rl-status{font-weight:700;font-size:15px;padding:6px 16px;border-radius:99px;background:rgba(8,12,34,.55);border:1px solid rgba(255,255,255,.14)}
.rl .rl-signal{position:absolute;top:14px;right:14px;display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 12px;border-radius:20px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);min-width:118px}
.rl .rl-lamp{width:62px;height:62px;border-radius:50%;background:var(--sc,#3d6bff);box-shadow:0 0 26px var(--sc,#3d6bff),inset 0 -6px 14px rgba(0,0,0,.35);transition:background .12s,box-shadow .12s}
.rl .rl-sig-txt{font-family:Unbounded,sans-serif;font-weight:900;font-size:14px;letter-spacing:.5px}
.rl .rl-time{font-family:Unbounded,sans-serif;font-weight:700;font-size:22px}
.rl .rl-time.low{color:#ff6b7a;animation:rlPulse .5s infinite alternate}
@keyframes rlPulse{to{transform:scale(1.12)}}
.rl .rl-banner{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;
  font-size:clamp(30px,7vw,84px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);white-space:pre-line;width:96vw}
.rl .rl-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:10px;opacity:.9}
.rl .rl-banner.pop{animation:rlPop .5s cubic-bezier(.2,1.6,.4,1)}
@keyframes rlPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.rl .rl-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.18)}
.rl .rl-tag::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:6px;vertical-align:1px}
.rl .rl-tag.you{border-color:#ffd23f}
.rl .rl-tag.seen{border-color:#ff4d5e;background:rgba(90,10,20,.85)}
.rl .rl-tag.hide{border-color:#7cff6b}
.rl .rl-flash{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 180px 50px var(--fc,#ff3040)}
.rl .rl-flash.on{animation:rlFlash .9s ease-out}
@keyframes rlFlash{0%{opacity:1}100%{opacity:0}}
.rl .rl-me{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);font-weight:800;font-size:16px;padding:8px 18px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16)}
.rl .rl-me.seen{background:rgba(120,10,24,.85);border-color:#ff4d5e}
.rl .rl-me.hide{background:rgba(20,80,40,.8);border-color:#7cff6b}
.rl .rl-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#b9c4e6;background:rgba(8,12,34,.5);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.rl.guardview .rl-title,.rl.guardview .rl-status{display:none}
.rl.guardview .rl-chip{background:rgba(8,12,34,.45)}
.rl .rl-cross{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px;pointer-events:none}
.rl .rl-cross::before,.rl .rl-cross::after{content:"";position:absolute;background:#ff4d5e;box-shadow:0 0 6px #ff4d5e}
.rl .rl-cross::before{left:16px;top:0;width:2px;height:34px}
.rl .rl-cross::after{top:16px;left:0;height:2px;width:34px}
.rl .rl-cross i{position:absolute;inset:9px;border:2px solid #ff4d5e;border-radius:50%}
.rl .rl-cross.off{opacity:.35;filter:grayscale(1)}
.rl .rl-scope{position:absolute;inset:0;background:radial-gradient(circle at 50% 50%,transparent 0,transparent min(38vh,38vw),rgba(0,0,0,.94) calc(min(38vh,38vw) + 2px));}
.rl .rl-scope::after{content:"";position:absolute;left:50%;top:50%;width:calc(min(38vh,38vw)*2);height:calc(min(38vh,38vw)*2);transform:translate(-50%,-50%);border-radius:50%;border:3px solid rgba(255,255,255,.25);
  background:linear-gradient(#ff4d5e,#ff4d5e) center/1px 100% no-repeat,linear-gradient(#ff4d5e,#ff4d5e) center/100% 1px no-repeat;opacity:.55}
.rl .rl-visor{position:absolute;inset:0;display:grid;place-items:center;background:repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0 2px,transparent 2px 4px),radial-gradient(circle at 50% 50%,#0c1030,#020309 75%);transition:opacity .15s}
.rl .rl-visor div{text-align:center;font-family:Unbounded,sans-serif;font-weight:900;font-size:clamp(22px,4vw,44px);color:#7cff6b;text-shadow:0 0 24px rgba(124,255,107,.6)}
.rl .rl-visor div small{display:block;margin-top:10px;font-family:Rubik,sans-serif;font-weight:600;font-size:clamp(13px,1.8vw,18px);color:#b9c4e6;text-shadow:none}
.rl .rl-visor.warn div{color:#ffb23f;text-shadow:0 0 24px rgba(255,178,63,.7)}
.rl .rl-visor.lock div{color:#ff4d5e;text-shadow:0 0 24px rgba(255,77,94,.7)}
.rl .rl-visor.lock{background:rgba(30,0,6,.55)}
.rl .rl-ammo{position:absolute;right:16px;bottom:16px;display:flex;flex-direction:column;align-items:flex-end;gap:6px;font-weight:700}
.rl .rl-ammo .bar{width:160px;height:8px;border-radius:9px;background:rgba(255,255,255,.15);overflow:hidden}
.rl .rl-ammo .bar b{display:block;height:100%;width:100%;background:#ff4d5e;transform-origin:left}
.rl .rl-btn{pointer-events:auto;touch-action:none;width:96px;height:96px;border-radius:50%;border:2px solid rgba(255,255,255,.35);display:grid;place-items:center;font-family:Unbounded,sans-serif;font-weight:700;font-size:13px;color:#fff;
  background:radial-gradient(circle at 50% 35%,rgba(255,90,110,.8),rgba(120,20,40,.85))}
.rl .rl-btn.zoom{background:radial-gradient(circle at 50% 35%,rgba(90,160,255,.8),rgba(20,40,120,.85));width:76px;height:76px}
.rl .rl-tbtns{position:absolute;right:18px;bottom:120px;display:flex;flex-direction:column;gap:10px;align-items:flex-end}
.rl .rl-stick{position:absolute;left:24px;bottom:24px;width:130px;height:130px;border-radius:50%;background:rgba(8,12,34,.4);border:2px solid rgba(255,255,255,.2);pointer-events:auto;touch-action:none}
.rl .rl-stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.35)}
@media (max-width:700px){ .rl .rl-top{top:70px} .rl .rl-chip{font-size:11px;padding:3px 8px} .rl .rl-help{display:none} .rl .rl-signal{transform:scale(.8);transform-origin:top right} }
@media (pointer:coarse){ .rl .rl-help{display:none} }
`;

// ---------- Das Minispiel ----------
export class RedLightGuard {
  constructor({ getVolume }={}){
    this.w = buildWorld();
    this.scene = this.w.scene;
    this.snd = new Sound(getVolume);
    this.players = []; this.decoys = []; this.fx = [];
    this.keys = new Set();
    this.touch = { x:0, z:0, active:false };
    this.camPos = V(0, 30, 60); this.camLook = V(0, 0, 20);
    this._v = V(0,0,0); this._w = V(0,0,0); this._u = V(0,0,0);
    this.ray = new THREE.Raycaster();
    this.camYaw = Math.PI; this.camPitch = 0.4;
    this.aim = { yaw:0, pitch:-0.6, zoom:false, mx:0, my:0, free:true };
    this.active = false;
    this.course = null;

    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea')) return;
      if(this.phase==='end' && e.target.closest?.('button')) return;
      const k = e.code;
      if(e.type==='keydown'){
        if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(k) && this.active) e.preventDefault();
        if(!e.repeat && this.active){
          if((k==='ShiftLeft'||k==='ShiftRight') && this._guardHuman()) this._setZoom(true);
          if(k==='Space' && this._guardHuman()) this._humanShoot();
          if((k==='Space' || k==='KeyE') && !this._guardHuman()) this._extra(0);
          if((k==='Enter' || k==='NumpadEnter' || k==='ShiftRight') && !this._guardHuman()) this._extra(this.players.some(q=>q.m.human===1) ? 1 : 0);
        }
        this.keys.add(k);
      } else {
        this.keys.delete(k);
        if((k==='ShiftLeft'||k==='ShiftRight') && this._guardHuman()) this._setZoom(false);
      }
    };
    // Mausrad (Handy: zwei Finger): von der Ego-Perspektive bis 22 m hinter der Figur
    this.zoom = createZoom({ key:'rotlicht', start:6.4, max:22, aktiv:()=>this.active && this._thirdActive() && !this._guardHuman() });
    this._onMouse = e=>{
      if(!this.active || e.target.closest?.('button,select,input,.mgc,.rl-stick,.rl-btn,#setup,#back')) return;
      const g = this._guardHuman();
      if(e.type==='contextmenu'){ e.preventDefault(); return; }
      if(e.type==='wheel'){ if(g){ this._setZoom(e.deltaY<0); } return; }
      if(e.type==='mousemove'){
        if(g){
          this.aim.mx = e.clientX; this.aim.my = e.clientY; this.mouse = { x:e.clientX, y:e.clientY, in:true };
          if(this.aim.zoom){
            const s = 0.0016;
            this.aim.yaw -= THREE.MathUtils.clamp(e.movementX,-80,80)*s; this.aim.pitch -= THREE.MathUtils.clamp(e.movementY,-80,80)*s;
            this._clampAim();
          }
        } else {
          // Umschauen einfach durch Bewegen der Maus (mit oder ohne gefangenen Mauszeiger).
          // Ohne gefangenen Zeiger dreht die Kamera am Bildrand von selbst weiter (siehe _thirdCamera).
          this.mouse = { x:e.clientX, y:e.clientY, in:true };
          if(this._ichSpuk && !(e.buttons&2)) return;   // als Statist ist der Zeiger frei zum Anklicken
          const mx = THREE.MathUtils.clamp(e.movementX, -120, 120), my = THREE.MathUtils.clamp(e.movementY, -120, 120);
          this.camYaw -= mx*0.0028; this.camPitch = THREE.MathUtils.clamp(this.camPitch + my*0.0022, PITCH_MIN, PITCH_MAX);
        }
        return;
      }
      if(e.type==='mouseup'){ if(g && e.button===2) this._setZoom(false); return; }
      if(g){
        this.aim.mx = e.clientX; this.aim.my = e.clientY;
        if(e.button===2){ this._setZoom(true); return; }
        if(e.button===0) this._humanShoot();
        return;
      }
      if(e.button!==0) return;
      if(this._ichSpuk){ this._spukKlick(e.clientX, e.clientY); return; }
      if(this._thirdActive() && !document.pointerLockElement){ try{ const el = document.body; const r = el.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ el.requestPointerLock(); }catch(e2){} }); }catch(err){} }
    };
  }

  // ---------- Hilfen ----------
  /** Sitzt der Wächter an diesem Gerät? (Online gilt es bei der Eingabe eines Spielers für dessen Gerät.) */
  _guardHuman(){ const g = this.guard, m = lage.modus; return !!g && (m && m!=='takt' ? g.m===m : hier(g)); }
  _runners(){ return this.players.filter(p=>p.role==='runner'); }
  _inPlay(){ return this.players.filter(p=>p.role==='runner' && p.alive && !p.done); }
  _thirdActive(){
    if(this._guardHuman()) return false;
    const humans = this.players.filter(q=>q.m.human!=null && q.role==='runner');
    return humans.length===1 && humans[0].m.human===0;
  }
  /** Wem die Kamera folgt: dem eigenen Läufer, als Geist dem Statisten, sonst einem, der noch läuft */
  _ziel(){
    const me = this.players.find(q=>q.m.human===0); if(me.alive || me.outT<1.2) return me;
    if(this._ichSpuk) return this._ichSpuk;
    if(!this._folge || !this._folge.alive || this._folge.done){ const l = this._inPlay(); if(l.length) this._folge = l[(Math.random()*l.length)|0]; }
    return this._folge || me;
  }
  _camFwd(){ return { x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) }; }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', guard='random', seed, onFinish, onAgain, onExit }){
    this.stop();
    this.onFinish = onFinish; this.onAgain = onAgain; this.onExit = onExit;
    this.level = BOT_LEVEL[difficulty] || BOT_LEVEL.normal; this.diff = difficulty;
    this.active = true; this.t = 0; this.phase = 'intro'; this.phaseT = 0; this._resultShown = false; this.elapsed = 0;
    this.redCount = 0; this.flickerT = 0; this.scanZ = -100;
    this.seed = seed ?? ((Math.random()*1e9)|0);
    document.activeElement?.blur?.();
    const order = players.slice(0, 8);
    const humans = order.filter(m=>m.human!=null);
    // Wächter bestimmen. Mit zwei Menschen am Gerät laufen beide, der Wächter ist ein Bot.
    let gi;
    const bots = order.map((m,i)=>i).filter(i=>order[i].human==null);
    if(!lage.runde && humans.length>=2 || guard==='bot') gi = bots.length ? bots[(Math.random()*bots.length)|0] : (Math.random()*order.length)|0;
    else if(guard==='me') gi = order.findIndex(m=>m.human===0);
    else gi = (Math.random()*order.length)|0;
    if(gi<0) gi = 0;
    const nRun = order.length - 1;
    this.len = courseLen(nRun);
    this.timeLeft = this.timeTotal = timeLimit(this.len);
    this.course = buildCourse(this.len, this.seed);
    this.w.world.add(this.course.group);
    this._buildHud();
    const startZ = this.course.startZ;
    this.nx = nxRoot(); this.leiste = geisterLeiste(this.nx); zeitlupeAus(); this.rauch = []; this._spukKnopf = false;
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>({ x:p.body.position.x, y:p.body.position.y+2.8, z:p.body.position.z }),
      sichtbar:p=>p.alive && !(this._guardHuman() && p.role==='runner'), still:p=>p.role==='runner' && !p.done });   // der Wächter-Mensch sieht nicht, wer gerade winkt

    // Läufer-Startplätze in der Startzone, dazwischen Statisten
    const slots = [];
    const nStart = nRun + Math.max(3, Math.round(nRun*0.8));
    for(let i=0;i<nStart;i++){ slots.push(V(-HALF_W+1.6 + (i+0.5)/nStart*(HALF_W*2-3.2) + rnd(-0.3,0.3), 0, startZ + 0.8 + rnd(0, 2.4))); }
    for(let i=slots.length-1;i>0;i--){ const j=(Math.random()*(i+1))|0; [slots[i],slots[j]]=[slots[j],slots[i]]; }

    this.players = order.map((m,i)=>{
      const isGuard = i===gi;
      const c = createCharacter(m.color);
      const body = new THREE.Group(); body.scale.setScalar(CHAR_SCALE); body.add(c.root);
      c.setSkin(m.skin);
      this.scene.add(body);
      const tag = document.createElement('div'); tag.className = 'rl-tag' + (hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'rl-chip' + (isGuard ? ' guard' : ''); chip.style.setProperty('--c', m.color);
      const dot = document.createElement('i'); const nm = document.createElement('span'); nm.textContent = m.name; chip.append(dot, nm); this.hud.chips.append(chip);
      const p = { m, c, body, tag, chip, bot:m.human==null, role:isGuard ? 'guard' : 'runner',
        alive:true, done:false, finishT:null, pos:V(0,0,0), last:V(0,0,0), vel:V(0,0,0), speed:0, face:Math.PI, moving:false, runSpeed:1,
        marked:false, hidden:false, outT:0, y:0, stunT:0,
        st:{ marks:0, hidden:0, hits:0, miss:0, shots:0, knapp:0, spuk:0 }, rauch:neu('R2') ? 1 : 0, spuk:null, spukCd:0,
        ai:{ wp:null, final:null, think:0, react:0, late:0, goDelay:0, sneak:false, fakeT:0 } };
      if(isGuard){
        body.position.set(0, TOWER_H + 0.35, 0.3);
        p.rifle = buildRifle(m.color); p.rifle.position.set(0.22, 1.12, 0.25); body.add(p.rifle);
        p.yaw = Math.PI; p.pitch = 0;
        tag.classList.add('hidden');
      } else {
        const s = slots.pop(); p.pos.copy(s); p.last.copy(s); body.position.copy(s); body.rotation.y = Math.PI;
        // Läuferring (nur in der Läufer-Ansicht sichtbar)
        p.ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.66, 36), new THREE.MeshBasicMaterial({ color:new THREE.Color(m.color).multiplyScalar(2.2), transparent:true, opacity:0.85, depthWrite:false }));
        p.ring.rotation.x = -Math.PI/2; this.scene.add(p.ring);
        p.hit = new THREE.Mesh(this._hitGeo(), this._hitMat()); p.hit.userData.runner = p; this.scene.add(p.hit);
      }
      return p;
    });
    this.guard = this.players.find(p=>p.role==='guard');
    this.guard.gs = { reload:0, locked:false, ai:{ target:null, aimT:0, need:0, look:V(0,1,20), wander:0 } };
    this._chipsForRole();

    // Statisten: stehen überall herum und bewegen sich nie
    const nDecoy = Math.min(36, 12 + nRun*3);
    const skins = SKINS.map(s=>s.id);
    const spots = [...slots];
    const free = (x,z)=>{
      for(const o of this.course.obstacles) if(x>o.minX-1.0 && x<o.maxX+1.0 && z>o.minZ-1.0 && z<o.maxZ+1.0) return false;
      for(const d of spots) if(Math.hypot(d.x-x, d.z-z)<1.7) return false;
      for(const p of this.players) if(p.role==='runner' && Math.hypot(p.pos.x-x, p.pos.z-z)<1.7) return false;
      return true;
    };
    // gleichmäßig über die ganze Strecke verteilt (in Streifen), auch kurz vor dem Ziel
    const z0 = GOAL_R + 1.6, z1 = startZ - 1, band = (z1 - z0)/nDecoy;
    const dOrder = gemischt([...Array(nDecoy).keys()]);
    for(const i of dOrder){
      for(let tries=0; tries<40; tries++){
        const spread = tries < 25 ? 1 : 2.5;
        const x = rnd(-HALF_W+1, HALF_W-1), z = z0 + (i + 0.5)*band + rnd(-0.5, 0.5)*band*spread;
        if(z < z0 || z > z1) continue;
        if(Math.hypot(x, z) < GOAL_R + 1.2) continue;
        if(free(x,z)){ spots.push(V(x,0,z)); break; }
      }
    }
    this.decoys = spots.map(s=>{
      const c = createCharacter('#9aa6d8');
      const body = new THREE.Group(); body.scale.setScalar(CHAR_SCALE); body.add(c.root);
      c.setSkin(skins[(Math.random()*skins.length)|0]);
      body.position.copy(s);
      const face = Math.PI + rnd(-0.6, 0.6);
      body.rotation.y = face; this.scene.add(body);
      const hit = new THREE.Mesh(this._hitGeo(), this._hitMat()); hit.position.set(s.x, 1.05, s.z); hit.userData.decoy = true; this.scene.add(hit);
      return { c, body, hit, pos:s.clone(), t:Math.random()*3, face };
    });

    [...this.players, ...this.decoys].forEach((p,i)=>setTimeout(()=>{ if(!this.active) return; p.c.show(); }, 150 + Math.min(i,30)*45));
    if(this.guard) setTimeout(()=>{ if(this.active) this._beam(V(0, TOWER_H, 0.3), this.guard.m.color); }, 300);

    // Intro mit Countdown (gemeinsames Modul)
    this._abort = new AbortController();
    const hum = this.players.filter(p=>p.m.human!=null).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human }));
    const youGuard = this._guardHuman();
    const gname = this.guard.m.name;
    showIntro({
      title:'Red Light, Green Light', tagline: youGuard ? `Du bist der Wächter auf dem Turm! · ${this.timeTotal} s` : `Wächter: ${gname} · Zeit: ${this.timeTotal} s`, accent:'#ff4d5e',
      rules: youGuard ? [
        { title:'🟢 Grün', text:'Dein Visier ist zu. Die Läufer rennen – du siehst nichts.' },
        { title:'🔴 Rot', text:'Du darfst jeden Läufer abschießen, auch wenn er steht. Achte darauf, wer sich bewegt oder plötzlich woanders steht.' },
        { title:'🤖 Statisten', text:'Viele Bots stehen nur herum. Triffst du einen Statisten: Visier gesperrt bis Grün!' },
      ] : [
        { title:'🟢 Grün', text:'Lauf! Der Wächter schaut weg.' },
        { title:'🔴 Rot', text:'Sofort stehen bleiben und zwischen den Statisten untertauchen. Der Wächter kann jeden treffen, den er erkennt – Bewegung verrät dich.' },
        { title:'🧱 Deckung', text:'Hinter Wänden sieht dich der Wächter nicht – dort darfst du dich auch bei Rot bewegen.' + (neu('R2') ? ' Einmal pro Spiel hilft deine Rauchbombe.' : '') },
        { title:'🏁 Ziel', text:`Rein in den goldenen Kreis unter dem Turm, bevor die Zeit abläuft.` },
      ],
      controls: youGuard ? [['Maus','Zielen'],['Linksklick','Schießen'],['Rechtsklick / Shift','Zoom']] : [['WASD','Laufen'],...(neu('R2') ? [['Leertaste','Rauchbombe (1×)']] : []),['Mausrad','Zoom bis Ego'],['Pfeile + Enter','Spieler 2']],
      touchControls: youGuard ? [['Tippen','Schießen'],['ZOOM','Zielfernrohr']] : [['Stick','Laufen']],
      humans:hum, botCount:this.players.length - hum.length,
      signal:this._abort.signal,
    }).then(()=>{ if(this.active && this.phase==='intro') this._go('green'); });

    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey);
    for(const ev of ['mousedown','mousemove','mouseup','contextmenu']) addEventListener(ev, this._onMouse);
    addEventListener('wheel', this._onMouse, { passive:true });
    this._mouseOut = ()=>{ if(this.mouse) this.mouse.in = false; };
    document.documentElement.addEventListener('mouseleave', this._mouseOut); addEventListener('blur', this._mouseOut);
    this.zoom.an();
    this.camYaw = Math.PI; this.camPitch = 0.42; this._cy = this._cp = this._cf = undefined; this._head = null; this._laserAt = null;
    this._overview();
    this.aim.yaw = this.aim.oy; this.aim.pitch = this.aim.op; this.aim.zoom = false; this.aim.py = this.aim.pp = 0;
    this.aim.mx = innerWidth/2; this.aim.my = innerHeight/2;
    this.hud.root.classList.toggle('guardview', youGuard);
    this.w.setGuardView(youGuard);
    this._status(youGuard ? 'Gleich geht’s los …' : `${nRun} Läufer · ${this.decoys.length} Statisten`);
    this._signal('idle');
  }

  _hitGeo(){ return this._hg || (this._hg = new THREE.CylinderGeometry(0.42, 0.42, 2.1, 10)); }
  _hitMat(){ return this._hm || (this._hm = new THREE.MeshBasicMaterial({ visible:false })); }

  stop(){
    this.snd.kill();
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null; zeitlupeAus(); this.rauch?.forEach(r=>this._rauchWeg(r)); this.rauch = [];
    if(this.spukRing) this.spukRing.visible = false;
    if(!this.active && !this.players.length && !this.course) return;
    this.active = false;
    this.zoom.aus(); this._folge = null;
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey);
    for(const ev of ['mousedown','mousemove','mouseup','contextmenu']) removeEventListener(ev, this._onMouse);
    removeEventListener('wheel', this._onMouse);
    if(this._mouseOut){ document.documentElement.removeEventListener('mouseleave', this._mouseOut); removeEventListener('blur', this._mouseOut); }
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this._abort?.abort(); this.pod?.close(); this.pod = null;
    for(const p of this.players){ p.body.parent?.remove(p.body); p.ring?.parent?.remove(p.ring); p.ring?.geometry.dispose(); p.ring?.material.dispose(); p.hit?.parent?.remove(p.hit); }
    for(const d of this.decoys){ d.body.parent?.remove(d.body); d.hit.parent?.remove(d.hit); }
    this.players = []; this.decoys = []; this.guard = null;
    this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.dispose?.(); }); this.fx = [];
    this.laser?.parent?.remove(this.laser);
    this.course?.dispose(); this.course = null;
    this.hud?.root.remove(); this.hud = null;
    this._touchCleanup?.(); this._touchCleanup = null;
    document.body.style.cursor = '';
    clearTimeout(this._bannerT);
    this.keys.clear();
    this.w.setRed(0); this.w.setTint(TINT.idle, true); this.w.setGuardView(false);
  }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('rl-css')){ const st = document.createElement('style'); st.id = 'rl-css'; st.textContent = CSS; document.head.append(st); }
    const root = document.createElement('div'); root.className = 'rl';
    root.innerHTML = `<div class="rl-tags"></div>
      <div class="rl-visor hidden"><div></div></div>
      <div class="rl-scope hidden"></div>
      <div class="rl-cross hidden"><i></i></div>
      <div class="rl-top"><div class="rl-title">Red Light, Green Light</div><div class="rl-chips"></div><div class="rl-status"></div></div>
      <div class="rl-signal"><div class="rl-lamp"></div><div class="rl-sig-txt">BEREIT</div><div class="rl-time">0</div></div>
      <div class="rl-flash"></div>
      <div class="rl-banner hidden"></div>
      <div class="rl-me hidden"></div>
      <div class="rl-ammo hidden"><span class="info"></span><div class="bar"><b></b></div></div>
      <div class="rl-help"></div>`;
    document.body.append(root);
    const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.rl-tags'), chips:q('.rl-chips'), status:q('.rl-status'), banner:q('.rl-banner'), flash:q('.rl-flash'),
      lamp:q('.rl-lamp'), sig:q('.rl-sig-txt'), time:q('.rl-time'), visor:q('.rl-visor'), visorTxt:q('.rl-visor div'), scope:q('.rl-scope'), cross:q('.rl-cross'),
      me:q('.rl-me'), ammo:q('.rl-ammo'), ammoInfo:q('.rl-ammo .info'), reload:q('.rl-ammo .bar b'), help:q('.rl-help') };
  }
  _chipsForRole(){
    const g = this._guardHuman();
    const h = this.hud;
    h.help.innerHTML = g ? 'Zielen: Maus · Umschauen: Maus an den Bildrand · Schießen: Linksklick oder Leertaste · Zoom: Rechtsklick halten, Shift oder Mausrad'
      : `Laufen: WASD · Umschauen: Maus bewegen${neu('R2') ? ' · Rauchbombe: Leertaste' : ''} · Mausrad: Zoom<br>2. Spieler: Pfeiltasten${neu('R2') ? ' · Rauchbombe: Enter' : ''}`;
    h.ammo.classList.toggle('hidden', !g);
    h.cross.classList.toggle('hidden', !g);
    const touch = matchMedia('(pointer:coarse)').matches;
    if(touch){
      if(g){
        const box = document.createElement('div'); box.className = 'rl-tbtns';
        const zoom = document.createElement('div'); zoom.className = 'rl-btn zoom'; zoom.textContent = 'ZOOM';
        const fire = document.createElement('div'); fire.className = 'rl-btn'; fire.textContent = 'SCHUSS';
        zoom.addEventListener('pointerdown', e=>{ e.preventDefault(); this._setZoom(!this.aim.zoom, true); });
        fire.addEventListener('pointerdown', e=>{ e.preventDefault(); if(!this.aim.zoom){ this.aim.mx = innerWidth/2; this.aim.my = innerHeight/2; } this._humanShoot(); });
        box.append(zoom, fire); h.root.append(box);
        // Ziehen dreht das Zielfernrohr, Tippen schießt (ohne Zoom: dorthin, wo getippt wurde)
        let sx=0, sy=0, lx=0, ly=0, id=null, moved=false;
        this._touchAim = e=>{
          if(e.target.closest?.('.rl-btn,.mgc,button')) return;
          if(e.type==='pointerdown'){ id = e.pointerId; sx = lx = e.clientX; sy = ly = e.clientY; moved = false; this.aim.mx = e.clientX; this.aim.my = e.clientY; }
          else if(e.type==='pointermove' && e.pointerId===id){
            if(Math.hypot(e.clientX-sx, e.clientY-sy) > 12) moved = true;
            if(this.aim.zoom){ this.aim.yaw -= (e.clientX-lx)*0.0022; this.aim.pitch -= (e.clientY-ly)*0.0022; this._clampAim(); }
            else { this.aim.mx = e.clientX; this.aim.my = e.clientY; }
            lx = e.clientX; ly = e.clientY;
          } else if(e.type==='pointerup' && e.pointerId===id){ id = null; if(!moved && !this.aim.zoom) this._humanShoot(); }
        };
        for(const ev of ['pointerdown','pointermove','pointerup']) addEventListener(ev, this._touchAim);
        this._touchCleanup = ()=>{ for(const ev of ['pointerdown','pointermove','pointerup']) removeEventListener(ev, this._touchAim); };
      } else {
        const stick = document.createElement('div'); stick.className = 'rl-stick'; const knob = document.createElement('b'); stick.append(knob);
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
        h.root.append(stick);
        if(neu('R2')){ const box = document.createElement('div'); box.className = 'rl-tbtns'; const b = document.createElement('div'); b.className = 'rl-btn'; b.textContent = 'RAUCH'; b.addEventListener('pointerdown', e=>{ e.preventDefault(); this._extra(0); }); box.append(b); h.root.append(box); }
      }
    }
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
  _signal(kind){
    if(!this.hud) return;
    const map = { idle:['#3d6bff','BEREIT'], green:['#3dff7a','GRÜN – LAUF!'], warn:['#ffb23f','ACHTUNG'], red:['#ff3040','ROT – STOPP!'], flick:['#ffe34d','ACHTUNG?'], end:['#ffd23f','ENDE'] };
    const [c, t] = map[kind]; this.hud.lamp.style.setProperty('--sc', c); this.hud.sig.textContent = t;
  }

  // ---------- Ampel ----------
  _go(phase){
    this.phase = phase; this.phaseT = 0;
    const B = this.w, g = this.guard;
    if(phase==='green'){
      const prog = 1 - this.timeLeft/this.timeTotal;
      this.phaseDur = this.redCount===0 ? rnd(2.4, 3.2) : rnd(1.3, 2.9)*(1 - prog*0.2);   // kurze Blindphase (Jan, 22.12.)
      B.setTint(TINT.green, true); B.setRed(0); this._signal('green');
      this.snd.stopHeart(); this.snd.green(); this.snd.startRun(this.redCount);
      if(g){ g.gs.locked = false; }
      for(const p of this._runners()){ p.marked = false; p.ai.goDelay = rnd(0.05, 0.35); p.ai.late = 0; p.ai.sneak = false; }
      if(this.redCount===0) this._banner('🟢 LAUF!', this._guardHuman() ? 'Dein Visier ist zu …' : null, 900);
      announce('Grün!');
    } else if(phase==='warn'){
      this.phaseDur = WARN;
      B.setTint(TINT.warn, true); this._signal('warn'); this.snd.stopRun(); this.snd.warn();
      const L = this.level;
      for(const p of this._runners()){ p.ai.react = rnd(L.react[0], L.react[1]); p.ai.late = Math.random() < L.late + (this.timeLeft<10 ? 0.15 : 0) ? rnd(0.3, 0.8) : 0; }
    } else if(phase==='red'){
      this.redCount++;
      const prog = 1 - this.timeLeft/this.timeTotal;
      this.phaseDur = rnd(2.7, 4.4) - prog*0.4;
      B.setTint(TINT.red, true); B.setRed(1); this._signal('red'); this.snd.red(); this.snd.startHeart();
      this._flash('#ff3040');
      if(!this._guardHuman()) this._banner('🔴 STOPP!', null, 700);
      // Täuschung: ab der 2. Rotphase blinkt das Auge manchmal kurz gelb, bleibt aber rot
      this.flickAt = this.redCount>=2 && Math.random()<0.4 ? rnd(1.0, Math.max(1.2, this.phaseDur-0.8)) : -1;
      for(const p of this._runners()){
        p.marked = false; p.ai.sneak = !p.bot ? false : Math.random() < this.level.cover;
        // Bot-Wächter erkennt manchmal, wer seit der letzten Rotphase weit gelaufen ist – auch wenn er jetzt steht
        const lp = p.lastRed; p.spotted = !!lp && Math.hypot(p.pos.x-lp.x, p.pos.z-lp.z) > 6 && Math.random() < this.level.hit*0.12;
        p.lastRed = { x:p.pos.x, z:p.pos.z };
      }
      if(g){ g.gs.ai.target = null; g.gs.ai.aimT = 0; }
      announce('Rot!');
    }
  }

  // ---------- Ablauf ----------
  update(dt, camera){
    if(!this.active) return;
    dt = spielZeit(dt);
    this.t += dt; this.phaseT += dt;
    this._cam = camera;
    this.snd.update();
    const P = this.phase;
    if(P==='green' || P==='warn' || P==='red'){
      this.elapsed += dt; this.timeLeft = Math.max(0, this.timeLeft - dt);
      if(P==='green' && this.phaseT>=this.phaseDur) this._go('warn');
      else if(P==='warn' && this.phaseT>=this.phaseDur) this._go('red');
      else if(P==='red'){
        if(this.flickAt>0 && this.phaseT>=this.flickAt){ this.flickAt = -1; this.flickerT = 0.32; this.snd.flicker(); this._botsFlicker(); }
        if(this.phaseT>=this.phaseDur) this._go('green');
      }
      if(this.timeLeft<=0 || !this._inPlay().length) this._end(this.timeLeft<=0);
    } else if(P==='end'){
      if(this.phaseT>3.0 && !this._resultShown) this._showResult();
    }
    // Täuschungs-Blinken
    if(this.flickerT>0){ this.flickerT -= dt; this.w.setTint(this.flickerT>0 ? TINT.warn : TINT.red, true); this._signal(this.flickerT>0 ? 'flick' : 'red'); }
    this.scanZ = this.phase==='red' ? GOAL_R + ((this.phaseT*22) % (this.len+8)) : -100;

    this.w.update(this.t, dt);
    this.course?.update(this.t, this.w.tint, this.scanZ, this.phase==='red' ? 1 : 0);
    this._step(dt);
    this._guardStep(dt);
    this._rauchUndSpuk(dt);
    this._updateVisuals(dt);
    this._leisteZeichnen();
    this.emotes?.update(dt);
    for(let i=this.fx.length-1;i>=0;i--){ const f=this.fx[i]; f.t+=dt; if(f.update(f, dt)===false || f.t>f.life){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
    this._hud(dt);
    if(this.pod) this.pod.update(dt);
    if(!this.pod || !isPodiumActive()) this._updateCamera(dt, camera);
  }

  // ---------- Läufer ----------
  _humanInput(p){
    const k = this.keys, set = p.m.human;
    let x=0, z=0;
    const two = this.players.filter(o=>o.m.human!=null && o.role==='runner').length>1;
    if(set===0){
      if(k.has('KeyA')) x-=1; if(k.has('KeyD')) x+=1; if(k.has('KeyW')) z-=1; if(k.has('KeyS')) z+=1;
      if(!two){ if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z-=1; if(k.has('ArrowDown')) z+=1; }
      if(this.touch.active){ x = this.touch.x; z = this.touch.z; }
      if(this._thirdActive()){
        const f = this._camFwd(), rx = -f.z, rz = f.x;
        const fx = -z*f.x + x*rx, fz = -z*f.z + x*rz; x = fx; z = fz;
      }
    } else {
      if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z-=1; if(k.has('ArrowDown')) z+=1;
    }
    const l = Math.hypot(x,z); if(l>1){ x/=l; z/=l; }
    return { x, z };
  }

  /** Steht ein Punkt in der Sichtlinie des Wächters? (frei = sichtbar) */
  _seesPoint(x, y, z){
    const d = this._u.set(x - EYE.x, y - EYE.y, z - EYE.z); const l = d.length(); d.multiplyScalar(1/l);
    this.ray.set(EYE, d); this.ray.far = l - 0.35; this.ray.near = 0;
    return this.ray.intersectObjects(this.course.colliders, false).length===0;
  }
  _visible(p, at=p.pos){
    if(this._imRauch(at)) return false;
    for(const h of [0.55, 1.25, 1.95]) if(this._seesPoint(at.x, h, at.z)) return true;
    return false;
  }

  // ---------- Rauchbombe (R2) und Spuk-Statist (R1) ----------
  /** Liegt zwischen Wächter und Punkt eine Rauchwolke? */
  _imRauch(at){
    for(const r of this.rauch || []){
      if(r.t<0.25 || r.t>RAUCH_T-0.4) continue;
      // Sichtlinie auf Hüfthöhe gegen die Rauchkugel
      const ax = EYE.x, ay = EYE.y, az = EYE.z, dx = at.x-ax, dy = 1.2-ay, dz = at.z-az, l2 = dx*dx+dy*dy+dz*dz;
      const u = THREE.MathUtils.clamp(((r.x-ax)*dx + (1.2-ay)*dy + (r.z-az)*dz)/l2, 0, 1);
      if(Math.hypot(ax+dx*u-r.x, ay+dy*u-1.2, az+dz*u-r.z) < RAUCH_R*0.92) return true;
    }
    return false;
  }
  /** Leertaste: lebender Läufer wirft Rauch, ausgeschiedener lässt seinen Statisten zappeln */
  _extra(set){
    if(!['green','warn','red'].includes(this.phase)) return;
    const p = this.players.find(q=>q.m.human===set && q.role==='runner'); if(!p || p.done) return;
    if(p.alive) this._rauchen(p); else this._zappeln(p);
  }
  _rauchen(p){
    if(!p.rauch || !p.alive || p.done) return; p.rauch = 0;
    if(!this._rauchTex) this._rauchTex = canvasTex(128,128,(g)=>{ const a = g.createRadialGradient(64,64,4,64,64,62); a.addColorStop(0,'rgba(255,255,255,.95)'); a.addColorStop(0.5,'rgba(255,255,255,.55)'); a.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle = a; g.fillRect(0,0,128,128); });
    const grp = new THREE.Group(); grp.position.set(p.pos.x, 0, p.pos.z); this.scene.add(grp);
    const tint = new THREE.Color('#eef1ff').lerp(new THREE.Color(p.m.color), 0.18), w = [];
    for(let i=0;i<26;i++){
      const m = new THREE.SpriteMaterial({ map:this._rauchTex, color:tint.clone().multiplyScalar(0.72+Math.random()*0.28), transparent:true, opacity:0, depthWrite:false, rotation:Math.random()*6 });
      const s = new THREE.Sprite(m), a = Math.random()*Math.PI*2, r = Math.sqrt(Math.random())*RAUCH_R*0.8; s.renderOrder = 8; grp.add(s);
      w.push({ s, m, x:Math.cos(a)*r, z:Math.sin(a)*r, y:0.4+Math.random()*2.3, g:2.4+Math.random()*1.8, d:Math.random()*0.3, v:(Math.random()-0.5)*0.6 });
    }
    this.rauch.push({ x:p.pos.x, z:p.pos.z, t:0, grp, w });
    this.snd.noise(0.9, { vol:0.35, freq:1800, type:'bandpass', end:300 }); this.snd.tone(200, 0.25, { type:'sine', vol:0.2, slide:0.5 });
    if(hier(p)) this._banner('💨 Rauchbombe!', 'Kurz sieht er dich nicht', 1000);
    this.emotes?.bot(p, 3, 0.5, 0.2);
  }
  _rauchWeg(r){ r.grp.parent?.remove(r.grp); r.w.forEach(x=>x.m.dispose()); }
  _spukFrei(d, p){ return !d.down && !this.players.some(q=>q!==p && q.spuk===d); }
  /** Statist unter dem Mauszeiger (oder Finger). Etwas großzügig, damit man auch weit entfernte trifft. */
  _spukUnter(x, y){
    const p = this.players.find(q=>q.m.human===0 && q.role==='runner' && !q.alive); if(!p?.spuk || !this._cam) return null;
    const w = innerWidth, h = innerHeight; let best = null, bs = Infinity;
    for(const d of this.decoys){
      if(d===p.spuk || !this._spukFrei(d, p)) continue;
      const a = this._v.set(d.pos.x, 0, d.pos.z).project(this._cam); if(a.z>1) continue; const ax = (a.x+1)/2*w, ay = (1-a.y)/2*h, az = a.z;
      const b = this._v.set(d.pos.x, 2.1, d.pos.z).project(this._cam), by = (1-b.y)/2*h, gr = Math.abs(ay-by);
      const dx = Math.max(0, Math.abs(x-ax) - gr*0.28), dy = y<by ? by-y : y>ay ? y-ay : 0, off = Math.hypot(dx, dy);
      if(off > (istTouch() ? 34 : 18)) continue;
      const s = off*10 + az; if(s<bs){ bs = s; best = d; }   // am nächsten am Zeiger, sonst der vorderste
    }
    return best;
  }
  _spukKlick(x, y){
    const p = this.players.find(q=>q.m.human===0 && q.role==='runner' && !q.alive), d = this._spukUnter(x, y); if(!p || !d) return;
    this._spukWahl(this.decoys.indexOf(d));
  }
  /** Geist wechselt in Statist Nummer i */
  _spukWahl(i, p=this.players.find(q=>q.m.human===0)){
    const d = this.decoys[i]; if(!d || !p?.spuk || p.alive || !this._spukFrei(d, p)) return;
    p.spuk = d; if(!hier(p)) return; this._ichSpuk = d; this.snd.tone(880, 0.12, { type:'sine', vol:0.1, slide:1.4 });
  }
  _zappeln(p){
    if(!neu('R1') || !p.spuk || p.spuk.down || p.spukCd>0) return;
    p.spukCd = SPUK_CD; const d = p.spuk; d.zappel = SPUK_T; d.zapVon = p; d.zapRest = 2.5; d.reiz = Math.random() < (SPUK_REIZ[this.diff] ?? 0.5);
    d.c.wave(); this.snd.tone(640, 0.14, { type:'triangle', vol:0.1, slide:1.5 });
  }
  _rauchUndSpuk(dt){
    for(let i=this.rauch.length-1;i>=0;i--){
      const r = this.rauch[i]; r.t += dt; const ab = THREE.MathUtils.clamp((RAUCH_T-r.t)/0.9, 0, 1);
      for(const x of r.w){ const u = THREE.MathUtils.clamp((r.t-x.d)/0.45, 0, 1), e = 1-(1-u)*(1-u); x.s.position.set(x.x*e, x.y*e+r.t*0.12, x.z*e); x.s.scale.setScalar(x.g*(0.3+0.7*e)*(1+r.t*0.06)); x.m.opacity = (this._guardHuman() ? 0.66 : 0.3)*e*ab; x.m.rotation += x.v*dt; }
      if(r.t>=RAUCH_T){ this._rauchWeg(r); this.rauch.splice(i,1); }
    }
    const spiel = ['green','warn','red'].includes(this.phase);
    // Bots zünden Rauch, wenn sie auf freier Strecke erwischt werden
    if(spiel && this.phase==='red') for(const p of this._inPlay()) if(p.bot && p.rauch && p.marked && !p.hidden && !p.rauchTest){ p.rauchTest = true; if(Math.random()<0.45) setTimeout(()=>{ if(this.active && p.alive && !p.done && this.phase==='red') this._rauchen(p); }, 180+Math.random()*250); }
    if(this.phase!=='red') for(const p of this.players) p.rauchTest = false;
    // Spuk
    for(const d of this.decoys) if(d.zapVon && !d.down && (d.zapRest -= dt)<=0) d.zapVon = null;
    for(const d of this.decoys) if(d.zappel>0){ d.zappel -= dt; if(!d.down){ d.body.rotation.y = d.face + Math.sin(this.t*26)*0.5; d.body.position.x = d.pos.x + Math.sin(this.t*19)*0.09; if(d.zappel<=0){ d.body.rotation.y = d.face; d.body.position.x = d.pos.x; } } }
    if(!neu('R1')) return;
    let ich = null;
    for(const p of this.players){
      if(p.role!=='runner' || p.alive || p.outT<1.2) continue;
      p.spukCd -= dt;
      if(!p.spuk || p.spuk.down){ if(!spiel) continue; const l = this.decoys.filter(d=>this._spukFrei(d, p)); if(!l.length){ p.spuk = null; continue; }
        // am liebsten einer in der Nähe der anderen
        const o = this._inPlay()[0]; l.sort((a,b)=>Math.abs(a.pos.z-(o?.pos.z ?? 20)) - Math.abs(b.pos.z-(o?.pos.z ?? 20))); p.spuk = l[(Math.random()*Math.min(5,l.length))|0]; }
      if(p.bot){ if(this.phase==='red' && p.spukRot!==this.redCount && this.phaseT>0.5){ p.spukRot = this.redCount; if(Math.random()<0.4) this._zappeln(p); } }
      else if(!ich && hier(p)) ich = p;
    }
    anzeige(()=>this._spukBild(ich, spiel));
  }
  /** Ring, Leiste und Kamera für den eigenen Geist */
  _spukBild(ich, spiel){
    if(ich && spiel && ich.spuk && !this._guardHuman()){
      if(!this.spukRing){ this.spukRing = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.85, 36), new THREE.MeshBasicMaterial({ color:new THREE.Color(1.2,2.4,3), transparent:true, opacity:0.9, depthWrite:false })); this.spukRing.rotation.x = -Math.PI/2; }
      if(!this.spukRing.parent) this.scene.add(this.spukRing);
      this.spukRing.visible = true; this.spukRing.position.set(ich.spuk.pos.x, 0.05, ich.spuk.pos.z); this.spukRing.scale.setScalar(1+Math.sin(this.t*6)*0.08);
      if(istTouch() && !this._spukKnopf){ this._spukKnopf = true; this.leiste.knoepfe([['Zappeln', ()=>this._zappeln(ich)]]); }
      this.leiste.zeige('👻 Du spukst in einem Statisten!', this.phase==='red' ? 'Jetzt zappeln und den Wächter reinlegen!' + (istTouch() ? '' : ' (Leertaste)') : istTouch() ? 'Statist antippen = wechseln · bei Rot zappeln' : 'Klick auf einen Statisten = wechseln · bei Rot Leertaste: zappeln', 1 - Math.max(0, ich.spukCd)/SPUK_CD);
      if(!this._ichSpuk){ try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){} this.camPitch = Math.max(0.5, this.camPitch); this.zoom.mindestens(12); }
      this._ichSpuk = ich.spuk;
      // Statist unter dem Zeiger leuchtet auf
      const u = !istTouch() && this.mouse?.in ? this._spukUnter(this.mouse.x, this.mouse.y) : null;
      if(!this.spukWahl){ this.spukWahl = new THREE.Mesh(this.spukRing.geometry, new THREE.MeshBasicMaterial({ color:new THREE.Color(3,2.4,0.7), transparent:true, opacity:0.95, depthWrite:false, depthTest:false })); this.spukWahl.rotation.x = -Math.PI/2; }
      if(!this.spukWahl.parent) this.scene.add(this.spukWahl);
      this.spukWahl.visible = !!u; if(u){ this.spukWahl.position.set(u.pos.x, 0.06, u.pos.z); this.spukWahl.scale.setScalar(1.25); }
      this._spukZeiger = !!u;
    } else { this._ichSpuk = null; this._spukZeiger = false; if(this.spukRing) this.spukRing.visible = false; if(this.spukWahl) this.spukWahl.visible = false; this.leiste?.weg(); }
  }
  /** Strecken-Leiste (R3): alle Läufer auf einen Blick */
  _leisteZeichnen(){
    if(!this.nx || !neu('R3')) return;
    const an = !this._guardHuman() && ['green','warn','red'].includes(this.phase);
    if(!this.strecke || !this.strecke.el.isConnected){
      const el = document.createElement('div'); el.className = 'nx-strecke'; const z = document.createElement('span'); z.textContent = '🏁'; el.append(z); this.nx.append(el);
      this.strecke = { el, punkte:new Map(this._runners().map(p=>{ const d = document.createElement('i'); d.style.setProperty('--c', p.m.color); if(p.m.human!=null) d.className = 'ich'; el.append(d); return [p, d]; })) };
    }
    this.strecke.el.style.display = an ? '' : 'none'; if(!an) return;
    const L = this.course.startZ - GOAL_R;
    for(const [p, d] of this.strecke.punkte){
      const u = p.done ? 1 : THREE.MathUtils.clamp(1 - (Math.hypot(p.pos.x, p.pos.z)-GOAL_R)/L, 0, 1);
      d.style.bottom = (u*100).toFixed(1)+'%'; d.classList.toggle('raus', !p.alive); d.classList.toggle('rot', p.marked);
    }
  }

  _step(dt){
    if(!this.course) return;
    const canMove = this.phase==='green' || this.phase==='warn' || this.phase==='red';
    const red = this.phase==='red';
    for(const p of this.players){
      if(p.role!=='runner') continue;
      if(!p.alive){
        p.outT += dt; p.y += dt*(2 + p.outT*6);
        p.body.rotation.y += dt*10;
        p.body.position.set(p.pos.x, p.y, p.pos.z);
        if(p.outT>0.6) p.c.hide();
        continue;
      }
      if(p.done){
        // im Ziel: zum Turm schlendern und jubeln
        const a = p.doneA, to = this._w.set(Math.sin(a)*(TOWER_R+1.4), 0, Math.cos(a)*(TOWER_R+1.4));
        const d = this._v.subVectors(to, p.pos).setY(0), l = d.length();
        if(l>0.15){ d.multiplyScalar(Math.min(l, 3*dt)/l); p.pos.add(d); p.face = Math.atan2(d.x, d.z); p.moving = true; p.runSpeed = 0.8; }
        else { p.moving = false; p.face = Math.atan2(p.pos.x, p.pos.z); if((p.cheerT = (p.cheerT||0) - dt) < 0){ p.cheerT = 2.5 + Math.random()*2; p.c.cheer(); } }
        continue;
      }
      p.last.copy(p.pos);
      let inp = { x:0, z:0 };
      if(canMove && p.stunT<=0) inp = p.bot ? this._botInput(p, dt) : this._humanInput(p);
      p.stunT -= dt;
      const sp = WALK * (p.bot ? this.level.speed : 1);
      const want = this._w.set(inp.x*sp, 0, inp.z*sp);
      p.vel.lerp(want, 1-Math.exp(-dt*14));
      if(want.lengthSq()<0.01 && p.vel.lengthSq()<0.04) p.vel.set(0,0,0);
      p.pos.addScaledVector(p.vel, dt);
      this._collide(p);
      p.speed = Math.hypot(p.pos.x-p.last.x, p.pos.z-p.last.z)/Math.max(dt,1e-4);
      p.moving = p.speed > 0.4; p.runSpeed = 0.6 + p.speed/WALK*0.7;
      if(Math.hypot(p.vel.x,p.vel.z) > 0.4) p.face = Math.atan2(p.vel.x, p.vel.z);
      // Ziel erreicht?
      if(Math.hypot(p.pos.x, p.pos.z) < GOAL_R - 0.2){ this._finish(p); continue; }
      // Bei Rot: sichtbar bewegt → markiert
      if(red){
        const vis = this._visible(p);
        p.hidden = !vis;
        if(!vis) p.st.hidden += dt;
        if(this.phaseT>GRACE && p.speed>MOVE_EPS && vis && !p.marked){
          p.marked = true; p.st.marks++;
          if(hier(p)){ this._flash('#ff3040'); this.snd.seen(); if(!this._guardHuman()) this._banner('👁 GESEHEN!', 'Steh still – oder ab hinter eine Wand!', 1100); }
        }
      } else p.hidden = false;
    }
    // Läufer schubsen sich weg
    const rs = this._inPlay();
    for(let i=0;i<rs.length;i++) for(let j=i+1;j<rs.length;j++){
      const a=rs[i], b=rs[j];
      const dx=b.pos.x-a.pos.x, dz=b.pos.z-a.pos.z, d=Math.hypot(dx,dz);
      if(d>=R_PLAYER*2 || d<1e-4) continue;
      const push = (R_PLAYER*2-d)/2, nx=dx/d, nz=dz/d;
      a.pos.x-=nx*push; a.pos.z-=nz*push; b.pos.x+=nx*push; b.pos.z+=nz*push;
    }
  }
  _collide(p){
    const r = R_PLAYER;
    for(const o of this.course.obstacles){
      if(o.kind==='pillar'){
        const dx = p.pos.x-o.x, dz = p.pos.z-o.z, d = Math.hypot(dx,dz), m = o.r + r;
        if(d<m && d>1e-4){ p.pos.x = o.x + dx/d*m; p.pos.z = o.z + dz/d*m; }
      } else {
        const cx = THREE.MathUtils.clamp(p.pos.x, o.minX, o.maxX), cz = THREE.MathUtils.clamp(p.pos.z, o.minZ, o.maxZ);
        const dx = p.pos.x-cx, dz = p.pos.z-cz, d = Math.hypot(dx,dz);
        if(d<r){
          if(d>1e-4){ p.pos.x = cx + dx/d*r; p.pos.z = cz + dz/d*r; }
          else { // im Inneren: zur nächsten Kante raus
            const opts = [[o.minX-r-p.pos.x,0],[o.maxX+r-p.pos.x,0],[0,o.minZ-r-p.pos.z],[0,o.maxZ+r-p.pos.z]].sort((a,b)=>Math.hypot(...a)-Math.hypot(...b));
            p.pos.x += opts[0][0]; p.pos.z += opts[0][1];
          }
        }
      }
    }
    for(const d of this.decoys){
      const dx = p.pos.x-d.pos.x, dz = p.pos.z-d.pos.z, l = Math.hypot(dx,dz), m = r*2;
      if(l<m && l>1e-4){ p.pos.x = d.pos.x + dx/l*m; p.pos.z = d.pos.z + dz/l*m; }
    }
    const tl = Math.hypot(p.pos.x, p.pos.z), tm = TOWER_R + r;
    if(tl<tm && tl>1e-4){ p.pos.x *= tm/tl; p.pos.z *= tm/tl; }
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, -HALF_W+0.4, HALF_W-0.4);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, -6, this.course.startZ + 3.4);
  }
  _finish(p){
    p.done = true; p.finishT = this.elapsed; p.marked = false;
    p.doneA = rnd(-1.2, 1.2);
    p.hit.position.y = -50;
    this.snd.finish(); this._sparkle(p.pos, '#ffd23f', 18); p.c.cheer();
    p.chip.classList.add('done');
    if(this.timeLeft<4 && this.timeLeft>0) zeitlupe(0.6, 0.35);
    if(hier(p)) this._banner(this.timeLeft<4 ? '🏁 LETZTE SEKUNDE!' : '🏁 IM ZIEL!', `nach ${p.finishT.toFixed(1).replace('.',',')} s`, 1600);
    else if(this._guardHuman()) this._banner(`${p.m.name} ist im Ziel`, null, 1000);
  }
  _eliminate(p){
    p.alive = false; p.outT = 0; p.y = 0; p.marked = false;
    p.hit.position.y = -50;
    this.snd.zap(); this._sparkle(V(p.pos.x, 1, p.pos.z), p.m.color, 18); this._beam(p.pos, p.m.color);
    p.chip.classList.add('out'); p.tag.classList.add('hidden');
    p.progress = Math.max(0, Math.hypot(p.pos.x,p.pos.z) - GOAL_R);
    this.emotes?.menge(2, p, 0.12);
    if(!p.bot && !lage.runde) zeitlupe(0.6, 0.3);
    if(hier(p)){ this._flash('#ff3040'); this._banner('💥 ERWISCHT!', neu('R1') ? 'Gleich spukst du weiter …' : 'Du bist raus.', 1800); }
    else this._banner(`💥 ${p.m.name} erwischt!`, null, 1100);
  }

  // ---------- Bots (Läufer) ----------
  /** Hindernis zwischen a und b? (Streifen mit Spielerbreite) */
  _blocked(ax, az, bx, bz){
    let best = null, bt = Infinity;
    for(const o of this.course.obstacles){
      const pad = R_PLAYER + 0.15;
      const minX = o.minX-pad, maxX = o.maxX+pad, minZ = o.minZ-pad, maxZ = o.maxZ+pad;
      // Strecke gegen Rechteck (Slab-Test)
      const dx = bx-ax, dz = bz-az; let t0 = 0, t1 = 1, ok = true;
      for(const [p, d, mn, mx] of [[ax,dx,minX,maxX],[az,dz,minZ,maxZ]]){
        if(Math.abs(d)<1e-6){ if(p<mn || p>mx){ ok = false; break; } }
        else { let a = (mn-p)/d, b = (mx-p)/d; if(a>b) [a,b]=[b,a]; t0 = Math.max(t0,a); t1 = Math.min(t1,b); if(t0>t1){ ok = false; break; } }
      }
      if(ok && t0<bt){ bt = t0; best = o; }
    }
    return best;
  }
  /** Freier Platz (kein Statist, keine Wand direkt dort)? */
  _freeSpot(x, z){
    for(const d of this.decoys) if(Math.hypot(d.pos.x-x, d.pos.z-z) < 1.1) return false;
    for(const o of this.course.obstacles) if(x>o.minX-0.55 && x<o.maxX+0.55 && z>o.minZ-0.55 && z<o.maxZ+0.55) return false;
    return Math.abs(x) < HALF_W-0.6;
  }
  _pickWaypoint(p){
    for(let i=0;i<10;i++){ const w = this._pickWaypoint1(p); if(this._freeSpot(w.x, w.z) || i===9) return w; }
  }
  _pickWaypoint1(p){
    const L = this.level, z0 = p.pos.z;
    // nächste Deckung weiter vorn: Platz direkt dahinter (auf der Startseite der Wand)
    if(z0 > GOAL_R + 6 && Math.random() < 0.35 + L.cover*0.6){
      const cand = this.course.obstacles.filter(o=>o.maxZ < z0 - 2.5 && o.maxZ > z0 - 11);
      if(cand.length){
        const o = nachWert(cand, q=>Math.abs(q.x-p.pos.x) + rnd(-1.5,1.5))[0];
        const w = o.maxX - o.minX;
        return V(o.x + rnd(-w*0.25, w*0.25), 0, o.maxZ + R_PLAYER + 0.45);
      }
    }
    const step = rnd(5, 9);
    if(z0 - step < GOAL_R + 3) return V(rnd(-2.5, 2.5), 0, GOAL_R - 1.5);
    return V(THREE.MathUtils.clamp(p.pos.x + rnd(-4, 4), -HALF_W+1.2, HALF_W-1.2), 0, z0 - step);
  }
  _botInput(p, dt){
    const ai = p.ai, L = this.level;
    ai.think -= dt;
    if(!ai.final || ai.think<=0 || p.pos.distanceTo(ai.final) < 0.9){
      if(!ai.final || p.pos.distanceTo(ai.final) < 0.9){ ai.final = this._pickWaypoint(p); ai.best = null; }
      ai.think = L.think + Math.random()*0.2;
      // Umweg um Hindernisse
      const o = this._blocked(p.pos.x, p.pos.z, ai.final.x, ai.final.z);
      if(o){
        const left = o.minX - R_PLAYER - 0.7, right = o.maxX + R_PLAYER + 0.7;
        let sx = Math.abs(left - ai.final.x) + Math.abs(left-p.pos.x)*0.5 < Math.abs(right - ai.final.x) + Math.abs(right-p.pos.x)*0.5 ? left : right;
        if(sx < -HALF_W+0.8) sx = right; if(sx > HALF_W-0.8) sx = left;
        const sz = Math.min(p.pos.z - 0.2, (o.minZ+o.maxZ)/2);
        ai.wp = V(sx, 0, sz);
      } else ai.wp = ai.final;
    }
    // festgefahren? (kommt dem Ziel nicht näher) → seitlich ausweichen und neues Ziel
    if(this.phase==='green' && this.phaseT > ai.goDelay + 0.2){
      ai.stuck = (ai.stuck||0) + dt;
      const dNow = p.pos.distanceTo(ai.wp || ai.final);
      if(ai.best==null || dNow < ai.best - 0.4){ ai.best = dNow; ai.stuck = 0; }
      if(ai.stuck > 1.0){
        ai.stuck = 0; ai.best = null;
        const side = Math.random()<0.5 ? -1 : 1;
        ai.wp = V(THREE.MathUtils.clamp(p.pos.x + side*rnd(2.5, 4.5), -HALF_W+1, HALF_W-1), 0, p.pos.z + rnd(0.3, 1.5));
        ai.final = this._pickWaypoint(p); ai.think = 1.2;
      }
    }
    const goal = ai.wp || ai.final;
    if(ai.wp && ai.wp!==ai.final && p.pos.distanceTo(ai.wp) < 0.9){ ai.wp = ai.final; ai.best = null; }
    // Ampel beachten
    let go = 1;
    if(this.phase==='green') go = this.phaseT > ai.goDelay ? 1 : 0;
    else if(this.phase==='warn' || this.phase==='red'){
      const tSinceWarn = this.phase==='warn' ? this.phaseT : WARN + this.phaseT;
      go = tSinceWarn < ai.react + ai.late ? 1 : 0;
      if(ai.fakeT>0){ ai.fakeT -= dt; go = 1; }
      // Schlaue Bots schleichen im Schatten einer Wand weiter
      if(!go && this.phase==='red' && ai.sneak && p.hidden){
        const d = this._v.subVectors(goal, p.pos).setY(0); const l = d.length();
        if(l>0.3){ d.multiplyScalar(1/l); const ahead = this._u.set(p.pos.x + d.x*0.9, 0, p.pos.z + d.z*0.9);
          ai.sneakCheck = (ai.sneakCheck||0) - dt;
          if(ai.sneakCheck<=0){ ai.sneakCheck = 0.15; ai.sneakOk = !this._visible(p, ahead); }
          if(ai.sneakOk) go = 0.55; }
      }
    }
    if(!go) return { x:0, z:0 };
    const d = this._v.subVectors(goal, p.pos).setY(0); const l = d.length();
    if(l<0.05) return { x:0, z:0 };
    d.multiplyScalar(1/l);
    // Statisten und andere Läufer seitlich umlaufen
    let ax = d.x, az = d.z;
    const avoid = (ox, oz, rad)=>{
      const rx = p.pos.x-ox, rz = p.pos.z-oz, dist = Math.hypot(rx, rz);
      if(dist>rad || dist<1e-3) return;
      if((-rx*d.x - rz*d.z) < 0) return;            // liegt hinter mir
      const side = (d.x*rz - d.z*rx) >= 0 ? 1 : -1; // links oder rechts vorbei
      const k = (rad-dist)/rad*1.6;
      ax += -d.z*side*k + rx/dist*k*0.4; az += d.x*side*k + rz/dist*k*0.4;
    };
    for(const o of this.decoys) avoid(o.pos.x, o.pos.z, 1.6);
    for(const o of this._inPlay()) if(o!==p) avoid(o.pos.x, o.pos.z, 1.3);
    const al = Math.hypot(ax, az) || 1;
    return { x:ax/al*go, z:az/al*go };
  }
  _botsFlicker(){ for(const p of this._inPlay()) if(p.bot && Math.random() < this.level.fake) p.ai.fakeT = rnd(0.35, 0.6); }

  // ---------- Wächter ----------
  _clampAim(){ this.aim.yaw = THREE.MathUtils.clamp(this.aim.yaw, -1.25, 1.25); this.aim.pitch = THREE.MathUtils.clamp(this.aim.pitch, -1.45, -0.02); }
  /** Übersicht vom Turm: ganze Strecke im Bild */
  _overview(){
    const zf = (this.course ? this.course.startZ : 50) + 2.5, zn = GOAL_R - 0.5;
    const aN = Math.atan2(EYE.y, zn - EYE.z), aF = Math.atan2(EYE.y, zf - EYE.z);
    // fernes Ende etwas unter dem oberen Rand (dort liegen Namen und Ampel), nahes Ende am unteren Rand
    const h = (aN - aF)/1.62, c = aF + 0.68*h;
    this.aim.op = -c; this.aim.oy = 0;
    this.aim.ofov = THREE.MathUtils.radToDeg(2*h);
  }
  _setZoom(on, center=false){
    if(!this._guardHuman() || on===this.aim.zoom) return;
    if(on){
      // Zoom auf den Punkt unter dem Fadenkreuz
      const cam = this._cam; if(!cam) return;
      const nx = center ? 0 : (this.aim.mx/innerWidth)*2-1, ny = center ? 0 : -(this.aim.my/innerHeight)*2+1;
      this.ray.setFromCamera({ x:nx, y:ny }, cam);
      const d = this.ray.ray.direction;
      this.aim.yaw = Math.atan2(d.x, d.z); this.aim.pitch = Math.asin(THREE.MathUtils.clamp(d.y,-1,1));
      this._clampAim();
    }
    this.aim.zoom = on;
  }
  _canShoot(){ const g = this.guard; return this.phase==='red' && g && !g.gs.locked && g.gs.reload<=0; }
  _humanShoot(){
    if(!this._guardHuman() || !this._canShoot() || !this._cam) return;
    const g = this.guard;
    const nx = this.aim.zoom ? 0 : (this.aim.mx/innerWidth)*2-1, ny = this.aim.zoom ? 0 : -(this.aim.my/innerHeight)*2+1;
    this.ray.setFromCamera({ x:nx, y:ny }, this._cam); this.ray.near = 0.3; this.ray.far = 400;
    const targets = [...this.course.colliders, ...this.decoys.filter(d=>!d.down).map(d=>d.hit), ...this._inPlay().map(p=>p.hit)];
    const hit = this.ray.intersectObjects(targets, false)[0];
    let end;
    if(hit) end = hit.point.clone();
    else { // Boden
      const o = this.ray.ray.origin, d = this.ray.ray.direction;
      end = d.y < -0.01 ? o.clone().addScaledVector(d, -o.y/d.y) : o.clone().addScaledVector(d, 120);
    }
    const u = hit?.object.userData, i = u?.runner ? this.players.indexOf(u.runner) : hit ? this.decoys.findIndex(d=>d.hit===hit.object) : -1;
    this._schuss(end.x, end.y, end.z, !hit ? 0 : u.wall ? 1 : u.runner ? 2 : 3, i);
  }
  /** art: 0 nichts getroffen, 1 Wand, 2 Spieler i, 3 Statist i */
  _schuss(x, y, z, art, i){
    if(!this._canShoot()) return;
    const wand = { userData:{ wall:true } }; this._fire(V(x, y, z), art===1 ? wand : art===2 ? this.players[i]?.hit : art===3 ? this.decoys[i]?.hit : null);
  }
  /** Schuss ausführen und auswerten. obj: getroffenes Objekt (Wand, Statist, Läufer) */
  _fire(end, obj){
    const g = this.guard;
    g.gs.reload = 0.9; g.st.shots++;
    this.snd.shot(); this._tracer(MUZZLE, end); this._muzzle();
    if(this._guardHuman() && getFx().shake) this._kick = 0.25;
    if(!obj || obj.userData.wall) this._knapp(end);
    if(!obj){ this._sparkle(end, '#ffb23f', 6, 0.4); return; }
    if(obj.userData.wall){ this.snd.wall(); this._sparkle(end, '#ffffff', 8, 0.5); return; }
    const p = obj.userData.runner;
    // Jeder Läufer kann getroffen werden – auch wenn er stillsteht
    if(p){ if(p.alive && !p.done){ g.st.hits++; this._eliminate(p); } return; }
    // Statist getroffen: fällt um, Visier bis zur nächsten Grünphase gesperrt
    const dc = this.decoys.find(d=>d.hit===obj);
    if(dc) this._decoyDown(dc);
    const sp = dc?.zapVon; if(sp){ sp.st.spuk++; this.emotes?.zeige(sp, 0); }
    g.st.miss++; g.gs.locked = true; this.snd.shield(); setTimeout(()=>this.snd.lock(), 200);
    if(sp) this._banner('👻 REINGELEGT!', `${sp.m.name} hat gezappelt – Visier gesperrt bis Grün.`, 1600);
    else if(this._guardHuman()) this._banner('🛡 FEHLSCHUSS', 'Nur ein Statist! Visier gesperrt bis Grün.', 1500);
    else this._banner('🤖 STATIST GETROFFEN', `${g.m.name} hat daneben gelegen – Visier gesperrt bis Grün.`, 1300);
  }
  /** Knapp vorbei (R4) */
  _knapp(end){
    if(!neu('R4')) return;
    let best = null, bd = KNAPP; for(const p of this._inPlay()){ const d = Math.hypot(p.pos.x-end.x, p.pos.z-end.z); if(d<bd){ bd = d; best = p; } }
    if(!best) return; best.st.knapp++;
    if(hier(best)){ this._banner('Knapp vorbei!', 'Das war haarscharf', 1000); this.snd.noise(0.3, { vol:0.25, freq:5000, type:'bandpass', end:700 }); if(getFx().shake) this._puls = 0.5; }
    else if(best.bot) this.emotes?.bot(best, 2, 0.8, 0);
  }
  _decoyDown(d){
    if(d.down) return; d.down = true;
    this.scene.remove(d.hit); this._shield(d.pos);
    this._sparkle(V(d.pos.x, 1.2, d.pos.z), '#9fe8ff', 10, 0.5);
    d.fallT = 0;
  }
  _guardStep(dt){
    const g = this.guard; if(!g) return;
    g.gs.reload = Math.max(0, g.gs.reload - dt);
    const red = this.phase==='red';
    const ai = g.gs.ai;
    // Figur: bei Grün weggedreht, bei Rot zur Strecke
    let wantYaw = Math.PI;
    if(red || this.phase==='end'){
      if(g.bot){
        // Bot zielt mit dem Laser
        if(red){
          if(ai.target?.fallT!=null || ai.target?.zapVon && ai.target.down) ai.target = null;
          if(ai.target && !ai.target.zapVon && (!ai.target.alive || ai.target.done || !(ai.target.marked || ai.target.spotted))) ai.target = null;
          if(!ai.target && this.phaseT>GRACE && g.gs.reload<=0 && !g.gs.locked){
            const cand = this._inPlay().filter(p=>(p.marked || (p.spotted && this.phaseT>1.2)) && !p.hidden);
            for(const d of this.decoys) if(d.zappel>0 && d.reiz && !d.down){ d.reiz = false; if(this._visible(d)) cand.push(d, d); }
            if(cand.length){ ai.target = cand[(Math.random()*cand.length)|0]; ai.aimT = 0; ai.need = rnd(this.level.aim[0], this.level.aim[1]); }
          }
          let lookTo;
          if(ai.target){
            const p = ai.target;
            lookTo = this._w.set(p.pos.x, 1.2, p.pos.z);
            ai.aimT += dt;
            if(ai.aimT>=ai.need && g.gs.reload<=0){
              if(p.hidden && !p.zapVon){ ai.target = null; }
              else if(Math.random() < this.level.hit){ this._fire(V(p.pos.x, 1.2, p.pos.z), p.hit); ai.target = null; }
              else { this._fire(V(p.pos.x + rnd(-1.4,1.4), 0, p.pos.z + rnd(-1.4,1.4)), null); ai.aimT = ai.need*0.5; }
            }
          } else {
            // suchend über die Strecke schwenken
            ai.wander -= dt;
            if(ai.wander<=0){ ai.wander = rnd(0.6, 1.4); ai.look.set(rnd(-HALF_W+1, HALF_W-1), 1, rnd(GOAL_R+4, this.course.startZ)); }
            lookTo = ai.look;
          }
          const k = 1 - Math.exp(-dt*(ai.target ? 7 : 3));
          this._laserAt = this._laserAt || V(0,1,20);
          this._laserAt.lerp(lookTo, k);
        }
      } else if(this._cam){
        this._laserAt = this._laserAt || V(0,1,20);
        const d = (lage.runde ? g.m.ein.cam : this._cam).getWorldDirection(this._v);
        this._laserAt.copy(EYE).addScaledVector(d, 30);
      }
      const L = this._laserAt || V(0,1,20);
      wantYaw = Math.atan2(L.x - g.body.position.x, L.z - g.body.position.z);
      g.pitch = Math.atan2(L.y - MUZZLE.y, Math.hypot(L.x-MUZZLE.x, L.z-MUZZLE.z));
    } else if(this.phase==='warn'){ wantYaw = Math.PI + (this.phaseT/WARN)*Math.PI*0.5; }
    let d = wantYaw - g.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    g.yaw += d*Math.min(1, dt*(red ? 14 : 6));
    g.body.rotation.y = g.yaw;
    if(g.rifle) g.rifle.rotation.x = THREE.MathUtils.lerp(g.rifle.rotation.x, red ? -g.pitch : 0.5, Math.min(1, dt*8));
    // Laser (für die Läufer sichtbar)
    this._updateLaser(red && !this._guardHuman() && !g.gs.locked);
  }
  _updateLaser(on){
    if(!this.laser){
      const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(3,0.25,0.35), transparent:true, opacity:0.75, depthWrite:false, blending:THREE.AdditiveBlending });
      this.laser = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1, 6, 1, true), mat);
      this.laser.geometry.translate(0, 0.5, 0); this.laser.geometry.rotateX(Math.PI/2);
      this.laserDot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color:new THREE.Color(4,0.4,0.5) }));
      this.laser.add(this.laserDot);
    }
    if(!on || !this._laserAt){ this.laser.parent?.remove(this.laser); return; }
    if(!this.laser.parent) this.scene.add(this.laser);
    const from = this._muzzleWorld(), to = this._laserAt;
    const d = this._v.subVectors(to, from); let l = d.length(); d.multiplyScalar(1/l);
    this.ray.set(from, d); this.ray.near = 0; this.ray.far = l + 30;
    const hits = this.ray.intersectObjects([...this.course.colliders, ...this.decoys.filter(x=>!x.down).map(x=>x.hit), ...this._inPlay().map(p=>p.hit)], false);
    if(hits[0]) l = hits[0].distance; else if(d.y<-0.01) l = -from.y/d.y;
    this.laser.position.copy(from); this.laser.lookAt(from.clone().add(d)); this.laser.scale.set(1, 1, l);
    this.laserDot.position.set(0, 0, 1); this.laserDot.scale.set(1/1, 1/1, 1/l);
    this.laser.material.opacity = 0.55 + Math.sin(this.t*30)*0.15;
  }
  _muzzleWorld(){
    const g = this.guard; if(!g?.rifle) return MUZZLE.clone();
    return g.rifle.localToWorld(V(0, 0, 1.65));
  }

  // ---------- Ende ----------
  _end(timeout){
    if(this.phase==='end') return;
    this.phase = 'end'; this.phaseT = 0;
    this.snd.stopRun(); this.snd.stopHeart();
    this._signal('end'); this.w.setRed(0);
    const runners = this._runners(), fin = runners.filter(p=>p.done).length;
    this.guardWins = fin*2 < runners.length;
    for(const p of this._inPlay()){ p.failed = true; p.progress = Math.max(0, Math.hypot(p.pos.x,p.pos.z) - GOAL_R); p.moving = false; }
    this.w.setTint(TINT.gold, false);
    const g = this.guard;
    if(this.guardWins){ this._banner(timeout ? '⏰ ZEIT UM!' : '🎯 DER WÄCHTER GEWINNT', `${g.m.name} hat den Turm verteidigt`, 0); g.c.cheer(); this._confetti(V(0, TOWER_H, 0)); }
    else { this._banner(timeout ? '⏰ ZEIT UM!' : '🏁 ALLE DURCH!', `${fin} von ${runners.length} Läufern im Ziel`, 0); this._confetti(V(0, 0, GOAL_R)); }
    this.snd.win();
    this.aim.zoom = false;
  }
  ranking(){
    const runners = this._runners();
    const fin = runners.filter(p=>p.done).sort((a,b)=>a.finishT-b.finishT);
    const fail = runners.filter(p=>!p.done).sort((a,b)=>(a.progress??999)-(b.progress??999));
    const order = this.guardWins ? [this.guard, ...fin, ...fail] : [...fin, this.guard, ...fail];
    return order.map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, place:i+1, role:p.role==='guard' ? 'Wächter' : 'Läufer' }));
  }
  _showResult(){
    this._resultShown = true;
    const r = this.ranking();
    this.onFinish?.(r);
    if(this.nx) this.nx.style.display = 'none';
    this._hideBanner();
    for(const sel of ['.rl-top','.rl-tags','.rl-help','.rl-stick','.rl-signal','.rl-me','.rl-ammo','.rl-cross','.rl-scope','.rl-visor','.rl-tbtns']){ const e = this.hud?.root.querySelector(sel); if(e) e.style.display = 'none'; }
    const stats = this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color,
      finish: p.done ? p.finishT : null, hits: p.role==='guard' ? p.st.hits : null,
      hidden: p.role==='runner' ? p.st.hidden : null, marks: p.role==='runner' ? (p.st.marks || null) : null, spuk:p.st.spuk || null, knapp:p.st.knapp || null }));
    const awards = pickAwards([
      { title:'🏃 Sprinter', stat:'finish', low:true, text:v=>`nach ${v.toFixed(1).replace('.',',')} s im Ziel` },
      { title:'🎯 Adlerauge', stat:'hits', min:1, text:v=>`${v} Läufer erwischt` },
      { title:'👻 Spukmeister', stat:'spuk', min:1, text:v=>`${v}× den Wächter reingelegt` },
      { title:'🍀 Glückskind', stat:'knapp', min:1, text:v=>`${v} Schüsse knapp überlebt` },
      { title:'🧱 Deckungsprofi', stat:'hidden', min:2, text:v=>`${v.toFixed(1).replace('.',',')} s bei Rot hinter Deckung` },
      { title:'😬 Zappelphilipp', stat:'marks', min:1, text:v=>`${v}× bei Rot erwischt beim Bewegen` },
    ], stats);
    this.pod = showPodium({ scene:this.scene, camera:this._cam, center:V(0, 9, GOAL_R + 14), title:'Red Light, Green Light',
      ranking:r.map(e=>({ ...e, kurz:e.name, name: e.role==='Wächter' ? `🎯 ${e.name}` : e.name, skin:this.players.find(p=>p.m.id===e.id)?.m.skin })), awards, again:this.onAgain ? 'Nochmal' : '', exit:'Zurück' });
    this.pod.done.then(x=>{ if(x==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Darstellung ----------
  _updateVisuals(dt){
    const t = this.t, gv = this._guardHuman();
    for(const p of this.players){
      p.c.update(t, dt);
      if(p.role==='guard'){ if(this.phase!=='end') p.c.run(false); p.body.visible = !gv; continue; }
      if(!p.alive){ if(p.ring) p.ring.visible = false; continue; }
      p.body.position.set(p.pos.x, p.y, p.pos.z);
      let d = p.face - p.body.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
      p.body.rotation.y += d*Math.min(1, dt*14);
      if(p.done){ if(p._dm!==p.moving){ p._dm = p.moving; p.c.run(p.moving, 0.8); } }
      else if(this.phase!=='end') p.c.run(p.moving, p.runSpeed||1);
      p.ring.visible = !gv && !p.done; p.ring.position.set(p.pos.x, 0.04, p.pos.z);
      p.ring.material.opacity = p.marked ? 0.6 + Math.sin(t*20)*0.35 : 0.85;
      if(p.marked) p.ring.material.color.setRGB(3, 0.3, 0.35); else p.ring.material.color.set(p.m.color).multiplyScalar(2.2);
      if(!p.done) p.hit.position.set(p.pos.x, 1.05, p.pos.z);
    }
    for(const dcy of this.decoys){
      if(dcy.down){ // umgekippter Statist
        dcy.fallT = Math.min(1, dcy.fallT + dt*2.2); const u = dcy.fallT;
        dcy.body.rotation.x = -Math.PI/2*u*u; dcy.body.position.y = 0.25*u;
        continue;
      }
      dcy.c.update(t, dt);
    }
    // Namensschilder (nicht in der Wächter-Ansicht: er soll nicht sehen, wer echt ist)
    if(this.hud && this._cam){
      for(const p of this.players){
        if(p.role!=='runner' || !p.alive){ continue; }
        const show = !gv && !(this.phase==='intro' && this.phaseT<0.8);
        if(!show){ p.tag.style.opacity = 0; continue; }
        this._w.set(p.pos.x, p.body.position.y + 2.4, p.pos.z).project(this._cam);
        p.tag.style.left = ((this._w.x+1)/2*innerWidth)+'px'; p.tag.style.top = ((1-this._w.y)/2*innerHeight)+'px';
        p.tag.style.opacity = this._w.z>1 || this._ego===p ? 0 : 1;
        p.tag.classList.toggle('seen', p.marked); p.tag.classList.toggle('hide', this.phase==='red' && p.hidden && !p.marked);
      }
    }
  }
  _hud(){
    const h = this.hud; if(!h) return;
    const tl = Math.ceil(this.timeLeft);
    if(h.time.textContent !== String(tl)) h.time.textContent = String(tl);
    h.time.classList.toggle('low', this.timeLeft<10 && this.phase!=='end' && this.phase!=='intro');
    const inPlay = this._inPlay().length, done = this._runners().filter(p=>p.done).length, out = this._runners().filter(p=>!p.alive).length;
    if(this.phase!=='end' && this.phase!=='intro') this._status(`🏁 ${done} im Ziel · 💥 ${out} erwischt · 🏃 ${inPlay} unterwegs`);
    const g = this.guard, gv = this._guardHuman();
    if(gv){
      const P = this.phase, open = P==='red' && !g.gs.locked;
      const vis = P==='green' || P==='warn' || (P==='red' && g.gs.locked);
      h.visor.classList.toggle('hidden', !(vis || P==='intro'));
      h.visor.classList.toggle('warn', P==='warn'); h.visor.classList.toggle('lock', P==='red' && g.gs.locked);
      const txt = P==='intro' ? 'Visier zu' : P==='green' ? 'VISIER ZU' : P==='warn' ? 'GLEICH …' : 'VISIER GESPERRT';
      const sub = P==='green' ? 'Die Läufer bewegen sich gerade. Du siehst nichts.' : P==='warn' ? 'Mach dich bereit!' : P==='red' ? 'Fehlschuss – warte bis zur nächsten Grünphase.' : '';
      if(h.visorTxt.dataset.t !== txt+sub){ h.visorTxt.dataset.t = txt+sub; h.visorTxt.textContent = txt; if(sub){ const s = document.createElement('small'); s.textContent = sub; h.visorTxt.append(s); } }
      h.scope.classList.toggle('hidden', !(this.aim.zoom && open));
      h.cross.classList.toggle('off', !this._canShoot());
      h.cross.classList.toggle('hidden', P==='end');
      if(this.aim.zoom){ h.cross.style.left = '50%'; h.cross.style.top = '50%'; }
      else { h.cross.style.left = this.aim.mx+'px'; h.cross.style.top = this.aim.my+'px'; }
      h.ammoInfo.textContent = `🎯 ${g.st.hits} Treffer · ${g.st.miss} Fehlschüsse`;
      h.reload.style.transform = `scaleX(${1 - g.gs.reload/0.9})`;
      h.root.style.cursor = 'none'; document.body.style.cursor = this.phase==='end' ? '' : 'none';
    } else {
      document.body.style.cursor = this._spukZeiger ? 'pointer' : '';
      const me = this.players.find(p=>p.m.human===0 && p.role==='runner');
      const two = this.players.filter(p=>p.m.human!=null && p.role==='runner').length>1;
      if(me && !two && me.alive && !me.done && this.phase!=='intro' && this.phase!=='end'){
        h.me.classList.remove('hidden');
        const dist = Math.max(0, Math.hypot(me.pos.x, me.pos.z) - GOAL_R);
        const txt = this.rauch.some(r=>Math.hypot(r.x-me.pos.x, r.z-me.pos.z)<RAUCH_R) && this.phase==='red' && me.hidden ? '💨 Im Rauch – er sieht dich nicht' : me.marked ? '👁 GESEHEN – nicht bewegen!' : this.phase==='red' && me.hidden ? '🧱 In Deckung – hier sieht er dich nicht' : this.phase==='red' ? '🧍 Stillhalten!' : `🏁 noch ${Math.round(dist)} m${me.rauch ? ' · 💨 Rauchbombe bereit' : ''}`;
        if(h.me.textContent!==txt) h.me.textContent = txt;
        h.me.classList.toggle('seen', me.marked); h.me.classList.toggle('hide', this.phase==='red' && me.hidden && !me.marked);
      } else h.me.classList.add('hidden');
    }
  }

  _updateCamera(dt, camera){
    this._cam = camera;
    if(this._guardHuman() && this.phase!=='end'){ this._guardCamera(dt, camera); return; }
    if(this.phase==='end' && !this.pod){
      this.zoom.zeigen(null); this._ego = null;
      // Kamerafahrt um den Turm
      const a = this.phaseT*0.35, r = 26;
      camera.position.set(Math.sin(a)*r, 12 + this.phaseT*1.2, GOAL_R + 6 + Math.cos(a)*r);
      camera.lookAt(0, TOWER_H*0.6, 0);
      if(Math.abs(camera.fov-50)>0.01){ camera.fov = 50; camera.updateProjectionMatrix(); }
      this.w.setFocus(0, 10);
      return;
    }
    if(this._thirdActive()){ this._thirdCamera(dt, camera); return; }
    // Nur mit zwei Läufern am selben Gerät: gemeinsame Kamera über beiden
    this._ego = null; this.zoom.zeigen(null);
    const mine = this.players.filter(p=>p.m.human!=null && p.role==='runner' && p.alive && !p.done);
    const list = mine.length ? mine : this._ichSpuk ? [this._ichSpuk] : this._inPlay().length ? this._inPlay() : this._runners();
    let fx = 0, fz = 0; list.forEach(p=>{ fx += p.pos.x; fz += p.pos.z; }); fx /= Math.max(1,list.length); fz /= Math.max(1,list.length);
    if(!list.length) fz = GOAL_R + 10;
    const aspect = camera.aspect || 1.6;
    const far = aspect >= 1.3 ? 1 : Math.min(1.8, 1.3/aspect);
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.4) : 0;
    const look = V(fx*0.35, 0, fz - 9);
    const pos = V(look.x, (28 + intro*20)*far, look.z + (26 + intro*18)*far);
    const k = 1 - Math.exp(-dt*2.4);
    this.camPos.lerp(pos, k); this.camLook.lerp(look, k);
    camera.position.copy(this.camPos); camera.lookAt(this.camLook);
    if(Math.abs(camera.fov-45)>0.01){ camera.fov = 45; camera.updateProjectionMatrix(); }
    this.w.setFocus(fx, fz - 6);
  }
  _thirdCamera(dt, camera){
    const me = this._ziel(), spuk = me===this._ichSpuk;   // me kann auch der Statist sein, in dem man spukt
    if(matchMedia('(pointer:coarse)').matches && me.moving){ let d = me.face - this.camYaw; d = Math.atan2(Math.sin(d),Math.cos(d)); this.camYaw += d*Math.min(1, dt*1.8); }
    const hy = me.body.position.y + 2.1;
    const head = this._head || (this._head = V(me.pos.x, hy, me.pos.z));
    if(!spuk && head.distanceTo(me.pos) > 8) head.set(me.pos.x, hy, me.pos.z);
    const kh = 1 - Math.exp(-dt*(spuk ? 7 : 14));   // zum neuen Statisten gleitet die Kamera weich
    head.x += (me.pos.x-head.x)*kh; head.z += (me.pos.z-head.z)*kh; head.y += (hy-head.y)*kh;
    // Maus am Bildrand (Zeiger nicht gefangen): Kamera dreht weiter, damit man sich ganz umdrehen kann
    const ms = this.mouse;
    if(ms?.in && !document.pointerLockElement && !matchMedia('(pointer:coarse)').matches){
      const ex = ms.x/innerWidth, ey = ms.y/innerHeight, E = 0.07;
      if(ex < E) this.camYaw += dt*2.4*(1 - ex/E); else if(ex > 1-E) this.camYaw -= dt*2.4*(1 - (1-ex)/E);
      if(ey < E) this.camPitch = Math.max(PITCH_MIN, this.camPitch - dt*1.3*(1 - ey/E));
      else if(ey > 1-E) this.camPitch = Math.min(PITCH_MAX, this.camPitch + dt*1.3*(1 - (1-ey)/E));
    }
    const f = this._camFwd(), pitch = this.camPitch, z = this.zoom.update(dt), s = this.zoom.schulter;
    this.zoom.zeigen(me.body); this._ego = this.zoom.ego ? me : null;
    // Beim Hochschauen rückt die Kamera näher an die Figur, damit sie nicht im Boden steckt
    const dist = pitch >= 0 ? z : z*(1 - Math.min(0.5, -pitch*0.8));
    const rx = -f.z, rz = f.x, sh = 0.8*s;
    const want = this._tp || (this._tp = V(0,0,0)), look = this._tl || (this._tl = V(0,0,0));
    hinterKopf(this.zoom, { kopf:head, f, pitch, seite:0.8, augen:0.25, pos:want, look, d:dist });
    const ex = look.x, ey = look.y, ez = look.z;
    // nicht in Wände: Kamera vor die Wand ziehen
    const d = this._v.subVectors(want, head); const l = Math.max(0.01, d.length()); d.multiplyScalar(1/l);
    this.ray.set(head, d); this.ray.near = 0; this.ray.far = l;
    const hit = this.course && z>1 && z<9 ? this.ray.intersectObjects(this.course.colliders, false)[0] : null;
    if(hit) want.copy(head).addScaledVector(d, Math.max(Math.min(1.2, l), hit.distance - 0.3));
    const wx = HALF_W + 1 + Math.max(0, z-6.4)*1.2; want.x = THREE.MathUtils.clamp(want.x, -wx, wx);
    if(want.y < 0.45) want.y = 0.45;
    // Blick geht durch den Kopf nach vorn; bei negativem Winkel nach oben
    const lp = pitch*0.85;
    look.set(head.x + f.x*Math.cos(lp)*6 + rx*sh, head.y - 0.2 - Math.sin(lp)*6 + Math.max(0, pitch)*4.6, head.z + f.z*Math.cos(lp)*6 + rz*sh);
    if(s<1) look.set(look.x*s + ex*(1-s), look.y*s + ey*(1-s), look.z*s + ez*(1-s));
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.4) : 0;
    camera.position.copy(want); camera.position.y += intro*12; camera.position.z += intro*10;
    if(this._puls>0){ this._puls = Math.max(0, this._puls - dt*1.6); const s = this._puls*0.35; camera.position.x += (Math.random()-0.5)*s; camera.position.y += (Math.random()-0.5)*s; }
    camera.lookAt(look);
    this.camPos.copy(camera.position); this.camLook.copy(look);
    if(Math.abs(camera.fov-62)>0.01){ camera.fov = 62; camera.updateProjectionMatrix(); }
    this.w.setFocus(me.pos.x, me.pos.z - 8);
  }
  _guardCamera(dt, camera){
    this._overview();
    const a = this.aim, aspect = camera.aspect || 1.6;
    // Umschauen ohne Zoom: Maus an den Bildrand schieben schwenkt die Übersicht (Mitte = ganze Strecke)
    a.py = a.py || 0; a.pp = a.pp || 0;
    if(!a.zoom && this.mouse && this.mouse.in && !matchMedia('(pointer:coarse)').matches){
      const ex = a.mx/innerWidth, ey = a.my/innerHeight, E = 0.08;
      if(ex < E) a.py += dt*1.0*(1 - ex/E); else if(ex > 1-E) a.py -= dt*1.0*(1 - (1-ex)/E);
      if(ey < E) a.pp += dt*0.8*(1 - ey/E); else if(ey > 1-E) a.pp -= dt*0.8*(1 - (1-ey)/E);
      a.py = THREE.MathUtils.clamp(a.py, -1.1, 1.1); a.pp = THREE.MathUtils.clamp(a.pp, -0.5, 0.45);
    }
    let yaw = a.oy + a.py, pitch = a.op + a.pp, fov = a.ofov;
    if(aspect < 1) fov = Math.min(100, fov*1.25);
    if(a.zoom){ yaw = a.yaw; pitch = a.pitch; fov = 14; }
    const cy = this._cy ?? yaw, cp = this._cp ?? pitch, cf = this._cf ?? fov;
    const k = 1 - Math.exp(-dt*12);
    this._cy = cy + (yaw-cy)*k; this._cp = cp + (pitch-cp)*k; this._cf = cf + (fov-cf)*k;
    const kick = this._kick || 0; this._kick = Math.max(0, kick - dt*2);
    const p = this._cp + kick*0.06;
    camera.position.copy(EYE);
    camera.lookAt(EYE.x + Math.sin(this._cy)*Math.cos(p), EYE.y + Math.sin(p), EYE.z + Math.cos(this._cy)*Math.cos(p));
    if(Math.abs(camera.fov-this._cf)>0.01){ camera.fov = this._cf; camera.updateProjectionMatrix(); }
    this.w.setFocus(0, GOAL_R + this.len*0.5);
  }

  // ---------- Effekte ----------
  _tracer(from, to){
    const d = this._v.subVectors(to, from); const l = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color:new THREE.Color(4,2.2,1.2), transparent:true, opacity:1, depthWrite:false, blending:THREE.AdditiveBlending }));
    m.geometry.translate(0, 0.5, 0); m.geometry.rotateX(Math.PI/2);
    m.position.copy(this._muzzleWorld()); m.lookAt(to); m.scale.set(1, 1, m.position.distanceTo(to));
    this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.3, update:f=>{ m.material.opacity = 1 - f.t/f.life; m.scale.x = m.scale.y = 1 + f.t*6; }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
    void l;
  }
  _muzzle(){
    const pos = this._muzzleWorld();
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshBasicMaterial({ color:new THREE.Color(4,2.5,1), transparent:true }));
    m.position.copy(pos); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.15, update:f=>{ m.scale.setScalar(1 + f.t*10); m.material.opacity = 1 - f.t/f.life; }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
  }
  _shield(pos){
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 1), new THREE.MeshBasicMaterial({ color:new THREE.Color(0.5,1.8,2.8), transparent:true, opacity:0.8, wireframe:true, depthWrite:false, blending:THREE.AdditiveBlending }));
    m.position.set(pos.x, 1.1, pos.z); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.7, update:f=>{ const u = f.t/f.life; m.scale.setScalar(0.8 + u*0.5); m.material.opacity = 0.9*(1-u); m.rotation.y += 0.1; }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
  }
  _confetti(pos){
    const N = 160, geo = new THREE.PlaneGeometry(0.15, 0.26), mat = new THREE.MeshBasicMaterial({ side:THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, mat, N); im.frustumCulled = false; this.scene.add(im);
    const cols = ['#ff5fa2','#ffd23f','#3fd0ff','#7cff6b','#b18cff','#ff8a3d'], col = new THREE.Color();
    const P = [];
    for(let i=0;i<N;i++){
      const a = Math.random()*Math.PI*2, r = Math.random()*4;
      P.push({ p:V(pos.x+Math.cos(a)*r, pos.y + 4 + Math.random()*4, pos.z+Math.sin(a)*r), v:V((Math.random()-0.5)*1.4, -1.2-Math.random()*1.4, (Math.random()-0.5)*1.4), r:V(Math.random()*6, Math.random()*6, 0), w:V(2+Math.random()*6, 1+Math.random()*5, 0) });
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
    m.position.set(pos.x, (pos.y||0) + 10, pos.z); this.scene.add(m);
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
