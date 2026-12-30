// 3D-вид: загрузка сцены, WebGL2, камера, которая только вращается.
const R = 16, N = 33, HIDDEN = 65535, MISSING = 65534;
const disc = []; for (let z = -R; z <= R; z++) for (let x = -R; x <= R; x++) if (x * x + z * z <= (R + 0.5) ** 2) disc.push([x, z]);

const VS = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in ivec4 aPos; layout(location=1) in uvec4 aTex; layout(location=2) in vec4 aCol;
uniform mat4 uView; uniform vec3 uOff;
out vec3 vUv; out vec3 vCol; out vec2 vLight; out vec3 vPos;
void main(){ vec3 p=vec3(aPos.xyz)/64.0+uOff; vPos=p; vUv=vec3(vec2(aTex.xy)/240.0,float(aPos.w));
 vLight=vec2(aTex.zw)/255.0; vCol=aCol.rgb*aCol.a; gl_Position=uView*vec4(p,1.0); }`;
const SKY = `
uniform vec3 uSun; uniform float uNether; uniform float uEyeY; uniform sampler2D uClouds; uniform vec2 uDrift;
vec3 skyColor(vec3 d){
 if(uNether>0.5) return vec3(0.20,0.045,0.035);
 float h=max(d.y,0.0); vec3 c=mix(vec3(0.745,0.855,0.98),vec3(0.36,0.58,0.95),pow(smoothstep(0.0,0.62,h),0.62));
 float s=max(dot(d,uSun),0.0); return c+vec3(1.0,0.85,0.6)*(pow(s,6.0)*0.10+pow(s,60.0)*0.12); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec3 vUv; in vec3 vCol; in vec2 vLight; in vec3 vPos; out vec4 o;
uniform sampler2DArray uTiles; uniform sampler2D uFog; uniform float uPass; uniform vec2 uCell;
${SKY}
float curve(float l){ return l/(4.0-3.0*l); }
void main(){
 vec4 t=texture(uTiles,vUv);
 if(uPass<0.5){ float w=fwidth(t.a); t.a=clamp((t.a-0.5)/max(w,0.08)+0.5,0.0,1.0); if(t.a<0.05) discard; }
 vec3 sky=vec3(1.0,0.985,0.96)*curve(vLight.x), blk=vec3(1.0,0.80,0.55)*curve(vLight.y)*0.95;
 vec3 amb=uNether>0.5?vec3(0.56,0.45,0.42):vec3(0.055,0.06,0.075);
 vec3 l=min(max(sky,blk)+amb,vec3(1.06));
 vec3 c=t.rgb*vCol*pow(l,vec3(0.86));
 float d=length(vPos.xz)/16.0; vec3 dir=normalize(vPos);
 float f=uNether>0.5?1.0-exp(-pow(d/7.0,1.6)):smoothstep(10.5,15.7,d)*0.92+0.16*smoothstep(1.0,11.0,d)*(1.0-smoothstep(10.5,15.7,d));
 f=max(f,smoothstep(15.0,16.1,d));
 f=max(f,texture(uFog,(vPos.xz/16.0+float(${R})+uCell)/float(${N})).r);
 vec3 fogC=skyColor(normalize(vec3(dir.x,clamp(dir.y,0.0,0.12),dir.z)));
 o=vec4(mix(c,fogC,f),uPass<0.5?t.a:mix(t.a,1.0,f)); }`;
const BVS = `#version 300 es
layout(location=0) in vec2 p; out vec2 v; void main(){ v=p; gl_Position=vec4(p,1.0,1.0); }`;
const BFS = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform vec3 uX,uY,uZ;
${SKY}
void main(){ vec3 d=normalize(uZ+uX*v.x+uY*v.y); vec3 c=skyColor(d);
 if(uNether<0.5){
  // квадратное солнце, как в игре
  vec3 a=normalize(cross(uSun,vec3(0.0,1.0,0.0))),b=cross(a,uSun); float k=dot(d,uSun); vec2 q=vec2(dot(d,a),dot(d,b))/max(k,0.001);
  if(k>0.0&&max(abs(q.x),abs(q.y))<0.055) c=vec3(1.0,0.98,0.86); else if(k>0.0){ float e=max(abs(q.x),abs(q.y)); c+=vec3(1.0,0.9,0.6)*0.22*(1.0-smoothstep(0.055,0.16,e)); }
  float h=192.5-uEyeY; float t=h/d.y;
  if(t>0.0&&t<1900.0){ vec2 g=(d.xz*t)/12.0+uDrift; float m=texelFetch(uClouds,ivec2(mod(floor(g),256.0)),0).a; c=mix(c,vec3(1.0)*(h>0.0?0.97:1.0),m*0.78*(1.0-smoothstep(500.0,1900.0,t))); }
 }
 o=vec4(c,1.0); }`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a] = gl.getUniformLocation(p, a); }
  return { p, u };
}
const img = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error(src)); i.src = src; });
const inflate = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());

let shared = null;
/** Модели и текстуры: одни на все сцены, обновляются, если появились новые блоки. */
async function assets(count) {
  if (shared && shared.blocks.count >= count) return shared;
  const [blocks, tiles, clouds] = await Promise.all([fetch('/api/blocks').then((r) => r.json()), shared?.tilesImg ?? img('/tiles.png'), shared?.clouds ?? img('/clouds.png')]);
  const c = document.createElement('canvas'); c.width = tiles.width; c.height = tiles.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(tiles, 0, 0);
  return (shared = { blocks, tilesImg: tiles, clouds, px: x.getImageData(0, 0, c.width, c.height), workers: null });
}
const threads = () => (self.crossOriginIsolated ? Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1)) : 1);

export class View {
  constructor(canvas) {
    this.canvas = canvas; this.yaw = 0; this.pitch = 0; this.fov = 72; this.job = 0; this.chunks = []; this.spin = 0; this.enabled = true; this.onTurn = () => {};
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('Браузер не поддерживает WebGL 2');
    this.main = program(gl, VS, FS); this.back = program(gl, BVS, BFS);
    this.quad = gl.createVertexArray(); gl.bindVertexArray(this.quad); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.ibo = gl.createBuffer(); this.iboSize = 0; this.tiles = null; this.fog = gl.createTexture(); this.cloudTex = gl.createTexture();
    this.controls(); new ResizeObserver(() => { this.dirty = true; }).observe(canvas);
    let last = 0; const frame = (t) => { requestAnimationFrame(frame); const dt = Math.min(0.1, (t - last) / 1000); last = t; this.keys(dt); if (this.spin && !document.hidden) { this.yaw += this.spin * dt; this.dirty = true; } if (this.dirty) { this.dirty = false; this.draw(); } };
    requestAnimationFrame(frame);
  }
  controls() {
    const c = this.canvas, pts = new Map(); let pinch = 0; this.held = new Set();
    c.addEventListener('pointerdown', (e) => { if (!this.enabled) return; c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); c.classList.add('drag'); });
    c.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoom((pinch - d) * 0.12); pinch = d; return; }
      const k = ((this.fov * Math.PI) / 180 / c.clientHeight) * 1.15; this.turn(dx * k, -dy * k);
    });
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; if (!pts.size) c.classList.remove('drag'); }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { if (!this.enabled) return; e.preventDefault(); this.zoom(Math.sign(e.deltaY) * 5); }, { passive: false });
    addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow') && this.enabled && !e.target.closest?.('button,input,[role=dialog]')) { this.held.add(e.key); e.preventDefault(); } });
    addEventListener('keyup', (e) => this.held.delete(e.key)); addEventListener('blur', () => this.held.clear());
  }
  keys(dt) { if (!this.held.size || !this.enabled) return; const h = (k) => (this.held.has(k) ? 1 : 0), s = (this.fov / 72) * 1.7 * dt; this.turn((h('ArrowRight') - h('ArrowLeft')) * s, (h('ArrowUp') - h('ArrowDown')) * s); }
  /** a > 0 — взгляд вправо, b > 0 — вверх, как мышью в игре. */
  turn(a, b) { this.yaw -= a; this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + b)); this.dirty = true; this.onTurn(this.yaw); }
  zoom(d) { this.fov = Math.max(18, Math.min(84, this.fov + d)); this.dirty = true; }

  /** Загружает сцену. Обещание выполняется, когда построено ближайшее окружение. */
  async load(buffer, count, onProgress = () => {}) {
    const job = ++this.job, dv = new DataView(buffer), hl = dv.getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, hl)));
    const A = await assets(count); if (job !== this.job) return;
    let p = 4 + hl; const parts = [];
    for (const [x, z] of disc) { const l = dv.getUint32(p, true); p += 4; if (l) parts.push([x, z, new Uint8Array(buffer, p, l)]); p += l; }
    let got = 0; const raw = await Promise.all(parts.map(async ([x, z, b]) => { const r = await inflate(b); onProgress((++got / parts.length) * 0.4, x, z, 'fetched'); return [x, z, r]; })); if (job !== this.job) return;

    let total = 0; for (const [, , b] of raw) { let q = 34; for (let i = 0; i < b[1]; i++) { if (b[q + 1] === 1) { total++; q += 12290; } else q += 2; } }
    const SAB = self.crossOriginIsolated ? SharedArrayBuffer : ArrayBuffer;
    const ids = new Uint16Array(new SAB(total * 8192)), light = new Uint8Array(new SAB(total * 4096)), index = new Int32Array(new SAB(N * N * 48 * 4)).fill(-3), biomes = new Uint16Array(new SAB(N * N * 32)).fill(MISSING), seen = new Uint8Array(65536);
    let s = 0; const have = new Uint8Array(N * N);
    for (const [x, z, b] of raw) {
      const c = (z + R) * N + x + R, v = new DataView(b.buffer); have[c] = 1; index.fill(-1, c * 48, c * 48 + 48);
      for (let i = 0; i < 16; i++) biomes[c * 16 + i] = v.getUint16(2 + i * 2, true);
      let q = 34; for (let i = 0; i < b[1]; i++) { const y = v.getInt8(q), t = b[q + 1]; q += 2; if (t === 2) { index[c * 48 + y + 8] = -2; continue; } index[c * 48 + y + 8] = s; const o = s * 4096; for (let k = 0; k < 4096; k++) { const d = b[q + k] | (b[q + 4096 + k] << 8); ids[o + k] = d; seen[d] = 1; } light.set(b.subarray(q + 8192, q + 12288), o); s++; q += 12288; }
    }
    const used = this.useTiles(A, seen);
    this.clear(); this.eye = head.eye; this.sky = head.sky; this.yaw = head.yaw; this.pitch = 0; this.fov = 72; this.fogMap(have); this.sun = Math.random() * 6.28; this.drift = [Math.random() * 256, Math.random() * 256]; this.onTurn(this.yaw);

    const list = raw.map(([x, z]) => [x, z]).sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2), n = threads();
    if (A.workers?.length !== n || A.sent !== A.blocks.count) { A.workers?.forEach((w) => w.terminate()); A.workers = Array.from({ length: n }, () => { const w = new Worker('/js/mesher.js'); w.postMessage({ blocks: A.blocks }); return w; }); A.sent = A.blocks.count; }
    const scene = { ids, light, index, biomes, eye: head.eye, sky: head.sky, remap: used };
    await new Promise((ok, fail) => {
      let done = 0, ended = 0;
      A.workers.forEach((w, i) => {
        w.onerror = (e) => fail(new Error(e.message));
        w.onmessage = ({ data: m }) => {
          if (m.job !== this.job) return ok(); if (m.end) { if (++ended === n) { ok(); this.ready = true; } return; }
          this.add(m); onProgress(0.4 + (++done / list.length) * 0.6, m.cx, m.cz, 'built'); this.dirty = true;
        };
        w.postMessage({ scene, job, list: list.filter((_, k) => k % n === i) });
      });
    });
  }
  clear() { const gl = this.gl; for (const c of this.chunks) { gl.deleteBuffer(c.vbo); gl.deleteVertexArray(c.vao); } this.chunks = []; this.ready = false; }
  useTiles(A, seen) {
    const gl = this.gl, B = A.blocks, map = new Uint16Array(65536), list = [-1], add = (t) => { if (!map[t]) { map[t] = list.length; list.push(t); } }; add(B.waterStill); add(B.waterFlow); add(B.lavaStill);
    for (let i = 0; i < B.states.length; i++) if (seen[i]) for (const v of B.states[i][0]) for (const m of v) for (const q of B.models[m]) add(q[20]);
    const max = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), n = Math.min(max, list.length); for (let i = 0; i < map.length; i++) if (map[i] >= n) map[i] = 0;
    if (this.tiles) gl.deleteTexture(this.tiles); this.tiles = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tiles); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 5, gl.RGBA8, 16, 16, n);
    let lv = new Uint8Array(n * 1024).fill(255);
    for (let i = 1; i < n; i++) { const t = list[i], tx = (t % B.cols) * 16, ty = Math.floor(t / B.cols) * 16; for (let y = 0; y < 16; y++) lv.set(A.px.data.subarray(((ty + y) * A.px.width + tx) * 4, ((ty + y) * A.px.width + tx + 16) * 4), i * 1024 + y * 64); }
    // свои мипы: цвет взвешен по альфе, а покрытие листвы вдали не тает
    for (let l = 0, s = 16; l < 5; l++, s >>= 1) {
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, 0, s, s, n, gl.RGBA, gl.UNSIGNED_BYTE, lv); if (s === 1) break;
      const h = s >> 1, o = new Uint8Array(n * h * h * 4);
      for (let i = 0; i < n; i++) for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
        let r = 0, g = 0, b = 0, a = 0, solid = 0; for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const q = (i * s * s + (y * 2 + v) * s + x * 2 + u) * 4, w = lv[q + 3]; r += lv[q] * w; g += lv[q + 1] * w; b += lv[q + 2] * w; a += w; if (w > 250) solid++; }
        const q = (i * h * h + y * h + x) * 4; if (a) { o[q] = r / a; o[q + 1] = g / a; o[q + 2] = b / a; } o[q + 3] = solid && solid < 4 ? Math.min(255, (a / 4) * 1.18) : a / 4;
      }
      lv = o;
    }
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, w, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, this.cloudTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, A.clouds); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return map;
  }
  /** Туман там, где чанков нет, и за такими местами: край исследованного тает в небе. */
  fogMap(have) {
    const gl = this.gl, d = new Uint8Array(N * N), ok = (x, z) => x >= -R && z >= -R && x <= R && z <= R && have[(z + R) * N + x + R];
    for (let z = -R; z <= R; z++) for (let x = -R; x <= R; x++) {
      let gap = 0; const l = Math.hypot(x, z), st = Math.ceil(l * 2);
      for (let i = 1; i < st; i++) if (!ok(Math.round((x * i) / st), Math.round((z * i) / st))) gap += l / st;
      let edge = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (Math.hypot(x + a, z + b) <= R && !ok(x + a, z + b)) edge = Math.max(edge, a && b ? 0.6 : a || b ? 0.85 : 1);
      d[(z + R) * N + x + R] = 255 * Math.min(1, Math.max(edge, gap / 2.2));
    }
    gl.bindTexture(gl.TEXTURE_2D, this.fog); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, d); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  add(m) {
    const n = m.solid + m.clear; if (!n) return; const gl = this.gl;
    if (n > this.iboSize) { const size = Math.max(n, 32768, this.iboSize * 2), a = new Uint32Array(size * 6); for (let i = 0; i < size; i++) a.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6); gl.bindVertexArray(null); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, a, gl.STATIC_DRAW); this.iboSize = size; }
    const vao = gl.createVertexArray(), vbo = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 4, gl.SHORT, 16, 0); gl.enableVertexAttribArray(1); gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, 16, 8); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 16, 12); gl.bindVertexArray(null);
    this.chunks.push({ vao, vbo, solid: m.solid, clear: m.clear, x: m.cx * 16, z: m.cz * 16, lo: m.lo, hi: m.hi, d: m.cx ** 2 + m.cz ** 2 }); this.sorted = false;
  }
  draw() {
    const gl = this.gl, c = this.canvas, k = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k); if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h); if (!this.eye) { gl.clearColor(0.6, 0.76, 0.97, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    const as = w / h; // на узком экране угол считаем по ширине, иначе видно слишком мало
    const f = 1 / Math.tan((this.fov * (as < 0.8 ? 1.12 : 1) * Math.PI) / 360), sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), sp = Math.sin(this.pitch), cp = Math.cos(this.pitch);
    const Z = [sy * cp, sp, cy * cp], X = [-cy, 0, sy], Y = [-sy * sp, cp, -cy * sp], n = 0.08, fr = 620, a = (fr + n) / (n - fr), b = (2 * fr * n) / (n - fr);
    const V = new Float32Array([(X[0] * f) / as, Y[0] * f, -Z[0] * a, Z[0], 0, Y[1] * f, -Z[1] * a, Z[1], (X[2] * f) / as, Y[2] * f, -Z[2] * a, Z[2], 0, 0, b, 0]);
    const E = this.eye, sun = [Math.cos(this.sun) * 0.62, 0.72, Math.sin(this.sun) * 0.62], sl = Math.hypot(...sun);
    const common = (u) => { gl.uniform3f(u.uSun, sun[0] / sl, sun[1] / sl, sun[2] / sl); gl.uniform1f(u.uNether, this.sky ? 0 : 1); gl.uniform1f(u.uEyeY, E[1]); };
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    if (!this.sorted) { this.chunks.sort((p, q) => p.d - q.d); this.sorted = true; }
    const vis = this.chunks.filter((q) => {
      const p = [[q.x - 2 - E[0], q.x + 18 - E[0]], [q.lo - E[1], q.hi - E[1]], [q.z - 2 - E[2], q.z + 18 - E[2]]], t = 1 / f;
      for (const [A, m] of [[X, as * t], [X, -as * t], [Y, t], [Y, -t]]) { const s = Math.sign(m), P = [0, 1, 2].map((i) => Z[i] * Math.abs(m) - s * A[i]); if (P.reduce((v, x, i) => v + Math.max(x * p[i][0], x * p[i][1]), 0) < 0) return false; } return true;
    });
    const { p, u } = this.main; gl.useProgram(p); common(u); gl.uniformMatrix4fv(u.uView, false, V); gl.uniform2f(u.uCell, E[0] / 16, E[2] / 16);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tiles); gl.uniform1i(u.uTiles, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.fog); gl.uniform1i(u.uFog, 1); gl.activeTexture(gl.TEXTURE0);
    const each = (q, from, count) => { gl.uniform3f(u.uOff, q.x - E[0], -E[1], q.z - E[2]); gl.bindVertexArray(q.vao); gl.drawElements(gl.TRIANGLES, count * 6, gl.UNSIGNED_INT, from * 24); };
    gl.uniform1f(u.uPass, 0); for (const q of vis) if (q.solid) each(q, 0, q.solid);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    const s = this.back; gl.useProgram(s.p); common(s.u); gl.uniform3f(s.u.uX, (X[0] * as) / f, 0, (X[2] * as) / f); gl.uniform3f(s.u.uY, Y[0] / f, Y[1] / f, Y[2] / f); gl.uniform3f(s.u.uZ, ...Z); gl.uniform2f(s.u.uDrift, ...this.drift);
    gl.bindTexture(gl.TEXTURE_2D, this.cloudTex); gl.uniform1i(s.u.uClouds, 0); gl.bindVertexArray(this.quad); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(p); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tiles); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.uniform1f(u.uPass, 1);
    for (let i = vis.length - 1; i >= 0; i--) if (vis[i].clear) each(vis[i], vis[i].solid, vis[i].clear);
    gl.depthMask(true); gl.bindVertexArray(null);
  }
}
