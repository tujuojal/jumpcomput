// A small WebGL viewer for one height field with a few tubes on it. Axes: x down the line, y up, z to the rider's right. Metres.
{
const VS = 'attribute vec3 p,n,c;uniform mat4 m;varying vec3 N,C;void main(){gl_Position=m*vec4(p,1.);N=n;C=c;}';
const FS = 'precision mediump float;varying vec3 N,C;void main(){vec3 n=normalize(N);float s=max(dot(n,normalize(vec3(.5,.7,-.5))),0.),f=.5+.5*n.y;gl_FragColor=vec4(C*(.34+.2*f+.56*s),1.);}';
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
class Mesh {
  constructor() { this.v = []; this.i = []; }
  add(p, n, c) { this.v.push(...p, ...n, ...c); return this.v.length / 9 - 1; }
  quad(a, b, c, d, col) { const n = unit(cross(sub(b, a), sub(c, a))), k = [a, b, c, d].map(p => this.add(p, n, col)); this.i.push(k[0], k[1], k[2], k[0], k[2], k[3]); }
  tube(line, r, col) {
    let last = null;
    line.forEach((p, k) => {
      const t = unit(sub(line[Math.min(k + 1, line.length - 1)], line[Math.max(k - 1, 0)])), u = unit(cross(t, Math.abs(t[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), w = cross(u, t), ring = [];
      for (let q = 0; q < 6; q++) { const a = q * Math.PI / 3, n = u.map((v, i) => v * Math.cos(a) + w[i] * Math.sin(a)); ring.push(this.add(p.map((v, i) => v + n[i] * r), n, col)); }
      if (last) for (let q = 0; q < 6; q++) { const e = (q + 1) % 6; this.i.push(last[q], ring[q], ring[e], last[q], ring[e], last[e]); }
      last = ring;
    });
  }
}
// field: rows × cols points, x(r), z(c), h(r, c), colour(r, c), floor: height of the underside
function fieldMesh(f) {
  const { rows, cols } = f, v = new Float32Array(rows * cols * 9), i = [];
  for (let r = 0, k = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = Math.max(r - 1, 0), b = Math.min(r + 1, rows - 1), d = Math.max(c - 1, 0), e = Math.min(c + 1, cols - 1);
    const n = unit([-(f.h(b, c) - f.h(a, c)) / (f.x(b) - f.x(a)), 1, -(f.h(r, e) - f.h(r, d)) / (f.z(e) - f.z(d))]), col = f.colour(r, c);
    for (const q of [f.x(r), f.h(r, c), f.z(c), ...n, ...col]) v[k++] = q;
    if (r && c) { const p = r * cols + c; i.push(p - cols - 1, p - 1, p, p - cols - 1, p, p - cols); }
  }
  const wall = new Mesh(), dark = [.27, .2, .4], at = (r, c) => [f.x(r), f.h(r, c), f.z(c)], low = p => [p[0], f.floor, p[2]];
  for (let r = 1; r < rows; r++) for (const c of [0, cols - 1]) { const a = at(r - 1, c), b = at(r, c); wall.quad(a, b, low(b), low(a), dark); }
  for (let c = 1; c < cols; c++) for (const r of [0, rows - 1]) { const a = at(r, c - 1), b = at(r, c); wall.quad(a, b, low(b), low(a), dark); }
  return [{ v, i }, wall];
}
window.view3d = canvas => {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true }); if (!gl) return null;
  let prog, loc, parts = [], source = [];
  const ready = () => {
    prog = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(prog, o); }
    gl.linkProgram(prog); loc = ['p', 'n', 'c'].map(a => gl.getAttribLocation(prog, a)); parts = [];
  };
  const upload = () => {
    for (const p of parts) { gl.deleteBuffer(p.v); gl.deleteBuffer(p.i); }
    parts = source.map(m => { const p = { v: gl.createBuffer(), i: gl.createBuffer(), n: m.i.length }; gl.bindBuffer(gl.ARRAY_BUFFER, p.v); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.i), gl.STATIC_DRAW); return p; });
  };
  ready(); let matrix = null, redraw = () => {};
  canvas.addEventListener('webglcontextlost', e => e.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { ready(); upload(); redraw(); });
  return {
    set(field, ...groups) { source = [...fieldMesh(field), ...groups.map(g => { const t = new Mesh(); for (const [line, r, col] of g) t.tube(line, r, col); return t; })]; upload(); }, // each group at most 65,536 points
    // cam: { target, yaw, pitch, dist }. yaw 0 looks up the hill from below the landing.
    draw(cam) {
      redraw = () => this.draw(cam);
      const w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(devicePixelRatio || 1, 2); if (!w) return;
      if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
      const cp = Math.cos(cam.pitch), back = [cp * Math.cos(cam.yaw), Math.sin(cam.pitch), cp * Math.sin(cam.yaw)], eye = cam.target.map((v, i) => v + back[i] * cam.dist);
      const x = unit(cross([0, 1, 0], back)), y = cross(back, x), f = 1 / Math.tan(.35), asp = w / h, near = 1, far = 600, g = Math.min(1, asp / 1.3); // narrow screens get a wider view
      const A = f * g / asp, B = f * g, C = (far + near) / (near - far), D = 2 * far * near / (near - far), e = [-dot(x, eye), -dot(y, eye), -dot(back, eye)];
      matrix = [A * x[0], B * y[0], C * back[0], -back[0], A * x[1], B * y[1], C * back[1], -back[1], A * x[2], B * y[2], C * back[2], -back[2], A * e[0], B * e[1], C * e[2] + D, -e[2]];
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.useProgram(prog);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'm'), false, matrix);
      for (const p of parts) { gl.bindBuffer(gl.ARRAY_BUFFER, p.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.i); loc.forEach((l, k) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 36, k * 12); }); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_SHORT, 0); }
    },
    project([x, y, z]) { const m = matrix, q = k => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12], w = q(3); return w > 0 ? [(q(0) / w + 1) / 2 * canvas.clientWidth, (1 - q(1) / w) / 2 * canvas.clientHeight] : null; },
  };
};
}
