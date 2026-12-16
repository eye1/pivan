# Python correctness lint

Ruff checks Python 3.12 with Pyflakes (`F`), syntax checks (`E9`) and
flake8-bugbear (`B`), except `B904` (explicit exception chaining) and `B905`
(explicit `zip` strictness). It also checks for unsafe calls with the security
rules selected in [`ruff.toml`](../ruff.toml), rejects unused or blanket `noqa`
directives (`RUF100`, `PGH004`), and rejects functions above a McCabe complexity
of 34 (`C901`). The complexity limit does not apply under `tests/` or
`test-fixtures/`, or to `scripts/smoke_*.py`: test and smoke drivers can keep a
scenario's steps together so the validation flow stays easy to follow. Under
`tests/` and `test-fixtures/`, `F401` and `F811` are ignored for fixture imports
and redefinitions, and `S108` is ignored for hard-coded temporary paths. All
other selected rules still apply. Ruff does not format or sort imports.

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
