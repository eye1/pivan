# Fleet repo mechanics — shared NestJS fleet operational guidance

Reference helper for `rh-gh-git-fleet`. Holds the generic, repo-independent mechanics that apply to **any** fleet-ops repo (Node/NestJS build, lint, private registry, pre-push verification, cross-repo gotchas). Per-repo profiles (purpose, prod branch, stack, commands, quirks) live in the active fleet-ops epic's `repos.md` catalog — see `epics/E0006-fleet-modernization/repos.md` for the full fleet router.

Local primary clones are under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo-name>` (for example `$PIVAN_REPOSITORIES_ROOT/km-payment`). All commands below assume you are already inside the repo directory.

## Common patterns

Most fleet repos are NestJS + TypeScript, managed with **yarn**, and share the same script names:

```bash
yarn lint          # ESLint with --fix (runs Prettier too)
yarn lint:check    # ESLint without fixing (CI mode)
yarn build         # nest build + Sentry sourcemap upload (needs SENTRY_AUTH_TOKEN)
yarn test          # Jest unit tests
yarn test:e2e      # End-to-end tests
```

`yarn build` will fail locally without a Sentry auth token — use `npx nest build` to check TypeScript compilation only.

## Private registry

`@kmframework/*` packages are hosted on a private Verdaccio registry. Every NestJS fleet repo must have an `.npmrc` at the repo root:

```
@kmframework:registry=http://verdaccio.kminfra.net:4873
```

Without this, CI fails with a 404 trying to pull `@kmframework/*` from the public npm registry. When cloning a new repo or adding the first `@kmframework` dependency, verify `.npmrc` is committed.

## Pre-push verification

**Always run the CI-equivalent commands locally before pushing.** CI uses strict (no-fix) commands, which differ from the `yarn lint` dev shortcut. **Order matters: always run `format:check` before `lint:check`** — `lint --fix` can change quote style that prettier then rejects.

### Step 1 — Check for merge conflict markers

```bash
git diff --check HEAD    # exits non-zero if conflict markers present
grep -r "<<<<<<" src/    # belt-and-suspenders
```

Committing files that contain `<<<<<<<` / `=======` / `>>>>>>>` will cause ESLint parse errors (`Parsing error: Merge conflict marker encountered`) that only surface on CI.

### Step 2 — Run the CI-equivalent lint/build

```bash
# example for km-orchestrator
yarn format:check
yarn lint:check
```

For repos that use `npm run lint` in CI (no `:check` variant), that script runs with `--fix`, so unfixable errors still cause exit code 1. Run it the same way CI does:

```bash
npm run lint   # km-ledger, km-notification, km-logger
```

Also run TypeScript compilation, then immediately verify the entrypoint the build produced matches what `start:prod` references:

```bash
nvm exec 24 npx nest build   # use node 24 if the repo requires it

# Extract the entrypoint from start:prod and confirm the file exists
node -e "
  const pkg = require('./package.json');
  const entry = pkg.scripts['start:prod'].replace('node ', '').split(' ').pop();
  const fs = require('fs');
  const exists = fs.existsSync(entry + '.js');
  console.log((exists ? '✅' : '❌') + ' ' + entry + '.js');
  if (!exists) process.exit(1);
"
```

Build passes but the entrypoint file doesn't exist → the `start:prod` path is wrong and the container will crash on startup. This was not caught in CI because CI runs `nest build` but never starts the process.

### Step 3 — Diff package.json scripts against dev

Any change to `scripts` that isn't a version bump is a runtime behaviour change and needs explicit review:

```bash
git diff origin/dev...HEAD -- package.json | grep -A1 -B1 '"scripts"' | head -30
# or more targeted:
git diff origin/dev...HEAD -- package.json | grep "^[+-].*\"start\|build\|lint\|test"
```

If any script line appears in the diff, confirm it was intentional — not carried in from a different source branch.

### Step 4 — Check for conflicts with dev before pushing

```bash
git fetch origin dev
git merge --no-commit --no-ff origin/dev   # aborts cleanly if conflicts
git merge --abort  # if there are conflicts, resolve before pushing
```

Merge conflicts block GitHub Actions from triggering CI entirely — the PR shows as CONFLICTING and no workflow runs fire.

### Step 5 — Verify the CI workflow itself uses the right Node version

When changing `engines` in `package.json` to require Node 24, also check `.github/workflows/*.pull.yaml` for `node-version:`. If that still says 22, yarn will reject the install due to the engine constraint.

## Known cross-repo gotchas

**ESLint 9+ requires flat config** — repos using `eslint >= 9` need an `eslint.config.mjs` (or `.js`/`.cjs`). The legacy `.eslintrc.js` is silently ignored and ESLint 9+ errors with "couldn't find a configuration file". When upgrading ESLint from 7/8 → 9+, always create the flat config at the same time.

**redis v5 / cache-manager type widening** — `cacheManager.get()` and `cacheManager.hGet()` return `string | {}` in TypeScript (not `string | null`). Passing the result directly to `JSON.parse()` causes `TS2345`. Pattern to use:

```typescript
const raw = await this.cacheManager.get(key);
const data = typeof raw === "string" ? JSON.parse(raw) : null;
```

**yarn.lock integrity from Verdaccio** — if regenerating yarn.lock with `--update-checksums`, the resulting file may contain quoted integrity values (`integrity "sha1-... sha512-..."`) which some yarn versions reject as a parse error. Always do a clean `rm yarn.lock && nvm exec 24 yarn install` instead.
