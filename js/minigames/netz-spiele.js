// Was bei jedem Minispiel zur Anzeige, zur Eingabe und zu den Aktionen gehört. Benutzt von netz.js (dort steht, wie es funktioniert).
//
//   bild      Methoden, die nur zeichnen: laufen einmal pro Bild statt pro Takt
//   eingabe   Methoden (p, …), die Tasten, Maus oder Finger lesen: laufen mit den Eingaben von Spieler p
//   befehle   Aktionen, die ein Tastendruck oder Klick direkt auslöst: { Name: (spiel, figur, ...zahlen)=>… }
//             Heißt eine Methode so, wird ihr Aufruf außerhalb des Takts automatisch an alle geschickt. Namen mit ! gibt es nur hier.
//   listen    [[Feld, Befehl]]: Listen, in denen das Spiel Tastendrücke sammelt; eintrag(x) macht daraus Zahlen
//   einmal    Felder in mouse/touch, die nur einen Takt lang gelten (kurzer Klick)
//   frei      weitere reine Effekte · kamera: Blickrichtung der Kamera mitschicken · gleiten: Zahlen, die weich laufen sollen
//   laden     worauf vor dem Start gewartet wird · start: anderer Start · zumBot: was fehlt, wenn ein Bot die Figur übernimmt
//
// Neues Minispiel: hier eintragen, dann mit tests/gleichschritt.html prüfen.
import { ladeModelle as ladeLava } from './lavarun-modell.js';
import { ladeModelle as ladeSniper } from './sniper-modelle.js';

/** Methoden mit diesen Namen sind in allen Spielen reine Effekte oder Oberfläche */
export const EFFEKTE = /^_(beam|sparkle|smoke|dust|trail|boom|confetti|konfetti|funken|shards|splitter|spritzer|welle|staub|tracer|muzzle|shield|flash|banner|hideBanner|feed|status|truemmer|saeule|warnkreis|explosion|muendung|trefferZeichen|rauchTex|teilchen|tropfen|glutpunkt|dampf|brocken|riss|spur|spurEnde|hinweis|pultText)$/;

const druecke = (g, liste, f)=>{ g.presses = liste; f(); };
export const NETZ_SPIELE = {
  kartoffel:{ bild:['_updateVisuals','_stimmung','_updateCamera'], eingabe:['_humanInput','_geistEingabe'], einmal:['click','dash','thr'],
    befehle:{ _legEis:(g, p)=>g._legEis(p) } },
  jerusalem:{ bild:['_updateVisuals','_updateCamera'], eingabe:['_humanInput'], listen:[['presses','!sitzen'],['rempler','!rempeln']],
    befehle:{ _stoere:(g, p)=>{ if(!p.alive) g._stoere(p); }, '!sitzen':(g, p)=>g._trySit(p), '!rempeln':(g, p)=>{ if(g.phase==='music' || g.phase==='stop') g._rempeln(p); } } },
  glasbruecke:{ bild:['_updateVisuals','_updateCamera'], eingabe:['_humanDir','_geistFlug'], frei:['_gruenZeigen'], listen:[['presses','!druck']], eintrag:x=>[x.act==='tipp', !!x.touch],
    befehle:{ '!druck':(g, p, tipp, touch)=>druecke(g, [{ set:0, act:tipp ? 'tipp' : 'jump', touch }], ()=>g._handlePresses()) } },
  rotlicht:{ bild:['_updateVisuals','_leisteZeichnen','_hud','_updateCamera'], eingabe:['_humanInput'], frei:['_updateLaser'], kamera:true,
    befehle:{ _extra:g=>g._extra(0), _zappeln:(g, p)=>{ if(!p.alive) g._zappeln(p); }, _spukWahl:(g, p, i)=>g._spukWahl(i, p),
      _schuss:(g, p, x, y, z, art, i)=>{ if(p===g.guard && Number.isFinite(z)) g._schuss(x, y, z, art, i); } } },
  bikeline:{ bild:['_updateVisuals','_updateCamera','_drawMap'], eingabe:['_humanInput'], frei:['_explode'], befehle:{} },
  huetchen:{ bild:['_visuals','_kamera'], eingabe:['_dir'], befehle:{}, zumBot:(g, p)=>{ if(g.r && g.plan) g._botPlan(p); } },
  buzzershot:{ bild:['_figuren','_kamera','_schilder'], eingabe:[], befehle:{ '!buzz':(g, p, sek)=>{ if(g.phase==='lauf') g.buzz(p.m.id, Math.min(sek, g._sek())); } },
    zumBot:(g, p)=>{ if(p.zeit==null) p.botZeit = Math.max(g.weg||0, g.ziel||0) + 0.4 + Math.random(); } },
  eisscholle:{ bild:['_visuals','_kamera','_hudStep'], eingabe:['_mensch','_geist'], einmal:['klick'], befehle:{}, kamera:true },
  lavarun:{ bild:['_visuals','_kamera','_hudStep','_welt'], eingabe:['_mensch','_geist'], einmal:['klick'], frei:['_strahl'], gleiten:['lava'], befehle:{}, kamera:true,
    laden:async g=>{ await ladeLava(); g.bereit = true; } },
  treppenlauf:{ bild:['_kamera','_visuals','_hudStep'], eingabe:['_mensch','_geist'], gleiten:['c'], befehle:{},
    laden:async g=>{ await g.bereitP; g.bereitP = { then(f){ f(); return this; }, catch(){ return this; } }; } },   // ab hier sofort statt „irgendwann danach“
  sniperrun:{ bild:['_figuren','_schuetzeBild','_geistAnzeige','_kamera','_hudUpdate'], eingabe:['_eingabe','_willKriechen','_geistFlug'], kamera:true, laden:()=>ladeSniper(),
    befehle:{ _aktion:g=>g._aktion(0), _geistAktion:g=>g._geistAktion(0), _holo:(g, p)=>{ if(p.geist && g._laeuft()) g._holo(p); }, _nachladen:(g, p)=>{ if(p===g.guard) g._nachladen(true); },
      _schuss:(g, p, x, y, z)=>{ if(p===g.guard && Number.isFinite(z)) g._schuss(x, y, z); } },
    start:(g, o)=>{ g.stop(); g.active = true; g.t = g.phaseT = 0; g._lauf = {}; g._start(o); } },
};
