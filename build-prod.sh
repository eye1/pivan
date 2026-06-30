#!/bin/bash
# Build RepoHub for production
# Output: src-tauri/target/release/repohub-gui (binary)
#         src-tauri/target/release/bundle/ (raw Tauri bundles)
#
# For release/local-beta DMG handoff, use ./package-release-dmg.sh after this
# path so the artifact is rebuilt from the installed/signed app and verified.
cd "$(dirname "$0")"
npm run -s version:check
echo "🔨 Building RepoHub (release)..."
PATH="$PATH:/Users/eyeone/.cargo/bin" npx tauri build
echo "✅ Build complete"
echo "📦 Binary: $(pwd)/src-tauri/target/release/repohub-gui"
echo "💿 Raw Tauri DMG dir: $(pwd)/src-tauri/target/release/bundle/dmg/"
echo "📀 Verified release DMG: run ./package-release-dmg.sh"
