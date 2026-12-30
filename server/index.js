import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { open } from './store.js';
import { Blocks, A } from './blocks.js';
import { biomeColors } from './chunk.js';
import { Uploads, Refuse, MAX_BODY } from './upload.js';
import { Game, ROUNDS } from './game.js';
import { MAX_ZOOM } from './map.js';
import { Players, today } from './players.js';
import { Rooms, LIMITS } from './rooms.js';

const root = path.resolve(import.meta.dirname, '..'), PORT = Number(process.env.PORT ?? 8810), HOST = process.env.HOST ?? '127.0.0.1';
const db = open(), blocks = new Blocks(db), players = new Players(db), game = new Game(db, blocks), rooms = new Rooms(game, players);

let stale = false;
const worker = new Worker(new URL('./worker.js', import.meta.url));
worker.on('message', () => { stale = true; });
worker.on('error', (e) => { console.error('поток обработки упал:', e); process.exit(1); });

const painter = new Worker(new URL('./map.js', import.meta.url)), asked = new Map(); let askId = 0;
painter.on('message', ({ id, png }) => { asked.get(id)?.(png && Buffer.from(png)); asked.delete(id); });
painter.on('error', (e) => { console.error('поток карты упал:', e); process.exit(1); });
const paint = (w, zoom, x, z) => (asked.size > 400 ? Promise.reject(new Refuse(503, 'Карта занята')) : new Promise((ok) => { asked.set(++askId, ok); painter.postMessage({ id: askId, world: { id: w.id, bounds: w.bounds }, zoom, x, z }); }));
const uploads = new Uploads(db, (m) => { stale = true; if (m.changed) worker.postMessage(m); });
setInterval(() => { if (stale) { stale = false; blockData(); game.refresh(); } }, 15000);

// ---------- модели для браузера: только встреченные состояния ----------
let models = null;
function blockData() {
  blocks.sync();
  if (models?.count === blocks.list.length) return models;
  const used = new Map(), list = [], groups = new Map();
  const m = (i) => { if (!used.has(i)) { used.set(i, list.length); list.push(A.models[i]); } return used.get(i); };
  const states = blocks.list.map((s) => { if (!groups.has(s.name)) groups.set(s.name, groups.size); return [s.parts.map((v) => v.map(m)), (s.opaque ? 1 : 0) | (s.self ? 2 : 0) | (s.leaves ? 4 : 0), s.fluid, s.level, groups.get(s.name)]; });
  const body = Buffer.from(JSON.stringify({ count: states.length, states, models: list, biomes: biomeColors, fixed: A.fixed, cols: A.tiles.cols, waterStill: A.waterStill, waterFlow: A.waterFlow, lavaStill: A.lavaStill }));
  return (models = { count: blocks.list.length, gz: zlib.gzipSync(body, { level: 5 }) });
}

blockData();

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.jar': 'application/java-archive', '.ico': 'image/png', '.json': 'application/json' };
const files = new Map();
function sendFile(res, file, cache) {
  let st; try { st = fs.statSync(file); } catch { st = null; } if (!st?.isFile()) return send(res, 404, { error: 'Не найдено' });
  let f = files.get(file); if (f?.time !== st.mtimeMs) { const body = fs.readFileSync(file), ext = path.extname(file); f = { time: st.mtimeMs, body, type: TYPES[ext] ?? 'application/octet-stream', gz: /html|js|css|svg/.test(ext) ? zlib.gzipSync(body) : null }; files.set(file, f); }
  res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': cache, ...(f.gz ? { 'Content-Encoding': 'gzip' } : {}) }); res.end(f.gz ?? f.body);
}
function send(res, status, data) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); }
function read(req, max) {
  return new Promise((ok, fail) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { fail(new Refuse(413, 'Слишком большой запрос')); req.pause(); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts))); req.on('error', fail);
  });
}
const json = async (req, max = 256 * 1024) => { try { return JSON.parse((await read(req, max)).toString() || '{}'); } catch (e) { throw e instanceof Refuse ? e : new Refuse(400, 'Неверный JSON'); } };

let people = { at: 0, list: [] };
function contributors() {
  if (Date.now() - people.at > 60000) people = { at: Date.now(), list: db.prepare('SELECT p.name, count(*) chunks FROM chunks c JOIN people p ON p.id = c.first_by JOIN worlds w ON w.id = c.world WHERE w.name IS NOT NULL GROUP BY p.name ORDER BY chunks DESC LIMIT 20').all() };
  return people.list;
}

// создание игр стоит процессорного времени: ограничиваем частоту с одного адреса
const hits = new Map(); setInterval(() => hits.clear(), 60000).unref();
function slow(req) { const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress).split(',').pop().trim(), n = (hits.get(ip) ?? 0) + 1; hits.set(ip, n); if (n > 300) throw new Refuse(429, 'Слишком часто'); }

let busy = 0;
async function route(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname; let m;
  if (req.method === 'POST') {
    if (p === '/api/have') { const who = uploads.person(req); return send(res, 200, uploads.have(await json(req), who)); }
    if (p === '/api/upload') {
      const who = uploads.person(req); if (busy >= 3) throw new Refuse(503, 'Сервер занят'); busy++;
      try { return send(res, 200, await uploads.upload(await read(req, MAX_BODY), who)); } finally { busy--; }
    }
    slow(req);
    if (p === '/api/player') return send(res, 200, players.rename(req, (await json(req)).name));
    if (p === '/api/game') {
      const b = await json(req), who = players.get(req), mode = ['endless', 'daily'].includes(b.mode) ? b.mode : 'classic', day = today(); let limit = LIMITS.includes(b.limit) ? b.limit : 0;
      if (mode === 'daily') {
        if (!who) throw new Refuse(401, 'Сначала выберите ник'); limit = 120;
        if (!db.prepare('INSERT OR IGNORE INTO daily_results(day, player) VALUES(?, ?)').run(day, who.id).changes) throw new Refuse(409, 'Сегодня вы уже играли. Новые места появятся завтра');
      }
      const g = game.create({ world: mode !== 'daily' && Number.isInteger(b.world) ? b.world : null, mode, limit, player: who?.id ?? null, day }); return g ? send(res, 200, g) : send(res, 409, { error: 'В этом мире пока мало чанков' });
    }
    if ((m = p.match(/^\/api\/game\/([\w-]+)\/(\d{1,5})$/))) {
      const x = game.guess(m[1], Number(m[2]), await json(req)); if (!x) return send(res, 404, { error: 'Игра не найдена. Возможно, сайт обновился, начните новую' });
      const { r, g, again } = x;
      if (!again) players.played();
      if (!again && g.player) {
        players.scored(g.player, r.points); if (g.mode !== 'endless' && g.guesses.length === ROUNDS && g.world == null) players.finished(g.player, g.total);
        if (g.mode === 'daily') db.prepare('UPDATE daily_results SET points = points + ?, rounds = rounds + 1 WHERE day = ? AND player = ?').run(r.points, g.day, g.player);
      }
      return send(res, 200, r);
    }
    if (p === '/api/room') return send(res, 200, rooms.create(players.need(req)));
    if (p === '/api/match') return send(res, 200, rooms.match(players.need(req)));
    if ((m = p.match(/^\/api\/room\/(\w+)\/join$/))) return send(res, 200, rooms.join(m[1], players.need(req)));
    if ((m = p.match(/^\/api\/room\/(\w+)\/(leave|guess|ready|settings|start|lobby)$/))) { const { r, p: who } = rooms.player(m[1], url.searchParams.get('key')); r.act(who, m[2], await json(req)); return send(res, 200, { ok: true }); }
    throw new Refuse(404, 'Не найдено');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refuse(405, 'Метод не поддерживается');
  if (p === '/api/health') return send(res, 200, { ok: true, queue: db.prepare('SELECT count(*) n FROM dirty').get().n });
  if (p === '/api/info') return send(res, 200, { worlds: game.publicWorlds(), people: contributors(), blocks: blockData().count });
  if (p === '/api/blocks') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache', ETag: `"b${blockData().count}"` }); return res.end(blockData().gz); }
  if (p === '/api/me') return send(res, 200, players.view(players.get(req)));
  if (p === '/api/online') return send(res, 200, players.online(req, url.searchParams.has('play'), rooms.rooms.values()));
  if (p === '/api/top') return send(res, 200, players.top());
  if (p === '/api/mod') return sendFile(res, path.join(root, 'dist', 'latest.json'), 'no-cache');
  if ((m = p.match(/^\/api\/room\/(\w+)\/(events|scene)$/))) {
    const { r, p: who } = rooms.player(m[1], url.searchParams.get('key'));
    if (m[2] === 'scene') { if (!r.buffer) throw new Refuse(404, 'Раунд ещё не начался'); res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }); return res.end(r.buffer); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); res.write('retry: 1500\n\n'); return r.listen(who, res);
  }
  if ((m = p.match(/^\/api\/game\/([\w-]+)\/(\d{1,5})$/))) { const b = game.round(m[1], Number(m[2])); if (!b) throw new Refuse(404, 'Игра не найдена'); res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': b.length, 'Cache-Control': 'no-store' }); return res.end(b); }
  if ((m = p.match(/^\/map\/(\d+)\/(\d)\/(-?\d+)\/(-?\d+)\.png$/))) {
    const w = game.worlds.find((q) => q.id === Number(m[1])), z = Number(m[2]), png = w && z <= MAX_ZOOM ? await paint(w, z, Number(m[3]), Number(m[4])) : null;
    if (!png) { res.writeHead(204, { 'Cache-Control': 'public, max-age=60' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=120' }); return res.end(png);
  }
  if (/^\/(tiles\.png|clouds\.png|minecraft\.woff2|gui\/\w+\.png)$/.test(p)) return sendFile(res, path.join(root, 'assets-built', p), 'public, max-age=86400');
  if (p === '/pepeguesser.jar') {
    // сам файл лежит в релизах GitHub; адрес последней версии записан при выпуске
    let to = 'https://github.com/Vadyanik/pepeguesser/releases/latest'; try { to = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'latest.json'), 'utf8')).jar ?? to; } catch { /* релиза ещё не было */ }
    res.writeHead(302, { Location: to, 'Cache-Control': 'no-cache' }); return res.end();
  }
  const file = path.normalize(path.join(root, 'web', p === '/' ? 'index.html' : decodeURIComponent(p)));
  if (!file.startsWith(path.join(root, 'web') + path.sep)) throw new Refuse(404, 'Не найдено');
  return sendFile(res, file, p.startsWith('/fonts/') ? 'public, max-age=31536000' : 'no-cache');
}

http.createServer((req, res) => {
  // изоляция нужна для SharedArrayBuffer: чанки разбирают несколько потоков без копирования
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp'); res.setHeader('X-Content-Type-Options', 'nosniff');
  route(req, res).catch((e) => {
    if (!(e instanceof Refuse)) console.error(req.method, req.url, e);
    if (!res.headersSent) { if (e.status === 413) res.setHeader('Connection', 'close'); send(res, e.status ?? 500, { error: e instanceof Refuse ? e.message : 'Ошибка сервера' }); } else res.end();
  });
}).listen(PORT, HOST, () => console.log(`pepeguesser: http://${HOST}:${PORT}, состояний блоков ${blocks.list.length}, миров ${game.worlds.length}`));
