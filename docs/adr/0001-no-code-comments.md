# 0001. Maintained source contains no comments

## Context

Comments in this repository mostly repeated the code, described code that had since changed, or excused a hack that agents then copied as precedent. The few genuine decisions were buried where nobody could find or review them.

## Decision

Maintained code carries no comments. A reader learns what the code does from names and tests, and learns why from this directory.

- **Covered:** TypeScript, TSX, JavaScript, Rust, Python, shell, CSS and Objective-C, tests included. Ordinary, block and doc comments (`///`, `//!`, `/** */`) and Python docstrings count.
- **Allowed:**
  - tool directives and shebangs: `eslint-disable*`, `@ts-expect-error`, `@ts-ignore`, `@vitest-environment`, `@vite-ignore`, a bare `/** @public */` knip tag, `/// <reference …>`, `noqa`, `type: ignore`, `pragma:`, `shellcheck` and `#!`;
  - the module docstring of a Python script that passes it to argparse through `__doc__`, because it is the script's `--help` text.
- **Not covered:** YAML, TOML, JSON, HTML, Markdown, bundled skill prose and the workspace scaffold.
- **Where knowledge goes instead:**
  - a decision that is important and not obvious from the code becomes an ADR here;
  - a hack that a comment excused becomes a not-started task, one per root cause, with its locations;
  - everything else is deleted.
- **Enforcement:** `scripts/check_no_comments.py` fails on any other comment. It runs on every push in hosted CI and in `scripts/local-full-ci.sh`. Its allowed directives and excluded paths are listed in the script.

## Consequences

- A new comment fails CI. Decide whether it is a decision (write an ADR), a hack (open a task) or noise (delete it).
- ESLint `no-empty` stays on. A block that holds only a comment is not empty to ESLint, so an intentionally swallowed error needs a statement in the block instead of a comment; make the handling explicit rather than adding a comment.
- An `eslint-disable` keeps its `-- reason` text: it is part of the directive and [frontend lint enforcement](../frontend-lint-enforcement.md) requires it.
- `noqa` is an allowed directive under this ADR; see [Python correctness lint](../python-lint.md) for whether it suppresses findings there.
- Behavior, lint, type and test results, and the argparse `--help` output, are unchanged by the purge.

## Code location

- `scripts/check_no_comments.py` — `scan`, `violations`, `main`
- `scripts/tests/test_check_no_comments.py`
- `scripts/local-full-ci.sh`
- `.github/workflows/ci.yaml` — job `repository-checks`
