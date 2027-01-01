// Choosing any place in Finland: a map of the country, and the heights and pictures of a chosen 2 x 2 km square.
// Everything else in the planner works without a connection to other sites; only this part fetches.
// Coordinates are ETRS-TM35FIN metres. A chosen square has the place id fi-<east>-<north> of its north-west corner.
{
const $ = id => document.getElementById(id), SIDE = 2000, X0 = -548576, Y0 = 8388608; // corner of the survey's tile grid; a tile at level z is 2097152 / 2^z metres wide
const SOURCE = 'https://powsurf-heatmap.powsurf-heatmap.workers.dev/nls'; // passes requests on to the National Land Survey and adds the key there
const HOME = 'https://tujuojal.github.io/jumpcomput/web/'; // the copy of this page that may fetch maps
// Middle of the slopes: name, east, north. Positions from Wikidata and the survey's map, each checked on the map.
const RESORTS = [
  ['Ellivuori, Sastamala', 289580, 6813920],
  ['FreeSki, Ruokolahti', 596240, 6796580],
  ['Himos', 411284, 6862210],
  ['Häkärinteet, Laukaa', 480020, 6913140],
  ['Iso-Syöte', 528280, 7278660],
  ['Jouppilanvuori, Seinäjoki', 285940, 6968120],
  ['Kalpalinna, Janakkala', 369740, 6757400],
  ['Kokonniemi, Porvoo', 426120, 6694820],
  ['Koli', 641880, 6999760],
  ['Laajavuori', 431788, 6903648],
  ['Levi, front slopes', 408330, 7521904],
  ['Levi, south slopes', 409702, 7519492],
  ['Luosto', 495580, 7447960],
  ['Meri-Teijo, Salo', 275040, 6684480],
  ['Messilä, Hollola', 421860, 6765660],
  ['Myllymäki, Joutseno', 585700, 6776620],
  ['Olos, Muonio', 366380, 7538360],
  ['Ounasvaara, Rovaniemi', 446200, 7376760],
  ['Pallas', 376800, 7551840],
  ['Puijo, Kuopio', 533040, 6975600],
  ['Pyhä', 510270, 7434612],
  ['Riihivuori, Muurame', 431900, 6887100],
  ['Ruka', 597302, 7340018],
  ['Ruskotunturi, Oulu', 431220, 7216240],
  ['Ruunarinteet', 597120, 6857700],
  ['Saariselkä', 518380, 7590860],
  ['Salla', 578460, 7406100],
  ['Sappee, Pälkäne', 367060, 6808780],
  ['Serena, Espoo', 375000, 6689860],
  ['Simpsiö, Lapua', 294380, 6987240],
  ['Suomu, Kemijärvi', 545460, 7381900],
  ['Sveitsi, Hyvinkää', 380860, 6726260],
  ['Tahko', 550940, 7018488],
  ['Ukkohalla, Hyrynsalmi', 559720, 7180080],
  ['Vihti Ski', 354900, 6696220],
  ['Vuokatti', 562056, 7112348],
  ['Ylläs, Ylläsjärvi side', 382626, 7496126],
  ['Ylläs, Äkäslompolo side', 381142, 7498092],
  ['Öjberget, Vaasa', 225660, 7001320]
];
const fail = text => { throw Object.assign(Error(text), { plain: true }); }, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const width = z => 2097152 / 2 ** z, tile = (layer, z, x, y) => `${SOURCE}/avoin/wmts/1.0.0/${layer}/default/ETRS-TM35FIN/${z}/${y}/${x}.${layer === 'ortokuva' ? 'jpg' : 'png'}`;
const allowed = () => !window.claude && !/(^|\.)claude(usercontent)?\.(ai|com)$/.test(location.hostname); // pages on claude.ai may not fetch from other sites

// ---- A chosen square as a hill ----
const parts = place => { const m = /^fi-(\d{5,6})-(\d{7})$/.exec(place ?? ''); return m && [+m[1], +m[2]]; };
// Sets of pictures, coarse to fine. Each is a block of survey tiles that covers the square; at: its first corner, in height pixels.
function pictures([E, N], metres) {
  const sets = layer => [[11, 0], [12, 0.7], [13, 1.4], [14, 3]].map(([z, over]) => {
    const w = width(z), x = Math.floor((E - X0) / w), y = Math.floor((Y0 - N) / w), nx = Math.floor((E + SIDE - 1 - X0) / w) - x + 1, ny = Math.floor((Y0 - N + SIDE - 1) / w) - y + 1;
    return { at: [(X0 + x * w - E) / metres, (N - (Y0 - y * w)) / metres], size: w / metres, n: [nx, ny], over, url: (i, j) => tile(layer, z, x + i, y + j) };
  });
  return { map: sets('maastokartta'), photo: sets('ortokuva') };
}
async function heights([E, N], metres, size) {
  const q = new URLSearchParams({ service: 'WCS', version: '2.0.1', request: 'GetCoverage', CoverageID: 'korkeusmalli_2m', format: 'image/tiff' }); q.append('SUBSET', `E(${E},${E + SIDE})`); q.append('SUBSET', `N(${N - SIDE},${N})`);
  // no-store: kept in IndexedDB instead, and the service worker of another app on the same address leaves it alone
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 45000); let blob;
  try { const r = await fetch(`${SOURCE}/ortokuvat-ja-korkeusmallit/wcs/v2?${q}`, { signal: stop.signal, cache: 'no-store' }); if (!r.ok) throw Error(r.status); blob = await r.blob(); }
  catch (e) { console.error(e); fail('The heights could not be fetched. Check the connection and try again.'); } finally { clearTimeout(timer); }
  const g = (await terrainKit.readTiff(blob, () => {})).grid; if (g?.w !== size || g.h !== size) fail('The survey sent something else than the heights of this square. Try again.');
  const h = Float32Array.from(g.data), none = v => !(v > -100) || v === 0; let missing = 0, low = 1 / 0; for (const v of h) if (none(v)) missing++; else if (v < low) low = v;
  if (missing > 0.5 * h.length) fail('The survey has no heights for most of this square. It is at sea or outside Finland.');
  if (missing) for (let i = 0; i < h.length; i++) if (none(h[i])) h[i] = low;
  return h;
}
// The hill for a place id, from this browser if it was fetched before.
async function load(place, name, store, size, metres) {
  const corner = parts(place), key = 'hill:' + place, had = (await Promise.race([store('readonly', s => s.get(key)), new Promise(r => setTimeout(r, 1500))]))?.value; let survey = had?.survey;
  if (!survey) {
    if (!allowed()) fail('This copy of the page may not fetch maps.');
    survey = await heights(corner, metres, size);
    const old = (await store('readonly', s => s.getAllKeys(IDBKeyRange.bound('hill:', 'hill;'))))?.value ?? [], keep = new Set([place, ...listed().map(p => p.place)].slice(0, 6).map(p => 'hill:' + p));
    for (const k of old) if (!keep.has(k)) await store('readwrite', s => s.delete(k));
    await store('readwrite', s => s.put({ survey }, key));
  }
  return { hill: { name: name || called(corner), place, corner, tiles: pictures(corner, metres), live: true }, survey };
}
// The squares chosen in this browser, latest first.
function listed() { try { const l = JSON.parse(localStorage.getItem('jumpplaces1')); return Array.isArray(l) ? l.filter(p => parts(p?.place) && typeof p.name === 'string') : []; } catch { return []; } }
function remember(place, name) { const l = [{ place, name }, ...listed().filter(p => p.place !== place)].slice(0, 12); try { localStorage.setItem('jumpplaces1', JSON.stringify(l)); } catch {} }
const near = (E, N) => { let best = null, d = 1800; for (const r of RESORTS) { const q = Math.hypot(r[1] - E, r[2] - N); if (q < d) { d = q; best = r; } } return best; };
const called = ([E, N]) => near(E + SIDE / 2, N - SIDE / 2)?.[0] ?? `Square at ${((N - SIDE / 2) / 1000).toFixed(1)} N, ${((E + SIDE / 2) / 1000).toFixed(1)} E`;

// ---- The map of Finland. The square stays in the middle and the map moves under it. ----
const view = { E: 420000, N: 7230000, m: 2400 }, images = new Map(); let cv, done, busy = false, ready = false, typed = false, asked = 0; // m: metres per screen pixel
function picture(z, x, y) {
  const n = 2 ** z; if (x < 0 || y < 0 || x >= n * 2 || y >= n * 2) return null;
  const k = `${z}/${x}/${y}`; let im = images.get(k);
  if (!im) { im = new Image(); im.onload = plan; im.onerror = () => { im.bad = true; plan(); }; im.src = tile(z < 7 ? 'taustakartta' : 'maastokartta', z, x, y); images.set(k, im); if (images.size > 500) images.delete(images.keys().next().value); }
  return im;
}
const shown = im => im?.complete && im.naturalWidth ? im : null;
let frame = 0; const plan = () => { frame ||= requestAnimationFrame(() => { frame = 0; if ($('fi').open) draw(); }); };
function draw() {
  const w = cv.clientWidth, h = cv.clientHeight, d = devicePixelRatio; if (!w || !h) return;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#e8e2ee'; g.fillRect(0, 0, w, h);
  const left = view.E - w / 2 * view.m, top = view.N + h / 2 * view.m, px = E => (E - left) / view.m, py = N => (top - N) / view.m;
  const z = clamp(Math.round(Math.log2(8192 / view.m * Math.min(d, 2)) - 0.2), 0, 14), tw = width(z), snap = v => Math.round(v * d) / d;
  for (let y = Math.floor((Y0 - top) / tw); y <= (Y0 - top + h * view.m) / tw; y++) for (let x = Math.floor((left - X0) / tw); x <= (left + w * view.m - X0) / tw; x++) {
    const l = snap(px(X0 + x * tw)), t = snap(py(Y0 - y * tw)), r = snap(px(X0 + (x + 1) * tw)), b = snap(py(Y0 - (y + 1) * tw)), im = shown(picture(z, x, y)); if (im) { g.drawImage(im, l, t, r - l, b - t); continue; }
    for (let up = 1; up <= Math.min(z, 5); up++) { const o = shown(images.get(`${z - up}/${x >> up}/${y >> up}`)); if (!o) continue; const s = 256 / 2 ** up; g.drawImage(o, (x & (1 << up) - 1) * s, (y & (1 << up) - 1) * s, s, s, l, t, r - l, b - t); break; } // a coarser picture until the sharp one is here
  }
  const q = SIDE / view.m, l = (w - q) / 2, t = (h - q) / 2; ready = q >= 70;
  g.font = '600 14px Barlow,system-ui,sans-serif'; g.textBaseline = 'middle'; g.lineJoin = 'round'; const used = [];
  if (view.m > 12) for (const [name, E, N] of RESORTS) {
    const x = px(E), y = py(N); if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fillStyle = '#c8310f'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    if (view.m > 1500) continue; const short = name.split(',')[0], wide = g.measureText(short).width, box = [x + 10, y - 10, x + 14 + wide, y + 10]; if (used.some(u => u[0] < box[2] && box[0] < u[2] && u[1] < box[3] && box[1] < u[3])) continue;
    used.push(box); g.lineWidth = 4; g.strokeStyle = '#fff'; g.strokeText(short, x + 11, y); g.fillStyle = '#20152f'; g.fillText(short, x + 11, y);
  }
  if (ready) { g.fillStyle = 'rgba(32,21,47,.35)'; g.beginPath(); g.rect(0, 0, w, h); g.rect(l, t, q, q); g.fill('evenodd'); g.lineWidth = 3; g.strokeStyle = '#c8310f'; g.strokeRect(l, t, q, q); }
  else { g.lineWidth = 3; g.strokeStyle = '#20152f'; g.beginPath(); g.arc(w / 2, h / 2, 14, 0, 7); g.moveTo(w / 2 - 22, h / 2); g.lineTo(w / 2 - 8, h / 2); g.moveTo(w / 2 + 8, h / 2); g.lineTo(w / 2 + 22, h / 2); g.moveTo(w / 2, h / 2 - 22); g.lineTo(w / 2, h / 2 - 8); g.moveTo(w / 2, h / 2 + 8); g.lineTo(w / 2, h / 2 + 22); g.stroke(); }
  $('fi-use').disabled = !ready || busy; if (!busy && !asked) $('fi-msg').textContent = ready ? 'The red square, 2 × 2 km, is the area you get. Move the map to put the slope inside it.' : 'Choose a ski resort, or tap the map to zoom in on a place.';
  if (!typed) $('fi-name').value = ready ? called(corner()) : '';
  if (!shown(images.get('0/0/0')) && images.get('0/0/0')?.bad && !busy) { asked = 1; $('fi-msg').textContent = 'The map could not be fetched. Check the connection and open this again.'; }
}
const corner = () => [Math.round((view.E - SIDE / 2) / 20) * 20, Math.round((view.N + SIDE / 2) / 20) * 20];
function move(E, N, m = view.m) { view.m = clamp(m, 1.5, 3500); view.E = clamp(E, 60000, 740000); view.N = clamp(N, 6600000, 7790000); plan(); }
function zoom(f, x = cv.clientWidth / 2, y = cv.clientHeight / 2) { const dx = x - cv.clientWidth / 2, dy = y - cv.clientHeight / 2, m = clamp(view.m * f, 1.5, 3500); move(view.E + dx * (view.m - m), view.N - dy * (view.m - m), m); }
function visit(r) { typed = false; move(r[1], r[2], SIDE / (Math.min(cv.clientWidth, cv.clientHeight) * 0.62)); $('fi-resort').value = r[0]; }
function pointers() {
  const down = new Map(); let moved = 0, two = null; const at = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); down.set(e.pointerId, at(e)); if (down.size === 1) moved = 0; two = null; };
  cv.onpointermove = e => {
    if (!down.has(e.pointerId) || busy) return; const was = down.get(e.pointerId), p = at(e); down.set(e.pointerId, p);
    if (down.size === 1) { moved += Math.hypot(p[0] - was[0], p[1] - was[1]); if (moved > 5) { move(view.E - (p[0] - was[0]) * view.m, view.N + (p[1] - was[1]) * view.m); $('fi-resort').value = ''; } return; }
    const [a, b] = [...down.values()], far = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; moved = 99;
    if (two) { zoom(two.far / Math.max(20, far), ...mid); move(view.E - (mid[0] - two.mid[0]) * view.m, view.N + (mid[1] - two.mid[1]) * view.m); } two = { far, mid };
  };
  cv.onpointerup = cv.onpointercancel = e => {
    const p = down.get(e.pointerId); down.delete(e.pointerId); two = null; if (!p || e.type === 'pointercancel' || down.size || moved > 5 || busy) return;
    const E = view.E + (p[0] - cv.clientWidth / 2) * view.m, N = view.N - (p[1] - cv.clientHeight / 2) * view.m, r = view.m > 12 && RESORTS.map(r => [Math.hypot(r[1] - E, r[2] - N) / view.m, r]).sort((a, b) => a[0] - b[0])[0];
    if (r && r[0] < 18) visit(r[1]); else { $('fi-resort').value = ''; move(E, N, ready ? view.m : Math.max(8, view.m / 5)); }
  };
  cv.addEventListener('wheel', e => { e.preventDefault(); if (!busy) zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.004), ...at(e)); }, { passive: false });
  cv.onkeydown = e => { const s = 60 * view.m, k = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key]; if (busy) return; if (k) { e.preventDefault(); move(view.E + k[0], view.N + k[1]); } else if (e.key === '+' || e.key === '=') zoom(0.6); else if (e.key === '-') zoom(1.7); };
}
function setup(use) {
  cv = $('fi-map'); done = use; const box = $('fi');
  if (!allowed()) { $('fi-open').hidden = $('fi-about').hidden = true; $('fi-note').hidden = !HOME; if (HOME) $('fi-home').href = HOME; return; }
  $('fi-note').hidden = true; $('fi-resort').innerHTML = '<option value="">Ski resorts</option>'; for (const r of RESORTS) $('fi-resort').add(new Option(r[0], r[0]));
  $('fi-open').onclick = () => { asked = 0; for (const [k, im] of images) if (im.bad) images.delete(k); picture(0, 0, 0); box.showModal(); draw(); };
  $('fi-close').onclick = () => box.close(); box.oncancel = e => { if (busy) e.preventDefault(); };
  $('fi-resort').onchange = e => { const r = RESORTS.find(r => r[0] === e.target.value); if (r) visit(r); }; $('fi-in').onclick = () => zoom(0.5); $('fi-out').onclick = () => zoom(2);
  $('fi-name').oninput = e => { typed = !!e.target.value.trim(); };
  $('fi-use').onclick = async () => {
    const c = corner(), place = `fi-${c[0]}-${c[1]}`, name = $('fi-name').value.trim().slice(0, 40) || called(c); busy = true; asked = 1; $('fi-use').disabled = $('fi-close').disabled = true; $('fi-msg').textContent = 'Fetching the heights, about 4 MB…';
    const error = await done(place, name); busy = false; $('fi-close').disabled = false; if (error) { $('fi-msg').textContent = error; $('fi-use').disabled = false; } else { asked = 0; typed = false; box.close(); }
  };
  pointers(); new ResizeObserver(plan).observe(cv);
}
window.finland = { setup, load, listed, remember, is: place => !!parts(place) };
}
