#!/usr/bin/env python3
"""Check workspace Clippy findings against the shrink-only Rust lint baseline."""

import argparse
from collections import defaultdict
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

WORKSPACE = "src-tauri"
PIN_FILE = "rust-toolchain.toml"
MANIFEST = "scripts/rust-lint.json"
PLATFORMS = {"darwin": "macos", "linux": "linux"}


class CheckError(Exception):
    pass


def section_lines(path, section):
    marker = f"[{section}]"
    lines = [line.strip() for line in path.read_text(encoding="utf-8").splitlines()]
    content = []
    found = False
    active = False
    for line in lines:
        if line.startswith("["):
            active = line.split("#", 1)[0].strip() == marker
            if active and found:
                raise CheckError(f"duplicate {marker} in {path.name}")
            found |= active
        elif active and line and not line.startswith("#"):
            content.append(line)
    if not found:
        raise CheckError(f"missing {marker} in {path.name}")
    return content


def pinned_release(root):
    channels = [line for line in section_lines(root / PIN_FILE, "toolchain")
                if re.match(r"channel\s*=", line)]
    pin = re.fullmatch(r'channel\s*=\s*"(1\.[0-9]+\.[0-9]+)"\s*(?:#.*)?', channels[0]) if len(channels) == 1 else None
    if not pin:
        raise CheckError(f"expected an exact Rust release in {PIN_FILE}")
    return pin[1]


def ratcheted_lints(root):
    table = section_lines(root / WORKSPACE / "Cargo.toml", "workspace.lints.clippy")
    levels = {}
    for line in table:
        entry = re.fullmatch(r'([a-z][a-z0-9_]*)\s*=\s*"(deny|warn)"\s*(?:#.*)?', line)
        if not entry or entry[1] in levels:
            raise CheckError(f"invalid workspace Clippy lint: {line}; expected distinct lint = \"deny\" or \"warn\" entries")
        levels[entry[1]] = entry[2]
    ratcheted = sorted(f"clippy::{lint}" for lint, level in levels.items() if level == "warn")
    if not ratcheted:
        raise CheckError("the workspace Clippy table has no warn-level ratcheted lints")
    return ratcheted


def command(cwd, *args):
    return subprocess.run(args, cwd=cwd, env={**os.environ, "RUSTUP_AUTO_INSTALL": "0"},
                          capture_output=True, text=True, encoding="utf-8", errors="replace", check=False)


def require_version(workspace, release):
    install = f"rustup toolchain install {release} --component clippy --component rustfmt"
    rustc = command(workspace, "rustc", "-vV")
    clippy = command(workspace, "clippy-driver", "--version")
    if rustc.returncode or clippy.returncode:
        detail = rustc.stderr.strip() or clippy.stderr.strip()
        raise CheckError(f"pinned Rust/Clippy unavailable: {detail}; run {install}")
    fields = dict(line.split(": ", 1) for line in rustc.stdout.splitlines()[1:] if ": " in line)
    expected = f"0.1.{release.split('.')[1]}"
    actual = re.fullmatch(r"clippy (\d+\.\d+\.\d+) \(([0-9a-f]{9,40}) \d{4}-\d{2}-\d{2}\)", clippy.stdout.strip())
    if (fields.get("release") != release or not actual or actual[1] != expected
            or not fields.get("commit-hash", "").startswith(actual[2])):
        raise CheckError(f"Clippy version mismatch: found {clippy.stdout.strip()!r} with Rust "
                         f"{fields.get('release')}; expected Clippy {expected} from Rust {release}; run {install}")
    return expected


def rust_inventory(root):
    result = command(root, "git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", WORKSPACE)
    if result.returncode:
        raise CheckError(f"Rust source inventory failed: {result.stderr.strip()}")
    return {path for path in result.stdout.split("\0") if path.endswith(".rs")}


def regular_source(root, relative):
    source = root / relative
    return source.resolve() == source and source.is_file()


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CheckError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def baseline(root, inventory, version, ratcheted, platform):
    data = json.loads((root / MANIFEST).read_text(encoding="utf-8"), object_pairs_hook=unique_object)
    if (not isinstance(data, dict) or set(data) != {"schemaVersion", "clippy", "entries"}
            or type(data["schemaVersion"]) is not int or data["schemaVersion"] != 1
            or not isinstance(data["entries"], list)):
        raise CheckError(f"malformed {MANIFEST}: expected schemaVersion 1, clippy and entries")
    if data["clippy"] != version:
        raise CheckError(f"Clippy version in {MANIFEST} must match {version}")
    accepted = {}
    required_fields = {"path", "lint", "count"}
    for row in data["entries"]:
        if (not isinstance(row, dict) or not required_fields <= row.keys()
                or row.keys() - required_fields - {"reason", "platforms"}
                or not isinstance(row["path"], str) or not isinstance(row["lint"], str)
                or type(row["count"]) is not int or row["count"] < 1):
            raise CheckError(f"malformed baseline row: {row!r}")
        path, lint, count = row["path"], row["lint"], row["count"]
        pair = path, lint
        if not isinstance(row.get("reason"), str) or not row["reason"].strip():
            raise CheckError(f"missing reason for {path} {lint}")
        relative = PurePosixPath(path)
        if (not relative.parts or relative.parts[0] != WORKSPACE or ".." in relative.parts
                or relative.as_posix() != path or any(char in path for char in "*?[\\")):
            raise CheckError(f"malformed baseline path: {path!r}")
        if path not in inventory or not regular_source(root, path):
            raise CheckError(f"stale baseline row: missing Rust source {path}; remove the entry")
        if lint not in ratcheted:
            raise CheckError(f"baseline lint is not ratcheted in Cargo.toml: {lint}")
        if pair in accepted:
            raise CheckError(f"duplicate baseline row: {path} {lint}")
        if "platforms" in row:
            counts = row["platforms"]
            if (not isinstance(counts, dict) or set(counts) != set(PLATFORMS.values())
                    or any(type(value) is not int or not 0 <= value <= count for value in counts.values())
                    or counts["macos"] == counts["linux"] or max(counts.values()) != count):
                raise CheckError(f"malformed platform counts for {path} {lint}: expected differing macos and linux counts, with count as their maximum")
            count = counts[platform]
        accepted[pair] = count
    if list(accepted) != sorted(accepted):
        raise CheckError(f"rows in {MANIFEST} must be sorted by path, then lint")
    return accepted


def source_path(root, inventory, filename):
    if not isinstance(filename, str):
        return None
    path = root / WORKSPACE / filename
    try:
        relative = path.relative_to(root).as_posix()
    except ValueError:
        return None
    if relative in inventory and regular_source(root, relative):
        return relative
    return None


def site(root, inventory, span):
    while isinstance(span, dict):
        path = source_path(root, inventory, span.get("file_name"))
        start, end = span.get("byte_start"), span.get("byte_end")
        if path and type(start) is int and type(end) is int and 0 <= start <= end:
            return path, start, end
        expansion = span.get("expansion")
        span = expansion.get("span") if isinstance(expansion, dict) else None
    raise CheckError("unexpected diagnostic: no primary Rust source span in the workspace")


def workspace_members(workspace):
    result = command(workspace, "cargo", "metadata", "--no-deps", "--format-version", "1")
    if result.returncode or result.stderr.strip():
        raise CheckError(f"Cargo workspace discovery failed: {result.stderr.strip()}")
    data = json.loads(result.stdout)
    members = data.get("workspace_members") if isinstance(data, dict) else None
    if not isinstance(members, list) or not members or not all(isinstance(item, str) and item for item in members):
        raise CheckError("Cargo metadata did not identify workspace members")
    return set(members)


def collect_findings(root, inventory, members, ratcheted, output):
    findings = defaultdict(set)
    failures = []
    finished = []
    for line in output.splitlines():
        event = json.loads(line)
        if not isinstance(event, dict):
            raise CheckError("malformed Cargo JSON event")
        if event.get("reason") == "build-finished":
            finished.append(event.get("success"))
        if event.get("reason") != "compiler-message":
            continue
        diagnostic = event["message"]
        rendered = diagnostic.get("rendered") or diagnostic["message"]
        lint = (diagnostic.get("code") or {}).get("code")
        level = diagnostic["level"]
        if level in {"note", "help", "failure-note"}:
            continue
        if level != "warning" or lint not in ratcheted:
            failures.append(f"unexpected diagnostic:\n{rendered.rstrip()}")
            continue
        try:
            if (event.get("package_id") not in members
                    or not source_path(root, inventory, event.get("target", {}).get("src_path"))):
                raise CheckError("unexpected diagnostic: Cargo target is outside the Rust workspace inventory")
            spans = [span for span in diagnostic["spans"] if span["is_primary"] is True]
            if not spans:
                raise CheckError("unexpected diagnostic: missing primary span")
            for span in spans:
                path, start, end = site(root, inventory, span)
                findings[path, lint].add((start, end))
        except CheckError as error:
            failures.append(f"{error}\n{rendered.rstrip()}")
    return {pair: len(spans) for pair, spans in findings.items()}, failures, finished


def scan(root, inventory, ratcheted):
    members = workspace_members(root / WORKSPACE)
    flags = [arg for lint in ratcheted for arg in ("--force-warn", lint)]
    result = command(root / WORKSPACE, "cargo", "clippy", "--workspace", "--all-targets", "--message-format=json",
                     "--color", "never", "--", "-D", "warnings", *flags)
    try:
        findings, failures, finished = collect_findings(root, inventory, members, ratcheted, result.stdout)
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        raise CheckError(f"malformed Cargo diagnostic stream: {error}\n{result.stderr.strip()}") from error
    stderr_warnings = [line for line in result.stderr.splitlines() if line.startswith("warning:")
                       and not re.fullmatch(r"warning: `[^`]+` \(.+\) generated \d+ warnings?(?: \(\d+ duplicates?\))?", line)]
    failures.extend(f"unexpected Cargo diagnostic: {line}" for line in stderr_warnings)
    if result.returncode or failures or len(finished) != 1 or finished[0] is not True:
        for failure in failures:
            print(failure, file=sys.stderr)
        raise CheckError(f"Cargo Clippy did not produce a clean completed scan (exit {result.returncode}):\n{result.stderr.strip()}")
    return findings


def compare(findings, accepted):
    failed = False
    for pair in sorted(accepted.keys() | findings.keys()):
        record, actual = accepted.get(pair, 0), findings.get(pair, 0)
        if record == actual:
            continue
        failed = True
        label = " ".join(pair)
        if pair not in accepted:
            print(f"new violation: {label} ({actual})")
        elif actual > record:
            print(f"grew: {label} ({record} -> {actual})")
        else:
            print(f"stale: {label} ({record} -> {actual}); shrink the baseline")
    return not failed


def run(root, candidates):
    platform = PLATFORMS.get(sys.platform)
    if platform is None:
        raise CheckError(f"unsupported platform: {sys.platform}; expected macOS or Linux")
    ratcheted = ratcheted_lints(root)
    version = require_version(root / WORKSPACE, pinned_release(root))
    inventory = rust_inventory(root)
    accepted = {} if candidates else baseline(root, inventory, version, ratcheted, platform)
    findings = scan(root, inventory, ratcheted)
    if candidates:
        entries = [{"path": path, "lint": lint, "count": findings[path, lint], "reason": ""}
                   for path, lint in sorted(findings)]
        print(json.dumps({"schemaVersion": 1, "clippy": version, "entries": entries}, indent=2))
    elif not compare(findings, accepted):
        print(f"Fix new findings or shrink stale rows in {MANIFEST}.")
        return 3
    else:
        print(f"Clippy {version} ({platform}): {len(findings)} rows, {sum(findings.values())} findings")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates", action="store_true", help="print measured rows without writing the baseline")
    args = parser.parse_args(argv)
    try:
        return run(Path(__file__).resolve().parents[1], args.candidates)
    except (CheckError, OSError, ValueError, RecursionError) as error:
        print(f"Rust lint check refused: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
