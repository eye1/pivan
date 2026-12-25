#!/bin/bash
set -euo pipefail

NODE_VERSION="22.24.0"
NODE_ARCHIVE="node-v${NODE_VERSION}-darwin-arm64.tar.gz"
NODE_SHA256="3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b"
NODE_BASE_URL="${PIVAN_NODE_DIST_URL:-https://nodejs.org/dist/v${NODE_VERSION}}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
DEST="$REPO_ROOT/src-tauri/bundled-node"
CACHE="${PIVAN_NODE_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/pivan/node}"
STAMP="$DEST/.pivan-node-version"

sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }

if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "Bundled Node ${NODE_VERSION} is published for macOS arm64 only; build on Apple Silicon." >&2
  exit 1
fi

if [ -x "$DEST/bin/node" ] && [ -f "$DEST/LICENSE" ] && [ "$(cat "$STAMP" 2>/dev/null || true)" = "$NODE_VERSION $NODE_SHA256" ] \
  && [ "$("$DEST/bin/node" --version 2>/dev/null || true)" = "v${NODE_VERSION}" ]; then
  echo "Bundled Node v${NODE_VERSION} already prepared at $DEST/bin/node"
  exit 0
fi

mkdir -p "$CACHE"
ARCHIVE="$CACHE/$NODE_ARCHIVE"
if [ ! -f "$ARCHIVE" ] || [ "$(sha256_of "$ARCHIVE")" != "$NODE_SHA256" ]; then
  rm -f "$ARCHIVE"
  PARTIAL="$(mktemp "$CACHE/download.XXXXXX")"
  trap 'rm -f "$PARTIAL"' EXIT
  echo "Downloading $NODE_BASE_URL/$NODE_ARCHIVE"
  curl -fsSL --retry 3 --max-time 300 -o "$PARTIAL" "$NODE_BASE_URL/$NODE_ARCHIVE"
  actual="$(sha256_of "$PARTIAL")"
  if [ "$actual" != "$NODE_SHA256" ]; then
    echo "Bundled Node checksum mismatch for $NODE_ARCHIVE: expected $NODE_SHA256, got $actual" >&2
    exit 1
  fi
  mv "$PARTIAL" "$ARCHIVE"
  trap - EXIT
fi

STAGE="$(mktemp -d "$CACHE/extract.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
tar -xzf "$ARCHIVE" -C "$STAGE" "node-v${NODE_VERSION}-darwin-arm64/bin/node" "node-v${NODE_VERSION}-darwin-arm64/LICENSE"
SRC="$STAGE/node-v${NODE_VERSION}-darwin-arm64"
[ "$("$SRC/bin/node" --version)" = "v${NODE_VERSION}" ] || { echo "Extracted Node reports an unexpected version" >&2; exit 1; }

rm -rf "${DEST:?}/bin" "$DEST/LICENSE" "$STAMP"
mkdir -p "$DEST/bin"
cp "$SRC/bin/node" "$DEST/bin/node"
cp "$SRC/LICENSE" "$DEST/LICENSE"
chmod 755 "$DEST/bin/node"
printf '%s %s' "$NODE_VERSION" "$NODE_SHA256" > "$STAMP"
echo "Bundled Node v${NODE_VERSION} ready at $DEST/bin/node (sha256 verified)"
