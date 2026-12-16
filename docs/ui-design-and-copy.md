# Pivan — UI design and copy

Guidance for anyone changing Pivan's interface or its wording. Planning and smoke guidance link here. For what the product is, see the [product overview](product-overview.md).

## UI design and copy

The general rules (self-explanatory UI, concise labels and tooltips, progressive
disclosure, honest compact status, event-driven refresh, presentation planning and
checking the rendered result and its contrast) are in the bundled
[ui-design skill](../src-tauri/harness-skills/.agents/skills/ui-design/SKILL.md).
Read it first; this page adds only what is specific to Pivan.

For example, an illustrative storage summary might show **Worktrees** and
**29.3 GiB · Estimated**, with the optional tooltip “Estimated disk usage across
configured worktrees.” Keep app-wide versus workspace scope visible wherever that
changes interpretation. Expanded details should add useful existing specifics, not
repeat allocated-block, reclaimability and sample-age explanations verbatim; deeper
measurement caveats belong in existing diagnostics/docs. This is a placement example,
not mandated strings or a request for new measurement/breakdown capabilities.

For Pivan, [Smoke evidence](dev-bridge/screenshots.md#smoke-evidence-contract) owns how the
rendered result is proved and the limits of that proof.
