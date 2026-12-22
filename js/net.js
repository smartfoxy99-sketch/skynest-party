// Multiplayer per Party-Code. Läuft Peer-to-Peer (WebRTC) über PeerJS:
// Der Host erstellt die Party, alle anderen verbinden sich mit ihm. Kein eigener Server nötig.
// Der Host ist die einzige Quelle der Wahrheit: Er vergibt Plätze und schickt die Liste an alle.

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PREFIX = 'skynest-party-v1-';
export const MAX_PLAYERS = 8;
export const COLORS = ['#ffcc33','#3fd0ff','#ff5fa2','#7cff6b','#b18cff','#ff8a3d','#4ef2c8','#ff4d5e'];
import { SKINS, SKIN_IDS } from './skins.js';
export const cleanSkin = s => SKIN_IDS.has(s) ? s : SKINS[0].id;
const randomSkin = () => SKINS[(Math.random()*SKINS.length)|0].id;
const BOT_NAMES = ['NeoFuchs','Pixelbär','Zappy','Mira','Kobo','Luma','Eulenmann','Blip'];

export function randomCode(){ let s=''; for(let i=0;i<5;i++) s+=ALPHABET[(Math.random()*ALPHABET.length)|0]; return s; }
export function cleanCode(c){ return String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5); }
export const cleanName = n => String(n||'').replace(/[\u0000-\u001f<>]/g,'').trim().slice(0,16) || 'Spieler';

function peerOptions(){
  // ?peerhost=localhost:9000 erlaubt einen eigenen PeerJS-Server (zum Testen)
  const ph = new URLSearchParams(location.search).get('peerhost');
  if(!ph) return { debug:0 };
  const [host, port] = ph.split(':');
  return { host, port:+port||443, path:'/', secure: location.protocol==='https:' && host!=='localhost', debug:0 };
}

/**
 * Party-Verbindung.
 * events: onState(members, info), onStart(), onStatus(text), onError(text)
 *         onMinispiel(vonId, msg): Nachrichten der Minispiele (t beginnt mit „mg-“) · onWeg(id): Mitspieler ist weg (nur Host)
 * members: [{id, name, color, slot, bot, isMe, host}]
 */
export class Party {
  constructor(events){
    this.ev = events;
    this.peer = null; this.code = null; this.isHost = false;
    this.conns = new Map();     // Host: peerId -> conn
    this.hostConn = null;       // Client: Verbindung zum Host
    this.members = [];
    this.myId = null; this.myName = 'Spieler'; this.mySkin = SKINS[0].id;
    this.online = false;
  }
  get available(){ return typeof window.peerjs?.Peer === 'function'; }

  _newPeer(id){
    return new Promise((resolve, reject)=>{
      const p = id ? new window.peerjs.Peer(id, peerOptions()) : new window.peerjs.Peer(peerOptions());
      const t = setTimeout(()=>{ reject(new Error('timeout')); try{p.destroy();}catch(e){} }, 15000);
      p.on('open', ()=>{ clearTimeout(t); resolve(p); });
      p.on('error', e=>{ clearTimeout(t); reject(e); });
    });
  }

  async leave(){
    try{ this.hostConn?.close(); }catch(e){}
    this.conns.forEach(c=>{ try{c.close();}catch(e){} });
    this.conns.clear(); this.hostConn=null;
    try{ this.peer?.destroy(); }catch(e){}
    this.peer=null; this.code=null; this.isHost=false; this.online=false;
  }

  // ---------- Host ----------
  async host(name, skin){
    await this.leave();
    this.myName = cleanName(name); this.mySkin = cleanSkin(skin);
    this.isHost = true;
    this.members = [];
    if(!this.available) return this._offline('Online-Modus nicht verfügbar – du spielst offline.');
    for(let i=0;i<4;i++){
      const code = randomCode();
      try{
        this.peer = await this._newPeer(PREFIX+code);
        this.code = code; break;
      }catch(e){
        if(e?.type!=='unavailable-id'){ return this._offline('Keine Verbindung zum Party-Server – du spielst offline.'); }
      }
    }
    if(!this.peer) return this._offline('Party konnte nicht erstellt werden.');
    this.online = true;
    this.myId = this.peer.id;
    this.members = [{ id:this.myId, name:this.myName, skin:this.mySkin, slot:0, bot:false, host:true }];
    this.peer.on('connection', conn=>this._onClient(conn));
    this.peer.on('disconnected', ()=>{ try{ this.peer.reconnect(); }catch(e){} });
    this._broadcast();
    return this.code;
  }

  _offline(msg){
    this.online = false; this.code = null; this.isHost = true;
    this.myId = 'local';
    this.members = [{ id:'local', name:this.myName, skin:this.mySkin, slot:0, bot:false, host:true }];
    this.ev.onStatus?.(msg);
    this._emitState();
    return null;
  }

  _freeSlot(){ for(let s=0;s<MAX_PLAYERS;s++) if(!this.members.some(m=>m.slot===s)) return s; return -1; }

  _onClient(conn){
    conn.on('data', msg=>{
      if(!msg || typeof msg!=='object') return;
      if(msg.t==='hello'){
        if(this.members.some(m=>m.id===conn.peer)) return;
        // Ist die Party voll, fliegt zuerst ein Bot raus
        if(this.members.length>=MAX_PLAYERS){
          const bot = [...this.members].reverse().find(m=>m.bot);
          if(bot) this.members = this.members.filter(m=>m!==bot);
          else { conn.send({t:'full'}); setTimeout(()=>conn.close(),300); return; }
        }
        this.conns.set(conn.peer, conn);
        this.members.push({ id:conn.peer, name:cleanName(msg.name), skin:cleanSkin(msg.skin), slot:this._freeSlot(), bot:false, host:false });
        this._broadcast();
      } else if(msg.t==='skin'){
        const m = this.members.find(m=>m.id===conn.peer); if(m){ m.skin=cleanSkin(msg.skin); this._broadcast(); }
      } else if(msg.t==='name'){
        const m = this.members.find(m=>m.id===conn.peer); if(m){ m.name=cleanName(msg.name); this._broadcast(); }
      } else if(typeof msg.t==='string' && msg.t.startsWith('mg-') && this.conns.get(conn.peer)===conn) this.ev.onMinispiel?.(conn.peer, msg);
    });
    const drop = ()=>{ if(!this.conns.has(conn.peer)) return; this.conns.delete(conn.peer); this.members=this.members.filter(m=>m.id!==conn.peer); this.ev.onWeg?.(conn.peer); this._broadcast(); };
    conn.on('close', drop); conn.on('error', drop);
  }

  addBot(){
    if(!this.isHost || this.members.length>=MAX_PLAYERS) return;
    const used = new Set(this.members.map(m=>m.name));
    const name = BOT_NAMES.find(n=>!used.has(n)) || 'Bot';
    this.members.push({ id:'bot-'+Math.random().toString(36).slice(2,8), name, skin:randomSkin(), slot:this._freeSlot(), bot:true, host:false });
    this._broadcast();
  }
  removeBot(){
    if(!this.isHost) return;
    const bot = [...this.members].reverse().find(m=>m.bot);
    if(bot){ this.members = this.members.filter(m=>m!==bot); this._broadcast(); }
  }
  setName(name){
    this.myName = cleanName(name);
    if(this.isHost){ const me=this.members.find(m=>m.id===this.myId); if(me){ me.name=this.myName; this._broadcast(); } }
    else this.hostConn?.send({t:'name', name:this.myName});
  }
  setSkin(skin){
    this.mySkin = cleanSkin(skin);
    if(this.isHost){ const me=this.members.find(m=>m.id===this.myId); if(me){ me.skin=this.mySkin; this._broadcast(); } }
    else this.hostConn?.send({t:'skin', skin:this.mySkin});
  }
  startGame(rules){
    if(!this.isHost) return;
    this.conns.forEach(c=>{ try{ c.send({t:'start', rules}); }catch(e){} });
    this.ev.onStart?.(rules);
  }
  backToLobby(){
    if(!this.isHost) return;
    this.conns.forEach(c=>{ try{ c.send({t:'lobby'}); }catch(e){} });
    this.ev.onLobby?.();
  }

  /** Minispiel-Nachricht: vom Host an alle (oder nur an eine id), von allen anderen an den Host */
  sende(msg, an=null){
    const ziele = this.isHost ? (an ? [this.conns.get(an)] : [...this.conns.values()]) : [this.hostConn];
    for(const c of ziele) try{ c?.send(msg); }catch(e){}
  }

  _broadcast(){
    const list = this.members.map(({id,name,skin,slot,bot,host})=>({id,name,skin,slot,bot,host}));
    this.conns.forEach(c=>{ try{ c.send({t:'state', members:list, code:this.code}); }catch(e){} });
    this._emitState();
  }

  _emitState(){
    const out = this.members
      .filter(m=>m.slot>=0 && m.slot<MAX_PLAYERS)
      .map(m=>({ ...m, color:COLORS[m.slot], isMe:m.id===this.myId }))
      .sort((a,b)=>a.slot-b.slot);
    this.ev.onState?.(out, { code:this.code, isHost:this.isHost, online:this.online });
  }

  // ---------- Client ----------
  async join(code, name, skin){
    code = cleanCode(code);
    if(code.length!==5) throw new Error('Der Code hat 5 Zeichen.');
    if(!this.available) throw new Error('Online-Modus ist hier nicht verfügbar.');
    await this.leave();
    this.myName = cleanName(name); this.mySkin = cleanSkin(skin);
    try{ this.peer = await this._newPeer(); }
    catch(e){ throw new Error('Keine Verbindung zum Party-Server.'); }
    this.myId = this.peer.id;
    const conn = this.peer.connect(PREFIX+code, { reliable:true });
    await new Promise((resolve, reject)=>{
      const t = setTimeout(()=>reject(new Error('Party nicht gefunden. Stimmt der Code?')), 15000);
      this.peer.on('error', e=>{ console.warn('Party-Fehler:', e?.type, e?.message); if(e?.type==='peer-unavailable'){ clearTimeout(t); reject(new Error('Party nicht gefunden. Stimmt der Code?')); } });
      conn.on('open', ()=>{ clearTimeout(t); resolve(); });
      conn.on('error', e=>console.warn('Verbindungsfehler:', e?.type, e?.message));
    }).catch(async e=>{ await this.leave(); throw e; });
    this.hostConn = conn; this.code = code; this.isHost = false; this.online = true;
    conn.on('data', msg=>{
      if(!msg || typeof msg!=='object') return;
      if(msg.t==='state' && Array.isArray(msg.members)){
        this.members = msg.members.slice(0,MAX_PLAYERS).map(m=>({ id:String(m.id), name:cleanName(m.name), skin:cleanSkin(m.skin), slot:Math.max(0,Math.min(7,m.slot|0)), bot:!!m.bot, host:!!m.host }));
        this._emitState();
      } else if(msg.t==='start'){ this.ev.onStart?.(msg.rules); }
      else if(msg.t==='lobby'){ this.ev.onLobby?.(); }
      else if(typeof msg.t==='string' && msg.t.startsWith('mg-')) this.ev.onMinispiel?.(conn.peer, msg);
      else if(msg.t==='full'){ this.ev.onError?.('Die Party ist voll.'); }
    });
    conn.on('close', ()=>{ if(this.hostConn===conn){ this.ev.onError?.('Die Verbindung zur Party wurde beendet.'); this.ev.onHostLost?.(); } });
    conn.send({ t:'hello', name:this.myName, skin:this.mySkin });
    return code;
  }
}
