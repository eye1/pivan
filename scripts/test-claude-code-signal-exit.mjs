// Behavior regression: a signal-killed Claude Code child must be retryable by Pi.
import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modules = join(repo, "src-tauri/bundled-pi-cli/node_modules/@earendil-works");
const { createJiti } = await import(
  pathToFileURL(join(modules, "pi-coding-agent/dist/core/extensions/jiti-loader.js"))
);
const { captureProcess } = await createJiti(import.meta.url, { fsCache: false }).import(
  join(modules, "pi-claude-code/src/claude-cli.ts"),
);
const { isRetryableAssistantError } = await import(
  pathToFileURL(join(modules, "pi-ai/dist/utils/retry.js"))
);
const assistantError = (errorMessage) => ({ stopReason: "error", errorMessage });

// A real child killed by a signal takes the same childExit path as a worker.
const killed = await captureProcess(
  process.execPath,
  ["-e", "process.kill(process.pid, 'SIGTRAP')"],
  { PATH: process.env.PATH ?? "" },
).then(
  () => assert.fail("a signal-killed child must reject"),
  (error) => error,
);
assert.match(killed.message, /SIGTRAP/, "the error must still name the signal");
assert.equal(isRetryableAssistantError(assistantError(killed.message)), true);
// Node reports an unrecognized signal as null, which the wording renders as "unknown".
assert.equal(
  isRetryableAssistantError(assistantError("Claude Code process terminated by signal unknown")),
  true,
);
// The old upstream wording is the reason for the correction: Pi did not retry it.
assert.equal(
  isRetryableAssistantError(assistantError("Claude Code exited from signal SIGTRAP")),
  false,
);
// A non-zero exit code can be an auth or configuration failure and stays terminal.
assert.equal(
  isRetryableAssistantError(
    assistantError("Claude Code exited before completing its response (exit 1)"),
  ),
  false,
);
console.log("PASS: signal-killed Claude Code child is retryable and still names the signal");
