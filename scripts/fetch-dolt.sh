#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="${ROOT_DIR}/src-tauri/binaries"
mkdir -p "$BIN_DIR"

TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  case "${OS}:${ARCH}" in
    Linux:x86_64)   TARGET="x86_64-unknown-linux-gnu" ;;
    Linux:aarch64)  TARGET="aarch64-unknown-linux-gnu" ;;
    Darwin:arm64)   TARGET="aarch64-apple-darwin" ;;
    Darwin:x86_64)  TARGET="x86_64-apple-darwin" ;;
    MINGW*:x86_64|MSYS*:x86_64|CYGWIN*:x86_64) TARGET="x86_64-pc-windows-msvc" ;;
    *) echo "Unsupported host ${OS}:${ARCH}; pass Rust target triple as $1" >&2; exit 1 ;;
  esac
fi

case "$TARGET" in
  x86_64-unknown-linux-gnu)
    ASSET="dolt-linux-amd64.tar.gz"
    INNER="dolt-linux-amd64/bin/dolt"
    OUT="dolt-${TARGET}"
    ;;
  aarch64-unknown-linux-gnu)
    ASSET="dolt-linux-arm64.tar.gz"
    INNER="dolt-linux-arm64/bin/dolt"
    OUT="dolt-${TARGET}"
    ;;
  aarch64-apple-darwin)
    ASSET="dolt-darwin-arm64.tar.gz"
    INNER="dolt-darwin-arm64/bin/dolt"
    OUT="dolt-${TARGET}"
    ;;
  x86_64-apple-darwin)
    ASSET="dolt-darwin-amd64.tar.gz"
    INNER="dolt-darwin-amd64/bin/dolt"
    OUT="dolt-${TARGET}"
    ;;
  x86_64-pc-windows-msvc)
    ASSET="dolt-windows-amd64.zip"
    INNER="dolt-windows-amd64/bin/dolt.exe"
    OUT="dolt-${TARGET}.exe"
    ;;
  *)
    echo "Unsupported target triple: $TARGET" >&2
    exit 1
    ;;
esac

URL="https://github.com/dolthub/dolt/releases/latest/download/${ASSET}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Downloading ${URL}..."
curl -fsSL "$URL" -o "${TMP_DIR}/${ASSET}"

if [[ "$ASSET" == *.tar.gz ]]; then
  tar -xzf "${TMP_DIR}/${ASSET}" -C "$TMP_DIR"
else
  unzip -q "${TMP_DIR}/${ASSET}" -d "$TMP_DIR"
fi

cp "${TMP_DIR}/${INNER}" "${BIN_DIR}/${OUT}"
chmod +x "${BIN_DIR}/${OUT}"
echo "Saved ${BIN_DIR}/${OUT}"
