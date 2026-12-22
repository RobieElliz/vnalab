'use strict';

/* VNA Lab v1.0.0 — Author: Robie Elliz Tizon (https://github.com/RobieElliz) — Contextual (?) Plain-English Bench Manuals */

const HELP_DOCS = {
  home: {
    title: 'VNA Lab Workbench — Quick Start',
    portTag: 'Port 1 (CH0) · Port 2 (CH1)',
    tldr: 'Plug any antenna into Port 1 (CH0), click a Band Studio (or Auto-Identify), and read the colored S11 graph: Green = great, Amber = usable, Red = poor.',
    when: 'Start here whenever you plug in a NanoVNA V2 or want a 1-click check on a LoRa, LTE, Wi-Fi, or GPS antenna.',
    steps: [
      'Make sure the topbar shows green Connected + green Cal: Default (master).',
      'If Cal is yellow or missing, click SOL Wizard once (takes ~1 minute) and it covers every band.',
      'Click Identify & Grade Any Antenna if you have an unlabeled whip/blade, or pick a Band Studio directly.'
    ],
    cheatSheet: [
      ['S11 (Return Loss)', '≤ −10 dB (90%+ radiated)', '−6 to −10 dB (75–90%)', '> −6 dB (< 75%, bad)'],
      ['VSWR', '≤ 2.0 (ideal ≤ 1.5)', '2.0 to 3.0', '> 3.0']
    ],
    tips: 'Always hold or mount the antenna the same way it will sit in production — your hand acts like a ground plane and shifts the frequency.'
  },
  cal: {
    title: 'Master SOL Calibration',
    portTag: 'Port 1 (CH0)',
    tldr: 'Teaches VNA Lab what "0% reflected" (50 Ω Load) and "100% reflected" (Open & Short) look like at the SMA connector so S11 dB and impedance are accurate.',
    when: 'Run once per NanoVNA unit, or whenever you change coax adapters/pigtails permanently.',
    steps: [
      'Click Calibrate (or press C) to open the 5-step SOL Wizard.',
      'Leave Port 1 (CH0) open (or attach Open cap) → click Measure Open.',
      'Attach Short cap → click Measure Short. Attach 50 Ω Load → click Measure Load.',
      'Click Save Master Cal. One Master Cal covers 0.5 MHz – 4.4 GHz across all tabs.'
    ],
    cheatSheet: [
      ['50 Ω Load Floor', '< −25 dB', '−18 to −25 dB', '> −18 dB (re-cal)'],
      ['Passive Antenna S11', 'Always ≤ 0 dB', '0 to +0.2 dB', '> +0.5 dB (uncalibrated!)']
    ],
    tips: 'If you ever see the yellow "S11 > 0 dB · Calibrate" pill, you are reading uncalibrated or swapped-cable data.'
  },
  cal_health: {
    title: '1-Second Calibration Health Check',
    portTag: 'Port 1 (CH0) + 50 Ω Load',
    tldr: 'A 1-second sanity test that checks if your saved Master Calibration is still accurate without re-running the whole Open/Short/Load wizard.',
    when: 'Before an important batch QC run, after dropping the VNA, or if sweeps look weird.',
    steps: [
      'Screw the 50 Ω Load onto Port 1 (CH0).',
      'Click Check 50 Ω on Home → Run 1s Check.',
      'PASS means your noise floor is < −25 dB median and < −18 dB worst below 3 GHz.'
    ],
    cheatSheet: [
      ['Median (≤ 3 GHz)', '< −25 dB', '−20 to −25 dB', '> −20 dB'],
      ['Worst (≤ 3 GHz)', '< −18 dB', '−15 to −18 dB', '> −15 dB']
    ],
    tips: 'Dirty or loose SMA threads are the #1 cause of a failed 50 Ω check — wipe and snug finger-tight.'
  },
  mystery: {
    title: 'Mystery Antenna Auto-Identifier',
    portTag: 'Port 1 (CH0)',
    tldr: 'Sweeps 0.5 MHz – 4.4 GHz, ignores harmonics (>3 GHz & 2×/3× multiples), checks your saved Fingerprint Library, and tells you what the antenna actually is.',
    when: 'You have an unlabeled antenna from a drawer or supplier and want to know its real band.',
    steps: [
      'Connect the unknown antenna to Port 1 (CH0).',
      'Click Run Auto-Identify on Home (or Mystery in Antenna Test).',
      'Read the Primary Dip, Confidence %, and click Open in Band Studio to grade it.'
    ],
    cheatSheet: [
      ['Primary Dip', 'Lowest non-harmonic dip', 'Harmonics tagged 2×/3× HARM', '>3 GHz down-weighted'],
      ['Dummy-Load Check', 'Sharp phase / Q dip', '—', 'Flat >45% ≤ −10 dB = fake!']
    ],
    tips: 'If you have a known-good RAK or LTE antenna, click Teach Antenna so VNA Lab recognizes that exact model next time.'
  },
  fingerprints: {
    title: 'Teach VNA Lab (Antenna Fingerprints)',
    portTag: 'Port 1 (CH0)',
    tldr: 'Saves a 128-point S11 + group-delay signature of your real inventory (e.g. "RAK 915 Fiberglass") and matches future Mystery scans using shift-invariant cosine similarity.',
    when: 'You want VNA Lab to recognize your specific Cubicore/supplier antennas instead of just generic bands.',
    steps: [
      'Run a sweep of a known-good antenna in Antenna Test (Mystery or any band) or Full Scan.',
      'Click Teach Antenna, give it a clear name and category, and save.',
      'Future Mystery scans automatically show your closest matching inventory model + frequency shift.'
    ],
    cheatSheet: [
      ['Similarity ≥ 85%', 'Exact model match', '—', '—'],
      ['Similarity 74–84%', 'Likely match (check shift)', '—', '< 74% = no library match']
    ],
    tips: 'Manage or delete old fingerprints anytime from Home → Fingerprints.'
  },
  dummy_detect: {
    title: 'Fake / Dummy-Load Antenna Detector',
    portTag: 'Port 1 (CH0)',
    tldr: 'Catches cheap "12 dBi" antennas that actually contain a 50 Ω resistor or lossy carbon rod — they look great on S11 (−15 dB everywhere) but radiate almost nothing.',
    when: 'Runs automatically on every Antenna Test and Mystery sweep.',
    steps: [
      'A real resonant antenna has a narrow dip and a strong phase slope (group delay).',
      'If >45% of 50 MHz – 2.5 GHz is ≤ −10 dB with flat reactance (|X| ≤ 22 Ω) and flat group delay, VNA Lab raises a red warning banner.',
      'Verify suspicious antennas with an RSSI / field range test before buying bulk.'
    ],
    cheatSheet: [
      ['Real Antenna', 'Narrow dip + GD spike', 'Wideband blade (2–3 dips)', 'Flat −10 dB across 1+ GHz']
    ],
    tips: 'A 50 Ω calibration load left on Port 1 will intentionally trigger this warning — that proves the detector works!'
  },
  antenna_test: {
    title: 'Antenna Band Studio & Trim Guide',
    portTag: 'Port 1 (CH0)',
    tldr: 'Zooms into your target IoT/LTE band with colored band zones, green/amber/red S11 trace, Pin Ref enclosure detuning delta, and mm trim guide.',
    when: 'Testing a LoRa, LTE, Wi-Fi, or GPS antenna for pass/fail and tuning whip length.',
    steps: [
      'Pick the mode (LTE, LoRa, Wi-Fi, GNSS) and sub-band (e.g. AS923 / PH).',
      'Click Pin Ref on a bare antenna, then put it inside your plastic enclosure and Run Test to see ΔRef frequency shift.',
      'Read the Trim / Extend mm pill if the dip sits off-center.'
    ],
    cheatSheet: [
      ['In-Band S11', '≤ −10 dB (Green)', '−6 to −10 dB (Amber)', '> −6 dB (Red)'],
      ['Radiated Power', '≥ 90% (−10 dB)', '75–90% (−6..−10 dB)', '< 75% (> −6 dB)']
    ],
    tips: 'Enclosure plastic usually pulls resonance DOWN by 20–60 MHz. Trim 1–2 mm at a time and re-test in Live mode.'
  },
  link_budget: {
    title: 'LoRa / LTE Link-Budget & Range Estimator',
    portTag: 'Calculated from S11 + Coax Loss',
    tldr: 'Translates your measured S11 mismatch loss + coax/pigtail loss into real kilometers of LoRa or LTE range lost compared to an ideal 50 Ω match.',
    when: 'Deciding if a −7 dB antenna or a 1.5 m thin RG174 pigtail is actually hurting field range.',
    steps: [
      'Run an Antenna Test sweep (the card auto-uses your worst/marker S11 in-band).',
      'Select your radio preset (e.g. Cubicore AS923 SF10) and environment (Suburban / Rural / Urban).',
      'Enter your coax/pigtail loss in dB (or run a Port 2 S21 sweep to auto-fill it).'
    ],
    cheatSheet: [
      ['Range Lost', '< 5% (S11 ≤ −10 dB)', '5–15% (S11 −6..−10 dB)', '> 20% (fix antenna/cable!)']
    ],
    tips: 'Every 3 dB of combined mismatch + cable loss cuts free-space range by ~29%.'
  },
  full_scan: {
    title: 'Full Spectrum Explorer (0.5 MHz – 4.4 GHz)',
    portTag: 'Port 1 (CH0)',
    tldr: 'Sweeps the entire NanoVNA frequency range in one log-spaced view and lists the top resonance dips as clickable zoom buttons.',
    when: 'You want a bird’s-eye view of every resonance and harmonic before zooming into Tune & Smith.',
    steps: [
      'Click Scan Full Range (480 pts, ~11s).',
      'Click any IoT band chip at the top or drag across any dip on the graph.',
      'VNA Lab jumps straight to Tune & Smith focused on that exact span.'
    ],
    cheatSheet: [
      ['480-pt Log Scan', 'Finds all major dips', 'May step between ultra-narrow dips', 'Drag-zoom to inspect at 201 pts']
    ],
    tips: 'Use this when checking multi-band LTE blades that have 700 MHz, 1800 MHz, and 2300 MHz dips at once.'
  },
  tune_smith: {
    title: 'Live Tune & Smith Chart',
    portTag: 'Port 1 (CH0)',
    tldr: 'High-resolution narrowband workbench showing Return Loss, VSWR, Smith Chart (R + jX), and live Matching Network simulation.',
    when: 'Designing a PCB matching network, trimming a whip in Live mode, or checking exact complex impedance.',
    steps: [
      'Pick a Preset or enter Start/Stop (or Center/Span) and click Sweep Detail (or press L for Live).',
      'Hover anywhere on the S11 graph or Smith Chart to move the marker.',
      'Center of the Smith Chart = 50 Ω. Top half = inductive (+jX), bottom half = capacitive (−jX).'
    ],
    cheatSheet: [
      ['Smith Center', 'Inside VSWR 2 circle', 'Near VSWR 3 circle', 'On outer rim (open/short)']
    ],
    tips: 'Click Pin Ref before soldering a matching part so you see the dashed before/after comparison.'
  },
  port_ext: {
    title: 'Port Extension (Pigtail De-Embedding)',
    portTag: 'Port 1 (CH0)',
    tldr: 'Mathematically removes the phase delay of an SMA/u.FL pigtail or PCB feedline so your Smith Chart shows the true impedance AT the antenna feedpoint.',
    when: 'You calibrated at the VNA SMA port, but your DUT is at the end of a u.FL pigtail or coax jumper.',
    steps: [
      'Leave the far end of your pigtail OPEN (disconnect the antenna/board).',
      'Click Auto-Fit Open — VNA Lab sweeps 100 MHz – 2.2 GHz and fits the phase slope.',
      'Click Save to Cal (or drag the ps slider for a 60 FPS live preview).'
    ],
    cheatSheet: [
      ['Auto-Fit R²', '≥ 0.98 (clean open)', '0.90–0.98 (usable)', '< 0.90 (check open end)']
    ],
    tips: 'Port extension removes phase rotation (critical for Smith & matching), while Port 2 S21 measures cable loss.'
  },
  td_gate: {
    title: 'Time-Domain Gating (Bench Reflection Filter)',
    portTag: 'Port 1 (CH0) · Linear Sweep',
    tldr: 'Acts like a software anechoic chamber: converts S11 to distance, keeps only reflections near the antenna (0 to Gate Stop m), and deletes bounce from your desk/wall.',
    when: 'Indoor bench reflections make your S11 trace look jagged or rippled.',
    steps: [
      'Use a Linear sweep with wide span (at least 300–1000 MHz span works best).',
      'Check TD Gate and set Stop (m) around 0.45 m (just past your antenna + pigtail).',
      'Compare the crisp color-coded gated trace against the dashed Raw Bench trace.'
    ],
    cheatSheet: [
      ['Gate Stop', '0.35 – 0.60 m (typical)', '< 0.25 m (may clip antenna)', '> 1.5 m (keeps desk bounce)']
    ],
    tips: 'Requires linear spacing and ≥ 32 points. Turn off TD Gate when measuring very narrow spans (< 50 MHz).'
  },
  match_sim: {
    title: 'Pi / L Matching Network Simulator & Band Optimizer',
    portTag: 'Port 1 (CH0) · Coherent Phase',
    tldr: 'Calculates real E12/E24 SMD inductor & capacitor values (2-element L or 3-element Pi) and draws the predicted post-match S11 curve on your graph.',
    when: 'An antenna or chip trace has R ≠ 50 Ω or reactive ±jX and needs an LC matching network.',
    steps: [
      'Move the marker to your target center frequency.',
      'Pick L-Net or Pi-Net, choose Ideal / E12 / E24 SMD series, and toggle Lossy Q for realistic coil loss.',
      'Click any solution card to preview it, or click Optimize Band to search E12/E24 values across the whole sweep.'
    ],
    cheatSheet: [
      ['Sim S11 @ f0', '≤ −15 dB', '−10 to −15 dB', '> −10 dB']
    ],
    tips: 'Optimize Band is awesome when you need decent match across an entire band (e.g. 902–928 MHz) rather than one single MHz.'
  },
  group_delay: {
    title: 'Impedance (R/X) & Group Delay (ns)',
    portTag: 'Port 1 (CH0)',
    tldr: 'Switch between R/X (resistance & reactance in Ohms) and Group Delay (rate of phase change in ns) to spot real resonances vs cable ripples.',
    when: 'Checking whether a dip is a true high-Q antenna/filter resonance or just connector reflection.',
    steps: [
      'Use the R / X | Group Delay toggle in the bottom-right Tune chart.',
      'On R / X: look for R near 50 Ω and X crossing 0 Ω.',
      'On Group Delay: real resonant antennas and SAW filters show a clear positive peak (ns).'
    ],
    cheatSheet: [
      ['Group Delay', 'Clear peak at resonance', 'Flat 1–2 ns = coax delay', 'Flat 0 ns = resistive load']
    ],
    tips: 'Sharp negative/positive spikes in group delay usually mean phase noise or an uncalibrated high-frequency region.'
  },
  tdr: {
    title: 'TDR / Distance-to-Fault (Cable Locator)',
    portTag: 'Port 1 (CH0) · 50 MHz – 4.4 GHz Linear',
    tldr: 'Uses windowed IFFT to turn frequency data into distance in meters — showing exactly how far down a coax cable a cut, short, crimp, or connector sits.',
    when: 'Troubleshooting long gateway coax runs, finding water-damaged connectors, or verifying cable length.',
    steps: [
      'Connect the coax under test to Port 1 (CH0); leave the far end open or shorted for maximum reflection.',
      'Select the matching Coax Preset (Vf sets wave speed: RG174=0.66, LMR-400=0.85).',
      'Click Run TDR Sweep and read the Peak Faults table in meters.'
    ],
    cheatSheet: [
      ['Peak |Γ|', '> 0.7 (Open / Short)', '0.15 – 0.5 (Bad crimp / water)', '< 0.05 (Clean 50 Ω line)']
    ],
    tips: 'Hann window gives the cleanest peaks. Resolution improves with wider sweep span (~2.3 cm at 4.4 GHz).'
  },
  s21: {
    title: 'Port 2 (S21) — Coax Loss, Filters & Attenuators',
    portTag: 'Port 1 (CH0) → DUT → Port 2 (CH1)',
    tldr: 'Sends RF out of Port 1 (CH0) through your cable, SAW filter, or attenuator into Port 2 (CH1) to measure insertion loss and stopband rejection.',
    when: 'Checking pigtail insertion loss, verifying 915/433 SAW filters, or testing attenuators.',
    steps: [
      'Connect a short reference jumper directly between CH0 and CH1 and click Calibrate THRU.',
      'Replace the jumper with your cable/filter under test.',
      'Pick a preset (e.g. 915M SAW Filter) and click Run S21 Sweep.'
    ],
    cheatSheet: [
      ['Coax / Pigtail Loss', '0 – 1.5 dB', '1.5 – 3.0 dB', '> 3.0 dB (half power lost!)'],
      ['SAW Passband Loss', '< 2.5 dB', '2.5 – 4.0 dB', '> 4.0 dB']
    ],
    tips: 'Once you measure a pigtail here, its Min Loss dB can be plugged straight into the Link-Budget Range Estimator.'
  },
  cosite: {
    title: 'Co-Site Antenna Isolation & Desense Check',
    portTag: 'Antenna A (CH0) ↔ Antenna B (CH1)',
    tldr: 'Measures how much RF power leaks from your LTE antenna directly into your LoRa or GPS antenna on the same gateway enclosure.',
    when: 'Building or auditing a multi-radio gateway (e.g. RAK1312 + LTE modem) where LTE uploads might deafen LoRa RX.',
    steps: [
      'Run Calibrate THRU with a short jumper first, then remove the jumper.',
      'Mount both antennas in the actual enclosure: plug LTE antenna into CH0 and LoRa/GPS antenna into CH1.',
      'Select the Co-Site LoRa ↔ LTE preset, run S21 Sweep, and pick your victim band below.'
    ],
    cheatSheet: [
      ['Isolation (−S21)', '≥ 25 dB (Safe)', '15 to 25 dB (Marginal)', '< 15 dB (LNA overload risk!)']
    ],
    tips: 'If isolation is < 20 dB, rotate one antenna 90° (cross-polarization), increase spacing, or add a LoRa SAW filter.'
  },
  batch_qc: {
    title: 'Batch Antenna QC Screener & ±2σ Golden Tunnel',
    portTag: 'Port 1 (CH0)',
    tldr: 'Rapid production pass/fail tester: press Space to test unit after unit, hear PASS/FAIL tones, and let the ±2σ Golden Tunnel catch subtle lot defects.',
    when: 'Incoming inspection of a bag of 10–100 supplier antennas before shipping gateways.',
    steps: [
      'Select a Spec Template (e.g. Cubicore AS923-3 PH LoRa) and enter your starting Serial.',
      'Screw on unit #1 and press Space (or click Test Next Unit).',
      'After 3+ PASS units, VNA Lab draws the green ±2σ Golden Tunnel and flags outlier units automatically.'
    ],
    cheatSheet: [
      ['Unit Verdict', 'PASS (all in-band ≤ spec)', 'PASS + ANOMALY (outside 2σ)', 'FAIL (out of spec)']
    ],
    tips: 'Click Pin Golden on your best reference unit to keep a dashed reference line on the QC graph.'
  },
  compare: {
    title: 'Compare & Export',
    portTag: 'Any Saved Sweep',
    tldr: 'Overlay up to 4 antenna snapshots on one chart, copy high-DPI PNG reports to clipboard, or export Touchstone .s1p/.s2p and CSV files.',
    when: 'Documenting antenna comparisons for field reports, team chats, or supplier disputes.',
    steps: [
      'Press S (or click + Snapshot) after any sweep to save it.',
      'Open Compare & Export to view all snapshots overlaid.',
      'Use Copy Chart for instant paste into chat/docs, or Save PNG / .s1p / .csv.'
    ],
    cheatSheet: [
      ['.s1p / .s2p', 'Standard RF Touchstone format', 'Opens in SimSmith / QUCS / ADS', 'CSV opens in Excel']
    ],
    tips: 'Every chart card also has its own Copy Image and Save PNG… buttons right in the header.'
  },
  denoise: {
    title: 'Complex Adaptive Denoising (Kalman & SavGol)',
    portTag: 'Software DSP · Zero Hardware Slowdown',
    tldr: 'Cleans up high-frequency jitter above 1.5 GHz and smooths Live mode traces like 4× hardware averaging — without making sweeps 4× slower.',
    when: 'Turned on (Auto) by default. Use Strong if your 2.4 GHz or LTE High trace looks fuzzy.',
    steps: [
      'Auto (>1.5G): applies 5-point complex Savitzky-Golay smoothing above 1.2–2.0 GHz while protecting sharp dips.',
      'Live Mode (Adaptive Kalman): automatically blends stationary frames smoothly, but snaps instantly the moment you touch the antenna or trim a wire.',
      'Switch to Off anytime to inspect completely raw unsmoothed VNA samples.'
    ],
    cheatSheet: [
      ['Auto (>1.5G)', 'Clean >2 GHz, sharp <1.5 GHz', 'Slight rounding on 1-pt glitches', '—'],
      ['Strong', 'Smoothest full-band curves', 'Can soften ultra-narrow 2-pt notches', 'Use Off for crystal filters']
    ],
    tips: 'If you want maximum raw accuracy on a tiny 1 MHz-wide SAW filter, set Denoise to Off and use 2× Avg instead.'
  },
  calkit: {
    title: 'Non-Ideal SMA Cal-Kit Compensation',
    portTag: 'Port 1 (CH0) · Calibration Wizard',
    tldr: 'Accounts for the real ~28 ps physical length and ~50 fF open-end capacitance of standard NanoVNA SMA Open/Short caps instead of assuming textbook-perfect 0 ps.',
    when: 'Always recommended when calibrating for 1.8 GHz – 4.4 GHz (LTE Mid/High, 2.4 GHz Wi-Fi, 3.5G).',
    steps: [
      'Open Calibrate (C) → Step 1 Setup.',
      'Leave SMA Cal-Kit Compensation on NanoVNA V2 SMA (28 ps / 50 fF) — Recommended.',
      'Run Open, Short, Load as usual; VNA Lab solves the exact non-ideal SOL equations automatically.'
    ],
    cheatSheet: [
      ['2.4 – 4.4 GHz', 'Fixes S11 > 0 dB & Smith rotation', '—', 'Ideal (0 ps) drifts at >2.5 GHz']
    ],
    tips: 'At 433 / 915 MHz LoRa the difference is tiny (<0.1 dB), but above 2 GHz it noticeably tightens Smith Chart phase.'
  },
  vfit: {
    title: 'Vector Fitting Dip Super-Resolution & Q',
    portTag: 'Tune & Smith · Full Scan · Mystery',
    tldr: 'Fits a real passive RLC physics curve through coarse complex points around a dip to find the true center frequency, true depth, and Loaded Q between samples.',
    when: 'Runs automatically on Resonances tables so wide scans don’t under-report narrow dips that land between VNA frequency steps.',
    steps: [
      'Run any sweep in Tune & Smith or Full Scan.',
      'Look at the Resonances table: the Q column shows how sharp/selective each resonance is.',
      'Higher Q = narrower bandwidth (e.g. Q=30 helical whip vs Q=4 wideband LTE blade).'
    ],
    cheatSheet: [
      ['Loaded Q', '5 – 25 (typical IoT whip)', '> 35 (very narrow — sensitive to plastic!)', '< 3 (lossy / broadband)']
    ],
    tips: 'A high-Q antenna (Q > 25) will detune much more easily inside a plastic enclosure than a low-Q antenna.'
  },
  about: {
    title: 'About VNA Lab v1.0.0 & Credits',
    portTag: 'MIT License · Windows & macOS',
    tldr: 'VNA Lab v1.0.0 is a portable, zero-install NanoVNA V2 companion and RF antenna workbench built for IoT engineers.',
    when: 'Credits, source code links, and custom DipStick firmware info.',
    steps: [
      'Created and maintained by Robie Elliz Tizon — github.com/RobieElliz.',
      'Powered by a single Go backend + zero-dependency HTML5 Canvas SPA.',
      'Optional custom NanoVNA V2 DipStick remote-LCD firmware included in firmware/saa2-dipstick-vnalab.bin.'
    ],
    cheatSheet: [
      ['Version', 'v1.0.0 (Official Release)', '—', '—'],
      ['Author', 'Robie Elliz Tizon (RobieElliz)', 'https://github.com/RobieElliz', '—']
    ],
    tips: 'Press F1 or ? anywhere inside the app to jump straight to that tab’s plain-English bench manual.'
  }
};

const HELP_DIAGRAMS = {
  home: `<svg viewBox="0 0 420 44" width="100%" height="44" aria-hidden="true"><rect x="4" y="8" width="132" height="28" rx="6" fill="#E6F7F0" stroke="#0D9E62"/><text x="70" y="26" font-size="11" font-weight="700" fill="#065F46" text-anchor="middle">≤ −10 dB · GOOD (90%+)</text><rect x="144" y="8" width="132" height="28" rx="6" fill="#FEF3C7" stroke="#CA6C04"/><text x="210" y="26" font-size="11" font-weight="700" fill="#92400E" text-anchor="middle">−6..−10 dB · USABLE</text><rect x="284" y="8" width="132" height="28" rx="6" fill="#FEE2E2" stroke="#DC2626"/><text x="350" y="26" font-size="11" font-weight="700" fill="#991B1B" text-anchor="middle">&gt; −6 dB · POOR</text></svg>`,
  tune_smith: `<svg viewBox="0 0 420 74" width="100%" height="74" aria-hidden="true"><circle cx="210" cy="37" r="30" fill="#F8FAFD" stroke="#9FB3C8" stroke-width="1.5"/><line x1="180" y1="37" x2="240" y2="37" stroke="#CBD3DF"/><circle cx="210" cy="37" r="10" fill="none" stroke="#0D9E62" stroke-dasharray="3 2"/><circle cx="210" cy="37" r="3" fill="#006FFF"/><text x="166" y="40" font-size="10" font-weight="700" fill="#475569" text-anchor="end">0 Ω Short</text><text x="254" y="40" font-size="10" font-weight="700" fill="#475569" text-anchor="start">∞ Open</text><text x="210" y="9" font-size="9.5" font-weight="700" fill="#006FFF" text-anchor="middle">+jX Inductive</text><text x="210" y="72" font-size="9.5" font-weight="700" fill="#0D9E62" text-anchor="middle">−jX Capacitive</text></svg>`,
  s21: `<svg viewBox="0 0 420 48" width="100%" height="48" aria-hidden="true"><rect x="14" y="10" width="84" height="28" rx="6" fill="#EBF3FF" stroke="#006FFF"/><text x="56" y="28" font-size="11" font-weight="700" fill="#006FFF" text-anchor="middle">Port 1 (CH0)</text><path d="M98 24h42" stroke="#111827" stroke-width="1.8"/><polygon points="140,20 148,24 140,28" fill="#111827"/><rect x="150" y="10" width="120" height="28" rx="6" fill="#F1F3F7" stroke="#CBD3DF"/><text x="210" y="28" font-size="11" font-weight="700" fill="#111827" text-anchor="middle">Cable / SAW / Ant</text><path d="M270 24h42" stroke="#111827" stroke-width="1.8"/><polygon points="312,20 320,24 312,28" fill="#111827"/><rect x="322" y="10" width="84" height="28" rx="6" fill="#FCE7F3" stroke="#DB2777"/><text x="364" y="28" font-size="11" font-weight="700" fill="#DB2777" text-anchor="middle">Port 2 (CH1)</text></svg>`,
  td_gate: `<svg viewBox="0 0 420 46" width="100%" height="46" aria-hidden="true"><rect x="10" y="8" width="165" height="30" rx="6" fill="#E6F7F0" stroke="#0D9E62"/><text x="92" y="27" font-size="11" font-weight="700" fill="#065F46" text-anchor="middle">0 – 0.45 m · KEPT (Antenna)</text><rect x="183" y="8" width="227" height="30" rx="6" fill="#F1F3F7" stroke="#CBD3DF" stroke-dasharray="4 3"/><text x="296" y="27" font-size="11" font-weight="600" fill="#64748B" text-anchor="middle">&gt; 0.45 m · DELETED (Desk / Wall Echo)</text></svg>`
};
HELP_DIAGRAMS.antenna_test = HELP_DIAGRAMS.home;
HELP_DIAGRAMS.cosite = HELP_DIAGRAMS.s21;

function renderHelpNav(activeKey, query) {
  const nav = document.getElementById('helpTopicNav');
  if (!nav) return;
  const q = (query || '').trim().toLowerCase();
  const keys = Object.keys(HELP_DOCS).filter(k => {
    if (!q) return true;
    const d = HELP_DOCS[k];
    const hay = `${d.title} ${d.tldr} ${d.when} ${d.tips} ${(d.steps || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
  if (!keys.length) {
    nav.innerHTML = '<div class="muted-empty" style="padding:12px;">No matching topics</div>';
    return;
  }
  nav.innerHTML = keys.map(k =>
    `<button type="button" class="help-nav-btn${k === activeKey ? ' active' : ''}" data-help-topic="${k}">${HELP_DOCS[k].title}</button>`
  ).join('');
  nav.querySelectorAll('[data-help-topic]').forEach(b => {
    b.onclick = () => openHelpModal(b.dataset.helpTopic);
  });
}

function openHelpModal(topicKey) {
  const modal = document.getElementById('helpModal');
  if (!modal) return;
  const key = HELP_DOCS[topicKey] ? topicKey : 'home';
  modal.dataset.activeTopic = key;
  const searchEl = document.getElementById('helpSearch');
  renderHelpNav(key, searchEl ? searchEl.value : '');

  const doc = HELP_DOCS[key];
  const titleEl = document.getElementById('helpModalTitle');
  const portEl = document.getElementById('helpModalPort');
  const bodyEl = document.getElementById('helpModalBody');
  if (titleEl) titleEl.textContent = doc.title;
  if (portEl) portEl.textContent = doc.portTag || 'VNA Lab v1.0.0';
  if (bodyEl) {
    const stepsHtml = (doc.steps || []).map((s, i) => `<li><span>${i + 1}</span><div>${s}</div></li>`).join('');
    const diagHtml = HELP_DIAGRAMS[key] ? `<div class="help-diagram">${HELP_DIAGRAMS[key]}</div>` : '';
    const csHtml = (doc.cheatSheet && doc.cheatSheet.length)
      ? `<div class="help-sec"><h4>Quick Cheat Sheet</h4><table class="help-cs"><thead><tr><th>Metric</th><th>Good</th><th>Caution</th><th>Bad</th></tr></thead><tbody>${
          doc.cheatSheet.map(r => `<tr><td><b>${r[0]}</b></td><td class="cs-g">${r[1]}</td><td class="cs-w">${r[2]}</td><td class="cs-b">${r[3]}</td></tr>`).join('')
        }</tbody></table></div>`
      : '';
    bodyEl.innerHTML = `
      <div class="help-tldr"><b>Plain English:</b> ${doc.tldr}</div>
      ${diagHtml}
      <div class="help-sec"><h4>When to Use</h4><p>${doc.when}</p></div>
      <div class="help-sec"><h4>How to Use</h4><ol class="help-steps">${stepsHtml}</ol></div>
      ${csHtml}
      <div class="help-tip"><b>Pro Tip:</b> ${doc.tips}</div>
    `;
  }
  modal.classList.remove('hidden');
}

function wireHelpSystem(getActiveTopicFn) {
  document.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('[data-help]') : null;
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    openHelpModal(btn.dataset.help);
  });
  const close = () => {
    const m = document.getElementById('helpModal');
    if (m) m.classList.add('hidden');
  };
  const cx = document.getElementById('helpCloseX');
  const cb = document.getElementById('helpCloseBtn');
  const modal = document.getElementById('helpModal');
  const searchEl = document.getElementById('helpSearch');
  if (searchEl) {
    searchEl.oninput = () => renderHelpNav(modal ? modal.dataset.activeTopic : 'home', searchEl.value);
  }
  if (cx) cx.onclick = close;
  if (cb) cb.onclick = close;
  if (modal) modal.addEventListener('click', e => { if (e.target === modal) close(); });
  const topBtn = document.getElementById('btnManual');
  if (topBtn) topBtn.onclick = () => {
    if (searchEl) searchEl.value = '';
    openHelpModal(getActiveTopicFn ? getActiveTopicFn() : 'home');
  };
}
