# Onboarding workflows (T1000)

## Ownership and entrypoints

`src/features/onboarding/` owns setup/readiness, not native workspace authority:

- `ui/WorkspaceSetupWizard.tsx` is the public wizard; existing callback props and
  panels are unchanged. `hooks/useStartupGateState.ts` is the public root-keyed
  launch-local state used by App's wizard callbacks. Saved workspace hydration opens
  the main app immediately without mounting the wizard; it is not a readiness gate.
  No additional persistent selection owner exists.
- `domain/startupReadiness.ts` is the public pure readiness projection, including
  separate model availability/provider authentication and unchanged warning-only
  behavior. `domain/workspaceActionGate.ts` owns Git/GitHub/Python action gating.
  `domain/workspaceSelectionDiagnostics.ts` is the public pure formatter used by
  About and setup; path/command projections remain private domain modules.
- `application/setupWorkflow.ts` receives narrow `SetupCapabilities<Workspace>`.
  Prepare returns a reviewed plan plus validity generation; confirm receives that
  explicit snapshot and the current gate. Selection/confirmation refresh setup
  facts before returning a connected outcome. Incompatible clone facts retain the
  native path/validation without declaring a selected workspace. Active errors
  propagate unchanged. `null` means refused, superseded or disposed: publish nothing.
- `hooks/useWorkspaceSetupFlow.ts` owns React form, step, busy/error, readiness
  reports and reviewed-plan values. Workflow instances own only validity generations
  and lifetime, never a second copy of form/plan state. Input changes invalidate
  reviews. Each effect setup gets a fresh instance for StrictMode cleanup safety.
- `adapters/setupNative.ts` composes existing typed workspace/Pi transport. Directory
  selection and readiness reads remain thin UI lifecycle calls; no wrapper-only
  application use cases. `services/workspace.ts` and `services/piReadiness.ts` remain
  platform-owned with identical command names, payloads and native report semantics.
- Public `diagnostics.ts` retains the timestamped in-memory historical snapshot for
  About; it is effectful, not domain. Current selected-workspace template diagnostics
  have a separate transient Redux lifetime in preferences (see
  [preferences diagnostics](preferences-diagnostics.md#current-selected-workspace-template-diagnostics-t1051));
  About omits historical template warnings so they cannot override a clean recheck. The native setup/readiness DTOs live in
  `shared/onboarding.ts` and are re-exported by the existing root type facade.

Other features consume only named public entries. Preferences/About may read the
public diagnostics/readiness types; onboarding uses the public session-interaction
Pi auth dialog. Native workspace selection remains authoritative; the existing App
callback consumes the selected summary through the workspace API. Exact remaining
root DTO/format/typed-service edges are attributed to final platform/shared
composition T1003 in `tooling/frontend-ownership.json`. There are no T1000 legacy
edges or old onboarding forwarding modules. Shared selection diagnostics DTOs remain
at their existing path as an approved pure shared contract.

## Lifetime and approved behavior corrections

T1000's pre-extraction connected tests reproduced two defects; the operator explicitly
approved changing only these outcomes:

1. A late initial scaffold review could overwrite a newer destination plan while
   leaving the new path displayed. Review generations now reject superseded results
   (and stale errors); confirmation cannot admit an invalidated snapshot.
2. A confirmed clone completing after wizard unmount could fetch setup state and
   call `onWorkspaceReady`. Disposed workflows now suppress frontend follow-up IO,
   facts and callbacks; hook-owned picker/check/readiness completions are also ignored.

Already-admitted native work is not cancelled or rolled back. A frontend generation
is not native freshness, authorization or atomicity: native confirmation revalidation
is unchanged. Current preparation/confirmation failures remain visible. Continue
anyway remains launch-local and never marks failed checks healthy.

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

Probe (not a product change): explain a setup validation/gating modification.
Before, a reader traversed panels, a mixed React/native sequencing hook, startup
policy and service contracts; workflow tests required mounting React. After, action
policy and the capability workflow name the gate, reviewed input, refusal, errors,
mutations and connected facts. A decision-only change touches its domain policy and
small input tests; a sequencing change touches the application and direct capability
story, not unrelated form setters. Panels remain ordinary consumers. Existing
connected stories still prove the adapter wiring; adding interfaces has not replaced
them with mocked internal collaborators. Native admission is deliberately outside
this probe. Source reversion needs no data migration.
