// Карта мира: тайлы вида сверху, перетаскивание, масштаб, флажки.
const icons = {};
for (const n of ['red', 'light_blue', 'yellow', 'lime', 'magenta', 'orange', 'cyan', 'white', 'purple', 'pink', 'blue', 'green', 'answer']) { const i = new Image(); i.src = `/gui/${n}.png`; icons[n] = i; }
const cache = new Map();
function tile(w, q, x, z, redraw) {
  const k = `${w}/${q}/${x}/${z}`; let t = cache.get(k);
  if (!t) { t = { img: null }; cache.set(k, t); if (cache.size > 900) cache.delete(cache.keys().next().value);
    fetch(`/map/${k}.png`).then(async (r) => { t.done = true; if (r.status === 200) { t.img = await createImageBitmap(await r.blob()); redraw(); } }).catch(() => cache.delete(k)); }
  return t.img;
}
export class WorldMap {
  constructor(canvas, { interactive = true, onPick } = {}) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.flags = []; this.lines = []; this.scale = 0.1; this.cx = 0; this.cz = 0; this.world = null; this.follow = true; this.interactive = interactive;
    this.redraw = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); };
    new ResizeObserver(() => { if (this.follow) this.refit?.(); this.redraw(); }).observe(canvas);
    if (interactive) this.controls(onPick);
  }
  setWorld(w) { this.world = w; this.fit(w.bounds); }
  fit(b, pad = 1.2, max = 4) {
    this.follow = true; this.refit = () => { const W = this.c.clientWidth || 300, H = this.c.clientHeight || 200; this.scale = Math.min(max, W / ((b[2] - b[0]) * pad), H / ((b[3] - b[1]) * pad)); this.cx = (b[0] + b[2]) / 2; this.cz = (b[1] + b[3]) / 2; }; this.refit(); this.redraw();
  }
  controls(onPick) {
    const c = this.c, pts = new Map(); let moved = 0, pinch = 0;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]); if (pts.size === 1) moved = 0; });
    c.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return; const dx = e.offsetX - p[0], dy = e.offsetY - p[1]; pts.set(e.pointerId, [e.offsetX, e.offsetY]); moved += Math.abs(dx) + Math.abs(dy);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch); pinch = d; moved = 99; return; }
      if (moved > 5) { this.follow = false; this.cx -= dx / this.scale; this.cz -= dy / this.scale; this.redraw(); }
    });
    c.addEventListener('pointerup', (e) => { if (pts.size === 1 && moved <= 5 && onPick && this.world) onPick(...this.toWorld(e.offsetX, e.offsetY)); pts.delete(e.pointerId); pinch = 0; });
    c.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); pinch = 0; });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(e.offsetX, e.offsetY, Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0024)); }, { passive: false });
  }
  zoomAt(x, y, k) { const [wx, wz] = this.toWorld(x, y); this.follow = false; this.scale = Math.max(0.01, Math.min(8, this.scale * k)); this.cx = wx - (x - this.c.clientWidth / 2) / this.scale; this.cz = wz - (y - this.c.clientHeight / 2) / this.scale; this.redraw(); }
  zoomBy(k) { this.zoomAt(this.c.clientWidth / 2, this.c.clientHeight / 2, k); }
  toWorld(x, y) { return [this.cx + (x - this.c.clientWidth / 2) / this.scale, this.cz + (y - this.c.clientHeight / 2) / this.scale]; }
  toScreen(x, z) { return [(x - this.cx) * this.scale + this.c.clientWidth / 2, (z - this.cz) * this.scale + this.c.clientHeight / 2]; }
  draw() {
    const c = this.c, g = this.x, k = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight; if (!W || !H) return;
    if (c.width !== Math.round(W * k) || c.height !== Math.round(H * k)) { c.width = Math.round(W * k); c.height = Math.round(H * k); }
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H); if (!this.world) return;
    const q = Math.max(0, Math.min(6, Math.floor(Math.log2(1 / (this.scale * k)) + 0.35))), s = 256 * 2 ** q, [x0, z0] = this.toWorld(0, 0), [x1, z1] = this.toWorld(W, H), b = this.world.bounds;
    g.imageSmoothingEnabled = this.scale * k * 2 ** q < 1;
    // тёмный контур отделяет исследованное от чистого пергамента
    g.shadowColor = '#5a4022'; g.shadowBlur = 5 * k;
    // пока нужный тайл грузится, показываем более крупный
    for (const lv of q + 2 <= 6 ? [q + 2, q] : [q]) { const S = 256 * 2 ** lv; for (let z = Math.floor(Math.max(z0, b[1]) / S); z * S < Math.min(z1, b[3]); z++) for (let x = Math.floor(Math.max(x0, b[0]) / S); x * S < Math.min(x1, b[2]); x++) { const im = tile(this.world.id, lv, x, z, this.redraw); if (!im) continue; const [px, py] = this.toScreen(x * S, z * S), [qx, qy] = this.toScreen((x + 1) * S, (z + 1) * S), a = Math.round(px * k) / k, d = Math.round(py * k) / k; g.drawImage(im, a, d, Math.round(qx * k) / k - a, Math.round(qy * k) / k - d); } }
    g.shadowColor = 'transparent'; g.shadowBlur = 0;
    // далёкие куски карты на общем плане почти не видны: обводим их рамкой
    if (this.interactive) for (const i of this.world.islands) { const [a, d] = this.toScreen(i[0], i[1]), [e, f] = this.toScreen(i[2], i[3]); if (Math.max(e - a, f - d) > 22) continue; g.lineWidth = 2; g.strokeStyle = '#a02018'; g.strokeRect(Math.round((a + e) / 2) - 13, Math.round((d + f) / 2) - 13, 26, 26); }
    g.lineCap = 'butt'; for (const L of this.lines) { const a = this.toScreen(...L[0]), d = this.toScreen(...L[1]); for (const [w, col, dash] of [[6, '#000000', []], [2, '#ffffff', [8, 6]]]) { g.lineWidth = w; g.strokeStyle = col; g.setLineDash(dash); g.beginPath(); g.moveTo(...a); g.lineTo(...d); g.stroke(); } g.setLineDash([]); }
    // флажок стоит остриём на точке; подпись как ник над головой
    const u = 5; g.imageSmoothingEnabled = false;
    for (const f of this.flags) {
      const [x, y] = this.toScreen(f.x, f.z), X = Math.round(x) - 4 * u, Y = Math.round(y) - (f.icon === 'answer' ? 4 : 7) * u; g.drawImage(icons[f.icon], X, Y, 8 * u, 8 * u); if (!f.text) continue;
      g.font = '16px Minecraft'; const w = g.measureText(f.text).width, l = Math.max(2, Math.min(W - w - 8, Math.round(x - w / 2 - 3))), t = Math.max(2, Y - 24); g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(l, t, w + 6, 20); g.fillStyle = '#fff'; g.fillText(f.text, l + 4, t + 16);
    }
  }
}
