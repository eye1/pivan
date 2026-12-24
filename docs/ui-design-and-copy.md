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

### Controls and feedback

Switching tabs must show at once which task this is and whether it needs the operator, always in the same place.

Use a visible label for a primary action or when an icon alone leaves the action or
its destination unclear. In Cockpit Git, [Refresh Git](../src/features/cockpit/ui/TaskCockpitGitStateTab.tsx)
is a familiar utility beside the **Changes** heading; in Session, the labeled
[AI Trace](../src/features/session-interaction/ui/MessageTraceControl.tsx) button names
where it takes you. Keep controls keyboard-operable, with accessible names, short
tooltips where useful (including for icon-only buttons), visible focus and sufficient contrast.

Use space in an existing header or a reserved gutter before adding a row. Never cover
content. Confirm success briefly in place without shifting content, and keep failures
visible. The [assistant copy controls](https://github.com/eye1/pivan/pull/1658) sit in
the reply header and code-block gutter, and replace the icon with a checkmark on success.
That placement suits these repeated actions; it doesn't make every copy action a
candidate for an icon alone.

In visual review, compare each rendered control with its neighbors at rest and during
feedback. Check hierarchy, density and placement as well as clipping and contrast:
a filled, labeled copy row can draw attention away from the reply even when it fits
and is legible.
