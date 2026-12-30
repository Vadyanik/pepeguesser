// Игроки сайта: ник, ключ из браузера, статистика и таблицы лидеров.
import crypto from 'node:crypto';
import { Refuse } from './upload.js';

export const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // сутки по Москве
export class Players {
  constructor(db) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, name TEXT UNIQUE NOT NULL COLLATE NOCASE, created INTEGER NOT NULL,
        points INTEGER NOT NULL DEFAULT 0, rounds INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, elo INTEGER NOT NULL DEFAULT 1000, wins INTEGER NOT NULL DEFAULT 0, duels INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS daily(day TEXT PRIMARY KEY, spots TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS daily_results(day TEXT NOT NULL, player INTEGER NOT NULL, points INTEGER NOT NULL DEFAULT 0, rounds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, player)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS days(day TEXT PRIMARY KEY, rounds INTEGER NOT NULL);
    `);
    this.solo = new Map(); // кто сейчас в одиночной игре: ключ и время последнего сигнала
    this.byToken = db.prepare('SELECT * FROM players WHERE token = ?');
  }
  hash(req) { const t = String(req.headers['x-player'] ?? ''); return /^[A-Za-z0-9_-]{32,80}$/.test(t) ? crypto.createHash('sha256').update(t).digest('hex') : null; }
  get(req) { const h = this.hash(req); return (h && this.byToken.get(h)) || null; }
  need(req) { const p = this.get(req); if (!p) throw new Refuse(401, 'Сначала выберите ник'); return p; }
  rename(req, name) {
    const h = this.hash(req); if (!h) throw new Refuse(401, 'Нет ключа игрока');
    if (typeof name !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Refuse(400, 'Ник: от 3 до 16 латинских букв, цифр или _');
    const owner = this.db.prepare('SELECT token FROM players WHERE name = ?').get(name); if (owner && owner.token !== h) throw new Refuse(409, 'Этот ник уже занят');
    this.db.prepare('INSERT INTO players(token, name, created) VALUES(?, ?, ?) ON CONFLICT(token) DO UPDATE SET name = excluded.name').run(h, name, Math.floor(Date.now() / 1000));
    return this.view(this.byToken.get(h));
  }
  view(p) { return p && { id: p.id, name: p.name, points: p.points, rounds: p.rounds, best: p.best, elo: p.elo, wins: p.wins, duels: p.duels, daily: !!this.db.prepare('SELECT 1 FROM daily_results WHERE day = ? AND player = ?').get(today(), p.id) }; }
  /** Каждый сыгранный раунд, в том числе без ника. */
  played() { this.db.prepare('INSERT INTO days(day, rounds) VALUES(?, 1) ON CONFLICT(day) DO UPDATE SET rounds = rounds + 1').run(today()); }
  /** Сколько людей играет прямо сейчас. Страница присылает сигнал раз в 30 секунд. */
  online(req, playing, rooms) {
    const h = this.hash(req), now = Date.now(); if (h) { if (playing) this.solo.set(h, now); else this.solo.delete(h); }
    for (const [k, t] of this.solo) if (now - t > 90000) this.solo.delete(k);
    let net = 0, waiting = 0; for (const r of rooms) { const n = [...r.players.values()].filter((p) => p.streams.size).length; if (r.ranked && r.phase === 'lobby') waiting += n; else net += n; }
    return { solo: this.solo.size, net, waiting, today: this.db.prepare('SELECT rounds FROM days WHERE day = ?').get(today())?.rounds ?? 0 };
  }
  scored(id, points) { this.db.prepare('UPDATE players SET points = points + ?, rounds = rounds + 1 WHERE id = ?').run(points, id); }
  finished(id, total) { this.db.prepare('UPDATE players SET best = max(best, ?) WHERE id = ?').run(total, id); }
  /** Эло после рейтинговой дуэли. Возвращает прибавку победителя. */
  duel(win, lose) {
    const e = this.db.prepare('SELECT elo FROM players WHERE id = ?'), a = e.get(win)?.elo ?? 1000, b = e.get(lose)?.elo ?? 1000, d = Math.max(1, Math.round(32 * (1 - 1 / (1 + 10 ** ((b - a) / 400)))));
    this.db.prepare('UPDATE players SET elo = elo + ?, wins = wins + 1, duels = duels + 1 WHERE id = ?').run(d, win); this.db.prepare('UPDATE players SET elo = max(100, elo - ?), duels = duels + 1 WHERE id = ?').run(d, lose);
    return d;
  }
  top() {
    const q = (s, ...a) => this.db.prepare(s).all(...a);
    return {
      points: q('SELECT name, points value, rounds FROM players WHERE rounds > 0 ORDER BY points DESC LIMIT 100'),
      best: q('SELECT name, best value FROM players WHERE best > 0 ORDER BY best DESC LIMIT 100'),
      duels: q('SELECT name, elo value, wins, duels FROM players WHERE duels > 0 ORDER BY elo DESC LIMIT 100'),
      daily: q('SELECT p.name, r.points value, r.rounds FROM daily_results r JOIN players p ON p.id = r.player WHERE r.day = ? ORDER BY r.points DESC LIMIT 100', today()),
    };
  }
}
