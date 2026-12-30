// Мелочи, общие для всех экранов: запросы, подписи, игрок, таймер раунда.
export const $ = (id) => document.getElementById(id);
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const num = (n) => Math.round(n).toLocaleString('ru-RU');
export const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };
export const blocks = (n) => `${num(n)} ${plural(n, 'блок', 'блока', 'блоков')}`;
export const chunks = (n) => `${num(n)} ${plural(n, 'чанк', 'чанка', 'чанков')}`;
export const bar = (id, v) => { $(id).style.width = `${Math.max(0, Math.min(1, v)) * 100}%`; };

// ключ игрока живёт в браузере и заменяет пароль
export let key; try { key = localStorage.player ??= [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join(''); } catch { key = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
export async function api(url, data) {
  const headers = { 'X-Player': key }; if (data !== undefined) headers['Content-Type'] = 'application/json';
  let r; try { r = await fetch(url, data === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(data) }); } catch { throw new Error('Нет связи с сервером'); }
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => null))?.error ?? 'Сервер не ответил'), { status: r.status }); return r;
}
export const json = async (url, data) => (await api(url, data)).json();

export const TIMES = [[0, 'без ограничений'], [30, '30 секунд'], [60, '1 минута'], [120, '2 минуты'], [300, '5 минут']];
/** Кнопка-переключатель, как в настройках игры: клик выбирает следующее значение. */
export function cycle(id, label, options, get, set) {
  const b = $(id), show = () => { b.textContent = `${label}: ${options.find((o) => o[0] === get())?.[1] ?? options[0][1]}`; };
  const step = (d) => { const i = options.findIndex((o) => o[0] === get()); set(options[(i + d + options.length) % options.length][0]); show(); };
  b.onclick = (e) => step(e.shiftKey ? -1 : 1); b.oncontextmenu = (e) => { e.preventDefault(); if (!b.disabled) step(-1); }; show(); return show;
}

/** Часы раунда рисуются на полосе босса. */
export const clock = {
  end: 0, all: 0, done: null, label: '',
  set(label, left, all, done) { this.label = label; this.end = left == null ? 0 : performance.now() + left * 1000; this.all = all || left || 0; this.done = done; this.tick(); },
  stop() { this.end = 0; this.done = null; },
  tick() {
    const left = this.end ? Math.max(0, (this.end - performance.now()) / 1000) : null, s = Math.ceil(left ?? 0);
    $('roundNo').textContent = left == null ? this.label : `${this.label}, ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; $('roundNo').classList.toggle('hurry', left != null && left <= 10);
    if (left != null) bar('roundBar', left / this.all); if (left === 0 && this.done) { const f = this.done; this.stop(); f(); }
  },
};
setInterval(() => { if (clock.end) clock.tick(); }, 200);

// ---------- ник ----------
export const user = { me: null, onChange() {} };
export async function loadMe() { user.me = await json('/api/me'); user.onChange(); return user.me; }
/** Спрашивает ник. Возвращает true, если он есть. */
export function askNick(force) {
  if (user.me && !force) return Promise.resolve(true);
  const box = $('nick'), field = $('nickField'), note = $('nickNote'), before = document.activeElement; box.hidden = false; field.value = user.me?.name ?? ''; note.textContent = 'От 3 до 16 латинских букв, цифр или _'; note.className = ''; field.focus(); field.select();
  return new Promise((ok) => {
    const close = (v) => { box.hidden = true; before?.focus?.(); ok(v); };
    $('nickForm').onsubmit = async (e) => { e.preventDefault(); $('nickSave').disabled = true; try { user.me = await json('/api/player', { name: field.value.trim() }); user.onChange(); close(true); } catch (x) { note.textContent = x.message; note.className = 'bad'; field.focus(); } finally { $('nickSave').disabled = false; } };
    $('nickCancel').onclick = () => close(false);
  });
}
