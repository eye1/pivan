#!/usr/bin/env python3
"""Preview/apply a reviewed metadata-only migration in one explicit workspace.

Apply requires externally quiesced writers. Hash/inode checks reject stale plans;
no-follow directory descriptors prevent traversal through source aliases/symlinks.
No checklist schema repair, summary editing or installed-runtime replacement.
"""
from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import os
import re
import stat
import secrets
from pathlib import Path

EPIC = re.compile(r"E\d{4}-.+")
TASK = re.compile(r"T\d+-.+")
VERSION = re.compile(r"v\d+")


def transform(data: bytes) -> bytes:
    text = data.decode('utf-8')
    lines = text.splitlines(keepends=True)
    # Only actual top-level task metadata before the first non-status H2.
    # Anything after Goal/Phases/Notes, or inside examples, is historical content.
    result = []
    status_seen = False
    metadata = True
    fence = ''
    for line in lines:
        stripped = line.rstrip('\r\n')
        match = re.match(r'^\s*(`{3,}|~{3,})', stripped)
        if fence:
            if match and match[1][0] == fence[0] and len(match[1]) >= len(fence) and not stripped[match.end():].strip():
                fence = ''
        elif match:
            fence = match[1]
        elif metadata:
            if re.match(r'^(?:## Status:|\*\*Status:\*\*)\s*\S', stripped):
                status_seen = True
            elif re.match(r'^##\s+', stripped):
                metadata = False
            elif re.match(r'^\*\*Progress:\*\*', stripped):
                if not status_seen:
                    raise ValueError('ambiguous Progress before task status')
                continue
        result.append(line)
    return ''.join(result).encode('utf-8')


def candidate_paths(root: Path):
    """Bounded epic/task/root and retained vN checklist locations only."""
    epics = root / 'epics'
    if epics.is_symlink() or not epics.is_dir():
        raise ValueError('epics must be a real directory')
    for epic in sorted(epics.iterdir()):
        if not EPIC.fullmatch(epic.name):
            continue
        if epic.is_symlink():
            yield epic, 'symlink excluded'
            continue
        if not epic.is_dir():
            continue
        for task in sorted(epic.iterdir()):
            if not TASK.fullmatch(task.name):
                continue
            if task.is_symlink():
                yield task, 'symlink excluded'
                continue
            if not task.is_dir():
                continue
            paths = [task / 'checklist.md']
            for version in sorted(task.iterdir()):
                if VERSION.fullmatch(version.name):
                    if version.is_symlink():
                        yield version, 'symlink excluded'
                    elif version.is_dir():
                        paths.append(version / 'checklist.md')
            for path in paths:
                if path.is_symlink():
                    yield path, 'symlink excluded'
                elif path.is_file():
                    yield path, None


def fingerprint(data: bytes, info: os.stat_result) -> dict:
    return dict(sha256=hashlib.sha256(data).hexdigest(), device=info.st_dev,
                inode=info.st_ino, mode=stat.S_IMODE(info.st_mode), size=info.st_size,
                mtimeNs=info.st_mtime_ns)


def read_regular(path: Path) -> tuple[bytes, os.stat_result]:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(f'not a singly linked regular file: {path}')
        return file.read(), info


def inventory(root: Path) -> dict:
    entries, skipped = [], []
    for path, reason in candidate_paths(root):
        relative = path.relative_to(root).as_posix()
        if reason:
            skipped.append(dict(path=relative, reason=reason))
            continue
        try:
            data, info = read_regular(path)
            updated = transform(data)
            entries.append(dict(path=relative, **fingerprint(data, info),
                                removedLines=len(data.splitlines()) - len(updated.splitlines()),
                                diff=''.join(difflib.unified_diff(data.decode('utf-8').splitlines(keepends=True), updated.decode('utf-8').splitlines(keepends=True), fromfile=relative, tofile=relative, n=0)),
                                afterSha256=hashlib.sha256(updated).hexdigest()))
        except (OSError, ValueError, UnicodeError) as exc:
            skipped.append(dict(path=relative, reason=f'blocked: {exc}'))
    return dict(schemaVersion=1, workspace=str(root), entries=entries, skipped=skipped)


def task_path(relative: str) -> str:
    return '/'.join(relative.split('/')[:3])


def verify_locks(root: Path, plan: dict, allowed_task: str | None, owner: str | None):
    for task in sorted({task_path(entry['path']) for entry in plan['entries']}):
        lock = root / task / '.lock'
        if not lock.exists() and not lock.is_symlink():
            continue
        if task != allowed_task or not owner:
            raise ValueError(f'active writer lock: {task}')
        data, _ = read_regular(lock)
        if json.loads(data).get('owner') != owner:
            raise ValueError(f'foreign writer lock: {task}')


def open_parent(root: Path, relative: str) -> int:
    parts = relative.split('/')
    if len(parts) not in (4, 5) or parts[0] != 'epics' or not EPIC.fullmatch(parts[1]) or not TASK.fullmatch(parts[2]) or parts[-1] != 'checklist.md' or (len(parts) == 5 and not VERSION.fullmatch(parts[3])):
        raise ValueError(f'not a bounded task checklist: {relative}')
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for part in parts[:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def replace_reviewed(root: Path, entry: dict):
    parent = open_parent(root, entry['path'])
    name = None
    try:
        fd = os.open('checklist.md', os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
        with os.fdopen(fd, 'rb') as file:
            info = os.fstat(file.fileno())
            data = file.read()
        if info.st_nlink != 1 or fingerprint(data, info) != {key: entry[key] for key in fingerprint(data, info)}:
            raise ValueError(f'stale checklist: {entry["path"]}')
        updated = transform(data)
        if hashlib.sha256(updated).hexdigest() != entry['afterSha256']:
            raise ValueError('reviewed transform differs')
        # Descriptor-relative temp/rename keeps aliases out even if directories move.
        name = '.progress-migration-' + secrets.token_hex(8)
        out = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, entry['mode'], dir_fd=parent)
        with os.fdopen(out, 'wb') as file:
            os.fchmod(file.fileno(), entry['mode'])
            file.write(updated)
            file.flush()
            os.fsync(file.fileno())
        current = os.stat('checklist.md', dir_fd=parent, follow_symlinks=False)
        if (current.st_dev, current.st_ino, current.st_size, current.st_mtime_ns) != (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns):
            raise ValueError(f'concurrent checklist edit: {entry["path"]}')
        os.replace(name, 'checklist.md', src_dir_fd=parent, dst_dir_fd=parent)
        name = None
    finally:
        if name:
            os.unlink(name, dir_fd=parent)
        os.close(parent)


def apply(root: Path, plan: dict, *, writers_quiesced: bool, allowed_task=None, owner=None) -> int:
    if not writers_quiesced:
        raise ValueError('quiesce writers before apply; hash checks are not a lock protocol')
    current = inventory(root)
    if plan != current:
        raise ValueError('inventory changed since review; preview/review again')
    if any(item['reason'].startswith('blocked:') for item in plan['skipped']):
        raise ValueError('ambiguous/unreadable inventory entries require review')
    verify_locks(root, plan, allowed_task, owner)
    changed = 0
    for entry in plan['entries']:
        if entry['removedLines']:
            verify_locks(root, plan, allowed_task, owner)
            replace_reviewed(root, entry)
            changed += 1
            print(f'changed: {entry["path"]}')
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', required=True, type=Path)
    parser.add_argument('--preview', type=Path, help='write reviewed inventory JSON (no workspace writes)')
    parser.add_argument('--apply', type=Path, help='apply the exact reviewed JSON')
    parser.add_argument('--writers-quiesced', action='store_true')
    parser.add_argument('--allow-owned-lock', help='exact workspace-relative active task directory')
    parser.add_argument('--owner', help='reviewed workspace Git user, only for own active task lock')
    args = parser.parse_args()
    if bool(args.preview) == bool(args.apply):
        parser.error('choose exactly one of --preview or --apply')
    root = args.workspace.resolve(strict=True)
    try:
        if args.preview:
            plan = inventory(root)
            args.preview.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + '\n')
            print(f'candidates={len(plan["entries"])} changed={sum(bool(e["removedLines"]) for e in plan["entries"])} skipped={len(plan["skipped"])} inventory={args.preview}')
        else:
            plan = json.loads(args.apply.read_text())
            changed = apply(root, plan, writers_quiesced=args.writers_quiesced,
                            allowed_task=args.allow_owned_lock, owner=args.owner)
            print(f'changed={changed}; regenerate summaries with compatible sync-progress/index-audit')
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f'migration stopped: {exc}\n')


if __name__ == '__main__':
    main()
