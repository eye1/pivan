# T1187 full local CI benchmark

## Baseline identity and conditions

- Source: `bbb631a289217db5897ee8f38e3db93516141950`, feature `t1187-benchmark-and-optimize-full-local-ci`, base `origin/main`.
- Only baseline source delta: neutral comment in `scripts/local-full-ci.sh` to select actual full:final. Patch SHA256 `6625a274a47164d390a562dd2ad21df4590e7c31924034261cf2e579b3fd7828`; runner SHA256 `4312c96bf879a5dc2cf4fcbc1a0294b8687d1486558dd01d781d1e9006ba77cc`. Restore this comment before delivery.
- Raw artifacts: workspace `tmp/E0005/T1187/`: `baseline-environment.txt`, `baseline-diagnostic.patch`, `before-0N-conditions.txt`, complete combined `full-before-*.log`, focused `harness-profile-before.log`, timestamped `rust-profile-before.log`, `frontend-*.log`.
- Mac arm64 macOS 26.6.2 (25G83), 14 CPUs, 48GiB; Node 22.22.0, npm 10.9.4; Homebrew cargo/rustc 1.98; nightly-2026-06-06 for udeps; managed Python 3.12.14, pytest 9.0.2, xdist 3.8.0.
- Default checkout-local Cargo target, no RUSTFLAGS/wrapper/target override; host npm/Cargo caches warm, checkout dependencies/preparation first reported separately. No destructive cache clearing, mutable target sharing or stopping peer processes. Live Pivan/WebKit/FSEvents load retained in condition snapshots. Every run includes npm ci and macOS app-only production build; no coverage instrumentation.
- Full classifier manifest includes prerequisites, npm dependencies, Rust format/backend guards, version/format/lint/TS/Vite/Vitest/knip/fragments, portable pytest/Inspector/Bash/CLI, clippy/build/serial tests/udeps and app build. Preparation and all baseline runs confirmed actual `full` success.

## Baseline observations

| Observation                    | Independent wall seconds | Result |
| ------------------------------ | -----------------------: | ------ |
| Initial preparation (excluded) |                   676.70 | Passed |
| Warm 01                        |                   542.34 | Passed |
| Warm 02                        |                   542.85 | Passed |
| Warm 03                        |                   540.27 | Passed |

Warm median **542.34s**, range **540.27–542.85s**. No failed/interrupted observations so far.

Stage medians/ranges (integer-second runner timings): Rust tests 184 (183–184), portable harness 161 (160–162), Vitest 73 (73–73), app build 54 (54–54), TS/Vite 16 (15–17), Rust build 14 (14–15), backend guards 11 (10–11), ESLint 9 (9–10), npm ci 5 (4–5), JS format 4 (4–5), udeps 4 (3–7); other stages 0–1.

## Ranked candidates and pre-edit dispositions

1. **Fan out the seven independent local-CI unittest modules into seven parametrized pytest items and select existing xdist `--dist=worksteal` scheduling**, using existing xdist workers instead of one serial nested child. Focused harness profiling: the nested `test_local_ci_applicability_regressions` alone costs 109.88s, complete harness 161.21s. High expected tail reduction, tiny orchestration-only diff. Same module owners, test IDs, assertions, subprocess interpreter and isolation; no scenario removals. Tests already allocate independent temporary roots. Retain negative child-status proof and collect exact module enrollment. Risk: resource contention, surfaced by full suite qualification; no extra worker processes beyond existing eight xdist workers (each may spawn its one unittest child).
2. **Preserve Vitest's built-in timing/order cache across npm ci using an ignored checkout-local cacheDir**, retaining original worker count, default forks and file isolation. **Rejected eight-worker cap after complete-profile qualification:** Default full stage 73s; supported focused complete-suite experiments: four forks 69.41s, eight forks 41.83s, eight threads 39.98s. All 318 files / 4631 tests passed. Those focused runs were cache/order-confounded: npm ci removes the default node_modules/.vite timing results; candidate full frontend medians stayed 76s, while immediate warm focused npm test was 42.95s. Inspected Vitest 4.1.5 ResultsCache and resolveCacheDir: duration/failure metadata affects scheduling, not execution skipping. Select only existing cacheDir relocation to .vitest-cache within each worktree and ignore that exact root. No shared cache, runner-stage cache/reuse, custom provenance or test-tier architecture. Every test still executes; stale scheduling metadata can change order, never supply pass evidence. Verify old successful cache cannot hide changed test failures and npm ci leaves the checkout-local cache intact.
3. **Reject a third change**: Rust retention tests account for ~60s across repeated history/capacity/byte-bound scenarios, but protected live/unknown/lease retention and capacity are critical safeguards. Changing those runtime boundaries or rewriting fixture construction is unnecessary for this two-change batch. App build repeats TS/Vite (~16s) but removing its beforeBuild proof requires additional provenance wiring; do not resurrect historical stage-cache architecture. Four-worker frontend cap shows no credible gain, threads add avoidable pool risk for ~2s beyond eight forks. No suite cuts or coverage override use is needed.

## Coverage, risk and rollback

No coverage loss is selected. Harness nested enrollment is split, not removed or deferred; initial outer pytest count will increase by six while child unittest enrollment stays identical. Frontend enrollment stays unchanged. Required format/lint/type/build/dependency/artifact, security/authorization/data integrity, routing/interpreter, interruption/status/cleanup and fixture isolation protections remain. Rollback: reviewed revert of pytest parametrization/scheduler and Vitest cacheDir; default node_modules/.vite behavior resumes; optionally remove only this worktree's ignored .vitest-cache when no invocation owns it; no cache deletion, installed changes or base-branch manipulation.

## Incremental attribution and adaptation

- Harness fanout alone: 159.30s (2288 outer items / 1813 subtests), versus original focused 161.21s. This is insufficient gain alone: default load scheduling can queue adjacent parametrized modules together. No claim of a 109s whole-stage saving.
- Fanout plus supported `--dist=worksteal`: 112.53s (same 2288 items / 1813 subtests), maximum child module 32.53s. This existing scheduler distributes pending independent items without raising the eight-worker budget. Adopt its explicit flag in local/hosted/nightly owner commands and exact dispatch assertions; no new test-tier infrastructure.
- Added two child-launch/status tests prove exact interpreter/argv/cwd/capture plus nonzero propagation and diagnostics. Original seven child modules unchanged; six additional outer items reflect splitting, two reflect new regression coverage.

## Rejected first candidate full qualification

Candidate 6ab015f (implementation 3e590702 plus incoming origin/main ee32218f) passed preparation 533.29s and warm 497.85/499.34/496.39s (median 497.85, range 496.39–499.34). Harness median 113s versus baseline 161; frontend median 76 versus baseline 73, so worker cap is not a measured second optimization and is replaced. These successful observations are retained, not reused as the final candidate series.

Incoming-main confound: Kanban resume UI/tests and terminal-verifier missing-PR-JSON guard/tests add frontend/harness enrollment; no runner/dependency/config changes. Actual counts: 318 files/4644 frontend tests (baseline 4631), 2289 harness tests (baseline 2280; +6 split, +2 regression, +1 incoming), 1872 reported subtests (baseline 1813). Full serial native enrollment unchanged. Subtest reporting is dynamic; preserve actual counts rather than claiming every reported subtest is a newly added scenario.

## Final measured candidate

Source `d49b819d4990cbd2ba0c4d2e6e6afec7c24ee29c` (base ee32218f, original implementation 3e590702 plus reviewed cache-location revision); clean fixed source across series. Ordinary classification selects real full:final from actual runner/config/workflow changes; no diagnostic comment remains. Toolchain/interpreter/cache/target overrides match baseline. `.vitest-cache` is 32KiB of tool-owned metadata within this worktree; no writable state shared with peers. Default Vitest workers restored.

| Observation                             | Independent wall seconds | Result |
| --------------------------------------- | -----------------------: | ------ |
| Revised complete preparation (excluded) |                   495.51 | Passed |
| Warm 01                                 |                   467.14 | Passed |
| Warm 02                                 |                   469.74 | Passed |
| Warm 03                                 |                   458.52 | Passed |

Median **467.14s**, range **458.52–469.74s**. Improvement against original warm baseline **75.20s / 13.87%**. Claim is a warm local result on this Mac, not a cold checkout or hosted speed promise. No failed/interrupted complete-profile observation was counted. The rejected worker-cap series is retained separately.

| Dominant stage   | Baseline median (range), s | Final median (range), s |
| ---------------- | -------------------------: | ----------------------: |
| Portable harness |              161 (160–162) |           115 (114–115) |
| Frontend tests   |                 73 (73–73) |              42 (42–44) |
| Rust tests       |              184 (183–184) |           183 (180–186) |
| App build        |                 54 (54–54) |              53 (52–53) |
| TS/Vite          |                 16 (15–17) |              16 (16–16) |
| Rust build       |                 14 (14–15) |              15 (15–15) |
| Backend guards   |                 11 (10–11) |              11 (11–11) |
| ESLint           |                   9 (9–10) |               10 (9–10) |
| npm ci           |                    5 (4–5) |                 5 (4–5) |
| udeps            |                    4 (3–7) |                5 (4–11) |

Independent second-change proof: existing worktree-local cache cold/preparation frontend 73.50s, then real npm ci preserved exact results.json hash and complete frontend execution passed in 42.15s. No worker cap or pass skipping. The permanent cache ownership/enrollment tests add 1 file / 2 tests; final frontend is **319 files / 4646 tests**, harness **2289 tests / 1872 reported subtests**, native main **645** plus capability crates **89/27**, same native enrollment as baseline.

Comparability limits: original baseline bbb631a versus synchronized candidate includes the documented incoming-main frontend/harness tests; cannot attribute their cost to this task or claim identical source. Tool versions and per-series source are fixed, all original checks/scenarios remain, focused attribution used equal relevant sources, and observed gains are confined to selected stages. Final load snapshots show greater FSEvents/Spotlight/background activity (load around 6–7 versus initial around 2); peers/live app were never stopped. Timing is coarse, cache behavior/build fingerprint switching and ordinary host load explain residual variance. No change to Rust build flags or source/artifact identity was used to manufacture improvement.

## Safeguards, current smoke and delivery evidence

- Full local command is `/usr/bin/time -p npm run ci:local-full`, combined stdout/stderr retained under canonical `tmp/E0005/T1187/`. Baseline `full-before-*`, rejected `full-after-*`, final `full-final-*`; independent `real` and integer stage/total lines are recorded, not inferred from historical runs.
- All final runs include npm ci, formatting/lint/type/build/knip/fragments, existing seven nested unittest modules, portable harness/Inspector/Bash/CLI, stable/native checks, selected nightly udeps and source-bound macOS `.app` production build. Hosted jobs remain Linux routine coverage and separate scheduled macOS coverage, not replacement evidence relied upon for local acceptance.
- Permanent child-status tests prove exact module argv/interpreter/root and both zero/nonzero status diagnostics. Permanent frontend config contracts protect checkout-owned cache location, normal enrollment and isolation. The latter use Node only for the new build-tool configuration fixture; existing UI tests remain jsdom.
- Current real CLI smoke: isolated scratch globals pass with supported one-worker override; same previously cached-success file with changed assertion returns exactly 1 and runner reports nonzero; npm ci retains exact tool metadata hash. Logs `vitest-cache-isolation-pass.log`, `vitest-cache-changed-source-negative.log`, `vitest-cache-before-npm-ci.txt`, `vitest-cache-after-npm-ci.txt`, `frontend-cache-after-npm-ci.log`. A deliberate negative scenario is not a failed product validation.
- Retained diagnostic failures: missed scheduler argv expectation in one environment contract (fixed to exact new command; all other assertions unchanged); new config test imported esbuild under jsdom and hit typed-array realm invariant (fixed to supported Node environment only for that non-UI fixture). No same-content retries, assertions weakened, tests skipped or failures suppressed. Full revised profiles subsequently pass.
- Residual risks: independent modules compete for host resources under existing eight-worker worksteal; old Vitest timing metadata can become inaccurate and reduce scheduling gains but cannot skip execution or conceal a changed assertion. New worktrees pay preparation cost, hosted jobs do not persist this local cache across fresh checkout. Never run simultaneous npm installs/tests/builds inside one checkout. Rollback restores original param/scheduler/cacheDir and ignore configuration; no installed mutation.
- Release fragment: `release-notes/unreleased/T1187-full-local-ci.md`. Source-only test/config/workflow changes do not modify installed-app behavior; no release/install/live app restart. Screenshot: not applicable — actual CLI dispatch/isolation/status/logs and artifact metadata are stronger proof than UI pixels for this nonvisual test orchestration change.
- Delivered-head edba26ac qualification (200.51s, incomplete) exposed a pre-existing fixture race: test_cli wrote/deleted a transient helper in shared PACKAGE while test_reference_docs copied it. Necessary localized repair moves that helper into a disposable byte-identical package, preserving the same public CLI/helper interpreter assertions and adding a no-source-helper check. Real source CLI remains covered by other dispatch tests; the synthetic-helper scenario now uses an isolated copied layout rather than mutating checkout bytes. Concurrent CLI/reference owner qualification passed 37 tests. This is reliability repair, not a third speed optimization or removed failing test. Original failed log remains retained and excluded from timings; final repaired-head full qualification is recorded in canonical task trace/PR.
- Later repaired-head 6ef7b8aa preparation (479.97s) and warm 01 (449.95s) passed; warm 02 stopped at harness (192.38s), excluded from success statistics. Exact retained Git trace proves detached commit/maintenance/repack descendants recreated removed trace and .git metadata. Fixture repositories now set gc.autoDetach=false and maintenance.autoDetach=false (including the synthetic other publisher); real housekeeping/hooks remain enabled and synchronous. No production helper or host Git configuration changed. Publication owner qualification passed 42 tests/62 subtests; new fixture-lifetime regression verifies both publishers' settings and strict temp cleanup. This necessary repair preserves all publication/refusal assertions and is not a third performance candidate.
- Final publication/PR metadata and current-source artifact assertions are retained in canonical task trace and PR body. Measurement SHAs above remain exact; later report-only commits are not relabeled as having passed these older runs.
