// База: сырые чанки, готовые блоки данных, миры, участники.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const dataDir = process.env.DATA_DIR ?? path.resolve(import.meta.dirname, '../data');

export function open() {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'pepeguesser.db'));
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 10000;
    CREATE TABLE IF NOT EXISTS worlds(id INTEGER PRIMARY KEY, seed TEXT NOT NULL, dim TEXT NOT NULL, name TEXT, named_by INTEGER, UNIQUE(seed, dim));
    CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, name TEXT NOT NULL, banned INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chunks(world INTEGER NOT NULL, x INTEGER NOT NULL, z INTEGER NOT NULL, ts INTEGER NOT NULL, first_by INTEGER NOT NULL, last_by INTEGER NOT NULL, added INTEGER NOT NULL, raw BLOB NOT NULL, blob BLOB, surf BLOB, PRIMARY KEY(world, x, z)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dirty(world INTEGER NOT NULL, x INTEGER NOT NULL, z INTEGER NOT NULL, PRIMARY KEY(world, x, z)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS tiles(world INTEGER NOT NULL, zoom INTEGER NOT NULL, x INTEGER NOT NULL, z INTEGER NOT NULL, png BLOB NOT NULL, PRIMARY KEY(world, zoom, x, z)) WITHOUT ROWID;
  `);
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function label(w) {
  const s = sub(w); return s ? `${w.name}, ${s}` : w.name;
}
/** Название подмира внутри папки мира. null у верхнего мира. */
export function sub(w) {
  const d = w.dim.replace(/^minecraft:/, '');
  if (d === 'overworld') return null;
  if (d === 'the_nether') return 'Незер';
  if (d === 'the_end') return /энд/i.test(w.name ?? '') ? null : 'Энд';
  if (d === 'world_art') return 'Мир артов';
  if (d === 'world_art_old') return 'Старые арты';
  return d.replaceAll('_', ' ');
}
