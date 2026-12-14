# Python correctness lint

Ruff checks Python 3.12 correctness: Pyflakes (`F`), syntax errors (`E9`) and
flake8-bugbear (`B`), except `B904` (explicit exception chaining) and `B905`
(explicit `zip` strictness). Ruff does not format or sort imports. Under `tests/`
and `test-fixtures/` directories, `F401` and `F811` are disabled to accommodate
fixture imports and redefinitions. The other rules still apply.

From the repository root, using the [prepared Python environment](development-testing.md#prepare-a-checkout):

```bash
python3 scripts/check_python_lint.py
```

The wrapper requires the pinned Ruff version from that interpreter, checks every
tracked or non-ignored untracked `.py` file, and never fixes files. Git owns the
file inventory; Ruff's default excludes do not narrow it. The scan ignores
`noqa` directives. A missing tool, invalid input or incomplete scan fails rather
than approving a partial result.

[`scripts/python-lint.json`](../scripts/python-lint.json) records existing debt
by exact file and rule, with an exact finding count and a specific reason. Fix
new findings; do not add records or increase counts to pass. When a finding is
fixed, lower its count in the same change; remove the record when none remain.
Stage file deletions and remove their records. For a rename, the check identifies
both the old record and any findings at the new path. Resolve findings at the new
path instead of copying the old record. `--candidates` prints sorted counts for
review with empty reasons; it does not modify or validate the manifest.
