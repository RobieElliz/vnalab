'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Batch Antenna QC Screener
 * Spec templates, pass/fail evaluation, audio verdict tones and live QC chart.
 */

const QC_TEMPLATES = [
  {
    id: 'as923', label: 'Cubicore AS923-3 PH LoRa',
    startHz: 900e6, stopHz: 940e6, points: 201, spacing: 'lin',
    bands: [{ label: 'AS923 915–928', startHz: 915e6, stopHz: 928e6, thresholdDb: -10, altBestDb: -12, altWorstDb: -8 }]
  },
  {
    id: 'lora433', label: '433 MHz LoRa',
    startHz: 410e6, stopHz: 455e6, points: 201, spacing: 'lin',
    bands: [{ label: '433 ISM', startHz: 433.05e6, stopHz: 434.79e6, thresholdDb: -10 }]
  },
  {
    id: 'ph_lte', label: 'PH LTE (B28+B3+B1)',
    startHz: 650e6, stopHz: 2750e6, points: 300, spacing: 'log',
    bands: [
      { label: 'B28', startHz: 703e6, stopHz: 803e6, thresholdDb: -8 },
      { label: 'B3', startHz: 1710e6, stopHz: 1880e6, thresholdDb: -10 },
      { label: 'B1', startHz: 1920e6, stopHz: 2170e6, thresholdDb: -8 }
    ]
  },
  {
    id: 'wifi24', label: 'Wi-Fi / BLE 2.4G',
    startHz: 2340e6, stopHz: 2540e6, points: 201, spacing: 'lin',
    bands: [{ label: '2.4G ISM', startHz: 2400e6, stopHz: 2483.5e6, thresholdDb: -10 }]
  },
  {
    id: 'gnss', label: 'GNSS L1',
    startHz: 1540e6, stopHz: 1620e6, points: 201, spacing: 'lin',
    bands: [{ label: 'GPS L1', startHz: 1573e6, stopHz: 1577.5e6, thresholdDb: -10 }]
  },
  {
    id: 'custom', label: 'Custom Spec', custom: true,
    startHz: 900e6, stopHz: 940e6, points: 201, spacing: 'lin', bands: []
  }
];

function qcTemplateById(id) {
  return QC_TEMPLATES.find(t => t.id === id) || QC_TEMPLATES[0];
}

/* Resolve the active template (optionally with custom user spec). */
function resolveQcSpec(templateId, custom) {
  const tpl = qcTemplateById(templateId);
  if (!tpl.custom) return tpl;
  const startHz = (custom && custom.startHz > 0) ? custom.startHz : 900e6;
  const stopHz = (custom && custom.stopHz > startHz) ? custom.stopHz : Math.max(startHz + 1e6, 940e6);
  const thr = (custom && isFinite(custom.thresholdDb)) ? custom.thresholdDb : -10;
  return Object.assign({}, tpl, {
    startHz,
    stopHz,
    points: (custom && custom.points) || 201,
    spacing: 'lin',
    bands: [{ label: 'Custom', startHz, stopHz, thresholdDb: thr }]
  });
}

/* Evaluate a derived trace against a spec (template object with .bands). */
function evaluateQcSpec(d, spec) {
  const bands = (spec && spec.bands) || [];
  const details = [];
  let allPass = bands.length > 0;
  let bestOverall = Infinity, worstOverall = -Infinity, dipFreq = 0;

  for (const band of bands) {
    let best = Infinity, worst = -Infinity, bestF = 0, count = 0;
    let worstF = 0;
    for (let i = 0; i < d.f.length; i++) {
      if (d.f[i] >= band.startHz && d.f[i] <= band.stopHz) {
        count++;
        if (d.s11db[i] < best) { best = d.s11db[i]; bestF = d.f[i]; }
        if (d.s11db[i] > worst) { worst = d.s11db[i]; worstF = d.f[i]; }
      }
    }
    if (!count) {
      // Sparse sweep safety: accept nearest sample if within one local bin.
      let ni = 0, nd = Infinity;
      for (let i = 0; i < d.f.length; i++) {
        const dist = d.f[i] < band.startHz ? band.startHz - d.f[i] : (d.f[i] > band.stopHz ? d.f[i] - band.stopHz : 0);
        if (dist < nd) { nd = dist; ni = i; }
      }
      const loI = Math.max(0, ni - 1), hiI = Math.min(d.f.length - 1, ni + 1);
      const step = Math.max(1, (d.f[hiI] - d.f[loI]) / Math.max(1, hiI - loI));
      if (!d.f.length || nd > step) {
        details.push({ label: band.label, best: NaN, worst: NaN, bestF: 0, pass: false, empty: true });
        allPass = false;
        continue;
      }
      best = worst = d.s11db[ni];
      bestF = worstF = d.f[ni];
      count = 1;
    }
    let bandPass;
    if (band.altBestDb != null) {
      bandPass = (worst <= band.thresholdDb) || (best <= band.altBestDb && worst <= band.altWorstDb);
    } else {
      bandPass = worst <= band.thresholdDb;
    }
    if (!bandPass) allPass = false;
    if (best < bestOverall) { bestOverall = best; dipFreq = bestF; }
    if (worst > worstOverall) worstOverall = worst;
    details.push({ label: band.label, best, worst, bestF, pass: bandPass, thresholdDb: band.thresholdDb });
  }

  if (!bands.length || !isFinite(bestOverall) || !isFinite(worstOverall)) {
    allPass = false;
    bestOverall = NaN;
    worstOverall = NaN;
  }
  const rangePct = isFinite(bestOverall) ? calcLinkImpact(bestOverall).rangePct : NaN;
  return {
    pass: allPass,
    bestDb: bestOverall,
    worstDb: worstOverall,
    dipFreqHz: dipFreq,
    rangePct,
    details
  };
}

/* Audio verdict tones: PASS = 2-note ascending chime (660→880 Hz), FAIL = low 220 Hz buzz. */
function playQcTone(pass) {
  try {
    if (typeof S !== 'undefined' && S && !S.audioOn) return;
    const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return;
    if (!playQcTone._ctx) playQcTone._ctx = new AC();
    const ctx = playQcTone._ctx;
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime;
    if (pass) {
      [660, 880].forEach((freq, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = freq;
        const s = t0 + i * 0.11;
        g.gain.setValueAtTime(0.0001, s);
        g.gain.exponentialRampToValueAtTime(0.06, s + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, s + 0.16);
        o.connect(g); g.connect(ctx.destination);
        o.start(s); o.stop(s + 0.18);
      });
    } else {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.value = 220;
      g.gain.setValueAtTime(0.055, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.32);
      o.connect(g); g.connect(ctx.destination);
      o.start(t0); o.stop(t0 + 0.34);
    }
  } catch (e) { /* audio optional */ }
}

/* Live Batch QC chart: last unit trace (+ golden reference if pinned) and pass bands. */
function drawQCChart(cv, S) {
  const { ctx, w, h } = frameCanvas(cv);
  if (!S.qcD || !S.qcD.f.length) {
    return emptyPlot(ctx, w, h, 'Batch QC Screener', 'Select a spec template and click "Test Next Unit" (Space)');
  }
  const d = S.qcD;
  const rng = { a: d.f[0], b: d.f[d.f.length - 1], log: d.f[0] > 0 && d.f[d.f.length - 1] / d.f[0] > 8 };
  const m = { l: 54, r: 20, t: 38, b: 30 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const dbBot = Math.min(-35, Math.floor(d.minDb - 3));
  const dbTop = Math.max(3, Math.ceil(d.maxDb + 1));
  const X = xMapper(rng, m.l, pw);
  const Y = v => m.t + (1 - (v - dbBot) / (dbTop - dbBot)) * ph;

  // Spec pass bands
  let lastLabelX = [-999, -999];
  for (const b of (S.qcBands || [])) {
    const x0 = Math.max(m.l, X(b.startHz));
    const x1 = Math.min(m.l + pw, X(b.stopHz));
    if (x1 <= m.l || x0 >= m.l + pw) continue;
    const bw = Math.max(4, x1 - x0);
    ctx.fillStyle = 'rgba(0,111,255,0.09)';
    ctx.fillRect(x0, m.t, bw, ph);
    ctx.save();
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(0,111,255,0.55)'; ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, m.t + 0.5, bw - 1, ph - 1);
    ctx.restore();
    const lx = x0 + bw / 2;
    ctx.font = '700 9.5px Inter, "Segoe UI", sans-serif';
    const lw = ctx.measureText(b.label).width + 10;
    const row = (lx - lw / 2 > lastLabelX[0] + 4) ? 0 : 1;
    if (lx - lw / 2 > lastLabelX[row] + 4) {
      const ly = m.t - 17 - row * 16;
      ctx.fillStyle = 'rgba(235,243,255,0.95)'; ctx.strokeStyle = 'rgba(0,111,255,0.55)';
      ctx.beginPath(); ctx.roundRect(lx - lw / 2, ly, lw, 14, 5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#0C1930'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b.label, lx, ly + 7);
      lastLabelX[row] = lx + lw / 2;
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

  // -10 dB reference
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(220,38,38,0.5)';
  ctx.beginPath(); ctx.moveTo(m.l, Y(-10)); ctx.lineTo(w - m.r, Y(-10)); ctx.stroke(); ctx.restore();
  ctx.fillStyle = PALETTE.bad; ctx.font = '600 9.5px Inter, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('−10 dB', m.l + 6, Y(-10) - 3);

  // Golden ±2σ envelope tunnel
  if (S.qcEnvelope && S.qcEnvelope.f && S.qcEnvelope.f.length >= 2) {
    const env = S.qcEnvelope;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < env.f.length; i++) {
      const x = X(env.f[i]), y = Y(env.upper[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    for (let i = env.f.length - 1; i >= 0; i--) {
      ctx.lineTo(X(env.f[i]), Y(env.lower[i]));
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(13,158,98,0.12)';
    ctx.fill();
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(13,158,98,0.45)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < env.f.length; i++) {
      const x = X(env.f[i]), y = Y(env.upper[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < env.f.length; i++) {
      const x = X(env.f[i]), y = Y(env.lower[i]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Golden reference trace
  if (S.qcGolden && S.qcGolden.d) {
    const g = S.qcGolden.d;
    ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(71,85,105,0.75)'; ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < g.f.length; i++) {
      if (g.f[i] < rng.a || g.f[i] > rng.b) continue;
      const x = X(g.f[i]), y = Y(g.s11db[i]);
      started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true);
    }
    ctx.stroke(); ctx.restore();
  }

  // Last unit trace (quality-colored)
  drawColorCodedS11(ctx, d, X, Y, 2.4);

  // Marker at deepest in-band dip
  const i = d.minIdx;
  const mx = X(d.f[i]), my = Y(d.s11db[i]);
  if (mx >= m.l && mx <= m.l + pw) {
    ctx.fillStyle = '#FFFFFF'; ctx.strokeStyle = PALETTE.ink; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(mx, my, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  // Legend
  ctx.font = '600 10px Inter, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  if (S.qcSerialActive) {
    ctx.fillStyle = PALETTE.s11;
    ctx.fillText(`● ${S.qcSerialActive}`, m.l + 6, m.t + 4);
  }
  if (S.qcGolden && S.qcGolden.d) {
    ctx.fillStyle = PALETTE.ref;
    ctx.fillText(`┈ Golden ${S.qcGolden.serial || ''}`, m.l + 136, m.t + 4);
  }
  if (S.qcEnvelope) {
    ctx.fillStyle = '#0D9E62';
    ctx.fillText(`░ ±2σ Tunnel (${S.qcEnvelope.count})`, m.l + (S.qcGolden && S.qcGolden.d ? 256 : 136), m.t + 4);
  }
  drawGridBox(ctx, m, pw, ph);
}
