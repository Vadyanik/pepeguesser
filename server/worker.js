// Фоновый поток: превращает сырые чанки в данные для браузера.
import { parentPort } from 'node:worker_threads';
import zlib from 'node:zlib';
import { open, tx } from './store.js';
import { readNbt } from './nbt.js';
import { Blocks } from './blocks.js';
import { decode, convert, caveTop } from './chunk.js';

const db = open(), blocks = new Blocks(db);
const getRaw = db.prepare('SELECT raw FROM chunks WHERE world = ? AND x = ? AND z = ?');
const save = db.prepare('UPDATE chunks SET blob = ?, surf = ? WHERE world = ? AND x = ? AND z = ?');
const done = db.prepare('DELETE FROM dirty WHERE world = ? AND x = ? AND z = ?');
const dropTile = db.prepare('DELETE FROM tiles WHERE world = ? AND zoom = ? AND x = ? AND z = ?');
const next = db.prepare('SELECT world, x, z FROM dirty ORDER BY world, x >> 3, z, x LIMIT 64');

const mark = db.prepare('INSERT OR IGNORE INTO dirty SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM chunks WHERE world = ? AND x = ? AND z = ?)');

const surfs = db.prepare('SELECT surf FROM chunks WHERE world = ? AND surf IS NOT NULL ORDER BY (x * 7919 + z * 104729) % 1009, x, z LIMIT 300'), tops = new Map();
/** Граница пещер мира по средней высоте уже обработанных чанков. Пока их мало, пробуем снова. */
function caves(w) {
  if (tops.has(w)) return tops.get(w); const h = []; for (const r of surfs.all(w)) { const s = Buffer.from(r.surf); for (let q = 0; q < 256; q += 17) h.push(s.readInt16LE(768 + q * 2)); }
  const enough = h.length >= 2000, top = caveTop(h); if (enough) tops.set(w, top); return top;
}
const cache = new Map();
function load(w, x, z) {
  const k = `${w},${x},${z}`; let c = cache.get(k);
  if (c !== undefined) { cache.delete(k); cache.set(k, c); return c; }
  const r = getRaw.get(w, x, z);
  try { c = r ? decode(readNbt(Buffer.from(zlib.zstdDecompressSync(r.raw))), blocks) : null; if (c) c.caves = caves(w); } catch { c = null; }
  cache.set(k, c); if (cache.size > 160) cache.delete(cache.keys().next().value);
  return c;
}

let timer = null, wait = 0;
function step() {
  timer = null;
  if (Date.now() < wait) { timer = setTimeout(step, wait - Date.now()); return; }
  const list = next.all(); if (!list.length) { cache.clear(); return; }
  try {
    // считаем без транзакции, чтобы не держать базу закрытой для сервера
    const out = list.map(({ world, x, z }) => { const c = load(world, x, z); return c && convert(c, (dx, dz) => load(world, x + dx, z + dz), blocks); });
    const tiles = new Set();
    tx(db, () => {
      list.forEach(({ world, x, z }, i) => {
        if (out[i]) save.run(out[i].blob, out[i].surf, world, x, z);
        done.run(world, x, z);
        for (const zz of [z, z + 1]) for (let q = 0; q <= 6; q++) tiles.add(`${world},${q},${x >> (4 + q)},${zz >> (4 + q)}`);
      });
      for (const t of tiles) dropTile.run(...t.split(',').map(Number));
    });
    parentPort.postMessage({ done: list.length });
  } catch (e) { console.error('обработка чанков:', e); wait = Date.now() + 5000; }
  timer = setTimeout(step, 1);
}
parentPort.on('message', (m) => {
  // во время большой загрузки ждём соседей, чтобы не считать чанк по пять раз
  // чанк мог измениться, пока считался: ставим его и соседей в очередь заново
  if (m.changed?.length) tx(db, () => { for (const k of m.changed) { cache.delete(k); const [w, x, z] = k.split(',').map(Number); for (const [a, c] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) mark.run(w, x + a, z + c, w, x + a, z + c); } });
  wait = Math.max(wait, Date.now() + (m.delay ?? 0)); timer ??= setTimeout(step, 1);
});
timer = setTimeout(step, 1);
