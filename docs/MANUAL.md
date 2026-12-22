# VNA Lab v1.0.0 — Complete Bench Manual

Author: **[RobieElliz (Robie Elliz Tizon)](https://github.com/RobieElliz)**

This standalone guide mirrors the **23 searchable `(?)` manuals** built into VNA Lab (`F1` or `?` anywhere in the app).

---

## Quick S11 Cheat Sheet

| Metric | Good | Caution / Usable | Poor / Fix It |
|---|---|---|---|
| **S11 (Return Loss)** | `≤ −10 dB` (90%+ radiated) | `−6` to `−10 dB` (75–90%) | `> −6 dB` (< 75%) |
| **VSWR** | `≤ 2.0` (ideal `≤ 1.5`) | `2.0` to `3.0` | `> 3.0` |
| **50 Ω Load Floor (≤ 3 GHz)** | `< −25 dB` | `−18` to `−25 dB` | `> −18 dB` (re-cal) |
| **Passive Antenna S11** | Always `≤ 0 dB` | `0` to `+0.2 dB` | `> +0.5 dB` (uncalibrated!) |
| **Coax / Pigtail Loss (S21)** | `0 – 1.5 dB` | `1.5 – 3.0 dB` | `> 3.0 dB` (half power lost) |
| **Co-Site Isolation (−S21)** | `≥ 25 dB` (safe) | `15 – 25 dB` (marginal) | `< 15 dB` (LNA desense risk) |

---

## 1. Master SOL Calibration & Non-Ideal SMA Cal-Kit (`Port 1 / CH0`)

**What it does:** Teaches VNA Lab what Open, Short, and 50 Ω Load look like at your SMA connector so S11 dB and impedance (`R + jX`) are accurate from `0.5 MHz – 4.4 GHz`.

1. Click **Calibrate** (or press `C`).
2. Leave **Master Multi-Zone Cal** selected (~580 pts covering 433, LTE, LoRa, GNSS, and 2.4 GHz in one pass).
3. Leave **SMA Cal-Kit Compensation** on **NanoVNA V2 SMA (28 ps / 50 fF)** — compensates for the physical length and fringing capacitance of standard NanoVNA brass caps above `1.5 GHz`.
4. Measure **Open**, **Short**, and **50 Ω Load**, then click **Apply & Save**.
5. Run the **1-Second 50 Ω Health Check** (`Home → Check 50 Ω`) anytime you want to verify your saved cal is still healthy.

> Profiles are automatically bound to your NanoVNA's **96-bit MCU silicon UID** (`0xD0..0xDB`), so swapping units will prompt you instead of silently using the wrong calibration.

---

## 2. Antenna Band Studios & Mystery Auto-Identify (`Port 1 / CH0`)

- **Color-coded S11 trace:** Green (`≤ −10 dB`), Amber (`−6..−10 dB`), Red (`> −6 dB`).
- **No surprise auto-sweeps:** Clicking a Band Studio, mode pill, or sub-band selects the span and waits in `READY` until you click **Run Test** (or press `Space`).
- **Mystery Auto-Identify:** Sweeps `0.5 MHz – 4.4 GHz`, down-weights `> 3 GHz` artifacts and `2×–5×` harmonics, prevents LTE `B8` from stealing single-band 915 MHz LoRa antennas, and checks your saved **Fingerprint Library**.
- **Teach VNA Lab This Antenna:** Click **Teach Antenna** after sweeping a known-good antenna to save its 128-point S11 + group-delay signature. Manage saved models from **Home → Fingerprints**.
- **Fake / Dummy-Load Detector:** On wideband sweeps (`≥ 1 GHz`), flags flat resistive loads (`≥ 65%` below `-10 dB`, `|X| ≤ 18 Ω`, `GD σ ≤ 1.5 ns`) that look "good" on S11 but barely radiate.
- **Trim Guide & Detuning Delta:** Click **Pin Ref** on a bare antenna, install it in your plastic enclosure, and re-test to see `ΔRef` frequency shift and quarter-wave `Trim / Extend (mm)` guidance.
- **Link-Budget Range Estimator:** Combines measured `S11` mismatch loss + coax/pigtail loss to show ideal vs. measured range (km) for LoRa (`AS923 SF7/10/12`, `433`) and PH LTE (`B28/B3`).

---

## 3. Live Tune, Smith Chart, Denoising & Matching (`Port 1 / CH0`)

- **Complex Adaptive Denoising (`Auto >1.5G` / `Strong` / `Off`):** Smooths jitter above `1.5 GHz` using 5-point complex Savitzky-Golay (with deep-dip sharpness protection) and blends stationary **Live** frames via an Adaptive Kalman filter that snaps immediately when you touch or trim the antenna.
- **Vector Fitting & Loaded `Q`:** The **Resonances** table displays sub-bin fitted frequency/depth and Loaded `Q` (higher `Q` = narrower bandwidth, more sensitive to plastic enclosures).
- **Port Extension (Pigtail De-Embedding):** Leave your u.FL/SMA pigtail **OPEN**, click **Auto-Fit Open**, verify `R² ≥ 0.90`, and click **Save to Cal**. Drag the `ps` slider for a 60 FPS Smith Chart preview.
- **Time-Domain Gating (`TD Gate`):** On linear wideband sweeps, check **TD Gate** (`0` to `0.45 m`) to mathematically filter out desk/wall bounce while comparing against the dashed `Raw Bench` trace.
- **Matching Network Simulator & Band Optimizer:** Choose **L-Net** or **Pi-Net**, **Ideal / E12 / E24**, and optional **Lossy Q**. Click any solution card to overlay its predicted dashed curve on S11 and Smith, or click **Optimize Band** to minimize worst-case mismatch across an entire band.
- **R/X vs Group Delay:** Toggle the bottom-right chart to **Group Delay (ns)** to distinguish true resonant antennas/filters (positive ns peak) from flat cable delay.

---

## 4. TDR / Distance-to-Fault (`Port 1 / CH0`)

1. Open **TDR & S21 → TDR / DTF**.
2. Connect the coax under test to **Port 1 (CH0)** (open or short far end for strongest peak).
3. Select the matching **Coax Preset** (`RG316 0.70`, `RG174/RG58 0.66`, `LMR-195 0.83`, `LMR-400 0.85`, `FR-4 0.55`, `Air 1.00`).
4. Click **Run TDR Sweep** (`50 MHz – 4.4 GHz`, 401 pts linear) and read the **Peak Faults** table in meters.

---

## 5. Port 2 (`S21`) & Co-Site Antenna Isolation (`CH0 → CH1`)

### Cables, Filters & Attenuators
1. Connect a short reference jumper directly between **CH0** and **CH1**, then click **Calibrate THRU (CH0→CH1)**.
2. Replace the jumper with your coax, pigtail, attenuator, or SAW filter.
3. Choose a preset and click **Run S21 Sweep**. Read `Min Loss`, `−3 dB BW`, and `Stopband Rejection`.

### Co-Site LoRa ↔ LTE Isolation & Desense
1. After **Calibrate THRU**, mount both antennas inside your gateway enclosure.
2. Connect the **aggressor** (e.g. LTE antenna) to **CH0** and the **victim** (e.g. LoRa/GPS antenna) to **CH1**.
3. Select **Co-Site LoRa ↔ LTE (700M–2.7G)**, run **Run S21 Sweep**, and pick your **Victim Band** below to see isolation (`dB`) and coupled power hitting the victim LNA (`dBm`).

---

## 6. Batch Antenna QC Screener (`Port 1 / CH0`)

1. Select a **Spec Template** (`Cubicore AS923-3 PH LoRa`, `433 LoRa`, `PH LTE`, `Wi-Fi 2.4G`, `GNSS L1`, or `Custom`).
2. Enter your starting **Serial** (auto-increments after each test).
3. Screw on unit #1 and press **`Space`** (or click **Test Next Unit**).
4. After **3+ `PASS` units**, VNA Lab shades the green **`±2σ` Golden Tunnel** and flags outlier units automatically (`OUTLIER` badge) even if they barely scrape past `-10 dB`.
5. Click **Export Batch CSV…** to save the production log.

---

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `Space` | Run sweep / test next QC unit on active tab |
| `L` | Toggle continuous **Live** mode (with Adaptive Kalman) |
| `C` | Open **Master SOL Calibration Wizard** |
| `S` | Save active trace as a Snapshot for Compare |
| `F1` or `?` | Open the active tab's plain-English manual |
| `Esc` | Close active modal or cancel running sweep |
