// Das Spielbrett: eine riesige Glaskuppel mitten in der Stadt, darin eine 3D-Insel mit vier Themengebieten,
// getrennt von Flüssen, verbunden durch Brücken, mit der Drehscheibe in der Mitte.
import * as THREE from 'three';
import { buildCity } from './city.js';

// ---------- Maße ----------
export const BOARD_R = 50;          // halbe Kantenlänge der (abgerundet quadratischen) Insel
export const DOME_R = 80;           // Radius der Glaskuppel
export const DOME_SY = 0.72;        // Kuppel ist etwas flacher als eine Halbkugel
export const RING_R = 28;           // Rundweg durch alle Gebiete
export const HUB_R = 7;             // Insel der Drehscheibe
const HUB_WATER = 10.5;             // Wasserring um die Drehscheibe
export const START_R = 47;          // Startplätze in den Ecken
const HUB_Y = 1.5;

// Reihenfolge = Reihenfolge der Startgebiete (Spieler 1 → Gebiet 0, Spieler 2 → Gebiet 1 …)
export const AREAS = [
  { id:'western', name:'Goldgräber-Canyon', short:'Wilder Westen', sx: 1, sz: 1, color:'#ffb347' },
  { id:'lullaby', name:'Lullaby Valley',    short:'Traumtal',      sx:-1, sz: 1, color:'#c9a7ff' },
  { id:'grusel',  name:'Gruselwald',        short:'Spukhaus',      sx:-1, sz:-1, color:'#7cff9b' },
  { id:'vulkan',  name:'Feuerberg',         short:'Vulkan',        sx: 1, sz:-1, color:'#ff5a3d' },
];
AREAS.forEach(a=>{
  a.dir = new THREE.Vector3(a.sx, 0, a.sz).normalize();
  a.perp = new THREE.Vector3(-a.dir.z, 0, a.dir.x);
});
const areaOf = (x,z)=> x>=0 ? (z>=0?0:3) : (z>=0?1:2);

// Wahrzeichen (absolute Positionen)
const VOLCANO = new THREE.Vector2(36,-16);
const SPOOK = new THREE.Vector2(-16,-36);
const MESA = new THREE.Vector2(36,16);
const MESA2 = new THREE.Vector2(45,31);
const TOWN = new THREE.Vector2(16,37);
const HILL1 = new THREE.Vector2(-36,16);
const HILL2 = new THREE.Vector2(-15,39);
AREAS[0].landmark = new THREE.Vector3(MESA.x, 6, MESA.y);
AREAS[1].landmark = new THREE.Vector3(HILL1.x, 5, HILL1.y);
AREAS[2].landmark = new THREE.Vector3(SPOOK.x, 7, SPOOK.y);
AREAS[3].landmark = new THREE.Vector3(VOLCANO.x, 9, VOLCANO.y);

// ---------- Zufall & Rauschen ----------
function mulberry(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const rand = mulberry(2099);
const R = (a,b)=>a+(b-a)*rand();
function hash(x,z){ const s=Math.sin(x*127.1+z*311.7)*43758.5453; return s-Math.floor(s); }
function vnoise(x,z){
  const xi=Math.floor(x), zi=Math.floor(z), xf=x-xi, zf=z-zi;
  const u=xf*xf*(3-2*xf), v=zf*zf*(3-2*zf);
  const a=hash(xi,zi), b=hash(xi+1,zi), c=hash(xi,zi+1), d=hash(xi+1,zi+1);
  return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
}
const fbm = (x,z)=> vnoise(x,z)*0.6 + vnoise(x*2.1+5,z*2.1-3)*0.3 + vnoise(x*4.3-7,z*4.3+1)*0.1;
const sm = (a,b,x)=>{ const t=Math.min(1,Math.max(0,(x-a)/(b-a))); return t*t*(3-2*t); };

// ---------- Gelände ----------
const meanderX = z => 1.5*Math.sin(z*0.11+0.7);    // Fluss entlang der z-Achse
const meanderZ = x => 1.5*Math.sin(x*0.10+2.1);    // Fluss entlang der x-Achse
function riverDist(x,z){ return Math.min(Math.abs(x-meanderX(z)), Math.abs(z-meanderZ(x))); }
function riverW(x,z){ return 1.6 + Math.hypot(x,z)*0.012; }
function sNorm(x,z){ return Math.pow(Math.pow(Math.abs(x)/BOARD_R,4)+Math.pow(Math.abs(z)/BOARD_R,4), 0.25); }
export function pathDist(x,z){
  const r = Math.hypot(x,z);
  const ring = Math.abs(r-RING_R);
  const diag = (r>HUB_WATER && r<START_R+1) ? Math.abs(Math.abs(x)-Math.abs(z))/Math.SQRT2 : 99;
  return Math.min(ring, diag);
}

function bump(x,z){
  const a = areaOf(x,z);
  let h = 0;
  if(a===0){ // Western: Tafelberge mit steilen Wänden, Dünen
    const d1 = Math.hypot(x-MESA.x, z-MESA.y), d2 = Math.hypot(x-MESA2.x, z-MESA2.y);
    h += 6.5*sm(8.6,6.0,d1) + 4.2*sm(5.4,3.6,d2);
    h += (fbm(x*0.12,z*0.12)-0.5)*0.9;
  } else if(a===1){ // Lullaby: weiche runde Hügel
    const d1 = Math.hypot(x-HILL1.x, z-HILL1.y), d2 = Math.hypot(x-HILL2.x, z-HILL2.y);
    h += 5*Math.pow(Math.cos(Math.min(1,d1/12)*Math.PI/2),2) + 2.6*Math.pow(Math.cos(Math.min(1,d2/8)*Math.PI/2),2);
    h += (fbm(x*0.06,z*0.06)-0.5)*1.6;
  } else if(a===2){ // Gruselwald: buckelig, Hügel fürs Spukhaus
    const d = Math.hypot(x-SPOOK.x, z-SPOOK.y);
    h += 4.6*sm(9,3.5,d);
    h += (fbm(x*0.15,z*0.15)-0.5)*1.6;
  } else { // Vulkan
    const d = Math.hypot(x-VOLCANO.x, z-VOLCANO.y);
    const cone = 15*Math.pow(Math.max(0,1-d/11.5),1.25);
    const rim = 15*Math.pow(1-2.6/11.5,1.25);
    h += d<2.6 ? rim - 2.6*(1-(d/2.6)*(d/2.6)) : cone;
    h += (fbm(x*0.2,z*0.2)-0.5)*1.1;
  }
  return h;
}

/** Geländehöhe an (x,z). Wasser liegt auf y = 0. */
export function heightAt(x,z){
  const r = Math.hypot(x,z);
  const s = sNorm(x,z);
  const edge = sm(1.0,0.965,s);
  const rd = riverDist(x,z), w = riverW(x,z);
  const river = sm(w, w+1.4, rd);
  const outerLand = sm(HUB_WATER, HUB_WATER+1.8, r);
  const land = edge*Math.min(river, outerLand);
  const pd = pathDist(x,z);
  const flat = sm(1.4, 3.4, pd);
  const bm = sm(w+1.5, w+7, rd) * sm(11, 17, r) * flat;
  let h = -1.6 + land*(3.0 + bump(x,z)*bm);
  // Insel der Drehscheibe
  const hub = 1 - sm(HUB_R-0.6, HUB_R+0.3, r);
  h = h*(1-hub) + HUB_Y*hub;
  return h;
}

const C = c=>new THREE.Color(c);
const PAL = {
  western:{ a:C('#f0b46a'), b:C('#d9854a'), c:C('#b8603a'), path:C('#f6dcae') },
  lullaby:{ a:C('#a9e8a2'), b:C('#f7bdd9'), c:C('#c8f2c0'), path:C('#fff4cf') },
  grusel: { a:C('#3d5440'), b:C('#4b3d5e'), c:C('#2c3a32'), path:C('#7a6656') },
  vulkan: { a:C('#3b302f'), b:C('#5d4a45'), c:C('#9a3c20'), path:C('#84695c') },
};
const BANK = C('#e2cf9f'), BED = C('#2a5a70'), HUBC = C('#d7dcf0');
const tmpC = new THREE.Color();
function colorAt(x,z,h,out){
  const r = Math.hypot(x,z);
  const a = AREAS[areaOf(x,z)].id, P = PAL[a];
  const n = fbm(x*0.09+11, z*0.09-4);
  if(a==='western'){
    out.copy(P.a).lerp(P.b, sm(0.35,0.75,n));
    if(h>2.4){ const band = 0.5+0.5*Math.sin(h*2.6); out.lerp(P.c, 0.35+band*0.35); }
  } else if(a==='lullaby'){
    out.copy(P.a).lerp(P.b, sm(0.58,0.7,n)).lerp(P.c, sm(0.2,0.0,n)*0.6);
  } else if(a==='grusel'){
    out.copy(P.a).lerp(P.b, sm(0.4,0.8,n)).lerp(P.c, sm(0.5,0.2,n)*0.7);
  } else {
    out.copy(P.a).lerp(P.b, sm(0.4,0.8,n));
    const d = Math.hypot(x-VOLCANO.x, z-VOLCANO.y);
    out.lerp(P.c, sm(7,3,d)*0.8);
  }
  // Wege
  const pd = pathDist(x,z);
  if(r>HUB_WATER) out.lerp(P.path, sm(1.9,1.2,pd)*0.85);
  // Ufer und Flussbett
  if(h<1.1) out.lerp(BANK, sm(1.1,0.45,h));
  if(h<0.1) out.lerp(BED, sm(0.1,-1.2,h));
  if(r<HUB_R+0.3 && h>HUB_Y-0.1) out.copy(HUBC);
  return out;
}

function buildTerrain(){
  const SIZE = 132, SEG = 264;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI/2);
  const p = geo.attributes.position;
  const col = new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++){
    const x=p.getX(i), z=p.getZ(i);
    const h = heightAt(x,z);
    p.setY(i,h);
    colorAt(x,z,h,tmpC);
    col[i*3]=tmpC.r; col[i*3+1]=tmpC.g; col[i*3+2]=tmpC.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col,3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors:true, roughness:0.88, metalness:0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true; mesh.castShadow = true;
  return mesh;
}

// ---------- Hilfen ----------
function canvasTex(w,h,draw){
  const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=4; return t;
}
const glowTex = ()=>canvasTex(128,128,(g,w,h)=>{ const gr=g.createRadialGradient(64,64,0,64,64,64); gr.addColorStop(0,'rgba(255,255,255,1)'); gr.addColorStop(.4,'rgba(255,255,255,.35)'); gr.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle=gr; g.fillRect(0,0,w,h); });
const smokeTex = ()=>canvasTex(128,128,(g,w,h)=>{ for(let i=0;i<9;i++){ const x=40+Math.random()*48, y=40+Math.random()*48, r=20+Math.random()*24; const gr=g.createRadialGradient(x,y,0,x,y,r); gr.addColorStop(0,'rgba(255,255,255,.5)'); gr.addColorStop(1,'rgba(255,255,255,0)'); g.fillStyle=gr; g.fillRect(0,0,w,h);} });

// Sammelt viele gleiche Teile und baut daraus InstancedMeshes (wenige Draw-Calls)
class Batch {
  constructor(){ this.groups = new Map(); }
  add(geo, mat, matrix, color){
    const key = geo.uuid + mat.uuid;
    if(!this.groups.has(key)) this.groups.set(key, { geo, mat, list:[], colors:[] });
    const g = this.groups.get(key); g.list.push(matrix.clone()); g.colors.push(color||null);
  }
  build(parent, { shadow=true }={}){
    this.groups.forEach(({geo,mat,list,colors})=>{
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m,i)=>{ im.setMatrixAt(i,m); if(colors[i]) im.setColorAt(i, colors[i]); });
      im.castShadow = shadow && !mat.userData.noShadow; im.receiveShadow = true;
      im.computeBoundingSphere();
      parent.add(im);
    });
  }
}
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
function M(px=0,py=0,pz=0, rx=0,ry=0,rz=0, sx=1,sy=sx,sz=sx){
  return new THREE.Matrix4().compose(_v.set(px,py,pz), _q.setFromEuler(_e.set(rx,ry,rz)), _s.set(sx,sy,sz));
}
const mul = (a,b)=>new THREE.Matrix4().multiplyMatrices(a,b);
const std = (color, o={})=>new THREE.MeshStandardMaterial({ color, roughness:0.75, metalness:0, ...o });
const glow = (r,g,b)=>{ const m=new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b) }); m.userData.noShadow=true; return m; };

// ---------- Kuppel ----------
function buildDome(){
  const g = new THREE.Group();
  const T0 = 0.13;
  const geo = new THREE.SphereGeometry(DOME_R, 128, 48, 0, Math.PI*2, T0, Math.PI/2 - T0);
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide,
    uniforms:{ uTime:{value:0} },
    vertexShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN;
      void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; varying vec3 vN; uniform float uTime;
      void main(){
        vec3 v = normalize(vW-cameraPosition);
        float fr = clamp(1.-abs(dot(v,normalize(vN))),0.,1.); fr = fr*fr*fr;
        float lu = abs(fract(vUv.x*56.)-.5), lv = abs(fract(vUv.y*9.)-.5), ld = abs(fract(vUv.x*56.+vUv.y*9.)-.5);
        float line = max(max(smoothstep(.455,.5,lu), smoothstep(.44,.5,lv)), smoothstep(.455,.5,ld));
        float sweep = smoothstep(.97,1.,sin(vUv.y*6.-uTime*0.8+vUv.x*12.566))*0.5;
        vec3 col = vec3(.45,.8,1.)*(0.12+fr*0.9) + vec3(.7,.95,1.2)*line*(0.8+sweep);
        float a = clamp(0.05 + fr*0.4 + line*0.55, 0., 1.);
        gl_FragColor = vec4(col, a);
      }`
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.scale.y = DOME_SY; dome.renderOrder = 5;
  g.add(dome);
  // Rippen
  const ribMat = std('#dfe6ff', { metalness:0.7, roughness:0.3 });
  for(let i=0;i<16;i++){
    const a = i/16*Math.PI*2;
    const pts = [];
    for(let k=0;k<=24;k++){ const th = T0 + (Math.PI/2-T0)*k/24; pts.push(new THREE.Vector3(Math.sin(th)*Math.cos(a)*DOME_R, Math.cos(th)*DOME_R*DOME_SY, Math.sin(th)*Math.sin(a)*DOME_R)); }
    const rib = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.35, 8), ribMat);
    g.add(rib);
  }
  // Ringe unten und oben (Oberlicht)
  const base = new THREE.Mesh(new THREE.TorusGeometry(DOME_R, 1.3, 16, 160), std('#cfd6f2', { metalness:0.6, roughness:0.35 }));
  base.rotation.x = Math.PI/2; base.position.y = 0.4; g.add(base);
  const baseGlow = new THREE.Mesh(new THREE.TorusGeometry(DOME_R+0.2, 0.25, 8, 160), glow(0.6,2.2,3));
  baseGlow.rotation.x = Math.PI/2; baseGlow.position.y = 1.6; g.add(baseGlow);
  const topR = Math.sin(T0)*DOME_R, topY = Math.cos(T0)*DOME_R*DOME_SY;
  const top = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.7, 12, 64), std('#e9eeff', { metalness:0.7, roughness:0.3 }));
  top.rotation.x = Math.PI/2; top.position.y = topY; g.add(top);
  const topGlow = new THREE.Mesh(new THREE.TorusGeometry(topR, 0.22, 8, 64), glow(3,1.4,2.6));
  topGlow.rotation.x = Math.PI/2; topGlow.position.y = topY+0.6; g.add(topGlow);
  return { group:g, mat, topY, topR };
}

// ---------- Platz um die Kuppel ----------
function buildPlaza(){
  const g = new THREE.Group();
  const tex = canvasTex(1024,1024,(c,w,h)=>{
    c.fillStyle='#b9c0dc'; c.fillRect(0,0,w,h);
    c.strokeStyle='rgba(255,255,255,.55)'; c.lineWidth=3;
    for(let r=60;r<512;r+=34){ c.beginPath(); c.arc(w/2,h/2,r,0,7); c.stroke(); }
    c.strokeStyle='rgba(90,100,150,.35)'; c.lineWidth=2;
    for(let i=0;i<72;i++){ const a=i/72*Math.PI*2; c.beginPath(); c.moveTo(w/2+Math.cos(a)*60,h/2+Math.sin(a)*60); c.lineTo(w/2+Math.cos(a)*512,h/2+Math.sin(a)*512); c.stroke(); }
  });
  const plaza = new THREE.Mesh(new THREE.RingGeometry(DOME_R-0.6, DOME_R+40, 128, 1), new THREE.MeshStandardMaterial({ map:tex, roughness:0.6, metalness:0.1 }));
  plaza.rotation.x = -Math.PI/2; plaza.position.y = 0.25; plaza.receiveShadow = true;
  g.add(plaza);
  // Leuchtpoller
  const lampGeo = new THREE.CapsuleGeometry(0.4, 2.4, 4, 12), lampMat = glow(2.6,1.6,0.6);
  const b = new Batch();
  for(let i=0;i<40;i++){ const a=i/40*Math.PI*2; b.add(lampGeo, lampMat, M(Math.cos(a)*(DOME_R+12),1.4,Math.sin(a)*(DOME_R+12))); }
  b.build(g, { shadow:false });
  // Becken unter der Insel
  const floor = new THREE.Mesh(new THREE.CircleGeometry(DOME_R-0.5, 96), new THREE.MeshStandardMaterial({ color:'#1d4c66', roughness:0.9 }));
  floor.rotation.x = -Math.PI/2; floor.position.y = -1.7; g.add(floor);
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(DOME_R-0.5, DOME_R-0.5, 1.8, 128, 1, true), new THREE.MeshStandardMaterial({ color:'#a8b2d8', side:THREE.BackSide }));
  wall.position.y = -0.8; g.add(wall);
  return g;
}

// ---------- Wasser ----------
function buildWater(){
  const mat = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false,
    uniforms:{ uTime:{value:0} },
    vertexShader:`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec3 vW; uniform float uTime;
      void main(){
        float w = sin(vW.x*0.55+uTime*1.1)*sin(vW.z*0.5-uTime*0.8) + 0.5*sin((vW.x+vW.z)*0.9+uTime*1.6) + 0.3*sin(vW.x*1.7-vW.z*1.3-uTime*2.1);
        vec3 deep = vec3(0.02,0.18,0.42), lite = vec3(0.12,0.62,0.95);
        vec3 c = mix(deep, lite, clamp(0.55+0.22*w,0.,1.));
        c += vec3(0.8,0.95,1.)*smoothstep(1.25,1.6,w)*0.5;
        vec3 v = normalize(cameraPosition-vW);
        float fr = 1.-clamp(v.y,0.,1.); c += vec3(1.,.75,.6)*fr*fr*0.25;
        gl_FragColor = vec4(c, 0.86);
      }`
  });
  const m = new THREE.Mesh(new THREE.CircleGeometry(DOME_R-0.5, 128), mat);
  m.rotation.x = -Math.PI/2; m.position.y = 0.02; m.renderOrder = 1;
  return { mesh:m, mat };
}

// ---------- Brücken ----------
const bridges = [];
function addBridge(group, a, b, style){
  // a, b: Vector3 (x,z) Anfang/Ende; Deck folgt einem Bogen
  const ya = heightAt(a.x,a.z), yb = heightAt(b.x,b.z);
  const len = a.distanceTo(b);
  const lift = style==='hub' ? 0.8 : 1.3;
  const P = t=>{ const p = a.clone().lerp(b,t); p.y = ya+(yb-ya)*t + Math.sin(t*Math.PI)*lift + 0.12; return p; };
  bridges.push({ a, b, P });
  const dir = b.clone().sub(a).setY(0).normalize();
  const side = new THREE.Vector3(-dir.z,0,dir.x);
  const yaw = Math.atan2(dir.x, dir.z);
  const wood = style==='hub' ? std('#e8ecff',{metalness:0.4,roughness:0.35}) : std('#a8703f');
  const railM = style==='hub' ? glow(0.6,2,2.6) : std('#7a4c2a');
  const N = Math.ceil(len/0.55);
  const plank = new THREE.BoxGeometry(3.4, 0.22, 0.5);
  const batch = new Batch();
  for(let i=0;i<N;i++){
    const t=(i+0.5)/N, p=P(t), p2=P(Math.min(1,t+0.01)), p1=P(Math.max(0,t-0.01));
    const pitch = Math.atan2(p2.y-p1.y, p2.distanceTo(p1)) ;
    batch.add(plank, wood, M(p.x,p.y,p.z, 0,yaw,0).multiply(M(0,0,0,-pitch,0,0)));
  }
  // Geländer
  [-1,1].forEach(s=>{
    const pts=[]; for(let k=0;k<=16;k++){ const p=P(k/16).addScaledVector(side,s*1.6); p.y+=0.9; pts.push(p); }
    const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.09, 6), railM);
    rail.castShadow = true; group.add(rail);
    const post = new THREE.CylinderGeometry(0.09,0.11,0.95,6);
    for(let k=0;k<=6;k++){ const p=P(k/6).addScaledVector(side,s*1.6); batch.add(post, style==='hub'?wood:railM, M(p.x,p.y+0.45,p.z)); }
    // Laternen an den Enden
    [0,1].forEach(t=>{ const p=P(t).addScaledVector(side,s*1.75); batch.add(LANTERN_POLE, std('#3a3550'), M(p.x,p.y+1.1,p.z)); batch.add(LANTERN, glow(3,2,0.9), M(p.x,p.y+2.3,p.z)); });
  });
  batch.build(group);
}
const LANTERN_POLE = new THREE.CylinderGeometry(0.08,0.1,2.2,6);
const LANTERN = new THREE.SphereGeometry(0.22,12,8);

function bridgeY(x,z){
  for(const br of bridges){
    const ab = br.b.clone().sub(br.a); const L = ab.length(); ab.normalize();
    const t = ((x-br.a.x)*ab.x + (z-br.a.z)*ab.z)/L;
    if(t<0||t>1) continue;
    const px = br.a.x+ab.x*t*L, pz = br.a.z+ab.z*t*L;
    if(Math.hypot(px-x,pz-z) < 1.8) return br.P(t).y;
  }
  return null;
}

// ---------- Wahrzeichen & Deko je Gebiet ----------
function signTexture(text, color){
  return canvasTex(512,160,(g,w,h)=>{
    g.fillStyle='rgba(14,16,40,.85)'; g.beginPath(); g.roundRect(6,6,w-12,h-12,40); g.fill();
    g.lineWidth=8; g.strokeStyle=color; g.stroke();
    g.fillStyle='#fff'; g.font='800 54px Unbounded, Rubik, sans-serif'; g.textAlign='center'; g.textBaseline='middle';
    g.fillText(text, w/2, h/2+3, w-60);
  });
}

function buildWestern(g, B, anim){
  const sand = std('#c56b3c');
  // Saloon
  const town = new THREE.Group(); town.position.set(TOWN.x, heightAt(TOWN.x,TOWN.y), TOWN.y); town.rotation.y = Math.atan2(-TOWN.x, -TOWN.y);
  const wood = std('#b9773f'), dark = std('#6b3f22'), red = std('#c2412f');
  const body = new THREE.Mesh(new THREE.BoxGeometry(6,3.4,4.2), wood); body.position.y=1.7;
  const front = new THREE.Mesh(new THREE.BoxGeometry(6.4,1.6,0.3), wood); front.position.set(0,4.1,2.05);
  const porch = new THREE.Mesh(new THREE.BoxGeometry(6.8,0.2,1.8), dark); porch.position.set(0,2.6,3);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(6.2,0.3,4.4), red); roof.position.y=3.5;
  [-3,3].forEach(x=>{ const p=new THREE.Mesh(new THREE.CylinderGeometry(0.12,0.12,2.6,6), dark); p.position.set(x,1.3,3.8); town.add(p); });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(5,1.1), new THREE.MeshBasicMaterial({ map:canvasTex(512,112,(c,w,h)=>{ c.fillStyle='#4a2a14'; c.fillRect(0,0,w,h); c.fillStyle='#ffd27a'; c.font='900 74px Rubik, sans-serif'; c.textAlign='center'; c.textBaseline='middle'; c.fillText('SALOON',w/2,h/2+4); }) }));
  sign.position.set(0,4.1,2.21);
  const win = glow(2.6,1.7,0.6);
  [-1.8,1.8].forEach(x=>{ const w=new THREE.Mesh(new THREE.PlaneGeometry(1.1,1), win); w.position.set(x,1.7,2.11); town.add(w); });
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1.2,1.9), dark); door.position.set(0,0.95,2.12);
  [body,front,porch,roof].forEach(m=>{ m.castShadow=true; m.receiveShadow=true; });
  town.add(body,front,porch,roof,sign,door);
  // Wasserturm
  const tower = new THREE.Group(); tower.position.set(-5.5,0,-1.5);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.4,1.4,2,16), wood); tank.position.y=5; tank.castShadow=true;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.6,1,16), red); cap.position.y=6.5;
  tower.add(tank,cap);
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([a,b])=>{ const l=new THREE.Mesh(new THREE.CylinderGeometry(0.1,0.12,4,6), dark); l.position.set(a*0.9,2,b*0.9); l.castShadow=true; tower.add(l); });
  town.add(tower);
  g.add(town);
  // Mine im Tafelberg + Lore mit Gold
  const mineDir = new THREE.Vector2(TOWN.x-MESA.x, TOWN.y-MESA.y).normalize();
  const mp = new THREE.Vector2(MESA.x+mineDir.x*7.2, MESA.y+mineDir.y*7.2);
  const mine = new THREE.Group(); mine.position.set(mp.x, heightAt(mp.x,mp.y), mp.y); mine.rotation.y = Math.atan2(mineDir.x, mineDir.y);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(1.4,24,0,Math.PI), new THREE.MeshBasicMaterial({ color:'#120a06' })); hole.position.set(0,0.2,0.05);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(1.45,0.18,8,24,Math.PI), dark); frame.position.set(0,0.2,0.1);
  const cart = new THREE.Mesh(new THREE.BoxGeometry(1.4,0.8,1), std('#5d5e6e',{metalness:0.6,roughness:0.4})); cart.position.set(1.8,0.6,1.6); cart.castShadow=true;
  const gold = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6,0), new THREE.MeshStandardMaterial({ color:'#ffcf3f', metalness:0.9, roughness:0.25, emissive:'#a06a00', emissiveIntensity:0.6 })); gold.position.set(1.8,1.1,1.6); gold.scale.set(1,0.5,0.7);
  mine.add(hole,frame,cart,gold); g.add(mine);
  // Kakteen, Felsen, Goldnuggets
  const trunk = new THREE.CapsuleGeometry(0.32,1.6,4,10), arm = new THREE.CapsuleGeometry(0.2,0.55,4,8);
  const cactus = std('#4f9e48');
  const rock = new THREE.DodecahedronGeometry(1,0), rockM = std('#b36a3e');
  const nug = new THREE.OctahedronGeometry(0.28,0), nugM = new THREE.MeshStandardMaterial({ color:'#ffd23f', metalness:0.9, roughness:0.2, emissive:'#ffaa00', emissiveIntensity:0.9 });
  scatter(0, 34, (x,z,y,r)=>{
    const s = R(0.8,1.3), base = M(x,y,z, 0,R(0,6.3),0, s);
    B.add(trunk, cactus, mul(base, M(0,1.1,0)));
    if(r<0.8) B.add(arm, cactus, mul(base, M(0.42,1.35,0, 0,0,-0.2)));
    if(r>0.3) B.add(arm, cactus, mul(base, M(-0.4,1.05,0, 0,0,0.25)));
  }, { avoid:[[TOWN,8],[MESA,8.5],[MESA2,5]] });
  scatter(0, 26, (x,z,y)=>{ const s=R(0.35,1.0); B.add(rock, rockM, M(x,y+s*0.3,z, R(0,3),R(0,3),R(0,3), s, s*R(0.5,0.9), s)); }, { avoid:[[TOWN,7]] });
  scatter(0, 24, (x,z,y)=>{ B.add(nug, nugM, M(x,y+0.15,z, R(0,3),R(0,3),0)); }, { avoid:[[TOWN,6]] });
  // Fässer & Heuballen an der Stadt
  const barrel = new THREE.CylinderGeometry(0.45,0.45,0.9,12), hay = new THREE.CylinderGeometry(0.6,0.6,1.1,14);
  for(let i=0;i<6;i++){ const a=R(0,6.3), d=R(4.5,7); const x=TOWN.x+Math.cos(a)*d, z=TOWN.y+Math.sin(a)*d; if(pathDist(x,z)<2) continue; const y=heightAt(x,z);
    if(i%2) B.add(barrel, dark, M(x,y+0.45,z)); else B.add(hay, std('#e7c66a'), M(x,y+0.6,z, 0,R(0,3),Math.PI/2)); }
}

function buildLullaby(g, B, anim){
  // Pastellbäume
  const trunk = new THREE.CylinderGeometry(0.16,0.24,1.6,8), crown = new THREE.SphereGeometry(1.1,24,16);
  const trunkM = std('#c99b7a'), crownM = std('#ffffff', { roughness:0.55 });
  const pastel = ['#ffb3d1','#a8f0d1','#c9b6ff','#ffe0a3','#9fd9ff'].map(c=>new THREE.Color(c));
  scatter(1, 46, (x,z,y)=>{
    const s=R(0.8,1.4), base=M(x,y,z,0,R(0,6),0,s);
    B.add(trunk, trunkM, mul(base,M(0,0.8,0)));
    B.add(crown, crownM, mul(base,M(0,2.1,0,0,0,0,1,0.9,1)), pastel[(rand()*5)|0]);
    if(rand()<0.5) B.add(crown, crownM, mul(base,M(0.5,2.7,0.2,0,0,0,0.6)), pastel[(rand()*5)|0]);
  }, { avoid:[[HILL1,4]] });
  // Pilze
  const stem = new THREE.CylinderGeometry(0.14,0.2,0.6,10), cap = new THREE.SphereGeometry(0.45,20,10,0,Math.PI*2,0,Math.PI/2);
  scatter(1, 24, (x,z,y)=>{ const s=R(0.7,1.5); B.add(stem, std('#fff5e6'), M(x,y+0.3*s,z,0,0,0,s)); B.add(cap, std('#ffffff'), M(x,y+0.55*s,z,0,0,0,s,s*0.8,s), new THREE.Color(rand()<0.5?'#ff8fb8':'#b49cff')); });
  // Schäfchen (schlafen)
  const fluff = new THREE.SphereGeometry(0.55,20,14), head = new THREE.SphereGeometry(0.28,16,12), leg = new THREE.CylinderGeometry(0.07,0.07,0.35,6);
  const wool = std('#fbfbff',{roughness:0.95}), face = std('#3c3550');
  const sheep = [];
  scatter(1, 9, (x,z,y)=>{
    const base = M(x,y,z,0,R(0,6.3),0,R(0.9,1.2));
    B.add(fluff, wool, mul(base,M(0,0.65,0,0,0,0,1.25,0.95,1)));
    B.add(fluff, wool, mul(base,M(0.25,0.95,0,0,0,0,0.6)));
    B.add(head, face, mul(base,M(0.75,0.6,0)));
    [[-0.35,-0.25],[-0.35,0.25],[0.35,-0.25],[0.35,0.25]].forEach(([a,b])=>B.add(leg, face, mul(base,M(a,0.18,b))));
    sheep.push(new THREE.Vector3(x,y+1.6,z));
  }, { avoid:[[HILL1,3]] });
  // Zzz über den Schafen
  const zt = canvasTex(64,64,(c,w,h)=>{ c.fillStyle='#fff'; c.font='900 54px Rubik, sans-serif'; c.textAlign='center'; c.textBaseline='middle'; c.fillText('z',w/2,h/2); });
  const zs = [];
  sheep.forEach((p,i)=>{ for(let k=0;k<2;k++){ const s=new THREE.Sprite(new THREE.SpriteMaterial({ map:zt, color:new THREE.Color(1.4,1.3,2), transparent:true, depthWrite:false })); s.scale.setScalar(0.6); s.userData={ base:p, ph:i*1.7+k*1.5 }; g.add(s); zs.push(s); } });
  // Mond mit Sternen über dem Tal
  const shape = new THREE.Shape(); shape.absarc(0,0,3,Math.PI*0.25,Math.PI*1.75,false); shape.absarc(1.4,0,2.35,Math.PI*1.62,Math.PI*0.38,true);
  const moonGeo = new THREE.ExtrudeGeometry(shape, { depth:0.9, bevelEnabled:true, bevelThickness:0.5, bevelSize:0.45, bevelSegments:6, curveSegments:32 });
  moonGeo.center();
  const moon = new THREE.Mesh(moonGeo, new THREE.MeshStandardMaterial({ color:'#fff1b0', emissive:'#ffd86b', emissiveIntensity:1.6, roughness:0.6 }));
  moon.position.set(-31, 23, 27); moon.rotation.set(0, Math.PI*0.25, -0.35);
  g.add(moon);
  const moonLight = new THREE.PointLight('#c9b6ff', 120, 50, 1.6); moonLight.position.copy(moon.position); g.add(moonLight);
  const starGeo = new THREE.OctahedronGeometry(0.4,0), starM = glow(3,2.8,1.6);
  const stars = new THREE.Group(); g.add(stars);
  for(let i=0;i<26;i++){ const s=new THREE.Mesh(starGeo, starM); s.position.set(-31+R(-14,14), 23+R(-6,9), 27+R(-14,14)); s.userData.ph=R(0,6); stars.add(s); }
  // Kuschelwolken
  const cloud = new THREE.SphereGeometry(1,20,14), cloudM = std('#ffffff', { roughness:1, emissive:'#5a4a8a', emissiveIntensity:0.15 });
  const clouds = new THREE.Group(); g.add(clouds);
  for(let i=0;i<6;i++){
    const c = new THREE.Group(); const n=4+((rand()*3)|0);
    for(let k=0;k<n;k++){ const m=new THREE.Mesh(cloud, cloudM); m.position.set(k*1.3-n*0.6, R(-0.2,0.4), R(-0.4,0.4)); m.scale.setScalar(R(1,1.7)); m.castShadow=true; c.add(m); }
    c.position.set(-R(14,48), R(13,19), R(14,48)); c.userData.ph = R(0,6);
    clouds.add(c);
  }
  anim.push((t,dt)=>{
    moon.position.y = 23 + Math.sin(t*0.5)*0.6; moon.rotation.z = -0.35 + Math.sin(t*0.4)*0.06;
    stars.children.forEach(s=>{ s.scale.setScalar(0.7+0.5*Math.abs(Math.sin(t*1.5+s.userData.ph))); s.rotation.y=t+s.userData.ph; });
    clouds.children.forEach(c=>{ c.position.x += Math.sin(t*0.2+c.userData.ph)*dt*0.6; });
    zs.forEach(s=>{ const k=((t*0.35+s.userData.ph)%1+1)%1; s.position.set(s.userData.base.x+Math.sin(k*6)*0.3+k*0.6, s.userData.base.y+k*2.2, s.userData.base.z); s.material.opacity = Math.sin(k*Math.PI); s.scale.setScalar(0.35+k*0.5); });
  });
}

function buildGrusel(g, B, anim){
  // Spukhaus auf dem Hügel
  const y0 = heightAt(SPOOK.x, SPOOK.y);
  const house = new THREE.Group(); house.position.set(SPOOK.x, y0-0.2, SPOOK.y); house.rotation.y = Math.atan2(-SPOOK.x,-SPOOK.y);
  const wall = std('#6a5a7e'), roofM = std('#2b2238'), trim = std('#3c3048');
  const win = glow(3.2,2.0,0.5);
  const main = new THREE.Mesh(new THREE.BoxGeometry(6,4.4,4.6), wall); main.position.y=2.2; main.rotation.z=0.03;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6,3.4,4), roofM); roof.position.y=6.0; roof.rotation.y=Math.PI/4; roof.scale.set(1,1,0.8);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.3,1.4,7.2,12), wall); tower.position.set(2.8,3.6,-0.8); tower.rotation.z=-0.04;
  const tRoof = new THREE.Mesh(new THREE.ConeGeometry(1.8,3.6,12), roofM); tRoof.position.set(2.95,8.9,-0.8); tRoof.rotation.z=-0.12;
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.7,2,0.7), trim); chimney.position.set(-1.8,6.8,0.4);
  [main,roof,tower,tRoof,chimney].forEach(m=>{ m.castShadow=true; m.receiveShadow=true; house.add(m); });
  [[-1.6,1.4],[1.2,1.6],[-1.6,3.3],[0.6,3.2]].forEach(([x,y],i)=>{ const w=new THREE.Mesh(new THREE.PlaneGeometry(0.9,1.1), win); w.position.set(x,y,2.31); house.add(w); });
  const tw = new THREE.Mesh(new THREE.CircleGeometry(0.45,16), win); tw.position.set(2.8,6.2,0.55); house.add(tw);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1.1,1.9), new THREE.MeshBasicMaterial({color:'#140c1c'})); door.position.set(0,0.95,2.31); house.add(door);
  const houseLight = new THREE.PointLight('#ffb347', 60, 18, 1.8); houseLight.position.set(0,3,4); house.add(houseLight);
  g.add(house);
  // Grabsteine
  const stone = new THREE.CapsuleGeometry(0.4,0.5,4,10), stoneM = std('#8d8aa0');
  for(let i=0;i<10;i++){ const a=R(-1.2,1.2)+Math.atan2(-SPOOK.x,-SPOOK.y), d=R(5.5,8.5); const x=SPOOK.x+Math.sin(a)*d, z=SPOOK.y+Math.cos(a)*d; if(pathDist(x,z)<2.2) continue; const y=heightAt(x,z); B.add(stone, stoneM, M(x,y+0.4,z,R(-0.2,0.2),R(0,3),R(-0.2,0.2),1,1,0.35)); }
  // Tote Bäume und dunkle Tannen
  const trunk = new THREE.CylinderGeometry(0.14,0.32,3.2,7), branch = new THREE.CylinderGeometry(0.05,0.12,1.6,5);
  const bark = std('#3a2e3c');
  const cone = new THREE.ConeGeometry(1.2,2.2,8), pine = std('#24453c');
  scatter(2, 52, (x,z,y,r)=>{
    if(r<0.45){
      const s=R(0.8,1.3), base=M(x,y,z,0,R(0,6.3),R(-0.12,0.12),s);
      B.add(trunk, bark, mul(base,M(0,1.6,0)));
      B.add(branch, bark, mul(base,M(0.45,2.4,0,0,0,-0.9)));
      B.add(branch, bark, mul(base,M(-0.4,2.8,0.1,0.2,0,0.8)));
      B.add(branch, bark, mul(base,M(0.1,3.0,-0.4,-0.8,0,0.1)));
    } else {
      const s=R(0.9,1.5), base=M(x,y,z,0,0,0,s);
      B.add(trunk, bark, mul(base,M(0,0.6,0,0,0,0,0.6,0.4,0.6)));
      B.add(cone, pine, mul(base,M(0,1.6,0)));
      B.add(cone, pine, mul(base,M(0,2.5,0,0,0,0,0.8)));
      B.add(cone, pine, mul(base,M(0,3.3,0,0,0,0,0.55)));
    }
  }, { avoid:[[SPOOK,8.5]] });
  // Leuchtende Kürbisse
  const pump = new THREE.SphereGeometry(0.45,16,10), pumpM = new THREE.MeshStandardMaterial({ color:'#ff8a1d', emissive:'#ff5a00', emissiveIntensity:1.2, roughness:0.5 });
  scatter(2, 14, (x,z,y)=>{ B.add(pump, pumpM, M(x,y+0.3,z,0,R(0,3),0,1,0.75,1)); });
  // Geisterlichter & Nebel
  const gt = glowTex();
  const wisps = new THREE.Group(); g.add(wisps);
  for(let i=0;i<14;i++){
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:gt, color:new THREE.Color(0.8,2.6,1.6), transparent:true, depthWrite:false, blending:THREE.AdditiveBlending }));
    const x=-R(8,48), z=-R(8,48); s.userData = { x, z, y:heightAt(x,z)+R(1.5,3.5), ph:R(0,6) }; s.scale.setScalar(1.3); wisps.add(s);
  }
  const ft = smokeTex();
  const fog = new THREE.Group(); g.add(fog);
  for(let i=0;i<22;i++){
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map:ft, color:'#b9a3e0', transparent:true, opacity:0.32, depthWrite:false }));
    const x=-R(6,50), z=-R(6,50); if(sNorm(x,z)>0.95){ continue; }
    s.position.set(x, heightAt(x,z)+0.8, z); s.scale.set(R(7,12), R(2.5,4), 1); s.userData.ph=R(0,6); fog.add(s);
  }
  anim.push((t)=>{
    wisps.children.forEach(s=>{ const u=s.userData; s.position.set(u.x+Math.sin(t*0.5+u.ph)*1.5, u.y+Math.sin(t*1.3+u.ph)*0.5, u.z+Math.cos(t*0.4+u.ph)*1.5); s.material.opacity = 0.6+0.4*Math.sin(t*3+u.ph); });
    fog.children.forEach(s=>{ s.material.opacity = 0.22+0.1*Math.sin(t*0.6+s.userData.ph); });
    houseLight.intensity = 60 + Math.sin(t*7)*8 + (Math.sin(t*23)>0.95?-40:0);
  });
}

function buildVulkan(g, B, anim){
  const top = heightAt(VOLCANO.x, VOLCANO.y);
  // Lavasee im Krater
  const lavaMat = new THREE.ShaderMaterial({
    uniforms:{ uTime:{value:0} },
    vertexShader:`varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vW; uniform float uTime;
      void main(){
        float n = sin(vW.x*2.3+uTime*1.3)*sin(vW.z*2.1-uTime*0.9) + sin((vW.x-vW.z)*3.7+uTime*2.)*0.5;
        float k = clamp(0.5+0.35*n,0.,1.);
        vec3 c = mix(vec3(2.6,0.45,0.05), vec3(4.,2.2,0.4), k*k);
        gl_FragColor = vec4(c,1.);
      }`
  });
  const lake = new THREE.Mesh(new THREE.CircleGeometry(2.5, 32), lavaMat);
  lake.rotation.x = -Math.PI/2; lake.position.set(VOLCANO.x, top-1.4, VOLCANO.y); g.add(lake);
  const lavaLight = new THREE.PointLight('#ff6a2a', 220, 34, 1.5); lavaLight.position.set(VOLCANO.x, top+2.5, VOLCANO.y); g.add(lavaLight);
  // Lavaströme den Hang hinunter
  [0.4, 2.3, 4.1].forEach(a0=>{
    const pts=[];
    for(let k=0;k<=20;k++){ const d=2.4+k*0.45, a=a0+Math.sin(k*0.5)*0.15; const x=VOLCANO.x+Math.cos(a)*d, z=VOLCANO.y+Math.sin(a)*d; pts.push(new THREE.Vector3(x, heightAt(x,z)+0.05, z)); }
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.26, 8), lavaMat);
    tube.scale.y = 1; g.add(tube);
  });
  // Rauchsäule
  const st = smokeTex();
  const smoke = [];
  for(let i=0;i<16;i++){ const s=new THREE.Sprite(new THREE.SpriteMaterial({ map:st, color:'#6d5a5a', transparent:true, depthWrite:false })); s.userData.ph=i/16; g.add(s); smoke.push(s); }
  // Funken
  const gt = glowTex();
  const sparks = [];
  for(let i=0;i<24;i++){ const s=new THREE.Sprite(new THREE.SpriteMaterial({ map:gt, color:new THREE.Color(4,1.4,0.2), transparent:true, depthWrite:false, blending:THREE.AdditiveBlending })); s.scale.setScalar(0.5); s.userData={ ph:R(0,1), a:R(0,6.3), v:R(2,5) }; g.add(s); sparks.push(s); }
  // Basaltfelsen, Obsidian-Kristalle, Lavapfützen, verkohlte Bäume
  const rock = new THREE.DodecahedronGeometry(1,0), rockM = std('#2b2424', { roughness:0.9 });
  const crystal = new THREE.OctahedronGeometry(0.6,0), crystalM = new THREE.MeshStandardMaterial({ color:'#3a1630', emissive:'#ff3d6e', emissiveIntensity:0.9, roughness:0.2, metalness:0.3 });
  const pool = new THREE.CircleGeometry(1,20);
  const stick = new THREE.CylinderGeometry(0.1,0.22,2.4,6), charM = std('#1c1716');
  scatter(3, 30, (x,z,y)=>{ const s=R(0.4,1.2); B.add(rock, rockM, M(x,y+s*0.25,z,R(0,3),R(0,3),R(0,3),s,s*R(0.5,1),s)); }, { avoid:[[VOLCANO,10]] });
  scatter(3, 18, (x,z,y)=>{ const s=R(0.7,1.3); const b=M(x,y,z,0,R(0,6),0,s); B.add(crystal, crystalM, mul(b,M(0,0.9,0,0,0,0.15,0.7,1.8,0.7))); B.add(crystal, crystalM, mul(b,M(0.45,0.5,0.1,0,0,-0.5,0.45,1.1,0.45))); }, { avoid:[[VOLCANO,10]] });
  scatter(3, 10, (x,z,y)=>{ B.add(pool, lavaMat, M(x,y+0.06,z,-Math.PI/2,0,0,R(0.7,1.4))); }, { avoid:[[VOLCANO,11]], minPath:2.8 });
  scatter(3, 12, (x,z,y)=>{ const b=M(x,y,z,R(-0.15,0.15),R(0,6),R(-0.15,0.15)); B.add(stick, charM, mul(b,M(0,1.2,0))); B.add(stick, charM, mul(b,M(0.3,1.7,0,0,0,-0.9,0.5))); }, { avoid:[[VOLCANO,11]] });
  anim.push((t,dt)=>{
    lavaMat.uniforms.uTime.value = t;
    lavaLight.intensity = 220 + Math.sin(t*3.1)*40 + Math.sin(t*7.3)*20;
    smoke.forEach(s=>{ const k=((t*0.07+s.userData.ph)%1); s.position.set(VOLCANO.x+Math.sin(k*5+s.userData.ph*9)*1.5*k + k*6, top+1+k*22, VOLCANO.y-k*2); s.scale.setScalar(3+k*10); s.material.opacity = Math.sin(k*Math.PI)*0.55; });
    sparks.forEach(s=>{ const u=s.userData; const k=((t*0.5+u.ph)%1); s.position.set(VOLCANO.x+Math.cos(u.a)*k*u.v*0.8, top+k*u.v*2.2-k*k*6, VOLCANO.y+Math.sin(u.a)*k*u.v*0.8); s.material.opacity=1-k; });
  });
}

// Zufällig im Gebiet verteilen (nicht auf Wegen, Flüssen, Startplätzen)
function scatter(area, n, fn, { avoid=[], minPath=2.4 }={}){
  const A = AREAS[area];
  let placed = 0, tries = 0;
  while(placed<n && tries<n*40){
    tries++;
    const x = A.sx*R(4,58), z = A.sz*R(4,58);
    if(sNorm(x,z)>0.93) continue;
    if(Math.hypot(x,z)<HUB_WATER+3) continue;
    if(riverDist(x,z) < riverW(x,z)+2.2) continue;
    if(pathDist(x,z) < minPath) continue;
    const st = A.dir.clone().multiplyScalar(START_R);
    if(Math.hypot(x-st.x,z-st.z) < 5.5) continue;
    if(avoid.some(([p,r])=>Math.hypot(x-p.x,z-p.y)<r)) continue;
    const y = heightAt(x,z);
    if(y<0.8) continue;
    fn(x,z,y,rand());
    placed++;
  }
}

// ---------- Drehscheibe ----------
function buildHub(g, anim){
  const hub = new THREE.Group(); hub.position.y = HUB_Y; g.add(hub);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(HUB_R+0.2, HUB_R+0.6, 2.6, 64), std('#d8ddf2', { roughness:0.5 }));
  rim.position.y = -1.25; rim.receiveShadow = true; hub.add(rim);
  const tex = canvasTex(1024,1024,(c,w,h)=>{
    const cx=w/2, cy=h/2;
    const cols = [AREAS[0].color, AREAS[1].color, AREAS[2].color, AREAS[3].color];
    // Segmente in Richtung der Gebiete
    const ang = [Math.PI/4, Math.PI*3/4, Math.PI*5/4, Math.PI*7/4];
    for(let i=0;i<4;i++){ c.fillStyle=cols[i]; c.beginPath(); c.moveTo(cx,cy); c.arc(cx,cy,500,ang[i]-Math.PI/4,ang[i]+Math.PI/4); c.closePath(); c.fill(); }
    c.fillStyle='rgba(255,255,255,.18)'; for(let i=0;i<24;i++){ if(i%2) continue; c.beginPath(); c.moveTo(cx,cy); c.arc(cx,cy,500,i/24*Math.PI*2,(i+1)/24*Math.PI*2); c.closePath(); c.fill(); }
    c.fillStyle='#e9ecf8'; c.beginPath(); c.arc(cx,cy,150,0,7); c.fill();
    c.strokeStyle='#fff'; c.lineWidth=18; c.beginPath(); c.arc(cx,cy,490,0,7); c.stroke();
    c.lineWidth=10; c.beginPath(); c.arc(cx,cy,330,0,7); c.stroke();
    // Pfeile im Kreis
    c.fillStyle='#ffffff';
    for(let i=0;i<8;i++){ const a=i/8*Math.PI*2+0.2; c.save(); c.translate(cx+Math.cos(a)*410, cy+Math.sin(a)*410); c.rotate(a+Math.PI/2); c.beginPath(); c.moveTo(-34,-22); c.lineTo(34,0); c.lineTo(-34,22); c.closePath(); c.fill(); c.restore(); }
  });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 5.8, 0.45, 64), [std('#f0f2ff',{metalness:0.4,roughness:0.3}), new THREE.MeshStandardMaterial({ map:tex, roughness:0.4, emissive:'#ffffff', emissiveMap:tex, emissiveIntensity:0.08 }), std('#f0f2ff')]);
  disc.position.y = 0.22; disc.castShadow = true; disc.receiveShadow = true; hub.add(disc);
  const ringGlow = new THREE.Mesh(new THREE.TorusGeometry(5.85, 0.12, 8, 96), glow(0.8,2.4,3)); ringGlow.rotation.x=Math.PI/2; ringGlow.position.y=0.3; hub.add(ringGlow);
  // Säule mit schwebendem Kristall
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.7,1.1,2.4,24), std('#ffffff',{metalness:0.5,roughness:0.25})); pillar.position.y=1.6; pillar.castShadow=true; hub.add(pillar);
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(1.1,0), new THREE.MeshStandardMaterial({ color:'#ffe680', emissive:'#ffc400', emissiveIntensity:1.4, metalness:0.3, roughness:0.15 }));
  gem.position.y = 4.4; gem.castShadow = true; hub.add(gem);
  const gemLight = new THREE.PointLight('#ffd27a', 40, 16, 1.8); gemLight.position.y = 4.4; hub.add(gemLight);
  anim.push((t)=>{ disc.rotation.y = t*0.25; gem.rotation.y = t*1.2; gem.position.y = 4.4 + Math.sin(t*1.6)*0.35; });
  return hub;
}

// ---------- Felder & Startplätze ----------
function buildSpaces(g){
  const spaces = [];
  const B = new Batch();
  const base = new THREE.CylinderGeometry(1.0,1.1,0.32,28), top = new THREE.CylinderGeometry(0.82,0.82,0.06,28);
  const baseM = std('#f4f6ff',{ roughness:0.4 }), topM = new THREE.MeshStandardMaterial({ color:'#3f7bff', emissive:'#2a5cff', emissiveIntensity:0.55, roughness:0.35 });
  const put = (x,z,y)=>{ if(y==null) y = heightAt(x,z); B.add(base, baseM, M(x,y+0.12,z)); B.add(top, topM, M(x,y+0.3,z)); spaces.push(new THREE.Vector3(x,y+0.33,z)); };
  // Rundweg (auf Brücken: Feld auf dem Deck)
  const n = Math.round(2*Math.PI*RING_R/3.3);
  for(let i=0;i<n;i++){
    const a = (i+0.5)/n*Math.PI*2; const x=Math.cos(a)*RING_R, z=Math.sin(a)*RING_R;
    const by = bridgeY(x,z);
    if(by!=null){ put(x,z,by); continue; }
    if(riverDist(x,z) < riverW(x,z)+1.6) continue;
    put(x,z);
  }
  // Speichen: Startplatz → Rundweg → Brücke → Drehscheibe
  AREAS.forEach(A=>{
    for(let r=START_R-4.6; r>HUB_WATER+1.2; r-=3.3){
      if(Math.abs(r-RING_R)<2.4) continue;
      const x=A.dir.x*r, z=A.dir.z*r;
      put(x,z);
    }
  });
  B.build(g);
  return spaces;
}

function buildStarts(g, anim){
  const pads = [];
  AREAS.forEach((A,ai)=>{
    const c = A.dir.clone().multiplyScalar(START_R);
    const y = heightAt(c.x,c.z);
    const grp = new THREE.Group(); grp.position.set(c.x,y,c.z); grp.rotation.y = Math.atan2(-A.dir.x,-A.dir.z); g.add(grp);
    const plat = new THREE.Mesh(new THREE.CylinderGeometry(3.4,3.8,0.7,48), std('#eef1ff',{ roughness:0.35, metalness:0.2 }));
    plat.position.y = 0.2; plat.castShadow = true; plat.receiveShadow = true; grp.add(plat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.45,0.12,8,64), glow(...new THREE.Color(A.color).multiplyScalar(2.6).toArray()));
    ring.rotation.x = Math.PI/2; ring.position.y = 0.58; grp.add(ring);
    // Torbogen mit Gebietsnamen
    const arch = new THREE.Mesh(new THREE.TorusGeometry(3.1,0.22,10,48,Math.PI), std(A.color,{ emissive:A.color, emissiveIntensity:0.5, roughness:0.4 }));
    arch.position.set(0,0.5,-2.6); arch.castShadow = true; grp.add(arch);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4,1.375), new THREE.MeshBasicMaterial({ map:signTexture(A.name, A.color), transparent:true, side:THREE.DoubleSide }));
    sign.position.set(0,4.3,-2.6); grp.add(sign);
    const spots = [-1,1].map(s=>{
      const p = c.clone().addScaledVector(A.perp, s*1.45); p.y = y+0.56;
      const circle = new THREE.Mesh(new THREE.RingGeometry(0.78,0.98,40), new THREE.MeshBasicMaterial({ color:new THREE.Color(A.color).multiplyScalar(2), transparent:true, opacity:0.9, side:THREE.DoubleSide }));
      circle.rotation.x = -Math.PI/2; circle.position.set(p.x, p.y+0.01, p.z); g.add(circle);
      return { pos:p, circle };
    });
    A.start = c.clone().setY(y+0.56);
    pads.push({ area:A, spots, ring });
  });
  anim.push(t=>pads.forEach((p,i)=>p.spots.forEach((s,k)=>{ s.circle.material.opacity = 0.6+0.35*Math.sin(t*3+i+k); })));
  return pads;
}

// ---------- Gesamtaufbau ----------
export function buildBoard(renderer, baseEnv){
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color('#e7a38a').lerp(new THREE.Color('#5a3f8a'),0.45), 0.0011);
  const city = buildCity(scene, { minDist:135, groundY:0 });

  const anim = [];
  const world = new THREE.Group(); scene.add(world);
  world.add(buildPlaza());
  const water = buildWater(); world.add(water.mesh);
  const terrain = buildTerrain(); world.add(terrain);
  const dome = buildDome(); world.add(dome.group);

  // Brücken: über die vier Flussarme (auf dem Rundweg) und zur Drehscheibe
  const bg = new THREE.Group(); world.add(bg);
  [0, Math.PI/2, Math.PI, Math.PI*1.5].forEach(a=>{
    const span = 0.2;
    const p = ang=>new THREE.Vector3(Math.cos(ang)*RING_R, 0, Math.sin(ang)*RING_R);
    addBridge(bg, p(a-span), p(a+span), 'wood');
  });
  AREAS.forEach(A=>addBridge(bg, A.dir.clone().multiplyScalar(HUB_WATER+2.2), A.dir.clone().multiplyScalar(HUB_R-1.2), 'hub'));

  const B = new Batch();
  const deco = new THREE.Group(); world.add(deco);
  buildWestern(deco, B, anim);
  buildLullaby(deco, B, anim);
  buildGrusel(deco, B, anim);
  buildVulkan(deco, B, anim);
  B.build(deco);
  buildHub(world, anim);
  const spaces = buildSpaces(world);
  const pads = buildStarts(world, anim);

  // Licht
  const hemi = new THREE.HemisphereLight('#fff1e0', '#6c5a8c', 1.15); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0dc', 2.8);
  sun.position.set(-60, 110, 50); sun.target.position.set(0,0,0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera, { left:-72, right:72, top:72, bottom:-72, near:20, far:260 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const rim = new THREE.DirectionalLight('#9fb8ff', 0.8); rim.position.set(60,40,-80); scene.add(rim);

  // Umgebungsreflexion
  if(baseEnv){ scene.environment = baseEnv; scene.environmentIntensity = 0.35; }

  function update(t, dt){
    city.update(t, dt);
    water.mat.uniforms.uTime.value = t;
    dome.mat.uniforms.uTime.value = t;
    anim.forEach(f=>f(t,dt));
  }
  return { scene, update, sun, pads, spaces, dome, heightAt, hubY:HUB_Y };
}
