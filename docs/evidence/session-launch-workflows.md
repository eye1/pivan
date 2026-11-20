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
