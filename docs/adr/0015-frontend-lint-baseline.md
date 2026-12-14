# 0015. Frontend lint limits and the hotspot baseline

Related guide: [frontend lint enforcement](../frontend-lint-enforcement.md).

## Context

Broad complexity thresholds of 20 or 35 were noisy across the frontend, while a ceiling that is too loose lets new hotspots in.

## Decision

- Production frontend code is capped at cyclomatic complexity 55 and cognitive complexity 80. The limits are evidence-based: they catch new hotspots without flagging the existing code broadly.
- A short list of known large hotspots is held at an exact-file baseline (cyclomatic 110; cognitive 220 for the activity feed files). They may not grow beyond the measured band without a focused refactor task. Hotspots are documented in the config rather than folded into unrelated refactors.
- The `no-harness-ui-dispatch` rule enforces the event-only contract in the routed owners (harness thunks, app events, Pi RPC subscriptions, feature event and application handlers). Only user gestures may dispatch UI intent actions. UI changes derive through selectors. The shared `dispatchedUserAction` helper recognizes `user[A-Z]` names plus explicit navigation, reveal and inspection actions and thunks, including raw slice members.

## Consequences

- Adding a file to the hotspot list needs its own justification; the default is to reduce complexity.

## Code location

- `eslint.config.mjs` — `noHarnessUiDispatch`, complexity and test-only `max-lines` rules. See [production file sizes](../development-testing.md#production-file-sizes) for the production cap.
- `frontend-tooling/eslint/architecture.mjs`
