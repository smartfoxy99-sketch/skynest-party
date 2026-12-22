// Neuerungen vom 22.12.2026 – jede einzeln abschaltbar.
//
//   neu('K1')          → true, wenn die Neuerung eingeschaltet ist
//   NEUERUNGEN         → Liste mit Nummer, Spiel, Titel und Beschreibung (auch fürs Menü, siehe menu.js)
//
// Eine Neuerung ganz rausnehmen: hier `an:false` eintragen. Im Menü der Testseiten kann man sie zum Vergleichen
// auch live an- und ausschalten (wird im Browser gemerkt, gilt ab der nächsten Runde).
//
// Dazu gemeinsame Bausteine: Zeitlupe, Emotes, Serien-Wertung.
import * as THREE from 'three';
import { lage } from './netzlage.js';

export const NEUERUNGEN = [
  // ---- alle Spiele ----
  { id:'A1', spiel:'alle', titel:'Emotes', text:'Tasten 1–4 (Spieler 2: 7–0) zeigen 😂 👋 😱 😎 über der Figur. Bots reagieren auch.' },
  { id:'A2', spiel:'alle', titel:'Skin-Bilder', text:'Skin-Auswahl zeigt jetzt Bilder der Figuren.' },
  { id:'A3', spiel:'alle', titel:'Serien-Wertung', text:'Bei „Nochmal“ werden Münzen und Siege über alle Runden zusammengezählt.' },
  { id:'A4', spiel:'alle', titel:'Zeitlupe', text:'Der entscheidende Moment läuft kurz in Zeitlupe.' },
  { id:'A5', spiel:'alle', titel:'Leiserer Ton', text:'Alle Spiele gleich leise, dazu ein Lautstärke-Schalter im Menü.' },
  { id:'A6', spiel:'alle', titel:'Kleinere Einblendungen', text:'Große Texte sitzen weiter oben und verdecken die Figur nicht mehr.' },
  // ---- Heiße Kartoffel ----
  { id:'K1', spiel:'kartoffel', titel:'Geister-Rache', text:'Wer raus ist, schwebt als Geist weiter und legt per Linksklick rutschige Eispfützen.' },
  { id:'K2', spiel:'kartoffel', titel:'Freie Sicht', text:'Die eigene Kartoffel ist kleiner und schwebt höher.' },
  { id:'K3', spiel:'kartoffel', titel:'Sonderrunde Stromausfall', text:'Das Licht geht aus: Man sieht nur die Umrisse der Spieler, die Kartoffel und den Reaktorkern.' },
  { id:'K4', spiel:'kartoffel', titel:'Letzte Sekunde', text:'Übergabe in der letzten Sekunde: Zeitlupe, Einblendung und Auszeichnung.' },
  { id:'K5', spiel:'kartoffel', titel:'Panik-Rand', text:'Hast du die Kartoffel, pulsiert der Bildrand immer schneller rot.' },
  // ---- Reise nach Jerusalem ----
  { id:'J1', spiel:'jerusalem', titel:'Stör-DJ', text:'Wer raus ist, darf einmal pro Runde mit der Leertaste einen Fehlalarm auslösen.' },
  { id:'J2', spiel:'jerusalem', titel:'Goldener Platz', text:'Ab Runde 2 ist ein Platz golden: Wer darauf sitzt, flitzt beim nächsten Musikstopp schneller.' },
  { id:'J3', spiel:'jerusalem', titel:'Rempeln', text:'Linksklick stößt andere weg und lässt sie kurz stolpern (3 s Pause).' },
  { id:'J4', spiel:'jerusalem', titel:'Haarscharf', text:'Zeigt, wie knapp jemand den letzten Platz verpasst hat.' },
  // ---- Glasbrücke ----
  { id:'G1', spiel:'glasbruecke', titel:'Geister-Tipps', text:'Wer abgestürzt ist, fliegt frei als Geist herum, sieht die richtigen Felder grün und gibt per Linksklick Tipps. Oder lügt.' },
  { id:'G2', spiel:'glasbruecke', titel:'Müdes Glas', text:'Wer zu lange auf einer Platte steht, lässt sie kippen und stürzt ab.' },
  { id:'G3', spiel:'glasbruecke', titel:'Schreck-Sekunde', text:'Auf einer unbekannten Platte knistert es kurz, bevor sich zeigt, ob sie hält.' },
  { id:'G4', spiel:'glasbruecke', titel:'Glückssträhne', text:'Mehrmals hintereinander richtig geraten wird gefeiert und ausgezeichnet.' },
  { id:'G5', spiel:'glasbruecke', titel:'Bots springen einzeln', text:'Bots schauen erst zu, wenn jemand eine Platte testet, statt zu mehreren abzustürzen. So kommen öfter welche ins Ziel.' },
  // ---- Rotlicht-Lauf ----
  { id:'R1', spiel:'rotlicht', titel:'Spuk-Statist', text:'Wer erwischt wurde, übernimmt einen Statisten (anklicken zum Wechseln) und lenkt den Wächter mit Zappeln ab.' },
  { id:'R2', spiel:'rotlicht', titel:'Rauchbombe', text:'Jeder Läufer hat eine: Leertaste nimmt dem Wächter kurz die Sicht.' },
  { id:'R3', spiel:'rotlicht', titel:'Strecken-Leiste', text:'Am Rand siehst du, wer wie weit ist.' },
  { id:'R4', spiel:'rotlicht', titel:'Knapp vorbei', text:'Schüsse, die dich nur knapp verfehlen, werden angezeigt und gezählt.' },
  // ---- Bike Line ----
  { id:'B1', spiel:'bikeline', titel:'Drei Runden', text:'Gespielt werden drei Runden mit Punkten statt nur einer kurzen.' },
  { id:'B2', spiel:'bikeline', titel:'Kugeln zum Einsammeln', text:'⚡ voller Boost, 👻 kurz durch Spuren fahren, 💥 Spuren in der Nähe weg.' },
  { id:'B3', spiel:'bikeline', titel:'Abschneide-Punkte', text:'Wer jemanden in die eigene Spur lockt, bekommt eine Einblendung und einen Extrapunkt.' },
];
const KEY = 'skynest-neu-aus';
let aus = new Set();
try{ aus = new Set(JSON.parse(localStorage.getItem(KEY)||'[]')); }catch(e){}
const nachId = new Map(NEUERUNGEN.map(n=>[n.id, n]));
export const neu = id => nachId.has(id) && nachId.get(id).an!==false && (!!lage.runde || !aus.has(id));   // online gelten für alle dieselben Neuerungen
export function setNeu(id, an){ an ? aus.delete(id) : aus.add(id); try{ localStorage.setItem(KEY, JSON.stringify([...aus])); }catch(e){} }

// ---------- Lautstärke (A5) ----------
/** Faktor für ein Spiel: k = wie leise dieses Spiel gemischt sein muss, alt = Faktor vorher */
export const leise = (k, alt=1) => neu('A5') ? k : alt;
/** Lautstärke für die gemeinsamen Töne (Countdown, Fanfare …), folgt der Einstellung im Menü */
export function gemeinsameLautstaerke(){
  if(!neu('A5')) return 1;
  let v = 60; try{ v = JSON.parse(localStorage.getItem('skynest-settings')||'{}').volume ?? 60; }catch(e){}
  return v/100*0.6;
}

// ---------- Zeitlupe (A4) ----------
const zeit = { rest:0, tempo:1, k:1 };
/** dauer in echten Sekunden, tempo 0…1 */
export function zeitlupe(dauer=0.9, tempo=0.3){ if(!neu('A4')) return; zeit.rest = dauer; zeit.tempo = tempo; }
export const spielZeitFaktor = ()=>zeit.k;
export function zeitlupeAus(){ zeit.rest = 0; zeit.k = 1; }
/** Am Anfang von update(): dt = spielZeit(dt) */
export function spielZeit(dt){
  zeit.rest = Math.max(0, zeit.rest - dt);
  zeit.k += ((zeit.rest>0 ? zeit.tempo : 1) - zeit.k)*Math.min(1, dt*(zeit.rest>0 ? 18 : 6));
  if(zeit.rest<=0 && zeit.k>0.98) zeit.k = 1;
  return dt*zeit.k;
}

// ---------- Oberfläche ----------
const CSS = `
.nx{position:fixed;inset:0;z-index:22;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff}
.nx-emo{position:absolute;right:14px;top:50%;transform:translateY(-50%);display:grid;gap:6px;pointer-events:auto}
.nx-emo button{position:relative;width:42px;height:42px;padding:0;border-radius:13px;border:1px solid rgba(170,200,255,.28);background:rgba(12,17,42,.62);font-size:21px;line-height:1;cursor:pointer;opacity:.75;transition:transform .12s,opacity .12s}
.nx-emo button:hover{opacity:1;transform:scale(1.1)} .nx-emo button:active{transform:scale(.92)}
.nx-emo button small{position:absolute;left:3px;top:2px;font:700 9px Rubik,sans-serif;color:#aab6dd}
.nx-emo button.wait{opacity:.35}
.nx-bub{position:absolute;transform:translate(-50%,-100%);min-width:50px;height:50px;display:grid;place-items:center;border-radius:18px;background:#fff;font-size:29px;line-height:1;box-shadow:0 6px 20px rgba(5,8,30,.45),0 0 0 3px var(--c);animation:nxBub .3s cubic-bezier(.2,1.7,.4,1)}
.nx-bub::after{content:"";position:absolute;left:50%;bottom:-8px;width:14px;height:14px;margin-left:-7px;background:#fff;transform:rotate(45deg);border-radius:0 0 4px 0;box-shadow:3px 3px 0 0 var(--c)}
.nx-bub.raus{transform:translate(-50%,0)} .nx-bub.raus::after{display:none}
@keyframes nxBub{from{scale:.2;opacity:0}}
.nx-geist{position:absolute;left:50%;bottom:20px;transform:translateX(-50%);max-width:min(92vw,560px);text-align:center;padding:9px 18px;border-radius:16px;background:rgba(12,17,42,.82);border:1px solid rgba(160,220,255,.4);font-weight:600;font-size:14px;line-height:1.35}
.nx-geist b{color:#9fe8ff} .nx-geist i{display:block;height:4px;margin-top:6px;border-radius:3px;background:rgba(255,255,255,.15);overflow:hidden}
.nx-geist i::before{content:"";display:block;height:100%;width:100%;background:#9fe8ff;transform-origin:left;transform:scaleX(var(--p,1))}
.nx-geist button{pointer-events:auto;margin:6px 4px 0;min-height:40px;padding:0 14px;border-radius:12px;border:1px solid rgba(160,220,255,.5);background:rgba(120,200,255,.18);color:#fff;font:700 14px Rubik,sans-serif;cursor:pointer}
.nx-geist.hidden{display:none}
.nx-tipp{position:absolute;transform:translate(-50%,-100%);white-space:nowrap;padding:5px 11px;border-radius:11px;background:rgba(12,17,42,.86);border:2px solid var(--c);font-weight:700;font-size:13px}
.nx-tipp::after{content:"";position:absolute;left:50%;bottom:-8px;border:4px solid transparent;border-top-color:var(--c);margin-left:-4px}
.nx-strecke{position:absolute;left:26px;top:24%;height:46%;width:6px;border-radius:4px;background:linear-gradient(180deg,#ffd23f,rgba(170,200,255,.35) 16%,rgba(170,200,255,.22))}
.nx-strecke span{position:absolute;left:50%;top:-26px;transform:translateX(-50%);font-size:18px}
.nx-strecke i{position:absolute;left:50%;width:13px;height:13px;border-radius:50%;background:var(--c);border:2px solid rgba(8,12,34,.8);transform:translate(-50%,50%);transition:bottom .2s}
.nx-strecke i.ich{width:19px;height:19px;border-color:#fff;z-index:2} .nx-strecke i.rot{box-shadow:0 0 0 4px rgba(255,50,64,.8)} .nx-strecke i.raus{opacity:.35;filter:grayscale(1)}
@media (max-width:760px){ .nx-strecke{left:14px;height:34%} }
body.nx-ohne-hilfe:has(.nx-geist:not(.hidden)) :is(.mg-help,.rl-help){opacity:0}
.nx-tab{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(88vw,340px);padding:16px 18px;border-radius:20px;background:rgba(12,17,42,.9);border:1px solid rgba(170,200,255,.28);display:grid;gap:5px}
.nx-tab>b{font-family:Unbounded,sans-serif;font-size:16px;margin-bottom:6px;color:#9fe8ff}
.nx-tab>div{display:grid;grid-template-columns:12px 1fr auto 34px;gap:10px;align-items:center;padding:6px 10px;border-radius:11px;background:rgba(255,255,255,.06);font-weight:600;font-size:14px;animation:nxTab .35s both}
.nx-tab i{width:11px;height:11px;border-radius:50%;background:var(--c)} .nx-tab small{color:#7cff9b;font-size:12px} .nx-tab em{font-style:normal;font-weight:800;color:#ffd23f;text-align:right;font-size:16px}
@keyframes nxTab{from{opacity:0;translate:0 10px}}
.nx-rand{position:absolute;inset:0;opacity:0;box-shadow:inset 0 0 130px 26px #ff2a1a}
body.nx-klein .mg-banner,body.nx-klein .rl-banner{top:max(27%,132px)!important;font-size:clamp(20px,3.6vw,42px)!important;text-shadow:0 2px 14px rgba(8,10,34,.75),0 0 3px rgba(8,10,34,.6)!important}
body.nx-klein .mg-banner small,body.nx-klein .rl-banner small{font-size:clamp(13px,1.5vw,18px)!important}
@media (max-width:760px){ .nx-emo{top:38%;right:8px} .nx-emo button{width:38px;height:38px} .nx-geist{bottom:170px;font-size:13px} }
@media (pointer:coarse){ .nx-emo button small{display:none} }
`;
export function nxRoot(){
  if(!document.getElementById('nx-css')){ const st = document.createElement('style'); st.id = 'nx-css'; st.textContent = CSS; document.head.append(st); }
  document.body.classList.toggle('nx-klein', neu('A6'));
  const r = document.createElement('div'); r.className = 'nx'; document.body.append(r); return r;
}
/** Liste sortiert nach f(x), kleinster Wert zuerst. f läuft genau einmal je Eintrag, darf also Zufall enthalten.
 *  (Zufall direkt in sort((a,b)=>…) ist online verboten: Browser rufen den Vergleich unterschiedlich oft auf.) */
export const nachWert = (liste, f)=>liste.map(x=>[f(x), x]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
export const gemischt = liste=>nachWert(liste, ()=>Math.random());
export const istTouch = ()=>lage.touch ?? matchMedia('(pointer:coarse)').matches;

/** Hinweis-Leiste für ausgeschiedene Spieler. set(html-freier Text, p 0…1) */
export function geisterLeiste(root){
  const e = document.createElement('div'); e.className = 'nx-geist hidden';
  const b = document.createElement('b'), s = document.createElement('span'), bar = document.createElement('i'), box = document.createElement('div');
  e.append(b, s, bar, box); root.append(e);
  return {
    zeige(titel, text, p){ e.classList.remove('hidden'); document.body.classList.add('nx-ohne-hilfe'); if(b.textContent!==titel+' ') b.textContent = titel+' '; if(s.textContent!==text) s.textContent = text; bar.style.display = p==null ? 'none' : ''; if(p!=null) bar.style.setProperty('--p', Math.max(0, Math.min(1, p)).toFixed(3)); },
    weg(){ if(!e.classList.contains('hidden')){ e.classList.add('hidden'); document.body.classList.remove('nx-ohne-hilfe'); } },
    /** Knöpfe (auch fürs Handy): [[Text, Funktion]] */
    knoepfe(list){ box.replaceChildren(...list.map(([t, f])=>{ const k = document.createElement('button'); k.type = 'button'; k.textContent = t; k.tabIndex = -1; k.addEventListener('pointerdown', ev=>{ ev.preventDefault(); ev.stopPropagation(); f(); }); return k; })); },
  };
}

// ---------- Geister-Steuerung (gilt für alle Minispiele, Jans Vorgabe) ----------
// Wer raus ist und fliegt: Leertaste = hoch, Shift = runter, Linksklick (oder F) = Aktion.
// Spieler 2 am selben Gerät: Enter = hoch, Shift rechts = runter, Minus-Taste (oder 0 im Ziffernblock) = Aktion.
/** keys: Set mit e.code · set: 0 oder 1 · zwei: spielen zwei Menschen an diesem Gerät? → { hoch:-1…1, aktion }. Den Linksklick meldet das Spiel selbst. */
export function geistTasten(keys, set=0, zwei=false){
  const an = (...l)=>l.some(k=>keys.has(k));
  if(set===1) return { hoch:(an('Enter','NumpadEnter') ? 1 : 0)-(an('ShiftRight') ? 1 : 0), aktion:an('Slash','Numpad0') };
  return { hoch:(an('Space') || !zwei && an('Enter','NumpadEnter') ? 1 : 0)-(an('ShiftLeft') || !zwei && an('ShiftRight') ? 1 : 0), aktion:an('KeyF') };
}
export const geistFlugText = (set=0)=>set===1 ? 'Enter hoch, Shift rechts runter' : 'Leertaste hoch, Shift runter';
export const geistAktionText = (set=0)=>set===1 ? 'Minus-Taste' : 'Linksklick';

// ---------- Emotes (A1) ----------
export const EMOTES = ['😂','👋','😱','😎'];
const _v = new THREE.Vector3();
/**
 * opts: { spieler:()=>[p], pos:p=>({x,y,z}) Kopfhöhe, sichtbar?:p=>bool, kamera:()=>Camera, root }
 * p braucht m.color, m.human, c (Figur), chip (Namensschild oben). Wer nicht zu sehen ist, dessen Emote hängt unter seinem Namen oben.
 */
export function createEmotes(opts){
  const an = neu('A1'), bubs = new Map(), warte = new Map();
  let leiste = null, uhr = 3 + Math.random()*4;
  function zeige(p, i){
    if(!an || !p || (warte.get(p)||0)>0) return false;
    warte.set(p, 1.1);
    bubs.get(p)?.el.remove();
    const el = document.createElement('div'); el.className = 'nx-bub'; el.textContent = EMOTES[i]; el.style.setProperty('--c', p.m.color);
    opts.root.append(el); bubs.set(p, { el, t:0 });
    if(!opts.still?.(p)){ if(i===1) p.c.wave?.(); else if(i===3) p.c.cheer?.(); }
    return true;
  }
  const finde = set => opts.spieler().find(p=>p.m.human===set);
  const eigenes = (set, i)=>lage.runde ? lage.runde.befehl('!emote', [i]) : zeige(finde(set), i);
  const onKey = e=>{
    if(e.repeat || e.target.closest?.('input,select,textarea')) return;
    const m = /^(?:Digit|Numpad)([0-9])$/.exec(e.code); if(!m || e.code.startsWith('Numpad')) return;
    const n = +m[1];
    if(n>=1 && n<=4) eigenes(0, n-1);
    else if((n>=7 || n===0) && !lage.runde) eigenes(1, n===0 ? 3 : n-7);
  };
  if(an){
    addEventListener('keydown', onKey);
    if(finde(0) || lage.runde){
      leiste = document.createElement('div'); leiste.className = 'nx-emo';
      EMOTES.forEach((x,i)=>{ const b = document.createElement('button'); b.type = 'button'; b.tabIndex = -1; b.textContent = x; b.setAttribute('aria-label', 'Emote '+x); const s = document.createElement('small'); s.textContent = i+1; b.append(s);
        b.addEventListener('pointerdown', e=>{ e.preventDefault(); e.stopPropagation(); eigenes(0, i); }); leiste.append(b); });
      opts.root.append(leiste);
    }
  }
  return {
    zeige,
    /** Bot reagiert mit einer Wahrscheinlichkeit */
    bot(p, i, chance=0.6, spaeter=0.25){ if(an && p && p.m.human==null && Math.random()<chance) setTimeout(()=>{ if(opts.root.isConnected) zeige(p, i); }, spaeter*1000 + Math.random()*400); },
    /** ein paar zufällige andere Bots reagieren */
    menge(i, ausser, chance=0.25){ for(const p of opts.spieler()) if(p!==ausser) this.bot(p, i, chance); },
    update(dt){
      if(!an) return;
      for(const [p,t] of warte) warte.set(p, t-dt);
      leiste?.childNodes.forEach(b=>b.classList.toggle('wait', (warte.get(finde(0))||0)>0));
      // Antwort-Winken: winkt ein Mensch, winkt manchmal ein Bot zurück
      uhr -= dt; if(uhr<=0){ uhr = 7 + Math.random()*8; const b = opts.spieler().filter(p=>p.m.human==null); if(b.length) zeige(b[(Math.random()*b.length)|0], Math.random()<0.5 ? 3 : 0); }
      const cam = opts.kamera();
      for(const [p,b] of bubs){
        b.t += dt; if(b.t>1.9){ b.el.remove(); bubs.delete(p); continue; }
        b.el.style.opacity = b.t>1.6 ? (1.9-b.t)/0.3 : 1;
        const o = (!opts.sichtbar || opts.sichtbar(p)) ? opts.pos(p) : null;
        let ok = false;
        if(o && cam){ _v.set(o.x, o.y, o.z).project(cam); ok = _v.z<1 && Math.abs(_v.x)<1 && Math.abs(_v.y)<1;
          if(ok){ b.el.classList.remove('raus'); b.el.style.left = (_v.x+1)/2*innerWidth+'px'; b.el.style.top = Math.max(60, (1-_v.y)/2*innerHeight - 24)+'px'; } }
        if(!ok){ const r = p.chip?.getBoundingClientRect(); if(r && r.width){ b.el.classList.add('raus'); b.el.style.left = r.left+r.width/2+'px'; b.el.style.top = r.top-5+'px'; } else b.el.style.opacity = 0; }
      }
    },
    dispose(){ removeEventListener('keydown', onKey); bubs.forEach(b=>b.el.remove()); bubs.clear(); leiste?.remove(); },
  };
}

// ---------- Serien-Wertung (A3) ----------
let serie = null;
/** Ergebnis eintragen. Gibt die Tabelle zurück (ab dem zweiten Spiel mit denselben Leuten), sonst null. */
export function serieEintragen(titel, ranking, coinsFor){
  if(!neu('A3')) return null;
  const key = titel + '|' + ranking.map(r=>r.id).sort().join('|');
  if(!serie || serie.key!==key) serie = { key, spiele:0, leute:new Map() };
  serie.spiele++;
  for(const r of ranking){ const l = serie.leute.get(r.id) || { name:r.kurz || r.name, muenzen:0, siege:0 }; l.color = r.color; l.muenzen += coinsFor(r.place); if(r.place===1) l.siege++; serie.leute.set(r.id, l); }
  if(serie.spiele<2) return null;
  return { spiele:serie.spiele, leute:[...serie.leute.values()].sort((a,b)=>b.muenzen-a.muenzen || b.siege-a.siege) };
}

// ---------- Geister-Aussehen ----------
/** Macht eine Figur halb durchsichtig und bläulich. Rückgabe: Materialien (beim Aufräumen .dispose() aufrufen). */
export function geisterLook(obj, farbe='#9fe8ff', deckung=0.42){
  const mats = [], karte = new Map(), c = new THREE.Color(farbe);
  obj.traverse(o=>{
    if(!o.isMesh || !o.material || Array.isArray(o.material)) return;
    o.castShadow = false;
    let m = karte.get(o.material);
    if(!m){ m = o.material.clone(); m.transparent = true; m.opacity = (o.material.opacity ?? 1)*deckung; m.depthWrite = false; m.color?.lerp(c, 0.45); if(m.emissive){ m.emissive.set(farbe); m.emissiveIntensity = 0.35; m.emissiveMap = null; } karte.set(o.material, m); mats.push(m); }
    o.material = m;
  });
  return mats;
}
