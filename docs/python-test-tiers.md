# Python test tiers and workers

## Supported commands

Local final harness/full profiles explicitly select the **routine** retained
Python contract and default to **six** top-level pytest workers:

```bash
npm run ci:local-full
PIVAN_HARNESS_WORKERS=1 npm run ci:local-full  # explicit serial; no xdist args
PIVAN_HARNESS_WORKERS=4 npm run ci:local-full  # lower-resource control
PIVAN_PYTHON_TIER=exhaustive npm run ci:local-full
```

Local applicability still decides whether Python is needed: a docs/frontend-only
profile does not acquire a Python suite merely because a tier variable is set.
For an independently runnable Python-only qualification from the source checkout:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests -q --pivan-python-tier=routine -n 6 --dist=load --max-worker-restart=0 --durations=30
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests -q --pivan-python-tier=exhaustive -n 6 --dist=load --max-worker-restart=0 --durations=30
```

Focused commands remain diagnostic, not a substitute for the synchronized final
profile or independent smoke. Their explicit pytest `-n` argument is not derived
from `PIVAN_HARNESS_WORKERS`. Bare developer pytest and bare unittest run the whole
retained suite, without implicit filtering. `test-all.sh` uses canonical portable
enrollment (exhaustive by default, six workers), then its separate frontend/Rust
owners; it is not proof of the required local CI profile.

Local suite profiles and `test-all.sh` accept only integer worker overrides **1–6**,
not `auto`, padded integers or silent CPU-based lowering. Serial one omits xdist;
parallel requires pinned xdist/execnet from `scripts/pivan-python-requirements.txt`.
The runner preserves `--dist=load`, `--max-worker-restart=0`, original failures and
owned interruption cleanup. It never installs Python dependencies. Provision the
managed runtime through authorized installer adoption, or use a contributor venv
with the committed pins. Source delivery does not upgrade an installed runtime.
Do not inject independent worker flags through pytest configuration/PYTEST_ADDOPTS.

## Selection and enrollment

Only `routine` and `exhaustive` are accepted. `scripts/python_pytest_tier.py` is the
source-owned pytest selector loaded by portable conftest. Explicit
`@pytest.mark.qualification` cases are omitted only by routine selection; new
unmarked cases remain routine. Unknown markers fail collection. Exhaustive always
includes routine and qualification, never only the expensive subset.

The portable workflow wrapper schedules 17 isolated `scripts.tests` unittest
modules. `scripts/python_unittest_tier.py` selects actual child identities;
`@qualification` on a child method declares expensive retained qualification.
Bare unittest ignores that scheduling annotation and runs all methods. No module
adapter starts a nested suite-level xdist pool. Bounded disposable worker/installer
contract probes intentionally create fixture workers; they never recursively run
the portable suite and their processes belong in resource observations. The
separately scheduled installer-Git pytest adapter runs serially. Output distinguishes outer selected/passed/failed/skipped
results from actual nested child selected/ran/skipped/failure-event counts.
Parallel pytest's deselection accounting is worker-local; use serial
`--collect-only` for exact before/after node inventories. Empty selections are not
successful coverage.

Other script owners remain separate: Web Inspector CLI under final harness and
hosted harness; backend architecture guardrail unittest under Rust; disposable
launch contracts under frontend Vitest. Fixture imports from test modules and
native/frontend fixture drivers remain supported; module names alone do not prove
an execution owner. `test-all.sh` does not repeat those unittest modules through a
second discovery list.

## Routine assurance and exhaustive qualification

Routine retains cheap metadata/schema/parser/clock truth tables and representative
real destructive/public boundaries. Lock-policy combinations call the actual
Python decision owner without recreating a Git workspace and shell per input;
representative shell tests still prove forwarding, refusal and unchanged bytes.
Manual source removal retains receipt/legacy removal, branch drift, locks,
physical aliases, stale proof, source changes, cancellation and preservation.
Its broader historical and checkpoint/OS-use permutations remain exhaustive.
Only four ownership-reset tests collapse an equivalent incoming receipt/legacy
axis; supported legacy behavior is not removed.

Malformed PR transport uses minimal fixtures because it fails before source
qualification. Delivery decision fixtures execute fresh real helper children
in-process instead of repeating CLI startup; public CLI, transport, journal,
source-integrity, merge and finalization proofs remain independently enrolled.
Expanded CI-dispatch/input permutations, deliberate ten-second publication
exhaustion, Cargo generation/interruption and native installer qualification are
explicit exhaustive cases. Scheduling is not quarantine, retry, result reuse or
permission to bypass a failed guardrail.

## Hosted qualification and prerequisites

Routine Linux `harness-tooling` uses the same routine selector and six workers.
`nightly-python-qualification.yaml` independently schedules the complete retained
suite on Linux and macOS at 02:30 UTC and supports manual dispatch. The two jobs do
not depend on the Tauri/coverage workflow, do not skip unchanged source based on
unrelated build success, and run the complete portable suite followed by each of
the three separately owned Python callers once. They retain
source/platform/CPU/memory facts, portable JUnit and full logs with actual child
and separate-owner outcomes. Six is a requested default, not a universal hosted speed guarantee;
resource contention or failure still requires diagnosis and a truthful result.

Nightly provisions pinned Python dependencies, Node, Rust and compatible Git.
`PIVAN_INSTALLER_SMOKE_PYTHON` is set to the setup-python interpreter for the
**disposable temporary-runtime** install/upgrade/repair test, never a system or
operator runtime install. Without that explicit prerequisite, exhaustive local
logs report its skip; do not claim native installer coverage from that run.
Platform-specific Bash/macOS checks likewise report explicit skips and are
covered on the appropriate nightly platform. Pending/unavailable hosted results
are not green and local performance does not prove hosted performance.

Compare redesign at a fixed worker count before attributing gains to six workers.
Retain exact source, wall/user/sys time, host load, toolchain and cache conditions;
pytest setup/call duration sums are worker time, not additive wall savings. A
per-process RSS high-water is not simultaneous aggregate worker memory.
