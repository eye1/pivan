---
name: bash-cli
description: >
  Safe Bash and CLI command-construction guide. TRIGGER before composing
  non-trivial `bash` tool commands, shell pipelines, multi-file `rg`/grep/search
  pipelines over long exact roots, commands with user/docs text, paths with
  spaces/punctuation, inline Python/scripts, here-docs, generated command bodies,
  or after any retry caused by quoting, backticks,
  raw markdown, path splitting, or malformed inline scripts. Use alongside
  `gh-git` for GitHub/git-specific CLI patterns.
---

# bash-cli — safe command construction

Use Bash/CLI freely for git, validation, searches, and one-off scripts, but make command strings mechanically safe before running them.

## File edits and Diff visibility

Prefer Pi's structured Edit tool for ordinary targeted source or documentation changes; batch edits to the same file in one call. Use Write for a new file or a complete rewrite. Several files alone do not require a script: individual structured calls remain an option. Avoid substituting Python read/replace/write or shell heredocs for these routine edits.

Pivan's Diff tab captures structured Edit/Write events; a Bash file mutation does not itself produce such an event, though the resulting change remains visible in Git file-state diffs. This distinction does not guarantee that every structured call succeeds or is captured.

Bash and scripts remain appropriate for safe deterministic bulk or multi-file transformations, generation, and other genuinely script-suited work. The command-input and heredoc safety advice below still applies.

## Command construction defaults

- Quote every path and variable expansion: `"${path}"`, `git -C "${repo}" ...`, `rg -- "${pattern}" "${dir}"`.
- Prefer arrays inside scripts for dynamic commands; avoid building one large unquoted string.
- Put `--` before user-supplied patterns or path-like values when the CLI supports it.
- Keep broad output bounded: scoped paths, `rg -n`, `find ... -maxdepth`, `head`/`tail`, or redirect full logs to `scratch.noindex/` and summarize.
- Each Bash tool call starts fresh. Do not rely on a `cd` from an earlier call; use absolute paths or `git -C "${repo}"`.
- Bound any command that may block, because the Bash tool waits until it ends: set the tool call's `timeout` and, where `timeout` exists, wrap the command in `timeout N`. macOS GUI-backed converters (`qlmanage`, `sips`, `textutil`, `osascript`) can hang without output. To read an image or document's content, try non-GUI extraction first (parse the file, `strings`, a small script); after a timeout, do not retry the same render.
- Guard variables that name a target of `rm`, `mv` or other destructive commands with `"${dir:?}"`, so an empty value fails instead of hitting the wrong path.

**Search roots:** AGENTS.md owns the filesystem boundary. In practice: take roots from task state, `repos.json`, `PIVAN_*` variables or `pivan-harness task-source-setup` output, and search only inside them. If no root resolves, ask rather than scan parent directories. Search task scratch with `rg`, not recursive `grep`: `grep -r` can hang on a named pipe.

## Large-output hotpaths

Search in stages: start with file/count views (`rg -l`, `rg -c`, narrow globs), then request content only for the few relevant files. When content is needed, cap rows and line width; `head` alone is not enough for long lines:

```bash
rg -n --max-count 20 --max-columns 220 -- '<pattern>' '<path>' | head -n 80
```

For multi-file or many-match searches where repeated long paths would crowd the result rows, make grouped file output the default: use `--heading` with the exact root instead of changing directories or dropping exact roots:

```bash
repo='/exact/known/repo/root'
rg -n --heading --max-columns 220 -- '<pattern>' "$repo/src" | head -n 200
```

Use this grouped pattern for noisy multi-file or many-match searches; it is not required for every single-file or small `rg` search.

**Piping hides failures.** A pipeline reports the exit status of its last command, so `check | tail -3` looks successful even when `check` failed. When pass/fail matters, redirect to a log and report the status before excerpting:

```bash
check > "${log}" 2>&1; echo "exit=$?"; tail -n 40 "${log}"
```

`set -o pipefail` also works, but then `head` closing the pipe early can surface as exit 141.

**Conditions switch off `set -e`.** Bash ignores `set -e` in anything tested by `if`, `while` or `!`, or placed before `&&` or `||`, even inside `( set -e; … )`. Such a group runs every step and returns only the last step's status, so an earlier failure stays hidden. Chain several checks with `&&`, then record the status:

```bash
rc=0
{ check_a && check_b && check_c; } > "${log}" 2>&1 || rc=$?
echo "exit=${rc}"; tail -n 40 "${log}"
```

The chain stops at the first failure, so the log ends at that step. This also works when the outer script uses `set -e`. Keep searches that may legitimately match nothing, such as `rg`, out of a pass/fail chain.

If a tool lacks width limits, truncate per line before returning output, while saving full evidence to a task artifact when needed:

```bash
some_validation_command > '<workspace>/scratch.noindex/<epic-id>/<task-id>/validation.log' 2>&1
python3 - '<workspace>/scratch.noindex/<epic-id>/<task-id>/validation.log' <<'PY'
from pathlib import Path
import sys
for line in Path(sys.argv[1]).read_text(errors='replace').splitlines()[-80:]:
    print(line[:220])
PY
```

For validation/CI/log diagnosis, keep the complete raw log in `scratch.noindex/` or another artifact path, then surface only the failing command, short error excerpt, and artifact path in chat/task state.

## Raw text, markdown, and backticks

- Do not paste raw markdown, docs, or user text containing backticks, `$()`, leading dashes, pipes, or quotes directly into a shell command.
- Use the `read` tool for file contents instead of `cat`/`sed` when you only need to inspect text.
- If text must become input to a command, prefer a single-quoted heredoc into its explicitly supported stdin mode (for example, compatible `trace append --stdin`). Keep conclusions in their durable task/PR owner, not a duplicate scratch narrative. For genuine file consumers or older helpers without stdin support, use a UTF-8 file and pass its path as a quoted argument; logs, attachments and necessary machine/reproduction artifacts remain valid scratch.

## Inline scripts and here-docs

Use single-quoted here-doc delimiters so the shell does not expand Python, JSON, regex, braces, backticks, or `$` characters:

```bash
python3 - "${report_json}" <<'PY'
import json, sys
failed = [c["name"] for c in json.load(open(sys.argv[1]))["checks"] if c["state"] != "SUCCESS"]
print(f"{len(failed)} failing: {failed}")
PY
```

This is for transforming data. To look at a file, use the `read` tool; to change one, use Edit/Write as described above.

For longer or generated scripts, write a temp script under workspace-root `scratch.noindex/<epic-id>/<task-id>/` and run it with quoted arguments. Leave it there; scratch cleanup is scheduler-owned.

## Retry/friction signal

If a command fails because raw markdown/backticks were interpreted by the shell, a path split, an option was parsed from content, or an inline script body was malformed, stop and rebuild the command using quoting, `read`, a here-doc, or a temp script before retrying. Repeated command-composition retries are candidate friction signals, not ordinary validation failures; qualify them under `task/task-state.md` Step 0.
