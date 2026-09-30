# Operator override records

Pivan-authored gates can accept a scoped operator decision only through a versioned operator override record. The record is evidence of an allowed exception, not proof that a failed check passed and not authority to bypass non-Pivan boundaries.

Supported first-wave gates:

| Gate | Effects | Required target binding | Required evidence |
| --- | --- | --- | --- |
| `local-validation.final` | `allow-publication`, `allow-terminal-close` | `taskPath`, `repository`, `revision` | `failed-check`, `diagnosis`, `focused-proof`, `operator-approval` |
| `hosted-ci.failed` | `allow-terminal-close` | `taskPath`, `repository`, `pr` | `failed-check`, `local-proof`, `operator-approval` |
| `live-continuation.needs-operator` | `allow-continuation` | `taskPath`, `runId`, `rpcSessionId`, `sessionPath` | `gate-state`, `operator-approval` |

Each record has `schemaVersion: 1`, a 64-hex `id`, `state: accepted`, declared `effects`, target bindings, explicit operator provenance (`native-operator-message`, `task-trace-explicit`, or `creation-contract`), bounded evidence, expiry and consumption fields. Unknown versions, unsupported gates/effects, stale targets, missing provenance/evidence and replayed single-use continuation records fail closed.

Impossible boundaries remain impossible: protected branch/API refusals, missing credentials/network/tool capability, security/secret/destructive data decisions, and manual deploy/release/install/production mutations outside explicit task scope. Helpers must report those as impossible or blocked, not as overrideable.

After a valid record exists, agents should not ask the same override question again. They should proceed to the next supported action and report only a new blocker. Helper wording must say `operator-approved override`, `exception`, `waived`, or `cancelled`; never say a failed or unrun check passed.
