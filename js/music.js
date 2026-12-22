// Lobby-Soundtrack: wird live im Browser per Web Audio erzeugt (keine Audiodatei nötig).
// Lustig-hüpfender Teil (A), spannender Teil (B), Bridge (C) – läuft als Endlosschleife.

const BPM = 118;
const STEP = 60 / BPM / 4;           // 16tel
const BAR = 16;
const LAUT = 0.06;                   // Gesamtlautstärke, etwa so laut wie die Minispielmusik. Jan fand 0.55 und 0.3 zu laut (22.12.2026)
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

// Akkorde: [Grundton (MIDI), Terz-Typ] je Takt
const C=[48,'maj'], Am=[45,'min'], F=[41,'maj'], G=[43,'maj'], E=[40,'maj'], Dm=[50-12,'min'];
const SECTIONS = [
  { name:'A',  bars:[C,Am,F,G, C,Am,F,G], lead:'A',  drums:'full',  bass:'bounce', arp:true,  stabs:false, pad:false },
  { name:'B',  bars:[Am,Am,F,E, Am,Am,F,E], lead:null, drums:'tick',  bass:'pulse',  arp:true,  stabs:false, pad:true  },
  { name:'A2', bars:[C,Am,F,G, C,Am,F,G], lead:'A',  drums:'full',  bass:'bounce', arp:true,  stabs:true,  pad:false },
  { name:'C',  bars:[Dm,E,Am,E, F,G,E,E], lead:'C',  drums:'half',  bass:'long',   arp:false, stabs:true,  pad:true  },
];
const TOTAL_BARS = SECTIONS.reduce((n,s)=>n+s.bars.length,0);

// Melodien: je Takt Liste [Schritt, MIDI, Länge in 16teln]
const MEL = {
  A: [
    [[0,72,2],[3,76,1],[4,79,2],[6,76,2],[8,77,1],[10,76,1],[12,74,2],[14,72,2]],
    [[0,69,3],[4,72,1],[6,76,2],[8,74,2],[11,72,1],[12,71,4]],
    [[0,69,1],[2,72,1],[4,77,3],[8,76,1],[10,74,1],[12,72,2],[14,74,2]],
    [[0,74,4],[6,71,1],[8,74,1],[10,79,3],[14,77,2]],
    [[0,76,2],[2,79,2],[4,84,2],[7,83,1],[8,81,2],[10,79,2],[12,76,4]],
    [[0,77,2],[2,76,1],[3,74,1],[4,72,2],[8,69,2],[10,72,2],[12,76,4]],
    [[0,77,2],[3,81,1],[4,84,3],[8,81,1],[10,77,1],[12,74,2],[14,77,2]],
    [[0,79,3],[4,74,1],[6,79,1],[8,83,2],[10,86,6]],
  ],
  C: [
    [[0,74,2],[4,77,2],[8,81,4],[14,80,2]],
    [[0,80,6],[8,76,2],[12,71,4]],
    [[0,72,2],[2,76,2],[4,81,4],[10,79,2],[12,76,4]],
    [[0,80,3],[4,83,3],[8,88,8]],
    [[0,81,2],[4,77,2],[8,72,4]],
    [[0,79,2],[4,83,2],[8,86,4]],
    [[0,88,2],[2,86,2],[4,83,2],[6,80,2],[8,76,4],[12,80,4]],
    [[0,83,16]],
  ],
};

function chordNotes([root, type]){ return [root, root + (type==='min'?3:4), root + 7]; }

export class Music {
  constructor(){ this.ctx=null; this.playing=false; this.volume=0.6; this.enabled=true; this.duckF=1; }

  _init(){
    if(this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if(!Ctx) return;
    const ctx = this.ctx = new Ctx();
    this.master = ctx.createGain(); this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    // Echo-Bus
    this.delay = ctx.createDelay(1); this.delay.delayTime.value = STEP*3;
    const fb = ctx.createGain(); fb.gain.value = 0.32;
    const dlp = ctx.createBiquadFilter(); dlp.type='lowpass'; dlp.frequency.value = 2600;
    this.delay.connect(dlp).connect(fb).connect(this.delay);
    this.delaySend = ctx.createGain(); this.delaySend.gain.value = 0.5;
    this.delaySend.connect(this.delay); dlp.connect(this.master);
    // Rauschen für Drums
    const len = ctx.sampleRate; const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0); for(let i=0;i<len;i++) d[i] = Math.random()*2-1;
    this.noise = buf;
  }

  start(){
    if(!this.enabled) return;
    this._init(); if(!this.ctx) return;
    this.ctx.resume?.();
    if(this.playing) return;
    this.playing = true;
    this.step = 0;
    this.next = this.ctx.currentTime + 0.1;
    this._fade(this.volume*this.duckF, 1.5);
    this.timer = setInterval(()=>this._schedule(), 25);
  }
  stop(){
    if(!this.playing) return;
    this.playing = false;
    this._fade(0, 0.4);
    clearInterval(this.timer);
  }
  setVolume(v){ this.volume = v; if(this.playing) this._fade(v*this.duckF, 0.2); }
  /** Musik leiser machen, z. B. wenn der Sprecher redet (1 = normal). */
  duck(f){ this.duckF = f; if(this.playing) this._fade(this.volume*f, 0.8); }
  setEnabled(on){ this.enabled = on; on ? this.start() : this.stop(); }
  _fade(v, t){ if(!this.ctx) return; const g=this.master.gain, now=this.ctx.currentTime; g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(v*LAUT, now+t); }

  _schedule(){
    const ctx = this.ctx;
    while(this.next < ctx.currentTime + 0.15){
      this._playStep(this.step, this.next);
      this.next += STEP;
      this.step = (this.step + 1) % (TOTAL_BARS*BAR);
    }
  }

  _locate(step){
    let bar = Math.floor(step/BAR);
    for(const s of SECTIONS){ if(bar < s.bars.length) return { sec:s, bar, chord:s.bars[bar] }; bar -= s.bars.length; }
  }

  _playStep(step, t){
    const { sec, bar, chord } = this._locate(step);
    const s = step % BAR;
    const lastBarOfSection = bar === sec.bars.length-1;
    const notes = chordNotes(chord);
    // ---- Drums ----
    if(sec.drums==='full'){
      if(s%4===0) this.kick(t);
      if(s===4||s===12) this.snare(t);
      if(s%2===1) this.hat(t, 0.05); else this.hat(t, 0.025);
      if(lastBarOfSection && s>=12) this.snare(t, 0.5);
    } else if(sec.drums==='tick'){
      if(s===0||s===10) this.kick(t, 0.8);
      this.hat(t, s%4===2?0.06:0.02, true);
      if(lastBarOfSection && s>=8 && s%2===0) this.snare(t, 0.25 + (s-8)*0.06);
    } else if(sec.drums==='half'){
      if(s===0||s===6) this.kick(t);
      if(s===8) this.snare(t);
      if(s%2===0) this.hat(t, 0.035);
      if(lastBarOfSection && s>=8) this.snare(t, 0.35);
    }
    // ---- Bass ----
    const r = notes[0] - 12 + 12;  // Bass-Oktave
    if(sec.bass==='bounce'){
      const pat = [0,null,12,null, 0,null,12,7, 0,null,12,null, 7,null,12,10];
      const n = pat[s]; if(n!==null) this.bass(t, r + n - 12, STEP*1.6, 0.5);
    } else if(sec.bass==='pulse'){
      this.bass(t, r - 12 + (s%8===7?12:0), STEP*0.8, s%4===0?0.55:0.35, 500 + (bar%4)*250 + s*30);
    } else if(sec.bass==='long'){
      if(s===0) this.bass(t, r-12, STEP*7, 0.5);
      if(s===8) this.bass(t, r-12+7, STEP*7, 0.45);
    }
    // ---- Arpeggio ----
    if(sec.arp){
      const up = [0,1,2,1, 2,0,1,2, 0,1,2,1, 2,1,0,2];
      const oct = sec.name==='B' ? 24 + Math.floor((bar%4)/2)*12 : 24;
      if(sec.name!=='B' || s%2===0) this.pluck(t, notes[up[s]] + oct, sec.name==='B'?0.12:0.09);
    }
    // ---- Stabs ----
    if(sec.stabs && (s===0 || s===6 || (s===14 && bar%2===1))) this.brass(t, notes.map(n=>n+12), STEP*(s===14?2:1.5));
    // ---- Pad ----
    if(sec.pad && s===0) this.pad(t, notes.map(n=>n+12), STEP*BAR);
    // ---- Melodie ----
    if(sec.lead){
      const mel = MEL[sec.lead][bar % 8];
      for(const [ms, m, l] of mel) if(ms===s) this.lead(t, m, STEP*l*0.92);
    }
  }

  // ---------- Instrumente ----------
  _env(g, t, a, peak, dur, rel=0.08){
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t+a);
    g.gain.setValueAtTime(peak, t+Math.max(a, dur-rel));
    g.gain.exponentialRampToValueAtTime(0.0001, t+dur+rel);
  }
  kick(t, v=1){
    const c=this.ctx, o=c.createOscillator(), g=c.createGain();
    o.frequency.setValueAtTime(150,t); o.frequency.exponentialRampToValueAtTime(42,t+0.18);
    g.gain.setValueAtTime(0.9*v,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.32);
    o.connect(g).connect(this.master); o.start(t); o.stop(t+0.35);
  }
  snare(t, v=0.6){
    const c=this.ctx, n=c.createBufferSource(); n.buffer=this.noise;
    const f=c.createBiquadFilter(); f.type='bandpass'; f.frequency.value=1800; f.Q.value=0.8;
    const g=c.createGain(); g.gain.setValueAtTime(v*0.7,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.16);
    n.connect(f).connect(g).connect(this.master); n.start(t); n.stop(t+0.2);
    const o=c.createOscillator(), og=c.createGain(); o.type='triangle'; o.frequency.setValueAtTime(220,t); o.frequency.exponentialRampToValueAtTime(140,t+0.08);
    og.gain.setValueAtTime(v*0.5,t); og.gain.exponentialRampToValueAtTime(0.001,t+0.1);
    o.connect(og).connect(this.master); o.start(t); o.stop(t+0.12);
  }
  hat(t, v=0.04, closed=true){
    const c=this.ctx, n=c.createBufferSource(); n.buffer=this.noise;
    const f=c.createBiquadFilter(); f.type='highpass'; f.frequency.value=7500;
    const g=c.createGain(); g.gain.setValueAtTime(v,t); g.gain.exponentialRampToValueAtTime(0.001,t+(closed?0.04:0.2));
    n.connect(f).connect(g).connect(this.master); n.start(t, Math.random()*0.5); n.stop(t+0.25);
  }
  bass(t, midi, dur, v=0.5, cutoff=900){
    const c=this.ctx, o=c.createOscillator(), o2=c.createOscillator(), f=c.createBiquadFilter(), g=c.createGain();
    o.type='sawtooth'; o2.type='square'; o.frequency.value=mtof(midi); o2.frequency.value=mtof(midi)*0.5;
    f.type='lowpass'; f.Q.value=6; f.frequency.setValueAtTime(cutoff*2.2,t); f.frequency.exponentialRampToValueAtTime(cutoff*0.4,t+dur);
    this._env(g,t,0.005,v*0.35,dur,0.05);
    o.connect(f); o2.connect(f); f.connect(g).connect(this.master);
    o.start(t); o2.start(t); o.stop(t+dur+0.1); o2.stop(t+dur+0.1);
  }
  pluck(t, midi, v=0.1){
    const c=this.ctx, o=c.createOscillator(), f=c.createBiquadFilter(), g=c.createGain();
    o.type='square'; o.frequency.value=mtof(midi);
    f.type='lowpass'; f.frequency.setValueAtTime(4200,t); f.frequency.exponentialRampToValueAtTime(600,t+0.15);
    g.gain.setValueAtTime(v,t); g.gain.exponentialRampToValueAtTime(0.001,t+0.18);
    o.connect(f).connect(g); g.connect(this.master); g.connect(this.delaySend);
    o.start(t); o.stop(t+0.2);
  }
  lead(t, midi, dur){
    const c=this.ctx, o=c.createOscillator(), o2=c.createOscillator(), f=c.createBiquadFilter(), g=c.createGain();
    const lfo=c.createOscillator(), lg=c.createGain();
    o.type='square'; o2.type='sawtooth'; o.frequency.value=mtof(midi); o2.frequency.value=mtof(midi)*1.004;
    lfo.frequency.value=5.5; lg.gain.setValueAtTime(0,t); lg.gain.linearRampToValueAtTime(mtof(midi)*0.012,t+Math.min(dur,0.4));
    lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency);
    f.type='lowpass'; f.frequency.value=3200; f.Q.value=2;
    this._env(g,t,0.01,0.11,dur,0.08);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master); g.connect(this.delaySend);
    [o,o2,lfo].forEach(x=>{ x.start(t); x.stop(t+dur+0.15); });
  }
  brass(t, notes, dur){
    const c=this.ctx, f=c.createBiquadFilter(), g=c.createGain();
    f.type='lowpass'; f.Q.value=3; f.frequency.setValueAtTime(600,t); f.frequency.exponentialRampToValueAtTime(3500,t+0.05); f.frequency.exponentialRampToValueAtTime(900,t+dur);
    this._env(g,t,0.02,0.09,dur,0.06);
    f.connect(g).connect(this.master);
    notes.forEach(m=>[-6,6].forEach(det=>{ const o=c.createOscillator(); o.type='sawtooth'; o.frequency.value=mtof(m); o.detune.value=det; o.connect(f); o.start(t); o.stop(t+dur+0.1); }));
  }
  pad(t, notes, dur){
    const c=this.ctx, f=c.createBiquadFilter(), g=c.createGain();
    f.type='lowpass'; f.frequency.setValueAtTime(400,t); f.frequency.linearRampToValueAtTime(1600,t+dur*0.8);
    this._env(g,t,dur*0.3,0.045,dur,0.3);
    f.connect(g); g.connect(this.master); g.connect(this.delaySend);
    notes.forEach(m=>[-9,9].forEach(det=>{ const o=c.createOscillator(); o.type='sawtooth'; o.frequency.value=mtof(m); o.detune.value=det; o.connect(f); o.start(t); o.stop(t+dur+0.4); }));
  }
}
