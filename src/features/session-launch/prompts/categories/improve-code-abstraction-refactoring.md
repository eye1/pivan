Category-specific analysis: Improve code abstraction/refactoring

- Before proposing scope or drafting the ticket, explicitly read `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool; this is a refactoring task-type requirement, not a universal existing-epic creation baseline.
- Inspect code hotspots, ownership boundaries, and architecture docs before proposing scope.
- Keep the candidate bounded and behavior-preserving, with validation seams and rollback risk called out explicitly.
- Avoid vague cleanup tickets; draft around a specific abstraction boundary or repeated pattern with observable maintainability benefit.
- For the finalized refactoring task packet, make the later-coder prereads explicit in checklist.md and applicable tech-spec.md: read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` before implementation/refactoring edits.
