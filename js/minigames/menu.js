// Zusätze für das Startmenü der Testseiten: Skin-Bilder, Lautstärke, Liste der Neuerungen zum An- und Ausschalten.
// Aufruf am Ende von renderSetup(): erweiterteMenue({ spiel:'kartoffel', settings })
import { NEUERUNGEN, neu, setNeu } from './neu.js';
import { SKINS } from '../skins.js';

const CSS = `
#setup{place-items:start center!important}
#setup .card{margin:auto 0;width:min(94vw,520px)!important}
#setup .skins.bilder{grid-template-columns:repeat(auto-fill,minmax(74px,1fr))}
#setup .skins.bilder button{display:grid;justify-items:center;gap:2px;padding:5px 3px 6px;font-size:11px;line-height:1.1}
#setup .skins.bilder img{width:52px;height:52px;object-fit:contain;display:block}
#neuBox{margin-top:12px;border:1px solid var(--line);border-radius:14px;background:rgba(255,255,255,.04)}
#neuBox summary{padding:11px 14px;font-weight:700;font-size:14px;cursor:pointer}
#neuBox summary span{font-weight:500;color:var(--dim);font-size:12px}
#neuBox label{display:grid;grid-template-columns:auto 34px 1fr;gap:8px;align-items:start;padding:8px 14px;border-top:1px solid var(--line);cursor:pointer;font-size:13px;line-height:1.35}
#neuBox input{width:18px;height:18px;margin:0;accent-color:#ffb23f}
#neuBox b.nr{color:#ffd23f} #neuBox div b{display:block} #neuBox div span{color:var(--dim)}
#neuBox label.aus div{opacity:.45}
`;
const TON = [[0,'Aus'],[30,'Leise'],[60,'Normal'],[100,'Laut']];
let offen = false;

export function erweiterteMenue({ spiel, settings }){
  if(!document.getElementById('menu-css')){ const st = document.createElement('style'); st.id = 'menu-css'; st.textContent = CSS; document.head.append(st); }
  const form = document.getElementById('setupForm'), skins = document.getElementById('skinGrid');
  // Skin-Bilder (A2)
  skins.classList.toggle('bilder', neu('A2'));
  if(neu('A2')) [...skins.children].forEach((b,i)=>{ const s = SKINS[i]; if(!s) return; const im = new Image(); im.alt = ''; im.src = `skins/thumbs/${s.id}.webp`; im.onerror = ()=>im.remove(); b.prepend(im); });
  // Lautstärke (A5)
  let ton = document.getElementById('tonRow');
  if(!ton){ ton = document.createElement('div'); ton.id = 'tonRow'; ton.className = 'row'; form.querySelector('.skinrow').before(ton); }
  ton.style.display = neu('A5') ? '' : 'none';
  const tb = document.createElement('b'); tb.textContent = 'Lautstärke'; const seg = document.createElement('div'); seg.className = 'seg';
  const jetzt = TON.reduce((a,b)=>Math.abs(b[0]-settings.volume)<Math.abs(a[0]-settings.volume) ? b : a)[0];
  TON.forEach(([v,label])=>{ const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', v===jetzt);
    b.addEventListener('click', ()=>{ settings.volume = v; try{ localStorage.setItem('skynest-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('skynest-settings')||'{}'), volume:v })); }catch(e){} tonMarkieren(settings); }); seg.append(b); });
  ton.replaceChildren(tb, seg);
  // Neuerungen
  let box = document.getElementById('neuBox');
  if(!box){ box = document.createElement('details'); box.id = 'neuBox'; box.addEventListener('toggle', ()=>{ offen = box.open; }); form.querySelector('.go').after(box); }
  const liste = NEUERUNGEN.filter(n=>n.an!==false && (n.spiel===spiel || n.spiel==='alle')).sort((a,b)=>(a.spiel==='alle')-(b.spiel==='alle'));
  const sum = document.createElement('summary'); sum.textContent = `✨ Neu in diesem Spiel (${liste.length}) `;
  const hint = document.createElement('span'); hint.textContent = 'antippen zum Testen, einzeln abschaltbar'; sum.append(hint);
  box.replaceChildren(sum, ...liste.map(n=>{
    const l = document.createElement('label'); l.classList.toggle('aus', !neu(n.id));
    const i = document.createElement('input'); i.type = 'checkbox'; i.checked = neu(n.id);
    i.addEventListener('change', ()=>{ setNeu(n.id, i.checked); l.classList.toggle('aus', !i.checked); if(n.id==='A2' || n.id==='A5') document.dispatchEvent(new Event('neu-geaendert')); });
    const nr = document.createElement('b'); nr.className = 'nr'; nr.textContent = n.id;
    const d = document.createElement('div'); const t = document.createElement('b'); t.textContent = n.titel; const x = document.createElement('span'); x.textContent = n.text; d.append(t, x);
    l.append(i, nr, d); return l;
  }));
  box.open = offen;
}
function tonMarkieren(settings){
  document.querySelectorAll('#tonRow button').forEach((b,i)=>b.setAttribute('aria-pressed', TON[i][0]===settings.volume));
}
