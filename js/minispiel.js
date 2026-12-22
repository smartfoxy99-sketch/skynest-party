// Testseite für Minispiele (minispiel.html). Startet „Heiße Kartoffel“ direkt mit Bots,
// ohne Lobby und Spielbrett. Später ruft das Spielbrett das Minispiel nach einem Ereignisfeld auf.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HotPotato, varianten } from './minigames/kartoffel.js';
import { getFx, setFx } from './minigames/common.js';
import { erweiterteMenue } from './minigames/menu.js';
import { COLORS } from './net.js';
import { SKINS, SKIN_IDS, loadSkin } from './skins.js';

const $ = id=>document.getElementById(id);
const BOT_NAMES = ['NeoFuchs','Pixelbär','Zappy','Mira','Kobo','Luma','Eulenmann','Blip'];

// ---------- Renderer wie im Hauptspiel ----------
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias:true, powerPreference:'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
const camera = new THREE.PerspectiveCamera(40, innerWidth/innerHeight, 0.1, 4000);

let settings = { volume:60, quality:'high', bloom:true };
try { Object.assign(settings, JSON.parse(localStorage.getItem('skynest-settings')||'{}')); } catch(e){}

const game = new HotPotato({ getVolume:()=>settings.volume/100 });
window.__minigame = game; window.__cam = camera;   // zum Testen in der Konsole

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(game.scene, camera));
composer.addPass(new ShaderPass({
  uniforms:{ tDiffuse:{value:null} },
  vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader:`uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c=texture2D(tDiffuse,vUv); if(any(isnan(c)) || any(isinf(c))) c=vec4(0.,0.,0.,1.); gl_FragColor=vec4(clamp(c.rgb,0.,40.),c.a); }`
}));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.4, 1.2);
bloom.enabled = settings.bloom !== false;
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Reduzierte Lichteffekte: weniger Leuchten
function applyFx(){ bloom.strength = getFx().lights ? 0.35 : 0.15; }
applyFx();

function resize(){ renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// Umgebungslicht für glänzende Materialien
{
  const pm = new THREE.PMREMGenerator(renderer);
  game.scene.environment = pm.fromScene(game.scene, 0.04, 0.5, 3000).texture;
  game.scene.environmentIntensity = 0.4;
  pm.dispose();
}

// ---------- Auswahl ----------
const cfg = { count:6, humans:1, diff:'normal', variant:'random', skin:null };
try { Object.assign(cfg, JSON.parse(localStorage.getItem('skynest-kartoffel')||'{}')); } catch(e){}
try { cfg.skin = localStorage.getItem('skynest-skin') || cfg.skin; } catch(e){}
if(!SKIN_IDS.has(cfg.skin)) cfg.skin = SKINS[(Math.random()*SKINS.length)|0].id;
let myName = 'Spieler 1';
try { myName = localStorage.getItem('skynest-name') || myName; } catch(e){}

function seg(id, opts, key){
  const box = $(id); box.innerHTML = '';
  opts.forEach(([v,label])=>{
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', cfg[key]===v);
    b.addEventListener('click', ()=>{ cfg[key] = v; if(key==='count' && cfg.humans>v) cfg.humans = 1; renderSetup(); });
    box.append(b);
  });
}
function renderSetup(){
  seg('segCount', [2,3,4,5,6,7,8].map(n=>[n,String(n)]), 'count');
  seg('segHumans', [[1,'1'],[2,'2']], 'humans');
  seg('segDiff', [['easy','Leicht'],['normal','Normal'],['hard','Schwer'],['pro','Profi']], 'diff');
  seg('segVar', [['random','Zufall'],['none','Aus'], ...varianten().map(([k,v])=>[k,v.name])], 'variant');
  // Effekte (gemeinsame Einstellung aller Minispiele)
  const fx = getFx(), box = $('segFx'); box.innerHTML = '';
  [['shake','Wackeln'],['lights','Lichteffekte'],['voice','Sprecher']].forEach(([k,label])=>{
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', !!fx[k]);
    b.addEventListener('click', ()=>{ setFx({ [k]:!getFx()[k] }); applyFx(); renderSetup(); }); box.append(b);
  });
  const grid = $('skinGrid'); grid.innerHTML = '';
  SKINS.forEach(s=>{
    const b = document.createElement('button'); b.type = 'button'; b.textContent = s.name; b.setAttribute('aria-pressed', cfg.skin===s.id);
    b.addEventListener('click', ()=>{ cfg.skin = s.id; try{ localStorage.setItem('skynest-skin', s.id); }catch(e){} renderSetup(); });
    grid.append(b);
  });
  erweiterteMenue({ spiel:'kartoffel', settings });
}

function buildPlayers(){
  const list = [];
  const usedSkins = new Set([cfg.skin]);
  const freeSkin = ()=>{ const left = SKINS.filter(s=>!usedSkins.has(s.id)); const s = (left.length ? left : SKINS)[(Math.random()*(left.length||SKINS.length))|0].id; usedSkins.add(s); return s; };
  for(let i=0;i<cfg.count;i++){
    const human = i < cfg.humans ? i : null;
    list.push({
      id: human!=null ? 'local-'+i : 'bot-'+i,
      name: human===0 ? myName : human===1 ? 'Spieler 2' : BOT_NAMES[i],
      color: COLORS[i], skin: i===0 ? cfg.skin : freeSkin(),
      bot: human==null, human,
    });
  }
  return list;
}

function showSetup(){
  game.stop();
  $('back').classList.add('hidden');
  renderSetup();
  $('setup').classList.remove('hidden');
  $('setup').querySelector('.go').focus({ preventScroll:true });
}
function play(){
  try{ localStorage.setItem('skynest-kartoffel', JSON.stringify({ count:cfg.count, humans:cfg.humans, diff:cfg.diff, variant:cfg.variant })); localStorage.setItem('skynest-skin', cfg.skin); }catch(e){}
  $('setup').classList.add('hidden');
  $('back').classList.remove('hidden');
  game.start({
    players: buildPlayers(), difficulty: cfg.diff, variant: cfg.variant,
    onFinish: r=>console.log('Ergebnis Hot Potato:', r),
    onAgain: play, onExit: showSetup,
  });
  try{ renderer.compile(game.scene, camera); }catch(e){}
}
document.addEventListener('neu-geaendert', renderSetup);
$('setupForm').addEventListener('submit', e=>{ e.preventDefault(); play(); });
$('back').addEventListener('click', showSetup);

// ---------- Loop ----------
let last = performance.now(), t = 0;
function frame(){
  const now = performance.now(); const dt = Math.min((now-last)/1000, 0.05); last = now; t += dt;
  if(game.active) game.update(dt, camera);
  else {
    // Hintergrund im Menü: langsame Kamerafahrt um die Arena
    game.arena.update(t, dt);
    camera.position.set(Math.sin(t*0.12)*40, 24, Math.cos(t*0.12)*40); camera.lookAt(0,0,0);
  }
  composer.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
SKINS.slice(0,4).forEach(s=>loadSkin(s.id).catch(()=>{}));
setTimeout(()=>{ $('loader').classList.add('fade'); showSetup(); }, 300);
