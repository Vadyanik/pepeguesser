// Обслуживание базы. Сервер на время rebuild и ban лучше остановить.
//   node tools/admin.mjs stats | refresh | rebuild | rename <id мира> <название> | ban <id участника> | unban <id участника>
import { open, tx, label } from '../server/store.js';
const db = open(), [cmd, a, ...rest] = process.argv.slice(2);
if (cmd === 'rebuild') tx(db, () => db.exec('DELETE FROM tiles; DELETE FROM states; UPDATE chunks SET blob = NULL, surf = NULL; INSERT OR IGNORE INTO dirty SELECT world, x, z FROM chunks'));
// refresh пересчитывает чанки постепенно, старые данные работают до замены. Начинается после перезапуска сервера
else if (cmd === 'refresh') db.exec('INSERT OR IGNORE INTO dirty SELECT world, x, z FROM chunks');
else if (cmd === 'rename') db.prepare('UPDATE worlds SET name = ? WHERE id = ?').run(rest.join(' '), Number(a));
else if (cmd === 'ban') tx(db, () => {
  // чанки, которые человек прислал последним, удаляются; соседи пересчитываются
  for (const p of db.prepare('SELECT id FROM people WHERE id = ?').all(Number(a))) {
    db.prepare('UPDATE people SET banned = 1 WHERE id = ?').run(p.id);
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) db.prepare('INSERT OR IGNORE INTO dirty SELECT c.world, c.x, c.z FROM chunks c JOIN chunks b ON b.world = c.world AND b.x = c.x + ? AND b.z = c.z + ? WHERE b.last_by = ?').run(x, z, p.id);
    db.prepare('DELETE FROM dirty WHERE (world, x, z) IN (SELECT world, x, z FROM chunks WHERE last_by = ?)').run(p.id);
    db.prepare('DELETE FROM chunks WHERE last_by = ?').run(p.id); db.exec('DELETE FROM tiles');
  }
}); else if (cmd === 'unban') db.prepare('UPDATE people SET banned = 0 WHERE id = ?').run(Number(a));
for (const w of db.prepare('SELECT w.*, count(c.x) chunks, coalesce(sum(length(c.raw)), 0) raw, coalesce(sum(length(c.blob)), 0) blob FROM worlds w LEFT JOIN chunks c ON c.world = w.id GROUP BY w.id').all()) console.log(w.id, w.name ? label(w) : '(без названия)', w.dim, w.seed, `${w.chunks} чанков, ${(w.raw / 1e6).toFixed(1)} МБ сырых, ${(w.blob / 1e6).toFixed(1)} МБ готовых`);
console.log('участники:', db.prepare('SELECT p.id, p.name, p.banned, count(c.x) chunks FROM people p LEFT JOIN chunks c ON c.first_by = p.id GROUP BY p.id').all().map((p) => `${p.id} ${p.name}${p.banned ? ' (бан)' : ''}: ${p.chunks}`).join(', '), '| в очереди', db.prepare('SELECT count(*) n FROM dirty').get().n);
