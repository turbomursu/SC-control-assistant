// Follows Game.log (read-only) for the freight elevator, location storage and the items you hold or carry.
import fs from 'node:fs';
const STEPS={ClosedIdle:'Down, closed',RaisingPlatform:'Coming up',OpeningFrontGate:'Gate opening',OpenIdle:'Up, open',ClosingFrontGate:'Gate closing',ClosingLoadingGate:'Gate closing',LoweringPlatform:'Going down'};
const SPOTS={weapon_attach_hand_right:'Right hand',weapon_attach_hand_left:'Left hand',wep_stocked_2:'On back 1',wep_stocked_3:'On back 2',wep_sidearm:'Sidearm',utility_attach_1:'Utility slot',backpack:'Backpack'};
const PARTS=/^(optics|barrel|underbarrel|module)_attach$/;
export const blank=()=>({elevator:null,request:null,storage:null,items:{},helmet:null,feed:[]});
export function parser(){let s=blank(),search='',more=false,lastItem=null;
 const note=(at,text,item)=>{s.feed.unshift({at,text,item});s.feed.length=Math.min(s.feed.length,14)};
 return{get state(){return s},reset(){s=blank();search='';more=false;lastItem=null},line(l){
  const at=l.slice(1,25);let m;if(l[0]!=='<')return false;
  if(m=l.match(/\[LoadingPlatformManager_(FreightElevator_\w+)\] Platform state changed to (\w+)/)){const[,name,st]=m,idle=/Idle$/.test(st);
   // Elevators of the same name elsewhere report an idle state as they load, so idle only counts when it ends a movement.
   const e=s.elevator;if(idle&&!(e?.name===name&&(st==='OpenIdle'?e.state==='OpeningFrontGate':e.state==='LoweringPlatform')))return false;
   if(e?.name===name&&e.state===st)return false;s.elevator={name,state:st,text:STEPS[st]||st,at};note(at,'Elevator: '+(STEPS[st]||st).toLowerCase());return true}
  if(m=l.match(/::FillUnstowRequest>.*?(FreightElevator_\w+)\[\d+\] - Processed bindings into transfer request - Entities: (\d+)/)){const n=+m[2];if(s.elevator?.name!==m[1])s.elevator={name:m[1],state:null,text:'Requested',at};s.request={count:n,at};note(at,n?`You requested ${n} item${n===1?'':'s'}`:'You called the elevator empty');return true}
  if(m=l.match(/Freight Inventory Grid Requesting Inventory\[.*Search Text:\[(.*?)\]\./)){search=m[1];return false}
  if(m=l.match(/Freight Inventory Grid InventoryDataRequest Successful Inventory.*HasNextPage\[(\d)\]/)){more=m[1]==='1';return false}
  if(m=l.match(/Freight Inventory Grid InventoryDataRequest Successful for Player\[.*?\] Inventory\[(.*?)\] Inventory Result Item Count:\[(\d+)\]/)){if(search)return false;const n=+m[2],old=s.storage,d=old&&old.id===m[1]&&!more&&!old.more?n-old.count:0;s.storage={id:m[1],count:n,more,change:d,at};note(at,`Storage opened: ${more?'at least ':''}${n} items${d?` (${Math.abs(d)} ${d<0?'fewer':'more'})`:''}`);return true}
  if(m=l.match(/<AttachmentReceived> Player\[.*?\] Attachment\[[^,\]]+, ([^,\]]+), (\d+)\] Status\[persistent\] Port\[(\w+)\]/)){const[,name,id,port]=m;
   if(port==='Body_ItemPort'){s.items={};s.helmet={on:false,id:null,name:null,at};lastItem=null;return true} // new body: spawn or respawn
   // On the head it is worn; the same helmet turning up in a hand, on the hook or in a pocket means it came off.
   let head=false;if(port==='Armor_Helmet'){s.helmet={on:true,id,name,at};head=true}else if(port==='helmethook_attach'||s.helmet?.id===id){s.helmet={on:false,id,name,at,hook:port==='helmethook_attach'};head=true}
   if(PARTS.test(port)&&lastItem&&at===lastItem.at){lastItem.parts.push(name);return true}
   const from=Object.keys(s.items).find(k=>s.items[k].id===id);if(from)delete s.items[from];if(!SPOTS[port])return head||!!from;
   lastItem=s.items[port]={id,name,spot:SPOTS[port],parts:[],at};note(at,SPOTS[port],name);return true}
  return false}}}
export function follow(file,onChange){const p=parser();let pos=0,rest=Buffer.alloc(0),head='',timer;
 const tick=()=>{let fd;try{fd=fs.openSync(file,'r');const size=fs.fstatSync(fd).size,h=Buffer.alloc(100);fs.readSync(fd,h,0,100,0);const first=h.toString('latin1');let changed=false;
  if(size<pos||head&&head!==first){pos=0;rest=Buffer.alloc(0);p.reset();changed=true}if(size>=100)head=first;
  if(size>pos){const b=Buffer.alloc(size-pos),n=fs.readSync(fd,b,0,b.length,pos);pos+=n;const all=Buffer.concat([rest,b.subarray(0,n)]),end=all.lastIndexOf(10)+1;rest=all.subarray(end);for(const l of all.subarray(0,end).toString('utf8').split('\n'))if(p.line(l))changed=true}
  if(changed)onChange(p.state)}catch{}finally{if(fd!==undefined)fs.closeSync(fd)}};
 tick();timer=setInterval(tick,500);return{state:()=>p.state,stop:()=>clearInterval(timer)}}
