package main

import (
	"math"
	"testing"
)

func TestPortExtensionFitAndApply(t *testing.T) {
	const f0, f1 = 100e6, 2.2e9
	const n = 101
	pts := make([]Point, n)
	tau := 250e-12
	for i := 0; i < n; i++ {
		f := f0 + (f1-f0)*float64(i)/float64(n-1)
		theta := -4 * math.Pi * f * tau
		pts[i] = Point{Freq: f, S11R: math.Cos(theta), S11I: math.Sin(theta)}
	}

	delayPs, r2, ok := fitPortExtensionPs(pts)
	if !ok {
		t.Fatalf("fitPortExtensionPs not ok (delayPs=%v, r2=%v)", delayPs, r2)
	}
	if math.Abs(delayPs-250.0) > 0.5 {
		t.Fatalf("delayPs = %.4f, want 250.0 ± 0.5", delayPs)
	}
	if r2 <= 0.9999 {
		t.Fatalf("r2 = %.8f, want > 0.9999", r2)
	}

	applyPortExt(pts, 250.0)
	worst := 0.0
	for i, p := range pts {
		er := math.Abs(p.S11R - 1.0)
		ei := math.Abs(p.S11I)
		if er > worst {
			worst = er
		}
		if ei > worst {
			worst = ei
		}
		if er > 1e-6 || ei > 1e-6 {
			t.Fatalf("point %d not restored: S11=%.9f%+.9fj", i, p.S11R, p.S11I)
		}
	}
	t.Logf("fit delay=%.4f ps r2=%.8f max residual=%.3e", delayPs, r2, worst)
}

func TestThruCalibration(t *testing.T) {
	ang := 30 * math.Pi / 180
	thru := cplx{0.5 * math.Cos(ang), 0.5 * math.Sin(ang)}
	raw := cplx{0.25 * math.Cos(ang), 0.25 * math.Sin(ang)}
	cal := &Calibration{
		Name: "Thru Test",
		Thru: []thruTerm{
			{F: 100e6, T: thru},
			{F: 500e6, T: thru},
		},
	}
	pts := []Point{{Freq: 300e6, S21R: raw.R, S21I: raw.I}}
	cal.Apply(pts)
	got := math.Hypot(pts[0].S21R, pts[0].S21I)
	if math.Abs(got-0.5) > 1e-9 {
		t.Fatalf("calibrated |S21| = %.9f, want 0.5", got)
	}
	db := 20 * math.Log10(got)
	if math.Abs(db-(-6.0206)) > 1e-3 {
		t.Fatalf("calibrated S21 = %.4f dB, want -6.02 dB", db)
	}
	t.Logf("calibrated |S21|=%.6f (%.3f dB)", got, db)
}

func TestNonIdealCalKitSolve(t *testing.T) {
	kit := calKitPreset("nanovna_sma")
	freqs := []float64{2.4e9, 4.0e9}
	e00 := cplx{0.05, -0.03}
	e11 := cplx{-0.08, 0.06}
	e101 := cplx{0.88, 0.12}
	one := cplx{1, 0}

	forward := func(gamma cplx) cplx {
		return e00.add(e101.mul(gamma).div(one.sub(e11.mul(gamma))))
	}

	var openPts, shortPts, loadPts, dutPts []Point
	dutTrue := cplx{0.2, 0.0} // 75 ohm resistive DUT
	for _, f := range freqs {
		mo := forward(gammaOpen(f, kit))
		ms := forward(gammaShort(f, kit))
		ml := forward(cplx{0, 0})
		md := forward(dutTrue)
		openPts = append(openPts, Point{Freq: f, S11R: mo.R, S11I: mo.I})
		shortPts = append(shortPts, Point{Freq: f, S11R: ms.R, S11I: ms.I})
		loadPts = append(loadPts, Point{Freq: f, S11R: ml.R, S11I: ml.I})
		dutPts = append(dutPts, Point{Freq: f, S11R: md.R, S11I: md.I})
	}

	cal := buildCalWithKit(openPts, shortPts, loadPts, kit)
	if cal == nil {
		t.Fatal("buildCalWithKit returned nil")
	}
	cal.Apply(dutPts)
	for i, p := range dutPts {
		if math.Abs(p.S11R-dutTrue.R) > 1e-5 || math.Abs(p.S11I-dutTrue.I) > 1e-5 {
			t.Fatalf("freq %.1f GHz: got (%.6f, %.6f), want (0.2, 0)", p.Freq/1e9, p.S11R, p.S11I)
		}
		t.Logf("freq %.1f GHz restored DUT Gamma=(%.6f, %.6f)", freqs[i]/1e9, p.S11R, p.S11I)
	}
}
