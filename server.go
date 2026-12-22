package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

//go:embed web
var webFS embed.FS

// Params is the sweep stimulus.
type Params struct {
	StartHz float64 `json:"startHz"`
	StopHz  float64 `json:"stopHz"`
	Points  int     `json:"points"`
	Spacing string  `json:"spacing"` // "lin" or "log"
	Avg     int     `json:"avg,omitempty"`
}

// App holds the device, the UI state and the SSE subscribers.
type App struct {
	mu         sync.Mutex
	dev        *Device
	devErr     string
	scanning   bool
	params     Params
	live       bool
	cal        *Calibration
	calSlug    string
	calTrustFP string
	std        map[string][]Point // measured calibration standards
	stdScope   string

	measMu   sync.Mutex
	cancelFn context.CancelFunc

	subMu sync.Mutex
	subs  map[chan []byte]struct{}
}

func NewApp() *App {
	app := &App{
		params: Params{StartHz: 0.5e6, StopHz: 4.4e9, Points: 480, Spacing: "log"},
		std:    map[string][]Point{},
		subs:   map[chan []byte]struct{}{},
	}
	// Load most recent saved calibration profile on startup.
	if cal, err := loadCal(defaultCalPath()); err == nil {
		app.cal = cal
		app.calSlug = "default"
	} else {
		profs := listCalProfiles()
		if len(profs) > 0 {
			if cal, err := loadCal(calProfilePath(profs[0].Slug)); err == nil {
				app.cal = cal
				app.calSlug = profs[0].Slug
			}
		}
	}
	return app
}

// ---------- device management ----------

func (a *App) connect(port string) error {
	a.mu.Lock()
	if a.scanning {
		a.mu.Unlock()
		return errors.New("a port scan is already running")
	}
	a.scanning = true
	old := a.dev
	a.dev = nil
	a.devErr = "scanning USB ports…"
	a.mu.Unlock()

	a.cancelActive()
	if old != nil {
		old.Close()
	}

	var dev *Device
	var err error
	if port != "" {
		dev, err = openDevice(port)
	} else {
		dev, _, err = autodetect()
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	a.scanning = false
	if err != nil {
		a.devErr = err.Error()
		return err
	}
	a.dev = dev
	a.devErr = ""
	a.calTrustFP = ""
	// Seamless migration: if the active profile was tagged with a legacy port/fw FP
	// from the same hardware variant/rev (no -uid- yet) and we now know ChipUID, bind it cleanly.
	legacyPrefix := fmt.Sprintf("v%d-rev%d-fw", dev.info.Variant, dev.info.BoardRev)
	if dev.info.ChipUID != "" && a.cal != nil && strings.HasPrefix(a.cal.DeviceFP, legacyPrefix) && !strings.Contains(a.cal.DeviceFP, "-uid-") {
		a.cal.DeviceFP = dev.info.FP
		if a.calSlug != "" {
			_ = a.cal.Save(calProfilePath(a.calSlug))
		}
	}
	// Auto-select a calibration profile matching this VNA's fingerprint if available.
	if a.cal == nil || (a.cal.DeviceFP != "" && a.cal.DeviceFP != dev.info.FP) {
		for _, prof := range listCalProfiles() {
			if prof.DeviceFP == dev.info.FP {
				if c, err := loadCal(calProfilePath(prof.Slug)); err == nil {
					a.cal = c
					a.calSlug = prof.Slug
					break
				}
			}
		}
	}
	return nil
}

// warmUp throws away the first sweep after power-up on older firmware (<= 1.1).
func (a *App) warmUp() {
	dev := a.currentDevice()
	if dev == nil || !dev.needsSettle() {
		return
	}
	a.measMu.Lock()
	_, _ = dev.Sweep(1e6, 2e6, 11, "lin")
	a.measMu.Unlock()
}

func (a *App) currentDevice() *Device {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.dev
}

func (a *App) cancelActive() {
	a.mu.Lock()
	fn := a.cancelFn
	a.cancelFn = nil
	a.mu.Unlock()
	if fn != nil {
		fn()
	}
}

func (a *App) activeCalForDev(dev *Device, cal *Calibration) bool {
	if cal == nil {
		return false
	}
	if dev == nil || cal.DeviceFP == "" || cal.DeviceFP == dev.info.FP {
		return true
	}
	return a.calTrustFP == dev.info.FP
}

func (a *App) measureStream(p Params, target string, applyCal bool, isLive bool) (*SweepResult, error) {
	a.measMu.Lock()
	defer a.measMu.Unlock()

	a.mu.Lock()
	dev := a.dev
	cal := a.cal
	calUsable := a.activeCalForDev(dev, cal)
	calKnown := cal != nil
	a.mu.Unlock()

	if !calUsable {
		cal = nil
	}

	if dev == nil {
		return nil, errors.New("not connected")
	}
	if p.Points < 3 {
		p.Points = 3
	}
	avg := p.Avg
	if avg < 1 {
		avg = 1
	}
	_ = dev.SetAveraging(avg)
	calState := byte(0)
	if calUsable && cal != nil {
		calState = 1
	} else if calKnown {
		calState = 2 // profile exists but bound to a different VNA
	}
	dev.SetRemoteStatus(true, remoteModeForTarget(target), 0, 0, 0, calState)

	ctx, cancel := context.WithCancel(context.Background())
	a.mu.Lock()
	a.cancelFn = cancel
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		a.cancelFn = nil
		a.mu.Unlock()
	}()

	a.broadcast(map[string]any{
		"type":    "sweep.start",
		"target":  target,
		"live":    isLive,
		"startHz": p.StartHz,
		"stopHz":  p.StopHz,
		"points":  p.Points,
		"spacing": p.Spacing,
	})

	res, err := dev.SweepStream(ctx, p.StartHz, p.StopHz, p.Points, p.Spacing, func(pr SweepProgress) {
		if applyCal && cal != nil && len(pr.Points) > 0 {
			cal.Apply(pr.Points)
		}
		a.broadcast(map[string]any{
			"type":   "sweep.chunk",
			"target": target,
			"live":   isLive,
			"data":   pr,
		})
	})
	if err != nil {
		dev.SetRemoteStatus(true, remoteModeForTarget(target), 0, 0, 255, calState)
		if errors.Is(err, errCancelled) {
			a.broadcast(map[string]any{"type": "sweep.cancelled", "target": target})
		} else {
			a.broadcast(map[string]any{"type": "sweep.error", "target": target, "error": err.Error()})
		}
		return nil, err
	}
	if applyCal && cal != nil {
		if n := cal.Apply(res.Points); n > 0 {
			res.Cal = true
		}
		res.ThruCal = len(cal.Thru) >= 2
	}
	bf, bs := bestDipFromPoints(res.Points)
	dev.SetRemoteStatus(true, remoteModeForTarget(target), bf, bs, 255, calState)
	a.broadcast(map[string]any{
		"type":   "sweep.done",
		"target": target,
		"live":   isLive,
		"data":   res,
	})
	return res, nil
}

func (a *App) measureZonesStream(zones []SweepZone, target string) (*SweepResult, error) {
	a.measMu.Lock()
	defer a.measMu.Unlock()

	a.mu.Lock()
	dev := a.dev
	a.mu.Unlock()
	if dev == nil {
		return nil, errors.New("not connected")
	}

	ctx, cancel := context.WithCancel(context.Background())
	a.mu.Lock()
	a.cancelFn = cancel
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		a.cancelFn = nil
		a.mu.Unlock()
	}()

	minF := zones[0].StartHz
	maxF := zones[len(zones)-1].StopHz
	tot := 0
	for _, z := range zones {
		tot += z.Points
	}
	a.broadcast(map[string]any{
		"type":    "sweep.start",
		"target":  target,
		"live":    false,
		"startHz": minF,
		"stopHz":  maxF,
		"points":  tot,
		"spacing": "log",
	})

	res, err := dev.SweepZones(ctx, zones, "log", func(pr SweepProgress) {
		a.broadcast(map[string]any{
			"type":   "sweep.chunk",
			"target": target,
			"live":   false,
			"data":   pr,
		})
	})
	if err != nil {
		if errors.Is(err, errCancelled) {
			a.broadcast(map[string]any{"type": "sweep.cancelled", "target": target})
		} else {
			a.broadcast(map[string]any{"type": "sweep.error", "target": target, "error": err.Error()})
		}
		return nil, err
	}
	a.broadcast(map[string]any{
		"type":   "sweep.done",
		"target": target,
		"live":   false,
		"data":   res,
	})
	return res, nil
}

// ---------- SSE ----------

func (a *App) subscribe() chan []byte {
	ch := make(chan []byte, 24)
	a.subMu.Lock()
	a.subs[ch] = struct{}{}
	a.subMu.Unlock()
	return ch
}

func (a *App) unsubscribe(ch chan []byte) {
	a.subMu.Lock()
	delete(a.subs, ch)
	a.subMu.Unlock()
	close(ch)
}

func (a *App) broadcast(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	a.subMu.Lock()
	for ch := range a.subs {
		select {
		case ch <- b:
		default: // slow client: drop frame rather than block the device
		}
	}
	a.subMu.Unlock()
}

// ---------- live loop ----------

func (a *App) liveLoop() {
	for {
		a.mu.Lock()
		on := a.live
		p := a.params
		a.mu.Unlock()

		if !on {
			time.Sleep(120 * time.Millisecond)
			continue
		}
		_, err := a.measureStream(p, "detail", true, true)
		if err != nil {
			if errors.Is(err, errCancelled) {
				time.Sleep(150 * time.Millisecond)
				continue
			}
			time.Sleep(700 * time.Millisecond)
			continue
		}
	}
}

// ---------- HTTP ----------

func (a *App) statePayload() map[string]any {
	a.mu.Lock()
	defer a.mu.Unlock()
	var info *DeviceInfo
	if a.dev != nil {
		i := a.dev.info
		info = &i
	}
	calValid := a.cal != nil
	calWhen := ""
	calPts := 0
	calStartHz := 0.0
	calStopHz := 0.0
	calName := ""
	calScope := ""
	calFP := ""
	calMismatch := false
	calMismatchReason := ""
	calPortExtPs := 0.0
	calHasThru := false
	var calKit *CalKit
	if a.cal != nil {
		calWhen = a.cal.Done.Format("2006-01-02 15:04")
		calPts = a.cal.Points
		calStartHz = a.cal.StartHz
		calStopHz = a.cal.StopHz
		calPortExtPs = a.cal.PortExtPs
		calHasThru = len(a.cal.Thru) >= 2
		calKit = a.cal.CalKit
		calName = a.cal.Name
		if calName == "" {
			calName = a.calSlug
		}
		calScope = a.cal.Scope
		if calScope == "" {
			if a.cal.Points >= 400 {
				calScope = "master"
			} else {
				calScope = "wide"
			}
		}
		calFP = a.cal.DeviceFP
		if a.dev != nil && calFP != "" && calFP != a.dev.info.FP && a.calTrustFP != a.dev.info.FP {
			calMismatch = true
			calMismatchReason = fmt.Sprintf("Profile %q was calibrated on %s, but %s is connected.", calName, calFP, a.dev.info.FP)
		}
	}
	maxHz := 4.4e9
	if a.dev != nil && a.dev.info.MaxHz > 0 {
		maxHz = a.dev.info.MaxHz
	}
	return map[string]any{
		"connected": a.dev != nil,
		"info":      info,
		"error":     a.devErr,
		"params":    a.params,
		"live":      a.live,
		"cal": map[string]any{
			"valid":          calValid && !calMismatch,
			"hasProfile":     calValid,
			"mismatch":       calMismatch,
			"mismatchReason": calMismatchReason,
			"slug":           a.calSlug,
			"name":           calName,
			"scope":          calScope,
			"deviceFp":       calFP,
			"when":           calWhen,
			"points":         calPts,
			"startHz":        calStartHz,
			"stopHz":         calStopHz,
			"portExtPs":      calPortExtPs,
			"hasThru":        calHasThru,
			"calKit":         calKit,
			"standards":      stdKeys(a.std),
		},
		"calProfiles": listCalProfiles(),
		"limits": map[string]any{
			"maxPoints":   2000,
			"maxPerSweep": maxPerSweep,
			"minHz":       50000.0,
			"maxHz":       maxHz,
		},
		"presets":      presets(),
		"iotBands":     iotBands(),
		"antennaModes": antennaModes(),
		"fingerprints": loadFingerprints(),
	}
}

func (a *App) Routes() http.Handler {
	mux := http.NewServeMux()

	sub, _ := fs.Sub(webFS, "web")
	mux.Handle("/", http.FileServer(http.FS(sub)))

	mux.HandleFunc("/api/state", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, a.statePayload())
	})

	mux.HandleFunc("/api/connect", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Port string `json:"port"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		if err := a.connect(req.Port); err != nil {
			writeErr(w, http.StatusServiceUnavailable, err)
			return
		}
		a.mu.Lock()
		info := a.dev.info
		a.mu.Unlock()
		a.broadcast(map[string]any{"type": "connected", "info": info})
		writeJSON(w, map[string]any{"ok": true, "info": info})
	})

	mux.HandleFunc("/api/cancel", func(w http.ResponseWriter, r *http.Request) {
		a.mu.Lock()
		a.live = false
		a.mu.Unlock()
		a.cancelActive()
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/sweep", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			StartHz float64 `json:"startHz"`
			StopHz  float64 `json:"stopHz"`
			Points  int     `json:"points"`
			Spacing string  `json:"spacing"`
			Avg     int     `json:"avg"`
			Target  string  `json:"target"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		target := req.Target
		if target == "" {
			target = "detail"
		}
		p := Params{StartHz: req.StartHz, StopHz: req.StopHz, Points: req.Points, Spacing: req.Spacing, Avg: req.Avg}
		if target == "detail" {
			a.mu.Lock()
			a.params = p
			a.mu.Unlock()
		}
		res, err := a.measureStream(p, target, true, false)
		if err != nil {
			code := http.StatusInternalServerError
			if errors.Is(err, errCancelled) {
				code = 499
			}
			writeErr(w, code, err)
			return
		}
		writeJSON(w, res)
	})

	mux.HandleFunc("/api/lcd.png", func(w http.ResponseWriter, r *http.Request) {
		a.measMu.Lock()
		defer a.measMu.Unlock()
		a.mu.Lock()
		dev := a.dev
		a.mu.Unlock()
		if dev == nil {
			writeErr(w, http.StatusServiceUnavailable, errors.New("not connected"))
			return
		}
		pngBytes, _, _, err := dev.CaptureLCD()
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(pngBytes)
	})

	mux.HandleFunc("/api/live", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			On     bool   `json:"on"`
			Params Params `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		a.mu.Lock()
		if req.Params.Points > 0 {
			a.params = req.Params
		}
		a.live = req.On
		a.mu.Unlock()
		if !req.On {
			a.cancelActive()
		}
		writeJSON(w, map[string]any{"ok": true, "live": req.On})
	})

	mux.HandleFunc("/api/remote-hint", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ModeId    byte    `json:"modeId"`
			BestHz    float64 `json:"bestHz"`
			BestS11Db float64 `json:"bestS11Db"`
			Verdict   byte    `json:"verdict"`
			TrimHint  byte    `json:"trimHint"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if !a.measMu.TryLock() {
			writeJSON(w, map[string]any{"ok": false, "busy": true})
			return
		}
		defer a.measMu.Unlock()
		a.mu.Lock()
		dev := a.dev
		cal := a.cal
		calUsable := a.activeCalForDev(dev, cal)
		calKnown := cal != nil
		a.mu.Unlock()
		if dev == nil {
			writeJSON(w, map[string]any{"ok": false, "error": "not connected"})
			return
		}
		calState := byte(0)
		if calUsable && cal != nil {
			calState = 1
		} else if calKnown {
			calState = 2
		}
		status := (calState & 0x03) | ((req.Verdict & 0x03) << 2) | ((req.TrimHint & 0x03) << 4)
		dev.SetRemoteStatus(true, req.ModeId, req.BestHz, req.BestS11Db, 255, status)
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("/api/stream", func(w http.ResponseWriter, r *http.Request) {
		fl, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming unsupported", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")
		ch := a.subscribe()
		defer a.unsubscribe(ch)
		fmt.Fprintf(w, "event: hello\ndata: {}\n\n")
		fl.Flush()
		tick := time.NewTicker(20 * time.Second)
		defer tick.Stop()
		for {
			select {
			case msg, ok := <-ch:
				if !ok {
					return
				}
				fmt.Fprintf(w, "data: %s\n\n", msg)
				fl.Flush()
			case <-tick.C:
				fmt.Fprint(w, ": keepalive\n\n")
				fl.Flush()
			case <-r.Context().Done():
				return
			}
		}
	})

	mux.HandleFunc("/api/cal/", func(w http.ResponseWriter, r *http.Request) {
		action := strings.TrimPrefix(r.URL.Path, "/api/cal/")
		switch action {
		case "profiles":
			writeJSON(w, map[string]any{"profiles": listCalProfiles()})
		case "open", "short", "load":
			var req struct {
				Scope   string  `json:"scope"` // "master" | "detail"
				StartHz float64 `json:"startHz"`
				StopHz  float64 `json:"stopHz"`
				Points  int     `json:"points"`
				Spacing string  `json:"spacing"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			a.mu.Lock()
			a.live = false
			dev := a.dev
			p := a.params
			if req.Points >= 3 && req.StopHz > req.StartHz {
				p = Params{StartHz: req.StartHz, StopHz: req.StopHz, Points: req.Points, Spacing: req.Spacing}
			}
			a.mu.Unlock()
			if dev == nil {
				writeErr(w, http.StatusServiceUnavailable, errors.New("not connected"))
				return
			}
			var res *SweepResult
			var err error
			scope := req.Scope
			if scope == "" || scope == "master" {
				scope = "master"
				maxHz := dev.info.MaxHz
				if maxHz < 3e9 {
					maxHz = 3e9
				}
				res, err = a.measureZonesStream(MasterCalZones(maxHz), "cal:"+action)
			} else {
				res, err = a.measureStream(p, "cal:"+action, false, false)
			}
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			a.mu.Lock()
			openRef := a.std["open"]
			a.std[action] = res.Points
			a.stdScope = scope
			a.mu.Unlock()
			okSan, msgSan := checkStandardSanity(action, res.Points, openRef)
			writeJSON(w, map[string]any{
				"ok":        true,
				"standard":  action,
				"scope":     scope,
				"points":    len(res.Points),
				"startHz":   res.StartHz,
				"stopHz":    res.StopHz,
				"sanityOk":  okSan,
				"sanityMsg": msgSan,
			})
		case "apply":
			var req struct {
				Name   string  `json:"name"`
				CalKit *CalKit `json:"calKit,omitempty"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			name := strings.TrimSpace(req.Name)
			if name == "" {
				name = "Default"
			}
			kit := calKitPreset("ideal")
			if req.CalKit != nil {
				if req.CalKit.Preset == "nanovna_sma" && req.CalKit.OpenDelayPs == 0 && req.CalKit.OpenC0fF == 0 {
					kit = calKitPreset("nanovna_sma")
				} else {
					kit = *req.CalKit
				}
			}
			slug := sanitizeProfileSlug(name)
			a.mu.Lock()
			open, short, load := a.std["open"], a.std["short"], a.std["load"]
			dev := a.dev
			var err error
			if len(open) == 0 || len(short) == 0 || len(load) == 0 {
				err = errors.New("measure open, short and load first")
			} else {
				cal := buildCalWithKit(open, short, load, kit)
				if cal == nil {
					err = errors.New("calibration solve failed — remeasure the standards")
				} else {
					cal.Name = name
					cal.Scope = a.stdScope
					if cal.Scope == "" {
						cal.Scope = "master"
					}
					if dev != nil {
						cal.DeviceFP = dev.info.FP
						a.calTrustFP = dev.info.FP
					}
					a.cal = cal
					a.calSlug = slug
					_ = cal.Save(calProfilePath(slug))
				}
			}
			var when string
			var startHz, stopHz float64
			var pts int
			if a.cal != nil {
				when = a.cal.Done.Format("2006-01-02 15:04")
				startHz = a.cal.StartHz
				stopHz = a.cal.StopHz
				pts = a.cal.Points
			}
			a.mu.Unlock()
			if err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{
				"ok": true, "name": name, "slug": slug, "when": when,
				"startHz": startHz, "stopHz": stopHz, "points": pts,
			})
		case "trust":
			a.mu.Lock()
			if a.dev != nil && a.cal != nil {
				a.calTrustFP = a.dev.info.FP
				a.cal.DeviceFP = a.dev.info.FP
				if a.calSlug != "" {
					_ = a.cal.Save(calProfilePath(a.calSlug))
				}
			}
			a.mu.Unlock()
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{"ok": true})
		case "verify":
			a.mu.Lock()
			cal := a.cal
			a.mu.Unlock()
			if cal == nil {
				writeErr(w, http.StatusBadRequest, errors.New("no active calibration"))
				return
			}
			p := Params{StartHz: cal.StartHz, StopHz: cal.StopHz, Points: 60, Spacing: "log"}
			res, err := a.measureStream(p, "cal:verify", true, false)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			dbs := make([]float64, 0, len(res.Points))
			below3G := make([]float64, 0, len(res.Points))
			worst := -999.0
			worstBelow3G := -999.0
			allBelow3G := cal.StopHz <= 3.0e9
			for _, pt := range res.Points {
				m := math.Hypot(pt.S11R, pt.S11I)
				v := 20 * math.Log10(math.Max(m, 1e-9))
				dbs = append(dbs, v)
				if v > worst {
					worst = v
				}
				if pt.Freq <= 3.0e9 || allBelow3G {
					below3G = append(below3G, v)
					if v > worstBelow3G {
						worstBelow3G = v
					}
				}
			}
			sort.Float64s(dbs)
			med := dbs[len(dbs)/2]
			medBelow3G := med
			if len(below3G) > 0 {
				sort.Float64s(below3G)
				medBelow3G = below3G[len(below3G)/2]
			} else {
				worstBelow3G = worst
			}
			okVerify := medBelow3G < -25 && worstBelow3G < -18
			writeJSON(w, map[string]any{
				"ok":            okVerify,
				"medianDb":      med,
				"worstDb":       worst,
				"medianBelow3G": medBelow3G,
				"worstBelow3G":  worstBelow3G,
				"points":        len(res.Points),
			})
		case "port-ext":
			var req struct {
				DelayPs float64 `json:"delayPs"`
				Save    bool    `json:"save"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			if req.DelayPs < 0 {
				req.DelayPs = 0
			}
			if req.DelayPs > 20000 {
				req.DelayPs = 20000
			}
			a.mu.Lock()
			if a.cal == nil {
				a.mu.Unlock()
				writeErr(w, http.StatusBadRequest, errors.New("no active calibration"))
				return
			}
			a.cal.PortExtPs = req.DelayPs
			if req.Save && a.calSlug != "" {
				_ = a.cal.Save(calProfilePath(a.calSlug))
			}
			delay := a.cal.PortExtPs
			a.mu.Unlock()
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{"ok": true, "portExtPs": delay})
		case "port-ext-auto":
			var req struct {
				Vf    float64 `json:"vf"`
				Apply bool    `json:"apply"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			vf := req.Vf
			if vf <= 0 || vf > 1.2 {
				vf = 0.95
			}
			a.mu.Lock()
			cal := a.cal
			dev := a.dev
			a.mu.Unlock()
			if dev == nil {
				writeErr(w, http.StatusServiceUnavailable, errors.New("not connected"))
				return
			}
			if cal == nil {
				writeErr(w, http.StatusBadRequest, errors.New("no active calibration"))
				return
			}
			p := Params{StartHz: 100e6, StopHz: 2.2e9, Points: 101, Spacing: "lin"}
			res, err := a.measureStream(p, "cal:portext", false, false)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			// Apply only SOL locally so the existing PortExtPs does not corrupt the fit.
			cal.ApplySOLOnly(res.Points)
			delayPs, r2, ok := fitPortExtensionPs(res.Points)
			if ok {
				if delayPs < 0 {
					delayPs = 0
				}
				if delayPs > 20000 {
					delayPs = 20000
				}
			}
			lengthMm := 0.0
			if ok {
				lengthMm = delayPs * 1e-12 * 299792458 * vf * 1000
			}
			if ok && req.Apply {
				a.mu.Lock()
				if a.cal != nil {
					a.cal.PortExtPs = delayPs
					if a.calSlug != "" {
						_ = a.cal.Save(calProfilePath(a.calSlug))
					}
				}
				a.mu.Unlock()
				a.broadcast(map[string]any{"type": "cal.updated"})
			}
			writeJSON(w, map[string]any{
				"ok":       ok,
				"delayPs":  delayPs,
				"lengthMm": lengthMm,
				"r2":       r2,
				"points":   len(res.Points),
			})
		case "thru":
			a.mu.Lock()
			dev := a.dev
			a.mu.Unlock()
			if dev == nil {
				writeErr(w, http.StatusServiceUnavailable, errors.New("not connected"))
				return
			}
			maxHz := dev.info.MaxHz
			if maxHz < 3e9 {
				maxHz = 3e9
			}
			res, err := a.measureZonesStream(MasterCalZones(maxHz), "cal:thru")
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			mags := make([]float64, 0, len(res.Points))
			for _, p := range res.Points {
				mags = append(mags, math.Hypot(p.S21R, p.S21I))
			}
			if len(mags) == 0 {
				writeErr(w, http.StatusInternalServerError, errors.New("empty thru sweep"))
				return
			}
			sort.Float64s(mags)
			medMag := mags[len(mags)/2]
			medDb := 20 * math.Log10(math.Max(medMag, 1e-9))
			if medMag <= 0.1 {
				writeJSON(w, map[string]any{
					"ok":        false,
					"sanityOk":  false,
					"sanityMsg": "Low S21 — connect a short jumper between Port 1 (CH0) and Port 2 (CH1).",
				})
				return
			}
			thru := make([]thruTerm, 0, len(res.Points))
			for _, p := range res.Points {
				thru = append(thru, thruTerm{F: p.Freq, T: cplx{p.S21R, p.S21I}})
			}
			sort.Slice(thru, func(i, j int) bool { return thru[i].F < thru[j].F })
			a.mu.Lock()
			if a.cal == nil {
				a.cal = &Calibration{
					Name: "Thru Only", Scope: "thru", Done: time.Now(),
					Points: len(res.Points), StartHz: res.StartHz, StopHz: res.StopHz,
				}
				a.calSlug = "thru-only"
				if a.dev != nil {
					a.cal.DeviceFP = a.dev.info.FP
					a.calTrustFP = a.dev.info.FP
				}
			}
			a.cal.Thru = thru
			if a.calSlug != "" {
				_ = a.cal.Save(calProfilePath(a.calSlug))
			}
			a.mu.Unlock()
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{
				"ok":        true,
				"sanityOk":  true,
				"sanityMsg": fmt.Sprintf("THRU captured (median %.1f dB).", medDb),
				"medianDb":  medDb,
				"points":    len(res.Points),
			})
		case "load-profile":
			var req struct {
				Slug string `json:"slug"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			cal, err := loadCal(calProfilePath(req.Slug))
			if err != nil {
				writeErr(w, http.StatusNotFound, errors.New("calibration profile not found"))
				return
			}
			a.mu.Lock()
			a.cal = cal
			a.calSlug = sanitizeProfileSlug(req.Slug)
			a.mu.Unlock()
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{"ok": true, "slug": a.calSlug, "name": cal.Name})
		case "delete":
			var req struct {
				Slug string `json:"slug"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			slug := sanitizeProfileSlug(req.Slug)
			_ = os.Remove(calProfilePath(slug))
			a.mu.Lock()
			if a.calSlug == slug {
				a.cal = nil
				a.calSlug = ""
			}
			a.mu.Unlock()
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{"ok": true})
		case "clear":
			a.mu.Lock()
			a.cal = nil
			a.calSlug = ""
			a.std = map[string][]Point{}
			a.mu.Unlock()
			a.broadcast(map[string]any{"type": "cal.updated"})
			writeJSON(w, map[string]any{"ok": true})
		default:
			http.NotFound(w, r)
		}
	})

	mux.HandleFunc("/api/fingerprints", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			writeJSON(w, map[string]any{"fingerprints": loadFingerprints()})
		case http.MethodPost:
			var req Fingerprint
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			fp, list, err := addFingerprint(req)
			if err != nil {
				writeErr(w, http.StatusBadRequest, err)
				return
			}
			a.broadcast(map[string]any{"type": "fingerprints.updated"})
			writeJSON(w, map[string]any{"ok": true, "fingerprint": fp, "fingerprints": list})
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		}
	})

	mux.HandleFunc("/api/fingerprints/delete", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID string `json:"id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		list, err := deleteFingerprint(req.ID)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		a.broadcast(map[string]any{"type": "fingerprints.updated"})
		writeJSON(w, map[string]any{"ok": true, "fingerprints": list})
	})

	return mux
}

func stdKeys(m map[string][]Point) []string {
	out := []string{}
	for _, k := range []string{"open", "short", "load"} {
		if len(m[k]) > 0 {
			out = append(out, k)
		}
	}
	return out
}

func presets() []map[string]any {
	return []map[string]any{
		{"name": "Full 0.5 MHz – 4.4 GHz (log)", "startHz": 0.5e6, "stopHz": 4.4e9, "points": 480, "spacing": "log"},
		{"name": "Full 50 kHz – 3 GHz (log)", "startHz": 50e3, "stopHz": 3e9, "points": 480, "spacing": "log"},
		{"name": "433 MHz LoRa (410–455)", "startHz": 410e6, "stopHz": 455e6, "points": 201, "spacing": "lin"},
		{"name": "EU868 LoRa (860–875)", "startHz": 860e6, "stopHz": 875e6, "points": 201, "spacing": "lin"},
		{"name": "AS923-3 / PH LoRa (905–935)", "startHz": 905e6, "stopHz": 935e6, "points": 201, "spacing": "lin"},
		{"name": "US915 LoRa (900–932)", "startHz": 900e6, "stopHz": 932e6, "points": 201, "spacing": "lin"},
		{"name": "Sub-GHz Wide (820–960)", "startHz": 820e6, "stopHz": 960e6, "points": 281, "spacing": "lin"},
		{"name": "LTE Low (698–960)", "startHz": 698e6, "stopHz": 960e6, "points": 263, "spacing": "lin"},
		{"name": "GNSS L1 (1550–1600)", "startHz": 1550e6, "stopHz": 1600e6, "points": 201, "spacing": "lin"},
		{"name": "LTE Mid (1710–2170)", "startHz": 1710e6, "stopHz": 2170e6, "points": 231, "spacing": "lin"},
		{"name": "LTE High (2300–2700)", "startHz": 2300e6, "stopHz": 2700e6, "points": 201, "spacing": "lin"},
		{"name": "2.4 GHz BLE / Wi-Fi (2380–2500)", "startHz": 2380e6, "stopHz": 2500e6, "points": 241, "spacing": "lin"},
		{"name": "3.0 – 4.4 GHz (5G / UWB)", "startHz": 3.0e9, "stopHz": 4.4e9, "points": 281, "spacing": "lin"},
	}
}

func iotBands() []map[string]any {
	return []map[string]any{
		{"id": "433", "label": "433 LoRa", "startHz": 433.05e6, "stopHz": 434.79e6, "zoomStart": 410e6, "zoomStop": 455e6, "color": "rgba(2,132,199,0.12)"},
		{"id": "eu868", "label": "EU868", "startHz": 863e6, "stopHz": 870e6, "zoomStart": 848e6, "zoomStop": 885e6, "color": "rgba(13,158,98,0.13)"},
		{"id": "as923", "label": "915/AS923", "startHz": 915e6, "stopHz": 928e6, "zoomStart": 900e6, "zoomStop": 940e6, "color": "rgba(217,104,0,0.13)"},
		{"id": "gnss", "label": "GNSS", "startHz": 1574e6, "stopHz": 1577e6, "zoomStart": 1550e6, "zoomStop": 1600e6, "color": "rgba(109,40,217,0.11)"},
		{"id": "lte_mid", "label": "LTE Mid", "startHz": 1710e6, "stopHz": 2170e6, "zoomStart": 1680e6, "zoomStop": 2200e6, "color": "rgba(219,39,119,0.08)"},
		{"id": "2g4", "label": "2.4G", "startHz": 2400e6, "stopHz": 2483.5e6, "zoomStart": 2350e6, "zoomStop": 2520e6, "color": "rgba(13,138,148,0.13)"},
		{"id": "3g5", "label": "3.5G", "startHz": 3300e6, "stopHz": 3800e6, "zoomStart": 3100e6, "zoomStop": 4000e6, "color": "rgba(13,158,98,0.09)"},
	}
}

func antennaModes() []map[string]any {
	return []map[string]any{
		{
			"id":      "lte",
			"icon":    "lte",
			"title":   "LTE / Cellular",
			"tagline": "PH Smart, Globe & DITO bands (B28, B5, B8, B3, B1, B40, B41)",
			"accent":  "teal",
			"subViews": []map[string]any{
				{"id": "lte_all", "label": "All PH LTE", "startHz": 650e6, "stopHz": 2750e6, "points": 300, "spacing": "log"},
				{"id": "lte_low", "label": "Low (650–980)", "startHz": 650e6, "stopHz": 980e6, "points": 201, "spacing": "lin"},
				{"id": "lte_mid", "label": "Mid/High (1.65–2.75G)", "startHz": 1650e6, "stopHz": 2750e6, "points": 241, "spacing": "lin"},
			},
			"zones": []map[string]any{
				{"id": "b28", "label": "B28 (700)", "startHz": 703e6, "stopHz": 803e6, "fill": "rgba(13,138,148,0.13)", "stroke": "#0D8A94"},
				{"id": "b5", "label": "B5 (850)", "startHz": 824e6, "stopHz": 894e6, "fill": "rgba(2,132,199,0.12)", "stroke": "#0284C7"},
				{"id": "b8", "label": "B8 (900)", "startHz": 880e6, "stopHz": 960e6, "fill": "rgba(79,70,229,0.10)", "stroke": "#4F46E5"},
				{"id": "b3", "label": "B3 (1800)", "startHz": 1710e6, "stopHz": 1880e6, "fill": "rgba(217,104,0,0.13)", "stroke": "#D96800"},
				{"id": "b1", "label": "B1 (2100)", "startHz": 1920e6, "stopHz": 2170e6, "fill": "rgba(220,38,38,0.10)", "stroke": "#DC2626"},
				{"id": "b40", "label": "B40 (2300)", "startHz": 2300e6, "stopHz": 2400e6, "fill": "rgba(13,158,98,0.14)", "stroke": "#0D9E62"},
				{"id": "b41", "label": "B41/B7", "startHz": 2496e6, "stopHz": 2690e6, "fill": "rgba(124,58,237,0.11)", "stroke": "#7C3AED"},
			},
		},
		{
			"id":      "lora",
			"icon":    "lora",
			"title":   "LoRa / Sub-GHz",
			"tagline": "433 MHz ISM, EU868, AS923-3 / PH (916.6), US915",
			"accent":  "gold",
			"subViews": []map[string]any{
				{"id": "lora_all", "label": "All LoRa (400–960)", "startHz": 400e6, "stopHz": 960e6, "points": 280, "spacing": "log"},
				{"id": "lora_as923", "label": "AS923 / PH", "startHz": 900e6, "stopHz": 940e6, "points": 201, "spacing": "lin", "focusZone": "as923"},
				{"id": "lora_eu868", "label": "EU868", "startHz": 852e6, "stopHz": 882e6, "points": 201, "spacing": "lin", "focusZone": "eu868"},
				{"id": "lora_us915", "label": "US915", "startHz": 895e6, "stopHz": 935e6, "points": 201, "spacing": "lin", "focusZone": "us915"},
				{"id": "lora_433", "label": "433 LoRa", "startHz": 410e6, "stopHz": 455e6, "points": 201, "spacing": "lin", "focusZone": "433"},
			},
			"zones": []map[string]any{
				{"id": "433", "label": "433 ISM", "startHz": 433.05e6, "stopHz": 434.79e6, "fill": "rgba(2,132,199,0.14)", "stroke": "#0284C7", "pinHz": 433.92e6},
				{"id": "eu868", "label": "EU868", "startHz": 863e6, "stopHz": 870e6, "fill": "rgba(13,158,98,0.15)", "stroke": "#0D9E62", "pinHz": 868.1e6},
				{"id": "as923", "label": "AS923 / PH", "startHz": 915e6, "stopHz": 928e6, "fill": "rgba(217,104,0,0.15)", "stroke": "#D96800", "pinHz": 916.6e6},
				{"id": "us915", "label": "US915", "startHz": 902e6, "stopHz": 928e6, "fill": "rgba(124,58,237,0.12)", "stroke": "#7C3AED", "pinHz": 915e6},
			},
		},
		{
			"id":      "wifi",
			"icon":    "wifi",
			"title":   "Wi-Fi / BLE (2.4G)",
			"tagline": "2.4 GHz ISM (2400–2483.5 MHz) with Ch 1 / Ch 6 / Ch 11 markers",
			"accent":  "sky",
			"subViews": []map[string]any{
				{"id": "wifi_2g4", "label": "2.4 GHz Band", "startHz": 2340e6, "stopHz": 2540e6, "points": 201, "spacing": "lin"},
				{"id": "wifi_tight", "label": "Tight (2390–2500)", "startHz": 2390e6, "stopHz": 2500e6, "points": 201, "spacing": "lin"},
			},
			"zones": []map[string]any{
				{"id": "wifi24", "label": "2.4 GHz Wi-Fi/BLE", "startHz": 2400e6, "stopHz": 2483.5e6, "fill": "rgba(2,132,199,0.14)", "stroke": "#0284C7", "pinHz": 2437e6},
			},
		},
		{
			"id":      "gnss",
			"icon":    "gnss",
			"title":   "GNSS / GPS L1",
			"tagline": "GPS L1 (1575.42 MHz), BeiDou B1, GLONASS L1",
			"accent":  "emerald",
			"subViews": []map[string]any{
				{"id": "gnss_l1", "label": "GNSS L1", "startHz": 1540e6, "stopHz": 1620e6, "points": 201, "spacing": "lin"},
			},
			"zones": []map[string]any{
				{"id": "b1", "label": "BeiDou B1", "startHz": 1559e6, "stopHz": 1563e6, "fill": "rgba(13,138,148,0.14)", "stroke": "#0D8A94"},
				{"id": "gps", "label": "GPS L1 / E1", "startHz": 1573e6, "stopHz": 1577.5e6, "fill": "rgba(13,158,98,0.17)", "stroke": "#0D9E62", "pinHz": 1575.42e6},
				{"id": "glo", "label": "GLONASS L1", "startHz": 1598e6, "stopHz": 1606e6, "fill": "rgba(217,104,0,0.14)", "stroke": "#D96800"},
			},
		},
		{
			"id":      "mystery",
			"icon":    "mystery",
			"title":   "Mystery Antenna",
			"tagline": "Auto-scan 0.5 MHz – 4.4 GHz & identify what bands it belongs to",
			"accent":  "coral",
			"subViews": []map[string]any{
				{"id": "mys_full", "label": "Auto-Scan (0.5M–4.4G)", "startHz": 0.5e6, "stopHz": 4.4e9, "points": 420, "spacing": "log"},
			},
			"zones": []map[string]any{},
		},
	}
}

func remoteModeForTarget(t string) byte {
	switch t {
	case "test":
		return 1
	case "overview":
		return 5
	case "detail":
		return 6
	case "cal:open":
		return 7
	case "cal:short":
		return 8
	case "cal:load":
		return 9
	case "cal:verify":
		return 10
	case "qc":
		return 2
	case "tdr":
		return 3
	case "s21":
		return 4
	case "cal:thru":
		return 11
	default:
		return 0
	}
}

func bestDipFromPoints(pts []Point) (float64, float64) {
	bestFreq := 0.0
	bestDb := 99.0
	for _, p := range pts {
		m := math.Hypot(p.S11R, p.S11I)
		if m < 1e-6 {
			m = 1e-6
		}
		db := 20 * math.Log10(m)
		if db < bestDb {
			bestDb = db
			bestFreq = p.Freq
		}
	}
	if bestFreq == 0 {
		return 0, 0
	}
	return bestFreq, bestDb
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}
