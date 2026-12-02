import type {GameSettings, Phase, Role, VoxelModel, WeaponId} from './contracts.ts';

/*
 * Real multiplayer over PeerJS: one host peer owns the room code, clients connect
 * through the public PeerJS broker and then talk peer-to-peer. The host is
 * authoritative for phases, roles and damage; movement is client-side with
 * short interpolation buffers, which keeps the game fluid without a server.
 */

// ---------------------------------------------------------------- room codes

export const ROOM_CODE_LENGTH = 5;
/** Ambiguous glyphs (0/O, 1/I) are excluded so codes survive voice chat. */
export const ROOM_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateRoomCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const index = Math.floor(random() * ROOM_ALPHABET.length);
    if (index < 0 || index >= ROOM_ALPHABET.length) throw new RangeError('Random source must return [0, 1)');
    code += ROOM_ALPHABET[index];
  }
  return code;
}

export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH * 2);
}

export function isValidRoomCode(code: string): boolean {
  return code.length === ROOM_CODE_LENGTH && [...code].every(character => ROOM_ALPHABET.includes(character));
}

export function peerIdForRoom(code: string): string {
  return `hideaway-room-${normalizeRoomCode(code)}`;
}

// ---------------------------------------------------------------- state flags

export const NET_FLAG_CROUCH = 1;
export const NET_FLAG_AIM = 2;
export const NET_FLAG_SPRINT = 4;
export const NET_FLAG_ALIVE = 8;
export const NET_FLAG_EDITING = 16;
export const NET_FLAG_GROUNDED = 32;

export interface NetFlagSource {crouch?:boolean; aim?:boolean; sprint?:boolean; alive?:boolean; editing?:boolean; grounded?:boolean}
export interface NetFlags {crouch:boolean; aim:boolean; sprint:boolean; alive:boolean; editing:boolean; grounded:boolean}

export function packNetFlags(source:NetFlagSource):number {
  return (source.crouch ? NET_FLAG_CROUCH : 0) | (source.aim ? NET_FLAG_AIM : 0) |
    (source.sprint ? NET_FLAG_SPRINT : 0) | (source.alive ? NET_FLAG_ALIVE : 0) |
    (source.editing ? NET_FLAG_EDITING : 0) | (source.grounded ? NET_FLAG_GROUNDED : 0);
}

export function unpackNetFlags(bits:number):NetFlags {
  const mask = (flag:number) => (bits & flag) === flag;
  return {crouch:mask(NET_FLAG_CROUCH), aim:mask(NET_FLAG_AIM), sprint:mask(NET_FLAG_SPRINT),
    alive:mask(NET_FLAG_ALIVE), editing:mask(NET_FLAG_EDITING), grounded:mask(NET_FLAG_GROUNDED)};
}

// ---------------------------------------------------------------- protocol

export interface NetPlayerStart {slot:number; name:string; role:Role; model?:VoxelModel}
export interface NetScoreEntry {slot:number; score:number}

export type NetMessage =
  | {t:'hello'; name:string}
  | {t:'welcome'; slot:number; code:string; players:{slot:number; name:string}[]}
  | {t:'lobby'; players:{slot:number; name:string}[]}
  | {t:'start'; round:number; roles:Role[]; players:NetPlayerStart[]; settings:GameSettings}
  | {t:'state'; slot:number; p:[number,number,number]; y:number; pt:number; w:WeaponId; fl:number}
  | {t:'model'; slot:number; model:VoxelModel}
  | {t:'impact'; slot:number; target:number; dmg:number; point:[number,number,number]}
  | {t:'damage'; slot:number; hp:number; alive:boolean; killer:number; point:[number,number,number]}
  | {t:'taunt'; slot:number; forced:boolean; p:[number,number,number]}
  | {t:'phase'; phase:Phase; remaining:number; round:number; winner?:string; scores?:NetScoreEntry[]; roles?:Role[]; players?:NetPlayerStart[]}
  | {t:'bye'};

const finite = (value:unknown):value is number => typeof value === 'number' && Number.isFinite(value);
const integer = (value:unknown):value is number => typeof value === 'number' && Number.isInteger(value);
const finitePoint = (value:unknown):value is [number,number,number] =>
  Array.isArray(value) && value.length === 3 && value.every(finite);

/** Validates any inbound payload; unknown or malformed traffic is dropped silently. */
export function decodeNetMessage(raw:unknown):NetMessage | null {
  let message:unknown;
  if (typeof raw === 'string') { try { message = JSON.parse(raw); } catch { return null; } }
  else message = raw;
  if (typeof message !== 'object' || message === null) return null;
  const msg = message as Record<string, unknown>;
  switch (msg.t) {
    case 'hello': return typeof msg.name === 'string' && msg.name.trim() ? {t:'hello', name:msg.name.slice(0, 24)} : null;
    case 'welcome':
      if (!integer(msg.slot) || typeof msg.code !== 'string' || !Array.isArray(msg.players)) return null;
      return {t:'welcome', slot:msg.slot, code:msg.code, players:msg.players.filter((p):p is {slot:number;name:string} =>
        p !== null && typeof p === 'object' && integer((p as any).slot) && typeof (p as any).name === 'string')};
    case 'lobby':
      if (!Array.isArray(msg.players)) return null;
      return {t:'lobby', players:msg.players.filter((p):p is {slot:number;name:string} =>
        p !== null && typeof p === 'object' && integer((p as any).slot) && typeof (p as any).name === 'string')};
    case 'start':
      if (!integer(msg.round) || !Array.isArray(msg.roles) || !Array.isArray(msg.players) || msg.players.length === 0) return null;
      if (!msg.roles.every((role:unknown) => role === 'hider' || role === 'hunter')) return null;
      if (!msg.players.every((p:any) => p && integer(p.slot) && typeof p.name === 'string' && (p.role === 'hider' || p.role === 'hunter'))) return null;
      return {t:'start', round:msg.round, roles:msg.roles, players:msg.players, settings:msg.settings as GameSettings};
    case 'state':
      if (!integer(msg.slot) || !finitePoint(msg.p) || !finite(msg.y) || !finite(msg.pt) || !finite(msg.fl)) return null;
      if (msg.w !== 'knife' && msg.w !== 'pistol' && msg.w !== 'smg' && msg.w !== 'shotgun') return null;
      return {t:'state', slot:msg.slot, p:msg.p, y:msg.y, pt:msg.pt, w:msg.w, fl:msg.fl};
    case 'model':
      if (!integer(msg.slot) || typeof msg.model !== 'object' || msg.model === null || !Array.isArray((msg.model as any).parts)) return null;
      return {t:'model', slot:msg.slot, model:msg.model as VoxelModel};
    case 'impact':
      if (!integer(msg.slot) || !integer(msg.target) || !finite(msg.dmg) || !finitePoint(msg.point)) return null;
      return {t:'impact', slot:msg.slot, target:msg.target, dmg:msg.dmg, point:msg.point};
    case 'damage':
      if (!integer(msg.slot) || !finite(msg.hp) || typeof msg.alive !== 'boolean' || !integer(msg.killer) || !finitePoint(msg.point)) return null;
      return {t:'damage', slot:msg.slot, hp:msg.hp, alive:msg.alive, killer:msg.killer, point:msg.point};
    case 'taunt':
      if (!integer(msg.slot) || typeof msg.forced !== 'boolean' || !finitePoint(msg.p)) return null;
      return {t:'taunt', slot:msg.slot, forced:msg.forced, p:msg.p};
    case 'phase':
      if (typeof msg.phase !== 'string' || !finite(msg.remaining) || !integer(msg.round)) return null;
      if (Array.isArray(msg.roles) && !msg.roles.every((role:unknown) => role === 'hider' || role === 'hunter')) return null;
      return {t:'phase', phase:msg.phase as Phase, remaining:msg.remaining, round:msg.round,
        winner:typeof msg.winner === 'string' ? msg.winner : undefined,
        scores:Array.isArray(msg.scores) ? (msg.scores as any[]).filter(s => s && integer(s.slot) && finite(s.score)).map(s => ({slot:s.slot, score:s.score})) : undefined,
        roles:Array.isArray(msg.roles) && msg.roles.every((r:unknown) => r === 'hider' || r === 'hunter') ? msg.roles as Role[] : undefined,
        players:Array.isArray(msg.players) ? (msg.players as any[]).filter(p => p && integer(p.slot) && typeof p.name === 'string' && (p.role === 'hider' || p.role === 'hunter')) : undefined};
    case 'bye': return {t:'bye'};
    default: return null;
  }
}

export function encodeNetMessage(message:NetMessage):string {
  return JSON.stringify(message);
}

// ---------------------------------------------------------------- interpolation

export interface NetPose {time:number; x:number; y:number; z:number; yaw:number}

export function lerpAngle(a:number, b:number, t:number):number {
  let delta = (b - a) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

/**
 * Small ring buffer of received poses. Sampling runs a fixed delay behind the
 * newest pose, so remote players glide instead of teleporting, and freeze in
 * place (never extrapolate) when packets stop arriving.
 */
export class RemoteInterpolator {
  private samples:NetPose[] = [];
  push(pose:NetPose):void {
    this.samples.push(pose);
    if (this.samples.length > 16) this.samples.shift();
  }
  reset():void { this.samples.length = 0; }
  get count():number { return this.samples.length; }
  sample(delay = 0.12):NetPose | null {
    const count = this.samples.length;
    if (count === 0) return null;
    if (count === 1) return this.samples[0];
    const target = this.samples[count - 1].time - Math.max(0, delay);
    for (let i = count - 1; i > 0; i--) {
      const a = this.samples[i - 1], b = this.samples[i];
      if (a.time <= target && target <= b.time) {
        const span = b.time - a.time;
        const k = span > 1e-6 ? (target - a.time) / span : 1;
        return {time:target,
          x:a.x + (b.x - a.x) * k, y:a.y + (b.y - a.y) * k, z:a.z + (b.z - a.z) * k,
          yaw:lerpAngle(a.yaw, b.yaw, k)};
      }
    }
    return this.samples[0];
  }
}

// ---------------------------------------------------------------- transport

export interface TransportHandlers {
  /** Host only: a client finished its handshake. */
  onClientJoin?:(slot:number, name:string) => void;
  /** Host only: a client disconnected. */
  onClientLeave?:(slot:number) => void;
  /** Host receives from `slot`; clients always receive from slot 0 (the host). */
  onData:(slot:number, message:NetMessage) => void;
  /** Client only: the host connection dropped. */
  onHostLost?:() => void;
  /** Peer-level connection trouble, for toasts. */
  onError?:(reason:string) => void;
}

interface PeerLike {
  on(event:string, handler:(...args:any[]) => void):void;
  destroy():void;
  connect(id:string, options?:Record<string, unknown>):ConnectionLike;
}
interface ConnectionLike {
  open:boolean;
  on(event:string, handler:(...args:any[]) => void):void;
  send(data:unknown):void;
  close():void;
}

function waitOpen(listen:(event:'open'|'error', handler:(...args:any[]) => void) => void, rejectTypes:readonly string[], timeoutMs:number, label:string):Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${label} timed out`));
    }, timeoutMs);
    listen('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    });
    listen('error', (error?:{type?:string}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const type = error?.type ?? 'unknown';
      reject(new Error(rejectTypes.includes(type) ? type : `${label} failed: ${type}`));
    });
  });
}

/**
 * Transport over PeerJS. The host owns a deterministic peer id derived from the
 * room code; clients discover it through the public PeerJS broker and then all
 * traffic is direct WebRTC data channels.
 */
export class NetTransport {
  readonly isHost:boolean;
  code = '';
  /** This peer's slot. Host is always 0; clients learn theirs from `welcome`. */
  slot = 0;
  private peer:PeerLike | null = null;
  private conns = new Map<number, ConnectionLike>();
  private nextSlot = 1;
  private handlers:TransportHandlers;
  private destroyed = false;

  private constructor(isHost:boolean, handlers:TransportHandlers) {
    this.isHost = isHost;
    this.handlers = handlers;
  }

  static async host(handlers:TransportHandlers):Promise<NetTransport> {
    const transport = new NetTransport(true, handlers);
    const {default: Peer} = await import('peerjs');
    let lastError = 'room unavailable';
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = generateRoomCode();
      const peer = new Peer(peerIdForRoom(code), {debug: 0}) as unknown as PeerLike;
      try {
        await waitOpen((event, handler) => peer.on(event, handler), ['unavailable-id'], 15000, 'room creation');
        transport.attachPeer(peer, code);
        return transport;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        try { peer.destroy(); } catch { /* already gone */ }
        if (!/unavailable-id|timed out/.test(lastError)) break;
      }
    }
    throw new Error(`could not create a room: ${lastError}`);
  }

  static async join(code:string, name:string, handlers:TransportHandlers):Promise<NetTransport> {
    const normalized = normalizeRoomCode(code);
    if (!isValidRoomCode(normalized)) throw new Error('invalid room code');
    const transport = new NetTransport(false, handlers);
    const {default: Peer} = await import('peerjs');
    const peer = new Peer({debug: 0}) as unknown as PeerLike;
    try {
      await waitOpen((event, handler) => peer.on(event, handler), [], 15000, 'broker connection');
    } catch (error) {
      try { peer.destroy(); } catch { /* already gone */ }
      throw error;
    }
    const connection = peer.connect(peerIdForRoom(normalized), {reliable: true}) as ConnectionLike;
    try {
      await waitOpen((event, handler) => connection.on(event, handler), ['peer-unavailable'], 15000, 'room join');
    } catch (error) {
      try { peer.destroy(); } catch { /* already gone */ }
      throw error;
    }
    transport.peer = peer;
    transport.conns.set(0, connection);
    connection.on('data', (raw:unknown) => {
      if (transport.destroyed) return;
      const message = decodeNetMessage(raw);
      if (message) handlers.onData(0, message);
    });
    connection.on('close', () => { if (!transport.destroyed) handlers.onHostLost?.(); });
    connection.on('error', () => { if (!transport.destroyed) handlers.onHostLost?.(); });
    peer.on('error', (error?:{type?:string}) => {
      if (transport.destroyed) return;
      if (error?.type === 'peer-unavailable') handlers.onHostLost?.();
      else handlers.onError?.(error?.type ?? 'network');
    });
    connection.send(encodeNetMessage({t:'hello', name}));
    return transport;
  }

  private attachPeer(peer:PeerLike, code:string):void {
    this.peer = peer;
    this.code = code;
    peer.on('connection', (connection:ConnectionLike) => {
      const slot = this.nextSlot++;
      let greeted = false;
      connection.on('data', (raw:unknown) => {
        if (this.destroyed) return;
        const message = decodeNetMessage(raw);
        if (!message) return;
        if (message.t === 'hello') {
          if (!greeted) { greeted = true; this.handlers.onClientJoin?.(slot, message.name); }
          return;
        }
        this.handlers.onData(slot, message);
      });
      const drop = () => {
        if (this.conns.get(slot) === connection) this.conns.delete(slot);
        this.handlers.onClientLeave?.(slot);
      };
      connection.on('close', drop);
      connection.on('error', drop);
      this.conns.set(slot, connection);
    });
    peer.on('error', (error?:{type?:string}) => {
      if (this.destroyed) return;
      this.handlers.onError?.(error?.type ?? 'network');
    });
    peer.on('disconnected', () => { if (!this.destroyed) this.handlers.onError?.('disconnected'); });
  }

  /** Client → host; on the host this broadcasts to every client. */
  send(message:NetMessage):void {
    if (this.isHost) this.broadcast(message);
    else this.conns.get(0)?.send(encodeNetMessage(message));
  }

  broadcast(message:NetMessage, excludeSlot?:number):void {
    const payload = encodeNetMessage(message);
    for (const [slot, connection] of this.conns) {
      if (slot === excludeSlot) continue;
      try { if (connection.open) connection.send(payload); } catch { /* dropping a dead socket is fine */ }
    }
  }

  sendTo(slot:number, message:NetMessage):void {
    const connection = this.conns.get(slot);
    try { if (connection?.open) connection.send(encodeNetMessage(message)); } catch { /* ignore */ }
  }

  /** Host only: forward one client's message to the other clients. */
  relay(fromSlot:number, message:NetMessage):void {
    if (this.isHost) this.broadcast(message, fromSlot);
  }

  destroy():void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const connection of this.conns.values()) {
      try { connection.close(); } catch { /* ignore */ }
    }
    this.conns.clear();
    try { this.peer?.destroy(); } catch { /* ignore */ }
    this.peer = null;
  }
}
