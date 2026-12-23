import * as net from "node:net"; import * as os from "node:os";
const {checkListener}=await import(process.argv[2]+"/apps/openbots/src/listener.mjs");
const q=(a,p)=>a.toSorted((x,y)=>x-y)[Math.floor((a.length-1)*p)].toFixed(1);
const server=net.createServer(s=>s.on("error",()=>{})); await new Promise(r=>server.listen(0,"127.0.0.1",r)); const port=server.address().port;
const other=net.createServer(s=>s.on("error",()=>{})); await new Promise(r=>other.listen(0,"127.0.0.1",r));
const open=[];
const time=(n,pids,names)=>{const t=[];for(let i=0;i<n;i++){const a=performance.now();checkListener(port,{pids,names});t.push(performance.now()-a)}return `p50 ${q(t,.5)} p95 ${q(t,.95)} max ${q(t,1)} ms`};
for(const want of [0,1000,4000]){ while(open.length<want){ const ok=await new Promise(r=>{const s=net.connect(other.address().port,"127.0.0.1",()=>{open.push(s);r(true)});s.on("error",()=>r(false))}); if(!ok){console.log("stopped at",open.length);process.exit()} }
 console.log(`${process.platform} +${want*2} rows: ours ${time(50,[process.pid],false)} | another's, unnamed ${time(50,[1],false)} | another's, named ${time(20,[1],true)} | load ${os.loadavg()[0].toFixed(1)}`);}
process.exit();
