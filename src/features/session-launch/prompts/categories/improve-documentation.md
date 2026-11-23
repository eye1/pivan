Category-specific analysis: improve documentation

- Derive the documentation corpus from the selected epic and its repo context: read the selected epic's epic.md and repos.json when present, and use a bounded grep/scan of the epic INDEX.md for relevant task/doc references instead of loading the full task index into context; then inspect only relevant repo-local docs such as README.md, docs/*, and release-note docs when they match the idea.
- Check whether recent code, product, or workflow changes in the selected repo context are reflected accurately in those docs before proposing scope; call out the exact drift or opportunity found.
- Optimize for compact agent-facing documentation: a brief useful codebase summary plus high-value read-on-demand routing that avoids expensive whole-codebase parsing without adding excessive mandatory context.
- Read `documentation` and apply its ownership table and budgets: prefer moving or deleting content that has another owner, is history or is repeated over rewording it.
- Check duplicate or overlapping documentation tasks before drafting, and keep the candidate to one small, high-value docs improvement unless the operator explicitly asks for a broader audit.
