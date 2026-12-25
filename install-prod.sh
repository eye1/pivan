#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="Pivan.app"
SOURCE_APP="src-tauri/target/release/bundle/macos/$APP_NAME"
DEFAULT_APP_DIR="$HOME/Applications"
DEST_APP="${PIVAN_PROD_APP_PATH:-}"
APP_DIR="${PIVAN_PROD_APP_DIR:-$DEFAULT_APP_DIR}"
SIGN_IDENTITY="${PIVAN_CODESIGN_IDENTITY:-}"
SIGNING_TIMEOUT_SECONDS=300
SKIP_BUILD=0
NO_SIGN=0
PRINT_CONFIG=0

usage() {
  cat <<'USAGE'
Usage: ./install-prod.sh [options]

Build and install Pivan to a stable app path for production use and
macOS Screen Recording/TCC persistence.

Options:
  --skip-build          Reuse the existing target/release app bundle
  --app-dir DIR         Install as DIR/Pivan.app (default: ~/Applications)
  --app-path PATH       Install to an explicit .app path
  --sign IDENTITY       Codesign installed app with this identity
  --no-sign             Do not codesign; print a warning instead
  --print-config        Print resolved paths/options and exit
  -h, --help            Show this help

Environment:
  PIVAN_PROD_APP_DIR          Default install directory
  PIVAN_PROD_APP_PATH         Explicit installed .app path
  PIVAN_CODESIGN_IDENTITY     Stable local codesign identity

Examples:
  ./install-prod.sh
  ./install-prod.sh --sign "Apple Development: Jane Doe (TEAMID)"
  PIVAN_CODESIGN_IDENTITY="Apple Development: Jane Doe (TEAMID)" ./install-prod.sh
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --app-dir)
      if [ $# -lt 2 ]; then echo "--app-dir requires a value" >&2; exit 2; fi
      APP_DIR="$2"
      DEST_APP=""
      shift 2
      ;;
    --app-path)
      if [ $# -lt 2 ]; then echo "--app-path requires a value" >&2; exit 2; fi
      DEST_APP="$2"
      shift 2
      ;;
    --sign)
      if [ $# -lt 2 ]; then echo "--sign requires a value" >&2; exit 2; fi
      SIGN_IDENTITY="$2"
      NO_SIGN=0
      shift 2
      ;;
    --no-sign)
      NO_SIGN=1
      SIGN_IDENTITY=""
      shift
      ;;
    --print-config)
      PRINT_CONFIG=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [ -z "$DEST_APP" ]; then
  DEST_APP="$APP_DIR/$APP_NAME"
else
  APP_DIR=$(dirname "$DEST_APP")
fi

print_config() {
  echo "source_app=$SOURCE_APP"
  echo "dest_app=$DEST_APP"
  echo "app_dir=$APP_DIR"
  echo "skip_build=$SKIP_BUILD"
  echo "sign_identity=${SIGN_IDENTITY:-<none>}"
  echo "no_sign=$NO_SIGN"
}

if [ "$PRINT_CONFIG" -eq 1 ]; then
  print_config
  exit 0
fi

git_sha=$(git rev-parse --verify HEAD 2>/dev/null || true)
git_dirty=unknown
source_git_sha="unknown"
if [ -n "$git_sha" ]; then
  if [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
    git_dirty=yes
    source_git_sha="$git_sha-dirty"
  else
    git_dirty=no
    source_git_sha="$git_sha"
  fi
fi

echo "🧭 Checkout source identity: git_sha=$source_git_sha dirty=$git_dirty"
if [ "$SKIP_BUILD" -eq 0 ]; then
  ./build-prod.sh
else
  echo "⚠️  --skip-build selected; checkout source identity may not match the existing target app bundle."
fi

if [ ! -d "$SOURCE_APP" ]; then
  echo "❌ Production app bundle not found: $SOURCE_APP" >&2
  echo "   Run ./build-prod.sh first, or omit --skip-build." >&2
  exit 1
fi

mkdir -p "$APP_DIR"
TMP_APP="$APP_DIR/.Pivan.app.install.$$"
rm -rf "$TMP_APP"

cleanup() {
  rm -rf "$TMP_APP"
}
trap cleanup EXIT

echo "📦 Installing production app..."
echo "   Source: $SOURCE_APP"
echo "   Target: $DEST_APP"
cp -R "$SOURCE_APP" "$TMP_APP"

sign_with_timeout() {
  local step="$1"
  shift
  "${PIVAN_HARNESS_PYTHON:-python3}" -c '
import subprocess
import sys

seconds, step, *args = sys.argv[1:]
try:
    status = subprocess.call(["codesign", *args], timeout=int(seconds))
except subprocess.TimeoutExpired:
    print(
        f"Signing the {step} stopped after five minutes. A macOS Keychain prompt is the likely reason. "
        "Only the operator must answer it (preferably Always Allow), then run the same command again. "
        "If no prompt is on screen, rerun while at the Mac with the operator, who must answer it when it appears.",
        file=sys.stderr, flush=True,
    )
    try:
        subprocess.run(
            ["pivan-harness", "notify", "--stdin"],
            input=f"Signing the {step} stopped. Answer the macOS Keychain prompt and run signing again.",
            text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired):
        pass
    sys.exit(124)
sys.exit(status if status >= 0 else 128 - status)
' "$SIGNING_TIMEOUT_SECONDS" "$step" "$@"
}

if [ "$NO_SIGN" -eq 1 ]; then
  echo "⚠️  Skipping codesign (--no-sign). Screen Recording permission may not persist across rebuilds."
elif [ -n "$SIGN_IDENTITY" ]; then
  if ! command -v codesign >/dev/null 2>&1; then
    echo "❌ codesign not found; cannot sign with identity: $SIGN_IDENTITY" >&2
    exit 1
  fi
  echo "🔏 Signing installed app with: $SIGN_IDENTITY"
  BUNDLED_NODE="$TMP_APP/Contents/Resources/bundled-node/bin/node"
  if [ ! -x "$BUNDLED_NODE" ]; then
    echo "❌ bundled Node missing from the app bundle: $BUNDLED_NODE" >&2
    exit 1
  fi
  printf '%s' 'Pivan is signing the app. Approve the macOS Keychain prompt if it appears.' |
    pivan-harness notify --stdin >/dev/null 2>&1 &
  sign_with_timeout "bundled Node" --force --options runtime --entitlements "$(pwd -P)/src-tauri/entitlements/bundled-node.entitlements.plist" --sign "$SIGN_IDENTITY" "$BUNDLED_NODE"
  sign_with_timeout "Pivan app" --force --deep --options runtime --sign "$SIGN_IDENTITY" "$TMP_APP"
  codesign --verify --deep --strict "$TMP_APP"
else
  echo "⚠️  No PIVAN_CODESIGN_IDENTITY / --sign provided."
  echo "   The app will install, but macOS Screen Recording permission may not survive rebuilds."
  echo "   Find local identities with: security find-identity -v -p codesigning"
fi

if command -v xattr >/dev/null 2>&1; then
  xattr -dr com.apple.quarantine "$TMP_APP" 2>/dev/null || true
fi

rm -rf "$DEST_APP"
mv "$TMP_APP" "$DEST_APP"
trap - EXIT

if command -v codesign >/dev/null 2>&1; then
  echo "🔎 Installed code signature:"
  codesign -dv "$DEST_APP" 2>&1 | sed 's/^/   /' || true
fi

if [ -x "scripts/prod_app_identity.sh" ]; then
  echo ""
  scripts/prod_app_identity.sh --app "$DEST_APP"
fi

echo "✅ Installed: $DEST_APP"
echo ""
echo "Next steps for production-owned screenshot smoke tests:"
echo "1. Verify the installed identity: scripts/prod_app_identity.sh --app \"$DEST_APP\""
echo "2. Launch the installed app from a configured workspace with: PIVAN_PROD_APP_PATH=\"$DEST_APP\" ./launch-prod.sh"
echo "3. Capture from the production capture-only bridge with: scripts/capture_app_window.sh /path/to/screenshot.png"
