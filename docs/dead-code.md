# Dead Code Detection

## The toolchain

| Tool | What it catches |
|---|---|
| **TS** `noUnusedLocals` / `noUnusedParameters` | Unused locals, params, functions, classes, interfaces, types — within scope. `export` = "used," stops checking. |
| **ESLint** `@typescript-eslint/no-unused-vars` | Same. `export` suppresses the warning. |
| **Knip** `--production` | The only tool that traces **cross-file imports**. Flags exports that no other file imports. |

Neither TS nor ESLint ask "does anything actually import this export?" — they see `export` and move on. Knip is the sole gatekeeper for genuinely dead exports.

## What is dead code

> **Code is dead if no production file imports or calls it.** Tests don't count.

If a test is the only consumer, the code is dead — the test is masking the unused export. Remove the code, update/remove the test.

### Exception: `@public` tag

Some exports are intentionally "unused from the outside" but must remain exported:
- **Plugin/injection points** — consumed at runtime via dynamic import or DI container
- **Re-exported public API** — barrel files where the consumer is external to the project

Tag these with `/** @public brief reason */` above the export. Knip skips them.

```ts
/** @public consumed by dynamic import in plugin loader */
export function registerPlugin() { ... }
```

### Do NOT use `@public` for test-only exports

If a function is only exported so tests can import it directly, **make it private instead**. Test it through the public API that calls it.

```ts
// ❌ Don't — test is disguising dead code
/** @public exported for unit tests */
export function isCancelledTask(task: TaskSummary) { ... }

// ✅ Do — private, tested via public API
function isCancelledTask(task: TaskSummary) { ... }

// Test file — test the public consumer, not the internals
it("excludes cancelled tasks from the average", () => {
  const tasks = [
    makeTaskSummary({ statusText: "❌ Cancelled", progressPercent: 0 }),
    makeTaskSummary({ statusText: "✅ Done", progressPercent: 100 }),
  ];
  expect(computeEpicProgressPercent(tasks)).toBe(100);
});
```

If you can't test the private function through the public API, that's a sign the API surface is too narrow or the private function should be public.

## How to handle knip failures

### Step 1: Is it dead?

Check if any production file (excluding `__tests__/`) imports the export:

```bash
# From the RepoHub GUI repo root
npx knip --production --trace-export <name>
```

- **Shows `(no imports found)`** → dead or test-only
- **Shows production files** → false positive, check knip config

### Step 2: Decide

| Situation | Action |
|---|---|
| No production consumer, no test consumer | Delete the code |
| Only consumed by tests | Delete the code + test. If the test covers important behavior, move that coverage to the public API that called the deleted function |
| Consumed by production code internally (same file) | Make it private — no export needed |
| Must remain exported (plugin API, DI, etc.) | Add `/** @public reason */` |
| False positive (knip missing an import) | Check `--trace-export`, add `ignore` config if genuinely broken |

### Step 3: Verify

```bash
npx prettier --write src/
npx eslint src/
npm test
npx knip --production     # must be clean for CI parity
```

## Testing private functions

The rule: **test behavior, not implementation.** Private functions are implementation details. Their correctness is proven by testing the public functions that call them.

If a private function has complex logic that feels undertested through the public API, write focused test cases on the public function that exercise those code paths:

```ts
// Instead of: test every edge case of isCancelledTask() directly
// Do: test computeEpicProgressPercent() with edge-case inputs

it("excludes ❌ Cancelled tasks", () => {
  // implicitly tests isCancelledTask() handles ❌ prefix
});
it("excludes 'Task cancelled' status", () => {
  // implicitly tests isCancelledTask() handles 'cancelled' substring
});
it("includes ✅ Done tasks", () => {
  // implicitly tests isCancelledTask() returns false for ✅
});
```

This gives you the same coverage without exporting internals and without the `@public` loophole.
