//go:build windows

package main

import "go.bug.st/serial/enumerator"

// detailedPorts asks SetupAPI for port metadata so USB CDC devices can be
// ranked ahead of motherboard and Bluetooth COM ports.
func detailedPorts() []portInfo {
	list, err := enumerator.GetDetailedPortsList()
	if err != nil {
		return nil
	}
	out := make([]portInfo, 0, len(list))
	for _, p := range list {
		out = append(out, portInfo{
			Name:    p.Name,
			VID:     p.VID,
			PID:     p.PID,
			USB:     p.IsUSB,
			Product: p.Product,
		})
	}
	return out
}

func usbGlobs() []string { return nil }
