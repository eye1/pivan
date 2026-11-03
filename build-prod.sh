#!/bin/bash
# Build Pivan for production.
# Default output: src-tauri/target/release/Pivan (binary)
#                 src-tauri/target/release/bundle/ (raw Tauri bundles)
#
# For CI-like local validation, pass --bundles app to build the release binary
# and macOS app bundle without generating the raw Tauri DMG/Finder flow.
#
# For release/local-beta DMG handoff, use the default bundle set and then run
# ./package-release-dmg.sh so the artifact is rebuilt from the installed/signed
# app and verified.
set -euo pipefail

cd "$(dirname "$0")"

TAURI_BUILD_ARGS=()
BUNDLE_SUMMARY="all configured bundles"

usage() {
  cat <<'USAGE'
Usage: ./build-prod.sh [options]

Build Pivan in release mode with Tauri.

Options:
  --bundles LIST        Pass a Tauri bundle target list, e.g. "app" or "app,dmg"
  --app-bundle-only     Shortcut for --bundles app; avoids raw DMG generation
  -h, --help            Show this help

The default keeps Tauri's configured bundle targets, including the raw Tauri DMG.
Use --bundles app for non-interactive CI-like validation that still proves the
release binary and macOS .app bundle build without invoking DMG/Finder helpers.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --bundles)
      if [ $# -lt 2 ]; then echo "--bundles requires a value" >&2; exit 2; fi
      TAURI_BUILD_ARGS=(--bundles "$2")
      BUNDLE_SUMMARY="$2"
      shift 2
      ;;
    --app-bundle-only)
      TAURI_BUILD_ARGS=(--bundles app)
      BUNDLE_SUMMARY="app"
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

. "$(pwd -P)/scripts/cargo_worktree.sh"
pivan_cargo_admit "${PIVAN_HARNESS_PYTHON:-python3}" "$(pwd -P)" || exit $?

git_sha=$(git rev-parse --verify HEAD 2>/dev/null || true)
git_dirty=unknown
build_git_sha="unknown"
if [ -n "$git_sha" ]; then
  if [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null || true)" ]; then
    git_dirty=yes
    build_git_sha="$git_sha-dirty"
  else
    git_dirty=no
    build_git_sha="$git_sha"
  fi
fi
if [ -z "${PIVAN_GIT_SHA:-}" ] && [ "$build_git_sha" != "unknown" ]; then
  export PIVAN_GIT_SHA="$build_git_sha"
fi

npm run -s version:check
echo "🧭 Source identity: git_sha=${PIVAN_GIT_SHA:-$build_git_sha} dirty=$git_dirty"
echo "🔨 Building Pivan (release; bundles: $BUNDLE_SUMMARY)..."
if [ "${#TAURI_BUILD_ARGS[@]}" -gt 0 ]; then
  PATH="$PATH:/Users/eyeone/.cargo/bin" npx tauri build "${TAURI_BUILD_ARGS[@]}"
else
  PATH="$PATH:/Users/eyeone/.cargo/bin" npx tauri build
fi
echo "✅ Build complete"
echo "📦 Binary: $(pwd)/src-tauri/target/release/Pivan"
echo "🍎 App bundle: $(pwd)/src-tauri/target/release/bundle/macos/Pivan.app"
if [ "$BUNDLE_SUMMARY" = "all configured bundles" ]; then
  echo "💿 Raw Tauri DMG dir: $(pwd)/src-tauri/target/release/bundle/dmg/"
  echo "📀 Verified release DMG: run ./package-release-dmg.sh"
else
  echo "💿 Raw Tauri DMG: skipped (bundles: $BUNDLE_SUMMARY)"
fi
