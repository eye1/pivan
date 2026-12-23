import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

function replace(source, before, after) {
  if (source.split(before).length !== 2) throw new Error("Claude Code patch anchor mismatch");
  return source.replace(before, () => after);
}

export function patchClaudeCodeSource(source) {
  source = replace(
    source,
    "    messages.splice(1, systemEnd - 1, ...(structuredClone(initialSystemMessages) as NativeRequestMessage[]));",
    `    // Per-message effort belongs to the original CLI request, not replayed history.
    const replaySystems = structuredClone(initialSystemMessages) as Array<NativeRequestMessage & { output_config?: unknown }>;
    for (const message of replaySystems) delete message.output_config;
    messages.splice(1, systemEnd - 1, ...replaySystems);`,
  );
  return replace(
    source,
    'reject(new Error(`Claude Code exited from signal ${signal ?? "unknown"}`));',
    'reject(new Error(`Claude Code process terminated by signal ${signal ?? "unknown"}`));',
  );
}

function applyBundle(bundle) {
  if (!bundle) throw new Error("Usage: patch-bundled-claude-code.mjs <source-bundle>");
  const manifest = JSON.parse(readFileSync(join(bundle, "claude-code-resource.json")));
  const root = realpathSync(join(bundle, "node_modules", manifest.package));
  const relative = "src/claude-cli.ts";
  const path = realpathSync(join(root, relative));
  if (!path.startsWith(root + sep)) throw new Error("Claude Code patch escapes package");
  const hash = (text) => createHash("sha256").update(text).digest("hex");
  const source = readFileSync(path, "utf8");
  const expected = manifest.sha256[relative];
  const actual = hash(source);
  if (actual === expected) return;
  if (
    actual !== manifest.replayPatch.upstreamSha256 ||
    actual !== manifest.signalExitPatch.upstreamSha256
  )
    throw new Error(`Unexpected Claude Code patch input: ${relative}`);
  const patched = patchClaudeCodeSource(source);
  if (hash(patched) !== expected) throw new Error(`Claude Code patch result mismatch: ${relative}`);
  writeFileSync(path, patched);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  applyBundle(process.argv[2]);
}
