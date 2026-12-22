'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — 1.5px-stroke monochrome SVG icon system */

const ICONS = {
  home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
  antenna: '<path d="M12 20V8"/><path d="M8 20h8"/><circle cx="12" cy="6" r="2"/><path d="M7.5 10.5a6.5 6.5 0 0 1 0-9"/><path d="M16.5 10.5a6.5 6.5 0 0 0 0-9"/>',
  scan: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/><path d="M7.5 11h2l1.5-3 2 6 1.5-3h2"/>',
  tune: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>',
  compare: '<path d="M3 3v18h18"/><path d="M7 15l4-5 4 3 5-7"/><circle cx="11" cy="10" r="1.3" fill="currentColor" stroke="none"/><circle cx="20" cy="6" r="1.3" fill="currentColor" stroke="none"/>',
  lte: '<rect x="3" y="14" width="3" height="6" rx="1"/><rect x="8" y="10" width="3" height="10" rx="1"/><rect x="13" y="6" width="3" height="14" rx="1"/><rect x="18" y="3" width="3" height="17" rx="1"/>',
  lora: '<path d="M12 21v-7"/><circle cx="12" cy="11" r="2"/><path d="M8.5 14.5a5 5 0 0 1 0-7"/><path d="M15.5 14.5a5 5 0 0 0 0-7"/><path d="M5.5 17.5a9 9 0 0 1 0-13"/><path d="M18.5 17.5a9 9 0 0 0 0-13"/>',
  wifi: '<path d="M2.5 8.5a14 14 0 0 1 19 0"/><path d="M6 12a9 9 0 0 1 12 0"/><path d="M9.5 15.5a4 4 0 0 1 5 0"/><circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none"/>',
  gnss: '<path d="M13 4l7 7-4 4-7-7 4-4z"/><path d="M6 18a4 4 0 0 1 0-5.6"/><path d="M3.5 20.5a7.5 7.5 0 0 1 0-10.6"/><path d="M10.5 13.5l-2 2"/>',
  mystery: '<path d="M3 12h3l2.2-6 3.6 12 2.7-8 1.8 2H21"/><circle cx="18.5" cy="6" r="1.5"/>',
  lcd: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 18v3"/><path d="M6 13l3-3 2.5 2 3.5-4 3 3"/>',
  calibrate: '<path d="M9 3h6"/><path d="M10 3v5.2L5.2 17a2.2 2.2 0 0 0 1.9 3.3h9.8a2.2 2.2 0 0 0 1.9-3.3L14 8.2V3"/><path d="M7.5 14.5h9"/>',
  audioOn: '<path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a9 9 0 0 1 0 12"/>',
  audioOff: '<path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M21 9l-6 6M15 9l6 6"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L3 9"/><path d="M3 4v5h5"/><path d="M4 13a8 8 0 0 0 14.5 4.5L21 15"/><path d="M21 20v-5h-5"/>',
  play: '<polygon points="6,4 20,12 6,20" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  pin: '<path d="M12 17v5"/><path d="M7 4h10l-1.5 5 2.5 3.5H6L8.5 9 7 4z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  warn: '<path d="M12 3L2.5 19.5a1 1 0 0 0 .87 1.5h17.26a1 1 0 0 0 .87-1.5L12 3z"/><path d="M12 10v4"/><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.3 2.3 4.7-5"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="0.8"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  arrowRight: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  minimize: '<path d="M5 12h14"/>',
  snapshot: '<path d="M12 5v14M5 12h14"/>',
  wave: '<path d="M2 12h3l2-5 3 10 3-12 3 9 2-2h4"/>',
  tdr: '<path d="M2 16h5l2.5-9 3.5 13 2.5-7H22"/><path d="M2 10h6" stroke-dasharray="2 2.5"/><circle cx="18" cy="6" r="1.6"/>',
  thru: '<circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="12" r="2.5"/><path d="M7.5 12h9"/><path d="M13.5 9l3 3-3 3"/>',
  qc: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4"/><path d="M8.5 13.5l2.3 2.3 4.7-5"/>',
  health: '<path d="M12 3l7 3v5.2c0 4.4-2.9 7.4-7 8.8-4.1-1.4-7-4.4-7-8.8V6l7-3z"/><path d="M7.5 12h2l1.3-2.6 2.4 5 1.3-2.4h2"/>',
  portExt: '<rect x="3" y="8" width="6" height="8" rx="1.2"/><rect x="15" y="8" width="6" height="8" rx="1.2"/><path d="M9 12h6"/><path d="M12 9.5v5"/>',
  trim: '<path d="M4 20L20 4"/><path d="M14 4h6v6"/><path d="M4 14l6 6"/><path d="M8 16l2-2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .8c0 1.7-2.5 2-2.5 3.7"/><circle cx="12" cy="17.2" r="0.8" fill="currentColor" stroke="none"/>',
  fingerprint: '<path d="M12 11v4"/><path d="M8 15v-4a4 4 0 0 1 8 0v4"/><path d="M5 17v-6a7 7 0 0 1 14 0v6"/><path d="M12 21v-2"/>',
  gate: '<path d="M3 12h4l2-6h6l2 6h4"/><path d="M9 18h6"/>',
  link: '<path d="M5 18L12 6l7 12"/><path d="M8.5 14h7"/>',
  cosite: '<path d="M5 18V8m0 0l-2.5 2.5M5 8l2.5 2.5"/><path d="M19 18V8m0 0l-2.5 2.5M19 8l2.5 2.5"/><path d="M9 13h6" stroke-dasharray="2 2"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"/>'
};

function svgIcon(name, size = 15, cls = '') {
  const body = ICONS[name] || ICONS.wave;
  return `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
