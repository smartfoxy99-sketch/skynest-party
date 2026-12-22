// Minispiel „Lava Run“ (alle gegen alle, 2–8 Spieler).
// Im Krater eines Vulkans steigt die Lava. Über den Spielern erscheint immer wieder eine neue schwebende Plattform,
// so wächst der Weg nach oben mit. Lava und Plattformen werden immer schneller. Wer die Lava berührt, ist raus,
// wer zuletzt noch steht, gewinnt die Runde.
//
// Benutzung (siehe lavarun.html / js/lavarun.js), gleiche Schnittstelle wie die anderen Minispiele:
//   const mg = new LavaRun({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', onFinish:ranking=>…, onAgain, onExit });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]
//   ranking: [{ id, name, color, skin, place, punkte }] – Platz 1 zuerst
//
// Die Spiellogik (_step) arbeitet nur mit Eingaben pro Spieler. Für den Online-Modus läuft sie später nur beim Host.
//
// Der Weg besteht aus Stufen: jede Stufe hat eine sichere Plattform (`haupt`) und manchmal eine zweite daneben (`neben`),
// die bröckeln kann, dafür liegt dort öfter ein Kristall. Plattformen sind zum Rechnen Kreise mit Mitte, Höhe und Radius.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { showIntro, showPodium, announceOne, getFx, pickAwards } from './common.js';
import { zeigeTafel, TAFEL_ZEIT } from './tafel.js';
import { leise, spielZeit, zeitlupe, zeitlupeAus, nxRoot, geisterLeiste, geisterLook, geistTasten, geistFlugText, geistAktionText, createEmotes, istTouch, gemischt, nachWert } from './neu.js';
import { hier, hier0 } from './netzlage.js';
import * as M from './mathe.js';
import { ActionMusik } from './actionmusik.js';
import { createZoom, hinterKopf } from './kamera.js';
import { LAVA, ladeModelle, baue, neueMaterialien, lavaSchein, lavaTextur, glutMat } from './lavarun-modell.js';

export const INFO = {
  id:'lavarun', name:'Lava Run', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Die Lava steigt. Spring von Plattform zu Plattform nach oben, es kommt immer eine neue dazu. Alles wird immer schneller. Wer die Lava berührt, ist raus. Nach drei Runden gewinnt, wer die meisten Punkte hat.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const rnd = (a,b)=>a + Math.random()*(b-a);
const pick = a=>a[(Math.random()*a.length)|0];
const mix = (a,b,u)=>a+(b-a)*u;
const klemm = (x,a=0,b=1)=>Math.min(b, Math.max(a, x));
const winkel = d=>Math.atan2(Math.sin(d), Math.cos(d));

// ---------- Maße und Werte ----------
const RUNDEN = 3;                                 // Punkte je Runde: so viele, wie andere vor einem rausgeflogen sind
const LAVA_START = -7.5;                          // so tief liegt die Lava am Anfang unter der Startplatte
const LAVA_V0 = 0.52, LAVA_A = 0.0165;            // Tempo der Lava am Anfang (m/s) und wie schnell es zunimmt (m/s je Sekunde)
const VORSPRUNG = [11, 7, 55];                    // die neueste Plattform liegt so weit über der Lava: am Anfang, am Ende, nach so vielen Sekunden
const START_R = 6;                                // Startplatte
const WEG_R = 12.5;                               // so weit darf der Weg von der Kratermitte weg
const CHAR_SCALE = 1.1, R_PLAYER = 0.42, STRIDE = 2.0;
const SPEED = 6.6, GRAV = 22, JUMP = 9.8, DUESE = 9.4;       // Sprung: 2,2 m hoch, rund 4,5 m weit nach oben
const A_BODEN = 52, A_LUFT = 24;                  // wie schnell man Tempo aufnimmt
const KANTE = 0.11, PUFFER = 0.13;                // kurz nach der Kante / kurz vor der Landung zählt der Sprung noch
const DUESE_MAX = 2;                              // so viele Düsen-Sprünge kann man höchstens dabeihaben (Start: 1)
const BRUCH_T = 1.15, BRUCH_NEU = 2.6;            // so lange hält eine bröckelnde Platte, so lange dauert es, bis sie nachwächst
const BRUCH_GLUT = [1.9,0.20,0.012];              // Farbe in den Rissen, solange niemand darauf steht; danach wird sie gelb
const ANTEIL_GLEIT = [0.24,0.36], ANTEIL_BRUCH = [0.22,0.34];   // wie oft Platten sich bewegen / bröckeln: unten, oben
const BOMBE_WARN = 1.8, BOMBE_R = 1.9, SCHUB_WARN = 2.4, SCHUB_T = 4.2, SCHUB_H = 2.1;
const RAND = 85;                                  // Höhe des Kraterrands
const wandR = y=>20 + (y>0 ? y*0.24 : y*0.3);     // Radius des Kraters in dieser Höhe
const GEIST_SPEED = 11, BALL_V = 19, BALL_G = 9, BALL_CD = 3, BALL_STOSS = 3.4;

const BOT_LEVEL = {
  easy:   { think:0.55, speed:0.90, fehler:0.075, reflex:0.35 },
  normal: { think:0.34, speed:0.95, fehler:0.040, reflex:0.6 },
  hard:   { think:0.20, speed:0.99, fehler:0.020, reflex:0.85 },
  pro:    { think:0.11, speed:1.00, fehler:0.008, reflex:0.96 },
};

// ---------- Umrisse der Plattformen ----------
// Gerechnet mit mathe.js, damit die Umrisse online in jedem Browser exakt gleich sind.
// Radius je Winkel (Mittel 1), dieselben Formeln wie im Blender-Skript. Alle sind spiegelgleich, darum reicht der Betrag des Winkels.
const FORMEN = [p=>1+.03*M.cos(5*p), p=>1.12*Math.min(M.cos(Math.PI/6)/M.cos(Math.abs(p)%(Math.PI/3)-Math.PI/6), 1.10/1.12), p=>1+.17*M.cos(3*p)+.03*M.cos(6*p), p=>1/M.hypot(M.cos(p)/1.28, M.sin(p)/.79),
  p=>1+.24*M.cos(2*p)-.05*M.cos(4*p), p=>M.pow(M.pow(M.cos(p),4)+M.pow(M.sin(p),4),-.25), p=>1+.18*M.cos(p)+.10*M.cos(2*p)+.04*M.cos(3*p)].map(f=>{
  const N = 256, t = new Float32Array(N+1); let q = 0; for(let i=0;i<N;i++){ t[i] = f((i<=N/2 ? i : i-N)/N*Math.PI*2); q += t[i]*t[i]/N; } q = Math.sqrt(q); for(let i=0;i<N;i++) t[i] /= q; t[N] = t[0];
  return { t, N, min:Math.min(...t), max:Math.max(...t) }; });
/** Umriss-Faktor in Weltrichtung a (Winkel in der x-z-Ebene) für Form f, um dreh gedreht */
const umriss = (f, dreh, a)=>{ if(f==null) return 1; const F = FORMEN[f]; let u = (a+dreh)/(Math.PI*2); u = (u-Math.floor(u))*F.N; const i = Math.min(F.N-1, u|0); return F.t[i]+(F.t[i+1]-F.t[i])*(u-i); };
/** Radius der Platte in Richtung (dx,dz) */
const rand = (p, dx, dz)=>p.form==null ? p.r : p.r*umriss(p.form, p.dreh, Math.atan2(dz,dx));
/** Abstand zum Rand, negativ = auf der Platte */
const abstand = (p, x, z)=>{ const dx = x-p.x, dz = z-p.z, d = Math.hypot(dx,dz); return d-rand(p,dx,dz); };
/** Spalt zwischen zwei Platten (Mittelpunkte der Bahn) */
const spalt = (p, q)=>{ const dx = q.mx-p.mx, dz = q.mz-p.mz; return Math.hypot(dx,dz)-rand(p,dx,dz)-rand(q,-dx,-dz); };

// ---------- Ton ----------
class Sfx {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; }
  _c(){
    if(!this.ctx){ try{
      const c = this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = c.createGain(); this.out.connect(c.destination);
      // Dauer-Rauschen: tiefes Grollen und Blubbern der Lava
      const len = c.sampleRate*4, b = c.createBuffer(1, len, c.sampleRate), ch = b.getChannelData(0); let l = 0;
      for(let i=0;i<len;i++){ l = l*0.985 + (Math.random()*2-1)*0.015; ch[i] = l*7*(0.75+0.25*Math.sin(i/c.sampleRate*Math.PI*2.5)); }
      const s = c.createBufferSource(); s.buffer = b; s.loop = true; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220;
      this.grollG = c.createGain(); this.grollG.gain.value = 0; s.connect(f); f.connect(this.grollG); this.grollG.connect(this.out); s.start();
    }catch(e){ this.ctx = null; return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*leise(0.3);
    return this.ctx;
  }
  tone(freq, dur, { type='triangle', vol=0.12, slide=0, delay=0 }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq*slide), t+dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t+dur+0.02);
  }
  noise(dur, { vol=0.4, freq=900, type='lowpass', end=80, delay=0 }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime + delay;
    const len = Math.floor(c.sampleRate*dur), b = c.createBuffer(1, len, c.sampleRate), ch = b.getChannelData(0);
    for(let i=0;i<len;i++) ch[i] = (Math.random()*2-1)*Math.pow(1-i/len, 2);
    const s = c.createBufferSource(); s.buffer = b; const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40,end), t+dur);
    const g = c.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(this.out); s.start(t);
  }
  /** Grollen: 0…1, je näher die Lava */
  grollen(v){ if(this.ctx) this.grollG.gain.setTargetAtTime(v*0.5, this.ctx.currentTime, 0.3); }
  jump(){ this.tone(250, 0.18, { vol:0.09, slide:2 }); }
  land(){ this.noise(0.09, { vol:0.12, freq:700, end:150 }); }
  duese(){ this.noise(0.4, { vol:0.3, freq:600, type:'bandpass', end:3200 }); this.tone(320, 0.35, { type:'sine', vol:0.12, slide:2.6 }); }
  plopp(i){ const T = [0,3,5,7,10]; this.tone(392*Math.pow(2, (T[i%5]+12*((i/5|0)%2))/12), 0.28, { type:'sine', vol:0.07 }); this.tone(196, 0.2, { type:'triangle', vol:0.05, slide:1.9 }); }
  kristall(){ [1046,1318,1568].forEach((f,i)=>this.tone(f, 0.18, { type:'sine', vol:0.07, delay:i*0.06 })); }
  riss(){ for(let i=0;i<4;i++) this.tone(300+Math.random()*500, 0.05, { type:'square', vol:0.03, delay:i*0.08+Math.random()*0.04 }); this.noise(0.3, { vol:0.16, freq:2200, end:500 }); }
  bruch(){ this.noise(0.6, { vol:0.35, freq:800, end:70 }); this.tone(80, 0.5, { type:'sine', vol:0.22, slide:0.5 }); }
  zisch(){ this.noise(0.9, { vol:0.3, freq:5200, type:'highpass', end:1500 }); this.noise(0.5, { vol:0.4, freq:700, end:60 }); this.tone(300, 0.5, { type:'sine', vol:0.14, slide:0.2 }); }
  alarm(){ [587,784].forEach((f,i)=>this.tone(f, 0.16, { type:'square', vol:0.045, delay:i*0.17 })); }
  rumms(){ this.tone(58, 0.9, { type:'sine', vol:0.45, slide:0.5 }); this.noise(0.8, { vol:0.38, freq:500, end:60 }); }
  schub(){ this.tone(46, 2.4, { type:'sine', vol:0.4, slide:1.7 }); this.noise(2.4, { vol:0.3, freq:260, end:120 }); }
  ball(){ this.noise(0.14, { vol:0.16, freq:3000, type:'bandpass', end:900 }); }
  puff(){ this.noise(0.22, { vol:0.28, freq:2200, end:300 }); }
  finale(){ [440,523,659,880].forEach((f,i)=>this.tone(f, 0.3, { vol:0.12, delay:i*0.1 })); }
}

// ---------- Hilfen ----------
function canvasTex(w,h,draw){ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t; }
const glowMat = (r,g,b,o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b), ...o });
const h3 = (x,y,z)=>{ const s = Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453; return s-Math.floor(s); };
function rausch(x,y,z){ const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z), s=t=>t*t*(3-2*t), u=s(x-i),v=s(y-j),w=s(z-k);
  return mix(mix(mix(h3(i,j,k),h3(i+1,j,k),u),mix(h3(i,j+1,k),h3(i+1,j+1,k),u),v),mix(mix(h3(i,j,k+1),h3(i+1,j,k+1),u),mix(h3(i,j+1,k+1),h3(i+1,j+1,k+1),u),v),w); }
/** Wie weit die Kraterwand hier nach innen ragt (m) */
const beule = (a,y)=>{ const c = Math.cos(a), s = Math.sin(a), rippe = Math.abs(rausch(c*4.2+9, y*0.035, s*4.2+3)*2-1); return rausch(c*2.3+5, y*0.09, s*2.3+5)*3.2 + (1-rippe)*1.7 + rausch(c*9, y*0.42, s*9)*0.9 + (Math.floor(y/3.1+rausch(c*3,1,s*3)*2)%2 ? 0.35 : 0); };
const wand = (a,y)=>wandR(y)+1.7-beule(a,y)*0.35;

// Gemeinsames GLSL für alles, was fließt: gibt die Helligkeit 0…1 zurück
const FLUSS = `float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
  float fb(vec2 p){ return vn(p)*.5+vn(p*2.03+7.)*.26+vn(p*4.1+3.)*.14+vn(p*8.3)*.1; }
  vec3 glut(float x){ vec3 c=mix(vec3(.050,.012,.014),vec3(.62,.050,.006),smoothstep(.10,.42,x)); c=mix(c,vec3(1.75,.36,.02),smoothstep(.38,.66,x)); return mix(c,vec3(2.9,1.35,.22),smoothstep(.68,1.,x)); }`;

// ---------- Welt: der Vulkankrater ----------
function buildArena(mats){
  const scene = new THREE.Scene();
  const nebelTief = new THREE.Color('#4a1c2c'), nebelOben = new THREE.Color('#a58fc0');
  scene.fog = new THREE.FogExp2(nebelTief.clone(), 0.0085);
  const city = buildCity(scene, { minDist:210 }); city.group.position.y += RAND-60;
  const world = new THREE.Group(); scene.add(world);

  const hemi = new THREE.HemisphereLight('#b9b8ff', '#ff6a2a', 0.8); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0dc', 2.9); sun.castShadow = true; sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-17, right:17, top:17, bottom:-17, near:2, far:60 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04; scene.add(sun, sun.target);
  const kalt = new THREE.DirectionalLight('#6f9dff', 0.9); kalt.position.set(12, 8, 14); scene.add(kalt);
  const glutLicht = new THREE.PointLight('#ff6a1f', 90, 26, 1.6); scene.add(glutLicht);

  // Kraterwand: innen hoch bis zum Rand, außen wieder hinunter
  { const S = 240, reihen = []; for(let y=-26;y<=RAND;y+=1.15) reihen.push([y,0]); for(let i=1;i<=14;i++) reihen.push([RAND-i*i*0.62, i]);
    const P = [], F = [], I = [], c = new THREE.Color(), dunkel = new THREE.Color('#3b2b40'), hell = new THREE.Color('#75587a'), warm = new THREE.Color('#8a4a48');
    for(const [y,aus] of reihen) for(let i=0;i<S;i++){
      const a = i/S*Math.PI*2, r = aus ? wandR(RAND)+3+aus*aus*1.35+rausch(Math.cos(a)*5,y*0.1,Math.sin(a)*5)*5 : wand(a,y), zack = y>RAND-6 && !aus ? (rausch(Math.cos(a)*6,2,Math.sin(a)*6)-0.5)*7*klemm((y-RAND+6)/6) : aus ? (rausch(Math.cos(a)*6,2,Math.sin(a)*6)-0.5)*7*Math.max(0,1-aus/5) : 0;
      P.push(Math.cos(a)*r, y+zack, Math.sin(a)*r); const b = beule(a,y)/6, n = rausch(Math.cos(a)*7,y*0.3,Math.sin(a)*7); c.copy(dunkel).lerp(hell, klemm(b*1.1+n*0.35-0.1)).lerp(warm, n*0.35*(Math.sin(y*0.9+n*4)*0.5+0.5)); F.push(c.r,c.g,c.b); }
    for(let j=0;j<reihen.length-1;j++) for(let i=0;i<S;i++){ const a = j*S+i, b = j*S+(i+1)%S; I.push(a,b,a+S, b,b+S,a+S); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P,3)); g.setAttribute('color', new THREE.Float32BufferAttribute(F,3)); g.setIndex(I); g.computeVertexNormals();
    const uT = { value:0 }, m = lavaSchein(new THREE.MeshStandardMaterial({ vertexColors:true, roughness:0.92, side:THREE.DoubleSide }), { staerke:1.25, fels:0.55, uniforms:{ uZeit:uT },
      // glühende Adern im Fels, zur Lava hin heller
      extra:`float ri=length(wp.xz); if(wp.y<${(RAND-3).toFixed(1)}){ float ad=abs(lrN(wp*.23+lrN(wp*.6)*.9)*2.-1.), mk=smoothstep(.52,.72,lrN(wp*.085+11.)); float st=smoothstep(.05,.0,ad)*mk; totalEmissiveRadiance+=vec3(2.2,.38,.03)*(st*(.25+.6*exp(-h/16.))*(.75+.25*sin(uZeit*1.3+wp.y*.4))+.55*exp(-h/7.)); }` });
    const o = new THREE.Mesh(g, m); o.receiveShadow = true; o.frustumCulled = false; world.add(o); world.userData.uT = uT; }

  // Lavasee
  const FN = 6, fall = []; for(let i=0;i<FN;i++) fall.push({ a:i/FN*Math.PI*2+rnd(-.3,.3), w:rnd(2.2,3.8), oben:[30,58,42,74,36,66][i] });
  const see = new THREE.ShaderMaterial({ uniforms:{ uTex:lavaTextur(), uT:{value:0}, uR:{value:20}, uSchub:{value:0}, uP:{value:Array.from({length:10},()=>new THREE.Vector4(0,0,0,0))}, uF:{value:fall.map(()=>new THREE.Vector2())} },
    // die Oberfläche wogt langsam (nur Optik, gerechnet wird mit der mittleren Höhe)
    vertexShader:`varying vec3 vW; varying float vH; uniform float uT,uSchub; void main(){ vec4 w=modelMatrix*vec4(position,1.); vec2 p=w.xz; float t=uT*.55;
        vH=sin(p.x*.42+t)*.5+sin(p.y*.37-t*.8+p.x*.15)*.5+sin((p.x+p.y)*.23+t*.6)*.6; w.y+=vH*(.11+uSchub*.16)-.06; vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; varying float vH; uniform sampler2D uTex; uniform float uT,uR,uSchub; uniform vec4 uP[10]; uniform vec2 uF[${FN}]; ${FLUSS}
      mat2 dreh(float a){ float c=cos(a),s=sin(a); return mat2(c,-s,s,c); }
      // Farbe nach Temperatur: dunkelrot, orange, gelb, fast weiß
      vec3 heiss(float x){ vec3 c=vec3(.42,.022,.004)*smoothstep(.02,.30,x); c=mix(c,vec3(1.45,.19,.010),smoothstep(.24,.56,x)); c=mix(c,vec3(2.2,.68,.05),smoothstep(.56,.90,x)); return mix(c,vec3(2.7,1.35,.28),smoothstep(.95,1.4,x)); }
      void main(){ vec2 p=vW.xz; float d=length(p), t=uT;
        // Die Kruste treibt langsam im Kreis und verzieht sich dabei
        vec2 q=dreh(t*.010)*p; q+=vec2(sin(q.y*.21+t*.13)+.5*sin(q.y*.53-t*.21),cos(q.x*.19-t*.11)+.5*cos(q.x*.47+t*.17))*.55;
        vec2 u1=q/21., u2=dreh(1.1)*q/13.5+.37; float wahl=smoothstep(.44,.56,vn(q*.075+3.)); const float e=1./512.;
        vec3 A=mix(texture2D(uTex,u1).rgb,texture2D(uTex,u2).rgb,wahl); float gl=mix(texture2D(uTex,u1,4.5).g,texture2D(uTex,u2,4.5).g,wahl);
        vec2 gr=vec2(mix(texture2D(uTex,u1+vec2(e,0)).r,texture2D(uTex,u2+vec2(e,0)).r,wahl),mix(texture2D(uTex,u1+vec2(0,e)).r,texture2D(uTex,u2+vec2(0,e)).r,wahl))-A.r;
        // Wie heiß: große Zonen, die wandern, dazu Rand, Lavafälle und Platten in der Lava
        float zone=vn(p*.10+vec2(t*.05,-t*.04)), extra=smoothstep(uR*.84,uR*.99,d+zone*3.)*.22+uSchub*.07;
        for(int i=0;i<10;i++){ float r=distance(p,uP[i].xy), f=fract(t*.6+float(i)*.37); extra+=uP[i].w*(smoothstep(uP[i].z+1.8,uP[i].z-.1,r)*.55+.30*smoothstep(.40,.0,abs(r-uP[i].z-f*2.8))*(1.-f)); }
        for(int i=0;i<${FN};i++){ float r=distance(p,uF[i]), f=fract(t*.4+float(i)*.3); extra+=smoothstep(4.5,.3,r)*.55+.25*smoothstep(.55,.0,abs(r-f*7.5))*(1.-f); }
        // in den offenen Fugen fließt es: zähe Schlieren
        float fl=fb(vec2(q.x*1.1+sin(q.y*.9)*.6,q.y*1.1)+vec2(t*.22,-t*.16)), h=A.g*(.40+zone*.62)+extra*(.35+A.g*.85+(.5-A.r)*.35); h+=(fl-.48)*.55*smoothstep(.22,.6,h); h=min(h,1.05); h*=.94+.06*sin(t*1.7+zone*20.);
        // Kruste: Relief im Licht, glasiger Glanz, Widerschein der Glut
        vec3 n=normalize(vec3(-gr.x*3.4,.36,-gr.y*3.4)), L=normalize(vec3(-9.,20.,-8.)), V=normalize(cameraPosition-vW); float kr=1.-smoothstep(.20,.46,h);
        vec3 c=mix(vec3(.020,.013,.018),vec3(.062,.038,.044),A.b)*(.15+A.r*.85)*(.15+1.9*max(dot(n,L),0.)); c+=vec3(.42,.30,.36)*pow(max(dot(n,normalize(L+V)),0.),30.)*.45; c+=vec3(.50,.050,.006)*(gl*gl*1.1+extra*.25)*(.30+.9*max(0.,1.-n.y)*2.); c+=vec3(.09,.025,.035)*pow(1.-max(dot(n,V),0.),4.)*.6;
        c=c*kr+heiss(h)*(1.+vH*.05); float w=1.-exp(-pow(length(cameraPosition-vW)*.010,2.)); gl_FragColor=vec4(mix(c,vec3(.55,.13,.07),w*.7),1.); }` });
  const seeG = new THREE.RingGeometry(0.001, 1, 160, 48), seeM = new THREE.Mesh(seeG, see); seeM.rotation.x = -Math.PI/2; seeM.frustumCulled = false; world.add(seeM);

  // Basaltsäulen: die Wand besteht aus hunderten sechseckigen Säulen in Stufen, frei nur hinter den Lavafällen
  { const form = [[0.86,0],[1,-0.14],[1,-1]], P = [], I = []; for(const [f,y] of form) for(let i=0;i<6;i++) P.push(Math.sin(i*Math.PI/3)*f, y, Math.cos(i*Math.PI/3)*f); P.push(0,0,0);
    for(let i=0;i<6;i++){ const j = (i+1)%6; I.push(18,i,j); for(const k of [0,6]) I.push(k+i,k+6+i,k+j, k+j,k+6+i,k+6+j); } let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P,3)); g.setIndex(I); g = g.toNonIndexed(); g.computeVertexNormals();
    const L = []; for(let y=-22;y<RAND-1;y+=4.6){ const R = wandR(y), n = Math.round(R*Math.PI*2/1.75); for(let i=0;i<n;i++){ const a = (i+(y%2 ? 0.5 : 0)+rnd(-.18,.18))/n*Math.PI*2, w = rausch(Math.cos(a)*3.1+4,y*0.07,Math.sin(a)*3.1+4);
        if(fall.some(f=>y-4<f.oben && Math.abs(winkel(a-f.a))*R<f.w*0.5+1.1)) continue; const s = rnd(0.95,1.35), top = Math.min(RAND+2, y+rnd(0.4,4.8)); L.push({ x:Math.cos(a)*(R+0.55-w*2.1+rnd(-.35,.35)), z:Math.sin(a)*(R+0.55-w*2.1+rnd(-.35,.35)), top, h:rnd(6.5,9.5), s, d:rnd(-.2,.2), a }); } }
    const m = lavaSchein(new THREE.MeshStandardMaterial({ roughness:0.86 }), { staerke:1.5, fels:1.1 }), im = new THREE.InstancedMesh(g, m, L.length), o = new THREE.Object3D(), c = new THREE.Color(), A1 = new THREE.Color('#4c3b58'), A2 = new THREE.Color('#83689a'), A3 = new THREE.Color('#8f5560');
    L.forEach((q,i)=>{ o.position.set(q.x,q.top,q.z); o.rotation.set(rnd(-.03,.03),q.d-q.a,rnd(-.03,.03)); o.scale.set(q.s,q.h,q.s); o.updateMatrix(); im.setMatrixAt(i,o.matrix); im.setColorAt(i, c.copy(A1).lerp(A2,Math.random()*0.8).lerp(A3,Math.random()*0.35)); }); im.receiveShadow = true; im.frustumCulled = false; world.add(im); }

  // Lavafälle an der Wand
  const fallMat = new THREE.ShaderMaterial({ transparent:true, side:THREE.DoubleSide, uniforms:{ uT:see.uniforms.uT, uTex:see.uniforms.uTex },
    vertexShader:`varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; uniform float uT; uniform sampler2D uTex; ${FLUSS} void main(){ float q=abs(vUv.x-.5)*2.; vec2 k=vec2(vUv.x*.22+vW.x*.013,vW.y*.028);
        float n=fb(vec2(vUv.x*5.,vUv.y*.35+uT*1.3)+vW.xz*.2), m=fb(vec2(vUv.x*13.,vUv.y*.7+uT*2.2)); vec3 A=texture2D(uTex,k+vec2(n*.02,uT*.075)).rgb, B=texture2D(uTex,k*1.9+vec2(.4+m*.02,uT*.17)).rgb;
        float rand=q+(n-.5)*.7, a=smoothstep(1.,.86,rand); float x=.80-smoothstep(.25,1.,rand)*.34+(n-.5)*.55+(m-.5)*.75; x-=smoothstep(.42,.12,A.g)*(.12+.26*q)*smoothstep(.35,.75,A.r+.2)+smoothstep(.30,.08,B.g)*.13;
        gl_FragColor=vec4(glut(clamp(x,.08,.95))*.88,a); }` });
  for(const f of fall){ const P = [], U = [], I = []; let n = 0; for(let y=f.oben;y>-26;y-=0.9){ const r = wand(f.a,y)-0.45, w = f.w*(0.55+0.45*klemm((f.oben-y)/5)); for(const k of [-1,-0.45,0.45,1]){ const a = f.a+k*w/2/r, rr = r-(Math.abs(k)<0.5 ? 0.55 : -0.5); P.push(Math.cos(a)*rr,y,Math.sin(a)*rr); U.push(k*0.5+0.5,y); } if(n) for(let k=0;k<3;k++){ const b = n*4+k; I.push(b-4,b,b-3, b-3,b,b+1); } n++; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P,3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U,2)); g.setIndex(I); world.add(new THREE.Mesh(g, fallMat));
    const maul = new THREE.Mesh(new THREE.TorusGeometry(f.w*0.42, 0.28, 12, 40), mats.Metall); maul.position.set(Math.cos(f.a)*(wand(f.a,f.oben)-0.5), f.oben, Math.sin(f.a)*(wand(f.a,f.oben)-0.5)); maul.lookAt(0,f.oben,0); world.add(maul); const kern = new THREE.Mesh(new THREE.CircleGeometry(f.w*0.42, 32), glowMat(1.9,0.55,0.05)); kern.position.z = -0.1; maul.add(kern); }

  // Messringe: Laufstege rund um den Krater, dazu Höhen-Schilder
  const ringLicht = glowMat(0.3,1.9,2.5);
  for(let y=10;y<RAND-4;y+=15){ const r = wandR(y)-1.9;
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.24, 8, 140), mats.Metall); m.rotation.x = Math.PI/2; m.position.y = y; m.scale.z = 1.5; world.add(m);
    for(const dy of [-0.05]){ const l = new THREE.Mesh(new THREE.TorusGeometry(r-0.22, 0.055, 6, 140), ringLicht); l.rotation.x = Math.PI/2; l.position.y = y+dy; world.add(l); }
    const n = 18, st = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2,0.2,3.4), mats.Metall, n), o = new THREE.Object3D(); for(let i=0;i<n;i++){ const a = i/n*Math.PI*2+y; o.position.set(Math.cos(a)*(r+1.4), y-0.55, Math.sin(a)*(r+1.4)); o.lookAt(0,y+6,0); o.updateMatrix(); st.setMatrixAt(i,o.matrix); } st.frustumCulled = false; world.add(st); }
  const schild = (t,s,farbe)=>canvasTex(512,192,(g,w,h)=>{ g.textAlign='center'; g.textBaseline='middle'; g.font='900 96px Unbounded, Rubik, Arial, sans-serif'; g.shadowColor=farbe; g.shadowBlur=22; g.fillStyle=farbe; g.fillText(t,w/2,78); g.shadowBlur=0; g.fillStyle='#fff'; g.globalAlpha=.85; g.fillText(t,w/2,78); g.globalAlpha=1; g.font='700 30px Rubik, Arial, sans-serif'; g.fillStyle=farbe; g.fillText(s,w/2,158); });
  for(let y=10,i=0;y<RAND-4;y+=15,i++) for(let k=0;k<3;k++){ const a = 0.9+k*Math.PI*2/3+i*0.5, r = wandR(y)-2.4, m = new THREE.Mesh(new THREE.PlaneGeometry(7,2.62), new THREE.MeshBasicMaterial({ map:k===1 ? schild('LAVA RUN','SKYNEST PARTY · 2099','#ffb45a') : schild(`${y} m`,'VULKANSTATION 9','#7fe8ff'), transparent:true, depthWrite:false })); m.position.set(Math.cos(a)*r, y+2.4, Math.sin(a)*r); m.lookAt(0,y+1,0); world.add(m); }
  // Forschungskapseln an der Wand
  const stationen = []; for(let y=17,i=0;y<RAND-8;y+=15,i++) for(let k=0;k<3;k++){ const a = 0.2+k*Math.PI*2/3+i*0.9; stationen.push({ a, y:y+k*2.2 }); }
  ladeModelle().then(M=>{ const o = new THREE.Object3D(), z = new THREE.Matrix4(); for(const t of M.get('station')){ const im = new THREE.InstancedMesh(t.geo, mats[t.mat], stationen.length); stationen.forEach((s,i)=>{ const r = wand(s.a,s.y)+0.6; o.position.set(Math.cos(s.a)*r, s.y, Math.sin(s.a)*r); o.rotation.set(0, Math.atan2(-Math.cos(s.a),-Math.sin(s.a)), 0); o.scale.setScalar(1.25); o.updateMatrix(); im.setMatrixAt(i, z.multiplyMatrices(o.matrix, t.m4)); }); im.frustumCulled = false; world.add(im); } });

  // Funken, die aus der Lava aufsteigen
  const BOX = V(46,34,46), fu = { uT:see.uniforms.uT, uMitte:{value:V(0,0,0)}, uBox:{value:BOX}, uL:LAVA, uA:{value:1} }, fn = 520, fg = new THREE.InstancedBufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0],3)); fg.setIndex([0,1,2,0,2,3]); fg.setAttribute('aP', new THREE.InstancedBufferAttribute(new Float32Array(fn*4).map(()=>Math.random()),4)); fg.instanceCount = fn;
  const funken = new THREE.Mesh(fg, new THREE.ShaderMaterial({ transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, uniforms:fu,
    vertexShader:`attribute vec4 aP; uniform float uT,uL,uA; uniform vec3 uMitte,uBox; varying vec2 vQ; varying float vA; void main(){ float v=1.2+2.6*aP.w; vec3 b=vec3(aP.x*uBox.x,mod(aP.y*uBox.y+uT*v-uMitte.y,uBox.y),aP.z*uBox.z); vec3 p=vec3(b.x-uBox.x*.5+uMitte.x*.6,uMitte.y-uBox.y*.5+b.y,b.z-uBox.z*.5+uMitte.z*.6);
        p.x+=sin(uT*(.8+aP.w)+aP.x*50.)*.7; p.z+=cos(uT*(.7+aP.y)+aP.z*50.)*.7; vec4 mv=viewMatrix*vec4(p,1.); float h=p.y-uL; float g=(.025+.05*fract(aP.w*9.7)); mv.xy+=position.xy*g*vec2(1.,1.5); vQ=position.xy;
        vA=smoothstep(0.,1.,h)*exp(-h/13.)*smoothstep(1.5,4.,-mv.z)*(.6+.4*sin(uT*9.+aP.x*60.))*uA; gl_Position=projectionMatrix*mv; }`,
    fragmentShader:`varying vec2 vQ; varying float vA; void main(){ float d=length(vQ); gl_FragColor=vec4(vec3(3.2,1.1,.2)*smoothstep(1.,.1,d)*vA,1.); }` })); funken.frustumCulled = false; funken.renderOrder = 4; world.add(funken);

  // Blasen, die auf der Lava wachsen und platzen
  const bn = 14, blasen = new THREE.InstancedMesh(new THREE.SphereGeometry(1,20,12,0,Math.PI*2,0,Math.PI/2), new THREE.ShaderMaterial({ uniforms:{ uT:see.uniforms.uT }, vertexShader:`varying vec3 vN,vV,vP; void main(){ vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vP=w.xyz; vN=position; vV=normalize(cameraPosition-w.xyz); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vN,vV,vP; uniform float uT; ${FLUSS} void main(){ float f=1.-clamp(dot(normalize(vN),vV),0.,1.); float n=fb(vP.xz*2.2+vP.y*1.5+uT*.3); gl_FragColor=vec4(glut(clamp(.30+f*.5+(n-.45)*1.1,0.,1.)),1.); }` }), bn); blasen.frustumCulled = false; world.add(blasen);
  const bd = Array.from({length:bn},(_,i)=>({ t:-i*0.35, x:0, z:0, s:0.5, d:1.5 }));

  const o = new THREE.Object3D(), focus = V(0,0,0);
  const A = { scene, world, mats, see, fall, sun, onBlase:null,
    /** z: { lava, schub 0…1, fokus:Vector3, cam:Kamera } */
    update(t, dt, z){
      see.uniforms.uT.value = world.userData.uT.value = t; LAVA.value = z.lava; const R = wandR(z.lava)+1.4;
      seeM.position.y = z.lava; seeM.scale.setScalar(R); see.uniforms.uR.value = R-1.6; see.uniforms.uSchub.value = z.schub||0;
      fall.forEach((f,i)=>{ const r = wand(f.a,z.lava)-0.8; see.uniforms.uF.value[i].set(Math.cos(f.a)*r, Math.sin(f.a)*r); });
      const cy = z.cam ? z.cam.position.y : z.lava+10, hoch = klemm((cy-RAND+22)/24); city.group.visible = hoch>0; city.update(t, dt);
      scene.fog.density = mix(0.0085, 0.0018, hoch); scene.fog.color.lerpColors(nebelTief, nebelOben, hoch);
      focus.lerp(z.fokus, 1-Math.exp(-dt*5)); if(focus.distanceTo(z.fokus)>12) focus.copy(z.fokus);
      sun.target.position.copy(focus); sun.position.set(focus.x-9, focus.y+27, focus.z-8); glutLicht.position.set(focus.x*0.8, z.lava-1.2, focus.z*0.8); glutLicht.intensity = 75*(1+(z.schub||0)*0.6+Math.sin(t*3.1)*0.06);
      fu.uMitte.value.set(focus.x, cy, focus.z); fu.uA.value = 1+(z.schub||0);
      bd.forEach((b,i)=>{ b.t += dt; if(b.t>b.d){ if(b.s) A.onBlase?.(b.x,b.z,b.s); b.t = -rnd(0,1.4); b.d = rnd(1.1,2.4); b.s = rnd(0.35,1.05); const a = rnd(0,6.28), r = Math.sqrt(Math.random())*(R-4); b.x = Math.cos(a)*r; b.z = Math.sin(a)*r; }
        const u = klemm(b.t/b.d), s = b.t<0 ? 0.001 : b.s*Math.pow(u,0.6)*(1+Math.sin(t*9+i)*0.03); o.position.set(b.x,z.lava-0.05,b.z); o.rotation.set(0,0,0); o.scale.set(s,s*0.85,s); o.updateMatrix(); blasen.setMatrixAt(i,o.matrix); }); blasen.instanceMatrix.needsUpdate = true;
    } };
  return A;
}

const CSS = `
.mg.lr{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.mg.lr .hidden{display:none!important}
.mg.lr.podium>*{display:none!important}
.mg.lr.tafel>:not(.pt){visibility:hidden}
.mg.lr .mg-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,820px)}
.mg.lr .mg-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);background:linear-gradient(180deg,#fff3c4,#ffb03a 50%,#ff5a2a);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 14px rgba(255,110,40,.5))}
.mg.lr .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.mg.lr .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(24,10,28,.66);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);font-size:13px;font-weight:600;transition:opacity .3s}
.mg.lr .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.mg.lr .mg-chip.out{opacity:.5} .mg.lr .mg-chip.out span{text-decoration:line-through}
.mg.lr .mg-chip b{min-width:20px;padding:0 5px;border-radius:99px;background:rgba(255,255,255,.18);text-align:center;font-weight:800}
.mg.lr .mg-status{font-weight:700;font-size:15px;padding:6px 16px;border-radius:99px;background:rgba(24,10,28,.66);border:1px solid rgba(255,255,255,.14)}
.mg.lr .mg-status.warn{background:rgba(170,40,14,.88);border-color:#ffb06b}
.mg.lr .mg-banner{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;font-size:clamp(28px,6.5vw,78px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);white-space:pre-line;width:96vw}
.mg.lr .mg-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:10px;opacity:.95}
.mg.lr .mg-banner.pop{animation:lrPop .45s cubic-bezier(.2,1.6,.4,1)}
@keyframes lrPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.mg.lr .mg-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:2px 9px;border-radius:99px;background:rgba(24,10,28,.66);border:1px solid rgba(255,255,255,.18)}
.mg.lr .mg-tag::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:6px;vertical-align:1px}
.mg.lr .mg-tag.you{border-color:#ffd23f}
.mg.lr .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#f0d8cf;background:rgba(24,10,28,.6);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.mg.lr .lr-feed{position:absolute;left:14px;top:84px;display:grid;gap:5px;justify-items:start}
.mg.lr .lr-feed div{font-size:13px;font-weight:600;padding:5px 11px;border-radius:11px;background:rgba(24,10,28,.68);border-left:3px solid var(--c);animation:lrFeed 5s both}
@keyframes lrFeed{0%{opacity:0;transform:translateX(-14px)}6%,85%{opacity:1;transform:none}100%{opacity:0}}
.mg.lr .lr-hoehe{position:absolute;left:26px;top:31%;height:42%;width:14px;border-radius:9px;background:rgba(24,10,28,.6);box-shadow:inset 0 0 0 1px rgba(255,255,255,.22)}
.mg.lr .lr-hoehe u{position:absolute;left:1px;right:1px;bottom:1px;border-radius:8px;background:linear-gradient(180deg,#ffe27a,#ff8a1f 22px,#d92a08);box-shadow:0 0 14px rgba(255,110,30,.7)}
.mg.lr .lr-hoehe i{position:absolute;left:50%;width:13px;height:13px;border-radius:50%;background:var(--c);border:2px solid rgba(20,8,24,.85);transform:translate(-50%,50%)}
.mg.lr .lr-hoehe i.ich{width:20px;height:20px;border-color:#fff;z-index:2}
.mg.lr .lr-hoehe span{position:absolute;left:32px;transform:translateY(50%);white-space:nowrap;font-weight:800;font-size:14px;text-shadow:0 1px 5px #1a0614}
.mg.lr .lr-duese{position:absolute;left:50%;bottom:20px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:9px 18px 9px 14px;border-radius:18px;background:rgba(24,10,28,.74);border:2px solid rgba(255,255,255,.16);transition:border-color .15s,box-shadow .15s,background .15s}
.mg.lr .lr-duese span{display:grid;margin-left:4px;font-weight:800;font-size:15px;line-height:1.15;min-width:124px}
.mg.lr .lr-duese small{font-weight:600;font-size:12px;color:#c9b6c4}
.mg.lr .lr-duese i{width:19px;height:27px;clip-path:polygon(50% 0,100% 32%,82% 100%,18% 100%,0 32%);background:rgba(255,255,255,.17);transition:background .2s}
.mg.lr .lr-duese i.an{background:linear-gradient(180deg,#e6fcff,#38cdf5)}
.mg.lr .lr-duese.voll{border-color:rgba(96,220,255,.75)} .mg.lr .lr-duese.voll small{color:#8fe9ff}
.mg.lr .lr-duese.jetzt{border-color:#c9f7ff;background:rgba(10,92,128,.88);box-shadow:0 0 0 4px rgba(90,220,255,.25),0 0 30px rgba(70,210,255,.85)} .mg.lr .lr-duese.jetzt small{color:#fff}
.mg.lr .mg-btn.doppel{background:radial-gradient(circle at 50% 35%,rgba(150,240,255,.95),rgba(10,120,170,.92));border-color:#d8faff}
.mg.lr .lr-pfeil{position:absolute;width:46px;height:46px;margin:-23px;color:#7fe8ff;filter:drop-shadow(0 0 8px rgba(60,210,255,.8))}
.mg.lr .lr-glut{position:absolute;inset:0;opacity:0;background:linear-gradient(0deg,rgba(255,80,10,.75),rgba(255,90,10,.18) 26%,transparent 46%)}
.mg.lr .lr-ziel{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px;border-radius:50%;border:2px solid rgba(255,255,255,.85);box-shadow:0 0 8px rgba(60,0,0,.6)}
.mg.lr .lr-ziel::after{content:"";position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px;border-radius:50%;background:#fff}
.mg.lr .mg-stick{position:absolute;left:24px;bottom:24px;width:130px;height:130px;border-radius:50%;background:rgba(24,10,28,.4);border:2px solid rgba(255,255,255,.2);pointer-events:auto;touch-action:none}
.mg.lr .mg-stick b{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px;border-radius:50%;background:rgba(255,255,255,.35)}
.mg.lr .mg-btn{position:absolute;right:22px;bottom:24px;width:108px;height:108px;border-radius:50%;border:2px solid rgba(255,255,255,.35);display:grid;place-items:center;font-family:Unbounded,sans-serif;font-weight:700;font-size:12px;pointer-events:auto;touch-action:none;color:#fff;user-select:none;background:radial-gradient(circle at 50% 35%,rgba(255,170,80,.88),rgba(180,50,10,.88))}
@media (max-width:700px){ .mg.lr .mg-top{top:70px} .mg.lr .mg-chip{font-size:11px;padding:3px 8px} .mg.lr .mg-help{display:none} .mg.lr .lr-feed{top:190px} .mg.lr .lr-hoehe{left:14px;top:36%;height:30%} .mg.lr .lr-duese{bottom:170px} }
@media (pointer:coarse){ .mg.lr .mg-help{display:none} }
@media (max-height:480px){ .mg.lr .lr-feed{left:96px;top:66px} .mg.lr .mg-title{display:none} .mg.lr .mg-top{top:8px;gap:5px} .mg.lr .mg-chip{font-size:11px;padding:2px 8px} .mg.lr .mg-status{font-size:12px;padding:4px 12px} .mg.lr .lr-hoehe{top:18%;height:34%} .mg.lr .lr-duese{bottom:10px} }
`;

// ---------- Das Minispiel ----------
export class LavaRun {
  constructor({ getVolume }={}){
    this.mats = neueMaterialien(); this.arena = buildArena(this.mats); this.scene = this.arena.scene; this.world = this.arena.world; this.sfx = new Sfx(getVolume); this.musik = new ActionMusik(getVolume, 'lava');
    // Art der Plattform: dunkle Kruste mit Glut = fest, violette Glut und Schwebedüsen = bewegt sich, rot und zersprungen = bröckelt
    this.lichtGleit = glowMat(1.6,0.75,3.2);
    this.players = []; this.fx = []; this.hz = []; this.balls = []; this.stufen = []; this.platten = []; this.keys = new Set(); this.active = false; this.lava = LAVA_START; this.schub = 0;
    this.touch = { x:0, z:0, active:false, jump:false }; this.mouse = { x:0, y:0, inside:false };
    this._v = V(0,0,0); this._w = V(0,0,0); this._fokus = V(0,0,0); this.shake = 0;
    this.ringGeo = new THREE.RingGeometry(0.5, 0.66, 40);
    this.zoom = createZoom({ key:'lavarun', start:8.5, max:24, aktiv:()=>this.active && this._third() });
    this.arena.onBlase = (x,z,s)=>{ if(this._cam && this._cam.position.y-this.lava<22) this._tropfen(x, this.lava, z, 4+s*5, s); };
    this._onMouse = e=>{
      if(!this.active || e.target.closest?.('button,select,input,.mg-stick,.mg-btn,#setup,.mgc,.nx-emo')) return;
      if(e.type==='mousemove'){
        this.mouse.x = e.clientX/innerWidth*2-1; this.mouse.y = -(e.clientY/innerHeight*2-1); this.mouse.inside = true;
        const mx = THREE.MathUtils.clamp(e.movementX, -120, 120), my = THREE.MathUtils.clamp(e.movementY, -120, 120);
        this.camYaw -= mx*0.0028; this.camPitch = THREE.MathUtils.clamp(this.camPitch + my*0.0022, -0.7, 1.25); return;
      }
      if(e.button!==0) return;
      if(this._third() && !document.pointerLockElement){ try{ const el = document.body, r = el.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ el.requestPointerLock()?.catch?.(()=>{}); }catch(e2){} }); }catch(err){} }
      this.mouse.klick = true;
    };
    this._onLeave = ()=>{ this.mouse.inside = false; };
    this._onBlur = ()=>{ this.mouse.inside = false; this.keys.clear(); };
    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea')) return;
      if(e.type==='keydown'){ if(!e.repeat) this.keys.add(e.code); if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Slash'].includes(e.code) && this.active) e.preventDefault(); } else this.keys.delete(e.code);
    };
    this._bauVorrat();
    ladeModelle().then(()=>{ this.bereit = true; this.platten.forEach(p=>this._huelle(p)); if(!this.platten.length) this._menueWeg(); }).catch(e=>console.error('Lava-Run-Modelle konnten nicht geladen werden', e));
  }
  _bauVorrat(){ this.splitGeo = new THREE.OctahedronGeometry(0.12,0).scale(0.75,1.5,0.75); this.splitMat = glowMat(0.5,2.3,3.0); this.fGeo = new THREE.IcosahedronGeometry(0.09,0); this.dGeo = new THREE.SphereGeometry(0.17,8,6); this.ballGeo = new THREE.SphereGeometry(0.26,14,10); this.saeuleGeo = new THREE.CylinderGeometry(1,1,1,32,1,true).translate(0,0.5,0); }
  /** Ein Stück Weg als Kulisse für das Menü */
  _menueWeg(){ this._wegNeu(6); for(let i=0;i<7;i++) this._naechste(true); }
  _me(){ return this.players.find(p=>p.m.human===0); }
  _third(){ return !!this._me() && !this.players.some(p=>p.m.human===1); }
  _camFwd(){ return { x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) }; }
  _alive(){ return this.players.filter(p=>p.alive); }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', runden=RUNDEN, onFinish, onAgain, onExit }){
    this.stop();
    Object.assign(this, { onFinish, onAgain, onExit, active:true, t:0, spiel:0, phase:'intro', phaseT:0, _result:false, podium:null, runde:1, runden });
    this.level = BOT_LEVEL[difficulty] || BOT_LEVEL.normal; zeitlupeAus();
    const order = players.slice(0,8);
    this._buildHud(); this.nx = nxRoot(); this.geistBar = geisterLeiste(this.nx);
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>V(p.body.position.x, p.body.position.y+2.6, p.body.position.z), sichtbar:p=>p.alive || !!p.geist });
    this._aufstellen(order.map(m=>({ m, punkte:0, siege:0, vorher:0, plus:0, platz:0 })));
    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey);
    for(const n of ['mousedown','mousemove']) addEventListener(n, this._onMouse);
    document.addEventListener('mouseleave', this._onLeave); addEventListener('blur', this._onBlur);
    this.zoom.an(); this._status('Gleich geht’s los …');
    this._abort = new AbortController();
    const humans = this.players.filter(p=>!p.bot).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human })), zwei = humans.some(h=>h.set===1);
    showIntro({
      title:'Lava Run', accent:'#ff8a3d', signal:this._abort.signal, tagline:'Vulkanstation 9 · Alle gegen alle',
      rules:[
        { title:'Nach oben', text:'Die Lava steigt. Spring von Plattform zu Plattform, oben erscheint immer die nächste.' },
        { title:'Immer schneller', text:'Lava und Plattformen legen ständig zu. Wer die Lava berührt, ist raus.' },
        { title:'Doppelsprung', text:'Spring in der Luft noch einmal. Blaue Splitter um dich herum zeigen, dass er bereit ist. Nachschub: Kristalle.' },
        { title:'Plattformen', text:'Rote mit Rissen brechen gleich weg, Violett bewegt sich. Teilt sich der Weg, führen beide nach oben.' },
      ],
      controls: zwei ? [['WASD','Laufen'],['Leertaste','Springen, in der Luft: Doppelsprung'],['Pfeile','Spieler 2'],['Enter','Springen 2']]
        : [['WASD','Laufen'],['Leertaste','Springen'],['Leertaste in der Luft','Doppelsprung'],['Maus','Umschauen'],['Mausrad','Zoom bis Ego']],
      touchControls:[['Joystick','Laufen'],['SPRUNG','Springen, in der Luft: Doppelsprung']],
      humans, botCount:this.players.length-humans.length,
      onCount:n=>{ if(n===0){ this.phase = 'play'; this.phaseT = 0; this.mouse.klick = false; this.keys.delete('Space'); announceOne(['Los geht’s!','Und los!']); } },
    }).catch(()=>{});
  }
  /** Neuer Weg, Lava nach unten, alle Figuren auf die Startplatte (zu Beginn jeder Runde) */
  _aufstellen(liste){
    const n = liste.length;
    Object.assign(this, { spiel:0, out:[], hz:[], balls:[], finale:false, shake:0, tafel:null, gewertet:false, evT:15, evLetzt:'bombe', stufeTempo:0, lava:LAVA_START, lavaBasis:LAVA_START, schub:0, plopp:0 });
    this.mouse.klick = false; this._wegNeu(n); while(this._spitze()<LAVA_START+VORSPRUNG[0]) this._naechste(true);
    this.hud.tags.replaceChildren(); this.hud.chips.replaceChildren(); this.hud.hoehe.querySelectorAll('i').forEach(e=>e.remove());
    const erste = this.stufen[1].haupt, blick = Math.atan2(erste.x, erste.z), me0 = liste.findIndex(hier0);
    this.players = liste.map(({ m, punkte, siege, vorher, plus, platz, stats },i)=>{
      // Aufstellung im Bogen, alle gleich weit von der ersten Plattform weg
      const a = blick+Math.PI+(i-(n-1)/2)*Math.min(0.55, 3.4/n), r = START_R*0.62, x = Math.sin(a)*r, z = Math.cos(a)*r;
      const c = createCharacter(m.color), body = new THREE.Group(); body.rotation.order = 'YXZ'; body.scale.setScalar(CHAR_SCALE); body.add(c.root); body.position.set(x,0,z);
      const face = Math.atan2(erste.x-x, erste.z-z); body.rotation.y = face; c.setSkin(m.skin); this.world.add(body);
      const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color:new THREE.Color(m.color).multiplyScalar(1.9), transparent:true, opacity:0.9, depthWrite:false })); ring.rotation.x = -Math.PI/2; ring.position.set(x,0.05,z); this.world.add(ring);
      const splitter = Array.from({length:DUESE_MAX},()=>{ const k = new THREE.Mesh(this.splitGeo, this.splitMat); k.visible = false; this.world.add(k); return k; });
      const tag = document.createElement('div'); tag.className = 'mg-tag'+(hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color); const dot = document.createElement('i'), nm = document.createElement('span'); nm.textContent = m.name; const pkt = document.createElement('b'); pkt.textContent = punkte; if(this.runden<2) pkt.hidden = true; chip.append(dot,nm,pkt); this.hud.chips.append(chip);
      const punkt = document.createElement('i'); punkt.style.setProperty('--c', m.color); if(hier0({ m })) punkt.className = 'ich'; this.hud.hoehe.append(punkt);
      return { m, c, body, ring, splitter, tag, chip, pkt, punkt, punkte, siege, vorher, plus, platz, bot:m.human==null, pos:V(x,0,z), vel:V(0,0,0), y:0, vy:0, face, alive:true, geist:null, weg:0,
        auf:this.stufen[0].haupt, boden:true, luftT:0, absprung:0, puffer:0, duese:1, druck:true, stun:0, moving:false, von:null, vonT:0, flamme:0, landT:0, nah:false,
        stats:stats || { kristalle:0, duese:0, knapp:0, bomben:0, spruenge:0, hoehe:0, baelle:0 }, ai:{ ziel:null, warte:rnd(0.15,0.9)*(0.5+this.level.think), ox:0, oz:0, sx:rnd(-1,1), sz:rnd(-1,1), fehl:false, spring:false, duese:false } };
    });
    this.players.forEach((p,i)=>setTimeout(()=>{ if(!this.active || !this.players.includes(p)) return; p.c.show(); this._strahl(p.pos.x, p.y, p.pos.z, p.m.color, 0.8, 14, 1.3); this.sfx.tone(300+i*60, 0.35, { type:'sine', vol:0.08, slide:3 }); }, 300+i*140));
    this.camYaw = me0>=0 ? this.players[me0].face : blick; this.camPitch = 0.34; this._head = null; this._yawZ = blick;
  }
  _raeumen(){
    this.tafel?.remove(); this.tafel = null; this.hud?.root.classList.remove('tafel'); if(this.nx) this.nx.style.display = '';
    this.players.forEach(p=>{ p.body.parent?.remove(p.body); p.ring.parent?.remove(p.ring); p.ring.material.dispose(); p.splitter.forEach(k=>k.parent?.remove(k)); p.geist?.mats.forEach(m=>m.dispose()); }); this.players = [];
    this.hz.forEach(h=>this._hzWeg(h)); this.hz = []; this.balls.forEach(b=>b.o.parent?.remove(b.o)); this.balls = [];
    this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.dispose?.(); }); this.fx = [];
  }
  /** Punkte der Runde: jeder bekommt so viele, wie andere vor ihm rausgeflogen sind */
  _werten(){
    this.gewertet = true; const folge = [...this._alive(), ...this.out.slice().reverse()], n = folge.length;
    folge.forEach((p,i)=>{ p.vorher = p.punkte; p.plus = n-1-i; p.punkte += p.plus; p.platz = i+1; if(!i) p.siege++; p.pkt.textContent = p.punkte; });
  }
  /** Gesamtstand; bei Gleichstand zählen Rundensiege, dann die letzte Runde */
  _stand(){ return [...this.players].sort((a,b)=>b.punkte-a.punkte || b.siege-a.siege || a.platz-b.platz); }
  _zeigeStand(){
    clearTimeout(this._bannerT); this.hud.banner.classList.add('hidden'); const zwei = this.players.some(p=>p.m.human===1);
    this.hud.root.classList.add('tafel'); if(this.nx) this.nx.style.display = 'none';
    this.tafel = zeigeTafel({ root:this.hud.root, titel:'Punktestand', runde:this.runde, runden:this.runden, farbe:'#ff9a4a',
      zeilen:this._stand().map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, ich:!hier(p) ? false : zwei ? 'P'+(p.m.human+1) : true, vorher:p.vorher, plus:p.plus, punkte:p.punkte })) });
  }
  _naechsteRunde(){
    const liste = this.players.map(p=>({ m:p.m, punkte:p.punkte, siege:p.siege, vorher:p.vorher, plus:p.plus, platz:p.platz, stats:p.stats }));
    this._raeumen(); this.geistBar?.weg(); this.runde++; this.phase = 'bereit'; this.phaseT = 0; this._zahl = 4;
    this._aufstellen(liste); this._banner(this.runde===this.runden ? 'Letzte Runde' : `Runde ${this.runde}`, `von ${this.runden}`, 0); this._status('Gleich geht’s weiter …');
  }
  /** Kurzer Countdown vor Runde 2 und 3 */
  _bereit(){
    const z = Math.ceil((3.7-this.phaseT)/0.75); if(z>=this._zahl) return; this._zahl = z;
    if(z>0){ this._banner(String(z), '', 0); this.sfx.tone(440, 0.12, { type:'sine', vol:0.12 }); }
    else { this.phase = 'play'; this.phaseT = 0; this._banner('Los!', '', 700); this.sfx.tone(880, 0.3, { type:'sine', vol:0.14 }); }
  }
  stop(){
    this.active = false; this.musik.kill(); this._abort?.abort(); this.podium?.close(); this.podium = null; clearTimeout(this._bannerT);
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null; document.body.classList.remove('nx-ohne-hilfe'); zeitlupeAus(); this.zoom.aus(); this.sfx.grollen(0);
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey);
    for(const n of ['mousedown','mousemove']) removeEventListener(n, this._onMouse);
    document.removeEventListener('mouseleave', this._onLeave); removeEventListener('blur', this._onBlur);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this._raeumen(); this.hud?.root.remove(); this.hud = null; this.keys.clear(); this.schub = 0;
    Object.assign(this.touch, { x:0, z:0, active:false, jump:false });
  }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('mg-css-lavarun')){ const s = document.createElement('style'); s.id = 'mg-css-lavarun'; s.textContent = CSS; document.head.append(s); }
    const root = document.createElement('div'); root.className = 'mg lr';
    root.innerHTML = `<div class="lr-glut"></div><div class="mg-tags"></div>
      <div class="mg-top"><div class="mg-title">Lava Run</div><div class="mg-chips"></div><div class="mg-status"></div></div>
      <div class="lr-feed"></div><div class="lr-hoehe"><u></u><span></span></div><div class="mg-banner hidden"></div><div class="lr-ziel hidden"></div>
      <svg class="lr-pfeil hidden" viewBox="0 0 24 24"><path d="M12 3l8 11h-5v7H9v-7H4z" fill="currentColor"/></svg>
      <div class="lr-duese hidden">${'<i></i>'.repeat(DUESE_MAX)}<span>Doppelsprung<small></small></span></div>
      <div class="mg-help">Laufen: WASD · Springen: Leertaste<br>Doppelsprung: Leertaste in der Luft<br>2. Spieler: Pfeiltasten und Enter</div>`;
    document.body.append(root); const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.mg-tags'), chips:q('.mg-chips'), status:q('.mg-status'), banner:q('.mg-banner'), feed:q('.lr-feed'), hoehe:q('.lr-hoehe'), lava:q('.lr-hoehe u'), meter:q('.lr-hoehe span'), glut:q('.lr-glut'), ziel:q('.lr-ziel'), pfeil:q('.lr-pfeil'), duese:q('.lr-duese'), dText:q('.lr-duese small'), pips:[...root.querySelectorAll('.lr-duese i')] };
    if(istTouch()) this._buildTouch(root);
  }
  _buildTouch(root){
    const T = this.touch, stick = document.createElement('div'); stick.className = 'mg-stick'; const knob = document.createElement('b'); stick.append(knob); root.append(stick);
    let id = null;
    const move = e=>{ const r = stick.getBoundingClientRect(); let dx = (e.clientX-r.left-r.width/2)/(r.width/2), dy = (e.clientY-r.top-r.height/2)/(r.height/2); const l = Math.hypot(dx,dy); if(l>1){ dx/=l; dy/=l; } T.x = dx; T.z = dy; knob.style.transform = `translate(${dx*37}px,${dy*37}px)`; };
    stick.addEventListener('pointerdown', e=>{ id = e.pointerId; stick.setPointerCapture(id); T.active = true; move(e); });
    stick.addEventListener('pointermove', e=>{ if(e.pointerId===id) move(e); });
    const end = e=>{ if(e.pointerId!==id) return; id = null; T.x = T.z = 0; T.active = false; knob.style.transform = ''; };
    stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
    const b = document.createElement('div'); b.className = 'mg-btn'; b.textContent = 'SPRUNG'; root.append(b); this.hud.knopf = b;
    b.addEventListener('pointerdown', e=>{ e.preventDefault(); b.setPointerCapture(e.pointerId); T.jump = true; }); for(const n of ['pointerup','pointercancel']) b.addEventListener(n, ()=>{ T.jump = false; });
  }
  _status(text, warn=false){ const s = this.hud?.status; if(!s) return; if(s.textContent!==text) s.textContent = text; s.classList.toggle('warn', warn); }
  _banner(big, small, ms=1800){
    if(!this.hud) return; const b = this.hud.banner; b.textContent = big; if(small){ const s = document.createElement('small'); s.textContent = small; b.append(s); }
    b.classList.remove('hidden','pop'); void b.offsetWidth; b.classList.add('pop'); clearTimeout(this._bannerT); if(ms) this._bannerT = setTimeout(()=>b.classList.add('hidden'), ms);
  }
  _feed(text, farbe){ const f = this.hud?.feed; if(!f) return; const d = document.createElement('div'); d.textContent = text; d.style.setProperty('--c', farbe); f.append(d); while(f.children.length>4) f.firstChild.remove(); setTimeout(()=>d.remove(), 5000); }

  // ---------- Der Weg nach oben ----------
  _wegNeu(n){
    this.platten.forEach(p=>this._platteWeg(p)); this.platten = []; this.n = n; this.dreh = Math.random()<0.5 ? 1 : -1; const a = rnd(0,Math.PI*2); this.kurs = a;
    const s = this._platte({ x:0, y:0, z:0, r:START_R, art:'start', stufe:0 }, true); Object.assign(this, { gabel:null, gabelAb:5+(Math.random()*2|0), formLetzt:-1 }); this.stufen = [{ haupt:s, neben:null }];
  }
  _spitze(){ return this.stufen.at(-1).haupt.my; }
  _platte(o, still=false){
    const p = { vx:0, vz:0, t:still ? 9 : 0, bruchT:0, zustand:0, sinkt:0, kristall:null, g:new THREE.Group(), phase:rnd(0,6.28), ax:0, az:0, ay:0, takt:1.25, form:null, dreh:rnd(0,6.28), wackel:0, last:0, ...o, mx:o.x, my:o.y, mz:o.z };
    p.g.position.set(p.x,p.y,p.z); this.world.add(p.g); this.platten.push(p); if(this.bereit && p.art==='start') this._huelle(p); return p;
  }
  /** Sichtbares Modell anhängen (sobald die Modelle geladen sind) */
  _huelle(p){
    if(p.g.children.length) return; const start = p.art==='start', bruch = p.art==='bruch', gleit = p.art==='gleit', M = this.mats;
    p.glut = bruch ? glutMat(...BRUCH_GLUT) : null;
    const m = baue(start ? 'start' : (bruch ? 'bruch' : 'fest')+p.form, bruch ? { ...M, Fels:M.FelsBruch, Glut:p.glut } : gleit ? { ...M, Fels:M.FelsGleit, Glut:M.GlutGleit } : M);
    const s = start ? 1 : p.r/2; m.scale.set(s, start ? 1 : mix(1,s,0.6), s); m.rotation.y = p.dreh; p.g.add(m); p.modell = m;
    // Schwebedüsen in Fahrtrichtung
    if(gleit){ const a0 = p.ay ? rnd(0,6.28) : Math.atan2(p.az,p.ax), n = p.ay ? 3 : 2; for(let i=0;i<n;i++){ const a = a0+i*Math.PI*2/n, R = rand(p,Math.cos(a),Math.sin(a)), k = baue('klammer', { ...M, Licht:this.lichtGleit }); k.position.set(Math.cos(a)*R,0,Math.sin(a)*R); k.rotation.y = -a; k.scale.setScalar(0.9); p.g.add(k); } }
    if(p.kristall && !p.kristall.o) this._kristallBau(p);
  }
  _kristallBau(p){ const k = baue('kristall', this.mats); k.position.y = 1.15; p.g.add(k); p.kristall.o = k; }
  _platteWeg(p){ p.g.parent?.remove(p.g); p.glut?.dispose(); p.weg = true; }
  /** Guten Platz für eine Platte suchen: genau eine Sprungweite (luecke) neben P. wert(x,z,a) bewertet zusätzlich */
  _platz(P, form, r, y, luecke, kurs, wert, eng=1.15){
    let best = null, bw = -1e9;
    for(let k=0;k<72;k++){
      const a = kurs+(k<44 ? rnd(-eng,eng) : rnd(-Math.PI,Math.PI)), dreh = rnd(0,Math.PI*2), D = rand(P,Math.cos(a),Math.sin(a))+r*umriss(form,dreh,a+Math.PI)+luecke, x = P.mx+Math.cos(a)*D, z = P.mz+Math.sin(a)*D, R = Math.hypot(x,z);
      let w = Math.random()*0.7+(wert ? wert(x,z,a,dreh) : 0); if(R>WEG_R-r) w -= (R-WEG_R+r)*4;
      for(const q of this.platten){ if(q===P || q.my<y-6.5) continue; const d = Math.hypot(q.mx-x,q.mz-z)-q.r-r; if(d<1.3) w -= (1.3-d)*(y-q.my<3.6 ? 9 : 2); }
      if(w>bw){ bw = w; best = { x, z, a, dreh, w }; }
    }
    return best;
  }
  /** Art der nächsten Platte auslosen. mehr: Zuschlag je Art, gibt einem Weg seinen Charakter */
  _art(P, u, mehr={}){
    if(this.stufen.length<4) return 'normal'; const g = P.art==='gleit' ? 0.12 : mix(...ANTEIL_GLEIT,u)+(mehr.gleit||0), b = P.art==='bruch' ? 0.10 : mix(...ANTEIL_BRUCH,u)+(mehr.bruch||0), w = Math.random();
    return w<g ? 'gleit' : w<g+b ? 'bruch' : 'normal';
  }
  _bewegt(p, a, u){ if(p.art!=='gleit') return p; const w = 1.15+u*0.45; if(Math.random()<0.28) p.ay = 0.42; else { p.ax = -Math.sin(a)*w; p.az = Math.cos(a)*w; } p.takt = rnd(1.1,1.35+u*0.25); return p; }
  /** Neue Stufe über der letzten: mal ein Weg mit Nebenplatten, mal zwei getrennte Wege, die später wieder zusammenlaufen */
  _naechste(still=false){
    const i = this.stufen.length, vor = this.stufen[i-1], u = Math.min(1, i/34), gross = this.n>=6 ? 0.15 : 0, hoehe = mix(1.05,1.4,u)+rnd(-.12,.12), y = vor.haupt.my+hoehe, neu = [];
    const mass = art=>{ const r = i===1 ? 2.4 : mix(2.3,1.65,u)+rnd(-.15,.18)+gross; return { r, form:i===1 ? 0 : this._form(), luecke:Math.max(0.9, mix(1.2,2.35,u)+rnd(-.3,.3)-(art==='gleit' ? 0.55 : 0)) }; };
    if(Math.random()<0.13) this.dreh *= -1;
    const innen = (x,z,a)=>{ const R = Math.hypot(x,z); let w = i>2 && R<4 ? -(4-R)*0.6 : 0; if(R>0.5) w += (Math.cos(a)*-z/R+Math.sin(a)*x/R)*this.dreh*1.3; return w; };
    if(!this.gabel && i>=5 && i>=this.gabelAb) this.gabel = { k:0, K:3+(Math.random()*3|0), kurs:[this.kurs+0.9,this.kurs-0.9], mehr:Math.random()<0.5 ? pick([[{ gleit:0.2 },{ bruch:0.2 }],[{ bruch:0.2 },{ gleit:0.2 }]]) : [{},{}] };
    const G = this.gabel;
    if(G){
      const A = vor.haupt, B = vor.neben || vor.haupt; if(!G.k && B!==A){ const m = Math.atan2(B.mz-A.mz,B.mx-A.mx); G.kurs = [m+Math.PI,m].map(x=>this.kurs+winkel(x-this.kurs)*0.5); } G.k++;
      if(G.k>G.K){  // zusammenführen: eine große Platte, die von beiden Wegen gleich gut zu erreichen ist
        const L = mass('normal'), r = L.r+0.25; const o = this._platz(A, L.form, r, y, L.luecke, Math.atan2(B.mz-A.mz,B.mx-A.mx), (x,z,a,dreh)=>-Math.abs(spalt(B,{ mx:x, mz:z, r, form:L.form, dreh })-L.luecke)*9, 1.25);
        const sp = spalt(B,{ mx:o.x, mz:o.z, r, form:L.form, dreh:o.dreh }); if(sp>0.5 && sp<L.luecke+0.45){ neu.push(this._platte({ x:o.x, y, z:o.z, r, form:L.form, dreh:o.dreh, art:'normal', stufe:i }, still)); this.kurs = Math.atan2(o.z-(A.mz+B.mz)/2,o.x-(A.mx+B.mx)/2); this.gabel = null; this.gabelAb = i+2+(Math.random()*3|0); }
      }
      if(this.gabel){ const weit = G.k>=G.K ? 7 : [7,9.5,10.5,10,8.5][G.k-1]||7; let nb = null;
        for(const [w,P] of [[0,A],[1,B]]){ const art = this._art(P,u,G.mehr[w]), L = mass(art==='gleit' || P.art==='gleit' ? 'gleit' : art), r = L.r-0.05, yy = w ? y+rnd(-.08,.08) : y;
          const o = this._platz(P, L.form, r, yy, L.luecke, G.kurs[w], (x,z)=>{ const q = nb || (B!==A ? B : null); if(!q) return 0; const d = Math.hypot(q.mx-x,q.mz-z); return -Math.abs(d-weit)*0.6-Math.max(0,q.r+r+1.6-d)*5; }, 1.3);
          G.kurs[w] = o.a; nb = this._bewegt(this._platte({ x:o.x, y:yy, z:o.z, r, form:L.form, dreh:o.dreh, art, stufe:i, kristall:Math.random()<0.17 ? { o:null } : null }, true), o.a, u); if(!still) nb.t = 0; neu.push(nb); }
        if(G.k===1 && !still && !this.gabelGesagt){ this.gabelGesagt = true; this._banner('Zwei Wege!', 'Beide führen nach oben', 1500); }
      }
    } else {
      const P = vor.haupt, N = vor.neben, art = this._art(P,u), L = mass(art==='gleit' || P.art==='gleit' ? 'gleit' : art), r = L.r;
      const o = this._platz(P, L.form, r, y, L.luecke, this.kurs, (x,z,a,dreh)=>{ let w = innen(x,z,a); if(N){ const d = spalt(N,{ mx:x, mz:z, r, form:L.form, dreh }); if(d>2.5) w -= (d-2.5)*6; } return w; }, i===1 ? 0.01 : 1.15);
      this.kurs = o.a; const h = this._bewegt(this._platte({ x:o.x, y, z:o.z, r, form:L.form, dreh:o.dreh, art, stufe:i }, true), o.a, u); if(!still) h.t = 0; neu.push(h);
      if(N && spalt(N,h)>2.75){  // die Nebenplatte darf keine Sackgasse sein
        const L2 = mass('normal'), o2 = this._platz(N, L2.form, L2.r-0.1, y, Math.min(L2.luecke,2.3), this.kurs, (x,z)=>-Math.max(0,h.r+L2.r+(art==='gleit' ? 1.8 : 0.7)-Math.hypot(x-h.mx,z-h.mz))*9, 1.6); neu.push(this._platte({ x:o2.x, y, z:o2.z, r:L2.r-0.1, form:L2.form, dreh:o2.dreh, art:'normal', stufe:i }, still));
      } else if(i>2 && Math.random()<(this.n>=5 ? 0.7 : 0.5)){
        const b = art!=='bruch' && i>3 && Math.random()<0.55, rn = r*rnd(0.8,0.95)+(b ? 0.1 : 0), form = this._form(), yn = y+rnd(-.12,.15);
        for(let k=0;k<16 && neu.length<2;k++){
          const dreh = rnd(0,6.28), an = o.a+(Math.random()<0.5 ? 1 : -1)*(r+rn+rnd(.8,1.5)+(art==='gleit' ? 1.3 : 0))/(P.r+r+L.luecke), dn = rand(P,Math.cos(an),Math.sin(an))+rn*umriss(form,dreh,an+Math.PI)+L.luecke*rnd(0.85,1.05), x = P.mx+Math.cos(an)*dn, z = P.mz+Math.sin(an)*dn;
          if(Math.hypot(x,z)>WEG_R-rn+0.6 || Math.hypot(x-o.x,z-o.z)<r+rn+(art==='gleit' ? 1.9 : 0.7)) continue; if(this.platten.some(q=>q!==P && q!==h && q.my>y-6 && Math.hypot(q.mx-x,q.mz-z)<q.r+rn+0.9)) continue;
          neu.push(this._platte({ x, y:yn, z, r:rn, form, dreh, art:b ? 'bruch' : 'normal', stufe:i, kristall:Math.random()<(b ? 0.6 : 0.3) ? { o:null } : null }, still)); } }
      if(neu.length<2 && i>4 && Math.random()<0.16) h.kristall = { o:null };
    }
    if(this.bereit) for(const p of neu){ this._huelle(p); if(p.kristall && !p.kristall.o) this._kristallBau(p); }
    this.stufen.push({ haupt:neu[0], neben:neu[1]||null, zwei:!!this.gabel });
    if(!still){ this.sfx.plopp(this.plopp++); for(const p of neu) this._strahl(p.x, p.y-1, p.z, p.art==='bruch' ? '#ff4a22' : p.art==='gleit' ? '#b18cff' : '#ff9a4a', p.r*0.96, 13, 1.7); }
  }
  /** Umriss auslosen, nie zweimal derselbe hintereinander */
  _form(){ let f; do f = (Math.random()*FORMEN.length)|0; while(f===this.formLetzt); return this.formLetzt = f; }
  /** Platten bewegen, bröckeln, einschmelzen */
  _wegStep(dt){
    const t = this.t;
    for(let i=this.platten.length-1;i>=0;i--){ const p = this.platten[i]; p.t += dt; const ox = p.x, oz = p.z;
      if(p.art==='gleit'){ const s = Math.sin(t*p.takt+p.phase); p.x = p.mx+p.ax*s; p.z = p.mz+p.az*s; if(p.ay && !p.sinkt && p.zustand<2) p.y = p.my+p.ay*s; }
      p.vx = dt>0 ? (p.x-ox)/dt : 0; p.vz = dt>0 ? (p.z-oz)/dt : 0;
      if(p.zustand===1){ p.bruchT += dt; if(p.bruchT>BRUCH_T){ p.zustand = 2; p.vy = 0; p.neuT = BRUCH_NEU; this.sfx.bruch(); this._brocken(p); } }
      if(p.zustand>1) p.neuT -= dt;
      if(p.zustand===3){ if(p.neuT<=0){ Object.assign(p, { zustand:0, bruchT:0, t:0, x:p.mx, y:p.my, z:p.mz, vx:0, vz:0 }); p.g.visible = true; this._strahl(p.x,p.y-1,p.z,'#ff4a22',p.r*0.96,9,1); } else if(this.lava>p.my-0.4){ this._platteWeg(p); this.platten.splice(i,1); } if(p.zustand===3) continue; }
      if(p.zustand===2){ p.vy -= 16*dt; p.y += p.vy*dt; if(p.y<this.lava-2.5){ if(p.y+3>this.lava) this._tropfen(p.x,this.lava,p.z,12,1.2); if(this.phase==='end' || this.lava>p.my-1.5){ this._platteWeg(p); this.platten.splice(i,1); } else { p.zustand = 3; p.g.visible = false; } continue; } }
      else if(this.lava>p.y+0.05 && p.stufe>=0){ if(!p.sinkt){ p.sinkt = 0.01; this._dampf(p.x,this.lava,p.z,p.r); } p.sinkt += dt; p.y -= dt*0.35; if(this.lava>p.y+3.2){ this._platteWeg(p); this.platten.splice(i,1); continue; } }
      // Darstellung: aufploppen, sanftes Schweben, Zittern
      const u = klemm(p.t/0.45), s = p.t>=0.45 ? 1 : 1+2.2*Math.pow(u-1,3)+1.2*Math.pow(u-1,2); p.wackel += (p.last-p.wackel)*Math.min(1,dt*8); p.last = 0; const z = p.zustand===1 ? p.bruchT/BRUCH_T : 0;
      p.g.scale.setScalar(Math.max(0.01,s)); p.g.position.set(p.x+Math.sin(t*61)*0.05*z, p.y-p.wackel*0.07, p.z+Math.cos(t*53)*0.05*z); p.g.rotation.set(Math.sin(t*0.9+p.phase)*0.012+Math.sin(t*47)*0.02*z+(p.zustand===2 ? p.y*0.02 : 0), 0, Math.cos(t*0.8+p.phase)*0.012);
      if(p.glut){ const k = z*(0.75+0.25*Math.sin(t*30)); p.glut.color.setRGB(BRUCH_GLUT[0]+2.2*k,BRUCH_GLUT[1]+1.1*k*z,BRUCH_GLUT[2]+0.25*k*z); }
      if(p.kristall?.o){ const k = p.kristall.o; k.rotation.y = t*1.6; k.position.y = 1.15+Math.sin(t*2.4+p.phase)*0.12; }
    }
  }
  /** Oberste tragende Platte unter dem Punkt */
  _unter(x, z, y){ let b = null; for(const p of this.platten){ if(p.zustand>1 || p.sinkt || p.t<0.12) continue; if(p.y<=y+0.02 && (!b || p.y>b.y) && abstand(p,x,z)<0.12) b = p; } return b; }

  // ---------- Ablauf ----------
  update(dt, camera){
    if(!this.active) return;
    dt = spielZeit(dt); this.t += dt; this.phaseT += dt;
    if(this.phase==='play'){ this.spiel += dt; this._regie(dt); }
    else if(this.phase==='bereit') this._bereit();
    else if(this.phase==='end' && !this._result){
      this.lavaBasis -= dt*1.2; this.schub = Math.max(0, this.schub-dt*2);
      if(!this.gewertet) this._werten();
      const steht = this.phaseT-2.8; if(this.runden<2){ if(steht>0) this._showResult(); }
      else if(steht>TAFEL_ZEIT){ if(this.runde<this.runden) this._naechsteRunde(); else { this.tafel?.remove(); this.tafel = null; this._showResult(); } }
      else if(steht>0 && !this.tafel) this._zeigeStand();
    }
    this.musik.laufen(this.phase!=='intro' && !this._result, this.phase==='play' ? this.spiel/60 : 0);
    this._gefahren(dt); this.lava = this.lavaBasis+this.schub*SCHUB_H; this._wegStep(dt); this._step(dt); this._baelle(dt); this._visuals(dt);
    this._cam = camera; const me = this._me(), al = this._alive();
    if(this._third() && (me.alive || me.geist)) this._fokus.set(me.pos.x, me.alive ? me.y : me.geist.h, me.pos.z); else if(al.length){ this._fokus.set(0,0,0); al.forEach(p=>{ this._fokus.x += p.pos.x/al.length; this._fokus.y += p.y/al.length; this._fokus.z += p.pos.z/al.length; }); }
    this._welt(this.t, dt);
    this.emotes?.update(dt); if(this.podium) this.podium.update(dt); else this._kamera(dt, camera);
    this._hudStep();
  }
  /** Krater und Lavasee aktualisieren; helle Ringe dort, wo Platten in der Lava stecken */
  _welt(t, dt){
    const U = this.arena.see.uniforms.uP.value; let k = 0; for(const p of this.platten){ if(k>9) break; const d = p.y-this.lava; if(d<1.8 && d>-3.2) U[k++].set(p.x,p.z,p.r,klemm(1.6-d)); } while(k<10) U[k++].w = 0;
    this.arena.update(t, dt, { lava:this.lava, schub:this.schub, fokus:this._fokus, cam:this._cam });
  }
  /** Hintergrund im Menü */
  ruhe(t, dt, camera){ this.t = t; this._cam = camera; this.lava = this.lavaBasis = -3.2; this._fokus.set(0,2,0); this._wegStep(dt); this._welt(t, dt); }
  _tempo(){ return LAVA_V0+LAVA_A*this.spiel; }
  /** Regie: Lava steigen lassen, neue Plattformen setzen, Ereignisse auslösen */
  _regie(dt){
    this.lavaBasis += this._tempo()*dt;
    const vor = mix(VORSPRUNG[0], VORSPRUNG[1], klemm(this.spiel/VORSPRUNG[2])); this.neuT = (this.neuT||0)-dt;
    if(this.neuT<=0 && this._spitze()<this.lavaBasis+vor){ this._naechste(); this.neuT = 0.22; }
    const st = Math.floor(this.spiel/18); if(st>this.stufeTempo){ this.stufeTempo = st; this._banner('Schneller!', `Lava-Tempo ×${(this._tempo()/LAVA_V0).toFixed(1).replace('.',',')}`, 1300); this.sfx.tone(520, 0.25, { type:'sawtooth', vol:0.05, slide:1.8 }); }
    this.evT -= dt;
    if(this.evT<=0){ const a = this.evLetzt==='schub' || Math.random()<0.62 ? 'bombe' : 'schub'; this._ereignis(a); this.evLetzt = a; this.evT = (a==='schub' ? 9.5 : 6.5)-klemm(this.spiel/60)*2+Math.random()*1.5; }
    if(!this.finale && this._alive().length===2 && this.players.length>2){ this.finale = true; this.sfx.finale(); this._banner('Finale!', this._alive().map(p=>p.m.name).join(' gegen '), 1700); announceOne(['Finale!']); }
  }
  _ereignis(art){
    if(art==='schub'){ this.hz.push({ art, t:0 }); this.sfx.schub(); this.sfx.alarm(); this._banner('Lavaschub!', 'Die Lava schwappt gleich hoch', 1800); return; }
    // Lavabrocken: Ziel ist eine Platte, auf der jemand steht oder gleich landet
    const n = 1+(this.spiel>28 ? 1 : 0)+(this.players.length>5 ? 1 : 0), ziele = new Set(), al = this._alive().filter(p=>p.auf && !p.auf.weg);
    for(let i=0;i<n*3 && ziele.size<n && al.length;i++){ const p = pick(al), s = this.stufen[p.auf.stufe+(Math.random()<0.45 ? 1 : 0)], q = gemischt([s?.haupt,s?.neben].filter(x=>x && (x===p.auf || spalt(p.auf,x)<3.2)))[0] || p.auf; if(!q.weg && q.zustand===0 && q.art!=='start' || q.art==='start') ziele.add(q); }
    if(!ziele.size) return;
    for(const p of ziele){ const a = rnd(0,6.28), r = p.art==='start' ? rnd(0,4) : rnd(0,p.r*0.22), R = Math.min(BOMBE_R, p.r*(p.form==null ? 0.92 : FORMEN[p.form].min)), g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.RingGeometry(R*0.88,R,48), glowMat(2.6,0.10,0.04,{ transparent:true, depthWrite:false })), voll = new THREE.Mesh(new THREE.CircleGeometry(R*0.88,40), glowMat(1.8,0.05,0.02,{ transparent:true, opacity:0.5, depthWrite:false }));
      for(const m of [ring,voll]){ m.rotation.x = -Math.PI/2; m.position.set(Math.cos(a)*r,0.06,Math.sin(a)*r); m.renderOrder = 2; g.add(m); } p.g.add(g);
      const o = new THREE.Mesh(this.steinGeo ||= this._stein(), this.steinMat ||= lavaSchein(new THREE.MeshStandardMaterial({ color:'#4a3038', roughness:0.9, flatShading:true }), { extra:`float ad=abs(lrN(vLO*3.1)*2.-1.); totalEmissiveRadiance+=vec3(3.2,.8,.08)*smoothstep(.28,.0,ad);` })); o.visible = false; o.castShadow = true; this.world.add(o);
      this.hz.push({ art:'bombe', t:-this.hz.length*0.12, p, ox:Math.cos(a)*r, oz:Math.sin(a)*r, R, g, ring, voll, o, fx:rnd(-6,6), fz:rnd(-6,6) }); }
    this.sfx.alarm(); this._banner('Lavabrocken!', 'Raus aus den roten Kreisen', 1500);
  }
  _stein(){ const g = new THREE.IcosahedronGeometry(0.75,2), a = g.attributes.position; for(let k=0;k<a.count;k++){ const x = a.getX(k), y = a.getY(k), z = a.getZ(k), s = 0.75+rausch(x*2.3+5,y*2.3+5,z*2.3+5)*0.55; a.setXYZ(k,x*s,y*s,z*s); } g.computeVertexNormals(); return g; }
  _hzWeg(h){ if(h.art!=='bombe') return; h.g.parent?.remove(h.g); h.o.parent?.remove(h.o); for(const m of [h.ring,h.voll]){ m.geometry.dispose(); m.material.dispose(); } }
  _gefahren(dt){
    if(this.phase!=='end') this.schub = 0;
    for(let i=this.hz.length-1;i>=0;i--){ const h = this.hz[i]; h.t += dt; let fertig = false;
      if(h.art==='schub'){ const s = (h.t-SCHUB_WARN)/SCHUB_T; if(s>0) this.schub = Math.sin(Math.min(1,s)*Math.PI); if(s>0 && !h.los){ h.los = true; this.shake = Math.max(this.shake,0.5); this.sfx.rumms(); for(let k=0;k<7;k++){ const a = rnd(0,6.28), r = rnd(3,15); this._tropfen(Math.cos(a)*r,this.lava,Math.sin(a)*r,14,1.7); } } fertig = s>=1; }
      else { const u = klemm(h.t/BOMBE_WARN), p = h.p; h.g.visible = h.t>0; h.voll.scale.setScalar(Math.max(0.01,u)); h.ring.material.opacity = 0.65+0.35*Math.sin(this.t*(10+u*16)); const f = (h.t-BOMBE_WARN+0.8)/0.8, x = p.x+h.ox, z = p.z+h.oz;
        if(f>0){ h.o.visible = true; h.o.position.set(x+h.fx*(1-f), p.y+0.4+26*(1-f), z+h.fz*(1-f)); h.o.rotation.x += dt*6; h.o.rotation.z += dt*4; if(Math.random()<dt*50) this._glutpunkt(h.o.position); }
        if(p.weg || p.zustand>1 || p.sinkt) fertig = true;
        else if(h.t>=BOMBE_WARN){ fertig = true; this._funken(x,p.y,z,'#ff8a2a',22,0.8); this._welle(x,p.y+0.1,z,'#ff7a2a',h.R*1.3); const me = this._me(), nah = me ? Math.hypot(me.pos.x-x,me.pos.z-z,me.y-p.y) : 9; if(nah<16) this.sfx.rumms(); if(nah<8) this.shake = Math.max(this.shake,0.45); p.last = 3; if(p.art==='bruch' && p.zustand===0){ p.zustand = 1; p.bruchT = BRUCH_T*0.5; }
          for(const q of this.players){ if(!q.alive || Math.abs(q.y-p.y)>1.5) continue; const dx = q.pos.x-x, dz = q.pos.z-z, d = Math.hypot(dx,dz); if(d<h.R+0.15){ const l = d||1; this._stoss(q, dx/l*5.6, dz/l*5.6, 0.4, 4.2); q.stats.bomben++; q.grund = 'bombe'; q.vonT = 2.5; q.von = null; } } } }
      if(fertig){ this._hzWeg(h); this.hz.splice(i,1); }
    }
  }

  // ---------- Eingaben ----------
  _mensch(p){
    const k = this.keys, T = this.touch, set = p.m.human, third = this._third(), solo = third; let x = 0, z = 0, jump = false; const G = geistTasten(k, set, !solo); let wurf = G.aktion;   // G und wurf: nur für Geister
    if(set===0){
      if(k.has('KeyA')) x--; if(k.has('KeyD')) x++; if(k.has('KeyW')) z--; if(k.has('KeyS')) z++;
      jump = k.has('Space') || T.jump; wurf = wurf || this.mouse.klick || T.jump; this.mouse.klick = false;
      if(T.active){ x = T.x; z = T.z; }
    }
    if(set===1 || solo){ if(k.has('ArrowLeft')) x--; if(k.has('ArrowRight')) x++; if(k.has('ArrowUp')) z--; if(k.has('ArrowDown')) z++; jump = jump || k.has('Enter') || k.has('NumpadEnter'); }
    const yaw = third ? this.camYaw : this._yawZ, fx = Math.sin(yaw), fz = Math.cos(yaw), a = -z*fx-x*fz, b = -z*fz+x*fx; x = a; z = b;
    const l = Math.hypot(x,z); if(l>1){ x/=l; z/=l; }
    return { x, z, jump, hoch:G.hoch, wurf };
  }
  /** Zeit, bis die Figur wieder auf Höhe h ist (fallend) */
  _flug(y, vy, h){ const d = vy*vy+2*GRAV*(y-h); return d<0 ? -1 : (vy+Math.sqrt(d))/GRAV; }
  _bot(p, dt){
    const ai = p.ai, L = this.level, out = { x:0, z:0, jump:false }; let Z = ai.ziel;
    if(p.boden){
      const C = p.auf; if(!C) return out; ai.warte -= dt; ai.luft = false;
      if(Z && (Z.stufe<C.stufe || Z===C || Z.weg || Z.sinkt || Z.zustand>1 || (Z.stufe===C.stufe && C.zustand===0))) Z = ai.ziel = null;
      if(!Z){
        const s = this.stufen[C.stufe+1], zwei = s?.zwei, eng = q=>this.players.filter(o=>o!==p && o.alive && o.auf===q).length*0.35/q.r;
        const M = s ? [s.haupt,s.neben].filter(q=>q && !q.weg && q.zustand<2 && q.t>0.2 && !(q.zustand===1 && q.bruchT>0.25) && spalt(C,q)<3.2) : [];
        if(M.length){ const w = q=>(q===s.haupt && !zwei ? 0.45 : 0)-(q.art==='normal' ? 0 : 0.12)+(q.kristall && p.duese<DUESE_MAX ? 0.5 : 0)-eng(q)+Math.random()*0.7-(this.hz.some(h=>h.p===q && h.t>0.2) ? 1.2*L.reflex : 0); Z = ai.ziel = nachWert(M, q=>-w(q))[0];
          const a = rnd(0,6.28), r = Math.sqrt(Math.random())*Z.r*0.5; ai.ox = Math.cos(a)*r; ai.oz = Math.sin(a)*r; ai.fehl = Math.random()<L.fehler*(1+klemm(this.spiel/70)); ai.kante = 0.25+Math.random()*0.45; ai.warte = Math.max(ai.warte, L.think*rnd(0.35,1.5)*(C.zustand===1 ? 0.4 : 1));
          if(ai.fehl){ const v = Math.hypot(Z.x-C.x,Z.z-C.z)||1, s = Math.random()<0.6 ? 1 : -0.4, q = Z.r*rnd(1.15,1.6)*s; ai.ox = (Z.x-C.x)/v*q+rnd(-1,1); ai.oz = (Z.z-C.z)/v*q+rnd(-1,1); } }
        else if(C.zustand===1){ const o = this.stufen[C.stufe]; const q = o && (o.haupt===C ? o.neben : o.haupt); if(q && !q.weg && q.zustand===0 && spalt(C,q)<3.2){ Z = ai.ziel = q; ai.ox = ai.oz = 0; ai.warte = 0; ai.kante = 0.4; ai.fehl = false; } }
      }
      // Stehplatz: verteilt auf der Platte, weg von roten Kreisen
      const bombe = this.hz.find(h=>h.p===C && h.t>0.25), fertig = Z && ai.warte<=0;
      if(!fertig){ let tx = C.x+ai.sx*C.r*0.42, tz = C.z+ai.sz*C.r*0.42; if(C.art==='start'){ const e = this.stufen[1].haupt, l = Math.hypot(e.x,e.z)||1; tx = e.x/l*3.6+ai.sx*2; tz = e.z/l*3.6+ai.sz*2; }
        if(bombe && Math.random()<L.reflex+0.3){ const bx = C.x+bombe.ox, bz = C.z+bombe.oz; let dx = p.pos.x-bx, dz = p.pos.z-bz; const l = Math.hypot(dx,dz)||1; tx = bx+dx/l*(bombe.R+0.4); tz = bz+dz/l*(bombe.R+0.4); const q = Math.hypot(tx-C.x,tz-C.z), m = rand(C,tx-C.x,tz-C.z)-0.25; if(q>m){ tx = C.x+(tx-C.x)/q*m; tz = C.z+(tz-C.z)/q*m; } if(Z && L.reflex>Math.random()) ai.warte = 0; }
        const dx = tx-p.pos.x, dz = tz-p.pos.z, l = Math.hypot(dx,dz); if(l>0.25){ out.x = dx/l*Math.min(1,l*1.2); out.z = dz/l*Math.min(1,l*1.2); } return out; }
      const tx = Z.x+ai.ox, tz = Z.z+ai.oz, dx = tx-p.pos.x, dz = tz-p.pos.z, l = Math.hypot(dx,dz)||1, ux = dx/l, uz = dz/l; out.x = ux; out.z = uz;
      // Weg bis zur Kante in Laufrichtung; springen, wenn die Kante da ist oder die Strecke schon reicht
      let kante = 0; while(kante<9 && abstand(C,p.pos.x+ux*kante,p.pos.z+uz*kante)<0) kante += 0.12; const v = p.vel.x*ux+p.vel.z*uz, T = this._flug(p.y, JUMP, Z.y);
      if(T>0 && ((kante<ai.kante && v>SPEED*0.45) || kante<0.12) && l<SPEED*L.speed*T+0.9) out.jump = true; else if(kante<0.1 && T>0) out.jump = true;
      return out;
    }
    // in der Luft: so lenken, dass die Landung passt
    if(!Z || Z.weg){ const u = this._naechsteUnter(p); Z = ai.ziel = u; if(Z){ ai.ox = ai.oz = 0; } }
    if(!Z) return out;
    let T = this._flug(p.y, p.vy, Z.y), tx = Z.x+ai.ox+Z.vx*Math.max(0,T), tz = Z.z+ai.oz+Z.vz*Math.max(0,T), dx = tx-p.pos.x, dz = tz-p.pos.z, l = Math.hypot(dx,dz);
    const rest = abstand(Z,p.pos.x,p.pos.z), inn = rest<0;
    // Düse: wenn es sonst nicht reicht
    if(!inn && p.vy<1 && p.duese>0 && (T<0 || rest>SPEED*T*0.95) && !ai.luft){ ai.luftT = (ai.luftT||0)-dt; if(Math.random()<L.reflex*dt*14){ out.jump = true; ai.luft = true; ai.ox = ai.oz = 0; } }
    if(T<=0) T = 0.25; const want = l/Math.max(T,0.06); if(l>0.05){ const k = Math.min(1, want/SPEED); out.x = dx/l*k; out.z = dz/l*k; }
    return out;
  }
  _naechsteUnter(p){ let b = null, bd = 1e9; for(const q of this.platten){ if(q.zustand>1 || q.sinkt || q.y>p.y+1.5 || q.y<this.lava+0.3) continue; const d = abstand(q,p.pos.x,p.pos.z)-q.y*0.3; if(d<bd){ bd = d; b = q; } } return b; }

  // ---------- Simulation ----------
  _stoss(p, jx, jz, stun, hoch=0){ p.vel.x += jx; p.vel.z += jz; const v = Math.hypot(p.vel.x,p.vel.z); if(v>11){ p.vel.x *= 11/v; p.vel.z *= 11/v; } p.stun = Math.max(p.stun, stun); if(hoch && p.boden){ p.vy = hoch; p.y += 0.03; p.boden = false; p.luftT = 9; } if(hier(p)) this.shake = Math.max(this.shake,0.6); this.emotes?.bot(p, 2, 0.5); }
  _step(dt){
    const spielt = this.phase==='play', ende = this.phase==='end';
    for(const p of this.players){
      p.stun -= dt; p.vonT -= dt; p.flamme -= dt; p.landT -= dt; p.puffer -= dt;
      if(p.geist){ this._geist(p, dt); continue; }
      if(!p.alive){ p.weg += dt; if(p.weg>1.4 && !ende) this._werdeGeist(p); continue; }
      let inp = { x:0, z:0, jump:false }; if(spielt) inp = p.bot ? this._bot(p, dt) : this._mensch(p);
      const S = p.bot ? SPEED*this.level.speed : SPEED, lauf = Math.hypot(inp.x,inp.z), neuD = inp.jump && !p.druck; p.druck = p.bot ? false : inp.jump; if(neuD) p.puffer = PUFFER;
      if(p.stun<=0 && lauf>0.15) p.face = Math.atan2(inp.x, inp.z);
      // Laufen; auf bewegten Platten fährt man mit
      const C = p.boden ? p.auf : null, tvx = C ? C.vx : 0, tvz = C ? C.vz : 0; let ax = inp.x*S+tvx-p.vel.x, az = inp.z*S+tvz-p.vel.z; const al = Math.hypot(ax,az), A = (p.stun>0 ? 5 : p.boden ? A_BODEN : lauf>0.05 ? A_LUFT : 7)*dt; if(al>A){ ax *= A/al; az *= A/al; } p.vel.x += ax; p.vel.z += az;
      p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt; p.moving = lauf>0.1 && p.boden;
      const R = Math.hypot(p.pos.x,p.pos.z), Rm = wandR(p.y)-4; if(R>Rm){ p.pos.x *= Rm/R; p.pos.z *= Rm/R; }
      // Springen, danach einmal Düse
      p.luftT += dt;
      if(p.puffer>0 && p.stun<=0){
        if(p.boden || p.luftT<KANTE){ p.vy = JUMP; p.boden = false; p.luftT = 9; p.puffer = 0; p.stats.spruenge++; this.sfx.jump(); this._staub(p.pos.x,p.y,p.pos.z,'#d8c8d8'); if(p.auf) p.auf.last = 1.5; }
        else if(neuD && this._doppelt(p)){ p.duese--; p.vy = DUESE; p.puffer = 0; p.stats.duese++; p.flamme = 0.38; this.sfx.duese(); this._funken(p.pos.x,p.y-0.8,p.pos.z,'#59e0ff',12,0.6); }
      }
      if(p.boden){
        const c = p.auf; if(!c || c.weg || c.zustand>1 || c.sinkt || abstand(c,p.pos.x,p.pos.z)>0.12){ const u = this._unter(p.pos.x,p.pos.z,p.y+0.35); if(u && u.y>p.y-0.35){ p.auf = u; p.y = u.y; } else { p.boden = false; p.luftT = 0; p.vy = 0; p.absprung = p.y; } }
        else { p.y = c.y; p.absprung = p.y; c.last = Math.max(c.last, 0.5); if(c.art==='bruch' && c.zustand===0 && spielt){ c.zustand = 1; c.bruchT = 0; this.sfx.riss(); } if(c.kristall && spielt) this._kristall(p, c); }
      } else {
        const alt = p.y; p.vy = Math.max(-24, p.vy-GRAV*dt); p.y += p.vy*dt;
        if(p.vy<=0){ for(const c of this.platten){ if(c.zustand>1 || c.sinkt || c.t<0.12) continue; if(p.y>c.y || alt<c.y-0.6) continue; const d = abstand(c,p.pos.x,p.pos.z);
            // landen; wer die Kante ganz knapp verfehlt, wird hochgezogen
            if(p.y<=c.y && alt>=c.y-(d<-0.05 ? 0.55 : 0.3) && d<0.16){ p.y = c.y; p.boden = true; p.auf = c; p.luftT = 0; p.vy = 0; p.landT = 0.16; p.absprung = c.y; c.last = 2.2; this.sfx.land(); this._staub(p.pos.x,p.y,p.pos.z,'#d8c8d8'); break; } } }
        for(const c of this.platten) if(c.kristall && spielt && !p.boden) this._kristall(p, c);
      }
      p.stats.hoehe = Math.max(p.stats.hoehe, p.y);
      const h = p.y-this.lava; if(spielt){ if(h<1.1 && h>0 && !p.nah) p.nah = true; else if(p.nah && h>2.4){ p.nah = false; p.stats.knapp++; if(hier0(p)) this._banner('Heiße Sohlen!', 'Das war knapp', 1000); } }
      if(h<0.02){ if(spielt) this._raus(p); else if(ende) this._retten(p); }
    }
    // Figuren drängeln nur leicht
    const l = this.players.filter(p=>p.alive);
    for(let i=0;i<l.length;i++) for(let j=i+1;j<l.length;j++){ const a = l[i], b = l[j]; if(Math.abs(a.y-b.y)>1.1) continue; let dx = b.pos.x-a.pos.x, dz = b.pos.z-a.pos.z, d = Math.hypot(dx,dz); const m = R_PLAYER*2; if(d<m){ if(d<1e-4){ dx = Math.cos(i); dz = Math.sin(i); d = 1; } dx/=d; dz/=d; const u = (m-Math.min(d,m))*Math.min(0.5,dt*5); a.pos.x -= dx*u; a.pos.z -= dz*u; b.pos.x += dx*u; b.pos.z += dz*u; } }
  }
  /** Kann die Figur jetzt gerade den Doppelsprung auslösen? */
  _doppelt(p){ return p.alive && !p.boden && p.duese>0 && p.luftT>=KANTE && p.stun<=0 && p.y+p.vy*0.1<p.absprung+3.2; }
  _kristall(p, c){ const dx = p.pos.x-c.x, dz = p.pos.z-c.z; if(dx*dx+dz*dz>0.95 || p.y<c.y-0.6 || p.y>c.y+2) return; c.kristall.o?.parent?.remove(c.kristall.o); c.kristall = null; p.duese = Math.min(DUESE_MAX, p.duese+1); p.stats.kristalle++; this.sfx.kristall(); this._funken(c.x,c.y+0.6,c.z,'#7fe8ff',14,0.7); }
  /** Der Sieger der Runde darf am Ende nicht mehr in die Lava fallen */
  _retten(p){ const c = this.platten.filter(q=>q.zustand<2 && !q.sinkt && q.y>this.lava+0.5).sort((a,b)=>Math.hypot(a.x-p.pos.x,a.z-p.pos.z,(a.y-p.y))-Math.hypot(b.x-p.pos.x,b.z-p.pos.z,(b.y-p.y)))[0]; if(!c){ p.y = this.lava+0.1; p.vy = 6; return; } c.zustand = 0; p.pos.set(c.x,0,c.z); p.y = c.y; p.vel.set(0,0,0); p.vy = 0; p.boden = true; p.auf = c; this._strahl(c.x,c.y,c.z,p.m.color,0.8,12,1.2); }
  _raus(p){
    p.alive = false; p.weg = 0; this.out.push(p); this._tropfen(p.pos.x,this.lava,p.pos.z,26,1.8); this._dampf(p.pos.x,this.lava,p.pos.z,1.2); this._welle(p.pos.x,this.lava+0.15,p.pos.z,'#ffb03a',3); this.sfx.zisch(); p.c.hide(); p.ring.visible = false; p.splitter.forEach(k=>k.visible = false); p.chip.classList.add('out'); p.punkt.remove();
    const g = p.vonT>0 ? (p.von ? 'geist' : 'bombe') : null, rest = this._alive();
    this._feed(g==='geist' ? `👻 ${p.von.m.name} wirft ${p.m.name} in die Lava` : g==='bombe' ? `${p.m.name} wurde vom Brocken erwischt` : pick([`${p.m.name} ist in die Lava gefallen`,`${p.m.name} war zu langsam`,`${p.m.name} nimmt ein heißes Bad`]), p.m.color);
    if(hier(p)){ this._banner('Autsch, heiß!', `Du bist raus · ${Math.max(0,Math.round(p.stats.hoehe))} m geschafft`, 1600); this.shake = 0.8; } else if(p.bot) this.emotes?.menge(0, p, 0.12);
    if(rest.length<=1 && this.phase==='play'){
      zeitlupe(0.9, 0.3); this.phase = 'end'; this.phaseT = 0; const w = rest[0]; this.hz.forEach(h=>this._hzWeg(h)); this.hz = []; for(const q of this.platten) if(q.zustand===1) q.zustand = 0;
      if(w){ w.stun = 0; w.c.cheer(); this._banner(w.m.name, this.runden>1 ? `gewinnt Runde ${this.runde}` : 'entkommt der Lava!', 0); announceOne(['{name} gewinnt!'], { name:w.m.name }); }
    }
  }

  // ---------- Geister: wer raus ist, fliegt frei und wirft Aschebälle ----------
  _werdeGeist(p){
    p.vel.set(0,0,0); p.body.rotation.set(0,p.face,0); p.body.visible = true; const h = this.lava+4;
    p.geist = { cd:1.5, h, t:0, mats:geisterLook(p.c.root), a:Math.atan2(p.pos.z,p.pos.x), dreh:Math.random()<0.5 ? 1 : -1, held:true }; p.c.show(); p.tag.textContent = '👻 '+p.m.name; this._funken(p.pos.x,h,p.pos.z,'#9fe8ff',12);
    if(hier0(p)){ this.camPitch = 0.3; this._head = null; this.zoom.mindestens(6); this._banner('Du bist ein Geist!', istTouch() ? 'SPRUNG wirft Aschebälle' : `${geistFlugText()}. ${geistAktionText()}: Ascheball werfen`, 3200); }
    else if(p.m.human===1) this._banner(`${p.m.name} ist ein Geist!`, `${geistFlugText(1)}. ${geistAktionText(1)}: Ascheball werfen`, 3200);
  }
  _geist(p, dt){
    const g = p.geist; g.t += dt; g.cd -= dt; let x = 0, z = 0, wurf = null, hoch = 0; const oben = this._spitze();
    if(this.phase==='play'){
      if(p.bot){ g.a += dt*0.35*g.dreh; const R = 14.5, zx = Math.cos(g.a)*R-p.pos.x, zz = Math.sin(g.a)*R-p.pos.z, l = Math.hypot(zx,zz); if(l>0.4){ x = zx/l*0.6; z = zz/l*0.6; } hoch = klemm((oben-1.5-g.h)*0.4,-1,1); if(g.cd<-4 && Math.random()<dt*0.3){ const o = pick(this._alive()); if(o) wurf = this._zielWurf(p, g, o, 0.8); } }
      else { const i = this._mensch(p); x = i.x; z = i.z; hoch = i.hoch; const d1 = i.wurf && !g.held; g.held = i.wurf;
        if(d1 && g.cd<=0){ let d; if(this._third() && this._cam) d = this._cam.getWorldDirection(V(0,0,0)); else d = V(Math.sin(p.face),-0.2,Math.cos(p.face)).normalize();
          let b = null, bw = 0.3; const von = this._third() && this._cam ? this._cam.position : V(p.pos.x,g.h+1,p.pos.z); for(const o of this._alive()){ const w = V(o.pos.x,o.y+1,o.pos.z).sub(von).normalize().angleTo(d); if(w<bw){ bw = w; b = o; } }
          wurf = b ? this._zielWurf(p, g, b, 0.15) : d.multiplyScalar(BALL_V).add(V(0,1.5,0)); } }
    }
    if(wurf){ g.cd = BALL_CD; p.face = Math.atan2(wurf.x,wurf.z); const o = new THREE.Mesh(this.ballGeo, this.ballMat ||= new THREE.MeshStandardMaterial({ color:'#cfc4d8', roughness:0.9, emissive:'#6a5a80', emissiveIntensity:0.4 })); o.position.set(p.pos.x,g.h+1,p.pos.z); this.world.add(o); this.balls.push({ o, v:wurf, p, t:0 }); this.sfx.ball(); }
    const k = 1-Math.exp(-dt*6); p.vel.x += (x*GEIST_SPEED-p.vel.x)*k; p.vel.z += (z*GEIST_SPEED-p.vel.z)*k; p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt;
    g.h += hoch*8*dt; if(!p.bot && this.phase==='play') g.h += this._tempo()*dt; g.h = THREE.MathUtils.clamp(g.h, this.lava+1.5, oben+9);
    const d = Math.hypot(p.pos.x,p.pos.z), M = wandR(g.h)-4.5; if(d>M){ p.pos.x *= M/d; p.pos.z *= M/d; }
    if(p.bot) p.face = Math.atan2(-p.pos.x,-p.pos.z); else if(p.vel.lengthSq()>0.6) p.face = Math.atan2(p.vel.x,p.vel.z);
    p.body.rotation.y += winkel(p.face-p.body.rotation.y)*Math.min(1,dt*10); p.body.rotation.x = Math.min(0.45, Math.hypot(p.vel.x,p.vel.z)*0.04); p.body.position.set(p.pos.x, g.h+Math.sin(this.t*2.3+g.a)*0.15, p.pos.z);
    if(hier0(p)){ if(this.phase==='end') this.geistBar?.weg(); else this.geistBar?.zeige('👻 Geist', g.cd>0 ? 'Ascheball wird geformt …' : istTouch() ? 'SPRUNG: Ascheball werfen' : `${geistAktionText()}: Ascheball · ${geistFlugText()}`, 1-Math.max(0,g.cd)/BALL_CD); }
  }
  _zielWurf(p, g, o, streu){ const x = o.pos.x-p.pos.x, z = o.pos.z-p.pos.z, dy = o.y+0.9-g.h-1, T = Math.max(0.25, Math.hypot(x,z,dy)/BALL_V); return V((x+o.vel.x*T+rnd(-streu,streu))/T, (dy+0.5*BALL_G*T*T)/T, (z+o.vel.z*T+rnd(-streu,streu))/T); }
  _baelle(dt){
    for(let i=this.balls.length-1;i>=0;i--){ const b = this.balls[i], q = b.o.position; b.t += dt; b.v.y -= BALL_G*dt; q.addScaledVector(b.v, dt); let weg = b.t>4 || q.y<this.lava;
      for(const o of this.players){ if(!o.alive) continue; if(Math.hypot(q.x-o.pos.x,q.z-o.pos.z)<0.8 && q.y>o.y-0.2 && q.y<o.y+2.2){ const l = Math.hypot(b.v.x,b.v.z)||1; this._stoss(o, b.v.x/l*BALL_STOSS, b.v.z/l*BALL_STOSS, 0.12); o.von = b.p; o.vonT = 1.6; b.p.stats.baelle++; this._funken(q.x,q.y-0.8,q.z,'#cfc4d8',10,0.6); this.sfx.puff(); if(hier0(b.p)) this._banner('Treffer!', o.m.name, 800); weg = true; break; } }
      if(weg){ b.o.parent?.remove(b.o); this.balls.splice(i,1); } }
  }

  // ---------- Darstellung ----------
  _pose(p){
    let J = p.J; if(!J || !J.LegL || !J.LegL.parent){ J = p.J = {}; p.c.root.traverse(o=>{ if(/^(LegL|LegR|ArmL|ArmR|Spine)$/.test(o.name) && !J[o.name]) J[o.name] = o; }); if(!J.LegL) return; }
    const L = THREE.MathUtils.lerp, a = p.runAmt||0, s = Math.sin((p.schritt||0)*Math.PI*2), f = p.flugAmt||0;
    if(a>0.01){ J.LegL.rotation.x = L(J.LegL.rotation.x, s, a); J.LegR.rotation.x = L(J.LegR.rotation.x, -s, a); if(J.ArmL) J.ArmL.rotation.x = L(J.ArmL.rotation.x, -s*0.9, a); if(J.ArmR) J.ArmR.rotation.x = L(J.ArmR.rotation.x, s*0.9, a); }
    // Sprung: ein Knie hoch, Arme nach oben; beim Fallen rudern
    if(f>0.01){ const hoch = klemm(p.vy/6,-1,1), r = p.stun>0 || p.vy<-9 ? Math.sin(this.t*20)*0.5 : 0; J.LegL.rotation.x = L(J.LegL.rotation.x, -0.9-hoch*0.3, f); J.LegR.rotation.x = L(J.LegR.rotation.x, 0.45+hoch*0.3, f); if(J.ArmL) J.ArmL.rotation.x = L(J.ArmL.rotation.x, -2.3+r, f); if(J.ArmR) J.ArmR.rotation.x = L(J.ArmR.rotation.x, -1.5-hoch*0.5-r, f); }
  }
  _visuals(dt){
    const t = this.t;
    for(const p of this.players){
      p.c.update(t, dt); if(p.geist) continue; if(!p.alive){ p.body.position.y -= dt*1.6; continue; }
      const v = Math.hypot(p.vel.x-(p.boden && p.auf ? p.auf.vx : 0), p.vel.z-(p.boden && p.auf ? p.auf.vz : 0)); p.body.rotation.y += winkel(p.face-p.body.rotation.y)*Math.min(1,dt*15);
      if(this.phase!=='end') p.c.run?.(p.moving, THREE.MathUtils.clamp(v/2.6, 0.7, 3));
      p.runAmt = mix(p.runAmt||0, p.moving ? 1 : 0, Math.min(1,dt*14)); p.flugAmt = mix(p.flugAmt||0, p.boden ? 0 : 1, Math.min(1,dt*14)); p.schritt = (p.schritt||0)+Math.max(v, p.moving ? 3 : 0)*dt/STRIDE*p.runAmt; this._pose(p);
      const taumel = p.stun>0 ? Math.sin(t*34)*0.16 : 0, platt = p.landT>0 ? Math.sin(p.landT/0.16*Math.PI)*0.13 : p.boden ? 0 : -klemm(p.vy/40,-0.06,0.1);
      p.body.scale.set(CHAR_SCALE*(1+platt*0.6), CHAR_SCALE*(1-platt), CHAR_SCALE*(1+platt*0.6));
      p.body.position.set(p.pos.x, p.y-(p.boden && p.auf ? p.auf.wackel*0.07 : 0)+Math.abs(Math.sin(p.schritt*Math.PI*2))*0.11*p.runAmt, p.pos.z); p.body.rotation.x = 0.13*p.runAmt+(p.stun>0 ? -0.25 : 0)+(p.boden ? 0 : 0.1); p.body.rotation.z = taumel+Math.sin(p.schritt*Math.PI*2)*0.06*p.runAmt;
      if(p.flamme>0 && Math.random()<dt*70) this._glutpunkt({ x:p.pos.x+rnd(-.2,.2), y:p.y+0.1, z:p.pos.z+rnd(-.2,.2) }, '#6fe8ff');
      // Splitter um die Figur: so viele Doppelsprünge sind noch da; in der Luft kreisen sie schnell und leuchten auf
      const jetzt = this._doppelt(p); p.dAmt = mix(p.dAmt||0, jetzt ? 1 : 0, Math.min(1,dt*12)); p.dWin = (p.dWin||0)+dt*(1.8+p.dAmt*9);
      p.splitter.forEach((k,i)=>{ const an = i<p.duese && this._ego!==p; k.visible = an; if(!an) return; const a = p.dWin+i*Math.PI*2/Math.max(1,p.duese), q = 0.78+p.dAmt*0.08; k.position.set(p.body.position.x+Math.cos(a)*q, p.body.position.y+mix(1.0,0.45,p.dAmt)+Math.sin(t*3+i*2)*0.07, p.body.position.z+Math.sin(a)*q); k.rotation.y = -a; k.scale.setScalar(1+p.dAmt*0.7); });
      // Ring zeigt, wo man landet
      const u = this._unter(p.pos.x, p.pos.z, p.y+0.3); p.ring.visible = !!u; if(u){ p.ring.position.set(p.pos.x, u.y+0.055-u.wackel*0.07, p.pos.z); p.ring.material.opacity = p.boden ? 0.75 : 1; p.ring.scale.setScalar(p.boden ? 1 : 0.8+Math.min(1.2,(p.y-u.y)*0.12)); }
    }
    for(let i=this.fx.length-1;i>=0;i--){ const f = this.fx[i]; f.t += dt; f.update(f, dt); if(f.t>f.life){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
  }
  _hudStep(){
    const H = this.hud; if(!H || !this._cam) return; const me = this._me(), cam = this._cam;
    for(const p of this.players){
      if((!p.alive && !p.geist) || this.podium){ p.tag.style.opacity = 0; continue; } const w = this._w.set(p.body.position.x, p.body.position.y+2.4, p.body.position.z).project(cam);
      p.tag.style.left = (w.x+1)/2*innerWidth+'px'; p.tag.style.top = (1-w.y)/2*innerHeight+'px'; p.tag.style.opacity = w.z>1 || this._ego===p || (p.geist && p.m.human===0) ? 0 : p.geist ? 0.55 : 1;
    }
    // Höhenleiste: Lava unten, alle Spieler darüber
    const u0 = this.lava-2, u1 = Math.max(this._spitze()+1.5, u0+8), pr = y=>klemm((y-u0)/(u1-u0))*100; H.lava.style.height = pr(this.lava).toFixed(1)+'%'; for(const p of this.players) if(p.alive) p.punkt.style.bottom = pr(p.y).toFixed(1)+'%';
    const ich = me?.alive ? me : null; H.meter.style.display = ich ? '' : 'none'; if(ich){ H.meter.style.bottom = pr(ich.y).toFixed(1)+'%'; const s = Math.max(0,Math.round(ich.y))+' m'; if(H.meter.textContent!==s) H.meter.textContent = s; }
    H.duese.classList.toggle('hidden', !ich || !this._third()); if(ich){ const jetzt = this._doppelt(ich), txt = jetzt ? (istTouch() ? 'Jetzt! Noch mal tippen' : 'Jetzt! Leertaste') : ich.duese>0 ? 'bereit' : 'leer, hol einen Kristall';
      H.pips.forEach((e,i)=>e.classList.toggle('an', i<ich.duese)); H.duese.classList.toggle('voll', ich.duese>0); H.duese.classList.toggle('jetzt', jetzt); if(H.dText.textContent!==txt) H.dText.textContent = txt;
      if(H.knopf && H.knopf.classList.contains('doppel')!==jetzt){ H.knopf.classList.toggle('doppel', jetzt); H.knopf.textContent = jetzt ? 'DOPPEL' : 'SPRUNG'; } }
    const men = this.players.filter(p=>!p.bot && p.alive), ab = men.length ? Math.min(...men.map(p=>p.y-this.lava)) : 99, nah = this.phase==='play' ? klemm((3.6-ab)/3.2) : 0;
    H.glut.style.opacity = (nah*(getFx().lights ? 0.75+0.25*Math.sin(this.t*9) : 0.45)).toFixed(2); this.sfx.grollen(this.phase==='play' ? 0.25+klemm((8-ab)/8)*0.75+this.schub*0.5 : 0.12);
    H.ziel.classList.toggle('hidden', !(me?.geist && this._third() && this.phase==='play') || istTouch());
    // Pfeil zur nächsten Plattform, wenn sie nicht im Bild ist
    let pf = false; if(ich && this._third() && this.phase==='play' && ich.auf){ const T = this.stufen[ich.auf.stufe+1], s = T && [T.haupt,T.neben].filter(q=>q && !q.weg && q.zustand<2).sort((a,b)=>spalt(ich.auf,a)-spalt(ich.auf,b)).slice(0,T.zwei && !this.stufen[ich.auf.stufe]?.zwei ? 2 : 1).sort((a,b)=>this._imBild(b,cam)-this._imBild(a,cam))[0]; if(s){ const w = this._w.set(s.x,s.y+0.3,s.z), v = this._v.copy(w).applyMatrix4(cam.matrixWorldInverse); w.project(cam); const hin = v.z>0; if(hin || Math.abs(w.x)>0.92 || Math.abs(w.y)>0.88){ let x = v.x, y = v.y; const l = Math.hypot(x,y)||1; x/=l; y/=l; const k = Math.min(0.80/Math.max(1e-3,Math.abs(x)), 0.62/Math.max(1e-3,Math.abs(y))); H.pfeil.style.left = (x*k+1)/2*innerWidth+'px'; H.pfeil.style.top = (1-y*k)/2*innerHeight+'px'; H.pfeil.style.transform = `rotate(${Math.atan2(x,y)}rad) scale(${1+Math.sin(this.t*7)*0.08})`; pf = true; } } } H.pfeil.classList.toggle('hidden', !pf);
    if(this.phase==='play'){ const s = this.hz.find(h=>h.art==='schub'), b = ich && this.hz.find(h=>h.p && h.p===ich.auf);
      if(ich && ich.auf?.zustand===1 && ich.boden) this._status('Die Platte bröckelt!', true); else if(b) this._status('Raus aus dem roten Kreis!', true); else if(s) this._status(s.t<SCHUB_WARN ? 'Lavaschub kommt!' : 'Lavaschub!', true); else if(nah>0.35) this._status('Die Lava ist direkt unter dir!', true);
      else this._status(`${this.runden>1 ? `Runde ${this.runde}/${this.runden} · ` : ''}Noch ${this._alive().length} im Spiel · Tempo ×${(this._tempo()/LAVA_V0).toFixed(1).replace('.',',')}`); }
    else if(this.phase==='end') this._status(this.runde<this.runden ? `Runde ${this.runde} vorbei` : 'Spiel vorbei');
  }
  _imBild(q, cam){ const w = this._v.set(q.x,q.y+0.3,q.z).project(cam); return w.z<1 && Math.abs(w.x)<0.92 && Math.abs(w.y)<0.88 ? 1 : 0; }
  _kamera(dt, camera){
    this._ego = null; const w = this._w, me = this._third() ? this._me() : null;
    const grenze = pos=>{ const r = Math.hypot(pos.x,pos.z), m = wandR(pos.y)-2.7; if(r>m && pos.y<RAND+2){ pos.x *= m/r; pos.z *= m/r; } if(pos.y<this.lava+1) pos.y = this.lava+1; };
    if(!me){
      // zwei Menschen an einem Gerät (oder nur Bots): gemeinsame Kamera, die in Richtung des Weges schaut
      if(Math.abs(camera.fov-50)>0.01){ camera.fov = 50; camera.updateProjectionMatrix(); }
      let l = this.players.filter(p=>p.m.human!=null && p.alive); if(!l.length) l = this._alive(); if(!l.length) l = [...this.players]; const m = V(0,0,0); let st = 0; l.forEach(p=>{ m.x += p.pos.x/l.length; m.y += (p.geist ? p.geist.h : p.y)/l.length; m.z += p.pos.z/l.length; st = Math.max(st, p.auf?.stufe||0); });
      const weit = Math.max(...l.map(p=>Math.hypot(p.pos.x-m.x,(p.y-m.y)*1.4,p.pos.z-m.z))), z = this.stufen[Math.min(this.stufen.length-1,st+2)].haupt, k = 1-Math.exp(-dt*2.6); if(Math.hypot(z.x-m.x,z.z-m.z)>1.5) this._yawZ += winkel(Math.atan2(z.x-m.x,z.z-m.z)-this._yawZ)*(1-Math.exp(-dt*0.9));
      const d = 11+weit*1.5, P = this._cp || (this._cp = m.clone().add(V(0,8,12))), Lk = this._cl || (this._cl = m.clone()); P.lerp(w.set(m.x-Math.sin(this._yawZ)*d, m.y+d*0.55, m.z-Math.cos(this._yawZ)*d), k); Lk.lerp(w.set(m.x+Math.sin(this._yawZ)*2, m.y+1.2, m.z+Math.cos(this._yawZ)*2), k); camera.position.copy(P); grenze(camera.position); camera.lookAt(Lk);
    } else {
      if(istTouch() && me.moving) this.camYaw += winkel(me.face-this.camYaw)*Math.min(1,dt*1.8);
      if(!document.pointerLockElement && this.mouse.inside && !istTouch() && this.phase!=='intro'){ const e = Math.abs(this.mouse.x)-0.85; if(e>0) this.camYaw -= Math.sign(this.mouse.x)*Math.min(1,e/0.15)*2.4*dt; }
      w.set(me.pos.x, me.geist ? me.body.position.y+1.6 : Math.max(me.y,this.lava-0.5)+1.75, me.pos.z); const h = this._head || (this._head = w.clone()); h.x += (w.x-h.x)*(1-Math.exp(-dt*18)); h.z += (w.z-h.z)*(1-Math.exp(-dt*18)); h.y += (w.y-h.y)*(1-Math.exp(-dt*(this.zoom.ego ? 30 : 9)));
      const pos = this._tp || (this._tp = V(0,0,0)), look = this._tl || (this._tl = V(0,0,0)); this.zoom.update(dt); this.zoom.zeigen(me.alive || me.geist ? me.body : null); this._ego = this.zoom.ego ? me : null; if(this._ego && !me.moving) me.face = this.camYaw;
      hinterKopf(this.zoom, { kopf:h, f:this._camFwd(), pitch:this.camPitch, seite:0.5, pos, look }); grenze(pos);
      camera.position.copy(pos); if(this.phase==='intro') camera.position.y += Math.max(0,1-this.phaseT/2.6)*10; camera.lookAt(look);
      if(Math.abs(camera.fov-64)>0.01){ camera.fov = 64; camera.updateProjectionMatrix(); }
    }
    if(this.shake>0){ this.shake = Math.max(0,this.shake-dt*1.5); if(getFx().shake){ const s = this.shake*this.shake*0.5; camera.position.x += rnd(-.5,.5)*s; camera.position.y += rnd(-.5,.5)*s; } }
    camera.updateMatrixWorld();
  }

  // ---------- Ergebnis ----------
  /** Gesamtwertung über alle Runden, Platz 1 zuerst */
  ranking(){ if(!this.gewertet) this._werten(); return this._stand().map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, place:i+1, punkte:p.punkte })); }
  awards(){
    return pickAwards([
      { title:'Gipfelstürmer', stat:'hoehe', min:10, text:v=>`${v} m hoch gekommen` },
      { title:'Heiße Sohlen', stat:'knapp', min:1, text:v=>`${v}× der Lava ganz knapp entkommen` },
      { title:'Kristallsammler', stat:'kristalle', min:1, text:v=>`${v} Kristalle eingesammelt` },
      { title:'Luftakrobat', stat:'duese', min:2, text:v=>`${v}× doppelt gesprungen` },
      { title:'Brocken-Magnet', stat:'bomben', min:1, text:v=>`${v}× vom Lavabrocken getroffen` },
      { title:'Aschewerfer', stat:'baelle', min:1, text:v=>`${v} Treffer als Geist` },
    ], this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, ...p.stats, hoehe:Math.round(p.stats.hoehe) }))).slice(0,4);
  }
  _showResult(){
    this._result = true; const r = this.ranking(); this.onFinish?.(r); clearTimeout(this._bannerT); this.hud?.root.classList.add('podium'); if(this.nx) this.nx.style.display = 'none'; this.zoom.zeigen(null);
    this.players.forEach(p=>{ p.c.hide(); p.ring.visible = false; p.splitter.forEach(k=>k.visible = false); }); try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this.platten.forEach(p=>this._platteWeg(p)); this.platten = [];
    this.podium = showPodium({ scene:this.scene, camera:this._cam, title:INFO.name, ranking:r, awards:this.awards(), center:V(0,this.lava+6.5,0), exit:this.onExit ? 'Zurück' : '', again:this.onAgain ? 'Nochmal' : '' });
    this.lavaBasis = this.lava; this._fokus.set(0,this.lava+6,0);
    this.podium.done.then(c=>{ this.podium = null; if(c==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Effekte ----------
  _fx(obj, life, update, dispose){ this.world.add(obj); this.fx.push({ obj, t:0, life, update, dispose }); }
  /** Lichtsäule: neue Plattform, Beamen */
  _strahl(x, y, z, farbe, r, h, life){ const c = new THREE.Color(farbe), m = new THREE.Mesh(this.saeuleGeo, new THREE.ShaderMaterial({ transparent:true, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending, uniforms:{ uC:{value:c}, uA:{value:0} }, vertexShader:`varying vec2 vUv; varying vec3 vN,vV; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*vec3(position.x,0.,position.z)); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`, fragmentShader:`varying vec2 vUv; varying vec3 vN,vV; uniform vec3 uC; uniform float uA; void main(){ float k=1.-abs(dot(normalize(vN),normalize(vV))); float st=.75+.25*sin(vUv.x*75.); gl_FragColor=vec4(uC*pow(1.-vUv.y,2.2)*(.05+.5*pow(k,3.))*st*uA,1.); }` })); m.position.set(x,y,z); m.renderOrder = 3; this._fx(m, life, f=>{ const u = f.t/f.life; m.material.uniforms.uA.value = Math.min(1,u*8)*Math.pow(1-u,1.4); m.scale.set(r*(1-u*0.25),h*(0.5+0.5*Math.min(1,u*4)),r*(1-u*0.25)); }, ()=>m.material.dispose()); }
  _teilchen(n, farbe, life, start, g=11){
    const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(1.9) }), im = new THREE.InstancedMesh(this.fGeo, mat, n), P = Array.from({length:n}, start), m4 = new THREE.Matrix4(); im.frustumCulled = false;
    const set = (dt,k)=>{ P.forEach((q,i)=>{ q.v.y -= g*dt; q.p.addScaledVector(q.v,dt); const s = q.s*k*(this._cam ? klemm((q.p.distanceTo(this._cam.position)-0.7)/2.6) : 1); im.setMatrixAt(i, m4.makeScale(s,s,s).setPosition(q.p)); }); im.instanceMatrix.needsUpdate = true; }; set(0,1); this._fx(im, life, (f,dt)=>set(dt, Math.max(0.01,1-f.t/f.life)), ()=>{ mat.dispose(); im.dispose(); });
  }
  _funken(x, y, z, farbe, n=8, life=0.7){ this._teilchen(n, farbe, life, ()=>({ p:V(x,y+0.8,z), v:V(rnd(-3.2,3.2),rnd(2,5),rnd(-3.2,3.2)), s:rnd(0.7,1.3) })); }
  /** Lavaspritzer */
  _tropfen(x, y, z, n, s=1){ this._teilchen(Math.round(n), '#ff7a1a', 0.6+s*0.35, ()=>{ const a = rnd(0,6.28), v = rnd(0.4,1.6)*s; return { p:V(x+Math.cos(a)*s*0.3,y,z+Math.sin(a)*s*0.3), v:V(Math.cos(a)*v,rnd(2.4,5.4)*(0.6+s*0.4),Math.sin(a)*v), s:rnd(1,2.6)*(0.6+s*0.4) }; }); }
  _glutpunkt(q, farbe='#ff9a3a'){ const m = new THREE.Mesh(this.dGeo, new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(1.6), transparent:true, depthWrite:false })); m.position.set(q.x,q.y,q.z); this._fx(m, 0.45, (f,dt)=>{ const u = f.t/f.life; m.scale.setScalar(1.5-u*1.2); m.position.y -= dt*1.5; m.material.opacity = 0.9*(1-u); }, ()=>m.material.dispose()); }
  _staub(x, y, z, farbe){ for(let i=0;i<3;i++){ const m = new THREE.Mesh(this.dGeo, new THREE.MeshBasicMaterial({ color:farbe, transparent:true, opacity:0.5, depthWrite:false })), a = rnd(0,6.28); m.position.set(x,y+0.1,z); this._fx(m, 0.4, (f,dt)=>{ const u = f.t/f.life; m.scale.setScalar(0.5+u*1.4); m.position.x += Math.cos(a)*dt*1.8; m.position.z += Math.sin(a)*dt*1.8; m.position.y += dt*0.5; m.material.opacity = 0.5*(1-u); }, ()=>m.material.dispose()); } }
  _dampf(x, y, z, r){ this.dampfTex ||= canvasTex(64,64,(g)=>{ const q = g.createRadialGradient(32,32,0,32,32,32); q.addColorStop(0,'rgba(255,255,255,.8)'); q.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0,0,64,64); });
    for(let i=0;i<7;i++){ const m = new THREE.Sprite(new THREE.SpriteMaterial({ map:this.dampfTex, color:pick(['#ffd9c0','#e8c8cc','#ffb890']), transparent:true, depthWrite:false, opacity:0 })), a = rnd(0,6.28), s0 = rnd(0.8,1.5); m.position.set(x+Math.cos(a)*r*0.8,y+0.2,z+Math.sin(a)*r*0.8); this._fx(m, rnd(1.1,1.9), (f,dt)=>{ const u = f.t/f.life; m.position.y += dt*(2.2-u); m.scale.setScalar(s0*(0.8+u*1.8)); m.material.opacity = 0.34*Math.sin(Math.min(1,u*1.2+0.05)*Math.PI*0.95); }, ()=>m.material.dispose()); } }
  _brocken(p){ this._dampf(p.x,p.y-0.5,p.z,p.r*0.6); this._teilchen(16, '#7a4a3a', 1, ()=>({ p:V(p.x+rnd(-1,1)*p.r*0.8,p.y-0.2,p.z+rnd(-1,1)*p.r*0.8), v:V(rnd(-2,2),rnd(0.5,3.4),rnd(-2,2)), s:rnd(1.4,3.4) })); }
  _welle(x, y, z, farbe, r){ const m = new THREE.Mesh(new THREE.RingGeometry(0.82,1,48), new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(1.8), transparent:true, depthWrite:false, side:THREE.DoubleSide })); m.rotation.x = -Math.PI/2; m.position.set(x,y,z); m.renderOrder = 2; this._fx(m, 0.5, f=>{ const u = f.t/f.life; m.scale.setScalar(0.3+u*r); m.material.opacity = 1-u; }, ()=>{ m.geometry.dispose(); m.material.dispose(); }); }
}
