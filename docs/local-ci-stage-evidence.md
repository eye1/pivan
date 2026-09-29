# Local CI stage evidence

`npm run ci:local-full` still selects and satisfies the complete required profile.
In a supported task-scoped checkout it can reuse proven **ESLint**, **TypeScript/Vite build**
and **knip** results. Portable, frontend and Rust test suites always execute, as do
installation, formatting, guards, Rust/app builds and all other selected stages.
Hosted CI does not import these records. Unscoped contributor runs execute fresh.

```bash
npm run ci:local-full -- --force-fresh
```

Use this final-only option for a clean execution control or cache diagnosis. It
runs every selected stage; it does not change classification, assertions or test
enrollment. Fast/focused feedback cannot create final success records.

## What makes a result reusable

- Actual source bytes, modes, additions/deletions and ignored source inputs—not
  merely HEAD, the latest patch, or `origin/main...HEAD`.
- Installed Node/npm/dependency bytes, supported native libraries, OS build,
  effective environment and npm configuration. Only verified invocation-local
  Python routing adapter paths are normalized; their command bytes remain bound.
- Audited configuration owners and a bounded frontend import/type/CSS/HTML input
  graph. Unknown loaders, external inputs or changed unaudited configuration run
  fresh. The initial native-library contract supports macOS only.
- Build reuse also requires matching retained `dist` output, including
  `index.html`. Missing/changed output reruns the producer; nothing is restored.

Build and knip include Rust source too: Vite may import it as raw assets. Only the
pinned syntax-only ESLint rules exclude `.rs` bodies under `src-tauri/src` and
`src-tauri/crates`; native JS helpers, configuration and assets remain inputs.
This makes a Rust-only edit a conservative selective case, not permission to omit
Rust tests or to infer independence from directory names.

The three candidates share an initial source/runtime snapshot and a matching seal
after their execution span. Hits are provisional until that seal and the final
all-source/HEAD observation agree. A content-identical commit may reuse; a changed
upstream input can invalidate evidence even if absent from the outstanding task
diff. Configuration-owner fingerprints in `scripts/local_ci_runtime_inputs.py`
are explicit review boundaries, not version pins to update blindly. Review any
new readers/loaders before renewing a fingerprint; until then checks run normally.
This includes package/configuration fingerprints and new top-level discovery roots.
Custom generated-output locations inside the source tree also run fresh rather
than mistaking their output for source mutation.

Knip defaults its Jiti filesystem transpilation cache off: those generated files
would otherwise become mutable dependency inputs. An explicit caller override is
preserved, but makes reuse ineligible. Actual dependency bytes remain verified;
this does not exclude arbitrary compiler bytecode or weaken knip checks.

## Reporting, storage and failure

`Local CI timing:` retains current invocation time and labels reused stages
`outcome=reused`. Evidence diagnostics distinguish execution/reuse, verification
cost and original provenance; old duration is never presented as current test time.
A normal final success line is emitted only after every selected requirement is
satisfied and current-source verification finishes. Native Check/history/recovery
still consume their ordinary current command/receipt; these files grant no native
validation, recovery, merge or lifecycle authority.

Records live only under canonical task scratch:

```text
tmp/<epic>/<task>/local-ci-stage-evidence/<task-checkout-digest>/
  current.json, last.json, last.log
  success.json, success.log          # TypeScript/Vite
  lint-success.json, lint-success.log
  knip-success.json, knip-success.log
  key
```

JSON envelopes contain schema, input digest, current required-stage list/outcomes,
verification costs and original success provenance. Integrity signatures and log
hashes detect corruption; they are not attestations against the account that owns
the checkout. No raw environment/configuration secrets are retained.

An exclusive nonblocking Git-directory lock prevents overlapping invocations in
the same checkout. Its managed shell inherits the lease, so killing the
coordinator alone cannot admit a second check over a still-running child.
Atomic fixed-slot publications and provisional tombstones keep
failed, interrupted, partially written or newer failing focused checks from
resurrecting an older green. `last.json` is marked running before a new command
starts, so an interrupted verification is not an old completed manifest. Successful
focused feedback preserves prior proofs without promoting itself to final evidence.

Missing/corrupt/incompatible records or logs execute the affected stage. Source
mutation, unsafe storage, verification failure or conflicting checkout ownership
cannot produce a pass. Each log is capped at 32 MiB, metadata reads at 1 MiB and
retention at four checkout slots per task. Oversized logs cannot publish new reusable
successes; no unbounded history, background eviction or cross-task cache is added.
