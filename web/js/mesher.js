// Поток: строит геометрию чанков. Камера стоит на месте, поэтому грани,
// повёрнутые от неё, отбрасываются сразу, а прозрачные сортируются один раз.
const HIDDEN = 65535, MISSING = 65534, R = 16, N = 33;
let D, ids, light, index, biomes, eye, sky, remap;
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0], SHADE = [128, 255, 204, 204, 153, 153];
// оси касательной плоскости каждой грани: для мягкого света по углам
const TA = [0, 0, 0, 0, 2, 2], TB = [2, 2, 1, 1, 1, 1];

const slot = (x, y, z) => { const cx = (x >> 4) + R, cz = (z >> 4) + R; return cx < 0 || cz < 0 || cx >= N || cz >= N ? -3 : index[(cz * N + cx) * 48 + (y >> 4) + 8]; };
function id(x, y, z) { const s = slot(x, y, z); return s >= 0 ? ids[s * 4096 + (((y & 15) << 8) | ((z & 15) << 4) | (x & 15))] : s === -1 ? 0 : s === -2 ? HIDDEN : MISSING; }
function lit(x, y, z) { const s = slot(x, y, z); return s >= 0 ? light[s * 4096 + (((y & 15) << 8) | ((z & 15) << 4) | (x & 15))] : s === -1 ? (sky ? 240 : 0) : 0; }
const solid = (i) => i >= MISSING || opaque[i] === 1;
let opaque, self, fluid, level, group, simple;

let cap = 1 << 16, buf, i16, u8, n;
const reset = () => { buf = new ArrayBuffer(cap * 64); i16 = new Int16Array(buf); u8 = new Uint8Array(buf); n = 0; };
function grow() { const o = u8; cap *= 2; buf = new ArrayBuffer(cap * 64); i16 = new Int16Array(buf); u8 = new Uint8Array(buf); u8.set(o); }
let trans = [];
function vertex(q, k, x, y, z, tile, u, v, s, b, r, g, bl, sh) {
  const o = (n * 4 + k) * 8, p = o * 2;
  i16[o] = x; i16[o + 1] = y; i16[o + 2] = z; i16[o + 3] = tile;
  u8[p + 8] = u; u8[p + 9] = v; u8[p + 10] = s; u8[p + 11] = b; u8[p + 12] = r; u8[p + 13] = g; u8[p + 14] = bl; u8[p + 15] = sh;
}
const WHITE = [255, 255, 255], tints = new Map();
function tint(code, x, z) {
  if (!code) return WHITE;
  if (code > 4) return D.fixed[code - 5];
  const k = ((x + 300) * 1024 + z + 300) * 8 + code; let c = tints.get(k); if (c) return c;
  c = [0, 0, 0]; let m = 0;
  for (const [a, b] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4], [7, 7], [-7, 7], [7, -7], [-7, -7]]) {
    const X = x + a, Z = z + b, cx = (X >> 4) + R, cz = (Z >> 4) + R; if (cx < 0 || cz < 0 || cx >= N || cz >= N) continue;
    const e = biomes[(cz * N + cx) * 16 + ((Z & 15) >> 2) * 4 + ((X & 15) >> 2)]; if (e === MISSING) continue;
    const t = D.biomes[e] ?? D.biomes[0], o = (code - 1) * 3; c[0] += t[o]; c[1] += t[o + 1]; c[2] += t[o + 2]; m++;
  }
  c = m ? c.map((v) => v / m) : [120, 170, 80]; tints.set(k, c); return c;
}

const vs = new Float32Array(4), vb = new Float32Array(4), va = new Float32Array(4);
/** Свет и затенение в четырёх углах грани полного блока. */
function smooth(x, y, z, d, q) {
  const X = x + DX[d], Y = y + DY[d], Z = z + DZ[d], own = lit(X, Y, Z), A = TA[d], B = TB[d];
  for (let k = 0; k < 4; k++) {
    const sa = q[k * 3 + A] > 32 ? 1 : -1, sb = q[k * 3 + B] > 32 ? 1 : -1;
    const ax = A === 0 ? sa : 0, az = A === 2 ? sa : 0, by = B === 1 ? sb : 0, bz = B === 2 ? sb : 0;
    const s1 = solid(id(X + ax, Y, Z + az)), s2 = solid(id(X, Y + by, Z + bz)), s3 = solid(id(X + ax, Y + by, Z + az + bz));
    const l1 = s1 ? own : lit(X + ax, Y, Z + az), l2 = s2 ? own : lit(X, Y + by, Z + bz), l3 = s3 || (s1 && s2) ? own : lit(X + ax, Y + by, Z + az + bz);
    vs[k] = ((own >> 4) + (l1 >> 4) + (l2 >> 4) + (l3 >> 4)) * 4.25; vb[k] = ((own & 15) + (l1 & 15) + (l2 & 15) + (l3 & 15)) * 4.25;
    va[k] = 1 - 0.2 * ((s1 ? 1 : 0) + (s2 ? 1 : 0) + (s3 || (s1 && s2) ? 1 : 0));
  }
}
function quad(q, x, y, z, bx, bz, t) {
  const d = q[23], cull = q[22];
  // грань смотрит от камеры
  const px = x + q[0] / 64, py = y + q[1] / 64, pz = z + q[2] / 64;
  if (d >= 0) { if (DX[d] * (eye[0] - px) + DY[d] * (eye[1] - py) + DZ[d] * (eye[2] - pz) <= 0) return; }
  else {
    const ax = q[3] - q[0], ay = q[4] - q[1], az = q[5] - q[2], cx = q[6] - q[3], cy = q[7] - q[4], cz = q[8] - q[5];
    if ((ay * cz - az * cy) * (eye[0] - px) + (az * cx - ax * cz) * (eye[1] - py) + (ax * cy - ay * cx) * (eye[2] - pz) <= 0) return;
  }
  if (cull >= 0) { const o = id(x + DX[cull], y + DY[cull], z + DZ[cull]); if (solid(o) || (self[t] && group[o] === group[t])) return; }
  if (cull >= 0 && cull === d) smooth(x, y, z, d, q);
  else { const l = lit(x, y, z), up = solid(t) ? 0 : l; vs.fill((up >> 4) * 17); vb.fill((up & 15) * 17); va.fill(1); }
  if (n >= cap) grow();
  const c = tint(q[21], x, z), sh = q[24] * 2.55, tile = remap[q[20]];
  // диагональ выбираем так, чтобы затенение не ломалось
  const f = va[0] + va[2] < va[1] + va[3] ? 1 : 0;
  for (let i = 0; i < 4; i++) { const k = (i + f) & 3; vertex(q, i, bx + q[k * 3], y * 64 + q[k * 3 + 1], bz + q[k * 3 + 2], tile, q[12 + k * 2], q[13 + k * 2], vs[k], vb[k], c[0], c[1], c[2], sh * va[k]); }
  if (q[25]) trans.push(n);
  n++;
}
function flat(pts, x, y, z, bx, bz, d, tile, uv, l, c, sh, water) {
  if (n >= cap) grow();
  for (let k = 0; k < 4; k++) vertex(null, k, bx + pts[k][0], y * 64 + pts[k][1], bz + pts[k][2], tile, uv[k][0], uv[k][1], (l >> 4) * 17, (l & 15) * 17, c[0], c[1], c[2], sh);
  if (water) trans.push(n);
  n++;
}
const FULL = [[0, 0], [0, 240], [240, 240], [240, 0]];
const FACE = (d, h) => [
  [[0, 0, 64], [0, 0, 0], [64, 0, 0], [64, 0, 64]], [[0, h[0], 0], [0, h[1], 64], [64, h[2], 64], [64, h[3], 0]],
  [[64, h[3], 0], [64, 0, 0], [0, 0, 0], [0, h[0], 0]], [[0, h[1], 64], [0, 0, 64], [64, 0, 64], [64, h[2], 64]],
  [[0, h[0], 0], [0, 0, 0], [0, 0, 64], [0, h[1], 64]], [[64, h[2], 64], [64, 0, 64], [64, 0, 0], [64, h[3], 0]],
][d];
const front = (d, x, y, z) => (d === 0 ? eye[1] < y : d === 1 ? eye[1] > y + 1 : d === 2 ? eye[2] < z : d === 3 ? eye[2] > z + 1 : d === 4 ? eye[0] < x : eye[0] > x + 1);
const kindAt = (x, y, z) => { const i = id(x, y, z); return i < MISSING ? fluid[i] : 0; };
function corner(x, y, z, f) {
  let s = 0, w = 0;
  for (let a = -1; a <= 0; a++) for (let b = -1; b <= 0; b++) {
    const i = id(x + a, y, z + b); if (i >= MISSING) continue;
    if (fluid[i] === f) { if (kindAt(x + a, y + 1, z + b) === f) return 64; const L = level[i], h = L >= 8 || !L ? 8 / 9 : (8 - L) / 9, k = h > 0.8 ? 10 : 1; s += h * k; w += k; } else if (!opaque[i]) w += 1;
  }
  return w ? Math.round((s / w) * 64) : 57;
}
function liquid(f, x, y, z, bx, bz, i) {
  const above = kindAt(x, y + 1, z) === f, h = above ? [64, 64, 64, 64] : [corner(x, y, z, f), corner(x, y, z + 1, f), corner(x + 1, y, z + 1, f), corner(x + 1, y, z, f)];
  const water = f === 1, c = water ? tint(3, x, z) : WHITE, still = remap[water ? D.waterStill : D.lavaStill], flow = remap[water ? D.waterFlow : D.lavaStill];
  for (let d = 0; d < 6; d++) {
    if (d === 1 ? above || eye[1] <= y + Math.min(...h) / 64 : !front(d, x, y, z)) continue;
    const o = id(x + DX[d], y + DY[d], z + DZ[d]); if (d !== 1 && (solid(o) || fluid[o] === f)) continue;
    const l = water ? Math.max(lit(x, y, z) & 240, lit(x + DX[d], y + DY[d], z + DZ[d]) & 240) | (lit(x, y, z) & 15) : 255;
    const uv = d < 2 ? FULL : FACE(d, h).map((p) => [d < 4 ? p[0] * 3.75 : p[2] * 3.75, (64 - p[1]) * 3.75]);
    flat(FACE(d, h), x, y, z, bx, bz, d, d < 2 ? still : flow, uv, l, c, SHADE[d], water);
  }
}

function mesh(cx, cz) {
  reset(); trans = []; tints.clear();
  const base = ((cz + R) * N + cx + R) * 48; let lo = 1e9, hi = -1e9;
  for (let s = 0; s < 48; s++) {
    const sl = index[base + s]; if (sl < 0) continue;
    const y0 = (s - 8) * 16, off = sl * 4096;
    for (let i = 0; i < 4096; i++) {
      const t = ids[off + i]; if (t === HIDDEN) continue;
      const lx = i & 15, lz = (i >> 4) & 15, y = y0 + (i >> 8), x = cx * 16 + lx, z = cz * 16 + lz;
      // граница освещённого и пещерной тьмы закрывается чёрной гранью
      if (sky && !opaque[t] && light[off + i] >> 4 < 2) for (let d = 0; d < 6; d++) if (id(x + DX[d], y + DY[d], z + DZ[d]) === HIDDEN && front(d ^ 1, x + DX[d], y + DY[d], z + DZ[d])) flat(FACE(d ^ 1, [64, 64, 64, 64]), x, y + DY[d], z, (lx + DX[d]) * 64, (lz + DZ[d]) * 64, d, 0, FULL, 0, [0, 0, 0], 0, false);
      if (!t) continue;
      if (fluid[t]) liquid(fluid[t], x, y, z, lx * 64, lz * 64, t);
      const parts = D.states[t][0];
      for (let p = 0; p < parts.length; p++) {
        const v = parts[p], m = D.models[v.length === 1 ? v[0] : v[((Math.imul(x, 73428767) ^ Math.imul(y, 9122713) ^ Math.imul(z, 43828931)) >>> 7 & 1023) % v.length]];
        for (let k = 0; k < m.length; k++) quad(m[k], x, y, z, lx * 64, lz * 64, t);
      }
      if (y < lo) lo = y; if (y > hi) hi = y;
    }
  }
  // прозрачные грани — в конец, от дальних к ближним
  const is = new Set(trans), order = trans.map((q) => { let d = 0; for (let k = 0; k < 4; k += 2) { const o = (q * 4 + k) * 8; d += (cx * 16 + i16[o] / 64 - eye[0]) ** 2 + (i16[o + 1] / 64 - eye[1]) ** 2 + (cz * 16 + i16[o + 2] / 64 - eye[2]) ** 2; } return [d, q]; }).sort((a, b) => b[0] - a[0]);
  const out = new Uint8Array(n * 64); let w = 0;
  for (let q = 0; q < n; q++) if (!is.has(q)) { out.set(u8.subarray(q * 64, q * 64 + 64), w); w += 64; }
  const solidQuads = w / 64;
  for (const [, q] of order) { out.set(u8.subarray(q * 64, q * 64 + 64), w); w += 64; }
  return { cx, cz, solid: solidQuads, clear: order.length, lo: lo - 1, hi: hi + 2, data: out.buffer };
}

onmessage = ({ data: m }) => {
  if (m.blocks) {
    D = m.blocks; const L = D.states.length;
    opaque = new Uint8Array(65536); self = new Uint8Array(65536); fluid = new Uint8Array(65536); level = new Uint8Array(65536); group = new Uint16Array(65536).fill(65535);
    for (let i = 0; i < L; i++) { const s = D.states[i]; opaque[i] = s[1] & 1; self[i] = s[1] >> 1 & 1; fluid[i] = s[2]; level[i] = s[3]; group[i] = s[4]; }
  }
  if (m.scene) {
    ({ ids, light, index, biomes, eye, sky, remap } = m.scene);
    for (const [cx, cz] of m.list) { const r = mesh(cx, cz); r.job = m.job; postMessage(r, [r.data]); }
    postMessage({ job: m.job, end: true });
  }
};
