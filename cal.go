package main

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Three-term (SOL) 1-port calibration.
// Corrects directivity, source match and reflection tracking so the absolute
// return loss is trustworthy even though the device's own internal ecal has
// band offsets on this firmware.

type cplx struct{ R, I float64 }

func (a cplx) add(b cplx) cplx { return cplx{a.R + b.R, a.I + b.I} }
func (a cplx) sub(b cplx) cplx { return cplx{a.R - b.R, a.I - b.I} }
func (a cplx) mul(b cplx) cplx {
	return cplx{a.R*b.R - a.I*b.I, a.R*b.I + a.I*b.R}
}
func (a cplx) div(b cplx) cplx {
	d := b.R*b.R + b.I*b.I
	if d == 0 {
		return cplx{}
	}
	return cplx{(a.R*b.R + a.I*b.I) / d, (a.I*b.R - a.R*b.I) / d}
}
func (a cplx) abs() float64 { return math.Hypot(a.R, a.I) }

type calTerm struct {
	F    float64
	E00  cplx // directivity
	E11  cplx // source match
	E101 cplx // reflection tracking (e10 * e01)
}

type thruTerm struct {
	F float64
	T cplx
}

// CalKit models physical non-idealities of the calibration standards (1-way offset delay & fringing C0/L0).
type CalKit struct {
	Preset       string  `json:"preset,omitempty"`       // "nanovna_sma" | "ideal" | "custom"
	OpenDelayPs  float64 `json:"openDelayPs,omitempty"`  // 1-way delay ps
	OpenC0fF     float64 `json:"openC0fF,omitempty"`     // open fringing capacitance fF
	ShortDelayPs float64 `json:"shortDelayPs,omitempty"` // 1-way delay ps
	ShortL0pH    float64 `json:"shortL0pH,omitempty"`    // short inductance pH
	LoadOhm      float64 `json:"loadOhm,omitempty"`      // default 50.0
}

// Calibration is the set of error terms, sorted by frequency.
type Calibration struct {
	Name      string     `json:"name"`
	Scope     string     `json:"scope,omitempty"`    // "master" | "band" | "wide"
	DeviceFP  string     `json:"deviceFp,omitempty"` // bound VNA fingerprint
	CalKit    *CalKit    `json:"calKit,omitempty"`   // optional non-ideal cal kit parameters
	Terms     []calTerm  `json:"terms"`
	Done      time.Time  `json:"done"`
	Points    int        `json:"points"`
	StartHz   float64    `json:"startHz"`
	StopHz    float64    `json:"stopHz"`
	PortExtPs float64    `json:"portExtPs,omitempty"` // forward port extension / pigtail de-embedding
	Thru      []thruTerm `json:"thru,omitempty"`      // Port 2 (CH0 -> CH1) S21 full 2-port normalization
}

// CalProfileSummary is lightweight metadata for listing saved calibration profiles.
type CalProfileSummary struct {
	Slug     string  `json:"slug"`
	Name     string  `json:"name"`
	Scope    string  `json:"scope"`
	DeviceFP string  `json:"deviceFp"`
	When     string  `json:"when"`
	Points   int     `json:"points"`
	StartHz  float64 `json:"startHz"`
	StopHz   float64 `json:"stopHz"`
}

var nonSlug = regexp.MustCompile(`[^a-zA-Z0-9_-]+`)

func sanitizeProfileSlug(name string) string {
	s := strings.TrimSpace(strings.ToLower(name))
	s = strings.ReplaceAll(s, " ", "-")
	s = nonSlug.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-_")
	if s == "" {
		return "default"
	}
	if len(s) > 40 {
		s = s[:40]
	}
	return s
}

func calDir() string {
	exe, err := os.Executable()
	if err == nil {
		return filepath.Join(filepath.Dir(exe), "cal")
	}
	return "cal"
}

func defaultCalPath() string {
	return filepath.Join(calDir(), "default.json")
}

func calProfilePath(slug string) string {
	return filepath.Join(calDir(), sanitizeProfileSlug(slug)+".json")
}

func listCalProfiles() []CalProfileSummary {
	entries, err := os.ReadDir(calDir())
	if err != nil {
		return []CalProfileSummary{}
	}
	out := make([]CalProfileSummary, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".json") {
			continue
		}
		slug := strings.TrimSuffix(e.Name(), filepath.Ext(e.Name()))
		c, err := loadCal(filepath.Join(calDir(), e.Name()))
		if err != nil {
			continue
		}
		nm := c.Name
		if nm == "" {
			nm = slug
		}
		sc := c.Scope
		if sc == "" {
			if c.Points >= 400 {
				sc = "master"
			} else {
				sc = "wide"
			}
		}
		out = append(out, CalProfileSummary{
			Slug:     slug,
			Name:     nm,
			Scope:    sc,
			DeviceFP: c.DeviceFP,
			When:     c.Done.Format("2006-01-02 15:04"),
			Points:   c.Points,
			StartHz:  c.StartHz,
			StopHz:   c.StopHz,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].When > out[j].When })
	return out
}

func checkStandardSanity(kind string, pts []Point, openRef []Point) (bool, string) {
	if len(pts) < 3 {
		return false, "Too few points captured — check USB connection."
	}
	mags := make([]float64, 0, len(pts))
	for _, p := range pts {
		mags = append(mags, math.Hypot(p.S11R, p.S11I))
	}
	sort.Float64s(mags)
	med := mags[len(mags)/2]
	medDb := 20 * math.Log10(math.Max(med, 1e-9))

	switch kind {
	case "open":
		if med < 0.35 {
			return false, "Reflection looks very low (median " + fmtDb(medDb) + ") — did you attach the 50 Ω Load instead of Open?"
		}
		return true, "Open looks good (median " + fmtDb(medDb) + ")."
	case "short":
		if med < 0.35 {
			return false, "Reflection looks very low (median " + fmtDb(medDb) + ") — did you attach the 50 Ω Load instead of Short?"
		}
		if len(openRef) >= 3 {
			diffs := make([]float64, 0, len(pts))
			for _, p := range pts {
				o := sampleS11(openRef, p.Freq)
				diffs = append(diffs, math.Hypot(p.S11R-o.R, p.S11I-o.I))
			}
			sort.Float64s(diffs)
			if diffs[len(diffs)/2] < 0.4 {
				return false, "Short looks almost identical to Open — make sure the Short cap is screwed tightly onto Port 1 (CH0)."
			}
		}
		return true, "Short looks good (median " + fmtDb(medDb) + ", distinct from Open)."
	case "load":
		if med > 0.45 {
			return false, "Reflection is high (median " + fmtDb(medDb) + ") — make sure the 50 Ω Load (not Open/Short) is on Port 1 (CH0)."
		}
		return true, "50 Ω Load looks good (median " + fmtDb(medDb) + ")."
	}
	return true, ""
}

func fmtDb(v float64) string {
	s := "-"
	if v >= 0 {
		s = "+"
	}
	a := math.Abs(v)
	intPart := int(a)
	dec := int((a - float64(intPart)) * 10)
	return s + itoa(intPart) + "." + itoa(dec) + " dB"
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	buf := [16]byte{}
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

func (c *Calibration) Save(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}

func loadCal(path string) (*Calibration, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var c Calibration
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, err
	}
	if len(c.Terms) < 2 && len(c.Thru) < 2 {
		return nil, os.ErrNotExist
	}
	sort.Slice(c.Terms, func(i, j int) bool { return c.Terms[i].F < c.Terms[j].F })
	sort.Slice(c.Thru, func(i, j int) bool { return c.Thru[i].F < c.Thru[j].F })
	if c.StartHz == 0 {
		if len(c.Terms) > 0 {
			c.StartHz = c.Terms[0].F
		} else if len(c.Thru) > 0 {
			c.StartHz = c.Thru[0].F
		}
	}
	if c.StopHz == 0 {
		if len(c.Terms) > 0 {
			c.StopHz = c.Terms[len(c.Terms)-1].F
		} else if len(c.Thru) > 0 {
			c.StopHz = c.Thru[len(c.Thru)-1].F
		}
	}
	return &c, nil
}

func calKitPreset(name string) CalKit {
	if name == "nanovna_sma" {
		return CalKit{
			Preset:       "nanovna_sma",
			OpenDelayPs:  28,
			OpenC0fF:     50,
			ShortDelayPs: 28,
			ShortL0pH:    0,
			LoadOhm:      50,
		}
	}
	return CalKit{Preset: "ideal", LoadOhm: 50}
}

func gammaOpen(f float64, k CalKit) cplx {
	g := cplx{1, 0}
	if k.OpenC0fF > 0 && f > 0 {
		w := 2 * math.Pi * f
		c0 := k.OpenC0fF * 1e-15
		// Zc = 1 / (j*w*C0) = -j / (w*C0)
		zc := cplx{0, -1 / (w * c0)}
		z0 := cplx{50, 0}
		g = zc.sub(z0).div(zc.add(z0))
	}
	if k.OpenDelayPs != 0 && f > 0 {
		th := -4 * math.Pi * f * (k.OpenDelayPs * 1e-12)
		g = g.mul(cplx{math.Cos(th), math.Sin(th)})
	}
	return g
}

func gammaShort(f float64, k CalKit) cplx {
	g := cplx{-1, 0}
	if k.ShortL0pH > 0 && f > 0 {
		w := 2 * math.Pi * f
		l0 := k.ShortL0pH * 1e-12
		zl := cplx{0, w * l0}
		z0 := cplx{50, 0}
		g = zl.sub(z0).div(zl.add(z0))
	}
	if k.ShortDelayPs != 0 && f > 0 {
		th := -4 * math.Pi * f * (k.ShortDelayPs * 1e-12)
		g = g.mul(cplx{math.Cos(th), math.Sin(th)})
	}
	return g
}

// buildCal solves the error model from open / short / load sweeps assuming ideal standards.
func buildCal(open, short, load []Point) *Calibration {
	return buildCalWithKit(open, short, load, calKitPreset("ideal"))
}

// buildCalWithKit solves the 3-term SOL error model using physical Open/Short delay & C0/L0 standards.
func buildCalWithKit(open, short, load []Point, kit CalKit) *Calibration {
	n := len(load)
	if n == 0 {
		return nil
	}
	terms := make([]calTerm, 0, n)
	one := cplx{1, 0}
	for _, p := range load {
		a := sampleS11(open, p.Freq)
		b := sampleS11(short, p.Freq)
		c := sampleS11(load, p.Freq)

		// e00 = load response (ideal 50 ohm load -> Gamma_L = 0)
		e00 := c
		g1 := gammaOpen(p.Freq, kit)
		g2 := gammaShort(p.Freq, kit)
		d1 := a.sub(e00)
		d2 := b.sub(e00)
		q1 := d1.div(g1)
		q2 := d2.div(g2)
		e11 := q1.sub(q2).div(d1.sub(d2))
		if math.IsInf(e11.R, 0) || math.IsInf(e11.I, 0) || math.IsNaN(e11.R) {
			continue
		}
		e101 := q1.mul(one.sub(e11.mul(g1)))
		terms = append(terms, calTerm{F: p.Freq, E00: e00, E11: e11, E101: e101})
	}
	if len(terms) < 2 {
		return nil
	}
	sort.Slice(terms, func(i, j int) bool { return terms[i].F < terms[j].F })
	kitCopy := kit
	if kitCopy.LoadOhm <= 0 {
		kitCopy.LoadOhm = 50
	}
	return &Calibration{
		CalKit:  &kitCopy,
		Terms:   terms,
		Done:    time.Now(),
		Points:  len(load),
		StartHz: terms[0].F,
		StopHz:  terms[len(terms)-1].F,
	}
}

// sampleS11 linearly interpolates Γ at f.
func sampleS11(pts []Point, f float64) cplx {
	if len(pts) == 0 {
		return cplx{}
	}
	if f <= pts[0].Freq {
		return cplx{pts[0].S11R, pts[0].S11I}
	}
	last := pts[len(pts)-1]
	if f >= last.Freq {
		return cplx{last.S11R, last.S11I}
	}
	i := sort.Search(len(pts), func(i int) bool { return pts[i].Freq >= f })
	a, b := pts[i-1], pts[i]
	t := 0.0
	if b.Freq > a.Freq {
		t = (f - a.Freq) / (b.Freq - a.Freq)
	}
	return cplx{
		a.S11R + (b.S11R-a.S11R)*t,
		a.S11I + (b.S11I-a.S11I)*t,
	}
}

func (c *Calibration) termAt(f float64) (calTerm, bool) {
	if len(c.Terms) == 0 {
		return calTerm{}, false
	}
	if f < c.Terms[0].F || f > c.Terms[len(c.Terms)-1].F {
		return calTerm{}, false // outside the calibrated span: leave uncorrected
	}
	i := sort.Search(len(c.Terms), func(i int) bool { return c.Terms[i].F >= f })
	if i == 0 {
		return c.Terms[0], true
	}
	a, b := c.Terms[i-1], c.Terms[i]
	t := 0.0
	if b.F > a.F {
		t = (f - a.F) / (b.F - a.F)
	}
	lerp := func(x, y cplx) cplx {
		return cplx{x.R + (y.R-x.R)*t, x.I + (y.I-x.I)*t}
	}
	return calTerm{F: f, E00: lerp(a.E00, b.E00), E11: lerp(a.E11, b.E11),
		E101: lerp(a.E101, b.E101)}, true
}

// ApplySOLOnly corrects S11 in place using only the 3-term SOL error model.
func (c *Calibration) ApplySOLOnly(pts []Point) int {
	applied := 0
	for i := range pts {
		t, ok := c.termAt(pts[i].Freq)
		if !ok {
			continue
		}
		sm := cplx{pts[i].S11R, pts[i].S11I}
		d := sm.sub(t.E00)
		g := d.div(t.E101.add(t.E11.mul(d)))
		pts[i].S11R, pts[i].S11I = g.R, g.I
		applied++
	}
	return applied
}

// Apply corrects S11 (SOL + port extension) and S21 (thru normalization) in place.
func (c *Calibration) Apply(pts []Point) int {
	applied := c.ApplySOLOnly(pts)
	if c.PortExtPs != 0 {
		applyPortExt(pts, c.PortExtPs)
	}
	if len(c.Thru) >= 2 {
		for i := range pts {
			t := c.thruAt(pts[i].Freq)
			if t.abs() > 1e-6 {
				s21 := cplx{pts[i].S21R, pts[i].S21I}.div(t)
				pts[i].S21R, pts[i].S21I = s21.R, s21.I
			}
		}
	}
	return applied
}

// applyPortExt forward de-embeds an electrical delay (pigtail/patch cable):
// theta(f) = +4*pi*f*tau, Gamma_DUT = Gamma_meas * (cos(theta) + j*sin(theta)).
func applyPortExt(pts []Point, delayPs float64) int {
	if delayPs == 0 {
		return 0
	}
	tau := delayPs * 1e-12
	applied := 0
	for i := range pts {
		theta := 4 * math.Pi * pts[i].Freq * tau
		rot := cplx{math.Cos(theta), math.Sin(theta)}
		g := cplx{pts[i].S11R, pts[i].S11I}.mul(rot)
		pts[i].S11R, pts[i].S11I = g.R, g.I
		applied++
	}
	return applied
}

// fitPortExtensionPs fits the round-trip electrical delay from an Open (or Short)
// sweep of a pigtail attached to a SOL-calibrated port.
func fitPortExtensionPs(pts []Point) (delayPs, r2 float64, ok bool) {
	fs := make([]float64, 0, len(pts))
	phis := make([]float64, 0, len(pts))
	prev := 0.0
	for _, p := range pts {
		g := cplx{p.S11R, p.S11I}
		if g.abs() <= 0.5 {
			continue
		}
		ph := math.Atan2(g.I, g.R)
		if len(phis) > 0 {
			// Unwrap so |phi_i - phi_{i-1}| <= pi
			for ph-prev > math.Pi {
				ph -= 2 * math.Pi
			}
			for ph-prev < -math.Pi {
				ph += 2 * math.Pi
			}
		}
		prev = ph
		fs = append(fs, p.Freq)
		phis = append(phis, ph)
	}
	n := len(fs)
	if n < 15 {
		return 0, 0, false
	}
	var fbar, pbar float64
	for i := 0; i < n; i++ {
		fbar += fs[i]
		pbar += phis[i]
	}
	fbar /= float64(n)
	pbar /= float64(n)
	var sxx, sxy, syy float64
	for i := 0; i < n; i++ {
		df := fs[i] - fbar
		dp := phis[i] - pbar
		sxx += df * df
		sxy += df * dp
		syy += dp * dp
	}
	if sxx == 0 || syy == 0 {
		return 0, 0, false
	}
	m := sxy / sxx
	b := pbar - m*fbar
	var ssRes float64
	for i := 0; i < n; i++ {
		pred := m*fs[i] + b
		d := phis[i] - pred
		ssRes += d * d
	}
	r2 = 1 - ssRes/syy
	tau := -m / (4 * math.Pi)
	delayPs = tau * 1e12
	ok = r2 >= 0.90 && delayPs >= 0 && delayPs <= 20000 && !math.IsNaN(delayPs) && !math.IsInf(delayPs, 0)
	return delayPs, r2, ok
}

// thruAt linearly interpolates the Port 2 thru response at f.
// Frequencies outside the measured thru span return zero (left uncorrected).
func (c *Calibration) thruAt(f float64) cplx {
	if len(c.Thru) < 2 {
		return cplx{}
	}
	if f < c.Thru[0].F || f > c.Thru[len(c.Thru)-1].F {
		return cplx{}
	}
	i := sort.Search(len(c.Thru), func(i int) bool { return c.Thru[i].F >= f })
	if i == 0 {
		return c.Thru[0].T
	}
	a, b := c.Thru[i-1], c.Thru[i]
	t := 0.0
	if b.F > a.F {
		t = (f - a.F) / (b.F - a.F)
	}
	return cplx{a.T.R + (b.T.R-a.T.R)*t, a.T.I + (b.T.I-a.T.I)*t}
}
