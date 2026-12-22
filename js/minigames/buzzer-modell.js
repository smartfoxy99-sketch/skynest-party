// Der Buzzer von „Buzzer Shot“: Modell aus Blender (buzzer-glb.js) mit Spielerfarbe, Lampenring und Drück-Animation.
//   const b = createBuzzer('#ff5fa2'); szene.add(b.g);
//   b.druecken();                         // haut den Taster runter, Lichtwelle
//   b.update(t, dt, { modus, anteil, puls, unten, envMap })   // jedes Frame
//   modus: 'ruhe' | 'zeit' (anteil 0…1 füllt den Ring) | 'blind' | 'fertig' | 'sieg'
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLB } from './buzzer-glb.js';

const LEDS = 30, KOPF_Y = 0.8, NEIGUNG = -0.27, HUB = 0.075;
let vorlage = null;
/** Modell einmal auspacken, danach teilen sich alle Buzzer die Geometrie */
export function ladeBuzzer(){
  return vorlage ||= new GLTFLoader().parseAsync(Uint8Array.from(atob(GLB), c=>c.charCodeAt(0)).buffer, '').then(x=>{ x.scene.updateMatrixWorld(true); return x.scene; });
}
// Materialien, die bei allen gleich sind
let fest = null;
const festeMat = ()=>fest ||= {
  Weiss: new THREE.MeshPhysicalMaterial({ color:'#eaf0ff', roughness:0.28, metalness:0, clearcoat:1, clearcoatRoughness:0.08, vertexColors:true }),
  Dunkel: new THREE.MeshStandardMaterial({ color:'#1b2040', roughness:0.34, metalness:0.75, vertexColors:true }),
  Chrom: new THREE.MeshStandardMaterial({ color:'#e2e6f4', roughness:0.14, metalness:1, vertexColors:true }),
};

export function createBuzzer(farbe){
  const g = new THREE.Group(), kopf = new THREE.Group(), taster = new THREE.Group();
  kopf.position.y = KOPF_Y; kopf.rotation.x = NEIGUNG; kopf.add(taster); g.add(kopf);
  const col = new THREE.Color(farbe), satt = new THREE.Color(col.r**1.5, col.g**1.5, col.b**1.5), hell = col.clone().lerp(new THREE.Color('#ffffff'), 0.25), F = festeMat();
  const daten = new Uint8Array(LEDS*4).fill(255), led = new THREE.DataTexture(daten, LEDS, 1); led.needsUpdate = true;
  const M = { ...F,
    Licht: new THREE.MeshBasicMaterial({ color:col }), LED: new THREE.MeshBasicMaterial({ map:led, color:new THREE.Color(1.7,1.7,1.7) }),
    Glas: new THREE.MeshPhysicalMaterial({ color:col, roughness:0.03, clearcoat:1, clearcoatRoughness:0.02, transparent:true, opacity:0.36, depthWrite:false, emissive:satt, emissiveIntensity:0.15 }),
  };
  // Kuppel: von oben klar, zum Rand hin satter und spiegelnder wie echtes Glas
  M.Glas.onBeforeCompile = s=>{ s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'float rand1 = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 2.2);\n  outgoingLight += diffuse*rand1*0.55; diffuseColor.a = mix(diffuseColor.a, 0.96, rand1);\n  #include <opaque_fragment>'); };
  const welleMat = new THREE.MeshBasicMaterial({ color:hell.clone().multiplyScalar(2.2), transparent:true, opacity:0, depthWrite:false, side:THREE.DoubleSide, blending:THREE.AdditiveBlending });
  const welle = new THREE.Mesh(new THREE.RingGeometry(0.52, 0.6, 64), welleMat); welle.rotation.x = -Math.PI/2; welle.position.y = 0.16; welle.visible = false; kopf.add(welle);
  const versatz = 1 + Math.random();                                 // jeder Buzzer läuft anders
  let weg = false, w = 1, tief = 0;
  ladeBuzzer().then(v=>{
    if(weg) return;
    v.traverse(o=>{ if(!o.isMesh) return; const [teil, mat] = o.name.split('_'), m = new THREE.Mesh(o.geometry, M[mat]);
      o.matrixWorld.decompose(m.position, m.quaternion, m.scale);
      m.castShadow = mat==='Weiss'; m.receiveShadow = mat==='Weiss' || mat==='Dunkel'; if(mat==='Glas') m.renderOrder = 3;
      (teil==='Taster' ? taster : teil==='Kopf' ? kopf : g).add(m); });
  }).catch(e=>console.warn('Buzzer-Modell konnte nicht geladen werden:', e));
  const c = new THREE.Color(), dunkel = new THREE.Color('#171b3a'), gold = new THREE.Color('#ffae1a'), lila = new THREE.Color('#b04dff');
  return {
    g,
    druecken(){ w = 0; tief = 1; },
    update(t, dt, { modus='ruhe', anteil=0, puls=0, unten=false, envMap=null }={}){
      // Taster: schnell runter, federt leicht zurück und bleibt unten, bis die Runde vorbei ist
      w = Math.min(1, w + dt*1.7);
      const ziel = unten ? 0.72 + 0.28*Math.max(0, 1-w*4) : 0; tief += (ziel-tief)*Math.min(1, dt*(unten ? 26 : 9)); taster.position.y = -HUB*tief;
      welle.visible = w<1; if(w<1){ const s = 1 + (1-(1-w)**3)*1.5; welle.scale.set(s, s, 1); welleMat.opacity = (1-w)**2*0.9; }
      const blitz = (1-w)**2, blind = modus==='blind', atem = blind ? 0.5 : 0.5 + 0.5*Math.sin(t*2.2);
      if(blind) puls = 0;                                            // blind darf am Buzzer nichts im Takt blinken, sonst kann man mitzählen
      M.Licht.color.copy(modus==='blind' ? c.copy(satt).lerp(lila, 0.2) : satt).multiplyScalar(1.15 + puls*0.9 + blitz*0.5 + (modus==='sieg' ? 0.6+0.5*Math.sin(t*9) : unten ? 0.7 : atem*0.25));
      M.Glas.emissiveIntensity = 0.12 + puls*0.25 + blitz*0.3 + (unten || modus==='sieg' ? 0.45 : 0);
      // Lampenring
      // blind: ein Licht kommt nie im Sekundentakt vorbei, sondern langsamer und mal schneller, mal langsamer, damit es keine Uhr ist
      const lauf = blind ? (versatz + t*0.32 + 0.09*Math.sin(t*0.83 + versatz*9) + 0.06*Math.sin(t*1.37 + versatz*23))%1 : (t*(modus==='sieg' ? 1.1 : 0.55))%1;
      for(let i=0;i<LEDS;i++){
        const u = i/LEDS; c.copy(dunkel);
        if(modus==='zeit') c.lerp(gold, u<anteil ? 1 : 0.12);
        else if(modus==='blind'){ const d = Math.min((u-lauf+1)%0.5, 1); c.lerp(lila, Math.max(0.06, 1-d*5)); }
        else if(modus==='fertig') c.lerp(hell, 0.9);
        else if(modus==='sieg') c.lerp(gold, (u*3-lauf*3+9)%1<0.55 ? 1 : 0.15);
        else c.lerp(hell, 0.25 + 0.55*(0.5+0.5*Math.sin(u*Math.PI*4 - t*1.6)));
        if(blitz>0) c.lerp(hell, blitz);
        daten[i*4] = Math.min(1,c.r)*255; daten[i*4+1] = Math.min(1,c.g)*255; daten[i*4+2] = Math.min(1,c.b)*255;
      }
      led.needsUpdate = true;
      // kräftigere Spiegelungen als der Rest der Arena
      if(envMap && F.Chrom.envMap!==envMap) for(const [n,k] of [['Weiss',0.75],['Dunkel',1],['Chrom',1.15]]){ F[n].envMap = envMap; F[n].envMapIntensity = k; F[n].needsUpdate = true; }
      if(envMap && M.Glas.envMap!==envMap){ M.Glas.envMap = envMap; M.Glas.envMapIntensity = 1.3; M.Glas.needsUpdate = true; }
    },
    dispose(){ weg = true; g.parent?.remove(g); M.Licht.dispose(); M.LED.dispose(); M.Glas.dispose(); led.dispose(); welle.geometry.dispose(); welleMat.dispose(); },
  };
}
