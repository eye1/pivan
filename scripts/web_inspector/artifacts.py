"""Bounded native graph validation and content-redacted shallow comparisons.

WebKit Inspector schema v3 uses four integer fields per node and edge. Neither
these totals nor observed surviving node IDs are dominator retained sizes.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat

from .model import CaptureError, Limits

HEAP = "timeline-record-type-heap-allocations"
RECORD_TYPES = {"timeline-record-type-" + name for name in
                ("memory", "heap-allocations", "script", "network", "rendering-frame", "layout")}
BUILTINS = frozenset(("Object", "Array", "String", "Function", "Map", "Set", "WeakMap", "WeakSet",
                      "ArrayBuffer", "Promise", "RegExp", "Date", "Number", "Boolean", "Symbol",
                      "BigInt", "JSObject", "JSArray", "JSString", "JSFunction", "JSGlobalObject",
                      "JSLexicalEnvironment", "Internal", "(root)"))


def digest_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_json(path: Path, maximum: int):
    """No aliases, FIFOs, links or unbounded reads, including a growth race."""
    path = Path(path)
    if not path.is_absolute() or path.resolve() != path:
        raise CaptureError("unsafe-artifact-path")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise CaptureError("unsafe-artifact-type")
            if info.st_size > maximum:
                raise CaptureError("artifact-budget-exceeded", "resource")
            content = stream.read(maximum + 1)
            if len(content) > maximum:
                raise CaptureError("artifact-budget-exceeded", "resource")
        return json.loads(content), hashlib.sha256(content).hexdigest(), len(content)
    except (OSError, ValueError, UnicodeError, RecursionError) as error:
        raise CaptureError("invalid-or-incomplete-artifact") from error


def group_token(name: str) -> str:
    if name in BUILTINS:
        return name
    return "class-" + hashlib.sha256(name.encode("utf-8", errors="replace")).hexdigest()[:16]


def integer(value):
    return type(value) is int and 0 <= value <= 2**64 - 1


def number(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


@dataclass
class Heap:
    metadata: dict
    nodes: dict  # id -> (opaque/allowlisted group, shallow size)
    groups: dict


@dataclass
class Export:
    metadata: dict
    latest: Heap


def validate_heap(record: dict) -> Heap:
    try:
        raw = record["snapshotStringData"]
        title = re.fullmatch(r"Page Snapshot ([1-9][0-9]{0,19})", record["title"])
        target = record["target"]["identifier"]
        if not title or not re.fullmatch(r"page-[0-9]{1,20}", target) or not number(record["timestamp"]):
            raise CaptureError("unsupported-snapshot-identity", "unsupported")
        graph = json.loads(raw)
        if type(graph["version"]) is not int or graph["version"] != 3 or graph["type"] != "Inspector":
            raise CaptureError("unsupported-heap-schema", "unsupported")
        nodes, edges = graph["nodes"], graph["edges"]
        names, types, edge_names = graph["nodeClassNames"], graph["edgeTypes"], graph["edgeNames"]
        if not all(isinstance(x, list) for x in (nodes, edges, names, types, edge_names)):
            raise CaptureError("invalid-graph-tables")
        if not nodes or not edges or len(nodes) % 4 or len(edges) % 4:
            raise CaptureError("invalid-graph-strides")
        if len(nodes) > 4_000_000 or len(edges) > 16_000_000:
            raise CaptureError("graph-budget-exceeded", "resource")
        if not all(isinstance(x, str) for table in (names, types, edge_names) for x in table):
            raise CaptureError("invalid-graph-strings")
        if not set(types) <= {"Internal", "Property", "Variable", "Index"}:
            raise CaptureError("unsupported-edge-type", "unsupported")
        index, groups = {}, {}
        for offset in range(0, len(nodes), 4):
            node, size, name, flags = nodes[offset:offset + 4]
            if not all(integer(x) for x in (node, size, name, flags)) or name >= len(names) or node in index:
                raise CaptureError("invalid-or-duplicate-node")
            token = group_token(names[name])
            index[node] = (token, size)
            aggregate = groups.setdefault(token, {"count": 0, "shallowBytes": 0})
            aggregate["count"] += 1
            aggregate["shallowBytes"] += size
        if nodes[0] != 0 or 0 not in index:
            raise CaptureError("missing-native-root")
        for offset in range(0, len(edges), 4):
            source, target_id, kind, data = edges[offset:offset + 4]
            if not all(integer(x) for x in (source, target_id, kind, data)):
                raise CaptureError("invalid-edge")
            if source not in index or target_id not in index or kind >= len(types):
                raise CaptureError("dangling-edge")
            if types[kind] in ("Property", "Variable") and data >= len(edge_names):
                raise CaptureError("invalid-edge-name-index")
        metadata = {"snapshotId": int(title[1]), "targetId": target, "timestamp": record["timestamp"],
                    "graphVersion": 3, "nodes": len(index), "edges": len(edges) // 4,
                    "shallowBytes": sum(v[1] for v in index.values()),
                    "sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest()}
        return Heap(metadata, index, groups)
    except (KeyError, TypeError, ValueError, UnicodeError, RecursionError) as error:
        raise CaptureError("invalid-native-heap") from error


def validate_export(path: Path, limits: Limits) -> Export:
    data, checksum, size = read_json(path, limits.max_artifact_bytes)
    try:
        if type(data["version"]) is not int or data["version"] != 1:
            raise CaptureError("unsupported-timeline-version", "unsupported")
        recording = data["recording"]
        if not {HEAP, "timeline-record-type-memory"} <= set(recording["instrumentTypes"]):
            raise CaptureError("required-native-instruments-missing")
        gaps = recording["discontinuities"]
        if not isinstance(gaps, list) or len(gaps) > 16:
            raise CaptureError("invalid-recording-discontinuities")
        start, end = recording["startTime"], recording["endTime"]
        if not number(start) or not number(end) or end < start:
            raise CaptureError("invalid-recording-time")
        last_gap_end = start
        for gap in gaps:
            if not all(number(gap[k]) for k in ("startTime", "endTime")):
                raise CaptureError("invalid-recording-discontinuity")
            if not last_gap_end <= gap["startTime"] <= gap["endTime"] <= end:
                raise CaptureError("unordered-recording-discontinuity")
            last_gap_end = gap["endTime"]
        records = recording["records"]
        if not isinstance(records, list) or len(records) > 100_000:
            raise CaptureError("record-budget-exceeded", "resource")
        counts, snapshots, latest = Counter(), [], None
        for record in records:
            kind = record["type"]
            if kind not in RECORD_TYPES:
                raise CaptureError("unsupported-record-type", "unsupported")
            counts[kind.removeprefix("timeline-record-type-")] += 1
            if kind == "timeline-record-type-memory":
                categories = record["categories"]
                if not number(record["timestamp"]) or not isinstance(categories, list) or not categories:
                    raise CaptureError("invalid-memory-record")
                for category in categories:
                    if category["type"] not in {"javascript", "jit", "images", "layers", "page", "other"}:
                        raise CaptureError("unsupported-memory-category", "unsupported")
                    if not integer(category["size"]):
                        raise CaptureError("invalid-memory-size")
            if kind == HEAP:
                if len(snapshots) >= limits.max_snapshots:
                    raise CaptureError("snapshot-budget-exceeded", "resource")
                heap = validate_heap(record)
                meta = heap.metadata
                if not start <= meta["timestamp"] <= end:
                    raise CaptureError("snapshot-outside-recording")
                if latest and (meta["targetId"] != latest.metadata["targetId"]
                               or meta["snapshotId"] <= latest.metadata["snapshotId"]
                               or meta["timestamp"] < latest.metadata["timestamp"]):
                    raise CaptureError("snapshot-order-or-target-changed", "identity")
                snapshots.append(meta)
                latest = heap  # Do not retain every graph's node/edge arrays.
        if not latest or not counts["memory"]:
            raise CaptureError("missing-native-memory-or-heaps")
        return Export({"path": str(path), "bytes": size, "sha256": checksum,
                       "recordingStart": start, "recordingEnd": end,
                       "discontinuities": [{k: gap[k] for k in ("startTime", "endTime")} for gap in gaps],
                       "records": dict(counts), "snapshots": snapshots}, latest)
    except (KeyError, TypeError, ValueError, RecursionError) as error:
        raise CaptureError("invalid-native-timeline") from error


def compare(before: Heap, after: Heap, maximum: int = 10) -> dict:
    if before.metadata["targetId"] != after.metadata["targetId"]:
        raise CaptureError("comparison-target-mismatch", "identity")
    deltas = []
    for token in before.groups.keys() | after.groups.keys():
        left = before.groups.get(token, {"count": 0, "shallowBytes": 0})
        right = after.groups.get(token, {"count": 0, "shallowBytes": 0})
        deltas.append({"group": token, "countDelta": right["count"] - left["count"],
                       "shallowBytesDelta": right["shallowBytes"] - left["shallowBytes"]})
    deltas.sort(key=lambda x: (-abs(x["shallowBytesDelta"]), x["group"]))
    survivors = (before.nodes.keys() & after.nodes.keys()) - {0}
    if any(before.nodes[i][0] != after.nodes[i][0] for i in survivors):
        raise CaptureError("node-identity-not-stable", "identity")
    return {"fromSnapshotId": before.metadata["snapshotId"], "toSnapshotId": after.metadata["snapshotId"],
            "shallowBytesDelta": after.metadata["shallowBytes"] - before.metadata["shallowBytes"],
            "observedSurvivingNodes": len(survivors),
            "observedSurvivorShallowBytes": sum(after.nodes[i][1] for i in survivors),
            "observedNewNodes": len(after.nodes.keys() - before.nodes.keys()),
            "topGroups": deltas[:maximum], "retainedSize": None, "rootPaths": None,
            "cumulativeAllocationChurn": None, "explicitGC": "not-requested",
            "limitations": ["Shallow JS accounting is not retained size or process physical footprint.",
                            "Observed new/surviving IDs do not reconstruct collected allocations or historical stacks.",
                            "Native recording pauses during checkpoint export; gaps are not allocation history.",
                            "Opaque group tokens redact non-allowlisted native/constructor strings."]}
