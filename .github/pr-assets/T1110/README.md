# T1110 — inspected source-app smoke

Captured and visually inspected against clean, synchronized source commit `8040393fd643477cb1482334ec788f34c2dcdc64`. This directory adds review evidence only; no executable source changes follow that smoke in this evidence commit. Final local CI on the complete PR head is reported separately in the PR.

## Fresh task, real Resume, durable close

[Inspected cockpit](01-fresh-default-resume-durable-close.png)

The actual app starts with absent task metadata and creates schema3/journal2 with an empty journal before helper mutation. Two real native workers exercise disconnected Resume; original evidence survives. Public source helpers execute a failing assertion, repair commit, final/smoke validation, exact Git squash proof and ordinary close without a helper notification channel. Supported evidence/source cleanup followed by another close is byte-identical. The capture shows Done/Complete, retained failed evidence and Connected/running physical facts, without claiming worker settlement.

## Native acceptance and approved successor

[Inspected cockpit](02-native-accepted-successor-cockpit.png) · [Inspected board](03-native-completion-board.png)

The v3 completion composition proves actual helper publication, native acceptance and exactly **one approved successor consumption** among three fixture workers. Real public source repair/squash/cleanup, large metadata, pending notification, idempotent retry and protected refusal pass. The board reports three Done and zero active tasks; the cockpit keeps durable closure separate from recorded physical running.

## Boundaries and cleanup

Only Pi/provider transport and remote PR responses are disposable fixtures. App Start/Resume, native admission/settlement, source harness, Git, filesystem watchers and UI projection are real. The workspace-drift banner belongs to the intentionally minimal disposable fixture, not the operator workspace. No operator task, installed app/helper or live migration is changed.

Both owned app process groups were stopped through the supported launcher; receipts confirm endpoints closed and evidence retained. Source dispatch markers correlate with each actual app PID. No screenshot is a grant of native authority or proof that the operator installation already runs this implementation.
