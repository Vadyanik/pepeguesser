// Приём чанков от мода. Формат тела /api/upload (gzip):
//   "PGU1", u16 длина JSON {seed, dim, name}, JSON, затем записи: i32 x, i32 z, u32 время, u32 длина, NBT
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { readNbt } from './nbt.js';
import { tx } from './store.js';

const gunzip = promisify(zlib.gunzip);
export const MAX_BODY = 12 * 1024 * 1024, MAX_INFLATED = 64 * 1024 * 1024, MAX_CHUNKS = 256;
const MAX_DB = Number(process.env.MAX_RAW_GB ?? 15) * 1e9, PER_DAY = 150000, REFRESH = 600;
export class Refuse extends Error { constructor(status, message) { super(message); this.status = status; } }

export function worldFields(m) {
  const seed = String(m?.seed ?? ''), dim = String(m?.dim ?? ''), name = m?.name == null ? null : String(m.name).replace(/\s+/g, ' ').trim();
  // папка 0 означает, что Bobby не знает сид, и разные миры в ней перемешаны
  if (!/^-?\d{1,20}$/.test(seed) || seed === '0') throw new Refuse(400, 'Неизвестный сид мира');
  if (!/^[a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,100}$/.test(dim)) throw new Refuse(400, 'Неверное измерение');
  if (name && !/^[\p{L}\p{N} #№_.-]{1,40}$/u.test(name)) throw new Refuse(400, 'Неверное название мира');
  return { seed, dim, name: name || null };
}

export class Uploads {
  constructor(db, onChange) {
    this.db = db; this.onChange = onChange; this.rate = new Map(); this.made = new Map(); this.day = new Map();
    this.q = {
      person: db.prepare('SELECT * FROM people WHERE token = ?'), addPerson: db.prepare('INSERT INTO people(token, name, seen) VALUES(?, ?, ?) RETURNING *'), seen: db.prepare('UPDATE people SET name = ?, seen = ? WHERE id = ?'),
      world: db.prepare('SELECT * FROM worlds WHERE seed = ? AND dim = ?'), addWorld: db.prepare('INSERT INTO worlds(seed, dim, name, named_by) VALUES(?, ?, ?, ?) RETURNING *'), nameWorld: db.prepare('UPDATE worlds SET name = ?, named_by = ? WHERE seed = ? AND name IS NULL'), sibling: db.prepare('SELECT name FROM worlds WHERE seed = ? AND name IS NOT NULL LIMIT 1'),
      count: db.prepare('SELECT count(*) n FROM worlds'), ts: db.prepare('SELECT ts FROM chunks WHERE world = ? AND x = ? AND z = ?'),
      put: db.prepare('INSERT INTO chunks(world, x, z, ts, first_by, last_by, added, raw) VALUES(?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(world, x, z) DO UPDATE SET ts = excluded.ts, last_by = excluded.last_by, raw = excluded.raw'),
      dirty: db.prepare('INSERT OR IGNORE INTO dirty(world, x, z) VALUES(?, ?, ?)'),
    };
    this.size = db.prepare('SELECT coalesce(sum(length(raw)), 0) n FROM chunks').get().n;
  }
  person(req) {
    const token = String(req.headers['x-token'] ?? ''), name = String(req.headers['x-name'] ?? '');
    if (!/^[A-Za-z0-9_-]{32,80}$/.test(token)) throw new Refuse(401, 'Нет ключа участника');
    if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw new Refuse(400, 'Неверный ник');
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress).split(',').pop().trim(), minute = Math.floor(Date.now() / 60000);
    const r = this.rate.get(ip); if (this.rate.size > 5000) this.rate.clear();
    if (r?.minute === minute) { if (++r.n > 240) throw new Refuse(429, 'Слишком часто'); } else this.rate.set(ip, { minute, n: 1 });
    const hash = crypto.createHash('sha256').update(token).digest('hex'), now = Math.floor(Date.now() / 1000);
    let p = this.q.person.get(hash);
    if (!p) p = this.q.addPerson.get(hash, name, now); else if (p.name !== name || now - p.seen > 600) this.q.seen.run(name, now, p.id);
    if (p.banned) throw new Refuse(403, 'Загрузка отключена');
    return { ...p, ip };
  }
  world(m, person) {
    const f = worldFields(m); let w = this.q.world.get(f.seed, f.dim);
    if (!w) {
      const made = (this.made.get(person.id) ?? 0) + 1; if (made > 40 || this.q.count.get().n >= 2000) throw new Refuse(429, 'Слишком много миров'); this.made.set(person.id, made);
      // незер и арты живут на том же сервере, что и обычный мир с этим сидом
      w = this.q.addWorld.get(f.seed, f.dim, f.name ?? this.q.sibling.get(f.seed)?.name ?? null, f.name ? person.id : null); this.onChange({ worlds: true });
    }
    if (f.name && this.q.nameWorld.run(f.name, person.id, f.seed).changes) { w = this.q.world.get(f.seed, f.dim); this.onChange({ worlds: true }); }
    return w;
  }
  /** Какие чанки из списка [x, z, время] серверу нужны. */
  have(m, person) {
    if (!Array.isArray(m?.chunks) || m.chunks.length > 4096) throw new Refuse(400, 'Неверный список чанков');
    const w = this.world(m, person), want = [];
    m.chunks.forEach((c, i) => { if (!Array.isArray(c) || !c.every(Number.isInteger)) throw new Refuse(400, 'Неверный список чанков'); const r = this.q.ts.get(w.id, c[0], c[1]); if (!r || c[2] > r.ts + REFRESH) want.push(i); });
    return { want, name: w.name };
  }
  async upload(body, person) {
    if (this.size > MAX_DB) throw new Refuse(507, 'На сервере кончилось место');
    let b; try { b = await gunzip(body, { maxOutputLength: MAX_INFLATED }); } catch { throw new Refuse(400, 'Не удалось распаковать'); }
    if (b.length < 6 || b.toString('latin1', 0, 4) !== 'PGU1') throw new Refuse(400, 'Неверный формат');
    let p = 6 + b.readUInt16BE(4), meta; try { meta = JSON.parse(b.toString('utf8', 6, p)); } catch { throw new Refuse(400, 'Неверный заголовок'); }
    const now = Math.floor(Date.now() / 1000), rows = []; let bad = 0;
    while (p < b.length) {
      if (p + 16 > b.length || rows.length + bad >= MAX_CHUNKS) throw new Refuse(400, 'Неверный формат');
      const x = b.readInt32BE(p), z = b.readInt32BE(p + 4), ts = Math.min(now, b.readUInt32BE(p + 8)), len = b.readUInt32BE(p + 12); p += 16;
      if (len > 4 << 20 || p + len > b.length) throw new Refuse(400, 'Неверный формат');
      const raw = b.subarray(p, p + len); p += len;
      try {
        const n = readNbt(raw);
        if (n.xPos !== x || n.zPos !== z || Math.abs(x) > 1875000 || Math.abs(z) > 1875000 || !Array.isArray(n.sections) || !n.sections.some((s) => s.block_states?.palette?.length)) throw 0;
        rows.push([x, z, ts, zlib.zstdCompressSync(raw, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 9 } })]);
      } catch { bad++; }
    }
    const day = Math.floor(now / 86400), dk = `${day}:${person.ip}`, used = (this.day.get(dk) ?? 0) + rows.length;
    if (this.day.size > 5000) this.day.clear();
    if (used > PER_DAY) throw new Refuse(429, 'Дневной лимит'); this.day.set(dk, used);
    const w = this.world(meta, person), changed = []; let fresh = 0;
    tx(this.db, () => {
      for (const [x, z, ts, raw] of rows) {
        const old = this.q.ts.get(w.id, x, z); if (old && old.ts >= ts) continue;
        this.q.put.run(w.id, x, z, ts, person.id, person.id, now, raw); this.size += raw.length; fresh += old ? 0 : 1;
        for (const [a, c] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) if (!(a || c) || this.q.ts.get(w.id, x + a, z + c)) this.q.dirty.run(w.id, x + a, z + c);
        changed.push(`${w.id},${x},${z}`);
      }
    });
    if (changed.length) this.onChange({ changed, delay: changed.length > 20 ? 4000 : 300 });
    return { accepted: changed.length, fresh, bad };
  }
}
