"""Memory-only native timeline validation; no heap parsing or retainer claims."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .artifacts import integer, number, read_json
from .model import CaptureError, Limits

MEMORY = "timeline-record-type-memory"
FRAME = "timeline-record-type-rendering-frame"
INCIDENTAL = ("network", "script", "rendering-frame", "layout")
CATEGORIES = ("javascript", "jit", "images", "layers", "page", "other")
BYTE_FIELDS = ("firstBytes", "lastBytes", "minBytes", "maxBytes", "deltaBytes")


@dataclass
class MemoryTimeline:
    metadata: dict
    summary: dict


def public_summary(value):
    """Validate and copy a closed numeric projection, including persisted status."""
    try:
        if not isinstance(value, dict) or set(value) != {"samples", "excludedLeadingSamples", "incidentalRecords", "durationSeconds", "categories"}:
            raise ValueError
        if type(value["samples"]) is not int or not 2 <= value["samples"] <= 100_000:
            raise ValueError
        if (type(value["excludedLeadingSamples"]) is not int or not 0 <= value["excludedLeadingSamples"]
                <= 100_000 - value["samples"]):
            raise ValueError
        incidental = value["incidentalRecords"]
        if (not isinstance(incidental, dict)
                or set(incidental) not in (set(INCIDENTAL), set(INCIDENTAL) - {"layout"})
                or any(type(v) is not int or not 0 <= v <= 100_000 for v in incidental.values())
                or sum(incidental.values()) + value["samples"] + value["excludedLeadingSamples"] > 100_000):
            raise ValueError
        if not number(value["durationSeconds"]) or not 0 < value["durationSeconds"] <= 1e12:
            raise ValueError
        categories = value["categories"]
        if not isinstance(categories, dict) or set(categories) != set(CATEGORIES):
            raise ValueError
        safe = {}
        for name in CATEGORIES:
            row = categories[name]
            if not isinstance(row, dict) or set(row) != set(BYTE_FIELDS):
                raise ValueError
            if not all(integer(row[k]) for k in BYTE_FIELDS[:-1]):
                raise ValueError
            if type(row["deltaBytes"]) is not int or row["deltaBytes"] != row["lastBytes"] - row["firstBytes"]:
                raise ValueError
            if not (row["minBytes"] <= row["firstBytes"] <= row["maxBytes"]
                    and row["minBytes"] <= row["lastBytes"] <= row["maxBytes"]):
                raise ValueError
            safe[name] = {key: row[key] for key in BYTE_FIELDS}
        return {"samples": value["samples"], "excludedLeadingSamples": value["excludedLeadingSamples"],
                "incidentalRecords": {k: incidental.get(k, 0) for k in INCIDENTAL},
                "durationSeconds": value["durationSeconds"], "categories": safe}
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        raise CaptureError("invalid-memory-summary") from error


def validate_memory_timeline(path: Path, limits: Limits) -> MemoryTimeline:
    data, checksum, size = read_json(path, limits.max_artifact_bytes)
    try:
        if type(data["version"]) is not int or data["version"] != 1:
            raise CaptureError("unsupported-timeline-version", "unsupported")
        recording = data["recording"]
        if recording["instrumentTypes"] not in ([MEMORY], [MEMORY, FRAME], [FRAME, MEMORY]):
            raise CaptureError("memory-only-instruments-required")
        if recording["discontinuities"] != []:
            raise CaptureError("unexpected-recording-discontinuities")
        start, end = recording["startTime"], recording["endTime"]
        if not number(start) or not number(end) or not start < end <= 1e12:
            raise CaptureError("invalid-recording-time")
        records = recording["records"]
        if not isinstance(records, list) or not 2 <= len(records) <= 100_000:
            raise CaptureError("memory-sample-budget", "resource")
        first_time, previous_time, totals = None, None, {}
        leading_samples, included_samples = 0, 0
        incidental = {name: 0 for name in INCIDENTAL}
        for record in records:
            kind = record["type"]
            if "snapshotStringData" in record:
                raise CaptureError("heap-record-rejected")
            if kind != MEMORY:
                name = next((name for name in INCIDENTAL if kind == "timeline-record-type-" + name), None)
                if name is None:
                    raise CaptureError("non-memory-record-rejected")
                # Safari emits these even with only Memory selected. Never copy
                # incidental URLs, script details or other payload into analysis.
                incidental[name] += 1
                continue
            timestamp = record["timestamp"]
            if (not number(timestamp) or timestamp > end
                    or (previous_time is not None and timestamp <= previous_time)):
                raise CaptureError("unordered-memory-samples")
            previous_time = timestamp
            categories = record["categories"]
            if not isinstance(categories, list) or len(categories) != len(CATEGORIES):
                raise CaptureError("invalid-memory-categories")
            seen, values = set(), {}
            for category in categories:
                name, amount = category["type"], category["size"]
                if name not in CATEGORIES or name in seen or not integer(amount):
                    raise CaptureError("invalid-memory-category")
                seen.add(name)
                values[name] = amount
            # Safari can export a sampling interval beginning before recording start.
            # Validate it, but never use out-of-window bytes as the capture baseline.
            if timestamp < start:
                leading_samples += 1
                continue
            included_samples += 1
            if first_time is None:
                first_time = timestamp
            for name, amount in values.items():
                if name not in totals:
                    totals[name] = {"firstBytes": amount, "lastBytes": amount,
                                    "minBytes": amount, "maxBytes": amount, "deltaBytes": 0}
                row = totals[name]
                row.update(lastBytes=amount, minBytes=min(row["minBytes"], amount),
                           maxBytes=max(row["maxBytes"], amount), deltaBytes=amount - row["firstBytes"])
        if included_samples < 2:
            raise CaptureError("insufficient-in-window-memory-samples")
        summary = public_summary({"samples": included_samples, "excludedLeadingSamples": leading_samples,
                                  "incidentalRecords": incidental,
                                  "durationSeconds": previous_time - first_time, "categories": totals})
        return MemoryTimeline({"path": str(path), "bytes": size, "sha256": checksum,
                               "recordingStart": start, "recordingEnd": end, "discontinuities": [],
                               "records": {"memory": included_samples + leading_samples, **incidental},
                               "excludedLeadingSamples": leading_samples,
                               "snapshots": []}, summary)
    except (KeyError, TypeError, ValueError, OverflowError, RecursionError) as error:
        raise CaptureError("invalid-memory-timeline") from error
