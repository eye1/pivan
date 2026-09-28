# T1058 actual-app recovery smoke

Two disposable development-app (0.1.48) runs exercised the real frontend, native
Start/settlement, source packaged observer, native ledger/admission, preserved
history startup and canonical checkpoint. The installed operator app was untouched.

Only external Pi/model and GitHub transports were deterministic fixtures. The
source CLI used the real managed-tool adapter with a fixture-local absent managed
root to select the no-network GitHub executable. Observer results, native authority,
claims and canonical checkpoints were not mocked.

## Observed results

| Scenario                                                | Original → resumed fixture PID | Result                                                                                  |
| ------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------- |
| Newer applicable pending run (`app-smoke9`)             | 86567 → 89549                  | Exact history resumed once; canonical QA checkpoint passed; request remained pending    |
| Successful replacement retires requests (`app-smoke11`) | 98453 → 1898                   | Exact history resumed once despite zero active requests; canonical QA checkpoint passed |

Both scenarios verified:

- Fresh UI Start generated the original native CI-stop receipt. Its external
  fixture process disconnected before exclusive native history recovery.
- Exactly one machine recovery prompt went to T0001's preserved history/run
  lineage. Its receipt became accepted; the real digest-bound checkpoint returned
  `Checkpoint complete: qa`, exit 0. The task stayed unfinished/running.
- Historical failure and replacement observations remained recorded. Pending was
  not presented as success. Reconciliation consumed zero corrective admissions.
- Explicit Close natively revoked T0002, including its independent durable marker
  when the ledger was busy. T0003's real outstanding question stayed unanswered
  and prevented recovery. T0004 stayed Done without a worker.
- Active tab, cockpit visibility and document tabs were unchanged by recovery.
- Each owning supervisor stopped its process group and confirmed closed endpoints.
  No operator task/session, installation or runtime grant was modified.

## Screenshot inspection

[Recovered task and protected refusals](01-native-exact-history-recovery-with-protected-refusals.png)
shows the final pending scenario: T0001 in QA at 50% with a live-session dot after
its checkpoint. T0002 (explicit Close) and T0003 (question) retain failed review
states, with the Kanban board still selected. The success variant was also captured
and inspected with the same expected layout. The synthetic workspace intentionally
has a scaffold-drift banner. The Done control is outside the viewport and was
verified from canonical state, not inferred from the image.

Native receipts, exact process/history bindings and checkpoint results—not the
screenshot alone—prove authority and single delivery.

## Findings and limits

Actual-app testing found and corrected a missing native coverage DTO, late
cooperative writer exclusion, and request-state-driven monitor restarts cancelling
native delivery. Regression tests cover typed round-trip/legacy metadata, writer
exclusion before claim and during recipient confirmation, stable pending/retirement
cadence, and preserved lifecycle cancellation. No safety guard or retained claim
was weakened, deleted or replayed to obtain a pass.

Task scratch `app-smoke9/report.json` and `app-smoke11/report.json` retain raw
observations, native receipts, command results, unchanged UI assertions, source-file
hashes and cleanup. Earlier setup/diagnostic attempts remain separately recorded.
One read-only UI query timed out after successful recovery in the success variant;
only that query was repeated, not Start, admission or delivery.

This is no-network provider-substituted smoke, not installed-app adoption,
real-provider credentials testing, autonomous model adherence or release evidence.
Matching app and packaged helpers still require ordinary coordinated adoption.
The final synchronized full-profile result is recorded separately in PR/task state.
