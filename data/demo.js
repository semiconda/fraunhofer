// Fraunhofer: demo source. Simulates the camera looking at a slit through a grating, so the whole app runs
// without the board (and in a desktop browser from disk). Same interface as the board source in app.js:
//   onframe(frame), send(cmd, args) -> Promise, snapshot() -> Promise<canvas>, settings.
(function (global) {
  'use strict';

  const RES = { VGA: [640, 480], SVGA: [800, 600], XGA: [1024, 768], HD: [1280, 720], UXGA: [1600, 1200], QXGA: [2048, 1536] };

  // ---- Light sources: relative spectral radiance at wavelength l (nm) ----
  const g = (l, c, s) => Math.exp(-0.5 * ((l - c) / s) ** 2);
  const SOURCES = {
    cfl: { name: 'Fluorescent lamp', f: (l, w) =>
      0.9 * g(l, 404.66, w) + 1.6 * g(l, 435.83, w) + 0.8 * g(l, 487.7, w) + 1.0 * g(l, 542.4, w) +
      2.4 * g(l, 546.07, w) + 0.6 * g(l, 576.96, w) + 0.6 * g(l, 579.07, w) + 2.0 * g(l, 611.6, w) +
      0.12 * g(l, 590, 25) + 0.08 * g(l, 490, 15) + 0.04 },
    laser: { name: 'Red laser pointer 650 nm', f: (l, w) => 3 * g(l, 650, Math.max(0.4, w * 0.6)) },
    led: { name: 'White LED', f: l => 1.0 * g(l, 450, 10) + 0.55 * g(l, 565, 55) },
    bulb: { name: 'Incandescent bulb 2800 K', f: l => DSP.planck(l, 2800) / DSP.planck(700, 2800) * 0.9 },
    sun: { name: 'Sunlight', f: (l, w) => {
      let s = DSP.planck(l, 5778) / DSP.planck(500, 5778);
      const dips = [[393.37, 0.8], [396.85, 0.8], [430.79, 0.5], [486.13, 0.5], [517.27, 0.35], [518.36, 0.35],
        [527.04, 0.3], [589.0, 0.6], [589.59, 0.6], [656.28, 0.6], [686.72, 0.5], [759.37, 0.7]];
      for (const [c, d] of dips) s *= 1 - d * g(l, c, Math.max(0.4, w));
      return s;
    } },
  };

  // Camera channel sensitivities (shape typical of a CMOS sensor with an IR-cut filter).
  function response(l) {
    const ir = 1 / (1 + Math.exp((l - 660) / 12));
    return {
      r: (0.95 * g(l, 600, 32) + 0.1 * g(l, 520, 40)) * ir,
      g: 1.0 * g(l, 535, 40) * ir,
      b: 0.85 * g(l, 460, 32) * ir,
    };
  }

  // A sample for the absorbance demo: a dye absorbing around 520 nm (peak absorbance 0.8).
  const sampleT = l => Math.pow(10, -0.8 * g(l, 520, 28));

  function gaussRandom() { let u = 0, v = 0; while (!u) u = Math.random(); v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  class DemoSource {
    constructor() {
      this.kind = 'demo';
      this.settings = {
        source: 'cfl', sample: false, blocked: false, noise: 1, slitNm: 0.9, tilt: 0,
        gratingLpmm: 1351, cameraAngle: 50, hfov: 57,
        res: 'XGA', exposure: 20, gain: 1, avg: 1,
        roi: { top: 0, bottom: 0, left: 0, right: 0 }, // 0,0 = whole frame until set
      };
      this.onframe = null;
      this.rate = 5;
      this._timer = null;
      this._setRes(this.settings.res);
      this.settings.roi = { top: Math.round(this.H * 0.44), bottom: Math.round(this.H * 0.56), left: 0, right: this.W - 1 };
    }

    _setRes(name) {
      const [W, H] = RES[name] || RES.XGA;
      this.W = W; this.H = H; this.settings.res = name;
      this._lambda = null;
    }

    // Wavelength seen by each column: pinhole camera at cameraAngle behind a grating, first order.
    lambdaOfColumn() {
      if (this._lambda && this._lambdaKey === this._key()) return this._lambda;
      const s = this.settings, W = this.W, half = Math.tan(s.hfov / 2 * Math.PI / 180), d = 1e6 / s.gratingLpmm;
      const out = new Float64Array(W);
      for (let c = 0; c < W; c++) {
        const x = (2 * (c + 0.5) / W - 1) * half;
        const th = s.cameraAngle * Math.PI / 180 + Math.atan(x);
        out[c] = d * Math.sin(th);
      }
      this._lambda = out; this._lambdaKey = this._key();
      return out;
    }
    _key() { const s = this.settings; return [this.W, s.gratingLpmm, s.cameraAngle, s.hfov].join(); }

    // Column signals (fraction of full scale at the band centre), per channel, before noise and clipping.
    _columns() {
      const s = this.settings, lam = this.lambdaOfColumn(), src = SOURCES[s.source] || SOURCES.cfl;
      const k = s.blocked ? 0 : 0.03 * s.exposure * s.gain;
      const R = new Float64Array(this.W), G = new Float64Array(this.W), B = new Float64Array(this.W);
      for (let c = 0; c < this.W; c++) {
        const l = lam[c];
        if (!(l > 330 && l < 800)) continue;
        const e = src.f(l, s.slitNm) * (s.sample ? sampleT(l) : 1) * k, r = response(l);
        R[c] = e * r.r; G[c] = e * r.g; B[c] = e * r.b;
      }
      return { R, G, B };
    }

    // Vertical profile of the slit image: band centred at 50 % height, about 4 % of the height wide.
    _rowWeight(row, col) {
      const s = this.settings, centre = this.H * 0.5 + s.tilt * (col - this.W / 2), sig = this.H * 0.035;
      return Math.exp(-0.5 * ((row - centre) / sig) ** 2);
    }

    // One frame: mean over the ROI rows per column, with clipping per pixel, dark offset and noise.
    _frame() {
      const s = this.settings, roi = s.roi, { R, G, B } = this._columns();
      const left = Math.max(0, roi.left), right = Math.min(this.W - 1, roi.right || this.W - 1);
      const top = Math.max(0, roi.top), bottom = Math.min(this.H - 1, roi.bottom || this.H - 1);
      const n = right - left + 1, rows = bottom - top + 1, avg = Math.max(1, s.avg | 0);
      const out = { r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), i: new Float32Array(n) };
      let sat = 0, peak = 0;
      const dark = 0.015 * s.gain, noiseK = 0.004 * s.noise * Math.sqrt(s.gain) / Math.sqrt(rows * avg);
      for (let c = left; c <= right; c++) {
        let sr = 0, sg = 0, sb = 0;
        for (let row = top; row <= bottom; row++) {
          const w = this._rowWeight(row, c);
          const pr = R[c] * w + dark, pg = G[c] * w + dark, pb = B[c] * w + dark;
          if (pr >= 1 || pg >= 1 || pb >= 1) sat++;
          peak = Math.max(peak, pr, pg, pb);
          sr += Math.min(1, pr); sg += Math.min(1, pg); sb += Math.min(1, pb);
        }
        const k = c - left, fp = 0.002 * Math.sin(c * 12.9898);  // fixed-pattern offset, removed by a dark frame
        out.r[k] = sr / rows + fp + noiseK * gaussRandom();
        out.g[k] = sg / rows + fp + noiseK * gaussRandom();
        out.b[k] = sb / rows + fp + noiseK * gaussRandom();
        out.i[k] = (out.r[k] + out.g[k] + out.b[k]) / 3;
      }
      return Object.assign(out, { n, x0: left, width: this.W, height: this.H, rows, sat: sat / avg > 0 ? sat : 0,
        peak: Math.min(peak, 1), exposure: s.exposure, gain: s.gain, avg, t: Date.now() });
    }

    start() {
      this.stop();
      this._timer = setInterval(() => { if (this.onframe) this.onframe(this._frame()); }, 1000 / this.rate);
      if (this.onstatus) this.onstatus({ connected: true });
    }
    stop() { if (this._timer) clearInterval(this._timer); this._timer = null; }

    // Commands shared with the board (see docs/PROTOCOL.md).
    async send(cmd, args) {
      const s = this.settings;
      args = args || {};
      switch (cmd) {
        case 'set':
          if (args.res && args.res !== s.res) {
            const fx = RES[args.res][0] / this.W, fy = RES[args.res][1] / this.H;
            this._setRes(args.res);
            s.roi = { top: Math.round(s.roi.top * fy), bottom: Math.round(s.roi.bottom * fy),
              left: Math.round(s.roi.left * fx), right: Math.min(this.W - 1, Math.round(s.roi.right * fx)) };
          }
          for (const k of ['exposure', 'gain', 'avg']) if (args[k] != null) s[k] = +args[k];
          if (args.roi) Object.assign(s.roi, args.roi);
          return { ok: true, settings: this.publicSettings() };
        case 'auto_roi': return this._autoRoi();
        case 'auto_exposure': return this._autoExposure();
        case 'demo': Object.assign(s, args); this._lambda = null; return { ok: true };
        default: return { ok: false, error: 'unknown command ' + cmd };
      }
    }

    publicSettings() {
      const s = this.settings;
      return { res: s.res, width: this.W, height: this.H, exposure: s.exposure, gain: s.gain, avg: s.avg, roi: { ...s.roi } };
    }

    _autoRoi() {
      const { R, G, B } = this._columns();
      const rows = new Float64Array(this.H), cols = new Float64Array(this.W);
      for (let row = 0; row < this.H; row++) for (let c = 0; c < this.W; c += 4) {
        const v = (R[c] + G[c] + B[c]) * this._rowWeight(row, c); rows[row] += v; cols[c] += v;
      }
      if (Math.max(...rows) <= 0) return { ok: false, error: 'no light: nothing to find' };
      const band = DSP.detectBand(rows, 0.3);
      let cmax = 0; for (const v of cols) cmax = Math.max(cmax, v);
      let left = 0, right = this.W - 1;
      while (left < this.W - 1 && cols[left] < 0.02 * cmax) left++;
      while (right > 0 && cols[right] < 0.02 * cmax) right--;
      const m = Math.round(this.W * 0.02);
      this.settings.roi = { top: band.start, bottom: band.end, left: Math.max(0, left - m - 4), right: Math.min(this.W - 1, right + m + 4) };
      return { ok: true, roi: { ...this.settings.roi } };
    }

    // Exposure first (1..1000 ms), then gain (1..16), until the highest pixel sits near 85 % of full scale.
    _autoExposure() {
      const s = this.settings;
      for (let it = 0; it < 8; it++) {
        const f = this._frame(), peak = f.sat ? 1.5 : f.peak;
        if (peak <= 0.02) { s.exposure = 1000; s.gain = Math.min(16, s.gain * 4); continue; }
        if (!f.sat && peak > 0.8 && peak < 0.9) break;
        let want = s.exposure * s.gain * 0.85 / peak;
        s.gain = 1; s.exposure = Math.min(1000, Math.max(1, want));
        if (want > 1000) s.gain = Math.min(16, want / 1000);
      }
      s.exposure = Math.round(s.exposure * 10) / 10; s.gain = Math.round(s.gain * 100) / 100;
      return { ok: true, exposure: s.exposure, gain: s.gain };
    }

    // Raw camera image for the ROI view: the band in its colours, at most 800 px wide.
    async snapshot() {
      const { R, G, B } = this._columns(), scale = Math.max(1, Math.ceil(this.W / 800));
      const w = Math.floor(this.W / scale), h = Math.floor(this.H / scale);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d'), img = ctx.createImageData(w, h), dark = 0.015 * this.settings.gain;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const c = x * scale, wgt = this._rowWeight(y * scale, c), o = 4 * (y * w + x);
        const n = this.settings.noise * 0.01 * Math.random();
        img.data[o] = 255 * Math.min(1, R[c] * wgt + dark + n);
        img.data[o + 1] = 255 * Math.min(1, G[c] * wgt + dark + n);
        img.data[o + 2] = 255 * Math.min(1, B[c] * wgt + dark + n);
        img.data[o + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return { canvas: cv, scale };
    }
  }

  DemoSource.SOURCES = SOURCES;
  DemoSource.RES = RES;
  global.DemoSource = DemoSource;
})(window);
