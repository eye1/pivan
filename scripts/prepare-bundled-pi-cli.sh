#!/bin/bash
# Prepare the pinned Pi CLI package tree that Tauri bundles as an app resource.
# Runtime uses external node to execute the bundled CLI and does not require npm.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
BUNDLE_DIR="$REPO_ROOT/src-tauri/bundled-pi-cli"
PACKAGE_JSON="$BUNDLE_DIR/package.json"
PACKAGE_LOCK="$BUNDLE_DIR/package-lock.json"
CLI_ENTRY="$BUNDLE_DIR/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
EXPECTED_VERSION="1.5.2"

if [ ! -f "$PACKAGE_JSON" ]; then
  echo "Bundled Pi package.json missing: $PACKAGE_JSON" >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required at build time to prepare bundled Pi CLI resources." >&2
  echo "Pivan does not require npm at runtime for GUI RPC sessions." >&2
  exit 1
fi

parser_assets_ready() {
  node --input-type=module - "$BUNDLE_DIR" <<'JS'
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const bundle = process.argv[2];
const root = join(bundle, 'node_modules');
const expected = JSON.parse(readFileSync(join(bundle, 'package.json'))).dependencies;
for (const name of ['web-tree-sitter', 'tree-sitter-bash']) {
  if (JSON.parse(readFileSync(join(root, name, 'package.json'))).version !== expected[name]) throw new Error('Boundary parser version mismatch');
}
const { Parser, Language } = await import(pathToFileURL(join(root, 'web-tree-sitter/web-tree-sitter.js')));
await Parser.init({ locateFile: (name) => join(root, 'web-tree-sitter', name) });
const parser = new Parser();
try {
  parser.setLanguage(await Language.load(join(root, 'tree-sitter-bash/tree-sitter-bash.wasm')));
  const tree = parser.parse('pwd -P');
  if (!tree || tree.rootNode.hasError) throw new Error('Boundary parser probe failed');
  tree.delete();
} finally { parser.delete(); }
JS
}

claude_code_assets_ready() {
  node --input-type=module - "$BUNDLE_DIR" <<'JS'
import { readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, sep } from 'node:path';
const bundle = process.argv[2];
const manifest = JSON.parse(readFileSync(join(bundle, 'claude-code-resource.json')));
const declared = JSON.parse(readFileSync(join(bundle, 'package.json'))).dependencies;
if (declared[manifest.package] !== manifest.source) throw new Error('Claude Code source pin mismatch');
const root = realpathSync(join(bundle, 'node_modules', manifest.package));
for (const [relative, expected] of Object.entries(manifest.sha256)) {
  const path = realpathSync(join(root, relative));
  if (!path.startsWith(root + sep)) throw new Error('Claude Code resource escapes package');
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== expected) {
    throw new Error(`Claude Code resource mismatch: ${relative}`);
  }
}
JS
}

needs_install=0
if [ ! -f "$PACKAGE_LOCK" ] || [ ! -f "$CLI_ENTRY" ]; then
  needs_install=1
else
  actual_version="$(node "$CLI_ENTRY" --version 2>/dev/null | head -n 1 || true)"
  if [ "$actual_version" != "$EXPECTED_VERSION" ]; then
    needs_install=1
  fi
fi

if [ "$needs_install" -eq 0 ] && ! { parser_assets_ready && claude_code_assets_ready; } >/dev/null 2>&1; then
  needs_install=1
fi

if [ "$needs_install" -eq 1 ]; then
  echo "Preparing bundled Pi CLI $EXPECTED_VERSION in $BUNDLE_DIR"
  (
    # npm must see one physical package identity, not a logical checkout alias.
    cd -P "$BUNDLE_DIR"
    if [ -f "$PACKAGE_LOCK" ]; then
      # Consume the pinned graph without rewriting tracked inputs.
      npm ci --prefix "$PWD" --omit=dev --no-audit --no-fund
    else
      npm install --prefix "$PWD" --omit=dev --no-audit --no-fund
    fi
  )
else
  echo "Bundled Pi CLI $EXPECTED_VERSION already prepared at $CLI_ENTRY"
fi

if [ ! -f "$CLI_ENTRY" ]; then
  echo "Bundled Pi CLI entrypoint missing after install: $CLI_ENTRY" >&2
  exit 1
fi

actual_version="$(node "$CLI_ENTRY" --version 2>/dev/null | head -n 1 || true)"
if [ "$actual_version" != "$EXPECTED_VERSION" ]; then
  echo "Bundled Pi CLI version mismatch: expected $EXPECTED_VERSION, got ${actual_version:-unavailable}" >&2
  exit 1
fi

# T1789: source-owned correction against the exact upstream bytes, never an
# installed-runtime patch. Final inventory verification below also covers warm runs.
node --input-type=module - "$BUNDLE_DIR" <<'JS'
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, sep } from 'node:path';
const bundle = process.argv[2];
const manifest = JSON.parse(readFileSync(join(bundle, 'claude-code-resource.json')));
const root = realpathSync(join(bundle, 'node_modules', manifest.package));
const path = realpathSync(join(root, 'src/claude-cli.ts'));
if (!path.startsWith(root + sep)) throw new Error('Replay patch target escapes package');
const hash = (text) => createHash('sha256').update(text).digest('hex');
const source = readFileSync(path, 'utf8');
const expected = manifest.sha256['src/claude-cli.ts'];
if (hash(source) !== expected) {
  if (hash(source) !== manifest.replayPatch.upstreamSha256) throw new Error('Unexpected replay patch input');
  const before = '    messages.splice(1, systemEnd - 1, ...(structuredClone(initialSystemMessages) as NativeRequestMessage[]));';
  const after = `    // Per-message effort belongs to the original CLI request, not replayed history.
    const replaySystems = structuredClone(initialSystemMessages) as Array<NativeRequestMessage & { output_config?: unknown }>;
    for (const message of replaySystems) delete message.output_config;
    messages.splice(1, systemEnd - 1, ...replaySystems);`;
  if (source.split(before).length !== 2) throw new Error('Replay patch anchor mismatch');
  const patched = source.replace(before, after);
  if (hash(patched) !== expected) throw new Error('Replay patch result mismatch');
  writeFileSync(path, patched);
}
JS

parser_assets_ready
claude_code_assets_ready
echo "Bundled Pi CLI ready: $actual_version; boundary WASM parser and pinned Claude Code inventory verified"
