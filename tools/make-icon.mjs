// Иконка: кусок настоящей карты PepeLand и флажок. node tools/make-icon.mjs <тайл.png> <x> <y>
import fs from 'node:fs';
import { decodePng, encodePng } from '../server/png.js';
const [file, ox, oy] = process.argv.slice(2), t = decodePng(fs.readFileSync(file)), N = 32, K = 8, S = N * K, out = new Uint8Array(S * S * 4);
const px = (x, y, c) => { for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) out.set([...c, 255], ((y * K + j) * S + x * K + i) * 4); };
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const o = ((+oy + y * 4 + 2) * t.w + +ox + x * 4 + 2) * 4; px(x, y, x < 2 || y < 2 || x > 29 || y > 29 ? [16, 24, 49] : t.data[o + 3] ? [...t.data.subarray(o, o + 3)] : [28, 39, 74]); }
const F = ['PP..........', 'PPRRRRRRRRRR', 'PPRRRRRRRRRR', 'PPRRRRRRRRRR', 'PPRRRRRRRRRR', 'PPRRRRRRRRRR', 'PPRRRRRRRRRR', 'PPRRRR..RRRR', 'PPRRR....RRR', ...Array(8).fill('PP..........')];
for (const pass of [0, 1]) F.forEach((r, j) => [...r].forEach((c, i) => { if (c === '.') return; const x = 11 + i, y = 7 + j; if (!pass) { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) px(x + a, y + b, [16, 24, 49]); } else px(x, y, c === 'P' ? [233, 217, 176] : j > 5 ? [184, 40, 30] : [216, 54, 42]); }));
for (const f of ['assets/icon.png', 'web/icon.png', 'mod/src/main/resources/assets/pepeguesser/icon.png']) fs.writeFileSync(f, encodePng(S, S, out, 9));
