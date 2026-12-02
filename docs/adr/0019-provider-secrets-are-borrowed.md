# 0019. Provider secrets are borrowed for transport only

## Context

Pi owns credential and provider semantics. Pivan only moves login and logout traffic to it.

## Decision

- Secrets are borrowed for transport and never stored by the coordination layer.
- Request types deliberately implement neither `Debug` nor `Serialize`, so a secret cannot reach a log, a diagnostic or a persisted file by accident.

## Consequences

- Adding a derive to these types is a security change.

## Code location

- `src-tauri/crates/pivan-application/src/pi_auth/mod.rs`
