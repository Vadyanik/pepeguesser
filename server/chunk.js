// Превращает чанк из NBT в компактный блок данных: только то, что видно снаружи.
import zlib from 'node:zlib';
import { unpack } from './nbt.js';
import { A, HIDDEN } from './blocks.js';

const biomeNames = Object.keys(A.biomes);
const biomeId = new Map(biomeNames.map((n, i) => [n, i]));
const PLAINS = biomeId.get('plains');
export const biomeColors = biomeNames.map((n) => A.biomes[n]);

const nibbles = (b) => { const o = new Uint8Array(4096); for (let i = 0; i < 2048; i++) { o[i * 2] = b[i] & 15; o[i * 2 + 1] = (b[i] >> 4) & 15; } return o; };

/** Проверяет структуру и раскладывает по секциям. blocks регистрирует новые состояния. */
export function decode(nbt, blocks) {
  if (!Array.isArray(nbt.sections) || nbt.sections.length > 40) throw new Error('чанк: нет секций');
  const secs = new Map(); let hasSky = false;
  for (const s of nbt.sections) {
    const y = s.Y; if (typeof y !== 'number' || y < -8 || y > 40) continue;
    const o = { ids: null, sky: null, block: null, biomes: null };
    const bs = s.block_states;
    if (bs?.palette?.length && bs.palette.length <= 4096) {
      const pal = bs.palette.map((e) => blocks.id(e)), out = new Uint16Array(4096);
      if (pal.length > 1) { const idx = unpack(bs.data, Math.max(4, 32 - Math.clz32(pal.length - 1)), 4096); for (let i = 0; i < 4096; i++) out[i] = pal[idx[i]] ?? 0; } else out.fill(pal[0]);
      o.ids = out;
    }
    if (s.biomes?.palette?.length) {
      const pal = s.biomes.palette.map((n) => biomeId.get(String(n).replace(/^minecraft:/, '')) ?? PLAINS);
      const idx = pal.length > 1 ? unpack(s.biomes.data, 32 - Math.clz32(pal.length - 1), 64) : new Uint16Array(64);
      o.biomes = Array.from(idx, (i) => pal[i] ?? PLAINS);
    }
    if (s.SkyLight?.length === 2048) { o.sky = nibbles(s.SkyLight); hasSky = true; }
    if (s.BlockLight?.length === 2048) o.block = nibbles(s.BlockLight);
    secs.set(y, o);
  }
  const ys = [...secs].filter(([, s]) => s.ids).map(([y]) => y); if (!ys.length) throw new Error('чанк: пусто');
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  // Bobby не пишет однородный свет: недостающее выводим из нижнего слоя секции выше
  let above = null;
  for (let y = 40; y >= y0; y--) {
    const s = secs.get(y);
    if (!hasSky) { if (s) s.sky = null; continue; }
    if (s?.sky) above = s.sky;
    else if (s) { s.sky = new Uint8Array(4096); for (let i = 0; i < 4096; i++) s.sky[i] = above ? above[i & 255] : 15; }
  }
  return { secs, y0, y1, hasSky };
}

/** Ниже этой высоты тьма считается пещерой и вырезается. Выше бывают постройки: под большой крышей
 *  света неба тоже нет, но место видно снаружи. Уровень земли у миров разный: где-то 64, где-то 0. */
export const caveTop = (heights) => (heights.length < 2000 ? 56 : Math.floor((heights.sort((p, q) => p - q)[heights.length >> 1] - 8) / 8) * 8);

/** Вид каждой клетки: 0 прозрачное, 1 непрозрачное, 2 тьма (пещера без света неба). */
function kinds(c, L) {
  if (c.kind) return c.kind;
  const k = new Uint8Array((c.y1 - c.y0 + 1) * 4096);
  for (let y = c.y0, o = 0; y <= c.y1; y++, o += 4096) {
    const s = c.secs.get(y); if (!s?.ids) continue;
    for (let i = 0; i < 4096; i++) { const st = L[s.ids[i]]; k[o + i] = st.opaque ? 1 : c.hasSky && y * 16 + (i >> 8) < (c.caves ?? 56) && s.sky[i] === 0 && !st.parts.length ? 2 : 0; }
  }
  return (c.kind = k);
}

/** Компактный блок данных и вид сверху. near(dx, dz) отдаёт соседний разобранный чанк. */
export function convert(c, near, blocks) {
  const { secs, y0, y1, hasSky } = c, L = blocks.list;
  const n = (y1 - y0 + 1) * 16, base = y0 * 16;
  const kind = kinds(c, L), nb = new Map();
  // граничные клетки соседей; если соседа нет, край считаем закрытым
  const side = (dx, dz, x, y, z) => {
    const k = dx * 2 + dz; let ch = nb.get(k); if (ch === undefined) { ch = near(dx, dz); nb.set(k, ch); if (ch) kinds(ch, L); }
    if (!ch) return 1; const q = y + base - ch.y0 * 16; return q < 0 ? 1 : (q << 8) >= ch.kind.length ? 0 : ch.kind[(q << 8) | (z << 4) | x];
  };
  const at = (x, y, z) => {
    if (y < 0) return 1; if (y >= n) return 0;
    if (x < 0) return side(-1, 0, 15, y, z); if (x > 15) return side(1, 0, 0, y, z);
    if (z < 0) return side(0, -1, x, y, 15); if (z > 15) return side(0, 1, x, y, 0);
    return kind[(y << 8) | (z << 4) | x];
  };
  const sections = [];
  const surf = Buffer.alloc(1280), found = new Uint8Array(256), depth = new Uint8Array(256), waterTop = new Int16Array(256);
  const biomeAt = (x, y, z) => { const s = secs.get(y >> 4)?.biomes; return s ? s[((y & 15) >> 2) * 16 + (z >> 2) * 4 + (x >> 2)] : PLAINS; };
  for (let sy = y1; sy >= y0; sy--) {
    const s = secs.get(sy), lo = Buffer.alloc(4096), hi = Buffer.alloc(4096), li = Buffer.alloc(4096);
    let any = false, allHidden = true;
    for (let yy = 15; yy >= 0; yy--) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const i = (yy << 8) | (z << 4) | x, y = (sy - y0) * 16 + yy, k = kind[(y << 8) | (z << 4) | x];
      let id = s?.ids ? s.ids[i] : 0;
      if (k === 2) id = HIDDEN;
      else if (id && at(x - 1, y, z) && at(x + 1, y, z) && at(x, y - 1, z) && at(x, y + 1, z) && at(x, y, z - 1) && at(x, y, z + 1)) id = HIDDEN;
      lo[i] = id & 255; hi[i] = id >> 8;
      if (id !== HIDDEN) allHidden = false;
      if (k === 0) { const sk = s?.sky ? s.sky[i] : 0, bl = s?.block ? s.block[i] : 0; li[i] = (sk << 4) | bl; if (id || (hasSky ? li[i] !== 240 : li[i])) any = true; } else any = true;
    }
    if (allHidden) sections.push(Buffer.from([sy & 255, 2]));
    else if (any) sections.push(Buffer.from([sy & 255, 1]), lo, hi, li);
  }
  // ---- вид сверху для карты ----
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const q = (z << 4) | x; let y = n - 1, water = 0, wy = 0, rgb = [20, 22, 30], hy = base;
    if (!hasSky) { y = Math.min(y, 118 - base); while (y > 0 && kind[(y << 8) | q]) y--; }
    for (; y >= 0; y--) {
      const s = secs.get((y + base) >> 4); if (!s?.ids) continue;
      const st = L[s.ids[((y & 15) << 8) | q]];
      if (!st.parts.length && !st.fluid) continue;
      if (st.fluid === 1) { if (!water) wy = y + base; if (++water < 24) continue; }
      if (st.plant || (st.name.endsWith('_pane') && !water)) continue;
      const b = biomeColors[biomeAt(x, y + base, z)];
      const t = st.tint === 0 ? null : st.tint <= 4 ? b.slice((st.tint - 1) * 3, st.tint * 3) : A.fixed[st.tint - 5];
      rgb = t ? st.color.map((v, i) => (v * t[i]) / 255) : st.color; hy = y + base;
      if (water) { const w = b.slice(6, 9), a = Math.min(0.88, 0.5 + water * 0.035); rgb = rgb.map((v, i) => v * (1 - a) + w[i] * 0.8 * a); hy = wy; }
      break;
    }
    surf[q * 3] = rgb[0]; surf[q * 3 + 1] = rgb[1]; surf[q * 3 + 2] = rgb[2]; surf.writeInt16LE(hy, 768 + q * 2);
  }
  const head = Buffer.alloc(34); head[0] = 1; head[1] = sections.filter((b) => b.length === 2).length;
  for (let i = 0; i < 16; i++) { const x = (i & 3) * 4 + 2, z = (i >> 2) * 4 + 2; head.writeUInt16LE(biomeAt(x, surf.readInt16LE(768 + ((z << 4) | x) * 2), z), 2 + i * 2); }
  return { blob: zlib.deflateRawSync(Buffer.concat([head, ...sections]), { level: 7 }), surf };
}

/** Чтение готового блока данных на сервере: для поиска места спавна. */
export function openBlob(blob) {
  const b = zlib.inflateRawSync(blob), secs = new Map(); let p = 34;
  for (let i = 0; i < b[1]; i++) { const y = b.readInt8(p), t = b[p + 1]; p += 2; if (t === 1) { secs.set(y, { lo: b.subarray(p, p + 4096), hi: b.subarray(p + 4096, p + 8192), li: b.subarray(p + 8192, p + 12288) }); p += 12288; } else secs.set(y, null); }
  return {
    secs,
    id(x, y, z) { const s = secs.get(y >> 4); if (s === undefined) return 0; if (!s) return HIDDEN; const i = ((y & 15) << 8) | (z << 4) | x; return s.lo[i] | (s.hi[i] << 8); },
    light(x, y, z) { const s = secs.get(y >> 4); if (!s) return s === null ? 0 : 240; return s.li[((y & 15) << 8) | (z << 4) | x]; },
  };
}
