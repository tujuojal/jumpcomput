// "Test a design": opens a finished surface or side profile (DXF or LandXML), finds the takeoffs along a line and sends riders over it.
// Nothing is built here: the surface is used exactly as drawn, without smoothing. app.js calls openPark(api) once and passes the simulator and the rider settings.
{
const DX = 0.25, H = 0.05, FIELDS = 10; // DX as in app.js; H: metres between heights when looking for the lip
const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), num = (v, d = 1) => v.toFixed(d), kmh = v => Math.round(v * 3.6);
const fail = text => { throw Object.assign(Error(text), { plain: true }); }, rest = () => new Promise(r => setTimeout(r)), ang = s => Math.atan(s) * 180 / Math.PI;

// ---- Reading DXF: faces and meshes with their layers, and lines for a side profile. Blocks are put in place. ----
const UNITS = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 21: 1200 / 3937 };
async function readDxf(file, note) {
  const blocks = new Map(), top = { p: [], t: [], l: [], lines: [], ins: [], other: new Set() }, layers = [], layerId = new Map();
  let box = top, code = null, type = '', name = '', c = {}, all = [], mesh = null, poly = null, unit = 0, variable = '', section = '';
  const layer = n => { if (!layerId.has(n)) { layerId.set(n, layers.length); layers.push(n); } return layerId.get(n); };
  const tri = (a, b, d, l) => { box.t.push(a, b, d); box.l.push(l); }, vertex = (x, y, z) => { box.p.push(x, y, z ?? 0); return box.p.length / 3 - 1; };
  const line = pts => { if (pts.length > 1) box.lines.push(pts); };
  // Points of an arc between a and b; bulge is the tangent of a quarter of its angle.
  const bulged = (a, b, u) => {
    if (!u) return [b]; const n = Math.max(2, Math.ceil(Math.abs(Math.atan(u)) * 40)), dx = b[0] - a[0], dy = b[1] - a[1], f = (1 - u * u) / (4 * u), cx = (a[0] + b[0]) / 2 - dy * f, cy = (a[1] + b[1]) / 2 + dx * f, w = 4 * Math.atan(u);
    return Array.from({ length: n }, (_, i) => { const q = w * (i + 1) / n, x = a[0] - cx, y = a[1] - cy; return i === n - 1 ? b : [cx + x * Math.cos(q) - y * Math.sin(q), cy + x * Math.sin(q) + y * Math.cos(q), a[2]]; });
  };
  const chain = (v, closed) => { const o = [v[0].slice(0, 3)]; for (let i = 1; i < v.length + (closed ? 1 : 0); i++) o.push(...bulged(v[i - 1], v[i % v.length].slice(0, 3), v[i - 1][3])); line(o); };
  const points = (x = 10) => { const o = []; for (const [k, v] of all) if (k === x) o.push([v, 0, 0]); else if (k === x + 10 && o.length) o.at(-1)[1] = v; else if (k === x + 20 && o.length) o.at(-1)[2] = v; return o; };
  const flush = () => {
    const l = c[8] ?? '0', at = i => [c[10 + i], c[20 + i], c[30 + i] ?? 0];
    if (section === 'HEADER') return;
    if (type === 'BLOCK') { box = { ...top, p: [], t: [], l: [], lines: [], ins: [], base: at(0) }; blocks.set(c[2], box); }
    else if (type === 'ENDBLK') box = top;
    else if (section !== 'ENTITIES' && section !== 'BLOCKS') return;
    else if (type === '3DFACE') { const id = layer(l), a = vertex(...at(0)), b = vertex(...at(1)), d = vertex(...at(2)); tri(a, b, d, id); if (c[13] !== undefined && (c[13] !== c[12] || c[23] !== c[22] || c[33] !== c[32])) tri(a, d, vertex(...at(3)), id); }
    else if (type === 'POLYLINE') { const f = c[70] | 0; poly = { f, m: c[71] | 0, n: c[72] | 0, z: c[30] ?? 0, id: f & 80 ? layer(l) : 0, v: [] }; }
    else if (type === 'VERTEX' && poly) {
      const f = c[70] | 0;
      if (poly.f & 64) { if (f & 64) poly.v.push(vertex(...at(0))); else { const q = [71, 72, 73, 74].map(k => poly.v[Math.abs(c[k] ?? 0) - 1]).filter(k => k !== undefined); if (q.length > 2) tri(q[0], q[1], q[2], poly.id); if (q.length > 3) tri(q[0], q[2], q[3], poly.id); } }
      else if (poly.f & 16) poly.v.push(vertex(...at(0))); else if (!(f & 16)) poly.v.push([c[10], c[20], poly.f & 8 ? c[30] ?? 0 : poly.z, c[42] ?? 0]);
    } else if (type === 'SEQEND' && poly) {
      const { f, m, n, v, id } = poly;
      if (f & 16) { for (let i = 0; i < m - (f & 1 ? 0 : 1); i++) for (let j = 0; j < n - (f & 32 ? 0 : 1); j++) { const q = (a, b) => v[a % m * n + b % n], [a, b, d, e] = [q(i, j), q(i + 1, j), q(i + 1, j + 1), q(i, j + 1)]; if (d !== undefined) { tri(a, b, d, id); tri(a, d, e, id); } } }
      else if (!(f & 64) && v.length > 1) chain(v, f & 1);
      poly = null;
    } else if (type === 'MESH') {
      const id = layer(l), v = [], list = []; let faces = 0;
      for (const [k, x] of all) { if (k === 93) faces = x; else if (k === 90 && list.length < faces) list.push(x); else if (!faces && k === 10) v.push([x, 0, 0]); else if (!faces && k === 20) v.at(-1)[1] = x; else if (!faces && k === 30) v.at(-1)[2] = x; }
      const at = v.map(q => vertex(...q)); for (let i = 0; i < list.length; i += list[i] + 1) for (let k = 2; k < list[i]; k++) tri(at[list[i + 1]], at[list[i + k]], at[list[i + k + 1]], id);
    } else if (type === 'LINE') line([at(0), at(1)]);
    else if (type === 'LWPOLYLINE') { const v = []; for (const [k, x] of all) if (k === 10) v.push([x, 0, c[38] ?? 0, 0]); else if (k === 20 && v.length) v.at(-1)[1] = x; else if (k === 42 && v.length) v.at(-1)[3] = x; if (v.length > 1) chain(v, c[70] & 1); }
    else if (type === 'ARC') { const a = c[50] * Math.PI / 180, w = ((c[51] - c[50]) % 360 + 360) % 360 * Math.PI / 180, n = Math.max(2, Math.ceil(w * 40)); line(Array.from({ length: n + 1 }, (_, i) => [c[10] + c[40] * Math.cos(a + w * i / n), c[20] + c[40] * Math.sin(a + w * i / n), c[30] ?? 0])); }
    else if (type === 'SPLINE') {
      const k = all.filter(q => q[0] === 40).map(q => q[1]), w = all.filter(q => q[0] === 41).map(q => q[1]), v = points(), d = c[71] | 0;
      if (v.length > d && k.length === v.length + d + 1) {
        const n = v.length * 12, a = k[d], b = k[v.length], o = [];
        for (let i = 0; i <= n; i++) { // de Boor
          const u = a + (b - a) * i / n; let s = d; while (s < v.length - 1 && u >= k[s + 1]) s++;
          const q = Array.from({ length: d + 1 }, (_, j) => { const g = w[s - d + j] ?? 1; return [...v[s - d + j].map(z => z * g), g]; });
          for (let r = 1; r <= d; r++) for (let j = d; j >= r; j--) { const g = (u - k[s - d + j]) / (k[s + 1 + j - r] - k[s - d + j] || 1); q[j] = q[j].map((z, m) => q[j - 1][m] * (1 - g) + z * g); }
          o.push(q[d].slice(0, 3).map(z => z / q[d][3]));
        }
        line(o);
      } else line(points(11).length > 1 ? points(11) : v);
    } else if (type === 'INSERT') box.ins.push({ name: c[2], at: at(0), s: [c[41] ?? 1, c[42] ?? 1, c[43] ?? 1], turn: (c[50] ?? 0) * Math.PI / 180 });
    else if (/^(3DSOLID|BODY|REGION|\w*SURFACE|AECC\w*|ACAD_PROXY_ENTITY)$/.test(type)) top.other.add(type);
  };
  for await (const part of terrainKit.lines(file, note)) for (const text of part) {
    if (code === null) { code = parseInt(text); continue; }
    if (code === 0) { flush(); type = text.trim(); c = {}; all = []; }
    else if (code === 9) variable = text.trim();
    else if (code === 2 && type === 'SECTION') { section = text.trim(); }
    else if (code === 2 || code === 8) c[code] = text.trim();
    else if (code >= 10 && code < 100) { const v = parseFloat(text); if (variable === '$INSUNITS' && code === 70 && section === 'HEADER') unit = v; if (c[code] === undefined || type !== 'MESH') c[code] = v; if (type === 'MESH' || type === 'LWPOLYLINE' || type === 'SPLINE') all.push([code, v]); }
    code = null;
  }
  flush();
  const out = { p: [], t: [], l: [], lines: [] };
  const put = (b, f, depth) => {
    const o = out.p.length / 3; for (let i = 0; i < b.p.length; i += 3) out.p.push(...f([b.p[i], b.p[i + 1], b.p[i + 2]]));
    for (const i of b.t) out.t.push(i + o); for (const i of b.l) out.l.push(i); for (const v of b.lines) out.lines.push(v.map(f));
    if (depth < 8) for (const q of b.ins) { const n = blocks.get(q.name); if (!n) continue; const [x0, y0, z0] = n.base, C = Math.cos(q.turn), S = Math.sin(q.turn); put(n, ([x, y, z]) => { x = (x - x0) * q.s[0]; y = (y - y0) * q.s[1]; return f([q.at[0] + x * C - y * S, q.at[1] + x * S + y * C, q.at[2] + (z - z0) * q.s[2]]); }, depth + 1); }
  };
  put(top, q => q, 0);
  if (!out.t.length && !out.lines.length) fail(top.other.size ? `This DXF holds the design as ${[...top.other].join(', ')}, which only CAD programs can read. Convert it to a mesh or 3D faces, or export the surface as LandXML.` : 'This DXF has no 3D faces, meshes or lines.');
  return { ...out, layers, unit: UNITS[unit] ?? 0 };
}
async function readFile(file, note) {
  const s = new TextDecoder('latin1').decode(await file.slice(0, 8192).arrayBuffer());
  if (/^AC1\d/.test(s)) fail('This is a DWG file, which this page cannot read. In the CAD program choose Save as, then DXF.');
  if (s.startsWith('AutoCAD Binary DXF')) fail('This is a binary DXF. Save it as a text (ASCII) DXF.');
  if (/<(?:\w+:)?LandXML/.test(s)) { const { tin } = await terrainKit.readXml(file, note), p = tin.p; for (let i = 0; i < p.length; i += 3) [p[i], p[i + 1]] = [p[i + 1], p[i]]; return { p, t: tin.t, l: [], lines: [], layers: [], unit: 1 }; } // LandXML gives northing first
  if (/^\s*(999\s*\r?\n[^\n]*\n\s*)*0\s*\r?\n\s*SECTION/.test(s)) return readDxf(file, note);
  fail('This is not a DXF or LandXML file.');
}
// Joins lines that share ends, and returns the longest.
function longest(lines) {
  const left = lines.map(l => l.slice()), size = Math.max(...lines.flat().map(q => Math.abs(q[0] - lines[0][0][0]))) || 1, near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < size * 1e-4; let best = null, long = -1;
  while (left.length) {
    let a = left.pop();
    for (let more = true; more;) { more = false; for (let i = 0; i < left.length; i++) { const b = left[i]; if (near(a.at(-1), b[0])) a = a.concat(b.slice(1)); else if (near(a.at(-1), b.at(-1))) a = a.concat(b.reverse().slice(1)); else if (near(a[0], b.at(-1))) a = b.concat(a.slice(1)); else if (near(a[0], b[0])) a = b.reverse().concat(a.slice(1)); else continue; left.splice(i, 1); more = true; break; } }
    let d = 0; for (let i = 1; i < a.length; i++) d += Math.hypot(...a[i].map((v, k) => v - a[i - 1][k])); if (d > long) { long = d; best = a; }
  }
  return best;
}
// A made-up park, so that the page can be tried without a file: four jumps on a bending 11 degree slope.
// Takeoff angle, distance to the knuckle and steepest landing are those of the Swiss study: the medians of the M jumps, L4, the medians of the L and of the XL jumps.
function example() {
  const jumps = [[62, 7, 31, 12.5, 29], [135, 10.3, 27.8, 19, 34.5], [215, 12, 30, 19, 32], [325, 15.4, 33.3, 22, 34.5]], p = [], t = [], W = 9, rows = [], tan = d => Math.tan(d * Math.PI / 180); // lip, table, angle, radius of the takeoff curve, steepest landing
  for (let s = 0; s <= 410; s += 0.5) rows.push(s); for (const [lip, table] of jumps) rows.push(lip + 0.02, lip + table); rows.sort((a, b) => a - b);
  const over = (s, a, b) => s < a ? 0 : s < b ? (s - a) ** 2 / (2 * (b - a)) : s - (a + b) / 2; // integral of a slope that grows from 0 at a to 1 at b
  const hill = s => (s < 20 ? -tan(22) * s : -tan(22) * 20 - tan(11) * (s - 20)) - (tan(22) - tan(11)) * (over(s, 255, 265) - over(s, 292, 307)); // the run-in to the last jump is steeper
  const top = s => { let z = hill(s); for (const [lip, table, a, R, fall] of jumps) {
    const A = a * Math.PI / 180, B = 11 * Math.PI / 180, k = lip + table, L = R * (Math.sin(A) + Math.sin(B)), up = s - lip + L, lipZ = hill(lip - L) + R * (Math.cos(B) - Math.cos(A)), kn = lipZ - 0.1; // the takeoff is an arc that leaves the slope smoothly
    if (up > 0 && s <= lip) z = hill(lip - L) + R * (Math.cos(B) - Math.sqrt(1 - (up / R - Math.sin(B)) ** 2)); else if (s > lip && s <= k) z = Math.max(z, lipZ - 0.4 + (kn - lipZ + 0.4) * (s - lip) / table);
    else if (s > k) { const y = kn - tan(12) * (s - k) - (tan(fall) - tan(12)) * (s - k < 5 ? (s - k) ** 2 / 10 : s - k - 2.5); z = Math.max(z, y) + Math.max(0, 1.5 - Math.abs(z - y)) ** 2 / 6; } } return z; }; // rounded where the landing meets the slope
  rows.forEach((s, i) => { const c = 0.0022, d = -c * s, x = Math.sin(c * s) / c, y = (Math.cos(c * s) - 1) / c; // along a circle, so that lengths stay true
     for (let j = 0; j <= 6; j++) { const w = (j - 3) / 3 * W; p.push(x - Math.sin(d) * w, y + Math.cos(d) * w, top(s) - Math.max(0, Math.abs(w) - 6) * 0.4); if (i && j) { const a = i * 7 + j; t.push(a - 8, a - 7, a, a - 8, a, a - 1); } } });
  return { p, t, l: [], lines: [], layers: [], unit: 1, name: 'Example park' };
}

// ---- Templates of competition kickers, drawn from a few dimensions. `open` lists the ones that are not published: those are assumptions. `unsure`: no source checked. ----
const FIELD = { inrun: ['In-run length', 'm', 5, 150], slope: ['In-run angle', '°', 10, 45], flat: ['Flat before the kicker', 'm', 0, 30], height: ['Lip above the lowest point of the in-run', 'm', 0.5, 10], angle: ['Take-off angle', '°', 5, 45], straight: ['Straight part before the lip', 'm', 0, 6], table: ['Lip to knuckle', 'm', 3, 40], knuckle: ['Knuckle above the lip', 'm', -5, 3], fall: ['Landing angle', '°', 10, 45], length: ['Landing length', 'm', 5, 60] };
const TEMPLATES = {
  fis: { name: 'FIS World Cup minimum', v: { inrun: 30, slope: 20, flat: 8, height: 2, angle: 25, straight: 0.5, table: 15, knuckle: 0, fall: 28, length: 20 }, open: ['straight', 'knuckle'], unsure: ['slope', 'flat'], text: 'The smallest dimensions FIS allows for World Cup big air. Each value is a separate minimum, not a finished design: with the usual rider settings, 30 m of in-run is too short to reach the landing, and 60–80 m works better.' },
  olympic: { name: 'Olympic big air 2026', v: { inrun: 75, slope: 39, flat: 8, height: 5, angle: 33, straight: 0.5, table: 18, knuckle: 0, fall: 38, length: 30 }, open: ['flat', 'angle', 'straight', 'knuckle', 'length'], text: 'Livigno, from Olympedia’s page of the men’s final.' },
  xgames: { name: 'X Games', v: { inrun: 75, slope: 30, flat: 8, height: 5, angle: 33.5, straight: 0.5, table: 20, knuckle: 0, fall: 35.5, length: 30 }, open: ['inrun', 'slope', 'flat', 'height', 'straight', 'knuckle'], text: 'The builder’s rules, as reported in the press: 32–35° take-off, 34–37° landing that starts 17–23 m from the lip and stays even for at least 30 m. The middle of each range is used.' },
  swissM: { name: 'Swiss jump M2', v: { inrun: 35, slope: 15 }, open: ['inrun', 'slope'], trace: 'swissM', text: 'Traced from Figure A1 of the study [9], 59 m of it. The study’s own model gives landings up to 1 m at any speed below 38 km/h.' },
  swissL: { name: 'Swiss jump L4', v: { inrun: 60, slope: 18 }, open: ['inrun', 'slope'], trace: 'swissL', text: 'Traced from Figure A3 of the study [9], 53 m of it. The study’s own model gives landings up to 1.5 m at 39–47 km/h.' },
  swissXL: { name: 'Swiss XL jump', v: { inrun: 75, slope: 20 }, open: ['inrun', 'slope'], trace: 'swissXL', text: 'Traced from Figure 1 of the study [9], 53 m of it. The marked distances match none of the measured jumps exactly, so which one it is, and its speeds, are not known.' },
};
// Side profiles traced from the figures of the Swiss study: heights in mm every 0.25 m. Within 6 cm of the drawn line.
const TRACED = {
  swissM: [104,81,62,43,26,15,11,7,2,0,4,9,12,17,30,49,67,89,118,150,189,234,284,337,392,453,522,596,675,759,851,949,1054,1164,1281,1403,1526,1681,1752,1749,1706,1668,1638,1593,1536,1486,1445,1414,1394,1379,1368,1364,1367,1369,1367,1363,1356,1347,1334,1319,1301,1277,1246,1210,1167,1120,1066,1009,945,876,799,716,626,530,426,325,221,112,-5,-114,-228,-349,-475,-602,-729,-858,-989,-1120,-1250,-1379,-1507,-1634,-1759,-1883,-2005,-2126,-2245,-2363,-2482,-2601,-2719,-2837,-2955,-3074,-3191,-3307,-3421,-3533,-3643,-3752,-3859,-3964,-4069,-4172,-4274,-4374,-4473,-4571,-4668,-4764,-4858,-4950,-5041,-5130,-5218,-5304,-5389,-5472,-5552,-5631,-5709,-5786,-5861,-5937,-6014,-6090,-6164,-6236,-6304,-6368,-6425,-6478,-6528,-6578,-6629,-6681,-6736,-6792,-6848,-6904,-6957,-7008,-7055,-7100,-7144,-7188,-7231,-7274,-7317,-7359,-7402,-7450,-7501,-7551,-7600,-7646,-7692,-7740,-7791,-7842,-7890,-7935,-7979,-8023,-8069,-8115,-8159,-8199,-8237,-8277,-8320,-8367,-8417,-8469,-8520,-8568,-8615,-8661,-8705,-8748,-8786,-8820,-8855,-8893,-8936,-8980,-9024,-9067,-9109,-9150,-9193,-9237,-9285,-9333,-9380,-9423,-9468,-9517,-9568,-9618,-9662,-9702,-9737,-9770,-9801,-9830,-9859,-9888,-9920,-9952,-9983,-10015,-10050,-10087,-10127,-10173,-10223,-10268,-10308,-10344,-10376,-10406,-10438,-10472],
  swissL: [296,263,233,204,177,151,126,105,85,65,48,31,14,2,0,0,0,0,0,2,13,31,50,68,93,117,144,175,209,245,283,327,373,418,464,519,584,654,725,796,872,954,1040,1136,1242,1355,1474,1599,1729,1857,1984,2112,2245,2375,2484,2607,2713,2779,2794,2775,2750,2720,2649,2546,2433,2324,2214,2102,1995,1903,1832,1770,1716,1673,1650,1654,1687,1730,1766,1797,1830,1869,1906,1941,1976,2012,2050,2093,2138,2182,2219,2250,2276,2299,2317,2329,2331,2322,2302,2272,2228,2167,2089,1992,1880,1754,1625,1501,1363,1207,1043,892,738,576,407,235,67,-97,-259,-420,-579,-737,-895,-1054,-1214,-1376,-1539,-1703,-1869,-2038,-2209,-2381,-2552,-2723,-2894,-3063,-3231,-3395,-3558,-3718,-3875,-4031,-4187,-4341,-4492,-4642,-4794,-4946,-5097,-5250,-5404,-5556,-5709,-5863,-6017,-6171,-6327,-6484,-6639,-6793,-6946,-7100,-7254,-7408,-7560,-7711,-7862,-8013,-8162,-8311,-8460,-8608,-8754,-8901,-9047,-9192,-9337,-9481,-9624,-9765,-9907,-10050,-10191,-10332,-10474,-10618,-10762,-10906,-11052,-11199,-11346,-11493,-11641,-11788,-11934,-12081,-12227,-12371,-12514,-12659,-12803,-12945,-13088,-13231,-13374,-13515,-13656,-13796,-13933,-14067,-14201],
  swissXL: [28,54,86,114,140,175,219,268,320,375,433,497,568,643,720,801,886,975,1069,1167,1270,1377,1487,1602,1721,1847,1977,2110,2246,2387,2532,2683,2839,2998,3160,3327,3501,3508,3516,3564,3594,3615,3613,3579,3506,3402,3280,3150,3007,2851,2695,2560,2457,2383,2324,2264,2206,2164,2142,2137,2140,2140,2143,2155,2176,2203,2229,2255,2288,2333,2389,2452,2517,2581,2647,2714,2783,2850,2912,2969,3021,3077,3137,3193,3242,3289,3335,3387,3438,3477,3502,3517,3522,3517,3503,3480,3449,3409,3359,3302,3236,3161,3077,2983,2880,2774,2664,2552,2435,2310,2179,2048,1921,1793,1651,1503,1355,1213,1077,936,788,641,498,357,214,66,-84,-234,-384,-533,-680,-825,-969,-1113,-1256,-1400,-1545,-1691,-1837,-1982,-2126,-2271,-2417,-2562,-2708,-2852,-2997,-3140,-3284,-3429,-3575,-3721,-3865,-4009,-4152,-4295,-4439,-4583,-4727,-4869,-5010,-5151,-5290,-5428,-5566,-5703,-5840,-5978,-6117,-6255,-6394,-6532,-6671,-6808,-6945,-7083,-7220,-7358,-7494,-7629,-7763,-7897,-8028,-8158,-8287,-8415,-8540,-8662,-8782,-8899,-9011,-9119,-9223,-9326,-9429,-9532,-9633,-9732,-9830,-9928,-10026,-10123,-10222,-10323,-10424,-10524,-10622,-10721,-10823,-10927,-11031,-11132,-11231,-11327],
};
const MARKED = { swissM: 37, swissL: 54, swissXL: 36 }; // the lip marked in each figure, as a place in the list. M2 still climbs for 0.25 m after its mark, so there the lip is at the end of that.
// Circular arc with radius (height − rise of the straight part) / (1 − cos angle) from the flat to the take-off angle.
const radius = v => { const a = v.angle * Math.PI / 180; return (v.height - v.straight * Math.sin(a)) / (1 - Math.cos(a)); };
function kicker(v, trace) {
  const q = [[0, 0]], rad = Math.PI / 180, STEP = 0.25, W = 10, K = 2.5; let a = 0; // half widths of the landing and the kicker: the FIS minimum
  const go = len => { const n = Math.ceil(len / STEP - 1e-9); for (let i = 0; i < n; i++) { const [x, z] = q.at(-1); q.push([x + Math.cos(a) * len / n, z + Math.sin(a) * len / n]); } };
  const turn = (to, R) => { const from = a, n = Math.max(1, Math.ceil(Math.abs(to - from) * R / STEP)), [x, z] = q.at(-1), s = to > from ? 1 : -1; for (let i = 1; i <= n; i++) { const b = from + (to - from) * i / n; q.push([x + s * R * (Math.sin(b) - Math.sin(from)), z + s * R * (Math.cos(from) - Math.cos(b))]); } a = to; };
  const mesh = (foot, lip, base) => {
    const p = [], t = [], ws = [-W, -K - 0.3, -K, 0, K, K + 0.3, W];
    q.forEach(([x, z], i) => { ws.forEach((w, j) => { const beside = i > foot && i <= lip && Math.abs(w) > K; p.push(x, w, beside ? base : z); if (i && j) { const k = i * 7 + j; t.push(k - 8, k - 7, k, k - 8, k, k - 1); } }); });
    return { p, t, l: [], lines: [], layers: [], unit: 1 };
  };
  go(2); turn(-v.slope * rad, 5); go(v.inrun);
  if (trace) {
    const z = TRACED[trace], n = z.length - 1, at = i => Math.atan((z[i + 4] - z[i]) / 1000); turn(at(0), 30); const [x0, z0] = q.at(-1);
    for (let i = 1; i <= n; i++) q.push([x0 + i * STEP, z0 + (z[i] - z[0]) / 1000]); a = at(n - 4); go(5); turn(0, 40); go(30); return { ...mesh(0, 0, 0), lip: x0 + MARKED[trace] * STEP };
  }
  turn(0, 30); go(v.flat); const foot = q.length - 1, base = q[foot][1], R = radius(v); if (!(R > 1)) fail('The straight part is too long for this kicker height.');
  turn(v.angle * rad, R); go(v.straight); const lip = q.length - 1, [x0, z0] = q[lip], x1 = x0 + v.table, z1 = z0 + v.knuckle, T = Math.tan(v.fall * rad), r = Math.min(3, v.table / 2), deck = z0 - 0.5, up = (z1 - deck) / v.table;
  for (let x = 0.02; x < v.table + r / 2; x += STEP) { const m = x - v.table + r / 2; q.push([x0 + x, deck + up * x - (m > 0 ? (up + T) * m * m / (2 * r) : 0)]); } // the last r metres of the deck and the first of the landing are one curve
  q.push([x1 + r / 2, z1 - T * r / 2]); a = -v.fall * rad; go(v.length - r / 2 / Math.cos(a)); turn(0, 40); go(30);
  return mesh(foot, lip, base);
}
const template = (key, v) => load(kicker(v, TEMPLATES[key].trace), TEMPLATES[key].name, { key, v });
function showTemplate() {
  const t = S.template; $('pk-form').hidden = !t; $('pk-unit').parentNode.hidden = !!t; if (!t) return; const T = TEMPLATES[t.key];
  $('pk-form-text').textContent = T.text + (T.trace ? ' The in-run, the run-out after the traced part and the 20 m width are assumed.' : ` The kicker is a circular arc of ${num(radius(t.v), 0)} m radius, which is also assumed. Kicker 5 m and landing 20 m wide.`);
  $('pk-fields').innerHTML = Object.entries(FIELD).filter(([k]) => k in T.v).map(([k, [name, unit, a, b]]) => `<label>${name}, ${unit}<input type="number" step="any" min="${a}" max="${b}" data-f="${k}" value="${+t.v[k].toFixed(2)}"><small>${t.v[k] !== T.v[k] ? 'changed by you' : T.open.includes(k) ? 'assumed' : T.unsure?.includes(k) ? 'not confirmed' : 'published'}</small></label>`).join('');
}

// ---- The surface ----
let api, raw = null, D = null, S = null, view = null, jumps = [], sel = 0, riders = [], busy = false, seed = 1;
// Settings kept between visits: S = { name, scale, layer, line, edits, sel }.
function build() {
  const { scale } = S, pick = raw.l.length && S.layer >= 0 ? S.layer : -1, p = raw.p, side = !raw.t.length;
  if (side) {
    let q = longest(raw.lines).map(v => v.map(z => z * scale)); const deep = Math.max(...q.map(v => v[2])) - Math.min(...q.map(v => v[2])) > 0.5;
    let s = 0; q = q.map((v, i) => deep ? [s += i ? Math.hypot(v[0] - q[i - 1][0], v[1] - q[i - 1][1]) : 0, v[2]] : [v[0], v[1]]);
    if (q[0][1] < q.at(-1)[1]) q = q.map(([x, z]) => [-x, z]).reverse(); // rides from the higher end
    if (q[0][0] > q.at(-1)[0]) q = q.map(([x, z]) => [-x, z]);
    const x0 = q[0][0]; let far = -1; q = q.map(([x, z]) => [x - x0, z]).filter(([x]) => x > far && (far = x, true)); if (q.length < 3 || far < 5) fail('The lines in this file are too short for a side profile. Check the units.');
    D = { side: q, len: far, w: far, drop: q[0][1] - q.at(-1)[1], n: 0 }; return;
  }
  const n = raw.t.length / 3, keep = []; let x0 = 1 / 0, y0 = 1 / 0, z0 = 1 / 0, x1 = -1 / 0, y1 = -1 / 0, z1 = -1 / 0;
  for (let i = 0; i < n; i++) if (pick < 0 || raw.l[i] === pick) { keep.push(i); for (let k = 0; k < 3; k++) { const v = raw.t[i * 3 + k] * 3; x0 = Math.min(x0, p[v]); x1 = Math.max(x1, p[v]); y0 = Math.min(y0, p[v + 1]); y1 = Math.max(y1, p[v + 1]); z0 = Math.min(z0, p[v + 2]); z1 = Math.max(z1, p[v + 2]); } }
  const w = (x1 - x0) * scale, h = (y1 - y0) * scale, T = new Float64Array(keep.length * 9);
  keep.forEach((i, j) => { for (let k = 0; k < 3; k++) { const v = raw.t[i * 3 + k] * 3; T[j * 9 + k * 3] = (p[v] - x0) * scale; T[j * 9 + k * 3 + 1] = (p[v + 1] - y0) * scale; T[j * 9 + k * 3 + 2] = (p[v + 2] - z0) * scale; } });
  if (!(w > 0 && h > 0)) fail('The faces in this file have no area seen from above.');
  // Heights on a grid for the picture and the automatic line; triangles in square bins for exact heights.
  const g = Math.max(0.1, Math.max(w, h) / 1300), W = Math.ceil(w / g) + 1, K = Math.ceil(h / g) + 1, z = new Float32Array(W * K).fill(NaN), b = Math.max(0.5, 2 * Math.sqrt(w * h / keep.length)), bw = Math.ceil(w / b) + 1, bh = Math.ceil(h / b) + 1, count = new Uint32Array(bw * bh + 1);
  const span = (j, s, f) => { const o = j * 9, X = [T[o], T[o + 3], T[o + 6]], Y = [T[o + 1], T[o + 4], T[o + 7]]; f(Math.min(...X) / s, Math.max(...X) / s, Math.min(...Y) / s, Math.max(...Y) / s); };
  const bins = f => { for (let j = 0; j < keep.length; j++) span(j, b, (a, c, d, e) => { for (let y = Math.floor(d); y <= e; y++) for (let x = Math.floor(a); x <= c; x++) f(y * bw + x, j); }); };
  bins(q => count[q + 1]++); for (let i = 0; i < bw * bh; i++) count[i + 1] += count[i]; const list = new Uint32Array(count[bw * bh]), fill = count.slice(); bins((q, j) => { list[fill[q]++] = j; });
  const inside = (j, x, y) => { const o = j * 9, ax = T[o], ay = T[o + 1], ux = T[o + 3] - ax, uy = T[o + 4] - ay, vx = T[o + 6] - ax, vy = T[o + 7] - ay, d = ux * vy - uy * vx; if (Math.abs(d) < 1e-12) return NaN; const r = ((x - ax) * vy - (y - ay) * vx) / d, s = (ux * (y - ay) - uy * (x - ax)) / d; return r < -1e-6 || s < -1e-6 || r + s > 1 + 1e-6 ? NaN : T[o + 2] + r * (T[o + 5] - T[o + 2]) + s * (T[o + 8] - T[o + 2]); };
  const at = (x, y) => { let m = NaN; if (x < 0 || y < 0 || x > w || y > h) return m; const q = Math.floor(y / b) * bw + Math.floor(x / b); for (let i = count[q]; i < count[q + 1]; i++) { const v = inside(list[i], x, y); if (v === v && !(v <= m)) m = v; } return m; }; // where surfaces overlap, the highest
  for (let j = 0; j < keep.length; j++) span(j, g, (a, c, d, e) => { for (let y = Math.ceil(d); y <= e; y++) for (let x = Math.ceil(a); x <= c; x++) { const v = inside(j, x * g, y * g); if (v === v && !(v <= z[y * W + x])) z[y * W + x] = v; } });
  D = { at, w, h, g, W, K, z, n: keep.length, drop: (z1 - z0) * scale };
  D.image = relief();
}
function relief() {
  const { W, K, z, g } = D, c = document.createElement('canvas'); c.width = W; c.height = K; const q = c.getContext('2d'), im = q.createImageData(W, K), d = im.data;
  for (let y = 0; y < K; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = ((K - 1 - y) * W + x) * 4, v = z[i]; if (v !== v) continue;
    const f = (a, b, s) => { const p = z[a], n = z[b]; return p === p && n === n ? (n - p) / (2 * g) : p === p ? (v - p) / g : n === n ? (n - v) / g : 0; };
    const sx = f(x ? i - 1 : i, x < W - 1 ? i + 1 : i), sy = f(y ? i - W : i, y < K - 1 ? i + W : i), lit = (0.5 * sx * 1.6 - 0.5 * sy * 1.6 + 0.707) / Math.hypot(sx * 1.6, sy * 1.6, 1), l = clamp(0.25 + 0.85 * lit, 0, 1); // light from the north-west
    d[o] = 60 + 180 * l; d[o + 1] = 52 + 190 * l; d[o + 2] = 84 + 168 * l; d[o + 3] = 255;
  }
  q.putImageData(im, 0, 0); return c;
}
// The middle of the surface along its longest direction, from the high end down, with as few points as keep it within 1.5 m.
function centre() {
  const { W, K, z, g } = D; let n = 0, mx = 0, my = 0, xx = 0, xy = 0, yy = 0; const each = f => { for (let y = 0; y < K; y += 2) for (let x = 0; x < W; x += 2) { const v = z[y * W + x]; if (v === v) f(x * g, y * g, v); } };
  each((x, y) => { n++; mx += x; my += y; }); mx /= n; my /= n; each((x, y) => { x -= mx; y -= my; xx += x * x; xy += x * y; yy += y * y; });
  const a = 0.5 * Math.atan2(2 * xy, xx - yy), ux = Math.cos(a), uy = Math.sin(a), size = Math.max(3, 4 * g), rows = new Map();
  each((x, y) => { const s = (x - mx) * ux + (y - my) * uy, c = (y - my) * ux - (x - mx) * uy, k = Math.round(s / size), r = rows.get(k); if (!r) rows.set(k, [c, c]); else { r[0] = Math.min(r[0], c); r[1] = Math.max(r[1], c); } });
  const ks = [...rows.keys()].sort((a, b) => a - b).slice(1, -1), mid = ks.map(k => (rows.get(k)[0] + rows.get(k)[1]) / 2), smooth = mid.map((_, i) => { const m = mid.slice(Math.max(0, i - 3), i + 4); return m.reduce((a, b) => a + b) / m.length; });
  let line = ks.map((k, i) => [mx + k * size * ux - smooth[i] * uy, my + k * size * uy + smooth[i] * ux]).filter(q => D.at(...q) === D.at(...q)); if (line.length < 2) return [[0, 0], [D.w, D.h]];
  if (D.at(...line[0]) < D.at(...line.at(-1))) line.reverse();
  const thin = q => { const a = q[0], b = q.at(-1), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; let far = 1.5, k = 0; for (let i = 1; i < q.length - 1; i++) { const d = Math.abs((q[i][0] - a[0]) * (b[1] - a[1]) - (q[i][1] - a[1]) * (b[0] - a[0])) / L; if (d > far) { far = d; k = i; } } return k ? [...thin(q.slice(0, k + 1)), ...thin(q.slice(k)).slice(1)] : [a, b]; };
  return thin(line);
}
// ---- The profile along the line, and the jumps on it ----
function where(s) { // position and direction s metres along the line
  const l = S.line; for (let i = 1; ; i++) { const dx = l[i][0] - l[i - 1][0], dy = l[i][1] - l[i - 1][1], d = Math.hypot(dx, dy) || 1e-9; if (s <= d || i === l.length - 1) return [l[i - 1][0] + dx * s / d, l[i - 1][1] + dy * s / d, dx / d, dy / d]; s -= d; }
}
const lineLength = () => S.line.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - S.line[i][0], q[1] - S.line[i][1]), 0);
let prof; // { len, z: heights every H metres, at(s) }
function readProfile() {
  const len = D.side ? D.len : lineLength(), n = Math.floor(len / H), z = new Float64Array(n + 1); let k = 1, holes = 0;
  for (let i = 0; i <= n; i++) { if (D.side) { const s = i * H; while (k < D.side.length - 1 && D.side[k][0] < s) k++; const [a, b] = [D.side[k - 1], D.side[k]]; z[i] = a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0]); } else { const q = where(i * H); z[i] = D.at(q[0], q[1]); } }
  let last = -1; for (let i = 0; i <= n; i++) if (z[i] === z[i]) { if (last < 0) z.fill(z[i], 0, i); else if (i - last > 1) { holes += i - last - 1; for (let j = last + 1; j < i; j++) z[j] = z[last] + (z[i] - z[last]) * (j - last) / (i - last); } last = i; }
  if (last < 0) fail('The line does not touch the surface. Drag it onto the design.'); if (last < n) { holes += n - last; z.fill(z[last], last); }
  prof = { len: n * H, n, z, holes: holes * H, at: s => { const t = clamp(s / H, 0, n - 1e-6), i = Math.floor(t); return z[i] + (z[i + 1] - z[i]) * (t - i); } };
}
const grade = (a, b) => ang((prof.at(b) - prof.at(a)) / (b - a)); // degrees, + is up
// A lip is a break of over 12 degrees at the end of a curve that has turned up by over 6 degrees.
function findLips() {
  const out = [], bend = s => grade(s - 1, s) - grade(s, s + 1); let best = null;
  for (let s = 9; s < prof.len - 5; s += H) {
    const up = grade(s - 1, s), b = bend(s), before = out.at(-1), ok = b > 12 && up - grade(s - 8, s - 6) > 6 && up > grade(Math.max(0, s - 20), Math.min(prof.len, s + 20)) + 6 && !(before && s - before < 30 && up < 0.5 * grade(before - 1, before));
    if (ok && (!best || b > best[1])) best = [s, b]; else if (best && s - best[0] > 2.5) { out.push(sharp(best[0])); best = null; }
  }
  if (best) out.push(sharp(best[0]));
  return raw.lip === undefined ? out : out.map(s => { const [x, , ux] = where(s), d = (raw.lip - x) / ux; return Math.abs(d) < 1.5 ? Math.round((s + d) / H) * H : s; }); // a traced figure marks its own lip
}
function sharp(s0) { let best = s0, b = -99; for (let s = s0 - 1; s <= s0 + 1; s += H) { const v = grade(s - 0.3, s) - grade(s, s + 0.3); if (v > b + 0.01) { b = v; best = s; } } return Math.round(best / H) * H; }
// Knuckle: the first clear downward bend after the lip. Landing end: where the slope has eased by 8 degrees from its steepest.
function landing(lip, far) {
  const f = (a, b) => grade(lip + a, lip + b), last = Math.min(far, 70) - 3; let k = 0, b = 8;
  for (let x = 2.5; x < last; x += 0.1) { const v = f(Math.max(1.2, x - 3), x) - f(x, x + 3); if (v > b) { b = v; k = x; } else if (k && x - k > 3) break; }
  if (!k) return [2, Math.max(4, last)];
  let low = 0, end = Math.max(k + 2, last); for (let x = k; x < last; x += 0.1) { const g = f(x, x + 2); if (g < low) low = g; else if (g > low + 8 && x > k + 3) { end = x + 1; break; } } return [+k.toFixed(1), +end.toFixed(1)];
}
function findJumps() {
  const lips = S.edits?.lips ?? findLips();
  jumps = lips.map((lip, i) => {
    const far = (lips[i + 1] ?? prof.len) - lip, own = S.edits?.[i] ?? {}, [k, e] = landing(lip, far), j = { lip, knuckle: own.knuckle ?? k, end: own.end ?? e, far };
    // Flight is straight, so the ground under it is read straight on from the lip even where the line bends.
    const [x, y, ux, uy] = D.side ? [] : where(lip - 0.01), z0 = prof.at(lip), g = [0]; for (let m = DX; m < 120; m += DX) { const v = D.side ? (lip + m <= prof.len ? prof.at(lip + m) : NaN) : D.at(x + ux * m, y + uy * m); if (v !== v) break; g.push(v - z0); }
    const n = Math.floor(lip / DX); j.run = Array.from({ length: n + 1 }, (_, q) => prof.at(lip - (n - q) * DX));
    j.lipSlope = (prof.at(lip - 0.05) - prof.at(lip - 0.55)) / 0.5; return Object.assign(j, { x, y, ux, uy, ground: g, z: z0 });
  });
  sel = clamp(sel, 0, Math.max(0, jumps.length - 1));
}
const groundAt = (j, x) => { const t = clamp(x / DX, 0, j.ground.length - 1.001), i = Math.floor(t); return j.ground[i] + (j.ground[i + 1] - j.ground[i]) * (t - i); };
// ---- Riders: every rider goes through the whole park. After a landing the speed along the snow is kept, and the speed into it is lost. ----
function group(j, o) { const c = j.cloud, x = c[o]; return c[o + 3] < 0 ? 'out' : !(c[o + 3] > 0) ? 'stuck' : x < 0 || x > j.end ? 'long' : x < j.knuckle ? 'short' : c[o + 2] <= api.st().limit ? 'good' : 'hard'; }
function touchdown(j, l, time, x) { // speed along the snow just after landing
  const m = Math.max(1, Math.round(time / 0.01)), t = api.sim().trace(l, 1, m + 1), vx = (t[2 * m] - t[2 * m - 2]) / 0.01, vy = (t[2 * m + 1] - t[2 * m - 1]) / 0.01, s = (groundAt(j, x + 0.125) - groundAt(j, x - 0.125)) / 0.25;
  return Math.max(0, (vx + vy * s) / Math.hypot(1, s));
}
// The speed check before a jump: riders faster than j.check.speed (m/s) at station j.check.at brake to it, give or take S.vary; slower riders do not.
// Automatic: 30 m before the lip, or after the landing before, at the speed that brings the typical rider to the lip in the middle of the safe speeds.
function speedCheck(j, i, ride) {
  const own = S.edits?.[i]?.check ?? {}, mode = own.mode ?? 'auto', clear = i ? jumps[i - 1].lip + jumps[i - 1].end + 3 : 0, at = clamp(j.lip - (own.before ?? Math.min(30, j.lip - clear)), i ? Math.min(jumps[i - 1].lip + jumps[i - 1].knuckle, j.lip - 5) : 0, j.lip - 5); // never before the last landing starts
  let speed = mode === 'own' ? own.speed ?? null : null;
  if (speed === null && j.win) { const goal = (j.win[0] + j.win[1]) / 2; let a = 0.5, b = 40; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (ride(at, m) < goal) a = m; else b = m; } speed = a; }
  return { mode, at, speed, on: mode !== 'none' && speed !== null };
}
const normals = (n, key) => { let a = key * 7919 + 31; const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; return Float64Array.from({ length: n }, () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u())); };
function send(n = 3000) {
  const st = api.st(), sim = api.sim(), usual = st.mean; let from = null, typical = [0, usual[1]]; // from[r] = [station, speed] where rider r is back on the snow
  jumps.forEach((j, i) => {
    // Speeds that give a good landing for a typical rider: the widest unbroken range.
    j.sweep = []; j.win = null; let run = null;
    for (let v = 2; v <= 40; v += 0.1) { const r = sim.land(j.ground, api.launch(j, v, usual[3], usual[4], usual[2])); if (!r) continue; j.sweep.push([v, r[0], r[2]]); if (r[0] >= j.knuckle && r[0] <= j.end && r[2] <= st.limit) { if (run && v - run[1] < 0.15) run[1] = v; else run = [v, v]; if (!j.win || run[1] - run[0] > j.win[1] - j.win[0]) j.win = [...run]; } }
    const last = j.run.length - 1, index = s => clamp(Math.round((s - j.lip) / DX) + last, 0, last);
    const slide = (a, b, q, v, ground = [0, 0]) => sim.cloud(j.run.slice(a, b + 1), ground, [q[0], 0, v, 0, q[2], 0, q[3], 0, q[4], 0, j.lipSlope], 1, 1); // q: friction, start speed, drag, pop, wind
    j.check = speedCheck(j, i, (at, v) => slide(index(at), last, usual, v)[3]); const c = j.check, at = index(c.at);
    // One rider from [station, speed] over the lip. Returns the simulator's numbers, and the speed taken off at the check.
    const pass = (q, start, cap) => {
      let a = index(start[0]), v = start[1], cut = 0; if (a >= last - 1) return null;
      if (cap !== null && a <= at) { if (at - a > 1) v = slide(a, at, q, v)[3]; if (!(v > 0)) { const o = new Float64Array(FIELDS).fill(-1); o[3] = 0; return [o, 0]; } cut = Math.max(0, v - cap); v -= cut; a = at; }
      return [slide(a, last, q, v, j.ground), cut];
    };
    const first = i ? jumps[0].cloud : sim.cloud(j.run, j.ground, [...usual.flatMap((m, k) => [m, st.sd[k]]), j.lipSlope], n, seed), off = normals(n, seed * 31 + i), cuts = []; let passed = 0;
    if (!i && !c.on) j.cloud = first;
    if (i || c.on) {
      const out = new Float64Array(n * FIELDS).fill(-1);
      for (let r = 0; r < n; r++) {
        const start = i ? from[r] : [0, first[r * FIELDS + 6]]; if (!start) continue; const o = r * FIELDS, pop = first[(i ? (r + i * 977) % n : r) * FIELDS + 8]; // the same rider, with a new pop
        const q = pass([first[o + 5], 0, first[o + 7], pop, first[o + 9]], start, c.on ? Math.max(0.5, c.speed + S.vary * off[r]) : null); if (!q) continue;
        [first[o + 5], start[1], first[o + 7], pop, first[o + 9]].forEach((v, k) => { q[0][5 + k] = v; }); out.set(q[0], o); passed++; if (q[1] > 0.3) cuts.push(q[1]);
      }
      j.cloud = out;
    }
    cuts.sort((a, b) => a - b); j.braked = { share: passed ? cuts.length / passed : 0, cut: cuts.length ? cuts[cuts.length >> 1] : 0 };
    j.typical = typical ? pass(usual, typical, c.on ? c.speed : null)?.[0] ?? null : null;
    const next = (q, o, k) => { if (!(q[o + 3] > 0) || q[o] < 0) return null; const l = api.launch(j, q[o + 3], k[3], k[4], k[2]); return [j.lip + q[o], touchdown(j, l, q[o + 1], q[o])]; };
    from = Array.from({ length: n }, (_, r) => { const o = r * FIELDS; return next(j.cloud, o, [0, 0, j.cloud[o + 7], j.cloud[o + 8], j.cloud[o + 9]]); }); typical = j.typical ? next(j.typical, 0, usual) : null;
    j.count = { good: 0, hard: 0, short: 0, long: 0, stuck: 0, out: 0 }; for (let o = 0; o < j.cloud.length; o += FIELDS) j.count[group(j, o)]++;
    // Highest load in the takeoff, with the curve averaged over 2 m so that the edges between flat faces do not count as sharp bends.
    const v2 = (j.typical?.[3] ?? 0) ** 2; j.load = 0; if (v2 > 0) for (let s = Math.max(1.5, j.lip - 25); s <= j.lip - 1; s += 0.25) { const m = Math.atan((prof.at(s + 1) - prof.at(s - 1)) / 2), b = (grade(s, s + 1) - grade(s - 1, s)) * Math.PI / 180; j.load = Math.max(j.load, Math.cos(m) + Math.max(0, v2 + 19.62 * (j.z - prof.at(s))) * b * Math.cos(m) / 9.81); }
  });
}
// ---- Drawing ----
const cv = () => $('pk-map'), toPx = q => [q[0] * view.k + view.x, view.y - q[1] * view.k], toM = q => [(q[0] - view.x) / view.k, (view.y - q[1]) / view.k];
function fit() { const c = cv(), w = c.clientWidth; c.style.height = clamp(w * D.h / D.w + 90, 260, Math.min(520, innerHeight * 0.65)) + 'px'; const h = c.clientHeight, k = Math.min((w - 70) / D.w, (h - 70) / D.h); view = { k, x: w / 2 - D.w / 2 * k, y: h / 2 + D.h / 2 * k }; }
const sideways = r => { let a = (r + 1) * 0x9E3779B1 ^ seed; const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }, st = api.st(), m = Math.sqrt(-2 * Math.log(1 - u())), v = 2 * Math.PI * u(); return x => st.drift[0] + st.spread[0] * m * Math.cos(v) + x * Math.tan((st.drift[1] + st.spread[1] * m * Math.sin(v)) * Math.PI / 180); };
function drawMap() {
  if (!D || D.side || $('park').hidden) return; const c = cv(), w = c.clientWidth, r = devicePixelRatio || 1; if (!w) return; if (!view) fit(); const h = c.clientHeight;
  c.width = w * r; c.height = h * r; const q = c.getContext('2d'); q.scale(r, r); q.fillStyle = '#cbb9dc'; q.fillRect(0, 0, w, h);
  const [x, y] = toPx([-D.g / 2, D.K * D.g - D.g / 2]); q.imageSmoothingEnabled = view.k * D.g < 3; q.drawImage(D.image, x, y, D.W * D.g * view.k, D.K * D.g * view.k);
  const path = (pts, width, col) => { q.beginPath(); pts.forEach((p, i) => q[i ? 'lineTo' : 'moveTo'](...toPx(p))); q.lineWidth = width; q.strokeStyle = col; q.stroke(); };
  path(S.line, 6, '#fff'); path(S.line, 2.5, '#20152f');
  jumps.forEach((j, i) => {
    if (!j.cloud) return; const p = (m, a = 0) => [j.x + j.ux * m + j.uy * a, j.y + j.uy * m - j.ux * a];
    if (i === sel || view.k > 3) for (let k = 0; k < 500; k++) { const o = k * FIELDS, m = j.cloud[o]; if (!(m >= 0) || !(j.cloud[o + 3] > 0)) continue; const [a, b] = toPx(p(m, sideways(k)(m))); q.fillStyle = group(j, o) === 'good' ? '#1d7d46' : '#c9330f'; q.globalAlpha = 0.75; q.beginPath(); q.arc(a, b, 2, 0, 7); q.fill(); q.globalAlpha = 1; }
    path([p(0, -3), p(0, 3)], 5, '#c9330f'); const [a, b] = toPx(p(0, 3 + 20 / view.k)); q.beginPath(); q.arc(a, b, 14, 0, 7); q.fillStyle = i === sel ? '#c9330f' : '#20152f'; q.fill(); q.fillStyle = '#fff'; q.font = '600 15px Barlow,sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText(i + 1, a, b + 1);
  });
  S.line.forEach((p, i) => { const [a, b] = toPx(p), end = !i || i === S.line.length - 1; q.beginPath(); q.arc(a, b, end ? 9 : 7, 0, 7); q.fillStyle = i ? '#fff' : '#c9330f'; q.fill(); q.lineWidth = 3; q.strokeStyle = i ? '#c9330f' : '#fff'; q.stroke(); if (end) { q.font = '600 16px Barlow,sans-serif'; q.textAlign = a > w - 80 ? 'right' : 'left'; q.textBaseline = 'middle'; q.lineWidth = 4; q.strokeStyle = '#fff'; const t = i ? 'Finish' : 'Drop-in', x = a > w - 80 ? a - 15 : a + 15; q.strokeText(t, x, b); q.fillStyle = '#20152f'; q.fillText(t, x, b); } });
}
const heat = f => { const t = f / api.st().limit, mix = (a, b, u) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * u))})`, G = [35, 150, 80], Y = [245, 200, 50], R = [205, 35, 25]; return t < 0.7 ? mix(G, Y, clamp(t / 0.7, 0, 1)) : mix(Y, R, clamp((t - 0.7) / 0.6, 0, 1)); };
// One svg for the whole line and one for the chosen jump, both at true scale.
function drawProfile(svg, a, b, detail) {
  const W = svg.clientWidth; if (!W || !prof) return; const k = W / (b - a), step = Math.max(H, 1 / k), zs = []; for (let s = a; s <= b; s += step) zs.push([s, prof.at(s)]);
  const j = detail && jumps[sel], top = Math.max(...zs.map(q => q[1])) + (detail ? 5 : 0) + (detail ? 12 : 34) / k, low = Math.min(...zs.map(q => q[1])) - (detail ? 78 : 30) / k, Hh = (top - low) * k;
  const X = s => num((s - a) * k), Y = z => num((top - z) * k), d = f => f.map(([s, z], i) => (i ? 'L' : 'M') + X(s) + ' ' + Y(z)).join(''), txt = (x, y, t, at = 'middle', c = '#fff') => `<text x="${x}" y="${y}" text-anchor="${at}" fill="${c}" font-size="15" font-weight="600">${t}</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${num(Hh)}`); svg.style.height = Hh + 'px';
  let h = `<rect width="${W}" height="${Hh}" fill="${detail ? '#c9b5df' : '#d8cbe8'}"/><path d="${d(zs)}L${W} ${Hh}L0 ${Hh}Z" fill="${detail ? '#fff' : '#3a2a57'}"/>`;
  if (!detail) jumps.forEach((q, i) => { if (q.check.on) { const x = X(q.check.at), y = +Y(prof.at(q.check.at)); h += `<path d="M${x} ${y - 16}V${y}" stroke="#c9330f" stroke-width="3"/>`; } const x = +X(q.lip), y = +Y(q.z) - 18; h += `<g data-j="${i}" style="cursor:pointer"><circle cx="${x}" cy="${y}" r="22" fill="transparent"/><circle cx="${x}" cy="${y}" r="13" fill="${i === sel ? '#c9330f' : '#20152f'}"/>${txt(x, y + 5, i + 1)}</g>`; });
  else if (j) {
    const L = j.lip, sim = api.sim();
    for (let r = 0; r < 160; r++) {
      const o = r * FIELDS, c = j.cloud; if (!(c[o + 3] > 0)) continue; const good = group(j, o) === 'good', t = c[o] < 0 ? 5 : c[o + 1], n = Math.ceil(t / 0.05) + 1, tr = sim.trace(api.launch(j, c[o + 3], c[o + 8], c[o + 9], c[o + 7]), 5, n), pts = [];
      for (let i = 0; i < n; i++) { let x = tr[2 * i], y = tr[2 * i + 1]; if (c[o] >= 0 && x > c[o]) { x = c[o]; y = groundAt(j, x); } if (L + x > b) break; pts.push([L + x, j.z + y]); }
      h += `<path d="${d(pts)}" fill="none" stroke="${good ? '#2f2147' : '#c9330f'}" stroke-width="1.2" opacity="${good ? .38 : .6}"/>`;
    }
    for (let i = 1; i < j.sweep.length; i++) { const p = j.sweep[i - 1], q = j.sweep[i]; if (q[1] <= p[1] || q[1] - p[1] > 3 || p[1] < 0.5) continue; h += `<path d="${d([[L + p[1], j.z + groundAt(j, p[1])], [L + q[1], j.z + groundAt(j, q[1])]])}" stroke="${heat(q[2])}" stroke-width="8"/>`; }
    const by = Hh - 30; h += `<rect y="${by - 14}" width="${W}" height="44" fill="#3a2a57"/>`;
    for (const x of [0, j.knuckle, j.end]) h += `<path d="M${X(L + x)} ${+Y(j.z + groundAt(j, x)) + 8}V${by - 12}" stroke="#2f2147" stroke-dasharray="2 5"/>`;
    for (const [p, q, t, s] of [[0, j.knuckle, `Lip to knuckle ${num(j.knuckle)} m`, `${num(j.knuckle)} m`], [j.knuckle, j.end, `Landing ${num(j.end - j.knuckle)} m`, `${num(j.end - j.knuckle)} m`]]) { const x0 = +X(L + p), x1 = +X(L + q); if (x1 - x0 > 30) h += `<path d="M${x0} ${by - 5}v10M${x1} ${by - 5}v10M${x0} ${by}H${x1}" stroke="#fff"/>` + txt((x0 + x1) / 2, by + 20, x1 - x0 > t.length * 7.6 ? t : s); }
  }
  svg.innerHTML = h;
}
const pc = (a, b) => `${Math.round(a / b * 100)}%`, q90 = (j, f) => { const a = []; for (let o = 0; o < j.cloud.length; o += FIELDS) if (j.cloud[o + 3] > 0) a.push(j.cloud[o + f]); a.sort((x, y) => x - y); return a.length > 20 ? [a[Math.floor(a.length * .05)], a[Math.floor(a.length * .95)]] : null; };
function draw() {
  if (!D || $('park').hidden) return; drawMap(); drawProfile($('pk-all'), 0, prof.len, false); const j = jumps[sel]; $('pk-jump').hidden = !j; if (j) drawProfile($('pk-side'), Math.max(0, j.lip - 16), Math.min(prof.len, j.lip + j.end + 8), true);
}
function show() {
  showTemplate();
  $('pk-work').hidden = false; $('pk-plan').hidden = !!D.side; const st = api.st();
  $('pk-info').innerHTML = `<li><b></b>${D.side ? `, a side profile ${num(D.len, 0)} m long` : `, ${D.n.toLocaleString('en')} faces, ${num(D.w, 0)} × ${num(D.h, 0)} m seen from above`}, ${num(D.drop, 0)} m from top to bottom</li><li>${jumps.length ? `${jumps.length} takeoff${jumps.length > 1 ? 's' : ''} found on this line` : 'No takeoffs found on this line. Drag the line over the takeoffs, check the units, or add one by hand.'}</li>` + (prof.holes > 0.5 ? `<li class="warn">The line is off the surface for ${num(prof.holes)} m.</li>` : ''); $('pk-info').querySelector('b').textContent = S.name;
  $('pk-unit').value = String(S.scale); if ($('pk-unit').selectedIndex < 0) $('pk-unit').value = '1';
  const used = [...new Set(raw.l)]; $('pk-layers').hidden = used.length < 2; $('pk-layer').replaceChildren(...[-1, ...used].map(i => { const o = document.createElement('option'); o.value = i; o.textContent = i < 0 ? 'All layers, highest surface' : raw.layers[i]; return o; })); $('pk-layer').value = S.layer;
  $('pk-table').innerHTML = jumps.length ? '<tr><th>Jump</th><th>Speed check</th><th>Speed at the lip</th><th>Safe speeds</th><th>Good landings</th><th>Takeoff</th><th>To knuckle</th></tr>' + jumps.map((j, i) => { const v = q90(j, 3), up = j.count, n = j.cloud.length / FIELDS; return `<tr><td><button class="btn" data-j="${i}" aria-pressed="${i === sel}">${i + 1}</button></td><td>${j.check.on ? `${kmh(j.check.speed)} km/h, ${num(j.lip - j.check.at, 0)} m before` : 'None'}</td><td>${v ? `${kmh(v[0])}–${kmh(v[1])} km/h` : 'Nobody gets here'}</td><td>${j.win && j.win[1] - j.win[0] > 0.3 ? `${kmh(j.win[0])}–${kmh(j.win[1])} km/h` : 'None'}</td><td>${pc(up.good, n)}</td><td>${num(ang(j.lipSlope))}°</td><td>${num(j.knuckle)} m</td></tr>`; }).join('') : '';
  const j = jumps[sel]; if (!j) { draw(); return; }
  const n = j.cloud.length / FIELDS, c = j.count, t = j.typical, in_ = j.sweep.filter(q => q[1] >= j.knuckle && q[1] <= j.end).map(q => q[2]); let steep = 0; for (let x = j.knuckle; x < j.end - 2; x += 0.25) steep = Math.min(steep, ang((groundAt(j, x + 2) - groundAt(j, x)) / 2)); let dip = j.z; for (let s = Math.max(0, j.lip - 25); s < j.lip; s += 0.25) dip = Math.min(dip, prof.at(s)); let crest = -99; for (let x = 1; x <= j.knuckle + 3; x += 0.25) crest = Math.max(crest, groundAt(j, x));
  const warn = []; if (!t || !(t[3] > 0)) warn.push('The typical rider does not get over this lip.'); else if (t[0] < 0 || t[0] > j.end) warn.push('The typical rider flies past the landing.'); else if (t[0] < j.knuckle) warn.push('The typical rider lands before the knuckle.'); else if (t[2] > st.limit) warn.push(`The typical rider lands harder than your ${num(st.limit, 2)} m limit.`); if (j.load > st.load) warn.push(`${num(j.load)} g in the takeoff curve, over your ${num(st.load)} g limit.`);
  $('pk-name').textContent = `Jump ${sel + 1}`;
  $('pk-list').innerHTML = warn.map(w => `<li class="warn">${w}</li>`).join('') + [t && t[3] > 0 ? `Typical rider: ${kmh(t[3])} km/h at the lip${t[0] >= 0 ? `, lands ${num(t[0])} m out, impact ${num(t[2], 2)} m, ${num(t[1])} s in the air` : ''}` : '', `Landings: ${[['good', 'good'], ['hard', 'too hard'], ['short', 'short'], ['long', 'too far'], ['stuck', 'too slow for the lip'], ['out', 'out of the park before this jump']].filter(g => c[g[0]]).map(g => `${pc(c[g[0]], n)} ${g[1]}`).join(', ')}`, in_.length ? `Impact across the whole landing, at any speed: ${num(Math.min(...in_), 2)}–${num(Math.max(...in_), 2)} m` : '', `Takeoff: ${num(ang(j.lipSlope))}°, lip ${num(j.z - dip)} m above the lowest point before it${j.load ? `, ${num(j.load)} g in the curve` : ''}`, `Highest point of the knuckle: ${num(Math.abs(crest), 2)} m ${crest >= 0 ? 'above' : 'below'} the lip`, `Landing: ${num(j.end - j.knuckle)} m long, steepest 2 m ${num(-steep)}°`].filter(Boolean).map(r => `<li>${r}</li>`).join('');
  $('pk-lip').value = num(j.lip, 2); $('pk-knuckle').value = num(j.knuckle); $('pk-end').value = num(j.end); $('pk-limit').value = st.limit;
  for (const m of ['auto', 'own', 'none']) $('pk-c-' + m).setAttribute('aria-pressed', j.check.mode === m); $('pk-before').value = num(j.lip - j.check.at); $('pk-speed').value = j.check.speed === null ? '' : num(j.check.speed * 3.6); $('pk-vary').value = num(S.vary * 3.6); $('pk-before').disabled = $('pk-speed').disabled = j.check.mode === 'none';
  $('pk-braked').textContent = !j.check.on ? (j.check.mode === 'auto' ? 'No speed check, because no speed gives a good landing here.' : 'Riders come in with all the speed they have.') : j.braked.share > 0 ? `${pc(j.braked.share, 1)} of riders brake here, typically by ${kmh(j.braked.cut)} km/h.` : 'Nobody comes in fast enough to brake here.'; draw();
}
function keep() { try { localStorage.setItem('jumppark1', JSON.stringify(S)); } catch {} }
const say = t => { $('pk-msg').textContent = t; };
// from: 0 rebuilds the surface, 1 the line, 2 only the riders.
function update(from = 0) {
  try { if (from < 1) { build(); if (!D.side && !S.line) S.line = centre(); view = null; } if (from < 2) readProfile(); findJumps(); send(); say(''); show(); keep(); return true; }
  catch (e) { if (!e.plain) console.error(e); say(e.plain ? e.message : 'The design could not be used.'); if (from < 1) $('pk-work').hidden = true; return false; }
}
async function load(got, name, template = null) {
  const keptCheck = template && S?.template?.key === template.key ? S.edits?.[0]?.check : null;
  let lo = [1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0]; const see = (x, y) => { lo = [Math.min(lo[0], x), Math.min(lo[1], y)]; hi = [Math.max(hi[0], x), Math.max(hi[1], y)]; };
  if (got.t.length) for (let i = 0; i < got.p.length; i += 3) see(got.p[i], got.p[i + 1]); else for (const l of got.lines) for (const q of l) see(q[0], q[1]);
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1]), scale = [got.unit, 1, 0.001, 0.01, 0.3048].find(u => u && size * u > 15 && size * u < 5000) ?? (got.unit || 1); // CAD files often name the wrong unit
  raw = got; S = { name, scale, layer: -1, line: null, edits: keptCheck ? { 0: { check: keptCheck } } : null, vary: S?.vary ?? 3 / 3.6, template }; sel = 0; const ok = update();
  if (ok && got.unit && scale !== got.unit) say('The unit named in the file gives an unlikely size, so another one is used. Check it below.');
  if (ok && name !== 'Example park' && !template) await api.store('readwrite', s => s.put({ got, name }, 'park'));
}
async function open(file) {
  if (busy) return; busy = true; $('pk-open').disabled = true;
  try { say('Reading the file'); await rest(); const got = await readFile(file, say); say('Building the surface'); await rest(); await load(got, file.name); }
  catch (e) { if (!e.plain) console.error(e); say(e.plain ? e.message : 'The file could not be read.'); }
  finally { busy = false; $('pk-open').disabled = false; }
}
function setup() {
  $('pk-open').onclick = () => $('pk-file').click(); $('pk-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) open(f); }; $('pk-example').onclick = () => load(example(), 'Example park');
  $('pk-templates').onclick = e => { const k = e.target.dataset.t; if (k) template(k, { ...TEMPLATES[k].v }); };
  $('pk-fields').onchange = e => { const k = e.target.dataset.f, v = parseFloat(e.target.value), t = S.template; if (!Number.isFinite(v)) { showTemplate(); return; } try { template(t.key, { ...t.v, [k]: clamp(v, FIELD[k][2], FIELD[k][3]) }); } catch (x) { say(x.message); showTemplate(); } };
  $('pk-unit').onchange = e => { S.scale = +e.target.value; S.line = S.edits = null; update(); }; $('pk-layer').onchange = e => { S.layer = +e.target.value; S.line = S.edits = null; update(); };
  $('pk-centre').onclick = () => { S.line = centre(); S.edits = null; update(1); }; $('pk-again').onclick = () => { seed++; update(2); };
  const choose = e => { const b = e.target.closest('[data-j]'); if (b) { sel = +b.dataset.j; show(); } }; $('pk-table').onclick = choose; $('pk-all').onclick = choose;
  const number = (id, f) => { $(id).onchange = e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) { f(v); update(2); } else show(); }; };
  const fix = () => { S.edits = { lips: jumps.map(j => j.lip), ...Object.fromEntries(jumps.map((j, i) => [i, S.edits?.[i] ?? {}])) }; };
  const check = c => { fix(); S.edits[sel].check = c; };
  number('pk-lip', v => { fix(); const a = jumps[sel - 1]?.lip ?? 0, b = jumps[sel + 1]?.lip ?? prof.len; S.edits.lips[sel] = clamp(v, a + 5, b - 5); }); number('pk-knuckle', v => { fix(); S.edits[sel].knuckle = clamp(v, 0.5, jumps[sel].end - 1); }); number('pk-end', v => { fix(); S.edits[sel].end = clamp(v, jumps[sel].knuckle + 1, 120); }); number('pk-before', v => check({ mode: 'own', before: Math.max(5, v), speed: jumps[sel].check.mode === 'own' ? jumps[sel].check.speed : null })); number('pk-speed', v => check({ mode: 'own', before: jumps[sel].lip - jumps[sel].check.at, speed: clamp(v, 0, 140) / 3.6 })); number('pk-vary', v => { S.vary = clamp(v, 0, 30) / 3.6; }); for (const m of ['auto', 'own', 'none']) $('pk-c-' + m).onclick = () => { check(m === 'own' ? { mode: m, before: jumps[sel].lip - jumps[sel].check.at, speed: jumps[sel].check.speed } : { mode: m }); update(2); };
  number('pk-limit', v => api.limit(clamp(v, 0.2, 5)));
  $('pk-add').onclick = () => { fix(); const s = clamp(jumps.length ? jumps[sel].lip + 40 : prof.len / 2, 10, prof.len - 10), lips = [...S.edits.lips, s].sort((a, b) => a - b); S.edits = { lips }; sel = lips.indexOf(s); update(2); $('pk-lip').focus(); };
  $('pk-remove').onclick = () => { S.edits = { lips: jumps.map(j => j.lip).filter((_, i) => i !== sel) }; update(2); };
  const c = $('pk-map'), at = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, fingers = new Map(); let hold = null;
  const zoom = (f, x = c.clientWidth / 2, y = c.clientHeight / 2) => { const k = clamp(view.k * f, 0.1, 80); f = k / view.k; view = { k, x: x - (x - view.x) * f, y: y - (y - view.y) * f }; drawMap(); };
  $('pk-in').onclick = () => zoom(1.5); $('pk-out').onclick = () => zoom(1 / 1.5); $('pk-fit').onclick = () => { fit(); drawMap(); }; c.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0015), ...at(e)); }, { passive: false });
  c.onpointerdown = e => { const p = at(e); c.setPointerCapture(e.pointerId); fingers.set(e.pointerId, p); if (fingers.size > 1) { hold = null; return; } let i = -1, d = 26; S.line.forEach((q, k) => { const [x, y] = toPx(q), r = Math.hypot(x - p[0], y - p[1]); if (r < d) { d = r; i = k; } }); hold = { p, i, moved: false }; };
  c.onpointermove = e => { const p = at(e), was = fingers.get(e.pointerId); if (!was) return;
    if (fingers.size > 1) { const other = [...fingers].find(([k]) => k !== e.pointerId)[1], a = Math.hypot(was[0] - other[0], was[1] - other[1]), b = Math.hypot(p[0] - other[0], p[1] - other[1]); fingers.set(e.pointerId, p); if (a > 5) zoom(b / a, ...other); return; }
    fingers.set(e.pointerId, p); if (!hold) return; if (!hold.moved && Math.hypot(p[0] - hold.p[0], p[1] - hold.p[1]) < 5) return; hold.moved = true;
    if (hold.i >= 0) { S.line = S.line.with(hold.i, toM(p)); jumps = []; } else { view.x += p[0] - was[0]; view.y += p[1] - was[1]; } drawMap(); };
  const up = e => { fingers.delete(e.pointerId); const h = hold; hold = null; if (!h) return;
    if (h.moved) { if (h.i >= 0) { S.edits = null; update(1); } return; }
    const m = toM(h.p); if (h.i > 0 && h.i < S.line.length - 1) { S.line = S.line.toSpliced(h.i, 1); S.edits = null; update(1); return; } // tap a middle point: remove it
    if (h.i < 0) for (let i = 1; i < S.line.length; i++) { const a = S.line[i - 1], b = S.line[i], dx = b[0] - a[0], dy = b[1] - a[1], t = ((m[0] - a[0]) * dx + (m[1] - a[1]) * dy) / (dx * dx + dy * dy); if (t > 0 && t < 1 && Math.abs((m[0] - a[0]) * dy - (m[1] - a[1]) * dx) / Math.hypot(dx, dy) * view.k < 16) { S.line = S.line.toSpliced(i, 0, m); drawMap(); keep(); return; } } }; // tap the line: a new point
  c.onpointerup = up; c.onpointercancel = up; new ResizeObserver(() => { if (D && !$('park').hidden) { if (view && !D.side && !cv().clientWidth) return; draw(); } }).observe($('park'));
}
// Called by app.js each time this view opens.
window.openPark = async a => {
  if (api) { if (S && D) { findJumps(); send(); show(); } return; }
  api = a; setup(); let kept = null; try { kept = JSON.parse(localStorage.getItem('jumppark1')); } catch {}
  if (!kept) return; const file = TEMPLATES[kept.template?.key] ? { got: kicker(kept.template.v, TEMPLATES[kept.template.key].trace), name: kept.name } : kept.name === 'Example park' ? { got: example(), name: kept.name } : (await api.store('readonly', s => s.get('park')))?.value;
  if (file?.name === kept.name && !S) { raw = file.got; S = { vary: 3 / 3.6, ...kept }; update(); }
};
}
