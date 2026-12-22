// Modelle für „Treppenlauf“ (aus Blender, siehe modell/): Treppen-Etage, Lieferdrohne, Wurfobjekte.
//   await ladeModelle();  const o = modell('FASS'); szene.add(o);     // farbe: Leuchtteile in dieser Farbe
// Alle festen Materialien eines Modells werden zu einem Netz zusammengefasst (Farbe, Glanz und Metall stecken in den
// Eckpunkten). So kostet jedes Modell nur 2–3 Zeichenaufrufe.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLB } from './treppenlauf-glb.js';

// Maße der Etage, müssen zu modell/treppenlauf_modelle.py passen
export const D = 0.9, H = 0.42, N = 22, L = 25, W = 6, RISE = N*H;
/** Höhe der Trittfläche bei Strecke s (s = Meter die Treppe hinauf) */
export function tritt(s){ const k = Math.floor(s/L), u = s-k*L; return k*RISE + (Math.min(N-1, Math.floor(u/D))+1)*H; }
/** Linie durch die Stufenkanten: darauf rollen die Sachen */
export function kante(s){ const k = Math.floor(s/L), u = s-k*L; return k*RISE + (u<(N-1)*D ? (u/D+1)*H : u<L-D ? N*H : N*H+(u-(L-D))/D*H); }
export function steigung(s){ const u = s-Math.floor(s/L)*L; return u<(N-1)*D || u>=L-D ? H/D : 0; }

/** Glanz und Metall aus den Eckpunkten lesen */
export function festMaterial(zusatz){
  const m = new THREE.MeshStandardMaterial({ vertexColors:true, roughness:1, metalness:1 });
  m.customProgramCacheKey = ()=>zusatz ? 'tl-stein' : 'tl-fest';   // sonst teilen sich beide Varianten einen Shader
  m.onBeforeCompile = s=>{
    zusatz?.(s);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aMR; varying vec2 vMR; varying vec3 vWelt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMR = aMR; vWelt = (modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vMR; varying vec3 vWelt;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vMR.y;').replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vMR.x;');
  };
  return m;
}
let M = null, vorlagen = null, laden = null;
export function ladeModelle(){
  return laden ||= new GLTFLoader().parseAsync(Uint8Array.from(atob(GLB), c=>c.charCodeAt(0)).buffer, '').then(g=>{
    g.scene.updateMatrixWorld(true); const roh = {};
    M = { fest:festMaterial(), licht:new THREE.MeshBasicMaterial({ vertexColors:true }),
      glas:new THREE.MeshPhysicalMaterial({ color:'#a9d4ff', roughness:0.04, metalness:0, clearcoat:1, transparent:true, opacity:0.2, depthWrite:false, side:THREE.DoubleSide }) };
    g.scene.traverse(o=>{
      if(!o.isMesh) return; const [mod, mat] = o.name.split('_'), art = mat==='LED' ? 'led' : mat.startsWith('Leucht') ? 'licht' : mat==='Glas' ? 'glas' : 'fest';
      // Quantisierte Werte ausrollen, damit sich alles zusammenfügen lässt
      const q = o.geometry, n = q.attributes.position.count, neu = new THREE.BufferGeometry(), v = new THREE.Vector3(), P = new Float32Array(n*3), No = new Float32Array(n*3), C = new Float32Array(n*3), MR = new Float32Array(n*2), nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld), c = o.material.color, k = art==='licht' ? 1.9 : 1;
      for(let i=0;i<n;i++){
        v.fromBufferAttribute(q.attributes.position,i).applyMatrix4(o.matrixWorld).toArray(P,i*3); v.fromBufferAttribute(q.attributes.normal,i).applyMatrix3(nm).normalize().toArray(No,i*3);
        const a = q.attributes.color ? 0.25+0.75*q.attributes.color.getX(i) : 1; C[i*3] = c.r*a*k; C[i*3+1] = c.g*a*k; C[i*3+2] = c.b*a*k; MR[i*2] = o.material.metalness; MR[i*2+1] = o.material.roughness;
      }
      neu.setAttribute('position', new THREE.BufferAttribute(P,3)); neu.setAttribute('normal', new THREE.BufferAttribute(No,3)); neu.setAttribute('color', new THREE.BufferAttribute(C,3)); neu.setAttribute('aMR', new THREE.BufferAttribute(MR,2)); neu.setIndex(q.index ? [...q.index.array] : [...Array(n).keys()]);
      ((roh[mod] ||= {})[art] ||= []).push(neu);
    });
    vorlagen = {}; for(const m in roh){ vorlagen[m] = {}; for(const a in roh[m]) vorlagen[m][a] = mergeGeometries(roh[m][a]); }
    return vorlagen;
  });
}
export const geladen = ()=>!!vorlagen;
/** mat: eigene Materialien {fest, licht, glas, led}. farbe: Leuchtteile einfärben (eigenes Material, bitte freigeben) */
export function modell(name, { mat={}, farbe=null, schatten=true }={}){
  const g = new THREE.Group(); g.name = name;
  for(const a in vorlagen[name]){
    const m = new THREE.Mesh(vorlagen[name][a], mat[a] || (a==='licht' && farbe ? new THREE.MeshBasicMaterial({ color:new THREE.Color(farbe).multiplyScalar(1.9) }) : M[a]));
    m.castShadow = schatten && a==='fest'; m.receiveShadow = a==='fest'; if(a==='glas') m.renderOrder = 3; g.add(m); g.userData[a] = m;
  }
  return g;
}
