# Evidence — Session interaction (T0993)

← [Session interaction (T0993)](../session-interaction.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Change-impact probe

Before: explain a questionnaire interaction change through `lib/questionnaire`,
`QuestionnaireToolWidget`, `ActivityFeed` instance identity, provider draft callbacks and
surface-owned `PiHarnessPanel` answer send. Tests need mounted store/UI to inspect the
outbound sequence, though pure formatting tests exist. Input/auth/hydration each mix
transport sequencing with React ownership.

After: start at `features/session-interaction/domain/questionnaire.ts` for protocol,
validation and exact serialization, `ui/QuestionnaireToolWidget.tsx` for local answers,
and `application/inputCommands.ts` for facts-before-transport semantics. Transcript
planning and prompt history are domain view models; the existing UI keeps instance
identity and calls the launch-provider draft contract without another state owner.
A policy-only change needs no store, auth, event-router or native implementation read.
Direct command cases use explicit capabilities; the unchanged connected story still
proves production wiring. Hydration recovery is independently testable with real
shared transcript policy and deferred transport; Redux remains the stale/release
settlement authority. This reduces the reasoning boundary, not runtime cost.
