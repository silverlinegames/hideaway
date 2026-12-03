import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {registerHooks} from 'node:module';
import {createPresetModel} from '../src/voxel/model.ts';
import {layout} from '../src/world/design-layout.ts';
import {DEFAULT_SETTINGS,Session} from '../src/session.ts';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'export default {};',shortCircuit:true}:next(url,context)}});
const {Game}=await import('../src/game.ts');

interface Fixture{game:any;net:any;sent:any[];panels:any[];plays:string[];damage:any[];bursts:number[];traces:number[];toasts:string[]}

function netFixture(playerCount=3):Fixture{
 const game:any=Object.create(Game.prototype);
 const sent:any[]=[],panels:any[]=[],plays:string[]=[],damage:any[]=[],bursts:number[]=[],traces:number[]=[],toasts:string[]=[];
 const net={isHost:false,code:'TEST1',players:new Map(),send:(m:unknown)=>sent.push(m),broadcast:(m:unknown)=>sent.push(m),dispose:()=>{}};
 for(let i=0;i<playerCount;i++)net.players.set(i,{id:i,name:'P'+i,model:createPresetModel('cup')});
 Object.assign(game,{
  net,multiplayer:true,localId:1,netSeed:1,quickTest:false,
  actors:[],climbers:new Map(),actorLayers:new Map(),netTargets:new Map(),netRoles:new Map([[0,'hunter'],[1,'hider'],[2,'hider']]),
  settings:{...DEFAULT_SETTINGS},session:new Session({...DEFAULT_SETTINGS,players:playerCount,hunters:1}),
  input:{clear:()=>{},unlock:()=>{},lock:()=>{}},
  bots:{reset:()=>{}},
  combat:{actors:[],damage:(victim:any,amount:number,killer:any)=>damage.push({victim,amount,killer})},
  rendering:{scene:new THREE.Scene()},
  highlight:{visible:false},
  physics:{loadWorld:()=>{},step:()=>{},removeActor:()=>{},resize:()=>{},teleport:(actor:any,position:THREE.Vector3)=>{actor.position.copy(position)},addActor:(id:number,position:THREE.Vector3)=>({position:position.clone(),grounded:true,yaw:0})},
  ui:{screen:'net',hud:()=>{},resume:()=>{},menu:()=>{},hit:()=>{},hurt:()=>{},pause:()=>{},netPanel:(state:unknown)=>panels.push(state),toast:(message:string)=>toasts.push(message)},
  sound:{play:(kind:string)=>plays.push(kind),init:()=>{}},
  effects:{burst:(_p:THREE.Vector3,_c:number,count:number)=>bursts.push(count),trace:()=>traces.push(1),active:false},
  editor:{active:false,close:()=>{}},
  libraryClose:undefined,inspectionActive:false,running:false,nearHunter:false,revealOrder:[],eyeHeight:42,cameraStride:0,
 });
 game.map={group:new THREE.Group(),colliders:[],hiderSpawn:layout.spawns.hider,lobbySpawn:layout.spawns.hunterPreparation,randomize:()=>{}};
 game.map.group.userData.spawns=layout.spawns;game.map.group.userData.mimicModels=[];
 return{game,net,sent,panels,plays,damage,bursts,traces,toasts};
}

const phasePayload=(phase:string,actors:{id:number;role:string;position:[number,number,number]}[])=>
 ({t:'phase',phase,round:1,remaining:60,winner:'',seed:7,randomRatio:.2,elapsed:3,
   actors:actors.map(a=>({...a,alive:true,hp:100,score:0,total:0}))});

test('welcome registers the local id, the roster and switches the panel to client mode',()=>{
 const {game,panels}=netFixture();
 game.localId=-1;
 game.handleNet({t:'welcome',id:2,players:[{id:0,name:'Host'},{id:2,name:'Me'}]},0);
 assert.equal(game.localId,2);
 assert.equal(game.net.players.size,2);
 assert.equal(panels.at(-1)?.mode,'client');
 assert.equal(panels.at(-1)?.players.length,2);
});

test('a preparation phase message rebuilds actors for every room player with the assigned roles',()=>{
 const {game}=netFixture();
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},
  {id:1,role:'hider',position:[784,10,48]},
  {id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  assert.equal(game.running,true);
  assert.equal(game.actors.length,3);
  assert.equal(game.actors[0].role,'hunter');assert.equal(game.actors[1].role,'hider');assert.equal(game.actors[2].role,'hider');
  assert.equal(game.actors[0].remote,true);assert.equal(game.actors[1].remote,false);assert.equal(game.actors[2].remote,true);
  assert.equal(game.actors[0].name,'P0');assert.equal(game.actors[1].name,'P1');
  assert.deepEqual(game.actors[1].position.toArray(),[784,10,48],'the local actor adopts the authoritative spawn');
  assert.equal(game.netRoles.get(0),'hunter');assert.equal(game.netRoles.get(2),'hider');
 }finally{game.clearActors();}
});

test('remote state frames interpolate positions, flags and animation timers',()=>{
 const {game}=netFixture();
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  game.handleNet({t:'state',id:2,s:{p:[806,10,64],y:1.2,pi:-.1,v:[10,0,4],c:false,a:false,sp:true,w:'pistol',al:true,hp:88,g:true,st:0,kn:0,sh:false,rl:true,mt:false,ht:false,sw:false}},0);
  const remote=game.actors.find((a:any)=>a.id===2);
  game.updateRemotes(1);
  assert.ok(remote.position.distanceTo(new THREE.Vector3(806,10,64))<3,'the remote actor moves toward its network position');
  assert.equal(remote.sprint,true);assert.equal(remote.hp,88);assert.ok(remote.reloadTimer>0);
  game.updateRemotes(5);
  assert.ok(remote.position.distanceTo(new THREE.Vector3(806,10,64))<.5,'sustained updates converge on the network position');
 }finally{game.clearActors();}
});

test('hits authored by remote players apply damage locally, while echoes of own hits are ignored',()=>{
 const {game,damage}=netFixture();
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  game.handleNet({t:'hit',v:2,k:0,d:34},0);
  assert.equal(damage.length,1);assert.equal(damage[0].amount,34);
  game.handleNet({t:'hit',v:2,k:1,d:34},0); // killer is the local player: own echo
  assert.equal(damage.length,1,'the shooting client never applies its own hit twice');
 }finally{game.clearActors();}
});

test('remote whistles and shots produce local sound and effects without scoring',()=>{
 const {game,plays,bursts,traces}=netFixture();
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  game.handleNet({t:'taunt',id:2,forced:false},0);
  assert.ok(plays.includes('taunt'));assert.ok(bursts.length>0);
  game.handleNet({t:'shot',id:0,w:'pistol',o:[792,40,-40],d:[0,0,-1]},0);
  assert.ok(plays.includes('shot'));assert.equal(traces.length,1);
  assert.equal(game.actors.find((a:any)=>a.id===0).shotTimer,.16);
 }finally{game.clearActors();}
});

test('remote model updates rebuild bounds and the visual, and a departing player is removed',()=>{
 const {game,toasts}=netFixture();
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  const model=createPresetModel('lamp');
  game.handleNet({t:'model',id:2,model},0);
  const remote=game.actors.find((a:any)=>a.id===2);
  assert.equal(remote.model.name,model.name);
  game.handleNet({t:'bye',id:2},0);
  assert.equal(game.actors.length,2);
  assert.ok(toasts.some(message=>message.includes('P2')));
 }finally{game.clearActors();}
});

test('the host broadcasts authoritative phase packets shaped for every client',()=>{
 const {game,sent}=netFixture();
 game.net.isHost=true;
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  game.broadcastPhase();
  const packet=sent.find(message=>message.t==='phase');
  assert.ok(packet,'broadcastPhase sends a phase packet');
  assert.equal(packet.phase,'preparation');assert.equal(packet.seed,2026+1*7919,'the host derives the shared prop seed from the round');
  assert.deepEqual(packet.actors.map((a:any)=>a.role).sort(),['hider','hider','hunter']);
  game.sendNetState();
  const state=sent.find(message=>message.t==='state');
  assert.equal(state.id,1);assert.equal(state.s.p.length,3);assert.equal(state.s.al,true);
 }finally{game.clearActors();}
});

test('starting a room round requires at least two players and then drives a hunt session',()=>{
 const solo=netFixture(1);
 solo.net.isHost=true;
 solo.game.startNetRound();
 assert.equal(solo.game.running,false,'a solo room cannot start a round');
 assert.ok(solo.toasts.some(message=>message.includes('2')));

 const {game,sent}=netFixture(3);
 game.net.isHost=true;
 game.startNetRound();
 try{
  assert.equal(game.running,true);
  assert.equal(game.session.phase,'preparation');
  assert.equal(game.actors.length,3);
  assert.equal(game.actors.filter((a:any)=>a.role==='hunter').length,2,'the host clamps its own hunter setting to the room size');
  const packet=sent.find(message=>message.t==='phase');
  assert.ok(packet);assert.equal(packet.phase,'preparation');
 }finally{game.clearActors();}
});

test('a hunt phase message arms the round and a sessionEnd message finishes it',()=>{
 const {game}=netFixture();
 game.handleNet(phasePayload('preparation',[
  {id:0,role:'hunter',position:[792,10,-40]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]},
 ]),0);
 try{
  game.handleNet(phasePayload('hunt',[{id:0,role:'hunter',position:[792,10,0]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]}]),0);
  assert.equal(game.session.phase,'hunt');
  assert.deepEqual(game.actors[0].position.toArray(),[792,10,0],'hunt teleports come from the host packet');
  game.ui.totals=()=>{};
  game.handleNet(phasePayload('sessionEnd',[{id:0,role:'hunter',position:[792,10,0]},{id:1,role:'hider',position:[784,10,48]},{id:2,role:'hider',position:[800,10,60]}]),0);
  assert.equal(game.session.phase,'sessionEnd');
 }finally{game.clearActors();}
});

test('closing a room from the host sends every player back to the main menu',()=>{
 const {game,toasts,panels}=netFixture();
 game.handleNet({t:'close'},0);
 assert.ok(toasts.some(message=>message.includes('解散')));
 assert.equal(game.multiplayer,false);
 assert.equal(game.net,undefined);
 assert.equal(game.localId,0);
 void panels;
});
