// Licht-Motorrad für „Bike Cut“ (Bike Line) – 3D-Modell aus Blender (Quelle: blender/motorrad_blender.py).
// Das Modell steckt als GLB (Base64) in motorrad-daten.js, damit es ohne fetch lädt (geht auch in der Claude-Vorschau).
// Jeder Spieler bekommt eigene Materialien: Akzent-Lack und Leuchtlinien in seiner Farbe.
//
//   import { motorradBereit, baueMotorrad } from './motorrad.js';
//   const m = baueMotorrad(farbe);   // { root, mats:{lack, akzent, leuchten, karbon, chrom, glas, licht, reifen}, solid:[…], glowK }
//   motorradBereit(cb)               // ruft cb auf, sobald das Modell geladen ist (sofort, wenn schon da)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MOTORRAD_GLB } from './motorrad-daten.js';

let vorlage = null, fehler = false;
const warten = [];

function b64(s){
  const bin = atob(s), u = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}

new GLTFLoader().parseAsync(b64(MOTORRAD_GLB), '').then(gltf=>{
  vorlage = gltf.scene;
  vorlage.traverse(o=>{ if(o.isMesh){ o.geometry.computeBoundingSphere(); } });
  warten.splice(0).forEach(f=>f());
}).catch(e=>{ fehler = true; console.warn('Motorrad-Modell konnte nicht laden', e); });

export function motorradBereit(cb){ if(vorlage) cb(); else if(!fehler) warten.push(cb); }
export function motorradGeladen(){ return !!vorlage; }

// Materialien pro Spieler (Namen kommen aus Blender)
function materialien(color){
  const col = new THREE.Color(color);
  return {
    lack:   new THREE.MeshPhysicalMaterial({ color:'#1b1e2a', metalness:0.25, roughness:0.38, clearcoat:0.7, clearcoatRoughness:0.12, envMapIntensity:0.45 }),
    akzent: new THREE.MeshPhysicalMaterial({ color:col, metalness:0.3, roughness:0.32, clearcoat:1, clearcoatRoughness:0.1, envMapIntensity:0.7 }),
    leuchten: new THREE.MeshBasicMaterial({ color:col.clone().multiplyScalar(2.6) }),
    karbon: new THREE.MeshStandardMaterial({ color:'#0d0e15', metalness:0.3, roughness:0.55, envMapIntensity:0.5 }),
    chrom:  new THREE.MeshStandardMaterial({ color:'#d9dce6', metalness:1, roughness:0.16 }),
    glas:   new THREE.MeshPhysicalMaterial({ color:col.clone().lerp(new THREE.Color('#9fc8ff'), 0.6), transparent:true, opacity:0.42, roughness:0.04, metalness:0.1, clearcoat:1, depthWrite:false }),
    licht:  new THREE.MeshBasicMaterial({ color:new THREE.Color('#eaf4ff').multiplyScalar(3) }),
    reifen: new THREE.MeshStandardMaterial({ color:'#08080a', metalness:0.1, roughness:0.8 }),
  };
}

export function baueMotorrad(color){
  if(!vorlage) return null;
  const mats = materialien(color);
  const root = vorlage.clone(true);
  root.traverse(o=>{
    if(!o.isMesh) return;
    const n = (o.material?.name || '').toLowerCase();
    o.material = mats[n] || mats.lack;
    o.castShadow = n !== 'glas' && n !== 'leuchten' && n !== 'licht';
    o.receiveShadow = false;
  });
  // Teile, die im Geist-Modus durchsichtig werden
  const solid = [mats.lack, mats.akzent, mats.karbon, mats.chrom, mats.reifen];
  // helle Farben (Gelb, Weiß) leuchten sonst so stark, dass das ganze Motorrad überstrahlt
  const c = new THREE.Color(color), lum = 0.2126*c.r + 0.7152*c.g + 0.0722*c.b;
  const glowK = Math.min(1, Math.max(0.45, 0.42/Math.max(lum, 0.01)));
  mats.leuchten.color.multiplyScalar(glowK);
  return { root, mats, solid, glowK };
}
