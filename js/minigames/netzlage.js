// Kleiner gemeinsamer Zustand für den Online-Modus (siehe netz.js). Eigene Datei, damit Spiele, common.js und neu.js
// ihn lesen können, ohne sich gegenseitig zu importieren. Offline ist alles leer und ändert nichts.
//
//   lage.runde  – die laufende Online-Runde (NetzRunde) oder null
//   lage.modus  – null: Anzeige · 'takt': Simulation, für alle gleich · Spieler m: Eingabe dieses Spielers wird ausgewertet
//   hier(p)     – sitzt dieser Mensch an DIESEM Gerät? Für alles, was nur er sehen oder hören soll (Banner, Blitz, Kamera).
//                 In der Simulation dagegen p.bot bzw. p.m.human!=null benutzen, das ist auf allen Geräten gleich.
export const lage = { runde:null, modus:null, touch:null };
export const hier = p => lage.runde ? !!p.m.hier : p.m.human!=null;
/** wie hier(), aber nur Spieler 1 (offline können zwei Menschen an einem Gerät sitzen) */
export const hier0 = p => lage.runde ? !!p.m.hier : p.m.human===0;
/** Anzeige-Code mitten in der Simulation: läuft online mit eigenem Zufall, damit die Geräte im Gleichschritt bleiben */
export const anzeige = fn => lage.runde ? lage.runde.frei(fn) : fn();
