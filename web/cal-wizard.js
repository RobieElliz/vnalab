'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Guided Master SOL Calibration Wizard */

const WIZ = {
  step: 0,
  scope: 'master', // 'master' | 'detail'
  profileName: 'Default',
  calKitPreset: 'nanovna_sma',
  calKit: { preset: 'nanovna_sma', openDelayPs: 28, openC0fF: 50, shortDelayPs: 28, shortL0pH: 0, loadOhm: 50 },
  busy: false,
  captured: { open: null, short: null, load: null },
  applied: null,
  verify: null
};

const SVG_DIAGRAMS = {
  open: `<svg width="92" height="82" viewBox="0 0 92 82" fill="none">
    <rect x="8" y="26" width="38" height="30" rx="5" fill="#FFFFFF" stroke="#006FFF" stroke-width="2"/>
    <text x="27" y="45" font-family="Inter,sans-serif" font-size="10" font-weight="700" fill="#111827" text-anchor="middle">CH0</text>
    <rect x="46" y="34" width="12" height="14" rx="2" fill="#EBF3FF" stroke="#006FFF" stroke-width="2"/>
    <circle cx="67" cy="41" r="6" stroke="#D96800" stroke-width="2" stroke-dasharray="3 2"/>
    <text x="67" y="62" font-family="Inter,sans-serif" font-size="9" font-weight="600" fill="#D96800" text-anchor="middle">OPEN</text>
  </svg>`,
  short: `<svg width="92" height="82" viewBox="0 0 92 82" fill="none">
    <rect x="8" y="26" width="38" height="30" rx="5" fill="#FFFFFF" stroke="#006FFF" stroke-width="2"/>
    <text x="27" y="45" font-family="Inter,sans-serif" font-size="10" font-weight="700" fill="#111827" text-anchor="middle">CH0</text>
    <rect x="46" y="33" width="14" height="16" rx="2" fill="#FEF3C7" stroke="#D96800" stroke-width="2"/>
    <rect x="60" y="29" width="14" height="24" rx="3" fill="#D96800"/>
    <line x1="65" y1="35" x2="65" y2="47" stroke="#FFF" stroke-width="2"/>
    <line x1="69" y1="35" x2="69" y2="47" stroke="#FFF" stroke-width="2"/>
    <text x="67" y="66" font-family="Inter,sans-serif" font-size="9" font-weight="700" fill="#D96800" text-anchor="middle">SHORT</text>
  </svg>`,
  load: `<svg width="92" height="82" viewBox="0 0 92 82" fill="none">
    <rect x="8" y="26" width="38" height="30" rx="5" fill="#FFFFFF" stroke="#006FFF" stroke-width="2"/>
    <text x="27" y="45" font-family="Inter,sans-serif" font-size="10" font-weight="700" fill="#111827" text-anchor="middle">CH0</text>
    <rect x="46" y="33" width="12" height="16" rx="2" fill="#DCFCE7" stroke="#0D9E62" stroke-width="2"/>
    <rect x="58" y="28" width="24" height="26" rx="4" fill="#0D9E62"/>
    <text x="70" y="45" font-family="JetBrains Mono,monospace" font-size="9.5" font-weight="700" fill="#FFF" text-anchor="middle">50Ω</text>
    <text x="70" y="67" font-family="Inter,sans-serif" font-size="9" font-weight="700" fill="#0D9E62" text-anchor="middle">LOAD</text>
  </svg>`
};

function getWizStimulus(appState) {
  if (WIZ.scope === 'master') return { scope: 'master' };
  const p = appState.getDetailParams();
  return { scope: 'detail', startHz: p.startHz, stopHz: p.stopHz, points: p.points, spacing: p.spacing };
}

function openCalWizard(appState) {
  WIZ.step = 0;
  WIZ.busy = false;
  WIZ.applied = null;
  WIZ.verify = null;
  WIZ.profileName = (appState.cal && appState.cal.name) || (appState.info ? `VNA-${appState.info.fwVersion}` : 'Default');
  WIZ.captured = { open: null, short: null, load: null };
  $('#calModal').classList.remove('hidden');
  renderCalWizard(appState);
}

function closeCalWizard() {
  if (WIZ.busy) return;
  $('#calModal').classList.add('hidden');
  $('#wizProgressWrap').classList.add('hidden');
}

function setWizProgress(pct, text) {
  const wrap = $('#wizProgressWrap');
  if (pct == null) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  $('#wizProgressFill').style.width = `${Math.max(4, Math.min(100, pct))}%`;
  $('#wizProgressText').textContent = text || '';
}

function renderCalWizard(appState) {
  const body = $('#wizBody');
  const nextBtn = $('#wizNext');
  const backBtn = $('#wizBack');

  document.querySelectorAll('#wizSteps .wiz-step').forEach(el => {
    const i = parseInt(el.dataset.step, 10);
    el.classList.toggle('active', i === WIZ.step);
    el.classList.toggle('done', i < WIZ.step);
  });

  backBtn.disabled = WIZ.step === 0 || WIZ.busy;
  backBtn.classList.toggle('hidden', WIZ.step === 0);

  if (WIZ.step === 0) {
    const maxHz = (appState.info && appState.info.maxHz) || 4.4e9;
    const profs = appState.calProfiles || [];
    const curFP = appState.info ? appState.info.fp : '';
    body.innerHTML = `
      <div class="scope-grid">
        <div class="scope-card ${WIZ.scope === 'master' ? 'selected' : ''}" data-scope="master">
          <b>${svgIcon('calibrate', 14)} Master Multi-Zone Cal (Recommended)</b>
          <span>~580 pts across 0.5 MHz – ${hz(maxHz)} with dense points inside 433, LTE, LoRa, GNSS &amp; 2.4G (~15s/cap). Calibrate once for everything!</span>
        </div>
        <div class="scope-card ${WIZ.scope === 'detail' ? 'selected' : ''}" data-scope="detail">
          <b>${svgIcon('tune', 14)} Current Tune Band Only</b>
          <span>Fast single-band calibration matching your Tune tab span (~5s/cap). Best for a custom coax/fixture test.</span>
        </div>
      </div>
      <label class="cb-label full">Profile Name (saved &amp; bound to ${curFP || 'this VNA'})
        <input id="wizProfileName" type="text" value="${WIZ.profileName.replace(/"/g, '&quot;')}" placeholder="e.g. Main V2 Direct, 15cm Pigtail">
      </label>
      <div style="margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <label class="cb-label" style="flex:1;min-width:220px;">SMA Cal-Kit Compensation <button type="button" class="help-q" data-help="calkit" title="Help: Non-Ideal SMA Cal-Kit">?</button>
          <select id="wizCalKit">
            <option value="nanovna_sma" ${WIZ.calKitPreset === 'nanovna_sma' ? 'selected' : ''}>NanoVNA V2 SMA (28 ps / 50 fF) — Recommended</option>
            <option value="ideal" ${WIZ.calKitPreset === 'ideal' ? 'selected' : ''}>Ideal Textbook (0 ps / 0 fF)</option>
          </select>
        </label>
      </div>
      ${profs.length ? `
        <div style="margin-top:10px;">
          <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;color:#64748B;letter-spacing:.06em;">Saved Profiles</div>
          <div class="prof-list">
            ${profs.map(p => `
              <div class="prof-row ${appState.cal && appState.cal.slug === p.slug ? 'active' : ''}">
                <div>
                  <b>${p.name}</b> <span style="color:#006FFF;font-size:10.5px;font-weight:700;">[${p.scope || 'wide'}]</span>
                  <span style="color:#64748B;font-size:11px;">· ${p.points} pts · ${p.deviceFp || 'legacy'} · ${p.when}</span>
                </div>
                <div style="display:flex;gap:5px;">
                  <button type="button" class="btn btn-xs" data-load-prof="${p.slug}">Load</button>
                  <button type="button" class="btn btn-xs btn-danger" data-del-prof="${p.slug}">Del</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>` : ''}`;
    body.querySelectorAll('.scope-card').forEach(c => {
      c.onclick = () => { WIZ.scope = c.dataset.scope; renderCalWizard(appState); };
    });
    const nameIn = $('#wizProfileName');
    nameIn.oninput = () => { WIZ.profileName = nameIn.value; };
    const kitSel = $('#wizCalKit');
    if (kitSel) {
      kitSel.onchange = () => {
        WIZ.calKitPreset = kitSel.value;
        WIZ.calKit = kitSel.value === 'nanovna_sma'
          ? { preset: 'nanovna_sma', openDelayPs: 28, openC0fF: 50, shortDelayPs: 28, shortL0pH: 0, loadOhm: 50 }
          : { preset: 'ideal', openDelayPs: 0, openC0fF: 0, shortDelayPs: 0, shortL0pH: 0, loadOhm: 50 };
      };
    }
    body.querySelectorAll('[data-load-prof]').forEach(b => {
      b.onclick = async () => {
        try {
          await appState.api('/api/cal/load-profile', { slug: b.dataset.loadProf });
          appState.toast('Loaded calibration profile');
          await appState.refresh();
          closeCalWizard();
        } catch (e) { appState.toast(e.message, true); }
      };
    });
    body.querySelectorAll('[data-del-prof]').forEach(b => {
      b.onclick = async () => {
        try {
          await appState.api('/api/cal/delete', { slug: b.dataset.delProf });
          appState.toast('Deleted profile');
          await appState.refresh();
          renderCalWizard(appState);
        } catch (e) { appState.toast(e.message, true); }
      };
    });
    nextBtn.textContent = 'Start Calibration →';
    nextBtn.disabled = !appState.connected;
    return;
  }

  if (WIZ.step >= 1 && WIZ.step <= 3) {
    const map = {
      1: { key: 'open', title: 'Step 1 of 3 — Attach OPEN', desc: 'Disconnect any antenna. Screw the <b>OPEN</b> standard (or leave Port 1 / CH0 completely open) tightly.' },
      2: { key: 'short', title: 'Step 2 of 3 — Attach SHORT', desc: 'Unscrew Open and screw the <b>SHORT</b> standard firmly onto <b>Port 1 (CH0)</b>.' },
      3: { key: 'load', title: 'Step 3 of 3 — Attach 50 Ω LOAD', desc: 'Screw the <b>50 Ω LOAD</b> termination firmly onto <b>Port 1 (CH0)</b>. Keep it attached for the verify step.' }
    };
    const info = map[WIZ.step];
    const cap = WIZ.captured[info.key];
    body.innerHTML = `
      <div class="wiz-hero">
        <div class="wiz-svg">${SVG_DIAGRAMS[info.key]}</div>
        <div>
          <h3>${info.title}</h3>
          <p>${info.desc}</p>
          <button type="button" class="btn btn-primary" id="wizMeasureBtn" ${WIZ.busy ? 'disabled' : ''}>
            ${WIZ.busy ? 'Measuring…' : (cap ? `Re-measure ${info.key.toUpperCase()}` : `Measure ${info.key.toUpperCase()}`)}
          </button>
        </div>
      </div>
      ${cap ? `<div class="wiz-status ${cap.sanityOk ? 'ok' : 'warn'}">${svgIcon(cap.sanityOk ? 'check' : 'warn', 14)}<b>${cap.sanityOk ? 'Captured' : 'Check standard'}:</b> ${cap.sanityMsg} (${cap.points} pts)</div>` : `<div class="wiz-status">Waiting to measure <b>${info.key.toUpperCase()}</b> (${WIZ.scope === 'master' ? 'Master multi-zone ~15s' : 'Detail band'})…</div>`}
    `;
    $('#wizMeasureBtn').onclick = async () => {
      if (WIZ.busy) return;
      WIZ.busy = true;
      nextBtn.disabled = true; backBtn.disabled = true;
      setWizProgress(5, `Measuring ${info.key.toUpperCase()}…`);
      try {
        const res = await appState.api('/api/cal/' + info.key, getWizStimulus(appState));
        WIZ.captured[info.key] = res;
        appState.toast(`${info.key.toUpperCase()} captured (${res.points} pts)`);
      } catch (e) {
        appState.toast(e.message, true);
      } finally {
        WIZ.busy = false;
        setWizProgress(null);
        renderCalWizard(appState);
      }
    };
    nextBtn.textContent = WIZ.step === 3 ? 'Apply & Save →' : 'Next →';
    nextBtn.disabled = !cap || WIZ.busy;
    return;
  }

  body.innerHTML = `
    <div class="wiz-hero">
      <div class="wiz-svg">${SVG_DIAGRAMS.load}</div>
      <div>
        <h3>Master Calibration Saved!</h3>
        <p>Profile <b>${WIZ.profileName || 'Default'}</b> is active and bound to this VNA. Leave the <b>50 Ω Load</b> on CH0 and run Verify to confirm your floor reads flat (&lt; −25 dB).</p>
        <button type="button" class="btn" id="wizVerifyBtn" ${WIZ.busy ? 'disabled' : ''}>
          ${WIZ.busy ? 'Verifying…' : 'Verify 50 Ω Load'}
        </button>
      </div>
    </div>
    ${WIZ.applied ? `<div class="wiz-status ok">${svgIcon('check', 14)}<b>Active:</b> ${WIZ.applied.name} · ${hz(WIZ.applied.startHz)}–${hz(WIZ.applied.stopHz)} · ${WIZ.applied.points} pts</div>` : ''}
    ${WIZ.verify ? `<div class="wiz-status ${WIZ.verify.ok ? 'ok' : 'warn'}">${svgIcon(WIZ.verify.ok ? 'check' : 'warn', 14)}<b>${WIZ.verify.ok ? 'Verified!' : 'Check connections'}</b> Median: <b>${WIZ.verify.medianDb.toFixed(1)} dB</b> · Worst: <b>${WIZ.verify.worstDb.toFixed(1)} dB</b></div>` : ''}
  `;
  $('#wizVerifyBtn').onclick = async () => {
    if (WIZ.busy) return;
    WIZ.busy = true;
    setWizProgress(10, 'Verifying calibrated 50 Ω load…');
    try {
      WIZ.verify = await appState.api('/api/cal/verify', {});
    } catch (e) {
      appState.toast(e.message, true);
    } finally {
      WIZ.busy = false;
      setWizProgress(null);
      renderCalWizard(appState);
    }
  };
  nextBtn.textContent = 'Done';
  nextBtn.disabled = WIZ.busy;
}

function wireCalWizard(appState) {
  $('#calClose').onclick = closeCalWizard;
  $('#calModal').addEventListener('click', e => {
    if (e.target.id === 'calModal') closeCalWizard();
  });
  $('#wizBack').onclick = () => {
    if (WIZ.busy || WIZ.step <= 0) return;
    WIZ.step--;
    renderCalWizard(appState);
  };
  $('#wizNext').onclick = async () => {
    if (WIZ.busy) return;
    if (WIZ.step === 0 || WIZ.step === 1 || WIZ.step === 2) {
      WIZ.step++;
      renderCalWizard(appState);
    } else if (WIZ.step === 3) {
      WIZ.busy = true;
      setWizProgress(50, 'Solving 3-term SOL Master Calibration…');
      try {
        WIZ.applied = await appState.api('/api/cal/apply', { name: WIZ.profileName || 'Default', calKit: WIZ.calKit });
        await appState.refresh();
        WIZ.step = 4;
        appState.toast('Master calibration saved & active!');
      } catch (e) {
        appState.toast(e.message, true);
      } finally {
        WIZ.busy = false;
        setWizProgress(null);
        renderCalWizard(appState);
      }
    } else {
      closeCalWizard();
    }
  };
}
