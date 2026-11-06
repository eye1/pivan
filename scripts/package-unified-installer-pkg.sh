#!/bin/bash
# Build the one-step Pivan macOS installer PKG.
#
# The unified installer installs Pivan.app and then runs the same audited
# prerequisite setup helper used by the lower-level prerequisite support PKG.
set -euo pipefail

cd "$(dirname "$0")/.."

APP_NAME="Pivan.app"
DEFAULT_OUTPUT_DIR="src-tauri/target/release/bundle/pkg"
OUTPUT_DIR="$DEFAULT_OUTPUT_DIR"
VERSION_OVERRIDE=""
PERSIST_VERSION=0
IDENTIFIER="com.pivan.installer"
PKG_PATH=""
APP_INSTALL_DIR="/Applications"
HARNESS_SOURCE="tools/pivan-harness"
HARNESS_INSTALL_DIR="/Library/Pivan/harness"
HARNESS_PYTHON="/Library/Pivan/python/bin/python3"
HARNESS_LAUNCHER="/usr/local/bin/pivan-harness"
APP_SIGN_IDENTITY="${PIVAN_CODESIGN_IDENTITY:-}"
INSTALLER_SIGN_IDENTITY="${PIVAN_INSTALLER_SIGN_IDENTITY:-}"
NO_SIGN=0
UNSIGNED_INSTALLER=0
EXPLICIT_INSTALLER_SIGN=0
EXPLICIT_NO_SIGN=0
SKIP_BUILD=0
DRY_RUN=0
PRINT_CONFIG=0
TMP_ROOT="tmp/unified-installer-pkg"
ARCH_LABEL=""

usage() {
  cat <<'USAGE'
Usage: scripts/package-unified-installer-pkg.sh [options]

Build one operator-facing macOS installer PKG that installs Pivan.app and
runs the safe Pivan prerequisite setup helper in the same installer session.

Options:
  --version VERSION          Temporarily build/package this app version
  --persist-version          Keep --version changes in source files for a release branch
  --output-dir DIR           Output directory (default: src-tauri/target/release/bundle/pkg)
  --pkg-path PATH            Exact output PKG path (overrides --output-dir naming)
  --identifier ID            Installer package identifier
  --app-install-dir DIR      Absolute app install directory (default: /Applications)
  --sign-app IDENTITY        Codesign the installed app with this identity
  --sign-installer IDENTITY  Sign the installer PKG with this identity (defaults to --sign-app)
  --unsigned-installer       Keep app signing; ignore installer identity from environment
                             Requires app identity; conflicts with --sign-installer/--no-sign
  --no-sign                  Do not sign the app or installer package
  --skip-build               Reuse an existing target/release app bundle via install-prod.sh
  --dry-run                  Print config, check required tools, and run setup dry-run
  --print-config             Print resolved config and exit
  -h, --help                 Show help

Examples:
  scripts/package-unified-installer-pkg.sh --dry-run --no-sign
  scripts/package-unified-installer-pkg.sh --no-sign
  PIVAN_CODESIGN_IDENTITY="Apple Development: Example (TEAMID)" \
    scripts/package-unified-installer-pkg.sh
  PIVAN_CODESIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
  PIVAN_INSTALLER_SIGN_IDENTITY="Developer ID Installer: Example (TEAMID)" \
    scripts/package-unified-installer-pkg.sh

Notes:
  - The PKG postinstall logs prerequisite setup to /var/log/pivan-prerequisites.log.
  - The prerequisite helper never writes SSH keys, GitHub credentials, Pi auth files,
    provider config, API keys, or other secrets.
  - System Pi is optional and never installed by the prerequisite setup; GUI RPC
    uses Pivan's bundled pinned Pi by default. Install Pi manually if you need
    the terminal command for development or PIVAN_PI_RPC_SOURCE=system testing.
  - Unless --unsigned-installer is selected, when signing is enabled and no
    installer identity is supplied, it defaults to the app signing identity.
  - Public no-warning distribution still requires Developer ID Application signing,
    Developer ID Installer signing, notarization/stapling, and explicit release approval.
  - This script never creates tags, GitHub releases, uploads, or notarization tickets.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      if [ $# -lt 2 ]; then echo "--version requires a value" >&2; exit 2; fi
      VERSION_OVERRIDE="$2"
      shift 2
      ;;
    --persist-version)
      PERSIST_VERSION=1
      shift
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
    --app-install-dir)
      if [ $# -lt 2 ]; then echo "--app-install-dir requires a value" >&2; exit 2; fi
      APP_INSTALL_DIR="$2"
      shift 2
      ;;
    --sign-app)
      if [ $# -lt 2 ]; then echo "--sign-app requires a value" >&2; exit 2; fi
      APP_SIGN_IDENTITY="$2"
      NO_SIGN=0
      shift 2
      ;;
    --sign-installer)
      if [ $# -lt 2 ]; then echo "--sign-installer requires a value" >&2; exit 2; fi
      INSTALLER_SIGN_IDENTITY="$2"
      EXPLICIT_INSTALLER_SIGN=1
      NO_SIGN=0
      shift 2
      ;;
    --unsigned-installer)
      UNSIGNED_INSTALLER=1
      shift
      ;;
    --no-sign)
      EXPLICIT_NO_SIGN=1
      APP_SIGN_IDENTITY=""
      INSTALLER_SIGN_IDENTITY=""
      NO_SIGN=1
      shift
      ;;
    --skip-build)
      SKIP_BUILD=1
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

case "$APP_INSTALL_DIR" in
  /*) : ;;
  *) echo "--app-install-dir must be absolute: $APP_INSTALL_DIR" >&2; exit 2 ;;
esac

resolve_signing_identities() {
  if [ "$UNSIGNED_INSTALLER" -eq 1 ]; then
    if [ "$EXPLICIT_INSTALLER_SIGN" -eq 1 ] || [ "$EXPLICIT_NO_SIGN" -eq 1 ]; then
      echo "--unsigned-installer conflicts with --sign-installer and --no-sign (any order)" >&2
      exit 2
    fi
    if [ -z "$APP_SIGN_IDENTITY" ]; then
      echo "--unsigned-installer requires --sign-app or PIVAN_CODESIGN_IDENTITY" >&2
      exit 2
    fi
    INSTALLER_SIGN_IDENTITY=""
  elif [ "$NO_SIGN" -eq 1 ]; then
    APP_SIGN_IDENTITY=""
    INSTALLER_SIGN_IDENTITY=""
  elif [ -z "$INSTALLER_SIGN_IDENTITY" ] && [ -n "$APP_SIGN_IDENTITY" ]; then
    INSTALLER_SIGN_IDENTITY="$APP_SIGN_IDENTITY"
  fi
}

resolve_signing_identities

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
  PKG_PATH="$OUTPUT_DIR/Install.Pivan_${EFFECTIVE_VERSION}_${ARCH_LABEL}.pkg"
fi
PAYLOAD_APP_PATH="$APP_INSTALL_DIR/$APP_NAME"
STAGED_APP="$TMP_ROOT/staged/$APP_NAME"

print_config() {
  echo "source_version=$SOURCE_VERSION"
  echo "effective_version=$EFFECTIVE_VERSION"
  echo "version_override=${VERSION_OVERRIDE:-<none>}"
  echo "persist_version=$PERSIST_VERSION"
  echo "identifier=$IDENTIFIER"
  echo "output_dir=$OUTPUT_DIR"
  echo "pkg_path=$PKG_PATH"
  echo "app_install_dir=$APP_INSTALL_DIR"
  echo "payload_app_path=$PAYLOAD_APP_PATH"
  echo "harness_source=$HARNESS_SOURCE"
  echo "harness_install_dir=$HARNESS_INSTALL_DIR"
  echo "harness_python=$HARNESS_PYTHON"
  echo "harness_launcher=$HARNESS_LAUNCHER"
  echo "staged_app=$STAGED_APP"
  echo "skip_build=$SKIP_BUILD"
  echo "app_sign_identity=${APP_SIGN_IDENTITY:-<none>}"
  echo "installer_sign_identity=${INSTALLER_SIGN_IDENTITY:-<none>}"
  echo "no_sign=$NO_SIGN"
  echo "unsigned_installer=$UNSIGNED_INSTALLER"
  echo "arch_label=$ARCH_LABEL"
  echo "setup_script=scripts/pivan_prereq_setup.sh"
}

check_tools() {
  local missing=0
  for tool in node npm bash shasum pkgbuild pkgutil; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "❌ missing required tool: $tool" >&2
      missing=1
    fi
  done
  if ! command -v codesign >/dev/null 2>&1; then
    echo "⚠️  codesign not found; app signature summary will be unavailable." >&2
  fi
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
  echo "Operator-facing artifact: Install Pivan.pkg"
  exit 0
fi

VERSION_BACKUP_DIR=""
RESTORE_VERSION=0

restore_version_files() {
  local original_status=$?
  local lifecycle_status=0

  set +e
  if [ "$RESTORE_VERSION" -eq 1 ] && [ -n "$VERSION_BACKUP_DIR" ]; then
    cp "$VERSION_BACKUP_DIR/package.json" package.json || lifecycle_status=1
    cp "$VERSION_BACKUP_DIR/package-lock.json" package-lock.json || lifecycle_status=1
    cp "$VERSION_BACKUP_DIR/tauri.conf.json" src-tauri/tauri.conf.json || lifecycle_status=1
    cp "$VERSION_BACKUP_DIR/Cargo.toml" src-tauri/Cargo.toml || lifecycle_status=1
    cp "$VERSION_BACKUP_DIR/Cargo.lock" src-tauri/Cargo.lock || lifecycle_status=1
    if [ "$lifecycle_status" -eq 0 ]; then
      echo "↩️  Restored source version files to $SOURCE_VERSION"
    else
      echo "❌ failed to restore one or more source version files from $VERSION_BACKUP_DIR" >&2
    fi
  fi

  if [ -n "$VERSION_BACKUP_DIR" ] && ! rm -rf "$VERSION_BACKUP_DIR"; then
    echo "❌ failed to remove version backup: $VERSION_BACKUP_DIR" >&2
    lifecycle_status=1
  fi

  trap - EXIT
  if [ "$original_status" -ne 0 ]; then
    exit "$original_status"
  fi
  exit "$lifecycle_status"
}
trap restore_version_files EXIT

apply_version_override() {
  if [ -z "$VERSION_OVERRIDE" ]; then
    return 0
  fi

  if ! git diff --quiet -- package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock; then
    echo "❌ version files are dirty; commit/stash them or use --persist-version intentionally after cleanup" >&2
    exit 1
  fi

  if [ "$PERSIST_VERSION" -eq 0 ]; then
    VERSION_BACKUP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pivan-version-backup.XXXXXX")"
    cp package.json "$VERSION_BACKUP_DIR/package.json"
    cp package-lock.json "$VERSION_BACKUP_DIR/package-lock.json"
    cp src-tauri/tauri.conf.json "$VERSION_BACKUP_DIR/tauri.conf.json"
    cp src-tauri/Cargo.toml "$VERSION_BACKUP_DIR/Cargo.toml"
    cp src-tauri/Cargo.lock "$VERSION_BACKUP_DIR/Cargo.lock"
    RESTORE_VERSION=1
  fi

  python3 - "$VERSION_OVERRIDE" <<'PY'
import json
import pathlib
import re
import sys

version = sys.argv[1]

for rel in ["package.json", "package-lock.json", "src-tauri/tauri.conf.json"]:
    path = pathlib.Path(rel)
    data = json.loads(path.read_text())
    data["version"] = version
    if rel == "package-lock.json" and isinstance(data.get("packages"), dict) and "" in data["packages"]:
        data["packages"][""]["version"] = version
    path.write_text(json.dumps(data, indent=2) + "\n")

cargo_toml = pathlib.Path("src-tauri/Cargo.toml")
text = cargo_toml.read_text()
text = re.sub(r'(?m)^(version\s*=\s*)"[^"]+"', rf'\1"{version}"', text, count=1)
cargo_toml.write_text(text)

cargo_lock = pathlib.Path("src-tauri/Cargo.lock")
lines = cargo_lock.read_text().splitlines()
in_pivan = False
for index, line in enumerate(lines):
    if line == "[[package]]":
        in_pivan = False
    elif line == 'name = "pivan"':
        in_pivan = True
    elif in_pivan and line.startswith('version = "'):
        lines[index] = f'version = "{version}"'
        break
cargo_lock.write_text("\n".join(lines) + "\n")
PY

  npm run version:check
  if [ "$PERSIST_VERSION" -eq 0 ]; then
    echo "🧪 Temporarily set app version to $VERSION_OVERRIDE for this package run"
  else
    echo "📝 Persisting app version change: $VERSION_OVERRIDE"
  fi
}

apply_version_override

rm -rf "$TMP_ROOT"
mkdir -p "$TMP_ROOT" "$(dirname "$PKG_PATH")"

INSTALL_ARGS=""
if [ "$SKIP_BUILD" -eq 1 ]; then
  INSTALL_ARGS="$INSTALL_ARGS --skip-build"
fi
if [ "$NO_SIGN" -eq 1 ]; then
  INSTALL_ARGS="$INSTALL_ARGS --no-sign"
elif [ -n "$APP_SIGN_IDENTITY" ]; then
  INSTALL_ARGS="$INSTALL_ARGS --sign"
fi

if [ "$NO_SIGN" -eq 1 ]; then
  ./install-prod.sh $INSTALL_ARGS --app-path "$STAGED_APP"
elif [ -n "$APP_SIGN_IDENTITY" ]; then
  ./install-prod.sh $INSTALL_ARGS "$APP_SIGN_IDENTITY" --app-path "$STAGED_APP"
else
  ./install-prod.sh $INSTALL_ARGS --app-path "$STAGED_APP"
fi

if [ ! -d "$STAGED_APP" ]; then
  echo "❌ staged app missing after install: $STAGED_APP" >&2
  exit 1
fi

PAYLOAD_ROOT="$TMP_ROOT/payload"
INSTALL_DIR="$PAYLOAD_ROOT/Library/Pivan/prerequisites"
APP_PAYLOAD_DIR="$PAYLOAD_ROOT${APP_INSTALL_DIR%/}"
HARNESS_PAYLOAD_DIR="$PAYLOAD_ROOT$HARNESS_INSTALL_DIR"
HARNESS_LAUNCHER_PAYLOAD="$PAYLOAD_ROOT$HARNESS_LAUNCHER"
SCRIPTS_DIR="$TMP_ROOT/scripts"
PREINSTALL="$SCRIPTS_DIR/preinstall"
COLLISION_CHECK="$SCRIPTS_DIR/check-launcher-collision.sh"
POSTINSTALL="$SCRIPTS_DIR/postinstall"

mkdir -p "$INSTALL_DIR" "$APP_PAYLOAD_DIR" "$HARNESS_PAYLOAD_DIR" "$(dirname "$HARNESS_LAUNCHER_PAYLOAD")" "$SCRIPTS_DIR"
if command -v ditto >/dev/null 2>&1; then
  ditto "$STAGED_APP" "$APP_PAYLOAD_DIR/$APP_NAME"
else
  cp -R "$STAGED_APP" "$APP_PAYLOAD_DIR/$APP_NAME"
fi
cp scripts/pivan_managed_layout.sh "$INSTALL_DIR/pivan_managed_layout.sh"
cp scripts/pivan_git_tools_setup.sh tools/pivan-harness/managed_tools.py "$INSTALL_DIR/"
cp scripts/pivan_git_tools_setup.sh tools/pivan-harness/managed_tools.py "$SCRIPTS_DIR/"
cp scripts/pivan_prereq_setup.sh scripts/pivan_managed_layout.sh scripts/pivan-python-requirements.txt "$SCRIPTS_DIR/"
chmod 0755 "$SCRIPTS_DIR/pivan_prereq_setup.sh"
cp scripts/pivan_prereq_setup.sh "$INSTALL_DIR/pivan_prereq_setup.sh"
cp scripts/pivan-python-requirements.txt "$INSTALL_DIR/pivan-python-requirements.txt"
chmod 0644 "$INSTALL_DIR/pivan-python-requirements.txt"
chmod 0755 "$INSTALL_DIR/pivan_prereq_setup.sh"
if [ ! -f "$HARNESS_SOURCE/cli.py" ] || [ ! -f "$HARNESS_SOURCE/app_interface.py" ] || [ ! -f "$HARNESS_SOURCE/runtime_context.py" ] || [ ! -f "$HARNESS_SOURCE/reference_docs.py" ] || [ ! -d "$HARNESS_SOURCE/runtime" ]; then
  echo "❌ Pivan harness package is incomplete: $HARNESS_SOURCE" >&2
  exit 1
fi
for reference in checklist-schema.md kanban-json-schema.md kanban.schema.json workspace-hygiene.md; do
  if [ ! -s "$HARNESS_SOURCE/references/$reference" ]; then
    echo "❌ Pivan harness reference payload is incomplete: $reference" >&2
    exit 1
  fi
done
if command -v ditto >/dev/null 2>&1; then
  ditto --norsrc "$HARNESS_SOURCE" "$HARNESS_PAYLOAD_DIR"
else
  cp -R "$HARNESS_SOURCE/." "$HARNESS_PAYLOAD_DIR/"
fi
find "$HARNESS_PAYLOAD_DIR" -type d \( -name '__pycache__' -o -name '.pytest_cache' \) -prune -exec rm -rf {} +
printf '%s\n' "$EFFECTIVE_VERSION" > "$HARNESS_PAYLOAD_DIR/VERSION"
chmod 0755 "$HARNESS_PAYLOAD_DIR/cli.py"
cat >"$HARNESS_LAUNCHER_PAYLOAD" <<'LAUNCHER'
#!/bin/bash
# PIVAN-HARNESS-LAUNCHER — managed by Install Pivan.pkg
set -u

pivan_harness_required_python="3.12"
pivan_harness_python="/Library/Pivan/python/bin/python3"
pivan_harness_cli="/Library/Pivan/harness/cli.py"

pivan_harness_python_supported() {
  [ -x "$pivan_harness_python" ] || return 1
  "$pivan_harness_python" -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 12) else 1)' >/dev/null 2>&1
}

if ! pivan_harness_python_supported; then
  echo "pivan-harness: Pivan-managed Python runtime is missing or unsupported: $pivan_harness_python" >&2
  echo "pivan-harness: reinstall Install Pivan.pkg or rerun the Pivan prerequisite repair so this package-owned path is restored (requires Python ${pivan_harness_required_python})." >&2
  exit 1
fi

export PIVAN_HARNESS_PYTHON="$pivan_harness_python"
exec "$pivan_harness_python" "$pivan_harness_cli" "$@"
LAUNCHER
chmod 0755 "$HARNESS_LAUNCHER_PAYLOAD"

cp "$HARNESS_SOURCE/check-launcher-collision.sh" "$COLLISION_CHECK"
chmod 0755 "$COLLISION_CHECK"
cat >"$PREINSTALL" <<'PREINSTALL'
#!/bin/bash
set -e
[ "${3:-/}" = / ] || { echo 'Pivan requires installation on the startup volume.' >&2; exit 1; }
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
source "$SCRIPT_DIR/pivan_managed_layout.sh"
pivan_prepare_install_layout /Library/Pivan
"$SCRIPT_DIR/check-launcher-collision.sh" /usr/local/bin/pivan-harness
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
echo "Open Pivan.app and retry readiness checks for external Node/auth/model configuration. The terminal 'pi' command is optional because GUI RPC uses Pivan's bundled Pi by default; install Pi manually with curl -fsSL https://pi.dev/install.sh | sh if you need it."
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
if [ "$NO_SIGN" -eq 1 ] || [ -z "$INSTALLER_SIGN_IDENTITY" ]; then
  echo "📦 Building unsigned unified Pivan installer PKG..."
  pkgbuild "${PKGBUILD_ARGS[@]}" "$PKG_PATH"
else
  echo "📦 Building signed unified Pivan installer PKG with: $INSTALLER_SIGN_IDENTITY"
  pkgbuild "${PKGBUILD_ARGS[@]}" --sign "$INSTALLER_SIGN_IDENTITY" "$PKG_PATH"
fi

if [ ! -f "$PKG_PATH" ]; then
  echo "❌ package missing after build: $PKG_PATH" >&2
  exit 1
fi

APP_SIGNATURE_SUMMARY="unavailable"
if command -v codesign >/dev/null 2>&1; then
  APP_SIGNATURE_SUMMARY="$(codesign -dv "$STAGED_APP" 2>&1 | grep -E 'Authority=|TeamIdentifier=|Identifier=' || true)"
fi
PKG_SIGNATURE_SUMMARY="$(pkgutil --check-signature "$PKG_PATH" 2>&1 || true)"
SHA256="$(shasum -a 256 "$PKG_PATH" | awk '{print $1}')"

cat <<EOF
✅ Pivan unified installer PKG packaged
artifact: $PKG_PATH
operator_name: Install Pivan.pkg
version:  $EFFECTIVE_VERSION
sha256:   $SHA256
app:      $PAYLOAD_APP_PATH
setup_helper: /Library/Pivan/prerequisites/pivan_prereq_setup.sh
harness_cli: $HARNESS_LAUNCHER
harness_runtime: $HARNESS_INSTALL_DIR
harness_python: $HARNESS_PYTHON
setup_log: /var/log/pivan-prerequisites.log

App signing summary:
$APP_SIGNATURE_SUMMARY

Installer signature summary:
$PKG_SIGNATURE_SUMMARY

Caveat: this helper builds a local installer artifact only. It does not notarize,
publish, upload, create tags, or make a public distribution decision.
EOF
