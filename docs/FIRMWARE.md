# Optional Custom DipStick Remote LCD Firmware

Author: **[RobieElliz (Robie Elliz Tizon)](https://github.com/RobieElliz)**

VNA Lab works out-of-the-box with **stock NanoVNA V2 / S-A-A-2 firmware** (`v1.1`, `v1.2`, `v1.3`).

If your unit is an **SAA-2N / 3-inch portrait (240×320 ILI9341) DipStick** device, this repo includes an **optional** prebuilt firmware with **VNA Lab Remote LCD & Touch-Lock mode**:

- `firmware/saa2-dipstick-vnalab.bin` (`176,256 bytes`, `vector_table` at `0x08004000`, `fw 1.3`, based on `AllanRichardson/NanoVNA-V2-DipStick`)
- `firmware/bootload_firmware.py` (Windows-friendly flasher using `510`-byte chunks to avoid CDC stalls)

> **Warning:** Only flash `saa2-dipstick-vnalab.bin` onto a compatible **NanoVNA V2_2 / SAA-2N 240×320 ILI9341 DipStick** board. Flashing the wrong board variant can leave the display blank (recoverable via bootloader mode).

---

## What the Custom Firmware Adds
1. **Touch Lock + Live Remote Status LCD:** Displays `VNA LAB · LOCKED`, active mode, best dip frequency/S11, Master Cal status, and sweep progress right on the handheld screen.
2. **Hold JOG 2 s to Unlock:** Pressing and holding the jog lever for 2 seconds exits remote mode and restores standalone DipStick UI immediately.
3. **Preserves Standalone Calibration:** Your onboard DipStick calibration slots remain untouched.
4. **Live LCD Capture (`0xEE`):** Works seamlessly with VNA Lab's **LCD** button.
5. **Warm Bootloader Trigger (`0xEF = 0x5E`):** Allows entering firmware update mode over USB without opening the case.

---

## How to Flash (Windows / macOS / Linux)

1. **Enter Bootloader Mode** on the NanoVNA:
   - On the touchscreen: **`CONFIG → BOOTLOAD`** (screen turns white / black bootloader mode).
2. **Install `pyserial`** (if not already installed):
   ```bash
   pip install pyserial
   ```
3. **Flash the binary** (replace `COM14` with your VNA's port, e.g. `/dev/ttyACM0` or `/dev/cu.usbmodem*`):
   ```bash
   python firmware/bootload_firmware.py -s COM14 -f firmware/saa2-dipstick-vnalab.bin
   ```
4. Wait until flashing reaches 100%, then power-cycle the NanoVNA if it doesn't reboot automatically.
5. Open **VNA Lab v1.0.0** — the topbar pill will automatically show **`COM14 · fw 1.3 · Remote`**.

---

## Remote Extension Register Map (`0xE0 – 0xE9`)

| Register | Dir | Purpose |
|---|---|---|
| `0xE8` | R | Signature byte `'V'` (`0x56`) |
| `0xE9` | R | Extension protocol version (`1` or `2`) |
| `0xE0` | W | Remote mode / touch lock (`0x00` = unlock, `0x01` = lock & draw) |
| `0xE1` | W | Sweep progress (`0..100`, `255` = idle) |
| `0xE2` | W | Mode ID (`1` Antenna Test, `2` Batch QC, `3` TDR, `4` S21, `5` Full Scan, `6` Tune, `7..11` Cal) |
| `0xE3..0xE4` | W | Best resonance frequency (`uint16 LE`, tenths of MHz) |
| `0xE5..0xE6` | W | Best return loss (`uint16 LE`, tenths of dB, `0xFFFF` = none) |
| `0xE7` | W | Status byte (`bits 0..1` calState; v2 adds `bits 2..3` verdict, `bits 4..5` trimHint) |
| `0xEE` | W/R | Capture live RGB565 LCD framebuffer |
| `0xEF` | W | Write `0x5E` to jump to warm bootloader |

> **Developer note:** Never send `0xE0..0xE7` status writes mid-segment inside a USB FIFO sweep stream; update only before sweep start, after sweep finish, or when idle (`POST /api/remote-hint`).
