import type {WeaponId,VoxelModel,Phase,GameSettings,Role} from '../contracts.ts';

/** Wire protocol for room-based PeerJS multiplayer. All messages are plain JSON objects. */
export const ROOM_PREFIX='hdw-hideaway-';
export const MAX_HUMANS=8;
export const SNAPSHOT_HZ=15;
export const INTENT_HZ=20;
export const CODE_ALPHABET='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH=5;

export function randomRoomCode(random:()=>number=Math.random,length=CODE_LENGTH):string {
 let code='';
 for(let i=0;i<length;i++)code+=CODE_ALPHABET[Math.floor(random()*CODE_ALPHABET.length)];
 return code;
}
export function normalizeRoomCode(input:string):string {
 return input.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12);
}
export function roomPeerId(code:string):string { return ROOM_PREFIX+normalizeRoomCode(code); }

/** Intent flag bits: compact movement + action wishes sent by guests every tick. */
export const INTENT={SPRINT:1,JUMP:2,CROUCH:4,AIM:8,FIRE:16,TAUNT:32,RELOAD:64,SWITCH:128,RACK:256,CLIMB:512} as const;

export interface IntentData {t:'intent';a:[number,number];y:number;p:number;m:number;c:[number,number]}
export interface PlayerInfo {id:number;name:string;connected:boolean}
export interface ActorNetModel {id:number;name:string;model:VoxelModel}
export type FxEvent=['trace',number,number,number,number,number,number]|['burst',number,number,number,number,number]|['sound',string,number,number,number,string]|['hitmark'];

export interface StartPayload {t:'start';mode:'practice'|'hunt';settings:GameSettings;roles:Role[];names:string[];models:ActorNetModel[];hostName:string}
export interface SnapshotActor {
 i:number;p:[number,number,number];v:[number,number,number];y:number;pt:number;hp:number;al:0|1;sc:number;
 w:WeaponId;am:number;rs:number;fl:number;t:[number,number,number,number,number,number];cd:number
}
export interface SnapshotData {t:'snap';ph:Phase;r:number;rem:number;el:number;win:string;a:SnapshotActor[]}
export type HostMessage=
 |{t:'welcome';you:number;players:PlayerInfo[]}
 |{t:'lobby';players:PlayerInfo[]}
 |StartPayload
 |SnapshotData
 |{t:'phase';phase:Phase;round:number;remaining:number;winner:string;reveal:number[];revealDuration:number}
 |{t:'fx';e:FxEvent[]}
 |{t:'toast';msg:string}
 |{t:'hitmark'}
 |{t:'model';id:number;model:VoxelModel}
 |{t:'edit-rejected';reason:string}
 |{t:'ping';ts:number}
 |{t:'pong';ts:number}
 |{t:'room-closed';reason:string};
export type GuestMessage=
 |{t:'join';name:string;model:VoxelModel}
 |IntentData
 |{t:'mymodel';model:VoxelModel}
 |{t:'edit';model:VoxelModel}
 |{t:'name';name:string}
 |{t:'ping';ts:number}
 |{t:'pong';ts:number};

export const WEAPON_ORDER:WeaponId[]=['knife','pistol','smg','shotgun'];
export function weaponFromIndex(index:number):WeaponId { return WEAPON_ORDER[Math.max(0,Math.min(3,index))]??'pistol'; }
export function weaponIndex(weapon:WeaponId):number { const index=WEAPON_ORDER.indexOf(weapon); return index<0?1:index; }
/** Round numbers so repeated snapshots stay small on the wire. */
export const q1=(n:number)=>Math.round(n*10)/10;
export const q2=(n:number)=>Math.round(n*100)/100;
