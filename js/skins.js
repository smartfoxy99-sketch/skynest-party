// Skins aus dem Neustadt-Kader (GLB mit Animationen: Stehen, Laufen, Schritt, Winken, Jubeln, Tanzen).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

export const SKINS = [
  { id:'kurier',     name:'Sky-Kurier' },
  { id:'pixelkatze', name:'Pixelkatze' },
  { id:'gartenbot',  name:'Gartenbot' },
  { id:'metro',      name:'Metro' },
  { id:'ninja',      name:'Ninja' },
  { id:'tv',         name:'TV' },
  { id:'geist',      name:'Geist' },
  { id:'disco',      name:'Disco' },
  { id:'eule',       name:'Eule' },
  { id:'eis',        name:'Eis' },
  { id:'fisch',      name:'Fisch' },
  { id:'hai',        name:'Hai' },
  { id:'kaktus',     name:'Kaktus' },
  { id:'pilz',       name:'Pilz' },
  { id:'topf',       name:'Topf' },
  { id:'wikinger',   name:'Wikinger' },
];
export const SKIN_IDS = new Set(SKINS.map(s=>s.id));
export const skinName = id => SKINS.find(s=>s.id===id)?.name || id;
export const thumbUrl = id => `skins/thumbs/${id}.webp`;

const loader = new GLTFLoader();
const cache = new Map();
const TARGET_HEIGHT = 1.8;

/** Lädt ein Skin-Modell einmal und liefert danach immer dieselbe Vorlage. */
export function loadSkin(id){
  if(!SKIN_IDS.has(id)) id = SKINS[0].id;
  if(!cache.has(id)){
    cache.set(id, loader.loadAsync(`skins/${id}.glb`).then(gltf=>{
      const scene = gltf.scene;
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene);
      const h = Math.max(0.01, box.max.y - box.min.y);
      scene.traverse(o=>{ if(o.isMesh){ o.castShadow = true; o.receiveShadow = false; } });
      return { scene, clips:gltf.animations, scale:TARGET_HEIGHT/h, minY:box.min.y };
    }).catch(e=>{ cache.delete(id); throw e; }));
  }
  return cache.get(id);
}

/** Eine eigene Kopie mit eigenem Animations-Mixer. */
export async function instantiateSkin(id){
  const t = await loadSkin(id);
  const model = cloneSkeleton(t.scene);
  const holder = new THREE.Group();
  model.scale.setScalar(t.scale);
  model.position.y = -t.minY * t.scale;
  holder.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  t.clips.forEach(c=>{ actions[c.name] = mixer.clipAction(c); });
  let current = null;
  function play(name, { once=false, fade=0.25, then='Stehen' } = {}){
    const a = actions[name]; if(!a) return;
    if(current === a && !once) return;
    a.reset();
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    if(current) a.crossFadeFrom(current, fade, false);
    a.play();
    current = a;
    if(once){
      const onDone = e=>{ if(e.action===a){ mixer.removeEventListener('finished', onDone); if(current===a) play(then); } };
      mixer.addEventListener('finished', onDone);
    }
  }
  play('Stehen', { fade:0 });
  return { id, holder, mixer, play };
}
