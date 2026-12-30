// Загружает кэш Bobby через тот же API, что и мод.
// node tools/import-bobby.mjs <папка .bobby/play.pepeland.net> <http://сервер> <ник> <ключ> [worlds.json]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dir, base, name, token, names] = process.argv.slice(2);
const known = names ? JSON.parse(fs.readFileSync(names, 'utf8')) : {};
const headers = { 'X-Token': token, 'X-Name': name };

/** Длина тега в NBT: чтобы вырезать block_entities без пересборки. */
function skip(b, p, t) {
  const f = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 4, 6: 8 }[t]; if (f) return p + f;
  if (t === 8) return p + 2 + b.readUInt16BE(p);
  if (t === 7) return p + 4 + b.readInt32BE(p); if (t === 11) return p + 4 + b.readInt32BE(p) * 4; if (t === 12) return p + 4 + b.readInt32BE(p) * 8;
  if (t === 9) { const e = b[p], n = b.readInt32BE(p + 1); p += 5; for (let i = 0; i < n; i++) p = skip(b, p, e); return p; }
  for (;;) { const e = b[p++]; if (!e) return p; p = skip(b, p + 2 + b.readUInt16BE(p), e); }
}
function strip(b) {
  const out = []; let p = 3 + b.readUInt16BE(1); out.push(b.subarray(0, p));
  while (b[p]) { const s = p, l = b.readUInt16BE(p + 1), key = b.toString('utf8', p + 3, p + 3 + l); p = skip(b, p + 3 + l, b[p]); if (key !== 'block_entities' && key !== 'Heightmaps') out.push(b.subarray(s, p)); }
  out.push(Buffer.from([0])); return Buffer.concat(out);
}
async function post(url, body) {
  for (let i = 0; ; i++) { const r = await fetch(base + url, { method: 'POST', headers, body }); if (r.ok) return r.json(); if (i > 20 || ![429, 503].includes(r.status)) throw new Error(`${r.status} ${await r.text()}`); await new Promise((q) => setTimeout(q, 3000)); }
}
let sent = 0, had = 0;
for (const seed of fs.readdirSync(dir)) for (const ns of fs.readdirSync(path.join(dir, seed))) for (const d of fs.readdirSync(path.join(dir, seed, ns))) {
  const dim = `${ns}:${d}`, meta = { seed, dim, name: known[`${seed}/${d}`] ?? known[seed] ?? null };
  for (const f of fs.readdirSync(path.join(dir, seed, ns, d)).filter((q) => q.endsWith('.mca'))) {
    const b = fs.readFileSync(path.join(dir, seed, ns, d, f)), list = [], [, rx, rz] = f.match(/^r\.(-?\d+)\.(-?\d+)\.mca$/).map(Number);
    for (let i = 0; i < 1024 && b.length >= 8192; i++) if (b.readUInt32BE(i * 4)) list.push([rx * 32 + (i & 31), rz * 32 + (i >> 5), b.readUInt32BE(4096 + i * 4), (b.readUInt32BE(i * 4) >>> 8) * 4096]);
    if (!list.length) continue;
    const { want } = await post('/api/have', JSON.stringify({ ...meta, chunks: list.map((c) => c.slice(0, 3)) })); had += list.length - want.length;
    for (let i = 0; i < want.length; i += 128) {
      const j = Buffer.from(JSON.stringify(meta)), parts = [Buffer.from('PGU1'), Buffer.from([j.length >> 8, j.length & 255]), j];
      for (const [x, z, ts, off] of want.slice(i, i + 128).map((k) => list[k])) {
        if (b[off + 4] !== 2) continue;
        const nbt = strip(zlib.inflateSync(b.subarray(off + 5, off + 4 + b.readUInt32BE(off)))), h = Buffer.alloc(16);
        h.writeInt32BE(x, 0); h.writeInt32BE(z, 4); h.writeUInt32BE(ts, 8); h.writeUInt32BE(nbt.length, 12); parts.push(h, nbt);
      }
      const r = await post('/api/upload', zlib.gzipSync(Buffer.concat(parts), { level: 4 })); sent += r.accepted; if (r.bad) console.log('отклонено', r.bad, f);
    }
  }
  console.log(dim, meta.name ?? seed, 'отправлено', sent, 'уже было', had);
}
