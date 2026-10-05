"""Snapshot-relative phase item addresses and narrowly scoped, byte-safe edits.

Locks coordinate overlapping checklist-check callers on the opened inode. Final
snapshot checks detect external edits; they are not a universal editor lock/CAS.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import fcntl
import os
from pathlib import Path
import re
import secrets
import stat

from checklist_progress import visible_lines


@dataclass(frozen=True)
class Item:
    address: str
    state: str
    text: str
    state_offset: int


def normalize_phase_id(raw: str) -> str:
    # Retain the reviewed pre-T1157 token normalization, not its retired rules.
    return raw.strip().rstrip(":：.;,")


def index_items(content: str) -> dict[str, Item]:
    items: dict[str, Item] = {}
    phases: set[str] = set()
    active = False
    phase = None
    ordinal = offset = 0
    for source, visible in zip(content.splitlines(keepends=True), visible_lines(content)):
        if re.match(r"^#{1,2}\s+", visible):
            if active:
                break
            active = bool(re.fullmatch(r"##\s+Phases\s*", visible))
        elif active:
            heading = re.fullmatch(r"###\s+Phase\s+(\S+)(?:\s+[-–—]\s+.+)?", visible)
            if heading:
                phase = normalize_phase_id(heading[1])
                if not phase or "/" in phase:
                    raise ValueError(f"Unaddressable phase label: {heading[1]!r}; labels must not contain '/'.")
                if phase in phases:
                    raise ValueError(f"Ambiguous duplicate phase label: {phase!r}.")
                phases.add(phase)
                ordinal = 0
            elif re.match(r"^###\s+", visible):
                phase = None
            elif phase is not None:
                marker = re.match(r"^\s*[-*+]\s+\[([ xX-])\](?:\s|$)", visible)
                if marker:
                    ordinal += 1
                    address = f"{phase}/{ordinal}"
                    items[address] = Item(address, marker[1], visible,
                                          offset + marker.start(1))
        offset += len(source)
    return items


def select_items(index: dict[str, Item], selectors: list[str]) -> list[Item]:
    if not selectors:
        raise ValueError("check requires at least one <phase>/<item> selector.")
    selected: dict[str, Item] = {}
    for selector in selectors:
        match = re.fullmatch(r"([^/\s]+)/([0-9]+)", selector)
        if not match or int(match[2]) < 1:
            raise ValueError(f"Malformed selector: {selector!r}; use <phase>/<positive item number>.")
        address = f"{normalize_phase_id(match[1])}/{int(match[2])}"
        if address not in index:
            raise ValueError(f"Unknown phase or out-of-range item: {selector!r}; inspect checklist list output.")
        item = index[address]
        if item.state == "-":
            raise ValueError(f"Cancelled item cannot be checked: {address}: {item.text}")
        selected.setdefault(address, item)
    return list(selected.values())


def checked_content(content: str, selected: list[Item]) -> str:
    chars = list(content)
    for item in selected:
        if item.state == " ":
            chars[item.state_offset] = "x"
    return "".join(chars)


def _fingerprint(info: os.stat_result) -> tuple:
    return (info.st_dev, info.st_ino, info.st_mode, info.st_nlink,
            info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def _read_regular(parent: int, name: str) -> tuple[bytes, os.stat_result]:
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("Expected a singly linked regular checklist file; symlinks/hardlinks are unsafe.")
        data = file.read()
        if _fingerprint(os.fstat(file.fileno())) != _fingerprint(info):
            raise ValueError("Checklist changed while reading; inspect list and retry.")
        return data, info


@dataclass
class Snapshot:
    path: Path
    parent: int
    data: bytes
    info: os.stat_result

    def assert_current(self) -> None:
        parent_info = os.stat(self.path.parent, follow_symlinks=False)
        pinned = os.fstat(self.parent)
        if (parent_info.st_dev, parent_info.st_ino) != (pinned.st_dev, pinned.st_ino):
            raise ValueError("Checklist directory changed; inspect list and retry.")
        current, info = _read_regular(self.parent, self.path.name)
        if current != self.data or _fingerprint(info) != _fingerprint(self.info):
            raise ValueError("Checklist snapshot changed; inspect list and retry.")

    def replace(self, candidate: bytes) -> None:
        if candidate == self.data:
            self.assert_current()
            return
        temporary = ".checklist-check-" + secrets.token_hex(12)
        owned = False
        try:
            fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                         0o600, dir_fd=self.parent)
            owned = True
            with os.fdopen(fd, "wb") as file:
                file.write(candidate)
                file.flush()
                os.fchmod(file.fileno(), stat.S_IMODE(self.info.st_mode))
                os.fsync(file.fileno())
            self.assert_current()
            os.replace(temporary, self.path.name, src_dir_fd=self.parent, dst_dir_fd=self.parent)
            owned = False
        finally:
            if owned:
                os.unlink(temporary, dir_fd=self.parent)


@contextmanager
def read_snapshot(path: Path, *, writable: bool):
    # Pin the actual parent; refuse a redirected immediate parent or target.
    # Recheck the caller-visible parent before commit to detect ancestor moves.
    parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fd = None
    try:
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("Expected a singly linked regular checklist file; symlinks/hardlinks are unsafe.")
        if writable:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise ValueError("Checklist is busy with another writer; inspect list and retry.") from exc
        with os.fdopen(os.dup(fd), "rb") as file:
            data = file.read()
        if _fingerprint(os.fstat(fd)) != _fingerprint(info):
            raise ValueError("Checklist changed while reading; inspect list and retry.")
        snapshot = Snapshot(path, parent, data, info)
        snapshot.assert_current()
        yield snapshot
    finally:
        if fd is not None:
            os.close(fd)
        os.close(parent)
