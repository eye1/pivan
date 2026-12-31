# Epic templates

[Create task](#create-task-templates) uses templates to shape tickets. [Epic assistant](#epic-assistant-templates) uses them to start a conversation. Both can read epic-local Markdown presets; neither grants consent.

## Create task templates

Create task always offers General and the built-in types, including **Optimize CI**, **Remove dormant code** and **Dependency audit**. An existing epic
can add guidance-only presets from `epics/<E000N-slug>/task-templates/*.md`.
These are workspace-authored content, not installed scaffold defaults. They do
not replace the common guided-creation contract, add form fields, or grant
execution/release consent. On an existing epic, **Rough idea is optional** for
any built-in type or valid epic-local preset. With no additions, Proceed starts
clarification from the selected guidance and asks for material missing details.
General task still needs text or a supported screenshot.
[Epic retrospective](#epic-retrospective) is only for an existing epic.
Pending or invalid attachments block Proceed for every type.

The initial Create prompt groups supplied context separately from common creation
requirements and conditional attachment/handoff requirements. App-provided launch
metadata and compact workspace summaries are bounded data, not executable examples.
It labels and bounds **original template/type guidance** first, followed by
**operator additions** from the dialog. Each supplied payload is
kept literal in its own fenced block, including Markdown and `{{placeholder}}`
text. With no additions, the prompt explicitly says none were supplied and labels
clarification instructions as app guidance, not operator words. General has no
invented template section. Common creation rules and image/autostart instructions
remain separate; image manifests are literal JSON data followed by retention
instructions only when images exist. Common successor-chain declaration rules
remain present without autostart; only the captured-opt-in execution handoff is
conditional. These provenance labels do not add consent or precedence rules.

Optimize CI uses permanent source-owned guidance to select one evidence-led CI
investment, building on relevant prior findings. It reads `ci-design` and uses the
selected repository's recorded targets in the epic's repository catalog, asking the
operator when absent rather than inventing defaults. Targets are not a per-ticket
quota: bounded profiling and justified no-task outcomes are valid.
It permits explained low-value test removal while preserving justified regression
confidence and actual delivery gates. The selected scope is saved in ordinary task
state; selecting the type adds no execution consent or remembered type preference.

Remove dormant code applies discovery paths that fit the repository: the existing
dead-code gates and their known-dead allowlists; larger dormant units (features, tools,
scripts, docs and CI jobs); and retired-feature leftovers, meaning members, fields,
settings, UI branches or compatibility paths that survived a replaced or removed feature
and have no production consumer. It proves dormancy from current consumers and real
usage history, reports which paths ran and which were skipped, with a reason for each,
presents ranked candidates with their maintenance and CI cost, and asks the operator for
scope before creating one revertible removal ticket. Finding nothing worth removing is a
valid no-task outcome; analysis deletes nothing and selecting the type grants no Start.

## Epic retrospective

Choose **Epic retrospective** to review one existing epic. For workspace-wide friction,
[ask an epic assistant](features.md#epic-assistant). Leave **Rough idea** blank for a bounded recent sample, or add a
workstream, time range or question. The review links evidence for what worked, what
recurs and whether earlier changes reached comparable work. It uses
[each sampled session's largest tool results](pivan-harness-cli.md#read-hotspots),
including shell output, and checks whether the task used them before suggesting changes. It may find
nothing worth changing. It creates no report ticket; only follow-ups you explicitly agree to create
enter normal Guided Create. Launch and autostart choices do not approve follow-ups.

## Epic assistant templates

In **New AI Session → Epic assistant**, choose an existing epic to see its **Template** picker:

- **Coordinator** is selected by default. It takes on a fixed idea or a written spec, helps you shape an idea, or handles day-to-day requests without a goal. Choose Other for a custom direction.
- **Improvement coordinator** runs the built-in types you name, **All types**, or **Only the types that are due**, and takes optional focus or exclusions. The due shortcut explains skips before work starts. Both modes analyse each type: **You pick for me (default)** lets the coordinator pick what to build; **Show me the findings first, I pick** shows one overview and tickets only what you pick. Epic retrospective follow-ups still need your agreement.

For an existing epic, both built-ins combine unanswered run questions with any missing [workspace defaults](../src-tauri/harness-skills/.agents/skills/epic/assistant.md#workspace-defaults) in one questionnaire. [**No epic yet**](features.md#epic-assistant) hides the picker and starts Coordinator without the opening questionnaire.

A fresh epic assistant or Duty prompt includes the workspace's `coordinator-defaults.md`
whole, up to 12,000 characters. A longer file is named for the session to read, and one
that cannot be read is reported in the prompt without blocking the launch.

Local templates live in `epics/<E000N-slug>/assistant-templates/*.md`. Built-ins list first and cannot be shadowed by a local file. The launch prompt keeps its existing epic role and adds the selection as literal **Template guidance**, labelled with the template name, ID, and source. Template selection grants nothing: every epic assistant already has the same [authority](session-event-workflows.md#epic-assistant-authority). Resume restores the session history without reapplying a template.

## Author a preset

Create a UTF-8 file inside the epic in `task-templates/` for Create task or `assistant-templates/` for Epic assistant. This example is `task-templates/full-release.md`:

```markdown
---
name: Full release of Pivan
description: Form a release task from the current repository runbook.
---

Read this epic's repos.json to resolve the repository, then its docs/release-notes.md
Release/version cut runbook and this epic's release policy. Clarify version and
scope before forming the ticket. Selection is not release execution consent.
```

The metadata is a **literal frontmatter subset, not YAML**. Start with an exact
`---` line, provide exactly one `name:` and one `description:` line in either order,
then an exact closing `---`. Values are trimmed literal single-line text: quotes,
colons, braces and YAML-looking values are not decoded or expanded. No comments,
extra fields, blank metadata lines, escapes, arrays or multiline values are
supported. Name is 1–120 printable Unicode characters; description is 1–300.
The Markdown body must be nonblank and contain no NUL. LF and CRLF are accepted.
Guidance is literal, including `{{placeholder}}` text; it is not recursively rendered.

Files are limited to 64 KiB including metadata. Stems must be 1–80 ASCII letters,
digits, hyphens or underscores, with lowercase `.md` extension. Only immediate
files are discovered, in filename order, with at most 64 total directory entries
(including ignored non-Markdown entries). Duplicate display names are allowed;
identities are `epic:<epic-id>:<stem>` for task presets and `assistant:<epic-id>:<stem>` for assistant presets. A local `general.md` or `coordinator.md` cannot replace the built-in choice.

## Loading, diagnostics and recovery

Choose an existing epic in the applicable session mode. Definitions reload on dialog open
or epic/workspace change, not continuously while open. Reopen the dialog after editing or removing a file; no app restart is required.

Missing folders preserve the normal picker. Invalid files produce source-relative
diagnostics while valid presets and built-ins remain usable. Unreadable folders,
excess entries, missing/ambiguous epics or unavailable native commands show an
error rather than pretending the catalog is empty. Fix the named file/folder,
reduce entries or restore permissions, then reopen to retry. Symlinks (including
epic/template directories and files), nonregular Markdown entries, unsafe names,
invalid UTF-8 and oversized content are rejected. Discovery uses the native
selected workspace, not arbitrary frontend paths; the expected root is only a
stale-request token. Epic enumeration is bounded to 4096 immediate entries.

A custom selection carries the validated workspace/epic-bound content snapshot
shown by the picker. Changing target or reloading invalidates the old snapshot;
the picker shows it as unavailable and disables Proceed or Start until you
choose again. Loading or errors never silently substitute another template.
Built-ins (and **None** for Epic assistant) do not depend on custom discovery.
Independently captured Autostart implementation behavior in Create task is unchanged.

## Release pilot and testing

The E0005 workspace pilot is `epics/E0005-pivan/task-templates/full-release.md`.
It routes through `repos.json` to the current [release runbook](release-notes.md#releaseversion-cut-runbook)
and epic policy rather than duplicating commands, signing pins or versions.
Selecting it does not authorize a release. Test intake and prompt dispatch with
fixtures/mocks; never publish or execute a release ticket merely to smoke the picker.
