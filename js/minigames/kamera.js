// Gemeinsame Kamera für alle Minispiele: hinter der Figur, Mausrad zoomt von der Ego-Perspektive bis zu einer festen Grenze.
// Handy: mit zwei Fingern auf- und zuziehen. Der gewählte Abstand wird je Spiel gemerkt.
import * as THREE from 'three';

const NAH = 1.8;            // näher als das gibt es nicht: dann springt der Zoom auf Ego
const EGO = 1.25;           // ab hier wird die eigene Figur ausgeblendet
const UI = '#setup,.mgc,.mgc-intro,.mgc-pod,.mg-result,button,select,input,textarea';
const glatt = (a, b, x)=>{ const u = Math.min(1, Math.max(0, (x-a)/(b-a))); return u*u*(3-2*u); };

/**
 * key: Name zum Merken, start/max: Abstand in Metern, aktiv(): darf gerade gezoomt werden?
 * Ergebnis: an()/aus() Eingaben, update(dt), ist = Abstand jetzt, ego = Figur ausblenden, schulter = 0 (Ego) … 1
 */
export function createZoom({ key, start, max, aktiv = ()=>true }){
  const LS = 'skynest-zoom-'+key;
  let u = 0, pinch = 0, versteckt = null, timer = 0;
  const U0 = Math.log(NAH*0.9), U1 = Math.log(max);
  const laden = ()=>{ u = Math.log(start); try{ const s = parseFloat(localStorage.getItem(LS)); if(s===0) u = U0; else if(s>0) u = Math.min(U1, Math.max(U0, Math.log(s))); }catch(e){} };
  laden();
  const ziel = ()=>{ const d = Math.exp(u); return d < NAH ? 0 : d; };
  const schieben = du=>{
    u = Math.min(U1, Math.max(U0, u + du));
    clearTimeout(timer); timer = setTimeout(()=>{ try{ localStorage.setItem(LS, ziel().toFixed(2)); }catch(e){} }, 300);
  };
  const onWheel = e=>{
    if(!aktiv() || e.target.closest?.(UI)) return;
    e.preventDefault();
    const d = e.deltaY * (e.deltaMode===1 ? 33 : e.deltaMode===2 ? 300 : 1);
    schieben(THREE.MathUtils.clamp(d, -120, 120) * (e.ctrlKey ? 0.008 : 0.0018));
  };
  const abstand = e=>{
    const t = [...e.touches].filter(x=>!x.target.closest?.(UI+',.mg-stick,.mg-btn,.mg-dash,.mg-sit,.mg-touch,.rl-stick,.rl-btn,.rl-tbtns'));
    return t.length===2 ? Math.hypot(t[0].clientX-t[1].clientX, t[0].clientY-t[1].clientY) : 0;
  };
  const onTouch = e=>{
    const d = aktiv() ? abstand(e) : 0;
    if(d && pinch){ e.preventDefault(); schieben(Math.log(pinch/d)*1.3); }
    pinch = d;
  };
  const z = {
    max, ist:ziel(), ego:false, schulter:1,
    an(){ z.aus(); laden(); z.ist = ziel(); addEventListener('wheel', onWheel, { passive:false }); for(const n of ['touchstart','touchmove','touchend','touchcancel']) addEventListener(n, onTouch, { passive:false }); },
    aus(){ removeEventListener('wheel', onWheel); for(const n of ['touchstart','touchmove','touchend','touchcancel']) removeEventListener(n, onTouch); pinch = 0; z.zeigen(null); },
    /** Abstand nur für diese Runde setzen (0 = Ego), gemerkt wird nur, was der Spieler selbst dreht */
    setzen(d){ u = d>0 ? Math.min(U1, Math.max(U0, Math.log(d))) : U0; },
    /** Mindestens so weit weg, z. B. als Geist mit Übersicht */
    mindestens(d){ if(ziel()<d) z.setzen(d); },
    update(dt){
      z.ist += (ziel()-z.ist)*(1-Math.exp(-dt*11)); if(Math.abs(ziel()-z.ist)<0.01) z.ist = ziel();
      z.ego = z.ist < EGO; z.schulter = glatt(0, 4, z.ist);
      return z.ist;
    },
    /** In der Ego-Perspektive die eigene Figur ausblenden, sonst wieder zeigen. null = alles zeigen */
    zeigen(obj){
      const weg = z.ego ? obj : null;
      if(versteckt && versteckt!==weg) versteckt.visible = true;
      versteckt = weg || null; if(weg) weg.visible = false;
    },
  };
  return z;
}

/**
 * Kamera hinter dem Kopf platzieren. kopf: Punkt über der Figur, f: Blickrichtung am Boden {x,z}, pitch: Neigung,
 * seite: Versatz über die Schulter, augen: so viel tiefer liegen die Augen in der Ego-Perspektive.
 * pos und look werden gefüllt; das Spiel kann pos danach noch begrenzen (Wände, Kuppel).
 */
export function hinterKopf(z, { kopf, f, pitch, seite=0.8, augen=0.3, pos, look, schauY=-0.2, d=z.ist }){
  const s = z.schulter, sh = seite*s, rx = -f.z, rz = f.x, y = kopf.y - augen*(1-s);
  pos.set(kopf.x - f.x*Math.cos(pitch)*d + rx*sh, y + Math.sin(pitch)*d, kopf.z - f.z*Math.cos(pitch)*d + rz*sh);
  // Ego: genau in Blickrichtung. Third Person: über die Schulter nach vorn.
  const ep = pitch - 0.3, e = 1-s;
  look.set(
    (kopf.x + f.x*3 + rx*sh)*s + (pos.x + f.x*Math.cos(ep)*3)*e,
    (kopf.y + schauY)*s        + (pos.y - Math.sin(ep)*3)*e,
    (kopf.z + f.z*3 + rz*sh)*s + (pos.z + f.z*Math.cos(ep)*3)*e);
}
