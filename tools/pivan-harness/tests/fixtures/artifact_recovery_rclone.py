#!/usr/bin/env python3
"""Strict offline OAuth/config fixture. Only synthetic test credentials accepted."""
import json
import os
from pathlib import Path
import sys

args = sys.argv[1:]
root = Path(os.environ["PIVAN_ARTIFACT_RECOVERY_FIXTURE"])
config = Path(args[args.index("--config") + 1])
content = config.read_text()
assert 'access_token' in content and 'SYNTHETIC-' in content
assert not any(key.upper().startswith("RCLONE_") for key in os.environ)
state = json.loads((root / "state.json").read_text())
with (root / "calls.jsonl").open("a") as output:
    output.write(json.dumps(args) + "\n")
if args[0] == "version":
    print(state.get("version", "rclone v1.75.2"))
elif args[0] == "listremotes":
    print('[{"name":"fixture-drive","type":"drive","source":"file"}]')
elif args[:2] == ["config", "reconnect"]:
    assert args[2] == "fixture-drive:"
    if state.get("cancel"):
        sys.exit(1)
    config.write_text(content.replace("SYNTHETIC-before", "SYNTHETIC-refreshed"))
    if state.get("changeSettings"):
        config.write_text(config.read_text().replace("scope = drive", "scope = changed"))
    if state.get("unfinished"):
        sys.exit(1)
    print("Offline fixture: complete OAuth, preserve existing Shared Drive choice, saved.")
elif args[0] == "lsjson":
    assert not any(option in args for option in ("--read-only", "copyto", "mkdir", "sync", "delete"))
    if state.get("stderrOversized"):
        print("couldn't fetch token: invalid_grant\n" + "SECRET-sentinel" * 400000, file=sys.stderr)
        sys.exit(8)
    if state.get("authFail"):
        print("couldn't fetch token: oauth2: \"invalid_grant\" \"SECRET-sentinel https://oauth.invalid/?token=SECRET\"", file=sys.stderr)
        sys.exit(8)
    if state.get("networkFail"):
        print("SECRET-sentinel: network unavailable", file=sys.stderr)
        sys.exit(8)
    if state.get("rotate"):
        config.write_text(content.replace("SYNTHETIC-refreshed", "SYNTHETIC-rotated"))
    row = {"Name":"folder", "Path":"folder", "ID":"fixture-directory", "IsDir":not state.get("notDirectory"), "Size":-1}
    if "--stat" in args:
        print(json.dumps(row))
    elif args[1].endswith(":"):
        print(json.dumps([] if state.get("missing") else [row, row] if state.get("duplicate") else [row]))
    else:
        print("[]")
else:
    raise AssertionError("Unexpected operation")
