// Reads the message layout of Star Citizen's local telemetry from the game's own StarCitizen.exe (read-only), and decodes messages.
// The layout is kept in data/ship/schema.json until the exe changes, so the big file is read once per game update.
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = '.sc.game.telemetry.v1.TelemetryStreamResponse';
const str=v=>v.toString('utf8');
function vi(b,p){let r=0n,s=0n;for(;;){if(p>=b.length||s>63n)throw Error('eof');const c=b[p++];r|=BigInt(c&127)<<s;if(!(c&128))return[r,p];s+=7n}}
function* fields(b){let p=0;while(p<b.length){let t;[t,p]=vi(b,p);const n=Number(t>>3n),w=Number(t&7n);let v;
 if(w===0)[v,p]=vi(b,p);else if(w===1){v=b.subarray(p,p+=8)}else if(w===5){v=b.subarray(p,p+=4)}else if(w===2){let l;[l,p]=vi(b,p);v=b.subarray(p,p+=Number(l))}else throw Error('wire');if(p>b.length)throw Error('eof');yield{n,w,v,p}}}
function readSchema(exe){const msgs={},enums={},files=[];
const need=Buffer.from('sc/game/telemetry/');let at=0;
function msg(b,pre){let name='';const f={},sub=[];for(const x of fields(b)){if(x.n===1)name=str(x.v);if(x.n===2){const d={};for(const y of fields(x.v)){if(y.n===1)d.name=str(y.v);if(y.n===3)d.num=Number(y.v);if(y.n===4)d.rep=y.v===3n;if(y.n===5)d.type=Number(y.v);if(y.n===6)d.ref=str(y.v);if(y.n===17)d.opt=y.v===1n}f[d.num]=d}if(x.n===3)sub.push(['m',x.v]);if(x.n===4)sub.push(['e',x.v])}
 const full=pre+'.'+name;msgs[full]=f;for(const[k,v]of sub)k==='m'?msg(v,full):en(v,full)}
function en(b,pre){let name='';const o={};for(const x of fields(b)){if(x.n===1)name=str(x.v);if(x.n===2){let k,v=0;for(const y of fields(x.v)){if(y.n===1)k=str(y.v);if(y.n===2)v=Number(y.v)}o[v]=k}}enums[pre+'.'+name]=o}
while((at=exe.indexOf(need,at))>=0){const st=at-2;at++;if(exe[st]!==10)continue;const ln=exe[st+1];const nm=exe.subarray(st+2,st+2+ln).toString('latin1');if(!/^[\w/]+\.proto$/.test(nm)||files.includes(nm))continue;
 const parts=[];try{let last=0;for(const x of fields(exe.subarray(st,st+400000))){if(![1,2,3,4,5,6,7,8,10,11,12,14].includes(x.n)||(x.n===1&&parts.length)||x.n<last&&![3,10,11].includes(x.n))break;if(x.n>=4)last=x.n;parts.push(x);if(x.n===12)break}}catch{}
 const pk=parts.find(x=>x.n===2);if(!pk)continue;files.push(nm);const pre='.'+str(pk.v);for(const x of parts){try{if(x.n===4)msg(x.v,pre);if(x.n===5)en(x.v,pre)}catch{}}}
if(!msgs[ROOT])throw Error("Telemetry layout not found in StarCitizen.exe");return{msgs,enums}}

/** @returns {Promise<{ msgs: any, enums: any }>} */
export async function loadSchema(exe, cacheFile) {
  const s = await fs.promises.stat(exe), key = `${exe}|${s.size}|${s.mtimeMs}`;
  try { const c = JSON.parse(await fs.promises.readFile(cacheFile, 'utf8')); if (c.key === key && c.msgs?.[ROOT]) return c; } catch { /* no cache yet */ }
  const schema = readSchema(await fs.promises.readFile(exe));
  try { await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true }); await fs.promises.writeFile(cacheFile, JSON.stringify({ key, ...schema })); } catch { /* read again next time */ }
  return schema;
}

/** Decoder for one schema: (bytes, type) => object. */
export function makeDecoder({ msgs, enums }) {
const nice=s=>typeof s==='string'?s:String(s);
function one(f,v,w){switch(f.type){case 1:return v.readDoubleLE(0);case 2:return v.readFloatLE(0);case 8:return v!==0n;case 9:return str(v);case 11:return dec(v,f.ref);case 14:return enums[f.ref]?.[Number(v)]??nice(v);case 12:return v.length+' bytes';case 5:case 3:return Number(BigInt.asIntN(64,v));default:return typeof v==='bigint'?Number(v):v.toString('hex')}}
// Every field of a message that was sent is listed: proto3 leaves out zero/false values, so fill those in; null = not sent.
function dec(b,t){const d=msgs[t],o={};for(const f of Object.values(d))o[f.name]=f.rep?[]:f.type===11||f.opt?null:f.type===9?'':f.type===8?false:f.type===14?enums[f.ref]?.[0]:0;
 for(const{n,w,v}of fields(b)){const f=d[n];if(!f)continue;if(f.rep&&w===2&&![9,11,12].includes(f.type)){let p=0;while(p<v.length){if(f.type===2){o[f.name].push(v.readFloatLE(p));p+=4}else if(f.type===1){o[f.name].push(v.readDoubleLE(p));p+=8}else{let q;[q,p]=vi(v,p);o[f.name].push(one(f,q,0))}}}else if(f.rep)o[f.name].push(one(f,v,w));else o[f.name]=one(f,v,w)}return o}
return dec}
