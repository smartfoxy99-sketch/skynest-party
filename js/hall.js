// Das Headquarter: halbrunde Planetariums-Halle mit Glasfront, Kuppel, Spieler-Plattformen.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { SUN_DIR } from './city.js';

export const ROOM_R = 13;          // Radius der Glasfront
export const PAD_R = 8.2;          // Radius des Plattform-Bogens
export const GLASS_H = 6.2;        // Höhe der Glasfront
const ARC = THREE.MathUtils.degToRad(115); // Glasfront von -115° bis +115° (0° = Blick nach -Z)

// Plattform-Reihenfolge: innen nach außen, abwechselnd links/rechts
const PAD_ANGLES = [-7.5, 7.5, -22.5, 22.5, -37.5, 37.5, -52.5, 52.5].map(THREE.MathUtils.degToRad);
export const PAD_POS = PAD_ANGLES.map(a => new THREE.Vector3(Math.sin(a)*PAD_R, 0, -Math.cos(a)*PAD_R));

function canvasTex(w,h,draw){
  const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=8; return t;
}

function floorTexture(){
  return canvasTex(2048,2048,(g,w,h)=>{
    g.fillStyle='#000'; g.fillRect(0,0,w,h);
    const cx=w/2, cy=h/2;
    g.strokeStyle='rgba(120,220,255,.55)';
    for(let r=120;r<1024;r+=118){ g.lineWidth = r%236<118?2:5; g.beginPath(); g.arc(cx,cy,r,0,Math.PI*2); g.stroke(); }
    g.strokeStyle='rgba(120,220,255,.18)'; g.lineWidth=2;
    for(let i=0;i<48;i++){ const a=i/48*Math.PI*2; g.beginPath(); g.moveTo(cx+Math.cos(a)*120,cy+Math.sin(a)*120); g.lineTo(cx+Math.cos(a)*1020,cy+Math.sin(a)*1020); g.stroke(); }
    // Mittelemblem
    g.strokeStyle='rgba(255,120,200,.7)'; g.lineWidth=6; g.beginPath(); g.arc(cx,cy,90,0,Math.PI*2); g.stroke();
  });
}

function padTopTexture(){
  return canvasTex(512,512,(g,w,h)=>{
    const c=w/2;
    g.clearRect(0,0,w,h);
    g.strokeStyle='#fff';
    g.lineWidth=10; g.beginPath(); g.arc(c,c,236,0,Math.PI*2); g.stroke();
    g.lineWidth=4; g.beginPath(); g.arc(c,c,200,0,Math.PI*2); g.stroke();
    g.lineWidth=14;
    for(let i=0;i<6;i++){ g.beginPath(); g.arc(c,c,168,i*Math.PI/3+0.15,i*Math.PI/3+0.85); g.stroke(); }
    const gr=g.createRadialGradient(c,c,0,c,c,150); gr.addColorStop(0,'rgba(255,255,255,.35)'); gr.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=gr; g.beginPath(); g.arc(c,c,150,0,7); g.fill();
  });
}

function glowTexture(){
  return canvasTex(256,256,(g,w,h)=>{
    const gr=g.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
    gr.addColorStop(0,'rgba(255,255,255,1)'); gr.addColorStop(0.35,'rgba(255,255,255,.35)'); gr.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle=gr; g.fillRect(0,0,w,h);
  });
}

// Weiche, abgerundete Plattform per Lathe-Profil
function padGeometry(){
  const pts=[];
  const r=1.25, h=0.22, b=0.09;
  pts.push(new THREE.Vector2(0,0));
  pts.push(new THREE.Vector2(r-0.05,0));
  for(let i=0;i<=8;i++){ const a=i/8*Math.PI/2; pts.push(new THREE.Vector2(r-b+Math.sin(a)*b, h-b-Math.cos(a)*b + b*0)); }
  for(let i=0;i<=8;i++){ const a=i/8*Math.PI/2; pts.push(new THREE.Vector2(r-b+Math.cos(a)*b, h-b+Math.sin(a)*b)); }
  pts.push(new THREE.Vector2(0,h));
  return new THREE.LatheGeometry(pts,96);
}

function beamMaterial(color){
  return new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide,
    uniforms:{ uColor:{value:new THREE.Color(color)}, uTime:{value:0}, uOpacity:{value:0} },
    vertexShader:`varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
    fragmentShader:`varying vec2 vUv; varying vec3 vN; varying vec3 vV; uniform vec3 uColor; uniform float uTime; uniform float uOpacity;
      void main(){
        float fall = pow(1.-vUv.y, 2.2);
        float edge = pow(clamp(1.-abs(dot(normalize(vN),normalize(vV))),0.,1.), 1.5);
        float lines = 0.75 + 0.25*sin(vUv.y*40. - uTime*4.);
        float a = fall*(0.25+edge)*lines*uOpacity;
        gl_FragColor = vec4(uColor*a*1.6, 1.);
      }`
  });
}

export function buildHall(scene){
  const hall = new THREE.Group(); scene.add(hall);

  // ----- Boden: Spiegel + halbtransparenter Belag -----
  const mirror = new Reflector(new THREE.CircleGeometry(ROOM_R+0.3, 96), {
    clipBias:0.003, textureWidth:768, textureHeight:768, color:0x8a90b0
  });
  mirror.rotation.x = -Math.PI/2; mirror.position.y = -0.002;
  hall.add(mirror);

  const ft = floorTexture();
  const floorMat = new THREE.MeshStandardMaterial({
    color:0x161a33, roughness:0.32, metalness:0.55, transparent:true, opacity:0.82,
    emissive:0xffffff, emissiveMap:ft, emissiveIntensity:0.55
  });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(ROOM_R+0.3, 96), floorMat);
  floor.rotation.x = -Math.PI/2; floor.receiveShadow = true;
  hall.add(floor);

  // ----- Glasfront -----
  const glassMat = new THREE.MeshPhysicalMaterial({
    color:0x9fd8ff, roughness:0.05, metalness:0.0, transparent:true, opacity:0.05,
    side:THREE.DoubleSide, depthWrite:false, clearcoat:0.3, envMapIntensity:0.12
  });
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(ROOM_R,ROOM_R,GLASS_H,128,1,true, Math.PI-ARC, ARC*2), glassMat);
  glass.position.y = GLASS_H/2; glass.renderOrder = 2;
  hall.add(glass);

  const frameMat = new THREE.MeshStandardMaterial({color:0x2a2f52, roughness:0.35, metalness:0.85});
  const lightStripMat = new THREE.MeshBasicMaterial({color:new THREE.Color(0.4,1.6,2.2)});
  const pillarStripMat = new THREE.MeshBasicMaterial({color:new THREE.Color(0.25,0.8,1.1)});
  const pinkStripMat = new THREE.MeshBasicMaterial({color:new THREE.Color(3.0,0.7,1.8)});
  // Sprossen (vertikal) – abgerundete Profile
  const mull = new THREE.CapsuleGeometry(0.07, GLASS_H, 4, 12);
  const N_M = 20;
  for(let i=0;i<=N_M;i++){
    const a = -ARC + i/N_M*ARC*2;
    const m = new THREE.Mesh(mull, frameMat);
    m.position.set(Math.sin(a)*ROOM_R, GLASS_H/2, -Math.cos(a)*ROOM_R);
    hall.add(m);
  }
  // Stützpfeiler
  const pillarGeo = new THREE.CapsuleGeometry(0.32, GLASS_H+1, 8, 24);
  [-ARC,-ARC*0.62,-ARC*0.3,ARC*0.3,ARC*0.62,ARC].forEach(a=>{
    const p = new THREE.Mesh(pillarGeo, frameMat);
    p.position.set(Math.sin(a)*(ROOM_R+0.15), GLASS_H/2, -Math.cos(a)*(ROOM_R+0.15));
    p.castShadow = true;
    hall.add(p);
    const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, GLASS_H-0.6, 4, 8), pillarStripMat);
    s.position.copy(p.position).multiplyScalar((ROOM_R-0.2)/(ROOM_R+0.15)); s.position.y = GLASS_H/2;
    hall.add(s);
  });
  // Rahmenringe unten/oben + Lichtband
  const ringArc = (r, tube, mat, y)=>{
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 12, 160, ARC*2), mat);
    t.rotation.x = Math.PI/2; t.rotation.z = -Math.PI/2 - ARC; t.position.y = y; hall.add(t); return t;
  };
  ringArc(ROOM_R, 0.12, frameMat, 0.05);
  ringArc(ROOM_R, 0.16, frameMat, GLASS_H);
  ringArc(ROOM_R-0.15, 0.05, lightStripMat, GLASS_H-0.22);
  ringArc(ROOM_R-0.25, 0.04, pinkStripMat, 0.12);
  // Geländer/Brüstung vor dem Glas
  ringArc(ROOM_R-0.7, 0.05, frameMat, 1.05);
  ringArc(ROOM_R-0.7, 0.035, lightStripMat, 1.08);
  for(let i=0;i<=24;i++){
    const a = -ARC + i/24*ARC*2;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035,0.035,1.05,10), frameMat);
    post.position.set(Math.sin(a)*(ROOM_R-0.7), 0.52, -Math.cos(a)*(ROOM_R-0.7));
    hall.add(post);
  }

  // ----- Kuppel (Planetarium) -----
  const domeMat = new THREE.MeshStandardMaterial({color:0x14173a, roughness:0.75, metalness:0.2, side:THREE.BackSide});
  const dome = new THREE.Mesh(new THREE.SphereGeometry(ROOM_R+0.2, 96, 48, 0, Math.PI*2, 0, Math.PI/2), domeMat);
  dome.scale.y = 0.55; dome.position.y = GLASS_H; hall.add(dome);
  // Rippen
  const ribMat = new THREE.MeshStandardMaterial({color:0x353b70, roughness:0.4, metalness:0.8});
  for(let i=0;i<16;i++){
    const rib = new THREE.Mesh(new THREE.TorusGeometry(ROOM_R, 0.09, 8, 64, Math.PI/2), ribMat);
    rib.scale.y = 0.55;
    const g = new THREE.Group(); g.add(rib); g.rotation.y = i/16*Math.PI*2; g.position.y = GLASS_H;
    hall.add(g);
  }
  [0.35,0.65,0.85].forEach((f,i)=>{
    const ang = Math.asin(f); const rr = Math.cos(ang)*ROOM_R; const yy = GLASS_H + f*ROOM_R*0.55;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rr-0.05, i===1?0.06:0.09, 8, 128), i===1?lightStripMat:ribMat);
    ring.rotation.x = Math.PI/2; ring.position.y = yy; hall.add(ring);
  });
  // Sternenprojektion an der Kuppel
  const starPos=[];
  for(let i=0;i<900;i++){
    const u=Math.random()*Math.PI*2, v=Math.acos(1-Math.random()*0.95);
    starPos.push(Math.sin(v)*Math.cos(u)*(ROOM_R-0.1), Math.cos(v)*(ROOM_R-0.1)*0.55+GLASS_H, Math.sin(v)*Math.sin(u)*(ROOM_R-0.1));
  }
  const starGeo = new THREE.BufferGeometry(); starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos,3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({color:new THREE.Color(1.4,1.5,2.2), size:0.07, sizeAttenuation:true}));
  hall.add(stars);

  // Rückwand hinter der Kamera (geschlossen)
  const backWall = new THREE.Mesh(
    new THREE.CylinderGeometry(ROOM_R+0.2,ROOM_R+0.2,GLASS_H,64,1,true, Math.PI+ARC, Math.PI*2-ARC*2),
    new THREE.MeshStandardMaterial({color:0x1b1f44, roughness:0.6, metalness:0.3, side:THREE.BackSide}));
  backWall.position.y = GLASS_H/2; hall.add(backWall);

  // ----- Hologramm-Planet über der Gruppe -----
  const holo = new THREE.Group(); holo.position.set(0, 7.6, -7.5); hall.add(holo);
  const holoMat = new THREE.ShaderMaterial({ transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{uTime:{value:0}},
    vertexShader:`varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP=position; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`,
    fragmentShader:`varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uTime;
      void main(){ float f=pow(clamp(1.-dot(normalize(vN),normalize(vV)),0.,1.),2.); float lat=smoothstep(.06,0.,abs(fract(vP.y*3.)-.5)-.44); float lon=smoothstep(.05,0.,abs(fract(atan(vP.z,vP.x)*1.9)-.5)-.46);
        float scan=0.6+0.4*sin(vP.y*16.-uTime*3.);
        vec3 c=mix(vec3(.25,.9,1.),vec3(1.,.4,.8),f); gl_FragColor=vec4(c*(f*1.3+ (lat+lon)*.5)*scan,1.);}`});
  const planet = new THREE.Mesh(new THREE.SphereGeometry(1.1,64,32), holoMat); holo.add(planet);
  const pring = new THREE.Mesh(new THREE.TorusGeometry(1.9,0.025,8,128), new THREE.MeshBasicMaterial({color:new THREE.Color(1.2,2.6,3.2), transparent:true, opacity:0.9}));
  pring.rotation.x = Math.PI/2.3; holo.add(pring);
  const pring2 = new THREE.Mesh(new THREE.TorusGeometry(2.3,0.015,8,128), new THREE.MeshBasicMaterial({color:new THREE.Color(3,1,2.2)}));
  pring2.rotation.x = Math.PI/1.8; holo.add(pring2);
  // Projektorkegel von der Decke
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 1.6, 4, 48, 1, true), beamMaterial('#59e1ff'));
  cone.material.uniforms.uOpacity.value = 0.35; cone.rotation.x = Math.PI; cone.position.y = 2.2; holo.add(cone);

  // ----- Plattformen -----
  const padGeo = padGeometry();
  const padMat = new THREE.MeshPhysicalMaterial({color:0x2b3266, roughness:0.25, metalness:0.7, clearcoat:1, clearcoatRoughness:0.15});
  const topTex = padTopTexture();
  const glowTex = glowTexture();
  const pads = PAD_POS.map((p,i)=>{
    const g = new THREE.Group(); g.position.copy(p);
    g.lookAt(0,0,4); // Richtung Kamera
    const base = new THREE.Mesh(padGeo, padMat); base.castShadow=false; base.receiveShadow=true; g.add(base);
    const topMat = new THREE.MeshBasicMaterial({map:topTex, transparent:true, color:new THREE.Color(0.5,0.6,0.8), depthWrite:false, blending:THREE.AdditiveBlending});
    const top = new THREE.Mesh(new THREE.CircleGeometry(1.15,64), topMat); top.rotation.x=-Math.PI/2; top.position.y=0.225; g.add(top);
    const rimMat = new THREE.MeshBasicMaterial({color:new THREE.Color(0.4,0.6,1)});
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.26,0.035,12,96), rimMat); rim.rotation.x=Math.PI/2; rim.position.y=0.13; g.add(rim);
    const poolMat = new THREE.MeshBasicMaterial({map:glowTex, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, color:new THREE.Color(0.2,0.3,0.6)});
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(5.2,5.2), poolMat); pool.rotation.x=-Math.PI/2; pool.position.y=0.01; g.add(pool);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.15,1.15,5,64,1,true), beamMaterial('#ffffff'));
    beam.geometry.translate(0,2.5,0); beam.position.y=0.22; g.add(beam);
    g.scale.setScalar(0.001); g.visible=false;
    hall.add(g);
    return { group:g, top, topMat, rim, rimMat, pool, poolMat, beam, shown:false, scale:0, color:new THREE.Color('#6b84ff'), occupied:false, flash:0 };
  });

  // ----- Schwebende Staubpartikel -----
  const dustN = 350, dp = new Float32Array(dustN*3);
  for(let i=0;i<dustN;i++){ const a=Math.random()*Math.PI*2, r=Math.sqrt(Math.random())*ROOM_R; dp[i*3]=Math.sin(a)*r; dp[i*3+1]=Math.random()*9; dp[i*3+2]=-Math.cos(a)*r; }
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dp,3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({map:glowTex, size:0.09, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, color:new THREE.Color(0.9,0.85,1.3)}));
  hall.add(dust);

  // ----- Licht -----
  scene.add(new THREE.HemisphereLight(0x8fa6ff, 0x2a1840, 0.6));
  const sun = new THREE.DirectionalLight(0xffb48a, 1.6);
  sun.position.copy(SUN_DIR).multiplyScalar(30).setY(14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera, {left:-14,right:14,top:14,bottom:-14,near:1,far:70});
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 4;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fc4ff, 1.1); fill.position.set(2,6,14); scene.add(fill);
  const cyanL = new THREE.PointLight(0x4fe3ff, 30, 22, 1.6); cyanL.position.set(-8,4,-4); scene.add(cyanL);
  const pinkL = new THREE.PointLight(0xff5fa2, 30, 22, 1.6); pinkL.position.set(8,4,-4); scene.add(pinkL);
  const holoL = new THREE.PointLight(0x7fd8ff, 16, 14, 1.8); holoL.position.copy(holo.position); scene.add(holoL);

  const tmpC = new THREE.Color();
  function update(t, dt, nVisible){
    holoMat.uniforms.uTime.value = t;
    cone.material.uniforms.uTime.value = t;
    planet.rotation.y = t*0.25; pring.rotation.z = t*0.4; pring2.rotation.z = -t*0.3;
    holo.position.y = 7.6 + Math.sin(t*0.8)*0.12;
    const arr = dust.geometry.attributes.position.array;
    for(let i=0;i<dustN;i++){ arr[i*3+1] += dt*0.12; if(arr[i*3+1]>9) arr[i*3+1]=0; arr[i*3] += Math.sin(t*0.3+i)*dt*0.03; }
    dust.geometry.attributes.position.needsUpdate = true;

    pads.forEach((p,i)=>{
      const want = i < nVisible;
      p.scale += ((want?1:0) - p.scale) * Math.min(1, dt*6);
      p.group.visible = p.scale > 0.01;
      const s = easeOutBack(Math.min(1,Math.max(0,p.scale)));
      p.group.scale.setScalar(Math.max(0.001,s));
      p.flash = Math.max(0, p.flash - dt*1.2);
      const target = p.occupied ? p.color : tmpC.set('#5a6cff');
      const k = p.occupied ? 1 : 0.35 + 0.15*Math.sin(t*2+i);
      p.rimMat.color.copy(target).multiplyScalar(2.2*k + p.flash*4);
      p.topMat.color.copy(target).multiplyScalar(1.1*k + p.flash*2);
      p.poolMat.color.copy(target).multiplyScalar(0.55*k + p.flash);
      p.top.rotation.z = t*(p.occupied?0.6:0.2)*(i%2?1:-1);
      const bm = p.beam.material.uniforms;
      bm.uTime.value = t + i;
      bm.uColor.value.copy(target);
      const bTarget = (p.occupied?0.16:0.07) + p.flash*0.7;
      bm.uOpacity.value += (bTarget - bm.uOpacity.value)*Math.min(1,dt*5);
    });
  }
  return { hall, pads, mirror, update, sun };
}

function easeOutBack(x){ const c1=1.70158, c3=c1+1; return 1 + c3*Math.pow(x-1,3) + c1*Math.pow(x-1,2); }
