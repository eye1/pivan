---
name: bash-cli
description: >
  Safe Bash and CLI command-construction guide. TRIGGER before composing
  non-trivial `bash` tool commands, shell pipelines, commands with user/docs
  text, paths with spaces/punctuation, inline Python/scripts, here-docs,
  generated command bodies, or after any retry caused by quoting, backticks,
  raw markdown, path splitting, or malformed inline scripts. Use alongside
  `rh-gh-git` for GitHub/git-specific CLI patterns.
---

# bash-cli — safe command construction

Use Bash/CLI freely for git, validation, searches, and one-off scripts, but make command strings mechanically safe before running them.

## Command construction defaults

- Quote every path and variable expansion: `"${path}"`, `git -C "${repo}" ...`, `rg -- "${pattern}" "${dir}"`.
- Prefer arrays inside scripts for dynamic commands; avoid building one large unquoted string.
- Put `--` before user-supplied patterns or path-like values when the CLI supports it.
- Keep broad output bounded: scoped paths, `rg -n`, `find ... -maxdepth`, `head`/`tail`, or redirect full logs to `tmp/` and summarize.

## Raw text, markdown, and backticks

- Do not paste raw markdown, docs, or user text containing backticks, `$()`, leading dashes, pipes, or quotes directly into a shell command.
- Use the `read` tool for file contents instead of `cat`/`sed` when you only need to inspect text.
- If text must become input to a command, write it through a single-quoted here-doc or a temp file, then pass the file path as a quoted argument.

## Inline scripts and here-docs

Use single-quoted here-doc delimiters so the shell does not expand Python, JSON, regex, braces, backticks, or `$` characters:

```bash
python3 - <<'PY'
from pathlib import Path
print(Path("example.md").read_text())
PY
```

For longer or generated scripts, write a temp script under the task `tmp/` folder, run it with quoted arguments, and keep or delete it according to whether it is useful evidence.

## Retry/friction signal

If a command fails because raw markdown/backticks were interpreted by the shell, a path split, an option was parsed from content, or an inline script body was malformed, stop and rebuild the command using quoting, `read`, a here-doc, or a temp script before retrying. Repeated command-composition retries are task-state friction evidence, not ordinary validation failures.
