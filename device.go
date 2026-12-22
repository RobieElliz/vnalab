package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"sort"
	"sync"
	"time"

	"go.bug.st/serial"
)

// NanoVNA V2 / S-A-A-2 binary register protocol.
// Tested against board rev 2 with both firmware v1.1 (legacy 0x13 FIFO opcode,
// 3 GHz cap, settling pass needed, noisy S11 phase) and firmware v1.3 (0x18 FIFO
// opcode, 4.4 GHz capable, coherent S11 phase, no settling pass needed).

const (
	sampleScale = 1073741824.0 // samples are int32 fixed point, 2^30 == 1.0
	recordSize  = 32
	maxPerSweep = 200 // device TX ring is small (~260); 200 is the safe budget
)

// Point is one measured frequency.
type Point struct {
	Freq float64 `json:"f"`
	S11R float64 `json:"s11r"`
	S11I float64 `json:"s11i"`
	S21R float64 `json:"s21r"`
	S21I float64 `json:"s21i"`
}

// DeviceInfo is what the instrument reports about itself.
type DeviceInfo struct {
	Port      string  `json:"port"`
	BoardRev  int     `json:"boardRev"`
	FWVersion string  `json:"fwVersion"`
	FWMajor   int     `json:"fwMajor"`
	FWMinor   int     `json:"fwMinor"`
	Protocol  int     `json:"protocol"`
	Variant   int     `json:"variant"`
	MaxHz     float64 `json:"maxHz"`
	ChipUID   string  `json:"chipUID,omitempty"`
	RemoteUI  bool    `json:"remoteUI,omitempty"`
	Avg       int     `json:"avg,omitempty"`
	FP        string  `json:"fp"`
}

// SweepZone is one contiguous linear sub-band for multi-zone Master Calibration.
type SweepZone struct {
	StartHz float64
	StopHz  float64
	Points  int
}

// SweepResult is one complete (possibly segmented) sweep.
type SweepResult struct {
	Points    []Point `json:"points"`
	StartHz   float64 `json:"startHz"`
	StopHz    float64 `json:"stopHz"`
	Spacing   string  `json:"spacing"`
	Segments  int     `json:"segments"`
	ElapsedMs int64   `json:"elapsedMs"`
	Cal       bool    `json:"cal"`
	ThruCal   bool    `json:"thruCal,omitempty"`
}

// Device owns the serial connection.
type Device struct {
	mu        sync.Mutex
	port      serial.Port
	info      DeviceInfo
	startHz   float64
	stepHz    float64
	regPoints int

	// stimulus the registers currently hold, and which configuration has had its
	// settling pass discarded since the registers were last written
	cfgKey     string
	settledFor string
	avg        int
}

// SweepProgress reports live partial sweep data while USB segments stream in.
type SweepProgress struct {
	Segment   int     `json:"segment"`
	Segments  int     `json:"segments"`
	Done      int     `json:"done"`
	Total     int     `json:"total"`
	CurrentHz float64 `json:"currentHz"`
	StartHz   float64 `json:"startHz"`
	StopHz    float64 `json:"stopHz"`
	Spacing   string  `json:"spacing"`
	ElapsedMs int64   `json:"elapsedMs"`
	Points    []Point `json:"points"`
}

var errCancelled = errors.New("sweep cancelled")

// ---------- transport ----------

func openDevice(name string) (*Device, error) {
	mode := &serial.Mode{BaudRate: 115200, DataBits: 8, Parity: serial.NoParity,
		StopBits: serial.OneStopBit}
	p, err := serial.Open(name, mode)
	if err != nil {
		return nil, err
	}
	_ = p.SetDTR(true)
	time.Sleep(120 * time.Millisecond)
	_ = p.ResetInputBuffer()

	d := &Device{port: p, info: DeviceInfo{Port: name, FWVersion: "?", MaxHz: 3e9}}
	if err := d.sync(); err != nil {
		_ = p.Close()
		return nil, err
	}
	d.readInfo()
	return d, nil
}

// sync pokes the device out of USB data mode (it wedges if a host stops
// reading in the middle of a stream) and waits for the one-byte ping reply.
func (d *Device) sync() error {
	for i := 0; i < 12; i++ {
		_, _ = d.port.Write([]byte{0x20, 0x26, 0x02})
		time.Sleep(120 * time.Millisecond)
		_ = d.port.ResetInputBuffer()
		_, _ = d.port.Write([]byte{0x0d})
		time.Sleep(180 * time.Millisecond)
		b, err := d.readN(1, 400*time.Millisecond)
		if err == nil && len(b) == 1 && b[0] == '2' {
			_ = d.port.ResetInputBuffer()
			return nil
		}
	}
	return errNoResponse
}

func (d *Device) Close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.port == nil {
		return
	}
	_, _ = d.port.Write([]byte{0x20, 0x26, 0x02})
	time.Sleep(50 * time.Millisecond)
	_ = d.port.Close()
	d.port = nil
}

func (d *Device) readN(n int, timeout time.Duration) ([]byte, error) {
	buf := make([]byte, 0, n)
	tmp := make([]byte, 512)
	deadline := time.Now().Add(timeout)
	for len(buf) < n {
		left := time.Until(deadline)
		if left <= 0 {
			break
		}
		_ = d.port.SetReadTimeout(left)
		m, err := d.port.Read(tmp)
		if err != nil {
			return buf, err
		}
		if m > 0 {
			buf = append(buf, tmp[:m]...)
		}
	}
	return buf, nil
}

func (d *Device) writeReg(addr byte, data []byte) error {
	op := map[int]byte{1: 0x20, 2: 0x21, 4: 0x22, 8: 0x23}[len(data)]
	frame := make([]byte, 0, len(data)+2)
	frame = append(frame, op, addr)
	frame = append(frame, data...)
	_, err := d.port.Write(frame)
	time.Sleep(3 * time.Millisecond)
	return err
}

func (d *Device) readReg(addr byte, n int) ([]byte, error) {
	op := map[int]byte{1: 0x10, 2: 0x11, 4: 0x12, 8: 0x13}[n]
	_, err := d.port.Write([]byte{op, addr})
	if err != nil {
		return nil, err
	}
	return d.readN(n, 600*time.Millisecond)
}

func (d *Device) needsSettle() bool {
	// Firmware <= 1.1 reads several dB low on the very first pass after writing
	// stimulus registers. Verified absent on fw 1.3 (pass 1 vs pass 2 within ±0.2 dB).
	return d.info.FWMajor < 1 || (d.info.FWMajor == 1 && d.info.FWMinor < 2)
}

func (d *Device) readInfo() {
	r, err := d.readReg(0xF0, 4)
	if err != nil || len(r) < 4 {
		return
	}
	d.info.Variant = int(r[0])
	d.info.Protocol = int(r[1])
	d.info.BoardRev = int(r[2])
	major := int(r[3])
	d.info.FWMajor = major
	d.info.FWVersion = fmt.Sprintf("%d.?", major)
	d.info.MaxHz = 3e9
	// newer firmware answers the 8-byte read at 0xF0 and reports the minor version
	if b, err := d.readReg(0xF0, 8); err == nil && len(b) == 8 {
		minor := int(b[4])
		d.info.FWMinor = minor
		d.info.FWVersion = fmt.Sprintf("%d.%d", b[3], b[4])
		if major > 1 || (major == 1 && minor >= 2) {
			d.info.MaxHz = 4.4e9
		}
	}
	// Read 96-bit MCU silicon UID (registers 0xD0..0xDB, works on NanoVNA V2 / S-A-A-2)
	var uidWords [3]uint32
	uidOK := true
	for i, reg := range []byte{0xD0, 0xD4, 0xD8} {
		u, uerr := d.readReg(reg, 4)
		if uerr != nil || len(u) < 4 {
			uidOK = false
			break
		}
		uidWords[i] = uint32(u[0]) | uint32(u[1])<<8 | uint32(u[2])<<16 | uint32(u[3])<<24
	}
	if uidOK && (uidWords[0]|uidWords[1]|uidWords[2]) != 0 {
		d.info.ChipUID = fmt.Sprintf("%08x-%08x-%08x", uidWords[0], uidWords[1], uidWords[2])
		d.info.FP = fmt.Sprintf("v%d-rev%d-uid-%s", d.info.Variant, d.info.BoardRev, d.info.ChipUID)
	} else {
		d.info.FP = fmt.Sprintf("v%d-rev%d-fw%s-%s", d.info.Variant, d.info.BoardRev, d.info.FWVersion, d.info.Port)
	}

	// Read current hardware averaging (0x40) and VNA Lab Remote Extension signature (0xE8='V', 0xE9>=1)
	if a, err := d.readReg(0x40, 1); err == nil && len(a) == 1 && a[0] >= 1 {
		d.avg = int(a[0])
		d.info.Avg = d.avg
	} else {
		d.avg = 1
		d.info.Avg = 1
	}
	if sig, err := d.readReg(0xE8, 2); err == nil && len(sig) == 2 && sig[0] == 'V' && sig[1] >= 1 {
		d.info.RemoteUI = true
	}
}

// SetAveraging configures hardware sample averaging (reg 0x40, 1..8) without entering USB data mode.
func (d *Device) SetAveraging(avg int) error {
	if avg < 1 {
		avg = 1
	}
	if avg > 8 {
		avg = 8
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.port == nil {
		return errors.New("device closed")
	}
	if d.avg == avg {
		return nil
	}
	if err := d.writeReg(0x40, []byte{byte(avg)}); err != nil {
		return err
	}
	d.avg = avg
	d.info.Avg = avg
	return nil
}

// SetRemoteStatus updates the VNA Lab live status view on the NanoVNA LCD when custom firmware (0xE8='V') is present.
// statusByte (0xE7) packs: bits 0..1 calState (0 uncal, 1 master cal active, 2 mismatch),
// bits 2..3 verdict (0 none, 1 PASS, 2 WARN, 3 FAIL), bits 4..5 trimHint (0 none, 1 SHORTEN, 2 EXTEND, 3 ON_TARGET).
func (d *Device) SetRemoteStatus(active bool, modeID byte, bestHz float64, bestS11Db float64, pct int, statusByte byte) {
	if !d.info.RemoteUI {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.port == nil {
		return
	}
	if !active {
		_ = d.writeReg(0xE0, []byte{0x00})
		return
	}
	_ = d.writeReg(0xE0, []byte{0x01})
	if pct < 0 {
		pct = 0
	}
	if pct > 100 && pct != 255 {
		pct = 100
	}
	freqTenths := uint16(0)
	if bestHz > 0 {
		v := bestHz / 1e5
		if v > 65535 {
			v = 65535
		}
		freqTenths = uint16(v + 0.5)
	}
	s11Tenths := uint16(0xFFFF)
	if bestS11Db <= 0 && bestS11Db > -100 {
		s11Tenths = uint16(-bestS11Db*10 + 0.5)
	}
	_ = d.writeReg(0xE1, []byte{byte(pct)})
	_ = d.writeReg(0xE2, []byte{modeID})
	_ = d.writeReg(0xE3, le16(freqTenths))
	_ = d.writeReg(0xE5, le16(s11Tenths))
	_ = d.writeReg(0xE7, []byte{statusByte})
}

// CaptureLCD grabs the active NanoVNA LCD framebuffer via register 0xEE and encodes it as PNG.
func (d *Device) CaptureLCD() ([]byte, int, int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.port == nil {
		return nil, 0, 0, errors.New("not connected")
	}
	_ = d.port.ResetInputBuffer()
	if _, err := d.port.Write([]byte{0x20, 0xEE, 0x01}); err != nil {
		return nil, 0, 0, err
	}
	hdr, err := d.readN(5, 2*time.Second)
	if err != nil || len(hdr) < 5 {
		return nil, 0, 0, errors.New("screen capture unsupported or timed out")
	}
	w := int(binary.LittleEndian.Uint16(hdr[0:2]))
	h := int(binary.LittleEndian.Uint16(hdr[2:4]))
	pixFmt := hdr[4]
	if w <= 0 || w > 640 || h <= 0 || h > 480 || pixFmt != 16 {
		return nil, 0, 0, fmt.Errorf("unexpected LCD metadata (%dx%d fmt=%d)", w, h, pixFmt)
	}
	raw, err := d.readN(w*h*2, 5*time.Second)
	if err != nil {
		return nil, 0, 0, err
	}
	if len(raw) < w*h*2 {
		return nil, 0, 0, fmt.Errorf("short LCD frame (%d/%d bytes)", len(raw), w*h*2)
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			off := (y*w + x) * 2
			// ILI9341 framebuffer words in NanoVNA V2 are byte-swapped RGB565 on the wire.
			rgb565 := uint16(raw[off])<<8 | uint16(raw[off+1])
			r := uint8(((rgb565 >> 11) & 0x1F) * 255 / 31)
			g := uint8(((rgb565 >> 5) & 0x3F) * 255 / 63)
			b := uint8((rgb565 & 0x1F) * 255 / 31)
			img.SetNRGBA(x, y, color.NRGBA{R: r, G: g, B: b, A: 255})
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, 0, 0, err
	}
	return out.Bytes(), w, h, nil
}

// MasterCalZones returns a curated multi-zone sweep covering 0.5 MHz..maxHz
// with anchor points around hardware band switches (140 MHz, 2.5 GHz) and
// narrowband-grade point density in every IoT band (433, LTE, LoRa, GNSS, 2.4G).
func MasterCalZones(maxHz float64) []SweepZone {
	zones := []SweepZone{
		{StartHz: 0.5e6, StopHz: 138e6, Points: 32},
		{StartHz: 142e6, StopHz: 405e6, Points: 24},
		{StartHz: 410e6, StopHz: 460e6, Points: 51}, // 433 MHz LoRa (1 MHz step)
		{StartHz: 465e6, StopHz: 685e6, Points: 20},
		{StartHz: 690e6, StopHz: 965e6, Points: 111}, // PH LTE Low + EU868 + AS923 + US915 (2.5 MHz)
		{StartHz: 975e6, StopHz: 1540e6, Points: 32},
		{StartHz: 1550e6, StopHz: 1605e6, Points: 23}, // GNSS L1 (2.5 MHz)
		{StartHz: 1615e6, StopHz: 1695e6, Points: 12},
		{StartHz: 1700e6, StopHz: 2495e6, Points: 160}, // LTE B3/B1/B40 + 2.4 GHz (5 MHz, below 2.5G switch)
		{StartHz: 2505e6, StopHz: 2720e6, Points: 44},  // LTE B7/B41 (5 MHz, above 2.5G switch)
	}
	if maxHz >= 3.2e9 {
		zones = append(zones, SweepZone{StartHz: 2750e6, StopHz: maxHz, Points: 55})
	} else {
		zones = append(zones, SweepZone{StartHz: 2750e6, StopHz: 3000e6, Points: 15})
	}
	return zones
}

// ---------- sweep ----------

func (d *Device) setSweep(startHz, stopHz float64, points int) error {
	if points < 3 {
		points = 3
	}
	key := fmt.Sprintf("%.0f|%.0f|%d", startHz, stopHz, points)
	// Only touch the device when the stimulus actually changes: rewriting the
	// registers restarts its internal calibration, and the first pass after
	// that reads several dB low until the calibration settles.
	if d.cfgKey == key {
		return nil
	}
	step := int64(0)
	if points > 1 {
		step = int64((stopHz - startHz) / float64(points-1))
	}
	start := int64(startHz)
	if err := d.writeReg(0x00, le32(uint32(start))); err != nil {
		return err
	}
	if err := d.writeReg(0x10, le32(uint32(step))); err != nil {
		return err
	}
	if err := d.writeReg(0x20, le16(uint16(points))); err != nil {
		return err
	}
	if err := d.writeReg(0x22, le16(1)); err != nil { // one value per frequency
		return err
	}
	if err := d.writeReg(0x26, []byte{0x00}); err != nil { // 0 = VNA data
		return err
	}
	if err := d.writeReg(0x30, []byte{0x00}); err != nil { // clear FIFO
		return err
	}
	d.startHz, d.stepHz, d.regPoints = float64(start), float64(step), points
	d.cfgKey = key
	if !d.needsSettle() {
		d.settledFor = key
	} else {
		d.settledFor = ""
	}
	return nil
}

func (d *Device) fifoChunk(opcode, n byte, timeout time.Duration) ([]byte, error) {
	if _, err := d.port.Write([]byte{opcode, 0x30, n}); err != nil {
		return nil, err
	}
	return d.readN(int(n)*recordSize, timeout)
}

var errNoResponse = errors.New("device did not answer")

// readRawChunked pulls one sweep worth of 32-byte records in small chunks,
// emitting parsed partial points as they arrive and respecting ctx cancellation.
func (d *Device) readRawChunked(ctx context.Context, points int, timeout time.Duration, onRaw func(chunkPts []Point)) ([]byte, error) {
	raw := make([]byte, 0, points*recordSize)
	remaining := points
	const chunkCap = 36
	for remaining > 0 {
		if ctx != nil && ctx.Err() != nil {
			return raw, errCancelled
		}
		n := remaining
		if n > chunkCap {
			n = chunkCap
		}
		chunk, err := d.fifoChunk(0x18, byte(n), timeout)
		if err != nil || len(chunk) == 0 {
			chunk, _ = d.fifoChunk(0x13, byte(n), timeout)
		}
		raw = append(raw, chunk...)
		if onRaw != nil && len(chunk) >= recordSize {
			if pts := d.parseRecords(raw); len(pts) > 0 {
				onRaw(pts)
			}
		}
		if len(chunk) < n*recordSize {
			break
		}
		remaining -= n
	}
	return raw, nil
}
func (d *Device) readRaw(points int, timeout time.Duration) []byte {
	raw, _ := d.readRawChunked(context.Background(), points, timeout, nil)
	return raw
}

func (d *Device) stopStreaming() {
	_, _ = d.port.Write([]byte{0x20, 0x26, 0x02})
}

func checksumOK(b []byte) bool {
	ck := byte(0x46)
	for i := 0; i < 31; i++ {
		ck = (ck ^ ((ck << 1) | 1)) ^ b[i]
	}
	return ck == b[31]
}

// parseRecords turns raw bytes into points, keeping the first sample per index.
func (d *Device) parseRecords(raw []byte) []Point {
	seen := map[uint16]bool{}
	out := make([]Point, 0, len(raw)/recordSize)
	for off := 0; off+recordSize <= len(raw); off += recordSize {
		b := raw[off : off+recordSize]
		if !checksumOK(b) {
			continue
		}
		idx := uint16(b[24]) | uint16(b[25])<<8
		if seen[idx] {
			continue
		}
		seen[idx] = true
		out = append(out, Point{
			Freq: d.startHz + float64(idx)*d.stepHz,
			S11R: float64(int32le(b[8:])) / sampleScale,
			S11I: float64(int32le(b[12:])) / sampleScale,
			S21R: float64(int32le(b[16:])) / sampleScale,
			S21I: float64(int32le(b[20:])) / sampleScale,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Freq < out[j].Freq })
	return out
}

func (d *Device) sweepSegmentCtx(ctx context.Context, startHz, stopHz float64, points int, onPartial func([]Point)) ([]Point, error) {
	if err := d.setSweep(startHz, stopHz, points); err != nil {
		return nil, err
	}
	key := d.cfgKey
	// The first pass after the registers are written reads several dB low while
	// the device's internal calibration settles (fw <= 1.1); throw it away once per write.
	if d.settledFor != key {
		if _, err := d.readRawChunked(ctx, points, 25*time.Second, nil); err != nil {
			return nil, err
		}
		d.settledFor = key
		_ = d.writeReg(0x30, []byte{0x00})
	}
	var best []Point
	for attempt := 0; attempt < 3; attempt++ {
		if ctx != nil && ctx.Err() != nil {
			return nil, errCancelled
		}
		raw, err := d.readRawChunked(ctx, points, 25*time.Second, func(partial []Point) {
			if onPartial != nil && attempt == 0 {
				onPartial(partial)
			}
		})
		if err != nil {
			return nil, err
		}
		pts := d.parseRecords(raw)
		if len(pts) > len(best) {
			best = pts
		}
		if len(best) >= points*95/100 {
			break
		}
	}
	if len(best) < 2 {
		return nil, errors.New("sweep returned no usable points")
	}
	return best, nil
}

// Sweep measures start..stop synchronously.
func (d *Device) Sweep(startHz, stopHz float64, points int, spacing string) (*SweepResult, error) {
	return d.SweepStream(context.Background(), startHz, stopHz, points, spacing, nil)
}

// SweepStream measures start..stop, splitting into segments small enough for the
// device's USB queue, streaming partial progress callbacks, and honoring ctx cancellation.
func (d *Device) SweepStream(ctx context.Context, startHz, stopHz float64, points int, spacing string, onChunk func(SweepProgress)) (*SweepResult, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.port == nil {
		return nil, errors.New("not connected")
	}
	if startHz < 50000 {
		startHz = 50000
	}
	maxHz := d.info.MaxHz
	if maxHz < 3e9 {
		maxHz = 3e9
	}
	if stopHz > maxHz {
		stopHz = maxHz
	}
	if stopHz <= startHz {
		stopHz = startHz + 1000
	}
	begin := time.Now()
	if points < 3 {
		points = 3
	}
	if points > 2000 {
		points = 2000
	}

	useLog := spacing == "log" && stopHz/startHz > 4
	actualSpacing := "lin"
	if useLog {
		actualSpacing = "log"
	}

	type segSpec struct {
		f0, f1 float64
		n      int
	}
	var segs []segSpec
	if useLog {
		anchors := []float64{50e3, 30e6, 140e6, 500e6, 1000e6, 2500e6, 4400e6}
		edges := []float64{startHz}
		for _, a := range anchors {
			if a > startHz*1.15 && a < stopHz*0.92 {
				edges = append(edges, a)
			}
		}
		edges = append(edges, stopHz)
		rawSegs := make([]segSpec, 0, len(edges)-1)
		base := points / (len(edges) - 1)
		rem := points % (len(edges) - 1)
		for k := 0; k < len(edges)-1; k++ {
			n := base
			if k < rem {
				n++
			}
			if n < 3 {
				n = 3
			}
			rawSegs = append(rawSegs, segSpec{f0: edges[k], f1: edges[k+1], n: n})
		}
		for _, s := range rawSegs {
			sub := (s.n + maxPerSweep - 1) / maxPerSweep
			for j := 0; j < sub; j++ {
				f0 := s.f0 + (s.f1-s.f0)*float64(j)/float64(sub)
				f1 := s.f0 + (s.f1-s.f0)*float64(j+1)/float64(sub)
				n := s.n / sub
				if n < 3 {
					n = 3
				}
				segs = append(segs, segSpec{f0: f0, f1: f1, n: n})
			}
		}
	} else {
		nseg := (points + maxPerSweep - 1) / maxPerSweep
		ptsPer := points / nseg
		rem := points % nseg
		for k := 0; k < nseg; k++ {
			n := ptsPer
			if k < rem {
				n++
			}
			if n < 3 {
				n = 3
			}
			f0 := startHz + (stopHz-startHz)*float64(k)/float64(nseg)
			f1 := startHz + (stopHz-startHz)*float64(k+1)/float64(nseg)
			segs = append(segs, segSpec{f0: f0, f1: f1, n: n})
		}
	}

	zones := make([]SweepZone, 0, len(segs))
	for _, s := range segs {
		zones = append(zones, SweepZone{StartHz: s.f0, StopHz: s.f1, Points: s.n})
	}
	return d.sweepZonesLocked(ctx, zones, startHz, stopHz, actualSpacing, begin, onChunk)
}

// SweepZones measures an explicit list of sub-bands (used by Master Calibration).
func (d *Device) SweepZones(ctx context.Context, zones []SweepZone, spacing string, onChunk func(SweepProgress)) (*SweepResult, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.port == nil {
		return nil, errors.New("not connected")
	}
	if len(zones) == 0 {
		return nil, errors.New("no sweep zones specified")
	}
	split := make([]SweepZone, 0, len(zones))
	minF, maxF := zones[0].StartHz, zones[len(zones)-1].StopHz
	for _, z := range zones {
		if z.StartHz < minF {
			minF = z.StartHz
		}
		if z.StopHz > maxF {
			maxF = z.StopHz
		}
		sub := (z.Points + maxPerSweep - 1) / maxPerSweep
		if sub < 1 {
			sub = 1
		}
		for j := 0; j < sub; j++ {
			f0 := z.StartHz + (z.StopHz-z.StartHz)*float64(j)/float64(sub)
			f1 := z.StartHz + (z.StopHz-z.StartHz)*float64(j+1)/float64(sub)
			n := z.Points / sub
			if n < 3 {
				n = 3
			}
			split = append(split, SweepZone{StartHz: f0, StopHz: f1, Points: n})
		}
	}
	return d.sweepZonesLocked(ctx, split, minF, maxF, spacing, time.Now(), onChunk)
}

func (d *Device) sweepZonesLocked(ctx context.Context, segs []SweepZone, startHz, stopHz float64, actualSpacing string, begin time.Time, onChunk func(SweepProgress)) (*SweepResult, error) {
	totalExpected := 0
	for _, s := range segs {
		totalExpected += s.Points
	}

	all := make([]Point, 0, totalExpected)
	for k, s := range segs {
		if ctx != nil && ctx.Err() != nil {
			d.stopStreaming()
			return nil, errCancelled
		}
		seg, err := d.sweepSegmentCtx(ctx, s.StartHz, s.StopHz, s.Points, func(partial []Point) {
			if onChunk == nil {
				return
			}
			combined := make([]Point, 0, len(all)+len(partial))
			combined = append(combined, all...)
			combined = append(combined, partial...)
			curHz := s.StartHz
			if len(partial) > 0 {
				curHz = partial[len(partial)-1].Freq
			}
			onChunk(SweepProgress{
				Segment:   k + 1,
				Segments:  len(segs),
				Done:      len(all) + len(partial),
				Total:     totalExpected,
				CurrentHz: curHz,
				StartHz:   startHz,
				StopHz:    stopHz,
				Spacing:   actualSpacing,
				ElapsedMs: time.Since(begin).Milliseconds(),
				Points:    mergePoints(combined),
			})
		})
		if err != nil {
			d.stopStreaming()
			return nil, err
		}
		all = append(all, seg...)
		if onChunk != nil {
			curHz := s.StopHz
			if len(seg) > 0 {
				curHz = seg[len(seg)-1].Freq
			}
			onChunk(SweepProgress{
				Segment:   k + 1,
				Segments:  len(segs),
				Done:      len(all),
				Total:     totalExpected,
				CurrentHz: curHz,
				StartHz:   startHz,
				StopHz:    stopHz,
				Spacing:   actualSpacing,
				ElapsedMs: time.Since(begin).Milliseconds(),
				Points:    mergePoints(all),
			})
		}
	}
	d.stopStreaming()
	merged := mergePoints(all)
	return &SweepResult{
		Points:    merged,
		StartHz:   startHz,
		StopHz:    stopHz,
		Spacing:   actualSpacing,
		Segments:  len(segs),
		ElapsedMs: time.Since(begin).Milliseconds(),
	}, nil
}

func mergePoints(in []Point) []Point {
	cp := make([]Point, len(in))
	copy(cp, in)
	sort.Slice(cp, func(i, j int) bool { return cp[i].Freq < cp[j].Freq })
	out := cp[:0]
	var last float64 = -1
	for _, p := range cp {
		if p.Freq != last {
			out = append(out, p)
			last = p.Freq
		}
	}
	return out
}

// ---------- little-endian helpers ----------

func le32(v uint32) []byte {
	return []byte{byte(v), byte(v >> 8), byte(v >> 16), byte(v >> 24)}
}

func le16(v uint16) []byte {
	return []byte{byte(v), byte(v >> 8)}
}

func int32le(b []byte) int32 {
	return int32(uint32(b[0]) | uint32(b[1])<<8 | uint32(b[2])<<16 | uint32(b[3])<<24)
}
