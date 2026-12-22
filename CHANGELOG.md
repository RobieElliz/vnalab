# Changelog

All notable changes to **VNA Lab** by [RobieElliz (Robie Elliz Tizon)](https://github.com/RobieElliz).

## v1.0.0 — 2026-12-22

Official first full release of **VNA Lab — NanoVNA V2 Companion & RF Antenna Workbench**.

### Highlights
- **Ubiquiti UniFi Light Workbench UI:** Clean light-only interface with 7 single-row workspace tabs (`Home`, `Antenna Test`, `Full Scan`, `Tune & Smith`, `TDR & S21`, `Batch QC`, `Compare & Export`), crisp 1.5px SVG iconography, live sweeping progress modal with mini S11 sparkline, and zero external frontend dependencies.
- **Antenna Band Studios & Auto-Classifier:**
  - Color-coded `S11` trace (`≤ −10 dB` green, `−6..−10 dB` amber, `> −6 dB` red) with exact threshold crossings.
  - Built-in band studios for **PH LTE** (`B28, B5, B8, B3, B1, B40, B41`), **LoRa / Sub-GHz** (`All LoRa`, `AS923 / PH`, `EU868`, `US915`, `433`), **Wi-Fi / BLE 2.4 GHz**, and **GNSS L1**.
  - **Physics-Based Mystery Antenna Classifier:** Down-weights `> 3 GHz` ripples and `2×–5×` harmonics, caps dip depth scoring, handles `B8` vs LoRa ISM overlap cleanly, and launches the winning sub-band without surprise auto-sweeps.
  - **Antenna Fingerprint Library:** Save 128-point log-resampled `S11` + group-delay signatures (`cal/fingerprints.json`) and match unknown antennas via shift-invariant cosine similarity.
  - **Fake / Dummy-Load Antenna Detector:** Flags broadband flat resistive loads on wideband (`>= 1 GHz`) sweeps using reactance and group-delay flatness.
- **Calibration & Measurement Quality:**
  - **Master Multi-Zone SOL Wizard:** One-process 5-step Open/Short/Load calibration covering `0.5 MHz – 4.4 GHz`, bound by 96-bit MCU silicon UID (`0xD0..0xDB`).
  - **Non-Ideal SMA Cal-Kit Compensation:** Standard `NanoVNA V2 SMA (28 ps / 50 fF)` physical Open/Short delay & fringing capacitance model (with Ideal option).
  - **1-Second 50 Ω Health Check:** Fast floor verification (`< −25 dB` median, `< −18 dB` worst below 3 GHz).
  - **Complex Adaptive Denoising:** 5-point cubic Savitzky-Golay high-frequency denoiser (`Auto >1.5 GHz` / `Strong` / `Off`) with deep-dip sharpness guard + **Adaptive Live Kalman** blending.
  - **Vector Fitting Dip Super-Resolution & Loaded `Q`:** Fits a causal 1-pole rational model to recover sub-bin center frequency, true depth, and Loaded `Q` on `Full Scan` and `Tune & Smith`.
- **Advanced RF Engineering Tools:**
  - **Auto Port Extension / Pigtail De-Embedding:** Phase-slope OLS auto-fit (`R²` check) with 60 FPS live Smith Chart preview slider.
  - **Time-Domain Gating:** Windowed IFFT→FFT bench reflection filter (`0–0.45 m` kept, desk/wall echo removed) with dashed `Raw Bench` overlay.
  - **Pi / L Matching Network Simulator & Wideband Optimizer:** `E12`/`E24` SMD value snapping, optional finite component `Q` losses, coordinate-descent full-band optimizer, and live dashed post-match overlays on S11 & Smith charts.
  - **TDR / Distance-to-Fault:** Hann/Blackman/Rect windowed IFFT with coax velocity factor presets (`RG316`, `RG174`, `LMR-195`, `LMR-400`, `FR-4`, `Air`) and top-5 peak fault table.
  - **Port 2 (`S21`) & Co-Site Isolation / Desense:** `THRU` normalization, insertion loss, `-3 dB` passband BW, stopband rejection, and LoRa ↔ LTE co-site desense calculator.
  - **LoRa / LTE Link-Budget & Range Estimator:** Translates actual `S11` mismatch + coax loss into lost kilometers across Free Space, Rural, Suburban, and Urban models.
  - **Batch Antenna QC Screener:** PH IoT pass/fail templates, `Space` rapid-test flow, audio PASS/FAIL tones, golden reference pinning, `±2σ` Golden Tunnel anomaly detection, and CSV export.
- **Built-In Manuals & Custom DipStick Firmware:**
  - **23 searchable `(?)` plain-English bench manuals** (`F1` / `?` shortcut) with inline SVG mini-diagrams and Good/Caution/Bad cheat sheets.
  - Included optional custom **NanoVNA V2 DipStick remote-LCD firmware** (`firmware/saa2-dipstick-vnalab.bin` + Windows-fixed `firmware/bootload_firmware.py`) with touch lock, live progress/dip readout, and `0xEE` framebuffer capture.
