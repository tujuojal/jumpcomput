{
const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DX = 0.5, BASE = 0.5, FIELDS = 10, HILL = LEVI.size, MPP = LEVI.metres;
const EXAMPLE = { a: [791.7, 357.1], b: [818, 299.1] };
const PRESETS = {
  Small: { height: 1, angle: 8, table: 4, land: 19, length: 12, width: 5 },
  Medium: { height: 2.2, angle: 11, table: 9, land: 22, length: 18, width: 8 },
  Large: { height: 3, angle: 11, table: 13, land: 23, length: 25, width: 10 },
};
const START = { ...EXAMPLE, lip: 90, snow: 0.5, limit: 1.5, preset: 'Medium', ...PRESETS.Medium,
  mean: [0.05, 2, 0.004, 0.5, 0], sd: [0.015, 1, 0.0008, 0.4, 2] };
const STEPS = {
  map: ['Pick the spot', 'Pick a line down the hill', 'Start is where riders drop in. Finish is where they have slowed down again after landing.'],
  slope: ['Read the slope', 'See how steep it is', 'The hill along your line at true scale. The colour of the ground shows the steepness.'],
  jump: ['Shape the jump', 'Shape the takeoff and landing', 'Drag the round handles, or use the sliders. The added snow is white.'],
  ride: ['Send riders', 'Send thousands of riders over it', 'Every line is one rider with their own speed, pop, wind and snow. The landing is coloured by impact.'],
};
const FACTORS = [['Snow friction', '', 3], ['Speed at the start', 'm/s', 1], ['Air drag', 'per metre', 4], ['Pop at the lip', 'm/s upward', 1], ['Wind along the line', 'm/s, + is tailwind', 1]];
const GROUPS = [['good', 'Good landing', 'var(--ok)'], ['hard', 'On the landing, but too hard', 'var(--hot)'], ['short', 'Short, on the table', 'var(--hot)'], ['long', 'Too far, past the landing', 'var(--hot)'], ['stuck', 'Too slow to reach the lip', 'var(--soft)']];

let st = structuredClone(START), step = 'map', undo = [], hill, blurred, rough, relief, sim, prof, shape, cloud, sweep, win, frozen = null, drawing = 0, seed = 1, pick = -1;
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
async function loadHill() {
  const z = Uint8Array.from(atob(LEVI.data), c => c.charCodeAt(0));
  const raw = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = HILL * HILL, h = new Float32Array(n);
  let first = 0;
  for (let y = 0, i = 0; y < HILL; y++) for (let x = 0, v = 0; x < HILL; x++, i++) {
    const d = (raw[i] | raw[i + n] << 8) << 16 >> 16;
    if (x) v += d; else v = first += d;
    h[i] = v / 20;
  }
  return h;
}
function boxBlur(src, r) {
  let a = src;
  for (const [s, t] of [[1, HILL], [HILL, 1]]) {
    const o = new Float32Array(a.length);
    for (let l = 0; l < HILL; l++) {
      const at = k => a[l * t + clamp(k, 0, HILL - 1) * s];
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += at(k);
      for (let k = 0; k < HILL; k++) { o[l * t + k * s] = sum / (2 * r + 1); sum += at(k + r + 1) - at(k - r); }
    }
    a = o;
  }
  return a;
}
function sample(f, x, y) {
  x = clamp(x, 0, HILL - 1.001); y = clamp(y, 0, HILL - 1.001);
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, k = j * HILL + i;
  return (f[k] * (1 - u) + f[k + 1] * u) * (1 - v) + (f[k + HILL] * (1 - u) + f[k + HILL + 1] * u) * v;
}
function drawRelief() {
  const c = document.createElement('canvas'); c.width = c.height = HILL;
  const g = c.getContext('2d'), im = g.createImageData(HILL, HILL), p = im.data;
  for (let y = 0, k = 0; y < HILL; y++) for (let x = 0; x < HILL; x++, k++) {
    const gx = (hill[y * HILL + Math.min(x + 1, HILL - 1)] - hill[y * HILL + Math.max(x - 1, 0)]) / (2 * MPP);
    const gy = (hill[Math.min(y + 1, HILL - 1) * HILL + x] - hill[Math.max(y - 1, 0) * HILL + x]) / (2 * MPP);
    const light = clamp((0.62 + (gx * 1.5 + gy * 1.5) * 0.75) / Math.hypot(1, 1.5 * gx, 1.5 * gy), 0, 1);
    let c3 = [92 + 163 * light, 70 + 182 * light, 128 + 127 * light];
    const e = k * 4, bx = (blurred[y * HILL + Math.min(x + 3, HILL - 1)] - blurred[y * HILL + Math.max(x - 3, 0)]) / (6 * MPP), by = (blurred[Math.min(y + 3, HILL - 1) * HILL + x] - blurred[Math.max(y - 3, 0) * HILL + x]) / (6 * MPP);
    const s = deg(Math.hypot(bx, by)), wood = clamp((rough[k] - 0.3) * 1.6, 0, 0.75);
    const tint = s > 25 ? [201, 51, 15] : s > 18 ? [238, 128, 60] : s > 10 ? [250, 205, 90] : null;
    if (tint) c3 = c3.map((v, i) => v + (tint[i] * (0.5 + 0.62 * light) - v) * 0.85);
    c3 = c3.map((v, i) => v + ([58, 92, 78][i] - v) * wood);
    if (Math.floor(blurred[k] / 10) !== Math.floor(blurred[Math.min(k + HILL, HILL * HILL - 1)] / 10) || Math.floor(blurred[k] / 10) !== Math.floor(blurred[Math.min(k + 1, HILL * HILL - 1)] / 10)) c3 = c3.map(v => v * 0.86);
    p[e] = c3[0]; p[e + 1] = c3[1]; p[e + 2] = c3[2]; p[e + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c;
}

// ---- Geometry: heights every DX metres along the line, relative to the start ----
function readLine() {
  if (sample(blurred, ...st.a) < sample(blurred, ...st.b)) [st.a, st.b] = [st.b, st.a];
  const len = Math.hypot(st.b[0] - st.a[0], st.b[1] - st.a[1]) * MPP, n = Math.max(4, Math.floor(len / DX));
  const at = (f, i) => { const t = i * DX / len; return sample(f, st.a[0] + (st.b[0] - st.a[0]) * t, st.a[1] + (st.b[1] - st.a[1]) * t); };
  const raw = Array.from({ length: n + 49 }, (_, i) => at(hill, i - 24)); // 12 m extra at both ends
  const w = Array.from({ length: 49 }, (_, i) => Math.exp(-(((i - 24) * DX / 5) ** 2) / 2));
  const total = w.reduce((a, b) => a + b), y = Array.from({ length: n + 1 }, (_, i) => w.reduce((s, k, j) => s + k * raw[i + j], 0) / total);
  let rmax = 0; for (let i = 0; i <= n; i++) rmax = Math.max(rmax, at(rough, i));
  prof = { len: n * DX, n, y: y.map(v => v - y[0]), rough: rmax };
}
const room = () => st.table + st.length + 10;
function build(p) {
  const { n, y } = prof, g = y.map(v => v + Math.max(BASE, p.snow)), out = g.slice();
  const L = clamp(Math.round(p.lip / DX), 20, Math.max(20, n - Math.round((p.table + p.length + 4) / DX)));
  const at = i => g[clamp(i, 0, n)], slope = (at(L + 4) - at(L - 12)) / (16 * DX);
  const lipSlope = tan(p.angle), T = Math.min(2 * p.height / Math.max(0.05, lipSlope - slope), L * DX - 2);
  const K = L + Math.round(p.table / DX), E = K + Math.round(p.length / DX), m = tan(p.land);
  for (let i = 0; i <= L; i++) { const u = i * DX - (L * DX - T); if (u > 0) out[i] = g[i] + p.height * (u / T) ** 2; }
  const lipY = out[L], foot = i => at(E) + m * (E - i) * DX, kn = foot(K);
  const after = [];
  for (let i = L; i <= n; i++) after.push(i <= K ? lipY - 0.2 + (kn - lipY + 0.2) * (i - L) / Math.max(1, K - L) : i <= E ? foot(i) : g[i]);
  const round = after.map((v, j) => { const r = Math.min(3, j, after.length - 1 - j); let s = 0; for (let q = -r; q <= r; q++) s += after[j + q]; return s / (2 * r + 1); });
  let fill = 0, cut = 0;
  for (let i = 0; i <= n; i++) {
    const h = (i <= L ? out[i] : round[i - L]) - (y[i] + p.snow);
    if (h > 0) fill += (p.width * h + h * h) * DX; else cut += -h * p.width * DX; // side banks at 45 degrees add h squared
  }
  const curve = lipSlope - slope > 0 ? (1 + slope * slope) ** 1.5 * T * T / (2 * p.height) : 0;
  return { L, K, E, T, lipY, kn, lipSlope, groomed: g, run: out.slice(0, L + 1), ground: round.map(v => v - lipY), fill, cut, curve, knuckle: kn - at(K), backslope: slope };
}
const inputs = (p, still) => FACTORS.flatMap((_, i) => [p.mean[i], still ? 0 : p.sd[i]]).concat(tan(p.angle));
const launch = (s, v, pop, wind, drag) => { const c = 1 / Math.hypot(1, s.lipSlope); return [v * c, v * c * s.lipSlope + pop, wind, drag]; };
function placeJump() {
  let best = null;
  for (let lip = 14; lip <= prof.len - room(); lip += 1) {
    const p = { ...st, lip }, s = build(p), r = sim.cloud(s.run, s.ground, inputs(p, true), 1, 1), x = r[0];
    if (x < 0) continue;
    const miss = Math.abs(x - (st.table + st.length * 0.4));
    if (!best || miss < best.miss) best = { lip, miss };
  }
  if (best) st.lip = best.lip;
  return best && best.miss < 3;
}

// ---- Simulation and results ----
function group(o) {
  const x = cloud[o], fall = cloud[o + 2];
  if (!(cloud[o + 3] > 0)) return 'stuck';
  if (x < 0 || x > st.table + st.length) return 'long';
  return x < st.table ? 'short' : fall <= st.limit ? 'good' : 'hard';
}
function compute(n = 5000) {
  readLine();
  st.lip = clamp(st.lip, 10, Math.max(10, prof.len - st.table - st.length - 4));
  shape = build(st);
  shape.nominal = sim.cloud(shape.run, shape.ground, inputs(st, true), 1, 1);
  sweep = [];
  for (let v = 2; v <= 40; v += 0.1) { const r = sim.land(shape.ground, launch(shape, v, st.mean[3], st.mean[4], st.mean[2])); if (r) sweep.push([v, r[0], r[2]]); }
  let run = null; win = null;
  for (const [v, x, f] of sweep) {
    if (x >= st.table && x <= st.table + st.length && f <= st.limit) { if (run && v - run[1] < 0.15) run[1] = v; else run = [v, v]; if (!win || run[1] - run[0] > win[1] - win[0]) win = [...run]; }
  }
  cloud = sim.cloud(shape.run, shape.ground, inputs(st), n, seed);
}
const quant = (a, q) => a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : 0;
function results() {
  const N = cloud.length / FIELDS, count = { good: 0, hard: 0, short: 0, long: 0, stuck: 0 }, falls = [], landed = [];
  for (let o = 0; o < cloud.length; o += FIELDS) { count[group(o)]++; if (cloud[o] >= 0) { falls.push(cloud[o + 2]); landed.push(o); } }
  falls.sort((a, b) => a - b);
  const mean = f => landed.reduce((s, o) => s + f(o), 0) / landed.length, mx = mean(o => cloud[o]), vx = mean(o => (cloud[o] - mx) ** 2);
  const r2 = FACTORS.map((_, i) => { const m = mean(o => cloud[o + 5 + i]), v = mean(o => (cloud[o + 5 + i] - m) ** 2), c = mean(o => (cloud[o + 5 + i] - m) * (cloud[o] - mx)); return v > 1e-18 && vx > 0 ? c * c / v / vx : 0; });
  return { N, count, falls, r2, total: r2.reduce((a, b) => a + b, 0) || 1 };
}
const pc = (a, b) => { const p = a / b * 100; return p > 0 && p < 1 ? '<1%' : p < 100 && p > 99 ? '>99%' : Math.round(p) + '%'; };
const bar = (name, share, text, c) => `<div class="bar" style="--w:${num(share * 100)}%;--c:${c}"><span>${name}</span><b>${text}</b><i></i></div>`;
const li = rows => rows.map(r => Array.isArray(r) ? `<li class="warn">${r[0]}</li>` : `<li>${r}</li>`).join('');

function show() {
  const s = shape, R = results(), v = s.nominal[3], stops = !(v > 0);
  $('f1').textContent = stops ? 'Stops' : kmh(v) + ' km/h';
  $('f2').textContent = win && win[1] - win[0] > 0.3 ? `${kmh(win[0])}–${kmh(win[1])} km/h` : 'None';
  $('f3').textContent = pc(R.count.good, R.N);
  $('f4').textContent = whole(s.fill / 10) * 1 === 0 ? whole(s.fill) + ' m³' : whole(Math.round(s.fill / 10) * 10) + ' m³';
  const drop = -prof.y[prof.n], grades = prof.y.slice(1).map((h, i) => deg((prof.y[i] - h) / DX)), g10 = [];
  for (let i = 0; i + 20 <= grades.length; i += 4) g10.push(grades.slice(i, i + 20).reduce((a, b) => a + b) / 20);
  const lo = Math.min(...g10, 90), hi = Math.max(...g10, -90);
  const trees = prof.rough > 0.45 ? [['Rough ground, trees or buildings along this line. Heights here are unreliable.']] : ['Smooth, open ground along the whole line.'];
  const fits = prof.len < room() + 14 ? [['Too short for this jump. Make the line longer.']] : [];
  $('mapinfo').innerHTML = li([`${whole(prof.len)} m long, ${whole(drop)} m drop`, `${num(deg(drop / prof.len), 0)}° on average`, ...trees, ...fits]);
  $('slopeinfo').innerHTML = li([`${whole(drop)} m drop over ${whole(prof.len)} m`, `Steepest 10 m: ${num(hi, 0)}°`, `Flattest 10 m: ${num(lo, 0)}°`, ...(lo < 4 ? [['Nearly flat in places. Riders may stop there.']] : []), ...trees, 'Height points are about 3.6 m apart, so smaller bumps don’t show.']);
  const load = s.nominal[4], warn = [];
  if (stops) warn.push(['Riders stop before the lip. Move the jump further down or make it lower.']);
  if (s.knuckle < 0) warn.push([`The landing is flatter than the hill here, so it digs ${num(-s.knuckle)} m into it. Make the landing steeper.`]);
  if (s.kn > s.lipY) warn.push(['The top of the landing is higher than the lip. Riders will hit it.']);
  if (load > 2.5) warn.push([`${num(load)} g in the takeoff curve. Lower the takeoff angle or raise the height for a longer curve.`]);
  $('jumpinfo').innerHTML = li([...warn, `${whole(s.fill)} m³ of packed snow to add`, ...(s.cut > 5 ? [`${whole(s.cut)} m³ of snow to push away`] : []), `The takeoff curve is ${num(s.T, 0)} m long, with a radius of about ${num(s.curve, 0)} m`, `${num(load)} g on the legs in the takeoff curve`, `The top of the landing is ${num(Math.max(0, s.knuckle))} m above the slope`, `Inrun: ${whole(st.lip)} m`]);
  $('outcomes').innerHTML = GROUPS.filter(g => g[0] !== 'stuck' || R.count.stuck).map(g => bar(g[1], R.count[g[0]] / R.N, pc(R.count[g[0]], R.N), g[2])).join('') + `<p class="note">${whole(R.N)} simulated riders.</p>`;
  $('drivers').innerHTML = R.falls.length > 20 ? FACTORS.map((f, i) => [f[0], R.r2[i] / R.total]).sort((a, b) => b[1] - a[1]).map(([n, r]) => bar(n, r, pc(r, 1), 'light-dark(#6a4ba3,#a88be0)')).join('') : '<p>Too few riders land to tell.</p>';
  $('impact').innerHTML = R.falls.length ? li([`Typical rider: like dropping <b>${num(quant(R.falls, .5))} m</b> onto flat ground`, `Hardest 5%: more than <b>${num(quant(R.falls, .95))} m</b>`, `Typical time in the air: ${num(Math.max(0, s.nominal[1]))} s`]) : li([['Nobody lands on this line.']]);
  $('undo').disabled = !undo.length;
  document.querySelectorAll('input[data-k]').forEach(i => { i.value = st[i.dataset.k]; const o = $('o-' + i.dataset.k), c = CTL[i.dataset.k]; o.textContent = num(st[i.dataset.k], c[5]) + ' ' + c[4]; if (i.dataset.k === 'lip') i.max = Math.floor(prof.len - st.table - st.length - 4); });
  document.querySelectorAll('#presets button').forEach(b => { const on = st.preset === b.textContent; b.setAttribute('aria-pressed', on); b.style.borderColor = on ? 'var(--hot)' : ''; });
  paint();
}
function paint() { if (step === 'map') drawMap(); else drawSide(); }

// ---- Map ----
const cv = $('map'), view = { x: 0, y: 0, k: 1 };
const toMap = (px, py) => [(px - view.x) / view.k, (py - view.y) / view.k], toPx = p => [p[0] * view.k + view.x, p[1] * view.k + view.y];
function fitTo(x0, y0, x1, y1) {
  const w = cv.clientWidth, h = cv.clientHeight;
  view.k = Math.min(w / (x1 - x0), h / (y1 - y0)); view.x = w / 2 - (x0 + x1) / 2 * view.k; view.y = h / 2 - (y0 + y1) / 2 * view.k;
}
function fitLine() { const p = 45; fitTo(Math.min(st.a[0], st.b[0]) - p, Math.min(st.a[1], st.b[1]) - p, Math.max(st.a[0], st.b[0]) + p, Math.max(st.a[1], st.b[1]) + p); }
function drawMap() {
  const w = cv.clientWidth, h = cv.clientHeight, d = devicePixelRatio || 1; if (!w) return;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  view.k = clamp(view.k, Math.max(w, h) / HILL, 14); view.x = clamp(view.x, w - HILL * view.k, 0); view.y = clamp(view.y, h - HILL * view.k, 0);
  const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.imageSmoothingQuality = 'high';
  g.drawImage(relief, view.x, view.y, HILL * view.k, HILL * view.k);
  const text = (s, x, y, big) => { g.font = `600 ${big ? 17 : 15}px Barlow, sans-serif`; g.lineWidth = 4; g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.strokeText(s, x, y); g.fillStyle = '#20152f'; g.fillText(s, x, y); };
  const top = toPx([713, 598]); g.fillStyle = '#20152f'; g.beginPath(); g.moveTo(top[0], top[1] - 7); g.lineTo(top[0] + 7, top[1] + 5); g.lineTo(top[0] - 7, top[1] + 5); g.fill(); text('Levi summit', top[0] + 11, top[1] + 5);
  const a = toPx(st.a), b = toPx(st.b);
  if (drawing !== 1) {
    const along = m => { const t = m / prof.len; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    const line = (p, q, c, lw) => { g.strokeStyle = c; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); };
    if (drawing !== 2) { line(a, b, '#fff', 8); line(a, b, '#20152f', 4); line(along(st.lip), along(st.lip + st.table + st.length), '#c9330f', 8); }
    const flip = b[0] < a[0] ? -1 : 1, lab = (s, p, f) => { g.font = '600 17px Barlow, sans-serif'; text(s, f > 0 ? p[0] + 16 : p[0] - 16 - g.measureText(s).width, p[1] + 6, true); };
    for (const p of drawing === 2 ? [a] : [a, b]) { g.beginPath(); g.arc(...p, 10, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#c9330f'; g.stroke(); }
    lab('Start', a, -flip); if (drawing !== 2) { lab('Finish', b, flip); lab('Jump', along(st.lip + st.table / 2), flip); }
  }
  const m = [1000, 500, 200, 100, 50, 20].find(v => v / MPP * view.k < w / 4) || 20, L = m / MPP * view.k;
  g.fillStyle = '#20152f'; g.fillRect(w - 70 - L, h - 18, L, 4); text(m + ' m', w - 62, h - 11);
}
const pts = new Map(); let hold = null, moved = 0, pinch = 0;
const xy = (e, el) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function zoomAt(f, x = cv.clientWidth / 2, y = cv.clientHeight / 2) { const k = clamp(view.k * f, Math.max(cv.clientWidth, cv.clientHeight) / HILL, 14); view.x = x - (x - view.x) * k / view.k; view.y = y - (y - view.y) * k / view.k; view.k = k; drawMap(); }
cv.addEventListener('pointerdown', e => {
  const p = xy(e, cv); pts.set(e.pointerId, p); cv.setPointerCapture(e.pointerId); moved = 0;
  const near = q => Math.hypot(toPx(q)[0] - p[0], toPx(q)[1] - p[1]) < 26;
  hold = pts.size > 1 || drawing ? 'pan' : near(st.b) ? 'b' : near(st.a) ? 'a' : 'pan';
  if (hold === 'a' || hold === 'b') remember();
  if (pts.size === 2) { const [q, r] = [...pts.values()]; pinch = Math.hypot(q[0] - r[0], q[1] - r[1]); }
});
cv.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId)) return;
  const p = xy(e, cv), o = pts.get(e.pointerId); pts.set(e.pointerId, p); moved += Math.hypot(p[0] - o[0], p[1] - o[1]);
  if (pts.size === 2) { const [q, r] = [...pts.values()], d = Math.hypot(q[0] - r[0], q[1] - r[1]); if (pinch) zoomAt(d / pinch, (q[0] + r[0]) / 2, (q[1] + r[1]) / 2); pinch = d; return; }
  if (hold === 'pan') { view.x += p[0] - o[0]; view.y += p[1] - o[1]; drawMap(); }
  else if (hold) { const q = toMap(...p).map(v => clamp(v, 5, HILL - 6)), other = st[hold === 'a' ? 'b' : 'a']; if (Math.hypot(q[0] - other[0], q[1] - other[1]) * MPP < 50) return;
    st[hold] = q; refresh(300); hold = st.a === q ? 'a' : 'b'; }
});
const up = e => {
  if (!pts.delete(e.pointerId)) return;
  if (hold === 'a' || hold === 'b') { placeJump(); refresh(); }
  else if (drawing && moved < 8 && e.type === 'pointerup') {
    const q = toMap(...xy(e, cv)).map(v => clamp(v, 5, HILL - 6));
    if (drawing === 1) { remember(); st.a = q; drawing = 2; tip('Now tap where riders finish, further down.'); drawMap(); }
    else if (Math.hypot(q[0] - st.a[0], q[1] - st.a[1]) * MPP < 60) tip('Too close. A jump needs at least 60 m.');
    else { st.b = q; drawing = 0; tip(''); readLine(); placeJump(); refresh(); }
  }
  hold = null; pinch = 0;
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0016), ...xy(e, cv)); }, { passive: false });
const tip = s => { $('tip').textContent = s; };

// ---- Side view ----
const svg = $('side'); let sc = null;
const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t))})`, G = [35, 150, 80], Y = [245, 200, 50], RD = [205, 35, 25];
const heat = f => { const t = f / st.limit; return t < 0.7 ? mix(G, Y, clamp(t / 0.7, 0, 1)) : mix(Y, RD, clamp((t - 0.7) / 0.6, 0, 1)); };
const steep = d => d > 25 ? '#c9330f' : d > 18 ? '#ee803c' : d > 10 ? '#facd5a' : '#fff';
const surface = i => i <= shape.L ? shape.run[i] : shape.ground[i - shape.L] + shape.lipY;
const heightAt = x => { const g = shape.ground, t = clamp(x / DX, 0, g.length - 1.001), i = Math.floor(t); return g[i] + (g[i + 1] - g[i]) * (t - i); };
function drawSide() {
  const W = svg.clientWidth; if (!W) return;
  const s = shape, lip = s.L * DX, all = step === 'slope';
  const rg = frozen || (all ? [0, prof.len] : [Math.max(0, lip - Math.max(s.T, 8) - 8), Math.min(prof.len, lip + st.table + st.length + 14)]);
  const k = W / (rg[1] - rg[0]), i0 = Math.floor(rg[0] / DX), i1 = Math.min(prof.n, Math.ceil(rg[1] / DX));
  let hi = -1e9, lo = 1e9; for (let i = i0; i <= i1; i++) { hi = Math.max(hi, surface(i)); lo = Math.min(lo, prof.y[i]); }
  hi = Math.max(hi + (all ? 0 : 1), all ? -1e9 : s.lipY + 5) + 30 / k; lo -= (all ? 34 : 60) / k;
  if (frozen?.y) [lo, hi] = frozen.y;
  const H = Math.max(200, (hi - lo) * k); sc = { k, x0: rg[0], hi, rg, y: [lo, hi] };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px';
  const X = m => num((m - rg[0]) * k), Yy = h => num((hi - h) * k), path = (f, a, b) => { let d = ''; for (let i = a; i <= b; i++) d += (i > a ? 'L' : 'M') + X(i * DX) + ' ' + Yy(f(i)); return d; };
  const txt = (x, y, t, a = 'start', c = '#20152f', extra = '') => `<text x="${x}" y="${y}" text-anchor="${a}" fill="${c}" font-size="15" font-weight="600" ${extra}>${t}</text>`;
  let h = `<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#a994d6"/><stop offset="1" stop-color="#f6c9c4"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#sky)"/>`;
  const close = b => `L${X(b * DX)} ${H}L${X(i0 * DX)} ${H}Z`;
  if (!all) h += `<path d="${path(surface, i0, i1)}${close(i1)}" fill="#fff"/>`;
  h += `<path d="${path(i => prof.y[i] + st.snow, i0, i1)}${close(i1)}" fill="#cdbfe0"/><path d="${path(i => prof.y[i], i0, i1)}${close(i1)}" fill="#3a2a57"/>`;
  if (all) {
    for (let i = i0; i < i1; i += 10) { const j = Math.min(i + 10, i1), d = deg((prof.y[i] - prof.y[j]) / ((j - i) * DX)); h += `<path d="${path(q => prof.y[q] + st.snow, i, j)}" stroke="${steep(d)}" stroke-width="6" fill="none"/>`; }
    const gap = Math.max(20, Math.ceil(64 / k / 10) * 10);
    for (let m = gap / 2; m + gap / 2 <= prof.len; m += gap) { const i = Math.round(m / DX), a = Math.max(0, i - 10), b = Math.min(prof.n, i + 10); h += txt(X(m), +Yy(prof.y[i] + st.snow) - 14, Math.round(deg((prof.y[a] - prof.y[b]) / ((b - a) * DX))) + '°', 'middle'); }
    h += txt(12, H - 12, 'Start', 'start', '#fff') + txt(W - 12, H - 12, `${whole(prof.len)} m`, 'end', '#fff');
  } else {
    if (step === 'ride') {
      const many = Math.min(160, cloud.length / FIELDS), last = lip + st.table + st.length + 14;
      for (let r = 0; r < many; r++) {
        const o = r * FIELDS; if (!(cloud[o + 3] > 0)) continue;
        const good = group(o) === 'good', t = cloud[o] < 0 ? 5 : cloud[o + 1], n = Math.ceil(t / 0.05) + 1, tr = sim.trace(launch(s, cloud[o + 3], cloud[o + 8], cloud[o + 9], cloud[o + 7]), 5, n);
        let d = ''; for (let i = 0; i < n; i++) { let px = tr[i * 2], py = tr[i * 2 + 1]; if (cloud[o] >= 0 && px > cloud[o]) { px = cloud[o]; py = heightAt(px); } if (lip + px > last + 4) break; d += (i ? 'L' : 'M') + X(lip + px) + ' ' + Yy(s.lipY + py); }
        h += `<path d="${d}" fill="none" stroke="${good ? '#2f2147' : '#c9330f'}" stroke-width="${r === pick ? 4 : 1.2}" opacity="${r === pick ? 1 : good ? .38 : .6}"/>`;
      }
      for (let q = 1; q < sweep.length; q++) { const a = sweep[q - 1], b = sweep[q]; if (b[1] - a[1] > 3 || b[1] <= a[1]) continue; const at = x => heightAt(x) + s.lipY; h += `<path d="M${X(lip + a[1])} ${Yy(at(a[1]))}L${X(lip + b[1])} ${Yy(at(b[1]))}" stroke="${heat(b[2])}" stroke-width="9"/>`; }
    }
    const kx = lip + st.table, ex = kx + st.length, H2 = [['lip', lip, s.lipY, 'Lip'], ['table', kx, s.kn, 'Landing starts'], ['length', ex, surface(s.E), 'Landing ends']];
    const narrow = W < 520;
    for (const [key, m, y, name] of H2) {
      const px = +X(m), py = +Yy(y);
      if (step === 'jump') h += `<g data-h="${key}" style="cursor:move;touch-action:none"><circle cx="${px}" cy="${py}" r="24" fill="transparent"/><circle cx="${px}" cy="${py}" r="10" fill="#fff" stroke="#c9330f" stroke-width="4"/></g>`;
      h += `<path d="M${px} ${py + 14}V${H - 34}" stroke="#fff" stroke-dasharray="2 5" opacity=".7"/>` + txt(clamp(px, 20, W - 12), H - 14, narrow ? name.replace('Landing starts', 'Top').replace('Landing ends', 'End') : name, px > W - 90 ? 'end' : 'middle', '#fff');
    }
    if (step === 'jump') {
      const v = s.nominal[3];
      if (v > 0) { const tr = sim.trace(launch(s, v, st.mean[3], st.mean[4], st.mean[2]), 5, 120); let d = ''; for (let i = 0; i < 120; i++) { const px = tr[i * 2]; if (s.nominal[0] >= 0 && px > s.nominal[0] || lip + px > rg[1]) break; d += (i ? 'L' : 'M') + X(lip + px) + ' ' + Yy(s.lipY + tr[i * 2 + 1]); } h += `<path d="${d}" fill="none" stroke="#2f2147" stroke-width="3" stroke-dasharray="7 6" pointer-events="none"/>`; }
      h += txt(14, 26, 'Dashed: the typical rider');
    }
  }
  svg.innerHTML = h;
}
let grab = null;
svg.addEventListener('pointerdown', e => {
  const t = e.target.closest('[data-h]'); if (!t) return;
  e.preventDefault(); remember(); const p = xy(e, svg);
  grab = { key: t.dataset.h, p, s: { ...st } }; frozen = Object.assign([...sc.rg], { y: sc.y }); svg.setPointerCapture(e.pointerId);
});
svg.addEventListener('touchstart', e => { if (e.target.closest('[data-h]')) e.preventDefault(); }, { passive: false });
svg.addEventListener('pointermove', e => {
  const p = xy(e, svg);
  if (grab) {
    const dx = (p[0] - grab.p[0]) / sc.k, dy = (grab.p[1] - p[1]) / sc.k, s = grab.s;
    if (grab.key === 'lip') { set('lip', s.lip + dx); set('height', s.height + dy - dx * shape.backslope); }
    if (grab.key === 'table') set('table', s.table + dx);
    if (grab.key === 'length') set('length', s.length + dx);
    st.preset = ''; refresh(300); return;
  }
  if (step !== 'ride') return;
  const m = p[0] / sc.k + sc.x0 - shape.L * DX; let best = 1.5, was = pick; pick = -1;
  for (let r = 0; r < Math.min(160, cloud.length / FIELDS); r++) { const d = Math.abs(cloud[r * FIELDS] - m); if (cloud[r * FIELDS] >= 0 && d < best) { best = d; pick = r; } }
  if (pick !== was) { const o = pick * FIELDS; tip(pick < 0 ? '' : `This rider: ${kmh(cloud[o + 3])} km/h at the lip, lands ${num(cloud[o])} m out, impact like a ${num(cloud[o + 2])} m drop`); drawSide(); }
});
svg.addEventListener('pointerleave', () => { if (!grab && pick >= 0) { pick = -1; tip(''); drawSide(); } });
const drop = () => { if (!grab) return; grab = null; frozen = null; refresh(); };
svg.addEventListener('pointerup', drop); svg.addEventListener('pointercancel', drop);

// ---- Controls and state ----
const CTL = { snow: ['Snow already there', 0, 1.5, .1, 'm', 1], lip: ['Lip position from the start', 10, 400, 1, 'm', 0], height: ['Takeoff height', .4, 5, .1, 'm', 1], angle: ['Takeoff angle', 0, 40, 1, '°', 0], table: ['Table length', 2, 30, .5, 'm', 1], length: ['Landing length', 6, 45, .5, 'm', 1], land: ['Landing angle', 10, 40, 1, '°', 0], width: ['Width', 3, 20, .5, 'm', 1], limit: ['Hardest impact you accept', .5, 3, .1, 'm', 1] };
const set = (k, v) => { const [, a, b, s] = CTL[k]; st[k] = clamp(Math.round(v / s) * s, a, b); };
const ctl = k => `<label class="ctl" for="i-${k}"><span>${CTL[k][0]}</span><output id="o-${k}"></output><input id="i-${k}" data-k="${k}" type="range" min="${CTL[k][1]}" max="${CTL[k][2]}" step="${CTL[k][3]}"></label>`;
function remember() { const j = JSON.stringify(st); if (undo.at(-1) !== j) undo.push(j); if (undo.length > 50) undo.shift(); }
const pack = () => ({ st, step });
function refresh(n = 5000) {
  pick = -1; if (!drawing) tip('');
  compute(n); show();
  if (n === 5000) { try { localStorage.setItem('jumpplan1', JSON.stringify(pack())); } catch {} window.claude?.hot?.snapshot?.(pack); }
}
function go(name, push = true) {
  step = STEPS[name] ? name : 'map'; drawing = 0; pick = -1; tip('');
  $('ttl').textContent = STEPS[step][1]; $('sub').textContent = STEPS[step][2];
  document.querySelectorAll('[data-s]').forEach(e => { e.hidden = e.dataset.s !== step; });
  document.querySelectorAll('#nav button').forEach(b => b.dataset.g === step ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'));
  cv.hidden = $('zoom').hidden = step !== 'map'; $('side').toggleAttribute('hidden', step === 'map');
  const key = a => a.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('');
  const hills = [['#facd5a', '10–18°'], ['#ee803c', '18–25°'], ['#c9330f', 'over 25°']];
  $('keys').innerHTML = key({ map: [...hills, ['#3a5c4e', 'trees, buildings or rough ground']], slope: [['#fff;border:1px solid var(--line)', 'under 10°'], ...hills], jump: [['#fff;border:1px solid var(--line)', 'snow to add'], ['#cdbfe0', 'snow already there'], ['#3a2a57', 'ground']], ride: [['linear-gradient(90deg,#239650,#f5c832,#cd2319);width:44px', `soft to too hard`], ['#2f2147', 'good landing'], ['#c9330f', 'short, hard or too far']] }[step]) + (step === 'map' ? '<span>North is up</span>' : '<span>True scale</span>');
  if (push && location.hash.slice(1) !== step) { try { history.pushState(null, '', '#' + step); } catch {} }
  if (shape) { paint(); try { localStorage.setItem('jumpplan1', JSON.stringify(pack())); } catch {} window.claude?.hot?.snapshot?.(pack); }
}
function setup() {
  $('nav').innerHTML = Object.entries(STEPS).map(([k, v]) => `<button data-g="${k}">${v[0]}</button>`).join('');
  $('nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.g); };
  $('c-snow').innerHTML = ctl('snow'); $('c-kick').innerHTML = ['height', 'angle', 'lip'].map(ctl).join(''); $('c-land').innerHTML = ['table', 'length', 'land', 'width'].map(ctl).join(''); $('c-limit').innerHTML = ctl('limit');
  $('presets').innerHTML = Object.keys(PRESETS).map(k => `<button class="btn">${k}</button>`).join('');
  $('presets').onclick = e => { const k = e.target.textContent; if (!PRESETS[k] || e.target.tagName !== 'BUTTON') return; remember(); Object.assign(st, PRESETS[k], { preset: k }); placeJump(); refresh(); };
  let last = '';
  document.querySelectorAll('input[data-k]').forEach(i => {
    i.oninput = () => { if (last !== i.id) { remember(); last = i.id; } st[i.dataset.k] = +i.value; if (['height', 'angle', 'table', 'length', 'land'].includes(i.dataset.k)) st.preset = ''; refresh(300); };
    i.onchange = () => { last = ''; refresh(); };
  });
  $('asm').innerHTML = '<span></span><small>Typical</small><small>Varies by ±</small>' + FACTORS.map((f, i) => `<label for="m${i}">${f[0]}<small>${f[1]}</small></label><input id="m${i}" type="number" step="any" data-a="mean" data-i="${i}"><input id="d${i}" type="number" step="any" min="0" data-a="sd" data-i="${i}" aria-label="${f[0]}, variation">`).join('');
  document.querySelectorAll('#asm input').forEach(i => { i.onchange = () => { const v = parseFloat(i.value), k = +i.dataset.i; if (!Number.isFinite(v)) { fillAsm(); return; } remember(); st[i.dataset.a][k] = i.dataset.a === 'sd' || k < 3 ? Math.max(0, v) : v; fillAsm(); refresh(); }; });
  $('draw').onclick = () => { drawing = 1; tip('Tap where riders start, high on the hill.'); drawMap(); };
  $('whole').onclick = () => { fitTo(0, 0, HILL, HILL); drawMap(); };
  $('sample').onclick = () => { remember(); drawing = 0; Object.assign(st, structuredClone(EXAMPLE)); readLine(); placeJump(); refresh(); fitLine(); drawMap(); };
  $('zin').onclick = () => zoomAt(1.5); $('zout').onclick = () => zoomAt(1 / 1.5); $('zfit').onclick = () => { fitLine(); drawMap(); };
  $('fit').onclick = () => { remember(); const ok = placeJump(); refresh(); if (!ok) tip('No spot on this line gives the right speed. Try a longer line or a different size.'); };
  $('undo').onclick = () => { if (undo.length) { st = JSON.parse(undo.pop()); fillAsm(); refresh(); } };
  $('again').onclick = () => { seed++; refresh(); };
  addEventListener('hashchange', () => go(location.hash.slice(1), false)); addEventListener('popstate', () => go(location.hash.slice(1), false));
}
const fillAsm = () => document.querySelectorAll('#asm input').forEach(i => { i.value = st[i.dataset.a][i.dataset.i]; });
const valid = s => s && Object.keys(START).every(k => typeof s[k] === typeof START[k] && (!Array.isArray(START[k]) || Array.isArray(s[k]) && s[k].length === START[k].length && s[k].every(Number.isFinite)));
async function start(kept) {
  setup();
  if (!kept?.st) try { kept = JSON.parse(localStorage.getItem('jumpplan1')); } catch {}
  const old = valid(kept?.st); if (old) st = kept.st;
  try {
    [sim, hill] = await Promise.all([loadSim(), loadHill()]);
    blurred = boxBlur(boxBlur(hill, 3), 3); rough = boxBlur(hill.map((v, i) => Math.abs(v - blurred[i])), 4); relief = drawRelief();
    readLine(); if (!old) placeJump(); fillAsm(); compute();
    go(location.hash.slice(1) || kept?.step || 'map', false); fitLine(); show();
    const ro = new ResizeObserver(() => paint()); ro.observe($('stage'));
  } catch (e) { console.error(e); $('ttl').textContent = 'The planner could not start'; $('sub').textContent = 'This browser could not run the simulator or read the map. Try a recent version of Chrome, Safari or Firefox.'; }
}
if (window.claude?.hot?.ready) window.claude.hot.ready(d => start(d)); else start(window.claude?.hot?.data ?? {});
}
