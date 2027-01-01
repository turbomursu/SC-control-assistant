// The short list FoxVox reads: one "name=value" per line. Every name is always present. Numbers are -1 and texts "None" when unknown.
// The aUEC balance is left out on purpose.
const pct=v=>v==null?-1:Math.round(v*100),int=v=>v==null||Math.abs(v)>1e30?-1:Math.round(v),yes=v=>v?'True':'False';
const word=(v,p)=>!v||/UNSPECIFIED$/.test(v)?'None':v.replace(p,'').toLowerCase().split('_').map(w=>w[0].toUpperCase()+w.slice(1)).join(' ');
const text=v=>String(v??'').replace(/[\r\n]+/g,' ').trim()||'None';
/** impact: seconds to the ground from collision.mjs, or null. */
export function values(f,log,impact=null){const v=f?.vehicle?.state,i=v?.flight?.instruments,a=f?.actor,s=a?.state,sh=v?.shields,w=f?.weapons,q=v?.quantum_travel,cm=t=>w?w.countermeasures.filter(x=>x.type.endsWith(t)).reduce((n,x)=>n+x.amount,0):-1;
 const faces=sh?.faces||[],level=sh?.level??(faces.length?faces.reduce((x,y)=>x+y,0)/faces.length:null),es=log?.elevator?.state;
 // In a turret and with the engines off the game reports 0 fuel whatever the tanks hold, so that 0 counts as unknown.
 const fuel=x=>x===0&&(/GUNNER$/.test(s?.crew_role||'')||v?.power?.engines===false)?-1:pct(x);
 const o={SC_Connected:yes(f),SC_InGame:yes(f?.game?.state==='GAME_STATE_IN_GAME'),SC_InShip:yes(v),SC_Ship:text(v?.name),
  SC_Mode:{NAVIGATION:'NAV',SCM:'SCM',STEALTH:'Stealth'}[v?.master_mode?.mode?.replace('VEHICLE_MASTER_MODE_','')]||'None',
  SC_Hull:pct(v?.health),SC_Shields:pct(level),SC_HydrogenFuel:fuel(i?.hydrogen_fuel),SC_QuantumFuel:fuel(i?.quantum_fuel),SC_Boost:pct(i?.boost?.reserves),
  SC_Speed:int(i?.speed),SC_Impact:f&&impact!=null&&impact<1000?Math.ceil(impact):-1,SC_Heading:int(i?.heading),SC_Landed:yes(v?.flight?.state?.is_landed),SC_Gear:word(v?.flight?.state?.gear,'VEHICLE_COMPONENT_DEPLOYMENT_STATE_'),
  SC_Doors:word(v?.doors?.open_state,'DOOR_OPEN_STATE_'),SC_DoorLock:word(v?.doors?.lock_state,'DOOR_LOCK_STATE_'),SC_Lights:yes(v?.lights_enabled),
  SC_PowerOn:yes(v?.power?.powerplants),SC_ModeReady:yes(v?.master_mode?.spooled),SC_ShieldFaces:faces.length?faces.map(pct).join(','):'None',
  SC_Faults:Object.entries({pwr:'Power',wpn:'Weapons',thr:'Thrusters',cool:'Coolers',qdrv:'Quantum drive',radr:'Radar'}).filter(([k])=>/MINOR|MAJOR/.test(v?.annunciators?.[k]||'')).map(([,n])=>n).join(',')||'None',
  SC_ShieldsOn:yes(v?.power?.shield_generators),SC_EnginesOn:yes(v?.power?.engines),SC_WeaponsReady:yes(w?.weapons.length&&w.weapons.every(x=>x.ready_to_fire)),SC_Decoys:cm('DECOY'),SC_Noise:cm('NOISE'),
  SC_QuantumState:word(q?.state,'QUANTUM_TRAVEL_STATE_'),SC_QuantumSpool:pct(q?.spool_ratio),SC_QuantumDestination:text(q?.destination?.display_name),SC_QuantumEta:int(q?.eta_seconds),
  SC_Health:int(a?.vitals?.health?.current),SC_Oxygen:pct(a?.vitals?.oxygen?.max?a.vitals.oxygen.current/a.vitals.oxygen.max:null),SC_Thirst:int(a?.vitals?.thirst?.current),SC_Hunger:int(a?.vitals?.hunger?.current),SC_CrimeStat:int(s?.crime_stat),
  SC_Doing:word(s?.locomotion,'ACTOR_LOCOMOTION_STATE_'),SC_OperatorMode:word(s?.operator_mode,'ACTOR_OPERATOR_MODE_'),SC_Location:text(s?.location?.hierarchy?.at(-1)?.display_name),SC_Armistice:yes(s?.location?.armistice_zone),
  SC_Helmet:log?.helmet?(log.helmet.on?'On':'Off'):'None',SC_HelmetOnHook:yes(log?.helmet?.hook),SC_Breathable:a?.environment?.breathable_atmosphere==null?'None':yes(a.environment.breathable_atmosphere),
  SC_Elevator:es==='OpenIdle'?'Up':es==='ClosedIdle'?'Down':es?'Moving':'None'};
 return Object.entries(o).map(([k,x])=>k+'='+x).join('\n')+'\n'}
