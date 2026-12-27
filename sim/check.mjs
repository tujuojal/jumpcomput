// Compares flight.wasm with an independent small-step solver and times rider clouds.
// Usage: node check.mjs flight.wasm
import fs from 'fs';
const m=new WebAssembly.Module(fs.readFileSync(process.argv[2]));
console.log('imports',WebAssembly.Module.imports(m).length,'exports',WebAssembly.Module.exports(m).map(e=>e.name).join());
const e=new WebAssembly.Instance(m,{}).exports; e.__wasm_call_ctors?.();
const al=n=>{const p=e.blood_alloc(n*8,16)>>>0;if(!p)throw 'alloc';return p};
const F=(p,n)=>new Float64Array(e.memory.buffer,p,n);
const G=300,g=al(G),pp=al(11),la=al(4),ho=al(3);
F(g,G).set(Array.from({length:G},(_,i)=>-1-Math.max(0,i-10)*0.445));
const a=.35,c=Math.cos(a),s=Math.sin(a);
F(la,4).set([14*c,14*s,0,.005]);e.flight_land(g,G,1,la,4,ho,3);const one=Array.from(F(ho,3));
// independent check: tiny-step midpoint method
let x=0,y=0,vx=14*c,vy=14*s,t=0,h=1e-5;const gr=x=>{const k=Math.floor(x),q=i=>-1-Math.max(0,i-10)*.445;return q(k)+(x-k)*(q(k+1)-q(k))};
while(y>gr(x)||t==0){let q=Math.hypot(vx,vy),mx=vx-h/2*.005*q*vx,my=vy+h/2*(-9.81-.005*q*vy);q=Math.hypot(mx,my);x+=h*mx;y+=h*my;vx-=h*.005*q*mx;vy+=h*(-9.81-.005*q*my);t+=h}
const m1=-.445;const vn=vx*m1-vy;console.log('blood ',one.map(v=>v.toFixed(4)).join(' '));console.log('check ',[x,t,vn*vn/(1+m1*m1)/19.62].map(v=>v.toFixed(4)).join(' '));
const R=al(300);F(R,300).set(Array.from({length:300},(_,i)=>-.25*i*.5));
for(const N of[300,5000]){const o=al(N*10);const p=[.05,.015,2,1,.004,.0008,.2,.08,0,2,.4];F(pp,11).set(p);e.jump_cloud(R,300,g,G,1,pp,11,1,o,N*10);const t0=performance.now();for(let i=0;i<5;i++)e.jump_cloud(R,300,g,G,1,pp,11,i,o,N*10);console.log(N,'riders, inrun and flight:',((performance.now()-t0)/5).toFixed(1)+' ms')}
