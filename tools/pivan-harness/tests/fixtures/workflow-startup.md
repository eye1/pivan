# Workflow-startup repair oracle (T1378)

`workflow_startup.json` is a minimum renamed replay of the operator's frozen
2026-10-20 provider evidence. Repository identity and local paths are sanitized;
run IDs, revisions, provider chronology and job facts retain their captured values.
No actors, credentials, private commit text, logs or workflow code are included.
The canonical workflow binding was captured read-only during implementation.

- Original run 39450892732: attempt 1, failure, path-as-name
  `.github/workflows/validate.yml`, complete total_count=0/jobs=[].
- Repair 39453555508: attempt 1, success, canonical name `Validate`, same workflow
  390709844/path, complete actual successful `unit` job. Its creation time is later;
  captured compare status `ahead` proves inclusion of the pinned original revision.
- Original immutable ID ends `88ef551733d40a15`. Baseline source 480fa6bf retained
  that exact original contract; independently bypassing only the name filter still
  hit the zero-job guard, while diagnostically bypassing both cleared it. These
  diagnostic substitutions are not production behavior or a test oracle.
- The renamed source fixture recomputes its immutable digest and preserves both
  original failure receipts unchanged. The later successful run is unnecessary.
- Explicit synthetic T0996 failure and T0997/T0998 unavailable sentinels have
  independent branch contracts. Before: active=4, failed=2, unavailable=2.
  After: active=3, failed=1, unavailable=2, resolved=1. Only T1378 settles.

Provider doubles bind exact argv to captured facts; unknown reads fail closed.
Public CLI, native snapshot, fresh-process restart, equivalent registration,
query bounds and CAS tests preserve IDs/history/controls. Negative cases mutate
one proof dimension at a time, never mock universal inclusion or job success.
No fixture authorizes live incident writes, provider reruns, worker launches,
installation, lifecycle changes, merging or resource cleanup.
