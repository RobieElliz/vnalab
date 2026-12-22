package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Fingerprint stores a labeled, log-resampled antenna S11 + group delay vector
// for shift-invariant cosine similarity matching ("Teach VNA Lab This Antenna").
type Fingerprint struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Category  string    `json:"category"`
	SubId     string    `json:"subId,omitempty"`
	Notes     string    `json:"notes,omitempty"`
	CreatedAt string    `json:"createdAt"`
	StartHz   float64   `json:"startHz"`
	StopHz    float64   `json:"stopHz"`
	PrimaryHz float64   `json:"primaryHz"`
	PrimaryDb float64   `json:"primaryDb"`
	Vector    []float64 `json:"vector"`
	GDVector  []float64 `json:"gdVector,omitempty"`
}

var fpMu sync.Mutex

func fingerprintsPath() string {
	return filepath.Join(calDir(), "fingerprints.json")
}

func loadFingerprintsFrom(path string) ([]Fingerprint, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return []Fingerprint{}, nil
		}
		return nil, err
	}
	var list []Fingerprint
	if err := json.Unmarshal(b, &list); err != nil {
		return nil, err
	}
	if list == nil {
		list = []Fingerprint{}
	}
	return list, nil
}

func saveFingerprintsTo(path string, list []Fingerprint) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if list == nil {
		list = []Fingerprint{}
	}
	b, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}

func loadFingerprints() []Fingerprint {
	fpMu.Lock()
	defer fpMu.Unlock()
	list, err := loadFingerprintsFrom(fingerprintsPath())
	if err != nil {
		return []Fingerprint{}
	}
	return list
}

func addFingerprintTo(path string, fp Fingerprint) (Fingerprint, []Fingerprint, error) {
	fpMu.Lock()
	defer fpMu.Unlock()
	fp.Name = strings.TrimSpace(fp.Name)
	if fp.Name == "" {
		return fp, nil, errors.New("fingerprint name is required")
	}
	if len(fp.Vector) < 16 {
		return fp, nil, errors.New("fingerprint vector must have at least 16 bins")
	}
	if fp.Category == "" {
		fp.Category = "custom"
	}
	if fp.ID == "" {
		fp.ID = fmt.Sprintf("%s-%d", sanitizeProfileSlug(fp.Name), time.Now().UnixMilli())
	}
	if fp.CreatedAt == "" {
		fp.CreatedAt = time.Now().Format("2006-01-02 15:04")
	}
	list, err := loadFingerprintsFrom(path)
	if err != nil {
		return fp, nil, err
	}
	replaced := false
	for i := range list {
		if list[i].ID == fp.ID {
			list[i] = fp
			replaced = true
			break
		}
	}
	if !replaced {
		list = append([]Fingerprint{fp}, list...)
	}
	if err := saveFingerprintsTo(path, list); err != nil {
		return fp, nil, err
	}
	return fp, list, nil
}

func deleteFingerprintFrom(path string, id string) ([]Fingerprint, error) {
	fpMu.Lock()
	defer fpMu.Unlock()
	list, err := loadFingerprintsFrom(path)
	if err != nil {
		return nil, err
	}
	out := make([]Fingerprint, 0, len(list))
	for _, item := range list {
		if item.ID != id {
			out = append(out, item)
		}
	}
	if err := saveFingerprintsTo(path, out); err != nil {
		return nil, err
	}
	return out, nil
}

func addFingerprint(fp Fingerprint) (Fingerprint, []Fingerprint, error) {
	return addFingerprintTo(fingerprintsPath(), fp)
}

func deleteFingerprint(id string) ([]Fingerprint, error) {
	return deleteFingerprintFrom(fingerprintsPath(), id)
}
