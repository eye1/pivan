# Set up missing workspace defaults

Use this helper during [run setup](assistant.md#workspace-defaults) only when a choice is missing from the settled workspace defaults and run instructions. Before acting, ask only about missing choices, with or without a template:

- **Models:** Propose a set for planning, implementation and review by difficulty, with an escalation path (or none). Ask the operator to accept or change the set.
- **Reviews:** Ask which finished tasks to review. Offer all but trivial tasks and releases. If only Reviews is missing, include unsettled review models there instead of reopening Models.
- **Publishing:** Ask whether to commit and push changes to this file alone without asking, or ask each time.

Offer “don't save”: use the proposed models for this run and leave `coordinator-defaults.md` alone. Otherwise keep the file short, preserve settled entries and write only agreed defaults, including “ask before publishing” if selected. Ask for approval after writing unless explicitly preapproved. Once approved, publish only that file with [`pivan-harness workspace-publish`](https://github.com/eye1/pivan/blob/main/docs/cli/managed-git.md#explicit-workspace-maintenance-publication) and report the result. Without approval, say it stays local; an uncommitted edit to the tracked file can stop workspace task source setup.
