// Modelle vom „Hütchenspiel“ aus Blender (huetchen-glb.js): Becher, Bühne, Klappen, Schächte, Arenarand, Türme, Hut.
//   const g = modell('Becher', lichtMaterial);   // THREE.Group, füllt sich, sobald das Modell ausgepackt ist
//   glanz(scene.environment);                    // jedes Frame erlaubt: gibt den Materialien ihre Spiegelungen
// Alle Kopien teilen sich Geometrie und Material (userData.fest = beim Aufräumen nicht löschen).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLB } from './huetchen-glb.js';

let vorlage = null;
export function ladeModelle(){
  return vorlage ||= new GLTFLoader().parseAsync(Uint8Array.from(atob(GLB), c=>c.charCodeAt(0)).buffer, '').then(x=>{ x.scene.updateMatrixWorld(true); return x.scene; });
}
const leiserMat = m=>{ m.onBeforeCompile = s=>leiser(s); return m; };
export const MAT = {
  Flach: leiserMat(new THREE.MeshStandardMaterial({ color:'#dfe5fa', roughness:0.35, vertexColors:true })),
  ChromFlach: leiserMat(new THREE.MeshStandardMaterial({ color:'#e2e6f4', roughness:0.2, metalness:1, vertexColors:true })),
  Weiss: new THREE.MeshPhysicalMaterial({ color:'#dbe2f6', roughness:0.28, metalness:0, clearcoat:1, clearcoatRoughness:0.08, vertexColors:true }),
  Dunkel: new THREE.MeshStandardMaterial({ color:'#1b2040', roughness:0.32, metalness:0.7, vertexColors:true, side:THREE.DoubleSide }),
  Chrom: new THREE.MeshStandardMaterial({ color:'#e2e6f4', roughness:0.14, metalness:1, vertexColors:true }),
};
export function modell(teil, licht, { schatten=true, empfangen=true }={}){
  const g = new THREE.Group(), flach = teil==='Klappe' || teil==='Schacht';
  ladeModelle().then(v=>v.traverse(o=>{
    if(!o.isMesh || !o.name.startsWith(teil+'_')) return;
    const mat = o.name.split('_')[1], m = new THREE.Mesh(o.geometry, mat==='Licht' ? licht : MAT[flach && mat==='Weiss' ? 'Flach' : flach && mat==='Chrom' ? 'ChromFlach' : mat]);
    o.matrixWorld.decompose(m.position, m.quaternion, m.scale); m.userData.fest = true;
    m.castShadow = schatten && mat!=='Licht' && mat!=='Chrom'; m.receiveShadow = empfangen && mat!=='Licht'; g.add(m);
  })).catch(e=>console.warn('Modell konnte nicht geladen werden:', teil, e));
  return g;
}

/** Boden: dunkle, glänzende Sechseck-Platten mit Fase, in den Fugen läuft das Licht der Runde. licht = THREE.Color (HDR) */
export function bodenMaterial(licht, R){
  const m = new THREE.MeshStandardMaterial({ color:'#ffffff', roughness:0.3, metalness:0.35 }), u = m.userData.u = { uTime:{value:0}, uTint:{value:licht} };
  m.onBeforeCompile = s=>{
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWelt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWelt = (modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWelt; uniform float uTime; uniform vec3 uTint;
float zz(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }`)
    .replace('#include <color_fragment>', `
      vec2 hp = vWelt.xz*0.62, hr = vec2(1.,1.7320508), hh = hr*.5;
      vec2 ha = mod(hp,hr)-hh, hb = mod(hp-hh,hr)-hh, hg = dot(ha,ha)<dot(hb,hb) ? ha : hb, id = floor((hp-hg)*vec2(2.,1.1547)+.5);
      vec2 q = abs(hg); float k1 = q.x, k2 = dot(q,vec2(.5,.8660254)), hd = max(k1,k2);
      vec2 kante = k1>k2 ? vec2(sign(hg.x),0.) : sign(hg)*vec2(.5,.8660254);
      float aa = clamp(fwidth(hp.x)+fwidth(hp.y), .0005, .1), fern = 1.-smoothstep(.03,.1,aa);
      float d0 = length(vWelt.xz), zu = zz(id), rand1 = smoothstep(${(R-0.95).toFixed(2)}-.02, ${(R-0.95).toFixed(2)}+.02, d0);
      float fuge = smoothstep(.484-aa,.484+aa,hd)*(1.-rand1), fase = smoothstep(.452,.475,hd)*(1.-fuge)*(1.-rand1);
      float innen = (1.-smoothstep(.006,.006+aa,abs(hd-.36)))*step(.8,zu)*(1.-rand1);
      vec3 platte = mix(vec3(.030,.034,.085), vec3(.062,.066,.155), zu*zu);
      platte = mix(platte, vec3(.012,.013,.03), fuge);
      platte = mix(platte, vec3(.02,.022,.05), rand1);
      diffuseColor.rgb = platte + fase*.05;`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness*(.7+.75*zz(id+7.)), .85, fuge); roughnessFactor = mix(roughnessFactor, .22, rand1);')
    .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix*vec4(kante.x,0.,kante.y,0.)).xyz*fase*.55*fern);')
    .replace('#include <emissivemap_fragment>', `
      float welle = pow(.5+.5*sin(d0*.75-uTime*1.1), 6.), puls = smoothstep(.94,1.,sin(uTime*.55+zu*40.));
      totalEmissiveRadiance += uTint*fuge*(.10+.5*welle)*mix(.5,1.,fern) + uTint*innen*(.12+.5*puls) + uTint*puls*.02;
      float w1 = atan(vWelt.z,vWelt.x)/6.2831853, strich = step(.5,fract(w1*180.))*step(${(R-0.62).toFixed(2)},d0)*step(d0,${(R-0.5).toFixed(2)});
      float ring1 = 1.-smoothstep(.02,.02+fwidth(d0),abs(d0-${(R-0.93).toFixed(2)}));
      totalEmissiveRadiance += uTint*(ring1*.7 + strich*(.12+.75*pow(.5+.5*sin(w1*6.2831853*3.-uTime*1.3),8.)));`);
    leiser(s);
  };
  return m;
}
/** Die Sonne spiegelt sich auf flachen Flächen sonst als greller Fleck */
const leiser = s=>{ s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= .15;'); };
/** Bühnenplatte: dunkles Glas, darunter sieht man die Spiegelbilder der Becher */
export function buehnenGlas(){ const m = new THREE.MeshStandardMaterial({ color:'#0d1130', roughness:0.12, metalness:0.2, transparent:true, opacity:0.78 }); m.onBeforeCompile = leiser; return m; }

const extra = new Map();
export const mitGlanz = (m, k=1)=>{ extra.set(m, k); return m; };
mitGlanz(MAT.Weiss, 0.75); mitGlanz(MAT.Dunkel, 1); mitGlanz(MAT.Chrom, 1.15); mitGlanz(MAT.ChromFlach, 1); mitGlanz(MAT.Flach, 0.5);
export function glanz(env){ if(env) for(const [m,k] of extra) if(m.envMap!==env){ m.envMap = env; m.envMapIntensity = k; m.needsUpdate = true; } }
