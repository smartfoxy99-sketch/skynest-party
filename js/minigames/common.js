// Gemeinsame Bausteine für alle Minispiele von Skynest Party:
//   showIntro()   – Titelbildschirm mit Regeln, Steuerung, Bereit-Knöpfen und einheitlichem Countdown
//   showPodium()  – 3D-Siegerpodest mit den Skins der Spieler, Münzen und Auszeichnungen
//   createYouMarker() – Pfeil über der eigenen Figur
//   announce()    – Kommentator (Sprachausgabe auf Deutsch, sonst nur Einblendung)
//   getFx()/setFx() – Einstellungen für Kamerawackeln und Lichteffekte
//   COINS, coinsFor() – Münzen je Platz
//
// Alle Oberflächen liegen in einem eigenen Element mit Klasse "mgc" und stören das jeweilige Minispiel-HUD nicht.
import * as THREE from 'three';
import { createCharacter } from '../characters.js';
import { gemeinsameLautstaerke, serieEintragen, zeitlupeAus } from './neu.js';
import { lage, anzeige } from './netzlage.js';

// ---------- Münzen ----------
export const COINS = [10, 7, 5];
/** Münzen für einen Platz (1 = Sieger). Ab Platz 4 gibt es 2 Münzen. */
export const coinsFor = place => COINS[place-1] ?? 2;

// ---------- Einstellungen ----------
const FX_KEY = 'skynest-fx';
const FX_DEFAULT = { shake:true, lights:true, voice:true };
let fxCache = null;
/** { shake, lights, voice } – shake: Kamerawackeln, lights: volle Lichteffekte, voice: Kommentator-Stimme */
export function getFx(){
  if(fxCache) return fxCache;
  fxCache = { ...FX_DEFAULT };
  try{ Object.assign(fxCache, JSON.parse(localStorage.getItem(FX_KEY)||'{}')); }catch(e){}
  return fxCache;
}
export function setFx(patch){
  fxCache = { ...getFx(), ...patch };
  try{ localStorage.setItem(FX_KEY, JSON.stringify(fxCache)); }catch(e){}
  return fxCache;
}

// ---------- Ton ----------
let actx = null;
function ctx(){
  if(!actx){ try{ actx = new (window.AudioContext||window.webkitAudioContext)(); }catch(e){ return null; } }
  if(actx.state==='suspended') actx.resume();
  return actx;
}
function tone(freq, dur, { type='triangle', vol=0.18, slide=0, delay=0 }={}){
  const c = ctx(); if(!c) return; const t = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
  if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq*slide), t+dur);
  vol *= gemeinsameLautstaerke(); if(vol<0.0002) return;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t+dur);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t+dur+0.02);
}
export const sounds = {
  count(go){ tone(go?880:440, go?0.45:0.18, { vol:0.2 }); if(go) tone(1320, 0.4, { vol:0.1, delay:0.05 }); },
  ready(){ tone(660, 0.12, { vol:0.15 }); tone(990, 0.16, { vol:0.12, delay:0.08 }); },
  fanfare(){ [523,659,784,1046,784,1046].forEach((f,i)=>tone(f, i>3?0.5:0.22, { vol:0.16, delay:i*0.13 })); },
  coin(i=0){ tone(1200+i*40, 0.09, { type:'square', vol:0.05, delay:i*0.05 }); tone(1800+i*40, 0.12, { type:'square', vol:0.04, delay:i*0.05+0.05 }); },
  perfect(){ tone(1500, 0.08, { type:'square', vol:0.08 }); tone(2400, 0.25, { type:'sine', vol:0.12, slide:0.7, delay:0.04 }); },
};

// ---------- Kommentator ----------
// Der Sprecher nutzt fertig aufgenommene Zeilen (Game-Master-Stimme wie im Hauptspiel, MP3).
// Solange für einen Satz keine Aufnahme hinterlegt ist, bleibt er stumm – die Spiele zeigen ihr eigenes Banner.
// Aufnahmen eintragen: registerVoice({ 'Finale!':'audio/minispiele/finale.mp3', ... })
const voiceLines = new Map();
const voiceCache = new Map();
export function registerVoice(map){ for(const [text, url] of Object.entries(map)){ voiceLines.set(text, url); } }
/** Spielt die Aufnahme zu diesem Satz, falls vorhanden. Gibt true zurück, wenn etwas abgespielt wird. */
export function announce(text){
  if(!getFx().voice) return false;
  const url = voiceLines.get(text); if(!url) return false;
  try{
    let a = voiceCache.get(url);
    if(!a){ a = new Audio(url); a.preload = 'auto'; voiceCache.set(url, a); }
    a.currentTime = 0; a.volume = Math.min(1, 0.95*Math.max(0.0, gemeinsameLautstaerke()*1.6)); a.play().catch(()=>{});
    return true;
  }catch(e){ return false; }
}
/** Zufällige Zeile aus einer Liste ansagen (nur Zeilen mit Aufnahme). {name} wird ersetzt. */
export function announceOne(lines, vars={}){
  const have = lines.filter(l=>voiceLines.has(l));
  const l = have[(anzeige(Math.random)*have.length)|0]; if(!l) return false;
  return announce(l.replace(/\{(\w+)\}/g, (_,k)=>vars[k] ?? ''));
}

// ---------- Pfeil über der eigenen Figur ----------
export function createYouMarker(color='#ffd23f'){
  const s = new THREE.Shape(); s.moveTo(0,0); s.lineTo(0.34,0.42); s.lineTo(0.13,0.42); s.lineTo(0.13,0.8); s.lineTo(-0.13,0.8); s.lineTo(-0.13,0.42); s.lineTo(-0.34,0.42); s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth:0.12, bevelEnabled:true, bevelSize:0.04, bevelThickness:0.04, bevelSegments:2 });
  geo.translate(0,0,-0.06);
  const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(color).multiplyScalar(2.2), transparent:true, opacity:0.95, depthTest:false });
  const mesh = new THREE.Mesh(geo, mat); mesh.renderOrder = 10;
  return {
    mesh,
    /** pos: Fußpunkt der Figur, h: Höhe über dem Fußpunkt */
    update(t, pos, h=3.2, visible=true){
      mesh.visible = visible; if(!visible) return;
      mesh.position.set(pos.x, pos.y + h + Math.sin(t*4)*0.15, pos.z);
      mesh.rotation.y = t*2.2;
    },
    dispose(){ geo.dispose(); mat.dispose(); mesh.parent?.remove(mesh); }
  };
}

// ---------- CSS ----------
const CSS = `
.mgc{position:fixed;inset:0;z-index:40;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff;pointer-events:none}
.mgc .hidden{display:none!important}
.mgc-intro{position:absolute;inset:0;display:grid;place-items:safe center;overflow:auto;padding:16px 0;pointer-events:auto;
  background:radial-gradient(circle at 50% 30%,color-mix(in srgb,var(--a) 30%,transparent),rgba(6,8,24,.82) 70%);backdrop-filter:blur(3px);animation:mgcFade .35s}
@keyframes mgcFade{from{opacity:0}}
.mgc-box{width:min(94vw,700px);display:grid;gap:14px;justify-items:center;text-align:center}
.mgc-title{font-family:Unbounded,Rubik,sans-serif;font-weight:900;font-size:clamp(34px,8vw,64px);line-height:1;margin:0;
  background:linear-gradient(180deg,#fff,var(--a));-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 6px 24px color-mix(in srgb,var(--a) 60%,transparent));animation:mgcTitle .8s cubic-bezier(.2,1.5,.4,1)}
@keyframes mgcTitle{from{transform:scale(.3) rotate(-6deg);opacity:0}}
.mgc-tag{font-weight:700;font-size:clamp(14px,2.4vw,18px);color:#dfe6ff;margin:-6px 0 0}
.mgc-steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;width:100%}
.mgc-step{background:rgba(16,22,48,.85);border:1px solid rgba(170,200,255,.2);border-radius:16px;padding:12px;text-align:left;opacity:0;animation:mgcStep .5s forwards}
.mgc-step b{display:block;font-family:Unbounded,sans-serif;font-size:13px;color:var(--a);margin-bottom:4px}
.mgc-step span{font-size:13px;line-height:1.35;color:#dfe6ff}
@keyframes mgcStep{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.mgc-keys{display:flex;flex-wrap:wrap;justify-content:center;gap:6px 14px;font-size:13px;color:#c8d2f0}
.mgc-keys kbd{font:700 12px Rubik,sans-serif;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);border-bottom-width:3px;border-radius:7px;padding:2px 7px;margin-right:5px;color:#fff}
.mgc-ready{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.mgc-ready button{min-height:48px;min-width:170px;padding:0 18px;border-radius:14px;border:2px solid var(--c);background:rgba(16,22,48,.9);color:#fff;font:700 15px Rubik,sans-serif;cursor:pointer}
.mgc-ready button small{display:block;font-weight:500;font-size:11px;opacity:.75}
.mgc-ready button.on{background:var(--c);color:#111;box-shadow:0 0 20px var(--c)}
.mgc-wer{padding:6px 12px;border-radius:12px;border:2px solid var(--c);background:rgba(16,22,48,.8);font-weight:700;font-size:13px;opacity:.7}
.mgc-wer.on{background:var(--c);color:#111;opacity:1}
.mgc-bots{font-size:12px;color:#aab6dd}
.mgc-count{position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);font-family:Unbounded,sans-serif;font-weight:900;font-size:clamp(70px,16vw,170px);
  color:#fff;text-shadow:0 0 40px var(--a),0 8px 30px rgba(0,0,0,.5);animation:mgcCount .9s cubic-bezier(.2,1.6,.4,1)}
@keyframes mgcCount{from{transform:translate(-50%,-50%) scale(2.2);opacity:0}}
.mgc-pod{position:absolute;right:max(16px,3vw);top:50%;transform:translateY(-50%);width:min(92vw,360px);max-height:92vh;overflow:auto;pointer-events:auto;
  background:rgba(14,18,42,.9);border:1px solid rgba(170,200,255,.25);border-radius:22px;padding:18px;animation:mgcStep .5s}
.mgc-pod h2{margin:0 0 10px;font-family:Unbounded,sans-serif;font-size:20px}
.mgc-pod ol{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:5px}
.mgc-pod li{display:flex;align-items:center;gap:9px;padding:7px 10px;border-radius:12px;background:rgba(255,255,255,.06);font-weight:600;font-size:14px}
.mgc-pod li b{font-family:Unbounded,sans-serif;width:26px}
.mgc-pod li i{width:10px;height:10px;border-radius:50%;background:var(--c);flex:none}
.mgc-pod li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mgc-pod li em{font-style:normal;font-weight:800;color:#ffd23f;display:flex;align-items:center;gap:4px}
.mgc-pod li em::before{content:"";width:12px;height:12px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff6b0,#ffc21a 55%,#c98400);box-shadow:0 0 6px #ffc21a}
.mgc-pod li.p1{background:linear-gradient(90deg,rgba(255,210,63,.35),rgba(255,255,255,.05))}
.mgc-aw{display:grid;gap:6px;margin:0 0 14px}
.mgc-aw div{padding:8px 10px;border-radius:12px;border:1px solid rgba(255,210,63,.35);background:rgba(255,210,63,.08);font-size:13px}
.mgc-aw div b{display:block;color:#ffd23f;font-family:Unbounded,sans-serif;font-size:12px}
.mgc-serie{margin:0 0 14px;padding:10px;border-radius:14px;background:rgba(120,160,255,.1);border:1px solid rgba(170,200,255,.22);font-size:13px;display:grid;gap:5px}
.mgc-serie>b{font-family:Unbounded,sans-serif;font-size:12px;color:#9fe8ff}
.mgc-serie>div{display:grid;grid-template-columns:78px 1fr auto;gap:8px;align-items:center}
.mgc-serie span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mgc-serie i{height:7px;border-radius:4px;background:linear-gradient(90deg,var(--c) var(--w),rgba(255,255,255,.12) var(--w))}
.mgc-serie em{font-style:normal;font-weight:700;color:#ffd23f}
.mgc-btns{display:flex;gap:10px;position:sticky;bottom:0;padding-top:8px;background:#121a3c;box-shadow:0 -8px 10px #121a3c}
.mgc-btns button{flex:1;min-height:46px;border-radius:14px;border:1px solid rgba(170,200,255,.3);background:rgba(255,255,255,.1);font:700 15px Rubik,sans-serif;color:#fff;cursor:pointer}
.mgc-btns button.main{background:linear-gradient(180deg,#ffd23f,#ff8a3d);color:#2a1300;border:0}
@media (max-width:760px){ .mgc-pod{top:auto;bottom:10px;right:50%;transform:translateX(50%);max-height:48vh} }
@media (prefers-reduced-motion:reduce){ .mgc *{animation:none!important} }
`;
function root(){
  if(!document.getElementById('mgc-css')){ const st = document.createElement('style'); st.id = 'mgc-css'; st.textContent = CSS; document.head.append(st); }
  const r = document.createElement('div'); r.className = 'mgc'; document.body.append(r); return r;
}
const el = (tag, cls, text)=>{ const e = document.createElement(tag); if(cls) e.className = cls; if(text!=null) e.textContent = text; return e; };

// ---------- Intro ----------
/**
 * Titelbildschirm + Bereit + Countdown. Gibt ein Promise zurück, das bei „Los!“ erfüllt wird.
 * info: { title, tagline, accent, rules:[{title,text}] oder [text], controls:[[taste, text]], humans:[{name,color,set}],
 *         onCount?(n) – wird bei 3,2,1,0 aufgerufen (0 = Los), signal?: AbortSignal }
 * set: 0 = Spieler 1 (Leertaste), 1 = Spieler 2 (Enter). Ohne Menschen startet es nach 2,5 s von selbst.
 */
export function showIntro(info){
  const accent = info.accent || '#ff8a3d';
  const r = root(); r.style.setProperty('--a', accent);
  const wrap = el('div', 'mgc-intro'); r.append(wrap);
  const box = el('div', 'mgc-box'); wrap.append(box);
  box.append(el('h1', 'mgc-title', info.title||'Minispiel'));
  if(info.tagline) box.append(el('p', 'mgc-tag', info.tagline));
  if(info.rules?.length){
    const steps = el('div', 'mgc-steps');
    info.rules.forEach((x,i)=>{
      const s = el('div', 'mgc-step'); s.style.animationDelay = (0.35 + i*0.35)+'s';
      const t = typeof x==='string' ? { title:`${i+1}.`, text:x } : x;
      s.append(el('b', null, t.title), el('span', null, t.text)); steps.append(s);
    });
    box.append(steps);
  }
  const touch = matchMedia('(pointer:coarse)').matches;
  const ctrl = touch ? (info.touchControls||[]) : (info.controls||[]);
  if(ctrl.length){
    const k = el('div', 'mgc-keys');
    ctrl.forEach(([key, text])=>{ const s = el('span'); s.append(el('kbd', null, key), document.createTextNode(text)); k.append(s); });
    box.append(k);
  }
  // Online: jeder drückt auf seinem eigenen Gerät „Bereit“, gestartet wird bei allen im selben Takt (netz.js)
  const netz = lage.runde;
  const humans = netz ? netz.spieler.filter(m=>m.hier).map(m=>({ name:m.name, color:m.color, set:0 })) : info.humans || [];
  const ready = new Set();
  const btns = el('div', 'mgc-ready'); box.append(btns);
  const keyFor = h => h.set===1 ? 'Enter' : (touch ? 'Tippen' : 'Leertaste');
  const bmap = humans.map(h=>{
    const b = el('button'); b.type = 'button'; b.style.setProperty('--c', h.color||'#ffd23f');
    const upd = ()=>{ b.textContent = ready.has(h) ? `${h.name} ist bereit` : `${h.name}: Bereit?`; const s = el('small', null, ready.has(h) ? 'Warte auf die anderen …' : `${keyFor(h)} oder klicken`); b.append(s); b.classList.toggle('on', ready.has(h)); };
    b.addEventListener('click', ()=>{ mark(h); }); upd(); btns.append(b); return { h, b, upd };
  });
  let mark = ()=>{};   // wird unten gesetzt, sobald der Titelbildschirm läuft
  const bots = info.botCount ?? 0;
  if(bots) box.append(el('div', 'mgc-bots', `${bots} Bot${bots>1?'s':''} sind bereit`));

  const andere = netz && el('div', 'mgc-ready'); if(netz) box.insertBefore(andere, btns.nextSibling);
  const zeigeAndere = ()=>andere.replaceChildren(...netz.spieler.filter(m=>!m.bot && !m.hier).map(m=>{ const s = el('span', 'mgc-wer' + (netz.bereit.has(m) ? ' on' : ''), (netz.bereit.has(m) ? '✓ ' : '… ') + m.name); s.style.setProperty('--c', m.color); return s; }));

  return (netz ? sofort : f=>new Promise(f))(resolve=>{
    let started = false, timer = null;
    const cleanup = ()=>{ removeEventListener('keydown', onKey, true); clearTimeout(timer); };
    const go = ()=>{
      if(started) return; started = true; cleanup();
      wrap.style.transition = 'opacity .3s'; wrap.style.opacity = '0'; setTimeout(()=>wrap.remove(), 320);
      let n = 3;
      const tick = ()=>{
        if(info.signal?.aborted){ r.remove(); return; }
        r.querySelector('.mgc-count')?.remove();
        const c = el('div', 'mgc-count', n>0 ? String(n) : 'Los!'); r.append(c);
        sounds.count(n===0); info.onCount?.(n);
        if(n===0){ setTimeout(()=>r.remove(), 700); resolve(); return; }
        n--; setTimeout(tick, 800);
      };
      setTimeout(tick, 300);
    };
    mark = h=>{
      if(started || ready.has(h)) return;
      ready.add(h); sounds.ready(); bmap.forEach(x=>x.upd());
      if(netz){ netz.meldeBereit(); return; }
      if(ready.size>=humans.length) timer = setTimeout(go, 450);
    };
    function onKey(e){
      if(e.repeat) return;
      if(e.code==='Space'){ const h = humans.find(x=>x.set!==1); if(h){ e.preventDefault(); e.stopPropagation(); mark(h); } }
      if(e.code==='Enter' || e.code==='NumpadEnter'){ const h = humans.find(x=>x.set===1) || (humans.length===1 ? humans[0] : null); if(h){ e.preventDefault(); e.stopPropagation(); mark(h); } }
    }
    addEventListener('keydown', onKey, true);
    info.signal?.addEventListener('abort', ()=>{ cleanup(); r.remove(); });
    if(netz) netz.setzeIntro({ stand:zeigeAndere, los:go });
    else if(!humans.length) timer = setTimeout(go, 2500);
    if(!humans.length) return;
    setTimeout(()=>bmap[0]?.b.focus({ preventScroll:true }), 50);
  });
}

/** Wie ein Promise, meldet sich aber sofort statt erst nach dem laufenden Code. Online muss „Los!“ in den richtigen Takt fallen. */
function sofort(f){
  let fertig = false; const liste = [];
  const r = { then(g){ fertig ? g() : liste.push(g); return r; }, catch(){ return r; } };
  f(()=>{ fertig = true; liste.splice(0).forEach(g=>g()); });
  return r;
}

// ---------- Siegerpodest ----------
let podiumActive = false;
/** true, solange das Podest die Kamera steuert – das Minispiel sollte dann seine eigene Kamera nicht setzen. */
export const isPodiumActive = ()=>podiumActive;

function numberTex(n, color){
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = color; g.font = '900 190px Unbounded, Rubik, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = color; g.shadowBlur = 24; g.fillText(String(n), 128, 140);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/**
 * Zeigt das 3D-Podest in der Szene des Minispiels und die Ergebniskarte.
 * opts: { scene, camera, ranking:[{id,name,color,skin,place}], awards:[{title,text,name?,color?}], center?:Vector3,
 *         again?:'Nochmal', exit?:'Zurück', title?:'Ergebnis' }
 * Gibt { done:Promise<'again'|'exit'>, update(dt), close() } zurück. update(dt) jeden Frame aufrufen (bewegt Kamera, Figuren, Konfetti).
 * Ohne Aufruf von update läuft eine eigene Schleife (requestAnimationFrame), die die Kamera nach dem Spiel-Update setzt.
 */
export function showPodium(opts){
  if(lage.modus) return anzeige(()=>{ const m = lage.modus; lage.modus = null; try{ return showPodium(opts); } finally{ lage.modus = m; } });
  const { scene, camera } = opts;
  zeitlupeAus();
  const center = opts.center ? opts.center.clone() : new THREE.Vector3(0, 7, 0);
  const ranking = [...opts.ranking].sort((a,b)=>a.place-b.place);
  const g = new THREE.Group(); g.position.copy(center); scene.add(g);
  const disposables = [];
  const keep = x=>{ disposables.push(x); return x; };

  // Schwebende runde Bühne
  const stage = new THREE.Mesh(keep(new THREE.CylinderGeometry(6.2, 5.6, 0.5, 64)), keep(new THREE.MeshStandardMaterial({ color:'#2a2f5c', metalness:0.6, roughness:0.3 })));
  stage.position.y = -0.25; stage.receiveShadow = true; g.add(stage);
  const rim = new THREE.Mesh(keep(new THREE.TorusGeometry(6.2, 0.08, 10, 96)), keep(new THREE.MeshBasicMaterial({ color:new THREE.Color(2.6,2.0,0.6) })));
  rim.rotation.x = Math.PI/2; g.add(rim);
  // Treppchen: 2 – 1 – 3
  const steps = [
    { place:1, x:0,    h:2.0, col:'#ffd23f' },
    { place:2, x:-2.3, h:1.4, col:'#cfd8ff' },
    { place:3, x:2.3,  h:1.0, col:'#ff9a5a' },
  ];
  const blockGeo = keep(new THREE.BoxGeometry(2.1, 1, 2.1));
  steps.forEach(s=>{
    const m = new THREE.Mesh(blockGeo, keep(new THREE.MeshStandardMaterial({ color:'#b8bcd8', metalness:0.4, roughness:0.4, emissive:new THREE.Color(s.col), emissiveIntensity:0.08 })));
    m.scale.y = s.h; m.position.set(s.x, s.h/2, 0); m.castShadow = m.receiveShadow = true; g.add(m);
    const glow = new THREE.Mesh(keep(new THREE.BoxGeometry(2.16, 0.08, 2.16)), keep(new THREE.MeshBasicMaterial({ color:new THREE.Color(s.col).multiplyScalar(2.4) })));
    glow.position.set(s.x, s.h, 0); g.add(glow);
    const num = new THREE.Mesh(keep(new THREE.PlaneGeometry(1.2, 1.2)), keep(new THREE.MeshBasicMaterial({ map:keep(numberTex(s.place, s.col)), transparent:true })));
    num.position.set(s.x, Math.max(0.6, s.h*0.5), 1.07); g.add(num);
    s.top = s.h;
  });
  const light = new THREE.SpotLight('#fff4dc', 16, 30, 0.6, 0.5, 1.2); light.position.set(0, 12, 6); light.target.position.set(0, 1, 0); g.add(light, light.target);
  const fill = new THREE.PointLight('#9fb8ff', 8, 20, 1.6); fill.position.set(-4, 4, 5); g.add(fill);

  // Figuren
  const chars = ranking.map((e,i)=>{
    const c = createCharacter(e.color); c.setSkin(e.skin);
    const holder = new THREE.Group(); holder.add(c.root); g.add(holder);
    const st = steps.find(s=>s.place===e.place && i<3);
    if(st && e.place<=3){ holder.position.set(st.x, st.top, 0); holder.scale.setScalar(1.15); }
    else { const k = i-3, n = Math.max(1, ranking.length-3); holder.position.set((k-(n-1)/2)*1.45, 0, 3.9); holder.scale.setScalar(0.8); }
    holder.rotation.y = 0;
    setTimeout(()=>c.show(), 250 + (ranking.length-i)*160);
    return { e, c, holder, next: 1.2 + Math.random() };
  });

  // Konfetti
  const confN = getFx().lights ? 260 : 90;
  const confGeo = keep(new THREE.PlaneGeometry(0.12, 0.2));
  const confMat = keep(new THREE.MeshBasicMaterial({ side:THREE.DoubleSide, vertexColors:false }));
  const conf = new THREE.InstancedMesh(confGeo, confMat, confN);
  const cd = []; const colors = ['#ffd23f','#ff5fa2','#3fd0ff','#7cff6b','#b18cff','#ff8a3d'];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), sc = new THREE.Vector3(1,1,1), p3 = new THREE.Vector3();
  for(let i=0;i<confN;i++){
    cd.push({ x:(Math.random()-0.5)*9, y:6+Math.random()*8, z:(Math.random()-0.5)*6, vy:-(1+Math.random()*1.5), r:Math.random()*6, s:2+Math.random()*4, ph:Math.random()*6 });
    conf.setColorAt(i, new THREE.Color(colors[i%colors.length]).multiplyScalar(1.6));
  }
  conf.frustumCulled = false; g.add(conf);

  // Kamera: kurze Fahrt von oben auf das Podest, dann sanftes Pendeln
  const cam0 = camera.position.clone();
  const look = new THREE.Vector3(); let t = 0;
  podiumActive = true;
  setTimeout(()=>{ sounds.fanfare(); const w = ranking[0]; if(w) announceOne(['{name} gewinnt!','Und der Sieg geht an {name}!','{name} holt sich die Krone!'], { name:w.name }); }, 600);

  function update(dt){
    t += dt;
    chars.forEach(ch=>{
      ch.c.update(t, dt);
      ch.next -= dt;
      if(ch.next<=0){ ch.next = 2.4 + Math.random()*1.4; if(ch.e.place===1) ch.c.dance(); else if(ch.e.place<=3) ch.c.cheer(); else if(Math.random()<0.4) ch.c.wave(); }
    });
    for(let i=0;i<confN;i++){
      const d = cd[i]; d.y += d.vy*dt; d.r += d.s*dt; if(d.y < -0.2){ d.y = 8+Math.random()*4; }
      p3.set(d.x + Math.sin(t*1.3+d.ph)*0.4, d.y, d.z); e3.set(d.r, d.r*0.7, 0); q.setFromEuler(e3);
      m4.compose(p3, q, sc); conf.setMatrixAt(i, m4);
    }
    conf.instanceMatrix.needsUpdate = true;
    rim.material.color.setRGB(2.6, 2.0+Math.sin(t*4)*0.4, 0.6);
    // Kamera
    const k = Math.min(1, t/1.6), e = k*k*(3-2*k);
    const ang = Math.sin(t*0.25)*0.35;
    const want = new THREE.Vector3(center.x + Math.sin(ang)*10.5, center.y + 5.2, center.z + Math.cos(ang)*11.5);
    const narrow = innerWidth < 760;
    if(narrow) want.y += 1.5;
    camera.position.lerpVectors(cam0, want, e);
    // Auf breiten Bildschirmen steht die Karte rechts: Blick etwas nach rechts verschieben, damit das Podest links sitzt
    look.set(center.x + (narrow ? 0 : 2.4), center.y + (narrow ? 0.4 : 1.5), center.z + 0.6);
    camera.lookAt(look);
    if(Math.abs(camera.fov-45)>0.01){ camera.fov = 45; camera.updateProjectionMatrix(); }
  }

  // eigene Schleife, falls das Spiel update() nicht aufruft
  let external = false, raf = 0, last = performance.now();
  const loop = now=>{ raf = requestAnimationFrame(loop); if(external) return; const dt = Math.min(0.05, (now-last)/1000); last = now; update(dt); };
  raf = requestAnimationFrame(loop);

  // Karte
  const r = root();
  const card = el('div', 'mgc-pod'); r.append(card);
  card.append(el('h2', null, opts.title || 'Ergebnis'));
  const ol = el('ol');
  ranking.forEach((e,i)=>{
    const li = el('li', e.place===1 ? 'p1' : ''); const dot = el('i'); dot.style.setProperty('--c', e.color);
    li.append(el('b', null, e.place+'.'), dot, el('span', null, e.name), el('em', null, '+'+coinsFor(e.place)));
    ol.append(li);
    setTimeout(()=>sounds.coin(i), 900 + i*120);
  });
  card.append(ol);
  if(opts.awards?.length){
    const aw = el('div', 'mgc-aw');
    opts.awards.forEach(a=>{ const d = el('div'); d.append(el('b', null, a.title), document.createTextNode(a.name ? `${a.name} – ${a.text}` : a.text)); aw.append(d); });
    card.append(aw);
  }
  // Serie: Münzen und Siege über mehrere Runden mit denselben Leuten
  const serie = serieEintragen(opts.title || 'Ergebnis', ranking, coinsFor);
  if(serie){
    const s = el('div', 'mgc-serie'); s.append(el('b', null, `🏆 Serie nach ${serie.spiele} Spielen`));
    const hs = serie.leute[0].muenzen;
    serie.leute.slice(0, 5).forEach(l=>{ const z = el('div'); const n = el('span', null, l.name); const bar = el('i'); bar.style.setProperty('--c', l.color); bar.style.setProperty('--w', (l.muenzen/hs*100)+'%');
      z.append(n, bar, el('em', null, l.muenzen + (l.siege ? ` · ${'👑'.repeat(Math.min(3,l.siege))}${l.siege>3 ? '×'+l.siege : ''}` : ''))); s.append(z); });
    card.append(s);
  }
  const btns = el('div', 'mgc-btns'); card.append(btns);
  let resolveDone; const done = new Promise(res=>resolveDone = res);
  const close = ()=>{
    if(!podiumActive && !g.parent) return;
    podiumActive = false; cancelAnimationFrame(raf);
    chars.forEach(ch=>ch.c.hide?.());
    g.parent?.remove(g); disposables.forEach(d=>d.dispose?.()); conf.dispose(); r.remove();
  };
  [['exit', opts.exit ?? 'Zurück'], ['again', opts.again ?? 'Nochmal']].forEach(([id, label])=>{
    if(!label) return;
    const b = el('button', id==='again' ? 'main' : '', label); b.type = 'button';
    b.addEventListener('click', ()=>{ close(); resolveDone(id); }); btns.append(b);
  });
  setTimeout(()=>btns.querySelector('.main')?.focus({ preventScroll:true }), 100);

  return {
    done, close,
    update(dt){ external = true; anzeige(()=>update(dt)); },
  };
}

// ---------- Auszeichnungen ----------
/**
 * Wählt Auszeichnungen aus Statistiken. defs: [{ title, text, stat, min?, low? }]
 * stats: Map/Objekt id -> { name, color, ...werte }. Höchster Wert gewinnt (low:true = niedrigster). Gleichstand: keiner.
 */
export function pickAwards(defs, players){
  const out = [];
  for(const d of defs){
    let best = null, bv = d.low ? Infinity : -Infinity, tie = false;
    for(const p of players){
      const v = p[d.stat]; if(v==null || (d.min!=null && v<d.min)) continue;
      if(d.low ? v<bv : v>bv){ bv = v; best = p; tie = false; } else if(v===bv) tie = true;
    }
    if(best && !tie) out.push({ title:d.title, text:typeof d.text==='function' ? d.text(bv) : d.text, name:best.name, color:best.color, id:best.id });
  }
  return out;
}
