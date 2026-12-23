// Do two origins (localhost and 127.0.0.1) share the six connections to one address? Held streams go to
// 127.0.0.1:<launcher> from pages of both, as OpenBots' pages do. Then: does a third origin's page get one?
import * as http from "node:http"; import { createRequire } from "node:module"; import * as path from "node:path";
const pw=createRequire(path.join(process.argv[2],"package.json"))("playwright-core");
const name=process.env.MEASURE_BROWSER??"chromium";
let open=0; const api=http.createServer((q,r)=>{r.setHeader("access-control-allow-origin","*");if(q.url.startsWith("/stream")){open++;q.socket.on("close",()=>open--);r.writeHead(200,{"content-type":"text/event-stream"});r.write("event: x\n\n");return}r.end("ok")});await new Promise(r=>api.listen(0,"127.0.0.1",r));
const web=http.createServer((q,r)=>{r.setHeader("content-type","text/html");r.end("<p>x</p>")});await new Promise(r=>web.listen(0,"127.0.0.1",r));
const A=`http://127.0.0.1:${api.address().port}`,W=web.address().port;
const b=await pw[name].launch(name==="chromium"&&process.env.OPEN_BOTS_CHROME?{executablePath:process.env.OPEN_BOTS_CHROME}:{});console.log(name,b.version());
const ctx=await b.newContext();
const hold=(p,n)=>p.evaluate(async([A,n])=>{let got=0;for(let i=0;i<n;i++){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),2500);const r=await fetch(A+"/stream?"+Math.random(),{signal:c.signal});clearTimeout(t);(window.k??=[]).push(r.body.getReader());got++}catch{}}return got},[A,n]);
for(const hosts of [["127.0.0.1","127.0.0.1"],["127.0.0.1","localhost"]]){const p=await ctx.newPage(),q=await ctx.newPage();await p.goto(`http://${hosts[0]}:${W}/`);await q.goto(`http://${hosts[1]}:${W}/`);
 const one=await hold(p,4),two=await hold(q,4);console.log(`pages at ${hosts.join(" and ")}: first held ${one} of 4, second ${two} of 4, the launcher saw ${open}`);
 const lock=(x)=>x.evaluate(()=>new Promise(ok=>navigator.locks.request("probe",{ifAvailable:true},l=>{ok(l!==null);return l?new Promise(()=>{}):undefined})));console.log(`   the same lock: first ${await lock(p)}, second ${await lock(q)}`);
 await p.close();await q.close();await new Promise(r=>setTimeout(r,800))}
await b.close();process.exit();
