// Сетевая игра: комнаты по коду и рейтинговые дуэли. Состояние уходит игрокам через SSE.
import crypto from 'node:crypto';
import { Refuse } from './upload.js';

export const HP = 6000, HURRY = 15, REVEAL = 12, LIMITS = [0, 30, 60, 120, 300];
const COLORS = ['red', 'light_blue', 'yellow', 'lime', 'magenta', 'orange', 'cyan', 'white', 'purple', 'pink', 'blue', 'green'];
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

class Room {
  constructor(hub, ranked) {
    this.hub = hub; this.ranked = ranked; this.players = new Map(); this.phase = 'lobby'; this.n = 0; this.host = null; this.spot = null; this.timer = null; this.deadline = 0; this.touched = Date.now();
    this.settings = { world: null, mode: 'duel', limit: 120, rounds: 5 };
    do this.code = Array.from({ length: 5 }, () => ABC[crypto.randomInt(ABC.length)]).join(''); while (hub.rooms.has(this.code));
    hub.rooms.set(this.code, this);
  }
  // ---- участники ----
  join(who) {
    let p = this.players.get(who.id); this.touched = Date.now();
    if (!p) {
      if (this.phase !== 'lobby' && this.phase !== 'over') throw new Refuse(409, 'Игра уже идёт. Дождитесь конца');
      if (this.players.size >= (this.ranked ? 2 : COLORS.length)) throw new Refuse(409, 'Комната заполнена');
      const used = new Set([...this.players.values()].map((q) => q.color));
      p = { id: who.id, name: who.name, key: crypto.randomBytes(18).toString('base64url'), color: COLORS.find((c) => !used.has(c)), hp: HP, points: 0, out: false, ready: false, guess: undefined, last: null, streams: new Set(), gone: null };
      this.players.set(who.id, p); this.host ??= who.id; this.absent(p);
      if (this.ranked && this.players.size === 2) this.begin();
      this.send();
    }
    return { code: this.code, key: p.key };
  }
  absent(p) { clearTimeout(p.gone); p.gone = setTimeout(() => this.leave(p), this.phase === 'lobby' && this.ranked ? 8000 : 30000); }
  listen(p, res) {
    clearTimeout(p.gone); p.gone = null; p.streams.add(res); this.touched = Date.now();
    res.on('close', () => { p.streams.delete(res); if (!p.streams.size && this.players.get(p.id) === p) { this.absent(p); this.send(); } });
    this.send();
  }
  leave(p) {
    clearTimeout(p.gone); if (this.players.get(p.id) !== p) return;
    const playing = !['lobby', 'over'].includes(this.phase);
    if (playing) { p.out = true; p.hp = 0; p.left = true; } else this.players.delete(p.id);
    for (const s of p.streams) s.end(); p.streams.clear();
    if (this.host === p.id) this.host = [...this.players.values()].find((q) => !q.left)?.id ?? null;
    if (!this.here().length) return this.close();
    if (playing) { if (this.alive().length < 2) this.over(); else this.check(); }
    this.send();
  }
  here() { return [...this.players.values()].filter((p) => !p.left); }
  alive() { return this.here().filter((p) => !p.out); }
  close() { clearTimeout(this.timer); for (const p of this.players.values()) { clearTimeout(p.gone); for (const s of p.streams) s.end(); } this.hub.rooms.delete(this.code); }

  // ---- ход игры ----
  after(seconds, fn) { clearTimeout(this.timer); this.deadline = seconds ? Date.now() + seconds * 1000 : 0; if (seconds) this.timer = setTimeout(() => { try { fn.call(this); } catch (e) { console.error('комната:', e); this.close(); } }, seconds * 1000 + (this.phase === 'play' ? 1500 : 0)); }
  begin() {
    for (const [id, p] of this.players) if (p.left) this.players.delete(id);
    if (this.here().length < 2) throw new Refuse(409, 'Нужен хотя бы один соперник');
    for (const p of this.players.values()) Object.assign(p, { hp: HP, points: 0, out: false, last: null, change: null });
    this.n = 0; this.winner = null; this.idle = 0; this.round();
  }
  round() {
    this.spot = this.hub.game.anywhere(this.settings.world); if (!this.spot) { this.phase = 'lobby'; this.send(); return; }
    this.n++; for (const p of this.players.values()) { p.ready = false; p.guess = undefined; p.last = null; }
    this.buffer = this.hub.game.scene(this.spot); this.answer = null; this.phase = 'load'; this.after(25, this.play); this.send();
  }
  play() { this.phase = 'play'; for (const p of this.players.values()) p.ready = false; this.after(this.settings.limit, this.reveal); this.send(); }
  mult() { return this.settings.mode === 'duel' ? 1 + Math.max(0, this.n - 4) * 0.5 : 1; }
  /** Все ли сделали то, чего ждём. Кто отключился, того не ждём. */
  check() {
    const wait = this.alive().filter((p) => p.streams.size);
    if (this.phase === 'load' && wait.length && wait.every((p) => p.ready)) this.play();
    else if (this.phase === 'play' && this.alive().every((p) => p.guess !== undefined || !p.streams.size) && this.alive().some((p) => p.guess !== undefined)) this.reveal();
    else if (this.phase === 'reveal' && this.here().filter((p) => p.streams.size).every((p) => p.ready)) this.next();
  }
  guess(p, m) {
    if (this.phase !== 'play' || p.out || p.guess !== undefined) return;
    p.guess = m && Number.isFinite(m.x) && Number.isFinite(m.z) ? { world: m.world, x: m.x, z: m.z } : null;
    if (this.settings.mode === 'duel' && p.guess && (!this.deadline || this.deadline > Date.now() + HURRY * 1000)) this.after(HURRY, this.reveal);
    this.check(); this.send();
  }
  reveal() {
    if (this.phase !== 'play') return; const list = this.alive();
    for (const p of list) { p.last = this.hub.game.judge(this.spot, p.guess ?? null); p.points += p.last.points; this.hub.players.scored(p.id, p.last.points); this.hub.players.played(); }
    this.answer = this.hub.game.judge(this.spot, null).answer; const best = Math.max(...list.map((p) => p.last.points)), k = this.mult();
    if (this.settings.mode === 'duel') for (const p of list) { p.last.damage = Math.round((best - p.last.points) * k); p.hp = Math.max(0, p.hp - p.last.damage); if (!p.hp) p.out = true; }
    this.idle = list.some((p) => p.guess) ? 0 : this.idle + 1;
    for (const p of this.players.values()) p.ready = false;
    this.phase = 'reveal'; this.after(REVEAL, this.next); this.send();
  }
  ended() { return this.idle >= 3 || (this.settings.mode === 'duel' ? this.alive().length < 2 || this.n >= 40 : this.n >= this.settings.rounds); }
  next() { if (this.phase !== 'reveal') return; if (this.ended()) this.over(); else this.round(); }
  over() {
    if (this.phase === 'over') return; clearTimeout(this.timer); this.deadline = 0; this.phase = 'over';
    const list = [...this.players.values()].filter((p) => !p.left), rank = list.sort((a, b) => (this.settings.mode === 'duel' ? b.hp - a.hp : 0) || b.points - a.points);
    this.winner = this.idle >= 3 || (rank[1] && rank[0].hp === rank[1].hp && rank[0].points === rank[1].points) ? null : rank[0]?.id ?? null;
    if (this.ranked && this.winner && !this.counted) { this.counted = true; const w = this.players.get(this.winner), l = [...this.players.values()].find((p) => p !== w), d = this.hub.players.duel(w.id, l.id); w.change = d; l.change = -d; }
    this.send();
  }
  // ---- связь ----
  send() {
    const show = ['reveal', 'over'].includes(this.phase), left = this.deadline ? Math.max(0, this.deadline - Date.now()) : null;
    const base = { code: this.code, ranked: this.ranked, phase: this.phase, host: this.host, settings: this.settings, n: this.n, left, mult: this.mult(), answer: show ? this.answer : null, final: this.phase === 'reveal' && this.ended(), winner: this.winner ?? null,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, hp: p.hp, points: p.points, out: p.out, left: !!p.left, online: p.streams.size > 0, ready: p.ready, guessed: p.guess !== undefined, last: show ? p.last : null, change: p.change ?? null })) };
    for (const p of this.players.values()) if (p.streams.size) { const m = `data: ${JSON.stringify({ ...base, you: p.id })}\n\n`; for (const s of p.streams) s.write(m); }
  }
  act(p, what, m) {
    this.touched = Date.now(); const host = p.id === this.host && !this.ranked, idle = ['lobby', 'over'].includes(this.phase);
    if (what === 'leave') this.leave(p);
    else if (what === 'guess') this.guess(p, m);
    else if (what === 'ready') { if (m.n === this.n && (this.phase === 'load' || this.phase === 'reveal')) { p.ready = true; this.check(); this.send(); } }
    else if (what === 'settings' && host && idle) {
      const s = this.settings; if (m.world === null || this.hub.game.worlds.some((w) => w.id === m.world && w.spots.length)) s.world = m.world; if (['duel', 'points'].includes(m.mode)) s.mode = m.mode; if (LIMITS.includes(m.limit)) s.limit = m.limit; if ([3, 5, 10, 20].includes(m.rounds)) s.rounds = m.rounds; this.send();
    } else if (what === 'start' && host && idle) this.begin();
    else if (what === 'lobby' && host && this.phase === 'over') { for (const [id, q] of this.players) if (q.left) this.players.delete(id); this.phase = 'lobby'; this.send(); }
  }
}

export class Rooms {
  constructor(game, players) {
    this.game = game; this.players = players; this.rooms = new Map();
    setInterval(() => { for (const r of this.rooms.values()) { if (Date.now() - r.touched > 3 * 3600e3) { r.close(); continue; } for (const p of r.players.values()) for (const s of p.streams) s.write(': \n\n'); } }, 20000).unref();
  }
  room(code) { const r = this.rooms.get(String(code).toUpperCase()); if (!r) throw new Refuse(404, 'Комната не найдена'); return r; }
  /** Игрок может быть только в одной комнате. */
  free(who, keep) { for (const r of this.rooms.values()) { const p = r.players.get(who.id); if (p && !p.left && r !== keep) r.leave(p); } }
  create(who) { if (this.rooms.size > 500) throw new Refuse(503, 'Слишком много комнат'); this.free(who); return new Room(this, false).join(who); }
  join(code, who) { const r = this.room(code), p = r.players.get(who.id); if (p?.left) throw new Refuse(409, 'Вы вышли из этой игры'); if (r.ranked && !p) throw new Refuse(409, 'Это рейтинговая дуэль'); this.free(who, r); return r.join(who); }
  match(who) {
    this.free(who); if (this.rooms.size > 500) throw new Refuse(503, 'Слишком много комнат');
    const open = [...this.rooms.values()].find((r) => r.ranked && r.phase === 'lobby' && r.players.size === 1 && [...r.players.values()][0].streams.size);
    return (open ?? new Room(this, true)).join(who);
  }
  player(code, key) { const r = this.room(code), p = [...r.players.values()].find((q) => q.key === key && !q.left); if (!p) throw new Refuse(403, 'Вы не в этой комнате'); return { r, p }; }
}
