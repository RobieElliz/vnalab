package main

import (
	"fmt"
	"time"
)

// logf writes a timestamped diagnostic line (the launcher keeps the console
// window open, so this doubles as a debug log for the user).
func logf(format string, args ...any) {
	fmt.Printf("  %s  %s\n", time.Now().Format("15:04:05"), fmt.Sprintf(format, args...))
}
