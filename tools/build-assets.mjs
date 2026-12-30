// Достаёт из клиентского jar Minecraft модели и текстуры блоков и запекает их в assets-built/.
// node tools/build-assets.mjs <minecraft-client.jar>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodePng, encodePng } from '../server/png.js';

const root = path.resolve(import.meta.dirname, '..');
const jar = process.argv[2] ?? path.join(process.env.HOME, '.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');
const outDir = path.join(root, 'assets-built');

function readZip(file) {
  const b = fs.readFileSync(file), files = new Map();
  let e = b.length - 22; while (b.readUInt32LE(e) !== 0x06054b50) e--;
  let p = b.readUInt32LE(e + 16); const n = b.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), cs = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), lo = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + xl + cl;
    files.set(name, () => { const s = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28), d = b.subarray(s, s + cs); return method ? zlib.inflateRawSync(d) : d; });
  }
  return files;
}
const zip = readZip(jar), A = 'assets/minecraft/';
const json = (n) => (zip.has(n) ? JSON.parse(zip.get(n)().toString()) : null);
const strip = (s) => s.replace(/^minecraft:/, '');

// ---------- тайлы 16x16 ----------
const images = new Map();
function image(name) {
  if (!images.has(name)) {
    const f = `${A}textures/${name}.png`;
    let im = zip.has(f) ? decodePng(zip.get(f)()) : null;
    if (im && zip.has(f + '.mcmeta') && im.h > im.w) im = { w: im.w, h: im.w, data: im.data.slice(0, im.w * im.w * 4) }; // первый кадр анимации
    images.set(name, im);
  }
  return images.get(name);
}
const tiles = [], tileIndex = new Map();
function addTile(key, data) {
  const k = Buffer.from(data).toString('latin1');
  if (tileIndex.has(k)) return tileIndex.get(k);
  let r = 0, g = 0, b = 0, n = 0, holes = 0, soft = 0;
  for (let i = 0; i < 1024; i += 4) { const a = data[i + 3]; if (a < 26) holes++; else { if (a < 230) soft++; r += data[i] ** 2; g += data[i + 1] ** 2; b += data[i + 2] ** 2; n++; } }
  n ||= 1;
  tiles.push({ key, data, avg: [r, g, b].map((v) => Math.round(Math.sqrt(v / n))), kind: soft > 8 ? 2 : holes ? 1 : 0 });
  tileIndex.set(k, tiles.length - 1);
  return tiles.length - 1;
}
/** Кусок картинки (в её пикселях) → тайл; возвращает тайл и занятый размер. */
function crop(im, x, y, w, h, flipV = false) {
  const W = Math.max(1, Math.min(16, Math.round(w))), H = Math.max(1, Math.min(16, Math.round(h))), d = new Uint8Array(1024);
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
    const cy = Math.min(H - 1, j), sx = Math.floor(x + ((Math.min(W - 1, i) + 0.5) * w) / W), sy = Math.floor(y + (((flipV ? H - 1 - cy : cy) + 0.5) * h) / H);
    const s = (Math.min(im.h - 1, Math.max(0, sy)) * im.w + Math.min(im.w - 1, Math.max(0, sx))) * 4;
    d.set(im.data.subarray(s, s + 4), (j * 16 + i) * 4);
  }
  return { d, W, H };
}
const missing = addTile('missing', new Uint8Array(1024).map((_, i) => (i % 4 === 3 ? 255 : 120)));

// ---------- запекание моделей ----------
const DIRS = ['down', 'up', 'north', 'south', 'west', 'east'];
const NORMALS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const SHADE = [0.5, 1, 0.8, 0.8, 0.6, 0.6];
const corners = (d, [x0, y0, z0], [x1, y1, z1]) => [
  [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]],
  [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
  [[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]],
  [[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]],
  [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]],
  [[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]],
][d];
const project = (d, [x, y, z]) => [[x, 16 - z], [x, z], [16 - x, 16 - y], [x, 16 - y], [z, 16 - y], [16 - z, 16 - y]][d];
const rotAxis = (p, axis, a) => {
  const c = Math.cos(a), s = Math.sin(a), [x, y, z] = p;
  return axis === 'x' ? [x, y * c - z * s, y * s + z * c] : axis === 'y' ? [x * c + z * s, y, -x * s + z * c] : [x * c - y * s, x * s + y * c, z];
};
const about = (p, o, f) => { const q = f([p[0] - o[0], p[1] - o[1], p[2] - o[2]]); return [q[0] + o[0], q[1] + o[1], q[2] + o[2]]; };

const modelCache = new Map();
function resolve(name) {
  name = strip(name);
  if (modelCache.has(name)) return modelCache.get(name);
  const m = json(`${A}models/${name}.json`) ?? {};
  const parent = m.parent ? resolve(m.parent) : { textures: {} };
  const r = { textures: { ...parent.textures, ...m.textures }, elements: m.elements ?? parent.elements };
  modelCache.set(name, r); return r;
}
function texture(model, ref) {
  let translucent = false;
  for (let i = 0; i < 12 && ref; i++) {
    if (typeof ref === 'object') { translucent ||= !!ref.force_translucent; ref = ref.sprite; continue; }
    if (ref.startsWith('#')) { ref = model.textures[ref.slice(1)]; continue; }
    if (model.textures[ref] !== undefined && !ref.includes('/')) { ref = model.textures[ref]; continue; }
    return { name: strip(ref), translucent };
  }
  return { name: null, translucent };
}

// Квад: 12 координат (1/64 блока), 8 uv (1/15 пикселя), тайл, тинт, cull, dir, shade*100, прозрачность
function bake(model, vx, vy, uvlock, tint) {
  const quads = [];
  for (const el of model.elements ?? []) {
    const rot = el.rotation, from = el.from, to = el.to;
    for (const [dn, face] of Object.entries(el.faces ?? {})) {
      const d = DIRS.indexOf(dn), base = corners(d, from, to);
      let pts = base;
      if (rot) {
        const o = rot.origin ?? [8, 8, 8], steps = rot.axis ? [[rot.axis, rot.angle]] : [['x', rot.x ?? 0], ['y', rot.y ?? 0], ['z', rot.z ?? 0]];
        pts = pts.map((p) => about(p, o, (q) => {
          for (const [ax, deg] of steps) q = rotAxis(q, ax, (deg * Math.PI) / 180);
          if (rot.rescale && rot.axis) { const k = 1 / Math.cos((rot.angle * Math.PI) / 180); q = q.map((v, i) => ('xyz'[i] === rot.axis ? v : v * k)); }
          return q;
        }));
      }
      const turn = (p) => about(p, [8, 8, 8], (q) => rotAxis(rotAxis(q, 'x', (-vx * Math.PI) / 180), 'y', (-vy * Math.PI) / 180));
      pts = pts.map(turn);
      let uv = face.uv;
      if (!uv) { const a = project(d, base[0]), b = project(d, base[2]); uv = [a[0], a[1], b[0], b[1]]; }
      const k = (face.rotation ?? 0) / 90, cs = [[uv[0], uv[1]], [uv[0], uv[3]], [uv[2], uv[3]], [uv[2], uv[1]]];
      let uvs = [0, 1, 2, 3].map((i) => cs[(i + k) % 4]);
      const e1 = pts[1].map((v, i) => v - pts[0][i]), e2 = pts[2].map((v, i) => v - pts[1][i]);
      let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const l = Math.hypot(...n); if (l < 1e-6) continue;
      n = n.map((v) => v / l);
      const dir = NORMALS.findIndex((q) => q[0] * n[0] + q[1] * n[1] + q[2] * n[2] > 0.999);
      if (uvlock && dir >= 0) uvs = pts.map((p) => project(dir, p));
      const t = texture(model, face.texture), im = t.name && image(t.name);
      let tile = missing;
      if (im && im.w === 16 && im.h === 16) {
        tile = addTile(t.name, im.data);
        // квадрат, целиком лежащий в соседнем тайле, сдвигаем внутрь 0..16
        for (const a of [0, 1]) { const mn = Math.floor(Math.min(...uvs.map((q) => q[a])) / 16 + 1e-6) * 16; if (mn) uvs = uvs.map((q) => (a ? [q[0], q[1] - mn] : [q[0] - mn, q[1]])); }
        uvs = uvs.map((q) => q.map((v) => Math.min(16, Math.max(0, v))));
      } else if (im) {
        const us = uvs.map((q) => q[0]), vs = uvs.map((q) => q[1]), u0 = Math.min(...us), v0 = Math.min(...vs), du = Math.max(...us) - u0 || 1, dv = Math.max(...vs) - v0 || 1;
        const sx = im.w / 16, sy = im.h / 16, c = crop(im, u0 * sx, v0 * sy, du * sx, dv * sy);
        tile = addTile(`${t.name}@${u0},${v0},${du},${dv}`, c.d);
        uvs = uvs.map((q) => [((q[0] - u0) / du) * c.W, ((q[1] - v0) / dv) * c.H]);
      }
      let cull = -1;
      if (face.cullface) { const cn = NORMALS[DIRS.indexOf(face.cullface)] ?? NORMALS[0], r = rotAxis(rotAxis(cn, 'x', (-vx * Math.PI) / 180), 'y', (-vy * Math.PI) / 180); cull = NORMALS.findIndex((q) => q[0] * r[0] + q[1] * r[1] + q[2] * r[2] > 0.9); }
      const shade = el.shade_direction_override ? SHADE[DIRS.indexOf(el.shade_direction_override)] : el.shade === false ? 1
        : dir >= 0 ? SHADE[dir] : n[0] ** 2 * 0.6 + n[2] ** 2 * 0.8 + n[1] ** 2 * (n[1] > 0 ? 1 : 0.5);
      quads.push([...pts.flat().map((v) => Math.round(v * 4)), ...uvs.flat().map((v) => Math.round(v * 15)), tile, face.tintindex !== undefined && face.tintindex >= 0 ? tint : 0, cull, dir, Math.round(shade * 100), t.translucent || tiles[tile].kind === 2 ? 1 : 0]);
    }
  }
  return quads;
}

// Коды тинта: 1 трава, 2 листва, 3 вода, 4 сухая листва, дальше фиксированные цвета
const FIXED = { spruce_leaves: '#619961', birch_leaves: '#80a755', lily_pad: '#208030', redstone_wire: '#c41200', attached_melon_stem: '#e0c71c', attached_pumpkin_stem: '#e0c71c', melon_stem: '#80c71c', pumpkin_stem: '#80c71c' };
const fixed = [...new Set(Object.values(FIXED))];
function tintOf(block) {
  if (FIXED[block]) return 5 + fixed.indexOf(FIXED[block]);
  if (block === 'leaf_litter') return 4;
  if (/leaves|vine/.test(block)) return 2;
  if (/water|bubble/.test(block)) return 3;
  return 1;
}

// ---------- блоки без модели в ресурсах ----------
const box = (from, to, tex, rotation) => ({ from, to, rotation, faces: Object.fromEntries(DIRS.map((d, i) => [d, tex(d, i)]).filter((q) => q[1])) });
const synth = new Map();
/** Регистрирует виртуальную картинку для синтетической модели. */
function virtual(name, im) { images.set(name, im); return name; }
function part(src, x, y, w, h, flip = false) {
  const im = image(src); if (!im) return 'block/stone';
  const s = im.w / 64, d = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = (Math.floor((y + (flip ? h - 1 - j : j)) * s) * im.w + Math.floor((x + i) * s)) * 4; d.set(im.data.subarray(q, q + 4), (j * w + i) * 4); }
  return virtual(`v/${src}/${x},${y},${w},${h}`, { w, h, data: d });
}
const face = (t) => ({ texture: t, uv: [0, 0, 16, 16] });
function chest(tex, kind) {
  const w = kind ? 15 : 14, x0 = kind === 'right' ? 0 : 1, x1 = x0 + w;
  // куб сущности: развёртка вида [бок d][перед w][бок d][зад w], в текстурах сундуков всё перевёрнуто по вертикали
  const sheet = (y, h, vTop, vH) => ({
    west: face(part(tex, 0, vTop, 14, vH, true)), north: face(part(tex, 14 + w + 14, vTop, w, vH, true)), east: face(part(tex, 14 + w, vTop, 14, vH, true)), south: face(part(tex, 14, vTop, w, vH, true)),
  });
  const south = part(tex, 14 + w + 14, 14, w, 5, true), southB = part(tex, 14 + w + 14, 33, w, 10, true);
  const lid = { ...sheet(9, 5, 14, 5), up: face(part(tex, 14 + w, 0, w, 14, true)) }, base = { ...sheet(0, 10, 33, 10), down: face(part(tex, 14, 19, w, 14)) };
  lid.north = face(south); base.north = face(southB);
  const els = [{ from: [x0, 9, 1], to: [x1, 14, 15], faces: lid }, { from: [x0, 0, 1], to: [x1, 10, 15], faces: base }];
  if (!kind) els.push({ from: [7, 7, 0], to: [9, 11, 1], faces: Object.fromEntries(['north', 'up', 'down', 'west', 'east'].map((d) => [d, face(part(tex, 1, 1, 2, 4))])) });
  return { textures: {}, elements: els };
}
const YROT = { north: 0, east: 90, south: 180, west: 270 };
const COLORS = ['white', 'light_gray', 'gray', 'black', 'brown', 'red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'light_blue', 'blue', 'purple', 'magenta', 'pink'];
function headModel(src, w = 8, h = 8) {
  const f = (x, y) => face(part(src, x, y, 8, 8));
  return (wall) => ({ textures: {}, elements: [{ from: wall ? [4, 4, 8] : [4, 0, 4], to: wall ? [12, 12, 16] : [12, 8, 12], faces: { up: f(8, 0), down: f(16, 0), north: f(8, 8), south: f(24, 8), west: f(0, 8), east: f(16, 8) } }] });
}
const HEADS = { player: 'entity/player/wide/steve', skeleton: 'entity/skeleton/skeleton', wither_skeleton: 'entity/skeleton/wither_skeleton', zombie: 'entity/zombie/zombie', creeper: 'entity/creeper/creeper', piglin: 'entity/piglin/piglin', dragon: 'entity/enderdragon/dragon' };

const models = [], modelIds = new Map();
function put(quads) { const k = JSON.stringify(quads); if (!modelIds.has(k)) { modelIds.set(k, models.length); models.push(quads); } return modelIds.get(k); }
function special(block) {
  const v = {}; let m;
  if ((m = block.match(/^(waxed_)?(exposed_|weathered_|oxidized_)?(copper_|trapped_|ender_)?chest$/))) {
    const base = m[3] === 'copper_' ? `copper${m[2] ? '_' + m[2].slice(0, -1) : ''}` : m[3] ? m[3].slice(0, -1) : 'normal';
    for (const [f, y] of Object.entries(YROT)) for (const t of ['single', 'left', 'right']) {
      const file = `entity/chest/${base}${t === 'single' ? '' : '_' + t}`;
      if (!image(file)) { if (t === 'single') throw new Error(file); continue; }
      v[`facing=${f},type=${t}`] = [put(bake(chest(file, t === 'single' ? null : t), 0, y, false, 0))];
    }
    if (base === 'ender') for (const [f] of Object.entries(YROT)) v[`facing=${f}`] = v[`facing=${f},type=single`];
    return { v };
  }
  if ((m = block.match(/^(?:(.+)_)?shulker_box$/))) {
    const tex = `entity/shulker/shulker${m[1] ? '_' + m[1] : ''}`, side = {}, lid = {}, up = face(part(tex, 16, 0, 16, 16)), down = face(part(tex, 32, 28, 16, 16));
    ['west', 'north', 'east', 'south'].forEach((d, i) => { lid[d] = face(part(tex, i * 16, 16, 16, 12)); side[d] = face(part(tex, i * 16, 48, 16, 4)); });
    const model = { textures: {}, elements: [{ from: [0, 4, 0], to: [16, 16, 16], faces: { ...lid, up } }, { from: [0, 0, 0], to: [16, 4, 16], faces: { ...side, down } }] };
    for (const [f, [x, y]] of Object.entries({ up: [0, 0], down: [180, 0], north: [90, 0], south: [90, 180], west: [90, 270], east: [90, 90] })) v[`facing=${f}`] = [put(bake(model, x, y, false, 0))];
    return { v };
  }
  if ((m = block.match(/^(.+?)(_wall)?_(head|skull)$/)) && HEADS[m[1]]) {
    const src = HEADS[m[1]], h = headModel(image(src) ? src : 'entity/skeleton/skeleton')(!!m[2]);
    if (m[2]) for (const [f, y] of Object.entries(YROT)) v[`facing=${f}`] = [put(bake(h, 0, y, false, 0))];
    else for (let r = 0; r < 16; r++) v[`rotation=${r}`] = [put(bake(h, 0, r * 22.5, false, 0))];
    return { v };
  }
  if ((m = block.match(/^(.+?)(_wall)?_banner$/)) && COLORS.includes(m[1])) {
    const wool = face(`block/${m[1]}_wool`), log = face('block/oak_planks'), all = (t) => Object.fromEntries(DIRS.map((d) => [d, t]));
    if (m[2]) for (const [f, y] of Object.entries(YROT)) v[`facing=${f}`] = [put(bake({ textures: {}, elements: [{ from: [1, -13, 14], to: [15, 13, 14.7], faces: all(wool) }, { from: [1, 13, 14], to: [15, 14.3, 15.3], faces: all(log) }] }, 0, y, false, 0))];
    else for (let r = 0; r < 16; r++) v[`rotation=${r}`] = [put(bake({ textures: {}, elements: [{ from: [1, 2, 6.6], to: [15, 28, 7.3], faces: all(wool) }, { from: [7.3, 0, 7.4], to: [8.7, 28, 8.7], faces: all(log) }, { from: [1, 28, 7.3], to: [15, 29.3, 8.7], faces: all(log) }] }, 0, r * 22.5, false, 0))];
    return { v };
  }
  const solid = (from, to, tex) => ({ v: { '': [put(bake({ textures: {}, elements: [box(from, to, () => face(tex))] }, 0, 0, false, 0))] } });
  if (block === 'decorated_pot') return { v: { '': [put(bake({ textures: {}, elements: [box([1, 0, 1], [15, 16, 15], () => face('entity/decorated_pot/decorated_pot_side')), box([4, 16, 4], [12, 17, 12], () => face('block/terracotta')), box([3, 17, 3], [13, 20, 13], () => face('block/terracotta'))] }, 0, 0, false, 0))] } };
  if (block === 'conduit') return solid([5, 5, 5], [11, 11, 11], 'entity/conduit/base');
  if (block === 'end_portal') return solid([0, 6, 0], [16, 12, 16], 'block/black_concrete');
  if (block === 'end_gateway') return solid([0, 0, 0], [16, 16, 16], 'block/black_concrete');
  if (/copper_golem_statue$/.test(block)) return solid([4, 0, 5], [12, 14, 11], `block/${block.includes('oxidized') ? 'oxidized_copper' : block.includes('weathered') ? 'weathered_copper' : block.includes('exposed') ? 'exposed_copper' : 'copper_block'}`);
  return null;
}

// ---------- все блоки ----------
const blocks = {};
const INVISIBLE = new Set(['air', 'cave_air', 'void_air', 'barrier', 'light', 'structure_void', 'moving_piston']);
for (const f of zip.keys()) {
  const mm = f.match(/^assets\/minecraft\/blockstates\/(.+)\.json$/); if (!mm) continue;
  const block = mm[1], bs = json(f), tint = tintOf(block);
  const sp = special(block);
  if (sp) { blocks[block] = sp; continue; }
  if (INVISIBLE.has(block)) { blocks[block] = { v: {}, air: 1 }; continue; }
  if (block === 'water' || block === 'bubble_column') { blocks[block] = { v: {}, fluid: 1 }; continue; }
  if (block === 'lava') { blocks[block] = { v: {}, fluid: 2 }; continue; }
  const apply = (a) => [a].flat().slice(0, 4).map((x) => put(bake(resolve(x.model), x.x ?? 0, x.y ?? 0, !!x.uvlock, tint)));
  const out = {};
  if (bs.variants) out.v = Object.fromEntries(Object.entries(bs.variants).map(([k, a]) => [k, apply(a)]));
  else out.m = bs.multipart.map((p) => ({ w: p.when, a: apply(p.apply)[0] }));
  if (/^(kelp|kelp_plant|seagrass|tall_seagrass)$/.test(block)) out.fluid = 1;
  if (/leaves$|glass$|^ice$|^frosted_ice$|slime_block|honey_block/.test(block)) out.self = 1;
  if (/leaves$/.test(block)) out.leaves = 1;
  blocks[block] = out;
}
const waterStill = addTile('block/water_still', image('block/water_still').data), waterFlow = addTile('v/water_flow', crop(image('block/water_flow'), 0, 0, 16, 16).d);
const lavaStill = addTile('block/lava_still', image('block/lava_still').data);

// ---------- биомы ----------
const cmap = Object.fromEntries(['grass', 'foliage', 'dry_foliage'].map((n) => [n, image(`colormap/${n}`)]));
const hex = (c) => (typeof c === 'number' ? [c >> 16, (c >> 8) & 255, c & 255] : [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
const biomes = {};
for (const f of zip.keys()) {
  const mm = f.match(/^data\/minecraft\/worldgen\/biome\/(.+)\.json$/); if (!mm) continue;
  const b = json(f), e = b.effects ?? {}, t = Math.min(1, Math.max(0, b.temperature)), r = Math.min(1, Math.max(0, b.downfall)) * t;
  const pick = (im) => { const o = (Math.floor((1 - r) * 255) * 256 + Math.floor((1 - t) * 255)) * 4; return [...im.data.subarray(o, o + 3)]; };
  let grass = e.grass_color !== undefined ? hex(e.grass_color) : pick(cmap.grass);
  if (e.grass_color_modifier === 'dark_forest') grass = grass.map((v, i) => (v + [0x28, 0x34, 0x0a][i]) >> 1);
  if (e.grass_color_modifier === 'swamp') grass = hex('#6a7039');
  biomes[mm[1]] = [grass, e.foliage_color !== undefined ? hex(e.foliage_color) : pick(cmap.foliage), hex(e.water_color ?? '#3f76e4'), e.dry_foliage_color !== undefined ? hex(e.dry_foliage_color) : pick(cmap.dry_foliage)].flat();
}

// ---------- запись ----------
fs.mkdirSync(outDir, { recursive: true });
const cols = 32, rows = Math.ceil(tiles.length / cols), sheet = new Uint8Array(cols * 16 * rows * 16 * 4);
tiles.forEach((t, i) => { for (let y = 0; y < 16; y++) sheet.set(t.data.subarray(y * 64, y * 64 + 64), ((Math.floor(i / cols) * 16 + y) * cols * 16 + (i % cols) * 16) * 4); });
fs.writeFileSync(path.join(outDir, 'tiles.png'), encodePng(cols * 16, rows * 16, sheet, 9));
fs.writeFileSync(path.join(outDir, 'clouds.png'), zip.get(`${A}textures/environment/clouds.png`)());
fs.writeFileSync(path.join(outDir, 'blocks.json'), JSON.stringify({ blocks, models, biomes, fixed: fixed.map(hex), tiles: { count: tiles.length, cols, avg: tiles.map((t) => t.avg), kind: tiles.map((t) => t.kind), keys: tiles.map((t) => t.key) }, waterStill, waterFlow, lavaStill }));
// ---------- интерфейс ----------
const gui = path.join(outDir, 'gui'); fs.mkdirSync(gui, { recursive: true });
const G = 'gui/sprites/';
for (const [name, src] of Object.entries({ button: G + 'widget/button', button_on: G + 'widget/button_highlighted', button_off: G + 'widget/button_disabled', tab: G + 'widget/tab', tab_on: G + 'widget/tab_highlighted', tab_sel: G + 'widget/tab_selected', frame: G + 'widget/slot_frame', slot: G + 'hud/hotbar_offhand_left', xp: G + 'hud/experience_bar_progress', xp_bg: G + 'hud/experience_bar_background', boss: G + 'boss_bar/yellow_progress', boss_bg: G + 'boss_bar/yellow_background', crosshair: G + 'hud/crosshair', join: G + 'world_list/join', menu: 'gui/menu_background', list: 'gui/menu_list_background', head: 'gui/header_separator', foot: 'gui/footer_separator', scroller: G + 'widget/scroller', scroller_bg: G + 'widget/scroller_background', map: 'map/map_background', answer: 'map/decorations/red_x', heart: G + 'hud/heart/full', heart_half: G + 'hud/heart/half', heart_empty: G + 'hud/heart/container', field: G + 'widget/text_field', field_on: G + 'widget/text_field_highlighted', ...Object.fromEntries(COLORS.map((c) => [c, `map/decorations/${c}_banner`])) })) fs.writeFileSync(path.join(gui, `${name}.png`), zip.get(`${A}textures/${src}.png`)());
const needle = new Uint8Array(512 * 16 * 4);
for (let i = 0; i < 32; i++) { const im = decodePng(zip.get(`${A}textures/item/compass_${String(i).padStart(2, '0')}.png`)()); for (let y = 0; y < 16; y++) needle.set(im.data.subarray(y * 64, y * 64 + 64), (y * 512 + i * 16) * 4); }
fs.writeFileSync(path.join(gui, 'compass.png'), encodePng(512, 16, needle));
console.log(`блоков ${Object.keys(blocks).length}, моделей ${models.length}, тайлов ${tiles.length}, биомов ${Object.keys(biomes).length}, ${(fs.statSync(path.join(outDir, 'blocks.json')).size / 1e6).toFixed(1)} МБ`);
