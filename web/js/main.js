import { View } from './view.js';
import { WorldMap } from './map.js';
import { $, el, num, plural, blocks, chunks, bar, api, json, clock, cycle, TIMES, user, key, loadMe, askNick } from './ui.js';
import { createRoom } from './room.js';

const body = document.body, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let view, info, game = null, pick = null, world = null, results = [], choice = null, token = 0, locked = false;
const setup = { mode: 'classic', limit: 0, world: null }; try { Object.assign(setup, JSON.parse(localStorage.setup ?? '{}')); } catch { /* настройки по умолчанию */ }
const map = new WorldMap($('map'), { onPick: (x, z) => { if (locked) return; pick = { world: map.world.id, x, z }; map.flags = [{ x, z, icon: flag() }]; map.redraw(); $('guess').disabled = false; $('guess').textContent = 'Я здесь'; } });
const rmap = new WorldMap($('rmap'));
const flag = () => room.state?.players.find((p) => p.id === room.state.you)?.color ?? 'red';

function fail(message, retry, title = 'Не получилось загрузить') { $('loading').classList.remove('on'); const e = $('error'); e.hidden = false; e.querySelector('h2').textContent = title; e.querySelector('p').textContent = message; const b = e.querySelector('button'); b.onclick = () => { e.hidden = true; retry(); }; b.focus(); }
function screen(name) { body.dataset.screen = name; $('pause').hidden = true; if (view) { view.enabled = name === 'round'; view.spin = calm || name === 'round' ? 0 : 0.035; view.dirty = true; } }
const sumOf = () => results.reduce((a, r) => a + r.points, 0), worldName = (id) => (id == null ? 'все миры' : info?.worlds.find((w) => w.id === id)?.name ?? '?');

// ---------- компас ----------
const SIDES = ['Юг', 'Юго-восток', 'Восток', 'Северо-восток', 'Север', 'Северо-запад', 'Запад', 'Юго-запад'];
function compass(yaw) {
  const t = (((yaw / (Math.PI * 2)) % 1) + 1) % 1; $('facing').textContent = SIDES[Math.round(t * 8) % 8];
  // стрелка всегда на север; кадр 16 смотрит вверх. Взгляд на север соответствует t = 0,5
  const f = (Math.round((t - 0.5) * 32) + 16 + 64) % 32; $('compass').style.backgroundPosition = `${(f / 31) * 100}% 0`;
}

// ---------- экран загрузки: карта чанков, как в игре. Видна квадратная середина загружаемой области ----------
const grid = $('grid').getContext('2d'), R = 11;
function gridReset() { grid.fillStyle = '#545454'; grid.fillRect(0, 0, R * 2 + 1, R * 2 + 1); $('loadPct').textContent = '0%'; $('loadText').textContent = 'Загрузка мира'; }
const COLORS = { fetched: '#999999', built: '#ffffff' };
function gridStep(v, x, z, state) { $('loadPct').textContent = `${Math.round(v * 100)}%`; if (state) { grid.fillStyle = COLORS[state]; grid.fillRect(x + R, z + R, 1, 1); } }
async function scene(url, quiet) {
  const my = ++token; gridReset(); $('loading').classList.toggle('on', !quiet); if (quiet) $('view').classList.add('wait');
  const buf = await (await api(url)).arrayBuffer(); if (my !== token) return false;
  await view.load(buf, info.blocks, (...a) => { if (my === token) gridStep(...a); });
  if (my !== token) return false; $('loading').classList.remove('on'); $('view').classList.remove('wait'); return true;
}

// ---------- титульный экран ----------
const SPLASH = ['Ты где вообще?!', '100% блоков!', 'Bobby всё помнит!', 'Это точно не спавн!', 'Север там, где стрелка!', 'Без читов на координаты!', 'Опять пустыня!', 'Смотри на деревья!', 'F3 не поможет!', 'Осторожно, Незер!', 'Чанк за чанком!', 'Теперь по сети!', 'Бесконечно бесконечно!'];
async function refresh() { info = await json('/api/info'); lists(); }
async function home() {
  screen('home'); game = null; online(); clock.stop(); $('error').hidden = true; $('loading').classList.remove('on'); $('splash').textContent = SPLASH[Math.floor(Math.random() * SPLASH.length)];
  try {
    await Promise.all([refresh(), loadMe()]);
    // фон титульного экрана: настоящее место с карты
    const day = info.worlds.filter((w) => w.playable && w.sky), g = await json('/api/game', { world: day[Math.floor(Math.random() * day.length)]?.id ?? null }); if (!game && !room.on) await scene(`/api/game/${g.id}/0`, true);
  } catch (e) { $('view').classList.remove('wait'); if (!game && !room.on) { if (!info) fail(e.message, home); else if (!info.worlds.some((w) => w.playable)) $('play').disabled = $('net').disabled = true; } }
}
let picked = () => {}, back = () => {};
/** Миры папками: верхний мир и его подмиры (Незер, арты). */
function groups(playable) {
  const by = new Map(); for (const w of info.worlds) { if (playable && !w.playable) continue; const g = by.get(w.group) ?? { name: w.group, head: null, subs: [] }; if (w.sub) g.subs.push(w); else g.head = w; by.set(w.group, g); }
  return [...by.values()].sort((a, b) => !!b.head?.playable - !!a.head?.playable || (b.head?.chunks ?? 0) - (a.head?.chunks ?? 0));
}
function thumbs() { for (const b of document.querySelectorAll('.world')) b.map.refit(), b.map.redraw(); }
function lists() {
  $('stats').textContent = `На карте ${chunks(info.worlds.reduce((a, w) => a + w.chunks, 0))}`;
  const row = (w, full) => {
    const b = el('button', 'world'), c = el('canvas'), d = el('div'); b.disabled = !w.playable;
    d.append(el('b', '', full === true ? w.name : w.sub ?? w.name), el('span', '', chunks(w.chunks)), el('span', '', !w.playable ? 'Пока мало чанков для игры' : w.sub === 'Мир артов' ? 'Карты и арты игроков' : w.sky ? 'Верхний мир' : 'Незер'));
    b.append(c, d); b.onclick = () => picked(w.id); b.map = new WorldMap(c, { interactive: false }); b.map.setWorld(w); b.map.fit(w.islands[0], 1.12); return b;
  };
  $('worlds').replaceChildren(...groups(false).map((g) => {
    const box = el('div', 'group'), more = el('button', 'more'), inner = el('div', 'inner'); box.append(row(g.head ?? g.subs[0], !g.head)); const subs = g.head ? g.subs : g.subs.slice(1); if (!subs.length) return box;
    inner.hidden = true; inner.append(...subs.map((w) => row(w))); more.append(el('i', '', '>')); more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-label', `Другие измерения: ${g.name}`); more.title = subs.map((w) => w.sub).join(', ');
    more.onclick = () => { inner.hidden = !inner.hidden; more.setAttribute('aria-expanded', !inner.hidden); thumbs(); }; box.append(more, inner); return box;
  }));
  $('people').replaceChildren(...info.people.map((p) => { const li = el('li'); li.append(el('span', '', p.name), el('span', '', chunks(p.chunks))); return li; }));
}
function pickWorld(ok, no) { picked = ok; back = no; screen('worlds'); thumbs(); }

// ---------- кто сейчас играет ----------
const people = (n) => `${num(n)} ${plural(n, 'человек', 'человека', 'человек')}`;
async function online() {
  let o; try { o = await json(`/api/online${game && !room.on && ['round', 'result'].includes(body.dataset.screen) ? '?play' : ''}`); } catch { return; }
  const all = o.solo + o.net + o.waiting, today = o.today ? `Сегодня сыграно ${num(o.today)} ${plural(o.today, 'раунд', 'раунда', 'раундов')}` : '';
  $('online').textContent = [all ? `Сейчас ${plural(all, 'играет', 'играют', 'играют')} ${people(all)}` : '', today].filter(Boolean).join('. ');
  $('soloOnline').textContent = o.solo ? `Сейчас в одиночной игре ${people(o.solo)}` : ''; $('netOnline').textContent = [o.waiting ? `Ищут соперника: ${num(o.waiting)}` : '', o.net ? `Играют по сети: ${num(o.net)}` : ''].filter(Boolean).join('. ');
}
setInterval(online, 30000);

// ---------- одиночная игра ----------
const save = () => { try { localStorage.setup = JSON.stringify(setup); } catch { /* приватный режим */ } };
const ABOUT = { classic: 'Пять мест подряд. До 5 000 очков за каждое.', endless: 'Раунды идут, пока вы сами не остановитесь.' };
const showSetup = [cycle('sMode', 'Режим', [['classic', '5 раундов'], ['endless', 'бесконечный']], () => setup.mode, (v) => { setup.mode = v; $('sAbout').textContent = ABOUT[v]; save(); }), cycle('sTime', 'Время', TIMES, () => setup.limit, (v) => { setup.limit = v; save(); })];
function single() {
  screen('single'); online(); showSetup.forEach((f) => f()); if (info && !info.worlds.some((w) => w.id === setup.world && w.playable)) setup.world = null;
  $('sWorld').textContent = `Мир: ${worldName(setup.world)}`; $('sAbout').textContent = ABOUT[setup.mode]; const done = user.me?.daily; $('sDaily').disabled = !!done; $('sDailyAbout').textContent = done ? 'Сегодня вы уже сыграли. Новые места появятся в полночь по Москве.' : 'Пять мест, одинаковых для всех. 2 минуты на раунд, одна попытка в день.'; $('sPlay').focus();
}
async function start(o) {
  results = []; token++; $('loading').classList.add('on'); gridReset(); world = null;
  try { await refresh(); choice = o.mode === 'daily' ? null : o.world; game = { ...(await json('/api/game', o)), n: 0, options: o }; await round(); } catch (e) { fail(e.message, home, 'Не получилось начать игру'); }
}

// ---------- раунд (общий для одиночной и сетевой игры) ----------
let folder = null;
function tabs() {
  const open = (w) => { world = w; tabs(); map.setWorld(w); map.flags = pick?.world === w.id ? [{ ...pick, icon: flag() }] : []; };
  const tab = (text, on, go) => { const b = el('button', '', text); b.setAttribute('aria-pressed', on); b.onclick = go; return b; }, list = choice != null ? [] : groups(true), shown = list.find((g) => g.name === folder);
  $('tabs').replaceChildren(...list.map((g) => {
    const main = g.head ?? g.subs[0], box = el('div', 'tab'); box.append(tab(main.name, world.group === g.name, () => { folder = null; open(main); }));
    if (g.head && g.subs.length) { const m = tab('', folder === g.name, () => { folder = folder === g.name ? null : g.name; tabs(); }); m.className = 'more'; m.append(el('i', '', '>')); m.setAttribute('aria-expanded', folder === g.name); m.setAttribute('aria-label', `Другие измерения: ${g.name}`); m.title = g.subs.map((w) => w.sub).join(', '); box.append(m); } return box;
  }));
  $('subs').replaceChildren(...(shown?.head ? [shown.head, ...shown.subs] : []).map((w) => tab(w.sub ?? 'Верхний мир', w.id === world.id, () => open(w))));
}
function enter() {
  pick = null; locked = false; world = info.worlds.find((w) => w.id === (choice ?? world?.id)) ?? info.worlds.filter((w) => w.playable)[0];
  $('guess').disabled = true; $('guess').textContent = 'Поставьте флажок'; $('panel').classList.remove('wide'); $('mapToggle').textContent = 'Карта'; map.flags = []; screen('round'); view.enabled = false; folder = world.sub ? world.group : null; tabs(); map.setWorld(world);
}
async function round() {
  const g = game, endless = g.rounds == null, title = endless ? `Раунд ${g.n + 1}` : `Раунд ${g.n + 1} из ${g.rounds}`; enter(); $('foes').replaceChildren();
  clock.set(title, null); bar('roundBar', endless || g.limit ? 1 : (g.n + 1) / g.rounds); $('total').textContent = num(sumOf()); bar('totalBar', endless ? (sumOf() % 25000) / 25000 : sumOf() / (g.rounds * 5000));
  $('leave').textContent = results.length ? 'Закончить игру' : 'Выйти в главное меню';
  if (!g.n) online();
  try { if ((await scene(`/api/game/${g.id}/${g.n}`)) && game === g) { view.enabled = $('pause').hidden; if (g.limit) clock.set(title, g.limit, g.limit, () => answer(true)); } } catch (e) { if (game === g) fail(e.message, e.status === 404 ? home : round); }
}
async function answer(late) {
  if (room.on) { if (pick) room.guess(pick); return; }
  if ((!pick && late !== true) || locked || !game) return; const g = game; locked = true; $('guess').disabled = true; $('guess').textContent = 'Проверяем'; clock.stop();
  let r; try { r = await json(`/api/game/${g.id}/${g.n}`, pick ?? {}); } catch (e) { return fail(e.message, () => { if (e.status === 404) return home(); locked = false; answer(true); }, 'Ответ не дошёл'); }
  if (game !== g) return; results.push(r); const a = r.answer, same = r.distance != null, more = g.rounds == null || g.n + 1 < g.rounds;
  $('standings').replaceChildren(); $('next').disabled = false; $('next').textContent = more ? 'Следующий раунд' : 'Посмотреть итог'; $('stop').hidden = g.rounds != null;
  reveal({ answer: a, by: r.by, points: r.points, text: same ? (r.distance <= 16 ? 'Точно в цель.' : `До места ${blocks(r.distance)}.`) : r.guess ? `Это другой мир: вы выбрали «${worldName(r.guess.world)}», а были в «${a.name}».` : 'Время вышло, флажок не поставлен.', flags: same ? [{ x: r.guess.x, z: r.guess.z, icon: 'red', text: 'Ваш флажок' }] : [] });
}
function reveal({ answer: a, by, points, text, flags }) {
  screen('result'); if (room.on) $('stop').hidden = true; $('pts').textContent = num(points); bar('ptsBar', points / 5000);
  $('where').replaceChildren(text, el('small', '', `${a.name}, ${a.x} ${a.y} ${a.z}.${by ? ` Первым эти чанки прислал ${by}.` : ''}`));
  rmap.world = info.worlds.find((w) => w.id === a.world); rmap.lines = flags.map((f) => [[f.x, f.z], [a.x, a.z]]); rmap.flags = [...flags, { x: a.x, z: a.z, icon: 'answer', text: 'Место' }];
  const xs = rmap.flags.map((f) => f.x), zs = rmap.flags.map((f) => f.z), pad = Math.max(120, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 0.3);
  rmap.fit([Math.min(...xs) - pad, Math.min(...zs) - pad, Math.max(...xs) + pad, Math.max(...zs) + pad], 1.1, 3); $('next').focus();
}
function next() { if (room.on) return room.next(); game.n++; if (game.rounds == null || game.n < game.rounds) return round(); finish(); }
function finish() {
  token++; $('loading').classList.remove('on'); screen('final'); clock.stop(); const sum = sumOf(), k = results.length; $('finalTitle').textContent = game.mode === 'daily' ? 'Испытание дня пройдено' : 'Игра окончена'; $('sum').textContent = num(sum); bar('sumBar', sum / (k * 5000)); $('sumText').textContent = `Из ${num(k * 5000)} возможных очков`;
  $('rounds').replaceChildren(...results.map((r) => { const li = el('li'); li.append(el('div', '', r.answer.name), el('b', '', num(r.points)), el('span', '', `${r.answer.x} ${r.answer.y} ${r.answer.z}`), el('em', '', r.distance != null ? blocks(r.distance) : r.guess ? 'другой мир' : 'без ответа')); return li; }));
  const b = $('again'); b.disabled = false; b.textContent = game.mode === 'daily' ? 'Таблица за сегодня' : 'Сыграть ещё'; $('finalHint').hidden = !!user.me; b.focus();
}
function quit() { if (room.on) { room.leave(); return home(); } if (results.length && body.dataset.screen !== 'final') return finish(); home(); }

// ---------- таблица лидеров ----------
const BOARDS = [['points', 'Все очки', 'Очки за все раунды: одиночные и сетевые.'], ['best', 'Лучшая игра', 'Лучший счёт за пять раундов по всем мирам.'], ['duels', 'Дуэли', 'Рейтинг тех, кто искал соперника.'], ['daily', 'Сегодня', 'Испытание дня: места у всех одинаковые.']];
let board = 'points', tops = null;
async function leaders(which = board) {
  board = which; screen('leaders'); $('boards').replaceChildren(...BOARDS.map(([id, name]) => { const b = el('button', '', name); b.setAttribute('aria-pressed', id === board); b.onclick = () => showBoard(id); return b; }));
  tops = null; showBoard(board); try { tops = await json('/api/top'); showBoard(board); } catch (e) { fail(e.message, home); }
}
function showBoard(id) {
  board = id; [...$('boards').children].forEach((b, i) => b.setAttribute('aria-pressed', BOARDS[i][0] === id)); $('boardAbout').textContent = BOARDS.find((b) => b[0] === id)[2]; const rows = tops?.[id] ?? [];
  $('board').replaceChildren(...rows.map((p, i) => { const li = el('li', p.name === user.me?.name ? 'mine' : ''); li.append(el('span', '', `${i + 1}.`), el('b', '', p.name), el('em', '', id === 'points' ? `${num(p.rounds)} р.` : id === 'duels' ? `побед ${p.wins} из ${p.duels}` : ''), el('strong', 'level', num(p.value))); return li; }));
  if (tops && !rows.length) $('board').append(el('p', '', 'Пока никого. Сыграйте первым.'));
}

// ---------- сетевая игра ----------
const room = createRoom({
  screen, scene, fail, pickWorld, worldName, reveal, net: () => net(), pick: () => pick,
  round(o) { choice = o.choice; enter(); $('leave').textContent = 'Сдаться и выйти'; },
  wait(text) { $('loading').classList.toggle('on', !!text); if (text) $('loadText').textContent = text, $('loadPct').textContent = ''; if (!text && body.dataset.screen === 'round') view.enabled = $('pause').hidden; },
  lock(text) { locked = !!text; $('guess').disabled = locked || !pick; $('guess').textContent = text ?? (pick ? 'Я здесь' : 'Поставьте флажок'); },
  lost(text) { net(); $('netNote').textContent = text; },
});
function net() { game = null; token++; $('loading').classList.remove('on'); $('view').classList.remove('wait'); $('netNote').textContent = ''; screen('net'); online(); }
async function connect(url) { if (!(await askNick())) return; $('netNote').textContent = ''; try { if (!info) await refresh(); game = null; token++; await room.open(url); } catch (e) { screen('net'); $('netNote').textContent = e.message; } }
const joinCode = (c) => connect(`/api/room/${encodeURIComponent(c)}/join`);

// ---------- архив с чанками без мода ----------
let sender = null;
function archiveDone(text, bad) { sender?.terminate(); sender = null; $('zipPick').textContent = 'Выбрать ZIP'; $('zipText').textContent = text; $('zipText').className = bad ? 'bad' : ''; }
function sendArchive(file) {
  const w = (sender = new Worker('/js/bobby.js', { type: 'module' })); $('zipState').hidden = false; $('zipPick').textContent = 'Остановить'; $('zipText').className = ''; $('zipText').textContent = 'Читаем архив'; bar('zipBar', 0); let last = { sent: 0 };
  w.onerror = () => archiveDone('Браузер не смог прочитать архив. Обновите его или попробуйте другой', true);
  w.onmessage = ({ data: m }) => {
    if (sender !== w) return; last = m; const had = m.had ? ` Уже были на карте: ${num(m.had)}.` : ''; if (m.part != null) bar('zipBar', m.part);
    if (m.error) return archiveDone(`${m.error}.${m.sent ? ` Успели отправить ${chunks(m.sent)}.` : ''}`, true);
    if (!m.done) { $('zipText').textContent = `Отправлено ${chunks(m.sent)}.${had}`; return; }
    archiveDone([m.sent ? `Готово, спасибо! Вы добавили ${chunks(m.sent)}. На карте они появятся через несколько минут.` : 'Готово. Новых чанков в архиве не нашлось.', had, m.unnamed ? ` Из них ${num(m.unnamed)} в мире, названия которого сайт пока не знает. Он откроется, когда туда зайдёт кто-нибудь с модом.` : '', m.bad ? ` Не прочитано: ${num(m.bad)}.` : '', m.mixed ? ' Папку 0 пропустили: в ней Bobby смешал разные миры.' : ''].join('')); refresh().catch(() => {});
  };
  w.postMessage({ file, token: key, name: user.me.name });
}
$('toArchive').onclick = () => screen('archive'); $('archiveBack').onclick = () => screen('mod');
$('zipPick').onclick = async () => { if (sender) return archiveDone('Загрузка остановлена. Отправленное сохранилось, можно продолжить с тем же архивом.'); if (await askNick()) $('zipFile').click(); };
$('zipFile').onchange = () => { const f = $('zipFile').files[0]; $('zipFile').value = ''; if (f) sendArchive(f); };
addEventListener('beforeunload', (e) => { if (sender) e.preventDefault(); });

// ---------- кнопки ----------
const pause = (on) => { $('pause').hidden = !on; view.enabled = !on; if (on) $('resume').focus(); };
$('play').onclick = single; $('net').onclick = net; $('how').onclick = () => screen('mod'); $('top').onclick = () => leaders(); $('name').onclick = () => askNick(true);
$('modBack').onclick = $('topBack').onclick = $('sBack').onclick = $('nBack').onclick = () => { if (view.ready) screen('home'); else home(); };
$('sPlay').onclick = () => start({ ...setup }); $('sWorld').onclick = () => pickWorld((id) => { setup.world = id; save(); single(); }, single); $('sDaily').onclick = async () => { if (await askNick()) start({ mode: 'daily' }); };
$('worldsAll').onclick = () => picked(null); $('worldsBack').onclick = () => back();
$('nMatch').onclick = () => connect('/api/match'); $('nCreate').onclick = () => connect('/api/room'); $('joinForm').onsubmit = (e) => { e.preventDefault(); const c = $('code').value.trim().split('#').pop(); if (/^\w{5}$/.test(c)) joinCode(c); else $('netNote').textContent = 'Код комнаты состоит из 5 знаков'; };
$('guess').onclick = answer; $('next').onclick = next; $('stop').onclick = finish; $('leave').onclick = quit; $('toHome').onclick = quit;
$('again').onclick = () => { if (room.on) { if (!room.again()) connect('/api/match'); } else if (game.mode === 'daily') leaders('daily'); else start(game.options); };
$('finalHint').onclick = async () => { if (await askNick()) $('finalHint').hidden = true; };
$('quit').onclick = () => pause(true); $('resume').onclick = () => pause(false); $('zin').onclick = () => map.zoomBy(1.6); $('zout').onclick = () => map.zoomBy(1 / 1.6);
$('mapToggle').onclick = () => { $('mapToggle').textContent = $('panel').classList.toggle('wide') ? 'Осмотреться' : 'Карта'; };
user.onChange = () => { $('name').textContent = user.me ? `Ник: ${user.me.name}` : 'Выбрать ник'; };
addEventListener('keydown', (e) => {
  const s = body.dataset.screen; if (e.key === 'Escape' && !$('nick').hidden) return $('nickCancel').click(); if (e.repeat || !$('error').hidden || !$('nick').hidden || $('loading').classList.contains('on')) return;
  if (e.key === 'Escape') { if (s === 'round') pause($('pause').hidden); else ({ worlds: $('worldsBack'), mod: $('modBack'), archive: $('archiveBack'), leaders: $('topBack'), single: $('sBack'), net: $('nBack') })[s]?.click(); }
  if (s !== 'round' || !$('pause').hidden) return; if (e.code === 'KeyM') $('panel').classList.toggle('wide'); if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); answer(); }
});
addEventListener('hashchange', () => { const c = location.hash.slice(1); if (/^\w{5}$/.test(c) && c !== room.state?.code) joinCode(c); });

try {
  view = new View($('view')); view.onTurn = compass; if (location.hash === '#dev') window.pg = { view, map, rmap, room, get game() { return game; } };
  const code = location.hash.slice(1); home().catch(() => {});
  if (/^\w{5}$/.test(code) || sessionStorage.room) { await Promise.all([refresh(), loadMe()]); if (!room.resume()) joinCode(code); }
} catch (e) { fail(`${e.message}. Обновите браузер или включите аппаратное ускорение.`, () => location.reload()); }
