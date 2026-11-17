#!/usr/bin/env python3
"""Source-only, synthetic prompt capture. Never publishes or executes prompt text."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import uuid

MARKER = "# Disposable guided-prompt capture workspace\n"
MAX_REQUEST_BYTES = 1024 * 1024
MAX_CAPTURE_BYTES = MAX_REQUEST_BYTES + 16384
MAX_PROMPTS = 32
MAX_SESSION_BYTES = 4 * MAX_CAPTURE_BYTES
MAX_SESSIONS = 16
MODEL = {"id": "capture", "provider": "fixture", "name": "Nonpublishing prompt capture",
         "contextWindow": 200000, "maxTokens": 4096, "reasoning": True,
         "input": ["text", "image"], "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}}


def private_json(path: Path, value: dict) -> int:
    encoded = (json.dumps(value, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")
    if len(encoded) > MAX_CAPTURE_BYTES:
        raise ValueError("capture envelope byte limit exceeded")
    # Immutable records: no truncation/overwrite, symlink following or external output path.
    pending = path.with_name(path.name + "." + uuid.uuid4().hex + ".pending")
    fd = os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(encoded)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(pending, path)  # Atomic visibility, and fails if the destination already exists.
    finally:
        pending.unlink()
    return len(encoded)


def admitted_paths() -> tuple[Path, Path]:
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve(strict=True)
    home = Path(os.environ["HOME"])
    temporary = Path(os.environ["TMPDIR"])
    run = home.parent.resolve(strict=True)
    if (home != run / "home" or temporary != run / "tmp"
            or home.is_symlink() or temporary.is_symlink()
            or not home.is_dir() or not temporary.is_dir()
            or run == workspace or run in workspace.parents
            or run.parent not in workspace.parents
            or (workspace / "AGENTS.md").read_text() != MARKER):
        raise ValueError("capture requires a marked disposable workspace and isolated launcher run")
    for directory, dirs, files in os.walk(workspace, followlinks=False):
        if any((Path(directory) / name).is_symlink() for name in dirs + files):
            raise ValueError("symlinked fixture state is not supported")
    return workspace, run


def session_path(args: list[str], home: Path) -> Path:
    path = Path(args[args.index("--session") + 1]) if "--session" in args else home / f"capture-{uuid.uuid4().hex}.jsonl"
    if not path.is_absolute() or ".." in path.parts or home not in path.resolve().parents:
        raise ValueError("session must remain inside isolated HOME")
    relative = path.relative_to(home)
    current = home
    for part in relative.parts:
        current /= part
        if current.is_symlink():
            raise ValueError("symlinked session path is not supported")
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if not path.exists():
        private_json(path, {"type": "session", "version": 3, "id": uuid.uuid4().hex,
                            "timestamp": datetime.now(timezone.utc).isoformat(),
                            "cwd": os.environ["PIVAN_WORKSPACE_ROOT"]})
    return path


def capture_directory(run: Path) -> Path:
    captures = run / "captures"
    if not captures.exists():
        captures.mkdir(mode=0o700)
    if captures.is_symlink() or not captures.is_dir() or captures.stat().st_mode & 0o077:
        raise ValueError("capture directory must be private and not symlinked")
    # Each process gets an independent directory, including a resumed session.
    # mkdir is atomic; launcher serializes session startup. Recheck the finite cap.
    directory = captures / uuid.uuid4().hex
    directory.mkdir(mode=0o700)
    if len(list(captures.iterdir())) > MAX_SESSIONS:
        directory.rmdir()
        raise ValueError("capture session count limit exceeded")
    return directory


def run_rpc(args: list[str], incoming=None, emit=None) -> int:
    if incoming is None:
        incoming = sys.stdin.buffer
    if emit is None:
        def emit(value):
            print(json.dumps(value), flush=True)
    workspace, run = admitted_paths()
    session = session_path(args, run / "home")
    directory = capture_directory(run)
    appends = [args[i + 1] for i, arg in enumerate(args[:-1]) if arg == "--append-system-prompt"]
    if appends:
        private_json(directory / "startup.json", {"sessionPath": str(session), "appendSystemPrompts": appends})
    name, thinking = "Guided prompt capture", "medium"
    sequence, total = 0, 0
    listeners_ready, pending_settlement = False, False

    def settle():
        emit({"type": "agent_start"})
        emit({"type": "agent_end", "messages": []})
        emit({"type": "agent_settled"})

    while True:
        line = incoming.readline(MAX_REQUEST_BYTES + 1)
        if not line:
            if pending_settlement:
                settle()  # Finite stream/CLI fixtures have no live listener handshake.
            return 0
        request = None
        try:
            if len(line) > MAX_REQUEST_BYTES:
                raise ValueError("RPC request byte limit exceeded")
            request = json.loads(line, parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite JSON")))
            if not isinstance(request, dict) or not isinstance(request.get("type"), str):
                raise ValueError("RPC request must be an object with a type")
            kind = request["type"]
            data = {}
            if kind == "prompt":
                sequence += 1
                if sequence > MAX_PROMPTS:
                    raise ValueError("prompt count limit exceeded")
                # No instruction/command inspection. Preserve every request field, including images.
                record = {"schemaVersion": 1, "fixture": "guided-prompt-capture",
                          "sessionPath": str(session), "sessionId": session.stem,
                          "captureSessionId": directory.name, "requestId": request.get("id"),
                          "sequence": sequence, "request": request}
                size = len((json.dumps(record, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8"))
                if total + size > MAX_SESSION_BYTES:
                    raise ValueError("session capture byte limit exceeded")
                total += private_json(directory / f"request-{sequence:04d}.json", record)
            elif kind == "get_state":
                data = {"sessionName": name, "sessionFile": str(session), "sessionId": session.stem,
                        "isStreaming": False, "model": MODEL, "thinkingLevel": thinking, "messageCount": 0}
            elif kind == "get_available_models":
                data = {"models": [MODEL]}
            elif kind == "get_available_thinking_levels":
                data = {"levels": ["off", "medium", "high"]}
            elif kind == "get_messages":
                data = {"messages": []}
            elif kind == "get_commands":
                data = {"commands": []}
            elif kind == "get_session_stats":
                data = {"cost": 0, "tokens": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
            elif kind == "set_model":
                data = MODEL
            elif kind == "set_thinking_level":
                thinking = request["level"]
            elif kind == "set_session_name":
                name = request["name"]
            elif kind not in {"abort"}:
                raise ValueError("unsupported capture fixture RPC command")
            emit({"type": "response", "command": kind, "id": request.get("id"), "success": True, "data": data})
            if kind == "prompt":
                if listeners_ready:
                    settle()
                else:
                    pending_settlement = True
            elif kind == "get_state" and pending_settlement:
                # The real workflow refreshes state after all event listeners attach.
                # Wait for that existing handshake, not an arbitrary startup sleep.
                listeners_ready = True
                pending_settlement = False
                settle()
        except (ValueError, OSError, TypeError, KeyError, UnicodeError, RecursionError):
            # Fixed error avoids leaking arbitrary prompt/path data. Never acknowledge failed capture.
            message = "Prompt capture failed (input, limit or artifact write); no provider/publication fallback"
            emit({"type": "response", "command": request.get("type") if isinstance(request, dict) else None,
                  "id": request.get("id") if isinstance(request, dict) else None, "success": False, "error": message})
            emit({"type": "error", "message": message})
            emit({"type": "agent_end", "messages": []})
            emit({"type": "agent_settled"})
            print(message, file=sys.stderr)
            return 1


def prepare(root: Path) -> None:
    """Scaffold only. This branch is never reached by a prompt request."""
    import subprocess

    root.mkdir(parents=True, exist_ok=False, mode=0o700)
    workspace = root / "scenario/ws"
    workspace.mkdir(parents=True)
    (workspace / ".agents/skills").mkdir(parents=True)
    epic = workspace / "epics/E9999-capture"
    epic.mkdir(parents=True)
    (workspace / "AGENTS.md").write_text(MARKER)
    (workspace / ".gitignore").write_text("/.pivan-state-log/\n/tmp/.pivan-maintenance/\n")
    (workspace / "README.md").write_text("# Disposable capture workspace\n\n[E9999](epics/E9999-capture/INDEX.md)\n")
    (epic / "epic.md").write_text("# E9999 — Capture fixture\n\n**Status:** 🟡 In progress\n")
    (epic / "INDEX.md").write_text("# E9999 — Capture fixture\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n")
    templates = epic / "task-templates"
    templates.mkdir()
    (templates / "literal.md").write_text("---\nname: Literal capture\ndescription: Synthetic literal prompt capture\n---\n\nSynthetic template `{{literal}}`\nsecond template line\n")
    remote = root / "origin.git"
    commands = (["git", "init", "--bare", str(remote)], ["git", "init", "-b", "main", str(workspace)],
                ["git", "-C", str(workspace), "config", "user.name", "Capture fixture"],
                ["git", "-C", str(workspace), "config", "user.email", "capture@example.invalid"],
                ["git", "-C", str(workspace), "add", "."],
                ["git", "-C", str(workspace), "commit", "-m", "Initialize disposable capture scaffold"],
                ["git", "-C", str(workspace), "remote", "add", "origin", str(remote)],
                ["git", "-C", str(workspace), "push", "-u", "origin", "main"])
    for command in commands:
        subprocess.run(command, check=True, capture_output=True)
    print(workspace)


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
            prepare(Path(sys.argv[2]).resolve())
        elif "--version" in sys.argv:
            print("0.87.1")
        else:
            sys.exit(run_rpc(sys.argv[1:]))
    except (ValueError, OSError, KeyError) as error:
        print("Capture fixture admission/preparation failed: " + type(error).__name__, file=sys.stderr)
        sys.exit(1)
