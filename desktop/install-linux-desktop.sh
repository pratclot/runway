#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_PATH="$ROOT_DIR/src-tauri/target/release/runway-desktop"
ICON_SRC="$ROOT_DIR/src-tauri/icons/128x128.png"

if [ ! -x "$BIN_PATH" ]; then
  echo "Release binary not found at $BIN_PATH"
  echo "Build it first with: npm --prefix frontend run build && cargo build --release --manifest-path src-tauri/Cargo.toml"
  exit 1
fi

APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/128x128/apps"

mkdir -p "$APPS_DIR" "$ICON_DIR"
cp "$ICON_SRC" "$ICON_DIR/runway.png"

cat > "$APPS_DIR/runway.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Runway
Comment=Personal Liquid Assets, Credit Cards & Cashflow Calculator
Exec=env RUNWAY_ROOT="$ROOT_DIR" "$BIN_PATH"
Icon=runway
Terminal=false
Categories=Office;Finance;
StartupWMClass=runway-desktop
EOF

chmod +x "$APPS_DIR/runway.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

echo "Installed $APPS_DIR/runway.desktop"
