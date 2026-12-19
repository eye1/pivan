from bisect import bisect_left
from collections.abc import Callable
from pathlib import Path

from scripts.rust_source_syntax import group_end, rust_tokens

ALLOWLIST = {
    ('src-tauri/build.rs', 'fs::write(out_dir.join("workspace_scaffold_manifest.rs"), generated)'):
        'Cargo OUT_DIR output, not durable app state',
    ('src-tauri/src/bundled_skills.rs', 'fs::write(&full, bytes)'):
        'Inside a staging directory published by rename as a unit',
    ('src-tauri/src/bundled_skills.rs',
     'fs::write(staging.path().join("pivan-skill-context.txt"), context(&root))'):
        'Inside a staging directory published by rename as a unit',
    ('src-tauri/src/source_browser_ops.rs', 'fs::write(path, content)'):
        'Operator save must retain the existing file identity and symlink behavior',
    ('src-tauri/src/task_start/models.rs', 'File::create(directory.join(LOCK))'):
        'Empty lock marker with no content to preserve',
    ('src-tauri/src/workspace_ops/adapters.rs', 'fs::write(path, content)'):
        'Operator save must retain the existing file identity and symlink behavior',
}


def call_key(tokens: list[str]) -> tuple[str, ...]:
    if tokens[-2:] == [',', ')']:
        return (*tokens[:-2], ')')
    return tuple(tokens)


def check(paths: list[Path], production_tokens: Callable[[Path], tuple[list[str], list[int], list[int]]],
          root: Path, allowlist: dict[tuple[str, str], str] = ALLOWLIST) -> list[str]:
    violations = []
    remaining = {}
    for (rel, call), reason in allowlist.items():
        key = (rel, call_key(rust_tokens(call)))
        if not reason.strip():
            violations.append(f'{rel}: reasonless atomic-write allowlist entry `{call}`')
        elif key in remaining:
            violations.append(f'{rel}: duplicate atomic-write allowlist entry `{call}`')
        else:
            remaining[key] = call
    for path in paths:
        rel = path.relative_to(root).as_posix()
        tokens, offsets, newlines = production_tokens(path)
        for i, token in enumerate(tokens):
            if token in {'fs', 'File'} and tokens[i:i+4] in (
                ['fs', '::', 'write', '('], ['File', '::', 'create', '('],
            ):
                end = group_end(tokens, i + 3)
                form = ''.join(tokens[i:i+3])
            elif token == '.' and tokens[i:i+4] == ['.', 'truncate', '(', 'true'] and (
                tokens[i+4:i+5] == [')'] or tokens[i+4:i+6] == [',', ')']
            ):
                end = i + (5 if tokens[i+4] == ',' else 4)
                form = '.truncate(true)'
            else:
                continue
            if remaining.pop((rel, call_key(tokens[i:end+1])), None) is not None:
                continue
            number = bisect_left(newlines, offsets[i]) + 1
            violations.append(f'{rel}:{number}: in-place write `{form}` (lexical check) — '
                              'replace durable files atomically with `atomic_file::replace` or '
                              '`atomic_file::replace_with_mode` (ADR 0014)')
    violations.extend(f'{rel}: stale atomic-write allowlist entry `{call}` — remove it'
                      for (rel, _), call in sorted(remaining.items()))
    return violations
