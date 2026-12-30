// Тайлы карты: вид сверху с тенями по перепаду высот.
import { parentPort } from 'node:worker_threads';
import { decodePng, encodePng } from './png.js';
import { open } from './store.js';

export const MAX_ZOOM = 6;
export class MapTiles {
  constructor(db) {
    this.surf = db.prepare('SELECT x, z, surf FROM chunks WHERE world = ? AND x BETWEEN ? AND ? AND z BETWEEN ? AND ? AND surf IS NOT NULL');
    this.get = db.prepare('SELECT png FROM tiles WHERE world = ? AND zoom = ? AND x = ? AND z = ?');
    this.put = db.prepare('INSERT OR REPLACE INTO tiles(world, zoom, x, z, png) VALUES(?, ?, ?, ?, ?)');
    this.version = db.prepare('PRAGMA data_version');
  }
  base(w, tx, tz) {
    const grid = new Map(); for (const r of this.surf.all(w, tx * 16, tx * 16 + 15, tz * 16 - 1, tz * 16 + 15)) grid.set(`${r.x},${r.z}`, Buffer.from(r.surf.buffer, r.surf.byteOffset, r.surf.length));
    if (!grid.size) return null;
    const out = new Uint8Array(256 * 256 * 4); let any = false;
    for (let cz = 0; cz < 16; cz++) for (let cx = 0; cx < 16; cx++) {
      const s = grid.get(`${tx * 16 + cx},${tz * 16 + cz}`); if (!s) continue; any = true;
      const up = grid.get(`${tx * 16 + cx},${tz * 16 + cz - 1}`);
      for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        const i = (z << 4) | x, h = s.readInt16LE(768 + i * 2), n = z ? s.readInt16LE(768 + (i - 16) * 2) : up ? up.readInt16LE(768 + (240 | x) * 2) : h;
        const k = 0.9 + Math.max(-0.26, Math.min(0.2, (h - n) * 0.09)), o = ((cz * 16 + z) * 256 + cx * 16 + x) * 4;
        for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, s[i * 3 + c] * k * 1.08);
        out[o + 3] = 255;
      }
    }
    return any ? out : null;
  }
  /** Крупный тайл складывается из четырёх сохранённых поменьше: после правки пересчитывается одна ветка. */
  pixels(world, zoom, tx, tz) {
    if (!zoom) return this.base(world.id, tx, tz);
    const out = new Uint8Array(256 * 256 * 4); let any = false;
    for (let q = 0; q < 4; q++) {
      const png = this.tile(world, zoom - 1, tx * 2 + (q & 1), tz * 2 + (q >> 1)); if (!png) continue; any = true;
      const s = decodePng(Buffer.from(png)).data;
      for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
        const o = ((y + (q >> 1) * 128) * 256 + x + (q & 1) * 128) * 4; let n = 0, r = 0, g = 0, b = 0;
        for (const [a, c] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const i = ((y * 2 + c) * 256 + x * 2 + a) * 4; if (s[i + 3]) { r += s[i]; g += s[i + 1]; b += s[i + 2]; n++; } }
        if (n) { out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255; }
      }
    }
    return any ? out : null;
  }
  tile(world, zoom, x, z) {
    const b = world.bounds, s = 256 << zoom; if (!b || (x + 1) * s <= b[0] || x * s >= b[2] || (z + 1) * s <= b[1] || z * s >= b[3]) return null;
    const have = this.get.get(world.id, zoom, x, z); if (have) return have.png.length ? have.png : null;
    const v = this.version.get().data_version, px = this.pixels(world, zoom, x, z), png = px ? encodePng(256, 256, px) : Buffer.alloc(0);
    // если за это время базу поменяли, картинка могла устареть: отдаём, но не сохраняем
    if (this.version.get().data_version === v) try { this.put.run(world.id, zoom, x, z, png); } catch { /* база занята: просто не кэшируем */ }
    return px ? png : null;
  }
}

// Карта рисуется в своём потоке, чтобы не задерживать игру и приём чанков
if (parentPort) {
  const map = new MapTiles(open());
  parentPort.on('message', ({ id, world, zoom, x, z }) => { let png = null; try { png = map.tile(world, zoom, x, z); } catch (e) { console.error('тайл карты:', e); } parentPort.postMessage({ id, png }); });
}
