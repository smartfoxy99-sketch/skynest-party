// Minispiel „Buzzer Shot“ (alle gegen alle, 2–8 Spieler).
// Jeder steht vor seinem eigenen Timer und einem dicken Buzzer. Am Anfang wird eine Zielzeit ausgelost (4–20 Sekunden).
// Der Timer läuft los, nach ein paar Sekunden verschwindet die Anzeige und man muss im Kopf weiterzählen.
// Leertaste stoppt die eigene Zeit. Wer am nächsten an der Zielzeit ist, gewinnt (egal ob zu früh oder zu spät).
//
// Extra (abschaltbar): „Falscher Takt“ – die Musik tickt erst genau im Sekundentakt. Ist der Timer weg, wird sie
// heimlich schneller und langsamer und bringt einen beim Zählen durcheinander.
//
// Benutzung (siehe buzzer.html / js/buzzer.js):
//   const mg = new BuzzerShot({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', runden:3, ablenkung:true, onFinish:ranking=>… });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]
//   ranking: [{ id, name, color, place, abweichung }] – Platz 1 zuerst, abweichung in Sekunden (alle Runden zusammen)
//
// Die Zeit wird mit der echten Uhr gemessen (Zeitstempel des Tastendrucks), nicht mit den Bildern: Ruckeln ist egal.
// Für den Online-Modus: Der Host lost Zielzeit und Moment des Ausblendens aus (start({ ziele:[12] }) gibt sie vor),
// jedes Gerät misst selbst und schickt nur seine Sekunden. Der Host trägt sie mit buzz(id, sekunden) ein.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { leise, spielZeit, zeitlupeAus, nxRoot, createEmotes, istTouch } from './neu.js';
import { lage, hier } from './netzlage.js';
import { createZoom, hinterKopf } from './kamera.js';
import { Begleitmusik } from './musik.js';
import { zeigeTafel, TAFEL_ZEIT } from './tafel.js';
import { createBuzzer } from './buzzer-modell.js';
import { showIntro, showPodium, isPodiumActive, pickAwards, getFx, announce } from './common.js';

export const INFO = {
  id:'buzzershot', name:'Buzzer Shot', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Stopp deinen Timer genau bei der Zielzeit. Nach ein paar Sekunden siehst du die Anzeige nicht mehr. Wer am nächsten dran ist, gewinnt.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const clamp = THREE.MathUtils.clamp;
// ---------- Werte ----------
const ZIEL_MIN = 4, ZIEL_MAX = 20;      // Zielzeit in ganzen Sekunden
const SPERRE = 0.4;                     // so kurz nach dem Start zählt noch kein Druck (Finger war noch auf der Taste)
const R = 9, ABSTAND = 0.275;           // Radius des Bogens, Winkel zwischen zwei Pulten
const TAFEL_Z = 7;                      // Anzeigetafel
const CHAR_SCALE = 0.92;
const sichtbarBis = ziel => clamp(ziel*(0.28 + Math.random()*0.14), 1.5, 5);     // ab wann die Anzeige weg ist
const schlussNach = ziel => ziel + Math.max(3, ziel*0.4);                        // wer bis dahin nicht drückt, hat verpasst
const BOT_GEFUEHL = { easy:0.15, normal:0.095, hard:0.055, pro:0.03 };           // übliche Abweichung im Verhältnis zur Zielzeit

const fmt = (s, n=3)=>s.toFixed(n).replace('.', ',');
const gauss = ()=>Math.sqrt(-2*Math.log(1-Math.random()))*Math.cos(Math.random()*Math.PI*2);

// ---------- Ton ----------
class Ton {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; this.an = false; }
  _c(){
    if(!this.ctx){ try{ this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination); }catch(e){ return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*leise(0.3, 0.3);
    return this.ctx;
  }
  tone(freq, dur, { type='triangle', vol=0.12, slide=0, delay=0 }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq*slide), t+dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t+dur+0.02);
  }
  noise(dur, { vol=0.3, freq=900, end=80, type='lowpass', delay=0 }={}){
    const c = this._c(); if(!c) return; const t = c.currentTime + delay;
    const len = Math.floor(c.sampleRate*dur), b = c.createBuffer(1, len, c.sampleRate), ch = b.getChannelData(0);
    for(let i=0;i<len;i++) ch[i] = (Math.random()*2-1)*Math.pow(1-i/len, 2);
    const s = c.createBufferSource(); s.buffer = b; const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, end), t+dur);
    const g = c.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(this.out); s.start(t);
  }
  rolle(){ this.tone(700+Math.random()*300, 0.04, { type:'square', vol:0.05 }); }
  ziel(){ [523,784,1046].forEach((f,i)=>this.tone(f, 0.4, { vol:0.14, delay:i*0.07 })); }
  start(){ this.tone(880, 0.5, { type:'square', vol:0.1 }); this.tone(1320, 0.5, { vol:0.12 }); }
  weg(){ this.tone(900, 0.7, { type:'sawtooth', vol:0.08, slide:0.12 }); this.noise(0.6, { vol:0.25, freq:4000, end:120 }); }
  buzz(ich){ this.tone(ich ? 196 : 150, 0.4, { type:'sawtooth', vol:ich ? 0.2 : 0.07 }); this.tone(ich ? 98 : 75, 0.4, { type:'square', vol:ich ? 0.14 : 0.05 }); this.noise(0.12, { vol:ich ? 0.5 : 0.15, freq:1800, end:200 }); }
  zeige(i, n){ this.tone(330*Math.pow(1.12, i), 0.25, { vol:0.14 }); this.noise(0.1, { vol:0.15, freq:3000, end:500 }); if(i===n-1) [659,784,988,1319].forEach((f,k)=>this.tone(f, 0.4, { vol:0.14, delay:0.1+k*0.08 })); }
  voll(){ [1046,1318,1568,2093].forEach((f,i)=>this.tone(f, 0.6, { type:'sine', vol:0.14, delay:i*0.06 })); }
  /** Ein Schlag der Takt-Musik */
  takt(i, blind){
    this.tone(95, 0.2, { type:'sine', vol:0.4, slide:0.4 });
    this.tone(i%4===0 ? 1500 : 1100, 0.05, { type:'square', vol:0.045 });
    const bass = blind ? [55,58.3,55,51.9] : [110,110,130.8,98];
    this.tone(bass[i%4], 0.45, { type:'sawtooth', vol:0.055 });
  }
  aus(){ if(this.ctx) this.out.gain.value = 0; }
}

// ---------- Hilfen ----------
const glow = (c, k=2.2, o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(c).multiplyScalar(k), ...o });
const FONT = 'Unbounded, Rubik, Arial, sans-serif';
/** Leinwand als Textur. mal(zeichner) zeichnet neu. */
function leinwand(w, h){
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
  return { tex, w, h, mal(f){ g.setTransform(1,0,0,1,0,0); g.globalAlpha = 1; g.shadowBlur = 0; g.clearRect(0,0,w,h); f(g,w,h); tex.needsUpdate = true; } };
}
/** Ziffern in festen Spalten, damit die laufende Zahl nicht wackelt */
function ziffern(g, text, x, y, px, farbe){
  g.font = `900 ${px}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const breit = ch=>/[0-9?–]/.test(ch) ? px*0.86 : px*0.4;
  let b = 0; for(const ch of text) b += breit(ch);
  let p = x - b/2; g.shadowColor = farbe; g.shadowBlur = px*0.25; g.fillStyle = farbe;
  for(const ch of text){ const w = breit(ch); g.fillText(ch, p+w/2, y); p += w; }
  g.shadowBlur = 0;
}
function glas(g, w, h, farbe){
  g.fillStyle = 'rgba(8,12,38,.86)'; g.strokeStyle = farbe; g.lineWidth = 8; g.beginPath(); g.roundRect(8,8,w-16,h-16,36); g.fill(); g.stroke();
}

// ---------- Studio ----------
function buildWorld(){
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#5a4a8a'), 0.35), 0.0019);
  const city = buildCity(scene, { minDist:165 }); city.group.position.y -= 60;
  const world = new THREE.Group(); scene.add(world);

  const hemi = new THREE.HemisphereLight('#ffe6d0', '#6a5a8a', 1.4); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0dc', 2.4); sun.position.set(-10, 26, -22); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left:-16, right:16, top:16, bottom:-16, near:1, far:80 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; scene.add(sun);
  const rim = new THREE.DirectionalLight('#9fb8ff', 1.1); rim.position.set(8, 12, 30); scene.add(rim);

  const hell = new THREE.MeshStandardMaterial({ color:'#d7ddf5', metalness:0.2, roughness:0.4 });
  const dunkel = new THREE.MeshStandardMaterial({ color:'#2c3268', metalness:0.4, roughness:0.45 });

  // Runde Bühne auf einem Turm
  const boden = leinwand(1024, 1024);
  boden.mal((g,w,h)=>{
    g.fillStyle = '#000'; g.fillRect(0,0,w,h); g.translate(w/2, h/2); g.strokeStyle = '#fff';
    for(const [r,b,a] of [[500,8,1],[455,3,.6],[300,4,.7],[180,3,.5]]){ g.globalAlpha = a; g.lineWidth = b; g.beginPath(); g.arc(0,0,r,0,7); g.stroke(); }
    for(let i=0;i<60;i++){ g.save(); g.rotate(i/60*Math.PI*2); g.globalAlpha = i%5 ? 0.45 : 1; g.fillStyle = '#fff'; g.fillRect(-(i%5?2:5), -448, i%5?4:10, i%5?24:58); g.restore(); }
  });
  const platte = new THREE.Mesh(new THREE.CylinderGeometry(14, 13.2, 0.8, 72), hell); platte.position.y = -0.41; platte.receiveShadow = true; world.add(platte);
  const bodenMat = new THREE.MeshStandardMaterial({ color:'#6f78b8', metalness:0.15, roughness:0.5, emissive:'#59d8ff', emissiveMap:boden.tex, emissiveIntensity:0.9 });
  const flaeche = new THREE.Mesh(new THREE.CircleGeometry(13.8, 72), bodenMat); flaeche.rotation.x = -Math.PI/2; flaeche.position.y = 0.005; flaeche.receiveShadow = true; world.add(flaeche);
  const randMat = glow('#59d8ff', 2.2);
  const rand = new THREE.Mesh(new THREE.TorusGeometry(14, 0.09, 8, 96), randMat); rand.rotation.x = Math.PI/2; world.add(rand);
  const gel = new THREE.Mesh(new THREE.TorusGeometry(14, 0.05, 8, 96), randMat); gel.rotation.x = Math.PI/2; gel.position.y = 1; world.add(gel);
  const pfGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 8);
  for(let i=0;i<24;i++){ const p = new THREE.Mesh(pfGeo, hell); const a = i/24*Math.PI*2; p.position.set(Math.sin(a)*14, 0.5, Math.cos(a)*14); world.add(p); }
  const turm = new THREE.Mesh(new THREE.CylinderGeometry(9, 11, 300, 24), dunkel); turm.position.y = -151; world.add(turm);

  // Große Stoppuhr mit Anzeigetafel. Die 60 Lampen laufen mit, bis der Timer verschwindet.
  const uhr = new THREE.Group(); uhr.position.set(0, 5.2, TAFEL_Z); uhr.rotation.y = Math.PI; world.add(uhr);
  const tafel = leinwand(1024, 512);
  const schirm = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 3.7), new THREE.MeshBasicMaterial({ map:tafel.tex, transparent:true, toneMapped:false })); schirm.position.z = 0.2; uhr.add(schirm);
  const ringMat = new THREE.MeshStandardMaterial({ color:'#e6eaff', metalness:0.35, roughness:0.3 });
  const reif = new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.2, 14, 90), ringMat); reif.castShadow = true; uhr.add(reif);
  const rueck = new THREE.Mesh(new THREE.CircleGeometry(4.45, 72), new THREE.MeshBasicMaterial({ color:'#141a44', transparent:true, opacity:0.82, side:THREE.DoubleSide })); rueck.position.z = -0.05; uhr.add(rueck);
  const knopf = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.7, 24), glow('#ff4d5e', 1.5)); knopf.position.y = 5.05; uhr.add(knopf);
  for(const s of [-1,1]){ const k = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 20), ringMat); k.position.set(s*3.35, 3.4, 0); k.rotation.z = -s*0.78; uhr.add(k); }
  const fuss = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.6, 1.2, 24), ringMat); fuss.position.set(0, 0.4, TAFEL_Z); fuss.castShadow = true; world.add(fuss);
  const lampen = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 10, 8), new THREE.MeshBasicMaterial({ color:'#ffffff' }), 60);
  { const m = new THREE.Matrix4(); for(let i=0;i<60;i++){ const a = i/60*Math.PI*2, s = i%5 ? 1 : 1.7; m.makeScale(s,s,s); m.setPosition(Math.sin(a)*4.12, Math.cos(a)*4.12, 0.12); lampen.setMatrixAt(i, m); lampen.setColorAt(i, new THREE.Color(0.1,0.12,0.3)); } }
  uhr.add(lampen);

  // Traversen-Bögen mit Scheinwerfern
  const strahlen = [], verlauf = leinwand(4, 128);
  verlauf.mal((g,w,h)=>{ const v = g.createLinearGradient(0,0,0,h); v.addColorStop(0,'#fff'); v.addColorStop(0.85,'#000'); g.fillStyle = v; g.fillRect(0,0,w,h); });
  for(const [z, r] of [[-3, 13], [4, 13]]){
    const b = new THREE.Mesh(new THREE.TorusGeometry(r, 0.16, 8, 60, Math.PI), dunkel); b.position.set(0, 0, z); world.add(b);
    for(let i=0;i<5;i++){
      const a = Math.PI*(0.22 + i*0.14), g = new THREE.Group(); g.position.set(Math.cos(a)*(r-0.3), Math.sin(a)*(r-0.3), z);
      const kopf = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 0.6, 14), hell); kopf.position.y = -0.3; g.add(kopf);
      const m = new THREE.MeshBasicMaterial({ color:['#59d8ff','#ff5fa2','#ffd23f'][i%3], map:verlauf.tex, transparent:true, opacity:0.05, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide });
      const geo = new THREE.ConeGeometry(1.4, 13, 24, 1, true); geo.translate(0, -6.5, 0);
      const k = new THREE.Mesh(geo, m); k.position.y = -0.5; g.add(k); world.add(g); strahlen.push({ g, m, ph:i*1.3+z });
    }
  }

  // Zuschauer-Roboter auf zwei schwebenden Tribünen
  const N = 36, leib = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.34, 0.4, 6, 14), new THREE.MeshStandardMaterial({ roughness:0.45 }), N);
  const visier = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.16, 0.12), glow('#7fe8ff', 1.8), N);
  const fans = [], pal = ['#ffcc33','#3fd0ff','#ff5fa2','#7cff6b','#b18cff','#ff8a3d'];
  for(const s of [-1,1]) for(let r=0;r<3;r++){
    const stufe = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.3, 8.4), dunkel); stufe.position.set(s*(16.6+r*1.5), 0.6+r*0.9, 5); world.add(stufe);
    const kante = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 8.4), randMat); kante.position.set(s*(15.85+r*1.5), 0.78+r*0.9, 5); world.add(kante);
    for(let i=0;i<6;i++) fans.push({ x:s*(16.6+r*1.5), y:1.28+r*0.9, z:1.6+i*1.36, ry:-s*Math.PI/2 - s*0.5, ph:Math.random()*6 });
  }
  fans.forEach((f,i)=>leib.setColorAt(i, new THREE.Color(pal[i%pal.length]))); leib.frustumCulled = visier.frustumCulled = false; world.add(leib, visier);

  const st = { blind:0, wunsch:0, jubel:0, lampe:-1 };
  const cA = new THREE.Color('#59d8ff'), cB = new THREE.Color('#b04dff'), c = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0,1,0), p3 = V(0,0,0), eins = V(1,1,1), vor = V(0,0,0);
  return {
    scene, world, tafel, st, uhr,
    /** 0…60 Lampen an, -1 = alle dunkel (blind) */
    lampen(n, farbe='#ffd23f'){
      const key = n+farbe; if(st.lampe===key) return; st.lampe = key;
      for(let i=0;i<60;i++) lampen.setColorAt(i, i<n ? c.set(farbe).multiplyScalar(2) : c.setRGB(0.1,0.12,0.3)); lampen.instanceColor.needsUpdate = true;
    },
    update(t, dt){
      city.update(t, dt);
      st.blind += (st.wunsch - st.blind)*Math.min(1, dt*4); st.jubel = Math.max(0, st.jubel - dt);
      const b = st.blind; hemi.intensity = 1.4 - b*0.75; sun.intensity = 2.4 - b*1.5; rim.intensity = 1.1 - b*0.3;
      c.copy(cA).lerp(cB, b); bodenMat.emissive.copy(c); randMat.color.copy(c).multiplyScalar(2.2);
      const voll = getFx().lights;
      strahlen.forEach(o=>{ o.g.rotation.x = Math.sin(t*0.5+o.ph)*0.28; o.g.rotation.z = Math.cos(t*0.4+o.ph)*0.2; o.m.opacity = (voll ? 0.1 : 0.04)*(1+b*0.9) + (voll ? Math.min(1,st.jubel)*0.06 : 0); });
      const hoch = 0.05 + Math.min(1, st.jubel)*0.5;
      fans.forEach((f,i)=>{ const y = f.y + Math.abs(Math.sin(t*(st.jubel>0 ? 7 : 2)+f.ph))*hoch; q.setFromAxisAngle(up, f.ry); m4.compose(p3.set(f.x, y, f.z), q, eins); leib.setMatrixAt(i, m4);
        vor.set(0, 0.25, 0.3).applyQuaternion(q); m4.compose(p3.add(vor), q, eins); visier.setMatrixAt(i, m4); });
      leib.instanceMatrix.needsUpdate = visier.instanceMatrix.needsUpdate = true;
    },
  };
}

// ---------- Pult mit Buzzer und eigenem Timer ----------
function buildPult(farbe){
  const g = new THREE.Group(), weg = [], k = x=>{ weg.push(x); return x; };
  const buzzer = createBuzzer(farbe); buzzer.g.position.z = 0.98; g.add(buzzer.g);
  const kreisMat = k(glow(farbe, 1.5, { transparent:true, opacity:0.7, depthWrite:false }));
  const kreis = new THREE.Mesh(k(new THREE.RingGeometry(0.62, 0.7, 48)), kreisMat); kreis.rotation.x = -Math.PI/2; kreis.position.y = 0.02; g.add(kreis);
  // Timer: schwebt vor dem Spieler, von hinten ebenfalls lesbar
  const lw = leinwand(512, 192); k(lw.tex);
  const mat = k(new THREE.MeshBasicMaterial({ map:lw.tex, transparent:true, toneMapped:false })), geo = k(new THREE.PlaneGeometry(2.1, 0.79));
  const holo = new THREE.Group(); holo.position.set(0, 2.75, 2.3); g.add(holo);
  const v = new THREE.Mesh(geo, mat); v.rotation.y = Math.PI; holo.add(v);
  const h = new THREE.Mesh(geo, mat); h.position.z = 0.02; holo.add(h);
  const licht = new THREE.PointLight(farbe, 0, 6, 1.6); licht.position.set(0, 1.6, 0.9); g.add(licht);
  return { g, lw, mat, holo, buzzer, kreisMat, licht, druck:0, dispose(){ g.parent?.remove(g); buzzer.dispose(); weg.forEach(x=>x.dispose()); licht.dispose(); } };
}

// ---------- CSS ----------
const CSS = `
.bz .hidden{display:none!important}
.bz{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.bz .mg-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,820px)}
.bz .mg-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);background:linear-gradient(180deg,#fff,#ffb3a0 55%,#ff4d5e);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 14px rgba(255,80,100,.45))}
.bz .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.bz .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);font-size:13px;font-weight:600}
.bz .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.bz .mg-chip.da{border-color:var(--c);background:color-mix(in srgb,var(--c) 32%,rgba(8,12,34,.8))}
.bz .mg-chip.da span::after{content:" ✓"}
.bz .bz-ziel{font-family:Unbounded,sans-serif;font-weight:900;font-size:clamp(17px,2.2vw,22px);padding:6px 18px;border-radius:14px;background:rgba(8,12,34,.72);border:1px solid rgba(255,210,63,.55);color:#ffd23f}
.bz .bz-ziel small{font:600 13px Rubik,sans-serif;color:#dfe6ff;margin-left:8px}
.bz .mg-banner{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;text-align:center;font-size:clamp(28px,6.5vw,78px);line-height:1.05;text-shadow:0 6px 30px rgba(0,0,0,.5);width:96vw}
.bz .mg-banner small{display:block;font-family:Rubik,sans-serif;font-weight:700;font-size:clamp(14px,2.2vw,22px);margin-top:8px}
.bz .mg-banner.pop{animation:bzPop .4s cubic-bezier(.2,1.6,.4,1)}
@keyframes bzPop{from{transform:translate(-50%,-50%) scale(.4);opacity:0}}
.bz .mg-tag{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;font-weight:700;font-size:12px;padding:3px 9px;border-radius:12px;background:rgba(8,12,34,.72);border:1px solid rgba(255,255,255,.18);text-align:center}
.bz .mg-tag.you{border-color:#ffd23f}
.bz .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#b9c4e6;background:rgba(8,12,34,.5);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.bz.spielt .mg-title,.bz:has(.bz-strahl:not(.hidden)) .mg-help{display:none}
.bz .bz-taste{white-space:nowrap;position:absolute;left:50%;bottom:26px;transform:translateX(-50%);padding:11px 22px;border-radius:16px;background:rgba(12,17,42,.84);border:2px solid #ff4d5e;font-weight:700;font-size:16px;text-align:center}
.bz .bz-taste.fertig{border-color:#7cff9b}
.bz .bz-btn{position:absolute;left:50%;bottom:20px;margin-left:-68px;width:136px;height:136px;border-radius:50%;border:5px solid #ffd7dc;background:radial-gradient(circle at 50% 30%,#ff8d98,#e01f3a 65%);color:#fff;font:900 17px Unbounded,sans-serif;pointer-events:auto;touch-action:none;box-shadow:0 9px 0 #8d1022,0 14px 34px rgba(0,0,0,.5)}
.bz .bz-btn:active,.bz .bz-btn.zu{transform:translateY(7px);box-shadow:0 2px 0 #8d1022} .bz .bz-btn.zu{filter:grayscale(.7) brightness(.75)}
.bz .bz-strahl{position:absolute;left:50%;bottom:26px;transform:translateX(-50%);width:min(92vw,820px);height:92px;border-radius:20px;background:rgba(12,17,42,.86);border:1px solid rgba(170,200,255,.28)}
.bz .bz-strahl::before{content:"";position:absolute;left:5%;right:5%;top:54px;height:4px;border-radius:2px;background:linear-gradient(90deg,#3fd0ff,#ffd23f 50%,#ff5fa2)}
.bz .bz-strahl em{position:absolute;top:8px;font-style:normal;font-size:12px;font-weight:700;color:#b9c4e6} .bz .bz-strahl em.l{left:5%} .bz .bz-strahl em.r{right:5%}
.bz .bz-strahl strong{position:absolute;left:50%;top:7px;transform:translateX(-50%);font:900 14px Unbounded,sans-serif;color:#ffd23f}
.bz .bz-strahl u{position:absolute;left:50%;top:32px;width:4px;height:46px;margin-left:-2px;border-radius:2px;background:#ffd23f}
.bz .bz-strahl i{position:absolute;top:56px;width:22px;height:22px;margin:-11px;border-radius:50%;background:var(--c);border:3px solid #fff;display:grid;place-items:center;font:800 11px Rubik,sans-serif;color:#111;animation:bzDrop .35s cubic-bezier(.2,1.5,.4,1)}
@keyframes bzDrop{from{translate:0 -60px;opacity:0}}
@media (max-width:1050px){ .bz .mg-help{display:none} }
@media (max-width:760px){ .bz .mg-top{top:64px} .bz .mg-chip{font-size:11px;padding:3px 8px} .bz .mg-help{display:none} .bz .mg-tag{font-size:10px;padding:2px 6px} }
@media (pointer:coarse){ .bz .mg-help{display:none} .bz .bz-taste{bottom:176px} }
@media (prefers-reduced-motion:reduce){ .bz *{animation:none!important} }
`;

let letztesZiel = 0;

// ---------- Das Minispiel ----------
export class BuzzerShot {
  constructor({ getVolume }={}){
    this.arena = buildWorld(); this.scene = this.arena.scene; this.ton = new Ton(getVolume); this.musik = new Begleitmusik(getVolume, 'studio');
    this.players = []; this.fx = []; this.active = false; this.phase = 'aus';
    this.lauf = leinwand(512, 192);          // laufender Timer, für alle Pulte derselbe
    this.camYaw = 0; this.camPitch = 0.3; this.camPos = V(0,9,-18); this._w = V(0,0,0); this._p = V(0,0,0); this._l = V(0,0,0); this._kopf = V(0,0,0);
    this.zoom = createZoom({ key:'buzzershot', start:4.2, max:16, aktiv:()=>this.active && this._third() && this.phase!=='zeigen' && !this.pod });
    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea') || this.pod) return;
      const k = e.code; if(!['Space','Enter','NumpadEnter'].includes(k)) return;
      e.preventDefault(); if(e.repeat) return;
      this._druck(k==='Space' ? 0 : this._zwei() ? 1 : 0, e.timeStamp);
    };
    this._onMouse = e=>{
      if(e.target.closest?.('button,select,input,.mgc-pod,.mgc-intro,.bz-btn,#setup')) return;
      if(e.type==='mousemove'){
        this._mx = e.clientX/innerWidth;
        this.camYaw -= clamp(e.movementX, -120, 120)*0.0028; this.camPitch = clamp(this.camPitch + clamp(e.movementY, -120, 120)*0.0022, -0.5, 1.25);
      } else if(e.button===0 && this._third() && !document.pointerLockElement){
        try{ const r = document.body.requestPointerLock?.(); r?.catch?.(()=>{}); }catch(err){}
      }
    };
    this._tafel('BUZZER SHOT', 'Zähl genau mit!');
  }
  _me(){ return this.players.find(p=>p.m.human===0); }
  _zwei(){ return this.players.some(p=>p.m.human===1); }
  _third(){ return !!this._me() && !this._zwei(); }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', runden=3, ablenkung=true, ziele=null, onFinish, onAgain, onExit }){
    this.stop();
    Object.assign(this, { onFinish, onAgain, onExit, runden, ablenkung, ziele });
    this.gefuehl = BOT_GEFUEHL[difficulty] ?? BOT_GEFUEHL.normal;
    this.active = true; this.t = 0; this.runde = 0; this.ziel = 0; if(lage.runde) letztesZiel = 0; zeitlupeAus();
    document.activeElement?.blur?.();
    this._buildHud(); this._setPhase('intro');
    this.nx = nxRoot();
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam, pos:p=>({ x:p.pos.x, y:2.3, z:p.pos.z }) });
    const liste = players.slice(0, 8), n = liste.length;
    // Plätze auf dem Bogen, die mittleren zuerst: Spieler 1 steht in der Mitte
    const plaetze = Array.from({ length:n }, (_,i)=>(i-(n-1)/2)*ABSTAND).sort((a,b)=>Math.abs(a)-Math.abs(b));
    this.players = liste.map((m,i)=>{
      const a = plaetze[i], pos = V(Math.sin(a)*R, 0, -Math.cos(a)*R), face = Math.atan2(-pos.x*0.8, TAFEL_Z-pos.z);
      const pult = buildPult(m.color); pult.g.position.copy(pos); pult.g.rotation.y = face; this.scene.add(pult.g);
      const c = createCharacter(m.color), body = new THREE.Group(); body.scale.setScalar(CHAR_SCALE); body.add(c.root); body.position.copy(pos); body.rotation.y = face; c.setSkin(m.skin); this.scene.add(body);
      const tag = document.createElement('div'); tag.className = 'mg-tag'+(hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color);
      tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color); const dot = document.createElement('i'), cn = document.createElement('span'); cn.textContent = m.name; chip.append(dot, cn); this.hud.chips.append(chip);
      return { m, pos, face, pult, c, body, tag, chip, zeit:null, botZeit:0, schlag:0, summe:0, st:{ best:null, frueh:0, spaet:0 } };
    });
    this.players.forEach((p,i)=>{ this._pultText(p, 'BEREIT', '#aab6dd'); setTimeout(()=>{ if(this.active && this.players.includes(p)) p.c.show(); }, 250+i*140); });
    const me = this._me(); this.camYaw = me ? me.face : 0; this.camPitch = 0.3; this._mx = null;
    this._tafel('BUZZER SHOT', runden>1 ? `${runden} Runden` : 'Zähl genau mit!'); this.arena.lampen(60); this.arena.st.wunsch = 0;
    this._abort = new AbortController();
    const humans = this.players.filter(p=>p.m.human!=null).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human }));
    showIntro({
      title:'Buzzer Shot', tagline:runden>1 ? `${runden} Runden · die kleinste Abweichung insgesamt gewinnt` : 'Triff die Zielzeit. Wer am nächsten dran ist, gewinnt', accent:'#ff6b7a',
      rules:[
        { title:'🎯 Zielzeit', text:`Eine zufällige Zeit zwischen ${ZIEL_MIN} und ${ZIEL_MAX} Sekunden wird ausgelost.` },
        { title:'🙈 Timer weg', text:'Nach ein paar Sekunden verschwindet die Anzeige. Zähl im Kopf weiter!' },
        { title:'🔴 Buzzer', text:'Drück genau bei der Zielzeit. Zu früh und zu spät zählen gleich, du hast nur einen Versuch.' },
        ...(ablenkung ? [{ title:'🥁 Falscher Takt', text:'Trau der Musik nicht: Ohne Timer wird sie heimlich schneller und langsamer.' }] : []),
      ],
      controls:[['Leertaste','Buzzer'],['Maus','Umschauen'],['Mausrad','Zoom bis Ego'],['Enter','Buzzer Spieler 2']], touchControls:[['BUZZER','Zeit stoppen']],
      humans, botCount:n-humans.length, signal:this._abort.signal,
    }).then(()=>{ if(this.active && this.phase==='intro') this._neueRunde(); });
    addEventListener('keydown', this._onKey); addEventListener('mousemove', this._onMouse); addEventListener('mousedown', this._onMouse);
    this.zoom.an();
  }
  stop(){
    this.ton.aus(); this.musik.kill(); this._stand?.remove(); this._stand = null; zeitlupeAus();
    if(!this.active && !this.players.length) return;
    this.active = false; this.phase = 'aus'; this.zoom.aus();
    removeEventListener('keydown', this._onKey); removeEventListener('mousemove', this._onMouse); removeEventListener('mousedown', this._onMouse);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this._abort?.abort(); this.pod?.close(); this.pod = null;
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null;
    this.players.forEach(p=>{ p.body.parent?.remove(p.body); p.pult.dispose(); }); this.players = [];
    this.fx.forEach(f=>{ f.obj.parent?.remove(f.obj); f.mat.dispose(); }); this.fx = [];
    this.hud?.root.remove(); this.hud = null; clearTimeout(this._bannerT);
    this.arena.st.wunsch = 0; this.arena.uhr.visible = true; this._tafel('BUZZER SHOT', 'Zähl genau mit!');
  }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('mg-css-buzzershot')){ const st = document.createElement('style'); st.id = 'mg-css-buzzershot'; st.textContent = CSS; document.head.append(st); }
    const root = document.createElement('div'); root.className = 'bz mg';
    root.innerHTML = `<div class="mg-tags"></div>
      <div class="mg-top"><div class="mg-title">Buzzer Shot</div><div class="mg-chips"></div><div class="bz-ziel hidden"></div></div>
      <div class="mg-banner hidden"></div><div class="bz-taste hidden"></div>
      <div class="bz-strahl hidden"><em class="l">zu früh</em><strong></strong><em class="r">zu spät</em><u></u></div>
      <div class="mg-help">Buzzer: Leertaste · Umschauen: Maus · Zoom: Mausrad<br>2. Spieler: Enter</div>`;
    document.body.append(root); const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.mg-tags'), chips:q('.mg-chips'), ziel:q('.bz-ziel'), banner:q('.mg-banner'), taste:q('.bz-taste'), strahl:q('.bz-strahl') };
    if(istTouch()){
      const b = document.createElement('button'); b.type = 'button'; b.className = 'bz-btn'; b.textContent = 'BUZZER'; b.tabIndex = -1;
      b.addEventListener('pointerdown', e=>{ e.preventDefault(); this._druck(0, e.timeStamp); }); root.append(b); this.hud.btn = b;
    }
  }
  _banner(gross, klein, ms){
    const b = this.hud?.banner; if(!b) return; b.textContent = gross;
    if(klein){ const s = document.createElement('small'); s.textContent = klein; b.append(s); }
    b.classList.remove('hidden','pop'); void b.offsetWidth; b.classList.add('pop'); clearTimeout(this._bannerT); if(ms) this._bannerT = setTimeout(()=>b.classList.add('hidden'), ms);
  }
  _hinweis(text, fertig=false){ const e = this.hud?.taste; if(!e) return; e.classList.toggle('hidden', !text); e.classList.toggle('fertig', fertig); if(text && e.textContent!==text) e.textContent = text; }
  _tafel(gross, klein, farbe='#ffd23f'){
    this.arena.tafel.mal((g,w,h)=>{
      let px = gross.length<3 ? 320 : 190; g.font = `900 ${px}px ${FONT}`; const b = g.measureText(gross).width; if(b>w-70) px = Math.floor(px*(w-70)/b);
      g.font = `900 ${px}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = farbe; g.shadowBlur = 36; g.fillStyle = farbe; g.fillText(gross, w/2, klein ? h*0.4 : h/2);
      g.shadowBlur = 0; if(klein){ g.font = '700 58px Rubik, Arial, sans-serif'; g.fillStyle = '#fff'; g.fillText(klein, w/2, h*0.86, w-90); }
    });
  }
  _pultText(p, text, farbe, klein=''){
    p.pult.mat.map = p.pult.lw.tex;
    p.pult.lw.mal((g,w,h)=>{
      glas(g, w, h, p.m.color);
      let px = klein ? 72 : 78; g.font = `900 ${px}px ${FONT}`; const b = g.measureText(text).width; if(b>w-60) px = Math.floor(px*(w-60)/b);
      g.font = `900 ${px}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = farbe; g.fillText(text, w/2, klein ? h*0.4 : h*0.52);
      if(klein){ g.font = '700 48px Rubik, Arial, sans-serif'; g.fillStyle = '#fff'; g.fillText(klein, w/2, h*0.76, w-50); }
    });
  }
  _laufText(text, farbe){ this.lauf.mal((g,w,h)=>{ glas(g, w, h, farbe); ziffern(g, text, w/2, h*0.53, 100, farbe); }); }

  // ---------- Ablauf ----------
  _setPhase(p){
    this.phase = p; this.phaseT = 0;
    // Begleitmusik läuft überall außer beim Stoppen (dort gibt der Takt das Tempo vor) und auf dem Podest
    if(p==='lauf' || p==='ende') this.musik.stop(); else this.musik.start();
    this.hud?.root.classList.toggle('spielt', p!=='intro');
  }
  _neueRunde(){
    const vorgabe = this.ziele?.[this.runde];
    this.runde++;
    if(vorgabe) this.ziel = vorgabe;
    else do this.ziel = ZIEL_MIN + ((Math.random()*(ZIEL_MAX-ZIEL_MIN+1))|0); while(this.ziel===letztesZiel);
    letztesZiel = this.ziel;
    this.weg = sichtbarBis(this.ziel); this.schluss = schlussNach(this.ziel); this._rolle = 0; this._gelandet = false;
    for(const p of this.players){
      p.zeit = null; p.chip.classList.remove('da');
      this._pultText(p, 'ZIEL ?', '#ffd23f');
      // Bots: Zeitgefühl mit Streuung. Vor dem Ausblenden drückt keiner.
      p.botZeit = p.m.human!=null ? null : Math.max(this.weg+0.4, this.ziel + gauss()*(this.ziel*this.gefuehl + 0.08));
    }
    this.hud.strahl.classList.add('hidden'); this.hud.strahl.querySelectorAll('i').forEach(e=>e.remove());
    this.hud.ziel.classList.add('hidden'); this.arena.st.wunsch = 0; this.arena.lampen(0); this._stand?.remove(); this._stand = null;
    this.hud.btn?.classList.remove('zu'); this.hud.btn?.classList.remove('hidden');
    this._hinweis(''); this._setPhase('ziel');
  }
  /** Sekunden seit dem Start, mit der echten Uhr */
  _sek(jetzt=performance.now()){ return (jetzt - this._start)/1000; }
  _los(){
    this._start = performance.now(); this._blind = false; this._takt = 0; this._naechster = 1; this._tempo = 1; this._setPhase('lauf');
    this.ton.start(); this.ton.takt(0, false); this._banner('Los!', null, 700); announce('Los!');
    for(const p of this.players) p.pult.mat.map = this.lauf.tex;
    this._hinweis(istTouch() ? `Stopp bei ${this.ziel} Sekunden!` : this._zwei() ? `Leertaste / Enter: Stopp bei ${this.ziel} Sekunden!` : `Leertaste: Stopp bei ${this.ziel} Sekunden!`);
  }
  _druck(set, stempel){
    if(!this.active || this.phase!=='lauf') return;
    const p = this.players.find(q=>q.m.human===set); if(!p) return;
    // Zeitstempel des Ereignisses ist genauer als „jetzt“; zur Sicherheit nur, wenn er plausibel ist
    const jetzt = performance.now(), t = stempel>0 && stempel<=jetzt && jetzt-stempel<500 ? stempel : jetzt;
    const s = lage.runde ? this._sek() - (jetzt-t)/1000 : this._sek(t); if(s < SPERRE) return;
    if(lage.runde){ lage.runde.befehl('!buzz', [s]); return; }
    this.buzz(p.m.id, s);
  }
  /** Zeit eines Spielers eintragen (Mensch, Bot oder später: aus dem Netz) */
  buzz(id, sekunden){
    const p = this.players.find(q=>q.m.id===id); if(!p || p.zeit!=null || this.phase!=='lauf' || sekunden>this.schluss) return false;
    p.zeit = sekunden; p.schlag = 1; p.pult.druck = 1; p.pult.buzzer.druecken(); p.chip.classList.add('da');
    this._pultText(p, 'STOPP!', p.m.color, 'Zeit bleibt geheim'); this.ton.buzz(hier(p));
    this._funken(p, hier(p) ? 16 : 8);
    if(hier(p) && !this._zwei()){ this._hinweis('Gebuzzert! Gleich siehst du, wie nah du dran warst …', true); this.hud.btn?.classList.add('zu'); }
    else if(this._zwei() && this.players.every(q=>q.m.human==null || q.zeit!=null)) this._hinweis('Beide gebuzzert! Gleich kommt die Auflösung …', true);
    return true;
  }
  _laufStep(){
    const s = this._sek();
    for(const p of this.players) if(p.botZeit!=null && p.zeit==null && s>=p.botZeit) this.buzz(p.m.id, p.botZeit);
    if(!this._blind){
      this._laufText(fmt(Math.min(s, this.weg), 2), '#7fe8ff');
      this.arena.lampen(Math.floor(s/this.ziel*60));
      if(s>=this.weg){
        this._blind = true; this.arena.st.wunsch = 1; this.arena.lampen(0); this.ton.weg();
        this._laufText('??,??', '#c58bff'); this._tafel('?', `Stopp bei ${this.ziel} Sekunden`, '#c58bff'); this._banner('Timer weg!', 'Zähl im Kopf weiter', 1200); announce('Timer weg!');
      }
    }
    // Takt: erst genau eine Sekunde, blind heimlich schneller oder langsamer
    if(s>=this._naechster){
      this._takt++; this.ton.takt(this._takt, this._blind); this._puls = 1;
      if(this._blind && this.ablenkung) this._tempo = clamp(this._tempo + (Math.random()<0.5 ? -1 : 1)*(0.12+Math.random()*0.16), 0.68, 1.38);
      this._naechster += this._tempo; if(this._naechster<s) this._naechster = s + this._tempo;
    }
    if(s>=this.schluss || this.players.every(p=>p.zeit!=null)) this._aufloesen();
  }
  _aufloesen(){
    this._setPhase('zeigen'); this._hinweis(''); this.arena.st.wunsch = 0.45; this.zoom.zeigen(null); this.hud.btn?.classList.add('hidden');
    for(const p of this.players){
      p.diff = p.zeit==null ? null : p.zeit - this.ziel;
      p.strafe = p.diff==null ? this.schluss - this.ziel + 1 : Math.abs(p.diff);      // verpasst: schlechter als jeder, der gedrückt hat
      p.summe += p.strafe;
      if(p.diff!=null){ p.st.best = Math.min(p.st.best ?? 99, p.strafe); p.st.frueh = Math.max(p.st.frueh, -p.diff); p.st.spaet = Math.max(p.st.spaet, p.diff); }
      this._pultText(p, p.diff==null ? 'VERPASST' : '…', p.diff==null ? '#ff6b7a' : p.m.color, p.m.name);
    }
    this.reihe = [...this.players].sort((a,b)=>a.strafe-b.strafe);
    this._dran = this.players.length; this._naechsterZeig = 1.5;
    this._tafel(fmt(this.ziel), 'Zielzeit'); this._banner('Auflösung!', `Zielzeit: ${this.ziel} Sekunden`, 1400);
    this.hud.ziel.classList.add('hidden');
    this._spanne = Math.max(0.5, ...this.players.map(p=>p.diff==null ? 0 : Math.abs(p.diff)));
    this.hud.strahl.querySelector('strong').textContent = `${this.ziel} s`; this.hud.strahl.classList.remove('hidden');
  }
  /** Vom letzten zum ersten Platz aufdecken */
  _zeigenStep(){
    if(this._dran>0 && this.phaseT>=this._naechsterZeig){
      const platz = this._dran--, p = this.reihe[platz-1], n = this.players.length, voll = p.diff!=null && p.strafe<0.05;
      this._naechsterZeig = this.phaseT + (platz===2 ? 1.5 : platz===3 ? 0.95 : 0.65);
      
      if(p.diff!=null){
        this._pultText(p, fmt(p.zeit), platz===1 ? '#ffd23f' : '#ffffff', `${platz}. ${p.m.name}`);
        const i = document.createElement('i'); i.style.setProperty('--c', p.m.color); i.textContent = platz; i.title = p.m.name; i.style.left = 50 + p.diff/this._spanne*44 + '%'; i.style.zIndex = 20-platz; this.hud.strahl.append(i);
      }
      this.ton.zeige(n-platz, n); this._funken(p, platz===1 ? 30 : 6);
      if(platz===1 && p.diff!=null){
        this.arena.st.jubel = 4; this.arena.st.wunsch = 0; p.c.dance(); if(voll) this.ton.voll();
        this._tafel(fmt(p.zeit), p.m.name, p.m.color);
        this._banner(voll ? `🎯 Volltreffer! ${p.m.name}` : `${p.m.name} ist am nächsten dran!`, `${fmt(p.zeit)} s, nur ${fmt(p.strafe)} s daneben`, 2800);
      } else if(platz===1) this._banner('Keiner hat gebuzzert!', null, 2400);
      else if(hier(p)) this._banner(`${p.m.name}: Platz ${platz}`, p.diff==null ? 'Nicht gedrückt' : `${fmt(p.zeit)} s, ${fmt(p.strafe)} s ${p.diff<0 ? 'zu früh' : 'zu spät'}`, 1300);
      if(platz===n && p.m.human==null) this.emotes?.bot(p, 2, 0.8, 0.2); else if(platz===1) this.emotes?.menge(0, p, 0.3);
      if(this._dran===0) this._naechsterZeig = this.phaseT + 3.2;
    } else if(this._dran===0 && this.phaseT>=this._naechsterZeig){
      if(this.runde<this.runden) this._zwischenstand(); else this._showResult();
    }
  }
  _zwischenstand(){
    this._setPhase('stand'); this.hud.banner.classList.add('hidden');
    const zwei = this.players.some(q=>q.m.human===1);
    this._stand = zeigeTafel({ root:this.nx, titel:'Abweichung gesamt', runde:this.runde, runden:this.runden, farbe:'#ff5a6e', weniger:true, format:v=>fmt(v, 2), einheit:'s',
      zeilen:[...this.players].sort((a,b)=>a.summe-b.summe).map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, ich:hier(p) && (zwei ? 'P'+(p.m.human+1) : true), vorher:p.summe-p.strafe, plus:p.strafe, punkte:p.summe })) });
  }
  ranking(){ return [...this.players].sort((a,b)=>a.summe-b.summe).map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, place:i+1, abweichung:+p.summe.toFixed(3) })); }
  _showResult(){
    this._setPhase('ende'); const r = this.ranking(); this.onFinish?.(r);
    this.nx.style.display = 'none'; this.hud.root.style.display = 'none';
    // Podest schwebt vor den Pulten, die Figuren stehen jetzt dort
    this.players.forEach(p=>p.c.hide());
    const awards = pickAwards([
      { title:'⏱️ Innere Uhr', stat:'best', low:true, text:v=>`nur ${fmt(v)} s daneben` },
      { title:'🐇 Zu hastig', stat:'frueh', min:0.3, text:v=>`${fmt(v)} s zu früh gedrückt` },
      { title:'🐌 Schlafmütze', stat:'spaet', min:0.3, text:v=>`${fmt(v)} s zu spät gedrückt` },
    ], this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, ...p.st })));
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this.pod = showPodium({ scene:this.scene, camera:this._cam, center:V(0, 13, -2), title:'Buzzer Shot', ranking:r.map(e=>({ ...e, skin:this.players.find(p=>p.m.id===e.id)?.m.skin })), awards, again:this.onAgain ? 'Nochmal' : '', exit:'Zurück' });
    this.pod.done.then(x=>{ if(x==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  update(dt, camera){
    if(!this.active) return;
    this._cam = camera; this.musik.update(); dt = spielZeit(dt); this.t += dt; this.phaseT += dt; this.arena.update(this.t, dt);
    if(this.phase==='ziel'){
      // Zielzeit auslosen: Zahlen rattern durch und bleiben stehen
      if(!this._gelandet){
        this._rolle -= dt; if(this._rolle<=0){ this._rolle = 0.05 + this.phaseT*0.06; this._tafel(String(ZIEL_MIN + ((Math.random()*(ZIEL_MAX-ZIEL_MIN+1))|0)), 'Zielzeit wird gelost …', '#7fe8ff'); this.ton.rolle(); this.arena.lampen((Math.random()*60)|0, '#59d8ff'); }
        if(this.phaseT>1.7){
          this._gelandet = true; this._tafel(String(this.ziel), 'Sekunden'); this.arena.lampen(60); this.ton.ziel(); this._banner(`${this.ziel} Sekunden`, 'Das ist deine Zielzeit', 1700);
          const z = this.hud.ziel; z.textContent = `🎯 Ziel: ${this.ziel} Sekunden`; if(this.runden>1){ const k = document.createElement('small'); k.textContent = `Runde ${this.runde}/${this.runden}`; z.append(k); } z.classList.remove('hidden');
          this._laufText('0,00', '#7fe8ff'); for(const p of this.players) p.pult.mat.map = this.lauf.tex;
        }
      } else if(this.phaseT>4) this._los();
    }
    else if(this.phase==='lauf') this._laufStep();
    else if(this.phase==='zeigen') this._zeigenStep();
    else if(this.phase==='stand' && this.phaseT>TAFEL_ZEIT) this._neueRunde();
    this._figuren(dt); this.emotes?.update(dt);
    if(this.pod) this.pod.update(dt);
    if(!this.pod || !isPodiumActive()) this._kamera(dt, camera);
    this._schilder(camera);
  }

  // ---------- Darstellung ----------
  _figuren(dt){
    this._puls = Math.max(0, (this._puls||0) - dt*4);
    for(const p of this.players){
      p.c.update(this.t, dt);
      p.schlag = Math.max(0, p.schlag - dt*2.2); const s = p.schlag, P = p.pult;
      // Arm über dem Buzzer, beim Drücken haut er drauf
      const arm = p.c.root.getObjectByName('ArmR');
      if(arm && this.phase==='lauf'){ const bereit = p.zeit==null ? -1.75 + Math.sin(this.t*3 + p.pos.x)*0.06 : -1.05; arm.rotation.set(bereit, 0, 0); }
      p.body.position.y = s>0.55 ? Math.sin((1-s)/0.45*Math.PI)*0.22 : 0;
      p.body.rotation.x = this.phase==='lauf' ? (p.zeit==null ? 0.06 : 0.02) + Math.sin(s*Math.PI)*0.16 : 0;
      P.druck = Math.max(0, P.druck - dt*1.6); const unten = this.phase==='lauf' && p.zeit!=null;
      const modus = this.phase==='lauf' ? (unten ? 'fertig' : this._blind ? 'blind' : 'zeit') : (this.phase==='zeigen' || this.phase==='stand') && this._dran===0 && this.reihe?.[0]===p && p.diff!=null ? 'sieg' : 'ruhe';
      P.buzzer.update(this.t, dt, { modus, anteil:this.phase==='lauf' ? this._sek()/this.ziel : 0, puls:this.phase==='lauf' ? this._puls : 0, unten:unten || modus==='sieg', envMap:this.scene.environment });
      P.licht.intensity = P.druck*2.5 + (unten ? 0.8 : 0);
      P.holo.position.y = (p===this._me() && this._third() && this.phase!=='zeigen' && this.phase!=='stand' ? 2.0 + this.zoom.schulter*0.75 : 2.75) + Math.sin(this.t*1.4 + p.pos.x)*0.03; P.holo.scale.setScalar(1 + P.druck*0.12); P.kreisMat.opacity = 0.45 + this._puls*0.4;
    }
    for(let i=this.fx.length-1;i>=0;i--){ const f = this.fx[i]; f.t += dt; f.v.y -= 9*dt; f.obj.position.addScaledVector(f.v, dt); f.mat.opacity = Math.max(0, 1-f.t/f.life); if(f.t>f.life){ f.obj.parent?.remove(f.obj); f.mat.dispose(); this.fx.splice(i,1); } }
  }
  _funken(p, n){
    this._fGeo ||= new THREE.SphereGeometry(0.06, 6, 4); const x = p.pos.x + Math.sin(p.face)*0.95, z = p.pos.z + Math.cos(p.face)*0.95;
    for(let i=0;i<n;i++){ const mat = glow(p.m.color, 2.4, { transparent:true }), m = new THREE.Mesh(this._fGeo, mat); m.position.set(x, 1.05, z); this.scene.add(m); this.fx.push({ obj:m, mat, t:0, life:0.5+Math.random()*0.5, v:V((Math.random()-0.5)*4, 2+Math.random()*3.5, (Math.random()-0.5)*4) }); }
  }
  _schilder(cam){
    if(!this.hud) return;
    for(const p of this.players){
      this._w.set(p.pos.x, 2.05, p.pos.z).project(cam); const s = p.tag.style; s.left = (this._w.x+1)/2*innerWidth+'px'; s.top = (1-this._w.y)/2*innerHeight+'px';
      // bei der Auflösung stehen die Namen auf den Schirmen
      s.opacity = this._w.z>1 || (this.phase==='intro' && this.phaseT<1.2) || this.phase==='zeigen' || this.phase==='stand' || (p===this._me() && this._third()) ? 0 : 1;
    }
  }
  _kamera(dt, cam){
    const zeigen = this.phase==='zeigen' || this.phase==='stand', me = this._me();
    let fov = 62;
    if(zeigen || !me || this._zwei()){
      this.zoom.zeigen(null);
      const n = this.players.length, breit = Math.sin((n-1)/2*ABSTAND)*R + 1.6, pos = this._p, look = this._l;
      const hoch = (cam.aspect||1.6)<1; this.arena.uhr.visible = !(zeigen && hoch);          // Hochformat: Kamera steht hinter der Tafel
      if(zeigen){ pos.set(Math.sin(this.t*0.3)*0.7, hoch ? 8 : 3.6, hoch ? 17 : 5.2); look.set(0, hoch ? 1.5 : 2.4, -8); }       // von vorn: alle Gesichter und Zeiten
      else { pos.set(0, 5.6, -R-8); look.set(0, 2.2, 0); }                                   // zwei Menschen am Gerät: alle von hinten
      const d = zeigen ? (hoch ? 22 : 10) : 9; fov = clamp(THREE.MathUtils.radToDeg(Math.atan(breit/d/(cam.aspect||1.6)))*2, zeigen ? 40 : 54, 80);
      if(zeigen && this.phaseT<dt*1.5){ this.camPos.copy(pos); this._blick = look.clone(); }
      const k = 1-Math.exp(-dt*3); this.camPos.lerp(pos, k); (this._blick ||= look.clone()).lerp(look, k);
      cam.position.copy(this.camPos); cam.lookAt(this._blick);
    } else {
      this.arena.uhr.visible = true;
      if(!document.pointerLockElement && this._mx!=null){ const e = this._mx<0.06 ? -(0.06-this._mx)/0.06 : this._mx>0.94 ? (this._mx-0.94)/0.06 : 0; this.camYaw -= e*dt*2.4; }
      this.zoom.update(dt); this.zoom.zeigen(me.body);
      const f = { x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) };
      hinterKopf(this.zoom, { kopf:this._kopf.set(me.pos.x, 1.65, me.pos.z), f, pitch:this.camPitch, seite:0.85*Math.min(1, (cam.aspect||1.6)*0.8), augen:0.05, schauY:0.35, pos:this._p, look:this._l });
      if(this._p.y<0.35) this._p.y = 0.35;
      const intro = this.phase==='intro' ? Math.max(0, 1-this.phaseT/2.4) : 0;
      cam.position.copy(this._p); cam.position.y += intro*8; cam.position.z -= intro*8; cam.lookAt(this._l); this.camPos.copy(cam.position); this._blick = null;
    }
    if(Math.abs(cam.fov-fov)>0.01){ cam.fov = fov; cam.updateProjectionMatrix(); }
  }
}
