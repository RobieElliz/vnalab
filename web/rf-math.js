'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Pure RF math / DSP module
 * Physics-based mystery antenna classifier, Friis link-budget range impact,
 * quarter-wave trim guide, port-extension de-embedding, E12/E24 L/Pi matching
 * network synthesis & cascade simulator, and windowed-IFFT TDR / DTF.
 * No external dependencies; loads before charts.js.
 */

const RF_C = 299792458;

function rfClamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/* ---------- Local resonance finder (mirrors charts.js) ---------- */
function rfFindResonances(d, maxCount) {
  maxCount = maxCount || 10;
  if (!d || !d.f || d.f.length < 3) return [];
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

/* =========================================================
 * PHASE 1 — Physics-Based Mystery Antenna Classifier
 * ========================================================= */
function classifyMysteryAntenna(d, antennaModes) {
  const modes = Array.isArray(antennaModes) ? antennaModes : [];
  const dips = rfFindResonances(d, 12).filter(r => r.rl <= -7);

  // 1. -6 dB bandwidth & approximate loaded Q for each dip
  for (const r of dips) {
    let lo = r.i, hi = r.i;
    while (lo > 0 && d.s11db[lo - 1] <= -6) lo--;
    while (hi < d.f.length - 1 && d.s11db[hi + 1] <= -6) hi++;
    r.bw6 = (hi > lo) ? (d.f[hi] - d.f[lo]) : 0;
    r.qApprox = r.bw6 > 0 ? r.f / r.bw6 : 0;
  }

  // 2. Tag artifacts & harmonics
  for (const r of dips) {
    r.weight = 1.0;
    r.tags = [];
    r.harmonicOf = null;
    r.harmonicOrder = 0;
  }
  const byFreq = dips.slice().sort((a, b) => a.f - b.f);
  for (const r of byFreq) {
    if (r.f > 3.0e9) { r.weight *= 0.25; r.tags.push('>3 GHz'); }
    if (r.qApprox > 250 && !(r.f >= 1555e6 && r.f <= 1610e6)) {
      r.weight *= 0.40;
      r.tags.push('NARROW');
    }
  }
  for (let i = 0; i < byFreq.length; i++) {
    const base = byFreq[i];
    if (!(base.f <= 1.2e9 && base.rl <= -10 && !base.harmonicOf)) continue;
    for (let j = i + 1; j < byFreq.length; j++) {
      const cand = byFreq[j];
      const ratio = cand.f / base.f;
      const tol = cand.f > 2.7e9 ? 0.12 : 0.08;
      for (const k of [2, 3, 4, 5]) {
        if (Math.abs(ratio - k) <= tol) {
          cand.harmonicOf = base.f;
          cand.harmonicOrder = k;
          cand.weight *= 0.25;
          cand.tags.push(k + '× HARM');
          break;
        }
      }
    }
  }

  // 3. Select primary dip (weighted score, depth capped at -20 dB)
  for (const r of dips) {
    const effDb = Math.min(-r.rl, 20);
    r.dipScore = Math.max(0, effDb - 6) * r.weight;
  }
  const scored = dips.slice().sort((a, b) => b.dipScore - a.dipScore);
  let primaryDip = scored[0] || dips[0] || null;

  // Helper: evaluate a zone with harmonic / >3 GHz weighting
  const zoneBestWeighted = (z) => {
    let best = 999, worst = -999, bestF = z.startHz, count = 0;
    for (let i = 0; i < d.f.length; i++) {
      if (d.f[i] >= z.startHz && d.f[i] <= z.stopHz) {
        count++;
        if (d.s11db[i] < best) { best = d.s11db[i]; bestF = d.f[i]; }
        if (d.s11db[i] > worst) worst = d.s11db[i];
      }
    }
    if (!count) {
      // Sparse log scans can step over narrow ISM zones: use the nearest
      // sample if it lies within one local bin of the zone edges.
      let ni = 0, nd = Infinity;
      for (let i = 0; i < d.f.length; i++) {
        const dist = d.f[i] < z.startHz ? z.startHz - d.f[i] : (d.f[i] > z.stopHz ? d.f[i] - z.stopHz : 0);
        if (dist < nd) { nd = dist; ni = i; }
      }
      const loI = Math.max(0, ni - 1), hiI = Math.min(d.f.length - 1, ni + 1);
      const step = Math.max(1, (d.f[hiI] - d.f[loI]) / Math.max(1, hiI - loI));
      if (nd > step) return null;
      best = worst = d.s11db[ni];
      bestF = d.f[ni];
      count = 1;
    }
    const harm = dips.find(r => r.harmonicOf != null && Math.abs(bestF - r.f) <= r.f * 0.05);
    let w = 1.0;
    if (harm) w = 0.25;
    else if (bestF > 3.0e9) w = 0.25;
    const zScore = rfClamp((-best - 6) / 14, 0, 1.5) * w;
    return { zone: z, best, worst, bestF, w, zScore };
  };

  const matches = [];
  // Family-aware clean-spectrum bonus (ignore shallow < -10.5 dB parasitic ripples)
  const cleanLoRaGnss = !dips.some(r =>
    r.harmonicOf == null && r.rl <= -10.5 && r.f >= 1700e6 && r.f <= 2700e6);
  const cleanWifi = !dips.some(r =>
    r.harmonicOf == null && r.rl <= -10.5 && r.f >= 690e6 && r.f <= 2250e6);

  // 4a. Single-band / narrowband families
  const singleFamilies = [
    {
      mId: 'lora',
      subMap: { '433': 'lora_433', 'eu868': 'lora_eu868', 'as923': 'lora_as923', 'us915': 'lora_us915' }
    },
    { mId: 'wifi', subMap: { 'wifi24': 'wifi_2g4' } },
    { mId: 'gnss', subMap: { 'b1': 'gnss_l1', 'gps': 'gnss_l1', 'glo': 'gnss_l1' } }
  ];
  for (const fam of singleFamilies) {
    const mode = modes.find(m => m.id === fam.mId);
    if (!mode || !Array.isArray(mode.zones)) continue;
    const evals = mode.zones.map(zoneBestWeighted).filter(Boolean);
    const eligible = evals.filter(e => e.best <= -8).sort((a, b) => b.zScore - a.zScore);
    if (!eligible.length) continue;
    const topZ = eligible[0];
    let score = topZ.zScore * 1.25;
    const isClean = fam.mId === 'wifi' ? cleanWifi : cleanLoRaGnss;
    if (isClean) score += 0.30;
    if (!(score > 0)) continue;
    const subId = fam.subMap[topZ.zone.id] || (mode.subViews && mode.subViews[0] && mode.subViews[0].id) || '';
    matches.push({
      mId: fam.mId,
      label: mode.title || fam.mId,
      subId,
      score,
      hits: [topZ]
    });
  }

  // 4b. LTE family
  const lteMode = modes.find(m => m.id === 'lte');
  if (lteMode && Array.isArray(lteMode.zones)) {
    const evals = lteMode.zones.map(zoneBestWeighted).filter(Boolean);
    const lteHits = evals.filter(e => e.best <= -8 && e.w >= 0.5);
    const hasOtherLow = lteHits.some(h => (h.zone.id === 'b28' || h.zone.id === 'b5') && h.best <= -10);
    const hasStrongMid = lteHits.some(h => ['b3', 'b1', 'b40', 'b41'].includes(h.zone.id) && h.best <= -10);
    for (const h of lteHits) {
      if (h.zone.id === 'b8' && !hasOtherLow && !hasStrongMid &&
          ((h.bestF >= 902e6 && h.bestF <= 935e6) || (h.bestF >= 860e6 && h.bestF <= 875e6))) {
        h.loraOverlap = true;
        h.zScore *= 0.35;
      }
    }
    lteHits.sort((a, b) => b.zScore - a.zScore);
    const lowIds = ['b28', 'b5', 'b8'];
    const midIds = ['b3', 'b1', 'b40', 'b41'];
    const strongLow = lteHits.some(h => lowIds.includes(h.zone.id) && h.best <= -10 && !h.loraOverlap);
    const strongMidCount = lteHits.filter(h => midIds.includes(h.zone.id) && h.best <= -10).length;
    const reqOk = (lteHits.length >= 2 && (strongLow || strongMidCount >= 1)) ||
      lteHits.some(h => ['b28', 'b3', 'b1', 'b40', 'b41'].includes(h.zone.id) && h.best <= -10);
    if (reqOk) {
      let score = lteHits.slice(0, 3).reduce((s, h) => s + h.zScore, 0) / 1.4;
      if ((strongLow && strongMidCount >= 1) || strongMidCount >= 2) score += 0.50;
      if (score > 0) {
        matches.push({
          mId: 'lte',
          label: lteMode.title || 'LTE / Cellular',
          subId: 'lte_all',
          score,
          hits: lteHits.slice(0, 5)
        });
      }
    }
  }

  // 5. Output
  matches.sort((a, b) => b.score - a.score);
  const top = matches[0] || null;
  if (top && top.hits && top.hits.length) {
    const winDip = scored.find(r => r.rl <= -8 && top.hits.some(h =>
      r.f >= h.zone.startHz * 0.97 && r.f <= h.zone.stopHz * 1.03));
    if (winDip) primaryDip = winDip;
  }
  const second = matches[1] || null;
  const confidence = top
    ? Math.round(rfClamp((top.score / (top.score + ((second && second.score) || 0.35))) * 100, 45, 99))
    : 0;
  return { matches, top, primaryDip, dips, confidence };
}

/* =========================================================
 * PHASE 2 — Link-Budget Range Impact, Detuning Delta & Trim Guide
 * ========================================================= */
function calcLinkImpact(s11Db) {
  const eta = rfClamp(1 - Math.pow(10, s11Db / 10), 0, 1);
  const mismatchDb = -10 * Math.log10(Math.max(eta, 1e-6));
  const rangePct = 100 * Math.sqrt(eta);
  const rangeDeltaPct = rangePct - 100;
  return { eta, radPct: eta * 100, mismatchDb, rangePct, rangeDeltaPct };
}

function calcTrimGuideMm(measHz, targetHz, vf) {
  if (vf == null) vf = 0.95;
  const C = 299792458;
  const deltaMm = 1000 * (C * vf / 4) * (1 / targetHz - 1 / measHz);
  const action = Math.abs(deltaMm) < 0.3 ? 'ON_TARGET' : (deltaMm < 0 ? 'SHORTEN' : 'EXTEND');
  const label = action === 'ON_TARGET'
    ? 'On target'
    : (action === 'SHORTEN'
      ? 'Trim ' + Math.abs(deltaMm).toFixed(1) + ' mm'
      : 'Extend ' + deltaMm.toFixed(1) + ' mm');
  return { deltaMm, action, label };
}

function calcRefDetune(curD, refD) {
  if (!curD || !refD) return null;
  const curF = curD.f[curD.minIdx], curDb = curD.minDb;
  const refF = refD.f[refD.minIdx], refDb = refD.minDb;
  const dfHz = curF - refF;
  const dS11 = curDb - refDb;
  return { curF, refF, curDb, refDb, dfHz, dS11 };
}

/* =========================================================
 * PHASE 4 — Client-side Port Extension preview
 * ========================================================= */
function applyPortExtClient(data, deltaPs) {
  if (!data || !Array.isArray(data.points)) return data;
  const d = deltaPs || 0;
  if (!d) {
    return Object.assign({}, data, { points: data.points.map(p => Object.assign({}, p)) });
  }
  const pts = data.points.map(p => {
    const th = 4 * Math.PI * p.f * d * 1e-12;
    const c = Math.cos(th), s = Math.sin(th);
    const rr = p.s11r || 0, ii = p.s11i || 0;
    return Object.assign({}, p, {
      s11r: rr * c - ii * s,
      s11i: rr * s + ii * c
    });
  });
  return Object.assign({}, data, { points: pts });
}

/* =========================================================
 * PHASE 5 — Real-World Pi / L Matching Network Simulator (E12 / E24)
 * ========================================================= */
const E12_MANTISSA = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
const E24_MANTISSA = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];

function snapSMD(val, series) {
  if (!(val > 0) || !isFinite(val)) return val;
  if (series !== 'e12' && series !== 'e24') return val;
  const mant = series === 'e24' ? E24_MANTISSA : E12_MANTISSA;
  const dec = Math.floor(Math.log10(val));
  const target = Math.log10(val);
  let best = val, bestDist = Infinity;
  for (let d = dec - 1; d <= dec + 1; d++) {
    const scale = Math.pow(10, d);
    for (const m of mant) {
      const cand = m * scale;
      const dist = Math.abs(Math.log10(cand) - target);
      if (dist < bestDist) { bestDist = dist; best = cand; }
    }
  }
  return best;
}

function cAdd(a, b) { return { re: a.re + b.re, im: a.im + b.im }; }
function cSub(a, b) { return { re: a.re - b.re, im: a.im - b.im }; }
function cMul(a, b) { return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re }; }
function cDiv(a, b) {
  const d = b.re * b.re + b.im * b.im;
  if (!d) return { re: 0, im: 0 };
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
}
function cPar(a, b) { return cDiv(cMul(a, b), cAdd(a, b)); }

function formatLC(kind, val) {
  if (!(val > 0) || !isFinite(val)) return '—';
  if (kind === 'L') {
    if (val >= 1e-6) return (val * 1e6).toFixed(2) + ' µH';
    if (val >= 1e-9) return (val * 1e9).toFixed(2) + ' nH';
    return (val * 1e12).toFixed(1) + ' pH';
  }
  if (val >= 1e-9) return (val * 1e9).toFixed(2) + ' nF';
  if (val >= 1e-12) return (val * 1e12).toFixed(2) + ' pF';
  return (val * 1e15).toFixed(1) + ' fF';
}

function rfElemFromReactance(pos, X, w) {
  if (!isFinite(X) || Math.abs(X) < 1e-12) return null;
  if (X > 0) return { pos, kind: 'L', val: X / w };
  return { pos, kind: 'C', val: -1 / (w * X) };
}

function rfElemFromSusceptance(pos, B, w) {
  if (!isFinite(B) || Math.abs(B) < 1e-15) return null;
  if (B > 0) return { pos, kind: 'C', val: B / w };
  return { pos, kind: 'L', val: -1 / (w * B) };
}

function calcPiMatch(R, X, freqHz, Q, Z0) {
  if (Q == null) Q = 2.0;
  if (Z0 == null) Z0 = 50;
  if (!(R > 0.1) || !isFinite(X) || !(freqHz > 0) || !(Z0 > 0) || !(Q > 0)) return [];
  const w = 2 * Math.PI * freqHz;
  let Rp, BL;
  if (Math.abs(X) < 1e-9) {
    Rp = R;
    BL = 0;
  } else {
    const xr = X / R;
    Rp = R * (1 + xr * xr);
    BL = -X / (R * R + X * X); // load susceptance = -1/Xp
  }
  const Rv = Math.min(Rp, Z0) / (Q * Q + 1);
  if (!(Rv > 0)) return [];
  const Q1 = Math.sqrt(Math.max(0, Z0 / Rv - 1));
  const Q2 = Math.sqrt(Math.max(0, Rp / Rv - 1));
  const out = [];
  for (const s of [1, -1]) {
    const Bsrc = s * Q1 / Z0;
    const X1 = s * Q1 * Rv;
    const X2 = s * Q2 * Rv;
    const Xser = X1 + X2;
    const Bload = s * Q2 / Rp - BL;
    const els = [];
    const eSrc = rfElemFromSusceptance('shunt_src', Bsrc, w);
    const eSer = rfElemFromReactance('series', Xser, w);
    const eLoad = rfElemFromSusceptance('shunt_load', Bload, w);
    if (eSrc) els.push(eSrc);
    if (eSer) els.push(eSer);
    if (eLoad) els.push(eLoad);
    if (els.length !== 3) continue;
    out.push({
      topo: s > 0 ? 'Low-Pass (C-L-C)' : 'High-Pass (L-C-L)',
      elements: els
    });
  }
  return out;
}

function calcLMatchNetworks(R, X, freqHz, Z0) {
  if (Z0 == null) Z0 = 50;
  if (!(R > 0.5) || !isFinite(X) || !(freqHz > 0) || !(Z0 > 0)) return { alreadyMatched: false, solutions: [] };
  const w = 2 * Math.PI * freqHz;
  if (Math.abs(R - Z0) < 3 && Math.abs(X) < 5) return { alreadyMatched: true, solutions: [] };
  const out = [];
  if (R < Z0) {
    const Q = Math.sqrt(Z0 / R - 1);
    const mk = (Xs, Xp, topo) => {
      const els = [];
      const eP = rfElemFromReactance('shunt_src', Xp, w);
      const eS = rfElemFromReactance('series', Xs, w);
      if (eP) els.push(eP);
      if (eS) els.push(eS);
      if (els.length === 2) out.push({ topo, elements: els });
    };
    mk(Q * R - X, -Z0 / Q, 'Series → Shunt (A)');
    mk(-Q * R - X, Z0 / Q, 'Series → Shunt (B)');
  } else {
    const denom = R * R + X * X;
    const G = R / denom, B = -X / denom;
    const rp = 1 / G;
    if (rp >= Z0) {
      const Q = Math.sqrt(rp / Z0 - 1);
      const mk = (Bp, Xs, topo) => {
        const els = [];
        const eS = rfElemFromReactance('series', Xs, w);
        const eP = rfElemFromReactance('shunt_load', -1 / Bp, w);
        if (eS) els.push(eS);
        if (eP) els.push(eP);
        if (els.length === 2) out.push({ topo, elements: els });
      };
      mk(Q / rp - B, Q * Z0, 'Shunt → Series (A)');
      mk(-Q / rp - B, -Q * Z0, 'Shunt → Series (B)');
    }
  }
  return { alreadyMatched: false, solutions: out };
}

function rfZOf(re, im) {
  const dr = 1 - re, di = -im, d2 = dr * dr + di * di || 1e-12;
  const nr = 1 + re, ni = im;
  return [50 * (nr * dr + ni * di) / d2, 50 * (ni * dr - nr * di) / d2];
}

function rfDerive(data) {
  const f = [], s11db = [], s21db = [], vswr = [], R = [], X = [], gamma = [], mm = [];
  let maxDb = -999, minDb = 999, minIdx = 0;
  for (let i = 0; i < data.points.length; i++) {
    const p = data.points[i];
    const mr = Math.hypot(p.s11r || 0, p.s11i || 0);
    const mt = Math.hypot(p.s21r || 0, p.s21i || 0);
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
    const z = rfZOf(p.s11r || 0, p.s11i || 0);
    R.push(z[0]); X.push(z[1]);
  }
  return { f, s11db, s21db, vswr, R, X, gamma, mm, maxDb, minDb, minIdx, cal: !!data.cal };
}

function simulateNetworkSweep(data, net, series, lossyQ) {
  const pts = (data && data.points) || [];
  const ser = series || 'ideal';
  const els = ((net && net.elements) || []).map(e => ({
    pos: e.pos, kind: e.kind, val: snapSMD(e.val, ser)
  }));
  const snappedLabels = els.map(e => {
    const where = e.pos === 'shunt_src' ? 'src' : e.pos === 'shunt_load' ? 'load' : 'ser';
    return `${e.kind} ${where} ${formatLC(e.kind, e.val)}`;
  });
  const eLoad = els.find(e => e.pos === 'shunt_load');
  const eSer = els.find(e => e.pos === 'series');
  const eSrc = els.find(e => e.pos === 'shunt_src');

  const zEl = (e, w) => {
    if (e.kind === 'L') {
      const xl = w * e.val;
      const rloss = lossyQ ? xl / 40 : 0;
      return { re: rloss, im: xl };
    }
    const xc = 1 / (w * e.val);
    const rloss = lossyQ ? xc / 200 : 0;
    return { re: rloss, im: -xc };
  };

  const simPoints = [];
  for (const p of pts) {
    const z = rfZOf(p.s11r || 0, p.s11i || 0);
    let Z = { re: z[0], im: z[1] };
    const w = 2 * Math.PI * p.f;
    if (w > 0) {
      if (eLoad) Z = cPar(Z, zEl(eLoad, w));
      if (eSer) Z = cAdd(Z, zEl(eSer, w));
      if (eSrc) Z = cPar(Z, zEl(eSrc, w));
    }
    const g = cDiv({ re: Z.re - 50, im: Z.im }, { re: Z.re + 50, im: Z.im });
    simPoints.push({ f: p.f, s11r: g.re, s11i: g.im, s21r: 0, s21i: 0 });
  }
  const simD = rfDerive({ points: simPoints, cal: true });
  return { points: simPoints, d: simD, snappedLabels, snapped: els };
}

/* =========================================================
 * PHASE 6 — TDR / Distance-to-Fault via Windowed IFFT
 * ========================================================= */
const COAX_PRESETS = [
  { id: 'rg316', label: 'RG316 / u.FL (Vf 0.70)', vf: 0.70 },
  { id: 'rg174', label: 'RG174 / RG58 (Vf 0.66)', vf: 0.66 },
  { id: 'lmr195', label: 'LMR-195 / 240 (Vf 0.83)', vf: 0.83 },
  { id: 'lmr400', label: 'LMR-400 (Vf 0.85)', vf: 0.85 },
  { id: 'fr4', label: 'FR-4 Microstrip (Vf 0.55)', vf: 0.55 },
  { id: 'air', label: 'Air / Open Line (Vf 1.00)', vf: 1.00 }
];

/* ---------- Shared in-place radix-2 Cooley-Tukey FFT / IFFT ---------- */
function rfFFT(re, im, inverse) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const dir = inverse ? 1 : -1;
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (dir * 2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < N; i += len) {
      let curR = 1, curI = 0;
      for (let j = 0; j < half; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + half] * curR - im[i + j + half] * curI;
        const vi = re[i + j + half] * curI + im[i + j + half] * curR;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + half] = ur - vr; im[i + j + half] = ui - vi;
        const nr = curR * wr - curI * wi;
        curI = curR * wi + curI * wr;
        curR = nr;
      }
    }
  }
}

function computeTDR(points, vf, windowType, fftSize, maxViewMeters) {
  if (vf == null) vf = 0.66;
  if (!windowType) windowType = 'hann';
  if (!fftSize) fftSize = 2048;
  if (!(maxViewMeters > 0)) maxViewMeters = 0;
  if (!points || points.length < 16) return null;
  const M = points.length;
  const f0 = points[0].f, f1 = points[M - 1].f;
  const span = f1 - f0;
  if (!(span > 0)) return null;
  const df = span / (M - 1);
  let maxDev = 0;
  for (let i = 1; i < M; i++) {
    const dev = Math.abs((points[i].f - points[i - 1].f) - df);
    if (dev > maxDev) maxDev = dev;
  }
  if (maxDev > Math.max(df * 0.35, 1)) return null;

  let N = fftSize | 0;
  if (N < 64) N = 64;
  while (N < M) N <<= 1;

  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let gwSum = 0;
  for (let k = 0; k < M; k++) {
    let w;
    const ph = 2 * Math.PI * k / (M - 1);
    if (windowType === 'blackman') w = 0.42 - 0.5 * Math.cos(ph) + 0.08 * Math.cos(2 * ph);
    else if (windowType === 'rect') w = 1;
    else w = 0.5 * (1 - Math.cos(ph));
    gwSum += w;
    re[k] = w * (points[k].s11r || 0);
    im[k] = w * (points[k].s11i || 0);
  }
  const gw = gwSum / M;

  rfFFT(re, im, true);
  const norm = M * gw || 1;
  for (let i = 0; i < N; i++) { re[i] /= norm; im[i] /= norm; }

  const C = 299792458;
  const dMax = (C * vf) / (2 * df);
  const dRes = (C * vf) / (2 * span);
  const dd = dMax / N;
  const limitDist = maxViewMeters > 0 ? Math.min(dMax * 0.85, maxViewMeters) : dMax * 0.5;
  const nMax = Math.min(N - 1, Math.floor(limitDist / dd));

  const dist = [];
  const mag = [];
  const db = [];
  for (let n = 0; n <= nMax; n++) {
    dist.push(n * dd);
    const m = Math.hypot(re[n], im[n]);
    mag.push(m);
    db.push(20 * Math.log10(Math.max(m, 1e-6)));
  }

  // Top 5 local maxima separated by >= max(2*dRes, 0.05) m
  const cand = [];
  for (let n = 2; n < nMax; n++) {
    if (mag[n] > mag[n - 1] && mag[n] >= mag[n + 1]) {
      cand.push({ n, mag: mag[n] });
    }
  }
  cand.sort((a, b) => b.mag - a.mag);
  const minSep = Math.max(2 * dRes, 0.05);
  const peaks = [];
  for (const c of cand) {
    const d = dist[c.n];
    if (peaks.every(p => Math.abs(p.distM - d) >= minSep)) {
      peaks.push({
        distM: d,
        mag: mag[c.n],
        db: db[c.n],
        rho: mag[c.n],
        idx: c.n
      });
      if (peaks.length >= 5) break;
    }
  }
  return { dist, mag, db, peaks, dMax, dRes, dd, df, nPoints: dist.length, vf, windowType };
}

/* =========================================================
 * PHASE 5.1-A — Group Delay & Fake / Dummy-Load Detector
 * ========================================================= */
function computeGroupDelay(data, field) {
  field = field || 's11';
  const pts = (data && data.points) || [];
  const n = pts.length;
  if (n < 3) return { f: [], gdNs: [], peakGdNs: 0, peakFreqHz: 0, medianGdNs: 0, stdGdNs: 0 };
  const f = new Array(n);
  const ph = new Array(n);
  for (let i = 0; i < n; i++) {
    f[i] = pts[i].f;
    const re = field === 's21' ? (pts[i].s21r || 0) : (pts[i].s11r || 0);
    const im = field === 's21' ? (pts[i].s21i || 0) : (pts[i].s11i || 0);
    let a = Math.atan2(im, re);
    if (i > 0) {
      while (a - ph[i - 1] > Math.PI) a -= 2 * Math.PI;
      while (a - ph[i - 1] < -Math.PI) a += 2 * Math.PI;
    }
    ph[i] = a;
  }
  const raw = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - 1);
    const hi = Math.min(n - 1, i + 1);
    const df = f[hi] - f[lo];
    raw[i] = df > 0 ? (-(ph[hi] - ph[lo]) / (2 * Math.PI * df)) * 1e9 : 0;
  }
  const gdNs = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = raw[Math.max(0, i - 1)], b = raw[i], c = raw[Math.min(n - 1, i + 1)];
    gdNs[i] = (a + b + c) / 3;
  }
  let peakGdNs = -Infinity, peakFreqHz = f[0], sum = 0;
  for (let i = 0; i < n; i++) {
    sum += gdNs[i];
    if (Math.abs(gdNs[i]) > Math.abs(peakGdNs)) { peakGdNs = gdNs[i]; peakFreqHz = f[i]; }
  }
  const mean = sum / n;
  let vSum = 0;
  for (let i = 0; i < n; i++) vSum += (gdNs[i] - mean) * (gdNs[i] - mean);
  const stdGdNs = Math.sqrt(vSum / n);
  const sorted = gdNs.slice().sort((a, b) => a - b);
  const medianGdNs = sorted[n >> 1];
  return { f, gdNs, peakGdNs, peakFreqHz, medianGdNs, stdGdNs };
}

function detectDummyLoad(data, d) {
  if (!data || !d || !d.f || d.f.length < 10) {
    return { suspicious: false, wideGoodFrac: 0, medianAbsX: 0, medianGdNs: 0, gdStdNs: 0, reason: '' };
  }
  const gd = computeGroupDelay(data, 's11');
  const xs = [], gds = [];
  let tot = 0, good = 0, loF = Infinity, hiF = 0;
  for (let i = 0; i < d.f.length; i++) {
    if (d.f[i] >= 50e6 && d.f[i] <= 2.5e9) {
      tot++;
      if (d.f[i] < loF) loF = d.f[i];
      if (d.f[i] > hiF) hiF = d.f[i];
      if (d.s11db[i] <= -10) good++;
      xs.push(Math.abs(d.X[i]));
      gds.push(gd.gdNs[i]);
    }
  }
  if (tot < 8 || (hiF - loF) < 1.0e9) {
    return { suspicious: false, wideGoodFrac: 0, medianAbsX: 0, medianGdNs: 0, gdStdNs: 0, reason: '' };
  }
  xs.sort((a, b) => a - b);
  const medianAbsX = xs[xs.length >> 1];
  const wideGoodFrac = good / tot;
  let gdMean = 0;
  for (const v of gds) gdMean += v;
  gdMean /= gds.length;
  let gdVar = 0;
  for (const v of gds) gdVar += (v - gdMean) * (v - gdMean);
  const gdStdNs = Math.sqrt(gdVar / gds.length);
  const gSorted = gds.slice().sort((a, b) => a - b);
  const medianGdNs = gSorted[gSorted.length >> 1];

  const suspicious = wideGoodFrac >= 0.65 && medianAbsX <= 18 && gdStdNs <= 1.5;
  const reason = suspicious
    ? `Broadband flat match (${Math.round(wideGoodFrac * 100)}% ≤ −10 dB, median |X|=${medianAbsX.toFixed(1)} Ω, GD σ=${gdStdNs.toFixed(2)} ns) — behaves like a resistive/lossy dummy load rather than a resonant antenna.`
    : '';
  return { suspicious, wideGoodFrac, medianAbsX, medianGdNs, gdStdNs, reason };
}

/* =========================================================
 * PHASE 5.1-B — Antenna Fingerprint Vectorizer & k-NN Matcher
 * ========================================================= */
function buildFingerprintVector(data, bins) {
  bins = bins || 128;
  const pts = (data && data.points) || [];
  if (pts.length < 4) return null;
  const d = rfDerive(data);
  const gd = computeGroupDelay(data, 's11');
  const fMin = Math.max(50e6, d.f[0]);
  const fMax = Math.min(3.0e9, d.f[d.f.length - 1]);
  const lo = fMax > fMin ? fMin : d.f[0];
  const hi = fMax > fMin ? fMax : d.f[d.f.length - 1];
  const logLo = Math.log(Math.max(1, lo));
  const logHi = Math.log(Math.max(lo + 1, hi));

  const sampleAt = (arr, fq) => {
    if (fq <= d.f[0]) return arr[0];
    if (fq >= d.f[d.f.length - 1]) return arr[arr.length - 1];
    let a = 0, b = d.f.length - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (d.f[mid] < fq) a = mid; else b = mid;
    }
    const t = d.f[b] > d.f[a] ? (fq - d.f[a]) / (d.f[b] - d.f[a]) : 0;
    return arr[a] + (arr[b] - arr[a]) * t;
  };

  const vector = new Array(bins);
  const gdVector = new Array(bins);
  for (let i = 0; i < bins; i++) {
    const fq = Math.exp(logLo + (logHi - logLo) * (i / (bins - 1)));
    vector[i] = +rfClamp(sampleAt(d.s11db, fq), -35, 0).toFixed(3);
    gdVector[i] = +rfClamp(sampleAt(gd.gdNs, fq), -50, 50).toFixed(3);
  }
  return {
    startHz: lo,
    stopHz: hi,
    primaryHz: d.f[d.minIdx],
    primaryDb: d.minDb,
    vector,
    gdVector
  };
}

function matchFingerprints(data, fingerprints) {
  const fps = Array.isArray(fingerprints) ? fingerprints : [];
  const cur = buildFingerprintVector(data, 128);
  if (!cur || !fps.length) return { best: null, all: [] };
  const toEnergy = vec => vec.map(v => Math.max(0, -v - 3.5));
  const eCur = toEnergy(cur.vector);
  const norm = v => {
    let s = 0;
    for (let i = 0; i < v.length; i++) s += v[i] * v[i];
    return Math.sqrt(s);
  };
  const nCur = norm(eCur);
  if (!(nCur > 1e-6)) return { best: null, all: [] };

  const all = [];
  for (const fp of fps) {
    if (!fp || !Array.isArray(fp.vector) || fp.vector.length !== cur.vector.length) continue;
    const eFp = toEnergy(fp.vector);
    const nFp = norm(eFp);
    if (!(nFp > 1e-6)) continue;
    let bestSim = -1, bestShift = 0;
    for (let shift = -4; shift <= 4; shift++) {
      let dot = 0;
      for (let i = 0; i < eCur.length; i++) {
        const j = i - shift;
        if (j >= 0 && j < eFp.length) dot += eCur[i] * eFp[j];
      }
      const sim = dot / (nCur * nFp);
      if (sim > bestSim) { bestSim = sim; bestShift = shift; }
    }
    const similarityPct = Math.round(rfClamp(bestSim * 100, 0, 100));
    const shiftMHz = (cur.primaryHz && fp.primaryHz) ? (cur.primaryHz - fp.primaryHz) / 1e6 : 0;
    all.push({
      id: fp.id,
      name: fp.name,
      category: fp.category,
      subId: fp.subId || '',
      similarityPct,
      shiftBins: bestShift,
      shiftMHz,
      matched: similarityPct >= 74
    });
  }
  all.sort((a, b) => b.similarityPct - a.similarityPct);
  return { best: all[0] || null, all };
}

/* =========================================================
 * PHASE 5.1-C — Time-Domain Gating (Bench Reflection Filter)
 * ========================================================= */
function applyTimeDomainGate(points, gateStartM, gateStopM, vf) {
  if (gateStartM == null) gateStartM = 0;
  if (gateStopM == null) gateStopM = 0.45;
  if (vf == null) vf = 0.70;
  if (!points || points.length < 32) return null;
  const M = points.length;
  const f0 = points[0].f, f1 = points[M - 1].f;
  const span = f1 - f0;
  if (!(span > 0)) return null;
  const df = span / (M - 1);
  for (let i = 1; i < M; i++) {
    if (Math.abs((points[i].f - points[i - 1].f) - df) > Math.max(df * 0.35, 1)) return null;
  }

  let N = 1024;
  while (N < M * 4) N <<= 1;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let k = 0; k < M; k++) {
    re[k] = points[k].s11r || 0;
    im[k] = points[k].s11i || 0;
  }
  rfFFT(re, im, true);
  for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N; }

  const C = 299792458;
  const dd = (C * vf) / (2 * N * df);
  const dRes = (C * vf) / (2 * span);
  const taper = Math.max(0.08, dRes * 0.5);
  const nTaper = Math.max(2, Math.round(taper / dd));

  const gateW = (d) => {
    if (d < gateStartM - taper || d > gateStopM + taper) return 0;
    if (d < gateStartM) return 0.5 * (1 - Math.cos(Math.PI * (d - (gateStartM - taper)) / taper));
    if (d > gateStopM) return 0.5 * (1 + Math.cos(Math.PI * (d - gateStopM) / taper));
    return 1;
  };

  for (let n = 0; n < N; n++) {
    let w = 0;
    const dPos = n * dd;
    w = Math.max(w, gateW(dPos));
    // Preserve causal 0 m negative-wrap lobe when gateStartM <= 0.02
    if (gateStartM <= 0.02 && n >= N - nTaper) {
      const kNeg = N - n;
      w = Math.max(w, 0.5 * (1 + Math.cos(Math.PI * kNeg / nTaper)));
    }
    re[n] *= w;
    im[n] *= w;
  }

  rfFFT(re, im, false);
  const gatedPoints = new Array(M);
  for (let k = 0; k < M; k++) {
    gatedPoints[k] = {
      f: points[k].f,
      s11r: re[k],
      s11i: im[k],
      s21r: points[k].s21r || 0,
      s21i: points[k].s21i || 0
    };
  }
  return {
    points: gatedPoints,
    d: rfDerive({ points: gatedPoints, cal: true }),
    gateStartM,
    gateStopM,
    dRes
  };
}

/* =========================================================
 * PHASE 5.1-D — Wideband E12/E24 Matching Optimizer
 * ========================================================= */
function buildSMDLadder(kind, series) {
  const mant = series === 'e12' ? E12_MANTISSA : E24_MANTISSA;
  const minExp = kind === 'C' ? -13 : -10; // 0.1 pF .. 100 nF | 0.1 nH .. 1 uH
  const maxExp = kind === 'C' ? -7 : -6;
  const out = [];
  for (let e = minExp; e <= maxExp; e++) {
    const scale = Math.pow(10, e);
    for (const m of mant) {
      const v = m * scale;
      if (kind === 'C' && (v < 0.2e-12 || v > 100e-9)) continue;
      if (kind === 'L' && (v < 0.5e-9 || v > 1e-6)) continue;
      out.push(v);
    }
  }
  return out;
}

function optimizeMatchOverBand(data, startHz, stopHz, topo, series, Q, lossyQ) {
  if (!data || !data.points || data.points.length < 3) return null;
  const ser = (series === 'e12' || series === 'e24') ? series : 'e24';
  let subPts = data.points.filter(p => p.f >= startHz && p.f <= stopHz);
  if (subPts.length < 3) subPts = data.points.slice();
  const subData = { points: subPts, cal: true };
  const dBefore = rfDerive(subData);
  const worstBeforeDb = dBefore.maxDb;

  const midIdx = subPts.length >> 1;
  const pMid = subPts[midIdx];
  const zMid = rfZOf(pMid.s11r || 0, pMid.s11i || 0);
  const seeds = topo === 'pi'
    ? calcPiMatch(Math.max(1, zMid[0]), zMid[1], pMid.f, Q || 2, 50)
    : calcLMatchNetworks(Math.max(1, zMid[0]), zMid[1], pMid.f, 50).solutions;
  if (!seeds || !seeds.length) return null;

  const ladC = buildSMDLadder('C', ser);
  const ladL = buildSMDLadder('L', ser);
  const nearestIdxIn = (lad, val) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < lad.length; i++) {
      const d = Math.abs(Math.log(lad[i]) - Math.log(Math.max(val, 1e-18)));
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  };

  const scoreNet = (els) => {
    const sim = simulateNetworkSweep(subData, { elements: els }, 'ideal', lossyQ);
    let worst = -999, sum = 0;
    for (const v of sim.d.s11db) {
      if (v > worst) worst = v;
      sum += v;
    }
    return { cost: worst + 0.15 * (sum / sim.d.s11db.length), worst };
  };

  let bestGlobal = null;
  for (const seed of seeds) {
    const idxs = seed.elements.map(e => nearestIdxIn(e.kind === 'C' ? ladC : ladL, e.val));
    const curEls = () => seed.elements.map((e, k) => ({
      pos: e.pos,
      kind: e.kind,
      val: (e.kind === 'C' ? ladC : ladL)[idxs[k]]
    }));
    let cur = scoreNet(curEls());
    for (const step of [8, 4, 2, 1]) {
      for (let pass = 0; pass < 3; pass++) {
        let improved = false;
        for (let k = 0; k < idxs.length; k++) {
          const lad = seed.elements[k].kind === 'C' ? ladC : ladL;
          const orig = idxs[k];
          for (const dir of [-step, step]) {
            const ni = orig + dir;
            if (ni < 0 || ni >= lad.length) continue;
            idxs[k] = ni;
            const cand = scoreNet(curEls());
            if (cand.cost < cur.cost - 1e-4) {
              cur = cand;
              improved = true;
              break;
            }
          }
          if (!improved) idxs[k] = orig;
        }
        if (!improved) break;
      }
    }
    if (!bestGlobal || cur.cost < bestGlobal.cost) {
      bestGlobal = {
        topo: seed.topo + ' (Band Opt)',
        elements: curEls(),
        cost: cur.cost,
        worstAfterDb: cur.worst
      };
    }
  }
  if (!bestGlobal) return null;
  const fullSim = simulateNetworkSweep(data, { elements: bestGlobal.elements }, 'ideal', lossyQ);
  return {
    topo: bestGlobal.topo,
    elements: bestGlobal.elements,
    worstBeforeDb,
    worstAfterDb: bestGlobal.worstAfterDb,
    sim: fullSim
  };
}

/* =========================================================
 * PHASE 5.1-E — LoRa / LTE Link-Budget & Range Estimator
 * ========================================================= */
const LINK_PRESETS = [
  { id: 'lora_sf10', label: 'Cubicore AS923 SF10', freqHz: 916.6e6, txDbm: 22, rxSensDbm: -134, antGainDbi: 2.15 },
  { id: 'lora_sf12', label: 'LoRa AS923 SF12',     freqHz: 916.6e6, txDbm: 22, rxSensDbm: -137, antGainDbi: 2.15 },
  { id: 'lora_sf7',  label: 'LoRa AS923 SF7',      freqHz: 916.6e6, txDbm: 22, rxSensDbm: -124, antGainDbi: 2.15 },
  { id: 'lora_433',  label: 'LoRa 433 MHz SF10',    freqHz: 433.9e6, txDbm: 20, rxSensDbm: -134, antGainDbi: 2.15 },
  { id: 'lte_b28',   label: 'PH LTE B28 (700)',     freqHz: 750e6,   txDbm: 23, rxSensDbm: -115, antGainDbi: 2.0 },
  { id: 'lte_b3',    label: 'PH LTE B3 (1800)',     freqHz: 1800e6,  txDbm: 23, rxSensDbm: -115, antGainDbi: 2.0 }
];

const ENV_MODELS = [
  { id: 'freespace', label: 'Free Space (n=2.0)', n: 2.0 },
  { id: 'rural',     label: 'Rural LoS (n=2.6)',  n: 2.6 },
  { id: 'suburban',  label: 'Suburban (n=3.1)',   n: 3.1 },
  { id: 'urban',     label: 'Dense Urban (n=3.6)', n: 3.6 }
];

function calcLinkBudget(opts) {
  opts = opts || {};
  const preset = LINK_PRESETS.find(p => p.id === opts.presetId) || LINK_PRESETS[0];
  const env = ENV_MODELS.find(e => e.id === opts.envId) || ENV_MODELS[2];
  const freqHz = opts.freqHz > 0 ? opts.freqHz : preset.freqHz;
  const s11Db = isFinite(opts.s11Db) ? opts.s11Db : -10;
  const coaxLossDb = Math.max(0, isFinite(opts.coaxLossDb) ? opts.coaxLossDb : 0);

  const impact = calcLinkImpact(s11Db);
  const mismatchLossDb = impact.mismatchDb;
  const totalLossDb = mismatchLossDb + coaxLossDb;

  const idealMcl = preset.txDbm + preset.antGainDbi * 2 - preset.rxSensDbm;
  const actualMcl = idealMcl - totalLossDb;
  const fMHz = freqHz / 1e6;
  const fspl1Km = 32.45 + 20 * Math.log10(Math.max(1, fMHz));

  const idealKm = Math.pow(10, (idealMcl - fspl1Km) / (10 * env.n));
  const actualKm = Math.pow(10, (actualMcl - fspl1Km) / (10 * env.n));
  const lostKm = Math.max(0, idealKm - actualKm);
  const lostPct = idealKm > 0 ? (lostKm / idealKm) * 100 : 0;

  return {
    preset,
    env,
    idealMcl,
    actualMcl,
    mismatchLossDb,
    coaxLossDb,
    totalLossDb,
    idealKm,
    actualKm,
    lostKm,
    lostPct
  };
}

/* =========================================================
 * PHASE 5.1-F — Co-Site Antenna Isolation / Desense
 * ========================================================= */
const COSITE_VICTIMS = [
  { id: 'as923',  label: 'AS923 / PH LoRa (915–928)', startHz: 915e6,  stopHz: 928e6 },
  { id: 'eu868',  label: 'EU868 LoRa (863–870)',      startHz: 863e6,  stopHz: 870e6 },
  { id: 'lora433',label: '433 LoRa (433–435)',        startHz: 433e6,  stopHz: 435e6 },
  { id: 'gnss',   label: 'GNSS L1 (1573–1578)',       startHz: 1573e6, stopHz: 1578e6 },
  { id: 'wifi24', label: '2.4G Wi-Fi / BLE (2400–2483.5)', startHz: 2400e6, stopHz: 2483.5e6 }
];

function calcCositeDesense(s21D, startHz, stopHz, txDbm) {
  if (txDbm == null) txDbm = 23;
  if (!s21D || !s21D.f || !s21D.f.length) return null;
  let maxS21 = -Infinity, maxF = 0, count = 0;
  for (let i = 0; i < s21D.f.length; i++) {
    if (s21D.f[i] >= startHz && s21D.f[i] <= stopHz) {
      count++;
      if (s21D.s21db[i] > maxS21) { maxS21 = s21D.s21db[i]; maxF = s21D.f[i]; }
    }
  }
  if (!count) return null;
  const isolationDb = -maxS21;
  const coupledDbm = txDbm + maxS21;
  const status = isolationDb >= 25 ? 'pass' : isolationDb >= 15 ? 'warn' : 'fail';
  const advice = status === 'pass'
    ? 'Strong co-site isolation — low risk of LNA desense.'
    : status === 'warn'
      ? 'Marginal isolation — separate antennas further or add a band-pass / notch filter.'
      : 'High desense risk — aggressor TX will overload victim RX! Increase spacing or add a SAW filter.';
  return { maxS21Db: maxS21, maxFreqHz: maxF, isolationDb, coupledDbm, status, advice };
}

/* =========================================================
 * PHASE 5.1-G — Batch QC Golden ±2σ Envelope & Anomaly Detector
 * ========================================================= */
function computeQcEnvelope(passRows) {
  const rows = (passRows || []).filter(r => r && r.pass && Array.isArray(r.f) && Array.isArray(r.s11db) && r.f.length >= 10);
  if (rows.length < 3) return null;
  const ref = rows[0];
  const n = ref.f.length;
  const f0 = ref.f[0], f1 = ref.f[n - 1];
  const matching = rows.filter(r => r.f.length === n && Math.abs(r.f[0] - f0) < 1 && Math.abs(r.f[n - 1] - f1) < 1);
  if (matching.length < 3) return null;

  const mean = new Array(n);
  const std = new Array(n);
  const upper = new Array(n);
  const lower = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const r of matching) s += r.s11db[i];
    const m = s / matching.length;
    let v = 0;
    for (const r of matching) {
      const df = r.s11db[i] - m;
      v += df * df;
    }
    const sd = Math.sqrt(v / matching.length);
    mean[i] = m;
    std[i] = sd;
    upper[i] = m + 2 * sd;
    lower[i] = m - 2 * sd;
  }

  let dipSum = 0, bestSum = 0;
  for (const r of matching) {
    dipSum += r.dipFreqHz || 0;
    bestSum += r.bestDb || 0;
  }
  const meanDipHz = dipSum / matching.length;
  const meanBestDb = bestSum / matching.length;
  let dipVar = 0;
  for (const r of matching) dipVar += ((r.dipFreqHz || 0) - meanDipHz) * ((r.dipFreqHz || 0) - meanDipHz);
  const stdDipHz = Math.sqrt(dipVar / matching.length);

  return { count: matching.length, f: ref.f.slice(), mean, std, upper, lower, meanDipHz, stdDipHz, meanBestDb };
}

function checkQcAnomaly(d, env) {
  if (!d || !env || !Array.isArray(d.f) || d.f.length !== env.f.length) {
    return { anomaly: false, outlierFrac: 0, dipShiftHz: 0, reason: '' };
  }
  let out = 0;
  const n = d.f.length;
  for (let i = 0; i < n; i++) {
    const tol = Math.max(2.5 * env.std[i], 1.5);
    if (Math.abs(d.s11db[i] - env.mean[i]) > tol) out++;
  }
  const outlierFrac = out / n;
  const dipHz = d.f[d.minIdx];
  const dipShiftHz = dipHz - env.meanDipHz;
  const span = d.f[n - 1] - d.f[0];
  const dipLimit = Math.max(3 * env.stdDipHz, span * 0.03);
  const anomaly = outlierFrac > 0.20 || Math.abs(dipShiftHz) > dipLimit;
  const reason = anomaly
    ? `Deviates from ${env.count}-unit golden ±2σ envelope (${Math.round(outlierFrac * 100)}% trace outliers, dip shift ${(dipShiftHz / 1e6).toFixed(1)} MHz)`
    : '';
  return { anomaly, outlierFrac, dipShiftHz, reason };
}

/* =========================================================
 * PHASE 5.2-A — Complex Adaptive Denoising (SavGol & Live Kalman)
 * ========================================================= */
function complexSavGolDenoise(points, mode) {
  if (!Array.isArray(points) || points.length < 5 || mode === 'off') {
    return Array.isArray(points) ? points.map(p => Object.assign({}, p)) : points;
  }
  const n = points.length;
  const out = points.map(p => Object.assign({}, p));
  const weights = [-3, 12, 17, 12, -3];
  for (let i = 2; i < n - 2; i++) {
    const f = points[i].f;
    let blend = 1.0;
    if (mode !== 'strong') {
      if (f <= 1.2e9) continue;
      blend = f >= 2.0e9 ? 1.0 : (f - 1.2e9) / 0.8e9;
    }
    const gC = Math.hypot(points[i].s11r || 0, points[i].s11i || 0);
    const gL = Math.hypot(points[i - 1].s11r || 0, points[i - 1].s11i || 0);
    const gR = Math.hypot(points[i + 1].s11r || 0, points[i + 1].s11i || 0);
    // Sharpness guard: preserve razor-sharp deep dips
    if (gC < 0.35 && gC < gL && gC < gR) blend *= 0.5;

    let sr = 0, si = 0, tr = 0, ti = 0;
    for (let k = -2; k <= 2; k++) {
      const w = weights[k + 2];
      const pt = points[i + k];
      sr += w * (pt.s11r || 0);
      si += w * (pt.s11i || 0);
      tr += w * (pt.s21r || 0);
      ti += w * (pt.s21i || 0);
    }
    sr /= 35; si /= 35; tr /= 35; ti /= 35;
    out[i].s11r = (points[i].s11r || 0) * (1 - blend) + sr * blend;
    out[i].s11i = (points[i].s11i || 0) * (1 - blend) + si * blend;
    out[i].s21r = (points[i].s21r || 0) * (1 - blend) + tr * blend;
    out[i].s21i = (points[i].s21i || 0) * (1 - blend) + ti * blend;
  }
  return out;
}

function adaptiveKalmanFilter(prevPts, newPts) {
  if (!Array.isArray(newPts)) return newPts;
  if (!Array.isArray(prevPts) || prevPts.length !== newPts.length || !newPts.length) {
    return newPts.map(p => Object.assign({}, p));
  }
  if (Math.abs(prevPts[0].f - newPts[0].f) > 1 || Math.abs(prevPts[prevPts.length - 1].f - newPts[newPts.length - 1].f) > 1) {
    return newPts.map(p => Object.assign({}, p));
  }
  const out = new Array(newPts.length);
  for (let i = 0; i < newPts.length; i++) {
    const a = prevPts[i], b = newPts[i];
    const dr = (b.s11r || 0) - (a.s11r || 0);
    const di = (b.s11i || 0) - (a.s11i || 0);
    const e2 = dr * dr + di * di;
    const K = rfClamp(0.20 + 0.80 * (e2 / (e2 + 0.035 * 0.035)), 0.20, 0.98);
    out[i] = Object.assign({}, b, {
      s11r: (a.s11r || 0) + K * dr,
      s11i: (a.s11i || 0) + K * di,
      s21r: (a.s21r || 0) + K * ((b.s21r || 0) - (a.s21r || 0)),
      s21i: (a.s21i || 0) + K * ((b.s21i || 0) - (a.s21i || 0))
    });
  }
  return out;
}

/* =========================================================
 * PHASE 5.2-B — Vector Fitting Dip Super-Resolution & Loaded Q
 * ========================================================= */
function solveComplex3x3(A, b) {
  const M = A.map((row, r) => row.map(c => ({ re: c.re, im: c.im })).concat([{ re: b[r].re, im: b[r].im }]));
  for (let col = 0; col < 3; col++) {
    let piv = col, best = 0;
    for (let r = col; r < 3; r++) {
      const m = Math.hypot(M[r][col].re, M[r][col].im);
      if (m > best) { best = m; piv = r; }
    }
    if (best < 1e-12) return null;
    if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
    const pv = M[col][col];
    for (let c = col; c < 4; c++) M[col][c] = cDiv(M[col][c], pv);
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c < 4; c++) M[r][c] = cSub(M[r][c], cMul(f, M[col][c]));
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

function vectorFitDip(points, dipIdx) {
  if (!Array.isArray(points) || points.length < 5 || dipIdx < 0 || dipIdx >= points.length) {
    return { fitValid: false };
  }
  const halfW = Math.min(4, dipIdx, points.length - 1 - dipIdx);
  if (halfW < 2) return { fitValid: false };
  const lo = dipIdx - halfW, hi = dipIdx + halfW;
  const fMin = points[lo].f, fMax = points[hi].f;
  const fc = 0.5 * (fMin + fMax);
  const halfSpan = 0.5 * (fMax - fMin);
  if (!(halfSpan > 0)) return { fitValid: false };

  // Build normal equations A^H A x = A^H y for [a0, a1, b1]
  const ATA = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => ({ re: 0, im: 0 })));
  const ATy = Array.from({ length: 3 }, () => ({ re: 0, im: 0 }));
  for (let k = lo; k <= hi; k++) {
    const u = (points[k].f - fc) / halfSpan;
    const g = { re: points[k].s11r || 0, im: points[k].s11i || 0 };
    const ju = { re: 0, im: u };
    const row = [
      { re: 1, im: 0 },
      ju,
      { re: -g.re * ju.re + g.im * ju.im, im: -(g.re * ju.im + g.im * ju.re) } // -g * ju
    ];
    for (let r = 0; r < 3; r++) {
      const rConj = { re: row[r].re, im: -row[r].im };
      ATy[r] = cAdd(ATy[r], cMul(rConj, g));
      for (let c = 0; c < 3; c++) {
        ATA[r][c] = cAdd(ATA[r][c], cMul(rConj, row[c]));
      }
    }
  }
  const sol = solveComplex3x3(ATA, ATy);
  if (!sol) return { fitValid: false };
  const a0 = sol[0], a1 = sol[1], b1 = sol[2];
  // Pole s_p = -1 / b1 = -alpha + j*u0
  const sp = cDiv({ re: -1, im: 0 }, b1);
  const alpha = -sp.re;
  if (!(alpha > 0.01) || Math.abs(sp.im) > 1.25) return { fitValid: false };

  let bestMag = Infinity, bestU = 0;
  for (let m = 0; m <= 40; m++) {
    const u = -1 + 2 * (m / 40);
    const ju = { re: 0, im: u };
    const num = cAdd(a0, cMul(a1, ju));
    const den = cAdd({ re: 1, im: 0 }, cMul(b1, ju));
    const g = cDiv(num, den);
    const mag = Math.min(1, Math.hypot(g.re, g.im));
    if (mag < bestMag) { bestMag = mag; bestU = u; }
  }
  const fitFreqHz = fc + bestU * halfSpan;
  const fitS11Db = 20 * Math.log10(Math.max(bestMag, 1e-6));
  const alphaHz = alpha * halfSpan;
  const fitQ = alphaHz > 0 ? fitFreqHz / (2 * alphaHz) : 0;
  if (!isFinite(fitFreqHz) || !isFinite(fitS11Db) || fitQ < 0.5 || fitQ > 5000) {
    return { fitValid: false };
  }
  return { fitValid: true, fitFreqHz, fitS11Db, fitQ };
}

function enhanceResonancesWithVFit(points, resonances) {
  if (!Array.isArray(resonances) || !Array.isArray(points)) return resonances || [];
  return resonances.map(r => {
    const vf = vectorFitDip(points, r.i);
    return vf.fitValid ? Object.assign({}, r, vf) : Object.assign({}, r, { fitValid: false });
  });
}

/* ---------- Node / browser dual export ---------- */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RF_C, rfClamp, rfFindResonances, classifyMysteryAntenna,
    calcLinkImpact, calcTrimGuideMm, calcRefDetune,
    applyPortExtClient,
    E12_MANTISSA, E24_MANTISSA, snapSMD, formatLC,
    cAdd, cSub, cMul, cDiv, cPar,
    calcPiMatch, calcLMatchNetworks, simulateNetworkSweep, rfZOf, rfDerive,
    COAX_PRESETS, rfFFT, computeTDR,
    computeGroupDelay, detectDummyLoad,
    buildFingerprintVector, matchFingerprints,
    applyTimeDomainGate, optimizeMatchOverBand,
    LINK_PRESETS, ENV_MODELS, calcLinkBudget,
    COSITE_VICTIMS, calcCositeDesense,
    computeQcEnvelope, checkQcAnomaly,
    complexSavGolDenoise, adaptiveKalmanFilter, vectorFitDip, enhanceResonancesWithVFit
  };
}
