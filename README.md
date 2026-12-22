# VNA Lab `v1.0.0`

**NanoVNA V2 Companion & RF Antenna Workbench** — a portable, zero-install desktop/web console for IoT and RF engineers. One tiny Go binary serves a fast, light-mode engineering UI to your browser and talks directly to your NanoVNA V2 / S-A-A-2 over USB.

No Python runtime. No installers. No drivers. No internet required.

> **Created by [RobieElliz (Robie Elliz Tizon)](https://github.com/RobieElliz)** · MIT License · Windows & macOS

---

## Screenshots

### Home Workbench & Quick Band Launch
![VNA Lab Home Workbench](docs/screenshots/01-home.png)

### Antenna Band Studio (Color-Coded S11 & Link-Budget Estimator)
![VNA Lab Antenna Test Studio](docs/screenshots/02-antenna-test.png)

### Live Tune, Smith Chart, Time-Domain Gate & Pi/L Matching Simulator
![VNA Lab Tune and Smith Chart](docs/screenshots/03-tune-smith.png)

### TDR / Distance-to-Fault & Port 2 S21 Co-Site Isolation
![VNA Lab TDR and Port 2 S21](docs/screenshots/04-tdr-s21.png)

### Built-In Searchable `(?)` Plain-English Bench Manuals
![VNA Lab Built-In Manual](docs/screenshots/05-help-manual.png)

---

## Why VNA Lab?

Standard NanoVNA apps dump every control onto one cramped screen and make you guess whether a dip is good enough. **VNA Lab v1.0.0** is built around how IoT/RF engineers actually test antennas:

| Category | What's Included |
|---|---|
| **Antenna Band Studios** | Auto-colored `S11` trace (`≤ −10 dB` green, `−6..−10 dB` amber, `> −6 dB` red) for **PH LTE** (`B28, B5, B8, B3, B1, B40, B41`), **LoRa / Sub-GHz** (`All LoRa`, `AS923 / PH`, `EU868`, `US915`, `433`), **Wi-Fi / BLE 2.4 GHz**, and **GNSS L1** — with no surprise auto-sweeps when switching bands. |
| **Smart Classification & QC** | Physics-based **Mystery Auto-Identify** (harmonic & `>3 GHz` suppression, `B8`/LoRa disambiguation), **Teach Antenna** 128-pt Fingerprint Library, wideband **Dummy-Load Detector**, and **Batch QC Screener** with `±2σ` Golden Tunnel anomaly detection & CSV export. |
| **Measurement Quality DSP** | **Non-Ideal SMA Cal-Kit** (`28 ps / 50 fF`), **Complex Adaptive Denoising** (high-freq Savitzky-Golay + **Adaptive Live Kalman**), **Vector Fitting** sub-bin dips & Loaded `Q`, **Auto Port Extension**, and **Time-Domain Gating** (bench echo filter). |
| **Matching, TDR & S21** | **L / Pi Matching Simulator** (`E12`/`E24` + finite `Q` losses) with **Wideband Optimizer**, **TDR / Distance-to-Fault** (windowed IFFT), **Port 2 (`S21`)** insertion loss & SAW filter test, **Co-Site LoRa ↔ LTE Desense** calculator, and **Link-Budget Range Estimator**. |
| **Built-In Bench Manuals** | **23 searchable `(?)` plain-English popups** (`F1` / `?`) with inline SVG diagrams and Good/Caution/Bad cheat sheets right next to every control. |
| **Optional DipStick Firmware** | Bundled [`firmware/saa2-dipstick-vnalab.bin`](firmware/saa2-dipstick-vnalab.bin) adds touch-locked remote status LCD & live screen capture on 3″ portrait SAA-2N DipStick units. |

---

## Quick Start

Download the latest **`vnalab-portable.zip`** from the **Releases** page (no install needed):

- **Windows 10/11 (x64):** Unzip and double-click **`start.cmd`**.
- **macOS 11+ (Apple Silicon & Intel):** Unzip and double-click **`start.command`** (right-click → *Open* once if Gatekeeper prompts).

Your browser opens automatically at `http://127.0.0.1:8735/`. Close the console window to stop the app.

```text
vnalab/
  vnalab.exe           Windows 10/11 (x64)
  vnalab-macos-arm64   macOS 11+ Apple Silicon
  vnalab-macos-x64     macOS 11+ Intel
  start.cmd            Windows launcher
  start.command        macOS launcher
  README.md
  CHANGELOG.md
  LICENSE
```

---

## Documentation & Firmware

- **[Complete Bench Manual (`docs/MANUAL.md`)](docs/MANUAL.md)** — plain-English step-by-step guides, port hookups, cheat sheets, and keyboard shortcuts.
- **[Custom DipStick Firmware Guide (`docs/FIRMWARE.md`)](docs/FIRMWARE.md)** — how to flash [`firmware/saa2-dipstick-vnalab.bin`](firmware/saa2-dipstick-vnalab.bin) with [`firmware/bootload_firmware.py`](firmware/bootload_firmware.py) plus the `0xE0..0xE9` USB remote protocol map.
- **[Changelog (`CHANGELOG.md`)](CHANGELOG.md)** — release notes for `v1.0.0`.

---

## Command Line & HTTP API

```bash
vnalab.exe [-port COM14] [-addr 127.0.0.1:8735] [-no-browser]
```

| Endpoint | Purpose |
|---|---|
| `GET /api/state` | Device info, calibration profile, presets, antenna modes, fingerprints |
| `POST /api/sweep` | Run a sweep (`startHz`, `stopHz`, `points`, `spacing`, `avg`, `target`) |
| `POST /api/live` | Toggle continuous Live sweeps |
| `GET /api/stream` | SSE real-time sweep chunk stream |
| `GET /api/lcd.png` | Capture live NanoVNA LCD framebuffer (`0xEE`) |
| `POST /api/remote-hint` | Push idle verdict/trim hints to custom DipStick remote LCD |
| `POST /api/cal/open\|short\|load\|apply\|verify\|thru\|port-ext\|port-ext-auto` | Full calibration & port extension suite |
| `GET/POST /api/fingerprints` · `POST /api/fingerprints/delete` | Manage saved antenna fingerprints |

---

## Building From Source

Requires **Go 1.22+** (Node.js optional for JS syntax/math checks):

```bash
go vet ./...
go test -v ./...
go build -o vnalab.exe .
```

On Windows, run **`.\build.ps1`** to cross-compile Windows + macOS (`arm64` / `amd64`) and package `dist\vnalab-portable.zip`.

---

## Hardware Compatibility & Quirks

- Auto-detects **NanoVNA V2 / S-A-A-2** over USB serial (`fw 1.1`, `1.2`, `1.3`) and remembers the last port in `last-port.txt`.
- **96-bit MCU silicon UID fingerprinting (`0xD0..0xDB`)** prevents applying the wrong calibration when you swap VNA units.
- **fw ≤ 1.1:** Automatically caps at `3 GHz`, runs a settling pass, and falls back to magnitude-only views if phase is noisy.
- **fw ≥ 1.2 (verified on `fw 1.3`):** Unlocks `4.4 GHz`, skips the settling pass (~2× faster), and enables coherent Smith Chart / `R+jX` / Matching Network simulation.
- Local calibration (`cal/`) and `last-port.txt` are intentionally gitignored so your hardware calibration stays private.

---

## Author & Credits

- **Author:** **Robie Elliz Tizon** — [RobieElliz (Robie Elliz Tizon)](https://github.com/RobieElliz)
- **Optional Remote LCD Firmware Base:** `AllanRichardson/NanoVNA-V2-DipStick` (`board_v2_2`, `240×320` portrait ILI9341)
- **License:** [MIT License](LICENSE) © 2026 Robie Elliz Tizon
