'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Light-theme high-DPI chart renderers */
const PALETTE = {
  bg: '#FFFFFF',
  grid: '#E2EAF3',
  gridStrong: '#C8D6E6',
  axis: '#475569',
  ink: '#0C1930',
  faint: '#64748B',
  s11: '#006FFF',
  s21: '#DB2777',
  vswr: '#D96800',
  gamma: '#0D9488',
  mm: '#6D28D9',
  R: '#006FFF',
  X: '#0D9E62',
  ref: '#64748B',
  marker: '#111827',
  good: '#0D9E62',
  warn: '#CA6C04',
  bad: '#DC2626',
  snaps: ['#006FFF', '#0D9E62', '#D96800', '#6D28D9']
};

const SWITCH_HZ = [140e6, 2500e6];

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

function trimNum(v) {
  let s = v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2);
  if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  return s;
}
function fmtVSWR(v) {
  if (!isFinite(v) || v >= 99) return '>99';
  return v.toFixed(2);
}
function fmtMM(v, rlDb) {
  if (rlDb != null && rlDb >= -0.02) return '—';
  if (!isFinite(v) || v >= 40) return '>40 dB';
  return `${v.toFixed(2)} dB`;
}
function hz(f) {
  if (!isFinite(f)) return '—';
  if (f >= 1e9) return trimNum(f / 1e9) + ' GHz';
  if (f >= 1e6) return trimNum(f / 1e6) + ' MHz';
  if (f >= 1e3) return trimNum(f / 1e3) + ' kHz';
  return trimNum(f) + ' Hz';
}
function hzPrecise(f) {
  if (!isFinite(f)) return '—';
  if (f >= 1e9) return (f / 1e9).toFixed(4).replace(/\.?0+$/, '') + ' GHz';
  if (f >= 1e6) return (f / 1e6).toFixed(3).replace(/\.?0+$/, '') + ' MHz';
  if (f >= 1e3) return (f / 1e3).toFixed(1).replace(/\.?0+$/, '') + ' kHz';
  return f.toFixed(0) + ' Hz';
}

function frameCanvas(cv) {
  const dpr = Math.max(window.devicePixelRatio || 1, 1);
  const r = cv.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, w, h);
  return { ctx, w, h };
}

function emptyPlot(ctx, w, h, title, sub) {
  ctx.fillStyle = PALETTE.faint;
  ctx.font = '600 13.5px Inter, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, w / 2, h / 2 - (sub ? 9 : 0));
  if (sub) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '12px Inter, "Segoe UI", sans-serif';
    ctx.fillText(sub, w / 2, h / 2 + 12);
  }
}

function niceTicks(lo, hi, n) {
  const span = hi - lo;
  if (!isFinite(span) || span <= 0) return [lo];
  const raw = span / (n || 6);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const mult = [1, 2, 2.5, 5, 10].find(m => m * mag >= raw) || 10;
  const step = mult * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) {
    out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  }
  return out;
}

function xTicks(rng, n) {
  const { a, b, log } = rng;
  if (log && a > 0) {
    const out = [];
    const e0 = Math.floor(Math.log10(a)), e1 = Math.ceil(Math.log10(b));
    for (let e = e0; e <= e1; e++) {
      for (const m of [1, 2, 5]) {
        const v = m * Math.pow(10, e);
        if (v >= a * 0.999 && v <= b * 1.001) out.push(v);
      }
    }
    const step = Math.ceil(out.length / (n || 8)) || 1;
    return out.filter((_, i) => i % step === 0);
  }
  return niceTicks(a, b, n);
}

function xMapper(rng, ml, pw) {
  const { a, b, log } = rng;
  const la = Math.log(Math.max(a, 1)), lb = Math.log(Math.max(b, 1));
  return f => ml + (log ? (Math.log(Math.max(f, 1)) - la) / (lb - la) : (f - a) / (b - a)) * pw;
}

function invXMapper(rng, ml, pw, px) {
  const t = clamp01((px - ml) / pw);
  const { a, b, log } = rng;
  return log ? Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a))) : a + t * (b - a);
}

function zOf(re, im) {
  const dr = 1 - re, di = -im, d2 = dr * dr + di * di || 1e-12;
  const nr = 1 + re, ni = im;
  return [50 * (nr * dr + ni * di) / d2, 50 * (ni * dr - nr * di) / d2];
}

function derive(data) {
  const f = [], s11db = [], s21db = [], vswr = [], R = [], X = [], gamma = [], mm = [];
  let maxDb = -999, minDb = 999, minIdx = 0;
  for (let i = 0; i < data.points.length; i++) {
    const p = data.points[i];
    const mr = Math.hypot(p.s11r, p.s11i);
    const mt = Math.hypot(p.s21r, p.s21i);
    const rl = 20 * Math.log10(Math.max(mr, 1e-9));
    if (rl > maxDb) maxDb = rl;
    if (rl < minDb) { minDb = rl; minIdx = i; }
    f.push(p.f);
    s11db.push(rl);
    s21db.push(20 * Math.log10(Math.max(mt, 1e-9)));
    const g = Math.min(mr, 0.999999);
    vswr.push((1 + g) / (1 - g));
    gamma.push(g);
    mm.push(-10 * Math.log10(Math.max(1 - g * g, 1e-9)));
    const z = zOf(p.s11r, p.s11i);
    R.push(z[0]); X.push(z[1]);
  }
  return { f, s11db, s21db, vswr, R, X, gamma, mm, maxDb, minDb, minIdx, cal: !!data.cal };
}

function phaseCoherent(data) {
  const p = data.points;
  if (p.length < 8) return true;
  let sum = 0, n = 0;
  for (let i = 1; i < p.length; i++) {
    const a0 = Math.atan2(p[i - 1].s11i, p[i - 1].s11r);
    const a1 = Math.atan2(p[i].s11i, p[i].s11r);
    let d = Math.abs(a1 - a0);
    if (d > Math.PI) d = 2 * Math.PI - d;
    sum += d; n++;
  }
  return (sum / n) < (25 * Math.PI / 180);
}

function rangeFor(d, spacing) {
  const f = d.f;
  const a = f[0], b = f[f.length - 1];
  return { a, b, log: a > 0 && (spacing === 'log' || b / a > 8) };
}

function nearestIdx(d, fq) {
  const f = d.f;
  if (!f.length) return 0;
  let lo = 0, hi = f.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (f[mid] < fq) lo = mid; else hi = mid;
  }
  return Math.abs(f[lo] - fq) <= Math.abs(f[hi] - fq) ? lo : hi;
}

function interpArr(d, arr, fq) {
  const f = d.f;
  if (!f.length || fq < f[0] || fq > f[f.length - 1]) return null;
  let lo = 0, hi = f.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (f[mid] < fq) lo = mid; else hi = mid;
  }
  const t = f[hi] > f[lo] ? (fq - f[lo]) / (f[hi] - f[lo]) : 0;
  return arr[lo] + (arr[hi] - arr[lo]) * t;
}

function findResonances(d, maxCount = 10) {
  if (!d || d.f.length < 3) return [];
  const f = d.f;
  const span = f[f.length - 1] - f[0];
  const minSepHz = Math.max(span * 0.025, (f[1] - f[0]) * 3 || 0);
  const cand = [];
  for (let i = 1; i < f.length - 1; i++) {
    if (d.s11db[i] < d.s11db[i - 1] && d.s11db[i] <= d.s11db[i + 1]) cand.push(i);
  }
  cand.sort((a, b) => d.s11db[a] - d.s11db[b]);
  const kept = [];
  for (const i of cand) {
    if (kept.every(j => Math.abs(f[i] - f[j]) >= minSepHz)) kept.push(i);
    if (kept.length >= maxCount) break;
  }
  return kept.map(i => {
    let lo = i, hi = i;
    while (lo > 0 && d.s11db[lo] < -10) lo--;
    while (hi < f.length - 1 && d.s11db[hi] < -10) hi++;
    const bw = (hi - lo > 1 && d.s11db[i] < -10) ? f[hi] - f[lo] : 0;
    return { i, f: f[i], rl: d.s11db[i], vswr: d.vswr[i], bw, mm: d.mm[i], z: [d.R[i], d.X[i]] };
  });
}

function drawSweepHead(ctx, x, m, ph, color) {
  const grad = ctx.createLinearGradient(x - 42, 0, x, 0);
  grad.addColorStop(0, 'rgba(0,111,255,0)');
  grad.addColorStop(1, 'rgba(0,111,255,0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(Math.max(m.l, x - 42), m.t, Math.min(42, x - m.l), ph);
  ctx.strokeStyle = color || PALETTE.s11;
  ctx.lineWidth = 1.75;
  ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke();
}

function s11QualityColor(db) {
  if (db <= -10) return PALETTE.good;
  if (db <= -6) return PALETTE.warn;
  return PALETTE.bad;
}

// Draws an S11 curve segmented cleanly into Green (<= -10 dB), Amber (-6..-10 dB), Red (> -6 dB),
// interpolating exact crossings at -10 dB and -6 dB so transitions sit razor-sharp on the thresholds.
function drawColorCodedS11(ctx, d, X, Y, lineWidth = 2.4) {
  if (!d || d.f.length < 2) return;
  ctx.save();
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < d.f.length; i++) {
    const x0 = X(d.f[i - 1]), db0 = d.s11db[i - 1], y0 = Y(db0);
    const x1 = X(d.f[i]),     db1 = d.s11db[i],     y1 = Y(db1);
    const splits = [0];
    const diff = db1 - db0;
    if (Math.abs(diff) > 1e-6) {
      for (const th of [-10, -6]) {
        const t = (th - db0) / diff;
        if (t > 0.001 && t < 0.999) splits.push(t);
      }
    }
    splits.push(1);
    if (splits.length > 2) splits.sort((a, b) => a - b);
    for (let s = 0; s < splits.length - 1; s++) {
      const ta = splits[s], tb = splits[s + 1];
      if (tb - ta < 1e-5) continue;
      const midDb = db0 + diff * ((ta + tb) * 0.5);
      ctx.strokeStyle = s11QualityColor(midDb);
      ctx.beginPath();
      ctx.moveTo(x0 + (x1 - x0) * ta, y0 + (y1 - y0) * ta);
      ctx.lineTo(x0 + (x1 - x0) * tb, y0 + (y1 - y0) * tb);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawGridBox(ctx, m, pw, ph) {
  ctx.strokeStyle = PALETTE.gridStrong;
  ctx.lineWidth = 1;
  ctx.strokeRect(m.l, m.t, pw, ph);
}

function drawOverviewChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.ovD) return emptyPlot(ctx, w, h, 'No full-range scan yet', 'Click "Scan Full Range" to sweep 0.5 MHz – 4.4 GHz');
  const m = { l: 52, r: 20, t: 30, b: 30 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const d = S.ovD;
  const rng = S.ovRange;
  const dbTop = Math.max(3, Math.ceil(d.maxDb + 1));
  const dbBot = Math.min(-35, Math.floor(d.minDb - 3));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;

  // Shaded IoT bands (stagger labels across 2 rows to prevent overlap)
  let lastLabelX = [-999, -999];
  for (const b of S.iotBands) {
    const x0 = Math.max(m.l, X(b.startHz));
    const x1 = Math.min(m.l + pw, X(b.stopHz));
    if (x1 <= m.l || x0 >= m.l + pw) continue;
    ctx.fillStyle = b.color;
    ctx.fillRect(x0, m.t, Math.max(4, x1 - x0), ph);
    const lx = (x0 + Math.max(x0 + 4, x1)) / 2;
    ctx.font = '600 9.5px Inter, "Segoe UI", sans-serif';
    const lw = ctx.measureText(b.label).width;
    const row = (lx - lw / 2 > lastLabelX[0] + 6) ? 0 : 1;
    if (lx - lw / 2 > lastLabelX[row] + 6) {
      ctx.fillStyle = PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(b.label, lx, row === 0 ? m.t - 3 : m.t - 15);
      lastLabelX[row] = lx + lw / 2;
    }
  }

  // Highlight active Tune window
  if (S.d && (S.range.b - S.range.a) < (rng.b - rng.a) * 0.9) {
    const zx0 = Math.max(m.l, X(S.range.a)), zx1 = Math.min(m.l + pw, X(S.range.b));
    ctx.fillStyle = 'rgba(2,132,199,0.10)';
    ctx.fillRect(zx0, m.t, Math.max(3, zx1 - zx0), ph);
    ctx.strokeStyle = 'rgba(2,132,199,0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(zx0, m.t, Math.max(3, zx1 - zx0), ph);
  }

  // Grid
  ctx.lineWidth = 1;
  for (const v of niceTicks(dbBot, dbTop, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 7, Y(v));
  }
  for (const f of xTicks(rng, 10)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 7);
  }

  // 0 dB & -10 dB refs
  if (dbTop > 0) {
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(202,108,4,0.55)';
    ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();
  }
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(220,38,38,0.55)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(-10)); ctx.lineTo(w - m.r, Y(-10)); ctx.stroke(); ctx.restore();
  ctx.fillStyle = PALETTE.bad; ctx.font = '600 9.5px Inter, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('−10 dB (VSWR 2.0)', m.l + 6, Y(-10) - 3);

  // Sweep head while streaming
  if (S.streaming && S.streamTarget === 'overview' && d.f.length > 0) {
    drawSweepHead(ctx, X(d.f[d.f.length - 1]), m, ph, PALETTE.s11);
  }

  // S11 curve colored by match quality (green <= -10, amber -6..-10, red > -6)
  drawColorCodedS11(ctx, d, X, Y, 2.2);

  // Soft drag selection box
  if (S.drag && S.drag.sel === '#cvOV') {
    const x0 = Math.max(m.l, Math.min(S.drag.x0, S.drag.x1));
    const x1 = Math.min(m.l + pw, Math.max(S.drag.x0, S.drag.x1));
    ctx.fillStyle = 'rgba(2,132,199,0.16)';
    ctx.fillRect(x0, m.t, x1 - x0, ph);
    ctx.strokeStyle = PALETTE.s11;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0, m.t, x1 - x0, ph);
  }

  drawGridBox(ctx, m, pw, ph);
  return { m, pw, ph };
}

function drawAntennaTestChart(cv, S, zones, modeId) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.testD) {
    return emptyPlot(ctx, w, h, 'Ready to test your antenna', 'Click "Run Test" above (or pick a sub-band) to measure');
  }
  const m = { l: 54, r: 50, t: 36, b: 30 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const d = S.testD;
  const rng = S.testRange;
  const dbBot = Math.min(-35, Math.floor(d.minDb - 3));
  const dbTop = Math.max(3, Math.ceil(d.maxDb + 1));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;
  const YV = v => m.t + (1 - (Math.min(v, 10) - 1) / 9) * ph;

  // Color-coded target zones with staggered top labels
  let rowEnd = [-999, -999];
  for (const z of (zones || [])) {
    const x0 = Math.max(m.l, X(z.startHz));
    const x1 = Math.min(m.l + pw, X(z.stopHz));
    if (x1 <= m.l || x0 >= m.l + pw) continue;
    const zw = Math.max(4, x1 - x0);
    ctx.fillStyle = z.fill || 'rgba(2,132,199,0.12)';
    ctx.fillRect(x0, m.t, zw, ph);

    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = z.stroke || '#0284C7';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (X(z.startHz) >= m.l && X(z.startHz) <= m.l + pw) { ctx.moveTo(x0, m.t); ctx.lineTo(x0, m.t + ph); }
    if (X(z.stopHz) >= m.l && X(z.stopHz) <= m.l + pw) { ctx.moveTo(x0 + zw, m.t); ctx.lineTo(x0 + zw, m.t + ph); }
    ctx.stroke();
    ctx.restore();

    if (z.pinHz && z.pinHz >= rng.a && z.pinHz <= rng.b) {
      const px = X(z.pinHz);
      ctx.save();
      ctx.strokeStyle = z.stroke || '#0284C7';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(px, m.t); ctx.lineTo(px, m.t + ph); ctx.stroke();
      ctx.restore();
    }

    ctx.font = '700 10px Inter, "Segoe UI", sans-serif';
    const lw = ctx.measureText(z.label).width + 10;
    const cx = Math.max(m.l + lw / 2, Math.min(m.l + pw - lw / 2, x0 + zw / 2));
    const row = (cx - lw / 2 > rowEnd[0] + 4) ? 0 : 1;
    if (cx - lw / 2 > rowEnd[row] + 4) {
      const ly = row === 0 ? m.t - 16 : m.t - 32;
      ctx.fillStyle = z.fill || 'rgba(2,132,199,0.15)';
      ctx.strokeStyle = z.stroke || '#0284C7';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(cx - lw / 2, ly, lw, 14, 5);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#0C1930';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(z.label, cx, ly + 7);
      rowEnd[row] = cx + lw / 2;
    }
  }

  // Wi-Fi Ch 1 / 6 / 11 subtle ticks if in wifi mode
  if (modeId === 'wifi') {
    for (const [ch, cf] of [['Ch1', 2412e6], ['Ch6', 2437e6], ['Ch11', 2462e6]]) {
      if (cf >= rng.a && cf <= rng.b) {
        const px = X(cf);
        ctx.save(); ctx.setLineDash([2, 3]); ctx.strokeStyle = 'rgba(2,132,199,0.45)';
        ctx.beginPath(); ctx.moveTo(px, m.t); ctx.lineTo(px, m.t + ph); ctx.stroke(); ctx.restore();
        ctx.fillStyle = '#0369A1'; ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(ch, px, m.t + 4);
      }
    }
  }

  // Grid
  ctx.lineWidth = 1;
  for (const v of niceTicks(dbBot, dbTop, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 7, Y(v));
  }
  for (const f of xTicks(rng, 8)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 7);
  }

  // -6 dB usable threshold + -10 dB good match threshold
  if (dbBot <= -6 && dbTop >= -6) {
    ctx.save(); ctx.setLineDash([2, 4]); ctx.strokeStyle = 'rgba(202,108,4,0.38)';
    ctx.beginPath(); ctx.moveTo(m.l, Y(-6)); ctx.lineTo(w - m.r, Y(-6)); ctx.stroke(); ctx.restore();
    ctx.fillStyle = PALETTE.warn; ctx.font = '600 9px Inter, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('−6 dB USABLE (VSWR ≤ 3.0)', m.l + 6, Y(-6) - 2);
  }
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(13,158,98,0.58)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(-10)); ctx.lineTo(w - m.r, Y(-10)); ctx.stroke(); ctx.restore();
  ctx.fillStyle = PALETTE.good; ctx.font = '700 9.5px Inter, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('−10 dB GOOD MATCH (VSWR ≤ 2.0)', m.l + 6, Y(-10) - 3);

  // Phosphor trails in live mode
  if (S.testTrails && S.testTrails.length) {
    for (let t = 0; t < S.testTrails.length; t++) {
      const tr = S.testTrails[t];
      const alpha = 0.12 + 0.12 * ((t + 1) / S.testTrails.length);
      ctx.strokeStyle = `rgba(2,132,199,${alpha.toFixed(2)})`;
      ctx.lineWidth = 1.2; ctx.beginPath();
      let st = false;
      for (let i = 0; i < tr.f.length; i++) {
        if (tr.f[i] < rng.a || tr.f[i] > rng.b) continue;
        const x = X(tr.f[i]), y = Y(tr.s11db[i]);
        st ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), st = true);
      }
      ctx.stroke();
    }
  }

  // VSWR curve + right axis
  ctx.strokeStyle = 'rgba(217,104,0,0.45)'; ctx.lineWidth = 1.2; ctx.beginPath();
  for (let i = 0; i < d.f.length; i++) {
    const x = X(d.f[i]), y = YV(d.vswr[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = PALETTE.vswr; ctx.font = '10.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const v of [1, 2, 5, 10]) ctx.fillText(String(v), w - m.r + 7, YV(v));

  if (S.streaming && S.streamTarget === 'test' && d.f.length > 0) {
    drawSweepHead(ctx, X(d.f[d.f.length - 1]), m, ph, PALETTE.s11);
  }

  // Pinned reference trace (bare vs enclosure / ground plane)
  if (S.testRefD) {
    ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(71,85,105,0.65)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    let st = false;
    for (let i = 0; i < S.testRefD.f.length; i++) {
      if (S.testRefD.f[i] < rng.a || S.testRefD.f[i] > rng.b) continue;
      const x = X(S.testRefD.f[i]), y = Y(S.testRefD.s11db[i]);
      st ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), st = true);
    }
    ctx.stroke(); ctx.restore();
  }

  // Color-coded S11 main curve (Green <= -10 dB, Amber -6..-10 dB, Red > -6 dB)
  drawColorCodedS11(ctx, d, X, Y, 2.6);

  // Subtle inline quality legend (bottom-left inside plot)
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  const ly = m.t + ph - 6;
  ctx.fillStyle = PALETTE.good; ctx.fillText('● Good ≤−10 dB', m.l + 8, ly);
  ctx.fillStyle = PALETTE.warn; ctx.fillText('● Usable −6..−10', m.l + 104, ly);
  ctx.fillStyle = PALETTE.bad;  ctx.fillText('● Poor >−6', m.l + 204, ly);

  // Drag box
  if (S.drag && S.drag.sel === '#cvTest') {
    const x0 = Math.max(m.l, Math.min(S.drag.x0, S.drag.x1));
    const x1 = Math.min(m.l + pw, Math.max(S.drag.x0, S.drag.x1));
    ctx.fillStyle = 'rgba(2,132,199,0.16)'; ctx.fillRect(x0, m.t, x1 - x0, ph);
    ctx.strokeStyle = PALETTE.s11; ctx.lineWidth = 1.5; ctx.strokeRect(x0, m.t, x1 - x0, ph);
  }

  // Marker
  if (S.testMarkerHz != null) {
    const i = nearestIdx(d, S.testMarkerHz);
    const x = X(d.f[i]);
    if (x >= m.l && x <= m.l + pw) {
      ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(12,25,48,0.35)';
      ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke(); ctx.restore();
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PALETTE.ink; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(x, Y(d.s11db[i]), 4.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

function drawDetailRLChart(cv, S, targetBand) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d) return emptyPlot(ctx, w, h, 'No detail sweep yet', 'Click Sweep Detail, pick a preset, or drag on Full Scan');
  const m = { l: 54, r: 50, t: 18, b: 30 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const d = S.d;
  const rng = S.range;
  const dbBot = Math.min(-35, Math.floor(d.minDb - 3));
  const dbTop = Math.max(3, Math.ceil(d.maxDb + 1));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;
  const YV = v => m.t + (1 - (Math.min(v, 10) - 1) / 9) * ph;

  // Target band shading
  if (targetBand) {
    const x0 = Math.max(m.l, X(targetBand.startHz));
    const x1 = Math.min(m.l + pw, X(targetBand.stopHz));
    if (x1 > m.l && x0 < m.l + pw) {
      ctx.fillStyle = 'rgba(13,158,98,0.10)';
      ctx.fillRect(x0, m.t, Math.max(3, x1 - x0), ph);
      ctx.fillStyle = '#0B7A4B'; ctx.font = '600 9.5px Inter, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(targetBand.label, (x0 + Math.max(x0 + 3, x1)) / 2, m.t + 4);
    }
  }

  // Grid
  ctx.lineWidth = 1;
  for (const v of niceTicks(dbBot, dbTop, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 7, Y(v));
  }
  for (const f of xTicks(rng, 8)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 7);
  }

  // Hardware switches
  for (const fs of SWITCH_HZ) {
    if (fs > rng.a && fs < rng.b) {
      ctx.save(); ctx.setLineDash([2, 3]); ctx.strokeStyle = '#94A3B8';
      ctx.beginPath(); ctx.moveTo(X(fs), m.t); ctx.lineTo(X(fs), m.t + ph); ctx.stroke(); ctx.restore();
      ctx.fillStyle = PALETTE.faint; ctx.font = '9.5px Inter, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('hw switch', X(fs) + 4, m.t + 3);
    }
  }

  // 0 dB & -10 dB refs
  if (dbTop > 0.2) {
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(202,108,4,0.55)';
    ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();
  }
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(220,38,38,0.55)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(-10)); ctx.lineTo(w - m.r, Y(-10)); ctx.stroke(); ctx.restore();
  ctx.fillStyle = PALETTE.bad; ctx.font = '600 9.5px Inter, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('S11 −10 dB (VSWR 2.0)', m.l + 6, Y(-10) - 3);

  // Phosphor trails (last 3 sweeps in Live mode)
  if (S.trails && S.trails.length) {
    for (let t = 0; t < S.trails.length; t++) {
      const tr = S.trails[t];
      const alpha = 0.10 + 0.10 * ((t + 1) / S.trails.length);
      ctx.strokeStyle = `rgba(2,132,199,${alpha.toFixed(2)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < tr.f.length; i++) {
        if (tr.f[i] < rng.a || tr.f[i] > rng.b) continue;
        const x = X(tr.f[i]), y = Y(tr.s11db[i]);
        started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true);
      }
      ctx.stroke();
    }
  }

  // Raw bench trace behind Time-Domain Gate
  if (S.tdGateOn && S.tdGateRawD && S.tdGateRawD.f && S.tdGateRawD.f.length > 1) {
    ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(100,116,139,0.50)'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < S.tdGateRawD.f.length; i++) {
      if (S.tdGateRawD.f[i] < rng.a || S.tdGateRawD.f[i] > rng.b) continue;
      const x = X(S.tdGateRawD.f[i]), y = Y(S.tdGateRawD.s11db[i]);
      started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true);
    }
    ctx.stroke(); ctx.restore();
  }

  // Reference trace overlay
  if (S.refD) {
    ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = PALETTE.ref; ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < S.refD.f.length; i++) {
      if (S.refD.f[i] < rng.a || S.refD.f[i] > rng.b) continue;
      const x = X(S.refD.f[i]), y = Y(S.refD.s11db[i]);
      started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true);
    }
    ctx.stroke(); ctx.restore();
  }

  // VSWR curve + right axis
  ctx.strokeStyle = 'rgba(217,104,0,0.60)'; ctx.lineWidth = 1.25; ctx.beginPath();
  for (let i = 0; i < d.f.length; i++) {
    const x = X(d.f[i]), y = YV(d.vswr[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = PALETTE.vswr; ctx.font = '10.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const v of [1, 2, 5, 10]) ctx.fillText(String(v), w - m.r + 7, YV(v));

  // Sweep head while streaming
  if (S.streaming && S.streamTarget === 'detail' && d.f.length > 0) {
    drawSweepHead(ctx, X(d.f[d.f.length - 1]), m, ph, PALETTE.s11);
  }

  // Color-coded S11 main curve
  drawColorCodedS11(ctx, d, X, Y, 2.3);

  // Matching-network simulation overlay (dashed violet)
  if (S.simD && S.simD.f && S.simD.f.length > 1) {
    ctx.save();
    ctx.beginPath(); ctx.rect(m.l, m.t, pw, ph); ctx.clip();
    ctx.setLineDash([6, 4]); ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < S.simD.f.length; i++) {
      if (S.simD.f[i] < rng.a || S.simD.f[i] > rng.b) continue;
      const x = X(S.simD.f[i]), y = Y(S.simD.s11db[i]);
      started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true);
    }
    ctx.stroke(); ctx.restore();
  }

  // S21 if thru signal exists
  if (Math.max(...d.s21db) > -40) {
    ctx.strokeStyle = PALETTE.s21; ctx.lineWidth = 1.4; ctx.beginPath();
    for (let i = 0; i < d.f.length; i++) {
      const x = X(d.f[i]), y = Y(d.s21db[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  }

  // Legend
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.good; ctx.fillText('● Good ≤−10', m.l + 6, m.t + 4);
  ctx.fillStyle = PALETTE.warn; ctx.fillText('● Usable −6..−10', m.l + 86, m.t + 4);
  ctx.fillStyle = PALETTE.bad;  ctx.fillText('● Poor >−6', m.l + 186, m.t + 4);
  ctx.fillStyle = PALETTE.vswr; ctx.fillText('● VSWR', m.l + 256, m.t + 4);
  if (S.refD) { ctx.fillStyle = PALETTE.ref; ctx.fillText('┈ Ref', m.l + 308, m.t + 4); }
  if (S.simD) { ctx.fillStyle = '#6D28D9'; ctx.fillText('┈ Match Sim', m.l + (S.refD ? 352 : 336), m.t + 4); }
  if (S.tdGateOn && S.tdGateRawD) { ctx.fillStyle = '#64748B'; ctx.fillText('┈ Raw Bench', m.l + (S.simD ? 426 : (S.refD ? 352 : 308)), m.t + 4); }

  // Drag box
  if (S.drag && S.drag.sel === '#cvRL') {
    const x0 = Math.max(m.l, Math.min(S.drag.x0, S.drag.x1));
    const x1 = Math.min(m.l + pw, Math.max(S.drag.x0, S.drag.x1));
    ctx.fillStyle = 'rgba(2,132,199,0.16)'; ctx.fillRect(x0, m.t, x1 - x0, ph);
    ctx.strokeStyle = PALETTE.s11; ctx.lineWidth = 1.4; ctx.strokeRect(x0, m.t, x1 - x0, ph);
  }

  // Shared marker
  if (S.markerHz != null) {
    const i = nearestIdx(d, S.markerHz);
    const x = X(d.f[i]);
    if (x >= m.l && x <= m.l + pw) {
      ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(12,25,48,0.35)';
      ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke(); ctx.restore();
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PALETTE.s11; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(x, Y(d.s11db[i]), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

function drawSmithChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d) return emptyPlot(ctx, w, h, 'No data yet', 'Run a sweep in Full Scan or Tune');
  const cx = w / 2, cy = h / 2 + 4;
  const r = Math.min(w, h) / 2 - 28;

  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#F8FAFD';
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

  ctx.strokeStyle = S.phaseOK ? '#CFDCEB' : '#E5EDF6';
  ctx.lineWidth = 1;
  for (const rr of [0.2, 0.5, 1, 2, 5]) {
    const cr = rr / (1 + rr), rad = 1 / (1 + rr);
    ctx.beginPath(); ctx.arc(cx + cr * r, cy, rad * r, 0, Math.PI * 2); ctx.stroke();
  }
  for (const xx of [0.2, 0.5, 1, 2, 5]) {
    for (const sgn of [1, -1]) {
      const rad = 1 / xx;
      ctx.beginPath(); ctx.arc(cx + r, cy - sgn * rad * r, rad * r, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.strokeStyle = '#9FB3C8';
  ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.stroke();

  if (S.phaseOK) {
    // VSWR 2 circle
    ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(220,38,38,0.45)';
    ctx.beginPath(); ctx.arc(cx, cy, r / 3, 0, Math.PI * 2); ctx.stroke(); ctx.restore();

    if (S.refData) {
      ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = PALETTE.ref; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < S.refData.points.length; i++) {
        const p = S.refData.points[i];
        const x = cx + p.s11r * r, y = cy - p.s11i * r;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke(); ctx.restore();
    }
    ctx.strokeStyle = PALETTE.s11; ctx.lineWidth = 2.1; ctx.beginPath();
    for (let i = 0; i < S.data.points.length; i++) {
      const p = S.data.points[i];
      const x = cx + p.s11r * r, y = cy - p.s11i * r;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();

    // Simulated matching-network trajectory (dashed violet)
    if (S.simPoints && S.simPoints.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 4]); ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < S.simPoints.length; i++) {
        const p = S.simPoints[i];
        const x = cx + p.s11r * r, y = cy - p.s11i * r;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
      if (S.markerHz != null) {
        let bi = 0, bd = Infinity;
        for (let i = 0; i < S.simPoints.length; i++) {
          const df = Math.abs(S.simPoints[i].f - S.markerHz);
          if (df < bd) { bd = df; bi = i; }
        }
        const sp = S.simPoints[bi];
        let mx = sp.s11r, my = sp.s11i;
        const mg = Math.hypot(mx, my);
        if (mg > 1) { mx /= mg; my /= mg; }
        ctx.setLineDash([]);
        ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(cx + mx * r, cy - my * r, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }
  ctx.restore();

  ctx.strokeStyle = '#9FB3C8'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();

  // Draw marker outside clip so |Gamma| >= 1 (uncalibrated) stays cleanly visible on the rim
  if (S.phaseOK && S.markerHz != null) {
    const p = S.data.points[nearestIdx(S.d, S.markerHz)];
    let mx = p.s11r, my = p.s11i;
    const mg = Math.hypot(mx, my);
    if (mg > 1) { mx /= mg; my /= mg; }
    ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PALETTE.ink; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(cx + mx * r, cy - my * r, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  if (S.phaseOK) {
    ctx.fillStyle = PALETTE.faint; ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('0 Ω', cx - r - 14, cy);
    ctx.fillText('∞', cx + r + 10, cy);
    ctx.fillText('+jX', cx, cy - r - 10);
    ctx.fillText('−jX', cx, cy + r + 11);
  } else {
    ctx.fillStyle = PALETTE.warn; ctx.font = '600 12.5px Inter, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('S11 phase is noisy on this sweep', cx, cy - 8);
    ctx.fillStyle = PALETTE.faint; ctx.font = '11px Inter, sans-serif';
    ctx.fillText('Magnitude charts remain valid.', cx, cy + 10);
  }
}

function drawGammaChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d) return emptyPlot(ctx, w, h, 'No data yet');
  const m = { l: 48, r: 44, t: 14, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const d = S.d, rng = S.range;
  const mlMax = 10;
  const gTop = Math.max(0.15, Math.min(1.5, Math.max(...d.gamma) * 1.15));
  const X = xMapper(rng, m.l, pw);
  const Y = g => m.t + (1 - Math.min(g, gTop) / gTop) * ph;
  const YM = v => m.t + (1 - Math.min(v, mlMax) / mlMax) * ph;

  ctx.lineWidth = 1;
  for (const v of [0, 0.25, 0.5, 0.75, 1].map(k => k * gTop)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(v < 0.1 ? 3 : 2), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  if (gTop > 0.34) {
    ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(220,38,38,0.45)';
    ctx.beginPath(); ctx.moveTo(m.l, Y(1 / 3)); ctx.lineTo(w - m.r, Y(1 / 3)); ctx.stroke(); ctx.restore();
  }
  const trace = (arr, color, yfn) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const x = X(d.f[i]), y = yfn(arr[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  };
  trace(d.mm, PALETTE.mm, YM);
  trace(d.gamma, PALETTE.gamma, Y);
  ctx.fillStyle = PALETTE.mm; ctx.font = '10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const v of [0, 3, 6, 10]) ctx.fillText(String(v), w - m.r + 6, YM(v));
  ctx.font = '600 10px Inter, sans-serif'; ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.gamma; ctx.fillText('● |Γ|', m.l + 6, m.t + 3);
  ctx.fillStyle = PALETTE.mm; ctx.fillText('● Mismatch dB', m.l + 44, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

function drawRXChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const m = { l: 48, r: 16, t: 14, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const d = S.d, rng = S.range;
  const clampZ = v => Math.max(-250, Math.min(250, v));
  const lo = Math.min(-100, ...d.X.map(clampZ), ...d.R.map(clampZ));
  const hi = Math.max(150, ...d.X.map(clampZ), ...d.R.map(clampZ));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampZ(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  // 50 ohm & 0 ohm ref lines
  ctx.save(); ctx.setLineDash([4, 3]);
  ctx.strokeStyle = 'rgba(2,132,199,0.35)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(50)); ctx.lineTo(w - m.r, Y(50)); ctx.stroke();
  ctx.strokeStyle = 'rgba(13,158,98,0.35)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke();
  ctx.restore();

  const trace = (arr, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const x = X(d.f[i]), y = Y(arr[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  };
  trace(d.R, PALETTE.R);
  trace(d.X, PALETTE.X);
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.R; ctx.fillText('● R (Ω)', m.l + 6, m.t + 3);
  ctx.fillStyle = PALETTE.X; ctx.fillText('● X (Ω)', m.l + 56, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

function drawCompareChart(cv, snaps) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!snaps.length) return emptyPlot(ctx, w, h, 'No snapshots saved yet', 'Click "+ Save Snapshot" (or press S) on any sweep to compare');
  const m = { l: 52, r: 20, t: 18, b: 30 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const a = Math.min(...snaps.map(s => s.d.f[0]));
  const b = Math.max(...snaps.map(s => s.d.f[s.d.f.length - 1]));
  const rng = { a, b, log: a > 0 && b / a > 8 };
  const dbTop = Math.max(3, Math.ceil(Math.max(...snaps.map(s => s.d.maxDb)) + 1));
  const dbBot = Math.min(-35, Math.floor(Math.min(...snaps.map(s => s.d.minDb)) - 3));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;

  for (const v of niceTicks(dbBot, dbTop, 6)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 7, Y(v));
  }
  for (const f of xTicks(rng, 9)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 7);
  }
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(220,38,38,0.5)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(-10)); ctx.lineTo(w - m.r, Y(-10)); ctx.stroke(); ctx.restore();

  let lx = m.l + 8;
  ctx.font = '600 11px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  for (const s of snaps) {
    ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i < s.d.f.length; i++) {
      const x = X(s.d.f[i]), y = Y(s.d.s11db[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = s.color;
    ctx.fillText(`● ${s.name}`, lx, m.t + 5);
    lx += ctx.measureText(`● ${s.name}`).width + 16;
  }
  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

/* ---------- L-network 50 ohm matching helper ---------- */
function calcLMatch(R, X, freqHz, Z0 = 50) {
  if (!(R > 0.5) || !isFinite(X) || !(freqHz > 0)) return null;
  const w = 2 * Math.PI * freqHz;
  const fmtComp = react => {
    if (react > 0) {
      const L = react / w;
      if (L >= 1e-6) return `${(L * 1e6).toFixed(2)} µH`;
      return `${(L * 1e9).toFixed(2)} nH`;
    } else {
      const C = -1 / (w * react);
      if (C >= 1e-9) return `${(C * 1e9).toFixed(2)} nF`;
      return `${(C * 1e12).toFixed(2)} pF`;
    }
  };
  if (Math.abs(R - Z0) < 3 && Math.abs(X) < 5) {
    return { alreadyMatched: true, note: 'Already close to 50 Ω — no matching network needed.' };
  }
  const out = [];
  if (R < Z0) {
    const Q = Math.sqrt(Z0 / R - 1);
    const Xs1 = Q * R - X;
    const Xp1 = -Z0 / Q;
    out.push({ topo: 'Series → Shunt (A)', ser: Xs1, shu: Xp1, serLbl: Xs1 >= 0 ? 'Series L' : 'Series C', shuLbl: Xp1 >= 0 ? 'Shunt L' : 'Shunt C', serVal: fmtComp(Xs1), shuVal: fmtComp(Xp1) });
    const Xs2 = -Q * R - X;
    const Xp2 = Z0 / Q;
    out.push({ topo: 'Series → Shunt (B)', ser: Xs2, shu: Xp2, serLbl: Xs2 >= 0 ? 'Series L' : 'Series C', shuLbl: Xp2 >= 0 ? 'Shunt L' : 'Shunt C', serVal: fmtComp(Xs2), shuVal: fmtComp(Xp2) });
  } else {
    const G = R / (R * R + X * X);
    const B = -X / (R * R + X * X);
    const rp = 1 / G;
    if (rp >= Z0) {
      const Q = Math.sqrt(rp / Z0 - 1);
      const Bp1 = Q / rp - B;
      const Xp1 = -1 / Bp1;
      const Xs1 = Q * Z0;
      out.push({ topo: 'Shunt → Series (A)', ser: Xs1, shu: Xp1, serLbl: Xs1 >= 0 ? 'Series L' : 'Series C', shuLbl: Xp1 >= 0 ? 'Shunt L' : 'Shunt C', serVal: fmtComp(Xs1), shuVal: fmtComp(Xp1) });
      const Bp2 = -Q / rp - B;
      const Xp2 = -1 / Bp2;
      const Xs2 = -Q * Z0;
      out.push({ topo: 'Shunt → Series (B)', ser: Xs2, shu: Xp2, serLbl: Xs2 >= 0 ? 'Series L' : 'Series C', shuLbl: Xp2 >= 0 ? 'Shunt L' : 'Shunt C', serVal: fmtComp(Xs2), shuVal: fmtComp(Xp2) });
    }
  }
  return out.length ? { alreadyMatched: false, solutions: out } : null;
}

/* ---------- Live mini sparkline inside #sweepModal ---------- */
function drawSweepSparkline(cv, points, startHz, stopHz, spacing) {
  if (!cv) return;
  const { ctx, w, h } = frameCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  if (!points || points.length < 2) {
    ctx.fillStyle = PALETTE.faint;
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Streaming USB samples…', w / 2, h / 2);
    return;
  }
  const pad = { l: 6, r: 6, t: 8, b: 8 };
  const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
  const d = derive({ points });
  const rng = { a: startHz || d.f[0], b: stopHz || d.f[d.f.length - 1], log: spacing === 'log' };
  const dbBot = Math.min(-30, Math.floor(d.minDb - 2));
  const dbTop = Math.max(2, Math.ceil(d.maxDb + 1));
  const X = xMapper(rng, pad.l, pw);
  const Y = v => pad.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;

  // -10 dB reference
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = 'rgba(13,158,98,0.45)';
  ctx.beginPath();
  ctx.moveTo(pad.l, Y(-10));
  ctx.lineTo(w - pad.r, Y(-10));
  ctx.stroke();
  ctx.restore();

  drawColorCodedS11(ctx, d, X, Y, 2);
  const lx = X(d.f[d.f.length - 1]);
  const ly = Y(d.s11db[d.s11db.length - 1]);
  ctx.fillStyle = 'rgba(0,111,255,0.2)';
  ctx.beginPath(); ctx.arc(lx, ly, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = PALETTE.s11;
  ctx.beginPath(); ctx.arc(lx, ly, 3, 0, Math.PI * 2); ctx.fill();
}

/* ---------- TDR / Distance-to-Fault chart ---------- */
function drawTDRChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  const t = S.tdr;
  if (!t || !t.dist || t.dist.length < 2) {
    return emptyPlot(ctx, w, h, 'No TDR sweep yet', 'Pick a coax preset and click "Run TDR Sweep" (50 MHz – 4.4 GHz linear)');
  }
  const m = { l: 54, r: 20, t: 30, b: 36 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const n = t.dist.length;
  const xMax = t.dist[n - 1] || 1;
  const X = dist => m.l + (dist / xMax) * pw;
  let maxDb = -999, minDb = 999;
  for (let i = 0; i < n; i++) {
    if (t.db[i] > maxDb) maxDb = t.db[i];
    if (t.db[i] < minDb) minDb = t.db[i];
  }
  const dbTop = Math.max(0, Math.ceil(maxDb + 3));
  const dbBot = Math.min(-40, Math.max(-90, Math.floor(minDb - 4)));
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;

  // Grid
  ctx.lineWidth = 1;
  for (const v of niceTicks(dbBot, dbTop, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 7, Y(v));
  }
  for (const d of niceTicks(0, xMax, 8)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(d), m.t); ctx.lineTo(X(d), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(d >= 10 ? d.toFixed(0) : d.toFixed(d < 1 ? 2 : 1), X(d), m.t + ph + 7);
  }
  ctx.fillStyle = PALETTE.faint; ctx.font = '600 10px Inter, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText('Distance (m)', m.l + pw / 2, h - 2);

  // Reflection magnitude curve
  ctx.strokeStyle = PALETTE.s11; ctx.lineWidth = 2; ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = X(t.dist[i]), y = Y(t.db[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  // Peak fault markers
  if (t.peaks && t.peaks.length) {
    ctx.font = '700 10px Inter, sans-serif';
    t.peaks.forEach((pk, idx) => {
      const x = X(pk.distM);
      if (x < m.l || x > m.l + pw) return;
      ctx.save();
      ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(220,38,38,0.65)'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PALETTE.danger; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(x, Y(pk.db), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const label = `#${idx + 1} ${pk.distM.toFixed(2)} m`;
      const tw = ctx.measureText(label).width + 8;
      const lx = Math.max(m.l + 2, Math.min(m.l + pw - tw - 2, x - tw / 2));
      const ly = m.t + 4 + (idx % 2) * 15;
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.strokeStyle = 'rgba(220,38,38,0.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(lx, ly, tw, 14, 4); ctx.fill(); ctx.stroke();
      ctx.fillStyle = PALETTE.danger; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 4, ly + 7);
    });
  }

  // Legend
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.s11; ctx.fillText('● |Γ| (dB) · Windowed IFFT', m.l + 6, m.t - 20);
  ctx.fillStyle = PALETTE.faint; ctx.textAlign = 'right';
  ctx.fillText(`Vf ${t.vf} · dRes ${t.dRes.toFixed(2)} m · max ${t.dMax.toFixed(1)} m`, m.l + pw - 6, m.t - 20);

  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Port 2 S21 plotter ---------- */
function drawS21Chart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.s21D || !S.s21D.f.length) {
    return emptyPlot(ctx, w, h, 'No S21 sweep yet', 'Connect a jumper CH0 → CH1, calibrate THRU, then click "Run S21 Sweep"');
  }
  const d = S.s21D;
  const rng = { a: d.f[0], b: d.f[d.f.length - 1], log: d.f[0] > 0 && d.f[d.f.length - 1] / d.f[0] > 8 };
  const m = { l: 54, r: 22, t: 30, b: 32 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  let maxS = -999, minS = 999;
  for (let i = 0; i < d.s21db.length; i++) {
    if (d.s21db[i] > maxS) maxS = d.s21db[i];
    if (d.s21db[i] < minS) minS = d.s21db[i];
  }
  const dbTop = Math.max(3, Math.ceil(maxS + 2));
  const dbBot = Math.min(-40, Math.floor(minS - 4));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;

  ctx.lineWidth = 1;
  for (const v of niceTicks(dbBot, dbTop, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 7, Y(v));
  }
  for (const f of xTicks(rng, 8)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 7);
  }

  // -3 dB passband reference line
  ctx.save();
  ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(13,158,98,0.6)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(m.l, Y(-3)); ctx.lineTo(w - m.r, Y(-3)); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = PALETTE.live || '#0D9E62'; ctx.font = '600 9.5px Inter, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('−3 dB passband', m.l + 6, Y(-3) - 3);

  // Optional S11 trace (dashed brand blue)
  if (S.s21ShowS11) {
    ctx.save();
    ctx.setLineDash([5, 4]); ctx.strokeStyle = PALETTE.s11; ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < d.f.length; i++) {
      const x = X(d.f[i]), y = Y(d.s11db[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke(); ctx.restore();
  }

  // Primary S21 trace
  ctx.strokeStyle = PALETTE.s21; ctx.lineWidth = 2.2; ctx.beginPath();
  for (let i = 0; i < d.f.length; i++) {
    const x = X(d.f[i]), y = Y(d.s21db[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  // Marker
  if (S.s21MarkerHz != null && S.s21MarkerHz >= rng.a && S.s21MarkerHz <= rng.b) {
    const x = X(S.s21MarkerHz);
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(12,25,48,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke(); ctx.restore();
    const i = nearestIdx(d, S.s21MarkerHz);
    ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PALETTE.s21; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(x, Y(d.s21db[i]), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  // Legend
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.s21; ctx.fillText('● S21 (dB)', m.l + 6, m.t - 20);
  if (S.s21ShowS11) { ctx.fillStyle = PALETTE.s11; ctx.fillText('┈ S11 (dB)', m.l + 80, m.t - 20); }
  ctx.fillStyle = PALETTE.faint; ctx.textAlign = 'right';
  const thruTag = (S.cal && S.cal.hasThru) || (S.s21Data && S.s21Data.thruCal) ? 'THRU normalized' : 'raw (uncalibrated THRU)';
  ctx.fillText(thruTag, m.l + pw - 6, m.t - 20);

  drawGridBox(ctx, m, pw, ph);
}

/* ---------- Group Delay (ns vs Freq) ---------- */
function drawGroupDelayChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.d || !S.phaseOK || !S.data) return emptyPlot(ctx, w, h, S.d ? 'Hidden (phase noisy)' : 'No data yet');
  const gd = computeGroupDelay(S.data, 's11');
  if (!gd || !gd.f.length) return emptyPlot(ctx, w, h, 'Not enough points');
  const m = { l: 48, r: 16, t: 16, b: 24 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const rng = S.range;
  const clampGd = v => Math.max(-20, Math.min(80, v));
  const vals = gd.gdNs.map(clampGd);
  const lo = Math.min(-2, Math.floor(Math.min(...vals) - 1));
  const hi = Math.max(8, Math.ceil(Math.max(...vals) + 2));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (clampGd(v) - lo) / (hi - lo)) * ph;

  for (const v of niceTicks(lo, hi, 5)) {
    ctx.strokeStyle = PALETTE.grid; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(0), m.l - 6, Y(v));
  }
  for (const f of xTicks(rng, 6)) {
    ctx.strokeStyle = PALETTE.grid;
    ctx.beginPath(); ctx.moveTo(X(f), m.t); ctx.lineTo(X(f), m.t + ph); ctx.stroke();
    ctx.fillStyle = PALETTE.axis; ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(hz(f), X(f), m.t + ph + 5);
  }
  ctx.save(); ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.4)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(0)); ctx.lineTo(w - m.r, Y(0)); ctx.stroke(); ctx.restore();

  ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 1.8; ctx.beginPath();
  for (let i = 0; i < gd.f.length; i++) {
    const x = X(gd.f[i]), y = Y(gd.gdNs[i]);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  if (S.markerHz != null) {
    const idx = nearestIdx(S.d, S.markerHz);
    const mx = X(gd.f[idx]), my = Y(gd.gdNs[idx]);
    if (mx >= m.l && mx <= m.l + pw) {
      ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = '#6D28D9'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#6D28D9';
  ctx.fillText(`● Group Delay (ns) · Peak ${gd.peakGdNs.toFixed(1)} ns @ ${hz(gd.peakFreqHz)}`, m.l + 6, m.t + 3);
  drawGridBox(ctx, m, pw, ph);
}
