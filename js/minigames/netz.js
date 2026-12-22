// Minispiele online: Alle Geräte rechnen dasselbe Spiel im Gleichschritt.
//
// Der Host gibt den Takt vor (60 pro Sekunde) und verschickt zu jedem Takt nur die Eingaben aller Spieler.
// Jedes Gerät führt damit genau dieselben Takte aus. Damit überall dasselbe herauskommt, laufen in der Simulation
//   · Math.random mit gemeinsamem Startwert,  · sin/exp/… in eigener Fassung (mathe.js),
//   · setTimeout nach Takten statt nach der Uhr.
// Anzeige (Figuren, Kamera, Effekte, Ton) läuft getrennt davon einmal pro Bild und darf auf jedem Gerät anders sein.
//
// Die Spiele selbst wissen davon fast nichts. Was wozu gehört, steht je Spiel in netz-spiele.js.
// Wichtig beim Ändern der Spiele: In der Simulation nie hier(), Kamera, Fenstergröße, localStorage oder die echte Uhr
// benutzen, und Zufall für reine Effekte in anzeige(()=>…) packen. Prüfen mit tests/gleichschritt.html.
import { PerspectiveCamera } from 'three';
import { lage } from './netzlage.js';
import * as mathe from './mathe.js';
import { spielZeitFaktor } from './neu.js';
import { NETZ_SPIELE, EFFEKTE } from './netz-spiele.js';

/** Erhöhen, sobald sich Spiele oder dieser Ablauf ändern: Nur gleiche Fassungen können zusammen spielen. */
export const NETZ_FASSUNG = 1;
export const DT = 1/60;
const ZIEL_PUFFER = 3;              // so viele Takte Vorrat hält ein Mitspieler gegen Schwankungen der Verbindung
const WARTE_BEREIT = 30*60;         // nach dem ersten „Bereit“ geht es spätestens nach 30 s los
const STILLE = 12000, STILLE_LADEN = 45000;   // ms ohne Nachricht: Ein Mitspieler gilt als weg (beim Laden darf es länger dauern)
const TASTE = /^[A-Za-z0-9]{1,20}$/;

const MATHE = Object.keys(mathe).filter(k=>k!=='zufall' && typeof Math[k]==='function');
const NATIV = { random:Math.random, now:performance.now.bind(performance), setTimeout:window.setTimeout.bind(window), clearTimeout:window.clearTimeout.bind(window) };
for(const k of MATHE) NATIV[k] = Math[k];
const nurZahlen = (o, ohne)=>{ const r = {}; for(const k in o||{}){ const v = o[k]; if(k===ohne) continue; if(typeof v==='boolean') r[k] = v; else if(typeof v==='number' && Number.isFinite(v)) r[k] = Math.round(v*1000)/1000; } return r; };
const nurAnAus = o=>{ const r = {}; for(const k in o||{}) if(typeof o[k]==='boolean') r[k] = o[k]; return r; };
const winkel = a=>{ const v = NATIV.atan2(NATIV.sin(a), NATIV.cos(a)); return Math.round(v*2000)/2000; };

export class NetzRunde {
  /**
   * id: Kennung der Runde · spiel: id aus MINISPIELE · seed · host: bin ich der Host? · ich: eigene Spieler-id
   * spieler: [{ id, name, color, skin, bot }] in gleicher Reihenfolge auf allen Geräten
   * sende(msg): an den Host bzw. (als Host) an alle · onAbweichung?(): Geräte sind auseinandergelaufen
   * onErsetzt?(): ein Bot spielt jetzt für mich · onStille?(ms): so lange kam nichts vom Host (0: läuft wieder)
   */
  constructor({ id, spiel, seed, host, ich, spieler, sende, onAbweichung, onErsetzt, onStille }){
    Object.assign(this, { id, host, sende, onAbweichung, onErsetzt, onStille, seed }); this.gehoert = NATIV.now();
    this.def = NETZ_SPIELE[spiel]; this.spiel = null; this.nr = 0; this.uhren = []; this.uhrNr = 0; this.laeuft = false;
    this.zufall = mathe.zufall(seed); this.puffer = new Map(); this.bis = 0; this.acc = 0; this.offen = new Map(); this.alt = new Map();
    this.tief = 0; this.bereit = new Set(); this.bereitSeit = 0; this.intro = null; this.hashes = new Map(); this.paket = [];
    this.spieler = spieler.map((s,nr)=>{
      const m = { id:s.id, name:s.name, color:s.color, skin:s.skin, bot:!!s.bot, hier:s.id===ich, nr, ein:leereEingabe(), post:[] };
      // In der Simulation sind alle Menschen gleich (5), bei der Eingabe ist es jeweils nur dieser eine (0), sonst nur der eigene (0)
      Object.defineProperty(m, 'human', { enumerable:true, get:()=>m.bot ? null : lage.modus==='takt' ? 5 : lage.modus ? (lage.modus===m ? 0 : null) : m.hier ? 0 : null });
      return m;
    });
    this.ich = this.spieler.find(m=>m.hier);
    lage.runde = this;
    this._hintergrund();
  }

  // ---------- Simulation und Anzeige trennen ----------
  _sim(modus, fn){
    const alt = lage.modus; lage.modus = modus; if(this.tief++===0) this._tausche(true);
    try{ return fn(); } finally{ if(--this.tief===0) this._tausche(false); lage.modus = alt; }
  }
  _tausche(an){
    for(const k of MATHE) Math[k] = an ? mathe[k] : NATIV[k];
    Math.random = an ? this.zufall : NATIV.random;
    performance.now = an ? this._jetzt : NATIV.now;
    window.setTimeout = an ? this._warte : NATIV.setTimeout; window.clearTimeout = an ? this._warteNicht : NATIV.clearTimeout;
  }
  /** Anzeige-Code mitten in der Simulation, mit echtem Zufall und echter Uhr */
  frei(fn){
    if(!this.tief) return fn();
    const t = this.tief; this.tief = 0; this._tausche(false);
    try{ return fn(); } finally{ this.tief = t; this._tausche(true); }
  }
  /** Spielzeit in ms (für Spiele, die mit der Uhr messen) */
  zeit(){ return this.nr*1000/60 + (this.tief ? 0 : Math.min(1, this.acc/DT)*1000/60); }
  _jetzt = ()=>this.nr*1000/60;
  _warte = (fn, ms=0)=>{ const id = -(++this.uhrNr); this.uhren.push({ id, nr:this.nr + Math.max(1, Math.round(ms*0.06)), fn }); return id; };
  _warteNicht = id=>{ if(id<0) this.uhren = this.uhren.filter(u=>u.id!==id); else NATIV.clearTimeout(id); };

  /** Spiel bauen (Startwert gesetzt, damit zufällige Kulissen gleich sind) */
  baue(Klasse, opts){
    const g = this.spiel = this._sim('takt', ()=>new Klasse(opts)), D = this.def, proto = Object.getPrototypeOf(g);
    const ur = n=>{ const f = proto[n]; if(!f) throw new Error('netz-spiele.js: Methode fehlt: '+n); return f; };
    // Effekte und Ton: eigener Zufall
    for(const n of Object.getOwnPropertyNames(proto)) if(EFFEKTE.test(n) || D.frei?.includes(n)){ const f = ur(n); g[n] = (...a)=>this.frei(()=>f.apply(g, a)); }
    for(const n of ['sfx','musik','music','audio','ton','snd']) if(g[n]) this._freiObjekt(g[n]);
    for(const n of ['arena','w']) if(g[n]?.update){ const o = g[n], f = o.update; o.update = (...a)=>this.frei(()=>f.apply(o, a)); }
    // Anzeige: in der Simulation nur vormerken, danach einmal pro Bild
    for(const n of D.bild){ const f = ur(n); g[n] = (...a)=>{ if(lage.modus) this.offen.set(n, { f, a, dt:DT*spielZeitFaktor() }); else return f.apply(g, a); }; }
    // Eingaben: für jeden Spieler mit seinen eigenen Tasten
    for(const n of D.eingabe){ const f = ur(n); g[n] = (p, ...a)=>lage.modus==='takt' && p?.m ? this.mit(p.m, ()=>f.call(g, p, ...a)) : f.call(g, p, ...a); }
    // Aktionen aus Tastendruck und Klick: nicht selbst ausführen, sondern an alle schicken
    for(const n in D.befehle){ if(n[0]==='!') continue; const f = ur(n); g[n] = (...a)=>lage.modus || !g.active ? f.apply(g, a) : this.befehl(n, a); }
    // Eigene Figur, in der Simulation nur für Anzeige benutzt (Kamera, Wackeln, Lautstärke)
    for(const n of ['_me','_ich']) if(proto[n]){ const f = proto[n]; g[n] = ()=>lage.modus==='takt' ? g.players.find(p=>p.m.hier) : f.call(g); }
    if(typeof g._sek==='function') g._sek = (jetzt=this.zeit())=>(jetzt - g._start)/1000;
    if(g._onKey){ const f = g._onKey; g._onKey = e=>{ if(e.type==='keydown' && !e.repeat && !e.target?.closest?.('input,select,textarea')) this._getippt.add(e.code); return f(e); }; }
    return g;
  }
  _getippt = new Set();
  _freiObjekt(o){
    for(let p=Object.getPrototypeOf(o); p && p!==Object.prototype; p=Object.getPrototypeOf(p)) for(const n of Object.getOwnPropertyNames(p)){
      const d = Object.getOwnPropertyDescriptor(p, n); if(n==='constructor' || typeof d.value!=='function' || Object.hasOwn(o, n)) continue;
      o[n] = (...a)=>this.frei(()=>d.value.apply(o, a));
    }
  }
  async lade(){ await this.def.laden?.(this.spiel); }
  /** Runde starten. Ab jetzt laufen die Takte. */
  starte(opts){
    const g = this.spiel; this.zufall = mathe.zufall(this.seed ^ 0x5bd1e995);
    this._sim('takt', ()=>{
      (this.def.start || ((g, o)=>g.start(o)))(g, { ...opts, players:this.spieler });
      const e = g.emotes; if(e){ for(const n of ['bot','menge','zeige']){ const f = e[n]; e[n] = (...a)=>this.frei(()=>f.apply(e, a)); }
        const f = e.update; e.update = (...a)=>{ if(lage.modus) this.offen.set('emotes', { f, a, dt:DT*spielZeitFaktor(), an:e }); else f.apply(e, a); }; }
      this.def.nachStart?.(g);
      g.scene.updateMatrixWorld(true);
    });
    this.laeuft = true; this.vorher = NATIV.now();
  }

  // ---------- Eingaben ----------
  /** Eingabe dieses Spielers einsetzen und fn ausführen */
  mit(m, fn){
    const g = this.spiel, e = m.ein, alt = {}, t = lage.touch, felder = { keys:e.keys, touch:e.touch, camYaw:e.yaw, camPitch:e.pitch };
    if(g.mouse) felder.mouse = e.mouse; if(typeof g.maus==='boolean') felder.maus = !!e.mouse.an; else if(g.maus) felder.maus = e.mouse; if(this.def.kamera) felder._cam = e.cam;
    for(const k in felder){ alt[k] = g[k]; g[k] = felder[k]; }
    lage.touch = e.tippt;
    try{ return this._sim(m, fn); } finally{ lage.touch = t; for(const k in felder) g[k] = alt[k]; }
  }
  /** Tastendruck/Klick, der direkt etwas auslöst */
  befehl(name, args=[]){ if(this.laeuft && this.ich) this._schicke(['c', name, args.filter(a=>typeof a==='number' || typeof a==='boolean')]); }
  meldeBereit(){ if(this.ich) this._schicke(['b']); }
  _schicke(ev){ if(this.host) this._post(this.ich, ev); else this.sende({ t:'mg-ein', r:this.id, e:ev }); }
  _abtasten(){
    const g = this.spiel; if(!this.laeuft || !this.ich || !g?.active) return;
    for(const [liste, name] of this.def.listen || []) if(g[liste].length){ for(const x of g[liste]) this.befehl(name, this.def.eintrag ? this.def.eintrag(x) : []); g[liste].length = 0; }
    const mb = typeof g.maus==='boolean' ? { an:g.maus } : nurAnAus(g.mouse || g.maus), yaw = Number.isFinite(g.camYaw) ? winkel(g.camYaw) : 0;
    const e = { k:[...new Set([...(g.keys || []), ...this._getippt])].filter(k=>TASTE.test(k)).slice(0, 10), y:yaw, h:nurZahlen(g.touch), m:mb, g:matchMedia('(pointer:coarse)').matches, i:!!g._ego };
    this._getippt.clear();
    if(this.def.kamera && g._cam){ const c = g._cam; e.c = [...c.position.toArray(), ...c.quaternion.toArray(), c.fov].map(v=>Math.round(v*1e4)/1e4); }
    for(const k of this.def.einmal || []){ if(g.mouse?.[k]) g.mouse[k] = false; if(g.maus?.[k]) g.maus[k] = false; if(g.touch?.[k]) g.touch[k] = false; }
    // Tasten sofort, reines Umschauen höchstens 30-mal pro Sekunde
    const fest = JSON.stringify([e.k, e.h, e.m, e.g, e.i]), rest = e.y + '|' + (e.c || ''), t = NATIV.now();
    if(fest===this._fest && (rest===this._rest || t-this._zuletzt<30)) return;
    this._fest = fest; this._rest = rest; this._zuletzt = t; this._schicke(['e', e]);
  }

  // ---------- Host ----------
  /** Nachricht eines Mitspielers (nur Host). Alles Unbekannte wird verworfen. */
  empfange(vonId, msg){
    const m = this.spieler.find(s=>s.id===vonId && !s.bot); if(!m || !msg || msg.r!==this.id) return;
    m.gehoert = NATIV.now();
    if(msg.t==='mg-ein'){ const ev = this._pruefe(msg.e); if(ev && m.post.length<200) this._post(m, ev); }
    else if(msg.t==='mg-hash'){ const h = this.hashes.get(msg.n); if(h!=null && h!==msg.h && !this.abweichung){ this.abweichung = true; console.warn('Minispiel nicht mehr im Gleichschritt:', m.name, 'Takt', msg.n); this.onAbweichung?.(m); } }
  }
  _pruefe(ev){
    if(!Array.isArray(ev)) return null;
    if(ev[0]==='b') return ['b'];
    if(ev[0]==='c' && typeof ev[1]==='string' && Object.hasOwn(this._befehle, ev[1]) && Array.isArray(ev[2])) return ['c', ev[1], ev[2].slice(0, 8).filter(a=>typeof a==='boolean' || Number.isFinite(a))];
    if(ev[0]!=='e' || !ev[1] || typeof ev[1]!=='object') return null;
    const { k, y, h, m, g, i, c } = ev[1], e = { k:(Array.isArray(k) ? k : []).filter(x=>typeof x==='string' && TASTE.test(x)).slice(0, 10), y:Number.isFinite(y) ? winkel(y) : 0, h:nurZahlen(h), m:nurAnAus(m), g:!!g, i:!!i };
    for(const n of ['x','z']) if(n in e.h) e.h[n] = Math.max(-1, Math.min(1, e.h[n]));
    if(Array.isArray(c) && c.length===8 && c.every(Number.isFinite)) e.c = c;
    return ['e', e];
  }
  get _befehle(){ return { ...this.def.befehle, '!emote':1 }; }
  _post(m, ev){ m.post.push(ev); }
  /** Mitspieler ist weg: ein Bot übernimmt seine Figur */
  verlaesst(id){ const m = this.spieler.find(s=>s.id===id && !s.bot); if(m && this.host) m.post.push(['x']); }
  _hostTakt(){
    const evs = [];
    for(const m of this.spieler){
      // höchstens ein Tastenwechsel pro Takt, damit kurzes Antippen nicht verschluckt wird
      let e = 0; const stau = m.post.length>12;
      while(m.post.length && !(m.post[0][0]==='e' && e && !stau)){ const ev = m.post.shift(); if(ev[0]==='e') e++; evs.push([m.nr, ...ev]); }
    }
    this.paket.push(evs.length ? evs : 0);
    this._takt(evs);
    if(this.nr%60===0) this._werFehlt();
    if(this.nr%60===0){ this.hashes.set(this.nr, this.pruefsumme()); this.hashes.delete(this.nr-3600); }
    if(this.paket.length>=2) this._raus();
  }
  /** Bricht eine Verbindung ohne Abschied ab, merkt das der Browser erst sehr spät. Jeder Mitspieler meldet sich aber jede Sekunde. */
  _werFehlt(){
    if(!this.wache) return; const t = NATIV.now();
    for(const m of this.spieler) if(!m.bot && !m.hier && (m.gehoert ? t-m.gehoert>STILLE : t-this.gehoert>STILLE_LADEN)) this.verlaesst(m.id);
  }
  _raus(){ if(this.paket.length) this.sende({ t:'mg-takt', r:this.id, n:this.nr-this.paket.length+1, e:this.paket }); this.paket = []; }

  // ---------- Mitspieler ----------
  /** Takte vom Host */
  empfangeTakte(msg){
    if(msg.r!==this.id || !Array.isArray(msg.e) || !Number.isInteger(msg.n)) return;
    this.gehoert = NATIV.now(); if(this.still){ this.still = false; this.onStille?.(0); }
    msg.e.forEach((evs, i)=>{ if(msg.n+i>this.nr) this.puffer.set(msg.n+i, Array.isArray(evs) ? evs : []); this.bis = Math.max(this.bis, msg.n+i); });
  }

  // ---------- Takt ----------
  _takt(evs){
    const g = this.spiel;
    try{ this._sim('takt', ()=>{
      this.nr++;
      if(!g.active) return;
      this._merke();
      for(const ev of evs) this._ereignis(ev);
      if(this.intro && this.bereitSeit && this.nr-this.bereitSeit>WARTE_BEREIT) this._los();
      const dran = this.uhren.filter(u=>u.nr<=this.nr).sort((a,b)=>a.nr-b.nr || b.id-a.id);
      if(dran.length){ this.uhren = this.uhren.filter(u=>u.nr>this.nr); for(const u of dran) u.fn(); }
      this.offen.clear();
      if(g.active) g.update(DT, this.kamera);
      for(const m of this.spieler) for(const k of this.def.einmal || []){ if(m.ein.mouse[k]) m.ein.mouse[k] = false; if(m.ein.touch[k]) m.ein.touch[k] = false; }
    }); }catch(e){ if(!this._fehler){ this._fehler = true; console.error('Minispiel-Takt', this.nr, e); } }
    this.nachTakt?.(evs);
    if(!this.host && this.nr%60===0) this.sende({ t:'mg-hash', r:this.id, n:this.nr, h:this.pruefsumme() });
  }
  _ereignis([nr, art, a, b]){
    const m = this.spieler[nr], g = this.spiel, p = m && g.players.find(q=>q.m===m); if(!m) return;
    if(art==='e'){
      const e = m.ein; e.keys = new Set(a.k); e.touch = { ...a.h }; e.mouse = { ...a.m }; e.yaw = a.y; e.tippt = a.g; e.ego = a.i;
      if(a.c){ const c = e.cam; c.position.fromArray(a.c); c.quaternion.fromArray(a.c, 3); c.fov = a.c[7]; c.aspect = 1; c.updateProjectionMatrix(); c.updateMatrixWorld(true); }
    } else if(art==='c'){
      if(!p || m.bot) return;
      if(a==='!emote'){ g.emotes?.zeige(p, b[0]|0); return; }
      const f = this.def.befehle[a]; if(f) this.mit(m, ()=>f(g, p, ...b));
    } else if(art==='b'){
      this.bereit.add(m); this.bereitSeit ||= this.nr; this._bereitPruefen();
    } else if(art==='x'){
      if(m.hier) this.onErsetzt?.();
      m.bot = true; m.hier = false; m.ein = leereEingabe(); if(p){ p.bot = true; this.def.zumBot?.(g, p); }
      this._bereitPruefen();
    }
  }
  _bereitPruefen(){ this.intro?.stand(); if(this.intro && this.bereitSeit && this.spieler.every(m=>m.bot || this.bereit.has(m))) this._los(); }
  _los(){ const i = this.intro; this.intro = null; i?.los(); }
  /** showIntro() meldet sich hier an: stand() zeigt, wer bereit ist, los() startet den Countdown */
  setzeIntro(i){ this.intro = i; if(!this.spieler.some(m=>!m.bot)) this.bereitSeit = this.nr; i.stand(); }
  pruefsumme(){
    let h = this.zufall.zustand(); const f = new Float64Array(1), u = new Uint32Array(f.buffer), rein = v=>{ f[0] = v; h = Math.imul(h^u[0], 16777619); h = Math.imul(h^u[1], 16777619); };
    for(const p of this.spiel.players){ for(const k of ['x','y','s','j','vy','h','punkte']) if(typeof p[k]==='number') rein(p[k]); if(p.pos){ rein(p.pos.x); rein(p.pos.z); } rein(p.alive ? 1 : 0); }
    return h>>>0;
  }

  // ---------- Ein Bild ----------
  _pumpe(){
    if(!this.laeuft) return 0;
    const jetzt = NATIV.now(), d = Math.min(0.25, (jetzt-this.vorher)/1000); this.vorher = jetzt; let n = 0; this.wache = true;
    if(!this.host && this.bis && jetzt-this.gehoert>3000){ this.still = true; this.onStille?.(jetzt-this.gehoert); }
    if(this.host){
      this.acc += d; while(this.acc>=DT && n<15){ this.acc -= DT; this._hostTakt(); n++; }
      if(n>=15) this.acc = 0;
    } else {
      const vorrat = this.bis-this.nr;
      if(vorrat>30){ while(n<40 && this.bis-this.nr>ZIEL_PUFFER && this._naechster()) n++; this.acc = 0; return n; }   // weit hinten (z. B. später geladen): aufholen
      this.acc += d*(1 + Math.max(-0.08, Math.min(0.3, (vorrat-ZIEL_PUFFER)*0.04)));
      while(this.acc>=DT){ if(!this._naechster()){ this.acc = DT; break; } this.acc -= DT; n++; }
    }
    return n;
  }
  _naechster(){ const e = this.puffer.get(this.nr+1); if(!e) return false; this.puffer.delete(this.nr+1); this._takt(e); return true; }
  /** statt spiel.update(): so viele Takte wie fällig, dann einmal anzeigen */
  bild(dt, camera){
    this.kamera = camera; const g = this.spiel; if(!g?.active) return;
    this._abtasten(); this._pumpe();
    if(g.active) this.zeige(dt, camera);
  }
  _werte(p){ const r = {}; for(const k of ['x','y','s','j']) if(typeof p[k]==='number') r[k] = p[k]; if(p.pos){ r.px = p.pos.x; r.py = p.pos.y; r.pz = p.pos.z; } if(p.geist && typeof p.geist.h==='number') r.gh = p.geist.h; r.face = p.face; return r; }
  _setze(p, w){ for(const k of ['x','y','s','j']) if(k in w) p[k] = w[k]; if('px' in w) p.pos.set(w.px, w.py, w.pz); if('gh' in w && p.geist) p.geist.h = w.gh; }
  _merke(){ const g = this.spiel; this.alt.clear(); for(const p of g.players) this.alt.set(p, this._werte(p)); this.altZahl = {}; for(const k of ['t', ...(this.def.gleiten || [])]) this.altZahl[k] = g[k]; }
  zeige(dt, camera){
    const g = this.spiel, u = Math.min(1, this.acc/DT), neu = new Map(), zahl = {};
    // Zwischen den letzten beiden Takten gleiten, damit es auf jedem Bildschirm flüssig aussieht
    for(const p of g.players){ const n = this._werte(p), a = this.alt.get(p); neu.set(p, n); if(!a) continue; const z = {}; for(const k in n) z[k] = k!=='face' && k in a && Math.abs(n[k]-a[k])<2 ? a[k]+(n[k]-a[k])*u : n[k]; this._setze(p, z); }
    for(const k in this.altZahl || {}){ zahl[k] = g[k]; if(Math.abs(g[k]-this.altZahl[k])<2) g[k] = this.altZahl[k]+(g[k]-this.altZahl[k])*u; }
    try{
      for(const [, o] of [...this.offen]) o.f.apply(o.an || g, o.a.map(x=>x===this.kamera ? camera : typeof x==='number' && Math.abs(x-o.dt)<1e-9 ? dt*spielZeitFaktor() : x));
    } finally{
      for(const [p, n] of neu){ this._setze(p, n); p.face = n.face; }
      for(const k in zahl) g[k] = zahl[k];
    }
  }

  // ---------- Tab im Hintergrund: Bilder stehen, die Takte müssen weiterlaufen ----------
  _hintergrund(){
    const tick = ()=>{ if(document.hidden) this._pumpe(); };
    try{ this.url = URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),25)'], { type:'text/javascript' })); this.worker = new Worker(this.url); this.worker.onmessage = tick; }
    catch(e){ this.takter = setInterval(tick, 25); }
  }
  ende(){
    this.laeuft = false; this.worker?.terminate(); if(this.url) URL.revokeObjectURL(this.url); clearInterval(this.takter);
    if(lage.runde===this){ lage.runde = null; lage.modus = null; }
  }
}

function leereEingabe(){ return { keys:new Set(), mouse:{}, touch:{}, yaw:0, pitch:0.4, tippt:false, ego:false, cam:new PerspectiveCamera() }; }
