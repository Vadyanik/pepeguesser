// Раунды: выбор места, сборка сцены, подсчёт очков.
import crypto from 'node:crypto';
import { openBlob } from './chunk.js';
import { HIDDEN } from './blocks.js';
import { label, sub } from './store.js';

export const ROUNDS = 5, RADIUS = 16, MAX = 5000;
const disc = []; for (let z = -RADIUS; z <= RADIUS; z++) for (let x = -RADIUS; x <= RADIUS; x++) if (x * x + z * z <= (RADIUS + 0.5) ** 2) disc.push([x, z]);
const near = disc.filter(([x, z]) => x * x + z * z <= 25), sample = disc.filter((_, i) => i % 5 === 0);
const key = (x, z) => (x + 2097152) * 4194304 + (z + 2097152);
const rnd = (n) => crypto.randomInt(n);

/** Связные куски карты, от большего к меньшему. */
function islands(rows) {
  const left = new Set(rows.map((r) => key(r.x >> 2, r.z >> 2))); const out = [];
  for (const r of rows) {
    const a = r.x >> 2, b = r.z >> 2; if (!left.delete(key(a, b))) continue;
    const q = [[a, b]], c = { n: 0, b: [a, b, a, b] };
    while (q.length) { const [x, z] = q.pop(); c.n++; c.b = [Math.min(c.b[0], x), Math.min(c.b[1], z), Math.max(c.b[2], x), Math.max(c.b[3], z)]; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (left.delete(key(x + i, z + j))) q.push([x + i, z + j]); }
    out.push(c);
  }
  return out.sort((a, b) => b.n - a.n).slice(0, 40).map(({ b }) => [b[0] * 64, b[1] * 64, b[2] * 64 + 64, b[3] * 64 + 64]);
}

export function score(d, diag) { return d <= 16 ? MAX : Math.round(MAX * Math.exp((-10 * (d - 16)) / Math.max(1200, diag))); }

export class Game {
  constructor(db, blocks) {
    this.db = db; this.blocks = blocks; this.games = new Map(); this.worlds = [];
    this.getBlob = db.prepare('SELECT blob FROM chunks WHERE world = ? AND x = ? AND z = ?');
    this.first = db.prepare('SELECT p.name FROM chunks c JOIN people p ON p.id = c.first_by WHERE c.world = ? AND c.x = ? AND c.z = ?');
    this.refresh();
  }
  /** Пересчитывает границы миров и список чанков, где можно появиться. */
  refresh() {
    const all = this.db.prepare('SELECT x, z FROM chunks WHERE world = ? AND blob IS NOT NULL');
    this.worlds = this.db.prepare('SELECT * FROM worlds WHERE name IS NOT NULL ORDER BY id').all().filter((w) => !/лобби/i.test(w.name)).map((w) => {
      const rows = all.all(w.id), set = new Set(rows.map((r) => key(r.x, r.z))), has = (x, z) => set.has(key(x, z));
      const spots = []; let min = [Infinity, Infinity], max = [-Infinity, -Infinity];
      for (const { x, z } of rows) {
        min = [Math.min(min[0], x), Math.min(min[1], z)]; max = [Math.max(max[0], x), Math.max(max[1], z)];
        if (!near.every(([a, b]) => has(x + a, z + b))) continue;
        let n = 0; for (const [a, b] of sample) if (has(x + a, z + b)) n++;
        if (n / sample.length >= 0.5) spots.push([x, z, n / sample.length]);
      }
      const good = spots.filter((s) => s[2] >= 0.72), use = good.length >= 40 ? good : spots;
      return { id: w.id, name: label(w), group: w.name, sub: sub(w), dim: w.dim, sky: !/nether|the_end/.test(w.dim), chunks: rows.length, bounds: rows.length ? [min[0] * 16, min[1] * 16, max[0] * 16 + 16, max[1] * 16 + 16] : null, islands: islands(rows), spots: use.length >= 12 ? use : [], seed: w.seed };
    }).filter((w) => w.chunks).sort((a, b) => b.chunks - a.chunks);
  }
  publicWorlds() { return this.worlds.map(({ id, name, group, sub, sky, chunks, bounds, islands, spots }) => ({ id, name, group, sub, sky, chunks, bounds, islands, playable: spots.length > 0 })); }

  spot(world) {
    let best = null;
    for (let t = 0; t < 14 && !(best && t >= 5 && best.open > 13); t++) {
      const [cx, cz] = world.spots[rnd(world.spots.length)], blobs = new Map();
      const chunk = (x, z) => { const k = `${x},${z}`; if (!blobs.has(k)) { const r = Math.abs(x - cx) <= 2 && Math.abs(z - cz) <= 2 && this.getBlob.get(world.id, x, z); blobs.set(k, r?.blob ? openBlob(r.blob) : null); } return blobs.get(k); };
      const L = this.blocks.list, at = (x, y, z) => { const c = chunk(x >> 4, z >> 4); return c ? c.id(x & 15, y, z & 15) : 0; };
      const pass = (id) => { if (id === HIDDEN) return false; const s = L[id]; return !s.fluid && (!s.parts.length || s.plant); };
      const see = (id) => id !== HIDDEN && (!L[id].parts.length || L[id].plant);
      const c0 = chunk(cx, cz); if (!c0) continue;
      const top = Math.max(...c0.secs.keys()) * 16 + 15, bottom = Math.min(...c0.secs.keys()) * 16;
      for (let k = 0; k < 10; k++) {
        const x = cx * 16 + rnd(16), z = cz * 16 + rnd(16), floors = [];
        for (let y = world.sky ? top : Math.min(top, 112); y > bottom; y--) {
          const id = at(x, y, z), s = id === HIDDEN ? null : L[id];
          if (s && !s.parts.length && !s.fluid) continue;
          if (s && (s.plant || s.leaves)) continue;
          if (s?.stand && pass(at(x, y + 1, z)) && pass(at(x, y + 2, z))) floors.push(y + 1);
          if (world.sky) break;
        }
        if (!floors.length) continue;
        const y = floors[rnd(floors.length)], ey = y + 1.62; if (!world.sky && y < 32) continue;
        let open = 0, dir = 0, far = -1;
        for (let a = 0; a < 16; a++) {
          const t = (a / 16) * Math.PI * 2, dx = Math.sin(t), dz = Math.cos(t); let d = 0;
          for (const up of [0, 0.12]) { let q = 0.5; for (; q < 34; q += 0.5) if (!see(at(Math.floor(x + 0.5 + dx * q), Math.floor(ey + up * q), Math.floor(z + 0.5 + dz * q)))) break; d += q / 2; }
          open += d / 16; if (d + rnd(6) > far) { far = d; dir = t; }
        }
        if (!best || open > best.open) best = { world: world.id, x: x + 0.5, y: ey, z: z + 0.5, yaw: dir, open };
      }
    }
    return best;
  }
  /** Случайное место в одном мире или во всех. Большие миры выпадают чаще, но не подавляют остальные. */
  anywhere(worldId) {
    const pool = this.worlds.filter((w) => w.spots.length && (worldId == null || w.id === worldId)); if (!pool.length) return null;
    const weight = pool.map((w) => Math.sqrt(w.spots.length)); let r = Math.random() * weight.reduce((a, b) => a + b), j = 0; while (j < pool.length - 1 && (r -= weight[j]) > 0) j++;
    return this.spot(pool[j]) ?? this.spot(pool[j]);
  }
  /** Пять мест дня: одни на всех игроков. */
  daily(day) {
    const row = this.db.prepare('SELECT spots FROM daily WHERE day = ?').get(day); if (row) return JSON.parse(row.spots);
    const spots = Array.from({ length: ROUNDS }, () => this.anywhere(null)); if (spots.some((s) => !s)) return null;
    this.db.prepare('INSERT INTO daily(day, spots) VALUES(?, ?)').run(day, JSON.stringify(spots)); return spots;
  }
  /** mode: classic (5 раундов), endless, daily. limit: секунды на раунд, 0 без ограничения. */
  create({ world = null, mode = 'classic', limit = 0, player = null, day = null }) {
    if (!this.worlds.some((w) => w.spots.length && (world == null || w.id === world))) return null;
    const rounds = mode === 'daily' ? this.daily(day) : []; if (!rounds) return null;
    const id = crypto.randomBytes(12).toString('base64url');
    if (this.games.size > 3000) for (const k of [...this.games.keys()].slice(0, 1000)) this.games.delete(k);
    this.games.set(id, { rounds, guesses: [], total: 0, world, mode, limit, player, day, served: 0 });
    return { id, rounds: mode === 'endless' ? null : ROUNDS, limit, mode };
  }
  /** Сцена: u32 длина JSON, JSON, затем по диску чанков u32 длина + данные. Абсолютных координат в ней нет. */
  scene(s) {
    const cx = Math.floor(s.x) >> 4, cz = Math.floor(s.z) >> 4, w = this.worlds.find((q) => q.id === s.world);
    const head = Buffer.from(JSON.stringify({ eye: [s.x - cx * 16, s.y, s.z - cz * 16], yaw: s.yaw, sky: w?.sky ?? true, radius: RADIUS }));
    const out = [Buffer.alloc(4), head]; out[0].writeUInt32LE(head.length);
    for (const [x, z] of disc) { const r = this.getBlob.get(s.world, cx + x, cz + z), l = Buffer.alloc(4); l.writeUInt32LE(r?.blob?.length ?? 0); out.push(l); if (r?.blob) out.push(r.blob); }
    return Buffer.concat(out);
  }
  round(id, n) {
    const g = this.games.get(id); if (!g || n !== g.guesses.length || (g.mode !== 'endless' && n >= ROUNDS)) return null;
    g.rounds[n] ??= this.anywhere(g.world); if (!g.rounds[n]) return null;
    g.served ||= Date.now(); return this.scene(g.rounds[n]);
  }
  guess(id, n, m) {
    const g = this.games.get(id); if (!g || n > g.guesses.length || !g.rounds[n]) return null;
    if (n < g.guesses.length) return { r: g.guesses[n], g, again: true };
    // запас на загрузку сцены; честный клиент отвечает раньше
    const r = this.judge(g.rounds[n], g.limit && Date.now() > g.served + (g.limit + 25) * 1000 ? null : m);
    g.guesses.push(r); g.rounds[n] = {}; g.served = 0; g.total += r.points; return { r, g };
  }
  judge(s, m) {
    const w = this.worlds.find((q) => q.id === s.world), ok = Number.isFinite(m?.x) && Number.isFinite(m?.z) && Number.isInteger(m?.world), right = ok && m.world === s.world;
    const d = right ? Math.hypot(m.x - s.x, m.z - s.z) : null, b = w.bounds;
    return { points: right ? score(d, Math.hypot(b[2] - b[0], b[3] - b[1])) : 0, distance: d == null ? null : Math.round(d), guess: ok ? { world: m.world, x: Math.round(m.x), z: Math.round(m.z) } : null, answer: { world: s.world, name: w.name, x: Math.floor(s.x), y: Math.floor(s.y - 1), z: Math.floor(s.z) }, by: this.first.get(s.world, Math.floor(s.x) >> 4, Math.floor(s.z) >> 4)?.name ?? null };
  }
}
