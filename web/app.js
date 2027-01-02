{
const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DX = 0.25, BASE = 0.5, FIELDS = 10, SIZE = 1000, MPP = 2; // every hill is a square of 1000 heights 2 m apart
const HOME = HILLS[0].place;
let HILL = null; // the open hill, from hills/ or from the visitor's own file
// rise: knuckle height compared with the lip. fall: the hardest typical landing when looking for the least snow.
const PRESETS = {
  Small: { height: 1.1, angle: 8, straight: 0.5, back: 0.5, step: 0.3, table: 4, rise: -0.3, round: 2, length: 10, aim: 40, fall: 0.6, runout: 6, kick: 5, width: 8, steep: 38 },
  // Medium, Large and XL follow the M, L and XL jumps measured in Swiss snow parks (Wolfsperger and others 2023): angles and distances are medians.
  // radius: of the takeoff curve, from the profiles of M2 and L4. The lip height follows from it and the hill's slope, so that the load stays the same on steeper hills.
  Medium: { height: 1.7, radius: 12.5, angle: 31, straight: 0.5, back: 1, step: 0.3, table: 7, rise: -0.5, round: 3, length: 12, aim: 20, fall: 0.6, runout: 10, kick: 5, width: 10, flat: true, steep: 34 },
  Large: { height: 2.4, radius: 19, angle: 30, straight: 0.5, back: 1, step: 0.5, table: 12, rise: -0.1, round: 3, length: 18, aim: 20, fall: 0.9, runout: 12, kick: 5, width: 12, flat: true, steep: 34.5 },
  // XL: medians of the XL jumps. The radius is assumed, as no profile of them is published with its dimensions.
  XL: { height: 3, radius: 22, angle: 33.3, straight: 0.5, back: 1, step: 0.5, table: 15.4, rise: -0.1, round: 3, length: 22, aim: 20, fall: 0.9, runout: 14, kick: 5, width: 12, flat: true, steep: 34.5 },
};
const BLANK = { curve: 'arc', peak: 75, left: 0, lip: 90, drop: 0, height: 2.2, angle: 14, straight: 1, back: 1, step: 0.5, table: 9, knuckle: 3.9, round: 3, length: 18, runout: 10, kick: 5, width: 8, smooth: 1,
  snow: 0.5, limit: 1.5, load: 2.5, steep: 38, aim: 40, place: '', preset: 'Medium', landing: 'even', hand: false, efh: 0.5, mean: [0.05, 2, 0.004, 0.2, 0], sd: [0.015, 1, 0.0008, 0.08, 2], drift: [0, 0], spread: [0.5, 2], version: 4 };
const STEPS = {
  map: ['Pick the spot', 'Pick a line down the hill', 'Start is the highest place riders could drop in. Finish is where they have slowed down again after landing.'],
  slope: ['Read the slope', 'See how steep it is', 'The hill along your line at true scale. The colour of the ground shows the steepness. Drag Drop-in, Jump or Landing along it.'],
  jump: ['Shape the jump', 'Shape the takeoff and landing', 'Drag any point, or type exact values below. The angles in the ground are the hill’s own slope.'],
  ride: ['Send riders', 'Send thousands of riders over it', 'Every line is one rider with their own speed, pop, wind and snow. The landing is coloured by impact.'],
};
const FACTORS = [['Snow friction', '', 3], ['Speed at the start', 'm/s', 1], ['Air drag', 'per metre', 4], ['Pop height', 'cm', 100], ['Wind along the line', 'm/s, + is tailwind', 1]];
const LATERAL = [['Sideways at the lip', 'm, + is right'], ['Direction at the lip', '°, + is right']]; // drift: typical, spread: sd
const GROUPS = [['good', 'Good landing', 'var(--ok)'], ['hard', 'On the landing, but too hard', 'var(--hot)'], ['short', 'Short, on the table', 'var(--hot)'], ['long', 'Too far, past the landing', 'var(--hot)'], ['side', 'Off the side of the landing', 'var(--hot)'], ['stuck', 'Too slow to reach the lip', 'var(--soft)']];

let START = BLANK, st = null, step = 'map', undo = [], hill, blurred, relief, slopes, sim, prof, shape, cloud, lateral, sweep, win, survey, fine = null, detail, frozen = null, drawing = 0, seed = 1, pick = -1;
const kmh = v => Math.round(v * 3.6), deg = m => Math.atan(m) * 180 / Math.PI, tan = d => Math.tan(d * Math.PI / 180);
const num = (v, d = 1) => v.toFixed(d), whole = v => Math.round(v).toLocaleString('en');

// ---- Flight simulator (Blood, WebAssembly) ----
async function loadSim() {
  const bytes = Uint8Array.from(atob(FLIGHT_WASM), c => c.charCodeAt(0));
  const e = (await WebAssembly.instantiate(bytes, {})).instance.exports;
  e.__wasm_call_ctors?.();
  // Copies arrays in, runs f with [pointer, length] pairs, and returns the last array's new contents.
  const call = (f, ...arrays) => {
    const refs = arrays.map(a => { const p = e.blood_alloc(Math.max(8, a.length * 8), 16) >>> 0; if (!p) throw Error('Out of memory'); return [p, a.length]; });
    arrays.forEach((a, i) => new Float64Array(e.memory.buffer, ...refs[i]).set(a));
    const result = f(...refs);
    const out = new Float64Array(e.memory.buffer, ...refs.at(-1)).slice();
    refs.forEach(([p, n]) => e.blood_free(p, Math.max(8, n * 8)));
    return { result, out };
  };
  return {
    cloud: (run, ground, p, n, s) => call((r, g, q, o) => e.jump_cloud(...r, ...g, DX, ...q, s, ...o), run, ground, p, new Float64Array(n * FIELDS)).out,
    land: (ground, l) => { const c = call((g, q, o) => e.flight_land(...g, DX, ...q, ...o), ground, l, new Float64Array(3)); return c.result ? c.out : null; },
    trace: (l, every, n) => call((q, o) => e.flight_trace(...q, every, ...o), l, new Float64Array(n * 2)).out,
  };
}

// ---- Terrain ----
async function unzip(text) {
  const z = Uint8Array.from(atob(text), c => c.charCodeAt(0));
  return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
async function loadHill(from) {
  const raw = await unzip(from.data);
  const n = SIZE * SIZE, h = new Float32Array(n);
  let first = 0;
  for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0, v = 0; x < SIZE; x++, i++) {
    const d = (raw[i] | raw[i + n] << 8) << 16 >> 16;
    if (x) v += d; else v = first += d;
    h[i] = (from.low ?? 0) + v * from.step;
  }
  return h;
}
function boxBlur(src, r) {
  let a = src;
  for (const [s, t] of [[1, SIZE], [SIZE, 1]]) {
    const o = new Float32Array(a.length);
    for (let l = 0; l < SIZE; l++) {
      const at = k => a[l * t + clamp(k, 0, SIZE - 1) * s];
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += at(k);
      for (let k = 0; k < SIZE; k++) { o[l * t + k * s] = sum / (2 * r + 1); sum += at(k + r + 1) - at(k - r); }
    }
    a = o;
  }
  return a;
}
function sample(f, x, y) { // map position; a value belongs to the middle of its pixel
  x = clamp(x - 0.5, 0, SIZE - 1.001); y = clamp(y - 0.5, 0, SIZE - 1.001);
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, k = j * SIZE + i;
  return (f[k] * (1 - u) + f[k + 1] * u) * (1 - v) + (f[k + SIZE] * (1 - u) + f[k + SIZE + 1] * u) * v;
}
// How much an imported file changes the survey ground here (field d), or how far it applies, 0 to 255 (field blend).
function patch(x, y, field = 'd') {
  if (!fine) return 0;
  const u = (x - fine.x0) / fine.s, v = (y - fine.y0) / fine.s; if (!(u >= 0 && v >= 0 && u < fine.w - 1 && v < fine.h - 1)) return 0;
  const i = Math.floor(u), j = Math.floor(v), p = u - i, q = v - j, k = j * fine.w + i, f = fine[field];
  return (f[k] * (1 - p) + f[k + 1] * p) * (1 - q) + (f[k + fine.w] * (1 - p) + f[k + fine.w + 1] * p) * q;
}
const ground = (x, y) => sample(survey, x, y) + patch(x, y);
const mapLook = () => HILL.tiles ? look.base : 'relief';
const smoothing = () => fine ? st.smooth : SMOOTH;
// Everything that follows from the ground: heights for the maps, and pictures of them.
function layGround() {
  hill = fine ? survey.map((v, k) => v + patch(k % SIZE + 0.5, Math.floor(k / SIZE) + 0.5)) : survey;
  const blur = Math.round(6 / MPP); blurred = boxBlur(boxBlur(hill, blur), blur); [relief, slopes] = drawRelief(); detail = null;
  if (!fine) return;
  const { x0, y0, s, w, h } = fine, c = document.createElement('canvas'); c.width = w; c.height = h; // the imported part at its own detail
  const g = c.getContext('2d'), im = g.createImageData(w, h), p = im.data, z = new Float32Array(w * h), m = 2 * s * MPP;
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) z[k] = sample(survey, x0 + i * s, y0 + j * s) + fine.d[k];
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (!fine.blend[k]) continue; const l = light((z[k + 1] - z[k - 1]) / m, (z[k + w] - z[k - w]) / m); p.set([92 + 163 * l, 70 + 182 * l, 128 + 127 * l, 255], k * 4); }
  g.putImageData(im, 0, 0); detail = c;
}
const light = (gx, gy) => clamp((0.62 + (gx * 1.5 + gy * 1.5) * 0.75) / Math.hypot(1, 1.5 * gx, 1.5 * gy), 0, 1);
function drawRelief() {
  const make = () => { const c = document.createElement('canvas'); c.width = c.height = SIZE; return c; }, c = make(), steepness = make();
  const g = c.getContext('2d'), im = g.createImageData(SIZE, SIZE), p = im.data, im2 = g.createImageData(SIZE, SIZE), q = im2.data;
  for (let y = 0, k = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, k++) {
    const gx = (hill[y * SIZE + Math.min(x + 1, SIZE - 1)] - hill[y * SIZE + Math.max(x - 1, 0)]) / (2 * MPP);
    const gy = (hill[Math.min(y + 1, SIZE - 1) * SIZE + x] - hill[Math.max(y - 1, 0) * SIZE + x]) / (2 * MPP);
    const l = light(gx, gy);
    let c3 = [92 + 163 * l, 70 + 182 * l, 128 + 127 * l];
    const e = k * 4, bx = (blurred[y * SIZE + Math.min(x + 3, SIZE - 1)] - blurred[y * SIZE + Math.max(x - 3, 0)]) / (6 * MPP), by = (blurred[Math.min(y + 3, SIZE - 1) * SIZE + x] - blurred[Math.max(y - 3, 0) * SIZE + x]) / (6 * MPP);
    const s = deg(Math.hypot(bx, by));
    q[e] = s > 25 ? 201 : s > 18 ? 238 : 250; q[e + 1] = s > 25 ? 51 : s > 18 ? 128 : 205; q[e + 2] = s > 25 ? 15 : s > 18 ? 60 : 90; q[e + 3] = s > 10 ? 255 : 0;
    if (Math.floor(blurred[k] / 10) !== Math.floor(blurred[Math.min(k + SIZE, SIZE * SIZE - 1)] / 10) || Math.floor(blurred[k] / 10) !== Math.floor(blurred[Math.min(k + 1, SIZE * SIZE - 1)] / 10)) c3 = c3.map(v => v * 0.86);
    if (HILL.own && !patch(x + 0.5, y + 0.5, 'blend')) { c3 = [214, 204, 226]; q[e + 3] = 0; } // nothing is known here
    p[e] = c3[0]; p[e + 1] = c3[1]; p[e + 2] = c3[2]; p[e + 3] = 255;
  }
  g.putImageData(im, 0, 0); steepness.getContext('2d').putImageData(im2, 0, 0);
  return [c, steepness];
}

// ---- Geometry: heights every DX metres along the line, relative to the start ----
const SMOOTH = 3, PAD = 12 / DX; // the survey ground is smoothed along the line (Gaussian, sd in metres); an imported one by st.smooth
function readLine() {
  if (sample(blurred, ...st.a) < sample(blurred, ...st.b)) [st.a, st.b] = [st.b, st.a];
  const len = Math.hypot(st.b[0] - st.a[0], st.b[1] - st.a[1]) * MPP, n = Math.max(4, Math.floor(len / DX));
  const at = (f, i) => { const t = i * DX / len; return f(st.a[0] + (st.b[0] - st.a[0]) * t, st.a[1] + (st.b[1] - st.a[1]) * t); };
  const raw = Array.from({ length: n + 2 * PAD + 1 }, (_, i) => at(ground, i - PAD)); // 12 m extra at both ends
  const w = Array.from({ length: 2 * PAD + 1 }, (_, i) => Math.exp(-(((i - PAD) * DX / smoothing()) ** 2) / 2));
  const total = w.reduce((a, b) => a + b), y = Array.from({ length: n + 1 }, (_, i) => w.reduce((s, k, j) => s + k * raw[i + j], 0) / total);
  let inside = 0; for (let i = 0; i <= n; i++) if (at((x, y) => patch(x, y, 'blend'), i) > 127) inside++;
  prof = { len: n * DX, n, y: y.map(v => v - y[0]), fine: inside / (n + 1) };
  readSides();
}
// Heights beside the line, every CROSS metres out to HALF metres on both sides, smoothed along the line like the centre.
const CROSS = 0.5, HALF = 30, COLS = 2 * HALF / CROSS + 1;
let sides = { key: '' };
function readSides() {
  const key = [...st.a, ...st.b, smoothing(), fine?.id].join(); if (sides.key === key) return;
  const len = Math.hypot(st.b[0] - st.a[0], st.b[1] - st.a[1]), ux = (st.b[0] - st.a[0]) / len / MPP, uy = (st.b[1] - st.a[1]) / len / MPP, pad = PAD * DX / CROSS, rows = Math.ceil(prof.n * DX / CROSS) + 2;
  const w = Array.from({ length: 2 * pad + 1 }, (_, i) => Math.exp(-(((i - pad) * CROSS / smoothing()) ** 2) / 2)), total = w.reduce((a, b) => a + b), h = new Float32Array(rows * COLS), raw = new Float32Array(rows + 2 * pad);
  for (let c = 0; c < COLS; c++) {
    const z = c * CROSS - HALF; // to the rider's right
    for (let j = 0; j < raw.length; j++) { const m = (j - pad) * CROSS; raw[j] = ground(st.a[0] + ux * m - uy * z, st.a[1] + uy * m + ux * z); }
    for (let j = 0; j < rows; j++) { let v = 0; for (let q = 0; q < w.length; q++) v += w[q] * raw[j + q]; h[j * COLS + c] = v / total; }
  }
  for (let j = 0; j < rows; j++) { const fix = prof.y[Math.min(prof.n, Math.round(j * CROSS / DX))] - h[j * COLS + (COLS - 1) / 2]; for (let c = 0; c < COLS; c++) h[j * COLS + c] += fix; } // the middle equals the line itself
  sides = { key, h };
}
const beside = (i, c) => { const t = i * DX / CROSS, j = Math.floor(t), u = t - j, a = sides.h[j * COLS + c]; return u ? a + (sides.h[(j + 1) * COLS + c] - a) * u : a; };
// Cross-section i of the finished jump: calls each(column, snow surface before, finished surface, inside the ridden width).
// The top is level across. Sides fall at 45 degrees until they meet the snow on the real ground. The packed in-run follows the ground.
function section(p, s, i, each) {
  const before = i <= s.L, x = (i - s.L) * DX, Y = before ? s.run[i] : s.ground[i - s.L] + s.lipY, up = Y - prof.y[i] - Math.max(BASE, p.snow), level = clamp(up / 0.5, 0, 1), hw = (before ? p.kick : p.width) / 2;
  for (let c = 0; c < COLS; c++) {
    const z = Math.abs(c * CROSS - HALF), g = beside(i, c), nat = g + p.snow, rest = (1 - level) * (g - prof.y[i]);
    let t = Y + rest - Math.max(0, z - hw);
    if (before) t = Math.max(t, s.deckY + x - Math.max(0, z - p.width / 2)); // the wider tabletop starts with a bank beside the takeoff
    else if (x < s.back && z > p.kick / 2) t = Math.max(Math.min(t, s.deckY - Math.max(0, z - hw)), Y - (z - p.kick / 2));
    const inside = z <= hw; each(c, nat, i < s.D ? nat : inside ? t : Math.max(t, nat), inside);
  }
}
const room = p => p.table + p.length + p.runout / 2 + 6;
// The hill with its packed base, at any distance from the start.
function base(p, m) { const t = clamp(m / DX, 0, prof.n - 0.001), i = Math.floor(t); return prof.y[i] + (prof.y[i + 1] - prof.y[i]) * (t - i) + Math.max(BASE, p.snow); }
const lipAt = p => clamp(Math.round(p.lip / DX), 10 / DX, Math.max(10 / DX, prof.n - Math.round((p.table + p.length + 4) / DX)));
// Landing length that gives this landing angle from the knuckle down to the hill.
function lengthFor(p, angle) {
  const k = lipAt(p) * DX + p.table, top = base(p, k) + p.knuckle;
  for (let x = 1; x < 60; x += DX) if (top - tan(angle) * x <= base(p, k + x)) return x;
  return 60;
}
// Directions of flight in still air for the typical pop and drag: at(x, y) from the lip gives the slope and the speed of the one
// path through that point, whatever its lip speed. Paths come from the simulator, 0.25 m/s apart; between them values are interpolated.
let paths = null;
function flights(p) {
  const key = [p.angle, p.mean[3], p.mean[2]].join(); if (paths?.key === key) return paths.at;
  const all = [], columns = new Map(), N = 500;
  for (let v = 1.5; v <= 45; v += 0.25) { const l = launch({ lipSlope: tan(p.angle) }, v, p.mean[3], 0, p.mean[2]); if (l[0] > 0.3) all.push(sim.trace(l, 1, N)); }
  const column = x => {
    const c = [];
    for (const t of all) {
      if (t[2 * N - 4] <= x) continue;
      let a = 1, b = N - 2; while (b - a > 1) { const m = a + b >> 1; if (t[2 * m] <= x) a = m; else b = m; }
      const u = (x - t[2 * a]) / (t[2 * b] - t[2 * a]), mix = f => f(a) + (f(b) - f(a)) * u, vx = mix(i => (t[2 * i + 2] - t[2 * i - 2]) / 0.02), vy = mix(i => (t[2 * i + 3] - t[2 * i - 1]) / 0.02), y = mix(i => t[2 * i + 1]);
      if (!c.length || y > c.at(-1)[0]) c.push([y, vy / vx, Math.hypot(vx, vy)]);
    }
    return c;
  };
  const at = (x, y) => {
    const key = x.toFixed(3); let c = columns.get(key); if (!c) columns.set(key, c = column(x));
    let a = 0, b = c.length - 1; while (b - a > 1) { const m = a + b >> 1; if (c[m][0] <= y) a = m; else b = m; }
    const u = clamp((y - c[a][0]) / (c[b][0] - c[a][0]), 0, 1); return [c[a][1] + (c[b][1] - c[a][1]) * u, c[a][2] + (c[b][2] - c[a][2]) * u];
  };
  paths = { key, at }; return at;
}
// Landing with the same equivalent fall height h wherever riders come down: everywhere shallower than the path by asin(sqrt(2gh) / speed).
// Integrated downhill from the knuckle (RK4) until it meets the hill. Never uphill, never steeper than p.steep: from there it is straight.
function evenLanding(p, h = p.efh) {
  const at = flights(p), m = lipAt(p) * DX, lipY = base(p, m) + p.height, k = m + p.table, vn = Math.sqrt(2 * 9.81 * h), max = tan(p.steep);
  const f = (x, y) => { const [g, v] = at(p.table + x, y); return clamp(Math.tan(Math.atan(g) + Math.asin(Math.min(1, vn / v))), -max, 0); };
  const ys = [base(p, k) + p.knuckle - lipY], gs = [f(0, ys[0])]; let length = 60, met = false, cap = null;
  for (let i = 0; i < 60 / DX; i++) {
    const x = i * DX, y = ys[i], a = gs[i], b = f(x + DX / 2, y + DX / 2 * a), c = f(x + DX / 2, y + DX / 2 * b), d = f(x + DX, y + DX * c), n = y + DX / 6 * (a + 2 * b + 2 * c + d);
    ys.push(n); gs.push(f(x + DX, n)); if (cap === null && gs[i + 1] <= -max + 1e-9) cap = x + DX;
    const g0 = y + lipY - base(p, k + x), g1 = n + lipY - base(p, k + x + DX);
    if (g1 <= 0) { length = Math.max(4, x + DX * g0 / (g0 - g1)); met = true; break; }
  }
  const last = ys.length - 1;
  const y = x => { // height above the lip, x from the knuckle
    if (x <= 0) return ys[0] + gs[0] * x;
    if (x >= last * DX) return ys[last] + gs[last] * (x - last * DX);
    const i = Math.floor(x / DX), u = x / DX - i, w = 1 - u; return ys[i] * w * w * (1 + 2 * u) + ys[i + 1] * u * u * (3 - 2 * u) + DX * u * w * (gs[i] * w - gs[i + 1] * u);
  };
  return { y, length, met, cap: cap !== null && cap < length ? cap : null, from: -gs[0], to: -gs[last] };
}
const even = p => p.landing === 'even';
// Knuckle height that makes a constant-impact landing this long: the free constant of the curve.
function knuckleFor(p, length) {
  let [, a, b] = CTL.knuckle; for (let i = 0; i < 16; i++) { const m = (a + b) / 2; if (evenLanding({ ...p, knuckle: m }).length < length) a = m; else b = m; }
  return +((a + b) / 2).toFixed(2);
}
const levelKnuckle = (p, tilt = 0) => { const m = lipAt(p) * DX; return Math.max(0.2, base(p, m) + p.height - p.step + tan(tilt) * (p.table - p.back) - base(p, m + p.table)); };
// Joins two crossing slopes with a curve r metres long: under both (knuckle) or over both (run-out).
const under = (a, b, w) => { const d = a - b; return Math.abs(d) >= w ? Math.min(a, b) : a - (d + w) ** 2 / (4 * w); };
const over = (a, b, w) => { const d = a - b; return Math.abs(d) >= w ? Math.max(a, b) : b + (d + w) ** 2 / (4 * w); };
// Takeoff: an arc of constant radius R, T long, then a straight part S long, rising p.height above the hill.
// up(u) is the height of the takeoff above the hill, u metres after it starts.
function takeoff(p, slope, space) {
  if (p.curve !== 'arc') return shaped(p, slope, space);
  const from = Math.atan(slope), to = Math.max(from + 0.03, p.angle * Math.PI / 180), d = Math.tan(to) - slope;
  const S = Math.min(p.straight, p.height / d * 0.8), wide = Math.sin(to) - Math.sin(from);
  const R = Math.min((p.height - S * d) / (Math.cos(from) - Math.cos(to) - slope * wide), Math.max(1, space - S) / wide);
  const T = R * wide, bow = u => R * (Math.cos(from) - Math.sqrt(Math.max(0, 1 - (Math.sin(from) + u / R) ** 2))) - slope * u;
  return { S, R, T, up: u => u <= T ? bow(u) : bow(T) + d * (u - T) };
}
// Takeoffs where the force changes gradually: where it is highest, as parts of the curve's length [from, to], and what is left of the curve's share at the end.
const CURVES = { arc: 'Constant radius', soft: 'Gradual', peak: 'Chosen peak' };
const knots = p => p.curve === 'soft' ? [1 / 3, 2 / 3, 0] : [p.peak / 100, p.peak / 100, p.left / 100];
// The force N on the legs, in g, changes linearly along the line: from its value on the hill where the takeoff starts to the highest value P,
// and then to the rider's weight at the end of the curve, plus the chosen part of what the curve adds at P. The surface follows from
// d(sin angle)/dx = curvature = 9.81 (N - cos angle) / v², where v is the speed of a rider on the way to the typical landing point.
// P and the length T are solved so that the surface reaches the lip height at p.angle.
function shaped(p, slope, space) {
  const m = lipAt(p) * DX, hill = x => base(p, x), to = Math.max(Math.atan(slope) + 0.03, p.angle * Math.PI / 180), rise = Math.tan(to), sinTo = Math.sin(to), cosTo = Math.cos(to);
  const S = Math.min(p.straight, p.height / (rise - slope) * 0.8), lipY = hill(m) + p.height, goal = lipY - S * rise, [w1, w2, left] = knots(p), N = 40, max = Math.max(1.5, space - S);
  const part = p.aim / 100, far = p.table + p.length * part, drop = lipY - hill(m + far) - p.knuckle * (1 - part), vv = clamp(9.81 * far * far / (2 * cosTo * cosTo * Math.max(1, far * rise + drop)), 16, 1200); // speed squared at the lip, without drag
  const loss = 2 * (2 * 9.81 * p.mean[0] + p.mean[2] * vv); // friction at about 2 g, and drag
  const curve = T => {
    const a = m - S - T, h = hill(a), g0 = (hill(a + 1) - hill(a - 1)) / 2, c = 1 / Math.hypot(1, g0), du = T / N, speed = (y, u) => Math.max(4, vv + 19.62 * (lipY - y) + loss * (T + S - u));
    const first = c + speed(h, 0) * (hill(a + 1) + hill(a - 1) - 2 * h) * c ** 3 / 9.81;
    const go = P => {
      const last = cosTo + left * (P - cosTo), force = w => w <= w1 ? first + (P - first) * w / w1 : w <= w2 ? P : P + (last - P) * (w - w2) / (1 - w2);
      const bend = (q, y, u) => 9.81 * (force(u / T) - Math.sqrt(1 - q * q)) / speed(y, u), tan = q => q / Math.sqrt(1 - q * q), cut = q => clamp(q, -0.97, 0.97);
      const ys = [h], ts = [g0]; let q = g0 * c, y = h;
      for (let i = 0; i < N; i++) { const u = i * du, half = cut(q + bend(q, y, u) * du / 2), mid = tan(half); q = cut(q + bend(half, y + tan(q) * du / 2, u + du / 2) * du); y += (ts[i] + 4 * mid + tan(q)) * du / 6; ys.push(y); ts.push(tan(q)); }
      return { q, y, ys, ts };
    };
    let P0 = 1.5, P1 = 2.5, r0 = go(P0), r1 = go(P1);
    for (let i = 0; i < 8 && Math.abs(r1.q - sinTo) > 1e-6 && Math.abs(r1.q - r0.q) > 1e-9; i++) { const P = clamp(P1 + (sinTo - r1.q) * (P1 - P0) / (r1.q - r0.q), 0, 40); P0 = P1; r0 = r1; P1 = P; r1 = go(P); }
    return { ...r1, a, du };
  };
  const miss = T => curve(T).y - goal; // grows with T
  let low = 1, high = 1, f0 = -1, f1 = miss(1); while (high < max && f1 < 0) { low = high; f0 = f1; high = Math.min(max, high * 1.3 + 0.5); f1 = miss(high); }
  if (f1 > 0 && high > low) for (let i = 0; i < 20 && high - low > 1e-4; i++) { const c = clamp(low + (high - low) * f0 / (f0 - f1), low + (high - low) * 0.02, high - (high - low) * 0.02), f = miss(c); if (f < 0) { low = c; f0 = f; f1 /= 2; } else { high = c; f1 = f; f0 /= 2; } if (Math.abs(f) < 1e-5) { high = c; break; } }
  const T = high, { a, ys, ts, du } = curve(T); let K = 1e-4; for (let i = 0; i < N; i++) K = Math.max(K, (ts[i + 1] / Math.hypot(1, ts[i + 1]) - ts[i] / Math.hypot(1, ts[i])) / du);
  return { S, R: 1 / K, T, up: u => {
    if (u >= T) return ys[N] + rise * (u - T) - hill(a + u);
    const i = Math.min(N - 1, Math.floor(u / du)), x = u / du - i, v = 1 - x;
    return ys[i] * v * v * (1 + 2 * x) + ys[i + 1] * x * x * (3 - 2 * x) + du * x * v * (ts[i] * v - ts[i + 1] * x) - hill(a + u);
  } };
}
function build(p) {
  const { n, y } = prof, L = lipAt(p), lip = L * DX, hillAt = m => base(p, m);
  const slope = (hillAt(lip) - hillAt(lip - 2 * DX)) / (2 * DX), // the hill at the lip itself, so that hill and snow together end at p.angle
    lipSlope = tan(p.angle), d = Math.max(0.05, lipSlope - slope);
  const { S, T, R, up } = takeoff(p, slope, lip - 2), reach = T + S, grow = p.height / up(reach);
  const run = Array.from({ length: L + 1 }, (_, i) => { const u = i * DX - lip + reach; return hillAt(i * DX) + (u <= 0 ? 0 : up(u) * grow); });
  const lipY = run[L], back = Math.min(p.back, p.table - 1), deckY = lipY - p.step, kn = hillAt(lip + p.table) + p.knuckle;
  const endY = hillAt(lip + p.table + p.length), bent = even(p) ? evenLanding(p) : null;
  const fall = bent ? bent.to : (kn - endY) / p.length, from = bent ? bent.from : fall; // slopes at the end and at the knuckle
  const round = bent ? Math.min(p.round, 0.85 * (p.table - back)) : Math.min(p.round, 2 * (p.table - back), p.length);
  const turn = bent ? p.table - round / 2 : p.table, deck = (kn + from * (p.table - turn) - deckY) / (turn - back); // where the deck and the landing meet; a curve is fully clear of the rounding
  const E = lip + p.table + p.length, after = (hillAt(E + 4) - hillAt(E)) / 4;
  const wk = Math.max(1e-6, (deck + from) * round / 2), wr = Math.max(1e-6, Math.min((fall + after) * p.runout / 2, bent ? 0.7 * p.knuckle : Infinity)); // on a curved landing the run-out curve starts below 70% of the knuckle's height, so part of the curve is always left
  const top = x => { // x from the lip
    if (x <= back) return lipY - p.step * x / back;
    const hillY = hillAt(lip + x), land = bent ? lipY + bent.y(x - p.table) : kn - fall * (x - p.table);
    if (deck + from <= 0 ? x < turn : x < turn + round / 2) return deck + from <= 0 ? deckY + deck * (x - back) : under(deckY + deck * (x - back), land, wk);
    return (!bent || bent.met) && x > p.table + p.length + p.runout ? hillY : over(land, hillY, wr);
  };
  let clear = p.table; if (bent) while (clear < p.table + p.length && lipY + bent.y(clear + 0.05 - p.table) - hillAt(lip + clear + 0.05) >= wr) clear += 0.05; // where the run-out curve starts
  const D = clamp(Math.round(p.drop / DX), 0, Math.max(0, Math.floor((lip - reach - 2) / DX)));
  const ground = Array.from({ length: n - L + 1 }, (_, i) => top(i * DX) - lipY);
  const s = { L, D, run, ground, lipY, deckY, back }; let fill = 0, away = 0;
  for (let i = D; i <= n; i++) { // no snow is needed above the drop-in
    if (p.snow >= BASE && (i <= L ? run[i] < hillAt(i * DX) + 1e-6 && deckY < hillAt(i * DX) + lip - i * DX - 8 : ground[i - L] + lipY < hillAt(i * DX) + 1e-6)) continue; // nothing built here
    section(p, s, i, (c, nat, t, inside) => { if (t > nat) fill += t - nat; else if (inside) away += nat - t; });
  }
  fill *= DX * CROSS; away *= DX * CROSS;
  return { L, lip, D, drop: D * DX, ride: run.slice(D), hillSlope: (kn - p.knuckle - endY) / p.length, T, S, d, reach, back, round, turn, clear, lipY, deckY, kn, deck, fall, from, bent, lipSlope, slope, run, ground, fill, away, top: x => top(x), curve: R };
}
const inputs = (p, still) => FACTORS.flatMap((_, i) => [p.mean[i], still ? 0 : p.sd[i]]).concat(tan(p.angle));
// Same as `takeoff` in the simulator: a pop of this height, at right angles to the lip.
const launch = (s, v, pop, wind, drag) => { const c = 1 / Math.hypot(1, s.lipSlope), up = Math.sqrt(2 * 9.81 * Math.max(0, pop)); return [(v - up * s.lipSlope) * c, (v * s.lipSlope + up) * c, wind, drag]; };
// Force on the typical rider's legs along the in-run, in g, every DX. The same steps as `ride` in the simulator, which only returns the highest value.
function forces(s, [friction, start, drag, , wind] = st.mean) {
  const r = s.ride, out = []; out.v = []; let v2 = Math.max(0, start) ** 2, before = (r[1] - r[0]) / DX;
  for (let i = 0; i < r.length - 1 && v2 > 0; i++) {
    const dy = r[i + 1] - r[i], ds = Math.hypot(DX, dy), cos = DX / ds, N = Math.max(0, 9.81 * cos + v2 * (dy / DX - before) / DX * cos ** 3), v = Math.sqrt(v2);
    out.push(N / 9.81); out.v.push(v); v2 += 2 * (-9.81 * dy - (Math.max(0, friction) * N + Math.max(0, drag) * Math.sqrt(Math.max(0, v2 - 2 * v * wind * cos + wind * wind)) * (v - wind * cos)) * ds); before = dy / DX;
  }
  return v2 > 0 ? out : null;
}
let force = null, tug = null; // the force chart's scale, and its state while the peak is dragged
function drawForce(at = -1) {
  const box = $('force'), W = box.clientWidth, s = shape; if (!W || !s) return;
  const all = forces(s); if (!all) { box.innerHTML = ''; box.setAttribute('height', 0); $('forceinfo').textContent = 'The typical rider stops before the lip.'; force = null; return; }
  const g = all.slice(-Math.min(all.length, tug ? tug.n : Math.round((s.reach + 5) / DX))), n = g.length, own = st.curve === 'peak', far = i => (n - 1 - i) * DX, H = 190, l = 34, r = 14, t = 26, b = 30;
  const top = Math.max(st.load, ...g) * (own ? 1.2 : 1.12), X = i => l + (W - l - r) * i / (n - 1), Y = v => t + (H - t - b) * (1 - v / top), last = Math.round(s.S / DX), c0 = clamp(n - 1 - Math.round(s.reach / DX), 0, n - 1), c1 = clamp(n - 3 - last, 0, n - 1);
  let peak = c0; for (let i = c0; i < n; i++) if (g[i] > g[peak]) peak = i;
  const text = (x, y, v, a = 'middle', c = 'var(--ink)') => `<text x="${x}" y="${y}" text-anchor="${a}" fill="${c}" font-size="15" font-weight="600">${v}</text>`, dot = i => `<circle cx="${X(i)}" cy="${Y(g[i])}" r="5" fill="var(--hot)" stroke="var(--bg)" stroke-width="2"/>`;
  let h = ''; for (let v = 0; v <= top; v++) h += `<path d="M${l} ${Y(v)}H${W - r}" stroke="var(--line)"/>` + text(l - 8, Y(v) + 5, v, 'end', 'var(--soft)');
  const gap = s.reach > 14 ? 5 : 2; for (let m = 0; m <= far(0); m += gap) { const i = n - 1 - m / DX; h += text(X(i), H - 8, m ? `${m} m` : 'Lip', m ? 'middle' : 'end', 'var(--soft)'); }
  h += `<path d="M${l} ${Y(st.load)}H${W - r}" stroke="var(--hot)" stroke-dasharray="5 5"/>` + text(l + 4, Y(st.load) - 6, `Your limit ${num(st.load)} g`, 'start', 'var(--soft)');
  h += `<path d="M${X(c0)} ${t}V${H - b}" stroke="var(--soft)" stroke-dasharray="2 5"/>` + `<path d="${g.map((v, i) => `${i ? 'L' : 'M'}${num(X(i))} ${num(Y(v))}`).join('')}" fill="none" stroke="var(--hot)" stroke-width="2.5" stroke-linejoin="round"/>`;
  if (at >= 0) h += `<path d="M${X(at)} ${t}V${H - b}" stroke="var(--ink)"/>${dot(at)}` + text(clamp(X(at), l + 70, W - 78), 16, `${num(g[at])} g, ${num(far(at))} m before the lip`);
  else { h += (own ? `<circle cx="${X(peak)}" cy="${Y(g[peak])}" r="9" fill="#fff" stroke="#c9330f" stroke-width="4"/>` : dot(peak)) + (own ? text(clamp(X(peak), l + 20, W - 24), Y(g[peak]) - 15, `${num(g[peak])} g`) : text(Math.min(X(peak) + 4, W - 50), Y(g[peak]) + 24, `${num(g[peak])} g`, 'start')); if (Math.abs(X(c1) - X(peak)) > 70) h += dot(c1) + text(X(c1) - 8, Y(g[c1]) + 22, `${num(g[c1])} g`, 'end'); }
  box.setAttribute('height', H); box.setAttribute('viewBox', `0 0 ${W} ${H}`); box.innerHTML = h; force = { n, l, w: W - l - r, peak: [X(peak), Y(g[peak])] };
  const hard = []; for (let o = 0; o < cloud.length; o += FIELDS) if (cloud[o + 3] > 0) hard.push(cloud[o + 4]); hard.sort((x, y) => x - y);
  const time = k => { let t = 0; for (let i = k; i < Math.min(n, k + 4); i++) t += DX / speeds[i]; return t; }, speeds = all.v.slice(-n); let quick = 0; // fastest change of the force over 1 m
  for (let i = Math.max(0, c0 - 4); i + 4 < n; i++) quick = Math.max(quick, Math.abs(g[i + 4] - g[i]) / time(i));
  const end = g[c1], before = g[Math.max(0, c0 - 2)], back = backward(s), fast = hard.length > 20 ? ` One rider in 20 gets more than ${num(quant(hard, 0.95))} g.` : '', arc = st.curve === 'arc';
  $('forceinfo').innerHTML = li([`Typical rider: peak ${num(g[peak])} g, ${num(far(peak))} m before the lip.${fast}`,
    arc ? `The force goes from ${num(before)} g to ${num(g[Math.min(n - 1, c0 + 4)])} g at once where the curve starts, and is ${num(end)} g at its end`
      : `The force goes from ${num(before)} g to the peak over ${num(Math.max(0, peak - c0) * DX)} m, and is ${num(end)} g at the end of the curve`,
    `Fastest change: ${num(quick, 0)} g per second, measured over 1 m`,
    `Straight part: ${num(s.S)} m, ${num(s.S / Math.cos(Math.atan(s.lipSlope)) / s.nominal[3], 2)} s. The proposed guideline for public parks is 0.3 s, here ${num(0.3 * s.nominal[3] * Math.cos(Math.atan(s.lipSlope)))} m.`,
    `With stiff legs the rider leaves the lip turning backwards ${num(back.rate, 0)}° per second, about ${num(back.total, 0)}° before landing`]);
}
// Backward rotation of a rider with stiff legs at the lip: how fast the surface turned over the last 1.5 m, about the length of a board.
function backward(s) {
  const r = s.run, k = Math.round(1.5 / DX), at = i => Math.atan((r[i] - r[i - 1]) / DX); let way = 0; for (let i = s.L - k + 1; i <= s.L; i++) way += Math.hypot(DX, r[i] - r[i - 1]);
  const rate = (at(s.L) - at(s.L - k)) * 180 / Math.PI / way * s.nominal[3], air = Math.max(0, s.nominal[0]) / launch(s, s.nominal[3], st.mean[3], 0, 0)[0];
  return { rate, total: rate * air };
}
// Percentage of the curve at which its peak is this far before the lip.
function peakAt(p, s, far) { let [, a, b] = CTL.peak; for (let i = 0; i < 20; i++) { const m = (a + b) / 2, t = takeoff({ ...p, peak: m }, s.slope, s.lip - 2); if (t.S + t.T * (1 - m / 100) > far) a = m; else b = m; } return (a + b) / 2; }
// Lip height at which the typical rider's highest load is the limit. The knuckle keeps its height compared with the lip, and the drop-in follows.
function heightForLoad() {
  const rise = shape.kn - shape.lipY, drop = st.drop, at = height => { const q = settle({ ...st, height }, rise).q; if (st.hand) q.drop = drop; return q; };
  const load = q => { const s = build(q), o = sim.cloud(s.ride, s.ground, inputs(q, true), 1, 1); return o[3] > 0 ? o[4] : -1; };
  let [, a, b] = CTL.height; if (load(at(b)) > st.load) return `Even ${num(b, 0)} m is not high enough for ${num(st.load)} g here. Lower the takeoff angle or the speed.`;
  for (let i = 0; i < 10; i++) { const m = (a + b) / 2; if (load(at(m)) > st.load) a = m; else b = m; } // a lip too high to reach counts as low enough: checked below
  const q = at(Math.ceil(b * 20) / 20); if (load(q) < 0) return `Riders would not reach the lip that gives ${num(st.load)} g. Lower the takeoff angle.`;
  Object.assign(st, q, { preset: '' }); refresh(); return `Lip height ${num(st.height, 2)} m: ${num(shape.nominal[4])} g at the highest`;
}
// Finds the drop-in from which the typical rider lands p.aim percent down the landing. A longer in-run lands further.
function findDrop(p) {
  const s = build({ ...p, drop: 0 }), goal = p.table + p.length * p.aim / 100, q = inputs(p, true);
  const miss = i => { const o = sim.cloud(s.run.slice(i), s.ground, q, 1, 1); return !(o[3] > 2) ? -99 : o[0] < 0 ? 99 : o[0] - goal; };
  // Below 2 m/s the rider just tips over the lip: too slow, not too far.
  let a = 0, b = Math.max(0, Math.floor((s.lip - s.reach - 2) / DX)); // a is the top, b the shortest in-run
  const top = miss(a), low = miss(b);
  if (top < 0) return { drop: 0, miss: top };
  if (low > 0) return { drop: b * DX, miss: low };
  while (b - a > 1) { const m = a + b >> 1; if (miss(m) > 0) a = m; else b = m; }
  return { drop: a * DX, miss: miss(a) };
}
// Highest point of the snow between the deck start and just past the knuckle, compared with the lip.
const crest = (s, p) => { let y = -99; for (let x = s.back; x <= p.table + 3; x += DX) y = Math.max(y, s.top(x) - s.lipY); return y; };
// Moves a design to its place on the hill. The knuckle keeps its height compared with the lip, and the landing
// its length, unless that makes it steeper than the limit: then it gets longer. Also finds the drop-in.
// Lip height that gives the takeoff curve this radius on the hill at the lip: `takeoff` the other way round.
function heightFor(p, R) {
  const m = lipAt(p) * DX, g = (base(p, m) - base(p, m - 2 * DX)) / (2 * DX), a = Math.atan(g), b = Math.max(a + 0.03, p.angle * Math.PI / 180);
  return +clamp(p.straight * (Math.tan(b) - g) + R * (Math.cos(a) - Math.cos(b) - g * (Math.sin(b) - Math.sin(a))), CTL.height[1], CTL.height[2]).toFixed(2);
}
function settle(p, rise, radius) {
  if (radius) p = { ...p, height: heightFor(p, radius) };
  const m = lipAt(p) * DX, q = { ...p }, lift = r => { q.knuckle = +clamp(base(p, m) + p.height + r - base(p, m + p.table), 0.2, CTL.knuckle[2]).toFixed(2); };
  lift(rise);
  q.length = even(q) ? evenLanding(q).length : +clamp(Math.max(p.length, lengthFor(q, p.steep)), 4, CTL.length[2]).toFixed(1);
  const d = findDrop(q); q.drop = d.drop;
  return { q, d };
}
// Puts the landing on the steepest stretch that riders can reach with the right speed from this line,
// or, with `least`, where the same soft landing takes the least snow.
function placeJump(least = false) {
  st.hand = false;
  const preset = PRESETS[st.preset];
  const { fall = Math.max(shape ? shape.nominal[2] : 0, 0.6 * st.limit), rise = shape ? shape.kn - shape.lipY : 0, flat, radius, ...dims } = preset || {}, soft = even(st) ? Math.max(fall, 1.2 * st.efh) : fall, all = [];
  for (let lip = 16; lip <= Math.max(16, prof.len - 20); lip += 1) {
    const p = { ...st, ...dims, lip }, k = lip + p.table;
    if (lip > 16 && lip > prof.len - room(p)) continue;
    const grade = (a, b) => (base(p, a) - base(p, b)) / (b - a), land = grade(k, k + p.length);
    all.push([flat ? land - 1.5 * Math.abs(grade(lip, k)) + 0.5 * grade(Math.max(0, lip - 25), lip - 5) : land, p]); // flat: under the deck, between two slopes
  }
  let best = null;
  if (least) {
    const look = p => { const t = settle(p, rise, radius); if (Math.abs(t.d.miss) > 0.5 || t.q.lip > prof.len - room(t.q)) return; const s = build(t.q), f = sim.cloud(s.ride, s.ground, inputs(t.q, true), 1, 1)[2]; if (!(f >= 0 && f <= soft)) return; t.fill = s.fill; if (!best || t.fill < best.fill) best = t; };
    all.forEach(([, p], i) => { if (i % 4 === 0) look(p); });
    if (best) { const mid = best.q.lip; all.forEach(([, p]) => { if (p.lip !== mid && Math.abs(p.lip - mid) < 4) look(p); }); Object.assign(st, best.q); return true; }
  }
  all.sort((a, b) => b[0] - a[0]);
  for (const [, p] of all) { const t = settle(p, rise, radius), m = Math.abs(t.d.miss) + Math.max(0, t.q.lip - prof.len + room(t.q)); if (!best || m < best.m) best = { ...t, m }; if (m <= 0.5) break; }
  Object.assign(st, best.q);
  return !least && best.m < 3;
}

// ---- Simulation and results ----
function group(o) {
  const x = cloud[o], fall = cloud[o + 2];
  if (!(cloud[o + 3] > 0)) return 'stuck';
  if (x < 0 || x > st.table + st.length) return 'long';
  return x < st.table ? 'short' : Math.abs(lateral[o / FIELDS * 3 + 2]) > st.width / 2 ? 'side' : fall <= st.limit ? 'good' : 'hard';
}
// Sideways motion, + to the rider's right. Gravity is vertical and drag points along the velocity, so without a crosswind the path is
// straight seen from above: z = z0 + x tan(direction). Three numbers per rider: z0 at the lip, direction in degrees, z at the landing.
function sideways(n) {
  let a = seed * 7919 + 17; const out = new Float64Array(n * 3);
  const rnd = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  for (let i = 0; i < n; i++) {
    const u = Math.sqrt(-2 * Math.log(1 - rnd())), v = 2 * Math.PI * rnd(), z0 = clamp(st.drift[0] + st.spread[0] * u * Math.cos(v), -st.kick / 2, st.kick / 2), way = clamp(st.drift[1] + st.spread[1] * u * Math.sin(v), -45, 45), x = cloud[i * FIELDS];
    out.set([z0, way, x >= 0 ? z0 + x * tan(way) : 0], i * 3);
  }
  return out;
}
function compute(n = 5000) {
  readLine();
  const inside = () => { st.lip = clamp(st.lip, 10, Math.max(10, prof.len - st.table - st.length - 4)); }; inside();
  if (even(st)) for (let i = 0; i < 2; i++) { st.length = evenLanding(st).length; inside(); } // the length follows from the impact
  shape = build(st); st.drop = shape.drop;
  shape.nominal = sim.cloud(shape.ride, shape.ground, inputs(st, true), 1, 1);
  sweep = [];
  for (let v = 2; v <= 40; v += 0.1) { const r = sim.land(shape.ground, launch(shape, v, st.mean[3], st.mean[4], st.mean[2])); if (r) sweep.push([v, r[0], r[2]]); }
  let run = null; win = null;
  for (const [v, x, f] of sweep) {
    if (x >= st.table && x <= st.table + st.length && f <= st.limit) { if (run && v - run[1] < 0.15) run[1] = v; else run = [v, v]; if (!win || run[1] - run[0] > win[1] - win[0]) win = [...run]; }
  }
  cloud = sim.cloud(shape.ride, shape.ground, inputs(st), n, seed); lateral = sideways(n);
}
const quant = (a, q) => a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
function results() {
  const N = cloud.length / FIELDS, count = { good: 0, hard: 0, short: 0, long: 0, side: 0, stuck: 0 }, falls = [], landed = [];
  for (let o = 0; o < cloud.length; o += FIELDS) { count[group(o)]++; if (cloud[o] >= 0) { falls.push(cloud[o + 2]); landed.push(o); } }
  falls.sort((a, b) => a - b);
  const mean = f => landed.reduce((s, o) => s + f(o), 0) / landed.length, mx = mean(o => cloud[o]), vx = mean(o => (cloud[o] - mx) ** 2);
  const r2 = FACTORS.map((_, i) => { const m = mean(o => cloud[o + 5 + i]), v = mean(o => (cloud[o + 5 + i] - m) ** 2), c = mean(o => (cloud[o + 5 + i] - m) * (cloud[o] - mx)); return v > 1e-18 && vx > 0 ? c * c / v / vx : 0; });
  return { N, count, falls, r2, total: r2.reduce((a, b) => a + b, 0) || 1 };
}
// Riders drawn as paths: the first 160, or the first 160 good ones.
function drawn() {
  const a = []; for (let r = 0; r < cloud.length / FIELDS && a.length < 160; r++) if (look.good ? group(r * FIELDS) === 'good' : r < 160) a.push(r);
  return a;
}
// For each quantity: the middle 90% among good riders, and the share of good riders across the range of all riders.
const RANGES = [['Speed at the lip', 'km/h', 3, 3.6, 0], ['Landing, from the lip', 'm', 0, 1, 1], ['Speed at the start', 'km/h', 6, 3.6, 1], ['Snow friction', '', 5, 1, 3], ['Air drag', 'per metre', 7, 1, 4], ['Pop height', 'cm', 8, 100, 0], ['Wind along the line', 'm/s', 9, 1, 1], ['Sideways at the landing', 'm', -1, 1, 1], ['Direction at the lip', '°', -2, 1, 1]]; // negative: from lateral
function ranges(bins = 18) {
  return RANGES.map(([name, unit, field, scale, digits]) => {
    const all = [], good = [];
    for (let o = 0; o < cloud.length; o += FIELDS) { const g = group(o); if (field === 3 && g === 'stuck' || (field === 0 || field === -1) && !(cloud[o] >= 0 && g !== 'stuck')) continue; const v = (field < 0 ? lateral[o / FIELDS * 3 + (field === -1 ? 2 : 1)] : cloud[o + field]) * scale; all.push(v); if (g === 'good') good.push(v); }
    all.sort((a, b) => a - b); good.sort((a, b) => a - b);
    const lo = quant(all, .01), hi = quant(all, .99), n = Array(bins).fill(0), ok = Array(bins).fill(0), at = v => v < lo || v > hi || hi <= lo ? -1 : Math.min(bins - 1, Math.floor((v - lo) / (hi - lo) * bins));
    for (const v of all) if (at(v) >= 0) n[at(v)]++;
    for (const v of good) if (at(v) >= 0) ok[at(v)]++;
    return { name, unit, digits, lo, hi, count: good.length, good: [quant(good, .05), quant(good, .95)], share: n.map((c, i) => c < 5 ? null : ok[i] / c) };
  });
}
function rangeRow(r) {
  const f = v => num(v, r.digits).replace(/^-(0(\.0+)?)$/, '$1').replace('-', '−'), place = v => num(clamp((v - r.lo) / (r.hi - r.lo) * 100, 0, 100)), [a, b] = r.good, same = !(r.hi > r.lo);
  return `<div class="rg"><span>${r.name}</span><b>${same || f(a) === f(b) ? f(a) : `${f(a)} to ${f(b)}`}${r.unit === '°' ? '' : ' '}${r.unit}</b>` + (same ? '<small>The same for every rider</small>' : `<div class="strip">${r.share.map(p => `<i style="--p:${p === null ? 0 : num(p * 100, 0)}%"${p === null ? ' class="few"' : ''}></i>`).join('')}<em style="left:${place(a)}%;right:${num(100 - place(b))}%"></em></div><small>${f(r.lo)}</small><small>${f(r.hi)}</small>`) + '</div>';
}
const pc = (a, b) => { const p = a / b * 100; return p > 0 && p < 1 ? '<1%' : p < 100 && p > 99 ? '>99%' : Math.round(p) + '%'; };
const bar = (name, share, text, c) => `<div class="bar" style="--w:${num(share * 100)}%;--c:${c}"><span>${name}</span><b>${text}</b><i></i></div>`;
const li = rows => rows.map(r => Array.isArray(r) ? `<li class="warn">${r[0]}</li>` : `<li>${r}</li>`).join('');

function show() {
  const s = shape, R = results(), v = s.nominal[3], stops = !(v > 0);
  $('f1').textContent = stops ? 'Stops' : kmh(v) + ' km/h';
  $('f2').textContent = win && win[1] - win[0] > 0.3 ? `${kmh(win[0])}–${kmh(win[1])} km/h` : 'None';
  $('f2l').textContent = `safe speeds, impact up to ${num(st.limit, 2)} m`;
  $('f3').textContent = pc(R.count.good, R.N);
  $('f4').textContent = whole(s.fill / 10) * 1 === 0 ? whole(s.fill) + ' m³' : whole(Math.round(s.fill / 10) * 10) + ' m³';
  const drop = -prof.y[prof.n], grades = prof.y.slice(1).map((h, i) => deg((prof.y[i] - h) / DX)), g10 = [];
  for (let i = 0, w = 10 / DX; i + w <= grades.length; i += w / 4) g10.push(grades.slice(i, i + w).reduce((a, b) => a + b) / w);
  const lo = Math.min(...g10, 90), hi = Math.max(...g10, -90);
  const fits = prof.len < room(st) + 14 ? [['Too short for this jump. Make the line longer.']] : [];
  $('mapinfo').innerHTML = li([`${whole(prof.len)} m long, ${whole(drop)} m drop`, `${num(deg(drop / prof.len), 0)}° on average`, ...fits]);
  showGround();
  $('slopeinfo').innerHTML = li([`${whole(drop)} m drop over ${whole(prof.len)} m`, `Steepest 10 m: ${num(hi, 0)}°`, `Flattest 10 m: ${num(lo, 0)}°`, ...(lo < 4 ? [['Nearly flat in places. Riders may stop there.']] : []), ...(HILL.own ? [] : [`${fine ? 'Survey' : 'Ground'} heights are ${num(MPP, 0)} m apart and smoothed over about ${SMOOTH} m, so smaller bumps don’t show.`]), ...(fine ? [`${pc2(prof.fine)} of this line uses ${fine.info.name}, ${num(fine.info.step, 1)} m apart and smoothed over about ${num(st.smooth, 1)} m.`] : [])]);
  const load = s.nominal[4], warn = [];
  if (prof.len < s.lip + st.table + st.length + st.runout / 2) warn.push(['This jump does not fit on the line. Make the line longer or the jump smaller.']);
  if (stops) warn.push(['Riders stop before the lip. Use a longer in-run or make the lip lower.']);
  if (!stops && s.nominal[0] >= 0 && s.nominal[0] < st.table) warn.push(['The typical rider lands on the deck, before the knuckle. A longer in-run gives more speed.']);
  if (!stops && (s.nominal[0] < 0 || s.nominal[0] > st.table + st.length)) warn.push(['The typical rider flies past the landing. A shorter in-run gives less speed.']);
  if (!stops && s.nominal[2] > st.limit) warn.push([`The typical rider lands harder than your ${num(st.limit, 2)} m limit.`]);
  if (s.bent && !s.bent.met) warn.push(['This landing does not meet the hill within 60 m. Lower the knuckle or the target impact, or allow a steeper landing.']);
  if (deg(s.fall) > st.steep + 0.3) warn.push([`The landing is ${num(deg(s.fall))}°, steeper than your ${num(st.steep)}° limit. Make it longer or lower the knuckle.`]);
  if (load > st.load) warn.push([`${num(load)} g in the takeoff curve, over your ${num(st.load)} g limit. Raise the lip (“Set the lip height for ${num(st.load)} g” does it), lower the takeoff angle or shorten the straight part.`]);
  warn.push(...reachInfo(s));
  const tilt = deg(s.deck);
  $('jumpinfo').innerHTML = li([...warn, `${whole(s.fill)} m³ of packed snow to add`, ...(s.away > 5 ? [`${whole(s.away)} m³ of snow to push away`] : []), `Hill under the landing: ${num(deg(s.hillSlope))}°. Steepest 10 m on this line: ${num(hi)}°`, ...evenInfo(s), `Deck: ${num(st.table - s.back)} m, ${Math.abs(tilt) < 0.25 ? 'level' : `${num(Math.abs(tilt))}° ${tilt > 0 ? 'uphill' : 'downhill'}`}`, `Highest point of the knuckle: ${num(Math.abs(crest(s, st)), 2)} m ${crest(s, st) >= 0 ? 'above' : 'below'} the lip`, `Hill under the deck: ${num(deg((base(st, s.lip) - base(st, s.lip + st.table)) / st.table))}°, above the takeoff: ${num(deg((base(st, Math.max(0, s.lip - 30)) - base(st, s.lip - 5)) / Math.min(25, s.lip - 5)))}°`, `Takeoff curve: ${num(s.T)} m long, ${st.curve === 'arc' ? 'radius' : 'tightest radius'} about ${num(s.curve, 0)} m, ${num(load)} g on the legs`]);
  const off = []; for (let i = 0; i < R.N; i++) if (cloud[i * FIELDS] >= 0 && cloud[i * FIELDS + 3] > 0) off.push(Math.abs(lateral[i * 3 + 2])); off.sort((a, b) => a - b);
  $('outcomes').innerHTML = GROUPS.filter(g => g[0] !== 'stuck' && g[0] !== 'side' || R.count[g[0]]).map(g => bar(g[1], R.count[g[0]] / R.N, pc(R.count[g[0]], R.N), g[2])).join('') + `<p class="note">${whole(R.N)} simulated riders.</p>` + (off.length > 20 ? `<p class="note">Sideways, 95% land within ±${num(quant(off, .95))} m of the centre line and 99% within ±${num(quant(off, .99))} m. The landing is ${num(st.width)} m wide, so ±${num(st.width / 2)} m.</p>` : '');
  $('drivers').innerHTML = R.falls.length > 20 ? FACTORS.map((f, i) => [f[0], R.r2[i] / R.total]).sort((a, b) => b[1] - a[1]).map(([n, r]) => bar(n, r, pc(r, 1), 'light-dark(#6a4ba3,#a88be0)')).join('') : '<p>Too few riders land to tell.</p>';
  $('impact').innerHTML = R.falls.length ? li([`Typical rider: like dropping <b>${num(quant(R.falls, .5))} m</b> onto flat ground`, `Hardest 5%: more than <b>${num(quant(R.falls, .95))} m</b>`, `Typical time in the air: ${num(Math.max(0, s.nominal[1]))} s`]) : li([['Nobody lands on this line.']]);
  $('goodnote').textContent = R.count.good ? `${whole(R.count.good)} of ${whole(R.N)} riders (${pc(R.count.good, R.N)}) land between the knuckle and the end of the landing, inside its width, at ${num(st.limit, 2)} m impact or less. The numbers are the middle 90% of those riders.` : `No rider lands between the knuckle and the end of the landing, inside its width, at ${num(st.limit, 2)} m impact or less, so there is no acceptable range.`;
  $('ranges').innerHTML = R.count.good ? ranges().map(rangeRow).join('') : ''; $('rangekey').hidden = !R.count.good;
  for (const b of ['undo', 'undo-m', 'undo-s']) $(b).disabled = !undo.length;
  document.querySelectorAll('input[data-k]').forEach(i => { const k = i.dataset.k; if (k === 'lip') i.max = Math.floor(prof.len - st.table - st.length - 4); if (k === 'inrun') i.max = shape.lip; i.value = +getv(k).toFixed(CTL[k][5]); });
  document.querySelectorAll('[data-curve]').forEach(b => b.setAttribute('aria-pressed', b.dataset.curve === st.curve)); $('c-peak').hidden = st.curve !== 'peak'; $('to-load').textContent = `Set the lip height for ${num(st.load)} g`;
  for (const k of ['straight', 'even']) $('l-' + k).setAttribute('aria-pressed', st.landing === k); document.querySelectorAll('[data-land]').forEach(e => { e.hidden = e.dataset.land !== st.landing; }); keys();
  document.querySelectorAll('#presets button').forEach(b => { const on = st.preset === b.textContent; b.setAttribute('aria-pressed', on); b.style.borderColor = on ? 'var(--hot)' : ''; });
  paint();
}
// Where the finished surface follows the constant-impact curve, from the lip: from the knuckle up to the slope limit or the run-out curve.
const steady = s => [st.table, Math.min(st.table + (s.bent.cap ?? 99), s.clear)];
function evenInfo(s) {
  if (!s.bent) return [];
  const [a, b] = steady(s), hs = sweep.filter(q => q[1] >= a + DX && q[1] <= b - DX).map(q => q[2]), cap = s.bent.cap;
  return [hs.length > 1 ? `Constant impact from the knuckle to ${num(b - st.table)} m past it: ${num(Math.min(...hs), 2)}–${num(Math.max(...hs), 2)} m` : ['The run-out curve covers the whole constant-impact part. Shorten it, or make the landing longer.'],
    cap === null ? `Landing: ${num(deg(s.from))}° at the knuckle, ${num(deg(s.fall))}° at the end` : `Landing: ${num(deg(s.from))}° at the knuckle, ${num(st.steep)}° after ${num(cap)} m. The last ${num(st.length - cap)} m is straight at your slope limit, and impact rises there.`];
}
// If the typical rider lands past the constant part: which single change would bring it to that point.
function reachInfo(s) {
  const goal = s.nominal[0] - st.table; if (!s.bent || s.bent.cap === null || !(goal > s.bent.cap)) return [];
  const ok = change => { const L = evenLanding({ ...st, ...change }); return L.cap === null || L.cap >= goal; };
  const find = (k, good, bad) => { if (!ok({ [k]: good })) return null; for (let i = 0; i < 12; i++) { const m = (good + bad) / 2; if (ok({ [k]: m })) good = m; else bad = m; } return good; };
  const angle = find('angle', 5, st.angle), efh = find('efh', CTL.efh[2], st.efh), steep = find('steep', CTL.steep[2], st.steep);
  const ways = [angle !== null && `a takeoff angle of ${num(Math.floor(angle * 2) / 2)}° or less`, efh !== null && `a target impact of ${num(Math.ceil(efh * 20) / 20, 2)} m or more`, steep !== null && `a slope limit of ${num(Math.ceil(steep * 2) / 2)}° or more`].filter(Boolean);
  return [[`The typical rider lands ${num(goal)} m past the knuckle, but impact is constant only up to ${num(s.bent.cap)} m. Aim shorter${ways.length ? `, or extend it that far with ${ways.join(', or ')}` : ''}.`]];
}
const solid = () => (step === 'jump' || step === 'ride') && look.solid;
function paint() { if (step === 'jump') drawForce(); if (step === 'map') drawMap(); else if (solid()) drawSolid(); else drawSide(); }

// ---- Map ----
const cv = $('map'), view = { x: 0, y: 0, k: 1 };
const toMap = (px, py) => [(px - view.x) / view.k, (py - view.y) / view.k], toPx = p => [p[0] * view.k + view.x, p[1] * view.k + view.y];
function fitTo(x0, y0, x1, y1) {
  const w = cv.clientWidth, h = cv.clientHeight;
  view.k = Math.min(w / (x1 - x0), h / (y1 - y0)); view.x = w / 2 - (x0 + x1) / 2 * view.k; view.y = h / 2 - (y0 + y1) / 2 * view.k;
}
function fitLine() { const p = 45; fitTo(Math.min(st.a[0], st.b[0]) - p, Math.min(st.a[1], st.b[1]) - p, Math.max(st.a[0], st.b[0]) + p, Math.max(st.a[1], st.b[1]) + p); }
// Backgrounds: images of the same square as the heights, first a small overview, then sharper tiles where they are in view.
const look = { base: 'map', steep: false, good: false, solid: false }, images = new Map();
try { const l = JSON.parse(localStorage.getItem('jumplook1')); if (['map', 'photo', 'relief'].includes(l?.base)) Object.assign(look, { base: l.base, steep: !!l.steep, good: !!l.good, solid: !!l.solid }); } catch {}
function picture(name) {
  if (!images.has(name)) { const im = new Image(); im.onload = () => { if (step === 'map' && relief) drawMap(); }; if (/^https:/.test(name)) im.onerror = () => setTimeout(() => { images.delete(name); im.onload(); }, 5000); im.src = name; images.set(name, im); }
  const im = images.get(name); return im.complete && im.naturalWidth ? im : null;
}
function drawTiles(g, w, h, scale) { // scale: screen pixels per height pixel
  const put = (name, x, y, size) => {
    const l = Math.round((view.x + x * view.k) * devicePixelRatio) / devicePixelRatio, t = Math.round((view.y + y * view.k) * devicePixelRatio) / devicePixelRatio; // whole pixels, so no seams
    const r = Math.round((view.x + (x + size) * view.k) * devicePixelRatio) / devicePixelRatio, b = Math.round((view.y + (y + size) * view.k) * devicePixelRatio) / devicePixelRatio;
    if (r < 0 || b < 0 || l > w || t > h) return;
    const im = picture(name); if (im) g.drawImage(im, l, t, r - l, b - t);
  };
  const file = name => `${HILL.pictures}/${name}.webp`; if (HILL.pictures) put(file(mapLook()), 0, 0, SIZE);
  const sets = HILL.tiles[mapLook()].filter(v => scale > v.over); // of fetched pictures only the overview and the level in use
  for (const v of sets) { if (v.url && v !== sets[0] && v !== sets.at(-1)) continue; const [x, y] = [v.at].flat().length > 1 ? v.at : [v.at, v.at], [n, m] = [v.n].flat().length > 1 ? v.n : [v.n, v.n]; for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) put(v.url ? v.url(i, j) : file(`${v.name}-${i}-${j}`), x + i * v.size, y + j * v.size, v.size); }
}
function setLook(change) {
  Object.assign(look, change); try { localStorage.setItem('jumplook1', JSON.stringify(look)); } catch {}
  for (const b of ['map', 'photo', 'relief']) $('b-' + b).setAttribute('aria-pressed', look.base === b); $('b-steep').setAttribute('aria-pressed', look.steep); $('b-good').setAttribute('aria-pressed', look.good); $('b-side').setAttribute('aria-pressed', !look.solid); $('b-solid').setAttribute('aria-pressed', look.solid);
  if (relief && shape) { pick = -1; stage(); paint(); keys(); }
}
function drawMap() {
  const w = cv.clientWidth, h = cv.clientHeight, d = devicePixelRatio || 1; if (!w) return;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  view.k = clamp(view.k, Math.max(w, h) / SIZE, 14); view.x = clamp(view.x, w - SIZE * view.k, 0); view.y = clamp(view.y, h - SIZE * view.k, 0);
  const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.imageSmoothingQuality = 'high';
  g.drawImage(relief, view.x, view.y, SIZE * view.k, SIZE * view.k);
  if (mapLook() !== 'relief') drawTiles(g, w, h, view.k * d);
  if (detail) {
    const x = view.x + (fine.x0 - fine.s / 2) * view.k, y = view.y + (fine.y0 - fine.s / 2) * view.k, W = fine.w * fine.s * view.k, H = fine.h * fine.s * view.k;
    if (mapLook() === 'relief') g.drawImage(detail, x, y, W, H);
    g.strokeStyle = '#2f2147'; g.lineWidth = 2; g.setLineDash([8, 6]); g.strokeRect(x, y, W, H); g.setLineDash([]);
  }
  if (look.steep) { g.globalAlpha = { map: 0.7, photo: 0.45, relief: 0.6 }[mapLook()]; g.globalCompositeOperation = mapLook() === 'map' ? 'multiply' : 'source-over'; g.drawImage(slopes, view.x, view.y, SIZE * view.k, SIZE * view.k); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
  const text = (s, x, y, big) => { g.font = `600 ${big ? 17 : 15}px Barlow, sans-serif`; g.lineWidth = 4; g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.strokeText(s, x, y); g.fillStyle = '#20152f'; g.fillText(s, x, y); };
  if (mapLook() === 'relief') for (const [name, at] of HILL.marks ?? []) { const [x, y] = toPx(at); g.fillStyle = '#20152f'; g.beginPath(); g.moveTo(x, y - 7); g.lineTo(x + 7, y + 5); g.lineTo(x - 7, y + 5); g.fill(); text(name, x + 11, y + 5); }
  const a = toPx(st.a), b = toPx(st.b);
  if (drawing !== 1) {
    const along = m => { const t = m / prof.len; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    const line = (p, q, c, lw) => { g.strokeStyle = c; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); };
    const din = along(st.drop), far = Math.hypot(din[0] - a[0], din[1] - a[1]) > 24;
    if (drawing !== 2) { line(a, b, '#fff', 8); g.setLineDash([2, 9]); line(a, din, '#20152f', 3); g.setLineDash([]); line(din, b, '#20152f', 4); line(along(st.lip + st.table), along(st.lip + st.table + st.length), '#1d7d46', 8); line(along(st.lip), along(st.lip + st.table), '#c9330f', 8); }
    const flip = b[0] < a[0] ? -1 : 1, lab = (s, p, f) => { g.font = '600 17px Barlow, sans-serif'; text(s, f > 0 ? p[0] + 16 : p[0] - 16 - g.measureText(s).width, p[1] + 6, true); };
    const flat = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]), mid = (s, p, f) => { if (!flat) return lab(s, p, f); g.font = '600 17px Barlow, sans-serif'; text(s, p[0] - g.measureText(s).width / 2, p[1] - 18, true); };
    for (const p of drawing === 2 ? [a] : [a, b]) { g.beginPath(); g.arc(...p, 10, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#c9330f'; g.stroke(); }
    if (drawing !== 2) { g.beginPath(); g.arc(...din, 8, 0, 7); g.fillStyle = '#c9330f'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke(); if (far) mid('Drop-in', din, -flip); }
    lab(far || drawing === 2 ? 'Start' : 'Start and drop-in', a, -flip); if (drawing !== 2) { lab('Finish', b, flip);
      for (const t of Object.values(grips())) {
        g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.moveTo(...t.at); g.lineTo(...t.mid); g.stroke(); g.strokeStyle = t.colour; g.lineWidth = 2.5; g.stroke();
        g.beginPath(); g.roundRect(t.mid[0] - t.w / 2, t.mid[1] - 18, t.w, 36, 18); g.fillStyle = t.colour; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
        g.fillStyle = '#fff'; for (const i of [0, 1]) for (const j of [-1, 0, 1]) { g.beginPath(); g.arc(t.mid[0] - t.w / 2 + 14 + i * 6, t.mid[1] + j * 6, 1.8, 0, 7); g.fill(); }
        g.font = '600 17px Barlow, sans-serif'; g.fillText(t.name, t.mid[0] - t.w / 2 + 28, t.mid[1] + 6);
      } }
  }
  const m = [1000, 500, 200, 100, 50, 20].find(v => v / MPP * view.k < w / 4) || 20, L = m / MPP * view.k;
  g.fillStyle = '#fff'; g.fillRect(w - 72 - L, h - 20, L + 4, 8); g.fillStyle = '#20152f'; g.fillRect(w - 70 - L, h - 18, L, 4); text(m + ' m', w - 62, h - 11);
}
// Handles beside the line for the whole jump and for its landing, so that a finger does not cover the place itself.
let flank = 0; // which side each handle is on; kept while dragging
function grips() {
  const a = toPx(st.a), b = toPx(st.b), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, along = m => [a[0] + (b[0] - a[0]) * m / prof.len, a[1] + (b[1] - a[1]) * m / prof.len];
  let n = [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; if (Math.abs(n[1]) > 0.5 ? n[1] > 0 : n[0] * (b[0] - a[0] || 1) < 0) n = [-n[0], -n[1]]; // jump above the line, or on the side of its other labels
  const make = (name, colour, w, m, s) => { const at = along(m), far = 46 + Math.abs(n[0]) * w * 0.4; return { name, colour, w, at, mid: [at[0] + n[0] * s * far, at[1] + n[1] * s * far] }; };
  const both = s => ({ jump: make('Jump', '#c9330f', 78, st.lip, s), land: make('Landing', '#1d7d46', 100, st.lip + st.table + st.length / 2, -s) });
  const out = o => Object.values(o).filter(t => t.mid[0] < t.w / 2 + 4 || t.mid[0] > cv.clientWidth - t.w / 2 - 4 || t.mid[1] < 84 || t.mid[1] > cv.clientHeight - 44).length;
  if (!hold || hold === 'pan' || !flank) flank = out(both(-1)) < out(both(1)) ? -1 : 1;
  return both(flank);
}
// What a finger at p takes hold of: a handle, the nearest point, or the jump itself.
function holdAt(p) {
  for (const [k, t] of Object.entries(grips())) if (Math.abs(p[0] - t.mid[0]) < t.w / 2 + 6 && Math.abs(p[1] - t.mid[1]) < 24) return k;
  const on = m => toPx(st.a.map((v, i) => v + (st.b[i] - v) * m / prof.len)), d = q => Math.hypot(q[0] - p[0], q[1] - p[1]), far = Math.hypot(on(st.drop)[0] - on(0)[0], on(st.drop)[1] - on(0)[1]) > 24;
  const near = [['a', d(on(0))], ['b', d(on(prof.len))], ...(far ? [['drop', d(on(st.drop))]] : [])].sort((x, y) => x[1] - y[1])[0], E = st.lip + st.table + st.length;
  let bar = [99, 0]; for (let m = st.lip; m <= E; m += 1) { const q = d(on(m)); if (q < bar[0]) bar = [q, m]; }
  if (near[1] < 26 && near[1] <= bar[0] + 8) return near[0];
  return bar[0] < 18 ? bar[1] > st.lip + st.table ? 'land' : 'jump' : 'pan';
}
const onMap = e => e.every(v => v >= 5 && v <= SIZE - 6);
// Moves Finish further away if the jump and its run-out do not fit on the line.
function longer(q) { const v = [0, 1].map(i => q.b[i] - q.a[i]), l = Math.hypot(...v), more = (q.lip + room(q)) / MPP - l; if (more > 0) q.b = q.b.map((m, i) => m + v[i] / l * more); }
// Gives the jump another size where it is. The lip stays; the shape, the drop-in and, if needed, Finish change. Returns what to tell about it.
function resize(name) {
  const { fall, rise, flat, radius, ...dims } = PRESETS[name], lip = st.lip, b = st.b; Object.assign(st, dims, { preset: name, hand: false });
  let t; for (let i = 0; i < 2; i++) { longer(st); if (!onMap(st.b)) st.b = b; readLine(); t = settle(st, rise, radius); Object.assign(st, t.q); }
  if (st.length > dims.length) { st.aim = clamp(Math.round(dims.aim * dims.length / st.length), CTL.aim[1], CTL.aim[2]); Object.assign(t.d, findDrop(st)); st.drop = t.d.drop; } // a long landing does not call for a longer flight
  refresh(); const on = shape.nominal[0] >= st.table && shape.nominal[0] <= st.table + st.length, miss = on ? 0 : t.d.miss, v = kmh(shape.nominal[3]), under = deg(shape.hillSlope);
  if (Math.abs(shape.lip - lip) > 1) return `${name} does not fit below this spot, so it moved ${num(Math.abs(shape.lip - lip), 0)} m up the line.`;
  if (miss < -1) return `Too slow for ${name} here even from Start: ${v ? `${v} km/h at the lip` : 'riders stop before the lip'}. Move Start higher up or the jump further down.`;
  if (miss > 1) return `Too fast for ${name} here even with the shortest in-run, ${v} km/h at the lip. Move the jump up or choose a bigger one.`;
  if (st.length < 8) return `The hill is ${under < 1 ? 'not falling' : `only ${num(under, 0)}°`} under the landing here, so the landing is just ${num(st.length, 0)} m long. Steeper ground below the knuckle gives more.`;
  return `${name}: ${typical()}`;
}
// Moves part of the plan from how it was when taken hold of (g) by d height pixels. Jump: everything together. Landing: nearer or
// further along the line, and sideways the line turns around the lip. Start, Finish: the jump stays as near its place as the line allows.
// Slide: the jump along the line, by d[0] map pixels. The knuckle keeps its height compared with the lip. The drop-in follows to give the
// right speed, unless it was placed by hand (st.hand). Returns false if it cannot go there.
function shift(what, g, d) {
  const s = g.s, len = g.len / MPP, u = [0, 1].map(i => (s.b[i] - s.a[i]) / len), p = [0, 1].map(i => s.a[i] + u[i] * s.lip / MPP), q = structuredClone(s), lo = 5, hi = SIZE - 6;
  if (what === 'slide') q.lip = clamp(s.lip + d[0] * MPP, 10, Math.max(10, g.len - room(s)));
  else if (what === 'jump') { const by = d.map((v, i) => clamp(v, lo - Math.min(s.a[i], s.b[i]), hi - Math.max(s.a[i], s.b[i]))); q.a = s.a.map((v, i) => v + by[i]); q.b = s.b.map((v, i) => v + by[i]); }
  else if (what === 'land') {
    const c = (s.table + s.length / 2) / MPP, v = d.map((m, i) => u[i] * c + m), r = Math.hypot(...v); if (r < 2) return false;
    q.table = +clamp((c + d[0] * u[0] + d[1] * u[1]) * MPP - s.length / 2, CTL.table[1], CTL.table[2]).toFixed(1); q.preset = ''; q.a = p.map((m, i) => m - v[i] / r * s.lip / MPP); q.b = p.map((m, i) => m + v[i] / r * (len - s.lip / MPP));
  } else {
    q[what] = s[what].map((v, i) => clamp(v + d[i], lo, hi)); const v = [0, 1].map(i => q.b[i] - q.a[i]), l = Math.hypot(...v); if (l * MPP < 60) return false;
    q.lip = clamp(((p[0] - q.a[0]) * v[0] + (p[1] - q.a[1]) * v[1]) / l * MPP, 10, Math.max(10, l * MPP - room(q)));
  }
  if (what === 'land') longer(q); if (!onMap(q.a) || !onMap(q.b) || sample(blurred, ...q.a) <= sample(blurred, ...q.b)) return false;
  const old = st, { radius } = PRESETS[q.preset] || {}; st = q; readLine(); const t = settle(q, g.rise, radius); Object.assign(q, t.q); if (s.hand) q.drop = s.drop;
  if (what !== 'b' && what !== 'slide') { longer(q); if (!onMap(q.b)) { st = old; readLine(); return false; } }
  return true;
}
const pts = new Map(); let hold = null, held = null, moved = 0, pinch = 0;
const xy = (e, el) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function zoomAt(f, x = cv.clientWidth / 2, y = cv.clientHeight / 2) { const k = clamp(view.k * f, Math.max(cv.clientWidth, cv.clientHeight) / SIZE, 14); view.x = x - (x - view.x) * k / view.k; view.y = y - (y - view.y) * k / view.k; view.k = k; drawMap(); }
cv.addEventListener('pointerdown', e => {
  const p = xy(e, cv); pts.set(e.pointerId, p); cv.setPointerCapture(e.pointerId); moved = 0;
  if (held && pts.size > 1) letGo();
  const what = pts.size > 1 || drawing ? 'pan' : holdAt(p); hold = what;
  if (hold !== 'pan') { remember(); held = { s: structuredClone(st), len: prof.len, rise: shape.kn - shape.lipY, p }; }
  if (pts.size === 2) { const [q, r] = [...pts.values()]; pinch = Math.hypot(q[0] - r[0], q[1] - r[1]); }
});
cv.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return;
  const p = xy(e, cv), o = pts.get(e.pointerId); pts.set(e.pointerId, p); moved += Math.hypot(p[0] - o[0], p[1] - o[1]);
  if (pts.size === 2) { const [q, r] = [...pts.values()], d = Math.hypot(q[0] - r[0], q[1] - r[1]); if (pinch) zoomAt(d / pinch, (q[0] + r[0]) / 2, (q[1] + r[1]) / 2); pinch = d; return; }
  if (hold === 'pan') { view.x += p[0] - o[0]; view.y += p[1] - o[1]; drawMap(); }
  else if (hold === 'drop') { if (moved <= 4) return; const q = toMap(...p), v = [st.b[0] - st.a[0], st.b[1] - st.a[1]]; st.drop = clamp(((q[0] - st.a[0]) * v[0] + (q[1] - st.a[1]) * v[1]) / Math.hypot(...v) * MPP, 0, prof.len); st.hand = true; refresh(300); tell(); }
  else if (held && moved > 4) { if (shift(hold, held, [(p[0] - held.p[0]) / view.k, (p[1] - held.p[1]) / view.k])) { refresh(300); tell(); } else tip('It cannot go there. Start has to be higher than Finish, and both inside the map.'); }
});
const tell = () => tip(`${hold === 'land' ? `${num(st.table)} m from lip to knuckle, hill under the landing ${num(deg(shape.hillSlope), 0)}°` : hold === 'drop' ? `In-run ${num(shape.lip - shape.drop, 0)} m` : `Hill under the landing ${num(deg(shape.hillSlope), 0)}°`}. ${typical()}`);
function typical() { // where the typical rider ends up, compared with the chosen landing point
  const [x, , fall, v] = shape.nominal, off = x - st.table - st.length * st.aim / 100; if (!(v > 0)) return 'Riders stop before the lip.';
  return `${kmh(v)} km/h at the lip, ` + (x < 0 || x > st.table + st.length ? 'past the landing: too fast' : x < st.table ? `${num(st.table - x)} m short of the knuckle: too slow` : `lands ${num(x - st.table)} m past the knuckle` + (Math.abs(off) > 2 ? `, ${num(Math.abs(off))} m ${off < 0 ? 'before' : 'beyond'} the aim` : '')) + '.';
}
function letGo() {
  held = null; frozen = null; if (moved > 4) { refresh(); tell(); } else undo.pop(); hold = null; paint();
}
const up = e => {
  if (!pts.delete(e.pointerId)) return;
  if (held) letGo();
  else if (drawing && moved < 8 && e.type === 'pointerup') {
    const q = toMap(...xy(e, cv)).map(v => clamp(v, 5, SIZE - 6));
    if (drawing === 1) { remember(); st.a = q; drawing = 2; tip('Now tap where riders finish, further down.'); drawMap(); }
    else if (Math.hypot(q[0] - st.a[0], q[1] - st.a[1]) * MPP < 60) tip('Too close. A jump needs at least 60 m.');
    else { st.b = q; drawing = 0; tip(''); readLine(); placeJump(); refresh(); }
  }
  hold = null; pinch = 0;
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0016), ...xy(e, cv)); }, { passive: false });
const tip = s => { $('tip').textContent = s; };

// ---- 3D view ----
const CAM = { yaw: 0.95, pitch: 0.42, zoom: 1 }, cam = { ...CAM }, box = $('solid'); let viewer, built = null;
const closer = f => { cam.zoom = clamp(cam.zoom * f, 0.5, 5); drawSolid(); };
function drawSolid() {
  if (viewer === undefined) viewer = window.view3d(box);
  if (!viewer) { tip('This browser cannot show 3D.'); return; }
  const s = shape, lip = s.L * DX, kx = st.table, ex = kx + st.length;
  const mode = step + (step === 'ride' && look.good);
  if (built?.shape !== s || built.mode !== mode || built.cloud !== cloud) {
    const a = Math.max(0, s.L - Math.round((s.reach + 10) / DX)), b = Math.min(prof.n, s.L + Math.round((ex + st.runout / 2 + 8) / DX)), skip = Math.ceil((b - a) * COLS / 62000), rows = Math.floor((b - a) / skip) + 1;
    let tall = 0, floor = 1e9; for (let i = a; i <= b; i++) tall = Math.max(tall, surface(i) - prof.y[i]);
    const reach = Math.min(HALF, Math.ceil(Math.max(st.kick, st.width) / 2 + tall + 5)), c0 = (HALF - reach) / CROSS, cols = 2 * reach / CROSS + 1, h = new Float32Array(rows * cols), made = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) section(st, s, a + r * skip, (c, nat, t) => { const q = c - c0; if (q < 0 || q >= cols) return; h[r * cols + q] = t; made[r * cols + q] = t - nat; floor = Math.min(floor, t - st.snow); });
    const WHITE = [1, 1, 1], LILAC = [.74, .67, .86], CUT = [.62, .74, .95], INK = [.13, .08, .19], RED = [.86, .2, .06];
    const top = x => surface(clamp(Math.round((lip + x) / DX), 0, prof.n)) + 0.03, deck = x => x < s.back ? Math.min(top(x), s.deckY + 0.03) : top(x), k = st.kick / 2, w = st.width / 2, edge = (from, to, z, f) => Array.from({ length: Math.max(2, Math.ceil((to - from) / 0.5) + 1) }, (_, i, n = Math.max(1, Math.ceil((to - from) / 0.5))) => { const x = from + (to - from) * i / n; return [x, f(x), z]; });
    const tubes = [-1, 1].flatMap(d => [[edge(-s.reach, 0, d * k, top), .07, INK], [edge(0, ex, d * w, deck), .07, INK]]);
    for (const [x, half, f] of [[0, k, top], [kx, w, top], [ex, w, top]]) tubes.push([[[x, f(x), -half], [x, f(x), half]], .07, INK]);
    const crowd = [];
    if (step === 'ride') for (const i of drawn()) {
      const o = i * FIELDS; if (!(cloud[o + 3] > 0)) continue;
      const good = group(o) === 'good', t = cloud[o] < 0 ? 5 : cloud[o + 1], gap = t < 1 ? 5 : 10, n = Math.ceil(t / gap * 100) + 1, tr = sim.trace(launch(s, cloud[o + 3], cloud[o + 8], cloud[o + 9], cloud[o + 7]), gap, Math.max(2, Math.round(5 / 0.1) + 1)), line = [], way = tan(lateral[i * 3 + 1]), at = (x, y) => [x, y, lateral[i * 3] + x * way];
      for (let q = 0; q < n && q < 51; q++) { const x = tr[q * 2]; if (cloud[o] >= 0 && x > cloud[o] - 0.3 || lip + x > b * DX) break; line.push(at(x, s.lipY + tr[q * 2 + 1])); }
      if (cloud[o] >= 0 && lip + cloud[o] <= b * DX) line.push(at(cloud[o], s.lipY + heightAt(cloud[o])));
      if (line.length > 1) crowd.push([line, .035, good ? INK : RED]);
      if (cloud[o] >= 0 && lip + cloud[o] <= b * DX) { const p = line.at(-1); crowd.push([[p, [p[0], p[1] + .12, p[2]]], .16, good ? INK : RED]); }
    } else if (s.nominal[3] > 0) { // the typical rider's centre line, to the landing or the edge of the model
      const tr = sim.trace(launch(s, s.nominal[3], st.mean[3], st.mean[4], st.mean[2]), 5, 120), line = [];
      for (let i = 0; i < 120; i++) { const x = tr[i * 2]; if (s.nominal[0] >= 0 && x > s.nominal[0] || lip + x > b * DX) break; line.push([x, s.lipY + tr[i * 2 + 1], 0]); }
      if (s.nominal[0] >= 0) line.push([s.nominal[0], top(s.nominal[0]), 0]); if (line.length > 1) tubes.push([line, .13, RED]);
    }
    const pz = k + 1.2, py = deck(s.back + .5); // a person 1.75 m tall on the deck beside the takeoff, for scale
    if (w > k + 1.4) tubes.push([[[s.back + .5, py, pz], [s.back + .5, py + 1.45, pz]], .2, INK], [[[s.back + .5, py + 1.5, pz], [s.back + .5, py + 1.75, pz]], .13, INK]);
    viewer.set({ rows, cols, x: r => (a + r * skip - s.L) * DX, z: q => q * CROSS - reach, h: (r, q) => h[r * cols + q], colour: (r, q) => { const v = made[r * cols + q]; if (v < -.03) return CUT; const f = clamp(v / .3, 0, 1); return LILAC.map((l, i) => l + (WHITE[i] - l) * f); }, floor: floor - .5 }, tubes, crowd);
    const mid = (ex - s.reach) / 2;
    built = { shape: s, mode, cloud, target: [mid, top(mid) - 2.5, 0], size: Math.max(22, ex + s.reach + 6), names: [[[-Math.min(2, s.reach / 2), top(-Math.min(2, s.reach / 2)), -k], `Takeoff ${num(st.kick)} m wide`], [[kx + st.length * .7, top(kx + st.length * .7), w], `Landing ${num(st.width)} m wide`], [[kx, top(kx), -w], 'Knuckle']] };
  }
  viewer.draw({ target: built.target, yaw: cam.yaw, pitch: cam.pitch, dist: built.size * 1.3 / cam.zoom });
  const put = []; // labels, moved up where they would overlap
  for (const [p, t] of built.names) {
    const q = viewer.project(p); if (!q || q[0] < 0 || q[0] > box.clientWidth || q[1] < 0 || q[1] > box.clientHeight) continue;
    const half = t.length * 3.8 + 10, x = clamp(q[0], half, box.clientWidth - half); let y = q[1];
    for (let k = 0; k < 3; k++) for (const o of put) if (Math.abs(o.x - x) < o.half + half && Math.abs(o.y - y) < 28) y = o.y - 28;
    put.push({ x, y, half, t });
  }
  $('names').innerHTML = put.map(o => `<span style="left:${num(o.x)}px;top:${num(o.y)}px">${o.t}</span>`).join('');
}
const fingers = new Map(); let spread = 0;
box.addEventListener('pointerdown', e => { fingers.set(e.pointerId, xy(e, box)); box.setPointerCapture(e.pointerId); spread = 0; tip(''); });
box.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  const p = xy(e, box), o = fingers.get(e.pointerId); fingers.set(e.pointerId, p);
  if (fingers.size > 1) { const [q, r] = [...fingers.values()], d = Math.hypot(q[0] - r[0], q[1] - r[1]); if (spread) closer(d / spread); spread = d; return; }
  cam.yaw += (p[0] - o[0]) * 0.008; cam.pitch = clamp(cam.pitch + (p[1] - o[1]) * 0.006, 0.03, 1.5); drawSolid();
});
for (const n of ['pointerup', 'pointercancel']) box.addEventListener(n, e => { fingers.delete(e.pointerId); spread = 0; });
box.addEventListener('wheel', e => { e.preventDefault(); closer(Math.exp(-e.deltaY * 0.0016)); }, { passive: false });
box.addEventListener('keydown', e => { const m = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, .08], ArrowDown: [0, -.08] }[e.key]; if (!m) return; e.preventDefault(); cam.yaw += m[0]; cam.pitch = clamp(cam.pitch + m[1], 0.03, 1.5); drawSolid(); });

// ---- Side view ----
const svg = $('side'); let sc = null;
const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t))})`, G = [35, 150, 80], Y = [245, 200, 50], RD = [205, 35, 25];
const heat = f => { const t = f / st.limit; return t < 0.7 ? mix(G, Y, clamp(t / 0.7, 0, 1)) : mix(Y, RD, clamp((t - 0.7) / 0.6, 0, 1)); };
const steep = d => d > 25 ? '#c9330f' : d > 18 ? '#ee803c' : d > 10 ? '#facd5a' : '#fff';
const surface = i => i <= shape.L ? shape.run[i] : shape.ground[i - shape.L] + shape.lipY;
const heightAt = x => { const g = shape.ground, t = clamp(x / DX, 0, g.length - 1.001), i = Math.floor(t); return g[i] + (g[i + 1] - g[i]) * (t - i); };
const zoom = { k: 1, mid: 0.5, all: false };
function window_(a, b) {
  if (zoom.all) return [0, prof.len];
  const w = (b - a) / zoom.k, m = clamp(a + (b - a) * zoom.mid, a + w / 2, b - w / 2); return [m - w / 2, m + w / 2]; }
// Each point: name, place, what dragging it by (dx, dy) metres does to the design s, and what to report.
const POINTS = [
  ['Drop-in', s => s.drop - s.lip, (p, s, dx) => { st.drop = clamp(p.drop + dx, 0, s.lip); st.hand = true; }, () => `${num(shape.lip - st.drop)} m in-run, ${kmh(shape.nominal[3])} km/h at the lip`],
  ['Curve starts', s => -s.reach, (p, s, dx) => { let a = Math.max(0, deg(s.slope) + 2), b = 45; for (let i = 0; i < 30; i++) { const m = (a + b) / 2, t = takeoff({ ...p, angle: m }, s.slope, s.lip); if (t.T + t.S > s.reach - dx) a = m; else b = m; } set('angle', a); }, () => `takeoff angle ${num(st.angle)}°`],
  ['Straight part starts', s => -s.S, (p, s, dx) => set('straight', s.S - dx), () => `${num(shape.S)} m straight before the lip`],
  ['Lip', () => 0, (p, s, dx, dy) => { const lip = clamp(p.lip + dx, 10, p.lip + p.table - 2); set('lip', lip); set('table', p.table + p.lip - st.lip); set('height', p.height + dy - (st.lip - p.lip) * s.slope); set('step', p.step + (st.height - p.height) + (st.lip - p.lip) * s.slope); }, () => `${num(st.height, 2)} m high, ${num(st.table)} m to the knuckle`],
  ['Deck starts', s => s.back, (p, s, dx, dy) => { set('back', s.back + dx); set('step', p.step - dy); }, () => `${num(st.step, 2)} m below the lip`],
  ['Knuckle', () => st.table, (p, s, dx, dy) => { set('table', Math.min(p.table + dx, p.table + p.length - 4)); const m = s.lip + p.table, to = s.lip + st.table; set('knuckle', p.knuckle + dy + base(p, m) - base(p, to)); set('length', p.length + p.table - st.table); }, () => `${num(st.table)} m from the lip, ${num(st.knuckle, 2)} m above the hill`],
  ['Knuckle rounding', s => s.bent ? st.table - s.round : st.table + s.round / 2, (p, s, dx) => set('round', s.bent ? s.round - dx : s.round + 2 * dx), () => `${num(shape.round)} m long`],
  ['Landing ends', () => st.table + st.length, (p, s, dx) => put('length', p.length + dx), () => even(st) ? `${num(st.length)} m long, target impact ${num(st.efh, 2)} m` : `${num(st.length)} m long, ${num(deg(shape.fall))}° steep`],
  ['Run-out ends', () => st.table + st.length + st.runout / 2, (p, s, dx) => set('runout', p.runout + 2 * dx), () => `${num(st.runout)} m curve onto the hill`],
  ['Force peak', s => -s.S - s.T * (1 - st.peak / 100), (p, s, dx) => set('peak', peakAt(p, s, s.S + s.T * (1 - p.peak / 100) - dx)), () => `${num(shape.S + shape.T * (1 - st.peak / 100))} m before the lip, ${num(shape.nominal[4])} g`],
];
const spot = i => { const x = POINTS[i][1](shape), y = i === 5 ? shape.kn : x <= 0 ? shape.run[Math.max(0, Math.round((shape.lip + x) / DX))] : shape.top(x); return [(shape.lip + x - sc.x0) * sc.k, (sc.hi - y) * sc.k]; };
const MAIN = [0, 3, 5, 7], shown = i => (!zoom.all || MAIN.includes(i)) && (i !== 9 || st.curve === 'peak'); // the whole line shows only the main points
function nearest(p, far = 28) { let best = -1; if (step === 'jump') POINTS.forEach((_, i) => { if (!shown(i)) return; const q = spot(i), d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < far) { far = d; best = i; } }); return best; }
function slopeTip(p) {
  const m = clamp(p[0] / sc.k + sc.x0, 0.5, prof.len - 0.5), i = Math.round(m / DX), a = Math.max(0, i - 1), b = Math.min(prof.n, i + 1), f = g => { const d = deg((g(a) - g(b)) / ((b - a) * DX)); return `${num(Math.abs(d))}° ${d < 0 ? 'up' : 'down'}`; };
  tip(step === 'slope' ? `${num(m, 0)} m from the start: ${f(q => prof.y[q])}` : `Hill ${f(q => prof.y[q])}, snow surface ${f(surface)}`);
}
// The same handles in the view of the whole slope. Here everything moves along the line.
function tabs() {
  const y = m => (sc.hi - prof.y[Math.min(prof.n, Math.round(m / DX))] - st.snow) * sc.k, W = svg.clientWidth, H = (sc.y[1] - sc.y[0]) * sc.k;
  const make = (name, colour, w, m, up) => { const at = [(m - sc.x0) * sc.k, y(m)]; return { name, colour, w, at, mid: [clamp(at[0], w / 2 + 3, W - w / 2 - 3), clamp(at[1] + up, 21, H - 42)] }; };
  const t = { drop: make('Drop-in', '#2f2147', 98, shape.drop, 44), slide: make('Jump', '#c9330f', 78, shape.lip, -54), land: make('Landing', '#1d7d46', 100, shape.lip + st.table + st.length / 2, 44) };
  if (Math.abs(t.land.mid[0] - t.drop.mid[0]) < 104 && Math.abs(t.land.mid[1] - t.drop.mid[1]) < 42) t.land.mid[1] = Math.min(t.drop.mid[1] + 42, H - 42);
  return t;
}
function tabAt(p) {
  let far = 24, best = null; for (const [k, t] of Object.entries(tabs())) { if (Math.abs(p[0] - t.mid[0]) < t.w / 2 + 4 && Math.abs(p[1] - t.mid[1]) < 22) return k; const d = Math.hypot(p[0] - t.at[0], p[1] - t.at[1]); if (d < far) { far = d; best = k; } }
  return best;
}
const report = i => tip(`${POINTS[i][0]}: ${POINTS[i][3]()}`);
function drawSide() {
  const W = svg.clientWidth; if (!W) return;
  $('whole-run').textContent = zoom.all ? 'Show the jump only' : 'Show the whole in-run';
  const s = shape, lip = s.L * DX, all = step === 'slope';
  const rg = frozen || (all ? [0, prof.len] : window_(Math.max(0, lip - Math.max(s.reach, 8) - 6), Math.min(prof.len, lip + st.table + st.length + Math.max(8, st.runout / 2) + 4)));
  const k = W / (rg[1] - rg[0]), i0 = Math.floor(rg[0] / DX), i1 = Math.min(prof.n, Math.ceil(rg[1] / DX));
  let hi = -1e9, lo = 1e9; for (let i = i0; i <= i1; i++) { hi = Math.max(hi, surface(i)); lo = Math.min(lo, prof.y[i]); }
  hi = Math.max(hi + (all ? 0 : 1), all ? -1e9 : s.lipY + 5) + (all ? 70 : W < 640 ? step === 'ride' ? 126 : 76 : 30) / k; lo -= (all ? W < 640 ? 150 : 96 : 84) / k;
  if (frozen?.y) [lo, hi] = frozen.y;
  const H = clamp((hi - lo) * k, 200, 640); sc = { k, x0: rg[0], hi, rg, y: [lo, hi] };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px';
  const X = m => num((m - rg[0]) * k), Yy = h => num((hi - h) * k), path = (f, a, b) => { let d = ''; for (let i = a; i <= b; i++) d += (i > a ? 'L' : 'M') + X(i * DX) + ' ' + Yy(f(i)); return d; };
  const txt = (x, y, t, a = 'start', c = '#20152f', extra = '') => `<text x="${x}" y="${y}" text-anchor="${a}" fill="${c}" font-size="15" font-weight="600" ${extra}>${t}</text>`;
  let h = `<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#a994d6"/><stop offset="1" stop-color="#f6c9c4"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  const close = b => `L${X(b * DX)} ${H}L${X(i0 * DX)} ${H}Z`;
  if (!all) h += `<path d="${path(surface, i0, i1)}${close(i1)}" fill="#fff"/>`;
  h += `<path d="${path(i => prof.y[i] + st.snow, i0, i1)}${close(i1)}" fill="#cdbfe0"/><path d="${path(i => prof.y[i], i0, i1)}${close(i1)}" fill="#3a2a57"/>`;
  if (all) h += `<path d="${path(surface, Math.max(0, Math.round((s.lip - s.reach) / DX)), Math.min(prof.n, Math.round((s.lip + st.table + st.length + st.runout / 2) / DX)))}" stroke="#20152f" stroke-width="2" fill="#ffffffb3"/>`; // the finished jump
  // The hill's own slope: a coloured band, with angles above it, or in the ground when a jump is on top.
  const lift = all ? st.snow : 0;
  for (let i = i0; i < i1; i += 5 / DX) { const j = Math.min(i + 5 / DX, i1), d = deg((prof.y[i] - prof.y[j]) / ((j - i) * DX)); h += `<path d="${path(q => prof.y[q] + lift, i, j)}" stroke="${steep(d)}" stroke-width="${all ? 6 : 4}" fill="none"/>`; }
  const gap = Math.max(5, Math.ceil(64 / k / 5) * 5);
  for (let m = Math.ceil(rg[0] / gap) * gap + gap / 2; m + gap / 3 <= rg[1]; m += gap) { const i = Math.min(prof.n, Math.round(m / DX)), a = Math.max(0, i - 5 / DX), b = Math.min(prof.n, i + 5 / DX); h += txt(X(m), +Yy(prof.y[i] + lift) + (all ? -14 : 22), Math.round(deg((prof.y[a] - prof.y[b]) / ((b - a) * DX))) + '°', 'middle', all ? '#20152f' : '#fff'); }
  if (all) {
    for (const t of Object.values(tabs())) h += `<path d="M${t.at}L${t.mid}" stroke="#fff" stroke-width="3"/><circle cx="${t.at[0]}" cy="${t.at[1]}" r="7" fill="${t.colour}" stroke="#fff" stroke-width="3"/><rect x="${t.mid[0] - t.w / 2}" y="${t.mid[1] - 18}" width="${t.w}" height="36" rx="18" fill="${t.colour}" stroke="#fff" stroke-width="2.5"/>${[0, 1].map(i => [-1, 0, 1].map(j => `<circle cx="${t.mid[0] - t.w / 2 + 14 + i * 6}" cy="${t.mid[1] + j * 6}" r="1.8" fill="#fff"/>`).join('')).join('')}` + txt(t.mid[0] - t.w / 2 + 28, t.mid[1] + 5, t.name, 'start', '#fff');
    h += txt(12, H - 12, 'Start', 'start', '#fff') + txt(W - 12, H - 12, `${whole(prof.len)} m`, 'end', '#fff');
  } else {
    if (step === 'ride') {
      const last = lip + st.table + st.length + 14;
      for (const r of drawn()) {
        const o = r * FIELDS; if (!(cloud[o + 3] > 0)) continue;
        const good = group(o) === 'good', t = cloud[o] < 0 ? 5 : cloud[o + 1], n = Math.ceil(t / 0.05) + 1, tr = sim.trace(launch(s, cloud[o + 3], cloud[o + 8], cloud[o + 9], cloud[o + 7]), 5, n);
        let d = ''; for (let i = 0; i < n; i++) { let px = tr[i * 2], py = tr[i * 2 + 1]; if (cloud[o] >= 0 && px > cloud[o]) { px = cloud[o]; py = heightAt(px); } if (lip + px > last + 4) break; d += (i ? 'L' : 'M') + X(lip + px) + ' ' + Yy(s.lipY + py); }
        h += `<path d="${d}" fill="none" stroke="${good ? '#2f2147' : '#c9330f'}" stroke-width="${r === pick ? 4 : 1.2}" opacity="${r === pick ? 1 : good ? .38 : .6}"/>`;
      }
      for (let q = 1; q < sweep.length; q++) { const a = sweep[q - 1], b = sweep[q]; if (b[1] - a[1] > 3 || b[1] <= a[1]) continue; const at = x => heightAt(x) + s.lipY; if (Math.floor(a[1] / st.table) + Math.floor(b[1] / st.table) === 1) continue; h += `<path d="M${X(lip + a[1])} ${Yy(at(a[1]))}L${X(lip + b[1])} ${Yy(at(b[1]))}" stroke="${heat(b[2])}" stroke-width="9"/>`; }
    }
    const kx = lip + st.table, ex = kx + st.length, by = H - 30, seg = (a, b, t, short) => {
      const x0 = Math.max(6, +X(a)), x1 = Math.min(W - 6, +X(b)); if (x1 - x0 < 34) return;
      h += `<path d="M${x0} ${by - 5}v10M${x1} ${by - 5}v10M${x0} ${by}H${x1}" stroke="#fff" fill="none"/>` + txt((x0 + x1) / 2, by + 20, x1 - x0 > t.length * 7.4 ? t : short, 'middle', '#fff');
    };
    for (const [m, y] of [[lip, s.lipY], [kx, s.kn], [ex, surface(Math.min(prof.n, Math.round(ex / DX)))]]) h += `<path d="M${X(m)} ${+Yy(y) + 14}V${by - 8}" stroke="#fff" stroke-dasharray="2 5" opacity=".7"/>`;
    h += `<rect y="${by - 12}" width="${W}" height="42" fill="#3a2a57"/>`;
    const tilt = deg(s.deck);
    seg(lip - s.reach, lip, `Takeoff ${num(st.angle)}° up, peak ${num(s.nominal[4])} g`, `${num(st.angle, 0)}°, ${num(s.nominal[4])} g`);
    seg(lip, kx, W > 900 && !zoom.all ? `${num(st.table)} m, deck ${Math.abs(tilt) < 0.25 ? 'level' : `${num(Math.abs(tilt))}° ${tilt > 0 ? 'up' : 'down'}`}` : `Lip to knuckle ${num(st.table)} m`, num(st.table) + ' m'); if (s.bent?.cap) { const c = kx + s.bent.cap, d = `${num(deg(s.from), 0)}–${num(deg(s.fall), 0)}°`; seg(kx, c, `Curve ${num(s.bent.cap)} m, ${d}`, num(s.bent.cap, 0) + ' m'); seg(c, ex, `Straight ${num(ex - c)} m at ${num(deg(s.fall))}°`, `${num(ex - c, 0)} m, ${num(deg(s.fall), 0)}°`); }
    else seg(kx, ex, `Landing ${num(st.length)} m at ${s.bent ? num(deg(s.from), 0) + '–' + num(deg(s.fall), 0) : num(deg(s.fall))}°`, `${num(st.length, 0)} m, ${s.bent ? num(deg(s.from), 0) + '–' : ''}${num(deg(s.fall), 0)}°`);
    if (step === 'jump') {
      if (s.bent) { const [a, b] = steady(s); let d = ''; for (let x = a; x < b + DX; x += DX) d += (d ? 'L' : 'M') + X(lip + Math.min(x, b)) + ' ' + Yy(s.top(Math.min(x, b))); if (b > a) h += `<path d="${d}" fill="none" stroke="#1f8a4c" stroke-width="6" pointer-events="none"/>`; }
      const v = s.nominal[3];
      if (v > 0) { const tr = sim.trace(launch(s, v, st.mean[3], st.mean[4], st.mean[2]), 5, 120); let d = ''; for (let i = 0; i < 120; i++) { const px = tr[i * 2]; if (s.nominal[0] >= 0 && px > s.nominal[0] || lip + px > rg[1]) break; d += (i ? 'L' : 'M') + X(lip + px) + ' ' + Yy(s.lipY + tr[i * 2 + 1]); } h += `<path d="${d}" fill="none" stroke="#2f2147" stroke-width="3" stroke-dasharray="7 6" pointer-events="none"/>`; }
      if (st.round > 0.5) h += `<path d="M${X(lip + s.back)} ${Yy(s.deckY)}L${X(lip + s.turn)} ${Yy(s.deckY + s.deck * (s.turn - s.back))}L${X(kx)} ${Yy(s.kn)}${s.bent ? '' : `L${X(ex)} ${Yy(s.kn - s.fall * st.length)}`}" fill="none" stroke="#2f2147" opacity=".35"/>`;
      POINTS.forEach((_, i) => { if (!shown(i)) return; const [x, y] = spot(i), big = MAIN.includes(i); h += `<circle data-h="${i}" cx="${num(x)}" cy="${num(y)}" r="${i === picked ? 11 : big ? 9 : 6.5}" fill="${i === picked ? '#c9330f' : '#fff'}" stroke="${i === picked ? '#fff' : '#c9330f'}" stroke-width="${big ? 4 : 3}" style="cursor:move"/>`; });
    }
  }
  svg.innerHTML = h;
}
let grab = null, picked = -1, refit = false; // refit: the map was hidden when another line was opened
svg.addEventListener('pointerdown', e => {
  if (step === 'map') return;
  if (step === 'slope') {
    const p = xy(e, svg), what = !held && tabAt(p); if (!what) return; e.preventDefault(); svg.setPointerCapture(e.pointerId); remember(); moved = 0; hold = what;
    held = { s: structuredClone(st), len: prof.len, rise: shape.kn - shape.lipY, p, id: e.pointerId }; frozen = Object.assign([...sc.rg], { y: sc.y }); return;
  }
  const p = xy(e, svg), i = nearest(p);
  if (i >= 0) { e.preventDefault(); remember(); grab = { i, p, s: { ...st }, g: shape }; picked = i; frozen = Object.assign([...sc.rg], { y: sc.y }); drawSide(); report(i); }
  else if (zoom.k > 1) grab = { p, mid: zoom.mid };
  if (grab) svg.setPointerCapture(e.pointerId);
});
svg.addEventListener('touchstart', e => { const t = e.touches[0]; if (nearest(xy(t, svg)) >= 0 || step === 'slope' && tabAt(xy(t, svg))) e.preventDefault(); }, { passive: false });
svg.addEventListener('pointermove', e => {
  const p = xy(e, svg);
  if (held) {
    if (e.pointerId !== held.id) return; const m = (p[0] - held.p[0]) / sc.k, { s } = held; moved = Math.max(moved, Math.abs(p[0] - held.p[0])); if (moved <= 4) return;
    if (hold === 'drop') { st.drop = clamp(s.drop + m, 0, shape.lip); st.hand = true; }
    else if (!shift(hold, held, hold === 'slide' ? [m / MPP, 0] : [0, 1].map(i => (s.b[i] - s.a[i]) / held.len * m))) return tip('It cannot go there.');
    refresh(300); tell(); return;
  }
  if (grab && grab.s) {
    Object.assign(st, grab.s); POINTS[grab.i][2](grab.s, grab.g, (p[0] - grab.p[0]) / sc.k, (grab.p[1] - p[1]) / sc.k);
    st.preset = ''; refresh(300); report(grab.i); return;
  }
  if (grab) { zoom.mid = clamp(grab.mid - (p[0] - grab.p[0]) / svg.clientWidth / zoom.k, 0.5 / zoom.k, 1 - 0.5 / zoom.k); drawSide(); return; }
  if (step === 'jump' && e.pointerType === 'mouse') { const i = nearest(p, 16); if (i !== picked) { picked = i; if (i >= 0) report(i); drawSide(); } if (i < 0) slopeTip(p); return; }
  if (step === 'slope') { slopeTip(p); return; }
  if (step !== 'ride') return;
  const m = p[0] / sc.k + sc.x0 - shape.lip; let best = 1.5, was = pick; pick = -1;
  for (const r of drawn()) { const d = Math.abs(cloud[r * FIELDS] - m); if (cloud[r * FIELDS] >= 0 && d < best) { best = d; pick = r; } }
  if (pick !== was) { const o = pick * FIELDS; tip(pick < 0 ? '' : `This rider: ${kmh(cloud[o + 3])} km/h at the lip, lands ${num(cloud[o])} m out, ${num(Math.abs(lateral[pick * 3 + 2]))} m to the ${lateral[pick * 3 + 2] < 0 ? 'left' : 'right'}, impact like a ${num(cloud[o + 2])} m drop`); drawSide(); }
});
svg.addEventListener('pointerleave', () => { if (!grab && !held && (step === 'jump' || step === 'slope')) { picked = -1; tip(''); drawSide(); }
  if (!grab && pick >= 0) { pick = -1; tip(''); drawSide(); } });
const drop = e => { if (held && e.pointerId === held.id) return letGo(); if (!grab) return; const i = grab.s ? grab.i : -1; grab = null; frozen = null; if (i >= 0) { refresh(); report(i); } };
svg.addEventListener('pointerup', drop); svg.addEventListener('pointercancel', drop);

// ---- Controls and state ----
// name, lowest, highest, step, unit, decimals
const CTL = {
  smooth: ['Smoothing of the imported ground', .5, 4, .1, 'm', 1],
  snow: ['Snow already there', 0, 1.5, .05, 'm', 2],
  height: ['Lip height above the hill', .3, 8, .05, 'm', 2], angle: ['Takeoff angle', 0, 45, .5, '°', 1], straight: ['Straight part before the lip', 0, 6, .1, 'm', 1], aim: ['Typical landing point, down the landing', 5, 90, 1, '%', 0], inrun: ['In-run length', 5, 400, .25, 'm', 2], lip: ['Jump position on the line', 10, 400, .25, 'm', 2],
  peak: ['Where the force peaks, along the curve', 10, 95, 1, '%', 0], left: ['Curve force left at its end, of the peak', 0, 100, 5, '%', 0],
  back: ['Lip to deck start', .25, 5, .25, 'm', 2], step: ['Deck start below the lip', 0, 4, .05, 'm', 2], table: ['Lip to knuckle', 2, 35, .1, 'm', 1], knuckle: ['Knuckle height above the hill', .2, 18, .05, 'm', 2], round: ['Knuckle rounding', 0, 12, .1, 'm', 1],
  land: ['Landing angle', 5, 45, .5, '°', 1], length: ['Landing length', 4, 60, .1, 'm', 1], runout: ['Run-out curve', 0, 40, .5, 'm', 1], kick: ['Takeoff width', 2, 15, .5, 'm', 1], width: ['Tabletop and landing width', 2, 25, .5, 'm', 1],
  efh: ['Target impact, as a fall height', .1, 2, .05, 'm', 2],
  limit: ['Hardest landing you accept', .2, 5, .05, 'm', 2], load: ['Highest load in the takeoff curve', 1.2, 5, .1, 'g', 1], steep: ['Steepest landing you would build', 20, 50, .5, '°', 1],
};
const getv = k => k === 'land' ? deg(shape.fall) : k === 'inrun' ? shape.lip - st.drop : st[k];
const set = (k, v) => { const [, a, b, , , d] = CTL[k]; st[k] = +clamp(v, a, b).toFixed(d); };
// Landing angle and length share one degree of freedom: the landing always ends on the hill.
const put = (k, v) => { if (k === 'land') st.length = clamp(lengthFor(st, v), 4, 60); else if (k === 'length' && even(st)) st.knuckle = knuckleFor(st, v); else if (k === 'inrun') { st.drop = Math.max(0, shape.lip - v); st.hand = true; } else set(k, v); };
const ctl = (k, at = '') => { const [name, a, b, s, u] = CTL[k], q = `data-k="${k}" min="${a}" max="${b}"`; return `<div class="ctl"><label for="n-${k}${at}">${name}</label><span><input id="n-${k}${at}" type="number" step="any" ${q}>${u}</span><input id="i-${k}${at}" type="range" step="${s}" ${q} aria-label="${name}"></div>`; };
function remember() { const j = JSON.stringify(st); if (undo.at(-1) !== j) undo.push(j); if (undo.length > 50) undo.shift(); }
const pack = () => ({ st, step });
// The plan is kept twice: as the latest, and as this hill's own.
function keep() { if (!HILL) return; try { const t = JSON.stringify(pack()); localStorage.setItem('jumpplan1', t); localStorage.setItem('jumpplan1:' + st.place, t); } catch {} window.claude?.hot?.snapshot?.(pack); }
const keptPlan = place => { try { return JSON.parse(localStorage.getItem('jumpplan1' + (place ? ':' + place : ''))); } catch { return null; } };
// ---- Saved designs: a list in localStorage, newest first. Each is { name, hill, time, st }. ----
const designs = () => { try { const a = JSON.parse(localStorage.getItem('jumpdesigns1')); return Array.isArray(a) ? a.filter(d => d?.st && typeof d.name === 'string') : []; } catch { return []; } };
const putDesigns = a => { try { localStorage.setItem('jumpdesigns1', JSON.stringify(a)); return true; } catch { return false; } };
const said = t => { $('saved-msg').textContent = t; };
function showDesigns() {
  const box = $('designs'); box.replaceChildren();
  for (const d of designs()) {
    const row = document.createElement('li'), text = document.createElement('span'), small = document.createElement('small'), make = (label, f) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.setAttribute('aria-label', `${label} ${d.name}`); b.onclick = () => f(b); return b; };
    text.textContent = d.name; small.textContent = `${d.hill}, ${new Date(d.time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`; text.append(small);
    row.append(text, make('Open', () => openDesign(d.st, d.name, d.hill)), make('Delete', b => {
      if (b.dataset.sure) { putDesigns(designs().filter(q => q.time !== d.time || q.name !== d.name)); showDesigns(); said(`${d.name} deleted.`); return; }
      b.dataset.sure = 1; b.textContent = 'Tap again to delete'; setTimeout(() => { delete b.dataset.sure; b.textContent = 'Delete'; }, 4000);
    }));
    box.append(row);
  }
}
function saveDesign() {
  const name = $('design-name').value.trim().slice(0, 60) || `${HILL.name} ${num(st.table, 0)} m`, all = designs(), old = all.some(d => d.name === name && d.hill === HILL.name);
  const ok = putDesigns([{ name, hill: HILL.name, time: Date.now(), st: structuredClone(st) }, ...all.filter(d => d.name !== name || d.hill !== HILL.name)]);
  showDesigns(); said(!ok ? 'This browser did not let the page save. Use Copy this plan instead.' : old ? `${name} updated.` : `${name} saved.`);
}
// Opens a saved or pasted design, on its own hill.
async function openDesign(plan, name, hill) {
  const place = plan?.place, known = place === 'own' ? mine && (!hill || mine.name === hill) : HILLS.some(h => h.place === place) || finland.is(place);
  if (!known) { said(place === 'own' ? `Open the terrain file${hill ? ` for ${hill}` : ''} first, under Choose the hill.` : 'This is not a plan from this page.'); return false; }
  if (place === HILL.place) { const next = upgrade({ st: structuredClone(plan) }); if (!next) { said('This plan is incomplete.'); return false; } remember(); delete next.fresh; st = next; drawing = 0; fillAsm(); refresh(); if (cv.clientWidth) { fitLine(); drawMap(); } else refit = true; }
  else if (!await changeHill(place, { st: structuredClone(plan) }, hill)) { said('The ground of this design could not be opened. It needs a connection, and a copy of this page that may fetch maps.'); return false; }
  $('design-name').value = name ?? ''; said(`${name ?? 'Plan'} opened.`); return true;
}
// ---- Imported ground. It stays in this browser: in memory, and in IndexedDB for the next visit. ----
const pc2 = v => v > 0.995 ? 'All' : `${Math.round(v * 100)}%`;
function store(mode, f) {
  return new Promise(done => {
    try {
      const o = indexedDB.open('jumpterrain', 1); o.onupgradeneeded = () => o.result.createObjectStore('ground'); o.onerror = o.onblocked = () => done(null);
      o.onsuccess = () => { const t = o.result.transaction('ground', mode), r = f(t.objectStore('ground')); t.oncomplete = () => { o.result.close(); done({ value: r.result }); }; t.onerror = t.onabort = () => { o.result.close(); done(null); }; };
    } catch { done(null); }
  });
}
function showHill(error = '') {
  const own = HILL.own; document.title = `${HILL.name}: jump planner`; $('where').textContent = HILL.name; $('hill-msg').textContent = error; $('b-map').hidden = $('b-photo').hidden = $('ground').hidden = !!own;
  $('hill').innerHTML = HILLS.map(h => `<option value="${h.place}">${h.name}</option>`).join('') + (mine ? '<option value="own"></option>' : ''); if (mine) $('hill').lastChild.textContent = mine.name; for (const p of finland.listed()) $('hill').add(new Option(p.name, p.place)); if (HILL.live && $('hill').querySelector(`[value="${HILL.place}"]`) === null) $('hill').add(new Option(HILL.name, HILL.place)); $('hill').value = HILL.place;
  $('b-relief').setAttribute('aria-pressed', mapLook() === 'relief'); cv.setAttribute('aria-label', `Map of ${HILL.name} with the chosen line`);
  const f = own && fine.info; $('hill-info').innerHTML = f ? li([`${f.kind}, ${num(f.area / 1e4, 1)} ha at ${num(f.step, 1)} m spacing`, ...(prof.fine > 0.995 ? [] : [[`Only ${pc2(prof.fine)} of the line is inside the file. The rest of the ground is a guess.`]]), ...(HILL.cut ? ['The file is larger than 2 km, so only the 2 km in the middle is used.'] : []), ...(f.warn ? [[f.warn]] : []), ...(HILL.lost ? [['Too large to keep in this browser. Open it again next time.']] : [])]) : '';
}
let mine = null, turn = 0; // the visitor's own hill, if any; and the latest request to open one
const script = src => new Promise((ok, no) => { const e = document.createElement('script'); e.src = src; e.onload = ok; e.onerror = () => no(Error('Could not load ' + src)); document.head.append(e); });
// Opens a hill with a plan for it: the given one, else the one kept in this browser, else the hill's example.
async function openHill(place, plan = keptPlan(place), name) {
  const now = ++turn; let next, ground, had;
  if (finland.is(place)) { const got = await finland.load(place, name ?? finland.listed().find(p => p.place === place)?.name, store, SIZE, MPP); next = got.hill; ground = got.survey; had = (await store('readonly', s => s.get(place)))?.value ?? null; if (now === turn) finland.remember(place, next.name); }
  else if (place === 'own') { next = { ...mine, own: true, place: 'own' }; ground = mine.survey; had = mine.fine; }
  else {
    if (!(LOADED[place])) { await script(`hills/${place}.js`); LOADED[place] = window.HILL; }
    next = LOADED[place];
    const got = await Promise.all([loadHill(next), Promise.race([store('readonly', s => s.get(place)), new Promise(r => setTimeout(r, 1500))])]); ground = got[0]; had = got[1]?.value ?? null;
  }
  if (now !== turn) return; // another hill was chosen meanwhile
  HILL = next; survey = ground; fine = had; undo = []; images.clear(); pick = -1; drawing = 0; frozen = null; zoom.all = false; zoom.k = 1; zoom.mid = 0.5;
  layGround();
  START = { ...BLANK, a: [450, 500], b: [550, 500], place, ...structuredClone(HILL.plan ?? {}) };
  const ready = upgrade(plan); st = ready ?? structuredClone(START);
  if (!ready && !HILL.plan) { if (!findLine((x, y) => !HILL.own || patch(x, y, 'blend') > 127)) tip('No good line was found by itself. Draw one.'); START = structuredClone(st); }
  readLine(); if (ready?.fresh) { delete st.fresh; placeJump(); } fillAsm(); compute();
}
// Looks for a line where a medium jump works: straight down, 10 to 20 degrees on average, inside the allowed area.
function findLine(allowed) {
  let r = 7; const rnd = () => (r = r * 48271 % 2147483647) / 2147483647, all = [];
  for (let k = 0; k < 6000; k++) {
    const x = 15 + rnd() * (SIZE - 30), y = 15 + rnd() * (SIZE - 30); if (!allowed(x, y)) continue;
    const gx = sample(blurred, x + 8, y) - sample(blurred, x - 8, y), gy = sample(blurred, x, y + 8) - sample(blurred, x, y - 8), g = Math.hypot(gx, gy); if (g < 2) continue;
    for (const len of [115, 90, 65]) {
      const b = [x - gx / g * len, y - gy / g * len]; if (!b.every(v => v > 8 && v < SIZE - 8)) continue;
      let ok = true, rough = 0; const h = t => sample(blurred, x + (b[0] - x) * t, y + (b[1] - y) * t), drop = h(0) - h(1);
      for (let t = 0.05; t <= 1.001 && ok; t += 0.05) { for (const side of [-6, 0, 6]) ok &&= allowed(x + (b[0] - x) * t - gy / g * side, y + (b[1] - y) * t + gx / g * side); if (h(t) > h(t - 0.05)) rough++; }
      const angle = deg(drop / len / MPP); if (ok && angle > 8 && angle < 24) { all.push([Math.abs(angle - 14) + rough * 2 + (115 - len) / 15, [x, y], b]); break; }
    }
  }
  all.sort((p, q) => p[0] - q[0]); let first = null;
  for (const [, a, b] of all.slice(0, 12)) { Object.assign(st, { a, b, preset: 'Medium' }); readLine(); shape = null; if (placeJump()) { const t = build(st); if (sim.cloud(t.ride, t.ground, inputs(st, true), 1, 1)[4] <= st.load) return true; } first ??= structuredClone(st); }
  if (first) st = first; return false;
}
const LOADED = {};
async function changeHill(place, plan, name) {
  let ok = true;
  $('hill').disabled = true;
  try { await openHill(place, plan, name); setLook({}); refresh(); if (cv.clientWidth) { fitLine(); drawMap(); } else refit = true; showHill(); } catch (e) { console.error(e); $('hill').value = HILL.place; $('hill-msg').textContent = e.plain ? e.message : 'This hill could not be opened. Try again.'; ok = false; }
  $('hill').disabled = false; return ok;
}
async function ownHill(file) {
  $('own-pick').disabled = true;
  try {
    const got = await readHill(file, SIZE, MPP, t => { $('hill-msg').textContent = t + '…'; });
    mine = { ...got, name: file.name.replace(/\.[^.]+$/, '') || file.name }; mine.fine.id = Date.now();
    const kept = await store('readwrite', s => s.put(mine, 'own')); if (!kept) mine.lost = true;
    await changeHill('own', null);
  } catch (e) { if (!e.plain) console.error(e); showHill(e.plain ? e.message : 'The planner could not read this file. It may be damaged or too large for this device.'); }
  $('own-pick').disabled = false;
}
function showGround(error = '') {
  if (HILL.own) return showHill(error);
  const f = fine?.info; $('ground-off').hidden = $('smooth').hidden = !f; $('ground-msg').textContent = error; $('ground-pick').textContent = f ? 'Choose another file' : 'Import a terrain file';
  $('ground-info').innerHTML = f ? li([`<b></b>${f.kind}, ${f.system}`, `${num(f.area / 1e4, 1)} ha at ${num(f.step, 1)} m spacing`, `Raised by ${num(-f.shift, 2)} m to match the survey heights`.replace('Raised by -', 'Lowered by '), `Half of it is within ${num(f.typical, 2)} m of the survey, 95% within ${num(f.wide, 2)} m`, `${pc2(prof.fine)} of the current line is on it`, ...(f.warn ? [[f.warn]] : []), ...(f.wide > 2 ? [['This differs a lot from the survey. Check that the file is bare ground, without snow or trees.']] : []), ...(fine.lost ? [['Too large to keep in this browser. Import it again next time.']] : [])]) : '';
  if (f) $('ground-info').querySelector('b').textContent = f.name + ': ';
}
async function useGround(file) {
  $('ground-pick').disabled = true;
  try {
    const got = await readTerrain(file, { corner: HILL.corner, metres: MPP, size: SIZE, ground: (x, y) => sample(survey, x, y) }, t => { $('ground-msg').textContent = t + '…'; });
    fine = { ...got, id: Date.now() }; layGround(); setLook({ base: 'relief' }); refresh(); drawMap();
    if (!await store('readwrite', s => s.put(fine, HILL.place))) fine.lost = true;
    showGround();
  } catch (e) { if (!e.plain) console.error(e); showGround(e.plain ? e.message : 'The planner could not read this file. It may be damaged or too large for this device.'); }
  $('ground-pick').disabled = false;
}
function refresh(n = 5000) {
  pick = -1; if (!drawing) tip('');
  compute(n); show();
  if (n === 5000) keep();
}
function keys() {
  const key = a => a.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('');
  const hills = [['#facd5a', '10–18°'], ['#ee803c', '18–25°'], ['#c9330f', 'over 25°']];
  $('keys').innerHTML = key({ map: [...(look.steep ? hills : [])], slope: [['#fff;border:1px solid var(--line)', 'under 10°'], ...hills], jump: [['#fff;border:1px solid var(--line)', 'snow to add'], ['#cdbfe0', 'snow already there'], ...(look.solid ? [['#c9330f', 'typical rider'], ['#20152f', 'person 1.75 m tall, for scale']] : [['#3a2a57', 'ground'], ...hills])], ride: [...(look.solid ? [] : [['linear-gradient(90deg,#239650,#f5c832,#cd2319);width:44px', `soft to too hard`]]), ['#2f2147', 'good landing'], ...(look.good ? [] : [['#c9330f', 'short, hard, too far or off the side']])] }[step]) + (step === 'jump' && !look.solid ? (even(st) ? '<span><i style="background:#1f8a4c"></i>constant impact</span>' : '') + '<span>Dashed: the typical rider</span>' : '') + (step === 'map' ? '<span>North is up</span>' : '<span>True scale</span>');
}
function stage() {
  cv.hidden = step !== 'map'; $('zoom').hidden = step === 'slope'; $('zoom').classList.toggle('flat', step !== 'map'); $('side').toggleAttribute('hidden', step === 'map' || solid());
  $('sub').textContent = solid() ? 'Drag to turn the jump, pinch or scroll to zoom.' + (step === 'jump' ? ' Change the shape with the values below.' : ' Dots mark where riders land.') : STEPS[step][2];
  $('solid').hidden = $('names').hidden = !solid(); $('looks').hidden = step !== 'map'; $('filter').hidden = step !== 'ride'; $('views').hidden = step !== 'jump' && step !== 'ride';
}
// The About page replaces the planner; the step underneath stays as it was.
function about(open, park = false) {
  $('about').hidden = !open; $('park').hidden = !park; document.querySelector('main').hidden = open || park; $('b-about').toggleAttribute('aria-current', open); $('b-park').toggleAttribute('aria-current', park);
  if (park) document.querySelectorAll('#nav button').forEach(b => b.removeAttribute('aria-current'));
  if (!open) return;
  document.querySelectorAll('#nav button').forEach(b => b.removeAttribute('aria-current'));
  const f = v => String(+v.toPrecision(3)), rows = [['Snow friction', 'μ', 1, ''], ['Speed at the start', 'v(0)', 1, ' m/s'], ['Air drag', 'k', 1, ' m⁻¹'], ['Pop height', 'h<sub>pop</sub>', 100, ' cm'], ['Wind along the line', 'w', 1, ' m/s']].map((r, i) => [...r, st.mean[i], st.sd[i]]).concat([['Sideways at the lip', 'z₀', 1, ' m'], ['Direction at the lip', 'φ', 1, '°']].map((r, i) => [...r, st.drift[i], st.spread[i]]));
  $('a-values').innerHTML = rows.map(([n, sym, k, u, m, d], i) => `<tr><td>${n}</td><td><i>${sym}</i></td><td>${f(m * k)}${u}</td><td>${f(d * k)}${u}</td><td>${i ? 'Assumed' : m >= .023 && m <= .14 ? 'Assumed, mean within measured range [1]' : 'Outside measured range [1]'}</td></tr>`).join('');
}
function go(name, push = true) {
  about(name === 'about', name === 'park'); $(name === 'park' ? 'pk-asm-home' : 'asm-home').append($('asm')); // one set of rider settings, shown where it is needed
  if (name === 'about' || name === 'park') {
    if (push && location.hash !== '#' + name) { try { history.pushState(null, '', '#' + name); } catch {} } scrollTo(0, 0);
    if (name === 'park' && sim) openPark({ sim: () => sim, st: () => st, launch, store, limit: v => { set('limit', v); refresh(); } });
    return;
  }
  step = STEPS[name] ? name : 'map'; drawing = 0; pick = -1; tip('');
  $('ttl').textContent = STEPS[step][1]; $('sub').textContent = STEPS[step][2];
  document.querySelectorAll('[data-s]').forEach(e => { e.hidden = e.dataset.s !== step; });
  document.querySelectorAll('#nav button').forEach(b => b.dataset.g === step ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'));
  picked = -1; stage(); keys(); $('saved').hidden = step !== 'map' && step !== 'jump'; if (refit && cv.clientWidth) { refit = false; fitLine(); }
  if (push && location.hash.slice(1) !== step) { try { history.pushState(null, '', '#' + step); } catch {} }
  if (shape) { paint(); keep(); }
}
function setup() {
  START = { ...BLANK, a: [450, 500], b: [550, 500] }; st = structuredClone(START);
  $('nav').innerHTML = Object.entries(STEPS).map(([k, v]) => `<button data-g="${k}">${v[0]}</button>`).join('');
  $('nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.g); };
  $('b-about').onclick = () => go('about'); $('b-park').onclick = $('to-park').onclick = () => go('park'); $('pk-riders').onclick = () => $('pk-asm').scrollIntoView({ behavior: 'smooth' }); $('f-about').onclick = e => { e.preventDefault(); go('about'); };
  document.querySelectorAll('.toc a').forEach(a => { a.onclick = e => { e.preventDefault(); $(a.dataset.to).scrollIntoView(); }; }); // keeps the page's address
  $('c-snow').innerHTML = ctl('snow'); $('c-smooth').innerHTML = ctl('smooth'); $('c-peak').innerHTML = ctl('peak') + ctl('left'); $('c-kick').innerHTML = ['height', 'angle', 'straight', 'kick'].map(k => ctl(k)).join(''); $('c-deck').innerHTML = ['table', 'knuckle', 'round', 'step', 'back'].map(k => ctl(k)).join(''); $('c-land').innerHTML = `<div data-land="straight">${ctl('land') + ctl('length')}</div><div data-land="even">${ctl('efh') + ctl('length', '-e') + ctl('steep', '-l')}</div>` + ctl('runout') + ctl('width');
  $('curves').innerHTML = Object.entries(CURVES).map(([k, name]) => `<button class="btn" data-curve="${k}">${name}</button>`).join('');
  $('curves').onclick = e => { const k = e.target.dataset.curve; if (!k || k === st.curve) return; remember(); const rise = shape.kn - shape.lipY, drop = st.drop; st.curve = k; Object.assign(st, settle(st, rise).q); if (st.hand) st.drop = drop; refresh(); };
  $('to-load').onclick = () => { remember(); tip(heightForLoad()); };
  for (const k of ['straight', 'even']) $('l-' + k).onclick = () => { if (st.landing === k) return; remember(); st.landing = k; if (even(st)) st.knuckle = knuckleFor(st, st.length); refresh(); };
  $('c-run').innerHTML = ctl('inrun') + ctl('lip') + ctl('aim');
  $('c-limit').innerHTML = ctl('limit'); $('c-limits').innerHTML = ctl('limit', '-j') + ctl('load') + ctl('steep');
  $('presets').innerHTML = Object.keys(PRESETS).map(k => `<button class="btn">${k}</button>`).join('');
  $('presets').onclick = e => { const k = e.target.textContent; if (!PRESETS[k] || e.target.tagName !== 'BUTTON') return; remember(); tip(resize(k)); };
  let last = '';
  document.querySelectorAll('input[data-k]').forEach(i => {
    const k = i.dataset.k, shapeKey = !['smooth', 'snow', 'limit', 'load', 'steep', 'aim', 'lip', 'inrun', 'width', 'kick', 'peak', 'left'].includes(k);
    const apply = n => { const v = parseFloat(i.value); if (Number.isFinite(v)) { if (last !== i.id) { remember(); last = i.id; } if (shapeKey) st.preset = ''; put(k, v); } refresh(n); };
    if (i.type === 'range') i.oninput = () => apply(300);
    i.onchange = () => { if (i.type === 'range') refresh(); else apply(); last = ''; };
  });
  $('asm').innerHTML = '<span></span><small>Typical</small><small>Varies by ±</small>' + FACTORS.map((f, i) => `<label for="m${i}">${f[0]}<small>${f[1]}</small></label><input id="m${i}" type="number" step="any" data-a="mean" data-i="${i}"><input id="d${i}" type="number" step="any" min="0" data-a="sd" data-i="${i}" aria-label="${f[0]}, variation">`).join('');
  $('asm').innerHTML += LATERAL.map((f, i) => `<label for="m${i + 5}">${f[0]}<small>${f[1]}</small></label><input id="m${i + 5}" type="number" step="any" data-a="drift" data-i="${i}"><input id="d${i + 5}" type="number" step="any" min="0" data-a="spread" data-i="${i}" aria-label="${f[0]}, variation">`).join('');
  document.querySelectorAll('#asm input').forEach(i => { i.onchange = () => { const v = parseFloat(i.value), k = +i.dataset.i; if (!Number.isFinite(v)) { fillAsm(); return; } remember(); st[i.dataset.a][k] = (i.dataset.a === 'sd' || i.dataset.a === 'spread' || i.dataset.a === 'mean' && k < 4 ? Math.max(0, v) : v) / (k === 3 ? 100 : 1); fillAsm(); refresh(); if (!$('park').hidden) openPark(); }; });
  $('draw').onclick = () => { drawing = 1; tip('Tap where riders start, high on the hill.'); drawMap(); };
  $('whole').onclick = () => { const x = (st.a[0] + st.b[0]) / 2, y = (st.a[1] + st.b[1]) / 2, r = SIZE / 2; fitTo(x - r, y - r, x + r, y + r); view.k = Math.max(cv.clientWidth, cv.clientHeight) / SIZE; view.x = cv.clientWidth / 2 - x * view.k; view.y = cv.clientHeight / 2 - y * view.k; drawMap(); };
  $('sample').onclick = () => { remember(); drawing = 0; st = structuredClone(START); fillAsm(); refresh(); fitLine(); drawMap(); };
  const nearer = f => { if (step === 'map') return zoomAt(f); if (solid()) return closer(f); if (zoom.all) { if (f > 1) zoom.all = false; return drawSide(); } if (f < 1 && zoom.k === 1) { zoom.all = true; return drawSide(); } zoom.k = clamp(zoom.k * f, 1, 6); if (picked >= 0) zoom.mid = 0.5; zoom.mid = clamp(zoom.mid, 0.5 / zoom.k, 1 - 0.5 / zoom.k); drawSide(); };
  for (const b of ['map', 'photo', 'relief']) $('b-' + b).onclick = () => setLook({ base: b }); $('b-steep').onclick = () => setLook({ steep: !look.steep }); $('b-side').onclick = () => { tip(''); setLook({ solid: false }); }; $('b-solid').onclick = () => { tip(''); setLook({ solid: true }); }; $('b-good').onclick = () => { tip(''); setLook({ good: !look.good }); }; setLook({});
  $('zin').onclick = () => nearer(1.5); $('zout').onclick = () => nearer(1 / 1.5); $('zfit').onclick = () => { if (step === 'map') { fitLine(); drawMap(); } else if (solid()) { Object.assign(cam, CAM); drawSolid(); } else { zoom.all = false; zoom.k = 1; zoom.mid = 0.5; drawSide(); } };
  $('level').onclick = () => { remember(); st.preset = ''; const angle = deg(shape.fall);
    if (even(st)) { let [, a, b] = CTL.knuckle; for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (build({ ...st, knuckle: m }).deck < 0) a = m; else b = m; } st.knuckle = +((a + b) / 2).toFixed(2); }
    else { st.knuckle = +levelKnuckle(st).toFixed(2); put('land', angle); }
    refresh(); };
  $('fit').onclick = () => { remember(); const d = findDrop(st); st.drop = d.drop; st.hand = false; refresh(); if (Math.abs(d.miss) > 1) tip(d.miss < 0 ? 'Too slow even from Start. Move Start higher up, or the jump further down.' : 'Too fast even with the shortest in-run. Move the jump or make it bigger.'); };
  $('refind').onclick = () => $('fit').click();
  $('steepest').onclick = () => { remember(); const ok = placeJump(); refresh(); if (!ok) tip('No spot on this line gives the right speed. Try a longer line or a different size.'); };
  $('least').onclick = () => { remember(); const ok = placeJump(true); refresh(); if (!ok) tip('No spot on this line gives a soft enough typical landing, so this is the steepest spot riders can use.'); };
  $('whole-run').onclick = () => { if (look.solid) setLook({ solid: false }); zoom.all = !zoom.all; zoom.k = 1; zoom.mid = 0.5; drawSide(); };
  for (const id of ['fit', 'steepest', 'least', 'whole-run']) $(id).addEventListener('click', () => $('stage').scrollIntoView({ block: 'nearest' }));
  $('copy').onclick = async () => { // the whole plan as text: the line, the jump and the rider settings
    const text = JSON.stringify(st, (k, v) => typeof v === 'number' ? +v.toPrecision(7) : v);
    try { await navigator.clipboard.writeText(text); $('plan').hidden = true; $('copied').textContent = 'Plan copied.'; }
    catch { $('plan').value = text; $('plan').hidden = false; $('plan').select(); $('copied').textContent = 'Copy the text below.'; }
  };
  $('design-save').onclick = saveDesign; $('design-name').onkeydown = e => { if (e.key === 'Enter') saveDesign(); }; showDesigns();
  $('paste').onclick = async () => {
    const box = $('paste-text'); if (box.hidden) { box.hidden = false; box.focus(); $('paste').textContent = 'Open the pasted plan'; return; }
    let p = null; try { p = JSON.parse(box.value); } catch {}
    if (await openDesign(p?.st ?? p)) { box.value = ''; box.hidden = true; $('paste').textContent = 'Paste a plan'; }
  };
  $('hill').onchange = e => changeHill(e.target.value); finland.setup(async (place, name) => {
    const fresh = !keptPlan(place); if (!await changeHill(place, undefined, name)) return $('hill-msg').textContent;
    if (fresh) { $('whole').click(); $('hill-msg').textContent = 'The line was placed by steepness alone. It may cross roads, trees or lifts. Draw your own on the slope.'; } return '';
  }); $('own-pick').onclick = () => $('own-file').click(); $('own-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) ownHill(f); };
  $('ground-pick').onclick = () => $('ground-file').click(); $('ground-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) useGround(f); };
  $('ground-off').onclick = () => { fine = null; layGround(); refresh(); drawMap(); store('readwrite', s => s.delete(HILL.place)); };
  for (const n of ['pointermove', 'pointerdown']) $('force').addEventListener(n, e => {
    if (!force) return; const p = xy(e, $('force'));
    if (n === 'pointerdown' && st.curve === 'peak' && Math.hypot(p[0] - force.peak[0], p[1] - force.peak[1]) < 30) { remember(); $('force').setPointerCapture(e.pointerId); tug = { n: force.n, x: p[0], s: { ...st }, g: shape }; return; }
    if (tug) { const s = tug.g, far = s.S + s.T * (1 - tug.s.peak / 100) - (p[0] - tug.x) / force.w * (force.n - 1) * DX; set('peak', peakAt(tug.s, s, far)); refresh(300); return; }
    drawForce(clamp(Math.round((p[0] - force.l) / force.w * (force.n - 1)), 0, force.n - 1));
  });
  for (const n of ['pointerup', 'pointercancel']) $('force').addEventListener(n, () => { if (tug) { tug = null; refresh(); } });
  $('force').addEventListener('pointerleave', () => { if (!tug) drawForce(); });
  $('undo-m').onclick = $('undo-s').onclick = () => $('undo').click(); $('auto').onclick = () => $('steepest').click();
  $('undo').onclick = () => { if (undo.length) { st = JSON.parse(undo.pop()); fillAsm(); refresh(); } };
  $('again').onclick = () => { seed++; refresh(); };
  addEventListener('hashchange', () => go(location.hash.slice(1), false)); addEventListener('popstate', () => go(location.hash.slice(1), false));
}
const fillAsm = () => document.querySelectorAll('#asm input').forEach(i => { const k = +i.dataset.i; i.value = +(st[i.dataset.a][k] * (k === 3 ? 100 : 1)).toPrecision(6); });
const valid = s => s && Object.keys(START).every(k => typeof s[k] === typeof START[k] && (!Array.isArray(START[k]) || Array.isArray(s[k]) && s[k].length === START[k].length && s[k].every(Number.isFinite)));
// Brings a plan saved by an older version up to date. Returns null if it does not fit this hill.
function upgrade(p) {
  let s = p?.st; if (!s) return null;
  if (!('knuckle' in s)) { const { a, b, snow, limit, mean, sd, preset, place } = s; s = { ...START, a, b, snow, limit, mean, sd, place, preset: PRESETS[preset] ? preset : 'Medium', version: 0, fresh: true }; }
  if (!('drop' in s)) s = { ...s, drop: 0 }; // older plans started at the top of the line
  if (!s.version) { // pop used to be an upward speed in m/s
    const { mean, sd } = s, v = mean?.[3], d = sd?.[3], usual = v === 0.5 && d === 0.4;
    s = { ...s, version: 4, mean: mean?.with(3, usual ? 0.2 : Math.max(0, v) ** 2 / 19.62), sd: sd?.with(3, usual ? 0.08 : Math.abs(v * d) / 9.81) };
  }
  if (HILL.moved && s.place === HILL.moved.from) { // same hill, older map: the line stays where it was on the ground
    const to = ([x, y]) => [HILL.moved.x, HILL.moved.y].map(m => m[0] * x + m[1] * y + m[2]);
    s = { ...s, a: to(s.a), b: to(s.b), place: HILL.place };
  }
  if (s.place !== HILL.place) s = { ...s, a: START.a, b: START.b, lip: START.lip, drop: START.drop, place: HILL.place, fresh: true }; // a plan from another hill keeps its settings
  s = { curve: 'arc', peak: BLANK.peak, left: BLANK.left, landing: 'straight', hand: false, efh: BLANK.efh, smooth: START.smooth, steep: START.steep, aim: START.aim, kick: START.kick, drift: [...START.drift], spread: [...START.spread], ...s };
  if (!['straight', 'even'].includes(s.landing)) s.landing = 'straight';
  if (!CURVES[s.curve]) s.curve = 'arc';
  for (const k of ['peak', 'left']) s[k] = clamp(Number.isFinite(s[k]) ? s[k] : BLANK[k], CTL[k][1], CTL[k][2]);
  if (!PRESETS[s.preset]) s.preset = '';
  return valid(s) ? s : null;
}
async function start(kept) {
  setup();
  if (!kept?.st) kept = keptPlan('');
  try {
    let own; [sim, own] = await Promise.all([loadSim(), Promise.race([store('readonly', s => s.get('own')), new Promise(r => setTimeout(r, 1500))])]); mine = own?.value ?? null;
    const was = kept?.st?.place, place = was === 'own' && mine || HILLS.some(h => h.place === was) || finland.is(was) ? was : HOME;
    try { await openHill(place, was === 'own' && !mine ? keptPlan(HOME) : kept); } catch (e) { if (!finland.is(place)) throw e; await openHill(HOME, keptPlan(HOME)); $('hill-msg').dataset.late = e.message; }
    const at = location.hash.slice(1); const page = at === 'about' || at === 'park'; go(page ? kept?.step : at || kept?.step || 'map', false); fitLine(); show(); showHill($('hill-msg').dataset.late); if (page) go(at, false);
    const ro = new ResizeObserver(() => { if ($('about').hidden && $('park').hidden) paint(); }); ro.observe($('stage'));
  } catch (e) { console.error(e); $('ttl').textContent = 'The planner could not start'; $('sub').textContent = 'This browser could not run the simulator or read the map. Try a recent version of Chrome, Safari or Firefox.'; }
}
if (window.claude?.hot?.ready) window.claude.hot.ready(d => start(d)); else start(window.claude?.hot?.data ?? {});
}
