package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"time"
)

const version = "1.0.0"

func main() {
	port := flag.String("port", "", "serial port to use (default: auto-detect)")
	addr := flag.String("addr", "127.0.0.1:8735", "listen address")
	noBrowser := flag.Bool("no-browser", false, "do not open a browser window")
	flag.Parse()

	app := NewApp()

	ln, url, err := listenWithFallback(*addr)
	if err != nil {
		log.Fatalf("cannot listen on %s: %v", *addr, err)
	}

	fmt.Printf(`
  VNA Lab v%s  -  NanoVNA V2 Companion & RF Antenna Workbench
  By Robie Elliz Tizon (https://github.com/RobieElliz)
  --------------------------------------------------------------
  UI       : %s
  Device   : %s
  Close this window to stop the app.
`, version, url, *port)

	go func() {
		time.Sleep(150 * time.Millisecond)
		if err := app.connect(*port); err != nil {
			fmt.Printf("  device   : not found (%v)\n", err)
			app.broadcast(map[string]any{"type": "connectError", "error": err.Error()})
			return
		}
		app.mu.Lock()
		info := app.dev.info
		app.mu.Unlock()
		app.warmUp()
		fmt.Printf("  device   : %s  board rev %d  fw %s\n",
			info.Port, info.BoardRev, info.FWVersion)
		app.broadcast(map[string]any{"type": "connected", "info": info})
	}()

	go app.liveLoop()

	if !*noBrowser {
		go func() {
			time.Sleep(300 * time.Millisecond)
			openBrowser(url)
		}()
	}

	srv := &http.Server{Handler: app.Routes()}
	if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

// listenWithFallback walks forward from the requested port if it is taken.
func listenWithFallback(addr string) (net.Listener, string, error) {
	host, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, "", err
	}
	startPort := 8735
	fmt.Sscanf(portStr, "%d", &startPort)
	for p := startPort; p < startPort+20; p++ {
		a := fmt.Sprintf("%s:%d", host, p)
		if ln, err := net.Listen("tcp", a); err == nil {
			return ln, "http://" + a + "/", nil
		}
	}
	return nil, "", fmt.Errorf("no free port in %d..%d", startPort, startPort+19)
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}
