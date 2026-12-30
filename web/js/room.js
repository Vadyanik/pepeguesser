// Сетевая игра: комната, дуэль, состояние с сервера через EventSource.
import { $, el, num, blocks, bar, json, clock, cycle, TIMES } from './ui.js';

const HP = 6000;
export function hearts(hp) { const box = el('span', 'hearts'), n = Math.ceil((hp / HP) * 20); box.setAttribute('role', 'img'); box.setAttribute('aria-label', `Здоровье ${num(hp)} из ${num(HP)}`); for (let i = 0; i < 10; i++) box.append(el('i', n >= i * 2 + 2 ? 'full' : n === i * 2 + 1 ? 'half' : '')); return box; }
const banner = (c) => { const i = el('i', 'banner'); i.style.backgroundImage = `url(/gui/${c}.png)`; return i; };

/** app: что умеет главный экран (загрузить сцену, показать раунд, ответ и т. д.) */
export function createRoom(app) {
  let room = null, s = null, es = null, shown = '', loaded = 0, loading = 0, sent = 0;
  const post = (what, data = {}) => json(`/api/room/${room.code}/${what}?key=${room.key}`, data);
  const quiet = (what, data) => { if (room) post(what, data).catch(() => {}); };
  const self = () => s?.players.find((p) => p.id === s.you), duel = () => s.settings.mode === 'duel';
  const remember = (r) => { try { if (r) sessionStorage.room = JSON.stringify(r); else sessionStorage.removeItem('room'); } catch { /* приватный режим */ } };

  function connect(r) {
    drop(); room = r; remember(r); s = null; shown = ''; loaded = loading = sent = 0; const my = new EventSource(`/api/room/${r.code}/events?key=${r.key}`); es = my;
    my.onmessage = (e) => { if (es === my) { s = JSON.parse(e.data); draw(); } };
    // при перезагрузке страницы браузер сам рвёт соединение и сообщает об этом как об отказе: ждём, вдруг страницы уже нет
    my.onerror = () => { if (my.readyState === EventSource.CLOSED) setTimeout(() => { if (es === my) { drop(); app.lost('Комната закрылась или вы из неё вышли.'); } }, 1000); };
  }
  addEventListener('pagehide', () => { es?.close(); es = null; }); addEventListener('pageshow', (e) => { if (e.persisted && room) location.reload(); });
  function drop() { es?.close(); es = null; room = null; s = null; remember(null); clock.stop(); if (location.hash.length === 6) history.replaceState(null, '', '/'); $('foes').replaceChildren(); }
  function leave() { quiet('leave'); drop(); }

  // ---------- комната ----------
  const change = (k, v) => { s.settings[k] = v; quiet('settings', s.settings); };
  const set = () => s?.settings ?? { mode: 'duel', limit: 120, rounds: 5, world: null };
  const redo = [cycle('rMode', 'Режим', [['duel', 'дуэль'], ['points', 'по очкам']], () => set().mode, (v) => change('mode', v)), cycle('rTime', 'Время', TIMES, () => set().limit, (v) => change('limit', v)), cycle('rRounds', 'Раундов', [[3, '3'], [5, '5'], [10, '10'], [20, '20']], () => set().rounds, (v) => change('rounds', v))];
  $('rWorld').onclick = () => app.pickWorld((id) => { change('world', id); shown = ''; draw(); }, () => { shown = ''; draw(); });
  $('rStart').onclick = () => post('start').catch((e) => { $('rNote').textContent = e.message; });
  $('rLeave').onclick = $('searchCancel').onclick = () => { leave(); app.net(); };
  $('rCopy').onclick = async () => { const url = `${location.origin}/#${room.code}`; try { await navigator.clipboard.writeText(url); $('rCopy').textContent = 'Ссылка скопирована'; } catch { $('rCopy').textContent = url.replace(/^https?:\/\//, ''); } setTimeout(() => { $('rCopy').textContent = 'Скопировать ссылку'; }, 2500); };
  function lobby() {
    if (s.ranked) { app.screen('search'); return; }
    // хозяин может выбирать мир в списке, не выдёргиваем его оттуда
    if (shown !== 'lobby') { app.screen('lobby'); shown = 'lobby'; }
    history.replaceState(null, '', `#${s.code}`); const host = s.you === s.host, n = s.players.length;
    $('rTitle').textContent = `Комната ${s.code}`; redo.forEach((f) => f()); $('rWorld').textContent = `Мир: ${app.worldName(s.settings.world)}`; $('rRounds').hidden = duel();
    for (const id of ['rMode', 'rTime', 'rRounds', 'rWorld']) $(id).disabled = !host;
    $('rAbout').textContent = duel() ? 'У каждого 10 сердец. Кто поставил флажок хуже лучшего, теряет здоровье на разницу в очках. С пятого раунда урон растёт.' : 'Очки складываются за все раунды. Побеждает тот, кто набрал больше.';
    $('rPlayers').replaceChildren(...s.players.map((p) => { const li = el('li', p.online ? '' : 'off'); li.append(banner(p.color), el('b', p.id === s.you ? 'you' : '', p.name), el('span', '', p.id === s.host ? 'хозяин' : p.online ? '' : 'нет связи')); return li; }));
    $('rStart').disabled = !host || n < 2; $('rStart').textContent = host ? 'Начать игру' : 'Ждём хозяина'; $('rNote').textContent = n < 2 ? 'Отправьте друзьям ссылку или код комнаты' : '';
  }

  // ---------- раунд ----------
  const title = () => `Раунд ${s.n}${duel() ? (s.mult > 1 ? `, урон x${String(s.mult).replace('.', ',')}` : '') : ` из ${s.settings.rounds}`}`;
  function foes() {
    $('foes').replaceChildren(...s.players.map((p) => { const li = el('li', p.out || p.left ? 'off' : ''); li.append(banner(p.color), el('b', p.id === s.you ? 'you' : '', p.name)); li.append(duel() ? hearts(p.hp) : el('span', 'level', num(p.points))); li.append(el('em', '', p.left ? 'вышел' : p.out ? 'выбыл' : !p.online ? 'нет связи' : p.guessed ? 'ответил' : '')); return li; }));
    $('total').textContent = num(self()?.points ?? 0); bar('totalBar', duel() ? (self()?.hp ?? 0) / HP : (self()?.points ?? 0) / (s.settings.rounds * 5000));
  }
  async function load() {
    const n = s.n; if (loading === n) return; loading = n; const url = `/api/room/${room.code}/scene?key=${room.key}`; app.round({ choice: s.settings.world });
    try { if (!(await app.scene(url))) return; } catch (e) { if (s?.n === n) app.fail(e.message, () => { loading = 0; if (s) draw(); }); return; }
    if (!s || s.n !== n) return; loaded = n; quiet('ready', { n }); draw();
  }
  function play() {
    foes(); if (loading !== s.n) load();
    if (s.phase === 'load') { clock.set(title(), null); bar('roundBar', 1); if (loaded === s.n) app.wait('Ждём остальных'); return; }
    // время на ответ идёт, даже если местность ещё грузится
    const all = s.left == null ? 0 : Math.max(s.settings.limit && !s.players.some((p) => p.guessed) ? s.settings.limit : 15, s.left / 1000); clock.set(title(), s.left == null ? null : s.left / 1000, all, () => guess(app.pick() ?? null)); if (s.left == null) bar('roundBar', 1);
    if (loaded === s.n) { app.wait(null); const me = self(); app.lock(me.out ? 'Вы выбыли, но можете смотреть' : me.guessed || sent === s.n ? 'Ждём остальных' : null); }
  }
  function guess(m) { if (!s || s.phase !== 'play' || sent === s.n || self().out) return; sent = s.n; app.lock('Ждём остальных'); post('guess', m ?? {}).catch(() => { sent = 0; if (s) draw(); }); }

  // ---------- ответ ----------
  let timer = 0;
  function reveal() {
    const a = s.answer, me = self(), last = me.last, best = [...s.players].filter((p) => p.last).sort((x, y) => y.last.points - x.last.points); clock.stop(); app.wait(null);
    if (shown !== `reveal${s.n}`) {
      shown = `reveal${s.n}`; $('foes').replaceChildren();
      app.reveal({ answer: a, by: last?.by, points: last?.points ?? 0, text: !last ? 'Вы смотрите за игрой.' : last.distance != null ? (last.distance <= 16 ? 'Точно в цель.' : `До места ${blocks(last.distance)}.`) : last.guess ? `Это другой мир: вы выбрали «${app.worldName(last.guess.world)}».` : 'Вы не успели поставить флажок.', flags: s.players.filter((p) => p.last?.guess?.world === a.world).map((p) => ({ x: p.last.guess.x, z: p.last.guess.z, icon: p.color, text: p.name })) });
    }
    $('standings').replaceChildren(...best.map((p) => { const li = el('li', p.left ? 'off' : ''); li.append(banner(p.color), el('b', p.id === s.you ? 'you' : '', p.name), el('span', 'level', num(p.last.points)), duel() ? hearts(p.hp) : el('span', '', `всего ${num(p.points)}`), el('em', 'bad', p.last.damage ? `-${num(p.last.damage)}` : '')); return li; }));
    const end = performance.now() + s.left, b = $('next'); b.disabled = me.ready; clearInterval(timer);
    const tick = () => { if (s?.phase !== 'reveal') return clearInterval(timer); b.textContent = `${me.ready ? 'Ждём остальных' : s.final ? 'Посмотреть итог' : 'Следующий раунд'} (${Math.max(0, Math.ceil((end - performance.now()) / 1000))})`; }; tick(); timer = setInterval(tick, 250);
  }
  function over() {
    if (shown !== 'over') { shown = 'over'; app.wait(null); app.screen('final'); } clock.stop(); const me = self(), won = s.winner === s.you;
    $('finalTitle').textContent = s.winner == null ? 'Ничья' : won ? 'Победа!' : `Победа за ${s.players.find((p) => p.id === s.winner)?.name}`;
    $('sum').textContent = num(me.points); bar('sumBar', duel() ? me.hp / HP : me.points / (s.settings.rounds * 5000)); $('sumText').textContent = me.change ? `Рейтинг ${me.change > 0 ? '+' : ''}${me.change}` : 'Ваши очки за игру';
    $('rounds').replaceChildren(...[...s.players].sort((a, b) => (b.id === s.winner) - (a.id === s.winner) || (duel() ? b.hp - a.hp : 0) || b.points - a.points).map((p) => { const li = el('li'), name = el('div', p.id === s.you ? 'you' : ''); name.append(banner(p.color), p.name); li.append(name, el('b', '', num(p.points)), duel() ? hearts(p.hp) : el('span'), el('em', '', p.left ? 'вышел' : '')); return li; }));
    const b = $('again'), host = s.you === s.host; b.disabled = !s.ranked && !host; b.textContent = s.ranked ? 'Найти соперника' : host ? 'Вернуться в комнату' : 'Ждём хозяина'; $('finalHint').hidden = true;
  }
  function draw() {
    // пока открыт список миров, обновления комнаты не должны его закрывать
    if (s.phase === 'lobby') { loaded = loading = sent = 0; lobby(); } else if (s.phase === 'reveal') reveal(); else if (s.phase === 'over') over(); else { if (shown !== `play${s.n}`) shown = `play${s.n}`; play(); }
  }

  return {
    get on() { return !!room; }, get state() { return s; }, leave, guess,
    async open(url) { connect(await json(url, {})); },
    next() { if (s) quiet('ready', { n: s.n }); }, again() { if (s?.ranked) return false; quiet('lobby'); return true; },
    resume() { try { const r = JSON.parse(sessionStorage.room ?? 'null'); if (r?.code && r?.key) { connect(r); return true; } } catch { /* нет сохранённой комнаты */ } return false; },
  };
}
