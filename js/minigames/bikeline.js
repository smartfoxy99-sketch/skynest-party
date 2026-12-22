// Minispiel „Bike Line“ (alle gegen alle, 2–8 Spieler).
// Runde Neon-Arena unter einer Glaskuppel hoch über Neustadt (Jahr 2099). Jeder fährt ein Licht-Motorrad,
// das eine leuchtende Spur in seiner Farbe hinter sich herzieht. Wer eine Spur berührt (auch die eigene)
// oder in die Energiewand am Rand fährt, ist raus. Anhalten geht nicht, man fährt immer – nur lenken und boosten.
// Ziel: die anderen abschneiden. Der Letzte auf der Bahn gewinnt.
//
// Extra-Mechanik „Funkenflug“: Wer knapp an einer Spur entlangfährt, lädt seinen Boost schneller auf.
// Riskant, aber damit kann man die anderen überholen und ihnen den Weg abschneiden.
// Ab einer gewissen Zeit ziehen sich die Energiewände zusammen, damit jede Runde ein Ende findet.
//
// Benutzung (siehe bikeline.html / js/bikeline.js):
//   const mg = new BikeLine({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', view:'third', onFinish:ranking=>… });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]
//   ranking: [{ id, name, color, place }] – Platz 1 zuerst
//
// Die Spiellogik (_step) läuft mit festem Zeitschritt und arbeitet nur mit Eingaben pro Spieler
// (Lenken -1…1, Boost an/aus). Für den Online-Modus läuft sie später nur beim Host, die Geräte schicken
// nur ihre Eingaben und bekommen Positionen + neue Spurpunkte zurück.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { showIntro, showPodium, isPodiumActive, pickAwards, getFx, sounds, announce } from './common.js';
import { neu, spielZeit, zeitlupe, zeitlupeAus, nxRoot, createEmotes } from './neu.js';
import { hier, anzeige } from './netzlage.js';
import { createZoom } from './kamera.js';
import { zeigeTafel, TAFEL_ZEIT } from './tafel.js';
import { baueMotorrad, motorradBereit } from './motorrad.js';
// Ansagen laufen über announce() aus common.js: nur hinterlegte Aufnahmen (registerVoice), sonst stumm.
// Jan liefert dafür die Game-Master-Stimme (dieselbe wie die Spielansage im Hauptspiel).

export const INFO = {
  id:'bikeline', name:'Bike Cut', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Dein Motorrad zieht eine Lichtspur hinter sich her. Berühre keine Spur (auch nicht deine eigene) und nicht den Rand. Schneide den anderen den Weg ab – wer zuletzt fährt, gewinnt.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const arenaRadius = n => Math.round(11.5 + n*2.3);   // halbe Seitenlänge: 2 Spieler 32×32 m · 4: 42×42 · 6: 50×50 · 8: 60×60
/** Abstand zur Mitte im Quadrat: gleich groß auf der ganzen Außenkante */
const eck = (x, z) => Math.max(Math.abs(x), Math.abs(z));
const SPEED = 10;                       // normale Fahrt (m/s)
const BOOST = 16.5;                     // mit Boost
const TURN = 2.5;                       // Lenkgeschwindigkeit (rad/s) → Wendekreis ca. 4 m
const STEP = 1/120;                     // fester Physik-Zeitschritt
const SEG = 0.5;                        // Abstand der Spurpunkte (m)
const TRAIL_H = 1.25;                   // Höhe der Lichtwand
const HIT = 0.36;                       // Trefferabstand Vorderrad ↔ Spur
const NOSE = 1.0, TAIL = 0.95;          // Vorderrad / Spur-Austritt relativ zur Mitte
const SELF_SKIP = 6;                    // die letzten Punkte der eigenen Spur zählen nicht (sonst Crash beim Lenken)
const NEAR = 1.5;                       // Funkenflug: so nah an einer Spur lädt der Boost
const SPACE = 600;                      // Bots: so viele freie Rasterzellen gelten als „genug Platz“
const MAXP = 4096;                      // Spurpunkte pro Spieler
const RING_MIN = 8;                     // kleinstes Feld (halbe Seitenlänge)
const CELL = 2;
const START_IN = 0.45;                 // Startwinkel nach innen (0 = tangential)
// Drei Runden (B1): Punkte je Runde = Anzahl der Fahrer, die vor einem raus waren, Sieger +1. Dazu je Abschneider 1 (B3).
const RUNDEN = 3, PAUSE_T = TAFEL_ZEIT;
// Kugeln (B2)
const SPUR_T = 1.3;                         // so lange zerfällt die Spur nach einem Crash
const KUGEL_MAX = 4, KUGEL_ALLE = 3.6, KUGEL_R = 1.7, GEIST_T = 2.4, WEG_R = 8;
const KUGELN = { boost:{ e:'⚡', c:'#ffd23f', t:'Voller Boost!' }, geist:{ e:'👻', c:'#9fe8ff', t:'Fahr durch die Spuren!' }, weg:{ e:'💥', c:'#ff7a5a', t:'Spuren in der Nähe weg!' } };
const GN = 60, OC = 1.5, O0 = -GN*OC/2;   // grobes Belegungsraster für die Bot-Planung

const BOT_LEVEL = {
  easy:   { think:0.24, look:9,  noise:3.0, aggro:0,    boost:0.15, mistake:0.12 },
  normal: { think:0.15, look:14, noise:1.4, aggro:0.35, boost:0.4,  mistake:0.04 },
  hard:   { think:0.10, look:20, noise:0.6, aggro:0.7,  boost:0.7,  mistake:0.01 },
  pro:    { think:0.07, look:26, noise:0.25,aggro:1.0,  boost:0.9,  mistake:0 },
};

// ---------- Musik: treibender Synthwave, live per Web Audio ----------
const BPM = 132;
const PROG = [57, 53, 48, 55];   // A-Moll, F, C, G (Grundtöne)
const mtof = m => 440*Math.pow(2,(m-69)/12);
class RideMusic {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; this.on = false; this.level = 0; this.engines = []; }
  _init(){
    if(this.ctx) return true;
    try{
      this.ctx = new (window.AudioContext||window.webkitAudioContext)();
      this.master = this.ctx.createGain(); this.master.gain.value = this.getVolume()*0.22;
      const comp = this.ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
      this.master.connect(comp); comp.connect(this.ctx.destination);
      this.music = this.ctx.createGain(); this.music.gain.value = 0.45; this.music.connect(this.master);
      this.fxOut = this.ctx.createGain(); this.fxOut.gain.value = 1; this.fxOut.connect(this.master);
      const len = this.ctx.sampleRate*0.5; this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = this.noiseBuf.getChannelData(0); for(let i=0;i<len;i++) ch[i] = Math.random()*2-1;
    }catch(e){ this.ctx = null; return false; }
    return true;
  }
  resume(){ if(this._init() && this.ctx.state==='suspended') this.ctx.resume(); }
  start(){ if(!this._init()) return; this.on = true; this.s = 0; this.next = this.ctx.currentTime + 0.06; }
  stop(){ this.on = false; }
  kill(){ this.on = false; this.engines.forEach(e=>{ try{ e.o1.stop(); e.o2.stop(); }catch(x){} }); this.engines = []; }
  update(){
    if(!this.ctx) return;
    this.master.gain.value = this.getVolume()*0.22;   // Jan: deutlich leiser (vorher 0.7)
    if(!this.on) return;
    const st = 60/BPM/4;
    while(this.next < this.ctx.currentTime + 0.14){ this._play(this.s, this.next); this.next += st; this.s++; }
  }
  _tone(type, f, t, dur, vol, cutoff=0, dest=this.music){
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t+0.006); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
    let n = o; if(cutoff){ const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(cutoff, t); fl.frequency.exponentialRampToValueAtTime(cutoff*0.25, t+dur); fl.Q.value = 6; o.connect(fl); n = fl; }
    n.connect(g); g.connect(dest); o.start(t); o.stop(t+dur+0.03);
  }
  _noise(t, dur, vol, type='highpass', freq=7000, dest=this.music){
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random()*0.3); s.stop(t+dur+0.02);
  }
  _play(s, t){
    const bar = Math.floor(s/16)%4, root = PROG[bar], k = s%16;
    if(k%4===0){ // Bassdrum
      const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t+0.13);
      g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t+0.22); o.connect(g); g.connect(this.music); o.start(t); o.stop(t+0.25);
    }
    if(k%4===2) this._noise(t, 0.05, 0.16);
    if(this.level>=1 && (k===4 || k===12)) this._noise(t, 0.16, 0.35, 'bandpass', 1800);
    // Bass: rollende Achtel
    this._tone('sawtooth', mtof(root-24 + (k%4===2 ? 12 : 0)), t, 0.16, 0.22, 900 + this.level*500);
    // Arpeggio ab dem Schrumpfen, im Finale doppelt
    const chord = [0, bar===0 ? 3 : 4, 7, 12];
    if(this.level>=1) this._tone('square', mtof(root + chord[k%4] + (this.level>=2 && k>=8 ? 12 : 0)), t, 0.09, 0.05, 3200);
    else if(k%2===0) this._tone('triangle', mtof(root + chord[(k/2)%4]), t, 0.12, 0.06);
    if(k===0) this._tone('sawtooth', mtof(root+12), t, 1.6, 0.025, 1400);   // Fläche
  }
  // Motor für menschliche Spieler
  engine(i){
    if(!this._init()) return null;
    if(this.engines[i]) return this.engines[i];
    const c = this.ctx, o1 = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o2.detune.value = 14; f.type = 'lowpass'; f.frequency.value = 600; g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(this.fxOut); o1.start(); o2.start();
    return (this.engines[i] = { o1, o2, f, g });
  }
  setEngine(i, speed, on){
    const e = this.engine(i); if(!e) return; const t = this.ctx.currentTime;
    e.o1.frequency.setTargetAtTime(38 + speed*4.2, t, 0.05); e.o2.frequency.setTargetAtTime(19 + speed*2.1, t, 0.05);
    e.f.frequency.setTargetAtTime(380 + speed*60, t, 0.08); e.g.gain.setTargetAtTime(on ? 0.03 : 0, t, 0.1);
  }
  crash(){ if(!this._init()) return; const t = this.ctx.currentTime; this._noise(t, 0.6, 0.35, 'lowpass', 2500, this.fxOut); this._tone('sawtooth', 220, t, 0.7, 0.12, 2000, this.fxOut); this._tone('square', 880, t, 0.25, 0.06, 0, this.fxOut); }
  boost(){ if(!this._init()) return; const t = this.ctx.currentTime; this._noise(t, 0.45, 0.25, 'bandpass', 900, this.fxOut); this._tone('sawtooth', 300, t, 0.4, 0.05, 3000, this.fxOut); }
  spark(){ if(!this._init()) return; const t = this.ctx.currentTime; this._tone('sine', 2400 + Math.random()*800, t, 0.06, 0.03, 0, this.fxOut); }
  kugel(){ if(!this._init()) return; const t = this.ctx.currentTime; [880,1175,1568].forEach((f,i)=>this._tone('triangle', f, t+i*0.07, 0.16, 0.1, 0, this.fxOut)); }
  warn(){ if(!this._init()) return; const t = this.ctx.currentTime; [0,0.25,0.5].forEach(d=>this._tone('square', 660, t+d, 0.16, 0.08, 0, this.fxOut)); }
}

// ---------- Hilfen ----------
function canvasTex(w,h,draw){ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t; }
const glowMat = (r,g,b,o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b), ...o });

// ---------- Arena ----------
function buildArena(){
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#3f3f8a'),0.5), 0.0014);
  const city = buildCity(scene, { minDist:170 });
  city.group.position.y -= 70;
  const world = new THREE.Group(); scene.add(world);
  const anim = [];
  const tint = new THREE.Color(0.25,1.1,1.6), tintTo = tint.clone();
  const R0 = 40;   // halbe Seitenlänge der Plattform; setSize skaliert sie auf die Arenagröße
  const Q2 = Math.SQRT2;   // 4-seitige Zylinder, um 45° gedreht = Quadrat
  const amRand = (a, r)=>{ const c = Math.cos(a), s = Math.sin(a), m = Math.max(Math.abs(c), Math.abs(s)); return [c/m*r, s/m*r]; };

  // schwebende Plattform
  const plat = new THREE.Mesh(new THREE.CylinderGeometry((R0+1.5)*Q2, (R0-6)*Q2, 3, 4).rotateY(Math.PI/4).toNonIndexed(), new THREE.MeshStandardMaterial({ color:'#c9d0ee', metalness:0.55, roughness:0.35 }));
  plat.geometry.computeVertexNormals(); plat.position.y = -1.52; plat.receiveShadow = true; world.add(plat);
  const under = new THREE.Mesh(new THREE.ConeGeometry((R0-6)*Q2, 14, 4).rotateY(Math.PI/4), new THREE.MeshStandardMaterial({ color:'#8790c4', metalness:0.5, roughness:0.4, flatShading:true }));
  under.rotation.x = Math.PI; under.position.y = -10; world.add(under);
  const thruster = new THREE.Mesh(new THREE.SphereGeometry(2.4, 24, 16), glowMat(1.2,2.4,3.2)); thruster.position.y = -17; world.add(thruster);
  anim.push(t=>{ thruster.scale.setScalar(1+Math.sin(t*6)*0.08); });

  // Fahrbahn: dunkles Neon-Raster, außerhalb des Energierings rot gestreift
  const floorMat = new THREE.ShaderMaterial({
    uniforms:{ uTime:{value:0}, uRing:{value:30}, uTint:{value:tint} },
    vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; uniform float uTime, uRing; uniform vec3 uTint;
      float grid(vec2 p, float s, float w){ vec2 g = abs(fract(p/s-.5)-.5)*s; return 1.-smoothstep(0., w, min(g.x,g.y)); }
      void main(){
        float d = max(abs(vW.x), abs(vW.z));
        vec3 col = mix(vec3(.05,.06,.16), vec3(.09,.1,.25), smoothstep(uRing,0.,d));
        col += uTint*grid(vW.xz, 4., .06)*0.22 + uTint*grid(vW.xz, 1., .025)*0.05;
        float rings = 1.-smoothstep(0.,.07, abs(fract(d/6.-uTime*0.05)-.5)*6.);
        col += uTint*rings*0.08*step(d,uRing);
        // außerhalb: Gefahrenzone
        float outer = smoothstep(uRing-.2, uRing+.4, d);
        float stripe = step(.5, fract((vW.x+vW.z)*0.35 + uTime*0.4));
        col = mix(col, mix(vec3(.1,.03,.08), vec3(.28,.05,.12), stripe), outer*0.85);
        col += vec3(1.6,.4,.6)*(1.-smoothstep(0.,.5,abs(d-uRing)))*0.7;
        gl_FragColor = vec4(col,1.);
      }`
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(R0*2, R0*2), floorMat);
  floor.rotation.x = -Math.PI/2; world.add(floor);
  const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(R0*2, R0*2), new THREE.ShadowMaterial({ opacity:0.35 }));
  shadowCatcher.rotation.x = -Math.PI/2; shadowCatcher.position.y = 0.01; shadowCatcher.receiveShadow = true; world.add(shadowCatcher);
  anim.push(t=>{ floorMat.uniforms.uTime.value = t; });

  // Rand der Plattform
  const rimMat = new THREE.MeshStandardMaterial({ color:'#e9eeff', metalness:0.7, roughness:0.25 }), rimGlow = new THREE.MeshBasicMaterial({ color:tint });
  for(let i=0;i<4;i++){
    const g = new THREE.Group(); g.rotation.y = i*Math.PI/2; world.add(g);
    const a = new THREE.Mesh(new THREE.BoxGeometry(R0*2+2.4, 1.2, 1.2), rimMat); a.position.set(0, 0.25, R0+0.6); g.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(R0*2+1.4, 0.16, 0.28), rimGlow); b.position.set(0, 0.92, R0+0.6); g.add(b);
  }

  // Energiewände (tödlich), schrumpfen später
  const ringMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending,
    uniforms:{ uTime:{value:0}, uHot:{value:0} },
    vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec2 vUv; uniform float uTime, uHot;
      void main(){
        float st = smoothstep(.3,.5,abs(fract(vUv.x*200.-vUv.y*2.-uTime*(0.5+uHot*2.))-.5));
        vec3 c = mix(vec3(1.4,.35,1.2), vec3(2.,.5,.2), uHot);
        float fade = pow(clamp(1.-vUv.y, 0., 1.), 1.6);
        vec3 col = c*(0.25+st*0.6)*fade + c*smoothstep(.96,1.,1.-vUv.y)*1.5 + c*smoothstep(.93,1.,vUv.y)*0.8;
        gl_FragColor = vec4(col, 1.);
      }`
  });
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(Q2, Q2, 1.8, 4, 1, true).rotateY(Math.PI/4), ringMat);
  ring.position.y = 0.9; scene.add(ring);   // nicht in world: world wird je nach Spielerzahl skaliert
  anim.push(t=>{ ringMat.uniforms.uTime.value = t; });

  // Glaskuppel (dezent)
  const DR = R0+2, DO = R0*0.6, DH = 17;   // unten, oben (halbe Seitenlänge), Höhe
  const domeMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, uniforms:{ uTime:{value:0}, uA:{value:1}, uTint:{value:tint} },
    vertexShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime, uA; uniform vec3 uTint;
      void main(){
        vec3 v = normalize(vW-cameraPosition);
        float fr = clamp(1.-abs(dot(v,normalize(vN))),0.,1.); fr = fr*fr*fr;
        float lu = abs(fract(vUv.x*40.)-.5), lv = abs(fract(vUv.y*7.)-.5);
        float line = max(smoothstep(.46,.5,lu), smoothstep(.45,.5,lv));
        float sweep = smoothstep(.97,1.,sin(vUv.y*6.-uTime*0.8+vUv.x*12.566))*0.5;
        vec3 col = (vec3(.55,.75,1.)*(0.1+fr*0.6) + mix(vec3(.8,.85,1.2), uTint, .5)*line*(0.45+sweep))*uA;
        float a = clamp(0.012 + fr*0.16 + line*0.08, 0., 1.)*uA;
        gl_FragColor = vec4(col, a);
      }`
  });
  const domeGeo = new THREE.CylinderGeometry(DO*Q2, DR*Q2, DH, 4, 1, true).rotateY(Math.PI/4).toNonIndexed(); domeGeo.computeVertexNormals();
  const dome = new THREE.Mesh(domeGeo, domeMat); dome.position.y = DH/2; dome.renderOrder = 5; world.add(dome);
  anim.push(t=>{ domeMat.uniforms.uTime.value = t; });
  const ribMat = new THREE.MeshStandardMaterial({ color:'#dfe6ff', metalness:0.7, roughness:0.3, transparent:true });
  const stab = (a, c, r)=>world.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(a, c), 1, r, 8), ribMat));
  for(let i=0;i<4;i++){
    const w = i*Math.PI/2, dreh = (x,y,z)=>V(x*Math.cos(w)+z*Math.sin(w), y, -x*Math.sin(w)+z*Math.cos(w));
    stab(dreh(DR,0,DR), dreh(DO,DH,DO), 0.22);                       // Ecke
    stab(dreh(-DO,DH,DO), dreh(DO,DH,DO), 0.18);                     // Dachkante
    for(const u of [-0.33, 0.33]) stab(dreh(u*DR,0,DR), dreh(u*DO,DH,DO), 0.1);
  }

  // Lichtmasten am Rand mit Startampel-Licht
  const pylons = [];
  const pyGeo = new THREE.CylinderGeometry(0.25, 0.4, 6, 12), pyMat = new THREE.MeshStandardMaterial({ color:'#dfe4ff', metalness:0.7, roughness:0.3 });
  const lampGeo = new THREE.SphereGeometry(0.45, 16, 12);
  for(let i=0;i<16;i++){
    const [px, pz] = amRand(i/16*Math.PI*2, R0+0.6), g = new THREE.Group(); g.position.set(px, 0, pz);
    const py = new THREE.Mesh(pyGeo, pyMat); py.position.y = 3; py.castShadow = true; g.add(py);
    const lamp = new THREE.Mesh(lampGeo, new THREE.MeshBasicMaterial({ color:tint.clone() })); lamp.position.y = 6.2; g.add(lamp);
    world.add(g); pylons.push(lamp);
  }
  anim.push(t=>{ pylons.forEach((l,i)=>{ l.material.color.copy(tint).multiplyScalar(1.2 + Math.max(0, Math.sin(t*3 - i*0.393))*1.4); }); });

  // Holo-Tafeln über dem Rand
  const boards = [];
  ['BIKE CUT','SKYNEST PARTY','NEUSTADT 2099'].forEach((txt,i)=>{
    const tex = canvasTex(1024, 256, (g,w,h)=>{
      g.clearRect(0,0,w,h); g.strokeStyle = 'rgba(120,240,255,.9)'; g.lineWidth = 8; g.strokeRect(10,10,w-20,h-20);
      g.fillStyle = 'rgba(30,60,120,.35)'; g.fillRect(14,14,w-28,h-28);
      g.font = '900 120px Unbounded, Rubik, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.shadowColor = '#4ef2ff'; g.shadowBlur = 30; g.fillStyle = '#e8fdff'; g.fillText(txt, w/2, h/2+6);
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 4), new THREE.MeshBasicMaterial({ map:tex, transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending }));
    const a = i/3*Math.PI*2 + 0.5;
    const [bx, bz] = amRand(a, R0+6); m.position.set(bx, 9, bz); m.lookAt(0, 6, 0);
    world.add(m); boards.push({ m, a });
  });
  anim.push(t=>{ boards.forEach((b,i)=>{ b.m.position.y = 9 + Math.sin(t*0.8+i)*0.5; b.m.material.opacity = 0.75 + Math.sin(t*7+i*3)*0.06; }); });

  // Zuschauer-Drohnen kreisen über der Kuppel
  const drones = [];
  const dGeo = new THREE.SphereGeometry(0.7, 16, 12), dMat = new THREE.MeshStandardMaterial({ color:'#f0f3ff', metalness:0.6, roughness:0.3 });
  for(let i=0;i<9;i++){
    const g = new THREE.Group(); const b = new THREE.Mesh(dGeo, dMat); b.scale.y = 0.55; g.add(b);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshBasicMaterial({ color:new THREE.Color().setHSL(i/9, 1, 0.6).multiplyScalar(2.2) })); eye.position.set(0, -0.15, 0.6); g.add(eye);
    world.add(g); drones.push({ g, r:R0+4+Math.random()*10, h:14+Math.random()*8, s:0.05+Math.random()*0.06, o:Math.random()*6.28 });
  }
  anim.push(t=>{ drones.forEach(d=>{ const a = d.o + t*d.s; d.g.position.set(Math.cos(a)*d.r, d.h + Math.sin(t*1.3+d.o), Math.sin(a)*d.r); d.g.lookAt(0, 0, 0); }); });

  // Licht
  const hemi = new THREE.HemisphereLight('#e4ecff', '#6c5a9a', 1.25); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0dc', 2.2); sun.position.set(-20, 40, 18); sun.target.position.set(0,0,0);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left:-44, right:44, top:44, bottom:-44, near:1, far:130 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const rimL = new THREE.DirectionalLight('#a8d8ff', 1.1); rimL.position.set(25,18,-30); scene.add(rimL);
  const fillL = new THREE.DirectionalLight('#ffd6f0', 0.8); fillL.position.set(20,12,30); scene.add(fillL);

  let ringR = 30;
  function update(t, dt){
    city.update(t, dt);
    tint.lerp(tintTo, Math.min(1, dt*2.5));
    rimGlow.color.copy(tint).multiplyScalar(1.6);
    anim.forEach(f=>f(t,dt));
  }
  function setRing(r, hot=0){ ringR = r; ring.scale.set(r, 1, r); floorMat.uniforms.uRing.value = r; ringMat.uniforms.uHot.value = hot; }
  /** Plattform an die Arenagröße anpassen (Rand 5 m außerhalb der Energiewand). */
  function setSize(R){ const k = (R+5)/R0; world.scale.set(k, 1, k); }
  function setDome(a, ribs){ domeMat.uniforms.uA.value = a; ribMat.opacity = ribs; ribMat.depthWrite = ribs>0.9; ribMat.visible = ribs>0.3; }
  function setMood(col){ tintTo.copy(col); }
  setRing(30); setSize(30);
  return { scene, update, setRing, setSize, setDome, setMood, world, R0, get ringR(){ return ringR; } };
}

// ---------- Licht-Motorrad ----------
// Liegeposition des Fahrers (Bogenmaß): spine = Oberkörper nach vorn, kopf = Anteil, um den der Kopf wieder hochschaut,
// arm = Armwinkel (Welt, -1.57 = waagerecht nach vorn), armZ = Arme nach außen, bein = Oberschenkel nach vorn, knie = Knie nach außen
const LIEGE = { spine:1.1, kopf:0.8, arm:-1.25, armZ:0.2, bein:-1.35, knie:0.12 };
function isAncestor(a, b){ for(let o = b.parent; o; o = o.parent) if(o===a) return true; return false; }
// Neues Modell aus Blender (motorrad.js). Solange es noch lädt, steht das alte Grundformen-Motorrad da
// und wird danach ausgetauscht. Schnittstelle: group, lean, rider, flame, glow, materials, solid.
function buildBike(color){
  const alt = buildBikeAlt(color);
  const tausche = ()=>{
    const m = baueMotorrad(color); if(!m) return;
    alt.teile.forEach(o=>alt.lean.remove(o));
    alt.materials.slice(0, 4).forEach(x=>x.dispose());
    alt.lean.add(m.root);
    alt.rider.position.set(0, 0.97, -0.16);
    alt.flame.position.set(0, 0.78, -1.45); alt.flame.scale.x = 0.8;
    alt.glow = m.mats.leuchten; alt.glowK = m.glowK;
    alt.solid = m.solid;
    alt.materials = [...Object.values(m.mats), alt.flame.material];
  };
  anzeige(()=>{ if(baueMotorrad(color)===null) motorradBereit(tausche); else tausche(); });   // lädt je nach Gerät unterschiedlich lange
  return alt;
}

const bikeGeo = {};
function buildBikeAlt(color){
  if(!bikeGeo.body){
    bikeGeo.body = new THREE.CapsuleGeometry(0.34, 1.35, 8, 20); bikeGeo.body.rotateX(Math.PI/2);
    bikeGeo.wheel = new THREE.TorusGeometry(0.42, 0.11, 12, 36); bikeGeo.wheel.rotateY(Math.PI/2);
    bikeGeo.hub = new THREE.CylinderGeometry(0.31, 0.31, 0.16, 24); bikeGeo.hub.rotateZ(Math.PI/2);
    bikeGeo.shield = new THREE.SphereGeometry(0.38, 20, 12, 0, Math.PI*2, 0, Math.PI/2.2);
    bikeGeo.fin = new THREE.BoxGeometry(0.06, 0.18, 1.5);
    bikeGeo.tail = new THREE.BoxGeometry(0.5, 0.14, 0.1);
    bikeGeo.bar = new THREE.CylinderGeometry(0.04, 0.04, 0.9, 8); bikeGeo.bar.rotateZ(Math.PI/2);
    bikeGeo.seat = new THREE.CapsuleGeometry(0.2, 0.45, 6, 12); bikeGeo.seat.rotateX(Math.PI/2);
  }
  const col = new THREE.Color(color);
  const g = new THREE.Group();          // dreht sich mit der Fahrtrichtung
  const lean = new THREE.Group(); g.add(lean);   // kippt in die Kurve
  const shell = new THREE.MeshPhysicalMaterial({ color:'#f2f4ff', metalness:0.05, roughness:0.4, clearcoat:1, clearcoatRoughness:0.15 });
  const dark = new THREE.MeshStandardMaterial({ color:'#2a3060', metalness:0.3, roughness:0.4 });
  const glow = new THREE.MeshBasicMaterial({ color:col.clone().multiplyScalar(2.6) });
  const body = new THREE.Mesh(bikeGeo.body, shell); body.position.y = 0.62; body.scale.set(1, 0.85, 1); body.castShadow = true; lean.add(body);
  const seat = new THREE.Mesh(bikeGeo.seat, dark); seat.position.set(0, 0.95, -0.25); lean.add(seat);
  [-1,1].forEach(s=>{
    const w = new THREE.Mesh(bikeGeo.wheel, glow); w.position.set(0, 0.45, s*0.95); lean.add(w);
    const h = new THREE.Mesh(bikeGeo.hub, dark); h.position.copy(w.position); lean.add(h);
    const fin = new THREE.Mesh(bikeGeo.fin, glow); fin.position.set(s*0.33, 0.6, 0); lean.add(fin);
  });
  const shield = new THREE.Mesh(bikeGeo.shield, new THREE.MeshPhysicalMaterial({ color:col, transparent:true, opacity:0.55, roughness:0.05, metalness:0.1, clearcoat:1 }));
  shield.position.set(0, 0.86, 0.62); shield.scale.set(0.75, 0.9, 1.1); shield.rotation.x = -0.5; lean.add(shield);
  const bar = new THREE.Mesh(bikeGeo.bar, dark); bar.position.set(0, 1.08, 0.42); lean.add(bar);
  const tail = new THREE.Mesh(bikeGeo.tail, glow); tail.position.set(0, 0.7, -1.02); lean.add(tail);
  const rider = new THREE.Group(); rider.position.set(0, 0.98, -0.2); lean.add(rider);
  // Boost-Flamme
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.2, 14, 1, true), new THREE.MeshBasicMaterial({ color:col.clone().multiplyScalar(3), transparent:true, opacity:0, blending:THREE.AdditiveBlending, depthWrite:false }));
  flame.rotation.x = -Math.PI/2; flame.position.set(0, 0.62, -1.6); lean.add(flame);
  const teile = lean.children.filter(o=>o!==rider && o!==flame);
  return { group:g, lean, rider, flame, glow, teile, solid:[shell, dark], materials:[shell, dark, glow, shield.material, flame.material] };
}

// ---------- Lichtspur ----------
function buildTrail(color){
  const pos = new Float32Array(MAXP*2*3), v = new Float32Array(MAXP*2), d = new Float32Array(MAXP*2);
  const idx = new Uint32Array((MAXP-1)*6);
  for(let i=0;i<MAXP-1;i++){ const a = i*2; idx.set([a, a+1, a+2, a+1, a+3, a+2], i*6); }
  for(let i=0;i<MAXP;i++){ v[i*2] = 0; v[i*2+1] = 1; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aV', new THREE.BufferAttribute(v, 1));
  geo.setAttribute('aD', new THREE.BufferAttribute(d, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending,
    uniforms:{ uColor:{value:new THREE.Color(color)}, uA:{value:1}, uH:{value:1}, uTime:{value:0}, uHead:{value:0} },
    vertexShader:`attribute float aV; attribute float aD; varying float vV; varying float vD; uniform float uH;
      void main(){ vV=aV; vD=aD; vec3 p=position; p.y*=uH; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader:`varying float vV; varying float vD; uniform vec3 uColor; uniform float uA, uTime, uHead;
      void main(){
        float top = pow(vV, 10.)*1.6 + smoothstep(.0,.06,vV)*(1.-smoothstep(.06,.14,vV))*0.6;
        float pulse = smoothstep(.85,1.,sin(vD*0.6 - uTime*9.))*0.35;
        float head = smoothstep(6.,0.,uHead-vD)*0.6;
        vec3 col = uColor*(0.28 + top + pulse + head)*(0.65+0.35*vV);
        gl_FragColor = vec4(col*uA, 1.);
      }`
  });
  const wall = new THREE.Mesh(geo, mat); wall.frustumCulled = false; wall.renderOrder = 3;
  const mesh = new THREE.Group(); mesh.add(wall);
  // flache Bänder: helle Oberkante (von oben gut sichtbar) und Leuchten auf dem Boden
  const strips = [[TRAIL_H, 0.17, 2.4, 1], [0.03, 0.45, 0.9, 0.2]].map(([y, w, k, op])=>{
    const sp = new Float32Array(MAXP*2*3), sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage)); sg.setIndex(geo.index); sg.setDrawRange(0, 0);
    const sm = new THREE.MeshBasicMaterial({ color:new THREE.Color(color).multiplyScalar(k), transparent:true, opacity:op, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending });
    const m = new THREE.Mesh(sg, sm); m.frustumCulled = false; m.renderOrder = 2; mesh.add(m);
    return { pos:sp, geo:sg, mat:sm, y, w, op };
  });
  return { mesh, geo, mat, strips, pos, d, n:0, len:0, xs:new Float32Array(MAXP), zs:new Float32Array(MAXP), gone:false, weg:new Uint8Array(MAXP), wegN:0 };
}
/** Spurstück i (Punkt i-1 → i) löschen */
function trailWeg(tr, i){ if(tr.weg[i]) return; tr.weg[i] = 1; tr.wegN++; const a = tr.geo.index; for(let k=0;k<6;k++) a.array[(i-1)*6+k] = 0; a.needsUpdate = true; }
/** Spur für die nächste Runde leeren */
function trailNeu(tr){
  if(tr.wegN){ const a = tr.geo.index; for(let i=0;i<MAXP-1;i++) if(tr.weg[i+1]){ const v = i*2; a.array.set([v, v+1, v+2, v+1, v+3, v+2], i*6); } a.needsUpdate = true; tr.weg.fill(0); tr.wegN = 0; }
  tr.n = 0; tr.len = 0; tr.gone = false; tr.mesh.visible = true; trailFade(tr, 1, 1); trailDraw(tr, 0);
}
/** Spurpunkt i setzen. (hx,hz) = Fahrtrichtung für die Breite der flachen Bänder. */
function trailSet(tr, i, x, z, dist, hx, hz){
  const o = i*6; tr.pos[o] = x; tr.pos[o+1] = 0.02; tr.pos[o+2] = z; tr.pos[o+3] = x; tr.pos[o+4] = TRAIL_H; tr.pos[o+5] = z;
  tr.d[i*2] = tr.d[i*2+1] = dist;
  for(const s of tr.strips){ const a = s.pos; a[o] = x + hz*s.w; a[o+1] = s.y; a[o+2] = z - hx*s.w; a[o+3] = x - hz*s.w; a[o+4] = s.y; a[o+5] = z + hx*s.w; }
}
function trailDraw(tr, count){
  tr.geo.setDrawRange(0, count); tr.geo.attributes.position.needsUpdate = true; tr.geo.attributes.aD.needsUpdate = true;
  for(const s of tr.strips){ s.geo.setDrawRange(0, count); s.geo.attributes.position.needsUpdate = true; }
}
function trailFade(tr, a, h){ tr.mat.uniforms.uA.value = a; tr.mat.uniforms.uH.value = h; for(const s of tr.strips){ s.mat.opacity = s.op*a; } }

// ---------- Oberfläche ----------
const CSS = `
.mg .hidden{display:none!important}
.mg{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.mg .mg-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,820px)}
.mg .mg-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);
  background:linear-gradient(180deg,#e8fdff,#4ef2ff 55%,#ff5fa2);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 14px rgba(78,242,255,.45))}
.mg .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.mg .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);font-size:13px;font-weight:600;transition:opacity .3s}
.mg .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.mg .mg-chip.out{opacity:.4;text-decoration:line-through}
.mg .mg-status{font-weight:700;font-size:15px;padding:6px 16px;border-radius:99px;background:rgba(8,12,34,.55);border:1px solid rgba(255,255,255,.14)}
.mg .mg-status.hot{border-color:#ff6a4d;color:#ffd0c4}
.mg .mg-banner{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;
  font-size:clamp(30px,7vw,84px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);white-space:pre-line;width:96vw}
.mg .mg-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:10px;opacity:.9}
.mg .mg-banner.pop{animation:mgPop .5s cubic-bezier(.2,1.6,.4,1)}
@keyframes mgPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.mg .mg-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;
  background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.18)}
.mg .mg-tag::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:6px;vertical-align:1px}
.mg .mg-tag.you{border-color:#ffd23f}
.mg .mg-flash{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 180px 50px var(--fc,#ff4d5e)}
.mg .mg-flash.on{animation:mgFlash 1s ease-out}
@keyframes mgFlash{0%{opacity:1}100%{opacity:0}}
.mg .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#b9c4e6;background:rgba(8,12,34,.5);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.mg .mg-boosts{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);display:flex;gap:18px}
.mg .mg-boost{width:220px;display:grid;gap:4px;text-align:center;font-weight:700;font-size:12px;letter-spacing:.08em}
.mg .mg-boost .bar{height:14px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.2);overflow:hidden}
.mg .mg-boost .bar b{display:block;height:100%;width:50%;background:linear-gradient(90deg,var(--c),#fff);box-shadow:0 0 14px var(--c);border-radius:99px}
.mg .mg-boost.spark span::after{content:"  ✦ FUNKENFLUG";color:#ffe066}
.mg .mg-boost.on .bar{border-color:#fff}
.mg .mg-map{position:absolute;right:14px;top:14px;width:170px;height:170px;border-radius:16px;background:rgba(8,12,34,.55);border:1px solid rgba(255,255,255,.18)}
.mg .mg-touch{position:absolute;bottom:22px;width:96px;height:96px;border-radius:50%;border:2px solid rgba(255,255,255,.35);background:rgba(30,50,110,.6);
  display:grid;place-items:center;font-family:Unbounded,sans-serif;font-weight:700;font-size:26px;pointer-events:auto;touch-action:none;color:#fff;user-select:none;-webkit-user-select:none}
.mg .mg-touch.l{left:18px} .mg .mg-touch.r{left:128px}
.mg .mg-touch.b{right:20px;width:110px;height:110px;font-size:14px;background:radial-gradient(circle at 50% 35%,rgba(78,242,255,.75),rgba(30,60,140,.8))}
.mg .mg-touch:active{transform:scale(.94)}
@media (max-width:700px){ .mg .mg-top{top:64px} .mg .mg-chip{font-size:11px;padding:3px 8px} .mg .mg-help{display:none} .mg .mg-map{width:110px;height:110px} .mg .mg-boost{width:150px} }
@media (pointer:coarse){ .mg .mg-help{display:none} .mg .mg-boosts{bottom:140px} }
`;

const MOOD = {
  calm:new THREE.Color(0.25,1.1,1.6),     // Start: Cyan
  hot:new THREE.Color(1.7,0.45,0.35),     // Ring schrumpft: Rot-Orange
  gold:new THREE.Color(1.8,1.25,0.3),     // Finale (2 übrig)
};

// ---------- Das Minispiel ----------
export class BikeLine {
  constructor({ getVolume }={}){
    this.arena = buildArena();
    this.scene = this.arena.scene;
    this.audio = new RideMusic(getVolume);
    this.players = []; this.fx = [];
    this.keys = new Set();
    this.touch = { l:false, r:false, b:false };
    this.grid = new Map();
    this.occ = new Uint8Array(GN*GN); this.seen = new Uint32Array(GN*GN); this.stamp = 1; this.queue = new Int32Array(GN*GN);
    this.camPos = V(0, 40, 30); this.camLook = V(0, 0, 0);
    this._v = V(0,0,0); this._w = V(0,0,0);
   
    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea')) return;
      if(this.phase==='end' && e.target.closest?.('button')) return;
      const k = e.code;
      if(e.type==='keydown'){
        if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(k) && this.active) e.preventDefault();
        this.keys.add(k);
      } else this.keys.delete(k);
    };
    this._onBlur = ()=>this.keys.clear();
    // Umschauen mit der Maus (Third Person): Bewegung reicht, kein Klick nötig; am Bildrand dreht die Kamera weiter.
    // Klick ins Bild fängt den Zeiger (dann unbegrenzt drehen). Nach 1,5 s ohne Mausbewegung schwenkt sie langsam zurück hinter das Motorrad.
    this.lookYaw = 0; this.lookPitch = 0; this._mouseT = -99;
    // Mausrad (Handy: zwei Finger): von der Ego-Perspektive bis 34 m hinter der Figur
    this.zoom = createZoom({ key:'bikeline', start:7.6, max:34, aktiv:()=>this.active && this._thirdActive() });
    this._onMouse = e=>{
      if(!this.active || e.target.closest?.('button,select,input,.mg-touch,#setup,.mgc')) return;
      if(e.type==='mousemove'){
        this._mx = e.clientX/innerWidth;
        const mx = THREE.MathUtils.clamp(e.movementX, -120, 120), my = THREE.MathUtils.clamp(e.movementY, -120, 120);
        if(mx || my){
          this.lookYaw -= mx*0.0035; this.lookPitch = THREE.MathUtils.clamp(this.lookPitch + my*0.0025, -0.25, 0.9);
          this._mouseT = this.t;
        }
        return;
      }
      if(e.button!==0 || !this._thirdActive() || document.pointerLockElement) return;
      try{ const el = document.body; const r = el.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ el.requestPointerLock(); }catch(e2){} }); }catch(err){}
    };
    this.active = false;
  }

  _me(){ return this.players.find(q=>q.m.human===0); }
  _thirdActive(){ return !this.players.some(q=>q.m.human===1) && !!this._me(); }
  /** Wem die Kamera folgt: dem eigenen Motorrad, nach dem Crash einem, der noch fährt */
  _ziel(){
    const me = this._me(); if(me.alive || me.outT > this.t - 1.6){ this._folge = null; return me; }
    if(!this._folge?.alive){ const l = this.players.filter(q=>q.alive); if(l.length) this._folge = l[(Math.random()*l.length)|0]; }
    return this._folge || me;
  }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', onFinish, onAgain, onExit }){
    this.stop();
    this.onFinish = onFinish; this.onAgain = onAgain; this.onExit = onExit;
    this.level = BOT_LEVEL[difficulty] || BOT_LEVEL.normal;
    this.diff = difficulty;
    this.active = true; this.t = 0; this.raceT = 0; this.acc = 0;
    this.phase = 'intro'; this.phaseT = 0; this._resultShown = false;
    this.out = []; this.grid.clear(); this.occ.fill(0);
    this.audio.resume();
    document.activeElement?.blur?.();
    this._buildHud();
    const order = players.slice(0, 8), n = order.length;
    this.nx = nxRoot(); zeitlupeAus(); this.runde = 1; this.runden = neu('B1') ? RUNDEN : 1; this.kugeln = []; this.kugelT = 3;
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>({ x:p.pos.x, y:3.2, z:p.pos.z }), sichtbar:p=>p.alive, still:()=>true });
    this.R = arenaRadius(n); this.ring = this.R; this.shrinkAt = neu('B1') ? 15 + n*2 : 22 + n*3; this.shrinking = false; this.finalMood = false;
    this.arena.setRing(this.ring, 0); this.arena.setSize(this.R); this.arena.setMood(MOOD.calm);
    this.audio.level = 0;
    const rs = this.R*0.62;
    this.players = order.map((m,i)=>{
      const a = i/n*Math.PI*2 + Math.PI/2;
      const pos = V(Math.cos(a)*rs, 0, Math.sin(a)*rs);
      // Startrichtung: tangential mit deutlichem Dreh nach innen (alle gleich herum)
      const h = Math.atan2(-Math.cos(a), -Math.sin(a)) - (Math.PI/2 - START_IN);
      const bike = buildBike(m.color);
      bike.group.position.copy(pos); bike.group.rotation.y = h; bike.group.scale.setScalar(0.001);
      this.scene.add(bike.group);
      const c = createCharacter(m.color); bike.rider.add(c.root); c.setSkin(m.skin);
      const trail = buildTrail(m.color); this.scene.add(trail.mesh);
      const tag = document.createElement('div'); tag.className = 'mg-tag' + (hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color);
      const dot = document.createElement('i'); const nm = document.createElement('span'); nm.textContent = m.name; chip.append(dot, nm); this.hud.chips.append(chip);
      return {
        i, m, c, bike, trail, tag, chip, bot:m.human==null,
        alive:true, pos, h, steer:0, speed:SPEED, energy:0.6, boosting:false, near:false, show:0,
        outT:-99, dist:0, lean:0, bones:null, boneCheck:0,
        ai:{ t:Math.random()*0.2, steer:0, boost:false, hand:Math.random()<0.5 ? -1 : 1 },
        geist:0, punkte:0, siege:0, st:{ dist:0, cuts:0, close:0, boosts:0, kugeln:0 },
      };
    });
    // Boost-Anzeigen für Menschen
    for(const p of this.players) if(hier(p)){
      const b = document.createElement('div'); b.className = 'mg-boost'; b.style.setProperty('--c', p.m.color);
      const s = document.createElement('span'); s.textContent = p.m.human===1 ? 'BOOST · Spieler 2' : 'BOOST'; const bar = document.createElement('div'); bar.className = 'bar'; const fill = document.createElement('b'); bar.append(fill);
      b.append(s, bar); this.hud.boosts.append(b); p.ui = { b, fill };
    }
    this.players.forEach((p,i)=>setTimeout(()=>{ if(!this.active) return; this._beam(p.pos, p.m.color); p.c.show(); p.showing = true; }, 250 + i*160));

    this._abort = new AbortController();
    const humans = this.players.filter(p=>p.m.human!=null).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human }));
    showIntro({
      title:'Bike Cut', tagline:'Licht-Motorräder hoch über der Stadt · ' + (neu('B1') ? `${RUNDEN} Runden, wer länger fährt, sammelt mehr Punkte` : 'wer zuletzt fährt, gewinnt'), accent:'#4ef2ff',
      rules:[
        { title:'🏍️ Immer in Fahrt', text:'Bremsen gibt es nicht. Du kannst nur lenken und boosten.' },
        { title:'🌈 Lichtspur', text:'Dein Motorrad zieht eine Wand in deiner Farbe. Jede Spur ist tödlich, auch deine eigene.' },
        { title:'✂️ Abschneiden', text:'Fahr den anderen vor die Nase, bis sie keinen Platz mehr haben.' },
        { title:'✦ Funkenflug', text:'Knapp an einer Spur entlang lädt deinen Boost dreimal so schnell.' },
        ...(neu('B2') ? [{ title:'🔮 Kugeln', text:'⚡ voller Boost · 👻 kurz durch Spuren fahren · 💥 Spuren in der Nähe weg.' }] : []),
      ],
      controls:[['A / D','Lenken'],['Leertaste / W','Boost'],['Maus','Umschauen'],['Mausrad','Zoom bis Ego'],['Pfeile + Enter','Spieler 2']],
      touchControls:[['◀ ▶','Lenken'],['BOOST','Boost']],
      humans, botCount:this.players.length - humans.length,
      signal:this._abort.signal,
    }).then(()=>{ if(this.active && this.phase==='intro') this._go(); });
    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey); addEventListener('blur', this._onBlur);
    addEventListener('mousedown', this._onMouse); addEventListener('mousemove', this._onMouse);
    this.lookYaw = 0; this.lookPitch = 0; this._mx = null;
    this.zoom.an();
    const me = this._me(); this.camYaw = me ? me.h : 0;
    this._status(`${n} Fahrer · Feld ${this.R*2} × ${this.R*2} m`);
  }

  stop(){
    this.audio.kill();
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null; zeitlupeAus(); this.kugeln?.forEach(q=>this._kugelWeg(q)); this.kugeln = [];
    if(!this.active && !this.players.length) return;
    this.active = false;
    this.zoom.aus(); this._folge = null;
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey); removeEventListener('blur', this._onBlur);
    removeEventListener('mousedown', this._onMouse); removeEventListener('mousemove', this._onMouse);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this.players.forEach(p=>{
      p.bike.group.parent?.remove(p.bike.group); p.bike.materials.forEach(m=>m.dispose());
      p.trail.mesh.parent?.remove(p.trail.mesh); p.trail.geo.dispose(); p.trail.mat.dispose(); p.trail.strips.forEach(x=>{ x.geo.dispose(); x.mat.dispose(); });
    });
    this._abort?.abort(); this.pod?.close(); this.pod = null;
    this.players = []; this.grid.clear();
    this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.dispose?.(); }); this.fx = [];
    this.hud?.root.remove(); this.hud = null;
    clearTimeout(this._bannerT);
    this.keys.clear();
  }

  _buildHud(){
    if(!document.getElementById('mg-css-bikeline')){ const st = document.createElement('style'); st.id = 'mg-css-bikeline'; st.textContent = CSS; document.head.append(st); }
    const root = document.createElement('div'); root.className = 'mg';
    root.innerHTML = `<div class="mg-tags"></div>
      <div class="mg-top"><div class="mg-title">Bike Cut</div><div class="mg-chips"></div><div class="mg-status"></div></div>
      <canvas class="mg-map" width="340" height="340"></canvas>
      <div class="mg-flash"></div>
      <div class="mg-banner hidden"></div>
      <div class="mg-boosts"></div>
      <div class="mg-help">Lenken: A / D · Boost: Leertaste oder W · Maus: umschauen · Mausrad: Zoom<br>2. Spieler: Pfeiltasten ← → · Boost: ↑ oder Enter</div>`;
    document.body.append(root);
    const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.mg-tags'), chips:q('.mg-chips'), status:q('.mg-status'), banner:q('.mg-banner'), flash:q('.mg-flash'), boosts:q('.mg-boosts'), map:q('.mg-map') };
    this.hud.mapCtx = this.hud.map.getContext('2d');
    if(matchMedia('(pointer:coarse)').matches) this._buildTouch(root);
  }
  _buildTouch(root){
    const mk = (cls, label, key)=>{
      const b = document.createElement('div'); b.className = 'mg-touch ' + cls; b.textContent = label;
      const on = e=>{ e.preventDefault(); this.touch[key] = true; }, off = ()=>{ this.touch[key] = false; };
      b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
      root.append(b);
    };
    mk('l', '◀', 'l'); mk('r', '▶', 'r'); mk('b', 'BOOST', 'b');
  }
  _status(text, hot=false){ if(!this.hud) return; if(this.hud.status.textContent!==text) this.hud.status.textContent = text; this.hud.status.classList.toggle('hot', hot); }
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

  // ---------- Ablauf ----------
  _go(){
    this.phase = 'race'; this.phaseT = 0; this.raceT = 0;
    for(const p of this.players){ this._pushPoint(p, true); }
    this.audio.start();
    this._banner('Los!', null, 700);
    announce('Bike Cut – los!');
  }

  update(dt, camera){
    if(!this.active) return;
    dt = spielZeit(dt);
    this.t += dt; this.phaseT += dt;
    this.audio.update();
    this.arena.update(this.t, dt);
    this._spurenWeg();
    if(this.phase==='race'){
      this.raceT += dt;
      this.acc += dt;
      let steps = 0;
      while(this.acc >= STEP && steps < 12){ this._step(STEP); this.acc -= STEP; steps++; }
      if(steps>=12) this.acc = 0;
      this._ringLogic(dt);
      this._kugelnStep(dt);
    }
    if(this.phase==='pause' || this.phase==='bereit') this._zwischen(dt);
    this._updateVisuals(dt);
    this.emotes?.update(dt);
    if(this.pod) this.pod.update(dt);
    if(!this.pod || !isPodiumActive()) this._updateCamera(dt, camera);
    this._drawMap();
  }

  _ringLogic(dt){
    const alive = this._alive().length;
    if(!this.shrinking && this.raceT >= this.shrinkAt){
      this.shrinking = true; this.audio.level = 1; this.audio.warn();
      this.arena.setMood(MOOD.hot);
      this._banner('Das Feld schrumpft!', 'Bleib in der Mitte', 1800);
      announce('Das Feld schrumpft!');
    }
    if(this.shrinking && this.ring > RING_MIN){ this.ring = Math.max(RING_MIN, this.ring - dt*0.55); }
    if(alive===2 && !this.finalMood && this.players.length>2){
      this.finalMood = true; this.audio.level = 2; this.arena.setMood(MOOD.gold);
      const [a,b] = this._alive(); this._banner(this.runden>1 ? 'Duell!' : 'Finale!', `${a.m.name} gegen ${b.m.name}`, 1600);
      announce('Finale!');
    }
    this.arena.setRing(this.ring, this.shrinking ? 1 : 0);
    if(this.phase==='race'){
      const left = Math.max(0, Math.ceil(this.shrinkAt - this.raceT));
      const rd = this.runden>1 ? `Runde ${this.runde}/${this.runden} · ` : '';
      this._status(rd + (this.shrinking ? `${alive} auf der Bahn · Feld schrumpft!` : `${alive} auf der Bahn · Feld schrumpft in ${left} s`), this.shrinking);
    }
  }
  // ---------- Runden (B1) ----------
  _punkteVergeben(){
    const alive = this._alive(), n = this.players.length, reihe = [...alive, ...this.out.slice().reverse()];
    reihe.forEach((p,i)=>{ p.plus = (n-1-i) + (i===0 && alive.length ? 1 : 0) + (neu('B3') ? p.schnitt||0 : 0); p.punkte += p.plus; if(i===0 && alive.length) p.siege++; });
  }
  _tabelle(){
    const zwei = this.players.some(q=>q.m.human===1);
    return zeigeTafel({ root:this.nx, titel:'Punktestand', runde:this.runde, runden:this.runden, farbe:'#4ef2ff',
      zeilen:this.players.slice().sort((a,b)=>b.punkte-a.punkte).map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, ich:hier(p) && (zwei ? 'P'+(p.m.human+1) : true), vorher:p.punkte-p.plus, plus:p.plus, punkte:p.punkte })) });
  }
  _zwischen(){
    if(this.phase==='pause'){
      if(this.phaseT>1.3 && !this._tab){ this._hideBanner(); this._tab = this._tabelle(); }
      if(this.phaseT>1.3+PAUSE_T){ this._tab?.remove(); this._tab = null; this._neueRunde(); }
      return;
    }
    // kurzer Countdown
    const n = 3 - Math.floor(this.phaseT/0.7);
    if(n!==this._zahl){ this._zahl = n; if(n>0){ this._banner(String(n), null, 650); sounds.count(false); } else { sounds.count(true); this._go(); } }
  }
  _neueRunde(){
    this.runde++; this.phase = 'bereit'; this.phaseT = 0; this._zahl = 4;
    this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.dispose?.(); }); this.fx = [];
    this.kugeln.forEach(q=>this._kugelWeg(q)); this.kugeln = []; this.kugelT = 2.5;
    this.out = []; this.grid.clear(); this.occ.fill(0); this.acc = 0; this.raceT = 0;
    this.ring = this.R; this.shrinking = false; this.finalMood = false; this.audio.level = 0;
    this.arena.setRing(this.ring, 0); this.arena.setMood(MOOD.calm); this.lookYaw = 0; this.lookPitch = 0;
    const n = this.players.length, rs = this.R*0.62, dreh = this.runde*1.1, rum = this.runde%2 ? 1 : -1;   // jede Runde andere Startplätze und Fahrtrichtung
    this.players.forEach((p,i)=>{
      const a = i/n*Math.PI*2 + Math.PI/2 + dreh;
      p.pos.set(Math.cos(a)*rs, 0, Math.sin(a)*rs); p.h = Math.atan2(-Math.cos(a), -Math.sin(a)) - (Math.PI/2 - START_IN)*rum;
      Object.assign(p, { alive:true, steer:0, speed:SPEED, energy:0.6, boosting:false, near:false, show:0, showing:true, outT:-99, lean:0, geist:0, schnitt:0 });
      p.ai.t = Math.random()*0.2; p.ai.steer = 0; p.ai.boost = false; p.ai.hand = -p.ai.hand;
      trailNeu(p.trail); p.bike.group.visible = true; p.bike.group.scale.setScalar(0.001);
      p.chip.classList.remove('out'); this._beam(p.pos, p.m.color);
    });
    const me = this._me(); if(me) this.camYaw = me.h;
    this._status(`Runde ${this.runde} von ${this.runden}`);
  }
  // ---------- Kugeln (B2) ----------
  _kugelWeg(q){ q.obj.parent?.remove(q.obj); q.mats.forEach(m=>{ m.map?.dispose(); m.dispose(); }); }
  _kugelnStep(dt){
    for(const p of this.players) if(p.geist>0){
      p.geist -= dt;
      // nicht mitten in einer Spur wieder fest werden (höchstens 0,8 s Verlängerung)
      if(p.geist<=0 && p.alive && (p.geistPlus||0)<0.8 && this._nearest(p.pos.x + Math.sin(p.h)*NOSE, p.pos.z + Math.cos(p.h)*NOSE, NEAR, p) < 1.0){ p.geist = 0.05; p.geistPlus = (p.geistPlus||0) + 0.05; }
    }
    if(!neu('B2')) return;
    this.kugelT -= dt;
    if(this.kugelT<=0 && this.kugeln.length<KUGEL_MAX){
      this.kugelT = KUGEL_ALLE*(0.7+Math.random()*0.6);
      for(let v=0;v<14;v++){
        const r = this.ring-4, x = (Math.random()*2-1)*r, z = (Math.random()*2-1)*r;
        if(r<0 || this._nearest(x, z, 3, null)<2.2 || this.kugeln.some(q=>Math.hypot(q.x-x,q.z-z)<7) || this._alive().some(p=>Math.hypot(p.pos.x-x,p.pos.z-z)<7)) continue;
        const u = Math.random(), art = u<0.42 ? 'boost' : u<0.74 ? 'geist' : 'weg', K = KUGELN[art];
        const obj = new THREE.Group(); obj.position.set(x, 1.15, z);
        const m1 = new THREE.MeshBasicMaterial({ color:new THREE.Color(K.c).multiplyScalar(1.5), transparent:true, opacity:0.16, depthWrite:false, blending:THREE.AdditiveBlending });
        const m2 = new THREE.SpriteMaterial({ map:canvasTex(128,128,g=>{ g.font = '92px "Noto Color Emoji","Apple Color Emoji","Segoe UI Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(K.e, 64, 72); }), depthWrite:false });
        const m3 = new THREE.MeshBasicMaterial({ color:new THREE.Color(K.c).multiplyScalar(2.2), transparent:true, opacity:0.8, depthWrite:false });
        const m4 = new THREE.MeshBasicMaterial({ color:new THREE.Color(K.c).multiplyScalar(1.6), transparent:true, opacity:0.1, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending });
        const G = this._kugelGeo || (this._kugelGeo = { b:new THREE.SphereGeometry(0.95, 24, 16), r:new THREE.RingGeometry(1.25, 1.5, 40), s:new THREE.CylinderGeometry(0.5, 0.9, 7, 20, 1, true) });
        const b = new THREE.Mesh(G.b, m1), s = new THREE.Sprite(m2), rg = new THREE.Mesh(G.r, m3), st = new THREE.Mesh(G.s, m4); s.scale.setScalar(1.9); s.renderOrder = 5; rg.rotation.x = -Math.PI/2; rg.position.y = -1.1; st.position.y = 2.4;
        obj.add(b, s, rg, st); obj.scale.setScalar(0.01); this.scene.add(obj);
        this.kugeln.push({ x, z, art, obj, mats:[m1,m2,m3,m4], t:0 }); break;
      }
    }
    for(let i=this.kugeln.length-1;i>=0;i--){
      const q = this.kugeln[i]; q.t += dt; q.obj.scale.setScalar(Math.max(0.01, easeOutBack(Math.min(1, q.t*2.5)))); q.obj.position.y = 1.15 + Math.sin(this.t*3 + i)*0.12;
      let weg = eck(q.x, q.z) > this.ring-1.2;
      for(const p of this._alive()) if(!weg && Math.hypot(p.pos.x-q.x, p.pos.z-q.z) < KUGEL_R){ weg = true; this._nimmKugel(p, q); }
      if(weg){ this._kugelWeg(q); this.kugeln.splice(i,1); }
    }
  }
  _nimmKugel(p, q){
    const K = KUGELN[q.art]; p.st.kugeln++;
    if(q.art==='boost') p.energy = 1;
    else if(q.art==='geist'){ p.geist = GEIST_T; p.geistPlus = 0; }
    else {
      for(const o of this.players){ const tr = o.trail; if(tr.gone) continue; for(let i=1;i<tr.n;i++) if(Math.hypot(tr.xs[i]-p.pos.x, tr.zs[i]-p.pos.z) < WEG_R) trailWeg(tr, i); }
      this._rebuildOcc();
      const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({ color:new THREE.Color(K.c).multiplyScalar(2.4), transparent:true, side:THREE.DoubleSide, depthWrite:false })); m.rotation.x = -Math.PI/2; m.position.set(p.pos.x, 0.3, p.pos.z); this.scene.add(m);
      this.fx.push({ obj:m, t:0, life:0.55, update:f=>{ const u = f.t/f.life; m.scale.setScalar(1 + u*(WEG_R-1)); m.material.opacity = 1-u; }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
    }
    this._sparkle(V(q.x, 0.8, q.z), K.c, 14, 0.8);
    if(hier(p)){ this.audio.kugel?.(); this._banner(`${K.e} ${K.t}`, null, 900); }
  }
  _alive(){ return this.players.filter(p=>p.alive); }

  // ---------- Eingaben ----------
  _humanInput(p){
    const K = this.keys, solo = !this.players.some(o=>o.m.human===1);
    let l, r, b;
    if(p.m.human===0){
      l = K.has('KeyA') || (solo && K.has('ArrowLeft')) || this.touch.l;
      r = K.has('KeyD') || (solo && K.has('ArrowRight')) || this.touch.r;
      b = K.has('Space') || K.has('KeyW') || (solo && (K.has('ArrowUp') || K.has('Enter'))) || this.touch.b;
    } else {
      l = K.has('ArrowLeft'); r = K.has('ArrowRight'); b = K.has('ArrowUp') || K.has('Enter') || K.has('NumpadEnter');
    }
    return { steer:(l?1:0) - (r?1:0), boost:b };
  }

  // Bot: probiert mehrere Lenkwinkel aus und schaut, wie weit er jeweils frei fahren kann
  // Erst `commit` Meter mit diesem Lenkwinkel, danach geradeaus – so misst der Bot, wie viel Platz in dieser Richtung ist.
  _probe(p, steer, len, speed, commit=3.5){
    let x = p.pos.x, z = p.pos.z, h = p.h;
    const ds = 0.6, turn = steer*TURN*ds/speed, rr = this.ring - 1.1;
    for(let s=ds; s<=len; s+=ds){
      if(s <= commit) h += turn;
      x += Math.sin(h)*ds; z += Math.cos(h)*ds;
      if(s <= commit + 2.5){ this._px = x + Math.sin(h)*1.5; this._pz = z + Math.cos(h)*1.5; }
      const fx = x + Math.sin(h)*NOSE, fz = z + Math.cos(h)*NOSE;
      if(eck(fx, fz) > rr) return s;
      if(!(p.geist > s/speed + 0.3) && this._nearest(fx, fz, 0.75, p) < 0.75) return s;
      // andere Motorräder: wo sind sie ungefähr, wenn ich hier ankomme?
      const tt = s/speed;
      for(const o of this.players){
        if(o===p || !o.alive) continue;
        const ox = o.pos.x + Math.sin(o.h)*o.speed*tt, oz = o.pos.z + Math.cos(o.h)*o.speed*tt;
        if((ox-x)*(ox-x) + (oz-z)*(oz-z) < 6.25) return s;
      }
    }
    return len;
  }
  _botInput(p, dt){
    const ai = p.ai, L = this.level;
    ai.t -= dt;
    if(ai.t <= 0){
      ai.t = L.think*(0.8 + Math.random()*0.4);
      if(Math.random() < L.mistake){ return { steer:ai.steer, boost:ai.boost }; }   // träumt kurz
      // [Lenkwinkel, wie lange eingeschlagen bleibt] – die langen Varianten sind Wenden
      const cand = [[-1,7],[-1,3.5],[-0.5,3],[0,0],[0.5,3],[1,3.5],[1,7]], look = Math.min(L.look, this.ring*0.5) * (p.boosting ? 1.3 : 1);
      // Ziel zum Abschneiden: ein Punkt vor dem nächsten Gegner
      let target = null;
      if(L.aggro>0){
        let bd = 11;
        for(const o of this.players){ if(o===p || !o.alive) continue; const d = o.pos.distanceTo(p.pos); if(d<bd){ bd = d; target = o; } }
      }
      let best = 0, bs = -Infinity, freeBest = 0;
      for(const [s, commit] of cand){
        this._px = p.pos.x; this._pz = p.pos.z;
        const free = this._probe(p, s, look, p.speed, commit);
        // Fläche, die von dort aus noch erreichbar ist (gegen Sackgassen)
        const space = free > 2.5 ? this._space(this._px, this._pz, SPACE)/SPACE : 0;
        let score = free*0.7 + space*14 + (Math.random()-0.5)*L.noise - Math.abs(s)*0.9 - Math.abs(s - ai.steer)*0.2 - (commit>5 ? 1.5 : 0) + s*ai.hand*0.35;
        const hh2 = p.h + s*commit/4, ex = p.pos.x + Math.sin(hh2)*6, ez = p.pos.z + Math.cos(hh2)*6;
        // Abschneiden: nur wenn genug Platz ist und der Gegner neben/vor mir fährt (nicht frontal)
        if(target && free >= look*0.95){
          const tx = target.pos.x + Math.sin(target.h)*7, tz = target.pos.z + Math.cos(target.h)*7;
          const want = Math.atan2(tx - p.pos.x, tz - p.pos.z);
          const same = Math.cos(target.h - p.h);
          // wie weit bin ich in seiner Fahrtrichtung vor ihm? (≥ -1 m = gleichauf oder vorn)
          const ahead = (p.pos.x - target.pos.x)*Math.sin(target.h) + (p.pos.z - target.pos.z)*Math.cos(target.h);
          if(same > 0.5 && ahead > -1 && p.pos.distanceTo(target.pos) < 11) score += Math.cos(want - hh2)*2.5*L.aggro;
        }
        // Gedränge meiden: Abstand des Zielpunkts zu den anderen Motorrädern
        let crowd = 12;
        for(const o of this.players){ if(o===p || !o.alive) continue; crowd = Math.min(crowd, Math.hypot(o.pos.x + Math.sin(o.h)*6 - ex, o.pos.z + Math.cos(o.h)*6 - ez)); }
        score += crowd*0.25*(1 - L.aggro*0.5);
        // lieber Richtung Mitte, wenn der Ring klein wird
        const rr = eck(ex, ez)/this.ring, ecke = Math.hypot(ex, ez)/this.ring;
        score -= Math.max(0, rr - 0.7)*12 + (this.shrinking ? rr*3 : 0) + Math.max(0, ecke - 1)*8;   // Ecken sind Fallen
        // Kugel in der Nähe? Hinfahren, wenn der Weg frei ist
        if(free > 6) for(const q of this.kugeln){ const dx = q.x-p.pos.x, dz = q.z-p.pos.z, d = Math.hypot(dx,dz); if(d<16) score += Math.max(0, Math.cos(Math.atan2(dx,dz) - (p.h + s*Math.min(commit,3.5)/4)))*(16-d)*0.16*(0.4+L.boost); }
        if(score > bs){ bs = score; best = s; freeBest = free; }
      }
      ai.steer = best;
      ai.boost = p.energy > 0.35 && freeBest >= look*0.95 && best===0 && Math.random() < L.boost && (!!target || p.energy > 0.9);
    }
    return { steer:ai.steer, boost:ai.boost };
  }

  // ---------- Physik ----------
  _key(cx, cz){ return (cx+512)*1024 + (cz+512); }
  _mark(ax, az, bx, bz){
    const n = Math.max(1, Math.ceil(Math.hypot(bx-ax, bz-az)/0.4));
    for(let k=0;k<=n;k++){
      const x = ax + (bx-ax)*k/n, z = az + (bz-az)*k/n;
      const cx = Math.floor((x-O0)/OC), cz = Math.floor((z-O0)/OC);
      if(cx>=0 && cz>=0 && cx<GN && cz<GN) this.occ[cz*GN+cx] = 1;
    }
  }
  _rebuildOcc(){
    this.occ.fill(0);
    for(const p of this.players){ const tr = p.trail; if(tr.gone) continue; for(let i=1;i<tr.n;i++) if(!tr.weg[i]) this._mark(tr.xs[i-1], tr.zs[i-1], tr.xs[i], tr.zs[i]); }
  }
  /** Wie viel freie Fläche (Rasterzellen, höchstens limit) ist von (x,z) aus erreichbar? */
  _space(x, z, limit){
    const cx0 = Math.floor((x-O0)/OC), cz0 = Math.floor((z-O0)/OC);
    if(cx0<0 || cz0<0 || cx0>=GN || cz0>=GN) return 0;
    const st = ++this.stamp, seen = this.seen, occ = this.occ, q = this.queue, rr = this.ring-0.9;
    let head = 0, tail = 0, cnt = 0;
    const ok = (cx, cz)=>{
      if(cx<0 || cz<0 || cx>=GN || cz>=GN) return false;
      const k = cz*GN+cx; if(seen[k]===st || occ[k]) return false;
      const wx = O0 + (cx+0.5)*OC, wz = O0 + (cz+0.5)*OC; if(eck(wx, wz) > rr) return false;
      seen[k] = st; return true;
    };
    // Startzelle belegt (z. B. weil man knapp neben einer Spur fährt)? Dann eine freie Nachbarzelle nehmen.
    let start = -1;
    for(const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]) if(ok(cx0+dx, cz0+dz)){ start = (cz0+dz)*GN + cx0+dx; break; }
    if(start<0) return 0;
    q[tail++] = start;
    while(head<tail && cnt<limit){
      const k = q[head++]; cnt++;
      const cx = k%GN, cz = (k/GN)|0;
      if(ok(cx+1,cz)) q[tail++] = cz*GN+cx+1;
      if(ok(cx-1,cz)) q[tail++] = cz*GN+cx-1;
      if(ok(cx,cz+1)) q[tail++] = (cz+1)*GN+cx;
      if(ok(cx,cz-1)) q[tail++] = (cz-1)*GN+cx;
    }
    return cnt;
  }
  _insert(p, i){
    const tr = p.trail, ax = tr.xs[i-1], az = tr.zs[i-1], bx = tr.xs[i], bz = tr.zs[i];
    this._mark(ax, az, bx, bz);
    const x0 = Math.floor(Math.min(ax,bx)/CELL), x1 = Math.floor(Math.max(ax,bx)/CELL), z0 = Math.floor(Math.min(az,bz)/CELL), z1 = Math.floor(Math.max(az,bz)/CELL);
    for(let cx=x0; cx<=x1; cx++) for(let cz=z0; cz<=z1; cz++){
      const k = this._key(cx, cz); let a = this.grid.get(k); if(!a){ a = []; this.grid.set(k, a); } a.push(p.i, i);
    }
  }
  /** Kleinster Abstand von (x,z) zu einer Spur innerhalb r. Merkt sich den Besitzer in this._hitOwner. */
  _nearest(x, z, r, self){
    let best = Infinity; this._hitOwner = null;
    const x0 = Math.floor((x-r)/CELL), x1 = Math.floor((x+r)/CELL), z0 = Math.floor((z-r)/CELL), z1 = Math.floor((z+r)/CELL);
    for(let cx=x0; cx<=x1; cx++) for(let cz=z0; cz<=z1; cz++){
      const a = this.grid.get(this._key(cx, cz)); if(!a) continue;
      for(let j=0;j<a.length;j+=2){
        const o = this.players[a[j]], i = a[j+1], tr = o.trail;
        if(tr.gone || tr.weg[i]) continue;
        if(o===self && i > tr.n - 1 - SELF_SKIP) continue;
        const d = segDist(x, z, tr.xs[i-1], tr.zs[i-1], tr.xs[i], tr.zs[i]);
        if(d < best){ best = d; this._hitOwner = o; }
      }
    }
    // offenes Spurstück zwischen letztem Punkt und Motorrad der anderen
    for(const o of this.players){
      if(o===self || !o.alive || o.trail.n===0) continue;
      const tr = o.trail, lx = tr.xs[tr.n-1], lz = tr.zs[tr.n-1];
      const rx = o.pos.x - Math.sin(o.h)*TAIL, rz = o.pos.z - Math.cos(o.h)*TAIL;
      const d = segDist(x, z, lx, lz, rx, rz);
      if(d < best){ best = d; this._hitOwner = o; }
    }
    return best;
  }
  _pushPoint(p, first=false){
    const tr = p.trail; if(tr.n >= MAXP) return;
    const rx = p.pos.x - Math.sin(p.h)*TAIL, rz = p.pos.z - Math.cos(p.h)*TAIL;
    if(!first){ tr.len += Math.hypot(rx - tr.xs[tr.n-1], rz - tr.zs[tr.n-1]); }
    tr.xs[tr.n] = rx; tr.zs[tr.n] = rz; trailSet(tr, tr.n, rx, rz, tr.len, Math.sin(p.h), Math.cos(p.h)); tr.n++;
    if(tr.n>=2) this._insert(p, tr.n-1);
  }
  _step(dt){
    for(const p of this.players){
      if(!p.alive) continue;
      const inp = p.bot ? this._botInput(p, dt) : this._humanInput(p);
      p.steer += (inp.steer - p.steer)*Math.min(1, dt*(p.bot ? 9 : 12));
      const wasBoost = p.boosting;
      p.boosting = inp.boost && p.energy > 0.02;
      if(p.boosting){ p.energy = Math.max(0, p.energy - dt*0.5); if(!wasBoost){ p.st.boosts++; if(hier(p)) this.audio.boost(); } }
      else p.energy = Math.min(1, p.energy + dt*(p.near ? 0.32 : 0.09));
      const target = p.boosting ? BOOST : SPEED;
      p.speed += (target - p.speed)*Math.min(1, dt*(p.boosting ? 5 : 2.5));
      p.h += p.steer*TURN*dt;
      p.pos.x += Math.sin(p.h)*p.speed*dt; p.pos.z += Math.cos(p.h)*p.speed*dt;
      p.st.dist += p.speed*dt;
      const tr = p.trail;
      const rx = p.pos.x - Math.sin(p.h)*TAIL, rz = p.pos.z - Math.cos(p.h)*TAIL;
      if(Math.hypot(rx - tr.xs[tr.n-1], rz - tr.zs[tr.n-1]) >= SEG) this._pushPoint(p);
    }
    // Zusammenstöße
    const crashed = [];
    for(const p of this.players){
      if(!p.alive) continue;
      const fx = p.pos.x + Math.sin(p.h)*NOSE, fz = p.pos.z + Math.cos(p.h)*NOSE;
      if(eck(fx, fz) > this.ring){ crashed.push({ p, by:null, why:'ring' }); continue; }
      const d = p.geist>0 ? Infinity : this._nearest(fx, fz, NEAR, p);
      if(d < HIT){ crashed.push({ p, by:this._hitOwner, why:'trail' }); continue; }
      const wasNear = p.near;
      p.near = d < NEAR;
      if(p.near){ p.st.close += dt; if(!wasNear && hier(p)) this.audio.spark(); }
      for(const o of this.players){
        if(o===p || !o.alive || p.geist>0 || o.geist>0) continue;
        if((p.pos.x-o.pos.x)*(p.pos.x-o.pos.x) + (p.pos.z-o.pos.z)*(p.pos.z-o.pos.z) < 1.0){ crashed.push({ p, by:o, why:'bike' }); break; }
      }
    }
    if(crashed.length){
      crashed.sort((a,b)=>a.p.st.dist - b.p.st.dist);   // gleichzeitig: wer weiter gefahren ist, kommt weiter vorn
      for(const c of crashed) this._eliminate(c.p, c.by, c.why);
      const alive = this._alive();
      if(alive.length<=1) this._end();
    }
  }
  /** Spuren der Gecrashten werden nach kurzer Zeit harmlos */
  _spurenWeg(){ for(const p of this.players) if(!p.alive && !p.trail.gone && this.t-p.outT>SPUR_T*0.45){ p.trail.gone = true; this._rebuildOcc(); } }
  _eliminate(p, by, why){
    if(!p.alive) return;
    p.alive = false; p.outT = this.t; p.boosting = false;
    this.out.push(p);
    if(by && by!==p){ by.st.cuts++; by.schnitt = (by.schnitt||0) + (why==='trail' ? 1 : 0); }
    this.emotes?.menge(0, p, 0.1); if(by && by!==p && why==='trail') this.emotes?.bot(by, 3, 0.6, 0.1);
    p.chip.classList.add('out'); p.tag.style.opacity = 0;
    this.audio.crash();
    this._explode(p);
    const me = hier(p);
    const reason = why==='ring' ? 'in die Wand gefahren' : why==='bike' ? `mit ${by?.m.name} zusammengestoßen` : by===p ? 'in die eigene Spur gefahren' : `von ${by?.m.name} abgeschnitten`;
    if(me){
      this._flash('#ff4d5e');
      if(getFx().shake) this._shake = 0.6;
      this._banner('Crash!', `${p.m.name}: ${reason}`, 1800);
    } else if(neu('B3') && by && hier(by) && why==='trail'){
      this._banner(`✂️ ${p.m.name} abgeschnitten!`, this.runden>1 ? '+1 Punkt' : null, 1500); sounds.perfect(); this._sparkle(by.pos, '#ffd23f', 12, 0.8);
    } else if(this._alive().length>1){
      this._banner(`${p.m.name} ist raus`, reason, 1100);
    }
    // Spur zerfällt (harmlos wird sie in _spurenWeg)
    const tr = p.trail;
    this.fx.push({ obj:new THREE.Group(), t:0, life:SPUR_T, update:(f)=>{ const u = f.t/f.life; trailFade(tr, 1-u, 1 - u*0.85); if(u>=0.99) tr.mesh.visible = false; } });
  }
  _end(){
    const weiter = this.runde < this.runden;
    this.phase = weiter ? 'pause' : 'end'; this.phaseT = 0;
    this.audio.stop();
    this.audio.level = 0;
    const w0 = this._alive()[0]; let w = w0;
    zeitlupe(0.9, 0.25);
    if(this.runden>1){
      this._punkteVergeben(); this._status(`Runde ${this.runde} von ${this.runden} zu Ende`);
      if(weiter){ if(w0){ this._banner(`${w0.m.name} holt Runde ${this.runde}!`, null, 1500); this._beam(w0.pos, w0.m.color); } else this._banner('Alle gecrasht!', null, 1500); return; }
      w = this.players.find(p=>p.m.id===this.ranking()[0].id);
      this._banner(`${w.m.name} gewinnt!`, `${w.punkte} Punkte aus ${this.runden} Runden`, 2200); this._confetti(w0 ? w0.pos : V(0,0,0));
    } else if(w){
      this._banner(`${w.m.name} gewinnt!`, 'Letzter auf der Bahn', 2200);
      announce('Sieg!');
      this._confetti(w.pos);
      this._beam(w.pos, w.m.color);
    } else this._banner('Unentschieden!', 'Alle gleichzeitig gecrasht', 2200);
    setTimeout(()=>{ if(this.active && this.phase==='end') this._showResult(); }, 2600);
  }

  // ---------- Darstellung ----------
  _findBones(p){
    p.boneCheck -= 1;
    if(p.bones && p.boneCheck>0) return p.bones;
    p.boneCheck = 30;
    const r = p.c.root, legL = r.getObjectByName('LegL'), legR = r.getObjectByName('LegR');
    p.bones = legL && legR ? { legL, legR, armL:r.getObjectByName('ArmL'), armR:r.getObjectByName('ArmR'), spine:r.getObjectByName('Spine'), head:r.getObjectByName('Head') } : null;
    return p.bones;
  }
  _updateVisuals(dt){
    const t = this.t;
    for(const p of this.players){
      const bk = p.bike;
      p.c.update(t, dt);
      if(p.showing && p.alive){ p.show = Math.min(1, p.show + dt*3); }
      // Fahrhaltung wie auf einer Rennmaschine: Oberkörper flach nach vorn, Kopf hoch, Arme zum Lenker,
      // Knie angezogen am Tank. Zahlen: LIEGE.*
      const bones = this._findBones(p);
      if(bones){
        const L = LIEGE, sp = bones.spine ? L.spine : 0;
        bones.legL.rotation.set(L.bein, 0, -L.knie); bones.legR.rotation.set(L.bein, 0, L.knie);
        if(bones.spine) bones.spine.rotation.set(sp, 0, -bk.lean.rotation.z*0.3);
        if(bones.head) bones.head.rotation.set(-sp*L.kopf, 0, 0);
        const armUnter = bones.armL && bones.spine && isAncestor(bones.spine, bones.armL);
        const arm = L.arm - (armUnter ? sp : 0);
        if(bones.armL) bones.armL.rotation.set(arm, 0, L.armZ);
        if(bones.armR) bones.armR.rotation.set(arm, 0, -L.armZ);
        // Figur so absenken, dass die Hüfte auf dem Sitz liegt
        bones.legL.getWorldPosition(this._v); bk.rider.worldToLocal(this._v);
        p.c.root.position.y -= this._v.y*Math.min(1, dt*10);
      }
      if(this.phase!=='end') p.c.run(false);
      if(p.alive || this.t - p.outT < 0.01){
        bk.group.position.set(p.pos.x, 0, p.pos.z);
        bk.group.rotation.y = p.h;
        const s = p.show; bk.group.scale.setScalar(Math.max(0.001, easeOutBack(s)));
        p.lean += (-p.steer*0.38*(p.speed/SPEED) - p.lean)*Math.min(1, dt*8);
        bk.lean.rotation.z = p.lean;
        bk.flame.material.opacity += ((p.boosting ? 0.85 : 0) - bk.flame.material.opacity)*Math.min(1, dt*12);
        bk.flame.scale.set(1, 1 + Math.sin(t*40)*0.15 + (p.boosting ? 0.4 : 0), 1);
        const gs = p.geist>0; if(gs!==!!p.gsAn || bk.solid!==p.gsMats){ p.gsAn = gs; p.gsMats = bk.solid; bk.solid.forEach(m=>{ m.transparent = gs; m.needsUpdate = true; }); }
        if(gs){ const o = p.geist<0.8 ? 0.35+0.35*Math.abs(Math.sin(t*16)) : 0.3; bk.solid.forEach(m=>m.opacity = o); if(Math.random()<dt*20) this._sparkle(V(p.pos.x,0.3,p.pos.z), '#9fe8ff', 1, 0.5); } else bk.solid.forEach(m=>m.opacity = 1);
        bk.glow.color.set(gs ? '#9fe8ff' : p.m.color).multiplyScalar((p.near && this.phase==='race' ? 3.4 + Math.sin(t*30) : 2.6)*(bk.glowK||1));
        // offenes Spurstück bis zum Motorrad
        const tr = p.trail;
        if(tr.n>0 && this.phase!=='intro' && this.phase!=='bereit'){
          const rx = p.pos.x - Math.sin(p.h)*TAIL, rz = p.pos.z - Math.cos(p.h)*TAIL;
          if(tr.n < MAXP){
            const extra = Math.hypot(rx - tr.xs[tr.n-1], rz - tr.zs[tr.n-1]);
            trailSet(tr, tr.n, rx, rz, tr.len + extra, Math.sin(p.h), Math.cos(p.h));
          }
          trailDraw(tr, Math.min(tr.n, MAXP-1)*6);
          tr.mat.uniforms.uHead.value = tr.len;
        }
        if(p.near && this.phase==='race' && Math.random() < dt*25) this._sparkle(V(p.pos.x - Math.sin(p.h)*0.4, 0, p.pos.z - Math.cos(p.h)*0.4), '#ffe066', 1, 0.35);
      }
      p.trail.mat.uniforms.uTime.value = t;
      if(p.ui){
        p.ui.fill.style.width = (p.energy*100).toFixed(1)+'%';
        p.ui.b.classList.toggle('spark', p.near && p.alive && this.phase==='race');
        p.ui.b.classList.toggle('on', p.boosting);
        p.ui.b.style.opacity = p.alive ? 1 : 0.35;
      }
    }
    // Motorgeräusch
    for(const p of this.players) if(p.m.human!=null) this.audio.setEngine(p.m.human, p.speed, p.alive && this.phase==='race');

    if(this.hud && this._cam){
      for(const p of this.players){
        if(!p.alive) continue;
        this._w.set(p.pos.x, 3.4, p.pos.z).project(this._cam);
        p.tag.style.left = ((this._w.x+1)/2*innerWidth)+'px'; p.tag.style.top = ((1-this._w.y)/2*innerHeight)+'px';
        const hideMe = this._thirdActive() && p.m.human===0 || this._ego===p;
        p.tag.style.opacity = (this.phase==='intro' && this.phaseT<1.2) || this._w.z>1 || hideMe ? 0 : 1;
      }
    }
    for(let i=this.fx.length-1;i>=0;i--){ const f=this.fx[i]; f.t+=dt; if(f.update(f, dt)===false || f.t>f.life){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
  }

  _drawMap(){
    const h = this.hud; if(!h) return;
    const show = this._thirdActive() && this.phase!=='end';
    h.map.style.display = show ? '' : 'none';
    if(!show) return;
    this._mapTick = (this._mapTick||0) + 1; if(this._mapTick % 2) return;
    const g = h.mapCtx, W = h.map.width, s = W/2/(this.R+1.5);
    g.clearRect(0,0,W,W);
    g.save(); g.translate(W/2, W/2);
    // Karte dreht sich nicht: Norden oben 
    g.strokeStyle = this.shrinking ? '#ff6a4d' : 'rgba(255,120,220,.9)'; g.lineWidth = 3; g.strokeRect(-this.ring*s, -this.ring*s, this.ring*2*s, this.ring*2*s);
    g.lineWidth = 2.2; g.lineJoin = 'round';
    for(const p of this.players){
      const tr = p.trail; if(tr.gone || tr.n<1) continue;
      g.strokeStyle = p.m.color; g.beginPath();
      g.moveTo(tr.xs[0]*s, tr.zs[0]*s);
      for(let i=1;i<tr.n;i+=2) tr.wegN && (tr.weg[i] || tr.weg[i-1]) ? g.moveTo(tr.xs[i]*s, tr.zs[i]*s) : g.lineTo(tr.xs[i]*s, tr.zs[i]*s);
      if(p.alive) g.lineTo(p.pos.x*s, p.pos.z*s);
      g.stroke();
    }
    for(const q of this.kugeln){ g.fillStyle = KUGELN[q.art].c; g.beginPath(); g.arc(q.x*s, q.z*s, 5, 0, Math.PI*2); g.fill(); }
    for(const p of this.players){
      if(!p.alive) continue;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(p.pos.x*s, p.pos.z*s, p.m.human===0 ? 6 : 4, 0, Math.PI*2); g.fill();
      g.fillStyle = p.m.color; g.beginPath(); g.arc(p.pos.x*s, p.pos.z*s, p.m.human===0 ? 4 : 2.6, 0, Math.PI*2); g.fill();
    }
    g.restore();
  }

  _updateCamera(dt, camera){
    this._cam = camera;
    const third = this._thirdActive();
    const weit = third ? THREE.MathUtils.clamp((this.zoom.ist-9)/8, 0, 1) : 1;   // weit draußen wird die Kuppel durchsichtig
    this.arena.setDome(0.5 - weit*0.25, 1 - weit*0.9);
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.6) : 0;
    let sx = 0, sy = 0;
    if(this._shake>0){ this._shake = Math.max(0, this._shake - dt); sx = (Math.random()-0.5)*this._shake*0.8; sy = (Math.random()-0.5)*this._shake*0.8; }
    if(third){
      const me = this._ziel(), z0 = this.zoom.update(dt), crash = !me.alive && z0<7;
      const z = crash ? 7 : z0, s = crash ? 1 : this.zoom.schulter;   // beim Crash aus der Ego-Perspektive zurückziehen
      // Ego: nur der Fahrer verschwindet, Lenker und Motorrad bleiben im Bild
      this.zoom.zeigen(me.bike.rider); this._ego = this.zoom.ego && me.alive ? me : null;
      let d = me.h - this.camYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.camYaw += d*Math.min(1, dt*(this.phase==='race' ? 5 : 2));
      // Maus am linken/rechten Rand (ohne Zeigerfang) dreht weiter
      if(!document.pointerLockElement && this._mx!=null && !this.pod){
        const e = this._mx<0.06 ? -(0.06-this._mx)/0.06 : this._mx>0.94 ? (this._mx-0.94)/0.06 : 0;
        if(e){ this.lookYaw -= e*dt*2.4; this._mouseT = this.t; }
      }
      // ohne Mausbewegung langsam zurück hinter das Motorrad
      if(this.t - this._mouseT > 1.5){ const k = Math.min(1, dt*1.6); this.lookYaw = Math.atan2(Math.sin(this.lookYaw), Math.cos(this.lookYaw))*(1-k); this.lookPitch *= 1-k; }
      const yaw = this.camYaw + this.lookYaw, pitch = this.lookPitch;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const boost = me.boosting ? 1 : 0;
      this._boostK = (this._boostK||0) + (boost - (this._boostK||0))*Math.min(1, dt*4);
      const weitB = Math.max(0, z-7.6), dist = z*(0.947 + this._boostK*0.18), back = dist*(1 - Math.max(0, pitch)*0.35) - weitB*0.2 + 0.75*(1-s);
      const hgt = (2.1 + z*0.184 + weitB*0.45 + pitch*(1.5 + z*0.6))*s + 2.05*(1-s);
      const pos = V(me.pos.x - fx*back + sx, Math.max(0.7, hgt) + intro*16 + sy, me.pos.z - fz*back);
      const look = V(me.pos.x + fx*7, (0.9 - Math.min(0, pitch)*8)*s + (0.35 - pitch*7)*(1-s), me.pos.z + fz*7);
      // In der Ego-Perspektive sitzt die Kamera fest auf dem Motorrad, sonst schwingt sie weich nach
      if(this._ego){ this.camPos.copy(pos); this.camLook.copy(look); }
      else { const k = 1 - Math.exp(-dt*(10 + (1-s)*40)); this.camPos.lerp(pos, k); this.camLook.lerp(look, k); }
      camera.position.copy(this.camPos); camera.lookAt(this.camLook);
      const fov = 64 + this._boostK*9;
      if(Math.abs(camera.fov-fov)>0.01){ camera.fov = fov; camera.updateProjectionMatrix(); }
      return;
    }
    // Nur mit zwei Menschen am selben Gerät: ganze Arena im Bild. Hochformat → weiter weg.
    this._ego = null;
    const aspect = camera.aspect || 1.6;
    const R = this.phase==='end' && this.runden===1 ? Math.max(this.ring, 14) : this.R + 2;
    const fov = 45, base = R / Math.tan(THREE.MathUtils.degToRad(fov/2)) * 1.02;
    const dist = aspect >= 1 ? base : base / aspect * 0.95;
    const look = V(0, 0, 1.5);
    const pos = V(sx, dist*0.92 + intro*20 + sy, dist*0.42 + intro*14);
    const k = 1 - Math.exp(-dt*2.5);
    this.camPos.lerp(pos, k); this.camLook.lerp(look, k);
    camera.position.copy(this.camPos); camera.lookAt(this.camLook);
    if(Math.abs(camera.fov-fov)>0.01){ camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  ranking(){
    const alive = this._alive();
    const order = [...alive, ...this.out.slice().reverse()];
    if(this.runden>1) order.sort((a,b)=>b.punkte-a.punkte || b.siege-a.siege);   // Gleichstand: wer in der letzten Runde weiter kam
    return order.map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, place:i+1, punkte:p.punkte }));
  }
  _showResult(){
    this._resultShown = true;
    const r = this.ranking();
    this.onFinish?.(r);
    if(this.nx) this.nx.style.display = 'none';
    this._hideBanner();
    for(const sel of ['.mg-top','.mg-tags','.mg-help','.mg-boosts','.mg-map']){ const e = this.hud?.root.querySelector(sel); if(e) e.style.display = 'none'; }
    this.hud?.root.querySelectorAll('.mg-touch').forEach(e=>e.style.display = 'none');
    const stats = this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, dist:p.st.dist, cuts:p.st.cuts || null, close:p.st.close, kugeln:p.st.kugeln || null }));
    const awards = pickAwards([
      { title:'✂️ Abschneider', stat:'cuts', min:1, text:v=>`${v} Gegner in die eigene Spur gelockt` },
      { title:'✦ Haarscharf', stat:'close', min:1.5, text:v=>`${v.toFixed(1).replace('.',',')} s knapp an Spuren entlang` },
      { title:'🔮 Kugelsammler', stat:'kugeln', min:2, text:v=>`${v} Kugeln eingesammelt` },
      { title:'🏍️ Kilometerfresser', stat:'dist', min:30, text:v=>`${Math.round(v)} m gefahren` },
    ], stats);
    this.arena.setDome(0.15, 0.1);
    this.pod = showPodium({ scene:this.scene, camera:this._cam, center:V(0, 13, 0), title:'Bike Cut',
      ranking:r.map(e=>({ ...e, kurz:e.name, name:this.runden>1 ? `${e.name} · ${e.punkte} P.` : e.name, skin:this.players.find(p=>p.m.id===e.id)?.m.skin })), awards, again:this.onAgain ? 'Nochmal' : '', exit:'Zurück' });
    this.pod.done.then(x=>{ if(x==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Effekte ----------
  _explode(p){
    const bk = p.bike, col = new THREE.Color(p.m.color).multiplyScalar(2.6);
    // Motorrad zerfällt in Lichtwürfel
    const N = 60, geo = new THREE.BoxGeometry(0.18, 0.18, 0.18), mat = new THREE.MeshBasicMaterial({ color:col, transparent:true });
    const im = new THREE.InstancedMesh(geo, mat, N); im.frustumCulled = false; this.scene.add(im);
    const P = [];
    for(let i=0;i<N;i++) P.push({ p:V(p.pos.x + (Math.random()-0.5)*1.2, 0.3 + Math.random()*1.6, p.pos.z + (Math.random()-0.5)*1.2), v:V((Math.random()-0.5)*9 + Math.sin(p.h)*p.speed*0.4, 2 + Math.random()*6, (Math.random()-0.5)*9 + Math.cos(p.h)*p.speed*0.4), r:Math.random()*6 });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = V(1,1,1);
    this.fx.push({ obj:im, t:0, life:1.6, update:(f,dt)=>{
      const u = f.t/f.life; mat.opacity = 1 - u; sc.setScalar(1 - u*0.7);
      P.forEach((c,i)=>{ c.v.y -= 14*dt; c.p.addScaledVector(c.v, dt); if(c.p.y<0.1){ c.p.y = 0.1; c.v.y *= -0.4; c.v.x *= 0.8; c.v.z *= 0.8; } c.r += dt*8;
        m4.compose(c.p, q.setFromEuler(e.set(c.r, c.r*0.7, 0)), sc); im.setMatrixAt(i, m4); });
      im.instanceMatrix.needsUpdate = true;
    }, dispose:()=>{ geo.dispose(); mat.dispose(); im.dispose(); } });
    // Schockwelle
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.9, 48), new THREE.MeshBasicMaterial({ color:col, transparent:true, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending }));
    ring.rotation.x = -Math.PI/2; ring.position.set(p.pos.x, 0.08, p.pos.z); this.scene.add(ring);
    this.fx.push({ obj:ring, t:0, life:0.7, update:f=>{ const u = f.t/f.life; ring.scale.setScalar(1 + u*7); ring.material.opacity = 1-u; }, dispose:()=>{ ring.geometry.dispose(); ring.material.dispose(); } });
    // Motorrad + Fahrer schrumpfen weg
    const start = bk.group.scale.x;
    this.fx.push({ obj:new THREE.Group(), t:0, life:0.35, update:f=>{ const u = Math.min(1, f.t/f.life); bk.group.scale.setScalar(Math.max(0.001, start*(1-u))); if(u>=1) bk.group.visible = false; } });
  }
  _confetti(pos){
    const N = 180, geo = new THREE.PlaneGeometry(0.16, 0.26), mat = new THREE.MeshBasicMaterial({ side:THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, mat, N); im.frustumCulled = false; this.scene.add(im);
    const cols = ['#ff5fa2','#ffd23f','#3fd0ff','#7cff6b','#b18cff','#ff8a3d'], col = new THREE.Color();
    const P = [];
    for(let i=0;i<N;i++){
      const a = Math.random()*Math.PI*2, r = Math.random()*4;
      P.push({ p:V(pos.x+Math.cos(a)*r, 6 + Math.random()*5, pos.z+Math.sin(a)*r), v:V((Math.random()-0.5)*1.2, -1.4-Math.random()*1.4, (Math.random()-0.5)*1.2), r:V(Math.random()*6, Math.random()*6, 0), w:V(2+Math.random()*6, 1+Math.random()*5, 0) });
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
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1.2,1.2,24,24,1,true), new THREE.MeshBasicMaterial({ color:c, transparent:true, opacity:0.0, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending }));
    m.position.set(pos.x, 12, pos.z); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:1.4, update:f=>{ const u=f.t/f.life; m.material.opacity = Math.sin(u*Math.PI)*0.6; m.scale.set(1-u*0.6,1,1-u*0.6); }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
  }
  _sparkle(pos, color, n=8, life=0.7){
    if(!this._sparkGeo) this._sparkGeo = new THREE.SphereGeometry(0.07, 6, 4);
    const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(color).multiplyScalar(2.5), transparent:true });
    for(let i=0;i<n;i++){
      const m = new THREE.Mesh(this._sparkGeo, mat); m.position.set(pos.x, (pos.y||0)+0.4, pos.z); this.scene.add(m);
      const v = V((Math.random()-0.5)*4, 1.5+Math.random()*2.5, (Math.random()-0.5)*4);
      this.fx.push({ obj:m, t:0, life:life*(0.6+Math.random()*0.6), update:(f,dt)=>{ v.y-=9*dt; m.position.addScaledVector(v,dt); mat.opacity = Math.max(0,1-f.t/f.life); }, dispose:()=>{ if(i===n-1) mat.dispose(); } });
    }
  }
}

function segDist(px, pz, ax, az, bx, bz){
  const dx = bx-ax, dz = bz-az, l2 = dx*dx + dz*dz;
  let u = l2>0 ? ((px-ax)*dx + (pz-az)*dz)/l2 : 0; u = u<0 ? 0 : u>1 ? 1 : u;
  const x = ax + dx*u - px, z = az + dz*u - pz;
  return Math.sqrt(x*x + z*z);
}
function easeOutBack(x){ if(x<=0) return 0; if(x>=1) return 1; const c1 = 1.70158, c3 = c1+1; return 1 + c3*Math.pow(x-1,3) + c1*Math.pow(x-1,2); }
