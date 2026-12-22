// Skynest Party – Lobby. Startet Titelbildschirm, baut Szene, steuert Kamera und Oberfläche.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { buildCity, HORIZON } from './city.js';
import { buildHall, PAD_POS } from './hall.js';
import { createCharacter } from './characters.js';
import { Party, MAX_PLAYERS, COLORS, cleanCode, cleanName, cleanSkin } from './net.js';
import { SKINS, SKIN_IDS, skinName, thumbUrl, loadSkin } from './skins.js';
import { Music } from './music.js';
import { Game } from './game.js';
import { RULE_DEFS, defaultRules, cleanRules } from './rules.js';
import { MINISPIELE, minispiel, MinispielStarter } from './minigames/index.js';
import { NetzRunde, NETZ_FASSUNG } from './minigames/netz.js';

const $ = id => document.getElementById(id);
const PLAYERS = COLORS.map(color=>({ color }));

// ---------- Einstellungen ----------
const settings = { quality:'high', reflect:true, bloom:true, parallax:true, fps:false, music:true, volume:60 };
try { Object.assign(settings, JSON.parse(localStorage.getItem('skynest-settings')||'{}')); } catch(e){}
const saveSettings = ()=>{ try{ localStorage.setItem('skynest-settings', JSON.stringify(settings)); }catch(e){} };

// ---------- Renderer ----------
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias:true, powerPreference:'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

canvas.addEventListener('webglcontextlost', e=>{ e.preventDefault(); console.warn('WebGL-Kontext verloren – wird wiederhergestellt'); });
canvas.addEventListener('webglcontextrestored', ()=>{ applySettings(); });

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(HORIZON.clone().lerp(new THREE.Color('#5a3f8a'),0.5), 0.0013);
const camera = new THREE.PerspectiveCamera(38, innerWidth/innerHeight, 0.1, 4000);

const city = buildCity(scene);
const H = buildHall(scene);

// Umgebungs-Reflexionen einmal aus der Szene erzeugen (Stadt + Halle)
{
  const pm = new THREE.PMREMGenerator(renderer);
  H.mirror.visible = false;
  const env = pm.fromScene(scene, 0.04, 0.5, 3000, { position:new THREE.Vector3(0,2,-2) });
  scene.environment = env.texture;
  scene.environmentIntensity = 0.6;
  H.mirror.visible = true;
  pm.dispose();
}

// Charaktere
const chars = PLAYERS.map((p,i)=>{
  const c = createCharacter(p.color);
  c.root.position.copy(PAD_POS[i]).setY(0.22);
  scene.add(c.root);
  return c;
});

// ---------- Postprocessing ----------
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);
// Schutz: ein einziges NaN/Inf-Pixel würde vom Bloom übers ganze Bild verschmiert -> schwarzer Bildschirm
const sanitize = new ShaderPass({
  uniforms:{ tDiffuse:{value:null} },
  vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader:`uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c=texture2D(tDiffuse,vUv);
      if(any(isnan(c)) || any(isinf(c))) c=vec4(0.,0.,0.,1.);
      gl_FragColor=vec4(clamp(c.rgb,0.,40.),c.a); }`
});
composer.addPass(sanitize);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.4, 1.2);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const vignette = new ShaderPass({
  uniforms:{ tDiffuse:{value:null}, uAmt:{value:0.9} },
  vertexShader:`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader:`uniform sampler2D tDiffuse; uniform float uAmt; varying vec2 vUv;
    void main(){ vec4 c=texture2D(tDiffuse,vUv); vec2 d=vUv-.5; float v=smoothstep(.85,.25,length(d*vec2(1.,.8))); c.rgb*=mix(1.,v,uAmt*.55)+0.0; gl_FragColor=c; }`
});
composer.addPass(vignette);

function applySettings(){
  const pr = { low:0.75, mid:1, high:Math.min(devicePixelRatio,1.5) }[settings.quality] || 1;
  renderer.setPixelRatio(pr);
  composer.setPixelRatio(pr);
  renderer.shadowMap.enabled = settings.quality !== 'low';
  H.sun.castShadow = settings.quality !== 'low';
  if(game?.board) game.board.sun.castShadow = settings.quality !== 'low';
  H.mirror.visible = settings.reflect;
  bloom.enabled = settings.bloom;
  $('fps').classList.toggle('hidden', !settings.fps);
  $('setQuality').value = settings.quality;
  $('setReflect').checked = settings.reflect;
  $('setBloom').checked = settings.bloom;
  $('setParallax').checked = settings.parallax;
  $('setFps').checked = settings.fps;
  $('setMusic').checked = settings.music;
  $('setVolume').value = settings.volume;
  music.setVolume(settings.volume/100);
  music.enabled = settings.music;
  resize();
}
function resize(){
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w,h,false); composer.setSize(w,h);
  camera.aspect = w/h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ---------- Spielzustand ----------
let mode = 'title';        // title | lobby | board | minispiel
let nPlayers = 0;          // Anzahl belegter Plätze
let members = [];          // [{id,name,color,slot,bot,isMe,host}] – nach Slot sortiert
let partyInfo = { code:null, isHost:true, online:false };
const hot = self.claude?.hot;
const music = new Music();
const starter = new MinispielStarter({ renderer, getVolume:()=>settings.volume/100 });
let mySkin = null;
try { mySkin = localStorage.getItem('skynest-skin'); } catch(e){}
if(!SKIN_IDS.has(mySkin)) mySkin = SKINS[(Math.random()*SKINS.length)|0].id;
loadSkin(mySkin).catch(()=>{});   // schon mal vorladen
let myName = 'Spieler';
try { myName = localStorage.getItem('skynest-name') || ('Spieler' + (100+Math.floor(Math.random()*900))); } catch(e){ myName = 'Spieler' + (100+Math.floor(Math.random()*900)); }

function highestSlot(){ return members.reduce((m,p)=>Math.max(m,p.slot), -1); }
function visiblePads(){ const used = highestSlot()+1; return Math.min(MAX_PLAYERS, Math.max(4, used + (used>=4 && used<MAX_PLAYERS ? 1 : 0))); }
function memberAt(slot){ return members.find(m=>m.slot===slot); }

function applyMembers(list){
  members = list;
  nPlayers = members.length;
  if(mode!=='lobby') return renderParty();
  for(let i=0;i<MAX_PLAYERS;i++){
    const m = memberAt(i);
    if(m && !chars[i].visible){ chars[i].show(); H.pads[i].flash = 1; }
    if(!m && chars[i].visible) chars[i].hide();
    H.pads[i].occupied = !!m;
    H.pads[i].color.set(COLORS[i]);
    if(m) chars[i].setSkin(m.skin);
  }
  renderParty();
}

function renderParty(){
  $('count').textContent = `${nPlayers}/${MAX_PLAYERS}`;
  const ul = $('partyList'); ul.innerHTML = '';
  members.forEach(p=>{
    const li = document.createElement('li');
    const dot = document.createElement('i'); dot.style.background = p.color; dot.style.color = p.color;
    const name = document.createElement('span'); name.textContent = p.name + (p.isMe?' (du)':'') + (p.host?' · Host':'');
    const ready = document.createElement('small'); ready.textContent = p.bot ? 'Bot' : 'bereit';
    li.append(dot,name,ready); ul.append(li);
  });
  const host = partyInfo.isHost;
  $('partyCode').textContent = partyInfo.code || (partyInfo.online ? '…' : 'offline');
  $('btnCopy').disabled = !partyInfo.code;
  $('btnAdd').hidden = $('btnRemove').hidden = !host;
  $('btnAdd').disabled = !host || nPlayers>=MAX_PLAYERS;
  $('btnRemove').disabled = !host || !members.some(m=>m.bot);
  $('btnStart').disabled = !host;
  $('btnStart').textContent = host ? 'Spiel starten' : 'Warte auf Host …';
  $('btnStart').classList.toggle('waiting', !host);
}

const party = new Party({
  onState: (list, info)=>{ partyInfo = info; applyMembers(list); },
  onStart: rules=>{ if(mode==='minispiel') verlasseMinispiel('lobby'); runCountdown(cleanRules(rules)); },
  onLobby: ()=>{ if(mode==='minispiel') verlasseMinispiel('lobby'); else leaveBoard(); },
  onStatus: msg=>{ $('netStatus').textContent = msg; },
  onError: msg=>toast(msg),
  onHostLost: ()=>{ if(mgLauf?.runde) verlasseMinispiel(); createOwnParty(); },
  onMinispiel: (von, msg)=>minispielNachricht(von, msg),
  onWeg: id=>mgLauf?.runde?.verlaesst(id),
});

window.__party = party;   // zum Debuggen in der Konsole
async function createOwnParty(){
  $('netStatus').textContent = 'Party wird erstellt …';
  const code = await party.host(myName, mySkin);
  if(code){
    $('netStatus').textContent = 'Schick Freunden den Link oder den Code.';
    try{ history.replaceState(null,'', location.pathname + '?party=' + code + keepPeerhost()); }catch(e){}
  }
}
function keepPeerhost(){ const ph = new URLSearchParams(location.search).get('peerhost'); return ph ? '&peerhost='+encodeURIComponent(ph) : ''; }
async function joinParty(code){
  $('netStatus').textContent = 'Verbinde mit Party ' + code + ' …';
  try{
    await party.join(code, myName, mySkin);
    $('netStatus').textContent = 'Du bist in der Party von jemand anderem.';
    try{ history.replaceState(null,'', location.pathname + '?party=' + code + keepPeerhost()); }catch(e){}
    return true;
  }catch(e){
    $('netStatus').textContent = '';
    throw e;
  }
}

// Namensschilder (HTML, damit sie scharf bleiben)
const tags = PLAYERS.map((p,i)=>{
  const d = document.createElement('div'); d.className='tag'; d.style.setProperty('--c',p.color);
  $('tags').append(d); return d;
});

// ---------- Kamera ----------
const camPos = new THREE.Vector3(0, 2.6, 3.5), camLook = new THREE.Vector3(0, 6, -60);
const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
let wantFov = 38;
const mouse = new THREE.Vector2();
addEventListener('pointermove', e=>{ mouse.set(e.clientX/innerWidth*2-1, e.clientY/innerHeight*2-1); });

function lobbyFraming(n){
  // Box um die sichtbaren Plattformen inkl. Figurenhöhe
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let i=0;i<n;i++){ const p=PAD_POS[i]; minX=Math.min(minX,p.x); maxX=Math.max(maxX,p.x); minZ=Math.min(minZ,p.z); maxZ=Math.max(maxZ,p.z); }
  const cx = (minX+maxX)/2, cz = (minZ+maxZ)/2;
  const look = new THREE.Vector3(cx, 1.45, cz - 0.5);
  const dir = new THREE.Vector3(0, 0.2, 1).normalize();
  // Jede Plattform (inkl. Figur) muss ins Bild passen – vordere Plattformen sind näher an der Kamera.
  // Reicht der Raum nicht (Hochformat), wird das Sichtfeld breiter statt die Kamera durch die Wand zu schieben.
  let fov = 38, d = 0;
  for(; fov<=95; fov+=1){
    const vfov = THREE.MathUtils.degToRad(fov);
    const tanH = Math.tan(vfov/2)*camera.aspect;
    let need = 2.6 / Math.tan(vfov/2);
    for(let i=0;i<n;i++){ const p=PAD_POS[i]; need = Math.max(need, (Math.abs(p.x-cx)+1.7)/tanH + (p.z-look.z)); }
    d = Math.max(need/dir.z, 7.5);
    if(look.z + d*dir.z < 11.8) break;
  }
  d = Math.min(d, (11.8-look.z)/dir.z);
  wantFov = fov;
  wantLook.copy(look);
  wantPos.copy(look).addScaledVector(dir, d);
}

// ---------- Ablauf ----------
let introT = 0;
let joinedOnce = false;
function enterLobby(){
  if(mode!=='title') return;
  mode = 'lobby';
  music.start();
  $('title').classList.add('leave');
  setTimeout(()=>{ $('title').classList.add('hidden'); $('title').classList.remove('leave'); $('hud').classList.remove('hidden'); }, 700);
  introT = 0;
  setTimeout(()=>applyMembers(members), 900);
  if(!joinedOnce){
    joinedOnce = true;
    const code = cleanCode(new URLSearchParams(location.search).get('party'));
    if(code.length===5){
      joinParty(code).catch(e=>{ toast(e.message + ' Du bekommst eine eigene Party.'); createOwnParty(); });
    } else createOwnParty();
  }
}
function toTitle(){
  closePanels();
  setTab('lobby');
  mode = 'title';
  $('hud').classList.add('hidden');
  $('title').classList.remove('hidden');
  for(let i=0;i<MAX_PLAYERS;i++) chars[i].hide(), H.pads[i].occupied=false;
}

// Eingabe: beliebige Taste startet
addEventListener('keydown', e=>{
  if(mode==='title'){ if(!$('loader').classList.contains('fade')) return; e.preventDefault(); enterLobby(); return; }
  if(e.target.closest?.('input,select,textarea')) return;
  if(mode==='minispiel'){ if(e.key==='Escape') openPanel ? closePanels() : zeigeMinispielMenue(); return; }
  if(mode==='board'){ if(e.key==='Escape'){ if(openPanel) closePanels(); else if(game.mode==='intro') game.skip(); else showPanel('panelBoardMenu'); } return; }
  if(e.key==='Escape'){ if(openPanel) closePanels(); else showPanel('panelMenu'); }
  else if((e.key==='Enter'||e.key===' ') && !openPanel && document.activeElement===document.body){ e.preventDefault(); startGame(); }
});
$('title').addEventListener('pointerdown', ()=>enterLobby());

// Panels
let openPanel = null;
function showPanel(id){ closePanels(); openPanel=id; $(id).classList.remove('hidden'); $(id).querySelector('button,select')?.focus(); }
function closePanels(){ document.querySelectorAll('.panel').forEach(p=>p.classList.add('hidden')); openPanel=null; if(starter.pause) starter.pausiere(false); }
document.querySelectorAll('.panel').forEach(p=>{
  p.addEventListener('pointerdown', e=>{ if(e.target===p) closePanels(); });
  p.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click', closePanels));
});
$('btnMenu').addEventListener('click', ()=>showPanel('panelMenu'));

// ---------- Skins-Tab ----------
let tab = 'lobby';
function mySlot(){ return members.find(m=>m.isMe)?.slot ?? 0; }
function setTab(t){
  tab = t;
  $('tabLobby').setAttribute('aria-selected', t==='lobby');
  $('tabSkins').setAttribute('aria-selected', t==='skins');
  $('skinPanel').classList.toggle('hidden', t!=='skins');
  $('hud').classList.toggle('skin-mode', t==='skins');
  if(t==='skins') renderSkins();
}
function renderSkins(){
  const grid = $('skinGrid');
  if(!grid.children.length){
    SKINS.forEach(sk=>{
      const b = document.createElement('button');
      b.dataset.skin = sk.id;
      const img = document.createElement('img'); img.src = thumbUrl(sk.id); img.alt = ''; img.loading = 'lazy';
      const sp = document.createElement('span'); sp.textContent = sk.name;
      b.append(img, sp);
      b.addEventListener('click', ()=>chooseSkin(sk.id));
      grid.append(b);
    });
  }
  grid.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.skin===mySkin));
  $('skinCurrent').textContent = skinName(mySkin);
}
function chooseSkin(id){
  if(!SKIN_IDS.has(id)) return;
  mySkin = id;
  try{ localStorage.setItem('skynest-skin', id); }catch(e){}
  party.setSkin(id);
  renderSkins();
}
$('tabLobby').addEventListener('click', ()=>setTab('lobby'));
$('tabSkins').addEventListener('click', ()=>setTab('skins'));
$('btnSettings').addEventListener('click', ()=>showPanel('panelSettings'));
$('btnToTitle').addEventListener('click', toTitle);
$('btnHelp').addEventListener('click', ()=>$('helpText').classList.toggle('hidden'));
$('btnAdd').addEventListener('click', ()=>party.addBot());
$('btnRemove').addEventListener('click', ()=>party.removeBot());
$('btnCopy').addEventListener('click', async ()=>{
  const link = location.origin + location.pathname + '?party=' + partyInfo.code + keepPeerhost();
  try{ await navigator.clipboard.writeText(link); toast('Link kopiert! Schick ihn deinen Freunden.'); }
  catch(e){ toast('Party-Code: ' + partyInfo.code); }
});
$('btnJoin').addEventListener('click', ()=>{
  $('inName').value = myName; $('inCode').value = ''; $('joinError').classList.add('hidden');
  showPanel('panelParty'); $('inCode').focus();
});
function saveName(){
  const n = $('inName').value.trim().slice(0,16);
  if(n && n!==myName){ myName = n; try{ localStorage.setItem('skynest-name', n); }catch(e){} party.setName(n); }
}
$('joinForm').addEventListener('submit', async e=>{
  e.preventDefault();
  saveName();
  const code = cleanCode($('inCode').value);
  if(!code){ closePanels(); return; }      // nur Name geändert
  const btn = e.submitter; if(btn) btn.disabled = true;
  try{ await joinParty(code); closePanels(); toast('Du bist der Party ' + code + ' beigetreten!'); }
  catch(err){ $('joinError').textContent = err.message; $('joinError').classList.remove('hidden'); if(!party.peer) createOwnParty(); }
  finally{ if(btn) btn.disabled = false; }
});
$('btnNewParty').addEventListener('click', ()=>{ saveName(); closePanels(); createOwnParty(); });
$('setQuality').addEventListener('change', e=>{ settings.quality=e.target.value; saveSettings(); applySettings(); });
$('setMusic').addEventListener('change', e=>{ settings.music=e.target.checked; saveSettings(); music.setEnabled(settings.music); });
$('setVolume').addEventListener('input', e=>{ settings.volume=+e.target.value; saveSettings(); music.setVolume(settings.volume/100); });
[['setReflect','reflect'],['setBloom','bloom'],['setParallax','parallax'],['setFps','fps']].forEach(([id,k])=>
  $(id).addEventListener('change', e=>{ settings[k]=e.target.checked; saveSettings(); applySettings(); }));

// ---------- Spiel starten: Regeln wählen → Countdown → Spielbrett ----------
let rules = defaultRules();
try { rules = cleanRules(JSON.parse(localStorage.getItem('skynest-rules')||'null')); } catch(e){}
let counting = false;
function startGame(){
  if(counting || mode!=='lobby' || !partyInfo.isHost) return;
  renderRules();
  showPanel('panelRules');
}
function renderRules(){
  const box = $('rulesList'); box.innerHTML = '';
  RULE_DEFS.forEach(d=>{
    const row = document.createElement('div'); row.className = 'rule';
    const lab = document.createElement('div');
    const b = document.createElement('b'); b.textContent = d.label; lab.append(b);
    if(d.hint){ const sm = document.createElement('small'); sm.textContent = d.hint; lab.append(sm); }
    const seg = document.createElement('div'); seg.className = 'seg'; seg.setAttribute('role','group'); seg.setAttribute('aria-label', d.label);
    if(!d.options.length){ const e = document.createElement('span'); e.className = 'empty'; e.textContent = d.empty; seg.append(e); }
    d.options.forEach(([v,text])=>{
      const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = text;
      btn.setAttribute('aria-pressed', rules[d.key]===v);
      btn.addEventListener('click', ()=>{ rules[d.key] = v; seg.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed', x===btn)); });
      seg.append(btn);
    });
    row.append(lab, seg); box.append(row);
  });
}
$('rulesForm').addEventListener('submit', e=>{
  e.preventDefault();
  try{ localStorage.setItem('skynest-rules', JSON.stringify(rules)); }catch(err){}
  closePanels();
  party.startGame({ ...rules });
});
function runCountdown(r){
  if(counting || mode!=='lobby') return;
  counting = true;
  const btn = $('btnStart'); btn.classList.add('waiting'); btn.textContent = 'Startet …';
  const cd = $('countdown'), span = cd.querySelector('span');
  cd.classList.remove('hidden');
  let n = 3;
  const tick = ()=>{
    if(n===0){
      cd.classList.add('hidden'); counting=false; renderParty();
      enterBoard(r);
      return;
    }
    span.textContent = n; span.style.animation='none'; void span.offsetWidth; span.style.animation='';
    H.pads.forEach((p,i)=>{ if(p.occupied) p.flash = 0.8; });
    chars.forEach(c=>c.visible && (n===1 ? c.cheer() : c.wave()));
    n--; setTimeout(tick, 900);
  };
  tick();
}
$('btnStart').addEventListener('click', startGame);

// ---------- Spielbrett ----------
const game = new Game({ renderer, env:scene.environment, music, getVolume:()=>settings.volume/100 });
window.__game = game;
function fade(on, busy){ $('fade').classList.toggle('on', on); $('fade').classList.toggle('busy', !!busy); }
function enterBoard(r){
  if(mode!=='lobby') return;
  closePanels(); setTab('lobby');
  $('fadeText').textContent = 'Spielbrett wird aufgebaut …';
  fade(true, !game.board);
  setTimeout(()=>{
    try{ game.prepare(); }
    catch(err){ console.error(err); fade(false); toast('Das Spielbrett konnte nicht geladen werden.'); return; }
    game.board.sun.castShadow = settings.quality !== 'low';
    mode = 'board';
    $('hud').classList.add('hidden');
    tags.forEach(el=>el.style.opacity=0);
    renderPass.scene = game.scene;
    game.start(r, members);
    // Shader einmal vorkompilieren, damit der erste Frame nicht hakt
    try{ renderer.compile(game.scene, camera); }catch(err){}
    setTimeout(()=>fade(false), 150);
  }, 750);
}
function leaveBoard(){
  if(mode!=='board') return;
  closePanels();
  fade(true);
  setTimeout(()=>{
    game.stop();
    renderPass.scene = scene;
    mode = 'lobby';
    $('hud').classList.remove('hidden');
    introT = 0;
    applyMembers(members);
    fade(false);
  }, 750);
}
$('btnSkip').addEventListener('click', ()=>game.skip());
$('btnReplay').addEventListener('click', ()=>game.replay());
$('btnView').addEventListener('click', ()=>game.toggleView());
$('btnBoardMenu').addEventListener('click', ()=>{
  $('backHint').textContent = partyInfo.isHost ? 'Alle in der Party kehren mit dir in die Lobby zurück.' : 'Nur du gehst zurück. Die anderen bleiben auf dem Brett, bis der Host zurückkehrt.';
  showPanel('panelBoardMenu');
});
$('btnBackLobby').addEventListener('click', ()=>{ if(partyInfo.isHost) party.backToLobby(); else leaveBoard(); });

// ---------- Minispiele ----------
// Vom Spielbrett aus (z. B. wenn jemand auf einem Ereignisfeld landet):
//   const ranking = await spieleMinispiel('kartoffel', { nochmal:false });   // [{ id, name, place, … }] oder null bei Abbruch
// Sind Freunde in der Party, startet der Host das Spiel für alle, und alle spielen online zusammen (js/minigames/netz.js).
// Nachrichten: mg-start (Host: los), mg-takt/mg-ein/mg-hash (siehe netz.js), mg-ende (Host hört auf), mg-weg (Mitspieler geht).
let mgLauf = null;           // { zurueck:'lobby'|'board', ergebnis, fertig, runde:NetzRunde|null }
const STANDARD = { exposure:renderer.toneMappingExposure, bloom:bloom.strength };
function minispielSpieler(def){
  const me = members.find(m=>m.isMe) || members[0];
  const list = members.slice(0, def.max).map(m=>({ id:m.id, name:m.name, color:m.color, skin:m.skin, bot:m!==me, human:m===me ? 0 : null }));
  // Allein in der Party? Dann mit Bots auf vier auffüllen
  if(list.length < def.min){
    const farben = COLORS.filter(c=>!list.some(p=>p.color===c)), skins = SKINS.filter(s=>!list.some(p=>p.skin===s.id)).sort(()=>Math.random()-0.5);
    ['Eulenmann','Pixelbär','Zappy'].forEach((name,i)=>list.push({ id:'mg-bot-'+i, name, color:farben[i], skin:skins[i].id, bot:true, human:null }));
  }
  return list;
}
const mitFreunden = ()=>party.online && members.some(m=>!m.bot && !m.isMe);
/** netz: Startnachricht des Hosts (nur für Mitspieler) */
async function spieleMinispiel(id, { nochmal=true, netz=null }={}){
  const def = minispiel(id);
  if(!netz && mitFreunden()){
    if(!partyInfo.isHost){ toast('Der Host startet die Minispiele für alle.'); return null; }
    netz = { t:'mg-start', v:NETZ_FASSUNG, r:Math.random().toString(36).slice(2, 10), id, seed:(Math.random()*2**32)>>>0, diff:(mode==='board' ? game.rules : rules).difficulty,
      spieler:minispielSpieler(def).map(p=>({ id:p.id, name:p.name, color:p.color, skin:p.skin, bot:!!members.find(m=>m.id===p.id)?.bot || p.id.startsWith('mg-bot-') })) };
  }
  if(!def || mgLauf || counting || !(mode==='lobby' || (mode==='board' && (game.mode==='free' || netz)))) return null;
  const lauf = mgLauf = { zurueck:mode, ergebnis:null, runde:null };
  if(netz){
    // Schon jetzt anlegen: Die ersten Takte können kommen, während hier noch geladen wird
    lauf.runde = new NetzRunde({ id:netz.r, spiel:id, seed:netz.seed, host:partyInfo.isHost, ich:party.myId, spieler:netz.spieler, sende:m=>party.sende(m),
      onErsetzt:()=>toast('Deine Verbindung war kurz weg. Ein Bot spielt deine Figur weiter.'),
      onStille:ms=>{ if(mgLauf!==lauf) return; if(ms>25000){ verlasseMinispiel(); toast('Die Verbindung zum Host ist abgebrochen.'); } else if(ms) toast('Warte auf den Host …'); } });
    if(partyInfo.isHost) party.sende(netz);
  }
  const fertig = new Promise(r=>lauf.fertig = r);
  closePanels(); setTab('lobby');
  $('fadeText').textContent = def.name + ' wird geladen …';
  fade(true, true);
  const alt = mode; mode = 'minispiel';
  music.duck(0);
  await new Promise(r=>setTimeout(r, 750));
  try{ if(mgLauf===lauf) await starter.lade(id, lauf.runde); }
  catch(err){
    console.error(err);
    if(mgLauf===lauf){ meldeAb(lauf); mgLauf = null; mode = alt; starter.weg(); music.duck(1); fade(false); toast('Das Minispiel konnte nicht geladen werden.'); if(alt==='lobby') applyMembers(members); }
    lauf.fertig(null); return fertig;
  }
  if(mgLauf!==lauf){ if(!mgLauf) starter.weg(); return fertig; }      // inzwischen abgebrochen (z. B. Host startet das Brettspiel)
  $('hud').classList.add('hidden'); $('boardHud').classList.add('hidden');
  tags.forEach(el=>el.style.opacity=0);
  renderPass.scene = starter.scene; renderer.toneMappingExposure = 0.95; bloom.strength = starter.glow;
  const players = minispielSpieler(def);
  const los = ()=>starter.start({
    players, difficulty:netz ? netz.diff : (lauf.zurueck==='board' ? game.rules : rules).difficulty,
    onFinish:r=>{ lauf.ergebnis = r; },
    onAgain:!nochmal || (netz && !partyInfo.isHost) ? undefined : netz ? ()=>{ raeumeFuerNochmal(); spieleMinispiel(id); } : los,
    onExit:()=>verlasseMinispiel(),
  });
  los();
  try{ renderer.compile(starter.scene, camera); }catch(e){}
  $('btnMinispielMenue').classList.remove('hidden');
  setTimeout(()=>fade(false), 150);
  return fertig;
}
window.__minispiel = spieleMinispiel; window.__starter = starter;   // zum Testen in der Konsole
/** Dem Rest der Party sagen, dass dieses Gerät aufhört (beim Host: Schluss für alle) */
function meldeAb(lauf){ if(lauf.runde){ party.sende({ t:partyInfo.isHost ? 'mg-ende' : 'mg-weg', r:lauf.runde.id }); lauf.runde.ende(); } }
/** „Nochmal“ online: neues Spiel mit denselben Leuten, ohne Umweg über Lobby oder Brett */
function raeumeFuerNochmal(){
  const lauf = mgLauf; if(!lauf) return;
  mgLauf = null; starter.weg(); lauf.runde?.ende(); mode = lauf.zurueck; closePanels(); $('btnMinispielMenue').classList.add('hidden'); lauf.fertig(lauf.ergebnis);
}
function minispielNachricht(von, msg){
  const runde = mgLauf?.runde;
  if(partyInfo.isHost){
    if(!runde || msg.r!==runde.id) return;
    if(msg.t==='mg-weg') runde.verlaesst(von); else runde.empfange(von, msg);
  } else if(msg.t==='mg-takt') runde?.empfangeTakte(msg);
  else if(msg.t==='mg-ende'){ if(runde && msg.r===runde.id) verlasseMinispiel(); }
  else if(msg.t==='mg-start') starteMitHost(msg);
}
function starteMitHost(msg){
  const def = minispiel(msg.id), ab = text=>{ toast(text); party.sende({ t:'mg-weg', r:msg.r }); };
  if(msg.v!==NETZ_FASSUNG || !def) return ab('Der Host hat eine andere Fassung des Spiels. Bitte ladet alle die Seite neu.');
  if(typeof msg.r!=='string' || !Array.isArray(msg.spieler)) return;
  const spieler = msg.spieler.slice(0, MAX_PLAYERS).map(p=>({ id:String(p.id), name:cleanName(p.name), color:/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : COLORS[0], skin:cleanSkin(p.skin), bot:!!p.bot }));
  if(!spieler.some(p=>p.id===party.myId && !p.bot)) return;
  if(counting) return ab('Das Minispiel startet gerade ohne dich.');
  if(mgLauf) raeumeFuerNochmal();
  if(mode==='title') enterLobby();
  spieleMinispiel(def.id, { netz:{ r:msg.r, seed:msg.seed>>>0, diff:String(msg.diff), spieler } });
}
/** Zurück dorthin, wo das Minispiel gestartet wurde (oder nach ziel) */
function verlasseMinispiel(ziel){
  const lauf = mgLauf; if(!lauf) return;
  meldeAb(lauf); mgLauf = null; ziel ||= lauf.zurueck;
  closePanels();
  starter.weg();
  $('btnMinispielMenue').classList.add('hidden');
  renderer.toneMappingExposure = STANDARD.exposure; bloom.strength = STANDARD.bloom;
  music.duck(1); fade(false);
  if(ziel==='board'){ mode = 'board'; renderPass.scene = game.scene; $('boardHud').classList.remove('hidden'); }
  else {
    if(lauf.zurueck==='board') game.stop();
    mode = 'lobby'; renderPass.scene = scene; introT = 0;
    $('hud').classList.remove('hidden'); applyMembers(members);
  }
  lauf.fertig(lauf.ergebnis);
}
function zeigeMinispielMenue(){
  if(!starter.spiel) return; const netz = mgLauf?.runde;
  try{ document.exitPointerLock?.(); }catch(e){}
  $('minispielMenueText').textContent = !netz ? 'Das Spiel ist angehalten.' : partyInfo.isHost ? 'Das Spiel läuft für alle weiter. Wenn du es beendest, ist es für alle vorbei.' : 'Das Spiel läuft weiter. Wenn du gehst, übernimmt ein Bot deine Figur.';
  showPanel('panelMinispielMenue'); starter.pausiere(true); }
// In der Pause bekommen die Spiele keine Tasten, und Klicks ins Menü sind keine Klicks ins Spiel
addEventListener('keydown', e=>{ if(starter.pause && e.key!=='Escape') e.stopImmediatePropagation(); }, true);
['mousedown','mousemove','mouseup','wheel','contextmenu'].forEach(ev=>$('panelMinispielMenue').addEventListener(ev, e=>e.stopPropagation()));

function zeigeMinispiele(){
  const grid = $('minispielGrid');
  if(!grid.children.length) MINISPIELE.forEach(m=>{
    const b = document.createElement('button'); b.type = 'button'; b.dataset.spiel = m.id;
    const img = document.createElement('img'); img.src = `bilder/minispiele/${m.id}.webp`; img.alt = '';
    const n = document.createElement('b'); n.textContent = m.name;
    const t = document.createElement('span'); t.textContent = m.text;
    b.append(img, n, t); b.addEventListener('click', ()=>spieleMinispiel(m.id)); grid.append(b);
  });
  const andere = mitFreunden(), allein = members.length<2;
  $('minispielHinweis').textContent = andere ? (partyInfo.isHost ? 'Alle aus deiner Party spielen online zusammen. Du wählst aus.' : 'Der Host wählt das Minispiel aus. Es startet dann bei dir von selbst.')
    : allein ? 'Du bist allein in der Party, deshalb spielen drei Bots mit.' : 'Es spielen alle aus deiner Party mit.';
  showPanel('panelMinispiele');
  grid.scrollTop = 0; blendeMinispiele();
}
// Unten ausblenden, solange noch Spiele folgen
function blendeMinispiele(){ const g = $('minispielGrid'); g.classList.toggle('mehr', g.scrollTop + g.clientHeight < g.scrollHeight - 8); }
$('minispielGrid').addEventListener('scroll', blendeMinispiele, { passive:true });
addEventListener('resize', blendeMinispiele);
$('btnMinispiele').addEventListener('click', zeigeMinispiele);
$('btnBrettMinispiele').addEventListener('click', zeigeMinispiele);
$('btnMinispielMenue').addEventListener('click', zeigeMinispielMenue);
$('btnMinispielEnde').addEventListener('click', ()=>verlasseMinispiel());

let toastTimer;
function toast(msg){ const t=$('toast'); t.textContent=msg; t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.add('hidden'), 3800); }

// ---------- Loop ----------
let last = performance.now(), t = 0;
let fpsAcc=0, fpsN=0;
const v3 = new THREE.Vector3();
function frame(){
  const now = performance.now(); const dt = Math.min((now-last)/1000, 0.05); last = now; t += dt;
  if(mode==='minispiel' && starter.spiel?.active){
    starter.update(dt, camera);
    composer.render(dt);
    if(settings.fps){ fpsAcc+=dt; fpsN++; if(fpsAcc>0.5){ $('fps').textContent = Math.round(fpsN/fpsAcc)+' FPS'; fpsAcc=0; fpsN=0; } }
    requestAnimationFrame(frame);
    return;
  }
  if(mode==='minispiel'){ requestAnimationFrame(frame); return; }   // lädt noch, Bild ist schwarz überblendet
  if(mode==='board'){
    game.update(t, dt, camera);
    composer.render(dt);
    if(settings.fps){ fpsAcc+=dt; fpsN++; if(fpsAcc>0.5){ $('fps').textContent = Math.round(fpsN/fpsAcc)+' FPS'; fpsAcc=0; fpsN=0; } }
    requestAnimationFrame(frame);
    return;
  }

  if(mode==='title'){
    // Langsamer Schwenk über die Skyline
    wantPos.set(Math.sin(t*0.08)*2.2, 2.4 + Math.sin(t*0.13)*0.3, 3.5);
    wantLook.set(Math.sin(t*0.05)*40, 10, -80);
  } else {
    if(tab==='skins'){
      const p = PAD_POS[mySlot()];
      const side = innerWidth>700 ? 0.9 : 0;
      wantLook.set(p.x + side, 1.15 - (innerWidth>700?0:0.6), p.z);
      wantPos.set(p.x + side*0.35, 1.9, p.z + 5.2);
      wantFov = 38;
    } else lobbyFraming(visiblePads());
    if(settings.parallax){ wantPos.x += mouse.x*0.6; wantPos.y += -mouse.y*0.3; }
    introT += dt;
  }
  const k = 1 - Math.exp(-dt * (mode==='lobby' && introT<2.5 ? 1.6 : 2.4));
  camPos.lerp(wantPos, k); camLook.lerp(wantLook, k);
  camera.position.copy(camPos); camera.lookAt(camLook);
  if(mode==='title') wantFov = 38;
  if(Math.abs(camera.fov-wantFov)>0.01){ camera.fov += (wantFov-camera.fov)*k; camera.updateProjectionMatrix(); }

  city.update(t, dt);
  H.update(t, dt, mode==='lobby' ? visiblePads() : 4);
  chars.forEach((c,i)=>{
    c.update(t, dt);
    c.root.lookAt(v3.set(camera.position.x, c.root.position.y, camera.position.z));
  });

  // Namensschilder
  const hudOn = mode==='lobby';
  tags.forEach((el,i)=>{
    const show = hudOn && i < visiblePads() && H.pads[i].scale>0.6;
    if(!show){ el.style.opacity=0; return; }
    v3.copy(PAD_POS[i]).setY(2.45).project(camera);
    el.style.left = ((v3.x+1)/2*innerWidth)+'px';
    el.style.top = ((1-v3.y)/2*innerHeight)+'px';
    el.style.opacity = 1;
    const m = memberAt(i);
    el.classList.toggle('free', !m);
    el.classList.toggle('you', !!m?.isMe);
    const txt = m ? m.name : 'Freier Platz';
    if(el.textContent!==txt) el.textContent = txt;
  });

  composer.render(dt);

  if(settings.fps){ fpsAcc+=dt; fpsN++; if(fpsAcc>0.5){ $('fps').textContent = Math.round(fpsN/fpsAcc)+' FPS'; fpsAcc=0; fpsN=0; } }
  requestAnimationFrame(frame);
}

applySettings();
// Nach einem Neuladen den Stand wiederherstellen
const boot = (d={})=>{
  requestAnimationFrame(frame);
  setTimeout(()=>{
    $('loader').classList.add('fade');
    $('title').classList.remove('hidden');
    if(d.mode==='lobby'){ mode='title'; enterLobby(); }
  }, 400);
};
hot?.ready ? hot.ready(boot) : boot(hot?.data ?? {});
