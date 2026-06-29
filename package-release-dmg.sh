#!/bin/bash
# Build a verified RepoHub DMG from the installed/signed .app bundle.
#
# This intentionally does not create tags, GitHub releases, notarization tickets,
# or uploads. It is for local beta artifacts and operator-approved release
# handoff artifacts only.
set -euo pipefail

cd "$(dirname "$0")"

APP_NAME="RepoHub GUI.app"
DEFAULT_OUTPUT_DIR="src-tauri/target/release/bundle/dmg"
OUTPUT_DIR="$DEFAULT_OUTPUT_DIR"
VERSION_OVERRIDE=""
PERSIST_VERSION=0
SKIP_BUILD=0
DRY_RUN=0
PRINT_CONFIG=0
SIGN_IDENTITY="${REPOHUB_CODESIGN_IDENTITY:-}"
NO_SIGN=0
INCLUDE_PREREQ_PKG=0
PREREQ_PKG_PATH=""
STAGED_APP=""
TMP_ROOT="tmp/release-dmg"
ARCH_LABEL=""

usage() {
  cat <<'USAGE'
Usage: ./package-release-dmg.sh [options]

Build/install RepoHub, repackage the installed signed app into the canonical DMG,
mount the DMG, verify the mounted app signature/version, and print SHA-256.

Options:
  --version VERSION      Temporarily build/package this app version, e.g. 0.1.5-b01
  --persist-version      Keep --version changes in source files for a release branch
  --skip-build           Reuse an existing target/release app bundle via install-prod.sh
  --output-dir DIR       DMG output directory (default: src-tauri/target/release/bundle/dmg)
  --app-path PATH        Stage/install signed app at an explicit .app path
  --sign IDENTITY        Codesign installed app with this identity
  --no-sign              Do not pass a signing identity to install-prod.sh
  --include-prerequisite-pkg
                          Build/copy RepoHub Prerequisites.pkg into the DMG root
  --prerequisite-pkg PATH
                          Copy an existing prerequisite PKG into the DMG root
  --dry-run              Print resolved config and check required local tools only
  --print-config         Print resolved config and exit
  -h, --help             Show this help

Examples:
  REPOHUB_CODESIGN_IDENTITY="Apple Development: Jane Doe (TEAMID)" \
    ./package-release-dmg.sh --version 0.1.5-b01

  ./package-release-dmg.sh --version 0.1.5 --persist-version --sign "Developer ID Application: Example (TEAMID)"

Notes:
  - Local beta versions should use prerelease names such as 0.1.5-b01.
  - This script never creates tags, GitHub releases, uploads, or notarization.
  - Public no-warning distribution still requires a Developer ID signature plus notarization.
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
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --output-dir)
      if [ $# -lt 2 ]; then echo "--output-dir requires a value" >&2; exit 2; fi
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --app-path)
      if [ $# -lt 2 ]; then echo "--app-path requires a value" >&2; exit 2; fi
      STAGED_APP="$2"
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
    --include-prerequisite-pkg)
      INCLUDE_PREREQ_PKG=1
      shift
      ;;
    --prerequisite-pkg)
      if [ $# -lt 2 ]; then echo "--prerequisite-pkg requires a value" >&2; exit 2; fi
      INCLUDE_PREREQ_PKG=1
      PREREQ_PKG_PATH="$2"
      shift 2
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
ARTIFACT_NAME="RepoHub.GUI_${EFFECTIVE_VERSION}_${ARCH_LABEL}.dmg"
OUTPUT_PATH="$OUTPUT_DIR/$ARTIFACT_NAME"
if [ -z "$STAGED_APP" ]; then
  STAGED_APP="$TMP_ROOT/staged/$APP_NAME"
fi

print_config() {
  echo "source_version=$SOURCE_VERSION"
  echo "effective_version=$EFFECTIVE_VERSION"
  echo "version_override=${VERSION_OVERRIDE:-<none>}"
  echo "persist_version=$PERSIST_VERSION"
  echo "skip_build=$SKIP_BUILD"
  echo "output_path=$OUTPUT_PATH"
  echo "staged_app=$STAGED_APP"
  echo "sign_identity=${SIGN_IDENTITY:-<none>}"
  echo "no_sign=$NO_SIGN"
  echo "include_prerequisite_pkg=$INCLUDE_PREREQ_PKG"
  echo "prerequisite_pkg_path=${PREREQ_PKG_PATH:-<build automatically>}"
  echo "arch_label=$ARCH_LABEL"
}

check_tools() {
  local missing=0
  for tool in node npm shasum hdiutil; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "❌ missing required tool: $tool" >&2
      missing=1
    fi
  done
  if [ "$INCLUDE_PREREQ_PKG" -eq 1 ] && [ -z "$PREREQ_PKG_PATH" ]; then
    for tool in pkgbuild pkgutil; do
      if ! command -v "$tool" >/dev/null 2>&1; then
        echo "❌ missing required tool for prerequisite PKG: $tool" >&2
        missing=1
      fi
    done
  fi
  if ! command -v codesign >/dev/null 2>&1; then
    echo "❌ missing required tool: codesign" >&2
    missing=1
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
  if [ "$INCLUDE_PREREQ_PKG" -eq 1 ] && [ -z "$PREREQ_PKG_PATH" ]; then
    echo ""
    scripts/package-prerequisite-pkg.sh --dry-run
  fi
  echo "✅ dry-run checks passed"
  exit 0
fi

VERSION_BACKUP_DIR=""
RESTORE_VERSION=0
DMG_ATTACHED=0
MOUNT_DIR="$TMP_ROOT/mount"

restore_version_files() {
  if [ "$RESTORE_VERSION" -eq 1 ] && [ -n "$VERSION_BACKUP_DIR" ]; then
    cp "$VERSION_BACKUP_DIR/package.json" package.json
    cp "$VERSION_BACKUP_DIR/package-lock.json" package-lock.json
    cp "$VERSION_BACKUP_DIR/tauri.conf.json" src-tauri/tauri.conf.json
    cp "$VERSION_BACKUP_DIR/Cargo.toml" src-tauri/Cargo.toml
    cp "$VERSION_BACKUP_DIR/Cargo.lock" src-tauri/Cargo.lock
    echo "↩️  Restored source version files to $SOURCE_VERSION"
  fi
}

detach_dmg() {
  if [ "$DMG_ATTACHED" -eq 1 ]; then
    hdiutil detach "$MOUNT_DIR" >/dev/null 2>&1 || true
    DMG_ATTACHED=0
  fi
}

cleanup() {
  detach_dmg
  restore_version_files
}
trap cleanup EXIT

apply_version_override() {
  if [ -z "$VERSION_OVERRIDE" ]; then
    return 0
  fi

  if ! git diff --quiet -- package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock; then
    echo "❌ version files are dirty; commit/stash them or use --persist-version intentionally after cleanup" >&2
    exit 1
  fi

  VERSION_BACKUP_DIR="$TMP_ROOT/version-backup.$$"
  mkdir -p "$VERSION_BACKUP_DIR"
  cp package.json "$VERSION_BACKUP_DIR/package.json"
  cp package-lock.json "$VERSION_BACKUP_DIR/package-lock.json"
  cp src-tauri/tauri.conf.json "$VERSION_BACKUP_DIR/tauri.conf.json"
  cp src-tauri/Cargo.toml "$VERSION_BACKUP_DIR/Cargo.toml"
  cp src-tauri/Cargo.lock "$VERSION_BACKUP_DIR/Cargo.lock"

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
in_repohub = False
for index, line in enumerate(lines):
    if line == "[[package]]":
        in_repohub = False
    elif line == 'name = "repohub-gui"':
        in_repohub = True
    elif in_repohub and line.startswith('version = "'):
        lines[index] = f'version = "{version}"'
        break
cargo_lock.write_text("\n".join(lines) + "\n")
PY

  npm run version:check
  if [ "$PERSIST_VERSION" -eq 0 ]; then
    RESTORE_VERSION=1
    echo "🧪 Temporarily set app version to $VERSION_OVERRIDE for this package run"
  else
    echo "📝 Persisting app version change: $VERSION_OVERRIDE"
  fi
}

apply_version_override

INSTALL_ARGS=""
if [ "$SKIP_BUILD" -eq 1 ]; then
  INSTALL_ARGS="$INSTALL_ARGS --skip-build"
fi
if [ "$NO_SIGN" -eq 1 ]; then
  INSTALL_ARGS="$INSTALL_ARGS --no-sign"
elif [ -n "$SIGN_IDENTITY" ]; then
  INSTALL_ARGS="$INSTALL_ARGS --sign"
fi

mkdir -p "$(dirname "$STAGED_APP")" "$OUTPUT_DIR" "$TMP_ROOT"

if [ "$NO_SIGN" -eq 1 ]; then
  ./install-prod.sh $INSTALL_ARGS --app-path "$STAGED_APP"
elif [ -n "$SIGN_IDENTITY" ]; then
  ./install-prod.sh $INSTALL_ARGS "$SIGN_IDENTITY" --app-path "$STAGED_APP"
else
  ./install-prod.sh $INSTALL_ARGS --app-path "$STAGED_APP"
fi

if [ ! -d "$STAGED_APP" ]; then
  echo "❌ staged app missing after install: $STAGED_APP" >&2
  exit 1
fi

codesign --verify --deep --strict "$STAGED_APP"

DMG_SRC="$TMP_ROOT/dmg-src"
TMP_DMG="$TMP_ROOT/$ARTIFACT_NAME.tmp.dmg"
rm -rf "$DMG_SRC" "$MOUNT_DIR" "$TMP_DMG" "$OUTPUT_PATH"
mkdir -p "$DMG_SRC" "$MOUNT_DIR"

if command -v ditto >/dev/null 2>&1; then
  ditto "$STAGED_APP" "$DMG_SRC/$APP_NAME"
else
  cp -R "$STAGED_APP" "$DMG_SRC/$APP_NAME"
fi

INCLUDED_PREREQ_SUMMARY="not included"
if [ "$INCLUDE_PREREQ_PKG" -eq 1 ]; then
  if [ -z "$PREREQ_PKG_PATH" ]; then
    PREREQ_OUTPUT_DIR="$TMP_ROOT/prerequisite-pkg"
    scripts/package-prerequisite-pkg.sh --output-dir "$PREREQ_OUTPUT_DIR"
    PREREQ_PKG_PATH="$(find "$PREREQ_OUTPUT_DIR" -name 'RepoHub.Prerequisites_*.pkg' -type f | sort | tail -n 1)"
  fi
  if [ -z "$PREREQ_PKG_PATH" ] || [ ! -f "$PREREQ_PKG_PATH" ]; then
    echo "❌ prerequisite PKG missing: ${PREREQ_PKG_PATH:-<none>}" >&2
    exit 1
  fi
  cp "$PREREQ_PKG_PATH" "$DMG_SRC/RepoHub Prerequisites.pkg"
  INCLUDED_PREREQ_SUMMARY="$PREREQ_PKG_PATH -> RepoHub Prerequisites.pkg"
fi

echo "💿 Creating DMG from signed installed app..."
echo "   Source app: $STAGED_APP"
echo "   Output:     $OUTPUT_PATH"
hdiutil create -volname "RepoHub GUI $EFFECTIVE_VERSION" -srcfolder "$DMG_SRC" -fs HFS+ -format UDZO -ov "$TMP_DMG"
mv "$TMP_DMG" "$OUTPUT_PATH"

echo "🔎 Verifying mounted DMG app..."
hdiutil attach "$OUTPUT_PATH" -readonly -nobrowse -mountpoint "$MOUNT_DIR" >/dev/null
DMG_ATTACHED=1
MOUNTED_APP="$MOUNT_DIR/$APP_NAME"
if [ ! -d "$MOUNTED_APP" ]; then
  echo "❌ mounted app missing: $MOUNTED_APP" >&2
  exit 1
fi
codesign --verify --deep --strict "$MOUNTED_APP"
MOUNTED_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$MOUNTED_APP/Contents/Info.plist")"
if [ "$MOUNTED_VERSION" != "$EFFECTIVE_VERSION" ]; then
  echo "❌ mounted app version $MOUNTED_VERSION does not match expected $EFFECTIVE_VERSION" >&2
  exit 1
fi
SIGN_SUMMARY="$(codesign -dv "$MOUNTED_APP" 2>&1 | grep -E 'Authority=|TeamIdentifier=|Identifier=' || true)"
detach_dmg

SHA256="$(shasum -a 256 "$OUTPUT_PATH" | awk '{print $1}')"

cat <<EOF
✅ RepoHub DMG packaged and verified
artifact: $OUTPUT_PATH
version:  $EFFECTIVE_VERSION
sha256:   $SHA256
setup_pkg: $INCLUDED_PREREQ_SUMMARY

Signing summary:
$SIGN_SUMMARY

Caveat: this script verifies the mounted DMG app signature and version, but it does not notarize,
create tags, create GitHub releases, upload assets, or make a public distribution decision.
Use Developer ID Application signing plus Apple notarization for no-warning public distribution.
EOF
