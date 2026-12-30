// Чтение NBT. Возвращает простые объекты; long[] отдаётся как BigUint64Array (big-endian → native).
export function readNbt(buf) {
  let p = 0, depth = 0;
  const need = (n) => { if (n < 0 || p + n > buf.length) throw new Error('nbt: обрыв данных'); };
  const str = () => { need(2); const l = buf.readUInt16BE(p); p += 2; need(l); const s = buf.toString('utf8', p, p + l); p += l; return s; };
  const len = (size) => { need(4); const n = buf.readInt32BE(p); p += 4; need(n * size); return n; };
  function value(t) {
    switch (t) {
      case 1: need(1); return buf.readInt8(p++);
      case 2: need(2); p += 2; return buf.readInt16BE(p - 2);
      case 3: need(4); p += 4; return buf.readInt32BE(p - 4);
      case 4: need(8); p += 8; return buf.readBigInt64BE(p - 8);
      case 5: need(4); p += 4; return buf.readFloatBE(p - 4);
      case 6: need(8); p += 8; return buf.readDoubleBE(p - 8);
      case 7: { const n = len(1); p += n; return buf.subarray(p - n, p); }
      case 8: return str();
      case 9: {
        need(1); const et = buf[p++], n = len(et ? 1 : 0), out = [];
        if (++depth > 32) throw new Error('nbt: слишком глубоко');
        for (let i = 0; i < n; i++) out.push(value(et));
        depth--; return out;
      }
      case 10: {
        const o = Object.create(null);
        if (++depth > 32) throw new Error('nbt: слишком глубоко');
        for (;;) { need(1); const et = buf[p++]; if (!et) break; const k = str(); o[k] = value(et); }
        depth--; return o;
      }
      case 11: { const n = len(4), o = new Int32Array(n); for (let i = 0; i < n; i++) o[i] = buf.readInt32BE(p + i * 4); p += n * 4; return o; }
      case 12: { const n = len(8), c = Buffer.from(buf.subarray(p, p + n * 8)); c.swap64(); p += n * 8; return new BigUint64Array(c.buffer.slice(c.byteOffset, c.byteOffset + n * 8)); }
      default: throw new Error('nbt: неизвестный тег ' + t);
    }
  }
  need(1); if (buf[p++] !== 10) throw new Error('nbt: ожидался compound');
  str();
  return value(10);
}

/** Распаковка индексов палитры: count значений по bits бит, без переноса через границу long. */
export function unpack(longs, bits, count) {
  const out = new Uint16Array(count);
  if (!longs || !bits) return out;
  const per = Math.floor(64 / bits), mask = (1 << bits) - 1, w = new Uint32Array(longs.buffer, longs.byteOffset, longs.length * 2);
  if (longs.length < Math.ceil(count / per)) throw new Error('nbt: короткая палитра');
  for (let i = 0, l = 0; i < count; l++) {
    const lo = w[l * 2], hi = w[l * 2 + 1];
    for (let k = 0; k < per && i < count; k++, i++) {
      const b = k * bits;
      out[i] = (b >= 32 ? hi >>> (b - 32) : b + bits <= 32 ? lo >>> b : (lo >>> b) | (hi << (32 - b))) & mask;
    }
  }
  return out;
}
