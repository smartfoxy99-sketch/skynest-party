// Platzhalter-Charaktere: runde "Bohnen-Bots" mit Visier, schwebenden Händen und Antenne.
import * as THREE from 'three';
import { instantiateSkin } from './skins.js';
import { anzeige } from './minigames/netzlage.js';

const shared = {};
function geos(){
  if(shared.body) return shared;
  shared.body = new THREE.CapsuleGeometry(0.5, 0.55, 16, 48);
  shared.visor = new THREE.SphereGeometry(0.42, 48, 32, Math.PI*0.08, Math.PI*0.84, Math.PI*0.28, Math.PI*0.34);
  shared.eye = new THREE.CapsuleGeometry(0.055, 0.09, 6, 12);
  shared.hand = new THREE.SphereGeometry(0.15, 32, 16);
  shared.foot = new THREE.SphereGeometry(0.17, 32, 16, 0, Math.PI*2, 0, Math.PI/2);
  shared.antenna = new THREE.CylinderGeometry(0.018, 0.025, 0.32, 10);
  shared.tip = new THREE.SphereGeometry(0.065, 20, 12);
  shared.pack = new THREE.CapsuleGeometry(0.18, 0.28, 8, 24);
  shared.belly = new THREE.TorusGeometry(0.505, 0.035, 12, 64);
  const c=document.createElement('canvas'); c.width=c.height=128; const g=c.getContext('2d');
  const gr=g.createRadialGradient(64,64,0,64,64,64); gr.addColorStop(0,'rgba(0,0,0,.65)'); gr.addColorStop(1,'rgba(0,0,0,0)'); g.fillStyle=gr; g.fillRect(0,0,128,128);
  shared.shadowTex = new THREE.CanvasTexture(c);
  return shared;
}

export function createCharacter(color){
  const G = geos();
  const col = new THREE.Color(color);
  const root = new THREE.Group();
  const bodyG = new THREE.Group(); root.add(bodyG);

  const bodyMat = new THREE.MeshPhysicalMaterial({color:col, roughness:0.5, metalness:0.0, clearcoat:0.8, clearcoatRoughness:0.3});
  const body = new THREE.Mesh(G.body, bodyMat); body.position.y = 1.0; body.castShadow = true; bodyG.add(body);

  const darkMat = new THREE.MeshPhysicalMaterial({color:0x0b0f24, roughness:0.08, metalness:0.3, clearcoat:1, clearcoatRoughness:0.02});
  const visor = new THREE.Mesh(G.visor, darkMat); visor.position.set(0,1.18,0.12); visor.scale.set(1,0.95,0.95); bodyG.add(visor);

  const eyeMat = new THREE.MeshBasicMaterial({color:new THREE.Color(0.6,2.8,3.4)});
  const eyes = [-0.13,0.13].map(x=>{ const e=new THREE.Mesh(G.eye, eyeMat); e.position.set(x,1.22,0.555); bodyG.add(e); return e; });

  const trimMat = new THREE.MeshStandardMaterial({color:0xe9ecff, roughness:0.3, metalness:0.6});
  const belly = new THREE.Mesh(G.belly, trimMat); belly.rotation.x=Math.PI/2; belly.position.y=0.78; bodyG.add(belly);
  const pack = new THREE.Mesh(G.pack, trimMat); pack.position.set(0,1.0,-0.5); pack.castShadow=true; bodyG.add(pack);
  const glowMat = new THREE.MeshBasicMaterial({color:col.clone().multiplyScalar(3)});
  const packLight = new THREE.Mesh(new THREE.SphereGeometry(0.06,16,8), glowMat); packLight.position.set(0,1.05,-0.69); bodyG.add(packLight);

  const ant = new THREE.Mesh(G.antenna, trimMat); ant.position.set(0.18,1.72,-0.05); ant.rotation.z=-0.25; bodyG.add(ant);
  const tip = new THREE.Mesh(G.tip, glowMat); tip.position.set(0.22,1.88,-0.05); bodyG.add(tip);

  const handMat = new THREE.MeshPhysicalMaterial({color:0xf2f4ff, roughness:0.35, clearcoat:1});
  const hands = [-1,1].map(s=>{ const h=new THREE.Mesh(G.hand, handMat); h.position.set(s*0.68,0.82,0.08); h.castShadow=true; root.add(h); return h; });
  const feet = [-1,1].map(s=>{ const f=new THREE.Mesh(G.foot, handMat); f.position.set(s*0.2,0.26,0.05); f.scale.set(1,0.8,1.3); f.castShadow=true; root.add(f); return f; });

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.6,1.6), new THREE.MeshBasicMaterial({map:G.shadowTex, transparent:true, depthWrite:false}));
  shadow.rotation.x=-Math.PI/2; shadow.position.y=0.235; root.add(shadow);

  // Startzustand: unsichtbar, erscheint per Beam
  root.scale.setScalar(0.001);
  const state = { appear:0, target:0, seed:Math.random()*10, blink:0, nextBlink:1+Math.random()*3, wave:0 };

  // ---- Skin (GLB-Modell) statt Bohnen-Bot ----
  let skin = null, skinWant = null, skinToken = 0;
  const beanParts = [bodyG, ...hands, ...feet];
  async function setSkin(id){
    if(!id || id===skinWant) return;
    skinWant = id;
    const token = ++skinToken;
    try{
      const inst = await instantiateSkin(id);
      if(token!==skinToken) return;            // inzwischen anderer Skin gewählt
      if(skin) root.remove(skin.holder);
      skin = inst;
      skin.holder.position.y = 0.0;
      root.add(skin.holder);
      beanParts.forEach(o=>o.visible=false);
      shadow.scale.setScalar(1.1); shadow.position.y = 0.01;
      if(state.target>0) skin.play('Winken', { once:true });
    }catch(e){ console.warn('Skin konnte nicht geladen werden:', id, e); skinWant = null; }
  }

  function update(t, dt){
    if(skin) skin.mixer.update(dt);
    state.appear += (state.target - state.appear) * Math.min(1, dt*(state.target>state.appear?3.2:6));
    const s = state.target>0 ? easeOutElastic(Math.min(1,state.appear)) : state.appear;
    root.scale.setScalar(Math.max(0.001, s));
    root.visible = state.appear > 0.01 || state.target>0;

    const ph = t*2.1 + state.seed;
    bodyG.position.y = 0.22 + Math.sin(ph)*0.045;
    bodyG.rotation.z = Math.sin(ph*0.5)*0.04;
    bodyG.rotation.y = Math.sin(t*0.4+state.seed)*0.18;
    const sq = 1 + Math.sin(ph)*0.015; body.scale.set(1/sq,sq,1/sq);

    // Hände schweben; beim Winken eine Hand hoch
    state.wave = Math.max(0, state.wave - dt);
    const w = Math.min(1, state.wave*1.5);
    hands[0].position.set(-0.68, 1.04 + Math.sin(ph+0.6)*0.06, 0.08);
    hands[1].position.set(0.68 + w*0.12, 1.04 + Math.sin(ph+1.2)*0.06 + w*0.75, 0.08 + Math.sin(t*14)*0.1*w);
    feet.forEach((f,i)=>f.position.y=0.23);

    // Blinzeln
    state.nextBlink -= dt;
    if(state.nextBlink<0){ state.blink=0.14; state.nextBlink=2+Math.random()*4; }
    state.blink = Math.max(0, state.blink-dt);
    const eyeS = state.blink>0 ? 0.15 : 1;
    eyes.forEach(e=>e.scale.y = eyeS);
    tip.scale.setScalar(1+Math.sin(t*5+state.seed)*0.25);
  }
  return {
    root, update,
    show(){ state.target=1; state.appear=0; state.wave=2.2; skin?.play('Winken', { once:true }); },
    hide(){ state.target=0; },
    wave(){ state.wave=2.2; skin?.play('Winken', { once:true }); },
    cheer(){ state.wave=2.2; skin?.play('Jubeln', { once:true }); },
    dance(){ skin?.play('Tanzen', { once:true }); },
    /** Laufen an/aus (für Minispiele). speed>1 spielt die Animation schneller. */
    run(on, speed=1){ if(!skin) return; skin.play(on ? 'Laufen' : 'Stehen', { fade:0.15 }); skin.mixer.timeScale = on ? speed : 1; },
    setSkin:id=>anzeige(()=>setSkin(id)),   // lädt je nach Gerät unterschiedlich lange
    get skinId(){ return skinWant; },
    get visible(){ return state.target>0; }
  };
}

function easeOutElastic(x){ if(x<=0) return 0; if(x>=1) return 1; const c4=(2*Math.PI)/3.2; return Math.pow(2,-9*x)*Math.sin((x*10-0.75)*c4)*0.6+1; }
