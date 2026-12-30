// Поток: читает ZIP с кэшем Bobby прямо в браузере и отправляет чанки так же, как мод.
// Архив целиком никуда не уходит: только чанки PepeLand, которых нет на сайте, без табличек и сундуков.
const REGION = /(?:^|\/)([^/]+)\/(-?\d{1,20})\/([a-z0-9_.-]+)\/([a-z0-9_.-]+)\/r\.(-?\d+)\.(-?\d+)\.mca$/;
const BATCH = 128, BATCH_BYTES = 24 << 20, text = new TextDecoder(), bytes = new TextEncoder();
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const pipe = async (b, stream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(stream)).arrayBuffer());

function pepeland(folder) {
  let h = folder; try { h = decodeURIComponent(folder); } catch { /* имя без кодирования */ }
  h = h.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, ''); return h === 'pepeland.net' || h.endsWith('.pepeland.net');
}

// ---------- ZIP ----------
async function entries(file) {
  const read = async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer()), head = await read(0, 6), sign = text.decode(head.subarray(0, 4));
  if (sign.startsWith('Rar!') || (head[0] === 0x37 && head[1] === 0x7a)) throw new Error('Это RAR или 7z. Сохраните архив в формате ZIP');
  const start = Math.max(0, file.size - 65557 - 20), tail = await read(start, file.size), t = view(tail); let e = tail.length - 22;
  while (e >= 0 && t.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('Это не ZIP или архив повреждён');
  let size = t.getUint32(e + 12, true), at = t.getUint32(e + 16, true);
  if ((at === 0xffffffff || size === 0xffffffff || t.getUint16(e + 10, true) === 0xffff) && e >= 20 && t.getUint32(e - 20, true) === 0x07064b50) { const p = Number(t.getBigUint64(e - 12, true)), z = view(await read(p, p + 56)); size = Number(z.getBigUint64(40, true)); at = Number(z.getBigUint64(48, true)); }
  const c = await read(at, at + size), d = view(c), out = [];
  for (let p = 0; p + 46 <= c.length && d.getUint32(p, true) === 0x02014b50;) {
    const name = d.getUint16(p + 28, true), extra = d.getUint16(p + 30, true), f = { flags: d.getUint16(p + 8, true), method: d.getUint16(p + 10, true), packed: d.getUint32(p + 20, true), size: d.getUint32(p + 24, true), at: d.getUint32(p + 42, true), path: text.decode(c.subarray(p + 46, p + 46 + name)).replaceAll('\\', '/') };
    // большие архивы хранят настоящие размеры в дополнительном поле
    for (let q = p + 46 + name, end = q + extra; q + 4 <= end; q += 4 + d.getUint16(q + 2, true)) if (d.getUint16(q, true) === 1) { let r = q + 4; for (const k of ['size', 'packed', 'at']) if (f[k] === 0xffffffff) { f[k] = Number(d.getBigUint64(r, true)); r += 8; } }
    out.push(f); p += 46 + name + extra + d.getUint16(p + 32, true);
  }
  return { list: out, async open(f) {
    if (f.flags & 1) throw new Error('Архив с паролем. Создайте его без пароля'); if (f.method !== 0 && f.method !== 8) throw new Error('Необычное сжатие архива. Создайте обычный ZIP средствами системы');
    const h = view(await read(f.at, f.at + 30)), from = f.at + 30 + h.getUint16(26, true) + h.getUint16(28, true), b = await read(from, from + f.packed); return f.method ? pipe(b, new DecompressionStream('deflate-raw')) : b;
  } };
}

// ---------- NBT: вырезаем block_entities, не разбирая остальное ----------
function skip(b, d, p, t) {
  const f = [0, 1, 2, 4, 8, 4, 8][t]; if (f) return p + f;
  if (t === 8) return p + 2 + d.getUint16(p); if (t === 7) return p + 4 + d.getInt32(p); if (t === 11) return p + 4 + d.getInt32(p) * 4; if (t === 12) return p + 4 + d.getInt32(p) * 8;
  if (t === 9) { const e = b[p], n = d.getInt32(p + 1); p += 5; for (let i = 0; i < n; i++) p = skip(b, d, p, e); return p; }
  if (t !== 10) throw new Error('nbt'); for (;;) { const e = b[p++]; if (!e) return p; p = skip(b, d, p + 2 + d.getUint16(p), e); }
}
function strip(b) {
  const d = view(b), out = []; let p = 3 + d.getUint16(1); out.push(b.subarray(0, p));
  while (b[p]) { const s = p, l = d.getUint16(p + 1), key = text.decode(b.subarray(p + 3, p + 3 + l)); p = skip(b, d, p + 3 + l, b[p]); if (key !== 'block_entities' && key !== 'Heightmaps') out.push(b.subarray(s, p)); }
  out.push(new Uint8Array(1)); return join(out);
}
function join(parts) { const o = new Uint8Array(parts.reduce((a, q) => a + q.length, 0)); let p = 0; for (const q of parts) { o.set(q, p); p += q.length; } return o; }

// ---------- отправка ----------
let headers;
async function post(url, body) {
  for (let i = 0; ; i++) {
    let r; try { r = await fetch(url, { method: 'POST', headers, body }); } catch { r = null; } if (r?.ok) return r.json();
    if (i >= 25 || (r && ![429, 502, 503].includes(r.status))) throw new Error((await r?.json().catch(() => null))?.error ?? 'Нет связи с сервером'); await new Promise((q) => setTimeout(q, 3000));
  }
}
onmessage = async ({ data: { file, token, name } }) => {
  headers = { 'X-Token': token, 'X-Name': name }; const total = { sent: 0, had: 0, bad: 0, unnamed: 0 };
  try {
    const zip = await entries(file), all = zip.list.map((f) => ({ f, m: f.path.match(REGION) })).filter((q) => q.m), ours = all.filter((q) => pepeland(q.m[1])), jobs = ours.filter((q) => q.m[2] !== '0');
    if (!all.length) throw new Error('В архиве нет чанков Bobby. Нужна папка play.pepeland.net из папки .bobby'); if (!ours.length) throw new Error('В архиве нет папки play.pepeland.net. Заархивируйте её целиком, а не то, что внутри');
    if (!jobs.length) throw new Error('Bobby для Minecraft 26.4 и новее сваливает все миры в одну папку, различить их нельзя. Подойдут только чанки, сохранённые на 26.3');
    for (let k = 0; k < jobs.length; k++) {
      const { f, m } = jobs[k], meta = { seed: m[2], dim: `${m[3]}:${m[4]}` }, rx = Number(m[5]), rz = Number(m[6]); postMessage({ ...total, part: k / jobs.length });
      const b = await zip.open(f); if (b.length < 8192) continue; const d = view(b), list = [];
      for (let i = 0; i < 1024; i++) if (d.getUint32(i * 4)) list.push([rx * 32 + (i & 31), rz * 32 + (i >> 5), d.getUint32(4096 + i * 4), (d.getUint32(i * 4) >>> 8) * 4096]); if (!list.length) continue;
      const have = await post('/api/have', JSON.stringify({ ...meta, chunks: list.map((c) => c.slice(0, 3)) })); if (have.name === 'Лобби') continue; total.had += list.length - have.want.length;
      const start = () => { const j = bytes.encode(JSON.stringify(meta)); return [bytes.encode('PGU1'), new Uint8Array([j.length >> 8, j.length & 255]), j]; }; let parts = start(), n = 0, size = 0;
      const flush = async () => { if (!n) return; const r = await post('/api/upload', await pipe(join(parts), new CompressionStream('gzip'))); total.sent += r.accepted; total.bad += r.bad; if (!have.name) total.unnamed += r.accepted; parts = start(); n = size = 0; postMessage({ ...total, part: (k + 0.5) / jobs.length }); };
      for (const i of have.want) {
        const [x, z, ts, at] = list[i]; let nbt;
        try { const len = d.getUint32(at), type = b[at + 4], raw = b.subarray(at + 5, at + 4 + len); if (len < 2 || at + 4 + len > b.length || ![1, 2, 3].includes(type)) throw 0; nbt = strip(type === 3 ? raw : await pipe(raw, new DecompressionStream(type === 1 ? 'gzip' : 'deflate'))); } catch { total.bad++; continue; }
        const h = new Uint8Array(16), v = view(h); v.setInt32(0, x); v.setInt32(4, z); v.setUint32(8, ts); v.setUint32(12, nbt.length); parts.push(h, nbt); size += nbt.length; if (++n === BATCH || size > BATCH_BYTES) await flush();
      }
      await flush();
    }
    postMessage({ ...total, part: 1, done: true, mixed: ours.length - jobs.length });
  } catch (e) { postMessage({ ...total, error: e.message || 'Не удалось прочитать архив' }); }
};
