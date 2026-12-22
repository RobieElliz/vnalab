'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Clipboard PNG & OS Save As exports */

function fileStamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function saveWithPicker(blob, suggestedName, mimeDesc, mime, ext) {
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName,
        types: [{ description: mimeDesc, accept: { [mime]: [ext] } }]
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { ok: true, name: handle.name };
    } catch (e) {
      if (e && e.name === 'AbortError') return { cancelled: true };
    }
  }
  // Fallback download if showSaveFilePicker is unavailable
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2500);
  return { ok: true, name: suggestedName };
}

function renderCardPNG(canvases, title, subtitle) {
  const pad = 28;
  const headerH = 58;
  const gap = 16;
  const maxW = Math.max(...canvases.map(c => c.width), 900);
  const totalH = headerH + pad + canvases.reduce((s, c) => s + c.height + gap, 0) + 18;

  const out = document.createElement('canvas');
  out.width = maxW + pad * 2;
  out.height = totalH;
  const ctx = out.getContext('2d');

  // Crisp white Cubicore report sheet
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);

  // Subtle top accent bar
  ctx.fillStyle = '#0284C7';
  ctx.fillRect(0, 0, out.width, 6);

  // Title & subtitle
  ctx.fillStyle = '#0C1930';
  ctx.font = '700 22px Inter, "Segoe UI", sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(title || 'VNA Lab — Cubicore', pad, 18);

  if (subtitle) {
    ctx.fillStyle = '#475569';
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.fillText(subtitle, pad, 46);
  }

  let y = headerH + pad;
  for (const c of canvases) {
    const x = pad + Math.round((maxW - c.width) / 2);
    ctx.strokeStyle = '#D3DEEC';
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 1, y - 1, c.width + 2, c.height + 2);
    ctx.drawImage(c, x, y);
    y += c.height + gap;
  }

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 11px Inter, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('VNA Lab v1.0.0 · Robie Elliz Tizon (github.com/RobieElliz)', out.width - pad, out.height - 20);
  return out;
}

function canvasToBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}

async function copyChartImage(canvases, title, subtitle, toastFn) {
  try {
    const valid = canvases.filter(c => c && c.width > 10 && c.height > 10);
    if (!valid.length) return toastFn('No chart data to copy yet', true);
    const png = renderCardPNG(valid, title, subtitle);
    const blob = await canvasToBlob(png);
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      return toastFn('Clipboard image API unavailable — use Save PNG…', true);
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toastFn('Copied PNG chart to clipboard!');
  } catch (e) {
    toastFn('Copy failed: ' + e.message, true);
  }
}

async function saveChartImage(canvases, title, subtitle, baseName, toastFn) {
  try {
    const valid = canvases.filter(c => c && c.width > 10 && c.height > 10);
    if (!valid.length) return toastFn('No chart data to save yet', true);
    const png = renderCardPNG(valid, title, subtitle);
    const blob = await canvasToBlob(png);
    const r = await saveWithPicker(blob, `${baseName}-${fileStamp()}.png`, 'PNG Image', 'image/png', '.png');
    if (r && r.ok) toastFn('Saved ' + r.name);
  } catch (e) {
    toastFn('Save failed: ' + e.message, true);
  }
}

async function saveTouchstoneFile(data, d, ports, toastFn) {
  if (!data || !d) return toastFn('No detail data to export', true);
  const lines = [
    '! VNA Lab v1.0.0 - Robie Elliz Tizon (https://github.com/RobieElliz)',
    `! ${hz(d.f[0])} to ${hz(d.f[d.f.length - 1])}, ${data.points.length} points`,
    data.cal ? '! SOL calibrated' : '! internal ecal only (uncalibrated)',
    '# Hz S RI R 50'
  ];
  if (ports === 2) lines.push('! S12/S22 not measured by this single-source VNA - written as 0');
  for (const p of data.points) {
    lines.push(ports === 1
      ? `${p.f.toFixed(0)} ${p.s11r.toFixed(8)} ${p.s11i.toFixed(8)}`
      : `${p.f.toFixed(0)} ${p.s11r.toFixed(8)} ${p.s11i.toFixed(8)} ${p.s21r.toFixed(8)} ${p.s21i.toFixed(8)} 0 0 0 0`);
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
  const ext = `.s${ports}p`;
  const r = await saveWithPicker(blob, `vnalab-${fileStamp()}${ext}`, `Touchstone ${ext}`, 'text/plain', ext);
  if (r && r.ok) toastFn('Saved ' + r.name);
}

async function saveCSVFile(data, d, phaseOK, toastFn) {
  if (!data || !d) return toastFn('No detail data to export', true);
  const rows = ['freq_hz,s11_db,gamma,mismatch_db,vswr,r_ohm,x_ohm,s21_db'];
  for (let i = 0; i < d.f.length; i++) {
    const p = data.points[i];
    rows.push([
      p.f.toFixed(0), d.s11db[i].toFixed(3), d.gamma[i].toFixed(5),
      d.mm[i].toFixed(3), d.vswr[i].toFixed(3),
      phaseOK ? d.R[i].toFixed(2) : '',
      phaseOK ? d.X[i].toFixed(2) : '',
      d.s21db[i].toFixed(3)
    ].join(','));
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
  const r = await saveWithPicker(blob, `vnalab-${fileStamp()}.csv`, 'CSV Table', 'text/csv', '.csv');
  if (r && r.ok) toastFn('Saved ' + r.name);
}

async function saveBatchQCCSV(rows, templateLabel, toastFn) {
  if (!rows || !rows.length) return toastFn('No QC units logged yet', true);
  const esc = v => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [
    'batch_qc_v1',
    `# template=${esc(templateLabel || '')} exported=${new Date().toISOString()} units=${rows.length}`,
    '#,serial,time,template,verdict,best_s11_db,worst_in_band_db,dip_freq_hz,dip_freq,range_pct'
  ];
  for (const r of rows) {
    lines.push([
      r.idx, esc(r.serial), esc(r.time), esc(r.templateLabel || templateLabel || ''), r.verdict,
      r.bestDb != null && isFinite(r.bestDb) ? r.bestDb.toFixed(3) : '',
      r.worstDb != null && isFinite(r.worstDb) ? r.worstDb.toFixed(3) : '',
      r.dipFreqHz != null && isFinite(r.dipFreqHz) ? r.dipFreqHz.toFixed(0) : '',
      esc(r.dipFreqText || ''),
      r.rangePct != null && isFinite(r.rangePct) ? r.rangePct.toFixed(2) : ''
    ].join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const r = await saveWithPicker(blob, `vnalab-batch-qc-${fileStamp()}.csv`, 'CSV Table', 'text/csv', '.csv');
  if (r && r.ok) toastFn('Saved ' + r.name);
}
