// Minispiel „Heiße Kartoffel“ (alle gegen alle, 2–8 Spieler).
// Eine kleine Arena unter einer Glaskuppel, hoch über der Stadt. Eine Kartoffel-Bombe tickt runter.
// Wer sie hat, gibt sie weiter, indem er gegen einen anderen Spieler läuft. Explodiert sie, ist der Träger raus
// und jemand Neues bekommt eine frische Kartoffel. Der letzte Übrige gewinnt.
//
// Benutzung (siehe minispiel.html / js/minispiel.js):
//   const mg = new HotPotato({ getVolume:()=>0.6 });
//   renderPass.scene = mg.scene;
//   mg.start({ players, difficulty:'normal', onFinish:ranking=>… });
//   jedes Frame: mg.update(dt, camera);
//   players: [{ id, name, color, skin, bot, human:0|1 }]   human = welcher lokale Steuer-Satz (0: WASD, 1: Pfeile)
//   ranking: [{ id, name, place }] – Platz 1 zuerst
//
// Die Simulation (_step) arbeitet nur mit Eingaben pro Spieler. Für den Online-Modus kann sie später
// allein beim Host laufen und den Zustand an alle schicken.
import * as THREE from 'three';
import { buildCity } from '../city.js';
import { createCharacter } from '../characters.js';
import { showIntro, showPodium, isPodiumActive, announce, announceOne, getFx, sounds, pickAwards } from './common.js';
import { neu, leise, spielZeit, zeitlupe, zeitlupeAus, nxRoot, geisterLeiste, geisterLook, geistTasten, geistFlugText, geistAktionText, createEmotes, istTouch } from './neu.js';
import { lage, hier, hier0, anzeige } from './netzlage.js';
import { ActionMusik } from './actionmusik.js';
import { createZoom, hinterKopf } from './kamera.js';

export const INFO = {
  id:'kartoffel', name:'Hot Potato', kategorie:'Alle gegen alle', spieler:[2,8],
  regeln:'Lauf gegen jemanden oder wirf die Kartoffel (einmal pro Besitz). Daneben geworfen? Dann musst du sie selbst wieder holen. Wer sie beim Knall hat, ist raus.',
};

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const R_ARENA = 17;          // Radius der Spielfläche
const R_PLAYER = 0.55;
const STRIDE = 2.0;            // Meter pro Schrittzyklus (2 Schritte)
const CHAR_SCALE = 1.35;      // Figuren in der Arena etwas größer, damit man sie von oben gut erkennt
const WALL_H = 2.4;
const SPEED = 6.2;           // m/s
// Kartoffelträger ist etwas schneller, damit er aufholen kann – je weniger Spieler übrig sind, desto mehr
const holderBonus = alive => 1.06 + Math.max(0, 8-alive)*0.025;
const DASH_SPEED = 15, DASH_TIME = 0.2, DASH_CD = 2.6;
const BOOST = 1.75, BOOST_TIME = 1.6;
// Werfen: einmal pro Kartoffel-Besitz
const THROW_SPEED = 16, THROW_VY = 3.2, BALL_G = 15, BALL_R = 0.35, CATCH_DIST = 1.35, KICK = 9;
// Zielhilfe: Wurf zieht leicht zu einem Gegner im Kegel vor sich
const MAGNET_ANGLE = 0.6, MAGNET_RANGE = 14, MAGNET_TURN = 3.2;
const PASS_DIST = 1.3, NO_TAGBACK = 0.9, STUN = 0.25;   // kurze Betäubung nach Übergabe (entfällt in den letzten 2,5 s)
const PAUSE = 1.6;                                        // Pause zwischen Explosion und neuer Kartoffel
const PERFECT_WINDOW = 0.45;                              // so lange muss man nach einem knappen Dash verschont bleiben
// Zufällige Sonderrunden (Chance pro Spiel)
export const VARIANTS = {
  eis:     { name:'Eiszeit',      text:'Rutschiger Boden – bremsen dauert!' },
  overload:{ name:'Überladung',   text:'Die Kartoffeln zünden viel schneller.' },
  float:   { name:'Schwerelos',   text:'Würfe fliegen weiter und länger.' },
  chaos:   { name:'Chaos',        text:'Die Säulen wandern durch die Arena.' },
  dunkel:  { name:'Stromausfall', text:'Licht aus! Man sieht nur noch Umrisse.', neu:'K3' },
};
const VARIANT_CHANCE = 0.3;
/** Sonderrunden, die gerade eingeschaltet sind */
export const varianten = ()=>Object.entries(VARIANTS).filter(([,v])=>!v.neu || neu(v.neu));
// Geister-Rache (K1): Ausgeschiedene schweben über der Arena und legen Eispfützen
const GEIST_SPEED = 8.5, GEIST_H = 3.0, GEIST_HMIN = 1.2, GEIST_HMAX = 9, EIS_CD = 6.5, EIS_R = 1.9, EIS_T = 5.5, EIS_REIF = 0.6;   // EIS_REIF: so lange friert die Pfütze an, bevor sie wirkt
const LETZTE_SEKUNDE = 1.1;   // K4

const BOT_LEVEL = {
  easy:   { think:0.45, speed:0.84, dash:0.15, aim:0.5, throw:0.08 },
  normal: { think:0.25, speed:0.93, dash:0.45, aim:0.25, throw:0.18 },
  hard:   { think:0.14, speed:0.99, dash:0.8,  aim:0.1, throw:0.25 },
  pro:    { think:0.07, speed:1.02, dash:1.0,  aim:0.0, throw:0.3 },
};

// ---------- Arena-Aufbau (Daten) ----------
// Wände als achsenparallele Rechtecke {x,z,hx,hz}, Säulen als Kreise {x,z,r}
function arenaLayout(){
  const walls = [], posts = [];
  const T = 0.35; // halbe Wanddicke
  // vier L-Wände um die Mitte (Ecken zum Drumherumlaufen)
  for(const sx of [-1,1]) for(const sz of [-1,1]){
    walls.push({ x:sx*4.25, z:sz*6, hx:1.75+T, hz:T });   // Arm entlang x (2.5 … 6)
    walls.push({ x:sx*6, z:sz*4.25, hx:T, hz:1.75+T });   // Arm entlang z
  }
  // vier kurze Wände außen auf den Achsen
  walls.push({ x:0, z:12.5, hx:2.5, hz:T }, { x:0, z:-12.5, hx:2.5, hz:T });
  walls.push({ x:12.5, z:0, hx:T, hz:2.5 }, { x:-12.5, z:0, hx:T, hz:2.5 });
  // Säule in der Mitte und vier Säulen im Windrad-Muster
  posts.push({ x:0, z:0, r:1.8 });
  for(let k=0;k<4;k++){ const a = THREE.MathUtils.degToRad(67.5+90*k); posts.push({ x:Math.cos(a)*12, z:Math.sin(a)*12, r:0.8 }); }
  // Speedpads zwischen Mitte und Außenwänden
  const speed = [ {x:8.5,z:0}, {x:-8.5,z:0}, {x:0,z:8.5}, {x:0,z:-8.5} ];
  // Startplätze (Teleporter) für bis zu 8 Spieler
  const spawns = [];
  for(let k=0;k<8;k++){ const a = k/8*Math.PI*2 + Math.PI/2; spawns.push({ x:Math.cos(a)*15, z:Math.sin(a)*15 }); }
  return { walls, posts, speed, spawns };
}

// ---------- Wegfindung für Bots: Raster + Breitensuche ----------
class NavGrid {
  constructor(L){
    this.cell = 0.5; this.n = Math.ceil(R_ARENA*2/this.cell)+2; this.off = R_ARENA + this.cell;
    const n = this.n; this.free = new Uint8Array(n*n); this.dist = new Int16Array(n*n); this.queue = new Int32Array(n*n);
    const m = R_PLAYER + 0.1;
    for(let j=0;j<n;j++) for(let i=0;i<n;i++){
      const x = i*this.cell - this.off, z = j*this.cell - this.off;
      let ok = Math.hypot(x,z) < R_ARENA - R_PLAYER - 0.1;
      for(const w of L.walls) if(ok && Math.abs(x-w.x) < w.hx+m && Math.abs(z-w.z) < w.hz+m) ok = false;
      for(const p of L.posts) if(ok && Math.hypot(x-p.x, z-p.z) < p.r+m) ok = false;
      this.free[j*n+i] = ok ? 1 : 0;
    }
  }
  idx(x,z){ const n=this.n; let i=Math.round((x+this.off)/this.cell), j=Math.round((z+this.off)/this.cell); i=Math.max(0,Math.min(n-1,i)); j=Math.max(0,Math.min(n-1,j)); return this._nearestFree(j*n+i); }
  _nearestFree(k){
    if(this.free[k]) return k;
    const n=this.n, i0=k%n, j0=(k/n)|0;
    for(let r=1;r<6;r++) for(let dj=-r;dj<=r;dj++) for(let di=-r;di<=r;di++){
      const i=i0+di, j=j0+dj; if(i<0||j<0||i>=n||j>=n) continue; if(this.free[j*n+i]) return j*n+i;
    }
    return k;
  }
  pos(k, out){ const n=this.n; return out.set((k%n)*this.cell - this.off, 0, ((k/n)|0)*this.cell - this.off); }
  /** Abstandsfeld (in Zellen) von einem Startpunkt aus. */
  field(x,z, out){
    const n=this.n, d=out||new Int16Array(n*n), q=this.queue; d.fill(32767);
    const s=this.idx(x,z); d[s]=0; let h=0,t=0; q[t++]=s;
    while(h<t){
      const k=q[h++], i=k%n, j=(k/n)|0, dk=d[k]+1;
      for(let dj=-1;dj<=1;dj++) for(let di=-1;di<=1;di++){
        if(!di&&!dj) continue;
        const ii=i+di, jj=j+dj; if(ii<0||jj<0||ii>=n||jj>=n) continue;
        const kk=jj*n+ii; if(!this.free[kk] || d[kk]<=dk) continue;
        if(di&&dj && (!this.free[j*n+ii] || !this.free[jj*n+i])) continue; // keine Ecken schneiden
        d[kk]=dk; q[t++]=kk;
      }
    }
    return d;
  }
  /** Ein paar Schritte bergab im Feld gehen → Zielpunkt zum Hinsteuern. */
  downhill(d, x,z, steps, out){
    const n=this.n; let k=this.idx(x,z);
    for(let s=0;s<steps;s++){
      const i=k%n, j=(k/n)|0; let best=k;
      for(let dj=-1;dj<=1;dj++) for(let di=-1;di<=1;di++){
        const ii=i+di, jj=j+dj; if(ii<0||jj<0||ii>=n||jj>=n) continue;
        const kk=jj*n+ii; if(this.free[kk] && d[kk]<d[best]) best=kk;
      }
      if(best===k) break; k=best;
    }
    return this.pos(k,out);
  }
}

// ---------- Geräusche (Web Audio, keine Dateien) ----------
class Sfx {
  constructor(getVolume){ this.getVolume = getVolume || (()=>0.6); this.ctx = null; }
  _c(){
    if(!this.ctx){ try{ this.ctx = new (window.AudioContext||window.webkitAudioContext)(); this.out = this.ctx.createGain(); this.out.connect(this.ctx.destination); }catch(e){ return null; } }
    if(this.ctx.state==='suspended') this.ctx.resume();
    this.out.gain.value = this.getVolume()*leise(0.35);
    return this.ctx;
  }
  tone(freq, dur, { type='square', vol=0.12, slide=0 }={}){
    const c=this._c(); if(!c) return; const t=c.currentTime;
    const o=c.createOscillator(), g=c.createGain(); o.type=type; o.frequency.setValueAtTime(freq,t);
    if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30,freq*slide), t+dur);
    g.gain.setValueAtTime(vol,t); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t+dur+0.02);
  }
  noise(dur, { vol=0.5, freq=900, q=0.7 }={}){
    const c=this._c(); if(!c) return; const t=c.currentTime;
    const len=Math.floor(c.sampleRate*dur), b=c.createBuffer(1,len,c.sampleRate), ch=b.getChannelData(0);
    for(let i=0;i<len;i++) ch[i]=(Math.random()*2-1)*Math.pow(1-i/len,2);
    const s=c.createBufferSource(); s.buffer=b; const f=c.createBiquadFilter(); f.type='lowpass'; f.frequency.setValueAtTime(freq,t); f.frequency.exponentialRampToValueAtTime(80,t+dur); f.Q.value=q;
    const g=c.createGain(); g.gain.value=vol; s.connect(f); f.connect(g); g.connect(this.out); s.start(t);
  }
  beep(urgency){ this.tone(700+urgency*900, 0.07, { type:'square', vol:0.07 }); }
  pass(){ this.tone(520,0.12,{type:'triangle',vol:0.18,slide:2}); }
  boom(){ this.noise(1.4,{vol:0.9,freq:1400}); this.tone(90,0.8,{type:'sine',vol:0.5,slide:0.4}); }
  dash(){ this.noise(0.18,{vol:0.2,freq:3000}); }
  boost(){ this.tone(400,0.25,{type:'sawtooth',vol:0.06,slide:2.5}); }
  toss(){ this.noise(0.25,{vol:0.25,freq:2200}); this.tone(300,0.25,{type:'triangle',vol:0.12,slide:2}); }
  thud(){ this.tone(140,0.15,{type:'sine',vol:0.25,slide:0.6}); }
  count(go){ this.tone(go?880:440, go?0.4:0.18, { type:'triangle', vol:0.2 }); }
  kick(){ this.tone(130,0.16,{type:'sine',vol:0.22,slide:0.35}); }
  hat(){ this.noise(0.04,{vol:0.06,freq:9000,q:0.3}); }
  clap(){ this.noise(0.12,{vol:0.12,freq:2600,q:1}); }
  bass(f){ this.tone(f,0.18,{type:'sawtooth',vol:0.035}); }
  finale(){ [392,523,659,880].forEach((f,i)=>setTimeout(()=>this.tone(f,0.3,{type:'sawtooth',vol:0.09}), i*110)); setTimeout(()=>this.noise(0.6,{vol:0.3,freq:3000}), 450); }
  win(){ [523,659,784,1046].forEach((f,i)=>setTimeout(()=>this.tone(f,0.25,{type:'triangle',vol:0.18}), i*120)); }
}

// ---------- Hilfen für Geometrie ----------
function roundedBox(w, h, d, r){
  // Rechteck mit runden Ecken, nach oben gezogen und an den Kanten abgerundet (weiche Formen)
  const bev = Math.min(0.12, r*0.6, h/3), bs = bev*0.8;   // die Rundung kommt außen dazu → Grundform kleiner
  w -= bs*2; d -= bs*2;
  r = Math.min(Math.max(0.01, r-bs), w/2-0.01, d/2-0.01);
  const x0=-w/2, x1=w/2, y0=-d/2, y1=d/2, s = new THREE.Shape();
  s.moveTo(x0+r, y0); s.lineTo(x1-r, y0); s.quadraticCurveTo(x1, y0, x1, y0+r);
  s.lineTo(x1, y1-r); s.quadraticCurveTo(x1, y1, x1-r, y1);
  s.lineTo(x0+r, y1); s.quadraticCurveTo(x0, y1, x0, y1-r);
  s.lineTo(x0, y0+r); s.quadraticCurveTo(x0, y0, x0+r, y0);
  const g = new THREE.ExtrudeGeometry(s, { depth:Math.max(0.001, h-bev*2), bevelEnabled:true, bevelThickness:bev, bevelSize:bs, bevelSegments:4, curveSegments:8 });
  g.rotateX(-Math.PI/2); g.translate(0, bev, 0);   // Extrusion zeigt nach oben, Unterkante auf y=0
  g.computeVertexNormals();
  return g;
}
function canvasTex(w,h,draw){ const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h); const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; return t; }
const glowMat = (r,g,b,o={})=>new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b), ...o });

// ---------- Szene bauen ----------
function buildArena(L){
  const scene = new THREE.Scene();
  const fogBase = new THREE.Color('#c8653c').lerp(new THREE.Color('#3a1a2c'),0.45);
  scene.fog = new THREE.FogExp2(fogBase.clone(), 0.0016);
  const city = buildCity(scene, { minDist:150 });
  // Arena schwebt hoch über der Stadt: Stadt etwas absenken (Himmel bleibt)
  city.group.position.y -= 70;
  const world = new THREE.Group(); scene.add(world);
  const anim = [];

  // Schwebende Plattform
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(R_ARENA+1.4, R_ARENA-3, 3, 96), new THREE.MeshStandardMaterial({ color:'#cfd6f2', metalness:0.55, roughness:0.35 }));
  plat.position.y = -1.52; plat.receiveShadow = true; world.add(plat);
  const under = new THREE.Mesh(new THREE.ConeGeometry(R_ARENA-3, 9, 64), new THREE.MeshStandardMaterial({ color:'#8e97c8', metalness:0.5, roughness:0.4 }));
  under.rotation.x = Math.PI; under.position.y = -7.5; world.add(under);
  const thruster = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 16), glowMat(1.2,2.6,3.4)); thruster.position.y = -12; world.add(thruster);
  anim.push(t=>{ thruster.scale.setScalar(1+Math.sin(t*6)*0.12); });

  // Boden mit leuchtendem Sechseckmuster
  const floorMat = new THREE.ShaderMaterial({
    uniforms:{ uTime:{value:0}, uIce:{value:0}, uRed:{value:0}, uR:{value:R_ARENA}, uDark:{value:0}, uL1:{value:new THREE.Vector2()}, uL2:{value:new THREE.Vector2()} },
    vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; uniform float uTime; uniform float uIce; uniform float uRed; uniform float uR; uniform float uDark; uniform vec2 uL1; uniform vec2 uL2;
      float hexd(vec2 p){ p=abs(p); return max(dot(p,normalize(vec2(1.,1.732))),p.x); }
      void main(){
        vec2 p = vW.xz*0.55; vec2 r=vec2(1.,1.732), h=r*.5;
        vec2 a=mod(p,r)-h, b=mod(p-h,r)-h; vec2 g = dot(a,a)<dot(b,b)?a:b;
        float edge = smoothstep(.45,.5,hexd(g));
        float d = length(vW.xz);
        float wave = smoothstep(.9,1.,sin(d*0.6-uTime*1.6))*0.6;
        // Reaktor-Boden: dunkler Stahl, orange Leuchtfugen; Eiszeit färbt bläulich, Finale rot
        vec3 base = mix(vec3(.12,.10,.12), vec3(.22,.15,.15), smoothstep(17.,0.,d));
        base = mix(base, vec3(.55,.7,.85), uIce*0.75);
        vec3 glow = mix(vec3(1.3,.5,.12), vec3(.5,1.1,1.5), uIce);
        glow = mix(glow, vec3(1.8,.18,.08), uRed);
        vec3 col = base + glow*edge*(0.35+wave);
        col += mix(vec3(1.4,.35,.1), vec3(.5,1.2,1.6), uIce)*smoothstep(16.2,17.,d)*1.2;
        // Finale: alles außerhalb des Rings glüht rot und ist gesperrt
        float outside = smoothstep(uR-0.15, uR+0.15, d);
        col = mix(col, vec3(.6,.05,.03) + vec3(1.6,.2,.05)*edge, outside*0.9);
        // Stromausfall: Boden fast schwarz, nur ein Hauch der Leuchtfugen bleibt
        col *= mix(1., .012, uDark);
        gl_FragColor = vec4(col,1.);
      }`
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(R_ARENA, 96), floorMat);
  floor.rotation.x = -Math.PI/2; floor.position.y = 0.0; world.add(floor);
  // Schatten-Empfänger obendrauf (der Shader bekommt selbst keinen Schatten)
  const shadowCatcher = new THREE.Mesh(new THREE.CircleGeometry(R_ARENA, 96), new THREE.ShadowMaterial({ opacity:0.32 }));
  shadowCatcher.rotation.x = -Math.PI/2; shadowCatcher.position.y = 0.01; shadowCatcher.receiveShadow = true; world.add(shadowCatcher);
  anim.push(t=>{ floorMat.uniforms.uTime.value = t; });

  // Rand-Ring
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R_ARENA+0.3, 0.45, 16, 128), new THREE.MeshStandardMaterial({ color:'#e9eeff', metalness:0.7, roughness:0.25 }));
  rim.rotation.x = Math.PI/2; rim.position.y = 0.2; world.add(rim);
  const rimGlow = new THREE.Mesh(new THREE.TorusGeometry(R_ARENA+0.3, 0.12, 8, 128), glowMat(3,1.0,0.2)); rimGlow.rotation.x = Math.PI/2; rimGlow.position.y = 0.62; world.add(rimGlow);

  // Glaskuppel (kleine Ausgabe der großen Kuppel vom Spielbrett)
  const DR = R_ARENA+0.6, T0 = 0.16;
  const domeMat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, uniforms:{ uTime:{value:0} },
    vertexShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime;
      void main(){
        vec3 v = normalize(vW-cameraPosition);
        float fr = clamp(1.-abs(dot(v,normalize(vN))),0.,1.); fr = fr*fr*fr;
        float lu = abs(fract(vUv.x*32.)-.5), lv = abs(fract(vUv.y*6.)-.5);
        float line = max(smoothstep(.45,.5,lu), smoothstep(.44,.5,lv));
        float sweep = smoothstep(.97,1.,sin(vUv.y*6.-uTime*0.8+vUv.x*12.566))*0.5;
        vec3 col = vec3(1.,.55,.3)*(0.1+fr*0.8) + vec3(1.2,.7,.4)*line*(0.7+sweep);
        float a = clamp(0.02 + fr*0.28 + line*0.16, 0., 1.);
        gl_FragColor = vec4(col, a);
      }`
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(DR, 96, 32, 0, Math.PI*2, T0, Math.PI/2-T0), domeMat);
  dome.scale.y = 0.62; dome.renderOrder = 5; world.add(dome);
  anim.push(t=>{ domeMat.uniforms.uTime.value = t; });
  const topR = Math.sin(T0)*DR, topY = Math.cos(T0)*DR*0.62;
  const topRing = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.18, 12, 48), new THREE.MeshStandardMaterial({ color:'#e9eeff', metalness:0.7, roughness:0.3 })); topRing.rotation.x = Math.PI/2; topRing.position.y = topY; topRing.visible = false; world.add(topRing);

  // Wände: weiche, abgerundete Blöcke mit Leuchtkante oben
  const wallMat = new THREE.MeshPhysicalMaterial({ color:'#d8d2d4', roughness:0.32, metalness:0.45, clearcoat:0.8, clearcoatRoughness:0.25 });
  const trimMats = [glowMat(3,1.0,0.2), glowMat(3,0.4,0.15), glowMat(3,2.0,0.4), glowMat(3,0.7,0.1)];
  L.walls.forEach((w,i)=>{
    const m = new THREE.Mesh(roundedBox(w.hx*2, WALL_H, w.hz*2, 0.34), wallMat);
    m.position.set(w.x, 0, w.z); m.castShadow = true; m.receiveShadow = true; world.add(m);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.12,w.hx*2-0.5), 0.08, Math.max(0.12,w.hz*2-0.5)), trimMats[i%4]);
    trim.position.set(w.x, WALL_H+0.02, w.z); world.add(trim);
  });
  const postMeshes = [];
  L.posts.forEach((p,i)=>{
    const h = i===0 ? WALL_H+0.6 : WALL_H;
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(p.r, h-p.r*2+0.4, 8, 32), wallMat);
    m.position.set(p.x, h/2-0.1, p.z); m.castShadow = true; world.add(m);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(p.r+0.03, 0.07, 8, 48), trimMats[(i+1)%4]); ring.rotation.x = Math.PI/2; ring.position.set(p.x, h*0.55, p.z); world.add(ring);
    postMeshes.push({ m, ring, h });
    if(i===0){
      // leuchtender Kern in der Mitte mit schwebender Kartoffel-Hologramm-Anzeige
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.7, 0), glowMat(3,1.2,0.4)); core.position.set(0, h+1.2, 0); core.userData.kern = true; world.add(core);
      // Reaktorringe um den Kern
      const rings = [0,1,2].map(k=>{ const r = new THREE.Mesh(new THREE.TorusGeometry(1.1+k*0.25, 0.04, 6, 48), glowMat(3,0.8-k*0.2,0.15)); r.position.copy(core.position); r.userData.kern = true; world.add(r); return r; });
      anim.push(t=>{ core.rotation.y = t*1.4; core.position.y = h+1.2+Math.sin(t*2)*0.15; rings.forEach((r,k)=>{ r.position.y = core.position.y; r.rotation.x = t*(0.7+k*0.4); r.rotation.y = t*(0.5-k*0.3); }); });
    }
  });

  // Speedpads: leuchtende Pfeile im Boden
  const arrowTex = canvasTex(128,256,(g,w,h)=>{
    g.fillStyle='rgba(0,0,0,0)'; g.fillRect(0,0,w,h);
    g.strokeStyle='#fff'; g.lineWidth=18; g.lineCap='round'; g.lineJoin='round';
    for(let k=0;k<3;k++){ const y=40+k*70; g.beginPath(); g.moveTo(20,y+40); g.lineTo(64,y); g.lineTo(108,y+40); g.stroke(); }
  });
  arrowTex.wrapT = THREE.RepeatWrapping;
  L.speed.forEach(s=>{
    const base = new THREE.Mesh(roundedBox(2.2, 0.08, 3.2, 0.5), new THREE.MeshStandardMaterial({ color:'#2c2426', metalness:0.5, roughness:0.4 }));
    base.position.set(s.x, 0.0, s.z); world.add(base);
    const mat = new THREE.MeshBasicMaterial({ map:arrowTex.clone(), transparent:true, color:new THREE.Color(0.6,2.6,1.4), depthWrite:false });
    mat.map.wrapT = THREE.RepeatWrapping; mat.map.needsUpdate = true;
    const arrows = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 2.8), mat);
    arrows.rotation.x = -Math.PI/2; arrows.position.set(s.x, 0.1, s.z);
    // Pfeile zeigen von der Mitte weg nach außen
    arrows.rotation.z = Math.atan2(s.x, -s.z) + Math.PI;
    world.add(arrows);
    anim.push(t=>{ mat.map.offset.y = -t*1.2; });
  });


  // Teleporter-Startplätze
  const spawnMat = glowMat(3,1.2,0.3,{ transparent:true, opacity:0.55, depthWrite:false });
  L.spawns.forEach(s=>{ const r = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.8, 32), spawnMat); r.rotation.x=-Math.PI/2; r.position.set(s.x,0.03,s.z); world.add(r); });

  // Licht
  const hemi = new THREE.HemisphereLight('#ffe6d0', '#7a4a3a', 1.2); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0dc', 2.6);
  sun.position.set(-18, 34, 14); sun.castShadow = true; sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-20, right:20, top:20, bottom:-20, near:5, far:80 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const rimL = new THREE.DirectionalLight('#9fb8ff', 0.7); rimL.position.set(20,15,-25); scene.add(rimL);

  // Finale: roter Lichtzaun am verkleinerten Rand
  const fenceMat = new THREE.MeshBasicMaterial({ color:new THREE.Color(3,0.35,0.15), transparent:true, opacity:0, side:THREE.DoubleSide, depthWrite:false, blending:THREE.AdditiveBlending });
  const fence = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 2.2, 96, 1, true), fenceMat); fence.position.y = 1.1; fence.visible = false; world.add(fence);

  function update(t, dt){ city.update(t, dt); anim.forEach(f=>f(t,dt)); }
  /** Stimmung: ice 0…1 (Eiszeit), red 0…1 (Finale), r = aktueller Arenaradius */
  function mood({ ice=0, red=0, r=R_ARENA }){
    floorMat.uniforms.uIce.value = ice; floorMat.uniforms.uRed.value = red; floorMat.uniforms.uR.value = r;
    hemi.color.set('#ffe6d0').lerp(new THREE.Color('#ff6a50'), red*0.7).lerp(new THREE.Color('#d8ecff'), ice*0.6);
    sun.color.set('#fff0dc').lerp(new THREE.Color('#ff7050'), red*0.6);
    scene.fog.color.copy(fogBase).lerp(new THREE.Color('#5a0c10'), red*0.8).lerp(new THREE.Color('#7fa8c8'), ice*0.5);
    rimGlow.material.color.setRGB(3, 1.0-red*0.8, 0.2);
    fence.visible = red>0.01 && r < R_ARENA-0.2; fence.scale.set(r, 1, r); fenceMat.opacity = 0.35*red;
  }
  // Stromausfall (K3): dunkle Haube über der Stadt, Lampen aus, zwei kleine Lichter (Kartoffel, eigene Figur)
  const haube = new THREE.Mesh(new THREE.SphereGeometry(120, 32, 16), new THREE.MeshBasicMaterial({ color:'#04040c', side:THREE.BackSide, transparent:true, opacity:0, depthWrite:false, fog:false }));
  haube.visible = false; haube.renderOrder = -5; scene.add(haube);
  let dunkelK = 0; const an0 = { hemi:hemi.intensity, sun:sun.intensity, rim:rimL.intensity };
  // Was im Dunkeln verschwindet: alle leuchtenden Teile der Arena außer dem Reaktorkern in der Mitte
  let aus = null;
  const kern = new Set();
  world.traverse(o=>{ if(o.userData.kern) kern.add(o); });
  function dunkel(ziel, dt, p1, p2){
    dunkelK = dt==null ? ziel : dunkelK + (ziel - dunkelK)*Math.min(1, dt*3);
    const d = dunkelK<0.002 ? 0 : dunkelK, flack = d>0.02 && d<0.9 ? (Math.random()<0.3 ? 0.4 : 0) : 0, h = Math.max(0, d - flack);
    floorMat.uniforms.uDark.value = h; haube.visible = d>0; haube.material.opacity = Math.min(1, h*1.1);
    // Fast kein Licht mehr: Figuren und Wände werden schwarz, man sieht nur Umrisse
    hemi.intensity = an0.hemi*(1-h*0.995); sun.intensity = an0.sun*(1-h); rimL.intensity = an0.rim*(1-h);
    scene.environmentIntensity = 0.4*(1-h);
    if(!aus){ aus = []; world.traverse(o=>{ if(o.isMesh && o!==floor && !o.userData.kern && (o.material.isMeshBasicMaterial || o.material.isShaderMaterial)) aus.push(o); }); }
    const weg = h>0.5;
    city.group.visible = !weg;   // Stadt ganz weg (die Haube allein verdeckt sie nicht)
    aus.forEach(o=>{ if(o.userData.an==null) o.userData.an = o.visible; o.visible = weg ? false : o.userData.an; });
    if(!weg) aus.forEach(o=>{ delete o.userData.an; });
  }
  /** Aktuelle Dunkelheit 0…1 */
  dunkel.wert = ()=>dunkelK;
  return { scene, update, sun, mood, postMeshes, dunkel };
}

// Die Kartoffel-Bombe aus dem Jahr 2099: knubbelige Metallkartoffel mit Leuchtrissen, Digitalgesicht und Warn-Hologramm.
// Stimmung je nach Restzeit (die genaue Zeit bleibt geheim): 0 entspannt (gelb), 1 nervös (orange), 2 schwitzt (rot), 3 Panik.
const MOODS = [
  { body:'#d8b43a', glow:[3.0,2.3,0.5] },
  { body:'#e0832e', glow:[3.0,1.3,0.25] },
  { body:'#d2402a', glow:[3.2,0.5,0.15] },
  { body:'#c8201e', glow:[3.6,0.35,0.15] },
];
function buildPotato(){
  const g = new THREE.Group();
  const spin = new THREE.Group(); g.add(spin);        // dreht zum Betrachter, wackelt bei Panik
  const geo = new THREE.IcosahedronGeometry(0.42, 4);
  const p = geo.attributes.position, v = new THREE.Vector3();
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i);
    const n = 1 + Math.sin(v.x*7.1+1.3)*0.05 + Math.sin(v.y*8.3+0.4)*0.05 + Math.sin(v.z*6.7+2.1)*0.05;
    v.multiplyScalar(n); v.x *= 1.25; p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  // Leuchtrisse als Emissions-Textur (zufällige Zickzack-Linien)
  const crack = canvasTex(512, 256, (c,w,h)=>{
    c.fillStyle = '#000'; c.fillRect(0,0,w,h);
    c.strokeStyle = '#fff'; c.lineCap = 'round'; c.lineJoin = 'round';
    for(let k=0;k<9;k++){
      let x = Math.random()*w, y = 30 + Math.random()*(h-60);
      c.lineWidth = 3 + Math.random()*3; c.beginPath(); c.moveTo(x,y);
      for(let j=0;j<6;j++){ x += 14 + Math.random()*26; y += (Math.random()-0.5)*40; c.lineTo(x,y); }
      c.stroke();
    }
  });
  const mat = new THREE.MeshPhysicalMaterial({ color:MOODS[0].body, metalness:0.55, roughness:0.32, clearcoat:0.6,
    emissive:new THREE.Color(1,0.6,0.1), emissiveMap:crack, emissiveIntensity:1 });
  const body = new THREE.Mesh(geo, mat); body.castShadow = true; spin.add(body);
  // Metallring mit Nieten um die Mitte
  const metal = new THREE.MeshStandardMaterial({ color:'#b9bcc8', metalness:0.9, roughness:0.25 });
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.05, 10, 48), metal); band.scale.set(1.2,1,1); band.rotation.x = Math.PI/2; spin.add(band);
  for(let k=0;k<8;k++){ const a=k/8*Math.PI*2; if(Math.abs(Math.sin(a))<0.3 && Math.cos(a)>0) continue; const n = new THREE.Mesh(new THREE.SphereGeometry(0.04,8,6), metal); n.position.set(Math.cos(a)*0.57, 0, Math.sin(a)*0.47); spin.add(n); }
  // Digitalgesicht vorne (Bildschirm)
  const fc = document.createElement('canvas'); fc.width = 256; fc.height = 128;
  const faceTex = new THREE.CanvasTexture(fc); faceTex.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 16, Math.PI*0.32, Math.PI*0.36, Math.PI*0.3, Math.PI*0.3),
    new THREE.MeshBasicMaterial({ map:faceTex, transparent:true }));
  screen.scale.set(1.05,1,1.05); spin.add(screen);
  // Kern-Antenne mit Funken (statt Zündschnur)
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.03,0.045,0.3,8), metal);
  fuse.position.set(0.05,0.5,0); fuse.rotation.z = -0.3; spin.add(fuse);
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), glowMat(4,2.4,0.6)); spark.position.set(0.1,0.66,0); spin.add(spark);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 16), new THREE.MeshBasicMaterial({ color:new THREE.Color(2.5,0.4,0.1), transparent:true, opacity:0, depthWrite:false }));
  g.add(halo);
  // Holografische Warnanzeige (Dreieck mit Ausrufezeichen), erscheint ab „schwitzt“
  const warnTex = canvasTex(256, 256, (c,w,h)=>{
    c.strokeStyle = '#fff'; c.fillStyle = 'rgba(255,255,255,0.18)'; c.lineWidth = 16; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(w/2, 24); c.lineTo(w-20, h-30); c.lineTo(20, h-30); c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#fff'; c.fillRect(w/2-12, 90, 24, 80); c.beginPath(); c.arc(w/2, 196, 14, 0, Math.PI*2); c.fill();
  });
  const warn = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.75), new THREE.MeshBasicMaterial({ map:warnTex, color:new THREE.Color(3,0.5,0.2), transparent:true, opacity:0, depthWrite:false, side:THREE.DoubleSide }));
  warn.position.y = 1.0; g.add(warn);

  let lastMood = -1, lastBlink = false, lastPh = -1;
  /** Gesicht neu zeichnen. mood 0–3, blink: Augen zu, ph: Zitterphase (nur Panik) */
  function drawFace(mood, blink, ph){
    if(mood===lastMood && blink===lastBlink && (mood<3 || ph===lastPh)) return;
    lastMood = mood; lastBlink = blink; lastPh = ph;
    const c = fc.getContext('2d'), w = fc.width, h = fc.height;
    c.clearRect(0,0,w,h);
    c.fillStyle = 'rgba(10,8,20,0.88)'; c.beginPath(); c.roundRect(14, 10, w-28, h-20, 34); c.fill();
    const col = ['#ffe680','#ffb054','#ff6a50','#ff4040'][mood];
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 10; c.lineCap = 'round'; c.shadowColor = col; c.shadowBlur = 14;
    const jx = mood===3 ? (ph%2 ? 4 : -4) : 0;
    const ex = [w*0.33+jx, w*0.67+jx], ey = h*0.42;
    if(blink && mood<3){ ex.forEach(x=>{ c.beginPath(); c.moveTo(x-16,ey); c.lineTo(x+16,ey); c.stroke(); }); }
    else if(mood===0){ ex.forEach(x=>{ c.beginPath(); c.arc(x, ey+8, 16, Math.PI*1.1, Math.PI*1.9); c.stroke(); }); }          // ^ ^ entspannt
    else if(mood===1){ ex.forEach(x=>{ c.beginPath(); c.arc(x, ey, 11, 0, Math.PI*2); c.fill(); }); }                               // runde Augen
    else if(mood===2){ ex.forEach(x=>{ c.beginPath(); c.arc(x, ey, 17, 0, Math.PI*2); c.stroke(); c.beginPath(); c.arc(x, ey, 6, 0, Math.PI*2); c.fill(); }); }
    else { ex.forEach((x,i)=>{ c.beginPath(); for(let k=0;k<=24;k++){ const a=k/24*Math.PI*4 + (i?Math.PI:0) + ph, r=2+k*0.8; c.lineTo(x+Math.cos(a)*r, ey+Math.sin(a)*r); } c.stroke(); }); }
    // Mund
    const mx = w*0.5+jx, my = h*0.72;
    c.beginPath();
    if(mood===0){ c.arc(mx, my-14, 22, Math.PI*0.2, Math.PI*0.8); c.stroke(); }
    else if(mood===1){ c.moveTo(mx-20, my); c.lineTo(mx+20, my); c.stroke(); }
    else if(mood===2){ c.moveTo(mx-26, my); for(let k=1;k<=6;k++) c.lineTo(mx-26+k*8.7, my + (k%2 ? -7 : 7)); c.stroke(); }
    else { c.ellipse(mx, my, 16, 13, 0, 0, Math.PI*2); c.fill(); }
    // Schweißtropfen
    if(mood>=2){ c.shadowBlur = 0; c.fillStyle = '#7fd8ff'; c.beginPath(); c.moveTo(w*0.86, h*0.18); c.quadraticCurveTo(w*0.9, h*0.34, w*0.86, h*0.38); c.quadraticCurveTo(w*0.82, h*0.34, w*0.86, h*0.18); c.fill(); }
    faceTex.needsUpdate = true;
  }
  drawFace(0, false, 0);
  return { group:g, spin, mat, spark, halo, fuse, warn, drawFace };
}

// ---------- CSS für die Minispiel-Oberfläche ----------
const CSS = `
.mg .hidden{display:none!important}
.mg.podium .mg-tags,.mg.podium .mg-top,.mg.podium .mg-help,.mg.podium .mg-stick,.mg.podium .mg-dash,.mg.podium .mg-pop{display:none}
.mg .mg-pop{position:absolute;transform:translate(-50%,-100%);font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:22px;color:#7dfcff;text-shadow:0 0 14px #3fd0ff,0 3px 10px rgba(0,0,0,.6);pointer-events:none;animation:mgPerf .9s ease-out forwards}
@keyframes mgPerf{from{opacity:0;transform:translate(-50%,-60%) scale(.5)}20%{opacity:1;transform:translate(-50%,-100%) scale(1.15)}to{opacity:0;transform:translate(-50%,-180%) scale(1)}}
.mg{position:fixed;inset:0;z-index:20;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.mg .mg-top{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;width:min(96vw,820px)}
.mg .mg-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(18px,3vw,28px);
  background:linear-gradient(180deg,#ffe066,#ff8a3d 55%,#ff5fa2);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 14px rgba(255,95,162,.5))}
.mg .mg-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.mg .mg-chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:rgba(8,12,34,.6);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);font-size:13px;font-weight:600;transition:opacity .3s,transform .3s}
.mg .mg-chip i{width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 0 8px var(--c)}
.mg .mg-chip.hot{border-color:#ff7a3d;background:rgba(120,30,10,.7);transform:scale(1.08)}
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
.mg .mg-tag.hot{background:rgba(160,40,10,.8);border-color:#ff9a3d}
.mg .mg-help{position:absolute;left:14px;bottom:14px;font-size:12px;color:#b9c4e6;background:rgba(8,12,34,.5);padding:8px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.12)}
.mg .mg-dash{position:absolute;right:20px;bottom:20px;width:84px;height:84px;border-radius:50%;border:2px solid rgba(255,255,255,.3);background:rgba(8,12,34,.55);
  display:grid;place-items:center;font-weight:800;font-size:14px;pointer-events:auto;touch-action:none;--p:1;
  background-image:conic-gradient(rgba(79,227,255,.55) calc(var(--p)*360deg), transparent 0)}
.mg .mg-thr{right:116px;bottom:44px;width:72px;height:72px;font-size:12px;opacity:.35;background-image:none}
.mg .mg-thr.on{opacity:1;background:rgba(255,120,40,.75);border-color:#ffb070}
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

// ---------- Das Minispiel ----------
export class HotPotato {
  constructor({ getVolume }={}){
    this.L = arenaLayout();
    this.arena = buildArena(this.L);
    this.scene = this.arena.scene;
    this.nav = new NavGrid(this.L);
    this.sfx = new Sfx(getVolume); this.musik = new ActionMusik(getVolume, 'kartoffel');
    this.potato = buildPotato(); this.potato.group.scale.setScalar(1.6); this.potato.group.visible = false; this.scene.add(this.potato.group);
    this.fx = []; this.players = [];
    this.keys = new Set();
    this.touch = { x:0, z:0, dash:false, active:false };
    this.camPos = V(0, 30, 26); this.camLook = V(0, 0, 1); this.shake = 0;
    this._v = V(0,0,0); this._w = V(0,0,0);
    // Maus: Linksklick wirft; in Third Person dreht die Maus die Kamera (Mauszeiger wird beim ersten Klick gefangen)
    // Mausrad (Handy: zwei Finger): von der Ego-Perspektive bis 24 m hinter der Figur
    this.zoom = createZoom({ key:'kartoffel', start:6.2, max:24, aktiv:()=>this.active && this._thirdActive() });
    this._onMouse = e=>{
      if(!this.active || e.target.closest?.('button,select,input,.mg-result,.mg-stick,.mg-dash,#setup')) return;
      if(e.type==='mousemove'){
        this.mouse.x = e.clientX/innerWidth*2-1; this.mouse.y = -(e.clientY/innerHeight*2-1);
        this.mouse.inside = true;
        // Third Person: Maus dreht die Kamera immer – mit gefangenem Zeiger oder einfach durch Bewegen (ohne Klick)
        {
          // Ausreißer abfangen (manche Browser melden beim Fangen des Zeigers riesige Sprünge)
          const mx = THREE.MathUtils.clamp(e.movementX, -120, 120), my = THREE.MathUtils.clamp(e.movementY, -120, 120);
          this.camYaw -= mx*0.0028; this.camPitch = THREE.MathUtils.clamp(this.camPitch + my*0.0022, -0.5, 1.2);
        }
        return;
      }
      if(e.button!==0) return;
      if(this._thirdActive() && !document.pointerLockElement){ try{ const el = document.body; const r = el.requestPointerLock?.({ unadjustedMovement:true }); r?.catch?.(()=>{ try{ el.requestPointerLock(); }catch(e2){} }); }catch(err){} }
      this.mouse.click = true;
    };
    this._onLock = ()=>{};
    this._onLeave = ()=>{ if(this.mouse) this.mouse.inside = false; };
    this._onKey = e=>{
      if(e.target.closest?.('input,select,textarea')) return;
      const k = e.code;
      if(e.type==='keydown'){ this.keys.add(k); if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Slash'].includes(k) && this.active) e.preventDefault(); }
      else this.keys.delete(k);
    };
    // Ring unter jedem Spieler und Markierung für den Träger
    this.ringGeo = new THREE.RingGeometry(0.62, 0.8, 40);
    this.hotRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.2, 48), glowMat(3,0.6,0.2,{ transparent:true, opacity:0.9, depthWrite:false }));
    this.hotRing.rotation.x = -Math.PI/2; this.hotRing.visible = false; this.scene.add(this.hotRing);
    // Wurf-Pfeil vor dem Träger, solange er werfen darf
    const arrowShape = new THREE.Shape(); arrowShape.moveTo(0,0.75); arrowShape.lineTo(0.42,0); arrowShape.lineTo(0.16,0.05); arrowShape.lineTo(0.16,-0.5); arrowShape.lineTo(-0.16,-0.5); arrowShape.lineTo(-0.16,0.05); arrowShape.lineTo(-0.42,0); arrowShape.closePath();
    const ag = new THREE.ShapeGeometry(arrowShape); ag.rotateX(-Math.PI/2); ag.scale(1,1,-1);
    this.aimArrow = new THREE.Mesh(ag, glowMat(3,1.6,0.3,{ transparent:true, opacity:0.85, depthWrite:false, side:THREE.DoubleSide }));
    this.aimArrow.visible = false; this.scene.add(this.aimArrow);
    // Lichtblitz bei Explosion
    this.flash = new THREE.PointLight('#ffb070', 0, 18, 1.6); this.scene.add(this.flash);
    this.active = false;
  }

  // ---------- Start / Ende ----------
  start({ players, difficulty='normal', variant='random', onFinish, onAgain, onExit }){
    this.stop();
    this.onFinish = onFinish; this.onAgain = onAgain; this.onExit = onExit;
    this.level = BOT_LEVEL[difficulty] || BOT_LEVEL.normal;
    this.active = true; this.t = 0;
    this.phase = 'intro'; this.phaseT = 0; this._lastCount = -1; this._resultShown = false;
    this.out = []; this.holder = null; this.ball = null; this.fuse = 0; this.fuseMax = 1; this.nextBeep = 0;
    this.passes = 0; this.throws = 0; this.hits = 0;
    // Sonderrunde
    const ids = varianten().map(([id])=>id);
    this.variant = variant==='random' ? (Math.random()<VARIANT_CHANCE ? ids[(Math.random()*ids.length)|0] : null) : (ids.includes(variant) ? variant : null);
    this.rMax = R_ARENA; this.finale = 0; this.finaleOn = false;
    this.arena.mood({ ice:this.variant==='eis' ? 1 : 0, red:0, r:R_ARENA });
    this._resetPosts();
    this.arena.dunkel(0); this.pfuetzen = []; this._specShown = false; this._head = null; zeitlupeAus();
    this._buildHud();
    this.nx = nxRoot(); this.geistBar = geisterLeiste(this.nx);
    this.rand = document.createElement('div'); this.rand.className = 'nx-rand'; this.nx.append(this.rand); this._randPh = 0;
    this.emotes = createEmotes({ root:this.nx, spieler:()=>this.players, kamera:()=>this._cam,
      pos:p=>({ x:p.body.position.x, y:p.body.position.y + (this.holder===p && !this.ball ? 5.3 : 3.1), z:p.body.position.z }), sichtbar:p=>p.alive || !!p.geist });
    const order = players.slice(0, 8);
    this.players = order.map((m,i)=>{
      const sp = this.L.spawns[Math.round(i*8/order.length)%8];
      const c = createCharacter(m.color);
      const body = new THREE.Group(); body.rotation.order = 'YXZ'; body.scale.setScalar(CHAR_SCALE); body.add(c.root);
      body.position.set(sp.x, 0, sp.z);
      body.rotation.y = Math.atan2(-sp.x, -sp.z);
      c.setSkin(m.skin);
      this.scene.add(body);
      const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color:new THREE.Color(m.color).multiplyScalar(2.2), transparent:true, opacity:0.85, depthWrite:false }));
      ring.rotation.x = -Math.PI/2; this.scene.add(ring);
      const tag = document.createElement('div'); tag.className = 'mg-tag' + (hier({ m }) ? ' you' : ''); tag.style.setProperty('--c', m.color); tag.textContent = m.name; this.hud.tags.append(tag);
      const chip = document.createElement('div'); chip.className = 'mg-chip'; chip.style.setProperty('--c', m.color);
      const dot = document.createElement('i'); const nm = document.createElement('span'); nm.textContent = m.name; chip.append(dot, nm); this.hud.chips.append(chip);
      return {
        m, c, body, ring, tag, chip,
        pos:V(sp.x,0,sp.z), vel:V(0,0,0), face:body.rotation.y,
        alive:true, y:0, vy:0, canThrow:false, throwWait:0, throwHeld:false,
        dashT:0, dashCd:0.6, dashDir:V(0,0,1), boostT:0, stunT:0,
        noTag:null, noTagT:0, bot:m.human==null,
        geist:null, stats:{ passes:0, hits:0, throws:0, perfect:0, hold:0, boosts:0, last:0 }, dodge:null,
        ai:{ t:Math.random()*0.2, goal:V(sp.x,0,sp.z), field:null, wantDash:false },
        moving:false, outT:0,
      };
    });
    // Teleport-Effekt: Strahlen über den Startplätzen
    this.players.forEach((p,i)=>setTimeout(()=>{ if(!this.active) return; p.c.show(); this._beam(p.pos, p.m.color); this.sfx.tone(300+i*60,0.35,{type:'sine',vol:0.12,slide:3}); }, 300+i*180));
    addEventListener('keydown', this._onKey); addEventListener('keyup', this._onKey);
    this.zoom.an();
    const me = this.players.find(hier0);
    this.camYaw = me ? Math.atan2(-me.pos.x, -me.pos.z) : 0; this.camPitch = 0.45;
    this.mouse = { x:0, y:0, click:false };
    addEventListener('mousedown', this._onMouse); addEventListener('mousemove', this._onMouse);
    document.addEventListener('mouseleave', this._onLeave); addEventListener('blur', this._onLeave);
    document.addEventListener('pointerlockchange', this._onLock);
    this.fieldHolder = null; this.fieldT = 0;
    this._status('Gleich geht’s los …');
    // Titelbildschirm mit Regeln, Steuerung, Bereit-Knöpfen und Countdown (gemeinsames Modul)
    this._abort = new AbortController();
    const humans = this.players.filter(p=>p.m.human!=null).map(p=>({ name:p.m.name, color:p.m.color, set:p.m.human }));
    const V0 = this.variant ? VARIANTS[this.variant] : null;
    showIntro({
      title:'Hot Potato', accent:'#ff7a2a', signal:this._abort.signal,
      tagline: V0 ? `Sonderrunde: ${V0.name} – ${V0.text}` : 'Reaktor-Arena · Alle gegen alle',
      rules:[
        { title:'Weitergeben', text:'Lauf gegen jemanden, dann hat er die Kartoffel.' },
        { title:'Werfen', text:'Einmal pro Besitz werfen. Daneben? Selbst wieder holen, andere kicken sie weg.' },
        { title:'Ausweichen', text:'Dash im letzten Moment = Perfekt! und ein Tempo-Schub.' },
        { title:'Knall', text:'Wer sie beim Knall hat, ist raus. Das Gesicht verrät, wie knapp es ist.' },
      ],
      controls: humans.some(h=>h.set===1)
        ? [['WASD','Laufen'],['Leertaste','Dash'],['Linksklick','Werfen'],['Pfeile','Spieler 2'],['Enter','Dash 2'],['Rechte Umschalttaste','Werfen 2']]
        : [['WASD','Laufen'],['Leertaste','Dash'],['Linksklick','Werfen'],['Maus','Umschauen (einfach bewegen)'],['Mausrad','Zoom bis Ego']],
      touchControls:[['Joystick','Laufen'],['DASH','Ausweichen'],['WURF','Werfen']],
      humans, botCount:this.players.length-humans.length,
      onCount:n=>{ if(n===0){ this.phase = 'play'; this.phaseT = 0; this._newPotato(true); announceOne(['Los geht’s!','Heiß, heißer, Kartoffel!','Und los!']); } },
    }).catch(()=>{});
  }

  stop(){
    if(!this.players) return;
    this.active = false; this.musik.kill();
    this.emotes?.dispose(); this.emotes = null; this.nx?.remove(); this.nx = null; zeitlupeAus();
    this.pfuetzen?.forEach(e=>this._eisWeg(e)); this.pfuetzen = []; this.players.forEach(p=>p.geist?.mats.forEach(m=>m.dispose()));
    this.arena.dunkel(0);
    this._abort?.abort(); this.podium?.close(); this.podium = null;
    this.zoom.aus(); this._folge = null;
    removeEventListener('keydown', this._onKey); removeEventListener('keyup', this._onKey);
    removeEventListener('mousedown', this._onMouse); removeEventListener('mousemove', this._onMouse);
    document.removeEventListener('mouseleave', this._onLeave); removeEventListener('blur', this._onLeave);
    document.removeEventListener('pointerlockchange', this._onLock);
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this.players.forEach(p=>{ p.body.parent?.remove(p.body); p.ring.parent?.remove(p.ring); p.ring.material.dispose(); });
    this.players = [];
    this.fx.forEach(f=>f.obj.parent?.remove(f.obj)); this.fx = [];
    this.potato.group.visible = false; this.hotRing.visible = false;
    this.hud?.root.remove(); this.hud = null;
    this.keys.clear();
  }

  _thirdActive(){ return !this.players.some(q=>q.m.human===1) && this.players.some(q=>q.m.human===0); }
  /** Blickrichtung der Third-Person-Kamera am Boden */
  _camFwd(){ return { x:Math.sin(this.camYaw), z:Math.cos(this.camYaw) }; }

  // ---------- Oberfläche ----------
  _buildHud(){
    if(!document.getElementById('mg-css')){ const st = document.createElement('style'); st.id = 'mg-css'; st.textContent = CSS; document.head.append(st); }
    const root = document.createElement('div'); root.className = 'mg';
    root.innerHTML = `<div class="mg-tags"></div>
      <div class="mg-top"><div class="mg-title">Hot Potato</div><div class="mg-chips"></div><div class="mg-status"></div></div>
      <div class="mg-banner hidden"></div>
      <div class="mg-help">Laufen: WASD · Dash: Leertaste · Werfen: Linksklick · Mausrad: Zoom<br>2. Spieler: Pfeiltasten · Dash: Enter · Werfen: rechte Umschalttaste</div>`;
    document.body.append(root);
    const q = s=>root.querySelector(s);
    this.hud = { root, tags:q('.mg-tags'), chips:q('.mg-chips'), status:q('.mg-status'), banner:q('.mg-banner'), dash:null };
    if(matchMedia('(pointer:coarse)').matches) this._buildTouch(root);
  }
  _buildTouch(root){
    const stick = document.createElement('div'); stick.className = 'mg-stick'; const knob = document.createElement('b'); stick.append(knob);
    const dash = document.createElement('div'); dash.className = 'mg-dash'; dash.textContent = 'DASH';
    const thr = document.createElement('div'); thr.className = 'mg-dash mg-thr'; thr.textContent = 'WURF';
    root.append(stick, dash, thr); this.hud.dash = dash; this.hud.thr = thr;
    thr.addEventListener('pointerdown', e=>{ e.preventDefault(); this.touch.thr = true; });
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
    dash.addEventListener('pointerdown', e=>{ e.preventDefault(); this.touch.dash = true; });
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

  // ---------- Ablauf ----------
  update(dt, camera){
    if(!this.active) return;
    dt = spielZeit(dt);
    this.t += dt; this.phaseT += dt;
    this.arena.update(this.t, dt);
    this.musik.laufen(this.phase==='play', this.finaleOn ? 1 : this.holder ? this._mood()*0.17 : 0);   // schneller, je heißer die Kartoffel

    if(this.phase==='intro'){
      // Spieler werden hineinteleportiert; der Titelbildschirm (common.js) startet das Spiel nach dem Countdown
    } else if(this.phase==='play'){
      if(this.holder) this.holder.stats.hold += dt;
      this._stepFinale(dt);
      this.fuse -= dt;
      this.nextBeep -= dt;
      const u = 1 - Math.max(0,this.fuse)/this.fuseMax;
      if(this.nextBeep<=0){ this.sfx.beep(u); this.nextBeep = 0.12 + 0.8*Math.pow(1-u, 1.4); this._blink = 0.08; }
      if(this.fuse<=0) this._explode();
    } else if(this.phase==='pause'){
      this._stepFinale(dt);
      if(this.phaseT>PAUSE){ this.phase = 'play'; this.phaseT = 0; this._newPotato(false); }
    } else if(this.phase==='end'){
      if(this.phaseT>2.4 && !this._resultShown) this._showResult();
    }
    this._stepPosts(dt);

    this._step(dt);
    this._stepGeister(dt);
    this._updateVisuals(dt);
    this._stimmung(dt); this.emotes?.update(dt);
    if(this.podium){ this._cam = camera; this.podium.update(dt); }
    else this._updateCamera(dt, camera);
  }

  _alive(){ return this.players.filter(p=>p.alive); }

  /** Droht p gerade, die Kartoffel zu bekommen? (Träger ganz nah und kommt näher, oder Wurf fliegt auf p zu) */
  _threat(p){
    const h = this.holder;
    if(!this.ball){
      const dx = p.pos.x-h.pos.x, dz = p.pos.z-h.pos.z, d = Math.hypot(dx,dz);
      if(d > 2.6) return false;
      const closing = ((h.vel.x-p.vel.x)*dx + (h.vel.z-p.vel.z)*dz) / Math.max(0.01, d);
      return d < 1.7 || closing > 2;
    }
    const b = this.ball; if(b.mode!=='fly' || b.owner===p) return false;
    const dx = p.pos.x-b.pos.x, dz = p.pos.z-b.pos.z, d = Math.hypot(dx,dz);
    return d < 4.5 && (b.vel.x*dx + b.vel.z*dz) > 0;
  }
  /** Perfekt ausgewichen: Tempo-Schub, Metall-Ton, Einblendung */
  _perfect(p){
    p.stats.perfect++;
    p.boostT = Math.max(p.boostT, 0.9);
    anzeige(()=>{ if(hier(p) || Math.random()<0.5) sounds.perfect(); });
    this._sparkle(p.pos, '#7dfcff', 10, 0.6);
    if(!this.hud || !this._cam) return;
    this._w.set(p.pos.x, p.y + 3.2, p.pos.z).project(this._cam);
    const el = document.createElement('div'); el.className = 'mg-pop'; el.textContent = 'Perfekt!';
    el.style.left = ((this._w.x+1)/2*innerWidth)+'px'; el.style.top = ((1-this._w.y)/2*innerHeight)+'px';
    this.hud.root.append(el); setTimeout(()=>el.remove(), 950);
  }
  /** Finale: Arena schrumpft langsam, Licht wird rot */
  _stepFinale(dt){
    if(!this.finaleOn) return;
    this.finale = Math.min(1, this.finale + dt*0.6);
    this.rMax = Math.max(9.5, this.rMax - dt*0.7);
    this.arena.mood({ ice:this.variant==='eis' ? 1 : 0, red:getFx().lights ? this.finale : this.finale*0.5, r:this.rMax });
  }
  /** Sonderrunde „Chaos“: die vier äußeren Säulen wandern rein und raus */
  _resetPosts(){
    if(!this._postHome) this._postHome = this.L.posts.map(p=>({ a:Math.atan2(p.z,p.x), r:Math.hypot(p.x,p.z) }));
    this.L.posts.forEach((p,i)=>{ const h = this._postHome[i]; p.x = Math.cos(h.a)*h.r; p.z = Math.sin(h.a)*h.r; this._placePost(i); });
  }
  _placePost(i){ const p = this.L.posts[i], m = this.arena.postMeshes[i]; if(!m) return; m.m.position.x = m.ring.position.x = p.x; m.m.position.z = m.ring.position.z = p.z; }
  _stepPosts(){
    if(this.variant!=='chaos') return;
    for(let i=1;i<this.L.posts.length;i++){
      const h = this._postHome[i], r = 11.5 + Math.sin(this.t*0.9 + i*1.7)*2.5;
      const p = this.L.posts[i]; p.x = Math.cos(h.a + Math.sin(this.t*0.3+i)*0.25)*r; p.z = Math.sin(h.a + Math.sin(this.t*0.3+i)*0.25)*r;
      this._placePost(i);
    }
  }
  /** Stimmung der Kartoffel nach Restzeit (genaue Zeit bleibt geheim) */
  _mood(){ const f = this.fuse; return f>8 ? 0 : f>4 ? 1 : f>2 ? 2 : 3; }

  _newPotato(first){
    const alive = this._alive();
    const p = alive[(Math.random()*alive.length)|0];
    this.holder = p; p.noTag = null; p.canThrow = true; p.throwWait = 0.8; this.ball = null;
    // Zünder: etwa 6–12 Sekunden, mit weniger Spielern kürzer → ein Spiel mit 8 Spielern dauert ca. 75 Sekunden
    const base = 5 + alive.length*0.5;
    this.fuseMax = this.fuse = (base + Math.random()*2.5) * (this.variant==='overload' ? 0.6 : 1) * (this.finaleOn ? 0.85 : 1);
    this.nextBeep = 0.3;
    this.potatoFly = { from:V(0,4.2,0), t:0 };   // fliegt vom Mittelturm zum neuen Träger
    this.potato.group.visible = true;
    if(!first) this._banner('Neue Kartoffel!', `${p.m.name} hat sie jetzt`, 1600);
    this.sfx.pass();
  }

  _pass(from, to){
    this.holder = to; this.passes = (this.passes||0)+1; this.ball = null; this._passedNow = true;
    from.stats.passes++; to.dodge = null;
    if(this.fuse < LETZTE_SEKUNDE && neu('K4')){
      from.stats.last++; zeitlupe(0.55, 0.3);
      this._banner('Letzte Sekunde!', `${from.m.name} → ${to.m.name}`, 1100); sounds.perfect();
      this.emotes?.bot(from, 3, 0.8, 0.1);
    }
    if(this._mood()>=2) this.emotes?.bot(to, 2, 0.6, 0.1);
    to.canThrow = true; to.throwWait = 0.6;
    to.stunT = this.fuse > 2.5 ? STUN : 0;   // kurz vor dem Knall keine Betäubung – das wäre unfair
    to.noTag = from; to.noTagT = NO_TAGBACK;
    to.ai.t = 0; from.ai.t = 0;
    this.potatoFly = { from:this.potato.group.position.clone(), t:0 };
    this.sfx.pass();
    // kleiner Schubs auseinander
    const d = this._v.subVectors(to.pos, from.pos).setY(0); if(d.lengthSq()<1e-4) d.set(1,0,0); d.normalize();
    to.vel.addScaledVector(d, 5); from.vel.addScaledVector(d, -3);
    this._sparkle(to.pos, '#ffb040', 14);
  }

  _explode(){
    const p = this.holder; if(!p) return;
    const at = this.ball ? this.ball.pos.clone() : p.pos.clone();   // geworfene Kartoffel explodiert dort, wo sie liegt – raus ist trotzdem der Werfer
    this.holder = null; this.ball = null;
    p.alive = false; p.outT = 0; p.vy = 9; p.y = Math.max(p.y, 0.1);
    this.out.push(p);
    this.potato.group.visible = false;
    this.sfx.boom(); this.shake = getFx().shake ? 0.9 : 0;
    this.flash.position.set(at.x, 2, at.z); this.flash.intensity = getFx().lights ? 60 : 15;
    this._boom(at);
    if(at.distanceTo(p.pos)>1.5) this._boom(p.pos);
    // Druckwelle schubst die anderen weg
    this._alive().forEach(o=>{ const d = this._v.subVectors(o.pos, at).setY(0); const l = d.length(); if(l<5){ d.normalize(); o.vel.addScaledVector(d, (5-l)*3.2); } });
    p.chip.classList.add('out'); p.tag.style.opacity = 0;
    const alive = this._alive();
    this.emotes?.menge(0, p, 0.3);
    if(alive.length<=1) zeitlupe(1.0, 0.25); else if(p.m.human!=null && !lage.runde) zeitlupe(0.5, 0.35);
    if(alive.length<=1){
      this.phase = 'end'; this.phaseT = 0; this._resultShown = false;
      const w = alive[0];
      if(w){ this._banner(`${w.m.name} gewinnt!`, `${p.m.name} ist explodiert`); setTimeout(()=>{ w.c.cheer(); this.sfx.win(); }, 900); }
      this._status('Fertig!');
    } else {
      this.phase = 'pause'; this.phaseT = 0;
      if(alive.length===2 && !this.finaleOn){
        // Dynamisches Finale: Arena schrumpft, Licht wird rot, Musik schneller, Kamera näher
        this.finaleOn = true;
        this._banner('FINALE!', `${alive[0].m.name} gegen ${alive[1].m.name}`, 2200);
        announce('Finale!');
        this.sfx.finale();
      } else {
        this._banner(`💥 ${p.m.name} ist raus!`, `Noch ${alive.length} im Spiel`, 2000);
        if(Math.random()<0.6) announceOne(['{name} ist raus!','Bumm! Tschüss, {name}!','Das war heiß, {name}!','{name} fliegt raus!'], { name:p.m.name });
      }
      this._status(`Noch ${alive.length} Spieler`);
    }
  }

  ranking(){
    const alive = this._alive();
    const order = [...alive, ...this.out.slice().reverse()];
    return order.map((p,i)=>({ id:p.m.id, name:p.m.name, color:p.m.color, skin:p.m.skin, place:i+1 }));
  }

  /** Lustige Auszeichnungen aus den Statistiken dieser Runde */
  awards(){
    const list = this.players.map(p=>({ id:p.m.id, name:p.m.name, color:p.m.color, ...p.stats, hold:Math.round(p.stats.hold*10)/10 }));
    return pickAwards([
      { title:'Heißer Finger', stat:'passes', min:2, text:v=>`${v} Kartoffeln weitergegeben` },
      { title:'Scharfschütze', stat:'hits', min:1, text:v=>`${v} Treffer mit Würfen` },
      { title:'Nerven aus Stahl', stat:'last', min:1, text:v=>`${v}× in der letzten Sekunde losgeworden` },
      { title:'Poltergeist', stat:'eis', min:1, text:v=>`${v}× jemanden auf Eis erwischt` },
      { title:'Ausweichkünstler', stat:'perfect', min:1, text:v=>`${v}× perfekt ausgewichen` },
      { title:'Kartoffelliebhaber', stat:'hold', min:5, text:v=>`${v.toFixed(1)} s mit Kartoffel in der Hand` },
      { title:'Turbo', stat:'boosts', min:4, text:v=>`${v} Speedpads genutzt` },
    ], list);
  }

  _showResult(){
    this._resultShown = true;
    const r = this.ranking();
    this.onFinish?.(r);
    this._hideBanner(); this.hud?.root.classList.add('podium');
    if(this.nx) this.nx.style.display = 'none';
    this.arena.dunkel(0); this.players.forEach(p=>{ if(p.geist) p.c.hide(); });
    try{ if(document.pointerLockElement) document.exitPointerLock(); }catch(e){}
    this.podium = showPodium({ scene:this.scene, camera:this._cam, ranking:r, awards:this.awards(), center:V(0, 7.5, 0),
      exit:'Zurück', again:this.onAgain ? 'Nochmal' : '' });
    this.podium.done.then(choice=>{ this.podium = null; if(choice==='again') this.onAgain?.(); else this.onExit?.(); });
  }

  // ---------- Eingaben ----------
  _humanInput(p){
    const k = this.keys, set = p.m.human;
    let x=0, z=0, dash=false, thr=false;
    if(set===0){
      thr = this.mouse.click || k.has('KeyE'); this.mouse.click = false;
      if(k.has('KeyA')) x-=1; if(k.has('KeyD')) x+=1; if(k.has('KeyW')) z-=1; if(k.has('KeyS')) z+=1;
      dash = k.has('Space');
      // Nur ein Mensch? Dann gehen auch die Pfeiltasten
      if(!this.players.some(o=>o.m.human===1)){
        if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z-=1; if(k.has('ArrowDown')) z+=1;
        dash = dash || k.has('Enter');
        thr = thr || k.has('ShiftRight');
      }
      if(this.touch.thr){ thr = true; this.touch.thr = false; }
      if(this.touch.active){ x = this.touch.x; z = this.touch.z; }
      if(this.touch.dash){ dash = true; this.touch.dash = false; }
    } else {
      if(k.has('ArrowLeft')) x-=1; if(k.has('ArrowRight')) x+=1; if(k.has('ArrowUp')) z-=1; if(k.has('ArrowDown')) z+=1;
      dash = k.has('Enter') || k.has('NumpadEnter') || k.has('ControlRight');
      thr = k.has('ShiftRight') || k.has('Numpad0');
    }
    let aim = null;
    if(set===0 && this._thirdActive()){
      // Third Person: W = vorwärts in Blickrichtung der Kamera, Wurf in Blickrichtung
      const f = this._camFwd(), rx = -f.z, rz = f.x;   // rechts von der Blickrichtung
      const fx = -z*f.x + x*rx, fz = -z*f.z + x*rz; x = fx; z = fz;
      aim = f;
    } else if(set===0 && this._cam && !matchMedia('(pointer:coarse)').matches){
      // Von oben: Wurf Richtung Mauszeiger
      const ray = this._ray || (this._ray = new THREE.Raycaster());
      ray.setFromCamera(new THREE.Vector2(this.mouse.x, this.mouse.y), this._cam);
      const t = -ray.ray.origin.y / ray.ray.direction.y;
      if(t>0){ const gx = ray.ray.origin.x + ray.ray.direction.x*t - p.pos.x, gz = ray.ray.origin.z + ray.ray.direction.z*t - p.pos.z, gl = Math.hypot(gx,gz); if(gl>0.5) aim = { x:gx/gl, z:gz/gl }; }
    }
    const l = Math.hypot(x,z); if(l>1){ x/=l; z/=l; }
    // Werfen nur beim Drücken, nicht beim Festhalten
    const press = thr && !p.throwHeld; p.throwHeld = thr;
    return { x, z, dash, throw:press, aim };
  }

  _botInput(p, dt){
    const ai = p.ai, L = this.level, nav = this.nav;
    ai.t -= dt;
    const h = this.holder;
    if(ai.t<=0){
      ai.t = L.think*(0.7+Math.random()*0.6);
      ai.wantDash = false;
      if(!h || this.phase!=='play'){
        // ohne Kartoffel: locker herumlaufen
        if(p.pos.distanceTo(ai.goal)<1 || Math.random()<0.1){ const a=Math.random()*Math.PI*2, r=Math.random()*Math.min(13, this.rMax-2); nav.pos(nav.idx(Math.cos(a)*r, Math.sin(a)*r), ai.goal); }
      } else if(h===p && this.ball){
        // Daneben geworfen: Kartoffel selbst wieder holen
        const b = this.ball;
        ai.field = nav.field(b.pos.x, b.pos.z, ai.field || new Int16Array(nav.n*nav.n));
        nav.downhill(ai.field, p.pos.x, p.pos.z, 3, ai.goal);
        if(p.pos.distanceTo(b.pos) < 2.5) ai.goal.copy(b.pos);
        if(p.pos.distanceTo(b.pos) > 6 && Math.random()<L.dash) ai.wantDash = true;
      } else if(h===p){
        // Jäger: nächsten Spieler (über den Weg gemessen) verfolgen
        const own = nav.field(p.pos.x, p.pos.z, ai.own || (ai.own = new Int16Array(nav.n*nav.n)));
        let best=null, bd=Infinity;
        for(const o of this.players){
          if(!o.alive || o===p || (p.noTag===o && p.noTagT>0)) continue;
          let d = own[nav.idx(o.pos.x,o.pos.z)] + (Math.random()*L.aim*20);
          if(o.y>0.6) d += 4;
          if(d<bd){ bd=d; best=o; }
        }
        if(best){
          ai.target = best;
          ai.field = nav.field(best.pos.x + best.vel.x*0.25, best.pos.z + best.vel.z*0.25, ai.field || new Int16Array(nav.n*nav.n));
          nav.downhill(ai.field, p.pos.x, p.pos.z, 3, ai.goal);
          if(bd < 7 && Math.random()<L.dash) ai.wantDash = true;
          if(bd <= 3) ai.goal.copy(best.pos);
          // Werfen, wenn freie Sicht und nicht zu weit
          const ex = best.pos.distanceTo(p.pos);
          if(p.canThrow && p.throwWait<=0 && ex>3.5 && ex<10 && Math.random()<L.throw && this._clear(p.pos, best.pos)){
            const lead = ex/THROW_SPEED;
            const tx = best.pos.x + best.vel.x*lead - p.pos.x, tz = best.pos.z + best.vel.z*lead - p.pos.z;
            const a = Math.atan2(tz, tx) + (Math.random()-0.5)*L.aim*0.8;
            ai.wantThrow = { x:Math.cos(a), z:Math.sin(a) };
          }
        }
      } else {
        // Flüchten: Feld vom Träger aus, Zelle in der Nähe suchen, die möglichst weit weg ist
        const f = this.fieldHolder;
        if(f){
          const n = nav.n, k0 = nav.idx(p.pos.x,p.pos.z), i0 = k0%n, j0 = (k0/n)|0, R = 6;
          const myD = f[k0];
          let best = k0, bs = -1e9;
          for(let dj=-R;dj<=R;dj+=1) for(let di=-R;di<=R;di+=1){
            const i=i0+di, j=j0+dj; if(i<0||j<0||i>=n||j>=n) continue; const k=j*n+i;
            if(!nav.free[k] || f[k]>=32767) continue;
            const reach = Math.hypot(di,dj); if(reach>R) continue;
            // weit weg vom Träger, aber nicht durch ihn hindurch; andere Spieler meiden (die ziehen ihn an)
            let s = f[k]*1.0 - reach*0.15 + Math.random()*L.aim*6;
            const x=i*nav.cell-nav.off, z=j*nav.cell-nav.off;
            const toH = Math.hypot(x-h.pos.x, z-h.pos.z); if(toH < 2.5) s -= 40;
            for(const o of this.players){ if(o!==p && o!==h && o.alive){ const dd = Math.hypot(x-o.pos.x, z-o.pos.z); if(dd<2) s -= (2-dd)*4; } }
            const rr = Math.hypot(x,z);
            if(rr > this.rMax-2) s -= 3;   // nicht ganz an den Rand drängen lassen
            if(rr > this.rMax-0.8) s -= 60; // außerhalb des Finale-Rings ist gesperrt
            if(s>bs){ bs=s; best=k; }
          }
          nav.pos(best, ai.goal);
          if(myD < 7 && Math.random()<L.dash) ai.wantDash = true;
        }
      }
    }
    // Richtung zum Ziel
    let x = ai.goal.x - p.pos.x, z = ai.goal.z - p.pos.z;
    const l = Math.hypot(x,z);
    if(l<0.25){ x=0; z=0; } else { x/=l; z/=l; }
    const dash = ai.wantDash && p.dashCd<=0; if(dash) ai.wantDash = false;
    const thr = ai.wantThrow; ai.wantThrow = null;
    return { x:x*L.speed, z:z*L.speed, dash, throw:!!thr, aim:thr };
  }

  // ---------- Simulation ----------
  _step(dt){
    const playing = this.phase==='play' || this.phase==='pause';
    this._bonus = holderBonus(this._alive().length);
    // Abstandsfeld vom Träger (für alle flüchtenden Bots gemeinsam)
    this.fieldT -= dt;
    if(this.holder && this.fieldT<=0){ this.fieldT = 0.12; this.fieldHolder = this.nav.field(this.holder.pos.x, this.holder.pos.z, this.fieldHolder); }

    for(const p of this.players){
      if(p.geist) continue;   // schwebt in _stepGeister
      if(!p.alive){
        // Rausgeflogen: hochschleudern, drehen, verschwinden
        p.outT += dt; p.vy -= 22*dt; p.y += p.vy*dt;
        p.body.rotation.x += dt*8; p.body.rotation.z += dt*5;
        p.body.position.set(p.pos.x, p.y, p.pos.z);
        if(p.outT>0.9) p.c.hide();
        p.ring.visible = false;
        if(p.outT>1.7 && neu('K1') && this.phase!=='end') this._werdeGeist(p);
        continue;
      }
      const inp = (!playing) ? { x:0, z:0, dash:false } : (p.bot ? this._botInput(p, dt) : this._humanInput(p));
      p._aim = inp.aim || null;
      p.dashCd -= dt; p.dashT -= dt; p.boostT -= dt; p.stunT -= dt; p.noTagT -= dt; p.throwWait -= dt;
      if(inp.throw && this.phase==='play' && this.holder===p && !this.ball && p.canThrow && p.throwWait<=0) this._throw(p, inp);
      const isHolder = this.holder===p;
      let sp = SPEED * (isHolder ? this._bonus : 1) * (p.boostT>0 ? BOOST : 1);
      if(p.stunT>0) sp *= 0.25;

      {
        if(inp.dash && p.dashCd<=0 && (inp.x||inp.z)){
          p.dashCd = DASH_CD; p.dashT = DASH_TIME; p.dashDir.set(inp.x,0,inp.z).normalize(); this.sfx.dash();
          this._trail(p);
          // Knapp vor einem Treffer gedasht? Dann wird geprüft, ob man wirklich entkommt → „Perfekt!“
          if(this.phase==='play' && this.holder && this.holder!==p && this._threat(p)) p.dodge = { t:PERFECT_WINDOW };
        }
        if(p.dodge){
          p.dodge.t -= dt;
          if(this.holder===p) p.dodge = null;
          else if(p.dodge.t<=0){ p.dodge = null; this._perfect(p); }
        }
        const want = this._w.set(inp.x*sp, 0, inp.z*sp);
        if(p.dashT>0) want.copy(p.dashDir).multiplyScalar(DASH_SPEED);
        // weich beschleunigen, Stöße klingen ab
        p.aufEis = p.y<=0.01 && this._aufEis(p);
        const grip = this.variant==='eis' ? 2.2 : p.aufEis ? 1.3 : 11;   // Eiszeit: kaum Haftung
        const k = 1 - Math.exp(-dt*(p.dashT>0 ? 30 : grip));
        p.vel.lerp(want, k);
        p.pos.addScaledVector(p.vel, dt);
        this._collide(p);
        // Pads
        for(const s of this.L.speed){ if(Math.abs(p.pos.x-s.x)<1.1 && Math.abs(p.pos.z-s.z)<1.6){ if(p.boostT<0.2) { this.sfx.boost(); this._sparkle(p.pos, '#5dffa8', 6); p.stats.boosts++; } p.boostT = BOOST_TIME; } }
        if(p.y>0 || p.vy>0){ p.vy -= 22*dt; p.y += p.vy*dt; if(p.y<=0){ p.y = 0; p.vy = 0; } }
      }
      p.moving = p.vel.lengthSq() > 0.6;
      if(p.moving) p.face = Math.atan2(p.vel.x, p.vel.z);
    }

    // Spieler schieben sich gegenseitig weg und geben die Kartoffel weiter
    const ps = this.players;
    this._passedNow = false;   // höchstens eine Übergabe pro Simulationsschritt
    for(let i=0;i<ps.length;i++) for(let j=i+1;j<ps.length;j++){
      const a=ps[i], b=ps[j]; if(!a.alive||!b.alive) continue;
      if(Math.abs(a.y-b.y) > 1.2) continue;
      const dx=b.pos.x-a.pos.x, dz=b.pos.z-a.pos.z, d=Math.hypot(dx,dz);
      if(this.phase==='play' && !this.ball && !this._passedNow && d<PASS_DIST){
        const h = this.holder;
        if(h===a && !(a.noTag===b && a.noTagT>0)) { this._pass(a,b); continue; }
        if(h===b && !(b.noTag===a && b.noTagT>0)) { this._pass(b,a); continue; }
      }
      if(d<R_PLAYER*2 && d>1e-4 && Math.abs(a.y-b.y)<0.6){
        const push = (R_PLAYER*2-d)/2, nx=dx/d, nz=dz/d;
        a.pos.x-=nx*push; a.pos.z-=nz*push; b.pos.x+=nx*push; b.pos.z+=nz*push;
        this._collide(a); this._collide(b);
      }
    }
    if(this.ball) this._stepBall(dt);
  }

  // ---------- Geister-Rache (K1) ----------
  _werdeGeist(p){
    p.body.rotation.set(0, p.face, 0); p.vel.set(0,0,0); p.y = 0;
    p.geist = { cd:1.5, h:GEIST_H, vh:0, ziel:V(0,0,0), t:0, mats:geisterLook(p.c.root) };
    p.c.show(); p.stats.eis = 0;
    p.chip.classList.remove('hot'); p.tag.textContent = '👻 ' + p.m.name; p.tag.classList.remove('hot');
    this._sparkle(V(p.pos.x, 2, p.pos.z), '#9fe8ff', 14, 0.9);
    if(hier0(p)){
      this.camYaw = Math.atan2(-p.pos.x, -p.pos.z); this._head = null;
      this._banner('Du bist ein Geist!', istTouch() ? 'Knopf unten: Eispfütze legen' : `${geistFlugText()}. ${geistAktionText()}: Eispfütze legen`, 3200);
      if(istTouch()) this.geistBar?.knoepfe([['❄️ Eispfütze', ()=>this._legEis(p)]]);
    } else if(p.m.human===1) this._banner(`${p.m.name} ist ein Geist!`, `${geistFlugText(1)}. ${geistAktionText(1)}: Eispfütze legen`, 3200);
  }
  _legEis(p){
    const g = p.geist; if(!g || g.cd>0 || !['play','pause'].includes(this.phase) || this.pfuetzen.length>=6) return;
    g.cd = EIS_CD;
    const grp = new THREE.Group(); grp.position.set(p.pos.x, 0.045 + Math.random()*0.01, p.pos.z);
    const a = new THREE.Mesh(this._eisGeo || (this._eisGeo = new THREE.CircleGeometry(EIS_R, 40)), new THREE.MeshStandardMaterial({ color:'#bfeeff', roughness:0.05, metalness:0.25, emissive:'#3fb8ff', emissiveIntensity:0.35, transparent:true, opacity:0.62, depthWrite:false }));
    const r = new THREE.Mesh(this._eisRing || (this._eisRing = new THREE.RingGeometry(EIS_R-0.1, EIS_R, 40)), new THREE.MeshBasicMaterial({ color:new THREE.Color(p.m.color).lerp(new THREE.Color('#ffffff'),0.4).multiplyScalar(1.8), transparent:true, opacity:0.9, depthWrite:false }));
    r.position.z = 0.004; grp.add(a, r); grp.rotation.x = -Math.PI/2; grp.scale.setScalar(0.01); this.scene.add(grp);
    this.pfuetzen.push({ x:p.pos.x, z:p.pos.z, t:0, von:p, grp, mats:[a.material, r.material], opfer:new Set() });
    this.sfx.tone(1700, 0.35, { type:'sine', vol:0.1, slide:0.35 }); this._sparkle(V(p.pos.x, 0.3, p.pos.z), '#bfeeff', 10, 0.7);
  }
  _eisWeg(e){ e.grp.parent?.remove(e.grp); e.mats.forEach(m=>m.dispose()); }
  _aufEis(p){
    for(const e of this.pfuetzen) if(e.t>EIS_REIF && Math.hypot(p.pos.x-e.x, p.pos.z-e.z) < EIS_R){
      if(!e.opfer.has(p) && p.vel.lengthSq()>9){ e.opfer.add(p); e.von.stats.eis = (e.von.stats.eis||0)+1; this.sfx.tone(900, 0.25, { type:'triangle', vol:0.08, slide:1.8 }); if(hier0(p)) this._banner('Rutschig!', `Eis von ${e.von.m.name}`, 900); }
      return true;
    }
    return false;
  }
  _geistEingabe(p){
    const set = p.m.human, tipp = set===0 && (this.mouse.click || this.touch.dash || this.touch.thr), G = geistTasten(this.keys, set, this.players.some(o=>o.m.human===1));
    return { ...this._humanInput(p), dash:tipp || G.aktion, hoch:G.hoch };
  }
  _stepGeister(dt){
    for(let i=this.pfuetzen.length-1;i>=0;i--){
      const e = this.pfuetzen[i]; e.t += dt;
      const auf = Math.min(1, e.t/EIS_REIF), ab = Math.min(1, Math.max(0, EIS_T - e.t)/0.7);
      e.grp.scale.setScalar(Math.max(0.01, auf*(0.6+0.4*ab))); e.mats[0].opacity = 0.62*ab; e.mats[1].opacity = 0.9*ab;
      if(e.t>=EIS_T){ this._eisWeg(e); this.pfuetzen.splice(i,1); }
    }
    for(const p of this.players){
      const g = p.geist; if(!g) continue;
      g.t += dt; g.cd -= dt;
      let inp, hoch = 0;
      if(p.bot){
        // Bot-Geist: kreist um Leute, die gerade jagen oder flüchten, und legt ihnen Eis vor die Füße
        if(g.t>(g.neu||0)){ g.neu = g.t + 1.2 + Math.random()*1.5; const l = this._alive(), o = l[(Math.random()*l.length)|0]; g.opfer = o; g.off = (Math.random()-0.5)*4; }
        const o = g.opfer?.alive ? g.opfer : null;
        if(o) g.ziel.set(o.pos.x + o.vel.x*0.6 + g.off, 0, o.pos.z + o.vel.z*0.6 + g.off*0.5);
        const dx = g.ziel.x-p.pos.x, dz = g.ziel.z-p.pos.z, l = Math.hypot(dx,dz); inp = l>0.6 ? { x:dx/l*0.75, z:dz/l*0.75 } : { x:0, z:0 };
        if(l<2 && g.cd<-1.5 && Math.random()<dt*0.8) inp.dash = true;
      } else { inp = this._geistEingabe(p); hoch = inp.hoch; }
      const k = 1 - Math.exp(-dt*5);
      p.vel.x += (inp.x*GEIST_SPEED - p.vel.x)*k; p.vel.z += (inp.z*GEIST_SPEED - p.vel.z)*k;
      p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt;
      g.vh += (hoch*7 - g.vh)*k; g.h = THREE.MathUtils.clamp(g.h + g.vh*dt, GEIST_HMIN, GEIST_HMAX);
      const d = Math.hypot(p.pos.x, p.pos.z), m = R_ARENA-1; if(d>m){ p.pos.x *= m/d; p.pos.z *= m/d; }
      if(inp.dash) this._legEis(p);
      if(p.vel.lengthSq()>0.6) p.face = Math.atan2(p.vel.x, p.vel.z);
      let dr = p.face - p.body.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); p.body.rotation.y += dr*Math.min(1, dt*8);
      p.body.rotation.x = Math.min(0.5, Math.hypot(p.vel.x,p.vel.z)*0.05); p.body.rotation.z = 0;
      p.body.position.set(p.pos.x, g.h*Math.min(1, g.t*1.5) + Math.sin(this.t*2.4 + p.pos.x)*0.18, p.pos.z);
      p.ring.visible = true; p.ring.position.set(p.pos.x, 0.05, p.pos.z); p.ring.material.opacity = 0.35;
      if(hier0(p) && this.phase!=='end') this.geistBar?.zeige('👻 Geist', g.cd>0 ? 'Eispfütze lädt …' : (istTouch() ? 'Eispfütze bereit!' : `${geistAktionText()}: Eispfütze legen · ${geistFlugText()}`), 1 - g.cd/EIS_CD);
    }
  }
  /** Leuchtender Umriss einer Figur (für den Stromausfall): jedes Teil bekommt eine leicht aufgeblähte Rückseite in Spielerfarbe */
  _umriss(p){
    p.umriss?.forEach(m=>m.parent?.remove(m));
    p.umriss = []; p.umrissKey = p.c.root.children.length;
    const mat = this._umrissMat?.[p.m.color] || ((this._umrissMat ||= {})[p.m.color] = (()=>{
      const m = new THREE.MeshBasicMaterial({ color:new THREE.Color(p.m.color).multiplyScalar(1.8), side:THREE.BackSide, fog:false });
      m.onBeforeCompile = sh=>{ sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed += normalize(normal) * 0.035;'); };
      return m;
    })());
    const teile = [];
    p.c.root.traverse(o=>{ if(o.isMesh && o.visible && !o.userData.umriss && o.geometry?.attributes?.normal) teile.push(o); });
    for(const o of teile){
      const u = new THREE.Mesh(o.geometry, mat); u.userData.umriss = true; u.visible = false; u.castShadow = false; u.renderOrder = -1;
      o.add(u); p.umriss.push(u);
    }
  }

  /** Stromausfall (K3) und Panik-Rand (K5) */
  _stimmung(dt){
    const me = this.players.find(q=>q.m.human===0), h = this.holder;
    const lp = this.ball ? this.ball.pos : h ? h.pos : null;
    if(!this.podium) this.arena.dunkel(this.variant==='dunkel' && this.phase!=='intro' && this.phase!=='end' ? 1 : 0, dt, lp, me ? me.pos : null);
    // Stromausfall: Spieler nur als leuchtende Umrisse, keine Ringe und Namen
    const dk = this.variant==='dunkel' ? this.arena.dunkel.wert() : 0, dunkelSicht = dk>0.5;
    if(this.variant==='dunkel'){
      for(const p of this.players){
        if(!p.umriss || p.umrissKey!==p.c.root.children.length) this._umriss(p);
        p.umriss?.forEach(m=>{ m.visible = dunkelSicht && (p.alive || p.geist); });
        if(dunkelSicht){ p.ring.visible = false; p.tag.style.opacity = 0; }
      }
      if(dunkelSicht) this.hotRing.visible = false;
    }
    let o = 0;
    if(h && h===me && this.phase==='play' && neu('K5')){ const m = this._mood(); this._randPh += dt*[3,5,9,15][m]; o = [0.1,0.2,0.36,0.55][m]*(0.55 + 0.45*Math.sin(this._randPh))*(getFx().lights ? 1 : 0.5); }
    if(this.rand) this.rand.style.opacity = o.toFixed(3);
  }

  // ---------- Werfen ----------
  _throw(p, inp){
    let dx = inp.aim ? inp.aim.x : inp.x, dz = inp.aim ? inp.aim.z : inp.z;
    if(Math.hypot(dx,dz) < 0.2){ dx = Math.sin(p.face); dz = Math.cos(p.face); }
    const l = Math.hypot(dx,dz); dx/=l; dz/=l;
    p.canThrow = false; p.face = Math.atan2(dx, dz); this.throws = (this.throws||0)+1;
    p.stats.throws++;
    this.ball = { owner:p, mode:'fly', t:0, y:2.3, vy:THROW_VY*(this.variant==='float' ? 1.3 : 1), pos:V(p.pos.x+dx*0.6, 0, p.pos.z+dz*0.6), vel:V(dx*THROW_SPEED, 0, dz*THROW_SPEED) };
    this.potatoFly = null;
    this.sfx.toss();
    p.c.wave?.();
  }
  _stepBall(dt){
    const b = this.ball; b.t += dt;
    b.pos.addScaledVector(b.vel, dt);
    if(b.mode==='fly'){
      b.vy -= BALL_G*(this.variant==='float' ? 0.4 : 1)*dt; b.y += b.vy*dt;
      // Zielhilfe: leicht zum nächsten Gegner im Kegel lenken (nicht jeder Wurf trifft, aber knapp daneben reicht)
      const sp = Math.hypot(b.vel.x, b.vel.z);
      if(sp>1){
        const va = Math.atan2(b.vel.z, b.vel.x); let best=null, bs=1e9;
        for(const o of this.players){
          if(!o.alive || o===b.owner) continue;
          const dx=o.pos.x-b.pos.x, dz=o.pos.z-b.pos.z, d=Math.hypot(dx,dz); if(d>MAGNET_RANGE || d<0.1) continue;
          let da = Math.atan2(dz,dx)-va; da = Math.atan2(Math.sin(da),Math.cos(da));
          if(Math.abs(da)>MAGNET_ANGLE) continue;
          const sc = Math.abs(da)*6 + d*0.2; if(sc>=bs) continue;
          // keine Gegner hinter Wänden oder Säulen anvisieren
          this._bp = this._bp || V(0,0,0); this._bp.set(b.pos.x, 0, b.pos.z);
          if(!this._clear(this._bp, o.pos)) continue;
          bs=sc; best={ da };
        }
        if(best){ const turn = Math.sign(best.da)*Math.min(Math.abs(best.da), MAGNET_TURN*dt); const na = va+turn; b.vel.x = Math.cos(na)*sp; b.vel.z = Math.sin(na)*sp; }
      }
      if(b.y <= BALL_R){ b.y = BALL_R; b.mode = 'ground'; b.vel.multiplyScalar(0.55); this.sfx.thud(); this._sparkle(V(b.pos.x,0,b.pos.z), '#c98a45', 6); }
    } else b.vel.multiplyScalar(Math.exp(-dt*1.6));
    // abprallen an Wänden, Säulen und am Rand
    if(b.y < WALL_H + 0.3){
      for(const w of this.L.walls){
        const hx = w.hx+BALL_R, hz = w.hz+BALL_R, ox = hx-Math.abs(b.pos.x-w.x), oz = hz-Math.abs(b.pos.z-w.z);
        if(ox>0 && oz>0){
          if(ox<oz){ b.pos.x = w.x + Math.sign(b.pos.x-w.x||1)*hx; b.vel.x *= -0.6; } else { b.pos.z = w.z + Math.sign(b.pos.z-w.z||1)*hz; b.vel.z *= -0.6; }
          this.sfx.thud();
        }
      }
      for(const c of this.L.posts){
        const dx=b.pos.x-c.x, dz=b.pos.z-c.z, d=Math.hypot(dx,dz), m=c.r+BALL_R;
        if(d<m && d>1e-5){ const nx=dx/d, nz=dz/d; b.pos.x=c.x+nx*m; b.pos.z=c.z+nz*m; const vn=b.vel.x*nx+b.vel.z*nz; if(vn<0){ b.vel.x-=1.6*vn*nx; b.vel.z-=1.6*vn*nz; } this.sfx.thud(); }
      }
    }
    const d = Math.hypot(b.pos.x,b.pos.z), max = this.rMax-0.5;
    if(d>max){ const nx=b.pos.x/d, nz=b.pos.z/d; b.pos.x=nx*max; b.pos.z=nz*max; const vn=b.vel.x*nx+b.vel.z*nz; if(vn>0){ b.vel.x-=1.6*vn*nx; b.vel.z-=1.6*vn*nz; } }
    // Treffer, Wegkicken, Wiederaufheben
    const owner = b.owner;
    for(const o of this.players){
      if(!o.alive) continue;
      const hd = Math.hypot(o.pos.x-b.pos.x, o.pos.z-b.pos.z);
      if(o===owner){
        if(b.t>0.35 && hd < CATCH_DIST && b.y < o.y+2.6){
          this.ball = null; this.potatoFly = { from:V(b.pos.x,b.y,b.pos.z), t:0 }; this.sfx.pass();
          return;
        }
        continue;
      }
      if(b.mode==='fly' && hd < CATCH_DIST && b.y < o.y+2.4){
        // Treffer! Der Getroffene hat jetzt die Kartoffel
        const from = V(b.pos.x, b.y, b.pos.z);
        this._pass(owner, o); this.hits = (this.hits||0)+1; owner.stats.hits++;
        if(Math.random()<0.35) announceOne(['Volltreffer!','Was für ein Wurf!','Treffer!']);
        this.potatoFly = { from, t:0 };
        this._banner('Treffer!', `${owner.m.name} → ${o.m.name}`, 1000);
        return;
      }
      if(b.mode==='ground' && hd < R_PLAYER+BALL_R+0.15){
        // Andere können die liegende Kartoffel wegkicken
        const kx = b.pos.x-o.pos.x, kz = b.pos.z-o.pos.z, kl = Math.hypot(kx,kz)||1;
        b.vel.set(kx/kl*KICK, 0, kz/kl*KICK); b.pos.x = o.pos.x + kx/kl*(R_PLAYER+BALL_R+0.2); b.pos.z = o.pos.z + kz/kl*(R_PLAYER+BALL_R+0.2);
        this.sfx.thud();
      }
    }
  }
  /** Freie Sicht zwischen zwei Punkten (keine Wand, keine Säule dazwischen)? */
  _clear(a, b){
    const n = Math.ceil(a.distanceTo(b)/0.5);
    for(let i=1;i<n;i++){
      const x = a.x+(b.x-a.x)*i/n, z = a.z+(b.z-a.z)*i/n;
      for(const w of this.L.walls) if(Math.abs(x-w.x)<w.hx+0.3 && Math.abs(z-w.z)<w.hz+0.3) return false;
      for(const c of this.L.posts) if(Math.hypot(x-c.x,z-c.z)<c.r+0.3) return false;
    }
    return true;
  }

  _collide(p){
    const r = R_PLAYER;
    const over = h=>p.y > h + 0.05;   // im Sprung über Wände hinweg
    for(const w of this.L.walls){
      if(over(WALL_H)) continue;
      const cx = Math.max(w.x-w.hx, Math.min(p.pos.x, w.x+w.hx)), cz = Math.max(w.z-w.hz, Math.min(p.pos.z, w.z+w.hz));
      let dx = p.pos.x-cx, dz = p.pos.z-cz; const d = Math.hypot(dx,dz);
      if(d<r){
        if(d<1e-5){ // Mittelpunkt in der Wand: zur nächsten Seite raus
          const ox = w.hx-Math.abs(p.pos.x-w.x), oz = w.hz-Math.abs(p.pos.z-w.z);
          if(ox<oz) p.pos.x = w.x + Math.sign(p.pos.x-w.x||1)*(w.hx+r); else p.pos.z = w.z + Math.sign(p.pos.z-w.z||1)*(w.hz+r);
        } else { dx/=d; dz/=d; p.pos.x = cx+dx*r; p.pos.z = cz+dz*r; const vn = p.vel.x*dx+p.vel.z*dz; if(vn<0){ p.vel.x-=vn*dx; p.vel.z-=vn*dz; } }
      }
    }
    for(const c of this.L.posts){
      if(over(c.r>1.5 ? WALL_H+0.6 : WALL_H)) continue;
      const dx=p.pos.x-c.x, dz=p.pos.z-c.z, d=Math.hypot(dx,dz), m=c.r+r;
      if(d<m){ const nx=d>1e-5?dx/d:1, nz=d>1e-5?dz/d:0; p.pos.x=c.x+nx*m; p.pos.z=c.z+nz*m; const vn=p.vel.x*nx+p.vel.z*nz; if(vn<0){ p.vel.x-=vn*nx; p.vel.z-=vn*nz; } }
    }
    const d = Math.hypot(p.pos.x, p.pos.z), max = this.rMax - r - 0.1;
    if(d>max){ const nx=p.pos.x/d, nz=p.pos.z/d; p.pos.x=nx*max; p.pos.z=nz*max; const vn=p.vel.x*nx+p.vel.z*nz; if(vn>0){ p.vel.x-=vn*nx; p.vel.z-=vn*nz; } }
  }

  // ---------- Darstellung ----------
  /** Kräftige Laufbewegung über die Gelenke legen (die Skin-Animation „Laufen“ ist zu dezent fürs schnelle Rennen). */
  _runPose(p){
    const a = p.runAmt; if(a<0.01) return;
    let J = p.joints;
    if(!J || !J.LegL || !J.LegL.parent){
      J = p.joints = {};
      p.c.root.traverse(o=>{ if(/^(LegL|LegR|ArmL|ArmR|Spine|Hips)$/.test(o.name) && !J[o.name]) J[o.name]=o; });
      if(!J.LegL) return;
    }
    const s = Math.sin(p.stepPh*Math.PI*2), L = THREE.MathUtils.lerp;
    J.LegL.rotation.x = L(J.LegL.rotation.x,  s*1.0, a);
    J.LegR.rotation.x = L(J.LegR.rotation.x, -s*1.0, a);
    if(J.ArmL) J.ArmL.rotation.x = L(J.ArmL.rotation.x, -s*0.9, a);
    if(J.ArmR) J.ArmR.rotation.x = L(J.ArmR.rotation.x,  s*0.9, a);
    if(J.Spine) J.Spine.rotation.y = L(J.Spine.rotation.y, s*0.15, a);
  }

  _updateVisuals(dt){
    const t = this.t;
    for(const p of this.players){
      p.c.update(t, dt);
      if(!p.alive) continue;
      p.body.position.set(p.pos.x, p.y, p.pos.z);
      // sanft drehen
      let d = p.face - p.body.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
      p.body.rotation.y += d*Math.min(1, dt*14);
      // Laufanimation passend zum Tempo: ein Schrittzyklus der Skins (0,72 s) trägt bei dieser Größe ca. 2,6 m/s → sonst rutschen die Füße
      // Laufen sichtbar machen: Animation im Takt des Tempos, dazu Federn bei jedem Schritt, Vorlage und leichtes Wiegen.
      // Von hinten/oben sieht man die Beine kaum, deshalb trägt die Körperbewegung viel zum Laufgefühl bei.
      const v = Math.hypot(p.vel.x, p.vel.z);
      if(this.phase!=='end') p.c.run(p.moving, THREE.MathUtils.clamp(v/2.6, 0.7, 3));
      p.runAmt = THREE.MathUtils.lerp(p.runAmt||0, p.moving && p.y<=0.01 ? Math.min(1, v/3.5) : 0, Math.min(1, dt*12));
      const prevPh = p.stepPh||0;
      p.stepPh = prevPh + v*dt/STRIDE;                                  // Schrittzyklen nach zurückgelegtem Weg → Füße rutschen nicht
      this._runPose(p);
      const bounce = Math.abs(Math.sin(p.stepPh*Math.PI*2)) * 0.18 * p.runAmt;
      p.body.position.y = p.y + bounce;
      p.body.rotation.x = 0.14 * p.runAmt;                                 // nach vorn lehnen
      // Staubwölkchen bei jedem Schritt
      if(p.runAmt>0.5 && Math.floor(prevPh*2) !== Math.floor(p.stepPh*2)) this._dust(p);
      p.ring.visible = true; p.ring.position.set(p.pos.x, 0.04, p.pos.z);
      // Speed-Boost: Ring leuchtet grün
      p.ring.material.color.set(p.boostT>0 ? '#5dffa8' : p.m.color).multiplyScalar(2.2);
      p.body.rotation.z = p.stunT>0 ? Math.sin(t*40)*0.12 : Math.sin(p.stepPh*Math.PI*2)*0.07*p.runAmt;
    }
    // Kartoffel
    const h = this.holder, P = this.potato;
    if(h && P.group.visible){
      const eigen = neu('K2') && h.m.human===0 && !this.ball && this._thirdActive() ? 1 : 0;
      this._eigen = (this._eigen||0) + (eigen - (this._eigen||0))*Math.min(1, dt*8);
      const target = this._v.set(h.pos.x, h.y + 2.9 + this._eigen*0.75 + Math.sin(t*6)*0.08, h.pos.z);
      if(this.ball){
        P.group.position.set(this.ball.pos.x, this.ball.y + 0.2, this.ball.pos.z);
      } else if(this.potatoFly && this.potatoFly.t<1){
        const f = this.potatoFly; f.t = Math.min(1, f.t + dt/0.28);
        P.group.position.lerpVectors(f.from, target, f.t); P.group.position.y += Math.sin(f.t*Math.PI)*1.6;
      } else P.group.position.copy(target);
      const u = 1 - Math.max(0,this.fuse)/this.fuseMax;
      const mood = this._mood();
      this._blink = Math.max(0, (this._blink||0) - dt);
      const pulse = this._blink>0 ? 1 : 0;
      const M = MOODS[mood];
      if(P._mood!==mood){ P._mood = mood; P.mat.color.set(M.body); P.mat.emissive.setRGB(M.glow[0]/3, M.glow[1]/3, M.glow[2]/3); }
      P.mat.emissiveIntensity = (0.6 + mood*0.5) * (0.75 + pulse*0.6);
      P.halo.material.opacity = mood*0.03 + pulse*(0.1+mood*0.06);
      P.halo.material.color.setRGB(M.glow[0], M.glow[1], M.glow[2]);
      P.group.scale.setScalar((1.6 - this._eigen*0.75)*(1 + pulse*0.1 + mood*0.06));
      // Gesicht schaut zur Kamera, bei Panik zittert die Kartoffel
      const cam = this._cam;
      if(cam){ const want = Math.atan2(cam.position.x-P.group.position.x, cam.position.z-P.group.position.z); let d = want-P.group.rotation.y; d = Math.atan2(Math.sin(d),Math.cos(d)); P.group.rotation.y += d*Math.min(1, dt*8); }
      const shakeAmt = mood===3 ? 0.12 : mood===2 ? 0.04 : 0;
      P.spin.rotation.set((Math.random()-0.5)*shakeAmt, (Math.random()-0.5)*shakeAmt, Math.sin(t*(3+mood*4))*0.08 + (Math.random()-0.5)*shakeAmt);
      P.blinkT = (P.blinkT ?? 2) - dt; const blink = P.blinkT < 0.12; if(P.blinkT<0) P.blinkT = 1.5 + Math.random()*2.5;
      P.drawFace(mood, blink, Math.floor(t*12));
      P.spark.scale.setScalar((0.8 + Math.random()*0.7) * (1 + mood*0.25));
      // Warn-Hologramm ab „schwitzt“
      P.warn.material.opacity = mood>=2 ? (0.55 + Math.sin(t*(mood===3?22:10))*0.35) : 0;
      if(cam) P.warn.lookAt(cam.position);
      // Rauch und starke Funken kurz vor dem Knall
      if(mood===3){ if(Math.random()<dt*18) this._sparkle(P.group.position.clone().add(V((Math.random()-0.5)*0.8, 0.4, (Math.random()-0.5)*0.8)), '#ffd060', 2, 0.5); if(Math.random()<dt*7) this._smoke(P.group.position); }
      this.hotRing.visible = true; this.hotRing.position.set(h.pos.x, 0.05, h.pos.z);
      this.hotRing.scale.setScalar(1 + Math.sin(t*10)*0.08 + pulse*0.2);
      // kleine Funken an der Lunte
      if(Math.random()<dt*25) this._sparkle(P.group.position.clone().add(V(0.1,0.65,0)), '#ffcc55', 1, 0.6);
      // Wurf-Pfeil
      const canThrow = !this.ball && h.canThrow && h.throwWait<=0 && this.phase==='play';
      this.aimArrow.visible = canThrow;
      let af = h.face;
      if(h.m.human===0 && h._aim) af = Math.atan2(h._aim.x, h._aim.z);
      if(canThrow){ this.aimArrow.position.set(h.pos.x + Math.sin(af)*1.7, 0.07, h.pos.z + Math.cos(af)*1.7); this.aimArrow.rotation.y = af; this.aimArrow.material.opacity = 0.6 + Math.sin(t*8)*0.25; }
      // Anzeige oben
      if(this.phase==='play'){
        const human = h.m.human!=null;
        if(this.ball && this.ball.mode==='fly') this._status(`🥔 Die Kartoffel fliegt …`);
        else if(this.ball) this._status(human ? '🏃 Daneben! Hol dir deine Kartoffel zurück!' : `🥔 ${h.m.name} hat daneben geworfen – kickt sie weg!`);
        else if(human && canThrow) this._status(`🥔 Du hast die Kartoffel! ${matchMedia('(pointer:coarse)').matches ? 'WURF-Knopf' : (h.m.human===1 ? 'Rechte Umschalttaste' : 'Linksklick')} = werfen`);
        else this._status(`🥔 ${h.m.name} hat die Kartoffel!`);
      }
      if(this.hud?.thr){ const me = this.players.find(q=>q.m.human===0); this.hud.thr.classList.toggle('on', !!me && me===h && canThrow); }
    } else { this.hotRing.visible = false; this.aimArrow.visible = false; }

    // HUD: Namensschilder und Chips
    if(this.hud && this._cam){
      for(const p of this.players){
        if(!p.alive && !p.geist){ p.tag.style.opacity = 0; p.chip.classList.remove('hot'); continue; }
        this._w.set(p.pos.x, p.geist ? p.body.position.y + 2.8 : p.y + (h===p ? 5.0 : 2.8), p.pos.z).project(this._cam);
        p.tag.style.left = ((this._w.x+1)/2*innerWidth)+'px'; p.tag.style.top = ((1-this._w.y)/2*innerHeight)+'px';
        p.tag.style.opacity = (this.phase==='intro' && this.phaseT<1) || this._w.z>1 ? 0 : this._ego===p ? 0 : p.geist ? (p.m.human===0 ? 0 : 0.6) : 1;
        p.tag.classList.toggle('hot', h===p); p.chip.classList.toggle('hot', h===p);
      }
      const me = this.players.find(p=>p.m.human===0);
      if(this.hud.dash && me) this.hud.dash.style.setProperty('--p', Math.max(0, Math.min(1, 1 - me.dashCd/DASH_CD)));
    }

    // Effekte
    this.flash.intensity *= Math.exp(-dt*6);
    for(let i=this.fx.length-1;i>=0;i--){ const f=this.fx[i]; f.t+=dt; if(f.update(f, dt)===false || f.t>f.life){ f.obj.parent?.remove(f.obj); f.dispose?.(); this.fx.splice(i,1); } }
  }

  _updateCamera(dt, camera){
    this._cam = camera;
    if(this._thirdActive()){ this._thirdCamera(dt, camera); return; }
    // Nur mit zwei Menschen am selben Gerät: gemeinsame Kamera, die beide zeigt
    this._ego = null;
    if(Math.abs(camera.fov-40)>0.01){ camera.fov = 40; camera.updateProjectionMatrix(); }
    // Kamera folgt der eigenen Figur (bei 2 Spielern am Gerät: der Mitte zwischen beiden),
    // aber nur so weit, dass die ganze Arena immer im Bild bleibt. Abstand wird passend zum Bildformat berechnet.
    const mine = this.players.filter(p=>p.m.human!=null && (p.alive || p.geist));
    const follow = mine.length ? mine : this.players.filter(p=>p.m.human!=null);
    let fx=0, fz=0;
    if(follow.length){ follow.forEach(p=>{ fx+=p.pos.x; fz+=p.pos.z; }); fx/=follow.length; fz/=follow.length; }
    const FOLLOW = 0.4;   // wie stark die Kamera mitgeht (0 = feste Mitte, 1 = Figur genau in der Mitte)
    const want = this._look || (this._look = V(0,0,0));
    want.set(fx*FOLLOW, 0, fz*FOLLOW);
    const dir = this._camDir || (this._camDir = V(0, 0.93, 0.36).normalize());
    const fit = this._fit(camera, want, dir);
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.6) : 0;
    const pos = V(0,0,0).copy(fit.look).addScaledVector(dir, fit.dist * (1 + intro*0.6));
    const k = 1 - Math.exp(-dt*4);
    this.camPos.lerp(pos, k); this.camLook.lerp(fit.look, k);
    camera.position.copy(this.camPos); camera.lookAt(this.camLook);
    if(this.shake>0 && getFx().shake){ this.shake = Math.max(0, this.shake - dt*1.4); const s = this.shake*this.shake*0.9; camera.position.x += (Math.random()-0.5)*s; camera.position.y += (Math.random()-0.5)*s; }
  }
  /** Third Person: Kamera hinter der eigenen Figur, Maus dreht. Auf dem Handy dreht sie langsam hinter die Laufrichtung. */
  _thirdCamera(dt, camera){
    let me = this.players.find(q=>q.m.human===0); if(!me) return;
    // Zuschauer: wer raus ist, schaut dem Kartoffelträger über die Schulter
    if(!me.alive && !me.geist && !(neu('K1') && this.phase!=='end')){ me = this.holder || this._alive()[0] || me; if(!this._specShown){ this._specShown = true; this._banner('Zuschauer', 'Du bist raus – die Kamera folgt der Kartoffel', 1800); } }
    if((matchMedia('(pointer:coarse)').matches || (!this.players.find(q=>q.m.human===0).alive && !me.geist)) && me.moving){ let d = me.face - this.camYaw; d = Math.atan2(Math.sin(d),Math.cos(d)); this.camYaw += d*Math.min(1, dt*1.8); }
    // Ohne gefangenen Zeiger: steht die Maus am linken/rechten Bildrand, dreht die Kamera weiter
    if(!document.pointerLockElement && this.mouse?.inside && !matchMedia('(pointer:coarse)').matches){
      const e = Math.abs(this.mouse.x) - 0.85;
      if(e>0) this.camYaw -= Math.sign(this.mouse.x) * Math.min(1, e/0.15) * 2.4 * dt;
    }
    // Nur der Mitlauf-Punkt wird geglättet. Drehung kommt direkt von der Maus, damit das Umschauen sofort reagiert.
    const head = this._head || (this._head = V(me.pos.x, (me.geist ? me.body.position.y+0.9 : me.y+1.9), me.pos.z));
    const kh = 1 - Math.exp(-dt*14);
    head.x += (me.pos.x-head.x)*kh; head.z += (me.pos.z-head.z)*kh; head.y += ((me.geist ? me.body.position.y+0.9 : me.y+1.9)-head.y)*kh;
    // über die Schulter, damit Figur und Kartoffel nicht die Sicht verdecken; Abstand kommt vom Mausrad
    const f = this._camFwd(), d = this.zoom.update(dt), pos = this._tp || (this._tp = V(0,0,0)), look = this._tl || (this._tl = V(0,0,0));
    this.zoom.zeigen(me.body); this._ego = this.zoom.ego ? me : null; if(this._ego && !me.moving && me.m.human===0) me.face = this.camYaw;
    hinterKopf(this.zoom, { kopf:head, f, pitch:this.camPitch, seite:0.9, pos, look });
    const r = Math.hypot(pos.x,pos.z), rc = this.rMax + 1.5 + Math.max(0, d-6.2)*1.2; if(r > rc){ pos.x *= rc/r; pos.z *= rc/r; }
    if(pos.y < 0.8) pos.y = 0.8;
    const intro = this.phase==='intro' ? Math.max(0, 1 - this.phaseT/2.6) : 0;
    camera.position.copy(pos); camera.position.y += intro*12;
    camera.lookAt(look);
    this.camPos.copy(camera.position); this.camLook.copy(look);
    if(Math.abs(camera.fov-62)>0.01){ camera.fov = 62; camera.updateProjectionMatrix(); }
    if(this.shake>0 && getFx().shake){ this.shake = Math.max(0, this.shake - dt*1.4); const s = this.shake*this.shake*0.6; camera.position.x += (Math.random()-0.5)*s; camera.position.y += (Math.random()-0.5)*s; }
  }
  /** Sucht Blickpunkt und kleinsten Abstand, bei dem der ganze Arena-Rand ins Bild passt (oben Platz für die Anzeige). */
  _fit(camera, want, dir){
    const c = this._fitCam || (this._fitCam = new THREE.PerspectiveCamera());
    c.fov = 40; c.aspect = camera.aspect || 1.6; c.near = 0.1; c.far = 500; c.updateProjectionMatrix();
    // Finale: Kamera rückt näher, weil nur noch der kleinere Ring ins Bild muss
    if(!this._rimPts || Math.abs(this._rimR - this.rMax) > 0.25){ this._rimR = this.rMax; this._rimPts = []; for(let i=0;i<32;i++){ const a=i/32*Math.PI*2; for(const y of [0, 2.6]) this._rimPts.push(V(Math.cos(a)*(this.rMax+0.6), y, Math.sin(a)*(this.rMax+0.6))); } }
    const top = innerWidth < 700 ? 0.58 : 0.7, bottom = -0.97, side = 0.98;   // oben: Titel und Spielerliste
    const look = want.clone(), v = this._w;
    const measure = d=>{
      c.position.copy(look).addScaledVector(dir, d); c.lookAt(look); c.updateMatrixWorld();
      let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
      for(const p of this._rimPts){ v.copy(p).project(c); x0=Math.min(x0,v.x); x1=Math.max(x1,v.x); y0=Math.min(y0,v.y); y1=Math.max(y1,v.y); }
      return { x0,x1,y0,y1 };
    };
    let dist = 40;
    for(let pass=0; pass<4; pass++){
      // Abstand: kleinster, bei dem es passt (Halbierungssuche)
      let lo = 12, hi = 220;
      for(let i=0;i<16;i++){ const m=(lo+hi)/2, b=measure(m); const ok = b.x0>=-side && b.x1<=side && b.y0>=bottom && b.y1<=top && (b.y1-b.y0)<=top-bottom; if(ok) hi=m; else lo=m; }
      dist = hi;
      // Bild senkrecht in den freien Bereich schieben: Blickpunkt in z verschieben
      const b = measure(dist), mid = (b.y0+b.y1)/2, target = (bottom+top)/2;
      const err = mid - target;
      if(Math.abs(err) < 0.01) break;
      const ref = this._v.copy(look).project(c).y; const ref2 = this._v.copy(look).add(V(0,0,1)).project(c).y; // NDC pro Meter
      const per = ref2 - ref; if(Math.abs(per)<1e-5) break;
      look.z += err/per;
    }
    return { look, dist };
  }

  // ---------- Effekte ----------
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
  _smoke(pos){
    const m = new THREE.Mesh(this._dustGeo || (this._dustGeo = new THREE.SphereGeometry(0.16, 8, 6)), new THREE.MeshBasicMaterial({ color:'#5a5058', transparent:true, opacity:0.6, depthWrite:false }));
    m.position.set(pos.x+(Math.random()-0.5)*0.4, pos.y+0.6, pos.z+(Math.random()-0.5)*0.4); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.9, update:(f,dt)=>{ const u=f.t/f.life; m.scale.setScalar(1+u*3); m.position.y += dt*1.4; m.material.opacity = 0.6*(1-u); }, dispose:()=>m.material.dispose() });
  }
  _dust(p){
    if(this.variant==='dunkel' && this.arena.dunkel.wert()>0.5) return;   // im Stromausfall keine Staubwolken
    if(!this._dustGeo){ this._dustGeo = new THREE.SphereGeometry(0.16, 8, 6); }
    const m = new THREE.Mesh(this._dustGeo, new THREE.MeshBasicMaterial({ color:'#e8e4f4', transparent:true, opacity:0.7, depthWrite:false }));
    const side = (Math.floor(p.stepPh*2)%2 ? 1 : -1)*0.2;
    m.position.set(p.pos.x - Math.sin(p.face)*0.3 + Math.cos(p.face)*side, 0.1, p.pos.z - Math.cos(p.face)*0.3 - Math.sin(p.face)*side);
    this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.45, update:(f,dt)=>{ const u=f.t/f.life; m.scale.setScalar(0.6+u*1.6); m.position.y += dt*0.6; m.material.opacity = 0.7*(1-u); }, dispose:()=>m.material.dispose() });
  }
  _trail(p){
    const m = new THREE.Mesh(new THREE.RingGeometry(0.3,0.6,24), new THREE.MeshBasicMaterial({ color:new THREE.Color(p.m.color).multiplyScalar(2), transparent:true, depthWrite:false }));
    m.rotation.x=-Math.PI/2; m.position.set(p.pos.x,0.06,p.pos.z); this.scene.add(m);
    this.fx.push({ obj:m, t:0, life:0.45, update:f=>{ const u=f.t/f.life; m.scale.setScalar(1+u*2.5); m.material.opacity=1-u; }, dispose:()=>{ m.geometry.dispose(); m.material.dispose(); } });
  }
  _boom(pos){
    // Feuerball, Druckwelle und Kartoffel-Stücke
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color:new THREE.Color(4,1.6,0.4), transparent:true, depthWrite:false }));
    ball.position.set(pos.x, 1.4, pos.z); this.scene.add(ball);
    this.fx.push({ obj:ball, t:0, life:0.6, update:f=>{ const u=f.t/f.life; ball.scale.setScalar(0.5+u*3.2); ball.material.opacity = 1-u; ball.material.color.setRGB(4-u*2, 1.6-u*1.2, 0.4); }, dispose:()=>{ ball.geometry.dispose(); ball.material.dispose(); } });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8,1.2,48), new THREE.MeshBasicMaterial({ color:new THREE.Color(3,1.2,0.4), transparent:true, depthWrite:false, side:THREE.DoubleSide }));
    ring.rotation.x=-Math.PI/2; ring.position.set(pos.x,0.08,pos.z); this.scene.add(ring);
    this.fx.push({ obj:ring, t:0, life:0.7, update:f=>{ const u=f.t/f.life; ring.scale.setScalar(1+u*5); ring.material.opacity=1-u; }, dispose:()=>{ ring.geometry.dispose(); ring.material.dispose(); } });
    this._sparkle(V(pos.x,1,pos.z), '#ff9a3d', 26, 1.1);
    this._sparkle(V(pos.x,1,pos.z), '#c98a45', 14, 1.3);
    // Rauchwolken
    const smokeMat = new THREE.MeshStandardMaterial({ color:'#cfc6e0', roughness:1, transparent:true });
    for(let i=0;i<7;i++){
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.6+Math.random()*0.4, 12, 8), smokeMat.clone());
      s.position.set(pos.x+(Math.random()-0.5)*1.5, 1+Math.random(), pos.z+(Math.random()-0.5)*1.5); this.scene.add(s);
      const v = V((Math.random()-0.5)*2, 1.5+Math.random(), (Math.random()-0.5)*2);
      this.fx.push({ obj:s, t:0, life:1.6, update:(f,dt)=>{ s.position.addScaledVector(v,dt); s.scale.setScalar(1+f.t*0.9); s.material.opacity = Math.max(0, 0.85-f.t/f.life); }, dispose:()=>{ s.geometry.dispose(); s.material.dispose(); } });
    }
  }
}
