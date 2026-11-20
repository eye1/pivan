# Repository Catalog Schema v1

An optional `epics/E000N-<slug>/repos.md` is a short Markdown router, not an
execution runbook. `pivan-harness repo-catalog verify <path>...` checks it read-only;
`validate-harness` checks every existing catalog and `create-epic` checks supplied
catalogs before writing. Absent catalogs are valid.

## Structure

Use these sections in this order. Only the H1 is mandatory. Blank lines are the
only content allowed outside the structures below. No prose, HTML, extra headings,
commands rows or other fences are allowed. Put still-applicable rules in `epic.md`
or `content/`; repository entry docs own commands. Delete obsolete history.

1. `# Repo catalog — E000N <epic title>` (one nonempty title).
2. Optional `## Repositories`: one `### <logical-name>` per delivery repository,
   each followed by exactly one two-column `| Field | Value |` table. Names use
   letters, digits, dots, underscores or hyphens; no duplicates. Required bold
   labels appear in this order, followed optionally by Docs:

   | Field         | Value                                                                       |
   | ------------- | --------------------------------------------------------------------------- |
   | **Repo**      | `<logical-name>`                                                            |
   | **Path**      | `${PIVAN_REPOSITORIES_ROOT}/<name>` or an exact absolute path, in backticks |
   | **Remote**    | `owner/name` or URL, optionally qualified private/public                    |
   | **Base**      | base branch, in backticks                                                   |
   | **Protected** | branch names, `none` or `unknown`                                           |
   | **Docs**      | Markdown links to entry docs only                                           |

   Repo must match its subsection name. The selected `pivan-workspace` is implicit:
   never add its Repo row (which would make source-setup inference ambiguous).
   Workspace-only epics omit Repositories. Read-only reference repositories belong
   in References, not Repositories. Use `unknown` for protection that cannot be read;
   never infer settings or invent a branch.

3. Optional `## References`: one Markdown link per `- ` bullet, pointing to a
   read-only reference repository's catalog or entry doc; no other text.
4. Optional `## Saved repository CI setup`: exactly one fenced
   `pivan-ci-expectations` JSON block and nothing else. The existing
   `repo_ci_expectations.parse` owns JSON semantics. Preserve saved values; refresh
   only on operator request. CI=yes needs fresh trusted exact-head results; CI=no
   is not a local-validation pass.
5. Optional `## CI targets`: exactly one numbered table:

   | #   | Repository/base   | Profile | Target  | Measure                                                                      | Set by   | Set on     | Evidence                      |
   | --- | ----------------- | ------- | ------- | ---------------------------------------------------------------------------- | -------- | ---------- | ----------------------------- |
   | 1   | owner/name / main | push    | ≤ 5 min | creation → verdict; p90; successful first attempts, dated window in evidence | operator | 2026-11-19 | [observations](task/trace.md) |

   Rows are consecutive 1..n; Set on is a real `YYYY-MM-DD` date. Measure states
   boundary, percentile (or per-run cost) and observation window, briefly; Evidence
   links the owning task/doc with observations, exclusions and status. Targets are
   advisory, never required checks, merge/wait gates or permission to skip quality.
   Ask for absent targets during CI design/Optimize CI, not ordinary execution;
   never invent or borrow them. Detailed measurements and caveats stay in evidence.

Every table cell is nonempty and limited to **200 visible characters**, excluding
Markdown link destinations and inline-code/emphasis delimiters. Use links to route
long explanations. Literal pipes in cells must be escaped (`\|`).

## Diagnostics and rollout

Success exits 0 silently; invalid files exit 1 with `path:line: reason`, at most
20 diagnostics per file plus the total violation count. Usage errors exit 2.
The command never writes. A malformed or misplaced CI block fails too.

This is a breaking validation rule for existing workspaces. Trim catalogs to this
shape and relocate living rules before upgrading; no automatic migration occurs.
The Repo row form and saved CI fence remain compatible with older source setup.
Saved CI schema v2 uses only repository, base, hostedCi, checks and origin. v1
records are refused: migrate each catalog using a dual-reader runtime before
adopting a v2-only runtime. For a v1-only downgrade, use a dual-reader runtime
and restore v1 data first. The catalog schema does not change source-setup
inference grammar.
