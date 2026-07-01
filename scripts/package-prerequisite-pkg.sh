#!/bin/bash
# Build the RepoHub prerequisite setup PKG.
#
# The PKG installs an auditable setup helper and runs it from postinstall. The
# helper detects/installs or defers Git, gh, Node/npm, Python 3, and Pi without
# writing secrets or auth state. Pi setup creates a terminal-visible /usr/local/bin/pi
# wrapper when npm is ready and the command is missing from the user's login shell.
set -euo pipefail

cd "$(dirname "$0")/.."

OUTPUT_DIR="src-tauri/target/release/bundle/pkg"
VERSION_OVERRIDE=""
IDENTIFIER="com.spletnik.repohub-gui.prerequisites"
PKG_PATH=""
SIGN_IDENTITY="${REPOHUB_INSTALLER_SIGN_IDENTITY:-}"
NO_SIGN=0
DRY_RUN=0
PRINT_CONFIG=0
TMP_ROOT="tmp/prerequisite-pkg"
ARCH_LABEL=""

usage() {
  cat <<'USAGE'
Usage: scripts/package-prerequisite-pkg.sh [options]

Build a macOS installer PKG that runs RepoHub's explicit prerequisite setup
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
  REPOHUB_INSTALLER_SIGN_IDENTITY="Developer ID Installer: Example (TEAMID)" \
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
  PKG_PATH="$OUTPUT_DIR/RepoHub.Prerequisites_${EFFECTIVE_VERSION}_${ARCH_LABEL}.pkg"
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
  echo "setup_script=scripts/repohub_prereq_setup.sh"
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
  scripts/repohub_prereq_setup.sh --dry-run
  echo ""
  echo "✅ dry-run checks passed; would create: $PKG_PATH"
  exit 0
fi

PAYLOAD_ROOT="$TMP_ROOT/payload"
INSTALL_DIR="$PAYLOAD_ROOT/usr/local/share/repohub-gui-prerequisites"
SCRIPTS_DIR="$TMP_ROOT/scripts"
POSTINSTALL="$SCRIPTS_DIR/postinstall"

rm -rf "$TMP_ROOT"
mkdir -p "$INSTALL_DIR" "$SCRIPTS_DIR" "$(dirname "$PKG_PATH")"
cp scripts/repohub_prereq_setup.sh "$INSTALL_DIR/repohub_prereq_setup.sh"
chmod 0755 "$INSTALL_DIR/repohub_prereq_setup.sh"

cat >"$POSTINSTALL" <<'POSTINSTALL'
#!/bin/bash
set -e
LOG_PATH="/var/log/repohub-prerequisites.log"
SETUP_SCRIPT="/usr/local/share/repohub-gui-prerequisites/repohub_prereq_setup.sh"
if [ ! -x "$SETUP_SCRIPT" ]; then
  echo "RepoHub prerequisite setup script missing: $SETUP_SCRIPT" >&2
  exit 1
fi
"$SETUP_SCRIPT" --install --log "$LOG_PATH"
echo "RepoHub prerequisite setup log: $LOG_PATH"
echo "Open a new Terminal and run 'pi' to verify the terminal command before retrying RepoHub readiness checks."
POSTINSTALL
chmod 0755 "$POSTINSTALL"

PKGBUILD_ARGS=(
  --root "$PAYLOAD_ROOT"
  --scripts "$SCRIPTS_DIR"
  --identifier "$IDENTIFIER"
  --version "$EFFECTIVE_VERSION"
)
if [ "$NO_SIGN" -eq 1 ] || [ -z "$SIGN_IDENTITY" ]; then
  echo "📦 Building unsigned RepoHub prerequisite PKG..."
  pkgbuild "${PKGBUILD_ARGS[@]}" "$PKG_PATH"
else
  echo "📦 Building signed RepoHub prerequisite PKG with: $SIGN_IDENTITY"
  pkgbuild "${PKGBUILD_ARGS[@]}" --sign "$SIGN_IDENTITY" "$PKG_PATH"
fi

if [ ! -f "$PKG_PATH" ]; then
  echo "❌ package missing after build: $PKG_PATH" >&2
  exit 1
fi

SIGNATURE_SUMMARY="$(pkgutil --check-signature "$PKG_PATH" 2>&1 || true)"
SHA256="$(shasum -a 256 "$PKG_PATH" | awk '{print $1}')"

cat <<EOF
✅ RepoHub prerequisite PKG packaged
artifact: $PKG_PATH
version:  $EFFECTIVE_VERSION
sha256:   $SHA256

Signature summary:
$SIGNATURE_SUMMARY

Setup helper:
  /usr/local/share/repohub-gui-prerequisites/repohub_prereq_setup.sh
  postinstall log: /var/log/repohub-prerequisites.log

Caveat: this helper builds a local installer artifact only. It does not notarize,
publish, upload, create tags, or make a public distribution decision.
EOF
