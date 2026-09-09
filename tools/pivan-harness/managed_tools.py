#!/usr/bin/env python3
"""Git/gh policy and read-only selection shared by native, installer and children.

Only explicit installer code publishes managed source records. Runtime discovery
never invokes Homebrew, profiles, authentication or repair. Shared Homebrew kegs
are not private runtimes and must remain installed and compatible.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import selectors
import shlex
import signal
import stat
import subprocess
import sys
import time

MINIMUMS = {"git": (2, 55, 0), "gh": (2, 98, 0)}
# Cold macOS shell fixtures were measured taking ~3.12s before producing output.
# Allow that startup latency without removing per-probe or whole-search bounds.
PROBE_TIMEOUT = 5.0
SELECTION_BUDGET = 12.0
MANAGED_ROOT = Path("/Library/Pivan/git-tools")
MARKER = b"# Pivan Git/gh adapter"
SOURCE_MARKER = "# Pivan Git/gh source: "
REPAIR = "Rerun Install Pivan.pkg or explicit prerequisite installer repair; no automatic update was attempted."


class ToolUnavailable(RuntimeError):
    pass


def parse_version(tool: str, output: str) -> tuple[int, int, int] | None:
    match = re.match(rf"^{tool} version (\d+)\.(\d+)\.(\d+)(?=\s|$)", output.strip())
    return tuple(map(int, match.groups())) if match else None


def version_text(version: tuple[int, ...]) -> str:
    return ".".join(map(str, version))


def probe(tool: str, path: Path, timeout: float = PROBE_TIMEOUT) -> tuple[int, int, int]:
    """Bound time AND output; kill the probe group, including inherited pipes."""
    if not path.is_absolute() or not path.is_file() or not os.access(path, os.X_OK):
        raise ToolUnavailable("not an absolute executable file")
    if is_adapter(path):
        raise ToolUnavailable("refusing a Pivan adapter as a backing executable")
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never", GH_PROMPT_DISABLED="1")
    env.pop("BASH_ENV", None)
    try:
        child = subprocess.Popen([str(path), "--version"], stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                 env=env, start_new_session=True)
    except OSError as exc:
        raise ToolUnavailable(f"version probe could not start: {exc}") from exc
    output = bytearray()
    deadline = time.monotonic() + timeout
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ToolUnavailable(f"version probe timed out (bytes={len(output)}, exit={child.poll()})")
                for key, _ in selector.select(remaining):
                    chunk = os.read(key.fileobj.fileno(), 4096)
                    if not chunk:
                        selector.unregister(key.fileobj)
                    else:
                        output.extend(chunk)
                        if len(output) > 16384:
                            raise ToolUnavailable("version probe exceeded output limit")
            try:
                status = child.wait(timeout=max(0.001, deadline - time.monotonic()))
            except subprocess.TimeoutExpired as exc:
                raise ToolUnavailable(f"version probe timed out (bytes={len(output)}, exit={child.poll()})") from exc
        version = parse_version(tool, output.decode("utf-8", "replace"))
        if status != 0 or version is None:
            raise ToolUnavailable("nonzero or malformed version probe")
        if version < MINIMUMS[tool]:
            raise ToolUnavailable(f"observed {version_text(version)} below minimum {version_text(MINIMUMS[tool])}")
        return version
    finally:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait()
        child.stdout.close()


def trusted_path(path: Path) -> None:
    """Managed destinations must be real, owned, non-writable directory chains."""
    nodes = list(reversed((path, *path.parents)))
    for node in nodes:
        metadata = node.lstat()
        if stat.S_ISLNK(metadata.st_mode) or metadata.st_uid not in (0, os.geteuid()):
            raise ToolUnavailable(f"unsafe managed path: {node}")
        writable = metadata.st_mode & 0o022
        fixture_temp = (os.geteuid() != 0 and metadata.st_uid == 0
                        and metadata.st_mode & stat.S_ISVTX)
        if writable and not fixture_temp:
            raise ToolUnavailable(f"writable managed path: {node}")
        if node != path and not stat.S_ISDIR(metadata.st_mode):
            raise ToolUnavailable(f"non-directory managed ancestor: {node}")
    if sys.platform == "darwin":
        # Inspect metadata only, in one bounded process after existence/type
        # checks. Forking once per ancestor made cold probes spuriously fail.
        acl = subprocess.run(["/bin/ls", "-lde", "--", *(str(node) for node in nodes)],
                             capture_output=True, text=True, timeout=PROBE_TIMEOUT, check=True).stdout
        if re.search(r"^\s*\d+:.* allow ", acl, re.MULTILINE):
            raise ToolUnavailable(f"managed ACL requires administrator review: {path}")


def is_adapter(path: Path) -> bool:
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        try:
            if not stat.S_ISREG(os.fstat(descriptor).st_mode):
                return True
            return MARKER in os.read(descriptor, 256)
        finally:
            os.close(descriptor)
    except OSError:
        return False


def installed_candidates(tool: str, path: str) -> list[Path]:
    dirs = [part for part in path.split(os.pathsep) if part and Path(part).is_absolute()][:32]
    home = os.environ.get("HOME", "")
    if home and Path(home).is_absolute():
        dirs.extend(str(Path(home) / child) for child in
                    (".local/bin", "bin", ".npm-global/bin", ".npm-packages/bin"))
    dirs.extend([f"/opt/homebrew/opt/{tool}/bin", f"/usr/local/opt/{tool}/bin",
                 "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"])
    return [Path(directory) / tool for directory in dict.fromkeys(dirs)]


def select(tool: str, root: Path = MANAGED_ROOT, path: str | None = None,
           candidates: list[Path] | None = None) -> dict:
    minimum = version_text(MINIMUMS[tool])
    if not root.is_absolute():
        raise ToolUnavailable("managed root must be absolute")
    reasons = []
    seen = set()
    sources = []
    deadline = time.monotonic() + SELECTION_BUDGET
    try:
        record = root / "bin" / tool
        trusted_path(record)
        if not record.is_file() or not os.access(record, os.X_OK) or record.stat().st_size > 16384:
            raise ToolUnavailable("invalid managed entrypoint")
        metadata = next((line[len(SOURCE_MARKER):] for line in record.read_text().splitlines()
                         if line.startswith(SOURCE_MARKER)), "")
        source = Path(json.loads(metadata)["source"])
        if not source.is_absolute() or source == root or root in source.parents:
            raise ToolUnavailable("managed source must be an external absolute executable")
        sources.append((source, "managed"))
    except (OSError, ValueError, KeyError, TypeError, ToolUnavailable, subprocess.SubprocessError) as exc:
        reasons.append(f"managed unavailable: {exc}")
    fallback = candidates if candidates is not None else installed_candidates(tool, path if path is not None else os.environ.get("PATH", ""))
    sources.extend((candidate, "fallback") for candidate in fallback)
    for candidate, origin in sources:
        try:
            identity = candidate.resolve()
            if identity in seen or root in identity.parents or is_adapter(candidate):
                if origin == "managed":
                    reasons.append(f"managed {candidate}: recursive or adapter backing source rejected")
                continue
            seen.add(identity)
            if not candidate.exists():
                if origin == "managed":
                    reasons.append(f"managed {candidate}: backing executable missing")
                continue
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                reasons.append("candidate discovery time budget exhausted")
                break
            version = probe(tool, candidate, min(PROBE_TIMEOUT, remaining))
            return {"tool": tool, "minimum": minimum, "path": str(candidate),
                    "version": version_text(version), "origin": origin,
                    "reason": "; ".join(reasons), "repair": REPAIR}
        except (OSError, RuntimeError, ValueError) as exc:
            reasons.append(f"{origin} {candidate}: {exc}")
    raise ToolUnavailable(f"No compatible {tool} >= {minimum}. {'; '.join(reasons)}. {REPAIR}")


def write_adapters(directory: Path, module: Path, python: str, root: Path = MANAGED_ROOT) -> None:
    """Caller owns a private temporary directory; publish only Git and gh."""
    for tool in MINIMUMS:
        wrapper = directory / tool
        wrapper.write_text("#!/bin/sh\n" + MARKER.decode() + "\nexec " +
                           shlex.quote(python) + " -I -B " + shlex.quote(str(module)) +
                           " run " + tool + " --managed-root " + shlex.quote(str(root)) + ' -- "$@"\n')
        wrapper.chmod(0o755)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    action, tool, *rest = args
    if tool not in MINIMUMS:
        raise ToolUnavailable(f"unsupported tool: {tool}")
    if action == "minimum":
        print(version_text(MINIMUMS[tool]))
        return 0
    if action == "probe":
        print(version_text(probe(tool, Path(rest[0]))))
        return 0
    root = MANAGED_ROOT
    if rest[:1] == ["--managed-root"]:
        root = Path(rest[1])
        rest = rest[2:]
    if rest[:1] == ["--"]:
        rest = rest[1:]
    selected = select(tool, root=root)
    if action == "select":
        print(json.dumps(selected))
        return 0
    if action != "run":
        raise ToolUnavailable(f"unsupported action: {action}")
    # Native/packaged/Pi entrypoints install both adapters, so gh's Git child
    # inherits the same per-tool policy without moving Homebrew ahead of Node.
    os.execv(selected["path"], [selected["path"], *rest])
    return 127


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ToolUnavailable, OSError, ValueError) as error:
        print(f"Pivan Git/gh: {error}", file=sys.stderr)
        raise SystemExit(127)
