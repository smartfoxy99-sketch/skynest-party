// 3D-Modelle für „Lava Run“ (aus Blender, siehe lavarun-glb.js) mit Materialien, die von der Lava angeleuchtet werden.
//   await ladeModelle();  const g = baue('fest1', materialien);  teile('station') → [{ geo, mat }] für InstancedMesh
//   LAVA.value = Höhe der Lava: Alles in der Nähe glüht von unten warm mit.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLB } from './lavarun-glb.js';
import { TEX } from './lavarun-textur.js';

export const LAVA = { value:-8 };
const RAUSCH = `
float lrH(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float lrN(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(lrH(i),lrH(i+vec3(1,0,0)),f.x),mix(lrH(i+vec3(0,1,0)),lrH(i+vec3(1,1,0)),f.x),f.y),mix(mix(lrH(i+vec3(0,0,1)),lrH(i+vec3(1,0,1)),f.x),mix(lrH(i+vec3(0,1,1)),lrH(i+vec3(1,1,1)),f.x),f.y),f.z); }
float lrF(vec3 p){ return lrN(p)*.5+lrN(p*2.1+3.)*.25+lrN(p*4.3+7.)*.125+lrN(p*8.7)*.0625; }`;
/** Material bekommt den warmen Lavaschein von unten; fels: dazu feine Gesteinsstruktur; extra: eigener GLSL-Code (wp = Weltposition, wn = Normale) */
export function lavaSchein(m, { staerke=1, fels=0, extra='', uniforms={} }={}){
  m.onBeforeCompile = s=>{
    Object.assign(s.uniforms, { uLava:LAVA, ...uniforms }); const ek = Object.entries(uniforms).map(([k])=>`uniform float ${k};`).join('');
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLW; varying vec3 vLO;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 lw=vec4(transformed,1.);
        #ifdef USE_INSTANCING
          lw=instanceMatrix*lw;
        #endif
        vLW=(modelMatrix*lw).xyz; vLO=transformed;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vLW; varying vec3 vLO; uniform float uLava; ${ek}${RAUSCH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${fels ? `{ vec3 q=vLO*${fels.toFixed(1)}; float a=lrF(q); vec3 gr=vec3(lrF(q+vec3(.07,0,0)),lrF(q+vec3(0,.07,0)),lrF(q+vec3(0,0,.07)))-a; vec3 gv=normalize((viewMatrix*vec4(gr,0.)).xyz+1e-5)*length(gr); normal=normalize(normal-gv*3.2); diffuseColor.rgb*=.55+a*1.0; }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 wp=vLW, wn=inverseTransformDirection(normal,viewMatrix); float h=max(0.,wp.y-uLava), k=exp(-h/5.5)*1.15+exp(-h/18.)*.22;
          totalEmissiveRadiance+=(diffuseColor.rgb+.02)*vec3(2.6,.62,.10)*k*(.52-.48*wn.y)*${staerke.toFixed(2)}; ${extra} }`);
  };
  m.customProgramCacheKey = ()=>'lr'+staerke+fels+extra;
  return m;
}
let tex = null;
/** Kachelbare Lava-Textur (R Höhe, G Hitze, B Alter). Ist sofort da, das Bild kommt nach */
export function lavaTextur(){
  if(tex) return tex; const roh = Uint8Array.from(atob(TEX), c=>c.charCodeAt(0));
  tex = new THREE.DataTexture(new Uint8Array([120,60,128,255]), 1, 1); tex.needsUpdate = true; const u = { value:tex };
  createImageBitmap(new Blob([roh], { type:'image/webp' }), { colorSpaceConversion:'none', premultiplyAlpha:'none' }).then(b=>{ const t = new THREE.Texture(b); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.flipY = false; t.needsUpdate = true; u.value = t; }).catch(()=>{});
  return tex = u;
}
let vorlage = null;
/** Modelle einmal auspacken. Ergebnis: Map name → [{ geo, mat, m4 }] */
export function ladeModelle(){
  return vorlage ||= (async()=>{
    const roh = Uint8Array.from(atob(GLB), c=>c.charCodeAt(0));
    const buf = await new Response(new Blob([roh]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const x = await new GLTFLoader().parseAsync(buf, ''); x.scene.updateMatrixWorld(true); const map = new Map();
    x.scene.traverse(o=>{ if(!o.isMesh) return; const [t, m] = o.name.split('_'); if(!map.has(t)) map.set(t, []); map.get(t).push({ geo:o.geometry, mat:m, m4:o.matrixWorld.clone() }); });
    ladeModelle.fertig = map; return map;
  })();
}
/** Flüssige Glut in den Fugen: heiße und kühlere Stellen, damit sie nicht wie einfarbiger Lack wirkt */
export const glutMat = (r,g,b)=>{ const m = new THREE.MeshBasicMaterial({ color:new THREE.Color(r,g,b) }); m.onBeforeCompile = s=>{
  s.vertexShader = s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vLO;').replace('#include <project_vertex>','#include <project_vertex>\nvLO=transformed;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>',`#include <common>\nvarying vec3 vLO;${RAUSCH}`).replace('#include <color_fragment>',`#include <color_fragment>\n{ float n=lrF(vLO*vec3(2.6,3.4,2.6))/.94; diffuseColor.rgb*=.35+1.35*smoothstep(.25,.75,n); diffuseColor.rgb+=diffuseColor.r*vec3(.12,.30,.05)*smoothstep(.55,.85,n); }`); };
  m.customProgramCacheKey = ()=>'lrglut'; return m; };
/** Erstarrte Lava. ader: Farbe der glühenden Risse unten im Felskörper; risse: dazu feine Haarrisse auf der Oberseite (bröckelnde Platten) */
const krusteMat = (color, ader, risse)=>lavaSchein(new THREE.MeshStandardMaterial({ color, roughness:0.74, vertexColors:true }), { fels:3.4, extra:`{ float ad=abs(lrN(vLO*2.3+lrN(vLO*4.)*.8)*2.-1.), un=smoothstep(-.16,-.34,vLO.y); totalEmissiveRadiance+=vec3(${ader})*(smoothstep(.13,.0,ad)*un*.85);${risse ? ` vec2 hp=vLO.xz*2.1; hp+=vec2(lrN(vec3(hp*2.7,1.)),lrN(vec3(hp*2.7,5.)))*.5; float hr=abs(lrN(vec3(hp,3.))*2.-1.), ob=smoothstep(.6,.9,wn.y); totalEmissiveRadiance=mix(totalEmissiveRadiance,vec3(1.5,.20,.012),smoothstep(.055,.015,hr)*ob*.8);` : ''} }` });
/** Materialien, die alle Modelle eines Spiels teilen (pro Spiel neu, weil das Hauptspiel sie beim Beenden freigibt) */
export const neueMaterialien = ()=>({
  Fels: krusteMat('#7d6468', '2.6,.52,.05'), FelsGleit: krusteMat('#75639c', '1.25,.45,2.7'), FelsBruch: krusteMat('#8c3524', '2.6,.40,.03', true),
  Metall: lavaSchein(new THREE.MeshStandardMaterial({ color:'#5d6aa0', roughness:0.34, metalness:0.6, vertexColors:true })),
  Weiss: lavaSchein(new THREE.MeshStandardMaterial({ color:'#eef2ff', roughness:0.3, metalness:0.05, vertexColors:true }), { staerke:0.8 }),
  Glut: glutMat(2.1,0.34,0.025), GlutGleit: glutMat(0.95,0.22,2.3),
  Licht: new THREE.MeshBasicMaterial({ color:new THREE.Color(0.35,2.1,2.6) }),
  Glas: new THREE.MeshStandardMaterial({ color:'#7fe6ff', roughness:0.08, metalness:0.1, emissive:'#1fb8e8', emissiveIntensity:0.9 }),
});
/** Ein Modell als Gruppe. mats: Material je Name, ersetzt einzelne Materialien */
export function baue(name, mats){
  const g = new THREE.Group();
  for(const t of ladeModelle.fertig.get(name)){ const o = new THREE.Mesh(t.geo, mats[t.mat]); t.m4.decompose(o.position, o.quaternion, o.scale); o.castShadow = t.mat==='Fels'; o.receiveShadow = t.mat==='Fels' || t.mat==='Weiss' || t.mat==='Metall'; g.add(o); }
  return g;
}
