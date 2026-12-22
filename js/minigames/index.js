// Alle Minispiele an einer Stelle: Liste + Starter fürs Hauptspiel (js/main.js).
//
// Neues Minispiel hinzufügen: Klasse mit start({players,difficulty,onFinish,onAgain,onExit}), update(dt,camera), stop()
// und .scene schreiben und unten in MINISPIELE eintragen. Geladen wird ein Spiel erst, wenn es gestartet wird.
import * as THREE from 'three';
import { getFx } from './common.js';

const kulisse = g=>g.arena.world;
export const MINISPIELE = [
  { id:'kartoffel', name:'Hot Potato', min:2, max:8, text:'Gib die Kartoffel weiter, bevor sie knallt.',
    lade:()=>import('./kartoffel.js').then(m=>m.HotPotato) },
  { id:'jerusalem', name:'Reise nach Jerusalem', min:2, max:8, text:'Musik aus? Schnapp dir einen Platz!',
    lade:()=>import('./jerusalem.js').then(m=>m.MusicalSeats) },
  { id:'glasbruecke', name:'Glass Bridge', min:2, max:8, text:'Nur eine von zwei Platten hält.',
    lade:()=>import('./glasbruecke.js').then(m=>m.GlassBridge), ausblenden:g=>[g.bridge?.group, kulisse(g)] },
  { id:'rotlicht', name:'Red Light, Green Light', min:2, max:8, text:'Lauf bei Grün, steh bei Rot. Der Wächter zielt.',
    lade:()=>import('./rotlicht.js').then(m=>m.RedLightGuard) },
  { id:'bikeline', name:'Bike Cut', min:2, max:8, text:'Schneide den anderen mit deiner Lichtspur den Weg ab.',
    lade:()=>import('./bikeline.js').then(m=>m.BikeLine), ausblenden:g=>[kulisse(g)], hoehe:6 },
  { id:'huetchen', name:'Guess the Ball', min:2, max:8, text:'Unter welchem Becher liegt die Plasmakugel?',
    lade:()=>import('./huetchen.js').then(m=>m.ShellGame), ausblenden:g=>[kulisse(g)] },
  { id:'buzzershot', name:'Buzzer Shot', min:2, max:8, text:'Stopp die Zeit im Kopf, der Timer verschwindet.',
    lade:()=>import('./buzzershot.js').then(m=>m.BuzzerShot), ausblenden:g=>[kulisse(g)] },
  { id:'eisscholle', name:'Ice Punch', min:2, max:8, text:'Schubs die anderen vom schmelzenden Eis.',
    lade:()=>import('./eisscholle.js').then(m=>m.IceFloe), ausblenden:g=>[kulisse(g)] },
  { id:'lavarun', name:'Lava Run', min:2, max:8, text:'Spring nach oben, bevor die Lava dich holt.',
    lade:()=>import('./lavarun.js').then(m=>m.LavaRun), ausblenden:g=>[kulisse(g)], hoehe:60 },
  { id:'treppenlauf', name:'Treppenlauf', min:2, max:8, text:'Renn die Treppe hoch, weich Fässern und Sofas aus und bleib im Bild.',
    lade:()=>import('./treppenlauf.js').then(m=>m.StairRun), ausblenden:g=>[kulisse(g)] },
  { id:'sniperrun', name:'Sniper Run', min:2, max:8, text:'Von Deckung zu Deckung. Oben zielt der Scharfschütze.',
    lade:()=>import('./sniperrun.js').then(m=>m.SniperRun), hoehe:6 },
];
export const minispiel = id => MINISPIELE.find(m=>m.id===id);

/** Hält immer nur ein Minispiel im Speicher. */
export class MinispielStarter {
  constructor({ renderer, getVolume }){ this.renderer = renderer; this.getVolume = getVolume; this.spiel = null; this.pause = false; }
  get scene(){ return this.spiel?.scene; }
  get glow(){ return getFx().lights ? 0.35 : 0.15; }

  /** runde: laufende Online-Runde (netz.js), sonst nur dieses Gerät */
  async lade(id, runde=null){
    const def = minispiel(id);
    if(!def) throw new Error('Unbekanntes Minispiel: '+id);
    const nr = this.nr = (this.nr||0)+1, Klasse = await def.lade();
    if(nr!==this.nr) return;                     // inzwischen wurde ein anderes Spiel gestartet
    this.weg(); this.runde = runde;
    const g = this.spiel = runde ? runde.baue(Klasse, { getVolume:this.getVolume }) : new Klasse({ getVolume:this.getVolume });
    // Umgebungslicht für glänzende Materialien. Manche Kulissen machen es schwarz und werden dafür kurz ausgeblendet.
    const hide = (def.ausblenden?.(g) || []).filter(Boolean); hide.forEach(o=>o.visible = false);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.env = pm.fromScene(g.scene, 0.04, 0.5, 3000, { position:new THREE.Vector3(0, def.hoehe||0, 0) });
    pm.dispose(); hide.forEach(o=>o.visible = true);
    g.scene.environment = this.env.texture; g.scene.environmentIntensity = 0.4;
    await runde?.lade();
  }
  /** opts: { players, difficulty, onFinish, onAgain?, onExit }. Ohne onAgain gibt es am Ende kein „Nochmal“. */
  start(opts){
    this.pausiere(false);
    // Die Spiele benutzen teils gleiche Klassennamen: nur das CSS des laufenden Spiels darf aktiv sein
    document.querySelectorAll('style[id^="mg-css"],#rl-css,#es-css,#sr-css').forEach(s=>s.remove());
    if(this.runde) this.runde.starte(opts); else this.spiel.start(opts);
  }
  update(dt, camera){ if(this.runde) this.runde.bild(dt, camera); else if(!this.pause) this.spiel?.update(dt, camera); }
  _toene(){ return Object.values(this.spiel || {}).map(x=>x?.ctx).filter(c=>c instanceof AudioContext); }
  pausiere(an){
    if(this.runde) return;                       // online läuft das Spiel für die anderen weiter
    // Buzzer Shot misst mit der echten Uhr: Die Pause wird danach herausgerechnet
    if(an && !this.pause) this._seit = performance.now();
    if(!an && this.pause && typeof this.spiel?._start==='number') this.spiel._start += performance.now() - this._seit;
    this.pause = an;
    if(an) try{ document.exitPointerLock?.(); }catch(e){}
    this._toene().forEach(c=>(an ? c.suspend() : c.resume()).catch(()=>{}));
  }
  /** Spiel beenden und Grafikspeicher freigeben */
  weg(){
    this.runde?.ende(); this.runde = null;
    const g = this.spiel; if(!g) return;
    this.pause = false; g.stop();
    this._toene().forEach(c=>c.close().catch(()=>{}));
    document.body.classList.remove('nx-ohne-hilfe');
    g.scene.traverse(o=>{
      o.geometry?.dispose?.(); o.shadow?.map?.dispose?.();
      [].concat(o.material || []).forEach(m=>{ Object.values(m).forEach(t=>t?.isTexture && t.dispose()); m.dispose?.(); });
      if(o.isInstancedMesh) o.dispose();
    });
    this.env?.dispose(); this.env = null; this.spiel = null;
  }
}
