# Pivan — UI design and copy

Guidance for anyone changing Pivan's interface or its wording. Planning and smoke guidance link here. For what the product is, see the [product overview](product-overview.md).

## UI design and copy

Make the UI self-explanatory through naming, hierarchy, grouping, sensible defaults
and understandable interactions. Fix confusing representation or interaction before
adding explanation. Use operator language, not internal contract vocabulary.

- **Labels** concisely name a thing, action or state; they are not paragraphs,
  implementation notes or miniature runbooks.
- **Tooltips** briefly clarify, usually in one short sentence. A longer explanation
  is an exceptional, evidence-based choice, not forbidden by a character limit.
  Essential instructions and actions must remain accessible without hover, with
  keyboard/focus and assistive-technology equivalents where applicable.
- **Progressive disclosure** keeps essential meaning and status visible, useful
  existing specifics/actions in expanded details, and deep diagnostics in deliberately
  accessed existing diagnostic surfaces or documentation. Do not build diagnostics
  merely to move prose out of a label.
- **No repeated introductions:** a label, tooltip and expanded body should not repeat
  the same explanation. Details should add useful information, not another prose wall.
- **Honest compact status:** convey consequential uncertainty, freshness, errors,
  scope and units without dumping every implementation caveat into the surface.
  Brevity must not conceal safety or data-quality limitations.

For example, an illustrative storage summary might show **Worktrees** and
**29.3 GiB · Estimated**, with the optional tooltip “Estimated disk usage across
configured worktrees.” Keep app-wide versus workspace scope visible wherever that
changes interpretation. Expanded details should add useful existing specifics, not
repeat allocated-block, reclaimability and sample-age explanations verbatim; deeper
measurement caveats belong in existing diagnostics/docs. This is a placement example,
not mandated strings or a request for new measurement/breakdown capabilities. Likewise,
a destructive action's consequence or an unknown/error state must not disappear into
a hover-only hint just to shorten the screen.

Before finalizing UI-affecting work, planners identify what the operator needs to
understand/do and choose the smallest clear presentation: visible labels/status,
optional brief clarification, useful details and deep diagnostics. Carry proportionate
presentation decisions, relevant empty/error/loading states, accessibility and
consequential limitations into the existing plan/technical packet; a tiny label edit
needs no new form or mandatory section. Coders and review use this same intent.
Inspect actual rendered changed and adjacent surfaces for clarity, clutter, text
length, duplication and usability—not just string presence or successful rendering.
[Smoke evidence](dev-bridge.md#smoke-evidence-contract) owns proof and its limits.
