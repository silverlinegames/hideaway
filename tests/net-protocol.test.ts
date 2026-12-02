import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  ROOM_CODE_LENGTH, ROOM_ALPHABET, generateRoomCode, normalizeRoomCode, isValidRoomCode, peerIdForRoom,
  packNetFlags, unpackNetFlags, decodeNetMessage, encodeNetMessage, RemoteInterpolator, lerpAngle,
  NET_FLAG_CROUCH, NET_FLAG_AIM, NET_FLAG_SPRINT, NET_FLAG_ALIVE, NET_FLAG_EDITING, NET_FLAG_GROUNDED,
} from '../src/net.ts';

test('room codes use the unambiguous alphabet, keep their length and reject broken random sources', () => {
  for (let i = 0; i < 200; i++) {
    const code = generateRoomCode();
    assert.equal(code.length, ROOM_CODE_LENGTH);
    for (const character of code) assert.ok(ROOM_ALPHABET.includes(character), code);
    assert.ok(isValidRoomCode(code));
  }
  const sequence: number[] = [0, .3, .6, .9, .99];
  assert.equal(generateRoomCode(() => 0), ROOM_ALPHABET[0].repeat(ROOM_CODE_LENGTH));
  const firstFive = generateRoomCode(() => sequence[0] ?? 0);
  assert.equal(firstFive, ROOM_ALPHABET[0].repeat(ROOM_CODE_LENGTH));
  assert.throws(() => generateRoomCode(() => 1.5));
  assert.throws(() => generateRoomCode(() => -0.1));
});

test('room codes normalize user input but still require exactly five valid characters', () => {
  assert.equal(normalizeRoomCode(' ab3-k7 '), 'AB3K7');
  assert.equal(normalizeRoomCode('１２３４５'), '');
  assert.ok(isValidRoomCode('AB3K7'));
  assert.ok(!isValidRoomCode('AB3K'));       // too short
  assert.ok(!isValidRoomCode('AB3K77'));     // too long
  assert.ok(!isValidRoomCode('AB0K7'));      // 0 and O and I are excluded glyphs
  assert.ok(!isValidRoomCode('ab3k7'));      // lowercase is not a valid code, only input
  assert.equal(peerIdForRoom('ab3k7'), `hideaway-room-AB3K7`);
});

test('state flags survive a pack and unpack round trip', () => {
  const source = {crouch: true, aim: false, sprint: true, alive: true, editing: false, grounded: true};
  const flags = unpackNetFlags(packNetFlags(source));
  assert.deepEqual(flags, source);
  assert.equal(packNetFlags({}), 0);
  assert.equal(NET_FLAG_CROUCH | NET_FLAG_AIM | NET_FLAG_SPRINT | NET_FLAG_ALIVE | NET_FLAG_EDITING | NET_FLAG_GROUNDED, 63);
  assert.deepEqual(unpackNetFlags(63), {crouch: true, aim: true, sprint: true, alive: true, editing: true, grounded: true});
});

test('the message codec validates every inbound payload and drops malformed traffic', () => {
  const hello = decodeNetMessage(encodeNetMessage({t: 'hello', name: '小明'}));
  assert.deepEqual(hello, {t: 'hello', name: '小明'});
  assert.equal(decodeNetMessage('not json'), null);
  assert.equal(decodeMessageType('{"t":"nope"}'), null);
  assert.equal(decodeNetMessage({t: 'state', slot: 1, p: [0, 0, 0], y: 0, pt: 0, w: 'laser', fl: 0}), null);
  assert.equal(decodeNetMessage({t: 'state', slot: 1, p: [0, NaN, 0], y: 0, pt: 0, w: 'pistol', fl: 0}), null);
  const damage = decodeNetMessage({t: 'damage', slot: 1, hp: 40, alive: true, killer: 0, point: [1, 2, 3]});
  assert.ok(damage && damage.t === 'damage');
  assert.equal(decodeNetMessage({t: 'damage', slot: 1, hp: 'lots', alive: true, killer: 0, point: [1, 2, 3]}), null);
  const state = decodeNetMessage(encodeNetMessage({t: 'state', slot: 3, p: [1.25, 2, 3], y: -1.5, pt: .2, w: 'smg', fl: packNetFlags({alive: true, sprint: true})})) as Extract<ReturnType<typeof decodeNetMessage>, {t: 'state'}>;
  assert.deepEqual(state, {t: 'state', slot: 3, p: [1.25, 2, 3], y: -1.5, pt: .2, w: 'smg', fl: packNetFlags({alive: true, sprint: true})});
  const phase = decodeNetMessage({t: 'phase', phase: 'hunt', remaining: 12.5, round: 2, scores: [{slot: 0, score: 4}, {slot: 2, score: 'x'}, {}]});
  assert.ok(phase && phase.t === 'phase');
  if (phase && phase.t === 'phase') assert.deepEqual(phase.scores, [{slot: 0, score: 4}]);
  assert.equal(decodeNetMessage({t: 'phase', phase: 'menu', remaining: 1, round: 1, roles: ['hider', 'emperor']}), null);
  assert.deepEqual(decodeNetMessage({t: 'bye'}), {t: 'bye'});
  const longName = decodeNetMessage({t: 'hello', name: '  '.padEnd(40, '甲')});
  assert.ok(longName && longName.t === 'hello' && longName.name.length === 24, 'names are trimmed to 24 characters');
  assert.equal(decodeNetMessage({t: 'hello', name: '   '}), null);
});

function decodeMessageType(raw: string) { return decodeNetMessage(raw); }

test('remote interpolation glides between samples, wraps yaw and freezes instead of extrapolating', () => {
  const interpolator = new RemoteInterpolator();
  assert.equal(interpolator.sample(), null);
  interpolator.push({time: 10, x: 0, y: 0, z: 0, yaw: 0});
  const single = interpolator.sample(.12);
  assert.ok(single);
  assert.equal(single!.x, 0);
  interpolator.push({time: 10.1, x: 10, y: 0, z: 0, yaw: Math.PI * .9});
  const mid = interpolator.sample(.05); // halfway between the two samples
  assert.ok(mid);
  assert.ok(Math.abs(mid!.x - 5) < .01);
  // Halfway on the short arc from 0 to 0.9π.
  assert.ok(Math.abs(mid!.yaw - Math.PI * .45) < .01, `yaw ${mid!.yaw}`);
  const newest = interpolator.sample(0);
  assert.ok(newest);
  assert.equal(newest!.x, 10);
  const frozen = interpolator.sample(.5); // older than the first sample: clamp, never extrapolate
  assert.equal(frozen!.x, 0);
  interpolator.reset();
  assert.equal(interpolator.sample(), null);
  assert.equal(interpolator.count, 0);
});

test('angle interpolation always takes the shortest path around the circle', () => {
  // 0 -> 1.5π is shorter backwards (−0.5π), so the midpoint sits at −0.25π.
  assert.ok(Math.abs(lerpAngle(0, Math.PI * 1.5, .5) + Math.PI * .25) < 1e-9);
  // 1.9π -> −1.9π wraps forward through 2π, landing the midpoint at 2π (≡ 0).
  const wrapped = lerpAngle(Math.PI * 1.9, -Math.PI * 1.9, .5);
  assert.ok(Math.min(Math.abs(wrapped - Math.PI * 2), Math.abs(wrapped)) < 1e-9, `got ${wrapped}`);
  assert.ok(Math.abs(lerpAngle(1, 1, .7) - 1) < 1e-9);
});

test('the interpolator keeps only a bounded window of samples', () => {
  const interpolator = new RemoteInterpolator();
  for (let i = 0; i < 40; i++) interpolator.push({time: i, x: i, y: 0, z: 0, yaw: 0});
  assert.ok(interpolator.count <= 16);
  const latest = interpolator.sample(0)!;
  assert.ok(latest.x >= 39, `kept the newest sample, got ${latest.x}`);
});
