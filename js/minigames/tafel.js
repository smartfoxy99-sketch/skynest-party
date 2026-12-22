// Gemeinsame Punkteanzeige zwischen den Runden.
// Zeigt erst den alten Stand, zählt die neuen Punkte hoch und sortiert dann sichtbar um.
// const t = zeigeTafel({ root, titel, runde, runden, farbe, zeilen:[{ id, name, color, skin, ich, vorher, plus, punkte }], weniger:false, format, einheit }); t.remove();

const CSS = `
.pt{position:absolute;inset:0;z-index:5;display:grid;place-items:center;pointer-events:none;font-family:Rubik,system-ui,sans-serif;color:#f4f7ff;background:radial-gradient(ellipse at 50% 50%,rgba(8,10,34,.62),rgba(8,10,34,.18) 70%,transparent);animation:ptAuf .3s both}
.pt *{box-sizing:border-box}
.pt-karte{position:relative;width:min(94vw,620px);padding:clamp(12px,2.4vh,22px) clamp(12px,2.4vw,24px) clamp(12px,2.2vh,20px);border-radius:28px;background:linear-gradient(165deg,rgba(38,40,96,.95),rgba(12,16,46,.96) 60%);box-shadow:0 24px 70px rgba(4,6,26,.6),inset 0 1px 0 rgba(255,255,255,.18);animation:ptKarte .5s cubic-bezier(.2,1.25,.4,1) both}
.pt-karte::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:2px;background:linear-gradient(120deg,var(--f),rgba(255,255,255,.12) 35%,rgba(255,255,255,.06) 65%,var(--f));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}
.pt-kopf{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:clamp(8px,1.8vh,16px)}
.pt-kopf b{font:900 clamp(17px,3vh,25px)/1.1 Unbounded,Rubik,sans-serif;letter-spacing:.01em}
.pt-kopf small{display:block;margin-top:5px;font:600 13px Rubik,sans-serif;letter-spacing:0;color:rgba(214,224,255,.72)}
.pt-runden{display:flex;align-items:center;gap:6px;flex:none}
.pt-runden i{width:11px;height:11px;border-radius:50%;background:rgba(255,255,255,.16)}
.pt-runden i.fertig{background:var(--f)} .pt-runden i.jetzt{width:28px;border-radius:8px;background:var(--f);box-shadow:0 0 14px var(--f)}
.pt-liste{position:relative;height:calc(var(--n)*(var(--h) + 6px) - 6px)}
.pt{--h:clamp(22px,calc((100vh - 130px)/var(--n) - 6px),52px)}
.pt-zeile{position:absolute;left:0;right:0;top:0;height:var(--h);transform:translateY(calc(var(--p)*(var(--h) + 6px)));transition:transform .65s cubic-bezier(.5,0,.2,1)}
.pt-innen{position:relative;height:100%;display:grid;grid-template-columns:30px var(--h) minmax(0,1fr) auto minmax(54px,auto);align-items:center;gap:clamp(6px,1.4vw,12px);padding:0 14px 0 10px;border-radius:15px;overflow:hidden;background:rgba(255,255,255,.07);animation:ptRein .4s cubic-bezier(.2,1.2,.4,1) both;animation-delay:calc(.12s + var(--i)*.05s)}
.pt-innen::before{content:"";position:absolute;inset:0;transform-origin:left;transform:scaleX(var(--b,0));transition:transform .9s cubic-bezier(.3,.1,.2,1);background:linear-gradient(90deg,color-mix(in srgb,var(--c) 62%,transparent),color-mix(in srgb,var(--c) 24%,transparent));border-radius:15px}
.pt-innen>*{position:relative}
.pt-zeile.ich .pt-innen{box-shadow:inset 0 0 0 2px rgba(255,255,255,.85)}
.pt-platz{font:900 clamp(14px,2.4vh,18px) Unbounded,Rubik,sans-serif;text-align:center;color:rgba(255,255,255,.72)}
.pt-zeile.gold .pt-platz,.pt-zeile.silber .pt-platz,.pt-zeile.bronze .pt-platz{--m:min(28px,calc(var(--h) - 3px));width:var(--m);height:var(--m);line-height:var(--m);border-radius:50%;font-size:14px;color:#2a1c00;background:linear-gradient(160deg,#fff3b0,#ffc21f)}
.pt-zeile.silber .pt-platz{background:linear-gradient(160deg,#fff,#aebbdc);color:#1d2442} .pt-zeile.bronze .pt-platz{background:linear-gradient(160deg,#ffd9b0,#d9803f);color:#2d1300}
.pt-bild{width:calc(var(--h) - 6px);height:calc(var(--h) - 6px);border-radius:12px;display:grid;place-items:center;overflow:hidden;background:color-mix(in srgb,var(--c) 55%,#12183c);font:900 16px Unbounded,Rubik,sans-serif}
.pt-bild img{width:112%;height:112%;object-fit:contain}
.pt-name{display:flex;align-items:center;gap:7px;min-width:0;font-weight:700;font-size:clamp(14px,2.3vh,17px);text-shadow:0 1px 4px rgba(6,8,30,.6)}
.pt-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-name small{flex:none;padding:2px 7px;border-radius:7px;background:#fff;color:#141a40;font-weight:800;font-size:11px;text-shadow:none}
.pt-name u{flex:none;text-decoration:none;font-size:12px;font-weight:800;opacity:0;transition:opacity .3s} .pt-name u.an{opacity:1} .pt-name u.hoch{color:#8dffab} .pt-name u.runter{color:#ff9fb0}
.pt-plus{padding:3px 9px;border-radius:9px;background:rgba(10,14,42,.55);color:#8dffab;font-weight:800;font-size:clamp(12px,2vh,15px);white-space:nowrap;font-variant-numeric:tabular-nums;opacity:0;scale:.5;transition:opacity .2s,scale .3s cubic-bezier(.2,1.8,.4,1)}
.pt-plus.an{opacity:1;scale:1} .pt-plus.leer{color:rgba(226,233,255,.72)}
.pt-punkte{font:900 clamp(16px,2.9vh,22px) Unbounded,Rubik,sans-serif;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;text-shadow:0 1px 5px rgba(6,8,30,.6)}
.pt-punkte small{margin-left:4px;font:700 11px Rubik,sans-serif;opacity:.75}
@keyframes ptAuf{from{opacity:0}} @keyframes ptKarte{from{opacity:0;transform:translateY(26px) scale(.94)}} @keyframes ptRein{from{opacity:0;transform:translateX(-22px)}}
@media (max-width:520px){ .pt-innen{grid-template-columns:28px var(--h) minmax(0,1fr) auto minmax(38px,auto);padding-right:10px} .pt-plus{padding:3px 6px} }
@media (prefers-reduced-motion:reduce){ .pt,.pt *{animation:none!important;transition:none!important} }
`;
const el = (tag, cls, text)=>{ const e = document.createElement(tag); if(cls) e.className = cls; if(text!=null) e.textContent = text; return e; };

/** So lange braucht die Anzeige, bis alles gezählt und sortiert ist (Sekunden). Danach noch kurz stehen lassen. */
export const TAFEL_ZEIT = 4.6;

export function zeigeTafel({ root, titel, runde, runden, farbe='#59d8ff', zeilen, weniger=false, format=v=>String(Math.round(v)), einheit='' }){
  if(!document.getElementById('pt-css')){ const st = el('style'); st.id = 'pt-css'; st.textContent = CSS; document.head.append(st); }
  const n = zeilen.length, sort = k=>[...zeilen].map((z,i)=>({ z, i })).sort((a,b)=>(weniger ? a.z[k]-b.z[k] : b.z[k]-a.z[k]) || a.i-b.i).map(x=>x.z);
  // zeilen kommen schon in der richtigen neuen Reihenfolge (mit den Gleichstand-Regeln des Spiels)
  const neu = [...zeilen], alt = zeilen.every(z=>!z.vorher) ? neu : sort('vorher');
  const max = Math.max(1e-6, ...zeilen.map(z=>z.punkte)), anteil = v=>weniger ? Math.max(0.05, 1 - v/max*0.95) : Math.max(0, v/max);   // langer Balken = gut
  const wrap = el('div', 'pt'); wrap.style.setProperty('--f', farbe); wrap.style.setProperty('--n', n); wrap.setAttribute('role', 'status');
  const karte = el('div', 'pt-karte'), kopf = el('div', 'pt-kopf'), rd = el('div', 'pt-runden'); rd.setAttribute('aria-label', `Runde ${runde} von ${runden}`);
  for(let i=1;i<=runden;i++) rd.append(el('i', i<runde ? 'fertig' : i===runde ? 'jetzt' : ''));
  const text = el('b', '', titel); text.append(el('small', '', `Nach Runde ${runde} von ${runden}${weniger ? ' · weniger ist besser' : ''}`)); kopf.append(text, rd); const liste = el('div', 'pt-liste'); karte.append(kopf, liste); wrap.append(karte);
  const R = zeilen.map(z=>{
    const e = el('div', 'pt-zeile' + (z.ich ? ' ich' : '')), inn = el('div', 'pt-innen'); e.style.setProperty('--c', z.color); e.style.setProperty('--i', alt.indexOf(z)); e.style.setProperty('--p', alt.indexOf(z));
    const platz = el('div', 'pt-platz', alt===neu ? '' : alt.indexOf(z)+1), bild = el('div', 'pt-bild', z.name[0]?.toUpperCase());
    if(z.skin){ const im = new Image(); im.alt = ''; im.onload = ()=>bild.replaceChildren(im); im.src = `skins/thumbs/${z.skin}.webp`; }
    const name = el('div', 'pt-name'), pfeil = el('u'); name.append(el('span', '', z.name)); if(z.ich) name.append(el('small', '', z.ich===true ? 'Du' : z.ich)); name.append(pfeil);
    const plus = el('div', 'pt-plus' + (z.plus && !weniger ? '' : ' leer'), (z.plus>=0 ? '+' : '') + format(z.plus)), pkt = el('div', 'pt-punkte'), zahl = el('span', '', format(z.vorher)); pkt.append(zahl); if(einheit) pkt.append(el('small', '', einheit));
    inn.append(platz, bild, name, plus, pkt); e.append(inn); liste.append(e); inn.style.setProperty('--b', z.vorher ? anteil(z.vorher) : 0);
    return { z, e, inn, platz, pfeil, plus, zahl };
  });
  root.append(wrap);
  // Ablauf: 0,7 s Zugewinn zeigen → ab 1,2 s hochzählen → 2,3 s umsortieren
  const uhren = [], um = (s, f)=>uhren.push(setTimeout(f, s*1000)); let raf = 0, zu = false;
  um(0.7, ()=>R.forEach((r,i)=>uhren.push(setTimeout(()=>r.plus.classList.add('an'), i*50))));
  um(1.2, ()=>{ R.forEach(r=>r.inn.style.setProperty('--b', anteil(r.z.punkte))); const t0 = performance.now();
    const zaehl = ()=>{ if(zu) return; const u = Math.min(1, (performance.now()-t0)/850), k = 1-Math.pow(1-u,3); R.forEach(r=>{ r.zahl.textContent = format(r.z.vorher + (r.z.punkte-r.z.vorher)*k); }); if(u<1) raf = requestAnimationFrame(zaehl); }; zaehl(); });
  um(2.3, ()=>R.forEach(r=>{ const p = neu.indexOf(r.z), d = alt.indexOf(r.z)-p; r.zahl.textContent = format(r.z.punkte); r.e.style.setProperty('--p', p); r.platz.textContent = p+1; if(p<3) r.e.classList.add(['gold','silber','bronze'][p]);
    if(d){ r.pfeil.textContent = (d>0 ? '▲' : '▼') + Math.abs(d); r.pfeil.className = 'an ' + (d>0 ? 'hoch' : 'runter'); if(d>0) r.e.style.zIndex = 2; } }));
  return { el:wrap, remove(){ if(zu) return; zu = true; uhren.forEach(clearTimeout); cancelAnimationFrame(raf); wrap.remove(); } };
}
