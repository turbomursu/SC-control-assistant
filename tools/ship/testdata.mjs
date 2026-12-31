// Made-up data for the /test pages, for when the game is not running. Only those pages get it:
// /values never does, so FoxVox cannot warn about it or press the helmet key because of it.
const mix=(a,b,k)=>a+(b-a)*k,wave=(t,s,a,m)=>m+a*Math.sin(t/s),ON=e=>({enabled:e,active:false}),ACT={enabled:true,active:true};
const SCENES=['Landed','Taking off','Quantum travel','Combat','In the turret','On foot'],LEN=20; // seconds each
const place=(id,display_name)=>({id,display_name});
export const LOOP=SCENES.length*LEN;
export const scene=t=>Math.floor(t%LOOP/LEN);
export const label=t=>`Test data: ${SCENES[scene(t)].toLowerCase()} (${scene(t)+1} of ${SCENES.length})`;
export function frame(t){
 const n=scene(t),k=t%LEN/LEN,landed=n===0,lift=n===1,qt=n===2,fight=n===3,gun=n===4,foot=n===5,now=Date.now();
 const speed=landed?0:lift?mix(0,220,k):qt?mix(1000,280000,Math.min(1,Math.max(0,k*2-.5))):wave(t,3,120,320);
 const face=x=>qt?Math.max(0,1-k*4):fight?Math.max(0,1-k*x):gun?mix(.4,.9,k):1,faces=[face(1.1),face(.4),face(.7),face(.2)],hull=fight?mix(1,.68,Math.max(0,k*2-1)):n>3?.68:1;
 const h2=[.92,mix(.92,.8,k),.8,mix(.8,.22,k),0,.22][n],q=[.75,.75,mix(.75,.4,k),.4,null,.4][n];
 const a=x=>'ANNUNCIATOR_STATE_'+x,dep=x=>'VEHICLE_COMPONENT_DEPLOYMENT_STATE_'+x;
 const vehicle=foot?null:{state:{name:'Test Ship',class_name:'TEST_Ship',manufacturer:'Made-up data',type:'VEHICLE_TYPE_SPACESHIP',lights_enabled:landed||lift,
  doors:{open_state:landed?'DOOR_OPEN_STATE_OPENED':'DOOR_OPEN_STATE_CLOSED',lock_state:landed?'DOOR_LOCK_STATE_UNLOCKED':'DOOR_LOCK_STATE_LOCKED'},
  annunciators:{pwr:a('NOMINAL'),wpn:a(landed||lift||qt?'OFF':gun?'MINOR_ON':'NOMINAL'),thr:a(fight&&k>.7||gun?'MINOR_ON':'NOMINAL'),shld:a(fight&&k>.6?'MAJOR_FLASHING':'NOMINAL'),cool:a(fight&&k>.8||gun?'MAJOR_ON':'NOMINAL'),qdrv:a(qt?'NOMINAL':'OFF'),radr:a('NOMINAL'),prox:a(lift&&k<.4?'MINOR_FLASHING':'NOMINAL'),hit:a(fight&&k>.5?'MAJOR_FLASHING':'NOMINAL'),misl:a(fight&&k>.3&&k<.5?'MAJOR_FLASHING':'NOMINAL')},
  flight:{state:{is_landed:landed,gear:dep(landed||lift&&k<.3?'DEPLOYED':lift&&k<.6?'RETRACTING':'RETRACTED'),vtol:dep(lift?'DEPLOYED':'RETRACTED'),transformation:null},
   settings:{ifcs_coupled:n===3?ON(false):ACT,ifcs_esp:ACT,ifcs_gravity_compensation:ACT,ifcs_g_safe:ON(true),ifcs_cruise_mode:ON(false),ifcs_spacebreak_enables_boost:true,ifcs_speed_limiter:ACT,ifcs_proximity_assist:ON(true),ifcs_proximity_assist_landing:landed||lift?ACT:ON(true),ifcs_stability:ACT,ifcs_core:ACT,advanced_hud_enabled_scm:false,advanced_hud_enabled_nav:false,advanced_hud_labels:false,course_prediction:false,ifcs_wind_compensation:ACT,ifcs_g_safe_disabled_by_boost:true,ifcs_command_behaviour:ACT,flight_light_amplification:false},
   instruments:{speed,hydrogen_fuel:h2,quantum_fuel:q,boost:{engaged:fight&&k>.3,output:fight&&k>.3?1:0,reserves:fight?mix(1,.05,k):gun?mix(.05,1,k):1,critical:fight&&k>.85},altitude:landed?62:lift?mix(62,4000,k*k):qt?null:2800,radar_altitude:landed?2:lift?mix(2,3900,k*k):null,vertical_speed_indicator:lift?mix(0,180,k):0,atmospheric_density:landed?.98:lift?mix(.98,.55,k):0,heading:(t*4)%360,g_meter:{current:fight?wave(t,1.3,3,3.2):1,max:fight||gun?6.2:1.4}}},
  power:{powerplants:true,engines:!landed,weapons:n>2,coolers:true,life_support:true,gravity_generators:true,sensors:true,shield_generators:!landed,shield_emitters:!landed},
  shields:{level:null,faces},health:hull,
  master_mode:{mode:'VEHICLE_MASTER_MODE_'+(qt?'NAVIGATION':'SCM'),spooled:!qt||k>.2},
  quantum_travel:{state:'QUANTUM_TRAVEL_STATE_'+(!qt?'IDLE':k<.25?'ALIGNING':k<.9?'TRAVELING':'COOLDOWN'),spool_ratio:qt?Math.min(1,k*5):0,calibration_ratio:qt?Math.min(1,k*4):0,destination:qt?place('Test_Station','Test Station'):null,eta_seconds:qt?mix(95,0,k):null,remaining_distance_m:qt?mix(2.4e10,0,k):null}}};
 const gunName=(s,i)=>({name:`${s}_10000000000${i}`,is_powered:n>2,ready_to_fire:n>2&&!(gun&&i===2),contained_in_preset:i<2});
 const weapons=foot?null:{settings:{fallback_convergence_distance:false,magnified_ui:false,precision_lines:true,staggered_fire:fight,use_lag_pips:true,use_single_pips:true,use_fading_pips:true,gimbals_locked:false},preset_index:0,preset_name:null,
  weapons:['Test_LaserRepeater_S3','Test_LaserRepeater_S3','Test_BallisticCannon_S4'].map(gunName),countermeasures:gun?[{type:'COUNTERMEASURE_TYPE_DECOY',amount:0},{type:'COUNTERMEASURE_TYPE_NOISE',amount:0}]:[{type:'COUNTERMEASURE_TYPE_DECOY',amount:fight?Math.round(mix(24,9,k)):n>3?9:24},{type:'COUNTERMEASURE_TYPE_NOISE',amount:fight&&k>.4?4:6}]};
 const gauge=(current,max=100)=>({current,max}),beat=wave(t,2,3,fight?118:72);
 const actor={vitals:{health:gauge(fight?mix(100,82,k):n>3?82:100),oxygen:gauge(foot?mix(1,.7,k):1,1),hunger:gauge(mix(64,58,t%LOOP/LOOP)),thirst:gauge(mix(31,17,t%LOOP/LOOP)),body_temperature:gauge(wave(t,9,.3,36.6)),heart_rate:beat,gravity:qt?0:1,pressure:foot?.4:1,intoxication_level:0},
  state:{locomotion:'ACTOR_LOCOMOTION_STATE_'+(foot?'ON_FOOT':'SEATED'),crew_role:'ACTOR_CREW_ROLE_'+(foot?'UNSPECIFIED':gun?'GUNNER':'PILOT'),seat_name:foot?null:gun?'Test_Turret_100000000004':'Test_Seat_Pilot_100000000005',operator_mode:'ACTOR_OPERATOR_MODE_'+(foot?'INACTIVE':gun?'TURRET':qt?'QUANTUM_NAVIGATION':fight?'COMBAT':'FLIGHT'),
   location:{hierarchy:[place('Test_System','Test System'),place('Test_Planet','Test Planet'),...(landed||foot?[place('Test_City','Test City')]:[])],jurisdiction:place('Test_Law','Test Security'),armistice_zone:landed},
   tracked_contract:{revision:1,details:{contract_id:'test-1',title:'Deliver test cargo',giver_name:'Test Hauling Company',current_objective:{text:landed||lift?'Load the boxes':'Take the boxes to Test Station'},objectives_completed:landed||lift?0:1,objectives_total:3,ends_at_unix_ms:now+45*60e3}},crime_stat:fight||gun?1:0,player_name:'Test Pilot',uec_balance:123456},
  environment:{external_temperature:foot?-38:landed?21:-120,ambient_radiation_rate:0,breathable_atmosphere:landed||lift}};
 const fps=wave(t,2.5,8,64);
 return{header:{sequence:Math.round(t*10),game_time_unix_ms:now},vehicle,weapons,events:null,actor,force_feedback:null,turret:gun?{light_amplification:k>.5}:null,
  game:{state:'GAME_STATE_IN_GAME',menu_open:false,game_mode:'Test',debug:{fps,frame_time_ms:1000/fps,main_thread_ms:9.8,render_thread_ms:5.3,gpu_ms:8.6,vram:{used_mb:9267,budget_mb:11323},network:{ping_ms:wave(t,4,9,48),packet_loss_percent:fight?.8:0,bits_per_second_in:365498,bits_per_second_out:62248},server:{fps:wave(t,6,4,22),min_frame_time_ms:38,max_frame_time_ms:71,hitch_count:n},universe_time_unix_ms:32250766129849+Math.round(t*1000),shard_id:'test_shard',shard_name:null}}}}
// Game events as a new scene begins.
export const happened=n=>[{0:'ACTOR_ENTER_SEAT',4:'ACTOR_ENTER_SEAT',5:'ACTOR_LEAVE_SEAT'}[n]].filter(Boolean).map(x=>({type:'GAME_EVENT_TYPE_'+x}));
export function log(t,start){
 const at=s=>new Date(start+s*1000).toISOString(),n=scene(t),up=n===0&&t%LEN>8||n>0,item=(id,name,spot,parts=[])=>({id,name,spot,parts,at:at(0)});
 return{elevator:{name:'FreightElevator_Test_Hangar',state:up?'OpenIdle':'RaisingPlatform',text:up?'Up, open':'Coming up',at:at(up?8:2)},request:{count:4,at:at(1)},storage:{id:'test',count:27,more:false,change:-4,at:at(0)},
  items:{back:item('1','behr_rifle_ballistic_01','On back 1',['behr_optics_01']),side:item('2','klwe_pistol_energy_01','Sidearm'),tool:item('3','grin_multitool_01','Utility slot')},helmet:{on:n!==0,id:'4',name:'test_helmet',at:at(0)},
  feed:[...(up?[{at:at(8),text:'Elevator: up, open'}]:[]),{at:at(2),text:'Elevator: coming up'},{at:at(1),text:'You requested 4 items'},{at:at(0),text:'Sidearm',item:'klwe_pistol_energy_01'}]}}
