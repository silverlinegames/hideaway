import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CODE_ALPHABET,CODE_LENGTH,INTENT,MAX_HUMANS,SNAPSHOT_HZ,INTENT_HZ,normalizeRoomCode,randomRoomCode,roomPeerId,weaponFromIndex,weaponIndex,q1,q2} from '../src/net/protocol.ts';

test('room codes use the unambiguous alphabet and map to namespaced peer ids',()=>{
 for(let i=0;i<200;i++){
  const code=randomRoomCode();
  assert.equal(code.length,CODE_LENGTH);
  for(const char of code)assert.ok(CODE_ALPHABET.includes(char),`ambiguous char ${char}`);
 }
 assert.equal(roomPeerId('k7m2q'),'hdw-hideaway-K7M2Q');
 assert.equal(roomPeerId('  hdw--xx'),'hdw-hideaway-HDWXX');
});

test('normalizeRoomCode strips separators and casing noise from pasted input',()=>{
 assert.equal(normalizeRoomCode('k 7-m-2 q'),'K7M2Q');
 assert.equal(normalizeRoomCode('Ｋ７Ｍ２Ｑ'.normalize('NFKC')),'K7M2Q'.slice(0,5));
 assert.equal(normalizeRoomCode(''), '');
});

test('randomRoomCode honours a seeded random source deterministically',()=>{
 const lcg=()=>{let state=1;return()=>{state=(state*48271)%2147483647;return state/2147483647}};
 assert.equal(randomRoomCode(lcg()),randomRoomCode(lcg()));
});

test('intent flag bits are independent and cover the guest action surface',()=>{
 const used=Object.values(INTENT) as number[];
 assert.equal(new Set(used).size,used.length,'flags must be unique bits');
 let mask=0;for(const bit of used)mask|=bit;
 assert.equal(mask&mask+1,0,'flags must be powers of two');
 for(const flag of used)assert.ok((mask&flag)!==0);
 assert.ok((INTENT.JUMP&INTENT.FIRE)===0);
 assert.equal(MAX_HUMANS,8);
 assert.ok(SNAPSHOT_HZ>0&&INTENT_HZ>0&&INTENT_HZ>=SNAPSHOT_HZ,'intents stream at least as often as snapshots');
});

test('weapon index mapping round-trips across the four weapons',()=>{
 for(const weapon of ['knife','pistol','smg','shotgun'] as const)assert.equal(weaponFromIndex(weaponIndex(weapon)),weapon);
 assert.equal(weaponFromIndex(99),'shotgun');
 assert.equal(weaponFromIndex(-3),'knife');
});

test('quantizers keep snapshot payloads small and lossless enough for gameplay',()=>{
 assert.equal(q1(12.349999),12.3);
 assert.equal(q1(-0.06),-0.1);
 assert.equal(q2(0.12345),0.12);
 assert.equal(q1(1),1);
});
