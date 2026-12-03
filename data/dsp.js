// Fraunhofer: 1D spectrum analysis in the browser. Pure functions on arrays, no DOM, so they can be tested.
// Classic script (not a module) so that data/index.html also works when opened from disk.
(function (global) {
  'use strict';

  // ---- Smoothing -------------------------------------------------------------------------------------------

  function movingAverage(y, w) {
    const n = y.length, h = Math.floor(w / 2), out = new Float64Array(n);
    if (w <= 1) return Float64Array.from(y);
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - h); k <= Math.min(n - 1, i + h); k++) { s += y[k]; c++; }
      out[i] = s / c;
    }
    return out;
  }

  // Savitzky-Golay, quadratic, odd window w. Edges fall back to the moving average.
  function savitzkyGolay(y, w) {
    if (w < 5) return movingAverage(y, w);
    if (w % 2 === 0) w++;
    const h = (w - 1) / 2, n = y.length, out = new Float64Array(n);
    // Closed-form quadratic SG coefficients for the centre point.
    const norm = (4 * h * h - 1) * (2 * h + 3) / 3;
    const coef = [];
    for (let k = -h; k <= h; k++) coef.push((3 * h * (h + 1) - 1 - 5 * k * k) / norm);
    const ma = movingAverage(y, w);
    for (let i = 0; i < n; i++) {
      if (i < h || i >= n - h) { out[i] = ma[i]; continue; }
      let s = 0;
      for (let k = -h; k <= h; k++) s += coef[k + h] * y[i + k];
      out[i] = s;
    }
    return out;
  }

  // ---- Peaks ------------------------------------------------------------------------------------------------

  // Local maxima with a prominence of at least minProm (fraction of the data range) and at least minDist
  // samples apart; strongest first. Positions are refined to sub-sample precision with a parabola.
  function findPeaks(y, opts) {
    opts = opts || {};
    const n = y.length;
    let lo = Infinity, hi = -Infinity;
    for (const v of y) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const range = hi - lo || 1;
    const minProm = (opts.minProm != null ? opts.minProm : 0.05) * range;
    const minDist = opts.minDist != null ? opts.minDist : 3;
    const cands = [];
    for (let i = 1; i < n - 1; i++) {
      if (!(y[i] > y[i - 1] && y[i] >= y[i + 1])) continue;
      // Prominence: height above the higher of the two minima reached before a higher point on each side.
      let l = y[i], r = y[i];
      for (let k = i - 1; k >= 0 && y[k] <= y[i]; k--) if (y[k] < l) l = y[k];
      for (let k = i + 1; k < n && y[k] <= y[i]; k++) if (y[k] < r) r = y[k];
      const prom = y[i] - Math.max(l, r);
      if (prom < minProm) continue;
      const a = y[i - 1], b = y[i], c = y[i + 1], d = a - 2 * b + c;
      const pos = d !== 0 ? i + 0.5 * (a - c) / d : i;
      cands.push({ index: i, pos, height: y[i], prominence: prom });
    }
    cands.sort((p, q) => q.prominence - p.prominence);
    const kept = [];
    for (const p of cands) if (kept.every(k => Math.abs(k.index - p.index) >= minDist)) kept.push(p);
    return opts.max ? kept.slice(0, opts.max) : kept;
  }

  // Full width at half maximum of the peak at index i, above the local baseline (lowest point within the
  // search window). Returns positions in samples, interpolated linearly, or null if a side never drops.
  function fwhm(y, i, window) {
    const n = y.length, wnd = window || 50;
    let base = y[i];
    for (let k = Math.max(0, i - wnd); k <= Math.min(n - 1, i + wnd); k++) if (y[k] < base) base = y[k];
    const half = base + (y[i] - base) / 2;
    let l = i, r = i;
    while (l > 0 && y[l] > half) l--;
    while (r < n - 1 && y[r] > half) r++;
    if (y[l] > half || y[r] > half) return null;
    const left = l + (half - y[l]) / (y[l + 1] - y[l]);
    const right = r - (half - y[r]) / (y[r - 1] - y[r]);
    return { left, right, width: right - left, half };
  }

  // ---- Polynomial calibration -------------------------------------------------------------------------------

  // Least-squares polynomial of degree deg; coefficients lowest order first. x is centred and scaled
  // internally to keep the normal equations well conditioned.
  function polyfit(x, y, deg) {
    const n = x.length;
    if (n < deg + 1) return null;
    let mx = 0; for (const v of x) mx += v; mx /= n;
    let sx = 0; for (const v of x) sx = Math.max(sx, Math.abs(v - mx)); sx = sx || 1;
    const m = deg + 1, A = [], b = new Array(m).fill(0);
    for (let r = 0; r < m; r++) A.push(new Array(m).fill(0));
    for (let i = 0; i < n; i++) {
      const t = (x[i] - mx) / sx, pw = [1];
      for (let k = 1; k < 2 * m; k++) pw.push(pw[k - 1] * t);
      for (let r = 0; r < m; r++) {
        b[r] += pw[r] * y[i];
        for (let c = 0; c < m; c++) A[r][c] += pw[r + c];
      }
    }
    const u = solve(A, b);
    if (!u) return null;
    // Expand sum u_k ((x - mx)/sx)^k into plain coefficients of x.
    const out = new Array(m).fill(0);
    for (let k = 0; k < m; k++) {
      for (let j = 0; j <= k; j++) {
        out[j] += u[k] * binom(k, j) * Math.pow(-mx, k - j) / Math.pow(sx, k);
      }
    }
    return out;
  }

  function binom(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; }

  function solve(A, b) {
    const n = b.length, M = A.map((row, i) => row.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-14) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((row, i) => row[n] / row[i]);
  }

  function polyval(c, x) { let s = 0; for (let k = c.length - 1; k >= 0; k--) s = s * x + c[k]; return s; }

  // Fit pixel -> nm from points [{px, nm}]. Degree 1 with 2 points, 2 with 3, up to maxDeg with more.
  function fitCalibration(points, maxDeg) {
    const n = points.length;
    if (n < 2) return null;
    const deg = Math.min(maxDeg || 2, n - 1, 3);
    const coeffs = polyfit(points.map(p => p.px), points.map(p => p.nm), deg);
    if (!coeffs) return null;
    const residuals = points.map(p => polyval(coeffs, p.px) - p.nm);
    return { coeffs, deg, residuals, ...errorStats(residuals) };
  }

  function errorStats(res) {
    if (!res.length) return { rms: NaN, maxAbs: NaN, meanAbs: NaN };
    let s2 = 0, sa = 0, mx = 0;
    for (const r of res) { s2 += r * r; sa += Math.abs(r); mx = Math.max(mx, Math.abs(r)); }
    return { rms: Math.sqrt(s2 / res.length), maxAbs: mx, meanAbs: sa / res.length };
  }

  // Automatic calibration: match detected peaks to reference lines. Every pair of strong peaks is tried
  // against every pair of reference lines (in the same order); the linear map that explains the most other
  // peaks wins, then the matches are refitted with a polynomial and re-matched once. Works without any prior
  // mapping; a prior (approx px->nm) only narrows the search.
  function autoCalibrate(peaks, lines, opts) {
    opts = opts || {};
    const tol = opts.tolNm || 4, maxDeg = opts.maxDeg || 2;
    const P = peaks.slice(0, opts.maxPeaks || 12).map(p => p.pos).sort((a, b) => a - b);
    const L = lines.slice().sort((a, b) => a - b);
    if (P.length < 2 || L.length < 2) return null;
    let best = null;
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) {
        const slope = (L[b] - L[a]) / (P[j] - P[i]);
        if (opts.slopeRange && (slope < opts.slopeRange[0] || slope > opts.slopeRange[1])) continue;
        if (slope <= 0) continue;
        const c = [L[a] - slope * P[i], slope];
        const m = matchLines(P, L, c, tol * 3);
        if (!best || m.length > best.length || (m.length === best.length && m.err < best.err)) best = m;
      }
    }
    if (!best || best.length < 2) return null;
    // Keep at least two spare lines beyond the polynomial's coefficients, so the residuals measure a real
    // error instead of an exact fit through every point.
    // While searching for matches any degree up to n - 1 helps follow the curve; the final fit keeps spares.
    const degFor = n => Math.max(1, Math.min(maxDeg, n - 3));
    let cal = fitCalibration(best, Math.min(maxDeg, best.length - 1)), m = best;
    for (let pass = 0; pass < 3 && cal; pass++) {
      const next = matchLines(P, L, cal.coeffs, tol);
      if (next.length < 2) break;
      m = next;
      cal = fitCalibration(m, Math.min(maxDeg, m.length - 1));
    }
    if (cal) { cal = fitCalibration(m, degFor(m.length)); cal.points = m; }
    if (cal && !cal.points) cal.points = best;
    // Drop outliers: a half-resolved doublet (Hg 577/579, Na D) gives one blended peak matched to one line.
    while (cal && cal.points.length > cal.deg + 3) {
      const abs = cal.residuals.map(Math.abs), sorted = abs.slice().sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)], worst = abs.indexOf(sorted[sorted.length - 1]);
      if (!(abs[worst] > 3 * med && abs[worst] > 0.15)) break;
      const pts = cal.points.filter((_, k) => k !== worst);
      const refit = fitCalibration(pts, cal.deg);
      if (!refit) break;
      cal = Object.assign(refit, { points: pts });
    }
    return cal;
  }

  // Each peak to its nearest reference line within tol, one peak per line.
  function matchLines(P, L, coeffs, tol) {
    const used = new Map();
    for (const px of P) {
      const nm = polyval(coeffs, px);
      let bestL = null, bestD = tol;
      for (const l of L) { const d = Math.abs(l - nm); if (d < bestD) { bestD = d; bestL = l; } }
      if (bestL != null && (!used.has(bestL) || used.get(bestL).d > bestD)) used.set(bestL, { px, nm: bestL, d: bestD });
    }
    const m = [...used.values()].sort((a, b) => a.px - b.px);
    m.err = m.reduce((s, p) => s + p.d, 0);
    return m;
  }

  // ---- Region of interest (rows of the image) ---------------------------------------------------------------

  // Brightest contiguous band in a profile of row sums: the run around the maximum that stays above
  // frac of (max - min) over the minimum. Returns {start, end} inclusive.
  function detectBand(sums, frac) {
    frac = frac || 0.5;
    let lo = Infinity, hi = -Infinity, im = 0;
    for (let i = 0; i < sums.length; i++) {
      if (sums[i] < lo) lo = sums[i];
      if (sums[i] > hi) { hi = sums[i]; im = i; }
    }
    const thr = lo + frac * (hi - lo);
    let s = im, e = im;
    while (s > 0 && sums[s - 1] >= thr) s--;
    while (e < sums.length - 1 && sums[e + 1] >= thr) e++;
    return { start: s, end: e };
  }

  // ---- Physics helpers --------------------------------------------------------------------------------------

  function transmission(I, I0, dark) {
    return Array.from(I, (v, k) => {
      const d = dark ? dark[k] : 0, den = I0[k] - d;
      return den > 1e-9 ? (v - d) / den : NaN;
    });
  }
  function absorbance(T) { return Array.from(T, t => (t > 0 ? -Math.log10(t) : NaN)); }

  // Planck spectral radiance (arbitrary units), lambda in nm.
  function planck(nm, T) {
    const l = nm * 1e-9, h = 6.62607015e-34, c = 2.99792458e8, k = 1.380649e-23;
    return 1 / (Math.pow(l, 5) * (Math.exp(h * c / (l * k * T)) - 1));
  }

  // Temperature whose Planck curve best fits y(nm) up to a scale factor (golden-section search on the
  // residual after the optimal scale).
  function fitBlackbody(nm, y, Tmin, Tmax) {
    const cost = T => {
      let sxy = 0, sxx = 0;
      const b = nm.map(l => planck(l, T));
      for (let i = 0; i < y.length; i++) { sxy += b[i] * y[i]; sxx += b[i] * b[i]; }
      const a = sxy / sxx;
      let r = 0; for (let i = 0; i < y.length; i++) r += (y[i] - a * b[i]) ** 2;
      return { r, a };
    };
    let lo = Tmin || 1000, hi = Tmax || 10000;
    const g = (Math.sqrt(5) - 1) / 2;
    for (let it = 0; it < 80; it++) {
      const t1 = hi - g * (hi - lo), t2 = lo + g * (hi - lo);
      if (cost(t1).r < cost(t2).r) hi = t2; else lo = t1;
    }
    const T = (lo + hi) / 2;
    return { T, scale: cost(T).a };
  }

  // Approximate visible colour of a wavelength (after Dan Bruton), as [r, g, b] 0..255.
  function wavelengthToRGB(nm) {
    let r = 0, g = 0, b = 0;
    if (nm >= 380 && nm < 440) { r = (440 - nm) / 60; b = 1; }
    else if (nm < 490) { g = (nm - 440) / 50; b = 1; }
    else if (nm < 510) { g = 1; b = (510 - nm) / 20; }
    else if (nm < 580) { r = (nm - 510) / 70; g = 1; }
    else if (nm < 645) { r = 1; g = (645 - nm) / 65; }
    else if (nm <= 780) { r = 1; }
    let f = 0;
    if (nm >= 380 && nm < 420) f = 0.3 + 0.7 * (nm - 380) / 40;
    else if (nm >= 420 && nm <= 700) f = 1;
    else if (nm > 700 && nm <= 780) f = 0.3 + 0.7 * (780 - nm) / 80;
    const gam = v => Math.round(255 * Math.pow(v * f, 0.8));
    return [gam(r), gam(g), gam(b)];
  }

  // Grating equation, first order: angle (degrees) at which wavelength nm leaves a grating of linesPerMm.
  function diffractionAngle(nm, linesPerMm) {
    const s = nm * 1e-6 * linesPerMm;
    return s <= 1 ? Math.asin(s) * 180 / Math.PI : NaN;
  }

  global.DSP = {
    movingAverage, savitzkyGolay, findPeaks, fwhm, polyfit, polyval, fitCalibration, errorStats,
    autoCalibrate, matchLines, detectBand, transmission, absorbance, planck, fitBlackbody,
    wavelengthToRGB, diffractionAngle,
  };
})(typeof window !== 'undefined' ? window : globalThis);
