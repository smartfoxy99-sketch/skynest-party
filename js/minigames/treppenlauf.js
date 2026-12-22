// Minispiel „Treppenlauf“ (alle gegen alle, 2–8 Spieler).
// Alle rennen eine endlose Treppe hoch über Neustadt hinauf. Der Bildschirm läuft mit und wird immer schneller, von oben
// werfen Lieferdrohnen Fässer, Räder, Sofas und Waschmaschinen herunter. Wer unten aus dem Bild fällt, ist raus:
// Die Figur klatscht gegen die „Scheibe“ des Bildschirms. Danach fliegt man selbst eine Drohne und wirft mit.
//
// Benutzung (siehe treppenlauf.html / js/treppenlauf.js), gleiche Schnittstelle wie die anderen Minispiele:
//   const mg = new StairRun({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', runden:3, onFinish:ranking=>…, onAgain, onExit });
//   jedes Frame: mg.update(dt, camera);
//
// Koordinaten: s = Meter die Treppe hinauf (Welt: z = -s), x = quer, j = Höhe über der Stufe.
// Die Spiellogik (_step, _sachen, _regie) arbeitet nur mit Zahlen und Eingaben pro Spieler, die Darstellung liest sie nur.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { showIntro, showPodium, announceOne, getFx, pickAwards } from './common.js';
import { zeigeTafel, TAFEL_ZEIT } from './tafel.js';
import { leise, spielZeit, zeitlupe, zeitlupeAus, nxRoot, geisterLeiste, createEmotes, istTouch, gemischt } from './neu.js';
import { hier, hier0, anzeige } from './netzlage.js';
import { ActionMusik } from './actionmusik.js';
import { ladeModelle, geladen, modell, festMaterial, tritt, kante, steigung, L, W, RISE } from './treppenlauf-modell.js';

export const INFO = {
  id:'treppenlauf', name:'Treppenlauf', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Renn die Treppe hoch und weich allem aus, was die Drohnen herunterwerfen. Der Bildschirm läuft mit. Wer unten herausfällt, ist raus.',
};

const V = (x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const rnd = (a,b)=>a + Math.random()*(b-a), pick = a=>a[(Math.random()*a.length)|0];
const klemm = THREE.MathUtils.clamp, misch = THREE.MathUtils.lerp, winkel = d=>Math.atan2(Math.sin(d), Math.cos(d));

// ---------- Werte zum Einstellen ----------
const RUNDEN = 3;
const dauer = n=>31 + n*2.3;             // nach so vielen Sekunden ist der Bildschirm fast so schnell wie die Läufer
const V_START = 2.5, V_ENDE = 5.7;       // Tempo des Bildschirms am Anfang und nach „dauer“ (danach weiter steigend)
const SPEED = 6.3, QUER = 6.2, JUMP = 8.6, GRAV = 21;
const VORNE = 12.5, OBEN = 17;            // ab VORNE schiebt der Erste den Bildschirm schneller, über OBEN hinaus geht es nicht
const RAND = W-0.55, R_PLAYER = 0.5, CHAR_SCALE = 1.2;
const DASH_V = 13, DASH_T = 0.26, DASH_CD = 2.4;
const KO_T = 1.95;                        // so lange dauert der Flug gegen die Scheibe, danach steuert man eine Drohne
const STUN = 0.6, SCHUTZ = 1.6;          // liegen bleiben / danach kurz unverwundbar
const WARN = 1.0;                        // so lange leuchtet die Bahn rot, bevor eine Drohne loslässt
const BOOST_T = 2.4, BOOST = 1.32;
const GEIST_CD = 3.2;
const DR_S = 21, DR_H = 3.7;             // Drohnen: so weit vor dem unteren Bildrand, so hoch über der Treppe
// hx/hs: halbe Breite quer/längs, h: Höhe zum Drüberspringen, r: Höhe der Mitte, v: Tempo, hop: Hüpfer, wucht: Stoß
const SACHEN = {
  FASS:   { hx:0.85, hs:0.55, h:1.2, r:0.62, v:7.6, hop:1.2, wucht:7,   dreh:'roll', name:'Fass', spr:true },
  RAD:    { hx:0.28, hs:0.7,  h:1.7, r:0.88, v:11,  hop:2.4, wucht:7,   dreh:'roll', name:'Neon-Rad' },
  BALL:   { hx:0.8,  hs:0.8,  h:1.9, r:1.0,  v:7,   hop:9.5, wucht:9,   dreh:'roll', name:'Gymnastikball' },
  SAUG:   { hx:0.6,  hs:0.6,  h:0.4, r:0.12, v:7.5, hop:0.6, wucht:5.5, dreh:'gleit', name:'Saugroboter', spr:true },
  SCOOTER:{ hx:0.95, hs:0.45, h:1.0, r:0.56, v:9.5, hop:1.6, wucht:6.5, dreh:'kreisel', name:'E-Scooter', spr:true },
  WASCH:  { hx:0.75, hs:0.75, h:1.6, r:0.80, v:6.4, hop:3.2, wucht:9,   dreh:'purzel', name:'Waschmaschine' },
  SOFA:   { hx:1.6,  hs:0.6,  h:0.95,r:0.52, v:6,   hop:0.8, wucht:7.5, dreh:'rutsch', name:'Sofa', spr:true },
  AUTOMAT:{ hx:0.8,  hs:1.0,  h:2.2, r:1.05, v:5.4, hop:2.6, wucht:10,  dreh:'purzel', name:'Getränkeautomat' },
  // Werbewalze: über die ganze Treppe, ausweichen geht nicht, nur springen. Zwei Drohnen bringen sie (siehe _regie, _walze)
  WALZE:  { hx:W,    hs:0.42, h:0.95,r:0.45, v:6.2, hop:0.5, wucht:6,   dreh:'roll', name:'Werbewalze', spr:true, quer:true },
};
// Was in welcher Runde fliegt
const POOLS = [ ['FASS','FASS','FASS','RAD','RAD','BALL','SAUG'], ['FASS','RAD','BALL','SAUG','SOFA','SOFA','WASCH','WASCH','SCOOTER'], ['FASS','RAD','BALL','SAUG','SCOOTER','SCOOTER','SOFA','WASCH','AUTOMAT','AUTOMAT'] ];
const WALZE_PAUSE = [9,13];               // Sekunden zwischen zwei Werbewalzen (wird gegen Ende etwas kürzer)
const WALZE_DR = 3.7;                    // so weit außen halten die beiden Drohnen sie fest
const MOTTO = ['Fässer und Räder', 'Umzugstag', 'Alles muss raus'];
const GEIST_POOL = ['FASS','BALL','SAUG','RAD','SCOOTER'];

const BOT_LEVEL = {
  easy:   { think:0.30, sicht:0.62, sprung:0.45, tempo:0.93, wurf:2.2 },
  normal: { think:0.20, sicht:0.80, sprung:0.68, tempo:0.97, wurf:1.5 },
  hard:   { think:0.12, sicht:0.92, sprung:0.86, tempo:1.0,  wurf:0.9 },
  pro:    { think:0.07, sicht:0.985,sprung:0.96, tempo:1.0,  wurf:0.5 },
};

// ---------- Ton ----------
class Sfx {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; this.letzt = 0; }
  _c(){
    if(!this.ctx){ try{ const c = this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = c.createGain(); this.out.connect(c.destination); }catch(e){ this.ctx = null; return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*leise(0.3); return this.ctx;
  }
  tone(freq, dur, { type='triangle', vol=0.12, slide=0, delay=0 }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime+delay, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq,t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30,freq*slide), t+dur);
    g.gain.setValueAtTime(vol,t); g.gain.exponentialRampToValueAtTime(0.0001,t+dur); o.connect(g); g.connect(this.out); o.start(t); o.stop(t+dur+0.02);
  }
  noise(dur, { vol=0.4, freq=900, type='lowpass', end=80, delay=0 }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime+delay, len = Math.floor(c.sampleRate*dur), b = c.createBuffer(1,len,c.sampleRate), ch = b.getChannelData(0);
    for(let i=0;i<len;i++) ch[i] = (Math.random()*2-1)*Math.pow(1-i/len,2);
    const s = c.createBufferSource(); s.buffer = b; const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq,t); f.frequency.exponentialRampToValueAtTime(Math.max(40,end),t+dur);
    const g = c.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(this.out); s.start(t);
  }
  jump(){ this.tone(280,0.17,{ vol:0.08, slide:2 }); }
  dash(){ this.noise(0.22,{ vol:0.16, freq:2800, type:'bandpass', end:600 }); }
  treffer(){ this.tone(140,0.2,{ type:'sine', vol:0.32, slide:0.45 }); this.noise(0.14,{ vol:0.3, freq:1600, end:200 }); }
  /** Aufprall der Sachen, je nach Material; höchstens alle 60 ms, damit es nicht rattert */
  bumm(typ, k){
    const n = performance.now(); if(n-this.letzt<60 || k<0.08) return; this.letzt = n;
    if(typ==='BALL') this.tone(170,0.18,{ type:'sine', vol:0.16*k, slide:1.7 });
    else if(typ==='SOFA') this.noise(0.12,{ vol:0.18*k, freq:500, end:90 });
    else { this.tone(typ==='FASS' ? 190 : typ==='AUTOMAT' ? 80 : 130, 0.13,{ type:'triangle', vol:0.13*k, slide:0.6 }); this.noise(0.07,{ vol:0.12*k, freq:typ==='SCOOTER' || typ==='RAD' ? 4200 : 1500, end:300 }); }
  }
  warn(){ this.tone(880,0.07,{ type:'square', vol:0.025 }); this.tone(880,0.07,{ type:'square', vol:0.025, delay:0.12 }); }
  walze(){ [440,660,990].forEach((f,i)=>this.tone(f,0.11,{ type:'triangle', vol:0.09, delay:i*0.1 })); }
  dose(){ [660,880,1320].forEach((f,i)=>this.tone(f,0.12,{ type:'square', vol:0.04, delay:i*0.06 })); }
  knapp(){ this.tone(1500,0.16,{ type:'sine', vol:0.05, slide:0.8 }); }
  scheibe(k=1){ this.noise(0.4,{ vol:0.45*k, freq:6500, type:'highpass', end:2600 }); this.tone(85,0.35,{ type:'sine', vol:0.42*k, slide:0.5 }); for(let i=0;i<7;i++) this.tone(2200+Math.random()*3200,0.16,{ type:'sine', vol:0.03*k, delay:Math.random()*0.3 }); }
  quietsch(k=1){ this.tone(900,0.6,{ type:'sine', vol:0.05*k, slide:0.45 }); }
  gefahr(){ this.tone(330,0.09,{ type:'sawtooth', vol:0.03 }); }
  finale(){ [523,659,784,1046].forEach((f,i)=>this.tone(f,0.3,{ vol:0.12, delay:i*0.1 })); }
}

const canvasTex = (w,h,draw)=>{ const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'),w,h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };

// ---------- Welt: endlose Treppe über der Stadt ----------
const ETAGEN = 6, BAHNEN = 10;
function buildArena(){
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2('#a98abf', 0.0022);
  const city = buildCity(scene, { minDist:120 });
  const world = new THREE.Group(); scene.add(world);
  const hemi = new THREE.HemisphereLight('#dfe6ff', '#6a5aa8', 1.0); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffe2bd', 2.9); sun.castShadow = true; sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-17, right:17, top:22, bottom:-20, near:4, far:80 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.035; scene.add(sun, sun.target);
  const gegen = new THREE.DirectionalLight('#9ab8ff', 0.55); scene.add(gegen, gegen.target);

  // Rote Bahnen (x, halbe Breite, bis zu welcher Strecke, Stärke) und unterer Bildrand für Stufenkanten und Stein
  const u = { uT:{value:0}, uCut:{value:0}, uTempo:{value:0}, uQuer:{value:new THREE.Vector2(0,0)}, uBahn:{value:Array.from({ length:BAHNEN }, ()=>new THREE.Vector4(0,0,0,0))} };
  const GLSL = `uniform float uT,uCut,uTempo; uniform vec4 uBahn[${BAHNEN}]; uniform vec2 uQuer;
    // gelber Streifen vor der Werbewalze (uQuer: Strecke, Stärke)
    float quer(vec3 w){ float s=-w.z; return uQuer.y*step(s,uQuer.x)*smoothstep(uQuer.x-6.5,uQuer.x-1.,s)*smoothstep(uCut-1.,uCut+3.,s); }
    float bahn(vec3 w){ float s=-w.z, r=0.; for(int i=0;i<${BAHNEN};i++){ vec4 b=uBahn[i]; r=max(r, b.w*smoothstep(b.y+.12,b.y-.05,abs(w.x-b.x))*step(s,b.z)*smoothstep(uCut-1.,uCut+3.,s)); } return r; }`;
  const stein = festMaterial(s=>{ Object.assign(s.uniforms, u); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n'+GLSL)
    .replace('#include <opaque_fragment>', `if(abs(vWelt.x)<6.){ float s=-vWelt.z, b=bahn(vWelt); float pf=.55+.45*step(.5,fract(s*.45+uT*2.2)); outgoingLight=mix(outgoingLight, vec3(1.,.10,.07)*(.35+outgoingLight), b*.6*pf);
        float q=quer(vWelt); outgoingLight=mix(outgoingLight, mix(vec3(.05,.04,.08),vec3(1.25,.68,.05),step(.5,fract((s+abs(vWelt.x)*.8)*.5+uT*1.6))), q*.72);
        float k=smoothstep(uCut+3.2,uCut,s); outgoingLight+=vec3(1.1,.05,.05)*k*k*(.45+.2*sin(uT*7.)); }\n#include <opaque_fragment>`); });
  const led = new THREE.ShaderMaterial({ uniforms:u, vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; ${GLSL} void main(){ float s=-vW.z; float w=pow(.5+.5*sin(s*.32-uT*(2.4+uTempo*3.)),6.);
      vec3 c=mix(vec3(.16,.75,1.15),vec3(.75,.28,1.2),.5+.5*sin(vW.x*.28+s*.05)); c*=.55+w*1.5; float b=bahn(vW); c=mix(c,vec3(3.2,.12,.08)*(.7+.3*sin(uT*18.)),b); c=mix(c,vec3(2.6,1.35,.08),quer(vW)); c=mix(c,vec3(2.8,.08,.08),smoothstep(uCut+3.2,uCut,s)*.9);
      float f=1.-exp(-pow(distance(cameraPosition,vW)*.0045,2.)); gl_FragColor=vec4(mix(c,vec3(.6,.35,.5),f),1.); }` });

  // Unterer Bildrand: roter Lichtvorhang quer über die Treppe
  const vm = new THREE.ShaderMaterial({ transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending, uniforms:u, vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`varying vec2 vUv; uniform float uT; void main(){ float a=pow(1.-vUv.y,2.2)*(.55+.2*sin(vUv.x*90.+uT*6.)*sin(uT*5.))+smoothstep(.05,0.,vUv.y)*1.6; gl_FragColor=vec4(vec3(2.2,.12,.10)*a,1.); }` });
  const vorhang = new THREE.Mesh(new THREE.PlaneGeometry(W*2,0.8), vm); vorhang.renderOrder = 4; world.add(vorhang);

  // Etagen-Module, werden oben wieder angehängt, sobald sie unten aus dem Bild sind
  const etagen = [];
  const schild = (g,w,h,nr,rechts)=>{ g.clearRect(0,0,w,h); const f = rechts ? '#ff7ab8' : '#7fe8ff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(10,14,44,.72)'; g.beginPath(); g.roundRect(8,8,w-16,h-16,36); g.fill(); g.strokeStyle = f; g.lineWidth = 6; g.stroke(); g.shadowColor = f; g.shadowBlur = 24; g.fillStyle = f;
    if(rechts){ const T = [['LIFT','AUSSER BETRIEB'],['VORSICHT','FALLENDE SOFAS'],['FITNESS','1000 STUFEN GRATIS'],['LIEFERUNG','PER DROHNE'],['NICHT','STEHEN BLEIBEN']][((nr%5)+5)%5]; g.font = `900 ${T[0].length>8 ? 74 : 88}px Unbounded, Rubik, Arial, sans-serif`; g.fillText(T[0],w/2,100); g.shadowBlur = 0; g.fillStyle = '#fff'; g.font = '700 38px Rubik, Arial, sans-serif'; g.fillText(T[1],w/2,186); }
    else { g.font = '700 40px Rubik, Arial, sans-serif'; g.fillText('ETAGE',w/2,62); g.fillStyle = '#fff'; g.font = '900 128px Unbounded, Rubik, Arial, sans-serif'; g.fillText(String(nr),w/2,160); } };
  const baue = ()=>{ for(let i=0;i<ETAGEN;i++){ const g = modell('ETAGE', { mat:{ fest:stein, led } }); g.userData.fest.castShadow = true; g.userData.k = null; g.userData.tafeln = [-1,1].map(s=>{ const t = canvasTex(512,256,()=>{}), m = new THREE.Mesh(new THREE.PlaneGeometry(2.9,1.45), new THREE.MeshBasicMaterial({ map:t, transparent:true, depthWrite:false, color:new THREE.Color(1.25,1.25,1.25) })); m.position.set(s*(W+1.35), 22*0.42+5.0, -20.2); m.rotation.y = -s*0.18; m.renderOrder = 3; g.add(m); return { t, s }; }); world.add(g); etagen.push(g); } };

  // Wolkenfetzen, die beim Hochlaufen vorbeiziehen
  const wt = canvasTex(256,128,(g,w,h)=>{ for(let i=0;i<26;i++){ const x = rnd(50,w-50), y = rnd(45,h-35), r = rnd(16,38), q = g.createRadialGradient(x,y,0,x,y,r); q.addColorStop(0,'rgba(255,235,240,.20)'); q.addColorStop(1,'rgba(255,220,235,0)'); g.fillStyle = q; g.fillRect(0,0,w,h); } });
  const wolken = Array.from({ length:12 }, (_,i)=>{ const m = new THREE.Sprite(new THREE.SpriteMaterial({ map:wt, transparent:true, depthWrite:false, fog:false, opacity:0.75 })); const w = rnd(22,44); m.scale.set(w,w*0.42,1); m.userData = { x:(i%2 ? 1 : -1)*rnd(24,62), s:i*13, h:rnd(-16,12) }; world.add(m); return m; });

  const A = { scene, world, u, sun, 
    mitte(c){ let y = 0; for(let i=0;i<9;i++) y += kante(c-3+i*2.6); return y/9; },
    /** c = Strecke am unteren Bildrand */
    update(t, dt, c, tempo=0){
      city.update(t, dt); u.uT.value = t; u.uCut.value = c; u.uTempo.value += (tempo-u.uTempo.value)*Math.min(1,dt*2);
      const y = A.mitte(c); city.group.position.set(0, y*0.72-52, -c);
      if(!etagen.length && geladen()) baue();
      const k0 = Math.floor((c-14)/L); etagen.forEach((g,i)=>{ const k = k0 + ((i-k0)%ETAGEN+ETAGEN)%ETAGEN; if(g.userData.k===k) return; g.userData.k = k; g.position.set(0, k*RISE, -k*L); g.userData.tafeln.forEach(({ t, s })=>{ schild(t.image.getContext('2d'),512,256,k+1,s>0); t.needsUpdate = true; }); });
      const f = c+9, yf = kante(f); sun.position.set(-13, yf+30, -f+15); sun.target.position.set(0,yf,-f); gegen.position.set(12, yf+10, -f-20); gegen.target.position.set(0,yf,-f);
      vorhang.position.set(0, tritt(c+0.02)+0.42, -c); 
      wolken.forEach(m=>{ const d = m.userData; while(d.s<c-22) d.s += 12*13; while(d.s>c+12*13-22) d.s -= 12*13; m.position.set(d.x+Math.sin(t*0.1+d.s)*2, d.s/L*RISE+d.h, -d.s); });
    } };
  return A;
}

// ---------- Spiel ----------
export class StairRun {
  constructor({ getVolume }={}){
    this.arena = buildArena(); this.scene = this.arena.scene; this.sfx = new Sfx(getVolume); this.musik = new ActionMusik(getVolume, 'treppe'); this.bereitP = ladeModelle();
    this.welt = new THREE.Group(); this.arena.world.add(this.welt);
    this.players = []; this.sachen = []; this.drohnen = []; this.dosen = []; this.fx = []; this.lager = {}; this.keys = new Set(); this.active = false; this.c = -8; this.shake = 0;
    this.touch = { x:0, z:0, active:false, dash:false, jump:false }; this.maus = false; this._v = V(); this._w = V();
    this.ringGeo = new THREE.RingGeometry(0.6,0.78,40); this.fleckGeo = new THREE.CircleGeometry(1,28);
    this._onMouse = e=>{ if(!this.active || e.button!==0) return; if(e.type==='mouseup'){ this.maus = false; return; } if(e.target.closest?.('button,select,input,.mg-stick,.mg-btn,#setup,.mgc,.nx-emo')) return; this.maus = true; };
    this._onBlur = ()=>{ this.maus = false; this.keys.clear(); };
    this._onKey = e=>{ if(e.target.closest?.('input,select,textarea')) return; if(e.type==='keydown'){ if(!e.repeat) this.keys.add(e.code); if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code) && this.active) e.preventDefault(); } else this.keys.delete(e.code); };
  }
  _me(){ return this.players.find(p=>p.m.human===0); }
  _alive(){ return this.players.filter(p=>p.alive); }
  _zwei(){ return this.players.some(p=>p.m.human===1); }
  _tempo(){ const u = this.spiel/this.T; return u<1 ? misch(V_START,V_ENDE,Math.pow(u,0.85)) : V_ENDE+(u-1)*2.2; }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', runden=RUNDEN, onFinish, onAgain, onExit }){
    this.stop();
    Object.assign(this, { onFinish, onAgain, onExit, active:true, t:0, phase:'intro', phaseT:0, _result:false, podium:null, runde:1, runden });
    this.level = BOT_LEVEL[difficulty] || BOT_LEVEL.normal; zeitlupeAus();
    const order = players.slice(0,8); this.T = dauer(order.length);
    this._buildHud(); this.nx = nxRoot(); this.geistBar = geisterLeiste(this.nx);
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>V(p.body.position.x, p.body.position.y+2.8, p.body.position.z), sichtbar:p=>p.alive });
    this._aufstellen(order.map(m=>({ m, punkte:0, siege:0, vorher:0, plus:0, platz:0 })));
    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey); addEventListener('mousedown', this._onMouse); addEventListener('mouseup', this._onMouse); addEventListener('blur', this._onBlur);
    this._status('Gleich geht’s los …'); this._abort = new AbortController();
    const humans = this.players.filter(p=>!p.bot).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human })), zwei = humans.some(h=>h.set===1);
    this.bereitP.then(()=>{ if(!this.active || this._abort.signal.aborted) return; return showIntro({
      title:'Treppenlauf', accent:'#ff8a5c', signal:this._abort.signal, tagline:'Himmelstreppe Neustadt · Alle gegen alle',
      rules:[
        { title:'Bleib im Bild', text:'Der Bildschirm läuft die Treppe hoch und wird immer schneller. Wer unten herausfällt, ist raus.' },
        { title:'Rot = Achtung', text:'Drohnen werfen Sachen herunter. Rote Stufen zeigen, wo gleich etwas kommt.' },
        { title:'Drüber oder vorbei', text:'Fässer, Sofas und Scooter kannst du überspringen, Großem weichst du aus. Bei der gelben Walze hilft nur springen!' },
        ...(runden>1 ? [{ title:`${runden} Runden`, text:'Wer länger durchhält, bekommt mehr Punkte. Die höchste Summe gewinnt.' }] : []),
      ],
      controls: zwei ? [['WASD','Laufen'],['Leertaste','Springen'],['Umschalt links','Hechten'],['Pfeile','Spieler 2'],['Enter','Springen 2'],['Umschalt rechts','Hechten 2']] : [['WASD','Laufen'],['Leertaste','Springen'],['Linksklick','Hechten und rempeln']],
      touchControls:[['Joystick','Laufen'],['SPRUNG','Springen'],['HECHT','Hechten und rempeln']],
      humans, botCount:this.players.length-humans.length,
      onCount:n=>{ if(n===0){ this.phase = 'play'; this.phaseT = 0; this.maus = false; this.keys.delete('Space'); this._motto(); announceOne(['Los geht’s!','Und los!']); } },
    }); }).catch(()=>{});
  }
  _pool(){ return this.runden>1 ? POOLS[Math.min(2, this.runde-1)] : POOLS[Math.min(2, Math.floor(this.spiel/this.T*3))]; }
  _motto(){ this._banner(this.runden>1 ? MOTTO[(this.runde-1)%3] : 'Lauf!', this.runden>1 ? `Runde ${this.runde} von ${this.runden}` : '', 1500); }
  _aufstellen(liste){
    const n = liste.length; Object.assign(this, { spiel:0, c:-7.6, v:0, out:[], finale:false, shake:0, tafel:null, gewertet:false, wurfT:1.6, wandT:rnd(9,12), walzT:rnd(6,8), doseT:5, gefahrT:0 });
    this.maus = false; this.hud.tags.replaceChildren(); this.hud.chips.replaceChildren();
    const mix = gemischt(liste.map((_,i)=>i));
    this.players = liste.map(({ m, punkte, siege, vorher, plus, platz, stats },i)=>{
      const x = (mix[i]-(n-1)/2)*Math.min(1.5, 10.4/n), s = -2.6+(mix[i]%2)*0.7;
      const c = createCharacter(m.color), body = new THREE.Group(); body.rotation.order = 'YXZ'; body.scale.setScalar(CHAR_SCALE); const kipp = new THREE.Group(); kipp.position.y = 0.95; c.root.position.y = -0.95; kipp.add(c.root); body.add(kipp); c.setSkin(m.skin); this.welt.add(body);
      const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color:new THREE.Color(m.color).multiplyScalar(2), transparent:true, opacity:0.9, depthWrite:false })); ring.rotation.x = -Math.PI/2; ring.renderOrder = 2; this.welt.add(ring);
      const tag = document.createElement('div'); tag.className = 'mg-tag'+(hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color); const dot = document.createElement('i'), nm = document.createElement('span'); nm.textContent = m.name; const pkt = document.createElement('b'); pkt.textContent = punkte; if(this.runden<2) pkt.hidden = true; chip.append(dot,nm,pkt); this.hud.chips.append(chip);
      return { m, c, body, kipp, ring, tag, chip, pkt, punkte, siege, vorher, plus, platz, bot:m.human==null, x, s, j:0, vj:0, vx:0, vs:0, gy:tritt(s), face:Math.PI, alive:true, stun:0, inv:0, cd:0, dash:0, dx:0, dz:1, boost:0, will:0, druckJ:false, druckD:false, ko:null, geist:null, dreh:0, laeuft:false, schritt:0,
        stats:stats || { hoch:0, treffer:0, sprung:0, dosen:0, rempler:0, wuerfe:0, knapp:0 }, ai:{ t:rnd(0,0.2), x:0, z:1, jump:false, dash:false, seh:new Map(), lieb:rnd(-3,3), platz:rnd(8,12.5) } };
    });
    this.players.forEach((p,i)=>setTimeout(()=>{ if(!this.active || !this.players.includes(p)) return; p.c.show(); this._beam(p); this.sfx.tone(300+i*60,0.35,{ type:'sine', vol:0.09, slide:3 }); }, 300+i*140));
    this.bereitP.then(()=>{ if(!this.active || this.drohnen.length) return; for(let i=0;i<5;i++) this.drohnen.push(this._neueDrohne(null, (i-2)*2.4)); });
  }
  _neueDrohne(farbe, x){ const g = modell('DROHNE', { farbe, schatten:true }); g.visible = false; this.welt.add(g); return { g, x, h:15, tx:x, auftrag:null, t:0, ph:rnd(0,6), farbe, weg:0, o:null }; }
  _raeumen(){
    this.tafel?.remove(); this.tafel = null; this.hud?.root.classList.remove('tafel'); this.hud?.risse.replaceChildren(); if(this.nx) this.nx.style.display = '';
    [...this.drohnen, ...this.players.filter(p=>p.geist).map(p=>p.geist.d)].forEach(d=>{ if(d.o) this._zurueck(d.o); d.g.removeFromParent(); if(d.farbe) d.g.userData.licht.material.dispose(); }); this.drohnen = [];
    this.players.forEach(p=>{ p.body.removeFromParent(); p.ring.removeFromParent(); p.ring.material.dispose(); }); this.players = [];
    this.sachen.forEach(o=>this._zurueck(o)); this.sachen = [];
    this.dosen.forEach(d=>d.g.removeFromParent()); this.dosen = [];
    this.fx.forEach(f=>{ f.obj.removeFromParent(); f.dispose?.(); }); this.fx = [];
  }
  _werten(){ this.gewertet = true; const folge = [...this._alive(), ...this.out.slice().reverse()], n = folge.length; folge.forEach((p,i)=>{ p.vorher = p.punkte; p.plus = n-1-i; p.punkte += p.plus; p.platz = i+1; if(!i) p.siege++; p.pkt.textContent = p.punkte; }); }
  _stand(){ return [...this.players].sort((a,b)=>b.punkte-a.punkte || b.siege-a.siege || a.platz-b.platz); }
  _zeigeStand(){
    clearTimeout(this._bannerT); this.hud.banner.classList.add('hidden'); const zwei = this._zwei(); this.hud.root.classList.add('tafel'); if(this.nx) this.nx.style.display = 'none';
    this.tafel = zeigeTafel({ root:this.hud.root, titel:'Punktestand', runde:this.runde, runden:this.runden, farbe:'#ff9a6b', zeilen:this._stand().map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, ich:!hier(p) ? false : zwei ? 'P'+(p.m.human+1) : true, vorher:p.vorher, plus:p.plus, punkte:p.punkte })) });
  }
  _naechsteRunde(){
    const liste = this.players.map(p=>({ m:p.m, punkte:p.punkte, siege:p.siege, vorher:p.vorher, plus:p.plus, platz:p.platz, stats:p.stats }));
    this._raeumen(); this.geistBar?.weg(); this.runde++; this.phase = 'bereit'; this.phaseT = 0; this._zahl = 4; this._aufstellen(liste);
    this._banner(this.runde===this.runden ? 'Letzte Runde' : `Runde ${this.runde}`, MOTTO[(this.runde-1)%3], 0); this._status('Gleich geht’s weiter …');
  }
  _bereit(){ const z = Math.ceil((3.7-this.phaseT)/0.75); if(z>=this._zahl) return; this._zahl = z; if(z>0){ this._banner(String(z),'',0); this.sfx.tone(440,0.12,{ type:'sine', vol:0.12 }); } else { this.phase = 'play'; this.phaseT = 0; this.maus = false; this._banner('Los!','',700); this.sfx.tone(880,0.3,{ type:'sine', vol:0.14 }); } }
  stop(){
    this.active = false; this.musik.kill(); this._abort?.abort(); this.podium?.close(); this.podium = null; clearTimeout(this._bannerT);
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null; document.body.classList.remove('nx-ohne-hilfe'); zeitlupeAus();
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey); removeEventListener('mousedown', this._onMouse); removeEventListener('mouseup', this._onMouse); removeEventListener('blur', this._onBlur);
    this._raeumen(); this.hud?.root.remove(); this.hud = null; this.keys.clear(); Object.assign(this.touch, { x:0, z:0, active:false, dash:false, jump:false });
  }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('mg-css-tl')){ const s = document.createElement('style'); s.id = 'mg-css-tl'; s.textContent = CSS; document.head.append(s); }
    const root = document.createElement('div'); root.className = 'mg tl';
    root.innerHTML = `<div class="tl-rot"></div><div class="tl-risse"></div><div class="mg-tags"></div><div class="mg-top"><div class="mg-chips"></div></div><div class="mg-status"></div><div class="tl-feed"></div><div class="mg-banner hidden"></div>
      <div class="mg-help">Laufen: WASD · Springen: Leertaste · Hechten: Linksklick oder Umschalttaste<br>2. Spieler: Pfeiltasten · Enter · rechte Umschalttaste</div>`;
    document.body.append(root); const q = s=>root.querySelector(s);
    this.hud = { root, rot:q('.tl-rot'), risse:q('.tl-risse'), tags:q('.mg-tags'), chips:q('.mg-chips'), status:q('.mg-status'), banner:q('.mg-banner'), feed:q('.tl-feed') };
    if(istTouch()) this._buildTouch(root);
  }
  _buildTouch(root){
    const T = this.touch, stick = document.createElement('div'); stick.className = 'mg-stick'; const knob = document.createElement('b'); stick.append(knob); root.append(stick); let id = null;
    const move = e=>{ const r = stick.getBoundingClientRect(); let dx = (e.clientX-r.left-r.width/2)/(r.width/2), dy = (e.clientY-r.top-r.height/2)/(r.height/2); const l = Math.hypot(dx,dy); if(l>1){ dx/=l; dy/=l; } T.x = dx; T.z = dy; knob.style.transform = `translate(${dx*37}px,${dy*37}px)`; };
    stick.addEventListener('pointerdown', e=>{ id = e.pointerId; stick.setPointerCapture(id); T.active = true; move(e); }); stick.addEventListener('pointermove', e=>{ if(e.pointerId===id) move(e); });
    const end = e=>{ if(e.pointerId!==id) return; id = null; T.x = T.z = 0; T.active = false; knob.style.transform = ''; }; stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
    for(const [k,text] of [['jump','SPRUNG'],['dash','HECHT']]){ const b = document.createElement('div'); b.className = 'mg-btn '+k; b.textContent = text; root.append(b); b.addEventListener('pointerdown', e=>{ e.preventDefault(); b.setPointerCapture(e.pointerId); T[k] = true; }); for(const n of ['pointerup','pointercancel']) b.addEventListener(n, ()=>{ T[k] = false; }); }
  }
  _status(text, warn=false){ const s = this.hud?.status; if(!s) return; if(s.textContent!==text) s.textContent = text; s.classList.toggle('warn', warn); }
  _banner(big, small, ms=1800){ if(!this.hud) return; const b = this.hud.banner; b.textContent = big; if(small){ const s = document.createElement('small'); s.textContent = small; b.append(s); } b.classList.remove('hidden','pop'); void b.offsetWidth; b.classList.add('pop'); clearTimeout(this._bannerT); if(ms) this._bannerT = setTimeout(()=>b.classList.add('hidden'), ms); }
  _feed(text, farbe){ const f = this.hud?.feed; if(!f) return; const d = document.createElement('div'); d.textContent = text; d.style.setProperty('--c', farbe); f.append(d); while(f.children.length>4) f.firstChild.remove(); setTimeout(()=>d.remove(), 5000); }

  // ---------- Ablauf ----------
  update(dt, camera){
    if(!this.active) return; dt = spielZeit(dt); this.t += dt; this.phaseT += dt; this._cam = camera;
    if(this.phase==='play'){
      this.spiel += dt; const vorn = Math.max(...this._alive().map(p=>p.s), -99)-this.c;
      const ziel = this._tempo()+klemm((vorn-VORNE)*0.9, 0, 2.4); this.v += (ziel-this.v)*Math.min(1, dt*2.2); this.c += this.v*dt; this._regie(dt);
    } else if(this.phase==='end'){ this.v *= Math.exp(-dt*2.5); this.c += this.v*dt; }
    if(this.phase==='bereit') this._bereit();
    if(this.phase==='end' && !this._result){
      if(!this.gewertet) this._werten(); const steht = this.phaseT-2.9;
      if(this.runden<2){ if(steht>0) this._showResult(); }
      else if(steht>TAFEL_ZEIT){ if(this.runde<this.runden) this._naechsteRunde(); else { this.tafel?.remove(); this.tafel = null; this._showResult(); } }
      else if(steht>0 && !this.tafel) this._zeigeStand();
    }
    if(!this.active) return;
    this.musik.laufen(this.phase!=='intro' && !this._result, this.phase==='play' ? this.spiel/this.T : 0);
    this.arena.update(this.t, dt, this.c, this.phase==='play' ? klemm((this.v-V_START)/4,0,1) : 0);
    this._drohnenStep(dt); this._sachenStep(dt); this._step(dt);
    if(this.podium) this.podium.update(dt); else this._kamera(dt, camera);
    this._visuals(dt, camera); this.emotes?.update(dt); this._hudStep(dt);
  }

  // ---------- Regie: was fällt wann ----------
  _regie(dt){
    const u = this.spiel/this.T, n = this._alive().length, frei = this.drohnen.filter(d=>!d.auftrag);
    this.wurfT -= dt; this.wandT -= dt; this.walzT -= dt; this.doseT -= dt;
    if(this.walzT<=0 && frei.length>=2 && geladen()){
      this.walzT = rnd(...WALZE_PAUSE)-Math.min(1,u)*3; this.wurfT = Math.max(this.wurfT, 1.7); this.wandT = Math.max(this.wandT, 4); this._walze(frei);
    } else if(this.wandT<=0 && frei.length>=4){
      // Wand: vier Fässer nebeneinander, durch die Lücken oder drüber
      this.wandT = rnd(10,14)-u*3; this.walzT = Math.max(this.walzT, 4); this.wurfT = Math.max(this.wurfT, 1.5); const pl = gemischt([0,1,2,3,4,5]).slice(0,4).sort((a,b)=>a-b), typ = this.runde>1 && Math.random()<0.4 ? 'SCOOTER' : 'FASS';
      frei.sort((a,b)=>a.x-b.x).slice(0,4).forEach((d,i)=>this._auftrag(d, typ, (pl[i]-2.5)*1.95));
    } else if(this.wurfT<=0 && frei.length){
      this.wurfT = Math.max(0.42, 1.45-u*0.75)*rnd(0.75,1.25)*(this.players.length>4 ? 0.9 : 1.08);
      const typ = pick(this._pool()), S = SACHEN[typ], opfer = pick(this._alive()), x = opfer && Math.random()<0.6 ? opfer.x+rnd(-0.8,0.8) : rnd(-1,1)*(W-S.hx), d = frei.sort((a,b)=>Math.abs(a.x-x)-Math.abs(b.x-x))[0]; this._auftrag(d, typ, x);
      if(u>0.45 && frei.length>1 && Math.random()<0.3){ const typ2 = pick(this._pool()), S2 = SACHEN[typ2], x2 = x>0 ? rnd(-(W-S2.hx),-0.5) : rnd(0.5,W-S2.hx); if(Math.abs(x2-x)>S.hx+S2.hx+1.1) this._auftrag(frei[1], typ2, x2); }
    }
    if(this.doseT<=0 && geladen()){ this.doseT = rnd(5,8); const g = modell('DOSE'); g.scale.setScalar(1.5); const d = { g, x:rnd(-RAND+0.6,RAND-0.6), s:this.c+rnd(26,29), ph:rnd(0,6) }; g.visible = false; this.welt.add(g); this.dosen.push(d); }
    if(!this.finale && n===2 && this.players.length>2){ this.finale = true; this.sfx.finale(); this._banner('Finale!', this._alive().map(p=>p.m.name).join(' gegen '), 1600); announceOne(['Finale!']); }
  }
  _auftrag(d, typ, x, von=null){ const S = SACHEN[typ]; d.auftrag = { typ, von }; d.tx = klemm(x, -(W-S.hx-0.05), W-S.hx-0.05); d.t = 0; d.los = false; d.bahn = { x:d.tx, w:S.hx+0.12, a:0, o:null }; if(!d.o && geladen()) d.o = this._hole(typ); if(this._alive().some(p=>hier(p) && Math.abs(p.x-d.tx)<S.hx+0.8)) this.sfx.warn(); }
  /** Zwei Drohnen bringen gemeinsam die Werbewalze: die linke wirft, die rechte hilft nur tragen */
  _walze(frei){
    const l = frei.slice().sort((a,b)=>a.x-b.x), d = l[0], e = l.at(-1); if(d.o || e.o) return;
    d.o = this._hole('WALZE'); d.paar = e; for(const [q,s] of [[d,-1],[e,1]]){ q.auftrag = { typ:'WALZE', von:null, hilft:q===e }; q.tx = s*WALZE_DR; q.t = 0; q.los = false; q.bahn = null; }
    this.sfx.walze(); if(!this.walzeGesehen && this.players.some(p=>p.alive && hier(p))){ this.walzeGesehen = true; this._banner('Spring!', 'Die Walze kommt über die ganze Treppe', 1500); }
  }
  _hole(typ){ const l = this.lager[typ] ||= [], g = l.pop() || modell(typ); this.welt.add(g); g.visible = true; g.quaternion.identity(); g.scale.setScalar(1); return { typ, g }; }
  _zurueck(o){ o.g.removeFromParent(); o.fleck?.removeFromParent(); o.fleck?.material.dispose(); (this.lager[o.typ] ||= []).push(o.g); }
  _drohnenStep(dt){
    const alle = [...this.drohnen, ...this.players.filter(p=>p.geist).map(p=>p.geist.d)];
    for(const d of alle){
      const eigen = !!d.geist, ds = eigen ? DR_S-3.5 : DR_S; let zh = eigen ? DR_H+0.5 : d.auftrag ? DR_H : 13;
      if(d.auftrag){
        d.t += dt; if(d.bahn && !d.los) d.bahn.a = Math.min(1, d.bahn.a+dt*5);
        if(!d.los && d.t>=(eigen ? 0.5 : WARN)){ d.los = true; if(!d.auftrag.hilft) this._wirf(d); d.weg = 0.45; } if(d.los){ d.weg -= dt; if(d.weg<=0){ d.auftrag = null; d.bahn = null; } else zh = eigen ? zh+0.8 : DR_H+1.2; }
        if(d.auftrag) d.x += (d.tx-d.x)*(1-Math.exp(-dt*7));
      }
      d.h += (zh-d.h)*(1-Math.exp(-dt*(zh>d.h ? 2.4 : 5))); d.s = this.c+ds; const vx = (d.x-(d.lx ?? d.x))/Math.max(dt,1e-3); d.lx = d.x; d.neig = misch(d.neig||0, klemm(-vx*0.05,-0.4,0.4), Math.min(1,dt*8));
      d.y = kante(d.s)+d.h+Math.sin(this.t*2.6+d.ph)*0.12; d.g.visible = d.h<12; d.g.position.set(d.x, d.y, -d.s); d.g.rotation.set(0.12, 0, d.neig);
      if(d.o?.typ==='WALZE'){ const e = d.paar, dy = e.y-d.y || 0, sr = SACHEN.WALZE.r; d.o.g.visible = d.g.visible; d.o.g.position.set((d.x+e.x)/2, d.y+dy/2-0.55-sr, -d.s); d.o.g.rotation.set(0,0,klemm(Math.atan2(dy, Math.max(4,e.x-d.x)),-0.25,0.25)); }
      else if(d.o){ const S = SACHEN[d.o.typ]; d.o.g.visible = d.g.visible; d.o.g.position.set(d.x, d.y-0.55-S.r, -d.s); d.o.g.rotation.set(0,0,d.neig); }
    }
  }
  _wirf(d){
    const typ = d.auftrag.typ, S = SACHEN[typ], o = d.o || this._hole(typ); d.o = null; const s = d.s;
    Object.assign(o, { S, x:S.quer ? 0 : d.x, s, r:Math.max(0.3, d.h-0.55-2*S.r), vr:0, vs:-S.v*0.45, vx:typ==='RAD' ? rnd(-1.3,1.3) : typ==='BALL' ? rnd(-0.8,0.8) : 0, rot:0, gier:0, von:d.auftrag.von, hit:new Set(), sicht:new Set(), bahn:d.bahn, t:0, ph:rnd(0,6), v:S.v*(1+Math.min(0.35,this.spiel/this.T*0.25)), id:(this._id = (this._id||0)+1) });
    if(o.bahn) o.bahn.o = o;
    o.fleck = new THREE.Mesh(this.fleckGeo, new THREE.MeshBasicMaterial({ color:typ==='BALL' ? '#a0104a' : '#0a0c22', transparent:true, opacity:0.3, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2 })); o.fleck.renderOrder = 1; this.welt.add(o.fleck); this.sachen.push(o);
  }
  _sachenStep(dt){
    for(let i=this.sachen.length-1;i>=0;i--){
      const o = this.sachen[i], S = o.S; o.t += dt; o.vs += (-o.v-o.vs)*Math.min(1,dt*3.5);
      if(o.typ==='SAUG'){ // Saugroboter schwenkt zum nächsten Läufer
        let b = null, bd = 12; for(const p of this.players){ if(!p.alive) continue; const q = o.s-p.s; if(q>1.5 && q<bd){ bd = q; b = p; } } o.vx += (klemm(b ? (b.x-o.x)*1.6 : 0,-2.6,2.6)-o.vx)*Math.min(1,dt*3); }
      const a = steigung(o.s); o.s += o.vs*dt; o.x += o.vx*dt; const b = steigung(o.s); if(a!==b) o.vr += (a-b)*o.vs*0.8;
      if(!S.quer && Math.abs(o.x)>W-S.hx){ o.x = Math.sign(o.x)*(W-S.hx); o.vx *= -0.8; }
      o.vr -= GRAV*dt; o.r += o.vr*dt;
      if(o.r<=0){ const k = Math.min(1,-o.vr/9); o.r = 0; o.vr = S.dreh==='gleit' ? 0 : Math.max(S.hop*rnd(0.8,1.15), -o.vr*0.32); const nah = klemm(1-(o.s-this.c)/26,0,1); if(o.vr>0.5 || k>0.4) this.sfx.bumm(o.typ, (0.35+k*0.65)*nah); if(k>0.45 && nah>0.1) for(const x of S.quer ? [-4.5,-1.5,1.5,4.5] : [o.x]) this._staub(x,o.s,3); }
      // Treffer
      for(const p of this.players){
        if(!p.alive || o.hit.has(p)) continue; const dx = p.x-o.x, ds = p.s-o.s, h = p.j, in_x = Math.abs(dx)<S.hx+0.33;
        if(in_x && Math.abs(ds)<S.hs+0.3 && h<o.r+S.h*0.82 && h+1.85>o.r+0.15){
          if(p.inv>0){ o.hit.add(p); continue; }
          o.hit.add(p); this._umhauen(p, o, Math.sign(dx)||1);
        } else if(ds>0.2 && !o.sicht.has(p)){ o.sicht.add(p); if(Math.abs(dx)<S.hx+0.4){ if(h>0.35){ p.stats.sprung++; if(hier(p)){ this.sfx.knapp(); this._funken(p, '#ffe08a', 6); } } } else if(Math.abs(dx)<S.hx+0.85) p.stats.knapp++; }
      }
      if(o.s<this.c-7){ this._zurueck(o); this.sachen.splice(i,1); }
    }
    for(let i=this.dosen.length-1;i>=0;i--){ const d = this.dosen[i]; let weg = d.s<this.c-2; for(const p of this.players) if(p.alive && p.stun<=0 && Math.hypot(p.x-d.x,p.s-d.s)<0.95 && p.j<1.6){ weg = true; p.boost = BOOST_T; p.stats.dosen++; this.sfx.dose(); this._funken(p,'#7fe8ff',12); if(hier(p)) this._banner('Energie!','',700); break; } if(weg){ d.g.removeFromParent(); this.dosen.splice(i,1); } }
    // rote Bahnen an die Treppe geben
    const B = this.arena.u.uBahn.value, l = []; for(const d of [...this.drohnen, ...this.players.filter(p=>p.geist).map(p=>p.geist.d)]) if(d.bahn && !d.los) l.push([d.bahn.x,d.bahn.w,this.c+DR_S+1,d.bahn.a]); for(const o of this.sachen) if(!o.S.quer) l.push([o.x,o.S.hx+0.12,o.s-0.3,0.9*klemm((o.s-this.c)/5,0,1)]);
    for(let i=0;i<B.length;i++) l[i] ? B[i].set(...l[i]) : B[i].set(0,0,0,0);
    // gelber Streifen: erst unter den Drohnen, dann vor der vordersten Walze
    const Q = this.arena.u.uQuer.value, wa = this.sachen.filter(o=>o.S.quer && o.s>this.c).sort((a,b)=>a.s-b.s)[0], dw = this.drohnen.find(d=>d.auftrag?.typ==='WALZE' && !d.auftrag.hilft && !d.los);
    if(wa) Q.set(wa.s-0.3, klemm((wa.s-this.c)/5,0,1)); else if(dw) Q.set(this.c+DR_S, Math.min(1,dw.t*4)); else Q.y = 0;
  }
  _umhauen(p, o, seite){
    const S = o.S; p.stun = STUN+S.wucht*0.02; p.inv = p.stun+SCHUTZ; p.vs = -S.wucht*0.6; p.vx = seite*rnd(1.5,3.2); p.vj = 5+S.wucht*0.12; p.j = Math.max(p.j,0.05); p.dash = 0; p.boost = 0; p.stats.treffer++; p.dreh = 0;
    this.sfx.treffer(); this._funken(p, p.m.color, 14); this._welle(p); if(!S.quer){ o.vr = Math.max(o.vr,2.5); o.vs *= 0.6; }   // die Walze rollt für alle gleich weiter
    if(o.von && o.von!==p){ o.von.stats.wuerfe++; this._feed(`${o.von.m.name} trifft ${p.m.name}`, o.von.m.color); if(hier(o.von)) this._banner('Treffer!', p.m.name, 900); this.emotes?.bot(o.von,0,0.6); }
    if(hier(p)){ this.shake = Math.max(this.shake,0.75); if(!(o.von && hier(o.von))) this._banner('Autsch!', `${S.name} erwischt dich`, 800); } else if(p.bot) this.emotes?.bot(p,2,0.35);
  }

  // ---------- Eingaben ----------
  _mensch(p){
    const k = this.keys, T = this.touch, set = p.m.human, solo = !this._zwei(); let x = 0, z = 0, jump = false, dash = false;
    if(set===0){ if(k.has('KeyA')) x--; if(k.has('KeyD')) x++; if(k.has('KeyW')) z++; if(k.has('KeyS')) z--; jump = k.has('Space') || T.jump; dash = this.maus || k.has('ShiftLeft') || T.dash; if(T.active){ x = T.x; z = -T.z; } }
    if(set===1 || solo){ if(k.has('ArrowLeft')) x--; if(k.has('ArrowRight')) x++; if(k.has('ArrowUp')) z++; if(k.has('ArrowDown')) z--; jump = jump || k.has('Enter') || k.has('NumpadEnter'); dash = dash || k.has('ShiftRight') || k.has('Numpad0'); }
    const l = Math.hypot(x,z); if(l>1){ x/=l; z/=l; } return { x, z, jump, dash };
  }
  _bot(p, dt){
    const ai = p.ai, Lv = this.level; ai.t -= dt;
    const kennt = o=>{ let v = ai.seh.get(o); if(!v){ v = { seh:Math.random()<Lv.sicht, spr:Math.random()<Lv.sprung }; if(o.S?.quer){ v.seh = true; v.spr = Math.random()<1-(1-Lv.sprung)*0.55; } ai.seh.set(o,v); } return v; };
    if(ai.t<=0){
      ai.t = Lv.think*rnd(0.75,1.25); if(ai.seh.size>60) ai.seh.clear();
      const vor = p.s-this.c, vz = vor>ai.platz ? klemm(this.v/SPEED,0.3,1) : 1, vp = SPEED*vz; let best = -1e9, bx = p.x, bz = vz;
      const gef = []; for(const o of this.sachen) if(!o.S.quer && o.s>p.s-1 && kennt(o).seh) gef.push({ x:o.x, vx:o.vx, s:o.s, v:-o.vs, S:o.S, r:o.r, vr:o.vr, spr:o.S.spr && kennt(o).spr });
      for(const d of this.drohnen) if(d.bahn && !d.los && kennt(d.bahn).seh) gef.push({ x:d.tx, vx:0, s:d.s, v:SACHEN[d.auftrag.typ].v*0.8, warte:WARN-d.t, S:SACHEN[d.auftrag.typ], r:0, vr:0, spr:false, fern:true });
      for(let i=-6;i<=6;i++) for(const zf of [1,0.35]){
        const zx = klemm(p.x+i*0.85,-RAND,RAND); let sc = -Math.abs(i)*0.09-Math.abs(zx-ai.lieb)*0.03-(zf<1 ? 0.5+Math.max(0,7-vor)*0.5 : 0)+Math.random()*0.08;
        for(const g of gef){ const v2 = vp*zf, q = g.s-p.s, tm = (q-(g.warte||0)*v2)/(v2+g.v)+(g.warte||0)*0.5; if(tm<-0.05 || tm>2.1) continue;
          const mx = p.x+klemm(zx-p.x,-QUER*tm,QUER*tm), ox = g.x+g.vx*tm, lue = Math.abs(mx-ox)-g.S.hx; if(g.S===SACHEN.BALL && !g.fern){ const rr = g.r+g.vr*tm-GRAV/2*tm*tm; if(rr>2.1) continue; }
          if(lue<0.75) sc -= (0.75-Math.max(-0.4,lue))*(g.spr ? 1.1 : 3.4)/(0.35+Math.max(0,tm))*(g.fern ? 0.45 : 1); }
        for(const o of this.players) if(o!==p && o.alive && Math.abs(o.s-p.s)<1.6 && Math.abs(o.x-zx)<0.9) sc -= 0.12;
        for(const d of this.dosen){ const q = d.s-p.s; if(q>0 && q<8 && Math.abs(d.x-zx)<0.7) sc += 0.5; }
        if(sc>best){ best = sc; bx = zx; bz = vz*zf; }
      }
      ai.zx = bx; ai.z = bz*Lv.tempo; if(Math.random()<0.02) ai.lieb = rnd(-4,4);
      ai.dash = p.cd<=0 && vor<5.5 && Math.random()<0.25;
    }
    // Springen genau dann, wenn das Hindernis gleich da ist
    let jump = false; if(p.j<=0.01) for(const o of this.sachen){ if(!o.S.spr) continue; const e = kennt(o); if(!e.seh || !e.spr) continue; const q = o.s-p.s, rv = p.vs-o.vs; if(q>0 && q-o.S.hs<rv*0.24+0.3 && Math.abs(p.x-o.x)<o.S.hx+0.55){ jump = true; break; } }
    const dx = (ai.zx ?? p.x)-p.x, x = klemm(dx*2.2,-1,1), dash = ai.dash; ai.dash = false; return { x, z:ai.z, jump, dash };
  }

  // ---------- Läufer ----------
  _step(dt){
    const spielt = this.phase==='play';
    for(const p of this.players){
      if(p.geist){ this._geist(p, dt); continue; } if(!p.alive){ if(p.koT!=null && (p.koT += dt)>KO_T){ p.koT = null; if(spielt && geladen()) this._werdeDrohne(p); } continue; }
      p.stun -= dt; p.inv -= dt; p.cd -= dt; p.dash -= dt; p.boost -= dt; p.will -= dt; let i = { x:0, z:0, jump:false, dash:false };
      if(spielt) i = p.bot ? this._bot(p, dt) : this._mensch(p);
      if(i.jump && !p.druckJ) p.will = 0.13; p.druckJ = i.jump && !p.bot; const boden = p.j<=0.001;
      if(p.stun<=0){
        if(p.will>0 && boden){ p.vj = JUMP; p.j = 0.02; p.will = 0; this.sfx.jump(); this._staub(p.x,p.s,2); }
        if(i.dash && !p.druckD && p.cd<=0 && spielt){ const l = Math.hypot(i.x,i.z); p.dx = l>0.2 ? i.x/l : 0; p.dz = l>0.2 ? i.z/l : 1; p.dash = DASH_T; p.cd = DASH_CD; this.sfx.dash(); this._staub(p.x,p.s,4); } p.druckD = i.dash && !p.bot;
        const sp = SPEED*(p.boost>0 ? BOOST : 1); let zx = i.x*QUER, zs = i.z*(i.z<0 ? 4.6 : sp); if(p.dash>0){ zx = p.dx*DASH_V*0.85; zs = p.dz*DASH_V; }
        const k = 1-Math.exp(-dt*(p.dash>0 ? 30 : boden ? 13 : 5)); p.vx += (zx-p.vx)*k; p.vs += (zs-p.vs)*k;
        if(Math.hypot(i.x,i.z)>0.15) p.face = Math.atan2(i.x,-i.z);
      } else if(boden){ const k = Math.exp(-dt*3.2); p.vx *= k; p.vs *= k; }
      p.x += p.vx*dt; p.s += p.vs*dt; if(Math.abs(p.x)>RAND){ p.x = Math.sign(p.x)*RAND; p.vx *= -0.2; }
      const ob = this.c+OBEN; if(p.s>ob && this.phase!=='intro'){ p.s = ob; p.vs = Math.min(p.vs,this.v); } if(!spielt) p.s = Math.max(p.s,this.c+1.5);
      if(p.j>0 || p.vj>0){ p.vj -= GRAV*dt; p.j += p.vj*dt; if(p.j<=0){ p.j = 0; p.vj = p.stun>0.3 ? 2.4 : 0; if(p.stun>0) this._staub(p.x,p.s,3); } }
      p.laeuft = boden && p.stun<=0 && Math.hypot(p.vx,p.vs)>0.8; p.stats.hoch = Math.max(p.stats.hoch, p.s);
    }
    const l = this._alive(); for(let a=0;a<l.length;a++) for(let b=a+1;b<l.length;b++){ const p = l[a], q = l[b]; if(Math.abs(p.j-q.j)>1.3) continue; let dx = q.x-p.x, ds = q.s-p.s, d = Math.hypot(dx,ds); if(d<R_PLAYER*2){ if(d<1e-4){ dx = 1; d = 1; } dx/=d; ds/=d; const u = (R_PLAYER*2-d)/2; p.x -= dx*u; p.s -= ds*u; q.x += dx*u; q.s += ds*u; if(p.dash>0 && q.dash<=0 && q.inv<=0) this._rempeln(p,q,dx,ds); else if(q.dash>0 && p.dash<=0 && p.inv<=0) this._rempeln(q,p,-dx,-ds); } }
    // unten aus dem Bild: raus
    if(spielt) for(const p of this._alive().sort((a,b)=>a.s-b.s)) if(p.s<this.c-0.15 && this.phase==='play') this._raus(p);
  }
  _rempeln(p, q, dx, ds){ q.stun = Math.max(q.stun,0.32); q.inv = 0.7; q.vx = dx*6.5; q.vs = ds>0.2 ? 1 : -3.2; p.dash = 0; p.vs = Math.min(p.vs,3); p.stats.rempler++; this.sfx.treffer(); this._funken(q,p.m.color,8); if(hier(q)) this.shake = Math.max(this.shake,0.45); }
  _raus(p){
    p.alive = false; this.out.push(p); p.chip.classList.add('out'); p.ring.visible = false; p.c.run?.(false); const cam = this._cam, w = this._w.set(p.x, p.gy+1, -p.s).project(cam);
    p.koT = 0; const mensch = hier(p), n = this.players.length-this.out.length+1; anzeige(()=>{ p.ko = { t:0, von:p.body.position.clone(), nx:klemm(w.x*0.9,-0.72,0.72), ny:mensch ? -0.12 : -0.3+rnd(-0.08,0.08), d:mensch ? 6.2 : 9.5, sp:(Math.random()<0.5 ? -1 : 1), mensch, klatsch:false }; });
    this.sfx.tone(700,0.45,{ type:'sine', vol:0.1, slide:0.4 }); this._feed(`${p.m.name} fliegt aus dem Bild (Platz ${n})`, p.m.color);
    if(this._alive().length<=1 && this.phase==='play'){
      zeitlupe(0.7,0.4); this.phase = 'end'; this.phaseT = 0; const w = this._alive()[0]; for(const d of this.drohnen) if(!d.los){ d.auftrag = null; d.bahn = null; }
      if(w){ w.stun = 0; w.inv = 99; w.face = 0; setTimeout(()=>{ if(this.active && w.alive){ w.c.run?.(false); w.c.cheer(); } },250); setTimeout(()=>{ if(this.active && this.phase==='end' && !this.tafel) this._banner(w.m.name, this.runden>1 ? `gewinnt Runde ${this.runde}` : 'ist ganz oben!', 0); }, 1100); this.sfx.finale(); announceOne(['{name} gewinnt!'],{ name:w.m.name }); }
    }
  }
  /** Figur ist gegen die Scheibe geklatscht: Sprung im Glas und Stempel */
  _riss(p){
    const k = p.ko, d = document.createElement('div'); d.className = 'tl-riss'+(k.mensch ? ' ich' : ''); d.style.left = (k.nx+1)*50+'%'; d.style.top = (1-k.ny)*50+'%'; d.style.setProperty('--c', p.m.color);
    let s = ''; const n = 13, A = []; for(let i=0;i<n;i++){ const a = (i+rnd(-.3,.3))/n*Math.PI*2, r = rnd(62,100); let q = 9, x = Math.cos(a)*9, y = Math.sin(a)*9, w = a, path = `M${x.toFixed(1)} ${y.toFixed(1)}`; const pts = [[x,y]]; while(q<r){ q += rnd(10,20); w += rnd(-.16,.16); x = Math.cos(w)*q; y = Math.sin(w)*q; path += `L${x.toFixed(1)} ${y.toFixed(1)}`; pts.push([x,y]); } s += `<path d="${path}" stroke-width="${rnd(.6,1.3).toFixed(2)}"/>`; A.push(pts); }
    for(let i=0;i<n;i++) for(const q of [1,2,3]){ const a = A[i][q], b = A[(i+1)%n][q]; if(a && b && Math.random()<0.72) s += `<path d="M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}" stroke-width=".55"/>`; }
    d.innerHTML = `<svg viewBox="-110 -110 220 220">${s}</svg><b>RAUS</b><small></small>`; d.querySelector('small').textContent = k.mensch && !this._zwei() ? `Platz ${this.players.length-this.out.indexOf(p)}` : p.m.name; this.hud.risse.append(d); setTimeout(()=>d.remove(), 2300);
    this.sfx.scheibe(k.mensch ? 1 : 0.55); this.shake = Math.max(this.shake, k.mensch ? 0.9 : 0.4); this.emotes?.menge(0,p,0.25);
  }
  _koStep(p, dt, cam){
    const k = p.ko; k.t += dt; const T1 = 0.5, T2 = 1.15, B = p.body, h = Math.tan(cam.fov*Math.PI/360)*k.d; p.kipp.rotation.set(0,0,0);
    const ziel = u=>cam.localToWorld(this._v.set(k.nx*h*cam.aspect, (k.ny-u)*h-1.0, -k.d));
    if(k.t<T1){ const u = k.t/T1, e = u*u*(1.6-0.6*u); B.position.lerpVectors(k.von, ziel(0), e); B.position.y += Math.sin(u*Math.PI)*2.2; B.rotation.set(0, Math.PI*(1-u), 0); p.kipp.rotation.set(-u*Math.PI*4, 0, k.sp*u*0.35); }
    else { if(!k.klatsch){ k.klatsch = true; this._riss(p); } const f = Math.max(0,k.t-T2), r = f*0.25+f*f*1.9; B.position.copy(ziel(r)); B.quaternion.copy(cam.quaternion); p.kipp.rotation.set(0.12,0,k.sp*(0.35+f*0.5)); const q = Math.min(1,(k.t-T1)*9); B.scale.set(CHAR_SCALE*(1+0.16*(1-q)+0.08), CHAR_SCALE*(1-0.12*(1-q)), CHAR_SCALE*0.45); if(f>0 && !k.quietsch){ k.quietsch = true; this.sfx.quietsch(k.mensch ? 1 : 0.5); } }
    if(k.t>KO_T){ p.ko = null; B.visible = false; B.scale.setScalar(CHAR_SCALE); }
  }

  // ---------- Wer raus ist, steuert eine Drohne ----------
  _werdeDrohne(p){
    const d = this._neueDrohne(p.m.color, klemm(p.x,-4.5,4.5)); d.geist = p; d.s = this.c+DR_S; p.geist = { d, cd:rnd(0.8,1.6), typ:pick(GEIST_POOL), held:true, zx:0, zt:0 };
    if(!p.bot) p.geist.cd = 0.8;
    if(hier(p)) this._banner('Jetzt wirfst du!', istTouch() ? 'Joystick: fliegen · SPRUNG: fallen lassen' : `${p.m.human===1 ? 'Pfeile: fliegen · Enter' : 'A/D: fliegen · Leertaste'}: fallen lassen`, 2400);
  }
  _geist(p, dt){
    const g = p.geist, d = g.d; g.cd -= dt; if(this.phase!=='play'){ if(hier0(p)) this.geistBar?.weg(); return; }
    if(!d.o && !d.auftrag && g.cd<GEIST_CD*0.6){ d.o = this._hole(g.typ); }
    let x = 0, wurf = false;
    if(p.bot){ g.zt -= dt; if(g.zt<=0){ g.zt = rnd(0.8,2); const o = pick(this._alive()); g.zx = o ? o.x+rnd(-1,1)*this.level.wurf : 0; } x = klemm((g.zx-d.x)*1.2,-0.8,0.8); wurf = g.cd<-1.2 && Math.random()<dt*0.7; }
    else { const i = this._mensch(p); x = i.x; const h = i.jump || i.dash; wurf = h && !g.held; g.held = h; }
    if(!d.auftrag || d.los) d.x = klemm(d.x+x*8.5*dt,-W+0.6,W-0.6);
    if(wurf && g.cd<=0 && !d.auftrag){ this._auftrag(d, g.typ, d.x, p); g.typ = pick(GEIST_POOL); g.cd = GEIST_CD; }
    if(hier0(p)) this.geistBar?.zeige('Deine Drohne', g.cd>0 ? `${SACHEN[g.typ].name} wird geladen …` : `${SACHEN[g.typ].name} bereit: ${istTouch() ? 'SPRUNG drücken' : 'Leertaste'}`, 1-Math.max(0,g.cd)/GEIST_CD);
  }

  // ---------- Darstellung ----------
  _gelenke(p){ let J = p.J; if(!J || !J.LegL?.parent){ J = p.J = {}; p.c.root.traverse(o=>{ if(/^(LegL|LegR|ArmL|ArmR|Spine)$/.test(o.name) && !J[o.name]) J[o.name] = o; }); } return J.LegL ? J : null; }
  _pose(p){
    const J = this._gelenke(p); if(!J) return; const a = p.laufA||0, s = Math.sin(p.schritt*Math.PI*2);
    if(p.ko){ const k = p.ko.klatsch; J.LegL.rotation.x = k ? -0.35 : Math.sin(this.t*20)*0.8; J.LegR.rotation.x = k ? -0.35 : -Math.sin(this.t*20)*0.8; for(const n of ['ArmL','ArmR']) if(J[n]) J[n].rotation.x = k ? -2.7 : -2.4+Math.sin(this.t*24)*0.5; return; }
    if(a>0.01){ J.LegL.rotation.x = misch(J.LegL.rotation.x,s*1.05,a); J.LegR.rotation.x = misch(J.LegR.rotation.x,-s*1.05,a); if(J.ArmL) J.ArmL.rotation.x = misch(J.ArmL.rotation.x,-s,a); if(J.ArmR) J.ArmR.rotation.x = misch(J.ArmR.rotation.x,s,a); }
    let arm = null; if(p.dash>0) arm = -2.9; else if(p.stun>0) arm = -2.5+Math.sin(this.t*22)*0.5; else if(p.j>0.15) arm = -2.1; if(arm!=null) for(const n of ['ArmL','ArmR']) if(J[n]) J[n].rotation.x = arm;
    if(p.j>0.15 && p.stun<=0){ J.LegL.rotation.x = 0.7; J.LegR.rotation.x = -0.7; }
  }
  _visuals(dt, cam){
    const t = this.t;
    for(const p of this.players){
      if(p.geist) continue; p.c.update(t, dt);
      if(p.ko){ this._koStep(p, dt, cam); this._pose(p); continue; } if(!p.alive) continue;
      const g = tritt(p.s); p.gy += (g-p.gy)*(1-Math.exp(-dt*22)); p.gy = klemm(p.gy,g-0.5,g+0.5); const v = Math.hypot(p.vx,p.vs);
      if(this.phase!=='end') p.c.run?.(p.laeuft, klemm(v/2.6,0.7,3)); p.laufA = misch(p.laufA||0, p.laeuft ? 1 : 0, Math.min(1,dt*12)); const alt = p.schritt; p.schritt += Math.max(v,p.laeuft ? 3 : 0)*dt/1.9*p.laufA; this._pose(p);
      if(p.boost>0 && Math.random()<dt*30) this._spur(p); 
      p.body.position.set(p.x, p.gy+p.j+Math.abs(Math.sin(p.schritt*Math.PI*2))*0.1*p.laufA, -p.s); p.body.rotation.y += winkel(p.face-p.body.rotation.y)*Math.min(1,dt*13);
      let rx = 0.16*p.laufA, rz = Math.sin(p.schritt*Math.PI*2)*0.05*p.laufA;
      if(p.stun>0){ p.dreh += dt; rx = p.j>0.05 || p.dreh<0.5 ? -p.dreh*11 : misch(-1.45,0,klemm(1-p.stun/0.3,0,1)); } else if(p.dash>0) rx = 1.05;
      p.kipp.rotation.x = p.stun>0 ? rx : p.kipp.rotation.x+winkel(rx-p.kipp.rotation.x)*Math.min(1,dt*16); p.kipp.rotation.z = rz;
      p.body.visible = !(p.inv>0 && p.stun<=0 && p.inv<50 && Math.sin(t*30)>0.55); p.ring.visible = p.stun<=0; p.ring.position.set(p.x, g+0.025, -p.s); p.ring.material.opacity = p.cd>0 ? 0.4 : 0.95;
    }
    for(const o of this.sachen){
      const S = o.S, g = o.g, y = kante(o.s)-0.06; o.rot += -o.vs*dt/Math.max(0.5,S.r); const st = Math.atan(steigung(o.s)); o.neig = misch(o.neig ?? st, st, Math.min(1,dt*10)); let h = S.r;
      if(S.dreh==='roll') g.rotation.set(o.rot,0,o.vx*-0.06); else if(S.dreh==='purzel'){ g.rotation.set(o.rot*0.8,0,Math.sin(o.ph+o.t*2)*0.12); h = S.r+Math.abs(Math.sin(o.rot*1.6))*0.22; if(o.typ==='AUTOMAT') h = 0.62+0.75*Math.abs(Math.cos(o.rot*0.8)); }
      else if(S.dreh==='kreisel'){ o.gier += dt*7; g.rotation.set(o.neig,o.gier,Math.sin(o.t*9)*0.2,'XYZ'); } else if(S.dreh==='rutsch') g.rotation.set(o.neig+Math.sin(o.t*13)*0.05,Math.sin(o.ph+o.t*1.7)*0.14,Math.sin(o.t*11)*0.03); else g.rotation.set(o.neig,Math.sin(o.t*5)*0.4-o.vx*0.15,0);
      if(o.typ==='BALL'){ const q = klemm(1-o.r/0.5,0,1)*0.14; g.scale.set(1+q*0.5,1-q,1+q*0.5); if(q>0.02) g.rotation.x = o.rot; }
      g.position.set(o.x, y+o.r+h, -o.s); const f = o.fleck; f.position.set(o.x, kante(o.s)+0.04, -o.s); f.rotation.x = -Math.PI/2+st; f.scale.set(S.quer ? S.hx : S.hx*1.15,Math.max(S.hs,0.5)*1.2,1); f.material.opacity = klemm(0.42-o.r*0.05,0.14,0.42);
    }
    for(const d of this.dosen){ d.g.visible = true; d.g.position.set(d.x, tritt(d.s)+1.15+Math.sin(t*3+d.ph)*0.12, -d.s); d.g.rotation.set(0.15,t*2.4+d.ph,0.15); }
    for(let i=this.fx.length-1;i>=0;i--){ const f = this.fx[i]; f.t += dt; f.update(f,dt); if(f.t>f.life){ f.obj.removeFromParent(); f.dispose?.(); this.fx.splice(i,1); } }
  }
  _kamera(dt, cam){
    // Mitlaufender Bildschirm: Die Strecke c liegt immer am unteren Bildrand, egal wie breit das Fenster ist
    const FOV = 50; if(Math.abs(cam.fov-FOV)>0.01){ cam.fov = FOV; cam.updateProjectionMatrix(); } const eng = Math.max(1, 1.42/cam.aspect), y = this.arena.mitte(this.c); this._cy = this._cy==null || Math.abs(this._cy-y)>12 ? y : misch(this._cy,y,Math.min(1,dt*6));
    const nick = -9.5*Math.PI/180, unten = nick-FOV/2*Math.PI/180+0.035, d = 10.6*eng, yc = this._cy-2.6; let hy = yc+Math.tan(-unten)*d, hs = this.c-d;
    const w = this.phase==='intro' ? Math.max(0,1-this.phaseT/2.8) : 0, e = w*w*(3-2*w); cam.position.set(Math.sin(e*0.9)*13, hy+e*9, -hs+e*5); this._v.set(0, hy+Math.tan(nick)*20-e*4, -hs-20); cam.lookAt(this._v);
    if(this.shake>0){ this.shake = Math.max(0,this.shake-dt*1.7); if(getFx().shake){ const s = this.shake*this.shake*0.45; cam.position.x += rnd(-.5,.5)*s; cam.position.y += rnd(-.5,.5)*s; } } cam.updateMatrixWorld();
  }
  _hudStep(dt){
    const H = this.hud; if(!H || !this._cam) return;
    for(const p of this.players){ const d = p.geist?.d; if(this.podium || p.ko || (!p.alive && !d)){ p.tag.style.opacity = 0; continue; } const w = d ? this._w.set(d.x,d.y+1.3,-d.s) : this._w.set(p.x,p.body.position.y+2.55,-p.s); w.project(this._cam); p.tag.style.left = (w.x+1)/2*innerWidth+'px'; p.tag.style.top = (1-w.y)/2*innerHeight+'px'; p.tag.style.opacity = w.z>1 || (d && w.y>0.86) ? 0 : d ? 0.75 : 1; }
    let gef = 0; if(this.phase==='play') for(const p of this.players) if(p.alive && !p.bot) gef = Math.max(gef, klemm(1-(p.s-this.c-0.3)/4.2,0,1)); H.rot.style.opacity = (gef*(0.75+0.25*Math.sin(this.t*12))).toFixed(2);
    if(gef>0.35){ this.gefahrT -= dt; if(this.gefahrT<=0){ this.gefahrT = 0.42-gef*0.22; this.sfx.gefahr(); } }
    if(this.phase==='play') gef>0.35 ? this._status('Schneller, du fällst aus dem Bild!', true) : this._status(`${this.runden>1 ? `Runde ${this.runde}/${this.runden} · ` : ''}Noch ${this._alive().length} auf der Treppe · Etage ${Math.max(1,Math.floor((this.c+8)/L)+1)}`); else if(this.phase==='end') this._status(this.runde<this.runden ? `Runde ${this.runde} vorbei` : 'Spiel vorbei');
  }

  // ---------- Ergebnis ----------
  ranking(){ if(!this.gewertet) this._werten(); return this._stand().map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, place:i+1, punkte:p.punkte })); }
  awards(){ return pickAwards([
      { title:'Hürdenläufer', stat:'sprung', min:2, text:v=>`${v}× über Hindernisse gesprungen` },
      { title:'Magnet', stat:'treffer', min:2, text:v=>`${v}× von Sachen getroffen` },
      { title:'Drohnenpilot', stat:'wuerfe', min:1, text:v=>`${v} Treffer aus der Luft` },
      { title:'Rempler', stat:'rempler', min:1, text:v=>`${v}× andere weggerempelt` },
      { title:'Koffein-Fan', stat:'dosen', min:2, text:v=>`${v} Energy-Dosen getrunken` },
      { title:'Haarscharf', stat:'knapp', min:3, text:v=>`${v}× knapp vorbeigelaufen` },
    ], this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, ...p.stats }))).slice(0,4); }
  _showResult(){
    this._result = true; const r = this.ranking(); this.onFinish?.(r); clearTimeout(this._bannerT); this.hud?.root.classList.add('podium'); if(this.nx) this.nx.style.display = 'none'; this.players.forEach(p=>{ p.body.visible = p.ring.visible = false; }); const s = this.c+2;
    this.podium = showPodium({ scene:this.scene, camera:this._cam, title:INFO.name, ranking:r, awards:this.awards(), center:V(0,kante(s)+12,-s), exit:this.onExit ? 'Zurück' : '', again:this.onAgain ? 'Nochmal' : '' });
    this.podium.done.then(c=>{ this.podium = null; if(c==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Effekte ----------
  _fx(obj, life, update, dispose){ this.welt.add(obj); this.fx.push({ obj, t:0, life, update, dispose }); }
  _beam(p){ const m = new THREE.Mesh(new THREE.CylinderGeometry(0.8,0.8,16,24,1,true), new THREE.MeshBasicMaterial({ color:new THREE.Color(p.m.color).multiplyScalar(2.4), transparent:true, opacity:0, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending })); m.position.set(p.x,p.gy+8,-p.s); this._fx(m,1.3,f=>{ const u = f.t/f.life; m.material.opacity = Math.sin(u*Math.PI)*0.55; m.scale.set(1-u*0.6,1,1-u*0.6); },()=>{ m.geometry.dispose(); m.material.dispose(); }); }
  _funken(p, farbe, n=8){
    const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(1.7) }), im = new THREE.InstancedMesh(this._fGeo ||= new THREE.IcosahedronGeometry(0.09,0), mat, n), P = [], m4 = new THREE.Matrix4(); im.frustumCulled = false;
    for(let i=0;i<n;i++) P.push({ p:V(p.x,p.gy+p.j+1,-p.s), v:V(rnd(-3.4,3.4),rnd(2,5.4),rnd(-3.4,3.4)-this.v*0.6) }); const set = (dt,s)=>{ P.forEach((q,i)=>{ q.v.y -= 12*dt; q.p.addScaledVector(q.v,dt); im.setMatrixAt(i,m4.makeScale(s,s,s).setPosition(q.p)); }); im.instanceMatrix.needsUpdate = true; }; set(0,1); this._fx(im,0.7,(f,dt)=>set(dt,Math.max(0.01,1-f.t/f.life)),()=>{ mat.dispose(); im.dispose(); });
  }
  _staub(x, s, n=1){ for(let i=0;i<n;i++){ const m = new THREE.Mesh(this._dGeo ||= new THREE.SphereGeometry(0.17,8,6), new THREE.MeshBasicMaterial({ color:'#f3ecff', transparent:true, opacity:0.6, depthWrite:false })), a = rnd(0,6.28), g = rnd(0.5,1.6); m.position.set(x+rnd(-.2,.2),tritt(s)+0.12,-s+rnd(-.2,.2)); this._fx(m,0.5,(f,dt)=>{ const u = f.t/f.life; m.scale.setScalar(0.6+u*1.7); m.position.x += Math.cos(a)*g*dt; m.position.z += Math.sin(a)*g*dt; m.position.y += dt*0.8; m.material.opacity = 0.6*(1-u); },()=>m.material.dispose()); } }
  _spur(p){ const m = new THREE.Mesh(this._dGeo ||= new THREE.SphereGeometry(0.17,8,6), new THREE.MeshBasicMaterial({ color:new THREE.Color(0.5,1.7,2.4), transparent:true, opacity:0.8, depthWrite:false })); m.position.set(p.x+rnd(-.35,.35),p.gy+p.j+rnd(0.3,1.6),-p.s+0.4); this._fx(m,0.4,f=>{ const u = f.t/f.life; m.scale.set(0.8-u*0.6,0.8-u*0.6,1+u*4); m.material.opacity = 0.8*(1-u); },()=>m.material.dispose()); }
  _welle(p){ const m = new THREE.Mesh(this._wGeo ||= new THREE.RingGeometry(0.8,1,40), new THREE.MeshBasicMaterial({ color:new THREE.Color(p.m.color).multiplyScalar(1.8), transparent:true, depthWrite:false, side:THREE.DoubleSide })); m.position.set(p.x,p.gy+1.1,-p.s+0.5); this._fx(m,0.35,f=>{ const u = f.t/f.life; m.scale.setScalar(0.3+u*1.9); m.material.opacity = 1-u; },()=>m.material.dispose()); }
}

// ---------- CSS ----------
const CSS = `
.mg.tl{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff;overflow:hidden}
.mg.tl .hidden{display:none!important}
.mg.tl.podium>*{display:none!important}
.mg.tl.tafel>:not(.pt){visibility:hidden}
.mg.tl .mg-top{position:absolute;top:12px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:7px;width:min(96vw,calc(100vw - 640px));min-width:min(96vw,420px)}
.mg.tl .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.mg.tl .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);font-size:13px;font-weight:600;transition:opacity .3s}
.mg.tl .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.mg.tl .mg-chip.out{opacity:.5} .mg.tl .mg-chip.out span{text-decoration:line-through}
.mg.tl .mg-chip b{min-width:20px;padding:0 5px;border-radius:99px;background:rgba(255,255,255,.18);text-align:center;font-weight:800}
.mg.tl .mg-status{position:absolute;right:14px;top:14px;font-weight:700;font-size:14px;padding:5px 15px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.14)}
.mg.tl .mg-status.warn{background:rgba(170,24,24,.88);border-color:#ff8a7a}
.mg.tl .mg-banner{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;font-size:clamp(28px,6.5vw,78px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);width:96vw}
.mg.tl .mg-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:10px;opacity:.95}
.mg.tl .mg-banner.pop{animation:tlPop .45s cubic-bezier(.2,1.6,.4,1)}
@keyframes tlPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.mg.tl .mg-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;background:rgba(8,12,34,.62);border:1px solid rgba(255,255,255,.18)}
.mg.tl .mg-tag::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:6px;vertical-align:1px}
.mg.tl .mg-tag.you{border-color:#ffd23f}
.mg.tl .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#c5d0ee;background:rgba(8,12,34,.55);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.mg.tl .tl-feed{position:absolute;left:14px;top:92px;display:grid;gap:5px;justify-items:start}
.mg.tl .tl-feed div{font-size:13px;font-weight:600;padding:5px 11px;border-radius:11px;background:rgba(8,12,34,.62);border-left:3px solid var(--c);animation:tlFeed 5s both}
@keyframes tlFeed{0%{opacity:0;transform:translateX(-14px)}6%,85%{opacity:1;transform:none}100%{opacity:0}}
.mg.tl .tl-rot{position:absolute;inset:auto 0 0 0;height:34%;opacity:0;background:linear-gradient(0deg,rgba(255,30,30,.72),rgba(255,30,30,.18) 45%,transparent)}
.mg.tl .tl-risse{position:absolute;inset:0}
.mg.tl .tl-riss{position:absolute;width:min(46vh,46vw);aspect-ratio:1;transform:translate(-50%,-50%);animation:tlRiss 2.3s both}
.mg.tl .tl-riss.ich{width:min(86vh,86vw)}
.mg.tl .tl-riss svg{position:absolute;inset:0;overflow:visible;filter:drop-shadow(0 0 2px rgba(20,30,80,.7))}
.mg.tl .tl-riss path{fill:none;stroke:rgba(255,255,255,.92);stroke-linecap:round}
.mg.tl .tl-riss b{position:absolute;left:50%;top:84%;transform:translate(-50%,-50%) rotate(-9deg);font:900 clamp(17px,3.4vh,34px) Unbounded,Rubik,sans-serif;padding:.12em .5em;border-radius:.3em;color:#fff;background:#e6212f;border:.1em solid #fff;box-shadow:0 .2em .8em rgba(0,0,0,.45);animation:tlStempel .32s .12s cubic-bezier(.2,1.5,.4,1) both}
.mg.tl .tl-riss.ich b{top:73%;font-size:clamp(34px,9vh,92px)}
.mg.tl .tl-riss small{position:absolute;left:50%;top:97%;transform:translate(-50%,0);font-weight:800;font-size:14px;padding:2px 11px;border-radius:99px;background:rgba(8,12,34,.8);border:2px solid var(--c);white-space:nowrap}
.mg.tl .tl-riss.ich small{top:82%;font-size:20px}
@keyframes tlRiss{0%{opacity:0;scale:.5}5%{opacity:1;scale:1}78%{opacity:1}100%{opacity:0}}
@keyframes tlStempel{from{opacity:0;scale:2.6}}
.mg.tl .mg-stick{position:absolute;left:24px;bottom:24px;width:130px;height:130px;border-radius:50%;background:rgba(8,12,34,.4);border:2px solid rgba(255,255,255,.2);pointer-events:auto;touch-action:none}
.mg.tl .mg-stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.35)}
.mg.tl .mg-btn{position:absolute;border-radius:50%;border:2px solid rgba(255,255,255,.35);display:grid;place-items:center;font-family:Unbounded,sans-serif;font-weight:700;font-size:12px;pointer-events:auto;touch-action:none;color:#fff;user-select:none}
.mg.tl .mg-btn.jump{right:20px;bottom:20px;width:98px;height:98px;background:radial-gradient(circle at 50% 35%,rgba(110,220,255,.8),rgba(20,80,140,.85))}
.mg.tl .mg-btn.dash{right:128px;bottom:26px;width:80px;height:80px;background:radial-gradient(circle at 50% 35%,rgba(255,150,90,.85),rgba(150,50,20,.85))}
@media (max-width:700px){ .mg.tl .mg-top{top:66px} .mg.tl .mg-chip{font-size:11px;padding:3px 8px} .mg.tl .mg-help{display:none} .mg.tl .tl-feed{top:180px} .mg.tl .mg-status{right:auto;left:78px;top:22px;font-size:12px} }
@media (pointer:coarse){ .mg.tl .mg-help{display:none} }
@media (prefers-reduced-motion:reduce){ .mg.tl *{animation-duration:.01s!important} .mg.tl .tl-riss{animation:none!important} }
`;
