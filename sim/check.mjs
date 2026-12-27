// Compares flight.wasm with an independent small-step solver and times rider clouds.
// Usage: node check.mjs flight.wasm
import fs from 'fs';
const m=new WebAssembly.Module(fs.readFileSync(process.argv[2]));
console.log('imports',WebAssembly.Module.imports(m).length,'exports',WebAssembly.Module.exports(m).map(e=>e.name).join());
const e=new WebAssembly.Instance(m,{}).exports; e.__wasm_call_ctors?.();
const al=n=>{const p=e.blood_alloc(n*8,16)>>>0;if(!p)throw 'alloc';return p};
const F=(p,n)=>new Float64Array(e.memory.buffer,p,n);
const G=300,g=al(G),pp=al(10);
F(g,G).set(Array.from({length:G},(_,i)=>-1-Math.max(0,i-10)*0.445));
function run(N,p,seed=1){const o=al(N*3);F(pp,10).set(p);const t=performance.now();const l=e.flight_cloud(g,G,1,pp,10,seed,o,N*3);const ms=performance.now()-t;const r=Array.from(F(o,N*3));e.blood_free(o,N*24);return{l,ms,r}}
const a=.35,c=Math.cos(a),s=Math.sin(a);
const one=run(1,[14,0,0,0,0,0,.005,0,c,s]).r;
// independent check: tiny-step midpoint method
let x=0,y=0,vx=14*c,vy=14*s,t=0,h=1e-5;const gr=x=>{const k=Math.floor(x),q=i=>-1-Math.max(0,i-10)*.445;return q(k)+(x-k)*(q(k+1)-q(k))};
while(y>gr(x)||t==0){let q=Math.hypot(vx,vy),mx=vx-h/2*.005*q*vx,my=vy+h/2*(-9.81-.005*q*vy);q=Math.hypot(mx,my);x+=h*mx;y+=h*my;vx-=h*.005*q*mx;vy+=h*(-9.81-.005*q*my);t+=h}
const m1=-.445;const vn=vx*m1-vy;console.log('blood ',one.map(v=>v.toFixed(4)).join(' '));console.log('check ',[x,t,vn*vn/(1+m1*m1)/19.62].map(v=>v.toFixed(4)).join(' '));
for(const N of[1000,10000,100000]){run(N,[14,.8,.2,.3,0,2,.005,.001,c,s]);const b=[1,2,3,4,5].map(i=>run(N,[14,.8,.2,.3,0,2,.005,.001,c,s],i)).sort((a,b)=>a.ms-b.ms)[2];const xs=b.r.filter((_,i)=>i%3==0).sort((a,b)=>a-b);console.log(N,b.ms.toFixed(1)+' ms','landed',b.l,'x p5/p50/p95',[.05,.5,.95].map(q=>xs[Math.floor(q*N)].toFixed(1)).join('/'))}
