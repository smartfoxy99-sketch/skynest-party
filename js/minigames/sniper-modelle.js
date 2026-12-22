// Modelle von „Sniper Run“: aus Blender (sniper-glb.js), hier mit den Materialien des Spiels.
//   await ladeModelle();
//   const m = modell('container', { lack:'#ff7a3d', licht:'#59d8ff' });   // THREE.Group, m.userData.teile = { korpus:Group, … }
//   Modelle: gewehr (korpus, riegel, magazin) · container · barriere · kiste (unten, oben) · tank · laster · mast · turm · schiff
// Geometrie und gleiche Materialien werden geteilt, deshalb nichts davon einzeln freigeben.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLB } from './sniper-glb.js';

let laden = null, teile = null;
export function ladeModelle(){
  return laden ||= new GLTFLoader().parseAsync(Uint8Array.from(atob(GLB), c=>c.charCodeAt(0)).buffer, '').then(g=>{
    g.scene.updateMatrixWorld(true); teile = {};
    g.scene.traverse(o=>{ if(!o.isMesh) return; const [mo, te, ma] = o.name.split('_'); (teile[mo] ||= []).push({ te, ma, geo:o.geometry, mat4:o.matrixWorld.clone() }); });
    return teile;
  });
}
const lager = new Map();
const merke = (k, f)=>{ if(!lager.has(k)) lager.set(k, f()); return lager.get(k); };
export function material(name, { lack='#ff7a3d', licht='#59d8ff', hell=1.7 }={}){
  switch(name){
    case 'Lack': return merke('L'+lack, ()=>new THREE.MeshPhysicalMaterial({ color:lack, roughness:0.42, metalness:0.12, clearcoat:0.7, clearcoatRoughness:0.25, vertexColors:true }));
    case 'Weiss': return merke('W', ()=>new THREE.MeshPhysicalMaterial({ color:'#e4e9f7', roughness:0.34, metalness:0.08, clearcoat:0.8, clearcoatRoughness:0.18, vertexColors:true }));
    case 'Dunkel': return merke('D', ()=>new THREE.MeshStandardMaterial({ color:'#343b66', roughness:0.4, metalness:0.35, vertexColors:true }));
    case 'Chrom': return merke('C', ()=>new THREE.MeshStandardMaterial({ color:'#cfd6e8', roughness:0.22, metalness:0.95, vertexColors:true }));
    case 'Warn': return merke('O', ()=>new THREE.MeshPhysicalMaterial({ color:'#ff9a1f', roughness:0.4, metalness:0.1, clearcoat:0.6, vertexColors:true }));
    case 'Licht': return merke('H'+licht+hell, ()=>new THREE.MeshBasicMaterial({ color:new THREE.Color(licht).multiplyScalar(hell) }));
    case 'Glas': return merke('G', ()=>new THREE.MeshPhysicalMaterial({ color:'#6fb4d8', roughness:0.04, metalness:0.1, clearcoat:1, transparent:true, opacity:0.32, depthWrite:false }));
    case 'Plasma': return merke('P', ()=>new THREE.MeshBasicMaterial({ color:new THREE.Color(1.6,0.24,0.03) }));
  }
  return merke('x', ()=>new THREE.MeshStandardMaterial());
}
export function modell(name, opts={}){
  const g = new THREE.Group(), T = g.userData.teile = {};
  for(const x of teile?.[name] || []){
    const m = new THREE.Mesh(x.geo, opts.materialien?.[x.ma] || material(x.ma, opts));
    x.mat4.decompose(m.position, m.quaternion, m.scale); m.name = x.ma;
    const fest = !['Licht','Glas','Plasma'].includes(x.ma); m.castShadow = fest && opts.schatten!==false; m.receiveShadow = fest;
    if(x.ma==='Glas') m.renderOrder = 3;
    if(!T[x.te]){ T[x.te] = new THREE.Group(); g.add(T[x.te]); } T[x.te].add(m);
  }
  return g;
}

/** Viele gleiche Modelle, die sich nicht bewegen, in wenigen Zeichenaufrufen. liste: [{ name, x, y, z, dreh, lack, licht }] */
export function instanzen(liste){
  const g = new THREE.Group(), eimer = new Map(), pos = new THREE.Matrix4(), q = new THREE.Quaternion(), oben = new THREE.Vector3(0,1,0), eins = new THREE.Vector3(1,1,1);
  for(const e of liste) for(const x of teile?.[e.name] || []){
    const mat = material(x.ma, e), k = x.geo.uuid+mat.uuid;
    if(!eimer.has(k)) eimer.set(k, { geo:x.geo, mat, ma:x.ma, m:[] });
    eimer.get(k).m.push(new THREE.Matrix4().multiplyMatrices(pos.compose(new THREE.Vector3(e.x, e.y||0, e.z), q.setFromAxisAngle(oben, e.dreh||0), eins), x.mat4));
  }
  for(const e of eimer.values()){
    const im = new THREE.InstancedMesh(e.geo, e.mat, e.m.length), fest = !['Licht','Glas','Plasma'].includes(e.ma);
    e.m.forEach((m,i)=>im.setMatrixAt(i, m)); im.castShadow = im.receiveShadow = fest; if(e.ma==='Glas') im.renderOrder = 3; g.add(im);
  }
  g.userData.weg = ()=>g.children.forEach(c=>c.dispose());
  return g;
}
