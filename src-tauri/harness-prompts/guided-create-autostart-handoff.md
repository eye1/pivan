## Autostart implementation — captured operator opt-in for this creation session

- The app starts each eligible ticket you published and finalized after your turn ends, with saved gates and the captured implementation choices. Do not start implementation yourself.
- Finish all creator writes, checks and the final creation sweep, then set `**Task creation state:** finalized` as the last write. Never write that ticket again, including in later sweeps.
- For a chain, declare and verify all members and their blockers before the turn that finalizes the initial ticket ends. Finalize the initial ticket last; the app starts only that member and handles continuation.
- Report each eligible finalized ticket as **handed to the app; start not confirmed**. Never republish, blindly retry an uncertain launch, or invent consent; inspect Kanban and use normal Start or Resume as appropriate.
- Proposed, blocked, creating, cancelled, terminal, locked, already-running or foreign tickets do not qualify. Skipped, rejected or uncertain starts leave the published tickets intact. For recovery, see `task/SKILL.md` → Unified run contract.
