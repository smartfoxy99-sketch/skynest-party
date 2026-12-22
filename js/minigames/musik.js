// Leise Begleitmusik für Minispiele, live per Web Audio erzeugt (keine Dateien).
// Weiche Fläche, runder Bass und ein gezupftes Glockenspiel mit etwas Echo. Soll begleiten, nicht ablenken.
// Benutzung: const m = new Begleitmusik(getVolume, 'glas'); m.start(); m.update(spannung 0…1) in jedem Bild; m.stop() blendet aus; m.kill() sofort still.

const hz = m => 440*Math.pow(2, (m-69)/12);
// Akkorde je Takt: Bass, Töne der Fläche, Töne für das Zupfen. Melodie: [Achtel im Takt, Ton, Länge in Achteln] je Takt.
const STILE = {
  // Glasbrücke: schwebend, hell, etwas sehnsüchtig
  glas:{ bpm:88, laut:0.36,
    takte:[ { b:41, f:[57,60,64], z:[65,69,72,76] }, { b:43, f:[59,62,67], z:[67,71,74,79] }, { b:40, f:[55,59,64], z:[64,67,71,76] }, { b:45, f:[57,60,64], z:[64,69,72,76] },
            { b:41, f:[57,60,65], z:[65,69,72,77] }, { b:43, f:[59,62,65], z:[67,71,74,77] }, { b:48, f:[55,60,64], z:[67,72,76,79] }, { b:48, f:[55,59,64], z:[67,71,76,79] } ],
    muster:[0,-1,2,1,-1,3,2,-1],
    melodie:[ [[0,84,3],[4,81,2]], [[0,79,4]], [], [[2,76,2],[4,79,4]], [[0,81,3],[3,84,3]], [[0,83,4]], [[2,79,5]], [] ] },
  // Buzzer Shot: entspannte Studio-Musik zwischen den Versuchen
  studio:{ bpm:98, laut:0.32,
    takte:[ { b:38, f:[53,57,60], z:[62,65,69,72] }, { b:43, f:[53,59,64], z:[62,65,71,74] }, { b:36, f:[52,55,59], z:[64,67,71,74] }, { b:45, f:[55,60,64], z:[64,67,72,76] } ],
    muster:[0,2,-1,1,3,-1,2,-1],
    melodie:[ [[0,77,2],[3,76,2]], [[2,74,3]], [[0,76,2],[3,79,3]], [] ] },
};

export class Begleitmusik {
  constructor(getVolume, stil='glas'){ this.getVolume = getVolume || (()=>0.6); this.s = STILE[stil]; this.ctx = null; this.an = false; this.schritt = 0; this.next = 0; }
  /** ctx kann zum Testen übergeben werden */
  _bau(ctx){
    if(this.ctx) return true;
    try{ this.ctx = ctx || new (window.AudioContext||window.webkitAudioContext)(); }catch(e){ return false; }
    const c = this.ctx;
    this.aus = c.createGain(); this.aus.gain.value = 0; this.aus.connect(c.destination);
    this.weich = c.createBiquadFilter(); this.weich.type = 'lowpass'; this.weich.frequency.value = 3600; this.weich.connect(this.aus);
    // Echo auf punktierter Achtel, wird mit jeder Wiederholung dumpfer
    this.hall = c.createGain(); this.hall.gain.value = 0.34; const d = c.createDelay(1), r = c.createGain(), f = c.createBiquadFilter();
    d.delayTime.value = 60/this.s.bpm*0.75; r.gain.value = 0.38; f.type = 'lowpass'; f.frequency.value = 1900;
    this.hall.connect(d); d.connect(f); f.connect(r); r.connect(d); f.connect(this.weich);
    return true;
  }
  _ziel(){ return this.getVolume()*this.s.laut; }
  start(){
    if(!this._bau()) return; const c = this.ctx; if(c.state==='suspended') c.resume();
    if(!this.an){ this.next = c.currentTime+0.12; this.schritt -= this.schritt%8; }   // nach einer Pause am Taktanfang weiter
    this.an = true; this._regler(this._ziel(), 0.7);
  }
  stop(t=0.35){ if(!this.an) return; this.an = false; if(this.ctx) this._regler(0, t); }
  kill(){ this.an = false; this.schritt = 0; if(this.ctx){ this.aus.gain.cancelScheduledValues(this.ctx.currentTime); this.aus.gain.value = 0; } }
  _regler(v, t){ const g = this.aus.gain, n = this.ctx.currentTime; g.cancelScheduledValues(n); g.setTargetAtTime(v, n, t); }
  /** spannung 0…1: etwas schneller und mit weichem Puls */
  update(spannung=0){
    if(!this.an || !this.ctx) return; const c = this.ctx, v = this._ziel();
    if(this._v!==v){ this._v = v; this._regler(v, 0.4); }
    if(this.next < c.currentTime-0.4) this.next = c.currentTime+0.05;     // Fenster war im Hintergrund
    while(this.next < c.currentTime+0.18){ this._achtel(this.schritt++, this.next, spannung); this.next += 60/(this.s.bpm*(1+spannung*0.3))/2; }
  }
  _achtel(n, t, sp){
    const S = this.s, k = n%8, i = (n>>3)%S.takte.length, T = S.takte[i], ach = 60/S.bpm/2, durch = Math.floor(n/8/S.takte.length);
    if(k===0){ T.f.forEach((m,j)=>this._flaeche(hz(m), t, ach*8.6, 0.05, j-1)); this._ton(hz(T.b), t, ach*4.5, 0.2, 'triangle'); }
    if(k===5) this._ton(hz(T.b+ (i%2 ? 12 : 7)), t, ach*2.4, 0.09, 'triangle');
    const z = S.muster[(k + (durch%2)*3)%8];
    if(z>=0) this._zupf(hz(T.z[z]), t, k%4===0 ? 0.075 : 0.05);
    // Melodie erst ab dem zweiten Durchgang, jedes dritte Mal Pause: so nutzt sie sich nicht ab
    if(durch%3!==0) for(const [a,m,l] of S.melodie[i]) if(a===k) this._zupf(hz(m), t, 0.07, l*ach);
    if(sp>0.25 && k%4===0) this._ton(62, t, 0.2, 0.32*Math.min(1,(sp-0.25)*1.8), 'sine', 0.6);
    if(sp>0.6 && k%2===1) this._zupf(hz(T.z[k%4]+12), t, 0.025, 0.12);
  }
  _ton(f, t, dur, vol, type, gleit=1){
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if(gleit!==1) o.frequency.exponentialRampToValueAtTime(f*gleit, t+dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t+0.02); g.gain.exponentialRampToValueAtTime(0.0001, t+dur); o.connect(g); g.connect(this.weich); o.start(t); o.stop(t+dur+0.03);
  }
  _zupf(f, t, vol, dur=0.5){
    const c = this.ctx, g = c.createGain(), l = Math.max(0.35, dur+0.3); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t+0.008); g.gain.exponentialRampToValueAtTime(0.0001, t+l);
    const o = c.createOscillator(), o2 = c.createOscillator(), g2 = c.createGain(); o.type = 'sine'; o.frequency.value = f; o2.type = 'sine'; o2.frequency.value = f*4;
    g2.gain.setValueAtTime(0.22, t); g2.gain.exponentialRampToValueAtTime(0.001, t+0.12);   // kurzer heller Anschlag
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(this.weich); g.connect(this.hall); o.start(t); o2.start(t); o.stop(t+l+0.02); o2.stop(t+0.15);
  }
  _flaeche(f, t, dur, vol, seite){
    const c = this.ctx, g = c.createGain(), fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(500, t); fl.frequency.linearRampToValueAtTime(1100, t+dur*0.5); fl.frequency.linearRampToValueAtTime(500, t+dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t+dur*0.25); g.gain.setValueAtTime(vol, t+dur*0.7); g.gain.linearRampToValueAtTime(0, t+dur);
    for(const v of [-6,6]){ const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = v; o.connect(fl); o.start(t); o.stop(t+dur+0.02); }
    fl.connect(g); if(c.createStereoPanner){ const p = c.createStereoPanner(); p.pan.value = seite*0.4; g.connect(p); p.connect(this.weich); } else g.connect(this.weich);
  }
}
