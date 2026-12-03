import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateRoomCode,Net} from '../src/net.ts';

test('room codes use the readable alphabet and requested length',()=>{
 for(let i=0;i<200;i++){
  const code=generateRoomCode();
  assert.equal(code.length,5);
  assert.match(code,/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]+$/);
 }
});
test('room codes follow the injected random source deterministically',()=>{
 let call=0;const sequence=()=>[0,0.05,0.5,0.99,0.34][call++%5];
 assert.equal(generateRoomCode(sequence),'ABS9M');
 assert.equal(generateRoomCode(sequence),'ABS9M','the same sequence repeats the same code');
});
test('a fresh Net has no peer, no players and relays nothing until connected',()=>{
 const net=new Net();
 assert.equal(net.peer,null);
 assert.equal(net.isHost,false);
 assert.equal(net.players.size,0);
 assert.equal(net.code,'');
 assert.doesNotThrow(()=>net.send({t:'score',id:1,score:2,total:0}));
 assert.doesNotThrow(()=>net.broadcast({t:'score',id:1,score:2,total:0}));
});
test('disposing before hosting or joining is always safe',()=>{
 const net=new Net();
 net.dispose();net.dispose();
 assert.equal(net.peer,null);
});
