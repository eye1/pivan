#!/usr/bin/env python3
"""Require every discoverable test read of a repo doc to select its suite."""

from collections.abc import Iterable, Mapping
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.doc_test_inputs import DocTestInput, is_routable_doc, load_doc_test_inputs
from scripts.doc_test_readers import read_inputs, reader_domain

ROOT = Path(__file__).resolve().parents[1]
RULE = 'doc test inputs'


def repo_check_readers(workflow: str) -> set[str]:
    job = re.search(r'(?m)^  repository-checks:\n([\s\S]*?)(?=^  [\w-]+:|\Z)', workflow)
    if not job or re.search(r'(?m)^    if:', job[1]):
        return set()
    readers = set()
    for step in re.split(r'(?m)^      - ', job[1]):
        if re.search(r'(?m)^        if:', step):
            continue
        command = re.search(r'(?m)^        run: python3 -m unittest (scripts\.tests\.[\w.]+(?: scripts\.tests\.[\w.]+)*)$', step)
        if command:
            readers.update(name.replace('.', '/') + '.py' for name in command[1].split() if name.count('.') == 2)
    return readers


def discover(root: Path, tracked: Iterable[str], always_run: set[str]) -> dict[str, set[str]]:
    files = set(tracked)
    directories = {str(parent) for path in files if is_routable_doc(path) for parent in PurePosixPath(path).parents}
    found = {}
    for reader in sorted(files - always_run):
        if reader_domain(reader):
            inputs = read_inputs(reader, (root / reader).read_text(encoding='utf-8'), directories)
            if inputs:
                found[reader] = inputs
    return found


def matches_read(row: DocTestInput, path: str) -> bool:
    return row.matches(path) and (not path.endswith('/') or row.path == path)


def violations(registry: Iterable[DocTestInput], reads: Mapping[str, set[str]]) -> list[str]:
    rows = tuple(registry)
    missing = [f'{reader}: {path}: {RULE}: add a row for {reader_domain(reader)} or stop reading the doc'
               for reader, paths in sorted(reads.items()) for path in sorted(paths)
               if not any(row.reader == reader and reader_domain(reader) in row.domains and matches_read(row, path)
                          for row in rows)]
    stale = [f'{row.reader}: {row.path}: {RULE}: remove the row; the reader no longer has this detectable input'
             for row in rows if row.path not in reads.get(row.reader, ())]
    return missing + stale


def main() -> int:
    try:
        registry = load_doc_test_inputs()
        raw = subprocess.check_output(['git', 'ls-files', '-z', '--cached'], cwd=ROOT, text=True, timeout=30)
        tracked = (path for path in raw.split('\0') if path)
        workflow = (ROOT / '.github/workflows/ci.yaml').read_text(encoding='utf-8')
        errors = violations(registry, discover(ROOT, tracked, repo_check_readers(workflow)))
    except (OSError, ValueError, SyntaxError, subprocess.SubprocessError) as exc:
        print(f'{RULE}: cannot check repository inputs: {exc}', file=sys.stderr)
        return 1
    for error in errors:
        print(error, file=sys.stderr)
    if errors:
        return 1
    print(f'Doc test inputs: {len(registry)} registrations match test readers')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
