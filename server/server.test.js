import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pepeguesser-'));
const { open } = await import('./store.js'), { Blocks, HIDDEN } = await import('./blocks.js'), { Uploads, Refuse } = await import('./upload.js');
const { readNbt } = await import('./nbt.js'), { decode, caveTop, convert, openBlob } = await import('./chunk.js'), { score } = await import('./game.js'), { decodePng, encodePng } = await import('./png.js');
const db = open(), blocks = new Blocks(db);

// ---- маленький писатель NBT ----
const s = (v) => { const b = Buffer.from(v), l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); }, i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
const tag = (t, k, v) => Buffer.concat([Buffer.from([t]), s(k), v]), end = Buffer.from([0]);
const comp = (...a) => Buffer.concat([...a, end]), list = (t, a) => Buffer.concat([Buffer.from([t]), i32(a.length), ...a]);
/** Чанк: камень до y=7, трава на y=8, выше воздух. Внизу замурована руда. */
function chunk(x, z) {
  const pal = [comp(tag(8, '', s('minecraft:air'))), comp(tag(8, 'id', s('minecraft:stone'))), comp(tag(8, 'id', s('minecraft:grass_block')), tag(10, 'properties', comp(tag(8, 'snowy', s('false'))))), comp(tag(8, '', s('minecraft:diamond_ore')))];
  const longs = Buffer.alloc(256 * 8); for (let i = 0; i < 4096; i++) { const y = i >> 8, v = i === 0x355 ? 3 : y < 8 ? 1 : y === 8 ? 2 : 0, l = i >> 4; longs.writeBigUInt64BE(longs.readBigUInt64BE(l * 8) | (BigInt(v) << BigInt((i & 15) * 4)), l * 8); }
  const sky = Buffer.alloc(2048); sky.fill(255, 8 * 128 + 128);
  const sec = comp(tag(1, 'Y', Buffer.from([0])), tag(10, 'block_states', comp(tag(9, 'palette', list(10, pal)), tag(12, 'data', Buffer.concat([i32(256), longs])))), tag(10, 'biomes', comp(tag(9, 'palette', list(8, [s('minecraft:plains')])))), tag(7, 'SkyLight', Buffer.concat([i32(2048), sky])));
  return Buffer.concat([Buffer.from([10]), s(''), comp(tag(3, 'xPos', i32(x)), tag(3, 'zPos', i32(z)), tag(9, 'sections', list(10, [sec])))]);
}
const pack = (meta, rows) => { const j = Buffer.from(JSON.stringify(meta)), l = Buffer.alloc(2); l.writeUInt16BE(j.length); return zlib.gzipSync(Buffer.concat([Buffer.from('PGU1'), l, j, ...rows.flatMap(([x, z, ts, b]) => [i32(x), i32(z), i32(ts), i32(b.length), b])])); };
const req = (token = 'a'.repeat(40), name = 'Tester') => ({ headers: { 'x-token': token, 'x-name': name }, socket: { remoteAddress: '1.1.1.1' } });
const meta = { seed: '-123', dim: 'minecraft:overworld' };

test('чанк: видимое остаётся, замурованное скрыто', () => {
  const c = () => decode(readNbt(chunk(0, 0)), blocks), b = openBlob(convert(c(), () => c(), blocks).blob);
  assert.equal(blocks.list[b.id(3, 8, 3)].name, 'grass_block');
  assert.equal(b.id(3, 9, 3), 0);
  assert.equal(b.id(3, 5, 3), HIDDEN);
  assert.equal(b.id(5, 3, 5), HIDDEN, 'руда не уходит в браузер');
  assert.equal(b.light(3, 9, 3) >> 4, 15);
});
test('чанк: тень под крышей видна, пещеры ниже земли скрыты', () => {
  const c = (caves) => { const d = decode(readNbt(chunk(0, 0)), blocks); d.secs.get(0).sky.fill(0); d.caves = caves; return d; };
  assert.equal(openBlob(convert(c(0), () => c(0), blocks).blob).id(3, 9, 3), 0); assert.equal(openBlob(convert(c(56), () => c(56), blocks).blob).id(3, 9, 3), HIDDEN);
  assert.equal(caveTop([1, 2]), 56); assert.equal(caveTop(Array(4800).fill(0)), -8); assert.equal(caveTop(Array(4800).fill(67)), 56);
});
test('загрузка: приём, повтор, обновление, название мира', async () => {
  const changes = [], u = new Uploads(db, (m) => changes.push(m)), who = u.person(req());
  assert.deepEqual(u.have({ ...meta, chunks: [[0, 0, 1000]] }, who).want, [0]);
  assert.deepEqual(await u.upload(pack(meta, [[0, 0, 1000, chunk(0, 0)], [1, 0, 1000, chunk(9, 9)]]), who), { accepted: 1, fresh: 1, bad: 1 });
  assert.deepEqual(u.have({ ...meta, chunks: [[0, 0, 1000], [0, 0, 9000]] }, who).want, [1]);
  assert.equal((await u.upload(pack(meta, [[0, 0, 500, chunk(0, 0)]]), who)).accepted, 0, 'старое не затирает новое');
  u.have({ ...meta, dim: 'minecraft:the_nether', chunks: [] }, who); u.have({ ...meta, name: 'Ресурсы #1', chunks: [] }, who);
  assert.deepEqual(db.prepare('SELECT name FROM worlds ORDER BY id').all().map((w) => w.name), ['Ресурсы #1', 'Ресурсы #1']);
  u.have({ ...meta, name: 'Чужое', chunks: [] }, who); assert.equal(db.prepare('SELECT name FROM worlds LIMIT 1').get().name, 'Ресурсы #1', 'название не перебивается');
});
test('загрузка: мусор отклоняется', async () => {
  const u = new Uploads(db, () => {}), who = u.person(req());
  assert.throws(() => u.person(req('short')), Refuse); assert.throws(() => u.person(req(undefined, '<b>')), Refuse);
  assert.throws(() => u.have({ seed: '0', dim: 'minecraft:overworld', chunks: [] }, who), Refuse);
  assert.throws(() => u.have({ ...meta, name: '<script>', chunks: [] }, who), Refuse);
  await assert.rejects(u.upload(Buffer.from('нет'), who), Refuse);
  await assert.rejects(u.upload(zlib.gzipSync(Buffer.alloc(70 << 20)), who), Refuse);
  assert.equal((await u.upload(pack(meta, [[5, 5, 1, Buffer.from([10, 0, 0, 9, 0, 1, 65, 9, 127, 255, 255, 255])]]), who)).bad, 1);
  db.prepare('UPDATE people SET banned = 1').run(); assert.throws(() => u.person(req()), (e) => e.status === 403);
});
test('очки и png', () => {
  assert.equal(score(0, 9000), 5000); assert.ok(score(300, 9000) > score(900, 9000)); assert.ok(score(9000, 9000) < 5);
  const px = Uint8Array.from({ length: 64 }, (_, i) => (i * 37) & 255); assert.deepEqual(decodePng(encodePng(4, 4, px)).data, px);
});

// ---------- игры, игроки, комнаты ----------
const { Players } = await import('./players.js'), { Rooms, HP } = await import('./rooms.js');
const { Game } = await import('./game.js');
const pdb = open(), players = new Players(pdb), key = (c) => ({ headers: { 'x-player': c.repeat(40) } });
const spot = { world: 1, x: 100, y: 70, z: 100, yaw: 0 };
/** Игра без настоящей карты: место всегда одно. */
const fake = () => { const g = new Game(pdb, blocks); g.worlds = [{ id: 1, name: 'Мир', bounds: [0, 0, 8000, 8000], spots: [[1, 1, 1]] }]; g.spot = () => ({ ...spot }); g.scene = () => Buffer.from('x'); return g; };
const near = { world: 1, x: 100, z: 100 }, far = { world: 1, x: 7000, z: 7000 };

test('ники: занятый не отдаётся, свой можно сменить', () => {
  assert.equal(players.rename(key('a'), 'Alice').name, 'Alice'); players.rename(key('b'), 'Bob'); players.rename(key('c'), 'Carol');
  assert.throws(() => players.rename(key('b'), 'alice'), (e) => e.status === 409); assert.throws(() => players.rename(key('b'), 'х'), (e) => e.status === 400);
  assert.equal(players.rename(key('a'), 'Alice2').id, players.rename(key('a'), 'Alice').id);
});
test('одиночные режимы: пять раундов, бесконечный, лимит, испытание дня', () => {
  const g = fake(), c = g.create({}); for (let i = 0; i < 5; i++) { assert.ok(g.round(c.id, i)); assert.equal(g.guess(c.id, i, near).r.points, 5000); }
  assert.equal(g.round(c.id, 5), null); assert.equal(g.guess(c.id, 4, near).again, true, 'повторный ответ не считается');
  const e = g.create({ mode: 'endless' }); for (let i = 0; i < 40; i++) { assert.ok(g.round(e.id, i)); g.guess(e.id, i, far); } assert.equal(e.rounds, null);
  assert.equal(g.guess(e.id, 40, near), null, 'нельзя ответить, не открыв раунд');
  const l = g.create({ limit: 30 }); g.round(l.id, 0); g.games.get(l.id).served -= 60000; assert.equal(g.guess(l.id, 0, near).r.points, 0, 'опоздал');
  assert.deepEqual(g.daily('2026-01-01'), g.daily('2026-01-01'));
});
const stream = () => { const s = { last: null, write(m) { if (m.startsWith('data')) s.last = JSON.parse(m.slice(6)); }, on(_, f) { s.close = f; }, end() {} }; return s; };
const enter = (hub, r, who) => { const { r: room, p } = hub.player(r.code, r.key), s = stream(); room.listen(p, s); return { room, p, s, id: who.id }; };
test('дуэль: урон, скрытые ответы, победа, рейтинг', () => {
  const hub = new Rooms(fake(), players), A = players.byToken.get(players.hash(key('a'))), B = players.byToken.get(players.hash(key('b')));
  const a = enter(hub, hub.match(A), A), rb = hub.match(B), b = enter(hub, rb, B); assert.equal(rb.code, a.room.code, 'соперники попали в одну комнату');
  for (let i = 0; i < 12 && a.room.phase !== 'over'; i++) {
    assert.equal(a.room.phase, 'load'); for (const q of [a, b]) q.room.act(q.p, 'ready', { n: q.room.n }); assert.equal(a.room.phase, 'play');
    a.room.act(a.p, 'guess', near); assert.equal(b.s.last.players.find((p) => p.id === A.id).guessed, true); assert.ok(!JSON.stringify(b.s.last).includes('"x"'), 'чужой ответ не утекает'); assert.ok(b.s.last.left <= 15000);
    b.room.act(b.p, 'guess', far); assert.equal(a.room.phase, 'reveal'); assert.equal(a.s.last.answer.x, 100); for (const q of [a, b]) q.room.act(q.p, 'ready', { n: q.room.n });
  }
  assert.equal(a.room.phase, 'over'); assert.equal(a.room.winner, A.id); assert.equal(a.room.n, 2, 'около 5000 урона за раунд из ' + HP);
  const t = players.top().duels; assert.deepEqual(t.map((p) => [p.name, p.value]), [['Alice', 1016], ['Bob', 984]]); a.room.close();
});
test('комната: только хозяин начинает, выход соперника завершает игру', () => {
  const hub = new Rooms(fake(), players), [A, B, C] = ['a', 'b', 'c'].map((c) => players.byToken.get(players.hash(key(c))));
  const ra = hub.create(A), a = enter(hub, ra, A), b = enter(hub, hub.join(ra.code.toLowerCase(), B), B);
  a.room.act(a.p, 'settings', { world: null, mode: 'points', limit: 30, rounds: 3 }); b.room.act(b.p, 'settings', { mode: 'duel' }); assert.equal(a.room.settings.mode, 'points');
  b.room.act(b.p, 'start', {}); assert.equal(a.room.phase, 'lobby'); a.room.act(a.p, 'start', {}); assert.equal(a.room.phase, 'load');
  assert.throws(() => hub.join(ra.code, C), (e) => e.status === 409); assert.throws(() => hub.player(ra.code, 'нет'), (e) => e.status === 403);
  b.room.act(b.p, 'leave', {}); assert.equal(a.room.phase, 'over'); assert.equal(a.room.winner, A.id); a.room.close(); assert.equal(hub.rooms.size, 0);
});

test('миры: подмиры лежат в папке своего мира', async () => {
  const { label, sub } = await import('./store.js'), w = (dim, name = 'Постройки #2') => ({ name, dim: `minecraft:${dim}` });
  assert.deepEqual(['overworld', 'the_nether', 'world_art'].map((d) => [label(w(d)), sub(w(d))]), [['Постройки #2', null], ['Постройки #2, Незер', 'Незер'], ['Постройки #2, Мир артов', 'Мир артов']]);
  assert.equal(sub(w('the_end', 'Энд')), null);
});

test('онлайн: только настоящие игроки', () => {
  const hub = new Rooms(fake(), players), A = players.byToken.get(players.hash(key('a'))), B = players.byToken.get(players.hash(key('b'))), on = (c, play) => players.online(key(c), play, hub.rooms.values());
  assert.deepEqual([on('x', false).solo, on('x', true).solo, on('x', true).solo, on('y', true).solo, on('y', false).solo], [0, 1, 1, 2, 1]);
  const a = enter(hub, hub.match(A), A); assert.deepEqual([on('x', true).waiting, on('x', true).net], [1, 0]); enter(hub, hub.match(B), B); assert.deepEqual([on('x', true).waiting, on('x', true).net], [0, 2]); a.room.close();
  players.solo.set('старый', Date.now() - 100000); assert.equal(on('x', false).solo, 0); const n = on('x', false).today; players.played(); assert.equal(on('x', false).today, n + 1);
});
