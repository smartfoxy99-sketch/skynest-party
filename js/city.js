// Futuristische Stadt hinter der Glasfront: Himmel, Wolken, Hochhäuser, fliegende Autos.
import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.35, 0.12, -1).normalize();
export const HORIZON = new THREE.Color('#f3a07f');

const rand = mulberry(7);
function mulberry(a){return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const R = (a,b)=>a+(b-a)*rand();

// ---------- Himmel ----------
function makeSky(){
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite:false, fog:false,
    uniforms:{ uSun:{value:SUN_DIR}, uTime:{value:0} },
    vertexShader:`varying vec3 vDir; void main(){ vDir=normalize(position); vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position=p.xyww; }`,
    fragmentShader:`
      varying vec3 vDir; uniform vec3 uSun; uniform float uTime;
      float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
      void main(){
        float h = vDir.y;
        vec3 top = vec3(0.05,0.07,0.22);
        vec3 mid = vec3(0.30,0.22,0.55);
        vec3 low = vec3(0.95,0.48,0.45);
        vec3 hor = vec3(1.00,0.72,0.50);
        vec3 c = mix(hor, low, smoothstep(-0.02,0.08,h));
        c = mix(c, mid, smoothstep(0.06,0.30,h));
        c = mix(c, top, smoothstep(0.28,0.85,h));
        c = mix(c, vec3(0.55,0.35,0.55), smoothstep(0.0,-0.25,h));
        float s = max(dot(vDir,uSun),0.);
        c += vec3(1.0,0.55,0.30)*pow(s,8.)*0.28 + vec3(1.0,0.8,0.55)*pow(s,60.)*0.35;
        c += vec3(1.1,0.9,0.7)*smoothstep(0.9975,0.9985,s)*0.6;   // Sonnenscheibe
        // Sterne oben
        vec2 g = floor(vec2(atan(vDir.z,vDir.x)*180., h*180.));
        float st = step(0.996,hash(g)) * smoothstep(0.35,0.7,h);
        c += st*(0.6+0.4*sin(uTime*2.+hash(g+3.)*40.));
        gl_FragColor = vec4(c,1.);
      }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1800,48,24), mat);
  sky.renderOrder = -10;
  return sky;
}

// ---------- Fenster-Shader für Gebäude ----------
function buildingMaterial(){
  const m = new THREE.MeshBasicMaterial({ color:0xffffff, vertexColors:false });
  m.onBeforeCompile = (s)=>{
    s.uniforms.uSun = {value:SUN_DIR};
    s.uniforms.uTime = {value:0};
    m.userData.shader = s;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; varying vec3 vWN; varying float vSeed; varying float vTop;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        mat4 im = mat4(1.);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vec4 wp4 = modelMatrix * im * vec4(transformed,1.);
        vWP = wp4.xyz;
        vWN = normalize(mat3(modelMatrix) * mat3(im) * normal);
        vSeed = fract(sin(dot(im[3].xz, vec2(12.9898,78.233)))*43758.5453);
        vTop = im[3].y + im[1].y*0.5;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; varying vec3 vWN; varying float vSeed; varying float vTop; uniform vec3 uSun; uniform float uTime;
        float h21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }`)
      .replace('vec3 outgoingLight = reflectedLight.indirectDiffuse;', `
        vec3 n = normalize(vWN);
        float lam = 0.42 + 0.58*max(dot(n, normalize(vec3(uSun.x,0.6,uSun.z))),0.);
        float skyl = 0.15*max(n.y,0.);
        vec3 base = diffuseColor.rgb*(lam+skyl);
        // Rimlicht vom Sonnenuntergang
        base += vec3(1.0,0.55,0.35)*pow(clamp(1.-abs(dot(n,vec3(0.,0.,1.))),0.,1.),3.)*0.08;
        float side = 1.-step(0.6,abs(n.y));
        float u = abs(n.x)>abs(n.z) ? vWP.z : vWP.x;
        vec2 cell = vec2(u/2.6, vWP.y/3.4);
        vec2 f = fract(cell); vec2 id = floor(cell);
        float win = smoothstep(.16,.24,f.x)*smoothstep(.84,.76,f.x)*smoothstep(.22,.3,f.y)*smoothstep(.78,.7,f.y);
        vec2 fw = fwidth(cell);
        win = mix(win, 0.3, smoothstep(0.12,0.45,max(fw.x,fw.y)));
        float r = h21(id + vSeed*91.);
        float lit = step(0.52 - 0.2*vSeed, r);
        vec3 wc = mix(vec3(1.0,0.72,0.42), vec3(0.45,0.9,1.0), step(0.78, h21(id*1.7+vSeed)));
        wc = mix(wc, vec3(1.0,0.45,0.8), step(0.95, h21(id*2.3+vSeed*5.)));
        vec3 outgoingLight = base + side*win*(lit*wc*0.95 + (1.-lit)*vec3(0.05,0.06,0.12));
        // leuchtende Kante oben (Neon)
        float band = smoothstep(1.2,0.0,abs(vWP.y - vTop + 1.5)) * side * step(0.55,vSeed);
        outgoingLight += band * mix(vec3(0.3,0.95,1.0), vec3(1.0,0.35,0.75), step(0.8,vSeed)) * 1.6;`);
  };
  return m;
}

function canvasTex(w,h,draw){
  const c=document.createElement('canvas'); c.width=w; c.height=h; draw(c.getContext('2d'),w,h);
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=4; return t;
}

function cloudTexture(){
  return canvasTex(256,128,(g,w,h)=>{
    for(let i=0;i<26;i++){
      const x=R(40,w-40), y=R(50,h-30), r=R(18,46);
      const gr=g.createRadialGradient(x,y,0,x,y,r);
      gr.addColorStop(0,'rgba(255,255,255,.55)'); gr.addColorStop(1,'rgba(255,255,255,0)');
      g.fillStyle=gr; g.beginPath(); g.arc(x,y,r,0,7); g.fill();
    }
  });
}

function billboardTexture(text, a, b){
  return canvasTex(512,256,(g,w,h)=>{
    const gr=g.createLinearGradient(0,0,w,h); gr.addColorStop(0,a); gr.addColorStop(1,b);
    g.fillStyle='rgba(10,10,30,.85)'; g.fillRect(0,0,w,h);
    g.strokeStyle=gr; g.lineWidth=12; g.strokeRect(10,10,w-20,h-20);
    g.fillStyle=gr; g.font='900 92px Unbounded, Rubik, sans-serif'; g.textAlign='center'; g.textBaseline='middle';
    g.fillText(text,w/2,h/2+6);
  });
}

// ---------- Stadt ----------
// opts.minDist: freier Radius in der Mitte, opts.groundY: Höhe des Stadtbodens (Lobby: -220, wir stehen oben im HQ)
export function buildCity(scene, opts={}){
  const MIN = opts.minDist ?? 70;
  const group = new THREE.Group(); scene.add(group);
  if(opts.groundY!=null) group.position.y = opts.groundY + 220;
  const sky = makeSky(); scene.add(sky);

  const mat = buildingMaterial();
  const palette = ['#2b3170','#3a2f6e','#24406e','#4a3a7a','#2e2a58','#5a4b8c','#30507a','#6b4f8f'].map(c=>new THREE.Color(c));

  const geos = [
    new THREE.BoxGeometry(1,1,1),
    new THREE.CylinderGeometry(0.5,0.5,1,32),
    new THREE.CylinderGeometry(0.32,0.5,1,32),
    new THREE.CylinderGeometry(0.5,0.5,1,6),
  ];
  const lots = [[],[],[],[]];
  const tops = [];
  // Gebäude rund um das Hochhaus (wir stehen weit oben bei y=0; der Boden liegt bei y=-220)
  const GROUND = -220;
  for(let i=0;i<520;i++){
    const ang = R(-Math.PI*0.95, Math.PI*0.95);
    const dist = MIN + Math.pow(rand(),1.2)*620;
    const x = Math.sin(ang)*dist, z = -Math.cos(ang)*dist;
    const near = 1-THREE.MathUtils.smoothstep(dist,MIN,MIN+190);  // 1 = nah
    let topY = near>0.35 ? R(-90,-14) : R(-60,20) + (1-near)*R(0,110);
    if(rand()<0.06 && dist>MIN+90) topY += R(80,180);         // Mega-Türme
    const height = topY-GROUND;
    const wdt = R(9,20)*(dist>300?1.5:1);
    const type = rand()<0.45?0 : rand()<0.5?1 : rand()<0.6?2 : 3;
    lots[type].push({x,z,w:wdt,d:type===0?R(10,22):wdt,h:height,y:GROUND+height/2,rot:R(0,Math.PI)});
    tops.push(new THREE.Vector3(x,topY,z));
  }
  const dummy = new THREE.Object3D();
  lots.forEach((arr,t)=>{
    const im = new THREE.InstancedMesh(geos[t], mat, arr.length);
    arr.forEach((b,i)=>{
      dummy.position.set(b.x,b.y,b.z); dummy.rotation.set(0,b.rot,0); dummy.scale.set(b.w,b.h,b.d); dummy.updateMatrix();
      im.setMatrixAt(i,dummy.matrix);
      im.setColorAt(i, palette[(Math.random()*palette.length)|0]);
    });
    im.frustumCulled = false;
    group.add(im);
  });

  // Antennen-Lichter (blinken)
  const beaconGeo = new THREE.SphereGeometry(0.9,12,8);
  const beaconMat = new THREE.MeshBasicMaterial({color:new THREE.Color(4,0.4,0.5), fog:true, toneMapped:true});
  const beacons = new THREE.InstancedMesh(beaconGeo, beaconMat, tops.length);
  tops.forEach((p,i)=>{ dummy.position.copy(p).add(new THREE.Vector3(0,1.5,0)); dummy.rotation.set(0,0,0); dummy.scale.setScalar(p.distanceTo(new THREE.Vector3())>300?2.2:1); dummy.updateMatrix(); beacons.setMatrixAt(i,dummy.matrix); });
  group.add(beacons);

  // Hologramm-Werbetafeln
  const boards = [['PARTY!', '#4fe3ff','#ff5fa2'],['2099','#ffd23f','#ff8a3d'],['SKYNEST','#7cff6b','#4fe3ff'],['NEO','#b18cff','#ff5fa2']];
  boards.forEach(([t,a,b],i)=>{
    const tex = billboardTexture(t,a,b);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(48,24), new THREE.MeshBasicMaterial({map:tex, transparent:true, side:THREE.DoubleSide, color:new THREE.Color(1.6,1.6,1.6), blending:THREE.AdditiveBlending, depthWrite:false}));
    const ang = [-0.55,0.42,-0.15,0.85][i];
    const d = [150,190,320,260][i];
    m.position.set(Math.sin(ang)*d, [-10,18,40,-5][i], -Math.cos(ang)*d);
    m.lookAt(0,m.position.y,0);
    group.add(m);
  });

  // Wolken / Dunst unter uns und am Horizont
  const ct = cloudTexture();
  const clouds = new THREE.Group(); group.add(clouds);
  for(let i=0;i<40;i++){
    const s = new THREE.Sprite(new THREE.SpriteMaterial({map:ct, color:new THREE.Color().setHSL(R(0.88,1.02)%1,0.6,R(0.75,0.88)), transparent:true, opacity:R(0.35,0.7), depthWrite:false, fog:true}));
    const ang = R(-1.6,1.6), d = R(140,700);
    s.position.set(Math.sin(ang)*d, R(-120,-35) + (d>450?R(0,60):0), -Math.cos(ang)*d);
    const sc = R(120,320); s.scale.set(sc, sc*0.45, 1);
    s.userData.speed = R(0.6,2.2);
    clouds.add(s);
  }

  // Boden mit Lichtraster weit unten
  const grid = canvasTex(256,256,(g,w,h)=>{g.fillStyle='#120c2a';g.fillRect(0,0,w,h);g.strokeStyle='rgba(255,170,90,.9)';g.lineWidth=3;for(let i=0;i<=w;i+=32){g.beginPath();g.moveTo(i,0);g.lineTo(i,h);g.stroke();g.beginPath();g.moveTo(0,i);g.lineTo(w,i);g.stroke();}});
  grid.wrapS=grid.wrapT=THREE.RepeatWrapping; grid.repeat.set(60,60);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000,3000), new THREE.MeshBasicMaterial({map:grid}));
  ground.rotation.x=-Math.PI/2; ground.position.y=GROUND; group.add(ground);

  // ---------- Fliegende Autos ----------
  const carGeo = new THREE.CapsuleGeometry(0.9,2.6,6,16); carGeo.rotateZ(Math.PI/2); carGeo.scale(1,0.55,0.8);
  const carMat = new THREE.MeshBasicMaterial({color:0xffffff});
  carMat.onBeforeCompile = s=>{
    s.fragmentShader = s.fragmentShader.replace('vec3 outgoingLight = reflectedLight.indirectDiffuse;',
      'vec3 outgoingLight = reflectedLight.indirectDiffuse * 0.9;');
  };
  const lanes = [];
  const N_LANES = 22;
  for(let i=0;i<N_LANES;i++){
    const curved = rand()<0.45;
    lanes.push({
      curved,
      y: R(-45,45),
      r: R(40,260),          // für Ringbahnen um das HQ
      z: -R(45,380),         // für gerade Bahnen
      angle: R(-0.6,0.6),
      dir: rand()<0.5?1:-1,
      speed: curved ? R(0.05,0.14) : R(18,45),
      count: 3+((rand()*6)|0),
      gap: curved ? R(0.08,0.25) : R(30,80),
    });
  }
  const cars = [];
  lanes.forEach(l=>{ for(let k=0;k<l.count;k++) cars.push({lane:l, off:k*l.gap + R(0,l.gap*0.4), col:palette[(rand()*8)|0].clone().offsetHSL(0,0.1,0.25)}); });
  const carMesh = new THREE.InstancedMesh(carGeo, carMat, cars.length);
  cars.forEach((c,i)=>carMesh.setColorAt(i,c.col));
  carMesh.frustumCulled=false; group.add(carMesh);
  const lightGeo = new THREE.SphereGeometry(0.45,8,6);
  const headMesh = new THREE.InstancedMesh(lightGeo, new THREE.MeshBasicMaterial({color:new THREE.Color(5,4.6,3.6)}), cars.length);
  const tailMesh = new THREE.InstancedMesh(lightGeo, new THREE.MeshBasicMaterial({color:new THREE.Color(5,0.4,0.6)}), cars.length);
  headMesh.frustumCulled = tailMesh.frustumCulled = false;
  group.add(headMesh, tailMesh);
  // Lichtspuren
  const trailGeo = new THREE.PlaneGeometry(1,0.35); trailGeo.translate(-0.5,0,0);
  const trailMat = new THREE.ShaderMaterial({transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide,
    vertexShader:`varying vec2 vUv; varying vec3 vC; void main(){vUv=uv; vC=instanceColor; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 vUv; varying vec3 vC; void main(){ float a=vUv.x*vUv.x*(1.-abs(vUv.y-.5)*2.); gl_FragColor=vec4(vC*a*1.4,1.);}`});
  const trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, cars.length);
  cars.forEach((c,i)=>trailMesh.setColorAt(i, new THREE.Color().setHSL(rand()<0.5?0.53:0.92,1,0.6)));
  trailMesh.frustumCulled=false; group.add(trailMesh);

  const pos = new THREE.Vector3(), fwd = new THREE.Vector3(), q = new THREE.Quaternion(), m4 = new THREE.Matrix4();
  const X = new THREE.Vector3(1,0,0);
  function carPose(c,t){
    const l=c.lane;
    if(l.curved){
      const a = l.dir*(t*l.speed) + c.off*l.dir;
      // Bogen hinter dem Gebäude (vorne liegen die Glasfronten)
      const th = a;
      pos.set(Math.sin(th)*l.r, l.y + Math.sin(th*3+l.r)*2, -Math.cos(th)*l.r);
      fwd.set(Math.cos(th),0,Math.sin(th)).multiplyScalar(l.dir);
    } else {
      const span = 900;
      let s = ((t*l.speed*l.dir + c.off) % span + span) % span - span/2;
      fwd.set(Math.cos(l.angle),0,Math.sin(l.angle));
      pos.set(0,l.y,l.z).addScaledVector(fwd,s);
      pos.y += Math.sin(s*0.02)*1.5;
      fwd.multiplyScalar(l.dir);
    }
    q.setFromUnitVectors(X,fwd);
  }

  const tmp = new THREE.Vector3();
  function update(t, dt){
    sky.material.uniforms.uTime.value = t;
    cars.forEach((c,i)=>{
      carPose(c,t);
      m4.compose(pos,q,new THREE.Vector3(1,1,1)); carMesh.setMatrixAt(i,m4);
      tmp.copy(fwd).multiplyScalar(2.3).add(pos); m4.compose(tmp,q,new THREE.Vector3(1,0.6,0.9)); headMesh.setMatrixAt(i,m4);
      tmp.copy(fwd).multiplyScalar(-2.3).add(pos); m4.compose(tmp,q,new THREE.Vector3(1,0.6,1.3)); tailMesh.setMatrixAt(i,m4);
      tmp.copy(fwd).multiplyScalar(-2.4).add(pos); m4.compose(tmp,q,new THREE.Vector3(26,1,1)); trailMesh.setMatrixAt(i,m4);
    });
    carMesh.instanceMatrix.needsUpdate = headMesh.instanceMatrix.needsUpdate = tailMesh.instanceMatrix.needsUpdate = trailMesh.instanceMatrix.needsUpdate = true;
    // Blinklichter
    const on = (Math.sin(t*3)>0.2);
    beaconMat.color.setRGB(on?5:0.6, on?0.4:0.05, on?0.5:0.06);
    clouds.children.forEach(s=>{ s.position.x += s.userData.speed*dt; if(s.position.x>800) s.position.x=-800; });
  }
  return { group, sky, update };
}
