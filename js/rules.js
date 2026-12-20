// Spielregeln, die der Host vor dem Start festlegt (wird an alle in der Party geschickt).
export const RULE_DEFS = [
  { key:'rounds', label:'Runden', options:[[10,'10'],[15,'15'],[20,'20'],[25,'25'],[30,'30']], def:15 },
  { key:'dice', label:'Würfel', hint:'Wie viel pro Zug gewürfelt wird', options:[['d6','1 Würfel · 1–6'],['2d6','2 Würfel · 2–12'],['d10','Turbo · 1–10']], def:'d6' },
  { key:'difficulty', label:'Schwierigkeit', hint:'Wie gut die Bots spielen', options:[['easy','Leicht'],['normal','Normal'],['hard','Schwer'],['pro','Profi']], def:'normal' },
  { key:'mode', label:'Spielmodus', hint:'Bei Teams spielen die zwei zusammen, die im selben Gebiet starten', options:[['solo','Jeder gegen jeden'],['teams','2er-Teams']], def:'solo' },
  { key:'coins', label:'Startmünzen', options:[[0,'0'],[10,'10'],[20,'20']], def:10 },
  { key:'events', label:'Ereignisfelder', options:[['few','Wenige'],['normal','Normal'],['many','Viele']], def:'normal' },
  { key:'bonus', label:'Bonussterne am Ende', options:[[true,'An'],[false,'Aus']], def:true },
  { key:'advantage', label:'Startvorteil', options:[], def:null, empty:'Noch keine Vorteile – kommt später' },
  { key:'intro', label:'Intro-Kamerafahrt', options:[[true,'An'],[false,'Aus']], def:true },
];

export function defaultRules(){ return Object.fromEntries(RULE_DEFS.map(d=>[d.key, d.def])); }

/** Nimmt nur erlaubte Werte an (wichtig für Daten, die über das Netz kommen). */
export function cleanRules(r){
  const out = defaultRules();
  if(!r || typeof r!=='object') return out;
  RULE_DEFS.forEach(d=>{ if(d.options.some(([v])=>v===r[d.key])) out[d.key] = r[d.key]; });
  return out;
}

export function ruleLabel(key, value){
  const d = RULE_DEFS.find(d=>d.key===key);
  return d?.options.find(([v])=>v===value)?.[1] ?? '';
}
