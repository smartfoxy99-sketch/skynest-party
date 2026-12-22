// Eigene Rechenfunktionen für den Online-Modus. sin, exp & Co. liefern je nach Browser in der letzten Stelle
// andere Werte. Im Gleichschritt (netz.js) würde sich das aufschaukeln, deshalb hier Fassungen, die nur
// + - * / und Wurzel benutzen. Die sind in jedem Browser bis aufs letzte Bit gleich.
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);      // Little Endian: u32[1] = obere Hälfte
const PI = Math.PI, PI2 = PI/2, { floor, round, abs, sqrt } = Math;
const P1 = 1.57079632673412561417, P2 = 6.07710050650619224932e-11;      // π/2 in zwei Teilen
const LN2H = 6.93147180369123816490e-01, LN2L = 1.90821492927058770002e-10, LN2 = 0.6931471805599453;

const kSin = x=>{ const z = x*x; return x + x*z*(-1.66666666666666324348e-01+z*(8.33333333332248946124e-03+z*(-1.98412698298579493134e-04+z*(2.75573137070700676789e-06+z*(-2.50507602534068634195e-08+z*1.58969099521155010221e-10))))); };
const kCos = x=>{ const z = x*x; return 1 - (z*0.5 - z*z*(4.16666666666666019037e-02+z*(-1.38888888888741095749e-03+z*(2.48015872894767294178e-05+z*(-2.75573143513906633035e-07+z*(2.08757232129817482790e-09-z*1.13596475577881948265e-11)))))); };
const dreh = (x, plus)=>{
  if(!Number.isFinite(x)) return NaN;
  const n = round(x/PI2), r = (x - n*P1) - n*P2, q = (((n+plus)%4)+4)%4;
  return q===0 ? kSin(r) : q===1 ? kCos(r) : q===2 ? -kSin(r) : -kCos(r);
};
export const sin = x=>dreh(+x, 0), cos = x=>dreh(+x, 1), tan = x=>sin(x)/cos(x);

const AT = [3.33333333333329318027e-01,-1.99999999998764832476e-01,1.42857142725034663711e-01,-1.11111104054623557880e-01,9.09088713343650656196e-02,-7.69187620504482999495e-02,6.66107313738753120669e-02,-5.83357013379057348645e-02,4.97687799461593236017e-02,-3.65315727442169155270e-02,1.62858201153657823623e-02];
export function atan(x){
  x = +x; if(x!==x) return x; const neg = x<0; let a = neg ? -x : x, basis = 0;
  if(a>2.4375){ basis = PI2; a = a===Infinity ? 0 : -1/a; }
  else if(a>1.1875){ basis = 0.982793723247329054082; a = (a-1.5)/(1+1.5*a); }
  else if(a>0.6875){ basis = 0.785398163397448278999; a = (a-1)/(a+1); }
  else if(a>0.4375){ basis = 0.463647609000806093515; a = (2*a-1)/(2+a); }
  const z = a*a; let s = 0; for(let i=10;i>=0;i--) s = AT[i]+z*s;
  const r = basis + (a - a*z*s); return neg ? -r : r;
}
export function atan2(y, x){
  y = +y; x = +x; if(x!==x || y!==y) return NaN;
  if(y===0) return x>0 || Object.is(x, 0) ? y : (Object.is(y, -0) ? -PI : PI);
  if(x===0) return y>0 ? PI2 : -PI2;
  const a = atan(abs(y/x)), r = x>0 ? a : PI-a; return y>0 ? r : -r;
}
export const asin = x=>{ x = +x; return abs(x)>1 ? NaN : abs(x)===1 ? x*PI2 : atan(x/sqrt((1-x)*(1+x))); };
export const acos = x=>{ x = +x; return abs(x)>1 ? NaN : x===-1 ? PI : 2*atan(sqrt((1-x)/(1+x))); };

const zwei = k=>{ u32[0] = 0; u32[1] = (k+1023)<<20; return f64[0]; };   // 2^k, k von -1022 bis 1023
export function exp(x){
  x = +x; if(x!==x) return x; if(x>709.78) return Infinity; if(x<-708) return 0;
  const k = round(x/LN2), r = (x - k*LN2H) - k*LN2L; let s = 1; for(let i=14;i>0;i--) s = 1 + r*s/i;
  return k>1023 ? s*2*zwei(k-1) : s*zwei(k);
}
export function log(x){
  x = +x; if(x!==x || x<0) return NaN; if(x===0) return -Infinity; if(x===Infinity) return x;
  let e = 0; if(x<2.3e-308){ x *= 18014398509481984; e = -54; }
  f64[0] = x; e += ((u32[1]>>>20)&2047)-1023; u32[1] = (u32[1]&0xfffff)|(1023<<20); let m = f64[0];
  if(m>1.4142135623730951){ m /= 2; e++; }
  const s = (m-1)/(m+1), z = s*s; let t = 0; for(let i=23;i>0;i-=2) t = 1/i + z*t;
  return e*LN2H + (2*s*t + e*LN2L);
}
export function pow(a, b){
  a = +a; b = +b; if(b===0) return 1; if(a!==a || b!==b) return NaN;
  if(floor(b)===b && abs(b)<=64){ let r = 1, n = abs(b), q = a; while(n){ if(n&1) r *= q; q *= q; n >>= 1; } return b<0 ? 1/r : r; }
  if(b===0.5) return sqrt(a); if(a===0) return b>0 ? 0 : Infinity; if(a<0) return floor(b)===b ? (b%2 ? -1 : 1)*exp(b*log(-a)) : NaN;
  return exp(b*log(a));
}
export const hypot = (...l)=>{ let s = 0; for(const v of l) s += v*v; return sqrt(s); };
export const log2 = x=>log(x)/LN2, log10 = x=>log(x)/2.302585092994046, cbrt = x=>x<0 ? -pow(-x, 1/3) : pow(x, 1/3);
export const sinh = x=>(exp(x)-exp(-x))/2, cosh = x=>(exp(x)+exp(-x))/2, tanh = x=>x>20 ? 1 : x<-20 ? -1 : (exp(2*x)-1)/(exp(2*x)+1);

/** Zufallsgenerator mit Startwert (sfc32). zustand() für den Vergleich zwischen den Geräten. */
export function zufall(seed){
  let a = seed>>>0, b = 0x9e3779b9, c = 0x243f6a88, d = 1;
  const f = ()=>{ const t = (((a+b)|0)+d)|0; d = (d+1)|0; a = b^(b>>>9); b = (c+(c<<3))|0; c = (c<<21)|(c>>>11); c = (c+t)|0; return (t>>>0)/4294967296; };
  for(let i=0;i<15;i++) f();
  f.zustand = ()=>(a^b^c)>>>0; f.sichern = ()=>[a,b,c,d]; f.laden = s=>{ [a,b,c,d] = s; };
  return f;
}
