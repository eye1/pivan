# Repository Catalog Schema v1

The canonical [repository catalog schema](../src-tauri/harness-skills/.agents/skills/rh-epic/repo-catalog-schema.md)
ships with `rh-epic`. It defines the minimal Markdown router, saved CI setup and
numbered advisory targets grid. `pivan-harness repo-catalog verify <path>...` is
read-only; `validate-harness` checks existing catalogs and `create-epic` refuses
invalid supplied catalogs before writing. Absent catalogs remain valid.

Existing workspaces must trim catalogs and move living rules into `epic.md` or
`content/` before upgrading. There is no automatic migration; saved CI data and
source-setup row compatibility are unchanged.
