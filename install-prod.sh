#!/bin/bash
# Install RepoHub GUI production build to a stable macOS app path.
#
# Why this exists:
# macOS Screen Recording permissions are tied to app/process identity. RepoHub GUI
# spawns Pi RPC as a child process, so Pi-driven screenshot smoke tests need the
# production app to live at a stable path and, ideally, be signed by a stable
# local codesign identity.
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="RepoHub GUI.app"
SOURCE_APP="src-tauri/target/release/bundle/macos/$APP_NAME"
DEFAULT_APP_DIR="$HOME/Applications"
DEST_APP="${REPOHUB_PROD_APP_PATH:-}"
APP_DIR="${REPOHUB_PROD_APP_DIR:-$DEFAULT_APP_DIR}"
SIGN_IDENTITY="${REPOHUB_CODESIGN_IDENTITY:-}"
SKIP_BUILD=0
NO_SIGN=0
PRINT_CONFIG=0

usage() {
  cat <<'USAGE'
Usage: ./install-prod.sh [options]

Build and install RepoHub GUI to a stable app path for production use and
macOS Screen Recording/TCC persistence.

Options:
  --skip-build          Reuse the existing target/release app bundle
  --app-dir DIR         Install as DIR/RepoHub GUI.app (default: ~/Applications)
  --app-path PATH       Install to an explicit .app path
  --sign IDENTITY       Codesign installed app with this identity
  --no-sign             Do not codesign; print a warning instead
  --print-config        Print resolved paths/options and exit
  -h, --help            Show this help

Environment:
  REPOHUB_PROD_APP_DIR          Default install directory
  REPOHUB_PROD_APP_PATH         Explicit installed .app path
  REPOHUB_CODESIGN_IDENTITY     Stable local codesign identity

Examples:
  ./install-prod.sh
  ./install-prod.sh --sign "Apple Development: Jane Doe (TEAMID)"
  REPOHUB_CODESIGN_IDENTITY="Apple Development: Jane Doe (TEAMID)" ./install-prod.sh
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

if [ "$SKIP_BUILD" -eq 0 ]; then
  ./build-prod.sh
fi

if [ ! -d "$SOURCE_APP" ]; then
  echo "❌ Production app bundle not found: $SOURCE_APP" >&2
  echo "   Run ./build-prod.sh first, or omit --skip-build." >&2
  exit 1
fi

mkdir -p "$APP_DIR"
TMP_APP="$APP_DIR/.RepoHub GUI.app.install.$$"
rm -rf "$TMP_APP"

cleanup() {
  rm -rf "$TMP_APP"
}
trap cleanup EXIT

echo "📦 Installing production app..."
echo "   Source: $SOURCE_APP"
echo "   Target: $DEST_APP"
cp -R "$SOURCE_APP" "$TMP_APP"

if [ "$NO_SIGN" -eq 1 ]; then
  echo "⚠️  Skipping codesign (--no-sign). Screen Recording permission may not persist across rebuilds."
elif [ -n "$SIGN_IDENTITY" ]; then
  if ! command -v codesign >/dev/null 2>&1; then
    echo "❌ codesign not found; cannot sign with identity: $SIGN_IDENTITY" >&2
    exit 1
  fi
  echo "🔏 Signing installed app with: $SIGN_IDENTITY"
  codesign --force --deep --options runtime --sign "$SIGN_IDENTITY" "$TMP_APP"
  codesign --verify --deep --strict "$TMP_APP"
else
  echo "⚠️  No REPOHUB_CODESIGN_IDENTITY / --sign provided."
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
echo "1. Launch the stable app path: ./launch-prod.sh"
echo "2. If this is the first install, or if screenshot capture actually fails, verify Screen Recording includes 'RepoHub GUI' in macOS Settings → Privacy & Security."
echo "3. If diagnostics show the same stable app path, bundle id, and TeamIdentifier as an already-allowed app, do not ask the operator to re-add it just because the app was rebuilt."
echo "4. For bridge smoke: REPOHUB_PROD_APP_PATH=\"$DEST_APP\" scripts/launch_prod_smoke_bridge.sh"
