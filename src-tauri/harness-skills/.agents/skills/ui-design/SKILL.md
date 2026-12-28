---
name: ui-design
description: >
  Default UI design and copy guidance for any repository: self-explanatory,
  compact interfaces, event-driven refresh, and checking the rendered result
  and its contrast. TRIGGER before planning, implementing or reviewing
  UI-affecting work, including labels, tooltips, status, layout and data
  refresh. The repository's own UI guidance adds to or overrides it.
---

# ui-design — clear, compact, checked on screen

The default for interfaces that people operate. Read the repository's own UI
guidance as well: where it is more specific or differs, it wins.

## Plan the presentation

Before finalizing UI-affecting work, decide what the user needs to understand or
do, then choose the smallest clear presentation: visible labels and status,
optional brief clarification, useful details, and deep diagnostics. Carry
proportionate presentation decisions, relevant empty, error and loading states,
accessibility and consequential limitations into the existing plan or spec. A
tiny label edit needs no new form or mandatory section. Implementation and review
use the same intent.

## Make it self-explanatory

Make the UI explain itself through naming, hierarchy, grouping, sensible defaults
and understandable interactions. Fix confusing representation or interaction
before adding explanation. Use the user's language, not internal contract
vocabulary.

- **Compact layout.** Spend space on content and controls. Labels, tooltips and
  panels hold no explanatory paragraphs or implementation prose.
- **Labels** concisely name a thing, action or state; they are not paragraphs,
  implementation notes or miniature runbooks.
- **Tooltips** briefly clarify, usually in one short sentence. A longer
  explanation is an exceptional, evidence-based choice, not forbidden by a
  character limit. Essential instructions and actions stay reachable without
  hover, with keyboard, focus and assistive-technology equivalents where
  applicable. A destructive action's consequence or an unknown or error state
  must not disappear into a hover-only hint just to shorten the screen.
- **Progressive disclosure** keeps essential meaning and status visible, useful
  existing specifics and actions in expanded details, and deep diagnostics in
  deliberately opened diagnostic views or documentation. Do not build
  diagnostics merely to move prose out of a label.
- **No repeated introductions.** A label, tooltip and expanded body do not repeat
  the same explanation; details add information, not another prose wall.
- **Honest compact status.** Convey consequential uncertainty, freshness, errors,
  scope and units without dumping every implementation caveat onto the surface.
  Brevity must not hide safety or data-quality limitations.

## Keep data fresh by events

Refresh shown data when something changes: an event, notification, subscription
or the user's own action. Use timed refresh only where no event source exists,
and never let any refresh disturb active work: focus, scroll position, input or
selection stay where the user left them.

## Check the rendered result

Before handing work back, look at the actual rendered changed and adjacent
surfaces, not just string presence or a clean build. Check for broken, missing
or misplaced widgets and rendering glitches, and verify contrast: at least
4.5:1 for text and 3:1 for control edges and focus indicators. For layout
changes, check the narrowest supported size and the largest size people use,
with realistic long values.

Name what could not be checked visually in the final report.
[Smoke testing](../smoke-testing/SKILL.md#assert-behavior-inspect-evidence-report-limits)
owns what counts as evidence and how to record it.

### What users notice

Builders and reviewers: check each point on every screen in the captures.
Before handoff, builders check their own captures and report flaws in parts
they did not change rather than widening the task.

- **Emphasis follows importance.** The figures and names users came for are the strongest thing on screen: size, weight, brightness or colour. Something important in small grey text is a flaw, and so is a side detail that shouts.
- **What waits for the user looks like it.** A button or question stands out, is easy to read and says its choice in a few words. What is finished looks finished.
- **Same kind, same look.** Labels, values and boxes of one kind share a style.
- **What belongs together sits together.** Put a value beside its label or row, and a control beside what it acts on.
- **Text stays whole.** Names and labels do not break in the middle, get cut off or wrap while there is room beside them.
- **Space is used.** No large empty area beside something cramped.
- **Every element says something.** What repeats another element, states the default or answers a question nobody asks should go.
