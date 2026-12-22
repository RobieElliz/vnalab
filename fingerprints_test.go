package main

import (
	"path/filepath"
	"testing"
)

func TestFingerprintsCRUD(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fingerprints.json")

	list, err := loadFingerprintsFrom(path)
	if err != nil {
		t.Fatalf("load empty: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("expected 0, got %d", len(list))
	}

	vec := make([]float64, 128)
	for i := range vec {
		vec[i] = -2.0
	}
	vec[64] = -20.5

	fp, list, err := addFingerprintTo(path, Fingerprint{
		Name:      "RAK 915 Fiberglass",
		Category:  "lora",
		SubId:     "lora_as923",
		PrimaryHz: 916.6e6,
		PrimaryDb: -20.5,
		Vector:    vec,
	})
	if err != nil {
		t.Fatalf("add: %v", err)
	}
	if fp.ID == "" || len(list) != 1 {
		t.Fatalf("unexpected add result id=%q len=%d", fp.ID, len(list))
	}

	loaded, err := loadFingerprintsFrom(path)
	if err != nil || len(loaded) != 1 || loaded[0].Name != "RAK 915 Fiberglass" {
		t.Fatalf("reload mismatch: err=%v loaded=%+v", err, loaded)
	}

	after, err := deleteFingerprintFrom(path, fp.ID)
	if err != nil {
		t.Fatalf("delete: %v", err)
	}
	if len(after) != 0 {
		t.Fatalf("expected 0 after delete, got %d", len(after))
	}
}
