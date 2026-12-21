# Dead Code Detection

## The toolchain

| Tool                                           | What it catches                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **TS** `noUnusedLocals` / `noUnusedParameters` | Unused locals, params, functions, classes, interfaces, types — within scope. `export` = "used," stops checking. |
| **ESLint** `@typescript-eslint/no-unused-vars` | Same. `export` suppresses the warning.                                                                          |
| **Knip** `--production`                        | The only tool that traces **cross-file imports**. Flags exports that no other file imports.                     |

Neither TS nor ESLint ask "does anything actually import this export?" — they see `export` and move on. Knip is the frontend cross-file export gate. Python uses the narrower [production-only ratchet](#python-production-only-ratchet) below; it does not build an import/reachability graph.

## Python production-only ratchet

Use Python 3.12 and a checkout-local development environment (independent of Pivan's
installer-managed runtime):

```bash
python3.12 -m venv .venv
.venv/bin/python3 -m pip --isolated --disable-pip-version-check install --only-binary=:all: --no-deps -r installer/pivan-python-requirements.txt -r scripts/python-dead-code-requirements.txt
.venv/bin/python3 scripts/check_python_dead_code.py
```

The shared command is read-only: it never installs packages, contacts the network,
executes candidate modules or writes acceptance configuration. Missing/broken tools,
wrong versions, read/parse/Git errors and empty inventories fail visibly. Exit codes:
`0` reviewed/clean, `1` incomplete scan or invalid configuration, `2` CLI misuse,
`3` new or stale findings. `--root` must be the exact Git checkout root; it supports
isolated fixture checkouts, not arbitrary subdirectory scans.

### Inputs and limits

Git supplies tracked plus nonignored worktree-local `*.py` additions, in sorted
order. There is no recursive cache/venv scan; the recommended checkout-local
`.venv/` is ignored. Symlink inputs/parent aliases are
refused. Stage intentional deletions; an unstaged missing tracked input refuses
rather than silently shrinking coverage. Renames require disposition maintenance.
Tests and test support are excluded from **both definitions and usage evidence**:
`tests/`, `__tests__/`, `test-fixtures/`, `fixtures/`, `conftest.py`, `test_*.py`
and `*_test.py`. Do not place live production commands in those test-only locations.
Live tools such as `scripts/harness_test_batches.py` remain production inputs.

Vulture is pinned by `scripts/python-dead-code-requirements.txt`. The adapter uses
its actual AST scanner at minimum category **60**, including functions/classes;
60/90/100 are coarse tool categories, **not measured probabilities or coverage**.
Only selected production ASTs supply usage: no generated whitelist, baseline JSON
or test AST is fed into Vulture. Vulture's built-in naming/dunder/noqa conventions
still apply; do not add suppression comments to hide new findings.

This is name-based, scope-insensitive analysis, not proof of transitive reachability.
Same-name references can hide unrelated objects, and disconnected dead islands can
refer to one another. Dynamic/library callbacks can be flagged. A passing scan
proves only this bounded ratchet, not that all remaining code is reachable.

### Reviewed debt and dynamic exceptions

`scripts/python-dead-code.json` has schema version 1 and exact entries:
`path`, `kind`, qualified `symbol`, AST SHA-256 `fingerprint`, `disposition`, `reason`.
Use `debt` for retained existing unused code (including test-only consumers), never
pretend it is used. Use `dynamic` only with concrete external-discovery/library
protocol evidence, such as pytest hooks or ctypes ABI declarations.

The check applies dispositions **after** raw findings, never as synthetic callers
or name wildcards. A finding matches its own path/kind/symbol/content only. Moving
unrelated lines preserves its AST identity; changing the owning statement/function,
removing, renaming or making it used requires review. Duplicate/indistinguishable
identities and stale/malformed entries fail, not silently broaden acceptance.

For maintenance, first inspect the source and real consumers. Remove proven dead
code only within an approved cleanup scope, or document the concrete dynamic
consumer. `--candidates` prints reviewable JSON with deliberately invalid `REVIEW`
dispositions and empty reasons; it never accepts or overwrites the baseline.
Merge only individually reviewed entries with an accurate disposition and reason,
and rerun the command. Do not replace the baseline wholesale to pass CI.

A new production call to a same-named function in another module can also make an
entry stale: Vulture tracks names globally, not qualified call targets. Inspect
both definitions and the new consumer before removing only the stale entry; this
is baseline maintenance, **not proof that the old definition is now used**. The
unchanged helper may still be debt outside this scanner's current findings. If the
masking usage disappears, the helper becomes a new finding requiring review again.
Refresh the full production scan after integrating main so separately merged
consumers cannot leave a branch-reviewed baseline stale.

Every source-impacting canonical local **final** profile runs the command once,
including exact Rust-owned Python paths; fast/focused and docs/release-only retain
their meanings. Select the development interpreter as described in
[development/testing](contributor-setup.md#prepare-a-checkout); the runner never
installs Vulture and reinstalling Pivan does not supply it. Hosted push CI runs it
once in `Scoped repository checks` when `full_ci=true`; a failure blocks the existing
Required CI verdict without a new provider context. Portable real-scanner fixtures
run in the existing pytest batches/nightly suite using the separate development pin;
without it they skip locally with the setup recipe, and under hosted CI (`CI=true`)
they fail instead.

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
# From the Pivan repo root
npx knip --production --trace-export <name>
```

- **Shows `(no imports found)`** → dead or test-only
- **Shows production files** → false positive, check knip config

### Step 2: Decide

| Situation                                          | Action                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| No production consumer, no test consumer           | Delete the code                                                                                                                      |
| Only consumed by tests                             | Delete the code + test. If the test covers important behavior, move that coverage to the public API that called the deleted function |
| Consumed by production code internally (same file) | Make it private — no export needed                                                                                                   |
| Must remain exported (plugin API, DI, etc.)        | Add `/** @public reason */`                                                                                                          |
| False positive (knip missing an import)            | Check `--trace-export`, add `ignore` config if genuinely broken                                                                      |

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
