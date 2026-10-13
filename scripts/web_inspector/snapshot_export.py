"""Bounded snapshot archive metadata, NOT heap/reference/full-source validation.

Stream the native envelope; never decode/materialize the embedded heap tables.
The graph header is inspected, not the graph body. Full validators keep their caps.
"""
from __future__ import annotations

from collections import Counter
import codecs
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import time

from .artifacts import HEAP, RECORD_TYPES, number
from .model import CaptureError

CHUNK = 64 * 1024
MAX_NATIVE = 128 * 1024**2
STRING_SPECIAL = re.compile(r'["\\\x00-\x1f]')
NUMBER = re.compile(r'-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?\Z')
RECORD = {"type": True, "title": True, "timestamp": True,
          "target": {"identifier": True}, "snapshotStringData": "prefix"}
ENVELOPE = {"version": True, "recording": {"startTime": True, "endTime": True,
    "instrumentTypes": [True], "discontinuities": [None], "records": [RECORD]}}


class Reader:
    """Strict outer JSON syntax, bounded metadata, fixed-size text buffers."""
    def __init__(self, stream, maximum, guard, clock=time.monotonic):
        self.stream, self.maximum, self.guard, self.clock = stream, maximum, guard, clock
        self.deadline = clock() + 20
        self.decoder = codecs.getincrementaldecoder("utf-8")("strict")
        self.buffer, self.pos, self.eof = "", 0, False
        self.size, self.budget, self.values = 0, 0, 0
        self.digest = hashlib.sha256()

    def check(self):
        self.guard()
        if self.clock() > self.deadline:
            raise CaptureError("snapshot-metadata-deadline", "resource")

    def peek(self):
        while self.pos == len(self.buffer) and not self.eof:
            self.check()
            raw = self.stream.read(CHUNK)
            self.size += len(raw)
            if self.size > self.maximum:
                raise CaptureError("artifact-budget-exceeded", "resource")
            self.digest.update(raw)
            self.eof = not raw
            self.buffer = self.decoder.decode(raw, final=self.eof)
            self.pos = 0
        return self.buffer[self.pos:self.pos + 1]

    def take(self):
        value = self.peek()
        if not value:
            raise CaptureError("incomplete-snapshot-envelope")
        self.pos += 1
        return value

    def whitespace(self):
        while self.peek() and self.peek() in " \r\n\t":
            self.pos += 1

    def expect(self, char):
        self.whitespace()
        if self.take() != char:
            raise CaptureError("invalid-snapshot-envelope")

    def charge(self, amount):
        # Conservative allocation estimate including keys, containers and scalars;
        # cumulative (even discarded fields), not a claimed OS hard memory cap.
        self.budget += amount
        if self.budget > 8 * 1024**2:
            raise CaptureError("snapshot-metadata-budget", "resource")

    def string(self, selected=False, prefix=False):
        self.expect('"')
        pieces, length = [], 0
        while True:
            if not self.peek():
                raise CaptureError("incomplete-snapshot-string")
            match = STRING_SPECIAL.search(self.buffer, self.pos)
            end = match.start() if match else len(self.buffer)
            part = self.buffer[self.pos:end]
            self.pos = end
            if selected:
                if not prefix and length + len(part) > 256:
                    raise CaptureError("snapshot-metadata-string-budget", "resource")
                piece = part[:max(0, 256 - length)]
                if piece:
                    pieces.append(piece)
                length += len(piece)
            if not match:
                continue
            char = self.take()
            if char == '"':
                value = "".join(pieces) if selected else None
                self.charge(128 + (4 * len(value) if value else 0))
                return value
            if char != "\\":
                raise CaptureError("invalid-snapshot-string")
            escaped = self.take()
            token = "\\" + escaped
            if escaped == "u":
                token += "".join(self.take() for _ in range(4))
            try:
                decoded = json.loads('"' + token + '"')
            except ValueError as error:
                raise CaptureError("invalid-snapshot-string") from error
            if selected:
                if not prefix and length + len(decoded) > 256:
                    raise CaptureError("snapshot-metadata-string-budget", "resource")
                piece = decoded[:max(0, 256 - length)]
                if piece:
                    pieces.append(piece)
                length += len(piece)

    def value(self, schema=None, depth=0):
        self.check()
        self.values += 1
        if depth > 32 or self.values > 100_000:
            raise CaptureError("snapshot-envelope-container-budget", "resource")
        self.charge(256)
        self.whitespace()
        char = self.peek()
        if char == '"':
            return self.string(schema is not None, schema == "prefix")
        if schema == "prefix":
            raise CaptureError("invalid-snapshot-string")
        if char == "{":
            self.take()
            seen, result = set(), {}
            self.whitespace()
            if self.peek() == "}":
                self.take()
                return result if isinstance(schema, dict) else None
            while True:
                key = self.string(True)
                if key in seen or len(seen) >= 128:
                    raise CaptureError("duplicate-or-excessive-envelope-keys")
                seen.add(key)
                self.expect(":")
                child = schema.get(key) if isinstance(schema, dict) else None
                value = self.value(child, depth + 1)
                if child is not None:
                    result[key] = value
                self.whitespace()
                separator = self.take()
                if separator == "}":
                    return result if isinstance(schema, dict) else None
                if separator != ",":
                    raise CaptureError("invalid-snapshot-envelope")
        if char == "[":
            self.take()
            result = []
            self.whitespace()
            if self.peek() == "]":
                self.take()
                return result if isinstance(schema, list) else None
            while True:
                child = schema[0] if isinstance(schema, list) else None
                value = self.value(child, depth + 1)
                if isinstance(schema, list):
                    result.append(value)
                self.whitespace()
                separator = self.take()
                if separator == "]":
                    return result if isinstance(schema, list) else None
                if separator != ",":
                    raise CaptureError("invalid-snapshot-envelope")
        token = ""
        while self.peek() and self.peek() not in " \r\n\t,}]":
            token += self.take()
            if len(token) > 256:
                raise CaptureError("snapshot-metadata-number-budget", "resource")
        if token not in ("true", "false", "null") and not NUMBER.fullmatch(token):
            raise CaptureError("invalid-snapshot-envelope")
        value = json.loads(token)
        return value if schema is True else None


def metadata(data):
    try:
        if type(data["version"]) is not int or data["version"] != 1:
            raise CaptureError("unsupported-timeline-version", "unsupported")
        recording = data["recording"]
        instruments = recording["instrumentTypes"]
        required = {HEAP, "timeline-record-type-memory"}
        if not isinstance(instruments, list) or len(instruments) != len(set(instruments)) or not required <= set(instruments) or not set(instruments) <= required | {"timeline-record-type-rendering-frame"}:
            raise CaptureError("snapshot-instruments-required")
        start, end = recording["startTime"], recording["endTime"]
        if not number(start) or not number(end) or end < start or recording["discontinuities"] != []:
            raise CaptureError("invalid-inactive-snapshot-time-or-gaps")
        records = recording["records"]
        if not isinstance(records, list):
            raise CaptureError("invalid-snapshot-records")
        counts, snapshots = Counter(), []
        for record in records:
            kind = record["type"]
            if kind not in RECORD_TYPES:
                raise CaptureError("unsupported-record-type", "unsupported")
            counts[kind.removeprefix("timeline-record-type-")] += 1
            if kind != HEAP:
                if "snapshotStringData" in record:
                    raise CaptureError("unexpected-snapshot-field")
                continue
            title = re.fullmatch(r"Page Snapshot ([1-9][0-9]{0,19})", record["title"])
            target = record["target"]["identifier"]
            if not title or not re.fullmatch(r"page-[0-9]{1,20}", target) or not number(record["timestamp"]) or not start <= record["timestamp"] <= end:
                raise CaptureError("unsupported-snapshot-identity", "unsupported")
            prefix = record["snapshotStringData"]
            marker = re.search(r'"nodes"\s*:\s*\[', prefix)
            header = json.loads(prefix[:marker.start()].rstrip().rstrip(",") + "}") if marker else None
            if not isinstance(header, dict) or set(header) != {"version", "type"} or type(header["version"]) is not int or header != {"version": 3, "type": "Inspector"}:
                raise CaptureError("unsupported-heap-header", "unsupported")
            snapshots.append({"snapshotId": int(title[1]), "targetId": target,
                              "timestamp": record["timestamp"], "graphHeaderVersion": 3})
        if len(snapshots) != 1:
            raise CaptureError("single-snapshot-required")
        return {"recordingStart": start, "recordingEnd": end, "discontinuities": [],
                "records": dict(counts), "snapshots": snapshots,
                "validationScope": "outer-envelope-and-snapshot-header-only",
                "fullHeapGraphValidated": False, "referencesValidated": False,
                "retainerAnalysisPerformed": False}
    except (KeyError, TypeError, ValueError, AttributeError) as error:
        raise CaptureError("invalid-snapshot-export-metadata") from error


def inspect_export(path: Path, limits, guard=lambda: None):
    path = Path(path)
    if not path.is_absolute() or path.resolve() != path:
        raise CaptureError("unsafe-artifact-path")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    maximum = min(limits.max_artifact_bytes, MAX_NATIVE)
    try:
        fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as stream:
            before = os.fstat(stream.fileno())
            if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
                raise CaptureError("unsafe-artifact-type")
            if before.st_size > maximum:
                raise CaptureError("artifact-budget-exceeded", "resource")
            reader = Reader(stream, maximum, guard)
            data = reader.value(ENVELOPE)
            reader.whitespace()
            if reader.peek():
                raise CaptureError("trailing-snapshot-envelope-data")
            after = os.fstat(stream.fileno())
            current = os.stat(path, follow_symlinks=False)
            if (current.st_dev, current.st_ino) != (before.st_dev, before.st_ino) or current.st_nlink != 1:
                raise CaptureError("snapshot-export-changed", "identity")
            if (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns) or reader.size != before.st_size:
                raise CaptureError("snapshot-export-changed", "identity")
            result = metadata(data)
            return {"path": str(path), "bytes": reader.size, "sha256": reader.digest.hexdigest(), **result}
    except (OSError, UnicodeError, RecursionError) as error:
        raise CaptureError("invalid-or-incomplete-artifact") from error
