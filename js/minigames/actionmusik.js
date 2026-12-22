// Musik für die Action-Spiele, live per Web Audio erzeugt (keine Dateien). Jedes Spiel hat ein eigenes Stück mit eigenem Stil.
// Leise genug zum Begleiten, aber mit Schlagzeug und Tempo. `spannung` macht das Stück schneller und schaltet Stimmen dazu.
// Benutzung: const m = new ActionMusik(getVolume, 'sniper'); in jedem Bild m.laufen(an, spannung 0…1); beim Beenden m.kill().
// Ruhige Spiele nehmen musik.js. Lautstärke: `laut` je Stück.

const hz = m => 440*Math.pow(2, (m-69)/12);
// Schlagzeug: 16 Zeichen je Takt, x = kräftig, o = leicht, . = Pause. ab: Stimme kommt erst ab dieser Spannung dazu.
// takte: b = Basston, a = Akkord. bass: [16tel, Halbtöne über b, Länge]. melodie je Takt: [16tel, Ton, Länge]
const STUECKE = {
  // Sniper Run: Agenten-Verfolgung in e-Moll, gerader Puls und Twang-Gitarre
  sniper:{ bpm:136, mehr:0.14, laut:0.25, swing:0, echo:0.75,
    trommeln:[ ['kick','x.....x.x.....x.',0], ['snare','....x.......x...',0], ['hat','x.o.x.o.x.o.x.o.',0], ['hat','.o.o.o.o.o.o.o.o',0.45], ['snare','..............oo',0.6], ['rim','...x..x....x..x.',0.25] ],
    takte:[ { b:40, a:[64,67,71] }, { b:40, a:[64,67,71] }, { b:36, a:[64,67,72] }, { b:35, a:[63,66,71] }, { b:40, a:[64,67,71] }, { b:43, a:[62,67,71] }, { b:45, a:[64,69,72] }, { b:35, a:[63,66,69] } ],
    bass:[[0,0,1.6],[2,0,1.2],[4,12,1.2],[6,0,1.2],[8,0,1.6],[10,0,1.2],[11,3,1],[12,0,1.2],[14,-2,1.4]], bassArt:'saege', bassTon:520,
    akkord:{ art:'streicher', muster:'o.oxo.oxo.oxo.ox', ab:0.35, vol:0.017 },
    lead:{ art:'twang', vol:0.085 },
    melodie:[ [[0,64,3],[3,67,3],[6,70,2],[8,69,4],[12,67,2],[14,64,2]], [[6,62,2],[8,64,6]], [[0,64,3],[3,67,3],[6,72,2],[8,71,6]], [[0,71,3],[3,69,3],[6,66,2],[8,63,6]],
              [[0,76,3],[3,74,3],[6,71,2],[8,70,2],[10,69,2],[12,67,4]], [[0,67,3],[3,71,3],[6,74,8]], [[0,72,3],[3,71,3],[6,69,2],[8,64,6]], [[0,66,2],[2,69,2],[4,71,2],[6,75,6]] ] },
  // Treppenlauf: alberne Verfolgungsjagd in C-Dur, Ska mit Nachschlag, Laufbass und Blech
  treppe:{ bpm:146, mehr:0.24, laut:0.31, swing:0.18, echo:0.5,
    trommeln:[ ['kick','x.......x.......',0], ['snare','....x.......x...',0], ['hat','x.x.x.x.x.x.x.x.',0], ['rim','..o...o...o...oo',0.3], ['snare','............o.xx',0.65] ],
    takte:[ { b:36, a:[64,67,72] }, { b:41, a:[65,69,72] }, { b:43, a:[62,67,71] }, { b:36, a:[64,67,72] }, { b:45, a:[64,69,72] }, { b:38, a:[62,66,69] }, { b:43, a:[62,67,71] }, { b:43, a:[65,67,71] } ],
    bass:[[0,0,3],[4,4,3],[8,7,3],[12,9,3]], bassMoll:[[0,0,3],[4,3,3],[8,7,3],[12,3,3]], moll:[4], bassArt:'rund', bassTon:700,
    akkord:{ art:'orgel', muster:'..x...x...x...x.', ab:0, vol:0.022 },
    lead:{ art:'blech', vol:0.055 },
    melodie:[ [[0,76,2],[2,79,2],[4,76,2],[6,72,2],[8,74,2],[10,76,2],[12,72,3]], [[0,77,2],[2,81,2],[4,77,2],[6,74,2],[8,72,5]], [[0,74,2],[2,77,2],[4,74,2],[6,71,2],[8,67,2],[10,71,2],[12,74,3]], [[0,76,1],[1,77,1],[2,76,2],[4,74,2],[6,72,2],[8,67,2],[12,72,3]],
              [[0,72,2],[2,76,2],[4,81,4],[8,79,2],[10,76,2],[12,72,3]], [[0,74,2],[2,78,2],[4,81,4],[8,78,2],[10,74,2]], [[0,79,2],[4,79,2],[6,78,1],[7,79,1],[8,83,4]], [[0,79,1],[2,77,1],[4,74,1],[6,71,1],[8,67,3]] ] },
  // Lava Run: große Trommeln und Hörner in d, Vulkan-Stimmung, Marimba läuft mit
  lava:{ bpm:116, mehr:0.36, laut:0.24, swing:0, echo:0.75,
    trommeln:[ ['kick','x..x..x...x.x...',0], ['tomT','..x..x...x.....x',0], ['tomM','........x..x....',0.15], ['tomH','.............xx.',0.3], ['rim','x.o.x.o.x.o.x.o.',0], ['snare','....x.......x...',0.45], ['hat','.o.o.o.o.o.o.o.o',0.6] ],
    takte:[ { b:38, a:[62,69,74] }, { b:39, a:[63,70,75] }, { b:38, a:[62,69,74] }, { b:36, a:[60,67,72] }, { b:34, a:[62,65,70] }, { b:36, a:[60,67,72] }, { b:38, a:[62,69,74] }, { b:39, a:[63,67,70] } ],
    bass:[[0,0,2.4],[3,0,2.4],[6,0,1.6],[8,0,1.6],[10,7,1.6],[12,0,3]], bassArt:'saege', bassTon:320,
    akkord:{ art:'marimba', muster:'x.xx.xx.x.xx.xx.', ab:0, vol:0.04 },
    lead:{ art:'horn', vol:0.06 },
    melodie:[ [[0,62,6],[6,65,2],[8,69,8]], [[0,70,4],[4,67,4],[8,63,7]], [[0,62,6],[6,65,2],[8,74,8]], [[0,72,4],[4,67,4],[8,64,7]], [[0,70,6],[6,69,2],[8,65,7]], [[0,67,6],[6,69,2],[8,72,7]], [[0,69,12]], [[0,70,3],[4,67,3],[8,63,3],[12,67,3]] ] },
  // Ice Punch: schwerer Big Beat in a-Moll mit Funk-Bass, Schellen und eisigen Glocken
  eis:{ bpm:108, mehr:0.26, laut:0.29, swing:0.12, echo:0.75,
    trommeln:[ ['kick','x..x......x..x..',0], ['snare','....x.......x...',0], ['snare','.......o.o.....o',0.2], ['schelle','x.o.x.o.x.o.x.o.',0], ['hat','.o.o.o.o.o.o.o.o',0.5], ['kick','.......x........',0.55] ],
    takte:[ { b:33, a:[64,69,72] }, { b:33, a:[64,69,72] }, { b:31, a:[62,67,71] }, { b:29, a:[65,69,72] }, { b:33, a:[64,69,72] }, { b:36, a:[64,67,72] }, { b:38, a:[65,69,74] }, { b:28, a:[64,68,71] } ],
    bass:[[0,0,2],[3,0,1],[6,12,1],[7,10,1],[10,0,1.6],[12,3,1],[13,5,1],[14,7,1.4]], bassDur:[[0,0,2],[3,0,1],[6,12,1],[7,9,1],[10,0,1.6],[12,4,1],[13,5,1],[14,7,1.4]], dur:[2,3,5,7], bassArt:'saege', bassTon:640,
    akkord:{ art:'stich', muster:'......x.......x.', ab:0.1, vol:0.026 },
    lead:{ art:'glocke', vol:0.06 },
    melodie:[ [[0,81,1],[3,84,1],[6,88,2],[8,86,1],[11,84,1],[14,83,1]], [[0,81,3]], [[0,79,1],[3,83,1],[6,86,2],[8,84,1],[11,83,1],[14,79,1]], [[0,81,3],[8,77,1],[10,79,1],[12,81,1]],
              [[0,88,1],[3,86,1],[6,84,2],[8,81,3]], [[0,79,1],[3,84,1],[6,88,3]], [[0,86,1],[3,89,1],[6,86,2],[8,81,3]], [[0,83,1],[2,80,1],[4,83,1],[6,88,4]] ] },
  // Hot Potato: tickende Uhr, Tango-Bass in g-Moll. Im Finale rennt die Uhr
  kartoffel:{ bpm:118, mehr:0.32, laut:0.31, swing:0, echo:0.5,
    trommeln:[ ['tick','x...o...x...o...',0], ['tick','..o...o...o...o.',0.5], ['kick','x.....x.x.......',0], ['clap','....x.......x...',0], ['hat','..o...o...o...o.',0], ['rim','x..x..x...x.x...',0.3], ['snare','............oxox',0.75] ],
    takte:[ { b:31, a:[62,67,70] }, { b:31, a:[62,67,70] }, { b:36, a:[63,67,72] }, { b:38, a:[62,66,69] }, { b:39, a:[63,67,70] }, { b:36, a:[63,67,72] }, { b:38, a:[62,66,72] }, { b:31, a:[62,67,70] } ],
    bass:[[0,0,2.6],[3,0,1],[4,7,1.6],[6,12,1.6],[8,0,2.6],[11,7,1],[12,7,1.6],[14,0,1.6]], bassArt:'rund', bassTon:800,
    akkord:{ art:'akkordeon', muster:'....x..x....x.x.', ab:0, vol:0.02 },
    lead:{ art:'zupf', vol:0.07 },
    melodie:[ [[0,74,2],[3,73,1],[4,74,2],[6,79,2],[8,78,1],[10,79,1],[12,82,3]], [[0,81,1],[2,79,1],[4,74,4]], [[0,75,2],[3,74,1],[4,75,2],[6,79,2],[8,84,4],[12,82,3]], [[0,81,1],[2,78,1],[4,74,1],[6,72,1],[8,74,4]],
              [[0,79,2],[3,78,1],[4,79,2],[6,82,2],[8,87,4]], [[0,86,1],[2,84,1],[4,79,1],[6,75,1],[8,72,4]], [[0,74,1],[2,78,1],[4,81,1],[6,84,1],[8,82,1],[10,81,1],[12,78,2]], [[0,79,3],[8,67,1],[10,74,1],[12,79,2]] ] },
};

let CTX = null;                                   // ein AudioContext für alle Action-Spiele
export class ActionMusik {
  constructor(getVolume, stueck='sniper'){ this.getVolume = getVolume || (()=>0.6); this.s = STUECKE[stueck]; this.ctx = null; this.an = false; this.schritt = 0; this.next = 0; this.u = 0; }
  /** ctx kann zum Testen übergeben werden */
  _bau(ctx){
    if(this.ctx) return true;
    try{ this.ctx = ctx || (CTX ||= new (window.AudioContext||window.webkitAudioContext)()); }catch(e){ return false; }
    const c = this.ctx; this.aus = c.createGain(); this.aus.gain.value = 0;
    const k = c.createDynamicsCompressor(); k.threshold.value = -16; k.ratio.value = 3.5; k.attack.value = 0.004; k.release.value = 0.16; k.connect(this.aus); this.aus.connect(c.destination);
    this.mix = c.createGain(); this.mix.gain.value = 1.35; this.mix.connect(k); this.trom = c.createGain(); this.trom.connect(k);
    // Echo nur für Melodie und Akkorde
    this.hall = c.createGain(); this.hall.gain.value = 0.26; const d = c.createDelay(1), r = c.createGain(), f = c.createBiquadFilter(); d.delayTime.value = 60/this.s.bpm*this.s.echo; r.gain.value = 0.3; f.type = 'lowpass'; f.frequency.value = 1700;
    this.hall.connect(d); d.connect(f); f.connect(r); r.connect(d); f.connect(this.mix);
    const len = c.sampleRate|0; this.rauschen = c.createBuffer(1, len, c.sampleRate); const ch = this.rauschen.getChannelData(0); for(let i=0;i<len;i++) ch[i] = Math.random()*2-1;
    return true;
  }
  _regler(v, t){ const g = this.aus.gain, n = this.ctx.currentTime; g.cancelScheduledValues(n); g.setTargetAtTime(v, n, t); }
  /** In jedem Bild aufrufen: an = soll gerade laufen, spannung 0…1 */
  laufen(an, spannung=0){
    if(!an){ this.stop(); return; }
    if(!this._bau()) return; const c = this.ctx, v = this.getVolume()*this.s.laut; if(c.state==='suspended') c.resume();
    if(!this.an){ this.an = true; this.next = c.currentTime+0.08; this.schritt = Math.ceil(this.schritt/64)*64; this._v = v; this._regler(v, 0.12); }   // nach einer Pause am Anfang eines Abschnitts weiter
    if(this._v!==v){ this._v = v; this._regler(v, 0.3); }
    this.u += (Math.max(0, Math.min(1, spannung))-this.u)*0.05;
    if(this.next < c.currentTime-0.3) this.next = c.currentTime+0.05;     // Fenster war im Hintergrund
    while(this.next < c.currentTime+0.16){ this._sechzehntel(this.schritt++, this.next, this.u); this.next += this._dauer(this.u); }
  }
  stop(t=0.18){ if(!this.an) return; this.an = false; this._regler(0, t); }
  kill(){ this.an = false; this.schritt = 0; this.u = 0; if(this.ctx){ this.aus.gain.cancelScheduledValues(this.ctx.currentTime); this.aus.gain.value = 0; this.aus.disconnect(); this.ctx = null; } }
  _dauer(u){ return 60/(this.s.bpm*(1+u*this.s.mehr))/4; }
  _sechzehntel(n, t0, u){
    const S = this.s, k = n%16, takt = n>>4, i = takt%S.takte.length, T = S.takte[i], teil = Math.floor(takt/8)%4, d = this._dauer(u), t = t0+(k%2 ? S.swing*d : 0);
    // Aufbau über 32 Takte: 0 Thema, 1 Thema, 2 ohne Melodie (Luft), 3 Thema eine Stimme dichter
    const dicht = teil===3 ? u+0.2 : u, fill = takt%8===7 && k>=12;
    for(const [art,m,ab] of S.trommeln) if(dicht>=ab && m[k]!=='.') this._trommel(art, t, m[k]==='x' ? 1 : 0.5);
    if(fill) this._trommel('snare', t, 0.35+(k-12)*0.13);
    if(takt%8===0 && k===0 && takt>0) this._trommel('becken', t, 0.8);
    const B = S.moll?.includes(i) ? S.bassMoll : S.dur?.includes(i) ? S.bassDur : S.bass;
    for(const [a,h,l] of B) if(a===k) this._bass(T.b+h, t, l*d);
    const A = S.akkord; if(dicht>=A.ab && A.muster[k]!=='.'){ const v = A.vol*(A.muster[k]==='x' ? 1 : 0.6);
      if(A.art==='marimba'){ const m = T.a[(n*2+(n>>2))%3]+12*((n>>1)%2); this._stimme('marimba', m, t, d*2, v); } else for(const m of T.a) this._stimme(A.art, m, t, d*1.5, v); }
    if(teil!==2) for(const [a,m,l] of S.melodie[i]) if(a===k) this._stimme(S.lead.art, m, t, l*d, S.lead.vol);
  }
  _huelle(t, vol, an, dur, ziel){ const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t+an); g.gain.exponentialRampToValueAtTime(0.0001, t+an+dur); g.connect(ziel); return g; }
  _osz(type, f, t, dur, ziel, verst=0){ const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if(verst) o.detune.value = verst; o.connect(ziel); o.start(t); o.stop(t+dur); return o; }
  _filter(type, f, q, ziel){ const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(ziel); return b; }
  _rausch(t, dur, vol, type, f, q=0.7){ const g = this._huelle(t, vol, 0.002, dur, this.trom), s = this.ctx.createBufferSource(); s.buffer = this.rauschen; s.connect(this._filter(type, f, q, g)); s.start(t, Math.random()*0.5, dur+0.05); }
  _fall(f0, f1, t, dur, vol){ const g = this._huelle(t, vol, 0.003, dur, this.trom), o = this._osz('sine', f0, t, dur+0.03, g); o.frequency.exponentialRampToValueAtTime(f1, t+dur*0.6); }
  _trommel(art, t, v){
    if(art==='kick') this._fall(165, 52, t, 0.17, 0.3*v);
    else if(art==='snare'){ this._rausch(t, 0.13, 0.26*v, 'bandpass', 2300, 0.6); this._fall(230, 150, t, 0.09, 0.12*v); }
    else if(art==='clap'){ for(const x of [0,0.012,0.026]) this._rausch(t+x, 0.09, 0.17*v, 'bandpass', 1500, 1.1); }
    else if(art==='hat') this._rausch(t, 0.035, 0.1*v, 'highpass', 8200);
    else if(art==='schelle'){ this._rausch(t, 0.09, 0.075*v, 'highpass', 7000); for(const f of [4100,5230]) this._osz('sine', f, t, 0.12, this._huelle(t, 0.007*v, 0.002, 0.1, this.trom)); }
    else if(art==='rim') this._fall(920, 700, t, 0.035, 0.09*v);
    else if(art==='tick') this._fall(v===1 ? 1900 : 1420, v===1 ? 1500 : 1100, t, 0.03, 0.11);
    else if(art==='tomT') this._fall(135, 72, t, 0.24, 0.22*v); else if(art==='tomM') this._fall(185, 105, t, 0.2, 0.2*v); else if(art==='tomH') this._fall(250, 150, t, 0.16, 0.18*v);
    else if(art==='becken') this._rausch(t, 0.7, 0.07*v, 'highpass', 5200);
  }
  _bass(m, t, dur){
    const S = this.s, g = this._huelle(t, 0.1, 0.006, dur, this.mix), f = this._filter('lowpass', S.bassTon, S.bassArt==='saege' ? 4 : 0.8, g); f.frequency.setValueAtTime(S.bassTon*1.6, t); f.frequency.exponentialRampToValueAtTime(S.bassTon*0.5, t+dur);
    this._osz(S.bassArt==='saege' ? 'sawtooth' : 'triangle', hz(m), t, dur+0.05, f); if(S.bassArt==='saege') this._osz('sine', hz(m), t, dur+0.05, g);
  }
  _stimme(art, m, t, dur, vol){
    const f = hz(m), beide = g=>{ g.connect(this.hall); return g; }, H = (an,l,v=vol)=>beide(this._huelle(t, v, an, l, this.mix));
    if(art==='twang'){ const l = Math.max(0.28, dur*1.2), g = H(0.004, l), b = this._filter('lowpass', 2600, 3, g); b.frequency.setValueAtTime(3400, t); b.frequency.exponentialRampToValueAtTime(500, t+l*0.7); const o = this._osz('sawtooth', f, t, l+0.05, b); o.frequency.setValueAtTime(f*0.965, t); o.frequency.exponentialRampToValueAtTime(f, t+0.045); this._osz('square', f, t, l+0.05, b, 5); }
    else if(art==='blech'){ const g = H(0.02, Math.max(0.12, dur)), b = this._filter('lowpass', 700, 1.5, g); b.frequency.setValueAtTime(600, t); b.frequency.exponentialRampToValueAtTime(2600, t+0.05); b.frequency.exponentialRampToValueAtTime(1000, t+dur); this._osz('sawtooth', f, t, dur+0.1, b); this._osz('sawtooth', f/2, t, dur+0.1, b, 7); }
    else if(art==='horn'){ const g = H(0.05, dur), b = this._filter('lowpass', 500, 1, g); b.frequency.setValueAtTime(350, t); b.frequency.exponentialRampToValueAtTime(1500, t+0.12); b.frequency.exponentialRampToValueAtTime(600, t+dur); for(const [x,v] of [[1,-6],[1,6],[0.5,0]]) this._osz('sawtooth', f*x, t, dur+0.1, b, v); }
    else if(art==='glocke'){ const l = Math.max(0.5, dur*1.5), g = H(0.003, l); this._osz('sine', f, t, l+0.05, g); this._osz('sine', f*2.76, t, 0.2, this._huelle(t, vol*0.35, 0.002, 0.15, this.mix)); }
    else if(art==='zupf'){ const l = Math.max(0.16, dur*0.9), g = H(0.004, l), b = this._filter('lowpass', 2400, 1, g); b.frequency.setValueAtTime(3000, t); b.frequency.exponentialRampToValueAtTime(700, t+l); this._osz('triangle', f, t, l+0.05, b); this._osz('square', f, t, l+0.05, this._leise(0.25, b)); }
    else if(art==='marimba'){ this._osz('sine', f, t, 0.3, H(0.003, 0.22)); this._osz('sine', f*3.93, t, 0.08, this._huelle(t, vol*0.3, 0.002, 0.05, this.mix)); }
    else if(art==='streicher'){ const g = H(0.008, 0.09), b = this._filter('lowpass', 2300, 0.7, g); for(const v of [-7,7]) this._osz('sawtooth', f, t, 0.13, b, v); }
    else if(art==='stich'){ const g = H(0.004, 0.16), b = this._filter('lowpass', 1900, 2, g); for(const v of [-9,9]) this._osz('sawtooth', f, t, 0.2, b, v); }
    else if(art==='orgel'){ const g = H(0.005, 0.1); this._osz('square', f, t, 0.13, this._filter('lowpass', 1800, 0.7, g)); this._osz('sine', f*2, t, 0.13, g); }
    else { const g = H(0.012, Math.max(0.1, dur)), b = this._filter('lowpass', 2200, 0.7, g); this._osz('square', f, t, dur+0.1, b, -5); this._osz('sawtooth', f, t, dur+0.1, b, 6); }   // akkordeon
  }
  _leise(v, ziel){ const g = this.ctx.createGain(); g.gain.value = v; g.connect(ziel); return g; }
}
