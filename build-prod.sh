#!/bin/bash
# Build RepoHub GUI for production
# Output: src-tauri/target/release/repohub-gui (binary)
#         src-tauri/target/release/bundle/dmg/ (DMG installer)
cd "$(dirname "$0")"
npm run version:check
echo "🔨 Building RepoHub GUI (release)..."
PATH="$PATH:/Users/eyeone/.cargo/bin" npx tauri build
echo "✅ Build complete"
echo "📦 Binary: $(pwd)/src-tauri/target/release/repohub-gui"
echo "💿 DMG:    $(pwd)/src-tauri/target/release/bundle/dmg/"
