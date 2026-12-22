package main

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"go.bug.st/serial"
)

// portInfo describes a candidate serial port.
type portInfo struct {
	Name    string
	VID     string
	PID     string
	USB     bool
	Product string
}

// knowdVNAIDs are the USB IDs NanoVNA-class instruments present.
var knownVNAIDs = map[string]bool{
	"04B4:0008": true, // Cypress CDC - NanoVNA V2 / S-A-A-2
	"0483:5740": true, // STM32 VCP   - NanoVNA V2 newer firmware / H
	"1A86:7523": true, // CH340       - H / H4 clones
	"10C4:EA60": true, // CP210x      - F / clones
	"0403:6001": true, // FTDI
}

func vnaRank(p portInfo) int {
	id := strings.ToUpper(p.VID + ":" + p.PID)
	if knownVNAIDs[id] {
		return 0
	}
	if p.USB {
		return 1
	}
	return 3
}

// candidatePorts lists ports worth probing, best candidate first.
func candidatePorts() []portInfo {
	infos := detailedPorts()

	// Fallback / supplement: plain port list plus platform globs.
	have := map[string]bool{}
	for _, p := range infos {
		have[p.Name] = true
	}
	if list, err := serial.GetPortsList(); err == nil {
		for _, name := range list {
			if !have[name] {
				infos = append(infos, portInfo{Name: name})
				have[name] = true
			}
		}
	}
	for _, pat := range usbGlobs() {
		matches, _ := filepath.Glob(pat)
		for _, name := range matches {
			if !have[name] {
				infos = append(infos, portInfo{Name: name, USB: true})
				have[name] = true
			}
		}
	}

	seen := map[string]bool{}
	uniq := infos[:0]
	for _, p := range infos {
		name := strings.TrimPrefix(p.Name, `\\.\`)
		key := strings.ToLower(name)
		if name == "" || seen[key] {
			continue
		}
		seen[key] = true
		p.Name = name
		uniq = append(uniq, p)
	}

	sort.SliceStable(uniq, func(i, j int) bool {
		ri, rj := vnaRank(uniq[i]), vnaRank(uniq[j])
		if ri != rj {
			return ri < rj
		}
		return uniq[i].Name < uniq[j].Name
	})
	return uniq
}

// probe opens a port and asks the device to identify itself with the one-byte
// ping ("0x0d" -> "2"). It also pokes the device out of USB data mode first,
// because it stops answering commands while streaming to a host that went away.
func probe(name string) bool {
	mode := &serial.Mode{BaudRate: 115200, DataBits: 8, Parity: serial.NoParity,
		StopBits: serial.OneStopBit}
	p, err := serial.Open(name, mode)
	if err != nil {
		return false
	}
	defer p.Close()
	_ = p.SetDTR(true)
	time.Sleep(60 * time.Millisecond)
	_ = p.ResetInputBuffer()

	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			_, _ = p.Write([]byte{0x20, 0x26, 0x02})
			time.Sleep(90 * time.Millisecond)
			_ = p.ResetInputBuffer()
		}
		_, _ = p.Write([]byte{0x0d})
		time.Sleep(160 * time.Millisecond)
		_ = p.SetReadTimeout(220 * time.Millisecond)
		buf := make([]byte, 8)
		n, _ := p.Read(buf)
		for i := 0; i < n; i++ {
			if buf[i] == '2' {
				return true
			}
		}
	}
	return false
}

// autodetect finds the first port that answers the NanoVNA ping.
//
// A NanoVNA is always a USB device, so only ports that Windows/macOS/Linux
// report as USB (or that we have seen working before) are probed. Motherboard
// UARTs and Bluetooth SPP ports are skipped: opening a Bluetooth COM port can
// block for seconds and makes the scan feel hung.
func autodetect() (*Device, string, error) {
	infos := candidatePorts()
	last := loadLastPort()

	var usbPorts []portInfo
	for _, p := range infos {
		if p.USB || p.VID != "" || vnaRank(p) == 0 || (last != "" && p.Name == last) {
			usbPorts = append(usbPorts, p)
		}
	}
	// Put the remembered port first so reconnects are instant.
	if last != "" {
		for i, p := range usbPorts {
			if p.Name == last {
				usbPorts = append([]portInfo{usbPorts[i]}, append(usbPorts[:i], usbPorts[i+1:]...)...)
				break
			}
		}
	}

	tried, dev, name := scan(usbPorts, 1500*time.Millisecond)
	if dev != nil {
		return dev, name, nil
	}
	return nil, "", &detectError{tried: tried}
}

// scan probes the given ports, returning the first device that identifies.
func scan(ports []portInfo, budget time.Duration) ([]string, *Device, string) {
	var tried []string
	for _, p := range ports {
		tried = append(tried, p.Name)
		t0 := time.Now()
		ok := probeWithin(p.Name, budget)
		logf("probe %-14s usb=%-5v vidpid=%-9s %-6s %v", p.Name, p.USB,
			p.VID+":"+p.PID, time.Since(t0).Round(time.Millisecond), ok)
		if !ok {
			continue
		}
		if d, err := openDevice(p.Name); err == nil {
			saveLastPort(p.Name)
			return tried, d, p.Name
		} else {
			logf("open %s failed: %v", p.Name, err)
		}
	}
	return tried, nil, ""
}

// probeWithin abandons a probe that overruns its budget (a wedged USB-serial
// driver or a Bluetooth port can block in open() for seconds).
func probeWithin(name string, budget time.Duration) bool {
	ch := make(chan bool, 1)
	go func() { ch <- probe(name) }()
	select {
	case ok := <-ch:
		return ok
	case <-time.After(budget):
		return false
	}
}

type detectError struct{ tried []string }

func (e *detectError) Error() string {
	if len(e.tried) == 0 {
		return "no USB serial ports found — is the VNA plugged in?"
	}
	return "no NanoVNA answered on " + strings.Join(e.tried, ", ")
}

func lastPortFile() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	return filepath.Join(filepath.Dir(exe), "last-port.txt")
}

func loadLastPort() string {
	b, err := os.ReadFile(lastPortFile())
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func saveLastPort(p string) {
	_ = os.WriteFile(lastPortFile(), []byte(p+"\n"), 0644)
}
