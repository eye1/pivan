<a id="onboarding-workflows-t1000"></a>

# Onboarding workflows

## Ownership and entrypoints

`src/features/onboarding/` owns setup/readiness, not native workspace authority:

- `ui/WorkspaceSetupWizard.tsx` is the public wizard; existing callback props and
  panels are unchanged. `hooks/useStartupGateState.ts` is the public root-keyed
  launch gate used by App. No additional Redux or persistent selection owner exists.
- `domain/startupReadiness.ts` is the public pure readiness projection, including
  separate model availability/provider authentication and unchanged warning-only
  behavior. `domain/workspaceActionGate.ts` owns Git/GitHub/Python action gating.
  `domain/workspaceSelectionDiagnostics.ts` is the public pure formatter used by
  About and setup; path/command projections remain private domain modules.
- `application/setupWorkflow.ts` sequences initial load/readiness, folder
  pick/validation, connection, clone and scaffold through `SetupCapabilities`.
  Actions receive the current prerequisite gate. Prepare emits the reviewed plan
  and its generation; confirm receives that explicit snapshot. Connection and
  successful confirmation refresh setup facts before reporting a connected
  workspace. Incompatible clones report the retained path and validation without
  selecting a workspace. Active failures carry the original error and action verb.
- Domain helpers derive clone targets and select the message for each outcome.
  `hooks/useWorkspaceSetupFlow.ts` maps outcomes to React form, steps, busy/error,
  reviews and readiness. The workflow retains no duplicate form or plan state;
  it tracks review generations and lifetime only. Input changes invalidate
  reviews, and StrictMode gets a fresh workflow for every effect setup.
- `adapters/setupNative.ts` composes the platform-owned `services/workspace.ts`
  and `services/piReadiness.ts` without changing command names, payloads or reports.
- Public `diagnostics.ts` retains the timestamped in-memory snapshot for About; it
  is effectful, not domain. The native setup/readiness DTOs live in
  `shared/onboarding.ts`; consumers import that leaf directly.

Other features consume only named public entries. Preferences/About may read the
public diagnostics/readiness types; onboarding uses the public session-interaction
Pi auth dialog. Native workspace selection remains authoritative; the existing App
callback consumes the selected summary through the workspace API. Exact remaining
root DTO/format/typed-service edges belong to named app/platform/shared owners
in `frontend-tooling/frontend-ownership.json`. There are no onboarding legacy
edges or old onboarding forwarding modules. Shared selection diagnostics DTOs remain
at their existing path as an approved pure shared contract.

## Lifetime and approved behavior corrections

The operator-approved lifetime protections apply to these outcomes:

1. Review generations reject superseded scaffold results and stale errors, so a
   late review cannot overwrite a newer destination plan. Confirmation cannot admit
   an invalidated snapshot.
2. Disposal suppresses frontend follow-up I/O, outcomes and `onWorkspaceReady`
   callbacks, including late picker, validation and readiness completions.

Already-admitted native work is not cancelled or rolled back. A frontend generation
is not native freshness, authorization or atomicity: native confirmation revalidation
is unchanged. Current preparation/confirmation failures remain visible. Continue
anyway remains launch-local and never marks failed checks healthy.
