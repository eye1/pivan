"""Content snapshots for local stage evidence, separate from profile selection.

This module does not authorize skipping a check. Unsupported inputs raise
UnprovenInput so the caller can execute the real stage instead.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
from dataclasses import dataclass


class UnprovenInput(RuntimeError):
    """The input closure cannot be established without guessing."""


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True,
                                     separators=(",", ":")).encode()).hexdigest()


@dataclass(frozen=True)
class Snapshot:
    content: str
    observation: str


def file_identity(path: Path, *, max_bytes: int = 32 * 1024 * 1024) -> tuple[str, tuple[int, ...]]:
    """Never follow a link or block on special files; detect in-read mutation."""
    descriptor = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    try:
        before = os.fstat(descriptor)
        if not stat.S_ISREG(before.st_mode) or before.st_size > max_bytes:
            raise UnprovenInput(f"unsupported input type/size: {path}")
        content = hashlib.sha256()
        consumed = 0
        while chunk := os.read(descriptor, 1024 * 1024):
            consumed += len(chunk)
            if consumed > max_bytes:
                raise UnprovenInput(f"input grew beyond size bound: {path}")
            content.update(chunk)
        after = os.fstat(descriptor)
        observation = lambda value: (value.st_dev, value.st_ino, value.st_mode,
                                     value.st_size, value.st_mtime_ns, value.st_ctime_ns)
        if observation(before) != observation(after) or observation(after) != observation(path.lstat()):
            raise UnprovenInput(f"input changed while reading: {path}")
        return content.hexdigest(), observation(after)
    finally:
        os.close(descriptor)


def git(root: Path, *args: str) -> bytes:
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, timeout=30)
    if result.returncode:
        raise UnprovenInput("Git input discovery failed")
    return result.stdout


def source_snapshot(root: Path, *, lint: bool = False) -> Snapshot:
    """Observe actual bytes, not the outstanding diff or HEAD's tree.

    Only known generated outputs are excluded from filesystem discovery. In
    particular ignored test/config files still participate. Tracked paths always
    participate, even when placed under a normally generated directory.

    The audited syntax-only ESLint command does not consume Rust source bodies.
    Build/knip keep those bodies too, including potential raw assets.
    Retain JS helpers under src-tauri, manifests, assets and every other input;
    this narrow exception is NOT required-profile classification.
    """
    target = os.environ.get("CARGO_TARGET_DIR")
    if target:
        destination = Path(target).resolve()
        if not Path(target).is_absolute() or (
                (destination == root.resolve() or root.resolve() in destination.parents) and
                destination != root.resolve() / "src-tauri/target"):
            raise UnprovenInput("noncanonical generated output inside source tree")
    tracked = set(git(root, "ls-files", "-z").split(b"\0")) - {b""}
    paths = set(tracked)
    directories = []
    directory_observations = []
    generated = {".git", "node_modules", "src-tauri/bundled-pi-cli/node_modules",
                 "dist", "src-tauri/target", "src-tauri/gen/schemas", ".pytest_cache"}
    for directory, dirs, files in os.walk(root, followlinks=False):
        relative = Path(directory).relative_to(root)
        if relative not in (Path("."), Path("src-tauri/gen")):
            metadata = Path(directory).lstat()
            directories.append((relative.as_posix(), metadata.st_mode & 0o777))
            directory_observations.append((relative.as_posix(), metadata.st_dev, metadata.st_ino, metadata.st_mode))
        retained = []
        for name in dirs:
            path = relative / name
            if path.as_posix() in generated or name == ".pytest_cache":
                continue
            if (root / path).is_symlink():
                raise UnprovenInput(f"symlink directory: {path}")
            retained.append(name)
        dirs[:] = retained
        for name in files:
            path = relative / name
            if path.as_posix() == ".git":
                continue
            paths.add(os.fsencode(path))
            if len(paths) + len(directories) > 25000:
                raise UnprovenInput("source snapshot exceeds path limit")
    if len(paths) > 25000:
        raise UnprovenInput("source snapshot exceeds path limit")
    content, observations = [], []
    total_size = 0
    for raw in sorted(paths):
        relative = Path(os.fsdecode(raw))
        if relative.is_absolute() or ".." in relative.parts:
            raise UnprovenInput("invalid source path")
        # Rust bodies are excluded only for the pinned syntax-only ESLint rules.
        # Build/knip may read raw Rust assets and must retain them.
        if lint and relative.parts[:2] in (("src-tauri", "src"), ("src-tauri", "crates")) and relative.suffix == ".rs":
            continue
        path = root / relative
        if any(parent.is_symlink() for parent in path.parents if parent != root and root in parent.parents):
            raise UnprovenInput(f"symlink input ancestor: {relative}")
        try:
            hashed, metadata = file_identity(path)
        except FileNotFoundError:
            content.append((os.fsdecode(raw), "absent"))
            observations.append((os.fsdecode(raw), "absent"))
            continue
        except OSError as error:
            raise UnprovenInput(f"unsupported source input: {relative}") from error
        total_size += metadata[3]
        if total_size > 512 * 1024 * 1024:
            raise UnprovenInput("source snapshot exceeds byte limit")
        content.append((os.fsdecode(raw), metadata[2] & 0o777, hashed))
        observations.append((os.fsdecode(raw), metadata))
    return Snapshot(digest((sorted(directories), content)),
                    digest((sorted(directory_observations), observations)))
