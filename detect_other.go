//go:build !windows

package main

import "runtime"

// detailedPorts is only implemented on Windows (SetupAPI). Elsewhere the
// device nodes are globbed by name instead.
func detailedPorts() []portInfo { return nil }

func usbGlobs() []string {
	if runtime.GOOS == "darwin" {
		return []string{
			"/dev/cu.usbmodem*",
			"/dev/tty.usbmodem*",
			"/dev/cu.usbserial*",
			"/dev/cu.wchusbserial*",
			"/dev/cu.SLAB_USBtoUART*",
		}
	}
	return []string{"/dev/ttyACM*", "/dev/ttyUSB*"}
}
