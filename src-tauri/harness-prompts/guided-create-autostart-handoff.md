## Autostart implementation — captured operator opt-in for this creation session

Follow `task/SKILL.md` → Unified run contract and `pivan-harness task-start --help` for the separate verified handoff, not another publication:

- For each eligible ticket published here, finish all creator writes, required spec/finalized creation state, checks and the final creation sweep BEFORE calling `pivan-harness task-start "<absolute-created-task-path>"`. Never republish to request launch.
- For a requested executable chain, finish declaration and verification of ALL members under the common chain contract, then hand off only the initial task. Its opted-in start approves the unchanged declared snapshot once; never independently start downstream members. Continuation waits for canonical finalization and native settlement, with no manual registration step.
- The app starts a separate background Kanban worker with saved gates and the captured implementation selection (App defaults when unset). Do not implement in Create or weaken task/epic gates. After requesting handoff, stop writing that ticket, including later sweeps; the worker may already own it. Finish other tickets independently and summarize without rewriting handed-off state.
- Report the actual per-ticket disposition. Submitted/claimed/unknown is not started. Preserve request/session evidence, inspect retained outcomes and use normal Kanban Start or Resume as appropriate; never blindly retry an uncertain launch, fabricate consent or use an alternate API. Missing capability requires a coordinated app/runtime upgrade or manual recovery.
- Preserve eligibility and safety gates: Proposed, blocked, incomplete, cancelled, terminal, already-running or foreign tickets must not auto-start. Skipped, rejected, failed or unavailable outcomes leave the published tickets intact.
- Never hand off a ticket whose first step waits on an operator decision; report it and leave it unstarted.
