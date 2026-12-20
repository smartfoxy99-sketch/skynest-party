// Spielstart: baut das Spielbrett, spielt die Intro-Kamerafahrt mit Sprecher und lässt die Spieler
// an den vier Startplätzen erscheinen. Danach bleibt das Spiel vorerst stehen (Spielzüge folgen später).
import * as THREE from 'three';
import { buildBoard, AREAS } from './board.js';
import { createCharacter } from './characters.js';
import { ruleLabel } from './rules.js';

const V = (x,y,z)=>new THREE.Vector3(x,y,z);
const $ = id=>document.getElementById(id);

// Sprecher-Zeilen (ElevenLabs, Stimme „Charlie“) mit gemessener Länge in Sekunden
const LINES = {
  willkommen:  { file:'01_willkommen',  dur:1.8, text:'Willkommen zur Eulenmann-Party!' },
  kuppel:      { file:'02_kuppel',      dur:7.5, text:'Hier, unter der riesigen Glaskuppel, liegt euer Spielbrett. Vier Welten, getrennt von Flüssen und verbunden durch Brücken.' },
  western:     { file:'03_western',     dur:6.2, text:'Im Goldgräber-Canyon herrscht Wildwest-Stimmung: Staub, Kakteen und jede Menge Gold.' },
  grusel:      { file:'04_grusel',      dur:4.6, text:'Im Gruselwald knarzen die Bäume. Und im alten Spukhaus brennt noch Licht.' },
  lullaby:     { file:'05_lullaby',     dur:4.7, text:'Im Lullaby Valley ist alles weich und verträumt. Aber schlaft bloß nicht ein!' },
  vulkan:      { file:'06_vulkan',      dur:3.9, text:'Und am Feuerberg brodelt der Vulkan. Hier wird es richtig heiß!' },
  drehscheibe: { file:'07_drehscheibe', dur:4.4, text:'In der Mitte dreht sich die große Drehscheibe. Sie verbindet alle vier Welten.' },
  start:       { file:'08_start',       dur:5.4, text:'In jeder Ecke warten zwei Startplätze. Alle Spieler auf ihre Positionen. Macht euch bereit!' },
};

/** Startplatz für einen Party-Platz: Spieler 1–4 je ein Gebiet, Spieler 5–8 daneben. */
export function startSpot(slot){ return { area: slot%4, spot: Math.floor(slot/4)%2 }; }

export class Game {
  constructor({ renderer, env, music, getVolume }){
    this.renderer = renderer; this.env = env; this.music = music; this.getVolume = getVolume;
    this.board = null; this.chars = []; this.tags = [];
    this.audio = {};
    this.active = false;
    this.camPos = V(0,0,0); this.camLook = V(0,0,0);
    this.orbit = { yaw:0, pitch:0.55, dist:26, target:V(0,0,0), wantTarget:V(0,0,0), drag:null, auto:true };
    this._bindInput();
  }
  get scene(){ return this.board?.scene; }

  /** Baut beim ersten Mal das Brett (dauert einen Moment). */
  prepare(){
    if(this.board) return;
    this.board = buildBoard(this.renderer, this.env);
    // Strahl, mit dem die Figuren erscheinen
    this.beamGeo = new THREE.CylinderGeometry(1.1,1.1,26,24,1,true); this.beamGeo.translate(0,13,0);
    Object.values(LINES).forEach(l=>{
      const a = new Audio(`audio/intro/${l.file}.mp3`); a.preload = 'auto'; this.audio[l.file] = a;
    });
  }

  start(rules, members){
    this.prepare();
    this.rules = rules; this.members = members;
    this.active = true;
    this._clearChars();
    const sc = this.board.scene;
    this.me = members.find(m=>m.isMe) || members[0];
    members.forEach(m=>{
      const { area, spot } = startSpot(m.slot);
      const pad = this.board.pads[area];
      const c = createCharacter(m.color);
      c.root.position.copy(pad.spots[spot].pos);
      c.root.lookAt(0, c.root.position.y, 0);
      c.setSkin(m.skin);
      sc.add(c.root);
      const tag = document.createElement('div'); tag.className = 'tag'; tag.style.setProperty('--c', m.color);
      tag.textContent = m.name; tag.classList.toggle('you', !!m.isMe); tag.style.opacity = 0;
      $('boardTags').append(tag);
      this.chars.push({ m, c, area, spot, tag, beam:null });
    });
    this._renderHud();
    this.t = 0;
    this.buildTimeline();
    $('boardHud').classList.remove('hidden');
    $('boardHud').classList.toggle('intro', true);
    $('boardMsg').classList.add('hidden');
    if(rules.intro===false) this.skip();
    else this.music?.duck(0.3);
  }

  stop(){
    this.active = false;
    this._stopAudio();
    this.music?.duck(1);
    this._clearChars();
    $('boardHud').classList.add('hidden');
    $('caption').classList.add('hidden');
  }

  _clearChars(){
    this.chars.forEach(ch=>{ ch.c.root.parent?.remove(ch.c.root); ch.tag.remove(); if(ch.beam) ch.beam.parent?.remove(ch.beam); });
    this.chars = [];
  }
  _stopAudio(){ Object.values(this.audio).forEach(a=>{ try{ a.pause(); a.currentTime = 0; }catch(e){} }); }

  // ---------- Intro-Ablauf ----------
  buildTimeline(){
    const keys = [], events = [];
    const key = (t,pos,look)=>keys.push({ t, pos, look });
    const say = (t,id,title,sub)=>events.push({ t, fn:()=>this._say(id,title,sub) });
    const ev = (t,fn)=>events.push({ t, fn });

    // 1) Anflug durch die Stadt auf die Kuppel
    key(0,    V(-300,330,330), V(0,20,0));
    key(5,    V(-160,200,175), V(0,30,0));
    say(0.8, 'willkommen', 'Eulenmann-Party', null);
    say(4.0, 'kuppel', 'Die Glaskuppel', null);
    key(9,    V(-32,92,34),    V(0,30,0));
    // 2) Durch das Oberlicht hinein
    key(11.2, V(-1.5,60,3),    V(0,0,-8));
    key(14,   V(8,36,30),      V(0,0,0));
    // 3) Rundflug über die vier Gebiete
    let t = 14.5;
    const order = [['western',0],['lullaby',1],['grusel',2],['vulkan',3]];
    order.forEach(([id,ai])=>{
      const A = AREAS[ai];
      const C = A.dir.clone().multiplyScalar(33);
      const look = C.clone().lerp(A.landmark,0.55).setY(A.landmark.y*0.5+1.5);
      const dur = Math.max(5.2, LINES[id].dur + 1.2);
      const far = id==='vulkan' ? 1.35 : 1;
      key(t+0.8, C.clone().addScaledVector(A.dir,19*far).addScaledVector(A.perp,-15*far).setY(17*far), look);
      say(t+0.6, id, A.name, null);
      key(t+0.8+dur, C.clone().addScaledVector(A.dir,19*far).addScaledVector(A.perp,15*far).setY(14*far), look);
      t += dur + 2.4;
    });
    // 4) Drehscheibe
    const hubLook = V(0,3,0);
    key(t+0.6, V(Math.cos(-1.1)*16, 9, Math.sin(-1.1)*16), hubLook);
    say(t+0.4, 'drehscheibe', 'Die Drehscheibe', null);
    key(t+6.2, V(Math.cos(0.5)*15, 7, Math.sin(0.5)*15), hubLook);
    t += 7.4;
    // 5) Übersicht – alle erscheinen an ihren Startplätzen
    key(t+1.5, V(7,40,46), V(0,0,4));
    say(t+0.4, 'start', 'Startplätze', null);
    const order2 = [...this.chars].sort((a,b)=>a.m.slot-b.m.slot);
    order2.forEach((ch,i)=>ev(t+1.6+i*0.45, ()=>this._spawn(ch)));
    const tEnd = t + 1.6 + order2.length*0.45 + 2.2;
    key(tEnd, V(6,37,44), V(0,0,4));
    ev(tEnd, ()=>this._endIntro());
    this.keys = keys; this.events = events.sort((a,b)=>a.t-b.t); this.evIdx = 0; this.tEnd = tEnd;
    this.mode = 'intro';
  }

  _say(id, title, sub){
    const l = LINES[id];
    const a = this.audio[l.file];
    if(a){ try{ a.currentTime = 0; a.volume = Math.min(1, this.getVolume()*1.4); a.play().catch(()=>{}); }catch(e){} }
    const cap = $('caption');
    cap.querySelector('b').textContent = title || '';
    cap.querySelector('span').textContent = sub || l.text;
    cap.classList.remove('hidden');
    cap.style.animation = 'none'; void cap.offsetWidth; cap.style.animation = '';
    clearTimeout(this._capTimer);
    this._capTimer = setTimeout(()=>cap.classList.add('hidden'), (l.dur+0.8)*1000);
  }

  _spawn(ch){
    if(ch.spawned) return;
    ch.spawned = true;
    ch.c.show();
    const mat = new THREE.MeshBasicMaterial({ color:new THREE.Color(ch.m.color).multiplyScalar(1.1), transparent:true, opacity:0.0, blending:THREE.AdditiveBlending, depthWrite:false, side:THREE.DoubleSide });
    const beam = new THREE.Mesh(this.beamGeo, mat);
    beam.position.copy(ch.c.root.position);
    beam.userData.life = 0;
    this.board.scene.add(beam);
    ch.beam = beam;
    this.board.pads[ch.area].spots[ch.spot].circle.material.color.set(ch.m.color).multiplyScalar(2);
  }

  _endIntro(){
    this.mode = 'free';
    this.chars.forEach(ch=>this._spawn(ch));
    $('boardHud').classList.remove('intro');
    // Kamera schaut auf die eigene Figur
    const mine = this.chars.find(ch=>ch.m.isMe) || this.chars[0];
    this.focusMine(mine, true);
    const A = AREAS[mine?.area ?? 0];
    $('boardMsgArea').textContent = A.name;
    $('boardMsgArea').style.color = A.color;
    $('boardMsg').classList.remove('hidden');
    this.music?.duck(1);
  }

  skip(){
    if(this.mode!=='intro') return;
    this._stopAudio();
    $('caption').classList.add('hidden');
    this.evIdx = this.events.length;
    this.t = this.tEnd;
    this._endIntro();
    this.camPos.copy(this.orbitPos()); this.camLook.copy(this.orbit.target);
  }

  replay(){
    this.chars.forEach(ch=>{ ch.spawned=false; ch.c.hide(); ch.tag.style.opacity=0; const pad=this.board.pads[ch.area].spots[ch.spot]; pad.circle.material.color.set(AREAS[ch.area].color).multiplyScalar(2); });
    this.t = 0; this.buildTimeline();
    $('boardHud').classList.add('intro'); $('boardMsg').classList.add('hidden');
    this.music?.duck(0.3);
  }

  focusMine(ch, instant){
    const o = this.orbit;
    if(ch){
      const A = AREAS[ch.area];
      o.wantTarget.copy(A.start).setY(A.start.y+1.2);
      o.yaw = Math.atan2(-A.dir.x, -A.dir.z) + 0.3; o.pitch = 0.38; o.dist = 15;
      this.view = 'mine';
    } else {
      o.wantTarget.set(0,0,0); o.yaw = 0.0; o.pitch = 0.8; o.dist = 60;
      this.view = 'all';
    }
    if(instant) o.target.copy(o.wantTarget);
    $('btnView').textContent = this.view==='mine' ? 'Ganzes Brett' : 'Meine Figur';
  }
  toggleView(){ if(this.mode!=='free') return; this.focusMine(this.view==='mine' ? null : (this.chars.find(c=>c.m.isMe)||this.chars[0])); }

  orbitPos(){
    const o = this.orbit;
    return V(o.target.x + Math.sin(o.yaw)*Math.cos(o.pitch)*o.dist, o.target.y + Math.sin(o.pitch)*o.dist, o.target.z + Math.cos(o.yaw)*Math.cos(o.pitch)*o.dist);
  }

  _bindInput(){
    const cv = document.getElementById('scene');
    cv.addEventListener('pointerdown', e=>{ if(!this.active || this.mode!=='free') return; this.orbit.drag = { x:e.clientX, y:e.clientY, yaw:this.orbit.yaw, pitch:this.orbit.pitch }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e=>{ const d=this.orbit.drag; if(!d) return; this.orbit.yaw = d.yaw - (e.clientX-d.x)*0.006; this.orbit.pitch = THREE.MathUtils.clamp(d.pitch + (e.clientY-d.y)*0.004, 0.12, 1.35); });
    const end = ()=>{ this.orbit.drag = null; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('wheel', e=>{ if(!this.active || this.mode!=='free') return; e.preventDefault(); this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist*(1+Math.sign(e.deltaY)*0.1), 8, 62); }, { passive:false });
  }

  // Kamera-Position aus den Keyframes (Hermite-Spline, zeitlich gleichmäßig)
  _sample(t, out, which){
    const k = this.keys;
    if(t<=k[0].t) return out.copy(k[0][which]);
    if(t>=k[k.length-1].t) return out.copy(k[k.length-1][which]);
    let i = 0; while(i<k.length-2 && t>k[i+1].t) i++;
    const a=k[i], b=k[i+1], dt=b.t-a.t, u=(t-a.t)/dt;
    const tan = j=>{ const p=k[Math.max(0,j-1)], n=k[Math.min(k.length-1,j+1)]; if(n.t===p.t) return V(0,0,0); return n[which].clone().sub(p[which]).multiplyScalar(dt/(n.t-p.t)); };
    const m0 = tan(i), m1 = tan(i+1);
    const u2=u*u, u3=u2*u;
    out.set(0,0,0)
      .addScaledVector(a[which], 2*u3-3*u2+1)
      .addScaledVector(m0, u3-2*u2+u)
      .addScaledVector(b[which], -2*u3+3*u2)
      .addScaledVector(m1, u3-u2);
    return out;
  }

  update(t, dt, camera){
    if(!this.active) return;
    this.board.update(t, dt);
    const sc = this.board.scene;
    if(this.mode==='intro'){
      this.t += dt;
      while(this.evIdx<this.events.length && this.events[this.evIdx].t<=this.t){ this.events[this.evIdx++].fn(); }
      if(this.mode==='intro'){
        this._sample(this.t, this.camPos, 'pos');
        this._sample(this.t, this.camLook, 'look');
        camera.position.copy(this.camPos); camera.lookAt(this.camLook);
      }
      const f = camera.aspect<1 ? 78 : 55;
      if(Math.abs(camera.fov-f)>0.01){ camera.fov = f; camera.updateProjectionMatrix(); }
    }
    if(this.mode==='free'){
      const o = this.orbit;
      if(!o.drag) o.yaw += dt*0.04;
      const k = 1-Math.exp(-dt*3);
      o.target.lerp(o.wantTarget, k);
      this.camPos.lerp(this.orbitPos(), k);
      this.camLook.lerp(o.target, k);
      camera.position.copy(this.camPos); camera.lookAt(this.camLook);
      const f = camera.aspect<1 ? 72 : 50;
      if(Math.abs(camera.fov-f)>0.01){ camera.fov += (f-camera.fov)*k; camera.updateProjectionMatrix(); }
    }
    // Figuren & Strahlen
    const v = new THREE.Vector3();
    this.chars.forEach(ch=>{
      ch.c.update(t, dt);
      ch.c.root.lookAt(this.mode==='free' ? v.set(camera.position.x, ch.c.root.position.y, camera.position.z) : v.set(0, ch.c.root.position.y, 0));
      if(ch.beam){
        const L = ch.beam.userData.life += dt;
        ch.beam.material.opacity = L<0.25 ? L/0.25*0.55 : Math.max(0, 0.55 - (L-0.25)*0.45);
        ch.beam.scale.set(1+L*0.3, 1, 1+L*0.3);
        if(L>1.6){ sc.remove(ch.beam); ch.beam.material.dispose(); ch.beam = null; }
      }
      // Namensschild
      if(ch.spawned){
        v.copy(ch.c.root.position).setY(ch.c.root.position.y+2.35).project(camera);
        const vis = v.z<1 && Math.abs(v.x)<1.2 && Math.abs(v.y)<1.2;
        ch.tag.style.left = ((v.x+1)/2*innerWidth)+'px';
        ch.tag.style.top = ((1-v.y)/2*innerHeight)+'px';
        ch.tag.style.opacity = vis ? 1 : 0;
      }
    });
  }

  _renderHud(){
    const r = this.rules;
    $('hudRound').textContent = `Runde 1 / ${r.rounds}`;
    const chips = $('hudRules'); chips.innerHTML = '';
    [['dice',r.dice],['difficulty',r.difficulty],['mode',r.mode],['coins',r.coins+'']].forEach(([k,v])=>{
      const li = document.createElement('li');
      li.textContent = k==='coins' ? `${r.coins} Münzen` : ruleLabel(k, v);
      chips.append(li);
    });
    const ul = $('hudPlayers'); ul.innerHTML = '';
    this.members.forEach(m=>{
      const { area } = startSpot(m.slot);
      const li = document.createElement('li');
      const dot = document.createElement('i'); dot.style.background = m.color; dot.style.color = m.color;
      const name = document.createElement('span'); name.textContent = m.name + (m.isMe?' (du)':'');
      const where = document.createElement('small'); where.textContent = AREAS[area].short; where.style.color = AREAS[area].color;
      li.append(dot,name,where); ul.append(li);
    });
  }
}
