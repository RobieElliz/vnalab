'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Ubiquiti UniFi Light Workbench */

const RF_TIPS = [
  'S11 ≤ −10 dB means 90%+ of your transmitter power is radiating into the air.',
  'S11 ≤ −15 dB is great (VSWR ≤ 1.43) — 96.8% power efficiency.',
  'Plastic enclosures & nearby metal usually shift antenna resonance DOWN by 20–60 MHz.',
  'One Master Calibration covers every IoT band — no need to recalibrate when zooming.',
  'Holding a monopole antenna acts like a ground plane and shifts the dip frequency.',
  'AS923-3 in the Philippines operates at 915–928 MHz (Cubicore gateways run 916.6 MHz).',
  'Smart / Globe / DITO PH LTE mainly use B28 (700), B3 (1800), B1 (2100) & B40 (2300).'
];

const QUICK_BENCH = [
  { label: '433 LoRa', sub: '410–455 MHz', mode: 'lora', subId: 'lora_433' },
  { label: 'EU868 LoRa', sub: '852–882 MHz', mode: 'lora', subId: 'lora_eu868' },
  { label: 'AS923-3 PH', sub: '900–940 MHz', mode: 'lora', subId: 'lora_as923' },
  { label: 'PH LTE All', sub: '650–2750 MHz', mode: 'lte', subId: 'lte_all' },
  { label: '2.4G Wi-Fi', sub: '2340–2540 MHz', mode: 'wifi', subId: 'wifi_2g4' },
  { label: 'GNSS L1', sub: '1540–1620 MHz', mode: 'gnss', subId: 'gnss_l1' }
];

const MODE_SPANS = {
  lte: '650M – 2.75G',
  lora: '400M – 960M',
  wifi: '2.34G – 2.54G',
  gnss: '1.54G – 1.62G'
};

const RING_CIRC = 2 * Math.PI * 34;

const S = {
  tab: 'home',
  connected: false, info: null, limits: null,
  params: { startHz: 410e6, stopHz: 455e6, points: 201, spacing: 'lin' },
  inputMode: 'ss',
  live: false,
  streaming: false,
  streamTarget: null,
  sweepMinimized: false,
  audioOn: false,
  lastChimeAt: 0,
  tipIdx: 0,
  tipTimer: null,
  cal: { valid: false, standards: [], portExtPs: 0, hasThru: false },
  calProfiles: [],
  fingerprints: [],
  presets: [], iotBands: [], antennaModes: [],
  // Antenna Test Studio state
  testModeId: 'lte',
  testSubId: 'lte_all',
  avg: 1,
  testData: null, testD: null, testPhaseOK: false,
  testRefData: null, testRefD: null,
  testRange: { a: 650e6, b: 2750e6, log: true },
  testTrails: [],
  testMarkerHz: null,
  // Full Scan & Tune state
  ovData: null, ovD: null, ovRange: { a: 0.5e6, b: 4.4e9, log: true },
  data: null, dataBase: null, d: null, phaseOK: false,
  trails: [],
  refData: null, refD: null,
  snaps: [],
  markerHz: null,
  range: { a: 410e6, b: 455e6, log: false },
  drag: null,
  // Phase 4 — Port extension preview state
  portExtPsUI: 0, prevCalPE: null,
  // Phase 5 — Matching network simulator state
  matchTopo: 'l', matchSeries: 'ideal', matchQ: 2, matchLossy: false,
  selectedMatchIdx: 0, simD: null, simPoints: null, bandOptResult: null,
  // Phase 5.1 — Time-Domain Gate & Group Delay toggle
  tdGateOn: false, tdGateStopM: 0.45, tdGateRawD: null, rxMode: 'rx',
  // Phase 5.2 — Adaptive Denoise & Live Kalman state
  denoise: 'auto', kalmanPrevTest: null, kalmanPrevDetail: null, testDataRaw: null,
  // Phase 6/7 — TDR & S21 state
  toolsSub: 'tdr',
  tdrData: null, tdrD: null, tdr: null,
  s21Data: null, s21D: null, s21ShowS11: false, s21MarkerHz: null,
  // Phase 8 — Batch QC state
  qcRows: [], qcSeq: 0, qcData: null, qcD: null, qcGolden: null, qcEnvelope: null,
  qcBands: [], qcSerialActive: '', qcPending: null, qcLastResult: null, qcSpecActive: null
};

const $ = s => document.querySelector(s);

let toastTimer = null;
function toast(msg, bad) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('bad', !!bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function animateNumber(el, target, fmt, ms = 320) {
  if (!el || !isFinite(target)) return;
  const start = 0;
  const t0 = performance.now();
  const step = now => {
    const k = Math.min(1, (now - t0) / ms);
    const ease = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(start + (target - start) * ease);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

let audioCtx = null;
function maybeChime(bestDb) {
  if (!S.audioOn || !isFinite(bestDb) || bestDb > -10) return;
  const now = performance.now();
  if (now - S.lastChimeAt < 750) return;
  S.lastChimeAt = now;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = bestDb < -15 ? 880 : 660;
    gain.gain.setValueAtTime(0.05, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.14);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + 0.15);
  } catch (e) { /* ignore */ }
}

/* ---------- v5 helpers ---------- */
function fmtRangeImpact(rl) {
  if (!(rl < -0.01)) return '—';
  const li = calcLinkImpact(rl);
  const d = li.rangeDeltaPct;
  return `${li.rangePct.toFixed(1)}% (${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}%)`;
}

function fmtHzDelta(df) {
  if (!isFinite(df)) return '—';
  return (df >= 0 ? '+' : '-') + hz(Math.abs(df));
}

function pushRemoteHint(modeId, bestHz, bestS11Db, verdict, trimHint) {
  if (!S.connected) return;
  api('/api/remote-hint', { modeId, bestHz, bestS11Db, verdict, trimHint }).catch(() => {});
}

async function api(path, body, method) {
  const opt = { method: method || (body !== undefined ? 'POST' : 'GET') };
  if (body !== undefined) {
    opt.headers = { 'Content-Type': 'application/json' };
    opt.body = JSON.stringify(body);
  }
  let res;
  try { res = await fetch(path, opt); }
  catch (e) { throw new Error('Cannot reach VNA Lab backend — is its console window open?'); }
  const txt = await res.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch (e) { /* ignore */ }
  if (!res.ok) throw new Error((json && json.error) || txt || res.statusText);
  return json;
}

function switchTab(name) {
  S.tab = name;
  document.querySelectorAll('.tab').forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.dataset.view === name));
  if (name === 'test' && !$('#testModePills').children.length) renderTestChrome();
  requestAnimationFrame(redrawAll);
}

/* ---------- Live Sweeping Modal + Minimized Corner Pill ---------- */
function openSweepModal(target, startHz, stopHz) {
  S.sweepMinimized = false;
  const titleMap = {
    test: S.testModeId === 'mystery' ? 'Auto-Identifying Antenna…' : 'Sweeping Antenna Band…',
    overview: 'Full-Spectrum Sweep…',
    detail: 'Sweeping Detail Span…',
    tdr: 'Sweeping TDR Span…',
    s21: 'Sweeping Port 2 S21…',
    qc: 'Batch QC Unit Sweep…'
  };
  $('#swTitle').textContent = titleMap[target] || 'Sweeping Spectrum…';
  $('#swSpan').textContent = `${hz(startHz)} – ${hz(stopHz)}`;
  $('#swPct').textContent = '0%';
  $('#swFreq').textContent = hz(startHz);
  $('#swPts').textContent = 'Starting…';
  $('#swRingProg').style.strokeDashoffset = String(RING_CIRC);
  $('#swTip').textContent = RF_TIPS[S.tipIdx % RF_TIPS.length];
  $('#sweepModal').classList.remove('hidden');
  drawSweepSparkline($('#cvSweepMini'), null, startHz, stopHz, 'lin');
}

function updateSweepModal(pr) {
  const pct = pr.total > 0 ? Math.max(0, Math.min(100, Math.round((pr.done / pr.total) * 100))) : 0;
  if (!S.sweepMinimized && !$('#sweepModal').classList.contains('hidden')) {
    $('#swPct').textContent = `${pct}%`;
    $('#swFreq').textContent = hzPrecise(pr.currentHz);
    $('#swPts').textContent = `${pr.done} / ${pr.total} pts`;
    $('#swRingProg').style.strokeDashoffset = String(RING_CIRC * (1 - pct / 100));
    drawSweepSparkline($('#cvSweepMini'), pr.points, pr.startHz, pr.stopHz, pr.spacing);
  }
}

function closeSweepModal() {
  $('#sweepModal').classList.add('hidden');
  S.sweepMinimized = false;
}

function setProgressUI(pct, label, active) {
  const fill = $('#progressFill');
  const box = $('#sweepToast');
  const cancelBtn = $('#btnCancel');
  if (!active) {
    fill.classList.remove('indet');
    fill.style.width = '0%';
    box.classList.add('hidden');
    cancelBtn.classList.add('hidden');
    clearInterval(S.tipTimer); S.tipTimer = null;
    closeSweepModal();
    return;
  }
  cancelBtn.classList.remove('hidden');
  box.classList.toggle('hidden', !S.sweepMinimized);
  $('#stProg').textContent = label || 'Sweeping…';
  if (!S.tipTimer) {
    $('#stTip').textContent = RF_TIPS[S.tipIdx % RF_TIPS.length];
    S.tipTimer = setInterval(() => {
      S.tipIdx++;
      const tip = RF_TIPS[S.tipIdx % RF_TIPS.length];
      $('#stTip').textContent = tip;
      if ($('#swTip')) $('#swTip').textContent = tip;
    }, 2800);
  }
  if (pct == null) { fill.classList.add('indet'); fill.style.width = ''; }
  else { fill.classList.remove('indet'); fill.style.width = `${Math.max(2, Math.min(100, pct))}%`; }
}

/* ---------- Stimulus helpers ---------- */
function syncCSToSS() {
  const c = parseFloat($('#center').value) || 0, sp = parseFloat($('#span').value) || 1;
  $('#start').value = +Math.max(0.05, c - sp / 2).toFixed(6);
  $('#stop').value = +(c + sp / 2).toFixed(6);
}
function syncSSToCS() {
  const a = parseFloat($('#start').value) || 0.05, b = parseFloat($('#stop').value) || 1;
  $('#center').value = +((a + b) / 2).toFixed(6);
  $('#span').value = +Math.max(0.1, b - a).toFixed(6);
}
function getDetailParams() {
  if (S.inputMode === 'cs') syncCSToSS();
  return {
    startHz: parseFloat($('#start').value) * 1e6,
    stopHz: parseFloat($('#stop').value) * 1e6,
    points: Math.max(3, Math.min(2000, Math.round(parseFloat($('#points').value)))),
    spacing: $('#spacing').value || 'lin',
    avg: S.avg || 1
  };
}
function applyParams(p) {
  $('#start').value = +(p.startHz / 1e6).toFixed(6);
  $('#stop').value = +(p.stopHz / 1e6).toFixed(6);
  $('#points').value = p.points;
  $('#spacing').value = p.spacing || 'lin';
  syncSSToCS();
}

/* ---------- Home & Antenna Test Studio ---------- */
function activeTestMode() {
  return S.antennaModes.find(m => m.id === S.testModeId) || S.antennaModes[0];
}
function activeTestSub() {
  const m = activeTestMode();
  if (!m) return null;
  return m.subViews.find(s => s.id === S.testSubId) || m.subViews[0];
}

function renderHomeMenu() {
  const grid = $('#homeModeGrid');
  if (grid && S.antennaModes.length) {
    const bandModes = S.antennaModes.filter(m => m.id !== 'mystery');
    grid.innerHTML = bandModes.map((m, idx) => `
      <button type="button" class="mode-card" style="--i:${idx}" data-pick-mode="${m.id}">
        <div class="mc-top">
          <span class="mc-well ${m.id}">${svgIcon(m.id, 18)}</span>
          <span class="mc-span">${MODE_SPANS[m.id] || ''}</span>
        </div>
        <div class="mc-title">${m.title}</div>
        <div class="mc-desc">${m.tagline}</div>
        <div class="mc-foot">
          <span>Open Band Studio</span>
          ${svgIcon('arrowRight', 13)}
        </div>
      </button>
    `).join('');
    grid.querySelectorAll('[data-pick-mode]').forEach(b => {
      b.onclick = () => launchAntennaTest(b.dataset.pickMode);
    });
  }

  const qg = $('#homeQuickGrid');
  if (qg && !qg.children.length) {
    qg.innerHTML = QUICK_BENCH.map(q => `
      <button type="button" class="qbtn" data-qmode="${q.mode}" data-qsub="${q.subId}">
        <div><b>${q.label}</b><span>${q.sub}</span></div>
        ${svgIcon('arrowRight', 13)}
      </button>
    `).join('');
    qg.querySelectorAll('[data-qmode]').forEach(b => {
      b.onclick = () => launchAntennaTest(b.dataset.qmode, b.dataset.qsub);
    });
  }
}

function renderTestChrome() {
  const mp = $('#testModePills');
  const sp = $('#testSubPills');
  const mode = activeTestMode();
  if (!mode) return;
  const shortMode = { lte: 'LTE', lora: 'LoRa', wifi: 'Wi-Fi 2.4G', gnss: 'GNSS L1', mystery: 'Mystery' };
  mp.innerHTML = S.antennaModes.map(m =>
    `<button type="button" class="mpill ${m.id === mode.id ? 'active' : ''}" data-tm="${m.id}" data-mode="${m.id}" title="${m.title}">${svgIcon(m.id, 13)}<span>${shortMode[m.id] || m.title}</span></button>`
  ).join('');
  mp.querySelectorAll('[data-tm]').forEach(b => {
    b.onclick = () => launchAntennaTest(b.dataset.tm);
  });

  sp.innerHTML = mode.subViews.map(sv =>
    `<button type="button" class="spill ${sv.id === S.testSubId ? 'active' : ''}" data-ts="${sv.id}">${sv.label}</button>`
  ).join('');
  sp.querySelectorAll('[data-ts]').forEach(b => {
    b.onclick = () => {
      S.testSubId = b.dataset.ts;
      S.testData = null; S.testD = null; S.testTrails = []; S.testMarkerHz = null;
      renderTestChrome();
      updateTestAnalysis(false);
      redrawAll();
    };
  });

  const svCur = activeTestSub();
  $('#testChartTitle').innerHTML = `${svgIcon(mode.id, 15)}<span>${mode.title} — Color-Coded S11</span>`;
  if (!S.testData && $('#testMeta')) {
    $('#testMeta').textContent = svCur ? `Ready (${hz(svCur.startHz)}–${hz(svCur.stopHz)}) — click Run Test` : '—';
  }
}

function launchAntennaTest(modeId, autoSubId, autoRun = false) {
  S.testModeId = modeId;
  const m = activeTestMode();
  if (m) S.testSubId = autoSubId || (m.subViews[0] && m.subViews[0].id);
  S.testData = null;
  S.testD = null;
  S.testTrails = [];
  S.testMarkerHz = null;
  switchTab('test');
  renderTestChrome();
  updateTestAnalysis(false);
  redrawAll();
  if (autoRun) runAntennaTest();
}

async function runAntennaTest() {
  if (!S.connected) return toast('No VNA connected', true);
  const sv = activeTestSub();
  if (!sv) return;
  const p = { startHz: sv.startHz, stopHz: sv.stopHz, points: sv.points, spacing: sv.spacing, avg: S.avg || 1, target: 'test' };
  try { await api('/api/sweep', p); } catch (e) {
    if (!/cancel/i.test(e.message)) toast(e.message, true);
  }
}

function evaluateZones(d, zones, modeId) {
  const results = [];
  const isLTE = modeId === 'lte';
  for (const z of zones) {
    if (d.f[0] > z.stopHz || d.f[d.f.length - 1] < z.startHz) continue;
    let best = 999, worst = -999, bestF = z.startHz, count = 0;
    for (let i = 0; i < d.f.length; i++) {
      if (d.f[i] >= z.startHz && d.f[i] <= z.stopHz) {
        count++;
        if (d.s11db[i] < best) { best = d.s11db[i]; bestF = d.f[i]; }
        if (d.s11db[i] > worst) worst = d.s11db[i];
      }
    }
    if (!count) continue;
    let grade, word;
    if (isLTE) {
      if (worst <= -10) { grade = 'pass'; word = 'GREAT'; }
      else if (best <= -10 && worst <= -6) { grade = 'pass'; word = 'GOOD'; }
      else if (best <= -10) { grade = 'warn'; word = 'PARTIAL'; }
      else if (best <= -6) { grade = 'warn'; word = 'USABLE'; }
      else { grade = 'fail'; word = 'POOR'; }
    } else {
      grade = worst <= -10 ? 'pass' : best <= -10 ? 'warn' : best <= -6 ? 'warn' : 'fail';
      word = worst <= -12 ? 'EXCELLENT' : worst <= -10 ? 'GOOD' : best <= -10 ? 'PARTIAL' : best <= -6 ? 'WEAK' : 'POOR';
    }
    const radPct = Math.max(0, Math.min(100, (1 - Math.pow(10, best / 10)) * 100));
    results.push({ zone: z, best, worst, bestF, grade, word, radPct });
  }
  return results;
}

function openMysteryModal(d, res) {
  const emblem = $('#mysIconWrap');
  const badge = $('#mysBadge');
  const title = $('#mysTitle');
  const sub = $('#mysSub');
  const openBtn = $('#mysOpenModeBtn');
  openBtn.classList.add('hidden');
  const dips = (res && res.dips) || [];
  const top = res && res.top;
  const primary = res && res.primaryDip;

  if (top) {
    emblem.className = 'mys-emblem';
    emblem.innerHTML = svgIcon(top.mId, 22);
    badge.className = 'mys-badge';
    badge.textContent = `IDENTIFIED · ${res.confidence}%`;
    title.textContent = `${top.label} Antenna`;
    sub.textContent = `Strongest match across ${top.hits.length} band zone${top.hits.length > 1 ? 's' : ''}`;
    openBtn.classList.remove('hidden');
    openBtn.textContent = `Open in ${top.label} →`;
    openBtn.onclick = () => {
      $('#mysteryModal').classList.add('hidden');
      launchAntennaTest(top.mId, top.subId);
    };
  } else if (dips.length) {
    emblem.className = 'mys-emblem warn';
    emblem.innerHTML = svgIcon('mystery', 22);
    badge.className = 'mys-badge warn';
    badge.textContent = 'CUSTOM BAND';
    title.textContent = `Resonant near ${hz(primary ? primary.f : dips[0].f)}`;
    sub.textContent = 'Did not match standard LTE / LoRa / 2.4G / GNSS presets';
  } else {
    emblem.className = 'mys-emblem fail';
    emblem.innerHTML = svgIcon('warn', 22);
    badge.className = 'mys-badge fail';
    badge.textContent = 'NO RESONANCE';
    title.textContent = 'No Dip Below −7 dB Found';
    sub.textContent = 'Check Port 1 (CH0) connection or run Master Calibration';
  }

  const pF = primary ? primary.f : d.f[d.minIdx];
  const pDb = primary ? primary.rl : d.minDb;
  const pVswr = primary ? primary.vswr : d.vswr[d.minIdx];
  const radPct = Math.max(0, Math.min(100, (1 - Math.pow(10, pDb / 10)) * 100));
  $('#mysFreq').textContent = hz(pF);
  animateNumber($('#mysS11'), pDb, v => `${v.toFixed(1)} dB`);
  $('#mysVSWR').textContent = `${fmtVSWR(pVswr)} · ${radPct.toFixed(0)}%`;

  const list = $('#mysDipList');
  if (!dips.length) {
    list.innerHTML = '<div class="muted-empty" style="grid-column:span 2;padding:8px 0;">No distinct dips found below −7 dB.</div>';
  } else {
    const ordered = dips.slice().sort((a, b) => (b.dipScore || 0) - (a.dipScore || 0));
    list.innerHTML = ordered.slice(0, 4).map((r, idx) => {
      const tagsHtml = (r.tags || []).map(t => `<span class="tag-pill">${t}</span>`).join('');
      return `
      <div class="mys-dip-row">
        <div>
          <b>${hz(r.f)}</b>
          <small>#${idx + 1} · VSWR ${fmtVSWR(r.vswr)}${r.bw ? ` · BW ${hz(r.bw)}` : ''}</small>
          ${tagsHtml ? `<div class="sc-tags">${tagsHtml}</div>` : ''}
        </div>
        <span class="mys-dip-db ${r.rl <= -10 ? 'pass' : 'warn'}">${r.rl.toFixed(1)} dB</span>
      </div>`;
    }).join('');
  }

  $('#mysteryModal').classList.remove('hidden');
}

function updateTestAnalysis(showMysteryPopup = false) {
  const card = $('#testVerdictCard');
  const badge = $('#vbBadge');
  const title = $('#vbTitle');
  const text = $('#vbText');
  const actBtn = $('#vbActionBtn');
  const scBox = $('#testScorecard');
  actBtn.classList.add('hidden');

  if (!S.testD) {
    card.className = 'verdict-banner card';
    badge.textContent = 'READY';
    title.textContent = 'Click Run Test to sweep this band';
    text.textContent = 'Colored zones and thresholded S11 trace show antenna performance at a glance.';
    scBox.innerHTML = '';
    return;
  }

  const mode = activeTestMode();
  const d = S.testD;
  const guideChip = $('#vbGuideChip');
  if (guideChip) { guideChip.classList.add('hidden'); guideChip.innerHTML = ''; }
  const dummyWarn = $('#dummyWarnBanner');
  if (dummyWarn) {
    const dl = detectDummyLoad(S.testData, d);
    dummyWarn.classList.toggle('hidden', !dl.suspicious);
    if (dl.suspicious) $('#dummyWarnText').textContent = dl.reason;
  }
  const fpStrip = $('#fpMatchStrip');
  const fpRes = matchFingerprints(S.testData, S.fingerprints);
  if (fpStrip) {
    if (fpRes.best && fpRes.best.matched) {
      const sh = fpRes.best.shiftMHz;
      const shTxt = Math.abs(sh) >= 0.5 ? ` (${sh > 0 ? '+' : ''}${sh.toFixed(1)} MHz)` : '';
      fpStrip.textContent = `${fpRes.best.similarityPct}% match: ${fpRes.best.name}${shTxt}`;
      fpStrip.classList.remove('hidden');
    } else {
      fpStrip.classList.add('hidden');
    }
  }
  updateLinkBudgetUI();

  if (mode.id === 'mystery') {
    const cRes = classifyMysteryAntenna(d, S.antennaModes);
    const dips = cRes.dips;
    const top = cRes.top;
    const primary = cRes.primaryDip;

    if (top) {
      card.className = 'verdict-banner card pass flash';
      badge.textContent = `IDENTIFIED · ${cRes.confidence}%`;
      title.textContent = `Looks like a ${top.label} antenna`;
      const pTxt = primary ? `${hz(primary.f)} (${primary.rl.toFixed(1)} dB)` : '—';
      text.textContent = `Primary dip at ${pTxt} · ${top.label} match across ${top.hits.length} zone${top.hits.length > 1 ? 's' : ''}.`;
      actBtn.classList.remove('hidden');
      actBtn.textContent = `Open in ${top.label} →`;
      actBtn.onclick = () => launchAntennaTest(top.mId, top.subId);
    } else if (dips.length) {
      card.className = 'verdict-banner card warn flash';
      badge.textContent = 'CUSTOM BAND';
      title.textContent = `Best resonance at ${hz(primary ? primary.f : dips[0].f)} (${(primary ? primary.rl : dips[0].rl).toFixed(1)} dB)`;
      text.textContent = 'Did not match standard PH LTE / LoRa / 2.4G / GNSS bands directly — click any dip card below to zoom.';
    } else {
      card.className = 'verdict-banner card fail flash';
      badge.textContent = 'NO DIP';
      title.textContent = 'No resonance below −7 dB found';
      text.textContent = 'Check SMA connection on Port 1 (CH0), or run Master Calibration if S11 reads above 0 dB.';
    }

    const ordered = dips.slice().sort((a, b) => (b.dipScore || 0) - (a.dipScore || 0));
    scBox.innerHTML = ordered.map((r, idx) => {
      const isPrimary = primary && r === primary;
      const rankTag = isPrimary ? 'PRIMARY' : (r.rl <= -15 ? 'STRONG' : r.rl <= -10 ? 'GOOD' : 'USABLE');
      const cls = r.rl <= -10 ? 'pass' : 'warn';
      const tagsHtml = (r.tags || []).map(t => `<span class="tag-pill">${t}</span>`).join('');
      return `
        <button type="button" class="sc-card" style="--i:${idx}" data-myst-f="${r.f}">
          <div class="sc-top"><span class="sc-name">${hz(r.f)}</span><span class="sc-tag ${cls}">${rankTag}</span></div>
          <div class="sc-hero ${cls}" data-anim-db="${r.rl}">${r.rl.toFixed(1)} dB</div>
          <div class="sc-sub">VSWR ${fmtVSWR(r.vswr)} · ${(Math.max(0, 1 - Math.pow(10, r.rl / 10)) * 100).toFixed(0)}% rad${r.bw ? ` · BW ${hz(r.bw)}` : ''}</div>
          ${tagsHtml ? `<div class="sc-tags">${tagsHtml}</div>` : ''}
        </button>
      `;
    }).join('');
    scBox.querySelectorAll('[data-anim-db]').forEach(el => {
      animateNumber(el, parseFloat(el.dataset.animDb), v => `${v.toFixed(1)} dB`, 280);
    });
    scBox.querySelectorAll('[data-myst-f]').forEach(b => {
      b.onclick = () => {
        const f = parseFloat(b.dataset.mystF);
        zoomTo(f - Math.max(15e6, f * 0.06), f + Math.max(15e6, f * 0.06), true);
      };
    });
    if (showMysteryPopup) openMysteryModal(d, cRes);
    if (!S.live) pushRemoteHint(1, primary ? primary.f : 0, primary ? primary.rl : d.minDb,
      top ? 1 : (dips.length ? 2 : 3), 0);
    return;
  }

  // Scored modes (LTE, LoRa, Wi-Fi, GNSS) — NO completion popup, smooth live animation only
  const sv = activeTestSub();
  let zones = mode.zones || [];
  if (sv && sv.focusZone) {
    const fz = zones.find(z => z.id === sv.focusZone);
    if (fz) zones = [fz];
  }
  const res = evaluateZones(d, zones, mode.id);
  const good = res.filter(r => r.word === 'EXCELLENT' || r.word === 'GREAT' || r.word === 'GOOD');
  const part = res.filter(r => r.word === 'PARTIAL' || r.word === 'USABLE' || r.word === 'WEAK');

  if (good.length === res.length && res.length > 0) {
    card.className = 'verdict-banner card pass flash';
    badge.textContent = 'GREAT MATCH';
    title.textContent = `${mode.title} looks solid across ${good.map(g => g.zone.label).join(', ')}`;
  } else if (good.length > 0 || part.length > 0) {
    card.className = 'verdict-banner card warn flash';
    badge.textContent = good.length ? 'MULTI-BAND PARTIAL' : 'NEEDS TUNING';
    title.textContent = good.length
      ? `Strong on ${good.map(g => g.zone.label).join(', ')} · weaker elsewhere`
      : `Antenna is slightly off-center (best dip ${hz(d.f[d.minIdx])} @ ${d.minDb.toFixed(1)} dB)`;
  } else {
    card.className = 'verdict-banner card fail flash';
    badge.textContent = 'POOR MATCH';
    title.textContent = `Not resonant in ${mode.title} — best dip in sweep is ${hz(d.f[d.minIdx])} (${d.minDb.toFixed(1)} dB)`;
  }

  let guide = null;
  let guideTargetHz = 0;
  if (res.length === 1 && d.minDb <= -6) {
    const zone = res[0].zone;
    guideTargetHz = zone.pinHz || (zone.startHz + zone.stopHz) / 2;
    guide = calcTrimGuideMm(d.f[d.minIdx], guideTargetHz);
    const diff = d.f[d.minIdx] - guideTargetHz;
    if (guide.action === 'ON_TARGET') {
      text.textContent = `On target at ${hz(d.f[d.minIdx])} (${d.minDb.toFixed(1)} dB) — ${guide.label} (${zone.label} @ ${hz(guideTargetHz)}).`;
    } else if (guide.action === 'SHORTEN') {
      text.textContent = `Dip sits ${Math.abs(diff) > 0 ? hz(Math.abs(diff)) + ' ' : ''}${diff > 0 ? 'high' : 'low'} of ${hz(guideTargetHz)} — ${guide.label} (quarter-wave Vf 0.95) to raise resonance.`;
    } else {
      text.textContent = `Dip sits ${Math.abs(diff) > 0 ? hz(Math.abs(diff)) + ' ' : ''}${diff > 0 ? 'high' : 'low'} of ${hz(guideTargetHz)} — ${guide.label} (quarter-wave Vf 0.95) to lower resonance.`;
    }
  } else {
    text.textContent = 'Click any band card below to zoom closely into that single band in Tune.';
  }

  // Trim guide + delta-from-reference chip beside the verdict
  const chipParts = [];
  if (guide) {
    chipParts.push(`${svgIcon('trim', 12)}<b>${guide.label}</b>${res[0] && guideTargetHz ? ` → ${hz(guideTargetHz)}` : ''}`);
  }
  if (S.testRefD) {
    const rd = calcRefDetune(d, S.testRefD);
    if (rd) {
      chipParts.push(`ΔRef: ${fmtHzDelta(rd.dfHz)} (${rd.dS11 >= 0 ? '+' : ''}${rd.dS11.toFixed(1)} dB)`);
    }
  }
  if (guideChip && chipParts.length) {
    guideChip.classList.remove('hidden');
    guideChip.innerHTML = chipParts.join('<span class="vb-chip-sep">·</span>');
  }

  if (!S.live) {
    const vCode = card.classList.contains('pass') ? 1 : card.classList.contains('warn') ? 2 : 3;
    const trimCode = guide ? ({ SHORTEN: 1, EXTEND: 2, ON_TARGET: 3 }[guide.action] || 0) : 0;
    pushRemoteHint(1, d.f[d.minIdx], d.minDb, vCode, trimCode);
  }

  scBox.innerHTML = res.map((r, idx) => `
    <button type="button" class="sc-card" style="--i:${idx}" data-zstart="${r.zone.startHz}" data-zstop="${r.zone.stopHz}">
      <div class="sc-top">
        <span class="sc-name">${r.zone.label}</span>
        <span class="sc-tag ${r.grade}">${r.word}</span>
      </div>
      <div class="sc-hero ${r.grade}" data-anim-db="${r.best}">${r.best.toFixed(1)} dB</div>
      <div class="sc-sub">${r.radPct.toFixed(0)}% @ ${hz(r.bestF)} · min ${r.worst.toFixed(1)}</div>
    </button>
  `).join('');
  scBox.querySelectorAll('[data-anim-db]').forEach(el => {
    animateNumber(el, parseFloat(el.dataset.animDb), v => `${v.toFixed(1)} dB`, 280);
  });
  scBox.querySelectorAll('[data-zstart]').forEach(b => {
    b.onclick = () => {
      const a = parseFloat(b.dataset.zstart), c = parseFloat(b.dataset.zstop);
      const pad = Math.max(15e6, (c - a) * 0.6);
      zoomTo(a - pad, c + pad, true);
    };
  });
}

function local10dBBW(d, idx) {
  if (!d || d.s11db[idx] > -10) return 0;
  let lo = idx, hi = idx;
  while (lo > 0 && d.s11db[lo] <= -10) lo--;
  while (hi < d.f.length - 1 && d.s11db[hi] <= -10) hi++;
  return (hi - lo > 1) ? (d.f[hi] - d.f[lo]) : 0;
}

function updateTestMarkerHUD() {
  if (!S.testD || S.testMarkerHz == null) return;
  const d = S.testD, i = nearestIdx(d, S.testMarkerHz), f = d.f[i], rl = d.s11db[i];
  $('#tbFreq').textContent = hzPrecise(f);
  $('#tbS11').textContent = `${rl.toFixed(2)} dB`;
  $('#tbS11').style.color = rl <= -10 ? PALETTE.good : rl <= -6 ? PALETTE.warn : PALETTE.bad;
  $('#tbVSWR').textContent = fmtVSWR(d.vswr[i]);
  const rad = Math.max(0, Math.min(100, (1 - Math.pow(10, rl / 10)) * 100));
  $('#tbRad').textContent = `${rad.toFixed(1)}%`;
  if ($('#tbRange')) $('#tbRange').textContent = fmtRangeImpact(rl);
  const bw = local10dBBW(d, i);
  $('#tbBW').textContent = bw > 0 ? hz(bw) : '—';
  $('#tbZ').textContent = S.testPhaseOK ? `${d.R[i].toFixed(0)} ${d.X[i] >= 0 ? '+' : '−'}j${Math.abs(d.X[i]).toFixed(0)} Ω` : 'n/a';
  const mode = activeTestMode();
  const hit = (mode && mode.zones || []).find(z => f >= z.startHz && f <= z.stopHz);
  $('#tbZone').textContent = hit ? hit.label : 'Outside target';
  const rw = $('#tbRefWrap');
  if (S.testRefD) {
    const rv = interpArr(S.testRefD, S.testRefD.s11db, f);
    if (rv != null) {
      const delta = rl - rv; rw.classList.remove('hidden');
      $('#tbRef').textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} dB`;
      $('#tbRef').style.color = delta < -0.5 ? PALETTE.good : delta > 0.5 ? PALETTE.bad : '';
    } else rw.classList.add('hidden');
  } else rw.classList.add('hidden');
}

/* ---------- Tune & Overview helpers ---------- */
function updateUncalBanner() {
  const tr = S.tab === 'test' ? S.testD : (S.tab === 'scan' ? S.ovD : (S.tab === 'tune' ? S.d : null));
  if (!tr) { $('#uncalBanner').classList.add('hidden'); return; }
  let maxBelow3G = -999;
  for (let i = 0; i < tr.f.length; i++) {
    if (!S.cal.valid || tr.f[i] <= 3.0e9) {
      if (tr.s11db[i] > maxBelow3G) maxBelow3G = tr.s11db[i];
    }
  }
  $('#uncalBanner').classList.toggle('hidden', maxBelow3G <= 0.5);
}

function updateOverviewDips() {
  const box = $('#ovDips');
  if (!S.ovD) return;
  let rows = findResonances(S.ovD, 8);
  if (S.ovData && S.ovData.points) rows = enhanceResonancesWithVFit(S.ovData.points, rows);
  if (!rows.length) {
    box.innerHTML = '<span class="muted-empty">No distinct dips found.</span>';
    $('#ovDipMeta').textContent = '0 dips';
    return;
  }
  $('#ovDipMeta').textContent = `${rows.length} found — click to zoom & tune`;
  box.innerHTML = rows.map(r => {
    const fShow = r.fitValid ? r.fitFreqHz : r.f;
    const rlShow = r.fitValid ? r.fitS11Db : r.rl;
    const cls = rlShow <= -10 ? 'db-good' : rlShow <= -6 ? 'db-mid' : 'db-poor';
    const qTag = r.fitValid ? ` · Q ${r.fitQ.toFixed(0)}` : '';
    return `<button type="button" class="dip-chip" data-f="${fShow}"><b>${hz(fShow)}</b><span class="${cls}">${rlShow.toFixed(1)} dB</span><span style="color:#6B7280;font-size:11px;">VSWR ${fmtVSWR(r.vswr)}${qTag}</span></button>`;
  }).join('');
  box.querySelectorAll('.dip-chip').forEach(btn => {
    btn.onclick = () => { const f = parseFloat(btn.dataset.f), h = Math.max(10e6, f * 0.04); zoomTo(f - h, f + h, true); };
  });
}

function updateMarkerHUD() {
  if (!S.d || S.markerHz == null) return;
  const i = nearestIdx(S.d, S.markerHz), f = S.d.f[i], rl = S.d.s11db[i];
  $('#mbFreq').textContent = hzPrecise(f);
  $('#mbS11').textContent = `${rl.toFixed(2)} dB`;
  $('#mbS11').style.color = rl <= -10 ? PALETTE.good : rl <= -6 ? PALETTE.warn : PALETTE.bad;
  $('#mbVSWR').textContent = fmtVSWR(S.d.vswr[i]);
  $('#mbGamma').textContent = S.d.gamma[i].toFixed(3);
  $('#mbMM').textContent = fmtMM(S.d.mm[i], rl);
  if ($('#mbRange')) $('#mbRange').textContent = fmtRangeImpact(rl);
  $('#mbZ').textContent = S.phaseOK ? `${S.d.R[i].toFixed(0)} ${S.d.X[i] >= 0 ? '+' : '−'}j${Math.abs(S.d.X[i]).toFixed(0)} Ω` : 'n/a';
  const rw = $('#mbRefWrap');
  if (S.refD) {
    const rv = interpArr(S.refD, S.refD.s11db, f);
    if (rv != null) {
      const delta = rl - rv; rw.classList.remove('hidden');
      $('#mbRef').textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(2)} dB`;
      $('#mbRef').style.color = delta < -0.5 ? PALETTE.good : delta > 0.5 ? PALETTE.bad : '';
    } else rw.classList.add('hidden');
  } else rw.classList.add('hidden');
}

function updateResonances() {
  const box = $('#resonances');
  if (!S.d) return;
  let rows = findResonances(S.d, 10);
  if (S.data && S.data.points) rows = enhanceResonancesWithVFit(S.data.points, rows);
  if (!rows.length) { box.innerHTML = '<div class="muted-empty">No minima found.</div>'; $('#resMeta').textContent = '0'; return; }
  const cls = v => v <= -10 ? 'good' : v <= -6 ? 'mid' : 'poor';
  box.innerHTML = `<table><thead><tr><th>Freq</th><th>S11</th><th>VSWR</th><th>−10dB BW</th>${S.phaseOK ? '<th>Q</th><th>Z</th>' : ''}</tr></thead><tbody>${rows.map(r => {
    const fShow = r.fitValid ? r.fitFreqHz : r.f;
    const rlShow = r.fitValid ? r.fitS11Db : r.rl;
    const title = r.fitValid ? ` title="V-Fit sub-bin: ${hzPrecise(r.fitFreqHz)} (${r.fitS11Db.toFixed(2)} dB)"` : '';
    const qTxt = r.fitValid ? r.fitQ.toFixed(1) : '—';
    return `<tr class="clickable" data-f="${fShow}"${title}><td>${hzPrecise(fShow)}</td><td class="${cls(rlShow)}">${rlShow.toFixed(1)} dB</td><td>${fmtVSWR(r.vswr)}</td><td>${r.bw ? hz(r.bw) : '—'}</td>${S.phaseOK ? `<td>${qTxt}</td><td>${r.z[0].toFixed(0)}${r.z[1] >= 0 ? '+' : '−'}j${Math.abs(r.z[1]).toFixed(0)}</td>` : ''}</tr>`;
  }).join('')}</tbody></table>`;
  box.querySelectorAll('tr[data-f]').forEach(tr => { tr.onclick = () => { S.markerHz = parseFloat(tr.dataset.f); redrawAll(); }; });
  $('#resMeta').textContent = `${rows.length}`;
}

function selectedTargetBand() {
  const id = $('#targetBand').value;
  return id ? (S.iotBands.find(b => b.id === id) || null) : null;
}

function updateTargetEval() {
  const box = $('#targetResult'), tb = selectedTargetBand();
  if (!tb || (!S.d && !S.ovD)) { box.className = 'target-verdict'; box.innerHTML = 'Pick a band and run a sweep.'; return; }
  const useD = (S.d && S.d.f[0] <= tb.startHz && S.d.f[S.d.f.length - 1] >= tb.stopHz) ? S.d : (S.ovD && S.ovD.f[0] <= tb.startHz && S.ovD.f[S.ovD.f.length - 1] >= tb.stopHz) ? S.ovD : null;
  if (!useD) { box.className = 'target-verdict'; box.innerHTML = `<b>${hz(tb.startHz)}–${hz(tb.stopHz)}</b> outside current sweep.`; return; }
  let worst = -999, best = 999, bestF = tb.startHz, n = 0;
  for (let i = 0; i < useD.f.length; i++) {
    if (useD.f[i] >= tb.startHz && useD.f[i] <= tb.stopHz) { n++; if (useD.s11db[i] > worst) worst = useD.s11db[i]; if (useD.s11db[i] < best) { best = useD.s11db[i]; bestF = useD.f[i]; } }
  }
  if (!n) { box.className = 'target-verdict'; box.innerHTML = 'Not enough points in band.'; return; }
  const v = worst <= -10 ? 'pass' : worst <= -6 ? 'warn' : 'fail';
  const vswrW = (() => { const g = Math.min(Math.pow(10, worst / 20), 0.9999); return (1 + g) / (1 - g); })();
  box.className = `target-verdict ${v}`;
  box.innerHTML = `<span class="badge ${v}">${v.toUpperCase()}</span><b>${tb.label}</b><br>Worst: <b>${worst.toFixed(1)} dB</b> (VSWR ${fmtVSWR(vswrW)}) · Best: <b>${best.toFixed(1)} dB</b> @ ${hz(bestF)}`;
}

function fmtMatchNet(net) {
  return (net.elements || []).map(e => {
    const where = e.pos === 'shunt_src' ? 'Src' : e.pos === 'shunt_load' ? 'Load' : 'Ser';
    return `${where} ${e.kind} ${formatLC(e.kind, e.val)}`;
  }).join(' · ');
}

function sim10dBBWAt(d, f0) {
  if (!d || !d.f.length) return 0;
  const i = nearestIdx(d, f0);
  if (d.s11db[i] > -10) return 0;
  let lo = i, hi = i;
  while (lo > 0 && d.s11db[lo - 1] <= -10) lo--;
  while (hi < d.f.length - 1 && d.s11db[hi + 1] <= -10) hi++;
  return (hi > lo) ? d.f[hi] - d.f[lo] : 0;
}

function updateMatchBox() {
  const box = $('#matchBox');
  S.simD = null;
  S.simPoints = null;
  if (!S.d || !S.phaseOK || S.markerHz == null || !S.data || !S.data.points) {
    $('#matchFreq').textContent = '—';
    box.innerHTML = '<div class="muted-empty">Needs coherent phase at marker.</div>';
    return;
  }
  const i = nearestIdx(S.d, S.markerHz), f = S.d.f[i], R = S.d.R[i], X = S.d.X[i];
  $('#matchFreq').textContent = `${hzPrecise(f)} · Z=${R.toFixed(1)}${X >= 0 ? '+' : '−'}j${Math.abs(X).toFixed(1)} Ω`;

  if (S.bandOptResult) {
    const opt = S.bandOptResult;
    S.simD = opt.sim.d;
    S.simPoints = opt.sim.points;
    const interp = interpArr(opt.sim.d, opt.sim.d.s11db, f);
    const simDb = interp == null ? opt.sim.d.s11db[nearestIdx(opt.sim.d, f)] : interp;
    const bw10 = sim10dBBWAt(opt.sim.d, f);
    const cls = simDb <= -10 ? 'good' : simDb <= -6 ? 'warn' : 'bad';
    box.innerHTML = `<div class="match-grid">
      <button type="button" class="match-pill active" id="btnOptClear">
        <small>${opt.topo} (${S.matchSeries.toUpperCase()})</small>
        <b>${fmtMatchNet(opt)}</b>
      </button>
    </div>
    <div class="match-sim-bar">
      <span class="msb-k">Band Worst</span><b class="num ${opt.worstAfterDb <= -10 ? 'good' : 'warn'}">${opt.worstBeforeDb.toFixed(1)} → ${opt.worstAfterDb.toFixed(1)} dB</b>
      <span class="msb-sep">·</span>
      <span class="msb-k">Sim @ f0</span><b class="num ${cls}">${simDb.toFixed(1)} dB</b>
      <span class="msb-sep">·</span>
      <span class="msb-k">BW</span><b class="num">${bw10 > 0 ? hz(bw10) : '—'}</b>
    </div>`;
    const clr = $('#btnOptClear');
    if (clr) clr.onclick = () => { S.bandOptResult = null; updateMatchBox(); redrawAll(); };
    return;
  }

  let nets = [];
  let already = false;
  if (S.matchTopo === 'pi') {
    nets = calcPiMatch(R, X, f, S.matchQ || 2, 50);
  } else {
    const r = calcLMatchNetworks(R, X, f, 50);
    already = r.alreadyMatched;
    nets = r.solutions;
  }
  if (already) {
    box.innerHTML = `<div class="target-verdict pass"><span class="badge pass">MATCHED</span>Already close to 50 Ω — no matching network needed.</div>`;
    return;
  }
  if (!nets.length) {
    box.innerHTML = '<div class="muted-empty">No matching solution at this impedance.</div>';
    return;
  }
  if (S.selectedMatchIdx < 0 || S.selectedMatchIdx >= nets.length) S.selectedMatchIdx = 0;
  const selNet = nets[S.selectedMatchIdx];
  const sim = simulateNetworkSweep(S.data, selNet, S.matchSeries, S.matchLossy);
  S.simD = sim.d;
  S.simPoints = sim.points;
  const interp = interpArr(sim.d, sim.d.s11db, f);
  const simDb = interp == null ? sim.d.s11db[nearestIdx(sim.d, f)] : interp;
  const bw10 = sim10dBBWAt(sim.d, f);

  const cells = nets.map((net, idx) => {
    const active = idx === S.selectedMatchIdx ? ' active' : '';
    return `<button type="button" class="match-pill${active}" data-sim-idx="${idx}">
      <small>${net.topo}</small><b>${fmtMatchNet(net)}</b>
    </button>`;
  }).join('');
  const cls = simDb <= -10 ? 'good' : simDb <= -6 ? 'warn' : 'bad';
  box.innerHTML = `<div class="match-grid">${cells}</div>
    <div class="match-sim-bar">
      <span class="msb-k">Sim S11 @ f0</span><b class="num ${cls}">${simDb.toFixed(1)} dB</b>
      <span class="msb-sep">·</span>
      <span class="msb-k">Sim −10 dB BW</span><b class="num">${bw10 > 0 ? hz(bw10) : '—'}</b>
      <span class="msb-sep">·</span>
      <span class="msb-snap num">${sim.snappedLabels.join(' / ')}</span>
    </div>`;
  box.querySelectorAll('[data-sim-idx]').forEach(b => {
    b.onclick = () => {
      S.selectedMatchIdx = parseInt(b.dataset.simIdx, 10) || 0;
      updateMatchBox();
      redrawAll();
    };
  });
}

function updateCompareTable() {
  const box = $('#snapTable'), badge = $('#snapBadge');
  badge.textContent = String(S.snaps.length); badge.classList.toggle('hidden', S.snaps.length === 0);
  $('#cmpMeta').textContent = S.snaps.length ? `${S.snaps.length} overlaid` : 'Save snapshots to compare';
  if (!S.snaps.length) { box.innerHTML = '<div class="muted-empty">No snapshots yet. Click <b>+ Snapshot</b> (or press <code>S</code>).</div>'; return; }
  box.innerHTML = `<table><thead><tr><th>Snapshot</th><th>Span</th><th>Best Freq</th><th>Best S11</th><th>VSWR</th><th></th></tr></thead><tbody>${S.snaps.map((s, idx) => {
    const bi = s.d.minIdx, cls = s.d.minDb <= -10 ? 'good' : s.d.minDb <= -6 ? 'mid' : 'poor';
    return `<tr><td><span class="swatch" style="background:${s.color}"></span>${s.name}</td><td>${hz(s.d.f[0])}–${hz(s.d.f[s.d.f.length - 1])}</td><td>${hz(s.d.f[bi])}</td><td class="${cls}">${s.d.minDb.toFixed(1)} dB</td><td>${fmtVSWR(s.d.vswr[bi])}</td><td><button type="button" class="btn btn-xs" data-rm-snap="${idx}">×</button></td></tr>`;
  }).join('')}</tbody></table>`;
  box.querySelectorAll('[data-rm-snap]').forEach(b => { b.onclick = () => { S.snaps.splice(parseInt(b.dataset.rmSnap, 10), 1); redrawAll(); }; });
}

function redrawAll() {
  if (S.tab === 'test') {
    const mode = activeTestMode();
    drawAntennaTestChart($('#cvTest'), S, mode ? mode.zones : [], mode ? mode.id : '');
    if (S.testD) $('#testMeta').textContent = `${S.testData.points.length} pts · ${((S.testData.elapsedMs || 0) / 1000).toFixed(1)}s · ${S.testData.cal ? 'calibrated' : 'uncalibrated'}`;
    updateTestMarkerHUD();
  } else if (S.tab === 'scan') {
    drawOverviewChart($('#cvOV'), S);
    if (S.ovD) $('#ovMeta').textContent = `${S.ovData.points.length} pts · ${S.ovData.spacing || 'log'} · ${((S.ovData.elapsedMs || 0) / 1000).toFixed(1)}s · drag to zoom`;
  } else if (S.tab === 'tune') {
    updateMarkerHUD(); updateResonances(); updateTargetEval();
    updateMatchBox();
    drawDetailRLChart($('#cvRL'), S, selectedTargetBand());
    if (S.d) $('#rlMeta').textContent = `${hz(S.range.a)}–${hz(S.range.b)} · ${S.data.points.length} pts · ${((S.data.elapsedMs || 0) / 1000).toFixed(1)}s · ${S.data.cal ? 'calibrated' : 'uncalibrated'}`;
    drawSmithChart($('#cvSmith'), S); drawGammaChart($('#cvZ'), S);
    if (S.rxMode === 'gd') drawGroupDelayChart($('#cvRX'), S);
    else drawRXChart($('#cvRX'), S);
    $('#phasePill').textContent = S.d ? (S.phaseOK ? 'Phase: coherent' : 'Phase: noisy') : 'phase —';
  } else if (S.tab === 'tools') {
    if (S.toolsSub === 's21') {
      drawS21Chart($('#cvS21'), S);
      updateS21UI();
      updateCositeUI();
    } else {
      drawTDRChart($('#cvTDR'), S);
      updateTdrUI();
    }
  } else if (S.tab === 'qc') {
    drawQCChart($('#cvQC'), S);
  } else if (S.tab === 'compare') {
    drawCompareChart($('#cvCMP'), S.snaps); updateCompareTable();
  }
}

function applyDenoiseToData(rawData, mode, kalmanPrev, isLiveFinal) {
  if (!rawData || !Array.isArray(rawData.points)) return { data: rawData, nextKalman: kalmanPrev };
  let pts = rawData.points;
  let nextKalman = kalmanPrev;
  if (isLiveFinal && mode !== 'off') {
    pts = adaptiveKalmanFilter(kalmanPrev, pts);
    nextKalman = pts;
  } else if (!isLiveFinal) {
    nextKalman = null;
  }
  if (mode && mode !== 'off') {
    pts = complexSavGolDenoise(pts, mode);
  }
  return { data: Object.assign({}, rawData, { points: pts }), nextKalman };
}

function ingestData(data, target, isFinal, isLive) {
  if (!data || !data.points || !data.points.length) return;
  const d = derive(data);
  if (target === 'overview') {
    const dn = applyDenoiseToData(data, S.denoise, null, false);
    S.ovData = dn.data; S.ovD = derive(S.ovData); S.ovRange = rangeFor(S.ovD, data.spacing || 'log');
    if (isFinal) updateOverviewDips();
  } else if (target === 'test') {
    S.testDataRaw = data;
    const dn = applyDenoiseToData(data, S.denoise, S.kalmanPrevTest, isLive && isFinal);
    if (isLive && isFinal) S.kalmanPrevTest = dn.nextKalman;
    const td = derive(dn.data);
    if (isFinal && isLive && S.testD && S.testD.f.length > 5 && S.testD.f[0] === td.f[0]) {
      S.testTrails.push(S.testD); if (S.testTrails.length > 3) S.testTrails.shift();
    }
    S.testData = dn.data; S.testD = td; S.testPhaseOK = phaseCoherent(dn.data);
    S.testRange = rangeFor(td, data.spacing || 'lin');
    if (isFinal) {
      if (S.testMarkerHz == null || S.testMarkerHz < S.testRange.a || S.testMarkerHz > S.testRange.b) S.testMarkerHz = td.f[td.minIdx];
      updateTestAnalysis(!isLive);
      if (isLive) maybeChime(td.minDb);
    }
  } else if (target === 'tdr') {
    S.tdrData = data; S.tdrD = d;
    if (isFinal) {
      recomputeTDR();
      const pk = S.tdr && S.tdr.peaks && S.tdr.peaks[0];
      pushRemoteHint(3, 0, pk ? pk.db : 0, pk ? 2 : 1, 0);
    }
    redrawAll();
    return;
  } else if (target === 's21') {
    S.s21Data = data; S.s21D = d;
    if (isFinal) {
      if (S.s21MarkerHz == null || S.s21MarkerHz < d.f[0] || S.s21MarkerHz > d.f[d.f.length - 1]) {
        const st = s21Stats();
        S.s21MarkerHz = st ? d.f[st.maxIdx] : d.f[0];
      }
      const st = s21Stats();
      pushRemoteHint(4, st ? d.f[st.maxIdx] : 0, st ? st.maxS : 0, 1, 0);
    }
    redrawAll();
    return;
  } else if (target === 'qc') {
    S.qcData = data; S.qcD = d;
    if (isFinal) finalizeQcUnit(data, d);
    redrawAll();
    return;
  } else {
    if (isFinal && isLive && S.d && S.d.f.length > 5 && S.d.f[0] === d.f[0]) {
      S.trails.push(S.d); if (S.trails.length > 3) S.trails.shift();
    }
    S.dataBase = data;
    const dn = applyDenoiseToData(data, S.denoise, S.kalmanPrevDetail, isLive && isFinal);
    if (isLive && isFinal) S.kalmanPrevDetail = dn.nextKalman;
    const calPE = (S.cal && S.cal.portExtPs) || 0;
    const delta = (S.portExtPsUI || 0) - calPE;
    let curData = Math.abs(delta) > 1e-6 ? applyPortExtClient(dn.data, delta) : dn.data;
    let curD = derive(curData);
    S.tdGateRawD = null;
    if (S.tdGateOn && curData.points && curData.points.length >= 32) {
      const g = applyTimeDomainGate(curData.points, 0, S.tdGateStopM || 0.45, portExtVf());
      if (g) {
        S.tdGateRawD = curD;
        curData = Object.assign({}, curData, { points: g.points });
        curD = g.d;
        if ($('#tdGateMeta')) $('#tdGateMeta').textContent = `Active: 0–${(S.tdGateStopM || 0.45).toFixed(2)} m (res ${g.dRes.toFixed(2)} m)`;
      } else if ($('#tdGateMeta')) {
        $('#tdGateMeta').textContent = 'Needs linear spacing (≥ 32 pts) for TD Gate';
      }
    } else if ($('#tdGateMeta')) {
      $('#tdGateMeta').textContent = S.tdGateOn ? 'Needs ≥ 32 linear pts' : 'Off — keeps all bench reflections';
    }
    S.data = curData;
    S.d = curD;
    S.phaseOK = phaseCoherent(S.data);
    S.range = rangeFor(S.d, data.spacing || S.params.spacing);
    if (isFinal) {
      if (S.markerHz == null || S.markerHz < S.range.a || S.markerHz > S.range.b) S.markerHz = S.d.f[S.d.minIdx];
      if (isLive) maybeChime(S.d.minDb);
    }
  }
  updateUncalBanner();
  redrawAll();
}

/* ---------- Phase 6/7 — TDR & S21 helpers ---------- */
function recomputeTDR() {
  if (!S.tdrData || !S.tdrData.points || S.tdrData.points.length < 16) { S.tdr = null; return; }
  const vf = parseFloat($('#tdrVf') ? $('#tdrVf').value : 0.66) || 0.66;
  const win = $('#tdrWin') ? $('#tdrWin').value : 'hann';
  const maxM = parseFloat($('#tdrMaxM') ? $('#tdrMaxM').value : 0) || 0;
  S.tdr = computeTDR(S.tdrData.points, vf, win, 2048, maxM);
  updateTdrUI();
}

function updateTdrUI() {
  const meta = $('#tdrMeta'), box = $('#tdrPeaks'), pm = $('#tdrPeakMeta');
  if (!meta || !box) return;
  if (!S.tdr) {
    meta.textContent = 'Ready — click Run TDR Sweep';
    if (pm) pm.textContent = '—';
    box.innerHTML = '<div class="muted-empty">Run a TDR sweep to locate opens, shorts and impedance steps along the coax.</div>';
    return;
  }
  const t = S.tdr;
  meta.textContent = `${S.tdrData.points.length} pts · Vf ${t.vf.toFixed(2)} · ${t.windowType} · dRes ${t.dRes.toFixed(3)} m · max ${t.dMax.toFixed(1)} m`;
  if (pm) pm.textContent = `${t.peaks.length} peak${t.peaks.length === 1 ? '' : 's'}`;
  if (!t.peaks.length) {
    box.innerHTML = '<div class="muted-empty">No significant faults found in the visible range.</div>';
    return;
  }
  box.innerHTML = `<table><thead><tr><th>#</th><th>Distance</th><th>|Γ|</th><th>Reflection</th><th>Est. Z</th></tr></thead><tbody>${t.peaks.map((p, idx) => {
    const zEst = (p.rho > 0.001 && p.rho < 0.999) ? (50 * (1 + p.rho) / (1 - p.rho)).toFixed(1) + ' Ω' : '—';
    return `<tr><td>#${idx + 1}</td><td>${p.distM.toFixed(3)} m</td><td>${p.rho.toFixed(3)}</td><td>${p.db.toFixed(1)} dB</td><td>${zEst}</td></tr>`;
  }).join('')}</tbody></table>`;
}

async function runTdrSweep() {
  if (!S.connected) return toast('No VNA connected', true);
  const maxHz = (S.info && S.info.maxHz) || 4.4e9;
  const stop = Math.min(4.4e9, Math.max(50e6 + 1e6, maxHz));
  try {
    await api('/api/sweep', { startHz: 50e6, stopHz: stop, points: 401, spacing: 'lin', target: 'tdr' });
  } catch (e) {
    if (!/cancel/i.test(e.message)) toast(e.message, true);
  }
}

function s21Stats() {
  const d = S.s21D;
  if (!d || !d.f || !d.f.length) return null;
  let maxS = -Infinity, minS = Infinity, maxIdx = 0;
  for (let i = 0; i < d.s21db.length; i++) {
    if (d.s21db[i] > maxS) { maxS = d.s21db[i]; maxIdx = i; }
    if (d.s21db[i] < minS) minS = d.s21db[i];
  }
  let lo = maxIdx, hi = maxIdx;
  while (lo > 0 && d.s21db[lo - 1] >= maxS - 3) lo--;
  while (hi < d.f.length - 1 && d.s21db[hi + 1] >= maxS - 3) hi++;
  const bw = hi > lo ? d.f[hi] - d.f[lo] : 0;
  let mv = d.s21db[nearestIdx(d, S.s21MarkerHz == null ? d.f[maxIdx] : S.s21MarkerHz)];
  if (S.s21MarkerHz != null) {
    const ip = interpArr(d, d.s21db, S.s21MarkerHz);
    if (ip != null) mv = ip;
  }
  return { maxS, minS, maxIdx, minLossDb: -maxS, bw, rejectionDb: maxS - minS, markerVal: mv };
}

function updateS21UI() {
  const meta = $('#s21Meta');
  const pill = $('#thruCalPill');
  if (pill) {
    const has = !!(S.cal && S.cal.hasThru);
    pill.textContent = has ? 'THRU: calibrated' : 'THRU: not calibrated';
    pill.classList.toggle('pill-ok', has);
  }
  const st = s21Stats();
  const set = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  if (!st) {
    set('#s21MinLoss', '—'); set('#s21BW3dB', '—'); set('#s21Rej', '—'); set('#s21MarkerLoss', '—');
    if (meta && !S.s21D) meta.textContent = 'Ready — connect CH0→CH1 and run';
    return;
  }
  if (meta) {
    const dlen = S.s21Data ? S.s21Data.points.length : S.s21D.f.length;
    const thru = (S.cal && S.cal.hasThru) || (S.s21Data && S.s21Data.thruCal);
    meta.textContent = `${dlen} pts · ${S.s21Data ? (S.s21Data.spacing || 'lin') : 'lin'} · ${((S.s21Data && S.s21Data.elapsedMs || 0) / 1000).toFixed(1)}s · ${thru ? 'THRU normalized' : 'uncalibrated THRU'}`;
  }
  set('#s21MinLoss', `${st.minLossDb.toFixed(2)} dB`);
  set('#s21BW3dB', st.bw > 0 ? hz(st.bw) : '—');
  set('#s21Rej', `${st.rejectionDb.toFixed(1)} dB`);
  set('#s21MarkerLoss', `${st.markerVal.toFixed(2)} dB`);
}

const S21_PRESET_PARAMS = {
  coax: { startHz: 50e6, stopHz: 4.4e9, points: 401, spacing: 'lin' },
  cosite: { startHz: 700e6, stopHz: 2.7e9, points: 401, spacing: 'lin' },
  saw915: { startHz: 860e6, stopHz: 960e6, points: 301, spacing: 'lin' },
  f433: { startHz: 400e6, stopHz: 470e6, points: 301, spacing: 'lin' },
  f24: { startHz: 2300e6, stopHz: 2600e6, points: 301, spacing: 'lin' }
};

function applyS21PresetToInputs() {
  const key = $('#s21Preset') ? $('#s21Preset').value : 'custom';
  const p = S21_PRESET_PARAMS[key];
  if (!p) return;
  $('#s21Start').value = +(p.startHz / 1e6).toFixed(6);
  $('#s21Stop').value = +(p.stopHz / 1e6).toFixed(6);
  $('#s21Points').value = p.points;
  $('#s21Spacing').value = p.spacing;
}

async function runS21Sweep() {
  if (!S.connected) return toast('No VNA connected', true);
  const maxHz = (S.info && S.info.maxHz) || 4.4e9;
  let startHz = (parseFloat($('#s21Start').value) || 50) * 1e6;
  let stopHz = (parseFloat($('#s21Stop').value) || 4400) * 1e6;
  if (stopHz > maxHz) stopHz = maxHz;
  if (startHz < 50000) startHz = 50000;
  if (stopHz <= startHz) return toast('Invalid S21 sweep span', true);
  const points = Math.max(3, Math.min(2000, Math.round(parseFloat($('#s21Points').value) || 401)));
  const spacing = $('#s21Spacing').value || 'lin';
  try {
    await api('/api/sweep', { startHz, stopHz, points, spacing, target: 's21' });
  } catch (e) {
    if (!/cancel/i.test(e.message)) toast(e.message, true);
  }
}

async function calibrateThru() {
  if (!S.connected) return toast('No VNA connected', true);
  if (!S.cal || !S.cal.valid) return toast('Run Master SOL calibration first', true);
  const btn = $('#btnThruCal');
  btn.disabled = true; btn.textContent = 'Calibrating THRU…';
  try {
    const r = await api('/api/cal/thru', {});
    if (r && r.ok) {
      toast(r.sanityMsg || 'Port 2 THRU calibrated');
      await refresh();
      pushRemoteHint(11, 0, r.medianDb || 0, 1, 0);
    } else {
      toast((r && r.sanityMsg) || 'THRU sanity check failed', true);
    }
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = 'Calibrate THRU (CH0→CH1)'; updateS21UI(); }
}

/* ---------- Phase 4 — Port extension UI helpers ---------- */
function portExtVf() {
  return parseFloat($('#portExtVf') ? $('#portExtVf').value : 0.70) || 0.70;
}

function updatePortExtReadout() {
  const el = $('#portExtMm');
  if (!el) return;
  const ps = S.portExtPsUI || 0;
  const mm = ps * 1e-12 * 299792458 * portExtVf() * 1000;
  el.textContent = mm.toFixed(1) + ' mm';
}

function syncPortExtControls() {
  const ps = Math.max(0, Math.min(20000, S.portExtPsUI || 0));
  const slider = $('#portExtSlider');
  if (slider) slider.value = String(Math.max(0, Math.min(1500, ps)));
  const inp = $('#portExtPs');
  if (inp && document.activeElement !== inp) inp.value = String(Math.round(ps));
  updatePortExtReadout();
}

function previewPortExt() {
  if (!S.dataBase || !S.dataBase.points) { updatePortExtReadout(); return; }
  const calPE = (S.cal && S.cal.portExtPs) || 0;
  const delta = (S.portExtPsUI || 0) - calPE;
  let curData = Math.abs(delta) > 1e-6 ? applyPortExtClient(S.dataBase, delta) : S.dataBase;
  let curD = derive(curData);
  S.tdGateRawD = null;
  if (S.tdGateOn && curData.points && curData.points.length >= 32) {
    const g = applyTimeDomainGate(curData.points, 0, S.tdGateStopM || 0.45, portExtVf());
    if (g) {
      S.tdGateRawD = curD;
      curData = Object.assign({}, curData, { points: g.points });
      curD = g.d;
    }
  }
  S.data = curData;
  S.d = curD;
  S.phaseOK = phaseCoherent(S.data);
  S.range = rangeFor(S.d, S.dataBase.spacing || S.params.spacing);
  if (S.markerHz == null || S.markerHz < S.range.a || S.markerHz > S.range.b) S.markerHz = S.d.f[S.d.minIdx];
  updatePortExtReadout();
  redrawAll();
}

/* ---------- Phase 8 — Batch QC workflow ---------- */
function qcDefaultSerial(templateId) {
  const map = { as923: 'AS923-001', lora433: '433-001', ph_lte: 'LTE-001', wifi24: 'WIFI24-001', gnss: 'GNSS-001', custom: 'CUSTOM-001' };
  return map[templateId] || 'UNIT-001';
}

function incrementSerial(serial) {
  const str = String(serial || '').trim();
  const m = str.match(/^(.*?)(\d+)$/);
  if (!m) return str ? str + '-002' : 'UNIT-001';
  const next = String(parseInt(m[2], 10) + 1).padStart(m[2].length, '0');
  return m[1] + next;
}

function getQcSpec() {
  const id = $('#qcTemplate') ? $('#qcTemplate').value : 'as923';
  const custom = {
    startHz: (parseFloat($('#qcCustomStart') ? $('#qcCustomStart').value : 900) || 900) * 1e6,
    stopHz: (parseFloat($('#qcCustomStop') ? $('#qcCustomStop').value : 940) || 940) * 1e6,
    thresholdDb: parseFloat($('#qcCustomThresh') ? $('#qcCustomThresh').value : -10)
  };
  if (!isFinite(custom.thresholdDb)) custom.thresholdDb = -10;
  return resolveQcSpec(id, custom);
}

function syncQcTemplateUI(resetSerial) {
  const id = $('#qcTemplate') ? $('#qcTemplate').value : 'as923';
  const customRow = $('#qcCustomRow');
  if (customRow) customRow.classList.toggle('hidden', id !== 'custom');
  if (resetSerial && $('#qcSerialInput')) $('#qcSerialInput').value = qcDefaultSerial(id);
  const spec = getQcSpec();
  S.qcBands = spec.bands || [];
  S.qcSpecActive = spec;
  if ($('#qcChartMeta') && !S.qcData) $('#qcChartMeta').textContent = `${spec.label} · ${hz(spec.startHz)}–${hz(spec.stopHz)}`;
}

function runQcUnit() {
  if (!S.connected) return toast('No VNA connected', true);
  if (S.qcPending) return toast('QC sweep already running', true);
  const spec = getQcSpec();
  S.qcBands = spec.bands || [];
  S.qcSpecActive = spec;
  const inp = $('#qcSerialInput');
  const serial = ((inp && inp.value) || '').trim() || qcDefaultSerial($('#qcTemplate').value);
  if (inp) inp.value = serial;
  S.qcPending = { serial, spec };
  S.qcSerialActive = serial;
  api('/api/sweep', { startHz: spec.startHz, stopHz: spec.stopHz, points: spec.points, spacing: spec.spacing, target: 'qc' })
    .catch(e => {
      if (S.qcPending && S.qcPending.serial === serial) S.qcPending = null;
      if (!/cancel/i.test(e.message)) toast(e.message, true);
    });
}

function finalizeQcUnit(data, d) {
  const spec = (S.qcPending && S.qcPending.spec) || getQcSpec();
  const serial = (S.qcPending && S.qcPending.serial) || ((S.qcSerialInput && $('#qcSerialInput').value) || 'UNIT');
  const res = evaluateQcSpec(d, spec);
  const timeStr = new Date().toLocaleTimeString([], { hour12: false });
  const row = {
    idx: ++S.qcSeq,
    serial,
    time: timeStr,
    templateLabel: spec.label,
    verdict: res.pass ? 'PASS' : 'FAIL',
    pass: res.pass,
    bestDb: res.bestDb,
    worstDb: res.worstDb,
    dipFreqHz: res.dipFreqHz,
    dipFreqText: isFinite(res.dipFreqHz) && res.dipFreqHz > 0 ? hz(res.dipFreqHz) : '—',
    rangePct: res.rangePct,
    details: res.details,
    f: d.f.slice(),
    s11db: d.s11db.slice(),
    anomaly: false,
    anomalyReason: ''
  };
  if (S.qcEnvelope) {
    const anom = checkQcAnomaly(d, S.qcEnvelope);
    if (anom.anomaly) {
      row.anomaly = true;
      row.anomalyReason = anom.reason;
    }
  }
  S.qcRows.push(row);
  S.qcEnvelope = computeQcEnvelope(S.qcRows);
  S.qcPending = null;
  S.qcLastResult = res;
  S.qcBands = spec.bands || [];
  S.qcSpecActive = spec;
  renderQcBanner(row, res);
  renderQcTable();
  updateQcKpis();
  playQcTone(res.pass);
  const serialInp = $('#qcSerialInput');
  if (serialInp) serialInp.value = incrementSerial(serial);
  const meta = $('#qcChartMeta');
  if (meta) {
    meta.textContent = `${serial} · ${row.verdict} · best ${isFinite(res.bestDb) ? res.bestDb.toFixed(1) + ' dB' : '—'} · worst in-band ${isFinite(res.worstDb) ? res.worstDb.toFixed(1) + ' dB' : '—'}`;
  }
  pushRemoteHint(2, isFinite(res.dipFreqHz) ? res.dipFreqHz : 0, isFinite(res.bestDb) ? res.bestDb : 0, res.pass ? 1 : 3, 0);
}

function renderQcBanner(row, res) {
  const banner = $('#qcBanner'), badge = $('#qcBannerBadge'), title = $('#qcBannerTitle'), text = $('#qcBannerText');
  if (!banner) return;
  if (!row) {
    banner.className = 'qc-banner card';
    badge.textContent = 'READY';
    title.textContent = 'Select a template and test the next unit';
    text.textContent = 'Pass/fail is evaluated automatically from the in-band S11 (Space = test next unit).';
    return;
  }
  const pass = !!row.pass;
  banner.className = 'qc-banner card ' + (pass ? 'pass' : 'fail');
  badge.textContent = pass ? 'PASS' : 'FAIL';
  title.textContent = `${row.serial} — ${pass ? 'PASS' : 'FAIL'}`;
  const det = (res.details || []).map(x =>
    `${x.label}: best ${isFinite(x.best) ? x.best.toFixed(1) : '—'} / worst ${isFinite(x.worst) ? x.worst.toFixed(1) : '—'} dB ${x.pass ? 'OK' : 'NG'}`
  ).join(' · ');
  text.textContent = `Best ${isFinite(res.bestDb) ? res.bestDb.toFixed(1) + ' dB' : '—'} · Worst in-band ${isFinite(res.worstDb) ? res.worstDb.toFixed(1) + ' dB' : '—'} · Range ${isFinite(res.rangePct) ? res.rangePct.toFixed(1) + '%' : '—'}${det ? ' · ' + det : ''}`;
}

function renderQcTable() {
  const box = $('#qcLogTable'), meta = $('#qcLogMeta');
  if (!box) return;
  if (meta) meta.textContent = `${S.qcRows.length} unit${S.qcRows.length === 1 ? '' : 's'}`;
  if (!S.qcRows.length) {
    box.innerHTML = '<div class="muted-empty">No units tested yet. Click <b>Test Next Unit</b> (Space).</div>';
    return;
  }
  box.innerHTML = `<table><thead><tr><th>#</th><th>Serial</th><th>Time</th><th>Verdict</th><th>Best S11</th><th>Worst In-Band</th><th>Dip Freq</th><th>Range %</th><th>Delete</th></tr></thead><tbody>${S.qcRows.slice().reverse().map(r => `
    <tr>
      <td>${r.idx}</td>
      <td>${r.serial}</td>
      <td>${r.time}</td>
      <td style="color:${r.pass ? '#0D9E62' : '#DC2626'};font-weight:700;">${r.verdict}${r.anomaly ? `<span class="qc-anom" title="${r.anomalyReason}">OUTLIER</span>` : ''}</td>
      <td>${isFinite(r.bestDb) ? r.bestDb.toFixed(1) + ' dB' : '—'}</td>
      <td>${isFinite(r.worstDb) ? r.worstDb.toFixed(1) + ' dB' : '—'}</td>
      <td>${r.dipFreqText}</td>
      <td>${isFinite(r.rangePct) ? r.rangePct.toFixed(1) + ' %' : '—'}</td>
      <td><button type="button" class="btn btn-xs" data-rm-qc="${r.idx}">×</button></td>
    </tr>`).join('')}</tbody></table>`;
  box.querySelectorAll('[data-rm-qc]').forEach(b => {
    b.onclick = () => {
      const idx = parseInt(b.dataset.rmQc, 10);
      S.qcRows = S.qcRows.filter(r => r.idx !== idx);
      renderQcTable();
      updateQcKpis();
    };
  });
}

function updateQcKpis() {
  const tested = S.qcRows.length;
  const passed = S.qcRows.filter(r => r.pass).length;
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('#qcKpiTested', String(tested));
  set('#qcKpiPassed', String(passed));
  set('#qcKpiFailed', String(tested - passed));
  set('#qcKpiYield', tested ? ((passed / tested) * 100).toFixed(1) + '%' : '—');
}

/* ---------- Refresh & Actions ---------- */
async function refresh() {
  const st = await api('/api/state');
  S.connected = st.connected; S.info = st.info; S.params = st.params; S.live = st.live;
  S.cal = st.cal; S.calProfiles = st.calProfiles || []; S.limits = st.limits;
  S.iotBands = st.iotBands || []; S.antennaModes = st.antennaModes || [];
  S.fingerprints = st.fingerprints || [];
  renderFingerprintLibrary();

  // Port extension controls follow the saved calibration value unless the user is previewing
  const newCalPE = (S.cal && S.cal.portExtPs) || 0;
  if (S.prevCalPE === null || S.prevCalPE !== newCalPE) {
    S.prevCalPE = newCalPE;
    S.portExtPsUI = newCalPE;
    syncPortExtControls();
  }

  renderHomeMenu();

  if (!$('#preset').options.length) {
    S.presets = st.presets;
    $('#preset').innerHTML = '<option value="">custom</option>' + st.presets.map((p, i) => `<option value="${i}">${p.name}</option>`).join('');
    $('#preset').onchange = e => { const p = S.presets[e.target.value]; if (p) applyParams(p); };
    applyParams({ startHz: 900e6, stopHz: 940e6, points: 201, spacing: 'lin' });
  }
  if (!$('#targetBand').options.length) {
    $('#targetBand').innerHTML = '<option value="">none</option>' + S.iotBands.map(b => `<option value="${b.id}">${b.label} (${hz(b.startHz)}–${hz(b.stopHz)})</option>`).join('');
    $('#targetBand').value = 'as923'; $('#targetBand').onchange = () => redrawAll();
  }
  if (!$('#scanBandChips').children.length) {
    $('#scanBandChips').innerHTML = S.iotBands.map(b => `<button type="button" class="band-chip" data-band="${b.id}">${b.label}</button>`).join('');
    $('#scanBandChips').querySelectorAll('button').forEach(btn => {
      btn.onclick = () => { const b = S.iotBands.find(x => x.id === btn.dataset.band); if (b) { $('#targetBand').value = b.id; zoomTo(b.zoomStart, b.zoomStop, true); } };
    });
  }

  $('#devDot').className = 'dot ' + (S.connected ? 'on' : 'err');
  const uidTag = (S.connected && S.info.chipUID) ? ` · #${S.info.chipUID.slice(0, 8)}` : '';
  const remTag = (S.connected && S.info.remoteUI) ? ' · Remote' : '';
  $('#deviceText').textContent = S.connected ? `${S.info.port} · fw ${S.info.fwVersion}${remTag}` : (st.error || 'No device');
  $('#devicePill').title = S.connected ? `${S.info.port} · rev ${S.info.boardRev} · fw ${S.info.fwVersion}${uidTag}${remTag}` : 'No VNA connected';
  $('#homeDevName').textContent = S.connected ? `${S.info.port} · fw ${S.info.fwVersion}` : 'Not connected';
  $('#homeDevSub').textContent = S.connected ? `rev ${S.info.boardRev} · 50 kHz–${hz(S.info.maxHz || 3e9)}${uidTag}${S.info.remoteUI ? ' · Remote LCD' : ''}` : 'Plug in NanoVNA V2 via USB';

  const calDot = $('#calDot'), mismatchBanner = $('#calMismatchBanner');
  if (S.cal.mismatch) {
    calDot.className = 'dot warn';
    $('#calPillText').textContent = 'Cal mismatch';
    $('#homeCalTitle').textContent = 'New VNA Detected';
    $('#homeCalSub').textContent = S.cal.mismatchReason;
    mismatchBanner.classList.remove('hidden');
    $('#calMismatchTitle').textContent = 'New / Different VNA Detected';
    $('#calMismatchMsg').textContent = S.cal.mismatchReason + ' Run Master Calibration or bind existing profile.';
    $('#btnTrustCal').classList.remove('hidden');
  } else if (S.cal.valid) {
    calDot.className = 'dot on';
    $('#calPillText').textContent = `Cal: ${S.cal.name || 'Active'} (${S.cal.scope || 'wide'})`;
    $('#homeCalTitle').textContent = `${S.cal.name || 'Active'} (${S.cal.scope || 'wide'})`;
    $('#homeCalSub').textContent = `${S.cal.points} pts · ${S.cal.when}`;
    mismatchBanner.classList.add('hidden');
  } else {
    calDot.className = 'dot warn';
    $('#calPillText').textContent = 'Uncalibrated';
    $('#homeCalTitle').textContent = 'Not calibrated';
    $('#homeCalSub').textContent = 'Run 1-min Master Cal for accurate dB';
    if (S.connected) {
      mismatchBanner.classList.remove('hidden');
      $('#calMismatchTitle').textContent = 'No calibration saved for this VNA yet';
      $('#calMismatchMsg').textContent = 'One 1-minute Master Calibration covers 433 LoRa, LTE, AS923, Wi-Fi, GNSS, and Full Scan.';
      $('#btnTrustCal').classList.add('hidden');
    } else mismatchBanner.classList.add('hidden');
  }

  const liveBtn = $('#btnLive');
  liveBtn.classList.toggle('btn-live', S.live);
  liveBtn.innerHTML = `${svgIcon(S.live ? 'stop' : 'play', 13)}<span>${S.live ? 'Stop Live' : 'Live'}</span>`;
  updateS21UI();
  return st;
}

async function runFullScan() {
  if (!S.connected) return toast('No VNA connected', true);
  const maxHz = (S.info && S.info.maxHz) || 4.4e9;
  try { await api('/api/sweep', { startHz: 0.5e6, stopHz: maxHz, points: 480, spacing: 'log', target: 'overview' }); }
  catch (e) { if (!/cancel/i.test(e.message)) toast(e.message, true); }
}

async function runDetailSweep() {
  if (!S.connected) return toast('No VNA connected', true);
  const p = getDetailParams(); p.target = 'detail'; S.trails = [];
  try { await api('/api/sweep', p); } catch (e) { if (!/cancel/i.test(e.message)) toast(e.message, true); }
}

function zoomTo(f0, f1, jumpTab) {
  const maxHz = (S.info && S.info.maxHz) || 4.4e9;
  const a = Math.max(50000, Math.min(f0, f1)), b = Math.min(maxHz, Math.max(f0, f1));
  if (b - a < 100000) return;
  applyParams({ startHz: a, stopHz: b, points: 201, spacing: b / a > 8 ? 'log' : 'lin' });
  $('#preset').value = '';
  if (jumpTab) switchTab('tune');
  runDetailSweep();
}

async function toggleLive() {
  if (!S.connected) return toast('No VNA connected', true);
  const on = !S.live;
  const params = (S.tab === 'test' && activeTestSub())
    ? { startHz: activeTestSub().startHz, stopHz: activeTestSub().stopHz, points: activeTestSub().points, spacing: activeTestSub().spacing, avg: S.avg || 1 }
    : getDetailParams();
  try {
    await api('/api/live', { on, params });
    S.live = on;
    $('#btnLive').classList.toggle('btn-live', on);
    $('#btnLive').innerHTML = `${svgIcon(on ? 'stop' : 'play', 13)}<span>${on ? 'Stop Live' : 'Live'}</span>`;
  } catch (e) { toast(e.message, true); }
}

async function cancelSweep() { try { await api('/api/cancel', {}); toast('Sweep cancelled'); } catch (e) {} }

function activeTraceForSnap() {
  if (S.tab === 'test' && S.testData) return S.testData;
  if (S.data) return S.data;
  return S.ovData;
}

function openSnapshotModal() {
  const tr = activeTraceForSnap();
  if (!tr) return toast('Run a sweep first', true);
  if (S.snaps.length >= 4) return toast('Max 4 snapshots — remove one in Compare', true);
  $('#snapNameInput').value = `${hz(tr.points[0].f)}–${hz(tr.points[tr.points.length - 1].f)} #${S.snaps.length + 1}`;
  $('#snapModal').classList.remove('hidden');
  setTimeout(() => $('#snapNameInput').select(), 30);
}

/* ---------- Drag-zoom & markers ---------- */
function wireDragZoom(sel, getRng, ml, mr, jumpToTune) {
  const cv = $(sel);
  cv.addEventListener('mousedown', e => {
    const rng = getRng(); if (!rng || e.button !== 0) return;
    const r = cv.getBoundingClientRect();
    S.drag = { sel, x0: e.clientX - r.left, x1: e.clientX - r.left };
  });
  window.addEventListener('mousemove', e => {
    if (!S.drag || S.drag.sel !== sel) return;
    const r = cv.getBoundingClientRect(); S.drag.x1 = e.clientX - r.left; redrawAll();
  });
  window.addEventListener('mouseup', () => {
    if (!S.drag || S.drag.sel !== sel) return;
    const d = S.drag; S.drag = null;
    if (Math.abs(d.x1 - d.x0) < 14) { redrawAll(); return; }
    const rng = getRng(), r = cv.getBoundingClientRect(), pw = r.width - ml - mr;
    zoomTo(invXMapper(rng, ml, pw, Math.min(d.x0, d.x1)), invXMapper(rng, ml, pw, Math.max(d.x0, d.x1)), jumpToTune);
  });
}

function wireMarkers() {
  $('#cvTest').addEventListener('mousemove', e => {
    if (!S.testD || S.drag) return;
    const r = $('#cvTest').getBoundingClientRect();
    S.testMarkerHz = invXMapper(S.testRange, 54, r.width - 104, e.clientX - r.left);
    redrawAll();
  });
  $('#cvRL').addEventListener('mousemove', e => {
    if (!S.d || S.drag) return;
    const r = $('#cvRL').getBoundingClientRect();
    S.markerHz = invXMapper(S.range, 54, r.width - 104, e.clientX - r.left);
    redrawAll();
  });
  $('#cvZ').addEventListener('mousemove', e => {
    if (!S.d || S.drag) return;
    const r = $('#cvZ').getBoundingClientRect();
    S.markerHz = invXMapper(S.range, 48, r.width - 92, e.clientX - r.left);
    redrawAll();
  });
  $('#cvSmith').addEventListener('mousemove', e => {
    if (!S.d || S.drag) return;
    const r = $('#cvSmith').getBoundingClientRect(), cx = r.width / 2, cy = r.height / 2 + 4, rad = Math.min(r.width, r.height) / 2 - 28;
    let best = 0, bd = Infinity;
    for (let i = 0; i < S.data.points.length; i++) {
      const p = S.data.points[i], dx = (e.clientX - r.left) - (cx + p.s11r * rad), dy = (e.clientY - r.top) - (cy - p.s11i * rad);
      if (dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = i; }
    }
    S.markerHz = S.d.f[best]; redrawAll();
  });
  const cvS21 = $('#cvS21');
  if (cvS21) {
    cvS21.addEventListener('mousemove', e => {
      if (!S.s21D || !S.s21D.f || !S.s21D.f.length || S.drag) return;
      const r = cvS21.getBoundingClientRect();
      const a = S.s21D.f[0], b = S.s21D.f[S.s21D.f.length - 1];
      const rng = { a, b, log: a > 0 && b / a > 8 };
      S.s21MarkerHz = invXMapper(rng, 54, r.width - 76, e.clientX - r.left);
      updateS21UI();
      redrawAll();
    });
  }
}

/* ---------- SSE ---------- */
function connectSSE() {
  const es = new EventSource('/api/stream');
  es.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.type === 'sweep.start') {
      S.streaming = true; S.streamTarget = m.target;
      if (m.target.startsWith('cal:')) setWizProgress(5, `Starting ${m.target.slice(4).toUpperCase()}…`);
      else {
        if (!m.live) openSweepModal(m.target, m.startHz, m.stopHz);
        setProgressUI(null, `Sweeping ${hz(m.startHz)}–${hz(m.stopHz)}…`, true);
      }
    } else if (m.type === 'sweep.chunk') {
      const pr = m.data, pct = pr.total > 0 ? Math.round((pr.done / pr.total) * 100) : 0;
      const msg = `${hz(pr.currentHz)} · ${pct}% (${pr.done}/${pr.total})`;
      if (m.target.startsWith('cal:')) setWizProgress(pct, msg);
      else {
        if (!m.live) updateSweepModal(pr);
        setProgressUI(pct, msg, true);
        if (pr.points && pr.points.length >= 2) {
          const dest = (S.tab === 'test' && m.live) ? 'test' : m.target;
          ingestData({ points: pr.points, startHz: pr.startHz, stopHz: pr.stopHz, spacing: pr.spacing, elapsedMs: pr.elapsedMs, cal: S.cal.valid }, dest, false, m.live);
        }
      }
    } else if (m.type === 'sweep.done') {
      S.streaming = false; S.streamTarget = null; setProgressUI(0, '', false);
      if (!m.target.startsWith('cal:')) {
        const dest = (S.tab === 'test' && m.live) ? 'test' : m.target;
        ingestData(m.data, dest, true, m.live);
      }
    } else if (m.type === 'sweep.cancelled' || m.type === 'sweep.error') {
      S.streaming = false; S.streamTarget = null; setProgressUI(0, '', false);
      if (S.qcPending) S.qcPending = null;
      if (m.type === 'sweep.error') toast(m.error, true);
    } else if (m.type === 'connected' || m.type === 'cal.updated' || m.type === 'fingerprints.updated') {
      refresh();
    }
  };
}

/* ---------- Boot ---------- */
async function boot() {
  const appCtx = { api, refresh, toast, getDetailParams, get connected() { return S.connected; }, get info() { return S.info; }, get cal() { return S.cal; }, get calProfiles() { return S.calProfiles; } };
  wireCalWizard(appCtx);
  connectSSE();

  $('#audioIcon').innerHTML = svgIcon('audioOff', 15);

  $('#brandHome').onclick = () => switchTab('home');
  document.querySelectorAll('.tab').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  document.querySelectorAll('[data-go-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.goTab));

  $('#btnHomeMystery').onclick = () => launchAntennaTest('mystery', null, true);
  $('#btnFullScan').onclick = runFullScan;
  $('#btnTuneSweep').onclick = runDetailSweep;
  $('#btnTestRun').onclick = runAntennaTest;
  $('#btnSweep').onclick = () => {
    if (S.tab === 'scan') runFullScan();
    else if (S.tab === 'test') runAntennaTest();
    else if (S.tab === 'tools') { S.toolsSub === 's21' ? runS21Sweep() : runTdrSweep(); }
    else if (S.tab === 'qc') runQcUnit();
    else runDetailSweep();
  };
  $('#btnLive').onclick = toggleLive;
  $('#btnCancel').onclick = cancelSweep;
  $('#btnSweepCancel').onclick = cancelSweep;
  $('#btnSweepMin').onclick = () => {
    S.sweepMinimized = true;
    $('#sweepModal').classList.add('hidden');
    $('#sweepToast').classList.remove('hidden');
  };

  $('#mysCloseX').onclick = () => $('#mysteryModal').classList.add('hidden');
  $('#mysCloseBtn').onclick = () => $('#mysteryModal').classList.add('hidden');
  $('#mysteryModal').addEventListener('click', e => { if (e.target.id === 'mysteryModal') $('#mysteryModal').classList.add('hidden'); });

  $('#btnCal').onclick = () => openCalWizard(appCtx);
  $('#calPill').onclick = () => openCalWizard(appCtx);
  $('#homeCalBtn').onclick = () => openCalWizard(appCtx);
  $('#homeCalQuickBtn').onclick = () => openCalWizard(appCtx);
  $('#btnStartMasterCal').onclick = () => openCalWizard(appCtx);
  $('#btnTrustCal').onclick = async () => {
    try { await api('/api/cal/trust', {}); toast('Profile bound to connected VNA'); await refresh(); }
    catch (e) { toast(e.message, true); }
  };

  // Phase 3 — 1-click calibration health check
  const closeCalHealth = () => $('#calHealthModal').classList.add('hidden');
  $('#homeCalCheckBtn').onclick = () => {
    if (!S.connected) return toast('No VNA connected', true);
    if (!S.cal || !S.cal.valid) return toast('No active calibration — run Master Cal first', true);
    const box = $('#calHealthResult');
    box.style.display = 'none'; box.innerHTML = ''; box.className = 'wiz-status';
    $('#calHealthModal').classList.remove('hidden');
  };
  $('#calHealthClose').onclick = closeCalHealth;
  $('#calHealthCloseBtn').onclick = closeCalHealth;
  $('#calHealthModal').addEventListener('click', e => { if (e.target.id === 'calHealthModal') closeCalHealth(); });
  $('#btnRunCalHealth').onclick = async () => {
    if (!S.connected) return toast('No VNA connected', true);
    if (!S.cal || !S.cal.valid) return toast('No active calibration — run Master Cal first', true);
    const btn = $('#btnRunCalHealth');
    const box = $('#calHealthResult');
    btn.disabled = true; btn.textContent = 'Checking…';
    box.style.display = 'flex'; box.className = 'wiz-status'; box.textContent = 'Measuring 50 Ω load (1 s)…';
    try {
      const r = await api('/api/cal/verify', {});
      const pass = !!r.ok;
      const med = r.medianBelow3G != null ? r.medianBelow3G : r.medianDb;
      const wrst = r.worstBelow3G != null ? r.worstBelow3G : r.worstDb;
      box.className = 'wiz-status ' + (pass ? 'ok' : 'warn');
      box.innerHTML = `<div class="cal-health-line"><b class="cal-health-verdict ${pass ? 'pass' : 'fail'}">${pass ? 'PASS' : 'FAIL'}</b>` +
        `<span>Median <b>${Number(med).toFixed(1)} dB</b> · Worst <b>${Number(wrst).toFixed(1)} dB</b> (≤3 GHz)</span></div>` +
        (!pass ? `<button type="button" class="btn btn-sm btn-primary" id="calHealthRerun">Re-run Master Cal</button>` : '');
      if (!pass) {
        const rr = $('#calHealthRerun');
        if (rr) rr.onclick = () => { closeCalHealth(); openCalWizard(appCtx); };
      }
    } catch (e) {
      box.className = 'wiz-status warn';
      box.textContent = e.message;
      toast(e.message, true);
    } finally {
      btn.disabled = false; btn.textContent = 'Run 1s Check';
    }
  };

  $('#btnAudio').onclick = () => {
    S.audioOn = !S.audioOn;
    $('#audioIcon').innerHTML = svgIcon(S.audioOn ? 'audioOn' : 'audioOff', 15);
    toast(S.audioOn ? 'Audio tuning chime enabled (<-10 dB)' : 'Audio chime muted');
  };
  $('#btnConnect').onclick = async () => {
    const b = $('#btnConnect'); b.disabled = true;
    try { const r = await api('/api/connect', { port: '' }); toast('Connected on ' + r.info.port); await refresh(); }
    catch (e) { toast(e.message, true); await refresh().catch(() => {}); }
    finally { b.disabled = false; }
  };

  $('#btnRef').onclick = () => {
    if (!S.data) return toast('No detail trace to pin', true);
    S.refData = JSON.parse(JSON.stringify(S.data)); S.refD = derive(S.refData);
    $('#btnClearRef').classList.remove('hidden'); toast('Reference trace pinned'); redrawAll();
  };
  $('#btnClearRef').onclick = () => { S.refData = null; S.refD = null; $('#btnClearRef').classList.add('hidden'); redrawAll(); };

  $('#btnTestPinRef').onclick = () => {
    if (!S.testData) return toast('Run a test first to pin reference', true);
    S.testRefData = JSON.parse(JSON.stringify(S.testData)); S.testRefD = derive(S.testRefData);
    $('#btnTestClearRef').classList.remove('hidden'); toast('Pinned baseline reference for Antenna Test'); redrawAll();
  };
  $('#btnTestClearRef').onclick = () => {
    S.testRefData = null; S.testRefD = null; $('#btnTestClearRef').classList.add('hidden'); redrawAll();
  };

  const syncAvg = val => {
    S.avg = Math.max(1, parseInt(val, 10) || 1);
    $('#testAvg').value = String(S.avg);
    $('#tuneAvg').value = String(S.avg);
  };
  $('#testAvg').onchange = e => syncAvg(e.target.value);
  $('#tuneAvg').onchange = e => syncAvg(e.target.value);

  const syncDenoise = val => {
    S.denoise = (val === 'off' || val === 'strong') ? val : 'auto';
    if ($('#testDenoise')) $('#testDenoise').value = S.denoise;
    if ($('#tuneDenoise')) $('#tuneDenoise').value = S.denoise;
    if (S.testDataRaw) {
      const dn = applyDenoiseToData(S.testDataRaw, S.denoise, null, false);
      S.testData = dn.data; S.testD = derive(dn.data);
      updateTestAnalysis(false);
    }
    if (S.dataBase) {
      const dn = applyDenoiseToData(S.dataBase, S.denoise, null, false);
      const calPE = (S.cal && S.cal.portExtPs) || 0;
      const delta = (S.portExtPsUI || 0) - calPE;
      S.data = Math.abs(delta) > 1e-6 ? applyPortExtClient(dn.data, delta) : dn.data;
      S.d = derive(S.data);
    }
    redrawAll();
  };
  if ($('#testDenoise')) $('#testDenoise').onchange = e => syncDenoise(e.target.value);
  if ($('#tuneDenoise')) $('#tuneDenoise').onchange = e => syncDenoise(e.target.value);

  const loadLCD = () => {
    $('#lcdMeta').textContent = 'Capturing live NanoVNA screen via USB…';
    $('#lcdImg').src = '/api/lcd.png?t=' + Date.now();
  };
  $('#lcdImg').onload = () => { $('#lcdMeta').textContent = `${$('#lcdImg').naturalWidth}×${$('#lcdImg').naturalHeight} live capture · ${new Date().toLocaleTimeString()}`; };
  $('#lcdImg').onerror = () => { $('#lcdMeta').textContent = 'Capture failed (check USB connection or stop active sweep)'; };
  const openLCD = () => {
    if (!S.connected) return toast('No VNA connected', true);
    $('#lcdModal').classList.remove('hidden'); loadLCD();
  };
  $('#btnLCD').onclick = openLCD;
  $('#homeLcdBtn').onclick = openLCD;
  $('#lcdClose').onclick = () => $('#lcdModal').classList.add('hidden');
  $('#lcdRefresh').onclick = loadLCD;
  $('#lcdSave').onclick = () => {
    const a = document.createElement('a');
    a.href = $('#lcdImg').src; a.download = 'nanovna-lcd.png'; a.click();
  };

  $('#modeToggle').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      const mode = btn.dataset.mode; if (mode === S.inputMode) return;
      if (mode === 'cs') syncSSToCS(); else syncCSToSS();
      S.inputMode = mode;
      $('#modeToggle').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      $('#rowSS').classList.toggle('hidden', mode !== 'ss'); $('#rowCS').classList.toggle('hidden', mode !== 'cs');
    };
  });

  $('#btnSnapshot').onclick = openSnapshotModal;
  $('#btnAddSnap2').onclick = openSnapshotModal;
  $('#snapClose').onclick = () => $('#snapModal').classList.add('hidden');
  $('#snapCancel').onclick = () => $('#snapModal').classList.add('hidden');
  $('#snapSave').onclick = () => {
    const tr = activeTraceForSnap(); if (!tr) return;
    const name = ($('#snapNameInput').value || '').trim() || `Snapshot ${S.snaps.length + 1}`;
    const copy = JSON.parse(JSON.stringify(tr));
    S.snaps.push({ name, color: PALETTE.snaps[S.snaps.length % PALETTE.snaps.length], data: copy, d: derive(copy) });
    $('#snapModal').classList.add('hidden'); updateCompareTable(); toast(`Saved snapshot "${name}"`); redrawAll();
  };
  $('#btnClearSnaps').onclick = () => { S.snaps = []; redrawAll(); };

  // Phase 5 — matching network simulator & wideband optimizer controls
  $('#matchTopo').onchange = e => { S.matchTopo = e.target.value; S.selectedMatchIdx = 0; S.bandOptResult = null; updateMatchBox(); redrawAll(); };
  $('#matchSeries').onchange = e => { S.matchSeries = e.target.value; S.bandOptResult = null; updateMatchBox(); redrawAll(); };
  $('#matchQ').onchange = e => { S.matchQ = parseFloat(e.target.value) || 2; S.selectedMatchIdx = 0; S.bandOptResult = null; updateMatchBox(); redrawAll(); };
  $('#matchLossy').onchange = e => { S.matchLossy = e.target.checked; S.bandOptResult = null; updateMatchBox(); redrawAll(); };
  $('#btnMatchOpt').onclick = () => {
    if (!S.data || !S.phaseOK) return toast('Run a coherent-phase Tune sweep first', true);
    const ser = S.matchSeries === 'ideal' ? 'e24' : S.matchSeries;
    const tb = selectedTargetBand();
    const a = tb ? tb.startHz : S.range.a;
    const b = tb ? tb.stopHz : S.range.b;
    const res = optimizeMatchOverBand(S.data, a, b, S.matchTopo, ser, S.matchQ, S.matchLossy);
    if (!res) return toast('No wideband matching improvement found', true);
    S.bandOptResult = res;
    toast(`Optimized ${ser.toUpperCase()} over ${hz(a)}–${hz(b)}: ${res.worstBeforeDb.toFixed(1)} → ${res.worstAfterDb.toFixed(1)} dB`);
    updateMatchBox();
    redrawAll();
  };

  // Phase 5.1 — Time-Domain Gate & R/X vs Group Delay toggle
  $('#tdGateOn').onchange = e => { S.tdGateOn = e.target.checked; previewPortExt(); };
  $('#tdGateStop').onchange = e => { S.tdGateStopM = Math.max(0.1, parseFloat(e.target.value) || 0.45); if (S.tdGateOn) previewPortExt(); };
  $('#rxModeToggle').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      S.rxMode = btn.dataset.rx === 'gd' ? 'gd' : 'rx';
      $('#rxModeToggle').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      $('#rxCardTitle').textContent = S.rxMode === 'gd' ? 'Group Delay (ns)' : 'Impedance (R / X)';
      redrawAll();
    };
  });

  // Phase 4 — port extension controls
  let peRaf = 0;
  const schedulePreviewPE = () => {
    if (peRaf) return;
    peRaf = requestAnimationFrame(() => { peRaf = 0; previewPortExt(); });
  };
  $('#portExtSlider').oninput = e => {
    S.portExtPsUI = Math.max(0, Math.min(20000, parseFloat(e.target.value) || 0));
    $('#portExtPs').value = String(Math.round(S.portExtPsUI));
    updatePortExtReadout();
    schedulePreviewPE();
  };
  const applyPsInput = () => {
    let v = parseFloat($('#portExtPs').value);
    if (!isFinite(v)) v = 0;
    S.portExtPsUI = Math.max(0, Math.min(20000, v));
    syncPortExtControls();
    previewPortExt();
  };
  $('#portExtPs').onchange = applyPsInput;
  $('#portExtPs').onkeydown = e => { if (e.key === 'Enter') applyPsInput(); };
  $('#portExtVf').onchange = () => updatePortExtReadout();
  $('#btnPortExtReset').onclick = () => { S.portExtPsUI = 0; syncPortExtControls(); previewPortExt(); };
  $('#btnPortExtApply').onclick = async () => {
    if (!S.cal || !S.cal.valid) return toast('No active calibration profile', true);
    try {
      const r = await api('/api/cal/port-ext', { delayPs: S.portExtPsUI || 0, save: true });
      if (S.data && S.data.points) S.dataBase = S.data;
      S.cal.portExtPs = (r && r.portExtPs != null) ? r.portExtPs : (S.portExtPsUI || 0);
      S.prevCalPE = S.cal.portExtPs;
      S.portExtPsUI = S.cal.portExtPs;
      syncPortExtControls();
      if (S.dataBase && S.dataBase.points) {
        S.data = applyPortExtClient(S.dataBase, 0);
        S.d = derive(S.data);
      }
      toast(`Saved ${Math.round(S.cal.portExtPs)} ps port extension to calibration`);
      redrawAll();
    } catch (e) { toast(e.message, true); }
  };
  $('#btnPortExtAuto').onclick = async () => {
    if (!S.connected) return toast('No VNA connected', true);
    if (!S.cal || !S.cal.valid) return toast('Run Master SOL calibration first', true);
    const btn = $('#btnPortExtAuto');
    btn.disabled = true; btn.textContent = 'Fitting…';
    try {
      const r = await api('/api/cal/port-ext-auto', { vf: portExtVf(), apply: false });
      if (r && r.ok) {
        S.portExtPsUI = Math.max(0, Math.min(20000, r.delayPs));
        syncPortExtControls();
        toast(`Open fit: ${r.delayPs.toFixed(1)} ps (${r.lengthMm.toFixed(1)} mm, R²=${r.r2.toFixed(4)}) — click Save to Cal`);
        previewPortExt();
      } else {
        toast(`Auto-fit failed (R²=${r && r.r2 != null ? r.r2.toFixed(3) : '?'}) — check Open standard / pigtail`, true);
      }
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Auto-Fit Open'; }
  };

  // Phase 6/7 — TDR & S21 controls
  $('#tdrVf').innerHTML = COAX_PRESETS.map(p => `<option value="${p.vf}">${p.label}</option>`).join('');
  $('#tdrVf').value = '0.66';
  const onTdrOptChange = () => { if (S.tdrData) { recomputeTDR(); } redrawAll(); };
  $('#tdrVf').onchange = onTdrOptChange;
  $('#tdrWin').onchange = onTdrOptChange;
  $('#tdrMaxM').onchange = onTdrOptChange;
  $('#btnTdrSweep').onclick = runTdrSweep;
  $('#toolsSwitcher').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      S.toolsSub = btn.dataset.tools;
      $('#toolsSwitcher').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      $('#tools-tdr').classList.toggle('hidden', S.toolsSub !== 'tdr');
      $('#tools-s21').classList.toggle('hidden', S.toolsSub !== 's21');
      redrawAll();
    };
  });
  $('#s21Preset').onchange = applyS21PresetToInputs;
  $('#btnS21Sweep').onclick = runS21Sweep;
  $('#btnThruCal').onclick = calibrateThru;
  $('#s21ShowS11').onchange = e => { S.s21ShowS11 = e.target.checked; redrawAll(); };
  applyS21PresetToInputs();

  // Phase 8 — Batch QC controls
  $('#qcTemplate').innerHTML = QC_TEMPLATES.map(t => `<option value="${t.id}">${t.label}</option>`).join('');
  $('#qcTemplate').onchange = () => { syncQcTemplateUI(true); redrawAll(); };
  $('#btnQcRun').onclick = runQcUnit;
  $('#btnQcClear').onclick = () => { S.qcRows = []; S.qcSeq = 0; S.qcEnvelope = null; renderQcTable(); updateQcKpis(); renderQcBanner(null); redrawAll(); };
  $('#btnQcExport').onclick = () => saveBatchQCCSV(S.qcRows, (S.qcSpecActive && S.qcSpecActive.label) || getQcSpec().label, toast);
  $('#btnQcGolden').onclick = () => {
    if (!S.qcData || !S.qcD) return toast('Run a QC unit first', true);
    S.qcGolden = { data: JSON.parse(JSON.stringify(S.qcData)), d: S.qcD, serial: S.qcSerialActive || 'Golden' };
    toast('Pinned golden reference trace'); redrawAll();
  };
  syncQcTemplateUI(false);
  renderQcBanner(null);
  renderQcTable();
  updateQcKpis();

  // Exports
  $('#btnTestCopy').onclick = () => copyChartImage([$('#cvTest')], $('#testChartTitle').textContent, $('#vbTitle').textContent, toast);
  $('#btnTestSave').onclick = () => saveChartImage([$('#cvTest')], $('#testChartTitle').textContent, $('#vbTitle').textContent, `vnalab-${S.testModeId}`, toast);
  $('#btnCopyOV').onclick = () => copyChartImage([$('#cvOV')], 'Full-Range S11 Overview', $('#ovMeta').textContent, toast);
  $('#btnSaveOV').onclick = () => saveChartImage([$('#cvOV')], 'Full-Range S11 Overview', $('#ovMeta').textContent, 'vnalab-overview', toast);
  $('#btnCopyRL').onclick = () => copyChartImage([$('#cvRL')], 'Return Loss & VSWR', $('#rlMeta').textContent, toast);
  $('#btnSaveRL').onclick = () => saveChartImage([$('#cvRL')], 'Return Loss & VSWR', $('#rlMeta').textContent, 'vnalab-tune', toast);
  $('#btnCopyImp').onclick = () => copyChartImage([$('#cvSmith')], 'Smith Chart (S11)', $('#matchFreq').textContent, toast);
  $('#btnSaveImp').onclick = () => saveChartImage([$('#cvSmith')], 'Smith Chart (S11)', $('#matchFreq').textContent, 'vnalab-smith', toast);
  $('#btnCopyCMP').onclick = () => copyChartImage([$('#cvCMP')], 'Antenna Trace Comparison', $('#cmpMeta').textContent, toast);
  $('#btnSaveCMP').onclick = () => saveChartImage([$('#cvCMP')], 'Antenna Trace Comparison', $('#cmpMeta').textContent, 'vnalab-compare', toast);
  $('#expCopyPNG').onclick = () => copyChartImage([$('#cvRL'), $('#cvSmith')], 'VNA Lab Report', $('#rlMeta').textContent, toast);
  $('#expSavePNG').onclick = () => saveChartImage([$('#cvRL'), $('#cvSmith')], 'VNA Lab Report', $('#rlMeta').textContent, 'vnalab-report', toast);
  $('#expS1P').onclick = () => saveTouchstoneFile(S.data || S.testData, S.d || S.testD, 1, toast);
  $('#expS2P').onclick = () => saveTouchstoneFile(S.data || S.testData, S.d || S.testD, 2, toast);
  $('#expCSV').onclick = () => saveCSVFile(S.data || S.testData, S.d || S.testD, S.phaseOK, toast);
  $('#btnTdrCopy').onclick = () => copyChartImage([$('#cvTDR')], 'TDR Distance-to-Fault', $('#tdrMeta').textContent, toast);
  $('#btnTdrSave').onclick = () => saveChartImage([$('#cvTDR')], 'TDR Distance-to-Fault', $('#tdrMeta').textContent, 'vnalab-tdr', toast);
  $('#btnS21Copy').onclick = () => copyChartImage([$('#cvS21')], 'Port 2 S21 Transmission', $('#s21Meta').textContent, toast);
  $('#btnS21Save').onclick = () => saveChartImage([$('#cvS21')], 'Port 2 S21 Transmission', $('#s21Meta').textContent, 'vnalab-s21', toast);

  // Phase 5.1 — Help system, Fingerprints, Link Budget & Co-Site Desense
  wireHelpSystem(helpTopicForTab);

  $('#lbPreset').innerHTML = LINK_PRESETS.map(p => `<option value="${p.id}">${p.label}</option>`).join('');
  $('#lbEnv').innerHTML = ENV_MODELS.map(e => `<option value="${e.id}">${e.label}</option>`).join('');
  $('#lbEnv').value = 'suburban';
  $('#lbPreset').onchange = updateLinkBudgetUI;
  $('#lbEnv').onchange = updateLinkBudgetUI;
  $('#lbCoaxLoss').oninput = updateLinkBudgetUI;
  updateLinkBudgetUI();

  $('#cositeVictim').innerHTML = COSITE_VICTIMS.map(v => `<option value="${v.id}">${v.label}</option>`).join('');
  $('#cositeVictim').onchange = updateCositeUI;
  $('#cositeTxDbm').oninput = updateCositeUI;
  updateCositeUI();

  $('#btnTeachFp').onclick = openSaveFingerprintModal;
  $('#mysTeachBtn').onclick = openSaveFingerprintModal;
  $('#fpSaveClose').onclick = () => $('#fpSaveModal').classList.add('hidden');
  $('#fpSaveCancel').onclick = () => $('#fpSaveModal').classList.add('hidden');
  $('#fpSaveBtn').onclick = async () => {
    const tr = activeTraceForSnap();
    if (!tr) return toast('Run a sweep first', true);
    const name = ($('#fpNameInput').value || '').trim();
    if (!name) return toast('Enter an antenna name', true);
    const vec = buildFingerprintVector(tr, 128);
    if (!vec) return toast('Sweep needs at least 4 points', true);
    try {
      await api('/api/fingerprints', {
        name,
        category: $('#fpCatSelect').value || 'custom',
        notes: ($('#fpNotesInput').value || '').trim(),
        startHz: vec.startHz,
        stopHz: vec.stopHz,
        primaryHz: vec.primaryHz,
        primaryDb: vec.primaryDb,
        vector: vec.vector,
        gdVector: vec.gdVector
      });
      $('#fpSaveModal').classList.add('hidden');
      toast(`Saved fingerprint "${name}"`);
      await refresh();
    } catch (e) { toast(e.message, true); }
  };
  $('#homeFpBtn').onclick = () => { renderFingerprintLibrary(); $('#fpLibModal').classList.remove('hidden'); };
  $('#fpLibClose').onclick = () => $('#fpLibModal').classList.add('hidden');
  $('#fpLibCloseBtn').onclick = () => $('#fpLibModal').classList.add('hidden');

  wireDragZoom('#cvTest', () => (S.testD ? S.testRange : null), 54, 50, true);
  wireDragZoom('#cvOV', () => (S.ovD ? S.ovRange : null), 52, 20, true);
  wireDragZoom('#cvRL', () => (S.d ? S.range : null), 54, 50, false);
  wireMarkers();

  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape') {
      if (!$('#calModal').classList.contains('hidden')) closeCalWizard();
      else if (!$('#mysteryModal').classList.contains('hidden')) $('#mysteryModal').classList.add('hidden');
      else if (!$('#snapModal').classList.contains('hidden')) $('#snapModal').classList.add('hidden');
      else if (!$('#lcdModal').classList.contains('hidden')) $('#lcdModal').classList.add('hidden');
      else if (!$('#calHealthModal').classList.contains('hidden')) closeCalHealth();
      else if (!$('#helpModal').classList.contains('hidden')) $('#helpModal').classList.add('hidden');
      else if (!$('#fpSaveModal').classList.contains('hidden')) $('#fpSaveModal').classList.add('hidden');
      else if (!$('#fpLibModal').classList.contains('hidden')) $('#fpLibModal').classList.add('hidden');
      else if (S.streaming) cancelSweep();
    } else if (e.key === 'F1' || e.key === '?') {
      e.preventDefault();
      openHelpModal(helpTopicForTab());
    } else if (e.key === ' ') {
      e.preventDefault();
      if (S.tab === 'scan') runFullScan();
      else if (S.tab === 'test') runAntennaTest();
      else if (S.tab === 'tune') runDetailSweep();
      else if (S.tab === 'tools') { S.toolsSub === 's21' ? runS21Sweep() : runTdrSweep(); }
      else if (S.tab === 'qc') runQcUnit();
    } else if (e.key === 'l' || e.key === 'L') toggleLive();
    else if (e.key === 'c' || e.key === 'C') openCalWizard(appCtx);
    else if (e.key === 's' || e.key === 'S') openSnapshotModal();
  });

  window.addEventListener('resize', () => { clearTimeout(window.__rz); window.__rz = setTimeout(redrawAll, 120); });

  await refresh().catch(e => {
    $('#devDot').className = 'dot err';
    $('#deviceText').textContent = 'App offline';
    toast(e.message, true);
  });
}

function helpTopicForTab() {
  if (S.tab === 'test') return S.testModeId === 'mystery' ? 'mystery' : 'antenna_test';
  if (S.tab === 'scan') return 'full_scan';
  if (S.tab === 'tune') return 'tune_smith';
  if (S.tab === 'tools') return S.toolsSub === 's21' ? 's21' : 'tdr';
  if (S.tab === 'qc') return 'batch_qc';
  if (S.tab === 'compare') return 'compare';
  return 'home';
}

function updateLinkBudgetUI() {
  if (!$('#lbPreset')) return;
  const presetId = $('#lbPreset').value || 'lora_sf10';
  const envId = $('#lbEnv').value || 'suburban';
  let coaxLossDb = parseFloat($('#lbCoaxLoss').value);
  if (!isFinite(coaxLossDb) || coaxLossDb < 0) coaxLossDb = 0;
  let s11Db = -10;
  let freqHz = 0;
  if (S.testD && S.testD.f && S.testD.f.length) {
    s11Db = S.testD.minDb;
    freqHz = S.testD.f[S.testD.minIdx];
  }
  const r = calcLinkBudget({ presetId, envId, coaxLossDb, s11Db, freqHz });
  $('#lbIdealKm').textContent = `${r.idealKm.toFixed(1)} km`;
  $('#lbActualKm').textContent = `${r.actualKm.toFixed(1)} km`;
  $('#lbLost').textContent = `−${r.lostKm.toFixed(2)} km (−${r.lostPct.toFixed(0)}%)`;
  $('#lbLost').style.color = r.lostPct > 20 ? '#DC2626' : r.lostPct > 8 ? '#CA6C04' : '#0D9E62';
  $('#lbMcl').textContent = `${r.actualMcl.toFixed(1)} dB`;
  $('#lbMeta').textContent = `Mismatch ${r.mismatchLossDb.toFixed(2)} dB + Coax ${r.coaxLossDb.toFixed(1)} dB = ${r.totalLossDb.toFixed(2)} dB total loss`;
}

function updateCositeUI() {
  const box = $('#cositeVerdict');
  if (!box) return;
  const vid = $('#cositeVictim').value || 'as923';
  const v = COSITE_VICTIMS.find(x => x.id === vid) || COSITE_VICTIMS[0];
  const txDbm = parseFloat($('#cositeTxDbm').value) || 23;
  if (!S.s21D) {
    box.className = 'cosite-verdict';
    box.textContent = 'Run an S21 sweep covering the victim band to evaluate isolation.';
    return;
  }
  const r = calcCositeDesense(S.s21D, v.startHz, v.stopHz, txDbm);
  if (!r) {
    box.className = 'cosite-verdict';
    box.textContent = `${v.label} is outside the current S21 sweep span.`;
    return;
  }
  box.className = `cosite-verdict ${r.status}`;
  box.innerHTML = `<span class="badge ${r.status}">${r.status.toUpperCase()}</span>
    <b>Isolation ${r.isolationDb.toFixed(1)} dB</b> · Coupled LNA <b>${r.coupledDbm.toFixed(1)} dBm</b> @ ${hz(r.maxFreqHz)} — ${r.advice}`;
}

function openSaveFingerprintModal() {
  const tr = activeTraceForSnap();
  if (!tr) return toast('Run an antenna sweep first', true);
  $('#fpNameInput').value = '';
  $('#fpNotesInput').value = '';
  $('#fpCatSelect').value = (S.testModeId && S.testModeId !== 'mystery') ? S.testModeId : 'lora';
  $('#fpSaveModal').classList.remove('hidden');
  setTimeout(() => $('#fpNameInput').focus(), 30);
}

function renderFingerprintLibrary() {
  const box = $('#fpLibTable');
  if (!box) return;
  const fps = S.fingerprints || [];
  if (!fps.length) {
    box.innerHTML = '<div class="muted-empty">No fingerprints saved yet. Run a sweep and click <b>Teach Antenna</b>.</div>';
    return;
  }
  box.innerHTML = `<table><thead><tr><th>Name</th><th>Category</th><th>Primary Dip</th><th>Notes</th><th>Saved</th><th></th></tr></thead><tbody>${fps.map(fp => `
    <tr>
      <td><b>${fp.name}</b></td>
      <td>${fp.category || 'custom'}</td>
      <td class="num">${fp.primaryHz ? hz(fp.primaryHz) : '—'} (${isFinite(fp.primaryDb) ? fp.primaryDb.toFixed(1) + ' dB' : '—'})</td>
      <td>${fp.notes || '—'}</td>
      <td class="num">${fp.createdAt || ''}</td>
      <td><button type="button" class="btn btn-xs" data-del-fp="${fp.id}">Delete</button></td>
    </tr>`).join('')}</tbody></table>`;
  box.querySelectorAll('[data-del-fp]').forEach(b => {
    b.onclick = async () => {
      try {
        await api('/api/fingerprints/delete', { id: b.dataset.delFp });
        toast('Fingerprint removed');
        await refresh();
      } catch (e) { toast(e.message, true); }
    };
  });
}

boot();
