# Evidence — Session launch workflows

← [Session launch workflows](../session-launch-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence and reasoning cost

An operator-approved startup-close regression test protects the corrected behavior.

| Boundary              | Real                                                                                                                                                 | Replaced / limit                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Connected provider    | Ordinary workflow, preference policies, context/provider, tab/draft presentation and Redux reducers; launch → switch → selected resume → close story | Native RPC and event-hook readiness stand-in; not native process or persisted-state proof |
| Connected guided      | Guided workflow, actual prompt builder, naming/preference adapters, Redux and landing/failure outcomes                                               | Native template/RPC/consent capabilities; no provider execution                           |
| Direct application    | Lifetime, launch/close/guided sequencing and preference decisions                                                                                    | Deferred external capabilities/effect records; no React or store required                 |
| RPC/adapter contracts | Existing typed wrapper serialization and preference/naming suites                                                                                    | Tauri invoke/listen and RPC responses; no disk authority inferred                         |
| Dependency checks     | Real ESLint configuration, complete ownership, exact edges, inward rejection and valid controls                                                      | Synthetic import probes, including types/re-exports                                       |

To change launch model/thinking precedence, start at `application/preferences.ts` and
its two pure preference policies; request inputs make sampling and warning-label
differences explicit. The ordinary/guided workflows show where preferences fit. A
policy-only change needs no consumer edit; connected stories guard wiring.

## Migration handoff

`tooling/frontend-ownership.json` declares feature owners, explicit outside-feature
assignments and exact named permissions; feature files are folder-owned and remain
in complete browser coverage/graph checks. Twelve old paths were removed,
with all static production/test consumers migrated. Public entries are named modules,
not permission for private application imports. Existing pure/transport/UI checks
cover relocated owners; shared thinking capability normalization is explicitly pure.
No blanket dependency or dead-code exclusions were added.

Remaining exact outer edges are attributed to successor responsibilities:

- T0993: provider presentation/interaction, questionnaires and Pi RPC state projection.
- T0995: consent/admission and Kanban launch callers.
- T0996: resume assignment/history/cockpit projections.
- T0999/T1001: repair context and Git/monitoring projections.
- T1002: preferences state/pickers; launch policies already have their own owner.
- T1003: final composition of root DTOs/store/transport/template-loading adapters.

The inventory uses T1003 for retained outer composition edges and T0993 for provider
presentation edges; inward code has no legacy exceptions. Transport services remain
in place for current external consumers. No backend/harness implementation changed.
See [feature boundaries](../frontend-feature-boundaries.md) and [session event workflows](../session-event-workflows.md).

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/session-launch-workflows.md — Session launch workflows (baseline L3)

``````````text
T0992 owns frontend ordinary launch/close/resume coordination and guided Create
launch, not native admission/process ownership, Kanban execution, or transcript/auth.
``````````

### 2. docs/session-launch-workflows.md — Session launch workflows (baseline L6)

``````````text
Background creator delegation (T1443): [public input, lifetime and authority](task-create-session.md). `useCreatorRequests` reconciles native facts through the existing guided thunk without landing navigation or a success readiness notification; the user selects the registered creator in Sidebar AI Sessions. Manual Create remains foreground. Request defaults ignore the remembered autostart Boolean.
``````````

### 3. docs/session-launch-workflows.md — Public contracts and single owners (baseline L41)

``````````text
Known epic grouping (T1680) and display type (T1714: epic/creator/task/other) are
optional native display metadata, independent of the Pi-owned name and transient
launch authority. Native context changes and correlated saved
identity observations publish a bounded, atomic sidecar bound to canonical workspace,
transcript/header and file inode. Identity-changing commands revoke inherited capture;
old writers cannot replace newer associations. Selected Resume reads that exact file's
companion before startup, validates workspace/catalog membership and projects it through
the existing placement/interaction holds. Known types are captured at ordinary/epic,
guided and task Start seams through a display-only option, never a Start claim.
Selected Resume's unknown type is absence, not an instruction to overwrite a known
type with ordinary. Current task/context controls association as before; a different
runtime history or workspace discards the saved fallback. Saved types do not override
explicit launch identity or supply task assignment, shell context, automatic naming,
navigation, creator publication or execution permission. Missing metadata is compatible
absence; unusable metadata is diagnosed without blocking history Resume or rewriting
transcripts. Existing bounded canonical Epic assistant name recognition is retained;
there is no guessing/backfill for arbitrary old names. Durable type takes precedence
over this legacy cosmetic-name recognition, so renaming an ordinary session to a
canonical-looking label cannot promote it or rewrite its type. Epic-only v1 remains
group-only.
The v2 companion uses the same exact identity/key and generation fence. New readers
accept v1; absent fields preserve prior facts on an eligible update. Old strict v1
readers/writers refuse v2, so rollback loses display recovery but cannot erase newer
facts through that writer. This is not mixed-version display interoperability or a
bulk migration; malformed/unsupported records remain untouched.
``````````

### 4. docs/session-launch-workflows.md — Public contracts and single owners (baseline L67)

``````````text
Thin Redux thunks remain adapters at their current paths. Selected resume history
loading retains its existing cockpit inference/artifact/diff owners; launch awaits
it through a capability rather than importing Redux into the workflow. Selected
history publishes recorded activity/diffs before awaiting inferred-task artifact IO,
so pending task reads cannot withhold valid historical edits. A cancelled launch
rejects late history publication; activation keeps its own originating-session guards
and error propagation. Event listener readiness still comes from T0991's real event
subscription through the panel callback.
``````````

### 5. docs/session-launch-workflows.md — Public contracts and single owners (baseline L76)

``````````text
Cross-owner admission is tight (T1019) without changing these internal APIs. Application
workflows, the preference-composition index, presentation parts, guided thunk and
feature-local intake helpers have only owning-feature/test callers and are not
public imports. Existing naming/preference adapters, context/provider, shell status
projection and shell-facing UI/hooks remain public for actual consumers. The
[public contract inventory](frontend-public-contracts.md) records every retained
consumer class; no facade or new provider lifetime is introduced.
``````````
