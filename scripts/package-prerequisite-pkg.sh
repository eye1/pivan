#!/bin/bash
# Build the Pivan prerequisite setup PKG.
#
# The PKG installs an auditable setup helper and runs it from postinstall. The
# helper detects/installs or defers Git, gh, Node/npm, and Python 3 without
# writing secrets or auth state. Pi is detected read-only; GUI RPC uses Pivan's
# bundled Pi by default and system Pi is never installed by this setup.
set -euo pipefail

cd "$(dirname "$0")/.."

OUTPUT_DIR="src-tauri/target/release/bundle/pkg"
VERSION_OVERRIDE=""
IDENTIFIER="com.pivan.prerequisites"
PKG_PATH=""
SIGN_IDENTITY="${PIVAN_INSTALLER_SIGN_IDENTITY:-}"
NO_SIGN=0
DRY_RUN=0
PRINT_CONFIG=0
TMP_ROOT="tmp/prerequisite-pkg"
ARCH_LABEL=""

usage() {
  cat <<'USAGE'
Usage: scripts/package-prerequisite-pkg.sh [options]

Build a macOS installer PKG that runs Pivan's explicit prerequisite setup
helper for Git, gh, Node/npm, Python 3, and Pi.

Options:
  --version VERSION       Package version metadata (defaults to package.json version)
  --output-dir DIR        Output directory (default: src-tauri/target/release/bundle/pkg)
  --pkg-path PATH         Exact output PKG path (overrides --output-dir naming)
  --identifier ID         Installer package identifier
  --sign IDENTITY         Sign the installer package with a Developer ID Installer identity
  --no-sign               Build an unsigned local PKG
  --dry-run               Print config, check local packaging tools, and run setup dry-run
  --print-config          Print resolved config and exit
  -h, --help              Show help

Examples:
  scripts/package-prerequisite-pkg.sh --dry-run
  scripts/package-prerequisite-pkg.sh --no-sign
  PIVAN_INSTALLER_SIGN_IDENTITY="Developer ID Installer: Example (TEAMID)" \
    scripts/package-prerequisite-pkg.sh

Notes:
  - The PKG does not notarize, publish, upload, or create GitHub releases.
  - Public no-warning distribution still requires Developer ID Installer signing
    plus Apple notarization/stapling through a release task.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      if [ $# -lt 2 ]; then echo "--version requires a value" >&2; exit 2; fi
      VERSION_OVERRIDE="$2"
      shift 2
      ;;
    --output-dir)
      if [ $# -lt 2 ]; then echo "--output-dir requires a value" >&2; exit 2; fi
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --pkg-path)
      if [ $# -lt 2 ]; then echo "--pkg-path requires a value" >&2; exit 2; fi
      PKG_PATH="$2"
      shift 2
      ;;
    --identifier)
      if [ $# -lt 2 ]; then echo "--identifier requires a value" >&2; exit 2; fi
      IDENTIFIER="$2"
      shift 2
      ;;
    --sign)
      if [ $# -lt 2 ]; then echo "--sign requires a value" >&2; exit 2; fi
      SIGN_IDENTITY="$2"
      NO_SIGN=0
      shift 2
      ;;
    --no-sign)
      SIGN_IDENTITY=""
      NO_SIGN=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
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

current_version() {
  node -p "require('./package.json').version"
}

if [ -z "$ARCH_LABEL" ]; then
  case "$(uname -m)" in
    arm64) ARCH_LABEL="aarch64" ;;
    x86_64) ARCH_LABEL="x64" ;;
    *) ARCH_LABEL="$(uname -m)" ;;
  esac
fi

SOURCE_VERSION="$(current_version)"
EFFECTIVE_VERSION="${VERSION_OVERRIDE:-$SOURCE_VERSION}"
if [ -z "$PKG_PATH" ]; then
  PKG_PATH="$OUTPUT_DIR/Pivan.Prerequisites_${EFFECTIVE_VERSION}_${ARCH_LABEL}.pkg"
fi

print_config() {
  echo "source_version=$SOURCE_VERSION"
  echo "effective_version=$EFFECTIVE_VERSION"
  echo "identifier=$IDENTIFIER"
  echo "output_dir=$OUTPUT_DIR"
  echo "pkg_path=$PKG_PATH"
  echo "sign_identity=${SIGN_IDENTITY:-<none>}"
  echo "no_sign=$NO_SIGN"
  echo "arch_label=$ARCH_LABEL"
  echo "setup_script=scripts/pivan_prereq_setup.sh"
}

check_tools() {
  local missing=0
  for tool in node bash shasum pkgbuild pkgutil; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "❌ missing required tool: $tool" >&2
      missing=1
    fi
  done
  if [ "$missing" -ne 0 ]; then
    exit 1
  fi
}

if [ "$PRINT_CONFIG" -eq 1 ]; then
  print_config
  exit 0
fi

check_tools

if [ "$DRY_RUN" -eq 1 ]; then
  print_config
  echo ""
  scripts/pivan_prereq_setup.sh --dry-run
  echo ""
  echo "✅ dry-run checks passed; would create: $PKG_PATH"
  exit 0
fi

PAYLOAD_ROOT="$TMP_ROOT/payload"
INSTALL_DIR="$PAYLOAD_ROOT/Library/Pivan/prerequisites"
SCRIPTS_DIR="$TMP_ROOT/scripts"
PREINSTALL="$SCRIPTS_DIR/preinstall"
POSTINSTALL="$SCRIPTS_DIR/postinstall"

rm -rf "$TMP_ROOT"
mkdir -p "$INSTALL_DIR" "$SCRIPTS_DIR" "$(dirname "$PKG_PATH")"
cp scripts/pivan_managed_layout.sh "$INSTALL_DIR/pivan_managed_layout.sh"
cp scripts/pivan_git_tools_setup.sh tools/pivan-harness/managed_tools.py "$INSTALL_DIR/"
cp scripts/pivan_git_tools_setup.sh tools/pivan-harness/managed_tools.py "$SCRIPTS_DIR/"
cp scripts/pivan_prereq_setup.sh scripts/pivan_managed_layout.sh scripts/pivan-python-requirements.txt "$SCRIPTS_DIR/"
chmod 0755 "$SCRIPTS_DIR/pivan_prereq_setup.sh"
cp scripts/pivan_prereq_setup.sh "$INSTALL_DIR/pivan_prereq_setup.sh"
cp scripts/pivan-python-requirements.txt "$INSTALL_DIR/pivan-python-requirements.txt"
chmod 0644 "$INSTALL_DIR/pivan-python-requirements.txt"
chmod 0755 "$INSTALL_DIR/pivan_prereq_setup.sh"

cat >"$PREINSTALL" <<'PREINSTALL'
#!/bin/bash
set -e
[ "${3:-/}" = / ] || { echo 'Pivan requires installation on the startup volume.' >&2; exit 1; }
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
source "$SCRIPT_DIR/pivan_managed_layout.sh"
pivan_prepare_install_layout /Library/Pivan
PREINSTALL
chmod 0755 "$PREINSTALL"

cat >"$POSTINSTALL" <<'POSTINSTALL'
#!/bin/bash
set -e
[ "${3:-/}" = / ] || { echo 'Pivan requires installation on the startup volume.' >&2; exit 1; }
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
source "$SCRIPT_DIR/pivan_managed_layout.sh"
pivan_prepare_install_layout /Library/Pivan
LOG_PATH="/var/log/pivan-prerequisites.log"
# Execute trusted package-archive inputs, never legacy installed helpers.
SETUP_SCRIPT="$SCRIPT_DIR/pivan_prereq_setup.sh"
if [ ! -x "$SETUP_SCRIPT" ]; then
  echo "Pivan prerequisite setup script missing: $SETUP_SCRIPT" >&2
  exit 1
fi
"$SETUP_SCRIPT" --install --log "$LOG_PATH"
echo "Pivan prerequisite setup log: $LOG_PATH"
echo "GUI RPC uses Pivan's bundled Pi by default. Install Pi manually with curl -fsSL https://pi.dev/install.sh | sh if you need the terminal command for development."
POSTINSTALL
chmod 0755 "$POSTINSTALL"

PKGBUILD_ARGS=(
  --root "$PAYLOAD_ROOT"
  --scripts "$SCRIPTS_DIR"
  --identifier "$IDENTIFIER"
  --version "$EFFECTIVE_VERSION"
  --install-location "/"
  --ownership recommended
)
if [ "$NO_SIGN" -eq 1 ] || [ -z "$SIGN_IDENTITY" ]; then
  echo "📦 Building unsigned Pivan prerequisite PKG..."
  pkgbuild "${PKGBUILD_ARGS[@]}" "$PKG_PATH"
else
  echo "📦 Building signed Pivan prerequisite PKG with: $SIGN_IDENTITY"
  pkgbuild "${PKGBUILD_ARGS[@]}" --sign "$SIGN_IDENTITY" "$PKG_PATH"
fi

if [ ! -f "$PKG_PATH" ]; then
  echo "❌ package missing after build: $PKG_PATH" >&2
  exit 1
fi

SIGNATURE_SUMMARY="$(pkgutil --check-signature "$PKG_PATH" 2>&1 || true)"
SHA256="$(shasum -a 256 "$PKG_PATH" | awk '{print $1}')"

cat <<EOF
✅ Pivan prerequisite PKG packaged
artifact: $PKG_PATH
version:  $EFFECTIVE_VERSION
sha256:   $SHA256

Signature summary:
$SIGNATURE_SUMMARY

Setup helper:
  /Library/Pivan/prerequisites/pivan_prereq_setup.sh
  postinstall log: /var/log/pivan-prerequisites.log

Caveat: this helper builds a local installer artifact only. It does not notarize,
publish, upload, create tags, or make a public distribution decision.
EOF
