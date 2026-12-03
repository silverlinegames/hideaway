import Peer from 'peerjs';
import type {DataConnection} from 'peerjs';
import type {GameSettings,Role,VoxelModel,WeaponId} from './contracts.ts';

/** Readable room codes: no 0/O, 1/I/L confusions. */
const CODE_ALPHABET='ABCDEFGHJKMNPQRSTUVWXYZ23456789',CODE_LENGTH=5,PEER_PREFIX='hideaway-room-';
export function generateRoomCode(random:()=>number=Math.random):string{let code='';for(let i=0;i<CODE_LENGTH;i++)code+=CODE_ALPHABET[Math.floor(random()*CODE_ALPHABET.length)];return code}

export interface NetPlayerInfo{id:number;name:string;model?:VoxelModel}
/** Structural messages exchanged over PeerJS data connections. */
export interface NetMessage{t:'join'|'welcome'|'players'|'phase'|'state'|'model'|'shot'|'hit'|'taunt'|'score'|'bye'|'lobby'|'close';[key:string]:unknown}
export interface NetActorSnapshot{id:number;role:Role;position:[number,number,number];alive:boolean;hp:number;score:number;total:number}
export interface NetPhasePayload{phase:string;round:number;remaining:number;winner:string;seed:number;randomRatio:number;actors:NetActorSnapshot[];elapsed:number}

/** Lightweight state frame sent at 15 Hz for every peer-owned actor. */
export interface NetStateFrame{p:[number,number,number];y:number;pi:number;v:[number,number,number];c:boolean;a:boolean;sp:boolean;w:WeaponId;al:boolean;hp:number;g:boolean;st:number;kn:number;sh:boolean;rl:boolean;mt:boolean;ht:boolean;sw:boolean}

const RELAYED:Set<string>=new Set(['state','model','shot','hit','taunt','score']);

function connectionName(conn:DataConnection){return conn.peer}

/**
 * Room-based multiplayer over PeerJS. One peer hosts; everyone else connects to
 * the room code. The host is the relay point (star topology) and the only
 * authority for phases, roles and scores.
 */
export class Net {
 peer:Peer|null=null;isHost=false;code='';localId=0;
 players=new Map<number,NetPlayerInfo>();
 onMessage:(msg:NetMessage,fromId:number)=>void=()=>{};
 onPlayers:()=>void=()=>{};
 onStatus:(text:string,kind:'info'|'error')=>void=()=>{};
 onHostLost:()=>void=()=>{};
 private hostConnection:DataConnection|null=null;
 private connections=new Map<number,DataConnection>();
 private nextId=1;private attempts=0;private disposed=false;

 private async createPeer(id?:string):Promise<Peer>{const peer=id?new Peer(id,{debug:0}):new Peer({debug:0});return await new Promise((resolve,reject)=>{const fail=(error:Error)=>reject(error);peer.on('open',()=>{peer.off('error',fail);resolve(peer)});peer.on('error',fail)})}
 private fail(error:unknown){const text=error instanceof Error?error.message:String(error);this.onStatus(text,'error')}

 /** Host a room; resolves once the room code is registered with the signalling server. */
 async host(name:string,model:VoxelModel|undefined):Promise<string>{
  this.disconnect();
  this.isHost=true;this.localId=0;this.players.set(0,{id:0,name,model});
  let lastError:unknown;
  for(this.attempts=0;this.attempts<3;this.attempts++){
   const code=generateRoomCode();
   try{const peer=await this.createPeer(PEER_PREFIX+code);if(this.disposed){peer.destroy();throw new Error('closed')}
    this.peer=peer;this.code=code;
    peer.on('error',error=>{if(!this.disposed)this.fail(error)});
    peer.on('connection',conn=>this.acceptHostConnection(conn));
    peer.on('disconnected',()=>{if(!this.disposed)void peer.reconnect()});
    return code;
   }catch(error){lastError=error;if(!(error instanceof Error)||!/unavailable|taken/i.test(error.message??''))break}
  }
  throw lastError instanceof Error?lastError:new Error('room-unavailable');
 }
 /** Join an existing room by its code; resolves when the host sends the welcome packet. */
 async join(code:string,name:string,model:VoxelModel|undefined):Promise<void>{
  this.disconnect();
  const clean=code.trim().toUpperCase();
  if(clean.length<4)throw new Error('bad-code');
  const peer=await this.createPeer();
  if(this.disposed){peer.destroy();throw new Error('closed')}
  this.peer=peer;this.isHost=false;this.code=clean;
  peer.on('error',error=>{if(!this.disposed)this.fail(error)});
  await new Promise<void>((resolve,reject)=>{
   const conn=peer.connect(PEER_PREFIX+clean,{reliable:true,serialization:'json'});
   const timeout=setTimeout(()=>{conn.close();reject(new Error('timeout'))},12000);
   conn.on('open',()=>{clearTimeout(timeout);this.hostConnection=conn;conn.send({t:'join',name,model} satisfies NetMessage);resolve()});
   conn.on('error',error=>{clearTimeout(timeout);reject(error instanceof Error?error:new Error('connect-failed'))});
   conn.on('close',()=>{clearTimeout(timeout);if(!this.disposed){this.onHostLost()}resolve()});
  });
  // Welcome packet arrives as a normal message; keep the connection registered.
  if(this.hostConnection)this.wireClientConnection(this.hostConnection);
 }
 private acceptHostConnection(conn:DataConnection){
  let id=-1;
  conn.on('data',(raw:unknown)=>{
   const msg=raw as NetMessage;if(!msg||typeof msg.t!=='string')return;
   if(msg.t==='join'){
    if(this.players.size>=8){conn.send({t:'close',reason:'full'} satisfies NetMessage);conn.close();return}
    id=this.nextId++;const name=String(msg.name??'Guest').slice(0,12)||'Guest';
    this.connections.set(id,conn);this.players.set(id,{id,name,model:msg.model as VoxelModel|undefined});
    conn.send({t:'welcome',id,players:[...this.players.values()],settings:this.pendingSettings} satisfies NetMessage);
    this.broadcast({t:'players',players:[...this.players.values()]} satisfies NetMessage,id);
    this.onPlayers();return;
   }
   if(id<0||!this.connections.has(id))return;
   if(RELAYED.has(msg.t))this.broadcast(msg,id);
   this.onMessage(msg,id);
  });
  conn.on('close',()=>{
   if(id>=0&&this.connections.has(id)){
    this.connections.delete(id);this.players.delete(id);
    this.broadcast({t:'players',players:[...this.players.values()]} satisfies NetMessage);
    this.onMessage({t:'bye',id},id);this.onPlayers();
   }
  });
  conn.on('error',()=>{});
 }
 private wireClientConnection(conn:DataConnection){
  conn.on('data',(raw:unknown)=>{const msg=raw as NetMessage;if(!msg||typeof msg.t!=='string')return;this.onMessage(msg,0)});
 }
 /** Settings the host attaches to the welcome packet; set before players join. */
 pendingSettings:GameSettings|undefined;
 send(msg:NetMessage){
  if(this.disposed)return;
  if(this.isHost)this.broadcast(msg);
  else if(this.hostConnection?.open)this.hostConnection.send(msg);
 }
 /** Host only: send to every connected peer except one. */
 broadcast(msg:NetMessage,exceptId?:number){
  if(this.disposed||!this.isHost)return;
  for(const [id,conn] of this.connections)if(id!==exceptId&&conn.open)conn.send(msg);
 }
 private disconnect(){
  if(this.peer){try{this.peer.destroy()}catch{/* already gone */}}
  this.peer=null;this.hostConnection=null;this.connections.clear();this.players.clear();this.nextId=1;this.code='';
 }
 dispose(){if(this.disposed)return;this.disposed=true;if(this.isHost&&this.peer){try{for(const conn of this.connections.values())if(conn.open)conn.send({t:'close'} satisfies NetMessage)}catch{/* ignore */}}this.disconnect()}
 /** Test hook: peer ids are opaque; expose the room peer name of a connection. */
 static connectionPeer(connection:DataConnection){return connectionName(connection)}
}
