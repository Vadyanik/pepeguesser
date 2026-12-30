// Минимальный PNG: чтение любых не-interlaced картинок в RGBA и запись RGB(A).
import zlib from 'node:zlib';

export function decodePng(buf) {
  let p = 8, w = 0, h = 0, depth = 8, type = 6, palette = null, trns = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    p += 12 + len;
    if (kind === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; if (d[12]) throw new Error('interlaced png'); }
    else if (kind === 'PLTE') palette = d;
    else if (kind === 'tRNS') trns = d;
    else if (kind === 'IDAT') idat.push(d);
    else if (kind === 'IEND') break;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const bpp = Math.max(1, (ch * depth) >> 3), stride = Math.ceil((w * ch * depth) / 8);
  const cur = new Uint8Array(stride * h);
  for (let y = 0, i = 0; y < h; y++) {
    const f = raw[i++], o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[o + x - bpp] : 0, b = y ? cur[o + x - stride] : 0, c = x >= bpp && y ? cur[o + x - stride - bpp] : 0;
      let v = raw[i++];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[o + x] = v;
    }
  }
  const out = new Uint8Array(w * h * 4), max = (1 << Math.min(depth, 8)) - 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    const s = (k) => {
      if (depth === 8) return cur[y * stride + x * ch + k];
      if (depth === 16) return cur[y * stride + (x * ch + k) * 2];
      const bit = x * depth; return (cur[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
    };
    if (type === 3) { const i = s(0); out[o] = palette[i * 3]; out[o + 1] = palette[i * 3 + 1]; out[o + 2] = palette[i * 3 + 2]; out[o + 3] = trns && i < trns.length ? trns[i] : 255; }
    else if (type === 0 || type === 4) {
      const g = s(0); out[o] = out[o + 1] = out[o + 2] = depth < 8 ? (g * 255) / max : g;
      out[o + 3] = type === 4 ? s(1) : trns && trns.readUInt16BE(0) === g ? 0 : 255;
    } else {
      out[o] = s(0); out[o + 1] = s(1); out[o + 2] = s(2);
      out[o + 3] = type === 6 ? s(3) : trns && trns[1] === out[o] && trns[3] === out[o + 1] && trns[5] === out[o + 2] ? 0 : 255;
    }
  }
  return { w, h, data: out };
}

function chunk(kind, data) {
  const b = Buffer.alloc(data.length + 12);
  b.writeUInt32BE(data.length, 0); b.write(kind, 4, 'latin1'); data.copy(b, 8);
  b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}

export function encodePng(w, h, rgba, level = 6) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    const o = y * (w * 4 + 1); raw[o] = 1;
    for (let x = 0; x < w * 4; x++) raw[o + 1 + x] = rgba[y * w * 4 + x] - (x >= 4 ? rgba[y * w * 4 + x - 4] : 0);
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))]);
}
