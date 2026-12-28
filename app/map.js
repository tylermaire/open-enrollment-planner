// Draws one simulated day as a line map: calls come in, wait, get a callback, reach a person or hang up.
const C = { gold: '#FFB81C', soon: '#12AB86', back: '#4B8DF8', hung: '#F4685D', menu: '#8FA0D8', ink: '#FFFFFF', soft: '#C9D1EE', faint: '#A9B4DE', well: '#141A41', panel: '#1A2150', track: '#36428A', free: '#56639F' };
const HEAD = '"Bricolage Grotesque",system-ui,sans-serif', TEXT = '"Hanken Grotesk",system-ui,sans-serif';
const n0 = (x) => Math.round(x).toLocaleString('en-US');
export const clockText = (m) => { m = Math.round(m); const h = Math.floor(m / 60) % 24, r = String(m % 60).padStart(2, '0'); return `${h % 12 || 12}:${r} ${h < 12 ? 'a.m.' : 'p.m.'}`; };

export class DayMap {
  constructor(canvas, onTime) {
    this.canvas = canvas; this.g = canvas.getContext('2d'); this.onTime = onTime; this.t = 0; this.playing = false; this.dots = []; this.last = 0;
    new ResizeObserver(() => this.size()).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => { if (this.pick(e)) { canvas.setPointerCapture(e.pointerId); this.dragging = true; this.pause(); } });
    canvas.addEventListener('pointermove', (e) => { if (this.dragging) this.pick(e, true); });
    for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { this.dragging = false; });
  }
  pick(e, force) {
    if (!this.d || !this.L) return false;
    const r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, c = this.L.chart;
    if (!force && (y < c.y - 10 || y > c.y + c.h + 26)) return false;
    this.seek(this.d.open + (this.d.end - this.d.open) * Math.min(1, Math.max(0, (x - c.x) / c.w))); return true;
  }
  size() {
    const r = this.canvas.getBoundingClientRect(); if (!r.width) return;
    const k = Math.min(devicePixelRatio || 1, 2); this.w = r.width; this.h = r.height;
    this.canvas.width = Math.round(r.width * k); this.canvas.height = Math.round(r.height * k); this.k = k; this.layout(); this.settle();
  }
  layout() {
    const w = this.w, h = this.h, narrow = w < 640; this.narrow = narrow;
    this.L = narrow ? {
      y: 76, inX: 8, menu: [w * .25, 76], queue: [w * .47, 76], line: { x: w * .53, y: 46, w: w * .45, h: 60 },
      cb: { x: w * .53, y: 184, w: w * .45, h: 84 }, cbIn: [w * .47, 226],
      people: { x: 6, y: 356, w: w * .62, h: 84 }, out: [w - 16, 398], hung: [w * .25, 226], done: [w * .25, 142],
      chart: { x: 4, y: h - 132, w: w - 8, h: 100 },
    } : {
      y: 112, inX: 6, menu: [w * .15, 112], queue: [w * .29, 112], line: { x: w * .318, y: 84, w: w * .242, h: 56 },
      cb: { x: w * .318, y: 212, w: w * .242, h: 84 }, cbIn: [w * .29, 254],
      people: { x: w * .645, y: 54, w: w * .2, h: 116 }, out: [w * .955, 112], hung: [w * .15, 254], done: [w * .15, 178],
      chart: { x: 4, y: h - 120, w: w - 8, h: 90 },
    };
  }
  set(d, label) {
    this.d = d; this.label = label;
    this.dots = d.dots.map(([a, o, ans, end]) => ({ a, o, ans, end, x: null, y: null, f: 1 }));
    let best = d.open, most = -1; for (let i = 0; i < d.hold.length; i++) if (d.hold[i] + d.owed[i] > most) { most = d.hold[i] + d.owed[i]; best = d.open + i; }
    this.top = Math.max(20, most); this.peak = most < 12 ? d.open + 240 : best;
    this.t = this.t && this.keep ? Math.min(Math.max(this.t, d.open), d.end) : this.peak; this.keep = true; this.settle(); this.onTime(this.t);
  }
  at(series, t = this.t) { return series[Math.min(series.length - 1, Math.max(0, Math.floor(t - this.d.open)))]; }
  settle() { if (!this.d || !this.L) return; this.place(1); this.draw(); }
  seek(t) { this.t = t; this.onTime(t); if (!this.playing) { this.place(1); this.draw(); } }
  play() { if (!this.d) return; if (this.t >= this.d.end - 1) { this.t = this.d.open; for (const p of this.dots) p.x = null; } this.playing = true; this.last = 0; requestAnimationFrame((n) => this.frame(n)); }
  pause() { this.playing = false; }
  frame(now) {
    if (!this.playing) return;
    const dt = this.last ? Math.min(.05, (now - this.last) / 1000) : .016; this.last = now;
    this.t += dt * 24; if (this.t >= this.d.end) { this.t = this.d.end; this.playing = false; }
    this.place(1 - Math.exp(-dt * 8)); this.draw(); this.onTime(this.t, !this.playing);
    if (this.playing) requestAnimationFrame((n) => this.frame(n));
  }
  slot(box, i) {
    const p = this.pitch, cols = Math.max(1, Math.floor(box.w / p)), rows = Math.max(1, Math.floor(box.h / p)), cap = cols * rows;
    i = Math.min(i, cap - 1); const c = Math.floor(i / rows), r = i % rows; return [box.x + box.w - (c + .5) * p, box.y + ((c % 2 ? rows - 1 - r : r) + .5) * p];
  }
  place(ease) {
    const L = this.L, t = this.t; let held = 0, owed = 0; this.pitch = this.narrow ? 8.4 : 9.4;
    for (const p of this.dots) {
      let to = null, fade = 0, color = C.gold;
      if (t >= p.a) {
        if (p.o === 1) { to = L.done; color = C.menu; fade = (t - p.a) / 14; }
        else if (p.o === 3) { color = C.back; if (p.ans === null || t < p.ans) to = this.slot(L.cb, owed++); else if (t < p.ans + 9) { to = [L.people.x + 6, L.people.y + L.people.h / 2]; fade = (t - p.ans) / 9; } }
        else if (p.o === 2) { if (t < p.ans) to = this.slot(L.line, held++); else if (t < p.ans + 9) { to = [L.people.x + 6, L.people.y + L.people.h / 2]; fade = (t - p.ans) / 9; } }
        else if (p.o === 4) { if (t < p.ans) to = this.slot(L.line, held++); else if (t < p.ans + 16) { to = L.hung; color = C.hung; fade = (t - p.ans) / 16; } }
      }
      if (!to) { p.x = null; continue; }
      if (p.x === null) { if (ease === 1) { p.x = to[0]; p.y = to[1]; } else { p.x = L.inX; p.y = L.y; } }
      p.x += (to[0] - p.x) * ease; p.y += (to[1] - p.y) * ease; p.c = color; p.f = Math.max(0, 1 - Math.max(0, fade));
    }
  }
  path(points, color, width) {
    const g = this.g; g.strokeStyle = color; g.lineWidth = width; g.lineJoin = g.lineCap = 'round'; g.beginPath(); points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
  }
  station([x, y], color) { const g = this.g; g.fillStyle = C.panel; g.strokeStyle = color; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 8, 0, 7); g.fill(); g.stroke(); }
  text(s, x, y, { size = 14, weight = 400, color = C.soft, align = 'left', family = TEXT } = {}) { const g = this.g; g.font = `${weight} ${size}px ${family}`; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); }
  big(value, label, x, y, align = 'left', color = C.ink) { this.text(n0(value), x, y, { size: 23, weight: 700, color, align, family: HEAD }); this.text(label, x, y + 18, { align }); }
  draw() {
    const { g, L, d, w, h } = this; if (!d || !L) return; g.setTransform(this.k, 0, 0, this.k, 0, 0); g.clearRect(0, 0, w, h);
    const P = L.people, on = Math.max(d.on[Math.min(d.on.length - 1, Math.max(0, Math.floor((this.t - 480) / 15)))] || 0, this.at(d.talking)), talking = this.at(d.talking);
    const mid = P.y + P.h / 2, W = this.narrow ? 7 : 8;
    // tracks
    if (this.narrow) {
      const q = L.queue[0], o = W / 2 + .5;
      this.path([[q - o, L.y], [q - o, L.hung[1] - 24], [q - o - 24, L.hung[1]], L.hung], '#8A4058', W);
      this.path([[q + o, L.y], [q + o, L.cbIn[1] - 14], [q + o + 14, L.cbIn[1]], [L.cb.x, L.cbIn[1]]], '#2F56A6', W);
      this.path([[L.cb.x + L.cb.w * .3, L.cb.y + L.cb.h], [L.cb.x + L.cb.w * .3, P.y - 30], [L.cb.x + L.cb.w * .3 - 14, P.y - 16], [P.x + P.w * .5 + 14, P.y - 16], [P.x + P.w * .5, P.y - 2]], '#2F56A6', W);
      this.path([[w - 5, L.y + 30], [w - 5, P.y - 44], [w - 21, P.y - 28 + 0], [P.x + P.w * .3 + 26, P.y - 28], [P.x + P.w * .3, P.y - 2]], '#8A6E2A', W);
    } else {
      const q = L.queue[0], o = W / 2 + .5;
      this.path([[q - o, L.y], [q - o, L.hung[1] - 34], [q - o - 34, L.hung[1]], L.hung], '#8A4058', W);
      this.path([[q + o, L.y], [q + o, L.cbIn[1] - 18], [q + o + 18, L.cbIn[1]], [L.cb.x, L.cbIn[1]]], '#2F56A6', W);
      this.path([[L.cb.x + L.cb.w, L.cbIn[1]], [P.x - 66, L.cbIn[1]], [P.x - 26, L.cbIn[1] - 40], [P.x - 26, mid + 28], [P.x - 6, mid + 8]], '#2F56A6', W);
    }
    this.path([[L.menu[0], L.y], L.done], '#4A5796', W);
    this.path([[L.inX, L.y], [this.narrow ? L.queue[0] : P.x - 4, L.y]], '#8A6E2A', W);
    this.path([[P.x + P.w + 4, mid], L.out], '#1D6F69', W);
    // waiting areas
    g.fillStyle = C.well; for (const b of [L.line, L.cb]) { g.beginPath(); g.roundRect(b.x - 5, b.y - 5, b.w + 10, b.h + 10, 9); g.fill(); }
    // people
    const cap = Math.max(on, 1), sq = Math.max(5, Math.min(12, Math.floor(Math.sqrt((P.w * P.h) / (cap * 1.12))) - 3)), step = sq + 3, cols = Math.max(1, Math.floor(P.w / step)), rows = Math.ceil(on / cols), y0 = mid - (rows * step) / 2;
    g.fillStyle = C.panel; g.beginPath(); g.roundRect(P.x - 6, y0 - 6, P.w + 12, rows * step + 10, 9); g.fill();
    for (let i = 0; i < on; i++) { g.fillStyle = i < talking ? C.soon : C.free; g.beginPath(); g.roundRect(P.x + (i % cols) * step, y0 + Math.floor(i / cols) * step, sq, sq, 2.5); g.fill(); }
    // stations
    this.station(L.menu, C.ink); this.station(L.queue, C.ink); this.station(L.hung, C.hung); this.station(L.out, C.soon); this.station(L.done, C.menu);
    // calls
    const rad = this.narrow ? 3.1 : 3.5; for (const p of this.dots) { if (p.x === null || p.f <= 0) continue; g.globalAlpha = p.f; g.fillStyle = p.c; g.beginPath(); g.arc(p.x, p.y, rad, 0, 7); g.fill(); } g.globalAlpha = 1;
    // labels
    const hold = this.at(d.hold), owed = this.at(d.owed);
    if (this.narrow) {
      this.big(this.at(d.calls), 'calls so far', 0, 22); this.text('Menu', L.menu[0], L.y - 16, { align: 'center' });
      this.big(hold, 'on hold now', L.line.x - 5, 18); this.big(owed, 'owed a callback', L.cb.x - 5, 154);
      this.big(this.at(d.gone), 'hung up so far', L.hung[0], L.hung[1] + 34, 'center', '#FF9A90'); this.text(`${n0(this.at(d.menu))} done`, L.done[0] - 14, L.done[1] + 5, { align: 'right' });
      this.big(talking, `of ${n0(on)} people on calls`, P.x, y0 + rows * step + 26); this.big(this.at(d.helped), 'helped so far', w - 2, L.out[1] + 40, 'right', '#7FDCC4');
    } else {
      this.big(this.at(d.calls), 'calls so far', 0, 54); this.text('Phone menu', L.menu[0], L.y - 20, { align: 'center' });
      this.big(hold, 'on hold now', L.line.x - 5, 54); this.big(owed, 'owed a callback', L.cb.x - 5, 182);
      this.big(this.at(d.gone), 'hung up so far', L.hung[0] - 16, L.hung[1] - 4, 'right', '#FF9A90'); this.big(this.at(d.menu), 'done in menu', L.done[0] + 17, L.done[1] + 2);
      this.big(talking, `of ${n0(on)} people on calls`, P.x, Math.max(20, y0 - 34)); this.big(this.at(d.helped), 'helped so far', w, L.out[1] + 42, 'right', '#7FDCC4');
    }
    this.chart();
  }
  chart() {
    const { g, d } = this, c = this.L.chart, X = (t) => c.x + (c.w * (t - d.open)) / (d.end - d.open), Y = (v) => c.y + c.h - (c.h * v) / (this.top * 1.08), n = d.hold.length;
    const area = (lo, hi, color) => { g.fillStyle = color; g.beginPath(); for (let i = 0; i < n; i += 2) g.lineTo(X(d.open + i), Y(hi(i))); for (let i = n - 1; i >= 0; i -= 2) g.lineTo(X(d.open + i), Y(lo(i))); g.closePath(); g.fill(); };
    g.strokeStyle = '#2A3472'; g.lineWidth = 1; g.beginPath(); g.moveTo(c.x, c.y + c.h + .5); g.lineTo(c.x + c.w, c.y + c.h + .5); g.stroke();
    area(() => 0, (i) => d.owed[i], C.back); area((i) => d.owed[i], (i) => d.owed[i] + d.hold[i], C.gold);
    const every = this.narrow ? 120 : 60; for (let t = Math.ceil(d.open / 60) * 60; t <= d.end - 20; t += every) { const h = (t / 60) % 24; this.text(h === 12 ? 'noon' : `${h % 12 || 12}${t === d.open || h === 13 ? (h < 12 ? ' a.m.' : ' p.m.') : ''}`, X(t), c.y + c.h + 19, { size: 13, color: C.faint, align: t === d.open ? 'left' : 'center' }); }
    if (d.close < d.end) { g.strokeStyle = C.faint; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(X(d.close), c.y); g.lineTo(X(d.close), c.y + c.h); g.stroke(); g.setLineDash([]); if (Math.abs(X(d.close) - X(this.t)) > 96 || this.t > d.close + 30) this.text('lines close', X(d.close) - 6, c.y + 8, { size: 13, color: C.faint, align: 'right' }); }
    this.text(`Callers waiting through the day (most: ${n0(this.top)})`, c.x, c.y - 8, { size: 14, color: C.soft });
    const x = X(this.t); g.strokeStyle = C.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(x, c.y + 2); g.lineTo(x, c.y + c.h); g.stroke(); g.fillStyle = C.ink; g.beginPath(); g.arc(x, c.y + 4, 6, 0, 7); g.fill();
    const s = clockText(this.t); g.font = `700 14px ${TEXT}`; const tw = g.measureText(s).width + 16, tx = Math.min(c.x + c.w - tw, Math.max(c.x + (this.narrow ? 0 : 0), x - tw / 2)); g.fillStyle = C.ink; g.beginPath(); g.roundRect(tx, c.y + c.h - 24, tw, 22, 6); g.fill(); g.fillStyle = '#14213D'; g.textAlign = 'left'; g.fillText(s, tx + 8, c.y + c.h - 8);
  }
}
