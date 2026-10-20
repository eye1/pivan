# Successful rerun oracle — T1373

Sanitized source-only provider replay, captured 2026-10-20. No live task/control
mutation or provider rerun is part of setup or replay. `successful_reruns.json.gz`
contains only CI request/history contracts, exact provider attempt metadata/jobs,
complete input trees and compare summaries. Private intake originals and SHA-256
manifest remain outside source in the owning task scratch.

| Immutable contract suffix | Run | Required revision | Expected |
| --- | --- | --- | --- |
| T1368 / 0d495c821fa9d5a9 | 39396185932 | d3471e4b10e40874b3342788409cedb022e0f14d | settled by actual attempt 2 |
| T1372 / 0984b80f0834fa3b | 39397192280 | cee026351d3b2c085c2288b0ed541e2ee3a57b82 | settled by actual attempt 2 |
| T1372 / 447986205c3d27dd | 39397192280 | b83f63e0eeecb711e37e55af625e2478d763af8e | settled by included revision and effective checks |

All full IDs retain the `E0005-<task>-codexa-bh-pivan-feature-` prefix. Attempt 1
has the actual failed classifier plus skipped downstream jobs; attempt 2 has ten
or eleven actual successes and supported conditional skips. Original receipts
have null attempts and remain byte-equivalent. New successes identify attempt 2.
Input trees retain actual Git blob identities; no universal inclusion/input mocks
supply the oracle. On baseline `392ca341`, public domain observation retains
T1368 active1/failed1 and T1372 active2/failed2, resolving none. T1368's unrelated
retained main success does not substitute for the direct rerun proof.

`--setup` enrolls only the three targets. `--setup-smoke` additionally retains the
frozen T1372 c942f93e pending contract and adds explicitly synthetic T0998 failed
CI on a separate branch. Expected target resolved=3; aggregate active=2/failed=1,
not global clearance. Synthetic failed-only/permutation tests are separately
constructed and never reclassify real captured facts. T1372's independent hosted
performance requirement is not waived by workflow success.

`test_successful_reruns.py` exercises actual public CLI/restart/registration,
legacy association, adversarial protocol and failed-only composition. The native
Remote CI replay uses the same public subprocess transport and provider fixture;
no worker, merge delegation or lifecycle effect is invoked.
