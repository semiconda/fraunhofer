// Fraunhofer: the phone app. Talks to the board over a WebSocket (docs/PROTOCOL.md), or to the demo source.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LINES = window.LINES;
  const ON_BOARD = location.protocol.startsWith('http');

  // ================================================================ persistent state
  const DEFAULTS = {
    theme: 'dark', demo: !ON_BOARD, roiMode: 'auto', expMode: 'auto', calMode: 'auto', calSource: 'cfl',
    channel: 'i', mode: 'intensity', peaks: true, fill: true, log: false, useDark: false, useResp: false,
    lines: [], smooth: { type: 'none', w: 7 }, grating: 'dvd', lpmm: 1351,
    calibration: null, calPoints: [], dark: null, reference: null, response: null, compare: [],
    kinetics: { nm: 550, band: 5, dt: 1 },
  };
  let S = load();

  function load() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('fraunhofer.state') || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  }
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const txt = JSON.stringify(S);
      try { localStorage.setItem('fraunhofer.state', txt); } catch (e) { /* private mode: keep in memory */ }
      // On the board the state also lives in its flash, so it survives a phone change or a cleared browser.
      if (ON_BOARD && source && source.kind === 'board') fetch('/api/appstate', { method: 'POST', body: txt }).catch(() => {});
    }, 400);
  }

  // ================================================================ helpers
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms || 2600);
  }
  const arr = a => Array.from(a, v => +(+v).toPrecision(6));
  function interp(xs, ys, x) {
    if (!xs.length) return NaN;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
  }
  function download(name, blob) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  function seg(id, value, onchange) {
    const el = $(id), set = v => el.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    set(value);
    el.addEventListener('click', e => { const v = e.target.dataset.v; if (!v) return; set(v); onchange(v); });
    return set;
  }

  // ================================================================ wavelength mapping
  // Calibration is stored in sensor columns at the width it was made at; another resolution scales it.
  function nmOfPx(px, width) {
    const c = S.calibration;
    if (c) return DSP.polyval(c.coeffs, (px + 0.5) * c.width / width - 0.5);
    return estimateNm(px, width);
  }
  // Without calibration: a guess from the grating, assuming the camera is centred on 550 nm with a 57°
  // horizontal field. Shown as an estimate only.
  function estimateNm(px, width) {
    if (!S.lpmm) return NaN;
    const d = 1e6 / S.lpmm, th0 = Math.asin(Math.min(1, 550 / d)), half = Math.tan(28.5 * Math.PI / 180);
    const x = (2 * (px + 0.5) / width - 1) * half;
    return d * Math.sin(th0 + Math.atan(x));
  }
  const hasAxis = () => !!S.calibration || !!S.lpmm;
  const calibrated = () => !!S.calibration;

  // ================================================================ sources
  class BoardSource {
    constructor() { this.kind = 'board'; this.onframe = null; this.onstatus = null; this._id = 0; this._wait = new Map(); this.settings = {}; }
    start() {
      const ws = this.ws = new WebSocket(`ws://${location.host}/ws`);
      ws.binaryType = 'arraybuffer';
      ws.onopen = async () => {
        this.onstatus && this.onstatus({ connected: true });
        const r = await this.send('get'); if (r && r.settings) this.settings = r.settings;
        renderSettings();
      };
      ws.onclose = () => { this.onstatus && this.onstatus({ connected: false }); setTimeout(() => this.start(), 1500); };
      ws.onmessage = e => {
        if (typeof e.data === 'string') {
          const m = JSON.parse(e.data);
          if (m.id != null && this._wait.has(m.id)) { this._wait.get(m.id)(m); this._wait.delete(m.id); }
          if (m.settings) this.settings = m.settings;
          return;
        }
        this.onframe && this.onframe(parseFrame(e.data));
      };
    }
    stop() { if (this.ws) { this.ws.onclose = null; this.ws.close(); } }
    send(cmd, args) {
      return new Promise(res => {
        if (!this.ws || this.ws.readyState !== 1) return res({ ok: false, error: 'not connected' });
        const id = ++this._id; this._wait.set(id, res);
        this.ws.send(JSON.stringify(Object.assign({ id, cmd }, args || {})));
        setTimeout(() => { if (this._wait.has(id)) { this._wait.delete(id); res({ ok: false, error: 'timeout' }); } }, 15000);
      });
    }
    publicSettings() { return this.settings; }
    snapshot() {
      return new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => {
          const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
          cv.getContext('2d').drawImage(img, 0, 0);
          res({ canvas: cv, scale: (this.settings.width || img.naturalWidth) / img.naturalWidth });
        };
        img.onerror = rej; img.src = '/snapshot.jpg?t=' + Date.now();
      });
    }
  }

  // Binary profile frame, little-endian (docs/PROTOCOL.md): 32-byte header, then i, r, g, b as float32[n].
  function parseFrame(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x31504846) throw new Error('bad frame');
    const n = dv.getUint16(4, true), f = {
      n, x0: dv.getUint16(6, true), width: dv.getUint16(8, true), height: dv.getUint16(10, true),
      rows: dv.getUint16(12, true), avg: dv.getUint16(14, true), sat: dv.getUint32(16, true),
      exposure: dv.getFloat32(20, true), gain: dv.getFloat32(24, true), peak: dv.getFloat32(28, true), t: Date.now(),
    };
    ['i', 'r', 'g', 'b'].forEach((k, j) => { f[k] = new Float32Array(buf, 32 + j * 4 * n, n); });
    return f;
  }

  let source = null;
  function useSource(demo) {
    if (source) source.stop();
    source = demo ? new DemoSource() : new BoardSource();
    source.onframe = onFrame;
    source.onstatus = st => { conn = st.connected; renderStatus(); };
    if (demo) syncDemo();
    source.start();
    renderStatus(); renderSettings();
    if (S.roiMode === 'auto') setTimeout(() => runAutoRoi(true), 600);
  }

  // ================================================================ frames and processing
  let conn = false, frozen = false, raw = null, shown = null, frameTimes = [], lastAE = 0;
  let pending = null; // {kind:'dark'|'reference', n, acc}
  let aeHold = 0;     // auto exposure waits until this time (dark capture: a black frame must not raise the gain)
  let darkWarned = false;

  function onFrame(f) {
    raw = f;
    frameTimes.push(f.t); while (frameTimes.length > 20) frameTimes.shift();
    if (pending) accumulate(f);
    // Auto exposure pauses while comparing with a reference or recording kinetics: a sample that absorbs
    // would otherwise be compensated by a longer exposure.
    if (S.expMode === 'auto' && S.mode === 'intensity' && !kin.running && !pending && Date.now() > aeHold && Date.now() - lastAE > 3000 && (f.sat || f.peak < 0.55 || f.peak > 0.95)) {
      lastAE = Date.now(); runAutoExposure(true);
    }
    if (S.useDark && S.dark && !darkValid(f) && !pending) {
      if (!darkWarned) toast('Dark frame not applied: taken at another exposure, gain or resolution. Capture it again.', 4500);
      darkWarned = true;
    } else darkWarned = false;
    if (!frozen) { shown = f; renderLive(); if (activeView === 'v-cal') renderCal(); }
    kinTick();
    renderStatus();
  }

  // Average a few frames into a stored profile (dark frame, absorbance reference).
  function capture(kind, n) {
    pending = { kind, n: n || 8, k: 0, acc: null };
    toast(kind === 'dark' ? 'Capturing the dark frame…' : 'Storing the reference…');
  }
  function accumulate(f) {
    const p = pending;
    if (!p.acc) p.acc = { x0: f.x0, width: f.width, n: f.n, i: new Float64Array(f.n), r: new Float64Array(f.n), g: new Float64Array(f.n), b: new Float64Array(f.n) };
    if (f.n !== p.acc.n || f.x0 !== p.acc.x0) { p.acc = null; p.k = 0; return; }
    for (const c of ['i', 'r', 'g', 'b']) for (let k = 0; k < f.n; k++) p.acc[c][k] += f[c][k];
    if (++p.k < p.n) return;
    const out = { x0: p.acc.x0, width: p.acc.width, exposure: f.exposure, gain: f.gain, i: [], r: [], g: [], b: [] };
    for (const c of ['i', 'r', 'g', 'b']) out[c] = arr(p.acc[c].map(v => v / p.n));
    pending = null;
    if (p.kind === 'dark') { S.dark = out; S.useDark = true; $('k-dark').checked = true; toast('Dark frame stored and subtracted'); }
    else {
      if (S.useDark && darkValid(f)) for (const c of ['i', 'r', 'g', 'b']) out[c] = out[c].map((v, k) => v - darkAt(c, out.x0 + k, out.width));
      S.reference = out; toast('Reference stored');
    }
    save(); renderAnalysis(); renderSettings();
  }
  function darkAt(c, px, width) {
    const d = S.dark; if (!d || d.width !== width) return 0;
    const k = px - d.x0; return k >= 0 && k < d[c].length ? d[c][k] : 0;
  }
  // A dark frame holds only for the resolution, exposure and gain it was taken at.
  function darkValid(f) {
    const d = S.dark, close = (a, b) => Math.abs(a - b) <= 0.02 * Math.max(a, b);
    return !!d && d.width === f.width && (d.exposure == null || (close(d.exposure, f.exposure) && close(d.gain, f.gain)));
  }

  // Raw frame -> what is shown: x (nm or px), channels after dark, response, mode and smoothing.
  function processFrame(f, opts) {
    opts = opts || {};
    const n = f.n, px = new Float64Array(n), useNm = hasAxis();
    for (let k = 0; k < n; k++) px[k] = f.x0 + k;
    const nm = useNm ? Array.from(px, p => nmOfPx(p, f.width)) : null;
    const out = { px, nm, x: nm || px, width: f.width };
    const mode = opts.mode || S.mode;
    for (const c of ['i', 'r', 'g', 'b']) {
      let y = Float64Array.from(f[c]);
      if (S.useDark && darkValid(f)) for (let k = 0; k < n; k++) y[k] -= darkAt(c, px[k], f.width);
      if (mode === 'intensity' && S.useResp && S.response && calibrated() && !opts.noResp) {
        for (let k = 0; k < n; k++) { const s = interp(S.response.nm, S.response.s, nm[k]); y[k] = s > 0.05 ? y[k] / s : NaN; }
      }
      if (mode !== 'intensity') {
        const ref = S.reference;
        // Signals scale with exposure × gain: a reference taken at other settings is scaled to this frame.
        const scale = ref && ref.exposure ? (ref.exposure * ref.gain) / (f.exposure * f.gain) : 1;
        if (!ref || ref.width !== f.width) { y = y.map(() => NaN); }
        else for (let k = 0; k < n; k++) {
          const j = px[k] - ref.x0, r0 = j >= 0 && j < ref[c].length ? ref[c][j] : NaN;
          const t = r0 > 0.01 ? y[k] * scale / r0 : NaN;
          y[k] = mode === 'transmission' ? t : (t > 0 ? -Math.log10(t) : NaN);
        }
      }
      if (!opts.noSmooth && S.smooth.type !== 'none') y = S.smooth.type === 'sg' ? DSP.savitzkyGolay(y, S.smooth.w) : DSP.movingAverage(y, S.smooth.w);
      out[c] = y;
    }
    return out;
  }

  // ================================================================ live view
  const live = new Chart($('c-live'));
  live.colorOf = x => (hasAxis() ? DSP.wavelengthToRGB(x) : [128, 128, 128]);
  let lastPeaks = [], lastProc = null, overlays = [];
  const ELEMENT_COLORS = { H: '#ff6b6b', He: '#ffd166', Na: '#f4a261', Hg: '#4cc9f0', Ne: '#ff4d9d', sun: '#9aa5b1' };

  function renderLive() {
    if (!shown) return;
    const p = lastProc = processFrame(shown), ch = S.channel;
    live.xLabel = calibrated() ? 'wavelength (nm)' : hasAxis() ? 'wavelength (nm, estimate: not calibrated)' : 'pixel';
    live.log = S.log && S.mode !== 'absorbance';
    live.colorOf = S.fill && ch !== 'rgb' && hasAxis() && S.mode === 'intensity' ? (x => DSP.wavelengthToRGB(x)) : null;
    const fg = getComputedStyle(document.documentElement).getPropertyValue('--fg').trim();
    let series;
    if (ch === 'rgb') series = [{ x: p.x, y: p.r, color: '#ff5a5a' }, { x: p.x, y: p.g, color: '#3ccf7a' }, { x: p.x, y: p.b, color: '#5aa9ff' }];
    else series = [{ x: p.x, y: p[ch], color: ch === 'i' ? fg : { r: '#ff5a5a', g: '#3ccf7a', b: '#5aa9ff' }[ch], width: 1.6 }];
    overlays.forEach((o, j) => series.push({ x: o.x, y: o.y, color: ['#c58cff', '#ffb000', '#00c2a8', '#ff7f50'][j % 4], width: 1.2 }));

    const markers = [];
    const y = ch === 'rgb' ? p.i : p[ch];
    lastPeaks = [];
    if (S.peaks && S.mode !== 'absorbance') {
      lastPeaks = DSP.findPeaks(Array.from(y, v => (isFinite(v) ? v : 0)), { minProm: 0.06, minDist: 6, max: 12 });
      lastPeaks.forEach((pk, j) => {
        const x = interp(Array.from(p.px), p.x, shown.x0 + pk.pos);
        markers.push({ x, label: x.toFixed(hasAxis() ? 1 : 0), color: 'var', row: j % 3 });
      });
      markers.forEach(m => (m.color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()));
    }
    if (hasAxis()) for (const el of S.lines) {
      const list = el === 'sun' ? Object.keys(LINES.fraunhofer).map(Number) : LINES.library[el] || [];
      for (const l of list) markers.push({ x: l, label: el === 'sun' ? LINES.fraunhofer[l] : el, color: ELEMENT_COLORS[el], dash: [3, 3], row: 3 });
    }
    live.setData(series, markers);
    renderMeasures();
  }

  live.onpick = x => {
    if (!lastProc || !shown) return;
    const pxs = Array.from(lastProc.px), xs = lastProc.x;
    const tapPx = hasAxis() ? interp(xs, pxs, x) : x;
    const pk = lastPeaks.find(q => Math.abs(shown.x0 + q.pos - tapPx) < 10);
    if (!pk) { $('pick-info').textContent = `${x.toFixed(1)} ${hasAxis() ? 'nm' : 'px'}`; return; }
    const y = Array.from(S.channel === 'rgb' ? lastProc.i : lastProc[S.channel], v => (isFinite(v) ? v : 0));
    const w = DSP.fwhm(y, pk.index);
    if (!w) { $('pick-info').textContent = 'Peak too close to another one for a width.'; return; }
    const c = shown.x0 + pk.pos;
    const txt = hasAxis()
      ? `Peak at ${nmOfPx(c, shown.width).toFixed(2)} nm, FWHM ${(nmOfPx(shown.x0 + w.right, shown.width) - nmOfPx(shown.x0 + w.left, shown.width)).toFixed(2)} nm (${w.width.toFixed(1)} px)`
      : `Peak at pixel ${c.toFixed(1)}, FWHM ${w.width.toFixed(1)} px`;
    $('pick-info').textContent = txt + (calibrated() ? '' : ' · not calibrated');
  };

  // The measured numbers of the instrument, computed live so they can be re-measured at any time.
  function renderMeasures() {
    const rows = [], c = S.calibration, f = shown;
    if (c) rows.push(['Wavelength error (calibration)', `${c.rms.toFixed(2)} nm rms, ${c.maxAbs.toFixed(2)} nm max, ${c.points.length} lines (${c.source})`]);
    else rows.push(['Wavelength error', 'calibrate first']);
    if (f && lastProc && lastPeaks.length) {
      const y = Array.from(S.channel === 'rgb' ? lastProc.i : lastProc[S.channel], v => (isFinite(v) ? v : 0));
      let best = null;
      for (const pk of lastPeaks.slice(0, 6)) {
        const w = DSP.fwhm(y, pk.index); if (!w) continue;
        const wn = hasAxis() ? Math.abs(nmOfPx(f.x0 + w.right, f.width) - nmOfPx(f.x0 + w.left, f.width)) : w.width;
        if (!best || wn < best.w) best = { w: wn, at: hasAxis() ? nmOfPx(f.x0 + pk.pos, f.width) : f.x0 + pk.pos };
      }
      if (best) rows.push(['Resolution (narrowest FWHM)', `${best.w.toFixed(2)} ${hasAxis() ? 'nm' : 'px'} at ${best.at.toFixed(1)}${calibrated() ? '' : ' (not calibrated)'}`]);
    }
    if (frameTimes.length > 2) rows.push(['Update rate', `${((frameTimes.length - 1) * 1000 / (frameTimes[frameTimes.length - 1] - frameTimes[0])).toFixed(1)} Hz`]);
    if (f && hasAxis()) {
      const a = nmOfPx(f.x0, f.width), b = nmOfPx(f.x0 + f.n - 1, f.width);
      let lo = null, hi = null; const y = lastProc ? lastProc.i : [];
      let m = 0; for (const v of y) if (isFinite(v) && v > m) m = v;
      for (let k = 0; k < y.length; k++) if (y[k] > 0.05 * m) { if (lo == null) lo = k; hi = k; }
      rows.push(['Wavelength range of the ROI', `${a.toFixed(0)}–${b.toFixed(0)} nm`]);
      if (lo != null) rows.push(['Range with signal > 5 %', `${lastProc.x[lo].toFixed(0)}–${lastProc.x[hi].toFixed(0)} nm`]);
    }
    if (f) rows.push(['Brightest pixel', `${(f.peak * 100).toFixed(0)} % of full scale${f.sat ? `, ${f.sat} saturated` : ''}`]);
    $('t-measure').innerHTML = rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('');
  }

  $('b-freeze').onclick = () => { frozen = !frozen; $('b-freeze').classList.toggle('on', frozen); $('b-freeze').textContent = frozen ? 'Frozen' : 'Freeze'; };
  $('b-zin').onclick = () => live.zoom(0.6);
  $('b-zout').onclick = () => live.zoom(1.6);
  $('b-zreset').onclick = () => live.reset();
  const bindSel = (id, key, after) => { const el = $(id); el.value = S[key]; el.onchange = () => { S[key] = el.value; save(); (after || renderLive)(); }; };
  const bindChk = (id, key, after) => { const el = $(id); el.checked = !!S[key]; el.onchange = () => { S[key] = el.checked; save(); (after || renderLive)(); }; };
  bindSel('s-channel', 'channel'); bindSel('s-mode', 'mode', () => { if (S.mode !== 'intensity' && !S.reference) toast('Store a reference first (Analyse)'); renderLive(); });
  bindChk('k-peaks', 'peaks'); bindChk('k-fill', 'fill'); bindChk('k-log', 'log');
  bindChk('k-dark', 'useDark', () => { if (S.useDark && !S.dark) toast('No dark frame yet (Settings)'); renderLive(); });
  bindChk('k-resp', 'useResp', () => { if (S.useResp && !S.response) toast('No response curve yet (Analyse)'); renderLive(); });
  document.querySelectorAll('#lines-row input').forEach(el => {
    el.checked = S.lines.includes(el.dataset.el);
    el.onchange = () => { S.lines = [...document.querySelectorAll('#lines-row input:checked')].map(e => e.dataset.el); save(); renderLive(); if (!hasAxis()) toast('Lines need a wavelength axis: calibrate'); };
  });

  // ================================================================ status bar
  function renderStatus() {
    const demo = source && source.kind === 'demo';
    const c = $('st-conn');
    c.textContent = demo ? 'demo source' : conn ? 'board connected' : 'board not connected';
    c.className = 'pill ' + (conn || demo ? 'ok' : 'warn');
    $('st-demo').hidden = !demo;
    const cal = $('st-cal');
    cal.textContent = S.calibration ? (S.calibration.stale ? 'recalibrate (grating changed)' : 'calibrated') : 'not calibrated';
    cal.className = 'pill ' + (S.calibration && !S.calibration.stale ? 'ok' : '');
    if (raw) {
      $('st-exp').textContent = `${raw.exposure.toFixed(1)} ms · ×${raw.gain.toFixed(1)} · avg ${raw.avg}`;
      $('st-sat').hidden = !raw.sat;
    }
    if (frameTimes.length > 2) $('st-rate').textContent = ((frameTimes.length - 1) * 1000 / (frameTimes[frameTimes.length - 1] - frameTimes[0])).toFixed(1) + ' Hz';
  }

  // ================================================================ image / ROI view
  const imgCv = $('c-image'); let snap = null, drag = null;
  async function refreshImage() {
    try { snap = await source.snapshot(); drawImage(); } catch (e) { toast('No image from the camera'); }
  }
  function roiNow() { return (source.publicSettings() || {}).roi || { top: 0, bottom: 0, left: 0, right: 0 }; }
  function drawImage() {
    if (!snap) return;
    const box = imgCv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    imgCv.width = box.width * dpr; imgCv.height = box.height * dpr;
    const ctx = imgCv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const iw = snap.canvas.width, ih = snap.canvas.height, k = Math.min(box.width / iw, box.height / ih);
    const ox = (box.width - iw * k) / 2, oy = (box.height - ih * k) / 2;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, box.width, box.height);
    ctx.imageSmoothingEnabled = false; ctx.drawImage(snap.canvas, ox, oy, iw * k, ih * k);
    const r = roiNow(), s = k / snap.scale;
    ctx.strokeStyle = '#ffd400'; ctx.lineWidth = 2;
    ctx.strokeRect(ox + r.left * s, oy + r.top * s, (r.right - r.left + 1) * s, (r.bottom - r.top + 1) * s);
    imgCv._map = { ox, oy, s };
    const set = source.publicSettings() || {};
    $('t-roi').innerHTML = [['Frame', `${set.width || '?'} × ${set.height || '?'} (${set.res || ''})`],
      ['ROI rows', `${r.top}–${r.bottom} (${r.bottom - r.top + 1} rows)`], ['ROI columns', `${r.left}–${r.right}`],
      ['Saturated pixels', raw ? raw.sat : '–']].map(x => `<tr><td>${x[0]}</td><td>${x[1]}</td></tr>`).join('');
  }
  imgCv.style.touchAction = 'none';
  imgCv.addEventListener('pointerdown', e => {
    if (S.roiMode !== 'manual' || !imgCv._map) return;
    const { ox, oy, s } = imgCv._map, r = roiNow(), x = (e.offsetX - ox) / s, y = (e.offsetY - oy) / s, tol = 18 / s;
    const d = { top: Math.abs(y - r.top), bottom: Math.abs(y - r.bottom), left: Math.abs(x - r.left), right: Math.abs(x - r.right) };
    const edge = Object.keys(d).sort((a, b) => d[a] - d[b])[0];
    if (d[edge] > tol) return;
    drag = edge; imgCv.setPointerCapture(e.pointerId);
  });
  imgCv.addEventListener('pointermove', e => {
    if (!drag) return;
    const { ox, oy, s } = imgCv._map, r = roiNow(), set = source.publicSettings();
    const v = Math.round(drag === 'top' || drag === 'bottom' ? (e.offsetY - oy) / s : (e.offsetX - ox) / s);
    const lim = drag === 'top' || drag === 'bottom' ? set.height - 1 : set.width - 1;
    r[drag] = Math.max(0, Math.min(lim, v));
    if (r.top > r.bottom) [r.top, r.bottom] = [r.bottom, r.top];
    if (r.left > r.right) [r.left, r.right] = [r.right, r.left];
    if (source.kind === 'demo') source.settings.roi = r; else source.settings.roi = r;
    drawImage();
  });
  imgCv.addEventListener('pointerup', async () => { if (!drag) return; drag = null; await source.send('set', { roi: roiNow() }); });
  async function runAutoRoi(quiet) {
    const r = await source.send('auto_roi');
    if (r.ok) { if (r.roi && source.kind === 'board') source.settings.roi = r.roi; if (!quiet) toast('Band found'); }
    else if (!quiet) toast('Auto ROI: ' + r.error);
    if (activeView === 'v-image') refreshImage();
  }
  seg('seg-roi', S.roiMode, v => { S.roiMode = v; save(); if (v === 'auto') runAutoRoi(); else toast('Drag the edges of the rectangle'); });
  $('b-roi-auto').onclick = () => runAutoRoi();
  $('b-img-refresh').onclick = refreshImage;
  setInterval(() => { if (activeView === 'v-image' && $('k-img-live').checked) refreshImage(); }, 1000);

  // ================================================================ calibration view
  const calChart = new Chart($('c-cal'));
  calChart.xLabel = 'pixel';
  let calPick = null;
  function calibrationProfile() {
    const p = processFrame(shown, { mode: 'intensity', noResp: true, noSmooth: true });
    return { px: Array.from(p.px), y: Array.from(DSP.savitzkyGolay(p.i, 5)), f: shown };
  }
  function renderCal() {
    if (!shown) return;
    const { px, y } = calibrationProfile();
    const src = LINES.calibration[S.calSource];
    const det = src.kind === 'absorption' ? dipSignal(y) : y;
    const pk = DSP.findPeaks(det, { minProm: 0.04, minDist: 5, max: 14 });
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    const markers = pk.map((q, j) => ({ x: px[0] + q.pos, label: (px[0] + q.pos).toFixed(0), color: accent, row: j % 2 }));
    for (const p of S.calPoints) markers.push({ x: p.px * shown.width / (p.width || shown.width), label: p.nm + ' nm', color: '#ffd400', row: 2 });
    calChart.setData([{ x: px, y, width: 1.4 }], markers);
    calChart._peaks = pk.map(q => px[0] + q.pos);
    const c = S.calibration;
    $('cal-state').textContent = c
      ? `Calibrated (${c.method}, ${c.source}, ${c.points.length} points, degree ${c.deg}, error ${c.rms.toFixed(2)} nm rms / ${c.maxAbs.toFixed(2)} nm max, ${new Date(c.date).toLocaleString()}).${c.stale ? ' The grating was changed since: recalibrate.' : ' Recalibrate after changing the grating.'}`
      : 'Not calibrated: the axis shows pixels' + (S.lpmm ? ' (or an estimate from the grating).' : '.');
    const pts = c ? c.points : [];
    $('t-cal-points').innerHTML = (S.calMode === 'manual' ? S.calPoints.map((p, j) =>
      `<tr><td>${p.px.toFixed(1)} px</td><td>${p.nm} nm ${c && c.method === 'manual' && c.residuals[j] != null ? `(fit ${c.residuals[j] >= 0 ? '+' : ''}${c.residuals[j].toFixed(2)})` : ''} <button data-del="${j}">✕</button></td></tr>`)
      : pts.map((p, j) => `<tr><td>${p.px.toFixed(1)} px</td><td>${p.nm} nm (fit ${c.residuals[j] >= 0 ? '+' : ''}${c.residuals[j].toFixed(2)})</td></tr>`)).join('');
  }
  // Dark lines become peaks: smooth continuum minus the spectrum.
  function dipSignal(y) { const cont = DSP.movingAverage(y, 41); return y.map((v, k) => cont[k] - v); }

  $('t-cal-points').onclick = e => {
    const j = e.target.dataset.del; if (j == null) return;
    S.calPoints.splice(+j, 1); save(); renderCal();
  };
  calChart.onpick = x => {
    const near = (calChart._peaks || []).reduce((b, p) => (Math.abs(p - x) < Math.abs(b - x) ? p : b), Infinity);
    calPick = Math.abs(near - x) < 8 ? near : x;
    $('o-cal-px').textContent = calPick.toFixed(1);
    $('i-cal-nm').focus();
  };
  $('b-cal-add').onclick = () => {
    const nm = parseFloat($('i-cal-nm').value);
    if (calPick == null || !(nm > 200 && nm < 1200)) return toast('Tap a peak and type a wavelength (nm)');
    S.calPoints.push({ px: calPick, nm, width: shown.width }); $('i-cal-nm').value = ''; save(); renderCal();
  };
  $('b-cal-fit').onclick = () => {
    const pts = S.calPoints.map(p => ({ px: p.px * shown.width / (p.width || shown.width), nm: p.nm }));
    const fit = DSP.fitCalibration(pts, +$('s-cal-deg').value);
    if (!fit) return toast('At least two points are needed');
    setCalibration(fit, 'manual', 'manual points');
  };
  $('b-cal-auto').onclick = () => {
    if (!shown) return;
    const { px, y, f } = calibrationProfile(), src = LINES.calibration[S.calSource];
    const det = src.kind === 'absorption' ? dipSignal(y) : y;
    const peaks = DSP.findPeaks(det, { minProm: 0.04, minDist: 5, max: 14 }).map(q => Object.assign(q, { pos: px[0] + q.pos }));
    const opts = { tolNm: 3, maxDeg: 3 };
    if (S.lpmm) { // the grating narrows the plausible nm per pixel
      const c = f.width / 2, slope = estimateNm(c + 0.5, f.width) - estimateNm(c - 0.5, f.width);
      opts.slopeRange = [slope * 0.4, slope * 2.5];
    }
    const cal = DSP.autoCalibrate(peaks, src.lines, opts);
    if (!cal || cal.points.length < 3) return toast('No match: check the source, the exposure and the ROI, or calibrate by hand', 4000);
    setCalibration(cal, 'auto', src.name);
  };
  function setCalibration(fit, method, sourceName) {
    S.calibration = { coeffs: fit.coeffs, deg: fit.deg, points: fit.points || S.calPoints.map(p => ({ px: p.px, nm: p.nm })),
      residuals: fit.residuals, rms: fit.rms, maxAbs: fit.maxAbs, meanAbs: fit.meanAbs, width: shown.width,
      date: Date.now(), method, source: sourceName, lpmm: S.lpmm };
    save(); toast(`Calibrated: ${fit.rms.toFixed(2)} nm rms over ${S.calibration.points.length} points`);
    live.reset(); renderCal(); renderLive(); renderStatus();
  }
  $('b-cal-clear').onclick = () => { if (!confirm('Clear the calibration?')) return; S.calibration = null; S.calPoints = []; save(); live.reset(); renderCal(); renderLive(); renderStatus(); };
  const sCalSrc = $('s-cal-src');
  sCalSrc.innerHTML = Object.entries(LINES.calibration).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
  sCalSrc.value = S.calSource; sCalSrc.onchange = () => { S.calSource = sCalSrc.value; save(); renderCal(); };
  seg('seg-cal', S.calMode, v => { S.calMode = v; save(); showCalMode(); renderCal(); });
  function showCalMode() { $('cal-auto').hidden = S.calMode !== 'auto'; $('cal-manual').hidden = S.calMode !== 'manual'; }
  showCalMode();

  // ================================================================ analysis view
  function renderAnalysis() {
    $('ref-state').textContent = S.reference ? 'reference stored' : 'no reference';
    $('resp-state').textContent = S.response ? `from a ${S.response.T} K source` : 'none';
    $('kin-unit').textContent = hasAxis() ? 'nm' : 'px';
  }
  $('b-ref').onclick = () => capture('reference', 8);
  $('b-ref-clear').onclick = () => { S.reference = null; save(); renderAnalysis(); renderLive(); };
  const sSm = $('s-smooth'), iSm = $('i-smooth');
  sSm.value = S.smooth.type; iSm.value = S.smooth.w; $('o-smooth').textContent = S.smooth.w;
  sSm.onchange = iSm.oninput = () => { S.smooth = { type: sSm.value, w: +iSm.value }; $('o-smooth').textContent = iSm.value; save(); renderLive(); };

  function calibratedIntensity(useResp) {
    const keep = S.useResp; S.useResp = useResp;
    const p = processFrame(shown, { mode: 'intensity' }); S.useResp = keep; return p;
  }
  $('b-bb').onclick = () => {
    if (!calibrated() || !shown) return toast('Calibrate first');
    const p = calibratedIntensity(S.useResp && !!S.response);
    let m = 0; for (const v of p.i) if (isFinite(v) && v > m) m = v;
    const nm = [], y = [];
    p.nm.forEach((l, k) => { if (l > 420 && l < 680 && isFinite(p.i[k]) && p.i[k] > 0.1 * m) { nm.push(l); y.push(p.i[k] / m); } });
    if (nm.length < 20) return toast('Not enough signal between 420 and 680 nm');
    const fit = DSP.fitBlackbody(nm, y, 1000, 12000);
    $('o-bb').textContent = `T ≈ ${Math.round(fit.T)} K${S.useResp && S.response ? '' : ' (response correction off: biased)'}`;
  };
  $('b-resp').onclick = () => {
    if (!calibrated() || !shown) return toast('Calibrate first');
    const T = +$('i-resp-T').value, p = calibratedIntensity(false);
    const y = DSP.savitzkyGolay(p.i, 15), nm = [], s = [];
    p.nm.forEach((l, k) => { if (l > 380 && l < 760) { nm.push(+l.toFixed(2)); s.push(y[k] / DSP.planck(l, T)); } });
    const m = Math.max(...s.filter(isFinite));
    if (!(m > 0)) return toast('No signal');
    if (nm[0] > nm[nm.length - 1]) { nm.reverse(); s.reverse(); }
    S.response = { T, nm, s: s.map(v => +(Math.max(0, v) / m).toPrecision(4)), date: Date.now() };
    S.useResp = true; $('k-resp').checked = true; save(); renderAnalysis(); toast('Response curve stored and applied');
  };
  $('b-resp-clear').onclick = () => { S.response = null; S.useResp = false; $('k-resp').checked = false; save(); renderAnalysis(); renderLive(); };

  // Kinetics: mean of the shown signal in a band, sampled every dt seconds.
  const kinChart = new Chart($('c-kin')); kinChart.xLabel = 'time (s)';
  let kin = { running: false, t0: 0, last: 0, data: [] };
  ['i-kin-nm', 'i-kin-band', 'i-kin-dt'].forEach((id, j) => { const k = ['nm', 'band', 'dt'][j]; $(id).value = S.kinetics[k]; $(id).onchange = () => { S.kinetics[k] = +$(id).value; save(); }; });
  $('b-kin').onclick = () => {
    kin.running = !kin.running;
    if (kin.running) { kin = { running: true, t0: Date.now(), last: 0, data: [] }; }
    $('b-kin').textContent = kin.running ? 'Stop' : 'Start'; $('b-kin').classList.toggle('on', kin.running);
  };
  function kinTick() {
    if (!kin.running || !lastProc || Date.now() - kin.last < S.kinetics.dt * 1000) return;
    kin.last = Date.now();
    const x = lastProc.x, y = S.channel === 'rgb' ? lastProc.i : lastProc[S.channel];
    let s = 0, n = 0;
    for (let k = 0; k < x.length; k++) if (Math.abs(x[k] - S.kinetics.nm) <= S.kinetics.band && isFinite(y[k])) { s += y[k]; n++; }
    if (!n) { $('kin-state').textContent = 'band outside the spectrum'; return; }
    kin.data.push([(Date.now() - kin.t0) / 1000, s / n]);
    $('kin-state').textContent = `${kin.data.length} points · last ${(s / n).toPrecision(4)} (${S.mode})`;
    kinChart.setData([{ x: kin.data.map(d => d[0]), y: kin.data.map(d => d[1]), width: 1.6 }]);
  }
  $('b-kin-csv').onclick = () => {
    if (!kin.data.length) return toast('No kinetics data');
    const head = `# Fraunhofer kinetics, ${new Date(kin.t0).toISOString()}, ${S.mode} at ${S.kinetics.nm} ± ${S.kinetics.band} ${hasAxis() ? 'nm' : 'px'}\ntime_s,value\n`;
    download(`fraunhofer-kinetics-${stamp()}.csv`, new Blob([head + kin.data.map(d => d.join(',')).join('\n')], { type: 'text/csv' }));
  };

  // ================================================================ saved spectra
  const store = {
    board: () => source && source.kind === 'board',
    async list() {
      if (this.board()) { const r = await fetch('/api/spectra'); return r.ok ? r.json() : []; }
      return JSON.parse(localStorage.getItem('fraunhofer.saved') || '[]').map(e => ({ name: e.name, t: e.t, notes: e.notes }));
    },
    async get(name) {
      if (this.board()) { const r = await fetch('/api/spectra/get?name=' + encodeURIComponent(name)); return r.ok ? r.json() : null; }
      return JSON.parse(localStorage.getItem('fraunhofer.saved') || '[]').find(e => e.name === name) || null;
    },
    async put(entry) {
      if (this.board()) { const r = await fetch('/api/spectra', { method: 'POST', body: JSON.stringify(entry) }); if (!r.ok) throw new Error(await r.text()); return; }
      const all = JSON.parse(localStorage.getItem('fraunhofer.saved') || '[]').filter(e => e.name !== entry.name);
      all.push(entry); localStorage.setItem('fraunhofer.saved', JSON.stringify(all));
    },
    async del(name) {
      if (this.board()) return fetch('/api/spectra/delete', { method: 'POST', body: JSON.stringify({ name }) });
      localStorage.setItem('fraunhofer.saved', JSON.stringify(JSON.parse(localStorage.getItem('fraunhofer.saved') || '[]').filter(e => e.name !== name)));
    },
    async rename(from, to) {
      if (this.board()) return fetch('/api/spectra/rename', { method: 'POST', body: JSON.stringify({ from, to }) });
      const all = JSON.parse(localStorage.getItem('fraunhofer.saved') || '[]'); const e = all.find(x => x.name === from); if (e) e.name = to;
      localStorage.setItem('fraunhofer.saved', JSON.stringify(all));
    },
  };
  function currentEntry(name, notes) {
    const p = processFrame(shown, { mode: 'intensity', noSmooth: true, noResp: true }), set = source.publicSettings();
    return { name, notes, t: new Date().toISOString(), x0: shown.x0, width: shown.width,
      settings: { exposure: shown.exposure, gain: shown.gain, avg: shown.avg, res: set.res, roi: set.roi, darkSubtracted: !!(S.useDark && S.dark) },
      calibration: S.calibration ? { coeffs: S.calibration.coeffs, deg: S.calibration.deg, width: S.calibration.width, rms: S.calibration.rms } : null,
      px: Array.from(p.px), nm: calibrated() ? arr(p.nm) : null, i: arr(p.i), r: arr(p.r), g: arr(p.g), b: arr(p.b) };
  }
  $('b-save').onclick = async () => {
    if (!shown) return;
    const name = ($('i-save-name').value.trim() || 'spectrum-' + stamp()).replace(/[^\w .()-]/g, '_').slice(0, 40);
    try { await store.put(currentEntry(name, $('i-save-notes').value)); toast('Saved: ' + name); $('i-save-name').value = ''; $('i-save-notes').value = ''; renderSaved(); }
    catch (e) { toast('Not saved: ' + e.message); }
  };
  async function renderSaved() {
    let list = [];
    try { list = await store.list(); } catch (e) { $('store-state').textContent = 'storage unavailable'; }
    $('store-state').textContent = store.board() ? 'stored on the board' : 'stored in this browser';
    $('l-saved').innerHTML = list.sort((a, b) => (a.t < b.t ? 1 : -1)).map(e => `<li data-name="${e.name.replace(/"/g, '&quot;')}">
      <label><input type="checkbox" data-act="cmp" ${S.compare.includes(e.name) ? 'checked' : ''}> <strong>${e.name}</strong></label>
      <div class="meta">${new Date(e.t).toLocaleString()}${e.notes ? ' · ' + e.notes.replace(/</g, '&lt;') : ''}</div>
      <div class="row"><button data-act="csv">CSV</button><button data-act="ren">Rename</button><button data-act="del" class="danger">Delete</button></div></li>`).join('')
      || '<li class="note">Nothing saved yet.</li>';
  }
  $('l-saved').onclick = async e => {
    const act = e.target.dataset.act, li = e.target.closest('li'); if (!act || !li) return;
    const name = li.dataset.name;
    if (act === 'cmp') { S.compare = e.target.checked ? [...S.compare, name] : S.compare.filter(n => n !== name); save(); loadOverlays(); return; }
    if (act === 'del') { if (!confirm('Delete ' + name + '?')) return; await store.del(name); S.compare = S.compare.filter(n => n !== name); save(); loadOverlays(); }
    if (act === 'ren') { const to = prompt('New name', name); if (!to || to === name) return; await store.rename(name, to.slice(0, 40)); S.compare = S.compare.map(n => (n === name ? to : n)); save(); }
    if (act === 'csv') { const en = await store.get(name); if (en) download(name + '.csv', new Blob([toCSV(en)], { type: 'text/csv' })); }
    renderSaved();
  };
  async function loadOverlays() {
    overlays = [];
    for (const name of S.compare) {
      const e = await store.get(name); if (!e) continue;
      const x = e.nm && hasAxis() ? e.nm : hasAxis() ? e.px.map(p => nmOfPx(p, e.width)) : e.px;
      overlays.push({ name, x, y: e.i });
    }
    renderLive();
  }
  function toCSV(e) {
    const c = e.calibration ? `calibration: degree ${e.calibration.deg}, coefficients ${e.calibration.coeffs.join(' ')} (pixel at width ${e.calibration.width}), rms ${(+e.calibration.rms).toFixed(3)} nm` : 'not calibrated';
    const head = [`# Fraunhofer spectrum "${e.name}"`, `# saved ${e.t}`, `# notes: ${(e.notes || '').replace(/\n/g, ' ')}`,
      `# exposure ${e.settings.exposure} ms, gain ${e.settings.gain}, average ${e.settings.avg}, resolution ${e.settings.res}, dark subtracted ${e.settings.darkSubtracted}`,
      `# ${c}`, `# intensity, red, green, blue: fraction of full scale`, 'pixel,wavelength_nm,intensity,red,green,blue'];
    return head.join('\n') + '\n' + e.px.map((p, k) => [p, e.nm ? e.nm[k] : '', e.i[k], e.r[k], e.g[k], e.b[k]].join(',')).join('\n') + '\n';
  }
  $('b-csv').onclick = () => { if (shown) download(`fraunhofer-${stamp()}.csv`, new Blob([toCSV(currentEntry('live ' + stamp(), $('i-save-notes').value))], { type: 'text/csv' })); };
  $('b-png').onclick = () => {
    const src = $('c-live'), cv = document.createElement('canvas'); cv.width = src.width; cv.height = src.height;
    const ctx = cv.getContext('2d'); ctx.fillStyle = getComputedStyle(document.body).backgroundColor; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(src, 0, 0); cv.toBlob(b => download(`fraunhofer-${stamp()}.png`, b), 'image/png');
  };

  // ================================================================ settings view
  const iExp = $('i-exp'), iGain = $('i-gain'), sRes = $('s-res');
  sRes.innerHTML = Object.entries(DemoSource.RES).map(([k, v]) => `<option value="${k}">${k} ${v[0]}×${v[1]}</option>`).join('');
  function renderSettings() {
    if (!source) return;
    const s = source.publicSettings() || {};
    if (s.exposure != null) { iExp.value = Math.log10(Math.max(1, s.exposure)); $('o-exp').textContent = s.exposure.toFixed(1) + ' ms'; }
    if (s.gain != null) { iGain.value = s.gain; $('o-gain').textContent = '×' + (+s.gain).toFixed(1); }
    if (s.res) sRes.value = s.res;
    if (s.avg != null) $('i-avg').value = s.avg;
    $('dark-state').textContent = S.dark ? 'stored' : 'none';
    const demo = source.kind === 'demo';
    $('k-demo').checked = demo; $('wifi-card').hidden = demo || !ON_BOARD;
    $('s-demo-src').disabled = $('k-demo-sample').disabled = $('k-demo-block').disabled = !demo;
    renderGrating();
  }
  async function runAutoExposure(quiet) {
    const r = await source.send('auto_exposure');
    if (r.ok) { if (source.kind === 'board') Object.assign(source.settings, { exposure: r.exposure, gain: r.gain }); renderSettings(); if (!quiet) toast(`Exposure ${r.exposure} ms, gain ×${r.gain}`); }
    else if (!quiet) toast('Auto exposure: ' + r.error);
  }
  seg('seg-exp', S.expMode, v => { S.expMode = v; save(); if (v === 'auto') runAutoExposure(); });
  $('b-exp-auto').onclick = () => runAutoExposure();
  iExp.oninput = () => { $('o-exp').textContent = Math.pow(10, +iExp.value).toFixed(1) + ' ms'; };
  iGain.oninput = () => { $('o-gain').textContent = '×' + (+iGain.value).toFixed(1); };
  const manualExp = async () => {
    S.expMode = 'manual'; setExpSeg('manual'); save();
    await source.send('set', { exposure: +Math.pow(10, +iExp.value).toFixed(2), gain: +iGain.value });
  };
  const setExpSeg = v => $('seg-exp').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  iExp.onchange = iGain.onchange = manualExp;
  sRes.onchange = async () => { const r = await source.send('set', { res: sRes.value }); if (!r.ok) toast(r.error); S.dark = null; S.reference = null; save(); renderSettings(); if (S.roiMode === 'auto') runAutoRoi(true); toast('Resolution changed: dark frame and reference cleared'); };
  $('i-avg').onchange = () => source.send('set', { avg: Math.max(1, Math.min(64, +$('i-avg').value | 0)) });
  $('b-dark').onclick = () => { aeHold = Date.now() + 4000; if (source.kind === 'demo') { source.settings.blocked = true; $('k-demo-block').checked = true; setTimeout(() => capture('dark', 8), 300); } else capture('dark', 8); };
  $('b-dark-clear').onclick = () => { S.dark = null; S.useDark = false; $('k-dark').checked = false; save(); renderSettings(); renderLive(); };

  // Grating: the preset gives the angle hint, the uncalibrated estimate and narrows auto calibration.
  const sGr = $('s-grating'), iLp = $('i-lpmm');
  sGr.innerHTML = Object.entries(LINES.gratings).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('') + '<option value="custom">Other</option><option value="none">Unknown</option>';
  function renderGrating() {
    sGr.value = S.grating; iLp.value = S.lpmm || ''; iLp.disabled = S.grating !== 'custom';
    if (!S.lpmm) { $('grating-hint').textContent = 'No grating set: the axis stays in pixels until calibrated.'; return; }
    const a = DSP.diffractionAngle(400, S.lpmm), b = DSP.diffractionAngle(700, S.lpmm), c = DSP.diffractionAngle(550, S.lpmm);
    $('grating-hint').textContent = `First order: 400 nm at ${a.toFixed(1)}°, 550 nm at ${c.toFixed(1)}°, 700 nm at ${isFinite(b) ? b.toFixed(1) + '°' : 'beyond 90°'}; aim the camera at about ${c.toFixed(0)}° from the slit direction. The visible spectrum spans ${isFinite(b) ? (b - a).toFixed(0) + '°' : 'more than the field'}.`;
  }
  function gratingChanged() {
    if (S.calibration && S.calibration.lpmm !== S.lpmm) { S.calibration.stale = true; toast('Grating changed: recalibrate', 4000); }
    save(); renderGrating(); syncDemo(); renderLive(); renderStatus();
  }
  sGr.onchange = () => { S.grating = sGr.value; if (LINES.gratings[S.grating]) S.lpmm = LINES.gratings[S.grating].lpmm; if (S.grating === 'none') S.lpmm = 0; gratingChanged(); };
  iLp.onchange = () => { S.lpmm = +iLp.value || 0; gratingChanged(); };

  // Demo mode
  const sDemo = $('s-demo-src');
  sDemo.innerHTML = Object.entries(DemoSource.SOURCES).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
  S.demoCfg = Object.assign({ source: 'cfl', sample: false, blocked: false, noise: 1, slitNm: 0.9 }, S.demoCfg || {});
  function syncDemo() {
    if (!source || source.kind !== 'demo') return;
    const d = S.demoCfg;
    const lp = S.lpmm || 1351;
    // The simulated camera is aimed at the grating's 550 nm angle, as the hint tells the user to do.
    Object.assign(source.settings, d, { gratingLpmm: lp, cameraAngle: DSP.diffractionAngle(550, lp) || 50 });
    source._lambda = null;
    sDemo.value = d.source; $('k-demo-sample').checked = d.sample; $('k-demo-block').checked = d.blocked;
    $('i-demo-noise').value = d.noise; $('i-demo-slit').value = d.slitNm;
  }
  const demoSet = () => {
    S.demoCfg = { source: sDemo.value, sample: $('k-demo-sample').checked, blocked: $('k-demo-block').checked,
      noise: +$('i-demo-noise').value, slitNm: +$('i-demo-slit').value };
    save(); syncDemo();
  };
  sDemo.onchange = $('k-demo-sample').onchange = $('k-demo-block').onchange = $('i-demo-noise').onchange = $('i-demo-slit').onchange = demoSet;
  $('k-demo').onchange = () => { S.demo = $('k-demo').checked; if (!S.demo && !ON_BOARD) { toast('No board: open the page from the board (192.168.4.1)'); S.demo = true; $('k-demo').checked = true; return; } save(); useSource(S.demo); };

  $('b-wifi').onclick = async () => {
    const body = { ap_pass: $('i-ap-pass').value, sta_ssid: $('i-sta-ssid').value, sta_pass: $('i-sta-pass').value };
    if (body.ap_pass && body.ap_pass.length < 8) return toast('The password needs 8 characters or more');
    const r = await fetch('/api/wifi', { method: 'POST', body: JSON.stringify(body) }).catch(() => null);
    $('wifi-state').textContent = r && r.ok ? 'saved, the board restarts' : 'failed';
  };

  seg('seg-theme', S.theme, v => { S.theme = v; document.documentElement.dataset.theme = v; save(); renderLive(); calChart.draw(); kinChart.draw(); });
  document.documentElement.dataset.theme = S.theme;

  $('b-export-set').onclick = () => {
    const out = { app: 'Fraunhofer', version: 1, exported: new Date().toISOString(), device: source.publicSettings(), state: S };
    download(`fraunhofer-settings-${stamp()}.json`, new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  };
  $('i-import-set').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const j = JSON.parse(await file.text());
      if (j.app !== 'Fraunhofer') throw new Error('not a Fraunhofer settings file');
      S = Object.assign({}, DEFAULTS, j.state); save();
      if (j.device) await source.send('set', { exposure: j.device.exposure, gain: j.device.gain, avg: j.device.avg, res: j.device.res, roi: j.device.roi });
      toast('Settings imported'); setTimeout(() => location.reload(), 800);
    } catch (err) { toast('Import failed: ' + err.message); }
  };

  // ================================================================ navigation and start
  let activeView = 'v-live';
  $('tabs').onclick = e => {
    const v = e.target.dataset.v; if (!v) return;
    activeView = v;
    document.querySelectorAll('.view').forEach(s => s.classList.toggle('active', s.id === v));
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.v === v));
    if (v === 'v-image') refreshImage();
    if (v === 'v-cal') renderCal();
    if (v === 'v-saved') renderSaved();
    if (v === 'v-ana') renderAnalysis();
    if (v === 'v-set') renderSettings();
    if (v === 'v-live') live.draw();
  };

  async function start() {
    if (ON_BOARD) { // the board's copy of the state wins: it follows the instrument, not the phone
      try { const r = await fetch('/api/appstate'); if (r.ok) { const j = await r.json(); if (j && typeof j === 'object') S = Object.assign({}, DEFAULTS, j); } } catch (e) { /* first start */ }
    }
    useSource(!ON_BOARD || S.demo);
    renderAnalysis(); loadOverlays();
  }
  window.addEventListener('resize', drawImage);
  start();
  window.fraunhofer = { get state() { return S; }, get source() { return source; }, processFrame }; // for tests
})();
