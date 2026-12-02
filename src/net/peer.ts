import {roomPeerId} from './protocol.ts';

/** Minimal structural types so the rest of the game never imports PeerJS directly. */
export interface NetConnection {
 peer:string;
 open:boolean;
 send(data:unknown):void;
 close():void;
 on?(event:string,handler:(...args:any[])=>void):unknown;
}
export interface NetPeer {
 id:string;
 destroy():void;
}
interface PeerLike extends NetPeer {
 connect(id:string,options:Record<string,unknown>):NetConnection;
 on(event:string,handler:(...args:any[])=>void):unknown;
}
type PeerConstructor=new (idOrOptions:string|Record<string,unknown>,options?:Record<string,unknown>)=>PeerLike;

const PEERJS_CDN='https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js';
let peerjs:Promise<PeerConstructor>|undefined;
/**
 * PeerJS loads on demand — only when a room is actually opened — from a CDN.
 * Solo/offline play never requests it, keeping the game fully self-hosted.
 */
export function loadPeerJS():Promise<PeerConstructor> {
 peerjs??=new Promise<PeerConstructor>((resolve,reject)=>{
  const existing=(window as unknown as {Peer?:PeerConstructor}).Peer;
  if(existing){resolve(existing);return}
  const script=document.createElement('script');
  script.src=PEERJS_CDN;script.async=true;
  script.onload=()=>{const Peer=(window as unknown as {Peer?:PeerConstructor}).Peer;Peer?resolve(Peer):reject(new Error('peerjs-load-failed'))};
  script.onerror=()=>reject(new Error('peerjs-cdn-unreachable'));
  document.head.append(script);
 });
 return peerjs;
}

export interface HostWire {
 peer:NetPeer;
 broadcast(data:unknown):void;
 sendTo(playerKey:string,data:unknown):void;
 onGuest(key:string,handlers:{onOpen:()=>void;onData:(data:unknown)=>void;onClose:()=>void}):void;
 dropGuest(key:string):void;
}
export interface GuestWire {
 peer:NetPeer;
 conn:NetConnection;
 send(data:unknown):void;
 onData(handler:(data:unknown)=>void):void;
 onClose(handler:()=>void):void;
 onError(handler:(error:unknown)=>void):void;
}

export function createHostWire(roomCode:string,onGuest:(key:string,conn:NetConnection)=>void,onError:(error:unknown)=>void):Promise<HostWire> {
 return loadPeerJS().then(Peer=>new Promise<HostWire>((resolve,reject)=>{
  const peer=new Peer(roomPeerId(roomCode),{debug:0});
  let settled=false;
  peer.on('open',()=>{
   if(settled)return;settled=true;
   const guests=new Map<string,NetConnection>();
   const pending=new Map<string,unknown[]>();
   peer.on('connection',(conn:NetConnection)=>{
    guests.set(conn.peer,conn);
    onGuest(conn.peer,conn);
   });
   resolve({
    peer,
    broadcast:data=>{for(const conn of guests.values())if(conn.open)conn.send(data)},
    // Sends before the channel opens (e.g. the welcome right after accept) are queued and flushed on open.
    sendTo:(key,data)=>{
     const conn=guests.get(key);if(!conn)return;
     if(conn.open)conn.send(data);
     else{const queue=pending.get(key)??[];queue.push(data);pending.set(key,queue)}
    },
    onGuest:(key,handlers)=>{
     const conn=guests.get(key);if(!conn)return;
     (conn as {on?:(event:string,handler:(...args:any[])=>void)=>unknown}).on?.('open',()=>{
      const queue=pending.get(key);
      if(queue){for(const data of queue)if(conn.open)conn.send(data);pending.delete(key)}
      handlers.onOpen();
     });
     (conn as {on?:(event:string,handler:(...args:any[])=>void)=>unknown}).on?.('data',handlers.onData);
     (conn as {on?:(event:string,handler:(...args:any[])=>void)=>unknown}).on?.('close',()=>{guests.delete(key);pending.delete(key);handlers.onClose()});
    },
    dropGuest:key=>{const conn=guests.get(key);if(conn){conn.close();guests.delete(key)}},
   });
  });
  peer.on('error',(error:unknown)=>{
   if(settled){onError(error);return}
   settled=true;peer.destroy();reject(error);
  });
  (peer as {on?:(event:string,handler:(...args:any[])=>void)=>unknown}).on?.('disconnected',()=>{try{(peer as unknown as {reconnect:()=>void}).reconnect()}catch{/* server link lost; guests keep their data channels */}});
 }));
}

export function createGuestWire(roomCode:string):Promise<GuestWire> {
 return loadPeerJS().then(Peer=>new Promise<GuestWire>((resolve,reject)=>{
  const peer=new Peer({debug:0});
  let settled=false;
  peer.on('open',()=>{
   const conn=peer.connect(roomPeerId(roomCode),{reliable:true});
   const fail=(error:unknown)=>{if(settled)return;settled=true;try{peer.destroy()}catch{};reject(error)};
   (peer as {on?:(event:string,handler:(...args:any[])=>void)=>unknown}).on?.('error',(error:unknown)=>{if(!settled)fail(error)});
   conn.on?.('open',()=>{
    if(settled)return;settled=true;
    resolve({
     peer,
     conn,
     send:data=>{if(conn.open)conn.send(data)},
     onData:handler=>{conn.on?.('data',handler)},
     onClose:handler=>{conn.on?.('close',handler)},
     onError:handler=>{conn.on?.('error',handler)},
    });
   });
   conn.on?.('error',(error:unknown)=>fail(error));
   setTimeout(()=>fail(new Error('connection-timeout')),20000);
  });
  peer.on('error',(error:unknown)=>{if(!settled){settled=true;try{peer.destroy()}catch{};reject(error)}});
 }));
}

export function describeNetError(error:unknown):string {
 const type=(error as {type?:string})?.type;
 switch(type){
  case 'peer-unavailable':return '房间不存在或已关闭';
  case 'unavailable-id':return '房间码被占用，请重新创建';
  case 'network':return '网络不可用，请检查连接';
  case 'browser-incompatible':return '浏览器不支持 WebRTC';
  case 'webrtc':return 'WebRTC 连接失败，请更换网络重试';
  default:return error instanceof Error&&(error.message==='connection-timeout'||error.message==='welcome-timeout')?'连接超时，请重试':error instanceof Error&&error.message==='peerjs-cdn-unreachable'?'无法加载联网组件，请检查网络后重试':error instanceof Error&&error.message==='peerjs-load-failed'?'联网组件加载失败，请刷新页面':'连接出现错误';
 }
}
