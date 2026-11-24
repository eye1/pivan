# Evidence — Onboarding workflows (T1000)

← [Onboarding workflows (T1000)](../onboarding-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence and change-impact probe

Baseline: `1ea23698968f1d2a3244d274b113cc7924209ae2`, five specified suites / 49 tests.
Existing expectations remain unchanged except the two explicitly approved cases.

| Boundary              | Real collaborators                                                                                                                                                                                             | Replaced / evidence limit                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Connected wizard      | Real controller, gates, application, panels, form/review state and callbacks                                                                                                                                   | Workspace/Pi service capabilities and Pi auth dialog; no live clone/scaffold, auth or persisted-state claim              |
| Protected outcomes    | Select/validate/connect, remembered root, strict/warning/auth readiness, prepare/review/confirm, invalid input/review, cancelled picker and edited plan, incompatible clone, failure, late review and disposal | Doubled IO can establish sequencing/no follow-up, not native filesystem integrity                                        |
| Direct use cases      | Real gate and workflow with typed plan/report fixtures                                                                                                                                                         | Native capabilities; deterministic deferred success/failure, invalidation, disposal before and during setup refresh      |
| Adapter compatibility | Real workflow → `setupNative` → service wrapper                                                                                                                                                                | Tauri invoke/dialog only; exact prepare/confirm arguments and refresh order protected in `serviceInvokeWrappers.test.ts` |
| Enforcement           | Real ESLint config and inventory                                                                                                                                                                               | Synthetic valid/rejected imports, type/re-export/private bypasses, ambient effects and raw UI invoke                     |

To change setup validation/gating: action policy and the capability workflow name the
gate, reviewed input, refusal, errors, mutations and connected facts. A decision-only
change touches its domain policy and small input tests; a sequencing change touches
the application and direct capability story, not form setters. Panels are ordinary
consumers; connected stories prove the adapter wiring. Native admission is separate.
