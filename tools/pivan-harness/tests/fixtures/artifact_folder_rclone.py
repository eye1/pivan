#!/usr/bin/env python3
"""Offline rclone fixture: refuses every non-fixture config, never uses a network."""
import hashlib
import json
from pathlib import Path
import sys
import os
import time

args = sys.argv[1:]
config = Path(args[args.index("--config") + 1])
assert config.read_text() == "# Pivan artifact folder offline fixture\n"
assert not any(k.upper().startswith("RCLONE_") for k in os.environ)
private = Path(os.environ["PIVAN_WORKSPACE_ROOT"]) / ".pivan/artifact-backup"
assert (private / "rclone.conf").read_text() == "# Pivan artifact folder offline fixture\n"
state = private / "fake-remote.json"
log = private / "fake-calls.jsonl"
data = json.loads(state.read_text())
with log.open("a") as output:
    output.write(json.dumps(args) + "\n")
if args[0] == "version":
    if not data.get("emptyVersion"):
        print("rclone v1.75.2")
elif args[0] == "listremotes":
    print('[{"name":"fixture-drive","type":"drive","source":"file"},{"name":"not-drive","type":"s3","source":"file"}]')
elif args[0] == "lsjson":
    assert args[args.index("--hash-type") + 1] == "MD5"
    if data.get("authFail"):
        print("SECRET-provider-error-not-for-UI", file=sys.stderr)
        sys.exit(8)
    if data.get("oversized"):
        print("x" * (4 * 1024 * 1024 + 1))
        sys.exit(0)
    parent = args[1].split(":", 1)[1].strip("/")
    prefix = parent + "/" if parent else ""
    rows = {}
    for path, hex_content in data["files"].items():
        if not path.startswith(prefix):
            continue
        relative = path[len(prefix):]
        name = relative.split("/")[0]
        directory = "/" in relative
        content = bytes.fromhex(hex_content)
        row = dict(Name=name, Path=name, IsDir=directory, Size=-1 if directory else len(content), ID="fixture-" + name)
        if not directory and not data.get("missingHash"):
            row["Hashes"] = {"md5": hashlib.md5(content).hexdigest()}
        rows[name] = row
    values = list(rows.values())
    if data.get("duplicate") and values:
        values.append(values[0])
    if data.get("caseCollision") and values:
        values.append({**values[0], "Name": values[0]["Name"].upper(), "Path": values[0]["Path"].upper()})
    if data.get("wrongHash"):
        for row in values:
            if not row["IsDir"]:
                row["Hashes"] = {"md5": "0" * 32}
    if data.get("multipleHash"):
        for row in values:
            if not row["IsDir"]:
                row["Hashes"] = {"md5": "0" * 32, "MD5": "1" * 32}
    print(json.dumps(values))
elif args[0] == "copyto":
    assert "--checksum" in args and "--ignore-times" in args and "--no-traverse" in args
    assert not any(a in args for a in ("--immutable", "sync", "move", "purge", "delete", "--size-only"))
    # A bounded hold supports Off/root-switch admission smoke without clocks being accelerated.
    hold = private / "hold-copy"
    deadline = time.monotonic() + 20
    while hold.exists() and time.monotonic() < deadline:
        time.sleep(0.05)
    if hold.exists():
        sys.exit(9)
    data = json.loads(state.read_text())
    data["copies"] = data.get("copies", 0) + 1
    if data.get("failCopy") == data["copies"]:
        sys.exit(8)
    data["files"][args[2].split(":", 1)[1]] = Path(args[1]).read_bytes().hex()
    for problem in data.get("afterCopy", []):
        data[problem] = True
    state.write_text(json.dumps(data))
else:
    raise AssertionError(args)
