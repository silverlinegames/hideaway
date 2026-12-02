import type {VoxelModel} from '../contracts.ts';
import {createGuestWire,createHostWire,describeNetError,type GuestWire,type HostWire,type NetConnection} from './peer.ts';
import {MAX_HUMANS,randomRoomCode,type GuestMessage,type HostMessage,type IntentData,type PlayerInfo} from './protocol.ts';

export interface LobbyPlayer extends PlayerInfo {latency:number;model?:VoxelModel}

/**
 * Host-side room: owns the room code, assigns actor slots to guests and relays
 * game traffic. The host itself is always slot 0.
 */
export class NetHost {
 readonly roomCode:string;
 private wire:HostWire;
 players=new Map<number,LobbyPlayer>();
 onLobby:(players:LobbyPlayer[])=>void=()=>{};
 onIntent:(playerId:number,intent:IntentData)=>void=()=>{};
 onModel:(playerId:number,model:VoxelModel)=>void=()=>{};
 onLeave:(playerId:number)=>void=()=>{};
 onFatal:(message:string)=>void=()=>{};
 private pingTimer:ReturnType<typeof setInterval>|undefined;
 private constructor(roomCode:string,wire:HostWire,hostName:string,hostModel:VoxelModel|undefined){
  this.roomCode=roomCode;this.wire=wire;
  this.players.set(0,{id:0,name:hostName,connected:true,latency:0,model:hostModel});
 }
 static async create(hostName:string,hostModel:VoxelModel|undefined,attempt=0):Promise<NetHost> {
  if(attempt>4)throw new Error('room-code-exhausted');
  const roomCode=randomRoomCode();
  let host:NetHost|null=null;
  const wire=await createHostWire(roomCode,
   (key,conn)=>{host?.accept(key,conn)},
   error=>{host?.onFatal(describeNetError(error))},
  );
  host=new NetHost(roomCode,wire,hostName,hostModel);
  return host;
 }
 private bindGuest(key:string,playerId:number){
  this.wire.onGuest(key,{
   onOpen:()=>{},
   onData:raw=>{
    const message=raw as GuestMessage;
    if(message?.t==='intent')this.onIntent(playerId,message);
    else if(message?.t==='join'){
     const player=this.players.get(playerId);
     if(player){player.name=String(message.name).slice(0,16)||player.name;player.model=message.model}
     this.pushLobby();
    }else if(message?.t==='mymodel'||message?.t==='edit'){
     const player=this.players.get(playerId);if(player)player.model=message.model;
     this.onModel(playerId,message.model);
    }else if(message?.t==='name'){
     const player=this.players.get(playerId);if(player)player.name=String(message.name).slice(0,16)||player.name;
     this.pushLobby();
    }else if(message?.t==='ping')this.sendTo(playerId,{t:'pong',ts:message.ts});
    else if(message?.t==='pong'){
     const player=this.players.get(playerId);
     if(player)player.latency=Math.round(performance.now()-message.ts);
    }
   },
   onClose:()=>{
    this.players.forEach(player=>{if(player.id===playerId){player.connected=false;player.latency=-1}});
    this.onLeave(playerId);
    this.pushLobby();
   },
  });
 }
 /** Accept a newly opened data channel; returns the assigned slot or null when the room is full. */
 accept(key:string,conn:NetConnection):number|null {
  if(this.connectedHumans()>=MAX_HUMANS){try{conn.close()}catch{};return null}
  let slot=1;
  while(this.players.get(slot)?.connected)slot++;
  this.connKeys.set(slot,key);
  this.players.set(slot,{id:slot,name:`Guest ${slot}`,connected:true,latency:-1});
  this.bindGuest(key,slot);
  this.sendTo(slot,{t:'welcome',you:slot,players:[...this.players.values()].map(p=>({id:p.id,name:p.name,connected:p.connected}))});
  this.pushLobby();
  return slot;
 }
 startPinging(){
  this.pingTimer??=setInterval(()=>{
   const now=performance.now();
   for(const player of this.players.values())if(player.connected&&player.id!==0)this.sendTo(player.id,{t:'ping',ts:now});
  },2000);
 }
 stopPinging(){if(this.pingTimer){clearInterval(this.pingTimer);this.pingTimer=undefined}}
 connectedHumans():number{let count=0;for(const player of this.players.values())if(player.connected)count++;return count}
 lobbyPlayers():LobbyPlayer[]{return [...this.players.values()]}
 private pushLobby(){this.onLobby(this.lobbyPlayers())}
 broadcast(message:HostMessage){this.wire.broadcast(message)}
 sendTo(playerId:number,message:HostMessage){if(playerId!==0)this.wire.sendTo(this.connKeys.get(playerId)??'',message)}
 private connKeys=new Map<number,string>();
 close(reason:string){
  this.broadcast({t:'room-closed',reason});
  this.stopPinging();
  setTimeout(()=>{try{this.wire.peer.destroy()}catch{}},120);
 }
 static describeError=describeNetError;
}

/** Guest-side room: one data channel to the host; the host owns the room code. */
export class NetGuest {
 readonly roomCode:string;readonly slot:number;readonly players:PlayerInfo[];
 private wire:GuestWire;
 latency=0;
 onMessage:(message:HostMessage)=>void=()=>{};
 onClose:(reason:string)=>void=()=>{};
 private pingTimer:ReturnType<typeof setInterval>|undefined;
 private constructor(roomCode:string,wire:GuestWire,slot:number,players:PlayerInfo[]){
  this.roomCode=roomCode;this.wire=wire;this.slot=slot;this.players=players;
  wire.onData(raw=>{const message=raw as HostMessage;
   if(message?.t==='ping')this.send({t:'pong',ts:message.ts});
   else if(message?.t==='pong')this.latency=Math.round(performance.now()-message.ts);
   else this.onMessage(message);
  });
  wire.onClose(()=>{this.stopPinging();this.onClose('connection-closed')});
 }
 static async create(roomCode:string,name:string,model:VoxelModel):Promise<NetGuest> {
  const wire=await createGuestWire(roomCode);
  return new Promise<NetGuest>((resolve,reject)=>{
   let settled=false;
   const fail=(error:unknown)=>{if(settled)return;settled=true;try{wire.peer.destroy()}catch{}reject(error)};
   const timer=setTimeout(()=>fail(new Error('welcome-timeout')),15000);
   wire.onData(raw=>{
    const message=raw as HostMessage;
    if(message?.t==='welcome'&&!settled){settled=true;clearTimeout(timer);resolve(new NetGuest(roomCode,wire,message.you,message.players))}
   });
   wire.onClose(()=>fail(new Error('connection-closed')));
   wire.send({t:'join',name,model});
  });
 }
 send(message:GuestMessage){this.wire.send(message)}
 startPinging(){this.pingTimer??=setInterval(()=>this.send({t:'ping',ts:performance.now()}),2000)}
 stopPinging(){if(this.pingTimer){clearInterval(this.pingTimer);this.pingTimer=undefined}}
 leave(){this.stopPinging();try{this.wire.peer.destroy()}catch{}}
 static describeError=describeNetError;
}
