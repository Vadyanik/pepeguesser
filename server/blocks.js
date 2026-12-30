// Реестр состояний блоков: строка из палитры → номер, модель и свойства для рендера.
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../assets-built');
export const A = JSON.parse(fs.readFileSync(path.join(dir, 'blocks.json'), 'utf8'));
export const HIDDEN = 65535;
const MAX_STATES = 60000;

// какие свойства реально влияют на модель: остальные отбрасываем, чтобы не плодить состояния
const relevant = {};
for (const [name, b] of Object.entries(A.blocks)) {
  const s = new Set(['waterlogged']);
  if (name === 'water' || name === 'lava') s.add('level');
  if (b.v) for (const k of Object.keys(b.v)) for (const p of k.split(',')) if (p) s.add(p.split('=')[0]);
  const walk = (w) => { if (!w) return; for (const [k, v] of Object.entries(w)) if (Array.isArray(v)) v.forEach(walk); else s.add(k); };
  if (b.m) b.m.forEach((p) => walk(p.w));
  relevant[name] = s;
}
const match = (w, p) => {
  if (!w) return true;
  if (w.OR) return w.OR.some((q) => match(q, p));
  if (w.AND) return w.AND.every((q) => match(q, p));
  return Object.entries(w).every(([k, v]) => String(v).split('|').includes(p[k]));
};

// непрозрачный полный куб: шесть полных граней с cullface и непрозрачной текстурой
const cube = A.models.map((q) => {
  const seen = new Set();
  for (const f of q) if (f[22] >= 0 && f[22] === f[23] && A.tiles.kind[f[20]] === 0 && !f[25]) {
    let full = 0; for (let i = 0; i < 12; i++) if (f[i] === 0 || f[i] === 64) full++;
    if (full === 12) seen.add(f[23]);
  }
  return seen.size === 6;
});
const cross = A.models.map((q) => q.length > 0 && q.every((f) => f[23] < 0 || f[22] < 0) && q.some((f) => f[23] < 0));

export class Blocks {
  constructor(db) {
    this.db = db;
    db.exec('CREATE TABLE IF NOT EXISTS states(id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL)');
    this.ids = new Map([['air', 0]]);
    this.list = [this.describe('air')];
    this.sync();
  }
  sync() {
    for (const r of this.db.prepare('SELECT id, key FROM states WHERE id >= ? ORDER BY id').all(this.list.length)) { this.ids.set(r.key, r.id); this.list[r.id] = this.describe(r.key); }
  }
  /** Номер состояния из записи палитры NBT. Только поток-обработчик регистрирует новые. */
  id(entry) {
    // 26.3 пишет {id, properties}, просто строку или {"": строка} в смешанных списках; раньше было {Name, Properties}
    const e = typeof entry === 'string' ? { id: entry } : entry, name = String(e.id ?? e[''] ?? e.Name ?? '').replace(/^minecraft:/, ''), b = A.blocks[name];
    if (!b) return /air$/.test(name) ? 0 : this.key('stone');
    if (b.air) return 0;
    const p = e.properties ?? e.Properties ?? {}, rel = relevant[name];
    const props = Object.keys(p).filter((k) => rel.has(k) && /^\w{1,32}$/.test(String(p[k])) && !(k === 'waterlogged' && p[k] === 'false')).sort().map((k) => `${k}=${p[k]}`);
    return this.key(props.length ? `${name}[${props.join(',')}]` : name);
  }
  key(key) {
    const have = this.ids.get(key); if (have !== undefined) return have;
    if (this.list.length >= MAX_STATES) return this.ids.get('stone') ?? 1;
    const id = this.list.length;
    this.db.prepare('INSERT INTO states(id, key) VALUES(?, ?)').run(id, key);
    this.ids.set(key, id); this.list[id] = this.describe(key);
    return id;
  }
  describe(key) {
    const [, name, rest] = key.match(/^([^[]+)(?:\[(.*)\])?$/), b = A.blocks[name] ?? A.blocks.stone;
    const p = Object.fromEntries((rest ?? '').split(',').filter(Boolean).map((s) => s.split('=')));
    let parts = [];
    if (b.v) { const k = Object.keys(b.v).find((k) => k.split(',').every((q) => { if (!q) return true; const [a, v] = q.split('='); return p[a] === v; })) ?? Object.keys(b.v)[0]; if (k !== undefined) parts = [b.v[k]]; }
    if (b.m) parts = b.m.filter((m) => match(m.w, p)).map((m) => [m.a]);
    const fluid = b.fluid ?? (p.waterlogged === 'true' ? 1 : 0), level = name === 'water' || name === 'lava' ? Number(p.level ?? 0) : 0;
    const s = { name, parts, fluid, level, air: !!b.air, self: !!b.self, leaves: !!b.leaves, opaque: parts.length === 1 && parts[0].every((m) => cube[m]), plant: parts.length > 0 && parts.every((v) => cross[v[0]]) };
    let top = null; for (const v of parts) for (const q of A.models[v[0]]) if (!top || (q[23] === 1 && (top[23] !== 1 || q[1] > top[1]))) top = q;
    s.color = fluid && !parts.length ? A.tiles.avg[fluid === 1 ? A.waterStill : A.lavaStill] : top ? A.tiles.avg[top[20]] : [120, 120, 120];
    s.tint = fluid === 1 && !parts.length ? 3 : top ? top[21] : 0;
    // стоять можно на том, что даёт ровный верх на полный блок
    s.stand = s.opaque || (!s.leaves && !s.plant && /^(grass_block|dirt_path|farmland|snow_block|glass|.*_stained_glass|ice)$/.test(name));
    return s;
  }
}
