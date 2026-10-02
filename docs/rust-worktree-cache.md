# Opt-in Rust worktree seeds

New Pivan checkouts can reuse physical storage for debug dependencies on a
clone-capable macOS filesystem. Every checkout still owns its ordinary writable
`src-tauri/target`, independent files and branch-specific binaries. Nothing enrolls
existing worktrees, changes Cargo profiles, disables incremental compilation,
reduces debug information, or changes release/coverage output locations.

## Explicit commands

Use the existing [worktree setup](agent-task-workflow.md#worktree-guardrails) first.
Choose an absolute cache path outside the checkout, on the **same filesystem** as
future targets. Its parent must exist; the helper creates the cache itself with
mode 0700. Do not point it at an existing directory of caller data.

From a clean committed producer checkout:

```bash
. scripts/python_runtime.sh
pivan_select_python
"$PYTHON" -B scripts/rust_worktree_cache.py build \
  --checkout "$PWD" --cache-root /absolute/private/pivan-rust-seed
```

This explicitly builds a fresh private staging target with
`cargo build --locked --workspace`. It never snapshots a live target. Cargo then
removes workspace packages, packages whose build-script output embeds the producer
target path, and their reverse dependencies. In particular, Tauri permission files
and native search paths must not keep referring to a producer that may disappear.
The remaining dependency payload is published only after successful child
settlement, input revalidation and hashing. Producer source must stay clean and
unchanged throughout. Non-workspace path dependencies and non-host target layouts
are deliberately unsupported by this initial recipe.

In a **new** consumer checkout whose target does not exist:

```bash
scripts/prepare_dev_checkout.sh --rust-seed-cache /absolute/private/pivan-rust-seed
# Read-only preflight (does not build a seed, clone files, or install npm packages):
scripts/prepare_dev_checkout.sh --check --rust-seed-cache /absolute/private/pivan-rust-seed
```

The helper can also be invoked directly with `seed` or `check`, using the same
`--checkout` and `--cache-root` arguments. Ordinary preparation without the option
is unchanged. Preparation never produces a seed automatically.

A seed is only a starting point: run ordinary Cargo/Tauri/CI commands afterward.
Cargo still decides freshness and rebuilds all workspace output for the consumer.
The seed recipe covers the default dev build, **not** guaranteed hits for tests,
custom features/flags, nightly, release or coverage. Those workflows retain their
normal compilation semantics and private outputs.

## Safety, compatibility and lifecycle

- Native `clonefile` is mandatory. There is no hardlink or full-copy fallback.
  Unsupported macOS filesystems, cross-volume requests and non-macOS hosts use the
  documented cold path. A non-mutating check verifies platform, volume, provenance
  and integrity; actual filesystem clone capability is tested during cloning.
- The target must be absent. Existing targets, including empty directories and
  aliases, are refused without changing them. Cloning occurs in an invocation-owned
  sibling stage; `renamex_np(RENAME_EXCL)` refuses even a racing empty destination.
- Schema 1 stores completion/owner identity, producer HEAD/path, Cargo/rustc
  identity, repository identity, lock/manifests/config hashes, hashed relevant
  environment, build recipe, exclusions and every payload file's digest/mode.
  Values that might contain credentials are not copied from the environment into
  the manifest. Source HEAD is provenance, not a freshness override.
- Repository and Cargo-home config changes participate in compatibility. Cargo
  remains authoritative for effective inherited configuration and rebuilding.
  Custom target/build directories, compiler wrappers/compiler overrides, explicit
  Rust flags and profile environment overrides conservatively decline reuse;
  they are never silently overwritten. Omit the opt-in to use caller settings.
- A private user-owned cache is a **trusted local artifact**, not a sandbox against
  malicious code or another process with the same UID. Symlinks, special payload
  files, unowned generations, unknown cache entries and corrupt manifests/payloads
  are refused. Generations are helper-immutable: no build writes into a published
  seed, and consumers verify its bytes before copying.
- One published generation and at most one staging/replacement generation bound
  cache growth. A producer lock serializes explicit builds. A separate reader lock
  protects only validation/cloning and atomic generation replacement, never a
  consumer Cargo build or app lifetime. Busy admission returns a cold miss rather
  than serializing worktree builds.
- Replacement uses atomic `RENAME_SWAP`; the retired helper-owned generation is
  removed only after readers have finished. Ordinary build/clone failures clean
  only invocation-owned staging. Catchable producer cancellation settles the
  owned compiler process group before cleanup. On Darwin, a just-exited zombie
  can transiently make a read-only group probe return EPERM between poll and reap;
  that probe stays pending under the same finite deadline. Only an absent group
  proves settlement, never EPERM itself; denied signals still refuse cleanup.
  If settlement cannot be proved, staging is retained and another producer refuses it. A hard kill can likewise
  leave staging: inspect the private cache and process ownership before manual
  recovery; there is no automatic adoption or broad cleanup command.

Exit 0 means created/reused/available. Exit 3 is an explicit cold miss (missing,
incompatible, busy, overridden or unsupported); preparation continues normally.
Exit 1 is a refusal/unexpected failure and stops preparation. Cancellation exits 130. A missing npm prerequisite can still make ordinary `--check` fail; the seed
check does not claim that the whole checkout is ready.

Rollback is simply to omit the option. Already-created private targets are normal
Cargo targets, with no ongoing dependency on cache lifetime. The cache consumes
space and may not pay for itself with a single consumer. No existing storage is
reclaimed, no host/global Cargo settings are changed, and no installed app update
is implied.

## T1079 physical-storage evidence

On a task-owned sparse APFS image, rustc/Cargo 1.98.0 (aarch64 macOS), four new
Pivan worktrees at `d09e4b6` ran equivalent default workspace builds, workspace test
compilation, and the local-CI `-D warnings -W unreachable-pub` build variant. Both
members of each pair built concurrently with unchanged debug/incremental settings.
Allocation used **whole isolated APFS container deltas**, not summed per-file `du`
and not free-space changes on the busy operator volume:

| Completed workload                              | Additional physical bytes |
| ----------------------------------------------- | ------------------------: |
| Two cold worktrees                              |             9,649,565,696 |
| Two seeded worktrees **including the new seed** |             8,711,479,296 |
| Net saved                                       |               938,086,400 |
| Seed alone                                      |               952,553,472 |

Each completed target was approximately 6.52 GB logical; the seed was approximately
961 MB logical. Seed creation took 41.71 s and cloning 2.48/2.51 s. Concurrent cold
dev builds took 68.25/68.94 s versus seeded 37.99/38.69 s; test and CI-flag stages
still performed their normal work. Seed hashes stayed unchanged and all cloned
files had independent inodes. These are one controlled host/workload's results,
not a universal percentage or speed guarantee. Compiler/config/source changes,
consumer count and later writes determine retained benefit. T1079 task state owns
the raw commands, allocation snapshots, logs and additional correctness/smoke proof.
