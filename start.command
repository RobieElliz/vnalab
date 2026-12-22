#!/bin/bash
# VNA Lab launcher for macOS. Double-click in Finder.
cd "$(dirname "$0")" || exit 1

case "$(uname -m)" in
  arm64) BIN=./vnalab-macos-arm64 ;;
  *)     BIN=./vnalab-macos-x64 ;;
esac

if [ ! -f "$BIN" ]; then
  for f in vnalab-macos-arm64 vnalab-macos-x64; do
    if [ -f "$f" ]; then BIN="./$f"; break; fi
  done
fi

if [ ! -f "$BIN" ]; then
  echo "No vnalab binary found next to this script."
  read -r -p "Press return to close."
  exit 1
fi

chmod +x "$BIN" 2>/dev/null
# downloaded zips get quarantined; clear it so Gatekeeper lets the binary run
xattr -d com.apple.quarantine "$BIN" 2>/dev/null
xattr -d com.apple.quarantine "$0" 2>/dev/null

echo "VNA Lab - close this window or press Ctrl+C to stop."
exec "$BIN" "$@"
