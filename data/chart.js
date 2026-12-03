// Fraunhofer: spectrum chart on a plain <canvas>. Pan by dragging, zoom with the wheel, a pinch or the
// buttons; a tap reads the value under the finger and is reported to onpick(x).
(function (global) {
  'use strict';

  function niceStep(span, target) {
    const raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
  }
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  class Chart {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.series = [];      // [{x, y, color, width, fill (bool: spectral colour fill), label}]
      this.markers = [];     // [{x, label, color, dash}]
      this.cursor = null;    // x in data units
      this.view = null;      // {x0, x1} when zoomed, null = full range
      this.log = false;
      this.xLabel = 'pixel';
      this.yLabel = 'intensity';
      this.yRange = null;    // fixed [min, max] or null = auto
      this.colorOf = null;   // x -> [r,g,b] for the spectral fill, null = no fill
      this.onpick = null;
      this._pointers = new Map();
      this._bind();
      new ResizeObserver(() => this.draw()).observe(canvas);
    }

    setData(series, markers) { this.series = series; this.markers = markers || []; this.draw(); }

    fullRange() {
      let a = Infinity, b = -Infinity;
      for (const s of this.series) for (const v of s.x) { if (v < a) a = v; if (v > b) b = v; }
      return isFinite(a) ? [a, b] : [0, 1];
    }
    xRange() { return this.view ? [this.view.x0, this.view.x1] : this.fullRange(); }

    zoom(f, about) {
      const [a, b] = this.xRange(), [fa, fb] = this.fullRange(), c = about != null ? about : (a + b) / 2;
      let x0 = c - (c - a) * f, x1 = c + (b - c) * f;
      if (x1 - x0 >= fb - fa) { this.view = null; } else {
        if (x0 < fa) { x1 += fa - x0; x0 = fa; }
        if (x1 > fb) { x0 -= x1 - fb; x1 = fb; }
        this.view = { x0, x1 };
      }
      this.draw();
    }
    reset() { this.view = null; this.draw(); }

    _plotBox() {
      const r = this.cv.getBoundingClientRect();
      return { w: r.width, h: r.height, l: 52, r: 10, t: 10, b: 34 };
    }
    _xToPx(x, box, xr) { return box.l + (x - xr[0]) / (xr[1] - xr[0]) * (box.w - box.l - box.r); }
    _pxToX(px, box, xr) { return xr[0] + (px - box.l) / (box.w - box.l - box.r) * (xr[1] - xr[0]); }

    draw() {
      const cv = this.cv, dpr = window.devicePixelRatio || 1, box = this._plotBox();
      if (!box.w || !box.h) return;
      if (cv.width !== Math.round(box.w * dpr) || cv.height !== Math.round(box.h * dpr)) {
        cv.width = Math.round(box.w * dpr); cv.height = Math.round(box.h * dpr);
      }
      const ctx = this.ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, box.w, box.h);
      const xr = this.xRange(), fg = css('--fg'), muted = css('--muted'), grid = css('--grid');
      const pw = box.w - box.l - box.r, ph = box.h - box.t - box.b;

      // y range from the visible part of every series
      let y0 = Infinity, y1 = -Infinity;
      const tf = v => (this.log ? (v > 0 ? Math.log10(v) : NaN) : v);
      for (const s of this.series) for (let i = 0; i < s.x.length; i++) {
        if (s.x[i] < xr[0] || s.x[i] > xr[1]) continue;
        const v = tf(s.y[i]); if (!isFinite(v)) continue;
        if (v < y0) y0 = v; if (v > y1) y1 = v;
      }
      if (this.yRange) [y0, y1] = this.log ? this.yRange.map(v => Math.log10(Math.max(v, 1e-6))) : this.yRange;
      if (!isFinite(y0)) { y0 = 0; y1 = 1; }
      if (!this.log && !this.yRange) y0 = Math.min(0, y0);
      const pad = (y1 - y0) * 0.06 || 0.5; y1 += pad; if (this.log) y0 -= pad;
      const yToPx = v => box.t + ph - (tf(v) - y0) / (y1 - y0) * ph;
      this._last = { box, xr };

      // grid and ticks
      ctx.font = '11px system-ui, sans-serif'; ctx.lineWidth = 1;
      ctx.strokeStyle = grid; ctx.fillStyle = muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const xs = niceStep(xr[1] - xr[0], Math.max(3, pw / 80));
      for (let x = Math.ceil(xr[0] / xs) * xs; x <= xr[1]; x += xs) {
        const px = this._xToPx(x, box, xr);
        ctx.beginPath(); ctx.moveTo(px, box.t); ctx.lineTo(px, box.t + ph); ctx.stroke();
        ctx.fillText(+x.toFixed(6) + '', px, box.t + ph + 4);
      }
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const ys = niceStep(y1 - y0, Math.max(2, ph / 50));
      for (let y = Math.ceil(y0 / ys) * ys; y <= y1; y += ys) {
        const py = box.t + ph - (y - y0) / (y1 - y0) * ph;
        ctx.beginPath(); ctx.moveTo(box.l, py); ctx.lineTo(box.l + pw, py); ctx.stroke();
        const lab = this.log ? '1e' + (+y.toFixed(2)) : +y.toPrecision(3) + '';
        ctx.fillText(lab, box.l - 4, py);
      }
      ctx.fillStyle = muted; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(this.xLabel, box.l + pw / 2, box.h);

      ctx.save();
      ctx.beginPath(); ctx.rect(box.l, box.t, pw, ph); ctx.clip();

      // spectral colour fill under the first series
      const s0 = this.series[0];
      if (s0 && this.colorOf) {
        const base = box.t + ph;
        for (let i = 0; i < s0.x.length - 1; i++) {
          if (s0.x[i + 1] < xr[0] || s0.x[i] > xr[1]) continue;
          const v = s0.y[i]; if (!isFinite(tf(v))) continue;
          const x0 = this._xToPx(s0.x[i], box, xr), x1 = this._xToPx(s0.x[i + 1], box, xr), py = yToPx(v);
          const [r, g, b] = this.colorOf(s0.x[i]);
          ctx.fillStyle = `rgba(${r},${g},${b},0.55)`;
          ctx.fillRect(x0, Math.min(py, base), Math.max(1, x1 - x0 + 0.5), Math.abs(base - py));
        }
      }

      // markers (lines from the library, peaks, calibration points)
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      for (const m of this.markers) {
        if (m.x < xr[0] || m.x > xr[1]) continue;
        const px = this._xToPx(m.x, box, xr);
        ctx.strokeStyle = m.color || muted; ctx.setLineDash(m.dash || []);
        ctx.beginPath(); ctx.moveTo(px, box.t); ctx.lineTo(px, box.t + ph); ctx.stroke();
        ctx.setLineDash([]);
        if (m.label) { ctx.fillStyle = m.color || fg; ctx.fillText(m.label, px + 2, box.t + 2 + (m.row || 0) * 12); }
      }

      // series
      for (const s of this.series) {
        ctx.strokeStyle = s.color || fg; ctx.lineWidth = s.width || 1.5; ctx.beginPath();
        let pen = false;
        for (let i = 0; i < s.x.length; i++) {
          const v = s.y[i];
          if (!isFinite(tf(v))) { pen = false; continue; }
          const px = this._xToPx(s.x[i], box, xr), py = yToPx(v);
          if (pen) ctx.lineTo(px, py); else { ctx.moveTo(px, py); pen = true; }
        }
        ctx.stroke();
      }

      // cursor and its readout
      if (this.cursor != null && s0) {
        const px = this._xToPx(this.cursor, box, xr);
        let k = 0, best = Infinity;
        for (let i = 0; i < s0.x.length; i++) { const d = Math.abs(s0.x[i] - this.cursor); if (d < best) { best = d; k = i; } }
        ctx.strokeStyle = fg; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(px, box.t); ctx.lineTo(px, box.t + ph); ctx.stroke(); ctx.setLineDash([]);
        const txt = `${s0.x[k].toFixed(this.xLabel === 'pixel' ? 0 : 1)} ${this.xLabel === 'pixel' ? 'px' : 'nm'}  ·  ${(+s0.y[k]).toPrecision(4)}`;
        ctx.font = '12px system-ui, sans-serif';
        const tw = ctx.measureText(txt).width + 10, tx = Math.min(Math.max(px - tw / 2, box.l), box.l + pw - tw);
        ctx.fillStyle = css('--panel'); ctx.fillRect(tx, box.t + ph - 22, tw, 20);
        ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(txt, tx + 5, box.t + ph - 12);
      }
      ctx.restore();
    }

    _bind() {
      const cv = this.cv;
      cv.style.touchAction = 'none';
      cv.addEventListener('pointerdown', e => {
        cv.setPointerCapture(e.pointerId);
        this._pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, x0: e.offsetX, t: Date.now() });
        this._pinch = null;
      });
      cv.addEventListener('pointermove', e => {
        const p = this._pointers.get(e.pointerId); if (!p || !this._last) return;
        const { box, xr } = this._last;
        if (this._pointers.size === 2) {
          const [a, b] = [...this._pointers.values()];
          p.x = e.offsetX;
          const d = Math.abs(a.x - b.x) || 1, mid = this._pxToX((a.x + b.x) / 2, box, xr);
          if (this._pinch) this.zoom(this._pinch / d, mid);
          this._pinch = d;
          return;
        }
        const dx = e.offsetX - p.x; p.x = e.offsetX;
        if (this.view && Math.abs(e.offsetX - p.x0) > 6) {
          const shift = -dx / (box.w - box.l - box.r) * (xr[1] - xr[0]), [fa, fb] = this.fullRange();
          let x0 = this.view.x0 + shift, x1 = this.view.x1 + shift;
          if (x0 < fa) { x1 += fa - x0; x0 = fa; } if (x1 > fb) { x0 -= x1 - fb; x1 = fb; }
          this.view = { x0, x1 }; this.draw();
        }
      });
      const up = e => {
        const p = this._pointers.get(e.pointerId); this._pointers.delete(e.pointerId);
        if (!p || !this._last || this._pinch) { if (!this._pointers.size) this._pinch = null; return; }
        if (Math.abs(e.offsetX - p.x0) < 6 && Date.now() - p.t < 500) {
          this.cursor = this._pxToX(e.offsetX, this._last.box, this._last.xr);
          this.draw();
          if (this.onpick) this.onpick(this.cursor);
        }
      };
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointercancel', up);
      cv.addEventListener('wheel', e => {
        e.preventDefault(); if (!this._last) return;
        this.zoom(e.deltaY > 0 ? 1.25 : 0.8, this._pxToX(e.offsetX, this._last.box, this._last.xr));
      }, { passive: false });
      cv.addEventListener('dblclick', () => this.reset());
    }
  }

  global.Chart = Chart;
})(window);
