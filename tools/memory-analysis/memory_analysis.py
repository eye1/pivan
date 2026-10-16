#!/usr/bin/env python3
"""Offline projections of saved profiler reports. Never attaches to a process."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

MAX_INPUT = 32 * 1024**2
MAX_LINE = 256 * 1024
MAX_OUTPUT = 4 * 1024**2
ROW = re.compile(rb"^(\d{1,12}) calls? for (\d{1,16}) bytes: ([^\r\n]+)\r?\n$")
MARKERS = ("JSC::MarkedBlock::", "JSC::ArrayBuffer::", "WebCore::TextEncoder::",
           "WTF::AtomStringImpl::", "WTF::StringImpl::", "JSC::Lexer<",
           "JSC::CodeCache::", "JSC::Unlinked", "JSC::ExecutableAllocator::",
           "bmalloc_allocate_", "TFileDataReference::Map", "WebCore::SharedMemory::map")
GC_MARKERS = ("JSC::LocalAllocator::allocateSlowCase", "JSC::CompleteSubspace::allocateSlow")
VM_LABELS = ("WebKit Malloc", "WebKit Malloc (reserved)", "JavaScriptCore",
             "JSC JIT generated code", "JSC VM", "JSC GC heap", "MALLOC_LARGE",
             "MALLOC_LARGE (reserved)", "MALLOC_SMALL", "MALLOC_SMALL (reserved)",
             "MALLOC_TINY", "MALLOC_NANO", "IOSurface", "TOTAL")
VM_HEADER_WORDS = frozenset(("VIRTUAL", "RESIDENT", "DIRTY", "SWAPPED", "VOLATILE",
                            "NONVOL", "PURGEABLE", "REGIONS", "REGION", "COUNT", "SIZE",
                            "DIRTY+SWAP", "ALLOCATED", "ALLOCATIONS", "ALLOCS", "BYTES",
                            "%FULL", "ZONE", "NAME"))
FOOTPRINT_ROW = re.compile(
    r"^\s*(\d+(?:\.\d+)?)\s+(B|KB|MB|GB|TB)\s+"
    r"(\d+(?:\.\d+)?)\s+(B|KB|MB|GB|TB)\s+"
    r"(\d+(?:\.\d+)?)\s+(B|KB|MB|GB|TB)\s+(\d+)\s+(.+?)\s*$")
ALLOCATION_CAVEATS = [
    "Complete rows from a saved file only; capture completeness is not established by file EOF.",
    "Allocation sizes, VM mappings and physical footprint are different accounting domains.",
    "Stacks identify allocation origins, not retaining owners or survival of individual objects.",
    "GC backing paths do not measure occupied/live JS cells. Marker and GC subsets overlap.",
    "Compare only matched build/cohort/workload/allocator captures; this tool cannot verify parity.",
]


class AnalysisError(ValueError):
    """A bounded format/resource error, without raw capture contents."""


def require(condition, message):
    if not condition:
        raise AnalysisError(message)


def identity(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def read_input(path, limit=MAX_INPUT):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(descriptor)
        require(stat.S_ISREG(before.st_mode) and before.st_size <= limit, "input-type-or-budget")
        with os.fdopen(descriptor, "rb", closefd=False) as stream:
            data = stream.read(limit + 1)
        require(len(data) == before.st_size and len(data) <= limit, "input-changed-or-budget")
        require(identity(before) == identity(os.fstat(descriptor))
                == identity(os.stat(path, follow_symlinks=False)), "input-changed")
    finally:
        os.close(descriptor)
    return data, {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def complete_lines(data):
    require(len(data) <= MAX_INPUT, "input-budget")
    lines = data.splitlines(keepends=True)
    require(all(len(line) <= MAX_LINE for line in lines), "line-budget")
    trailing = 0
    if lines and not lines[-1].endswith(b"\n"):
        trailing = len(lines.pop())
    return lines, trailing


def parse_allocation(line, rank):
    match = ROW.fullmatch(line)
    require(match is not None, "unsupported-allocation-record")
    calls, size = int(match[1]), int(match[2])
    require(calls > 0, "empty-call-group")
    try:
        stack = match[3].decode("utf-8")
    except UnicodeDecodeError:
        raise AnalysisError("invalid-stack-utf8") from None
    terminal = stack.split(" | ")[-1].strip()
    if re.search(r"\b(?:mmap|mach_vm_map|mach_vm_allocate|vm_allocate)\s*$", terminal):
        kind = "vm-map-or-allocation-size-not-physical"
    elif "(libsystem_malloc.dylib)" in terminal:
        kind = "malloc-family-reported-bytes"
    else:
        kind = "unclassified-native-reported-bytes"
    if "WebCore::fulfillPromiseWithJSON" in stack and "JSC::JSONParse" in stack:
        origin = "fetch-response-JSON-parse"
    elif "JSC::JSONParse" in stack or "JSC::LiteralParser<" in stack:
        origin = "other-JSON-parse"
    elif "JSC::Lexer<" in stack or "JSC::Parser<" in stack:
        origin = "JavaScript-source-parser"
    else:
        origin = "other"
    return {"rank": rank, "calls": calls, "reportedBytes": size, "kind": kind,
            "origin": origin, "gcBackingPath": any(marker in stack for marker in GC_MARKERS),
            "markers": [marker for marker in MARKERS if marker in stack],
            "stackSha256": hashlib.sha256(match[3]).hexdigest()}


def allocation_rows(data):
    lines, trailing = complete_lines(data)
    rows, keys, header_bytes = [], set(), 0
    for line in lines:
        if re.match(rb"^[+-]?\d+ calls? for ", line):
            require(len(rows) < 20000, "record-budget")
            row = parse_allocation(line, len(rows) + 1)
            require(not rows or row["reportedBytes"] <= rows[-1]["reportedBytes"], "not-size-descending")
            require(row["stackSha256"] not in keys, "duplicate-stack-group")
            keys.add(row["stackSha256"])
            rows.append(row)
        elif rows:
            require(not line.strip(), "unexpected-allocation-body-line")
        else:
            header_bytes += len(line)
            require(header_bytes <= 8192, "header-budget")
    require(rows, "no-complete-allocation-rows")
    return rows, trailing


def totals(rows):
    return {"groups": len(rows), "reportedBytes": sum(row["reportedBytes"] for row in rows),
            "calls": sum(row["calls"] for row in rows)}


def allocations(data):
    rows, trailing = allocation_rows(data)
    malloc = [row for row in rows if row["kind"] == "malloc-family-reported-bytes"]
    return {"completeRecords": len(rows), "trailingFragmentBytesDiscarded": trailing,
            "captureCompleteness": "partial" if trailing else "unknown",
            "kinds": {kind: totals([row for row in rows if row["kind"] == kind])
                      for kind in sorted({row["kind"] for row in rows})},
            "mallocOrigins": {origin: totals([row for row in malloc if row["origin"] == origin])
                              for origin in sorted({row["origin"] for row in malloc})},
            "gcBackingSubsetOfMalloc": totals([row for row in malloc if row["gcBackingPath"]]),
            "markerSubsetsOfPrefix": {marker: totals([row for row in rows if marker in row["markers"]])
                                      for marker in MARKERS},
            "topGroups": rows[:20], "caveats": ALLOCATION_CAVEATS}


def compare(before, after):
    first, first_trailing = allocation_rows(before)
    last, last_trailing = allocation_rows(after)
    a = {row["stackSha256"]: row for row in first}
    b = {row["stackSha256"]: row for row in last}
    common = a.keys() & b.keys()
    rows = []
    for key in common:
        if a[key]["kind"] != "malloc-family-reported-bytes":
            continue
        rows.append({"stackSha256": key, "origin": b[key]["origin"],
                     "gcBackingPath": b[key]["gcBackingPath"],
                     "beforeReportedBytes": a[key]["reportedBytes"],
                     "afterReportedBytes": b[key]["reportedBytes"],
                     "deltaReportedBytes": b[key]["reportedBytes"] - a[key]["reportedBytes"],
                     "beforeCalls": a[key]["calls"], "afterCalls": b[key]["calls"]})
    rows.sort(key=lambda row: (-abs(row["deltaReportedBytes"]), row["stackSha256"]))
    return {"commonStackGroups": len(common), "commonMallocGroups": len(rows),
            "beforeOnlyGroupsAfterUnknown": len(a.keys() - b.keys()),
            "afterOnlyGroupsBeforeUnknown": len(b.keys() - a.keys()),
            "commonMallocBeforeReportedBytes": sum(row["beforeReportedBytes"] for row in rows),
            "commonMallocAfterReportedBytes": sum(row["afterReportedBytes"] for row in rows),
            "largestCommonMallocChanges": rows[:20],
            "trailingFragmentBytesDiscarded": {"before": first_trailing, "after": last_trailing},
            "captureCompleteness": "not-established", "compatibilityVerified": False,
            "caveats": ALLOCATION_CAVEATS + ["Omitted groups are unknown, NOT zero. Exact stacks are not allocation identities."]}


def text_lines(text):
    require(len(text.encode("utf-8")) <= MAX_INPUT, "input-budget")
    lines = text.splitlines()
    require(len(lines) <= 100000, "text-record-budget")
    require(all(len(line.encode("utf-8")) <= MAX_LINE for line in lines), "line-budget")
    return lines


def vmmap(text):
    headers, rows = [], []
    for line in text_lines(text):
        words = line.split()
        if ("VIRTUAL" in words and "RESIDENT" in words) or ("ALLOCATED" in words and "SIZE" in words):
            require(len(headers) < 1000, "header-budget")
            headers.append([word for word in words if word in VM_HEADER_WORDS])
        stripped = line.strip()
        for label in VM_LABELS:
            match = re.fullmatch(re.escape(label) + r"\s+([0-9. KMGTB%()+,\-]+)", stripped)
            if match:
                require(len(rows) < 20000, "record-budget")
                rows.append({"region": label, "numericColumns": match[1]})
                break
    require(headers and rows, "unsupported-or-empty-vmmap-summary")
    return {"selectedNumericRows": rows, "filteredHeaderTokens": headers,
            "caveats": ["Selected labels only; unknown rows omitted. Rounded columns retained, not normalized or summed.",
                        "VM/allocator accounting is not JS reachability, occupied GC cells or reclamation proof."]}


def footprint(text):
    lines = text_lines(text)
    require(any(line.split() == ["Dirty", "Clean", "Reclaimable", "Regions", "Category"]
                for line in lines), "unsupported-footprint-columns")
    labels = {"webkit malloc": "WebKit Malloc", "total": "Total", "mapped file": "Mapped File",
              "js jit generated code": "JS JIT generated code"}
    rows = []
    for line in lines:
        match = FOOTPRINT_ROW.fullmatch(line)
        if not match:
            continue
        label = labels.get(match[8].casefold())
        if re.search(r"\bgraphics\b", match[8], re.I):
            label = "Graphics accounting (fixed-word classification)"
        if label is not None:
            require(len(rows) < 20000, "record-budget")
            rows.append({"category": label, "dirty": {"value": match[1], "unit": match[2]},
                         "clean": {"value": match[3], "unit": match[4]},
                         "reclaimable": {"value": match[5], "unit": match[6]}, "regions": int(match[7])})
    require(rows, "no-supported-footprint-rows")
    return {"columnOrder": ["Dirty", "Clean", "Reclaimable", "Regions", "Category"], "selectedRows": rows,
            "caveats": ["Rounded OS units retained verbatim; selected labels only.",
                        "Reclaimable is a separate column, not bytes to subtract or safe immediate reclamation.",
                        "VM tags do not establish JS reachability or graphics ownership."]}


def timestamp(value):
    require(isinstance(value, str), "invalid-timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise AnalysisError("invalid-timestamp") from None
    require(parsed.tzinfo is not None, "timestamp-must-have-offset")
    return parsed


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate-json-field")
        result[key] = value
    return result


def reject_constant(_value):
    raise AnalysisError("non-json-number")


def actions(data, since=None, until=None):
    lower = timestamp(since) if since else None
    upper = timestamp(until) if until else None
    require(not (lower and upper) or lower <= upper, "inverted-time-window")
    lines, trailing = complete_lines(data)
    require(len(lines) <= 100000, "action-record-budget")
    counts, sessions, unknown_sessions = Counter(), set(), 0
    for line in lines:
        try:
            record = json.loads(line.decode("utf-8"), object_pairs_hook=unique_fields, parse_constant=reject_constant)
        except (ValueError, UnicodeDecodeError, RecursionError):
            raise AnalysisError("invalid-action-json") from None
        require(isinstance(record, dict), "invalid-action-record")
        at = timestamp(record.get("ts"))
        kind = record.get("type")
        require(isinstance(kind, str) and 0 < len(kind) <= 512, "invalid-action-type")
        if (lower and at < lower) or (upper and at > upper):
            continue
        counts[kind] += 1
        session = record.get("appSessionId")
        if isinstance(session, str) and session:
            sessions.add(session)
        else:
            unknown_sessions += 1
    return {"completeLines": len(lines), "selectedEntries": sum(counts.values()),
            "actionCounts": dict(sorted(counts.items())), "knownAppSessionCount": len(sessions),
            "entriesWithoutSessionIdentity": unknown_sessions, "trailingFragmentBytesDiscarded": trailing,
            "captureCompleteness": "partial" if trailing else "unknown",
            "sinceInclusive": since, "untilInclusive": until,
            "caveats": ["Action census only; missing/dropped log events are unknown, not absent runtime work.",
                        "Pending minus fulfilled is NOT a leaked-request count. Payloads and session IDs are omitted.",
                        "Action names and numeric correlations may still be private; review before sharing."]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("allocations", "vmmap", "footprint", "actions"):
        command = sub.add_parser(name)
        command.add_argument("input", type=Path)
        if name == "actions":
            command.add_argument("--since", help="inclusive RFC3339 timestamp with timezone")
            command.add_argument("--until", help="inclusive RFC3339 timestamp with timezone")
    command = sub.add_parser("compare")
    command.add_argument("before", type=Path)
    command.add_argument("after", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "compare":
            before, first = read_input(args.before)
            after, last = read_input(args.after)
            result = compare(before, after)
            inputs = {"before": first, "after": last}
        else:
            data, inputs = read_input(args.input)
            if args.command == "allocations":
                result = allocations(data)
            elif args.command == "actions":
                result = actions(data, args.since, args.until)
            else:
                try:
                    text = data.decode("utf-8")
                except UnicodeDecodeError:
                    raise AnalysisError("invalid-report-utf8") from None
                result = {"vmmap": vmmap, "footprint": footprint}[args.command](text)
        result.setdefault("captureCompleteness", "unknown")
        result.update(schema="pivan.offline-memory-analysis.v1", analysis=args.command, inputs=inputs)
        output = json.dumps(result, indent=2, allow_nan=False) + "\n"
        require(len(output.encode("utf-8")) <= MAX_OUTPUT, "output-budget")
        sys.stdout.write(output)
        return 0
    except AnalysisError as error:
        print(str(error), file=sys.stderr)
        return 2
    except OSError:
        print("input-access-error", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
