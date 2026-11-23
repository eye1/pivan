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
- Public `diagnostics.ts` retains the timestamped in-memory snapshot for About; it
  is effectful, not domain. The native setup/readiness DTOs live in
  `shared/onboarding.ts`; consumers import that leaf directly.

Other features consume only named public entries. Preferences/About may read the
public diagnostics/readiness types; onboarding uses the public session-interaction
Pi auth dialog. Native workspace selection remains authoritative; the existing App
callback consumes the selected summary through the workspace API. Exact remaining
root DTO/format/typed-service edges belong to named app/platform/shared owners
in `tooling/frontend-ownership.json`. There are no onboarding legacy
edges or old onboarding forwarding modules. Shared selection diagnostics DTOs remain
at their existing path as an approved pure shared contract.

## Lifetime and approved behavior corrections

The operator-approved lifetime protections apply to these outcomes:

1. Review generations reject superseded scaffold results and stale errors, so a
   late review cannot overwrite a newer destination plan. Confirmation cannot admit
   an invalidated snapshot.
2. Disposed workflows suppress frontend follow-up IO, facts and `onWorkspaceReady`
   callbacks after clone completion; hook-owned picker/check/readiness completions
   are also ignored after disposal.

Already-admitted native work is not cancelled or rolled back. A frontend generation
is not native freshness, authorization or atomicity: native confirmation revalidation
is unchanged. Current preparation/confirmation failures remain visible. Continue
anyway remains launch-local and never marks failed checks healthy.

## Behavioral evidence and change-impact probe

Moved to [evidence](evidence/onboarding-workflows.md#behavioral-evidence-and-change-impact-probe).
