// Reads a terrain file in the browser and turns it into a correction to the survey ground:
// readTerrain(file, frame, note) -> { x0, y0, s, w, h, d, info }. d[j * w + i] is metres to add at map position (x0 + i * s, y0 + j * s).
// Map positions are in height pixels: E = corner[0] + metres * x, N = corner[1] - metres * y.
{
const MAX_POINTS = 15e6, MAX_CELLS = 12e6, MAX_EDGE = 20, EDGE = 3; // EDGE: metres over which the file blends into the survey ground
const fail = text => { throw Object.assign(Error(text), { plain: true }); };
const rest = () => new Promise(r => setTimeout(r));

// ---- Coordinates: transverse Mercator on GRS80 (Krueger series), as used by ETRS-TM35FIN and ETRS-GKn ----
const F = 1 / 298.257222101, n = F / (2 - F), A = 6378137 / (1 + n) * (1 + n * n / 4 + n ** 4 / 64), e = Math.sqrt(F * (2 - F));
const H = [n / 2 - 2 * n * n / 3 + 5 * n ** 3 / 16, 13 * n * n / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240], G = [n / 2 - 2 * n * n / 3 + 37 * n ** 3 / 96, n * n / 48 + n ** 3 / 15, 17 * n ** 3 / 480];
function toLatLon(E, N, lon0, k0, E0) { // conformal latitude is enough here: both directions use it
  const xi = N / (A * k0), eta = (E - E0) / (A * k0); let a = xi, b = eta;
  G.forEach((g, i) => { const j = 2 * (i + 1); a -= g * Math.sin(j * xi) * Math.cosh(j * eta); b -= g * Math.cos(j * xi) * Math.sinh(j * eta); });
  return [Math.asin(Math.sin(a) / Math.cosh(b)), lon0 + Math.atan2(Math.sinh(b), Math.cos(a))];
}
function fromLatLon(chi, lon, lon0, k0, E0) {
  const t = Math.tan(chi), xi = Math.atan2(t, Math.cos(lon - lon0)), eta = Math.asinh(Math.sin(lon - lon0) / Math.hypot(t, Math.cos(lon - lon0))); let a = xi, b = eta;
  H.forEach((h, i) => { const j = 2 * (i + 1); a += h * Math.sin(j * xi) * Math.cosh(j * eta); b += h * Math.cos(j * xi) * Math.sinh(j * eta); });
  return [E0 + A * k0 * b, A * k0 * a];
}
// Coordinate systems a Finnish file may use, each as a linear map to and from map positions. Over 2 km the error is millimetres.
function systems(frame) {
  if (frame.own) return [frame.own];
  const rad = Math.PI / 180, { corner, metres, size } = frame, list = [], c = size / 2, d = size / 4;
  const add = (name, f) => {
    const at = (x, y) => f(corner[0] + metres * x, corner[1] - metres * y), o = at(c, c), l = at(c - d, c), r = at(c + d, c), u = at(c, c - d), v = at(c, c + d);
    const m = [(r[0] - l[0]) / 2 / d, (v[0] - u[0]) / 2 / d, (r[1] - l[1]) / 2 / d, (v[1] - u[1]) / 2 / d];
    for (const swap of [false, true]) {
      const [a, b, p, q] = swap ? [m[2], m[3], m[0], m[1]] : m, O = swap ? [o[1], o[0]] : o, det = a * q - b * p;
      list.push({ name, swap, px: (X, Y) => { const s = X - O[0], t = Y - O[1]; return [c + (q * s - b * t) / det, c + (a * t - p * s) / det]; }, file: (x, y) => { const s = x - c, t = y - c; return [O[0] + a * s + b * t, O[1] + p * s + q * t]; } });
    }
  };
  add('ETRS-TM35FIN', (E, N) => [E, N]);
  for (const zone of [26, 25, 27, 24, 28, 23, 29, 22, 30, 21, 31, 20, 19]) for (const full of [true, false])
    add(`ETRS-GK${zone}`, (E, N) => fromLatLon(...toLatLon(E, N, 27 * rad, 0.9996, 5e5), zone * rad, 1, 5e5 + (full ? zone * 1e6 : 0)));
  return list;
}
// The system that puts most of the sampled positions inside the map. xy(k) gives the k-th of `count` positions.
function detect(frame, count, xy) {
  const step = Math.max(1, Math.floor(count / 4000)); let best = null, most = 0;
  for (const sys of systems(frame)) {
    let hits = 0; for (let k = 0; k < count; k += step) { const [x, y] = sys.px(...xy(k)); if (x > 0 && y > 0 && x < frame.size && y < frame.size) hits++; }
    if (hits > most) { most = hits; best = sys; }
  }
  return best;
}
const elsewhere = (x, y, X, Y) => fail(`This file does not cover this hill, or its coordinates are in a system the planner does not know. The file runs from ${x.toFixed(0)}, ${y.toFixed(0)} to ${X.toFixed(0)}, ${Y.toFixed(0)}. Export it in ETRS-TM35FIN or ETRS-GK, in metres, or use it as a hill of its own.`);

// ---- Collecting points. Until the system is known they are kept as they are; after that only those on the map are kept. ----
class Points {
  constructor(frame) { this.frame = frame; this.n = 0; this.raw = []; this.sys = null; this.p = new Float32Array(3e5); this.box = [1 / 0, 1 / 0, -1 / 0, -1 / 0]; }
  add(X, Y, Z) {
    if (!(Math.abs(Z) < 9000)) return;
    const f = this.frame.seen; if (f) { if (f.k++ % f.every === 0) { f.xy.push(X, Y); if (f.xy.length > 4e5) { f.xy = f.xy.filter((_, i) => i % 4 < 2); f.every *= 2; } } return; } // only looking where the file is
    if (!this.sys) { this.raw.push(X, Y, Z); if (this.raw.length >= 3e6) this.settle(); return; }
    const [x, y] = this.sys.px(X, Y); if (!(x > 0 && y > 0 && x < this.frame.size && y < this.frame.size)) return;
    if (this.n >= MAX_POINTS) fail('The file has more than 15 million points on this hill. Export it as a grid with 0.5 m or 1 m spacing.');
    if (this.n * 3 + 3 > this.p.length) { const q = new Float32Array(this.p.length * 2); q.set(this.p); this.p = q; }
    this.p[this.n * 3] = x; this.p[this.n * 3 + 1] = y; this.p[this.n * 3 + 2] = Z; this.n++;
  }
  settle() {
    const r = this.raw, b = this.box; for (let i = 0; i < r.length; i += 3) { b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); }
    this.sys = detect(this.frame, r.length / 3, k => [r[k * 3], r[k * 3 + 1]]); this.raw = [];
    if (this.sys) for (let i = 0; i < r.length; i += 3) this.add(r[i], r[i + 1], r[i + 2]);
  }
  done() { if (this.frame.seen) return this; if (!this.sys) this.settle(); if (!this.sys && this.box[0] === 1 / 0) fail('No points with x, y and height were found in the file.'); if (!this.sys || this.n < 3) elsewhere(...this.box); return this; }
}

// ---- File formats ----
async function* lines(file, note) {
  const reader = file.stream().getReader(), dec = new TextDecoder('latin1'); let left = '', read = 0;
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    read += value.length; const part = (left + dec.decode(value, { stream: true })).split(/\r\n|\n|\r(?!$)/); left = part.pop(); yield part; note(`Reading ${Math.round(read / file.size * 100)}%`); await rest();
  }
  if (left) yield [left];
}
// Text with one point per line. The columns may start with a point number and end with anything.
async function readXyz(file, frame, note) {
  const pts = new Points(frame); let split = null, col = 0, bad = 0, any = false;
  for await (const part of lines(file, note)) {
    if (!split) {
      const first = part.slice(0, 2000).map(l => l.trim()).filter(l => /^[-+.\d]/.test(l) && l.length > 4); if (!first.length) continue;
      const l = first[Math.min(3, first.length - 1)], semi = l.includes(';'), comma = !semi && (/,\s/.test(l) || !/\s/.test(l)), deci = !comma && /\d,\d/.test(l);
      const sep = semi ? ';' : comma ? ',' : /\s+/; split = s => { const v = s.trim().split(sep); return deci ? v.map(q => +q.replace(',', '.')) : v.map(Number); };
      const rows = first.map(split), wide = Math.min(6, rows[0].length); let found = !!(frame.seen || frame.own);
      if (found && rows[0].length > 3 && !(Math.abs(rows[0][0]) >= 1e3 && Math.abs(rows[0][1]) >= 1e3)) col = 1; // a point number first
      for (let c = 0; c + 2 < wide && !found; c++) if (rows.every(r => Number.isFinite(r[c + 2])) && detect(frame, rows.length, k => [rows[k][c], rows[k][c + 1]])) { col = c; found = true; }
      if (!found || frame.seen || frame.own) for (let c = 0; c + 2 < wide; c++) if (Math.abs(rows[0][c]) >= 1e5 && Math.abs(rows[0][c + 1]) >= 1e5 && Math.abs(rows[0][c + 2]) < 9000) { col = c; break; }
    }
    for (const l of part) { if (!l) continue; const v = split(l), Z = v[col + 2]; if (Number.isFinite(v[col]) && Number.isFinite(v[col + 1]) && Number.isFinite(Z)) { pts.add(v[col], v[col + 1], Z); any = true; } else bad++; }
  }
  if (!any) fail('The planner could not find points in this file. It reads XYZ or CSV text, ASCII grid, GeoTIFF, LandXML, DXF and LAS.');
  return { points: pts.done(), kind: 'XYZ points' };
}
async function readAsc(file, note) {
  const head = {}; let data = null, k = 0;
  for await (const part of lines(file, note)) for (const l of part) {
    const m = !data && l.match(/^\s*([a-z_]+)\s+(\S+)/i);
    if (m) { head[m[1].toLowerCase()] = +m[2].replace(',', '.'); continue; }
    if (!l.trim()) continue;
    if (!data) { if (!(head.ncols > 1 && head.nrows > 1 && head.cellsize > 0)) fail('The grid file has no valid ncols, nrows and cellsize.'); if (head.ncols * head.nrows > 1.5e8) fail('The grid is too large. Crop it to the slopes.'); data = new Float32Array(head.ncols * head.nrows).fill(NaN); }
    for (const t of l.trim().split(/\s+/)) { const v = +t; if (k < data.length) data[k++] = v === head.nodata_value ? NaN : v; }
  }
  if (!data || k < data.length) fail('The grid file ends before all rows are there.');
  const c = head.cellsize, half = 'xllcenter' in head ? 0 : c / 2;
  return { grid: { w: head.ncols, h: head.nrows, data, m: [(head.xllcenter ?? head.xllcorner) + half, c, 0, (head.yllcenter ?? head.yllcorner) + half + (head.nrows - 1) * c, 0, -c] }, kind: 'ASCII grid' };
}
function lzw(src) { // TIFF flavour: codes from the high bit, width grows one code early
  let out = new Uint8Array(src.length * 4 + 1024), o = 0, bits = 0, nb = 0, width = 9, next = 258, old = -1; const pre = new Int32Array(4097), end = new Uint8Array(4097), len = new Uint16Array(4097);
  for (let i = 0; i < 256; i++) { end[i] = i; len[i] = 1; pre[i] = -1; }
  for (let i = 0; ;) {
    while (nb < width) { if (i >= src.length) return out.subarray(0, o); bits = (bits << 8 | src[i++]) & 0xffffff; nb += 8; }
    const code = bits >> nb - width & (1 << width) - 1; nb -= width;
    if (code === 257) return out.subarray(0, o);
    if (code === 256) { width = 9; next = 258; old = -1; continue; }
    const from = code < next ? code : old, L = len[from] + (code < next ? 0 : 1);
    if (from < 0) fail('The GeoTIFF is damaged.');
    if (o + L > out.length) { const q = new Uint8Array(Math.max(out.length * 2, o + L)); q.set(out); out = q; }
    let c = from, p = o + len[from] - 1; while (c >= 0) { out[p--] = end[c]; c = pre[c]; }
    if (code >= next) out[o + L - 1] = out[o];
    if (old >= 0 && next < 4096) { pre[next] = old; end[next] = out[o]; len[next] = len[old] + 1; next++; }
    o += L; old = code; if (next >= (1 << width) - 1 && width < 12) width++;
  }
}
async function readTiff(file, note) {
  const buf = await file.arrayBuffer(), v = new DataView(buf), le = v.getUint16(0) === 0x4949, u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
  if (u16(2) === 43) fail('This is a BigTIFF. Save it as a normal GeoTIFF, or crop it to the slopes.');
  const tag = {}, dir = u32(4), size = { 1: 1, 2: 1, 3: 2, 4: 4, 6: 1, 8: 2, 9: 4, 11: 4, 12: 8 };
  for (let i = 0; i < u16(dir); i++) {
    const o = dir + 2 + i * 12, type = u16(o + 2), count = u32(o + 4), at = (size[type] ?? 8) * count <= 4 ? o + 8 : u32(o + 8);
    if (type === 2) { tag[u16(o)] = String.fromCharCode(...new Uint8Array(buf, at, count)).replace(/\0.*$/s, ''); continue; }
    const get = { 1: k => v.getUint8(at + k), 3: k => u16(at + 2 * k), 4: k => u32(at + 4 * k), 12: k => v.getFloat64(at + 8 * k, le) }[type]; if (get) tag[u16(o)] = Array.from({ length: count }, (_, k) => get(k));
  }
  const w = tag[256][0], h = tag[257][0], bps = tag[258]?.[0] ?? 1, fmt = tag[339]?.[0] ?? 1, spp = tag[277]?.[0] ?? 1, zip = tag[259]?.[0] ?? 1, pred = tag[317]?.[0] ?? 1, planar = tag[284]?.[0] ?? 1, B = bps / 8;
  if (w * h > 1.5e8) fail('The GeoTIFF is too large. Crop it to the slopes.');
  if (bps < 16) fail('This GeoTIFF is a picture, not heights. Export the terrain model with heights in metres.');
  if (![1, 5, 8, 32946].includes(zip)) fail('The planner cannot read this GeoTIFF’s compression. Save it with LZW, Deflate or no compression.');
  const read = { '3-32': 'getFloat32', '3-64': 'getFloat64', '1-16': 'getUint16', '2-16': 'getInt16', '1-32': 'getUint32', '2-32': 'getInt32' }[`${fmt}-${bps}`]; if (!read) fail('The planner cannot read this GeoTIFF’s number type. Save it as 32-bit float.');
  const none = tag[42113] === undefined ? NaN : parseFloat(tag[42113]), data = new Float32Array(w * h).fill(NaN), tiled = !!tag[324], tw = tiled ? tag[322][0] : w, th = tiled ? tag[323][0] : tag[278]?.[0] ?? h, across = Math.ceil(w / tw), off = tag[324] ?? tag[273], len = tag[325] ?? tag[279], ch = planar === 2 ? 1 : spp;
  for (let t = 0; t < across * Math.ceil(h / th); t++) {
    if (!len[t]) continue; // an empty tile
    let b = new Uint8Array(buf, off[t], len[t]);
    if (zip === 5) b = lzw(b); else if (zip !== 1) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); else b = b.slice();
    const X = t % across * tw, Y = Math.floor(t / across) * th, row = tw * ch * B, rows = Math.min(th, h - Y); let little = le;
    if (pred === 3) { // floating point: bytes are split by weight, then differenced
      for (let y = 0; y < rows; y++) { const r = b.subarray(y * row, (y + 1) * row); for (let i = ch; i < row; i++) r[i] += r[i - ch]; const c = r.slice(), m = tw * ch; for (let i = 0; i < m; i++) for (let k = 0; k < B; k++) r[i * B + k] = c[k * m + i]; } little = false;
    }
    const d = new DataView(b.buffer, b.byteOffset, b.length);
    if (pred === 2) for (let y = 0; y < rows; y++) for (let x = ch; x < tw * ch; x++) { // differences between whole numbers of the same width
      const o = y * row + x * B, p = o - ch * B; if (o + B > b.length) break;
      if (B === 2) d.setUint16(o, d.getUint16(o, little) + d.getUint16(p, little), little); else if (B === 4) d.setUint32(o, d.getUint32(o, little) + d.getUint32(p, little), little); else d.setBigUint64(o, d.getBigUint64(o, little) + d.getBigUint64(p, little), little);
    }
    for (let y = 0; y < rows; y++) for (let x = 0; x < tw; x++) {
      const o = y * row + x * ch * B; if (o + B > b.length) break; const z = d[read](o, little);
      if (X + x < w) data[(Y + y) * w + X + x] = z === none || Math.fround(z) === Math.fround(none) || Math.abs(z) > 9000 ? NaN : z;
    }
    if (t % 200 === 0) { note(`Reading ${Math.round(t / off.length * 100)}%`); await rest(); }
  }
  const keys = tag[34735] ?? []; let half = 0.5; for (let i = 4; i < keys.length; i += 4) if (keys[i] === 1025 && keys[i + 3] === 2) half = 0; // PixelIsPoint
  let m; const T = tag[34264], s = tag[33550], p = tag[33922];
  if (T) m = [T[3], T[0], T[1], T[7], T[4], T[5]]; else if (s && p) m = [p[3] - p[0] * s[0], s[0], 0, p[4] + p[1] * s[1], 0, -s[1]]; else fail('The TIFF has no position information. Export it as a GeoTIFF.');
  m[0] += half * (m[1] + m[2]); m[3] += half * (m[4] + m[5]);
  return { grid: { w, h, data, m }, kind: 'GeoTIFF' };
}
async function readXml(file, note) {
  if (file.size > 4.5e8) fail('The LandXML file is too large. Crop it to the slopes.');
  const text = await file.text(); if (/<(?:\w+:)?Imperial\b/.test(text)) fail('The LandXML file is in feet. Export it in metres.');
  let best = null;
  for (const s of text.matchAll(/<(?:\w+:)?Surface\s[\s\S]*?<\/(?:\w+:)?Surface>/g)) {
    note('Reading the surface'); await rest();
    const id = new Map(), p = [], t = [];
    for (const m of s[0].matchAll(/<(?:\w+:)?P\s[^>]*?\bid="([^"]*)"[^>]*>\s*([^<]*)</g)) { const v = m[2].trim().split(/\s+/).map(Number); if (v.length > 2) { id.set(m[1], p.length / 3); p.push(v[0], v[1], v[2]); } }
    for (const m of s[0].matchAll(/<(?:\w+:)?F(\s[^>]*)?>\s*([^<]*)</g)) { if (/\bi="1"/.test(m[1] ?? '')) continue; const v = m[2].trim().split(/\s+/).map(k => id.get(k)); if (v.length > 2 && !v.slice(0, 3).includes(undefined)) t.push(v[0], v[1], v[2]); }
    if (t.length > (best?.t.length ?? 0)) best = { p, t };
  }
  if (!best) fail('The LandXML file has no triangulated surface.');
  return { tin: best, kind: 'LandXML surface' };
}
async function readDxf(file, frame, note) {
  const p = [], t = [], loose = []; let code = null, type = '', c = {}, mesh = null, xs = [];
  const corner = i => [c[10 + i], c[20 + i], c[30 + i]], vertex = v => { p.push(...v); return p.length / 3 - 1; };
  const flush = () => {
    if (type === '3DFACE') { const v = [0, 1, 2, 3].map(corner), i = v.slice(0, 3).map(vertex); t.push(...i); if (v[3][0] !== undefined && v[3].some((q, k) => q !== v[2][k])) t.push(i[0], i[2], vertex(v[3])); }
    else if (type === 'POLYLINE') mesh = c[70] & 64 ? [] : null;
    else if (type === 'VERTEX') { if (!mesh) loose.push(...corner(0)); else if (c[70] & 64) mesh.push(vertex(corner(0))); else { const f = [71, 72, 73, 74].map(k => mesh[Math.abs(c[k] ?? 0) - 1]).filter(k => k !== undefined); if (f.length > 2) t.push(f[0], f[1], f[2]); if (f.length > 3) t.push(f[0], f[2], f[3]); } }
    else if (type === 'POINT') loose.push(...corner(0)); else if (type === 'LINE') loose.push(...corner(0), ...corner(1));
    else if (type === 'LWPOLYLINE') for (const [x, y] of xs) loose.push(x, y, c[38] ?? 0);
  };
  for await (const part of lines(file, note)) for (const l of part) {
    if (code === null) { code = parseInt(l); continue; }
    if (code === 0) { flush(); type = l.trim(); c = {}; xs = []; } else if (code >= 10 && code < 80) { const v = parseFloat(l); c[code] = v; if (type === 'LWPOLYLINE') { if (code === 10) xs.push([v, 0]); else if (code === 20 && xs.length) xs.at(-1)[1] = v; } }
    code = null;
  }
  if (t.length) return { tin: { p, t }, kind: 'DXF surface' };
  const pts = new Points(frame); for (let i = 0; i < loose.length; i += 3) if (loose[i + 2]) pts.add(loose[i], loose[i + 1], loose[i + 2]);
  if (!pts.raw.length && !pts.n) fail('The DXF file has no 3D faces, and no points or lines with heights.');
  return { points: pts.done(), kind: 'DXF points and lines' };
}
async function readLas(file, frame, note) {
  const h = new DataView(await file.slice(0, 375).arrayBuffer()), f64 = o => h.getFloat64(o, true), fmt = h.getUint8(104);
  if (fmt & 0x80) fail('This is a compressed LAZ file. Convert it to LAS, or export the ground as a grid.');
  const start = h.getUint32(96, true), rec = h.getUint16(105, true), total = h.getUint8(25) >= 4 ? Number(h.getBigUint64(247, true)) : h.getUint32(107, true), sc = [131, 139, 147].map(f64), of = [155, 163, 171].map(f64);
  const kinds = at => fmt < 6 ? at.getUint8(15) & 31 : at.getUint8(16), stride = Math.max(1, Math.ceil(total / 4e7)), CH = 200000;
  let ground = false; { const v = new DataView(await file.slice(start, start + rec * Math.min(total, 1e6)).arrayBuffer()); for (let i = 0; (i + 1) * rec <= v.byteLength && !ground; i++) ground = kinds(new DataView(v.buffer, i * rec, rec)) === 2; }
  const pts = new Points(frame), k0 = fmt < 6 ? 15 : 16, mask = fmt < 6 ? 31 : 255;
  for (let a = 0; a < total; a += CH) {
    const v = new DataView(await file.slice(start + a * rec, start + Math.min(total, a + CH) * rec).arrayBuffer());
    for (let o = 0; o + rec <= v.byteLength; o += rec * stride) { if (ground && (v.getUint8(o + k0) & mask) !== 2) continue; pts.add(v.getInt32(o, true) * sc[0] + of[0], v.getInt32(o + 4, true) * sc[1] + of[1], v.getInt32(o + 8, true) * sc[2] + of[2]); }
    note(`Reading ${Math.round(a / total * 100)}%`); await rest();
  }
  return { points: pts.done(), kind: ground ? 'LAS ground points' : 'LAS points', warn: ground ? '' : 'The file does not mark which points are ground, so trees and lifts may be included.' };
}
async function parse(file, frame, note) {
  const b = new Uint8Array(await file.slice(0, 65536).arrayBuffer()), s = String.fromCharCode(...b.subarray(0, 4)), text = new TextDecoder('latin1').decode(b);
  if (['II*\0', 'MM\0*', 'II+\0', 'MM\0+'].includes(s)) return readTiff(file, note);
  if (s === 'LASF') return readLas(file, frame, note);
  if (s.startsWith('PK')) fail('This is a zip file. Unpack it and choose the terrain file inside.');
  if (s.startsWith('AC1')) fail('This is a DWG drawing. Save it as DXF.');
  if (text.startsWith('AutoCAD Binary DXF')) fail('This is a binary DXF. Save it as a text (ASCII) DXF.');
  if (/<(?:\w+:)?LandXML/.test(text)) return readXml(file, note);
  if (/^\s*ncols\s/i.test(text)) return readAsc(file, note);
  if (/^\s*(999\s*\r?\n[^\n]*\n\s*)*0\s*\r?\n\s*SECTION/.test(text)) return readDxf(file, frame, note);
  if (b.includes(0)) fail('The planner does not know this file type. It reads XYZ or CSV text, ASCII grid, GeoTIFF, LandXML, DXF and LAS.');
  return readXyz(file, frame, note);
}

// ---- To a regular grid on the map ----
// Running mean over a (2r + 1)-wide square; outside the grid counts as 0.
function mean(a, w, h, r) {
  let src = a;
  for (const [L, s, M, t] of [[w, 1, h, w], [h, w, w, 1]]) { const o = new Float32Array(a.length); for (let m = 0; m < M; m++) { let sum = 0; for (let k = 0; k < Math.min(r, L); k++) sum += src[m * t + k * s]; for (let k = 0; k < L; k++) { if (k + r < L) sum += src[m * t + (k + r) * s]; if (k - r - 1 >= 0) sum -= src[m * t + (k - r - 1) * s]; o[m * t + k * s] = sum / (2 * r + 1); } } src = o; }
  return src;
}
window.readTerrain = async (file, frame, note = () => {}, known = null) => {
  const got = known ?? await parse(file, frame, note), mpp = frame.metres; let sys, x0, y0, x1, y1, step, area;
  note('Building the ground'); await rest();
  const box = f => { x0 = y0 = 1 / 0; x1 = y1 = -1 / 0; f((x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }); };
  if (got.grid) {
    const g = got.grid; let k = Math.floor(0.5 / Math.hypot(g.m[1], g.m[4]) + 1e-6);
    if (k > 1) { // finer than 0.5 m: average
      const w = Math.floor(g.w / k), h = Math.floor(g.h / k), d = new Float32Array(w * h), m = g.m;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let s = 0, c = 0; for (let b = 0; b < k; b++) for (let a = 0; a < k; a++) { const z = g.data[(j * k + b) * g.w + i * k + a]; if (z === z) { s += z; c++; } } d[j * w + i] = c * 2 >= k * k ? s / c : NaN; }
      Object.assign(g, { w, h, data: d, m: [m[0] + (k - 1) / 2 * (m[1] + m[2]), m[1] * k, m[2] * k, m[3] + (k - 1) / 2 * (m[4] + m[5]), m[4] * k, m[5] * k] });
    }
    const m = g.m, at = (i, j) => [m[0] + i * m[1] + j * m[2], m[3] + i * m[4] + j * m[5]];
    sys = detect(frame, 1600, k => at((k % 40 + .5) / 40 * g.w, (Math.floor(k / 40) + .5) / 40 * g.h)); if (!sys) elsewhere(...at(0, g.h - 1), ...at(g.w - 1, 0));
    box(f => { for (const q of [[0, 0], [g.w - 1, 0], [0, g.h - 1], [g.w - 1, g.h - 1]]) f(...sys.px(...at(...q))); }); step = Math.hypot(m[1], m[4]);
  } else if (got.tin) {
    const { p } = got.tin; sys = detect(frame, p.length / 3, k => [p[k * 3], p[k * 3 + 1]]);
    if (!sys) { box(f => { for (let i = 0; i < p.length; i += 3) f(p[i], p[i + 1]); }); elsewhere(x0, y0, x1, y1); }
    for (let i = 0; i < p.length; i += 3) [p[i], p[i + 1]] = sys.px(p[i], p[i + 1]);
    box(f => { for (let i = 0; i < p.length; i += 3) f(p[i], p[i + 1]); }); step = 0.5;
  } else {
    const { p, n } = got.points; sys = got.points.sys; box(f => { for (let i = 0; i < n; i++) f(p[i * 3], p[i * 3 + 1]); });
    const cw = 1 / mpp, W = Math.ceil((x1 - x0) / cw) + 1, seen = new Uint8Array(W * (Math.ceil((y1 - y0) / cw) + 1)); let used = 0; // cells of 1 m
    for (let i = 0; i < n; i++) { const k = Math.floor((y0 === y1 ? 0 : p[i * 3 + 1] - y0) / cw) * W + Math.floor((p[i * 3] - x0) / cw); if (!seen[k]) { seen[k] = 1; used++; } }
    step = n / used > 2 ? 0.5 : 1;
  }
  step = step > 1.99 ? 2 : step > 0.99 ? 1 : 0.5;
  // Grid nodes include the survey's own (cell centres), so adding the correction reproduces the file exactly at the nodes.
  let s, w, h, X0, Y0; for (; ; step *= 2) { s = step / mpp; const lo = v => Math.max(0, Math.floor((v - 0.5) / s)), hi = v => Math.min((frame.size - 1) / s, Math.ceil((v - 0.5) / s)); const a = lo(x0), b = lo(y0); w = hi(x1) - a + 1; h = hi(y1) - b + 1; X0 = 0.5 + a * s; Y0 = 0.5 + b * s; if (w * h <= MAX_CELLS || step >= 2) break; }
  const z = new Float32Array(w * h).fill(NaN);
  const triangle = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (!det) return;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - X0) / s - 1e-6)), i1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) - X0) / s + 1e-6)), j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - Y0) / s - 1e-6)), j1 = Math.min(h - 1, Math.floor((Math.max(ay, by, cy) - Y0) / s + 1e-6));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = X0 + i * s - cx, y = Y0 + j * s - cy, u = ((by - cy) * x + (cx - bx) * y) / det, v = ((cy - ay) * x + (ax - cx) * y) / det; if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) z[j * w + i] = u * az + v * bz + (1 - u - v) * cz; }
  };
  if (got.grid) {
    const g = got.grid, m = g.m, det = m[1] * m[5] - m[2] * m[4];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const [X, Y] = sys.file(X0 + i * s, Y0 + j * s), p = X - m[0], q = Y - m[3]; let u = (m[5] * p - m[2] * q) / det, v = (m[1] * q - m[4] * p) / det;
      if (!(u >= -1e-3 && v >= -1e-3 && u <= g.w - 1 + 1e-3 && v <= g.h - 1 + 1e-3)) continue; u = Math.min(Math.max(u, 0), g.w - 1.0001); v = Math.min(Math.max(v, 0), g.h - 1.0001);
      const a = Math.floor(u), b = Math.floor(v), k = b * g.w + a, du = u - a, dv = v - b; z[j * w + i] = (g.data[k] * (1 - du) + g.data[k + 1] * du) * (1 - dv) + (g.data[k + g.w] * (1 - du) + g.data[k + g.w + 1] * du) * dv;
    }
  } else if (got.tin) { const { p, t } = got.tin; for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3; triangle(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]); } }
  else { // points: average those in the same cell, then triangulate
    const { p, n } = got.points, slot = new Int32Array(w * h).fill(-1), sum = []; let used = 0; const S = new Float64Array(Math.min(n, w * h) * 4);
    for (let i = 0; i < n; i++) { const k = Math.min(h - 1, Math.max(0, Math.round((p[i * 3 + 1] - Y0) / s))) * w + Math.min(w - 1, Math.max(0, Math.round((p[i * 3] - X0) / s))); let o = slot[k]; if (o < 0) o = slot[k] = used++; S[o * 4] += p[i * 3]; S[o * 4 + 1] += p[i * 3 + 1]; S[o * 4 + 2] += p[i * 3 + 2]; S[o * 4 + 3]++; }
    const xy = new Float64Array(used * 2), hz = new Float64Array(used); for (let o = 0; o < used; o++) { const c = S[o * 4 + 3]; xy[o * 2] = S[o * 4] / c; xy[o * 2 + 1] = S[o * 4 + 1] / c; hz[o] = S[o * 4 + 2] / c; }
    note('Connecting the points'); await rest();
    const t = new Delaunator(xy).triangles, far = (MAX_EDGE / mpp) ** 2, gap = (a, b) => (xy[a * 2] - xy[b * 2]) ** 2 + (xy[a * 2 + 1] - xy[b * 2 + 1]) ** 2;
    for (let i = 0; i < t.length; i += 3) { const a = t[i], b = t[i + 1], c = t[i + 2]; if (gap(a, b) > far || gap(b, c) > far || gap(c, a) > far) continue; triangle(xy[a * 2], xy[a * 2 + 1], hz[a], xy[b * 2], xy[b * 2 + 1], hz[b], xy[c * 2], xy[c * 2 + 1], hz[c]); }
  }
  note('Fitting it to the survey ground'); await rest();
  for (let pass = 0; pass < 3; pass++) { const add = []; for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (z[k] === z[k]) continue; let q = 0, c = 0; for (const o of [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]) if (z[k + o] === z[k + o]) { q += z[k + o]; c++; } if (c > 4) add.push(k, q / c); } for (let a = 0; a < add.length; a += 2) z[add[a]] = add[a + 1]; if (!add.length) break; } // small holes
  if (frame.own) return ownGround(z, X0, Y0, s, w, h, step, frame, { name: file.name, kind: got.kind, step, warn: got.warn || '' });
  // Heights may be in another height system: only the shape matters, so the file is moved to match the survey.
  const diff = []; let cells = 0; const every = Math.max(1, Math.floor(w * h / 2e5));
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) if (z[k] === z[k]) { cells++; z[k] -= frame.ground(X0 + i * s, Y0 + j * s); if (k % every === 0) diff.push(z[k]); }
  if (cells * step * step < 200 || diff.length < 20) fail('The file covers too little of this hill to be useful.');
  diff.sort((a, b) => a - b); const shift = diff[diff.length >> 1], off = diff.map(v => Math.abs(v - shift)).sort((a, b) => a - b);
  const R = Math.max(1, Math.round(EDGE / step / 2)), ok = Float32Array.from(z, v => v === v ? 1 : 0), core = mean(ok, w, h, R).map(v => v > 1 - 1e-4 ? 1 : 0), blend = mean(core, w, h, R);
  const d = z.map((v, k) => v === v ? (v - shift) * blend[k] : 0); area = cells * step * step;
  return { x0: X0, y0: Y0, s, w, h, d, blend: Uint8Array.from(blend, v => Math.round(v * 255)), info: { name: file.name, kind: got.kind, system: sys.name, step, area, shift, typical: off[off.length >> 1], wide: off[Math.floor(off.length * .95)], warn: got.warn || '' } };
};
// Fits the hill's coarse square to the file, and fills it smoothly where the file has nothing.
function ownGround(z, x0, y0, s, w, h, step, frame, info) {
  const n = frame.size, survey = new Float32Array(n * n).fill(NaN); let cells = 0; for (const v of z) if (v === v) cells++;
  if (cells * step * step < 5000) fail('The file covers too small an area for a jump.');
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = Math.round((x + 0.5 - x0) / s), j = Math.round((y + 0.5 - y0) / s); if (i >= 0 && j >= 0 && i < w && j < h) survey[y * n + x] = z[j * w + i]; }
  const fill = (a, m) => { // each empty value from a half-size version of the same picture
    if (m < 2 || !a.includes(NaN)) return a;
    const k = Math.ceil(m / 2), b = new Float32Array(k * k).fill(NaN);
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) { let q = 0, c = 0; for (let v = 2 * y; v < Math.min(m, 2 * y + 2); v++) for (let u = 2 * x; u < Math.min(m, 2 * x + 2); u++) { const g = a[v * m + u]; if (g === g) { q += g; c++; } } if (c) b[y * k + x] = q / c; }
    fill(b, k);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { if (a[y * m + x] === a[y * m + x]) continue; const u = Math.min(Math.max((x - 0.5) / 2, 0), k - 1.001), v = Math.min(Math.max((y - 0.5) / 2, 0), k - 1.001), i = Math.floor(u), j = Math.floor(v), p = u - i, r = v - j; a[y * m + x] = k < 2 ? b[0] : (b[j * k + i] * (1 - p) + b[j * k + i + 1] * p) * (1 - r) + (b[(j + 1) * k + i] * (1 - p) + b[(j + 1) * k + i + 1] * p) * r; }
    return a;
  };
  fill(survey, n);
  const at = (x, y) => { x = Math.min(Math.max(x - 0.5, 0), n - 1.001); y = Math.min(Math.max(y - 0.5, 0), n - 1.001); const i = Math.floor(x), j = Math.floor(y), p = x - i, r = y - j, k = j * n + i; return (survey[k] * (1 - p) + survey[k + 1] * p) * (1 - r) + (survey[k + n] * (1 - p) + survey[k + n + 1] * p) * r; };
  const blend = new Uint8Array(w * h), d = new Float32Array(w * h);
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) if (z[k] === z[k]) { blend[k] = 255; d[k] = z[k] - at(x0 + i * s, y0 + j * s); }
  return { survey, fine: { x0, y0, s, w, h, d, blend, info: { ...info, system: 'its own coordinates', area: cells * step * step } } };
}
// A hill from the file alone: a square of size * metres placed on the middle of its data. Coordinates may be in any system in metres.
window.readHill = async (file, size, metres, note = () => {}) => {
  const seen = { k: 0, every: 1, xy: [] }, got = await parse(file, { seen }, note), g = got.grid, m = g?.m;
  if (g) for (let k = 0, by = Math.max(1, Math.floor(g.w * g.h / 2e5)); k < g.data.length; k += by) { if (g.data[k] !== g.data[k]) continue; const i = k % g.w, j = Math.floor(k / g.w); seen.xy.push(m[0] + i * m[1] + j * m[2], m[3] + i * m[4] + j * m[5]); }
  if (got.tin) for (let i = 0; i < got.tin.p.length; i += 3) seen.xy.push(got.tin.p[i], got.tin.p[i + 1]);
  const sort = o => Float64Array.from({ length: seen.xy.length / 2 }, (_, i) => seen.xy[i * 2 + o]).sort(), X = sort(0), Y = sort(1), n = X.length; if (n < 3) fail('No points with x, y and height were found in the file.');
  const mid = a => a[n - 1] - a[0] <= size * metres ? (a[0] + a[n - 1]) / 2 : a[n >> 1], north = v => v > 3e6 && v < 9.5e6; let cx = mid(X), cy = mid(Y);
  if (Math.abs(cx) <= 180 && Math.abs(cy) <= 180 && X[n - 1] - X[0] < 2 && Y[n - 1] - Y[0] < 2) fail('The file is in degrees. Export it in a coordinate system in metres, such as UTM.');
  if (Math.min(X[n - 1] - X[0], Y[n - 1] - Y[0]) < 20 || Math.max(X[n - 1] - X[0], Y[n - 1] - Y[0]) < 80) fail('The file covers too small an area for a jump. Check that it is in metres.');
  const swap = got.kind.startsWith('LandXML') || north(cx) && !north(cy); if (swap) [cx, cy] = [cy, cx]; // some files give north first
  const half = size * metres / 2, corner = [Math.round(cx - half), Math.round(cy + half)];
  const own = { name: '', swap, px: (a, b) => swap ? [(b - corner[0]) / metres, (corner[1] - a) / metres] : [(a - corner[0]) / metres, (corner[1] - b) / metres], file: (x, y) => { const e = corner[0] + metres * x, v = corner[1] - metres * y; return swap ? [v, e] : [e, v]; } };
  return { ...await readTerrain(file, { corner, metres, size, own, ground: () => 0 }, note, got.points ? null : got), corner, cut: Math.max(X[n - 1] - X[0], Y[n - 1] - Y[0]) > size * metres };
};
window.terrainKit = { lines, readXml, readTiff }; // used by park.js and finland.js
}
