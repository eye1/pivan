"""Selective canonical scratch deletion. No clocks, task authority or symlink traversal."""
from __future__ import annotations

import json
import os
from pathlib import PurePosixPath
import stat
import time

from task_resource_fence import DIRECTORY_FLAGS

RECEIPT = "distributions-v1.json"
INSTALLERS = {".pkg", ".dmg", ".msi", ".exe", ".deb", ".rpm", ".appimage"}
BUNDLES = {".app", ".pkg"}
MAX_ENTRIES = 100000
# Bound repeated authority/process probes under exclusive workspace admission.
# Time is cooperative: a running safety probe finishes before the next check.
MAX_REMOVALS = 16
SLICE_SECONDS = 1.0


class SliceComplete(Exception):
    """Remaining scratch needs a new sweep and fresh deletion authority."""


def identity(info):
    return info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode)


def receipt_stamp(fd):
    try:
        info = os.stat(RECEIPT, dir_fd=fd, follow_symlinks=False)
        return (*identity(info), info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    except FileNotFoundError:
        return None


def declared_outputs(fd):
    stamp = receipt_stamp(fd)
    if stamp is None:
        return set(), stamp
    if stamp[2] != stat.S_IFREG or stamp[3] > 65536:
        raise ValueError("ambiguous distribution receipt; preserve scratch")
    handle = os.open(RECEIPT, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(handle) as stream:
        if identity(os.fstat(stream.fileno())) != stamp[:3]:
            raise ValueError("distribution receipt changed while opening")
        data = json.load(stream)
    paths = data.get("paths") if isinstance(data, dict) else None
    if (not isinstance(data, dict) or data.get("schemaVersion") != 1
            or not isinstance(paths, list) or len(paths) > 256):
        raise ValueError("malformed distribution receipt; preserve scratch")
    result = set()
    for value in paths:
        if (not isinstance(value, str) or not value or len(value) > 1024
                or "\\" in value or "\x00" in value):
            raise ValueError("invalid distribution path")
        path = PurePosixPath(value)
        if path.is_absolute() or ".." in path.parts or str(path) != value or value in result or value == ".":
            raise ValueError("ambiguous distribution path")
        result.add(value)
    if receipt_stamp(fd) != stamp:
        raise ValueError("distribution receipt changed during classification")
    return result, stamp


def select(fd, device, declared, *, retain_distributions=True):
    """Snapshot physical entries and keep whole distribution nodes plus their parents."""
    entries, keep, found = {}, set(), set()

    def walk(directory, prefix="", inherited=False):
        for name in sorted(os.listdir(directory)):
            relative = f"{prefix}/{name}" if prefix else name
            if name == ".git":
                raise ValueError("physical repository marker encountered; preserve scratch")
            info = os.stat(name, dir_fd=directory, follow_symlinks=False)
            if info.st_dev != device:
                raise ValueError("scratch device boundary changed")
            entries[relative] = identity(info)
            if len(entries) > MAX_ENTRIES:
                raise ValueError("selective scratch inventory exceeds safety bound")
            mode = stat.S_IFMT(info.st_mode)
            if mode not in (stat.S_IFREG, stat.S_IFDIR, stat.S_IFLNK):
                raise ValueError("special/live scratch entry")
            if relative in declared:
                if mode == stat.S_IFLNK:
                    raise ValueError("distribution provenance names a symlink")
                found.add(relative)
            suffix = PurePosixPath(name).suffix.lower()
            retained = retain_distributions and (inherited or relative in declared or relative == RECEIPT or (
                mode == stat.S_IFREG and suffix in INSTALLERS
            ) or (mode == stat.S_IFDIR and suffix in BUNDLES))
            if retained:
                keep.add(relative)
            if mode == stat.S_IFDIR:
                child = os.open(name, DIRECTORY_FLAGS, dir_fd=directory)
                try:
                    if identity(os.fstat(child)) != entries[relative]:
                        raise ValueError("scratch directory changed during classification")
                    walk(child, relative, retained)
                finally:
                    os.close(child)

    walk(fd)
    if found != declared:
        raise ValueError("distribution provenance names missing or redirected output")
    for relative in tuple(keep):
        keep.update(str(parent) for parent in PurePosixPath(relative).parents if str(parent) != ".")
    return entries, keep


def remove_at(parent, name, device, guard, *, retain_distributions=True):
    """One bounded slice; caller must release admission before any continuation.

    A later sweep reconstructs inventory/authority, never trusts this snapshot.
    Even expired scratch retains per-entry safety guards and mutation bounds.
    """
    fd = os.open(name, DIRECTORY_FLAGS, dir_fd=parent)
    removed = 0
    try:
        original = identity(os.fstat(fd))
        if original != identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) or original[0] != device:
            raise ValueError("scratch root changed before selective deletion")
        declared, stamp = declared_outputs(fd) if retain_distributions else (set(), receipt_stamp(fd))
        entries, keep = select(fd, device, declared, retain_distributions=retain_distributions)
        deadline = time.monotonic() + SLICE_SECONDS

        def current_guard(lineage, current):
            # Always allow one entry to make progress after a slow first proof.
            # Never interrupt a guard or drop admission around a pending unlink.
            if removed >= MAX_REMOVALS or (removed and time.monotonic() >= deadline):
                raise SliceComplete
            pins, relative = ["."], PurePosixPath()
            for _, child_name, _ in lineage:
                relative /= child_name
                pins.append(str(relative))
            guard(pins)
            for directory in {fd, current, *(parent for parent, _, _ in lineage)}:
                try:
                    os.stat(".git", dir_fd=directory, follow_symlinks=False)
                except FileNotFoundError:
                    continue
                raise ValueError("new physical repository marker; partial cleanup stopped")
            for directory, child_name, expected in lineage:
                if identity(os.stat(child_name, dir_fd=directory, follow_symlinks=False)) != expected:
                    raise ValueError("scratch ancestor replaced; partial cleanup stopped")
            if receipt_stamp(fd) != stamp:
                raise ValueError("distribution classification changed; partial cleanup stopped")
            if identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) != original:
                raise ValueError("scratch root replaced; partial cleanup stopped")

        def prune(directory, prefix="", lineage=()):
            nonlocal removed, stamp
            names = sorted(os.listdir(directory))
            for child_name in names:
                relative = f"{prefix}/{child_name}" if prefix else child_name
                expected = entries.get(relative)
                info = os.stat(child_name, dir_fd=directory, follow_symlinks=False)
                if expected != identity(info):
                    raise ValueError("scratch entry changed; partial cleanup stopped")
                if stat.S_ISDIR(info.st_mode):
                    child = os.open(child_name, DIRECTORY_FLAGS, dir_fd=directory)
                    try:
                        if identity(os.fstat(child)) != expected:
                            raise ValueError("scratch directory changed while opening")
                        prune(child, relative, (*lineage, (directory, child_name, expected)))
                        if relative in keep:
                            continue
                        current_guard((*lineage, (directory, child_name, expected)), child)
                        if identity(os.stat(child_name, dir_fd=directory, follow_symlinks=False)) != expected:
                            raise ValueError("scratch directory replaced before removal")
                        os.rmdir(child_name, dir_fd=directory)
                        removed += 1
                    finally:
                        os.close(child)
                elif relative not in keep:
                    current_guard(lineage, directory)
                    if identity(os.stat(child_name, dir_fd=directory, follow_symlinks=False)) != expected:
                        raise ValueError("scratch file replaced before removal")
                    os.unlink(child_name, dir_fd=directory)
                    removed += 1
                    if relative == RECEIPT:
                        # Expiry may remove the receipt itself. Accept only our
                        # own unlink; a subsequently created receipt still fails.
                        stamp = None

        deferred = False
        try:
            prune(fd)
            if not keep:
                current_guard((), fd)
                os.rmdir(name, dir_fd=parent)
                removed += 1
        except SliceComplete:
            deferred = True
        return {"removedScratchEntries": removed, "retainedDistributionEntries": len(keep),
                "retainedDistributions": sorted(keep)[:16], "cleanupDeferred": deferred}
    finally:
        os.close(fd)
