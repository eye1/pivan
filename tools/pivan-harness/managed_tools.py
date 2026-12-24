#!/usr/bin/env python3
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
import ctypes
import errno
import fcntl
import hashlib
from functools import lru_cache
import json
import math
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
import uuid

MINIMUMS = {"git": (2, 55, 0), "gh": (2, 98, 0)}
PROBE_TIMEOUT = 5.0
SELECTION_BUDGET = 12.0
MANAGED_ROOT = Path("/Library/Pivan/git-tools")
MARKER = b"# Pivan Git/gh adapter"
SOURCE_MARKER = "# Pivan Git/gh source: "
REPAIR = "Rerun Install Pivan.pkg or explicit prerequisite installer repair; no automatic update was attempted."
SELECTION_CACHE_NS = 2_000_000_000
SELECTION_CACHE_BYTES = 16384


class ToolUnavailable(RuntimeError):
    pass


class SelectionChanged(Exception):
    pass


def parse_version(tool: str, output: str) -> tuple[int, int, int] | None:
    match = re.match(rf"^{tool} version (\d+)\.(\d+)\.(\d+)(?=\s|$)", output.strip())
    return tuple(map(int, match.groups())) if match else None


def version_text(version: tuple[int, ...]) -> str:
    return ".".join(map(str, version))


def probe(tool: str, path: Path, timeout: float = PROBE_TIMEOUT) -> tuple[int, int, int]:
    if not path.is_absolute() or not path.is_file() or not os.access(path, os.X_OK):
        raise ToolUnavailable("not an absolute executable file")
    if is_adapter(path):
        raise ToolUnavailable("refusing a Pivan adapter as a backing executable")
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never", GH_PROMPT_DISABLED="1")
    env.pop("BASH_ENV", None)
    for key in tuple(env):
        if key.startswith("GIT_TRACE"):
            env[key] = "0"
    env.update(GIT_TRACE2="0", GIT_TRACE2_EVENT="0", GIT_TRACE2_PERF="0")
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


def selection_identity(path: Path, *, follow: bool) -> list | None:
    try:
        resolved = path.resolve(strict=True) if follow else path
        info = path.stat() if follow else path.lstat()
        if follow and (not stat.S_ISREG(info.st_mode) or not os.access(path, os.X_OK)
                       or not os.path.samestat(info, resolved.stat())):
            return None
        return [str(resolved), info.st_dev, info.st_ino, info.st_mode, info.st_uid,
                info.st_gid, info.st_size, info.st_mtime_ns, info.st_ctime_ns]
    except FileNotFoundError:
        return None if follow else []
    except (OSError, RuntimeError, ValueError):
        return None


def private_cache_file(info: os.stat_result) -> bool:
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            and info.st_uid == os.geteuid() and not info.st_mode & 0o077)


def replace_selection_cache(parent: int, name: str, payload: bytes) -> None:
    pending = name + ".pending"
    try:
        os.unlink(pending, dir_fd=parent)
    except FileNotFoundError:
        pass
    fd = os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload)
        os.replace(pending, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        try:
            os.unlink(pending, dir_fd=parent)
        except FileNotFoundError:
            pass


def selection_cache(path: Path, update: list | None = None) -> list | None:
    parent = None
    try:
        if path.parent.is_symlink():
            return None
        directory = path.parent.resolve(strict=True)
        parent = _directory(directory)
        private = os.fstat(parent)
        if private.st_uid != os.geteuid() or stat.S_IMODE(private.st_mode) != 0o700:
            return None
        fcntl.flock(parent, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            info = os.stat(path.name, follow_symlinks=False, dir_fd=parent)
        except FileNotFoundError:
            if update is None:
                return None
            info = None
        if info is not None and not private_cache_file(info):
            return None
        trusted_path(directory / path.name if info is not None else directory)
        if not os.path.samestat(private, directory.lstat()):
            return None
        if update is not None:
            payload = json.dumps(update).encode("utf-8")
            if len(payload) <= SELECTION_CACHE_BYTES:
                replace_selection_cache(parent, path.name, payload)
        else:
            descriptor = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
            with os.fdopen(descriptor, "rb") as stream:
                current = os.fstat(descriptor)
                if not private_cache_file(current) or not os.path.samestat(info, current):
                    return None
                payload = stream.read(SELECTION_CACHE_BYTES + 1)
            if len(payload) <= SELECTION_CACHE_BYTES:
                row = json.loads(payload)
                if isinstance(row, list) and len(row) == 3 and type(row[2]) is int:
                    return row
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        pass
    finally:
        if parent is not None:
            os.close(parent)
    return None


def cached_version(cached: list | None, key: list, tool: str) -> tuple | None:
    if cached is not None and cached[0] == key:
        version = cached[1]
        if (isinstance(version, list) and len(version) == 3
                and all(type(part) is int and part >= 0 for part in version)
                and tuple(version) >= MINIMUMS[tool]
                and 0 <= time.monotonic_ns() - cached[2] < SELECTION_CACHE_NS):
            return tuple(version)
    return None


def select(tool: str, root: Path = MANAGED_ROOT, path: str | None = None,
           candidates: list[Path] | None = None, *, cache_file: Path | None = None) -> dict:
    minimum = version_text(MINIMUMS[tool])
    if not root.is_absolute():
        raise ToolUnavailable("managed root must be absolute")
    path = os.environ.get("PATH", "") if path is None else path
    record = root / "bin" / tool
    cached = selection_cache(cache_file) if cache_file is not None else None
    entry = selection_identity(record, follow=False) if cache_file is not None else None
    reasons = []
    seen = set()
    sources = []
    deadline = time.monotonic() + SELECTION_BUDGET
    try:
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
    fallback = candidates if candidates is not None else installed_candidates(tool, path)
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
            backing = selection_identity(candidate, follow=True) if entry is not None else None
            if backing is None:
                version = probe(tool, candidate, min(PROBE_TIMEOUT, remaining))
            else:
                if backing[0] != str(identity):
                    raise SelectionChanged
                key = [tool, os.environ.get("HOME"), path, str(root), entry,
                       str(candidate), origin, backing]
                version = cached_version(cached, key, tool)
                hit = version is not None
                if not hit:
                    version = probe(tool, candidate, min(PROBE_TIMEOUT, remaining))
                if (selection_identity(candidate, follow=True) != backing
                        or selection_identity(record, follow=False) != entry):
                    raise SelectionChanged
                if not hit:
                    selection_cache(cache_file, [key, version, time.monotonic_ns()])
            return {"tool": tool, "minimum": minimum, "path": str(candidate),
                    "version": version_text(version), "origin": origin,
                    "reason": "; ".join(reasons), "repair": REPAIR}
        except (OSError, RuntimeError, ValueError) as exc:
            reasons.append(f"{origin} {candidate}: {exc}")
    raise ToolUnavailable(f"No compatible {tool} >= {minimum}. {'; '.join(reasons)}. {REPAIR}")


def _write_executable(path: Path, content: str) -> None:
    if path.is_symlink():
        raise OSError(errno.ELOOP, "Refusing to replace a symlink", str(path))
    temporary = path.parent / f".adapter-{uuid.uuid4().hex}"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content.encode("utf-8"))
            stream.flush()
            os.fchmod(stream.fileno(), 0o755)
            os.fsync(stream.fileno())
        if path.is_symlink():
            raise OSError(errno.ELOOP, "Refusing to replace a symlink", str(path))
        os.replace(temporary, path)
        try:
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        except OSError as error:
            raise OSError(f"{path.name} replacement persisted; directory durability confirmation failed: {error}") from error
    finally:
        temporary.unlink(missing_ok=True)


def write_adapters(directory: Path, module: Path, python: str, root: Path = MANAGED_ROOT) -> None:
    for tool in MINIMUMS:
        _write_executable(directory / tool, "#!/bin/sh\n" + MARKER.decode() + "\nexec " +
                          shlex.quote(python) + " -I -B " + shlex.quote(str(module)) +
                          " run " + tool + " --managed-root " + shlex.quote(str(root)) + ' -- "$@"\n')

RECORD_SCHEMA = 1
RECORD_LIMIT = 1024
RECORD_BYTES = 16384
RECORD_AGE = 7 * 86400
LOCK_SECONDS = 0.1
TERMINAL_ATTEMPTS = 4
TERMINAL_RETRY_SECONDS = 0.02
DIAGNOSTIC_ID = re.compile(r"[A-Za-z0-9_.:|\-]{1,160}\Z")
OPERATION_ID = re.compile(r"[0-9a-f]{32}\Z")
CATEGORIES = frozenset("add am apply archive bisect blame branch bundle cat-file check-attr check-ignore check-ref-format checkout cherry cherry-pick clean clone commit config describe diff difftool fetch for-each-ref format-patch fsck gc grep hash-object help init log ls-files ls-remote ls-tree merge merge-base mv notes pack-refs prune pull push range-diff read-tree rebase reflog remote repack replace reset restore rev-list rev-parse revert rm show show-ref sparse-checkout stash status submodule switch symbolic-ref tag update-index update-ref verify-commit verify-tag version worktree write-tree".split())

INSPECTION_CATEGORIES = frozenset("status rev-parse rev-list ls-files ls-tree diff log show cat-file for-each-ref merge-base ls-remote check-ignore check-attr check-ref-format describe blame grep show-ref".split())


QUERY_CATEGORIES = frozenset("status rev-parse rev-list ls-files ls-tree log show cat-file for-each-ref merge-base ls-remote check-ignore check-attr check-ref-format describe blame grep show-ref".split())
QUERY_WRITE_OPTIONS = {"log": ("--output",), "show": ("--output",), "grep": ("-O", "--open-files-in-pager"),
                       "describe": ("--dirty", "--broken")}
CONFIG_FLAGS = frozenset("--local --global --system --worktree --includes --no-includes -z --null --name-only --show-origin --show-scope --bool --int --bool-or-int --path --expiry-date --fixed-value".split())
CONFIG_VALUED = frozenset(("--type", "--default", "--file", "-f", "--blob"))
CONFIG_ACTIONS = {"--get": (1, 2), "--get-all": (1, 2), "--get-regexp": (1, 2), "--get-urlmatch": (2, 2),
                  "--list": (0, 0), "-l": (0, 0)}
BRANCH_FLAGS = frozenset("-a --all -r --remotes -v -vv --verbose --show-current --no-color --color --no-column --column --omit-empty -i --ignore-case --list -l".split())


def _operands(rest: list[str], flags, valued=frozenset(), assigned=frozenset()):
    options, operands = [], []
    i = 0
    while i < len(rest):
        arg = rest[i]
        if arg in valued:
            if i + 1 >= len(rest):
                return None
            i += 2
            continue
        if arg in flags or (arg.startswith("--") and "=" in arg and arg.split("=", 1)[0] in valued | assigned):
            options.append(arg)
        elif arg.startswith("-"):
            return None
        else:
            operands.append(arg)
        i += 1
    return options, operands


def _config_query(rest: list[str]) -> bool:
    if rest[:1] == ["list"]:
        parsed = _operands(rest[1:], CONFIG_FLAGS, CONFIG_VALUED)
        return parsed is not None and not parsed[1]
    if rest[:1] == ["get"]:
        parsed = _operands(rest[1:], CONFIG_FLAGS | {"--all", "--regexp", "--show-names", "--no-show-names"},
                           CONFIG_VALUED | {"--value", "--url"})
        return parsed is not None and len(parsed[1]) == 1
    parsed = _operands(rest, CONFIG_FLAGS | CONFIG_ACTIONS.keys(), CONFIG_VALUED)
    if parsed is None:
        return False
    actions = [option for option in parsed[0] if option in CONFIG_ACTIONS]
    if len(actions) > 1:
        return False
    if not actions:
        return len(parsed[1]) == 1 and "." in parsed[1][0]
    low, high = CONFIG_ACTIONS[actions[0]]
    return low <= len(parsed[1]) <= high


def _query_form(category: str, rest: list[str]) -> bool:
    if category in QUERY_CATEGORIES:
        unsafe = QUERY_WRITE_OPTIONS.get(category, ())
        return not any(arg == option or arg.startswith(option + "=") for arg in rest for option in unsafe)
    if category == "config":
        return _config_query(rest)
    if category == "remote":
        if rest[:1] == ["get-url"]:
            parsed = _operands(rest[1:], {"--push", "--all"})
            return parsed is not None and len(parsed[1]) == 1
        parsed = _operands(rest, {"-v", "--verbose"})
        return parsed is not None and not parsed[1]
    if category == "symbolic-ref":
        parsed = _operands(rest, {"-q", "--quiet", "--short", "--no-short", "--recurse", "--no-recurse"})
        return parsed is not None and len(parsed[1]) == 1
    if category == "branch":
        parsed = _operands(rest, BRANCH_FLAGS, {"--sort", "--format"}, {"--color", "--column", "--abbrev"})
        if parsed is None:
            return False
        listing = any(option in ("--list", "-l") for option in parsed[0])
        return not parsed[1] or (listing and "--show-current" not in parsed[0])
    return False


def read_only_query(args: list[str], env: dict) -> bool:
    prefix, category, supported = operation_prefix(args)
    optional_locks_off = "--no-optional-locks" in prefix or env.get("GIT_OPTIONAL_LOCKS") == "0"
    return supported and optional_locks_off and _query_form(category, args[len(prefix) + 1:])


def _routine_inspection(record: dict) -> bool:
    return (record.get("producer") in ("managed-adapter", "native")
            and isinstance(record.get("category"), str)
            and record["category"] in INSPECTION_CATEGORIES
            and record.get("lifecycle") == "exited"
            and record.get("exitCode") == 0 and record.get("signal") is None)


HELPER_PURPOSES = frozenset(("content-status", "content-commit", "task-finalize", "task-finalize-dry-run", "unspecified"))
HELPER_STATES = ("helper-held", "helper-ended", "helper-refused")
_helper_interval = ContextVar("pivan_helper_index_interval", default=None)


class RecordingUnavailable(RuntimeError):
    pass

def _directory(path: Path) -> int:
    if not path.is_absolute():
        raise RecordingUnavailable("root-unavailable")
    fd = os.open(path.anchor, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in path.parts[1:]:
            new = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = new
        return fd
    except BaseException:
        os.close(fd)
        raise


def _store_directory(parent: int, name: str, *, create: bool, private: bool) -> int:
    if create:
        try:
            os.mkdir(name, 0o700, dir_fd=parent)
        except FileExistsError:
            pass
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    metadata = os.fstat(fd)
    if metadata.st_uid != os.geteuid() or metadata.st_mode & 0o022:
        os.close(fd)
        raise RecordingUnavailable("unsafe-directory")
    if private and metadata.st_mode & 0o077:
        os.close(fd)
        raise RecordingUnavailable("nonprivate-store")
    return fd


def record_root(env: dict | None = None) -> Path:
    env = os.environ if env is None else env
    if env.get("PIVAN_STATE_LOG_DIR"):
        path = Path(env["PIVAN_STATE_LOG_DIR"])
        if not path.is_absolute():
            raise RecordingUnavailable("root-unavailable")
        return path.parent.resolve(strict=True) / path.name / "git-operations"
    workspace = env.get("PIVAN_WORKSPACE_ROOT")
    if not workspace or not Path(workspace).is_absolute():
        raise RecordingUnavailable("workspace-unavailable")
    return Path(workspace).resolve(strict=True) / ".pivan-state-log" / "git-operations"


APP_SUPPORT = Path("Library/Application Support/com.pivan.app")


def managed_roots(env: dict) -> list[Path]:
    home = env.get("HOME", "")
    support = Path(home) / APP_SUPPORT if home and Path(home).is_absolute() else None
    candidates = [env.get("PIVAN_WORKSPACE_ROOT"),
                  env.get("PIVAN_REPOSITORIES_ROOT") or (support and str(support / "repositories")),
                  env.get("PIVAN_WORKTREE_ROOT") or (support and str(support / "worktrees"))]
    return [Path(value).resolve() for value in candidates if value and Path(value).is_absolute()]


def outside_managed_roots(repository: dict, env: dict) -> bool:
    if repository.get("reason") is not None:
        return False
    paths = [repository.get("checkout")] + [(repository.get(key) or {}).get("path")
                                             for key in ("gitDir", "commonDir")]
    paths = [Path(path) for path in paths if isinstance(path, str)]
    roots = managed_roots(env)
    return bool(paths) and not any(path == root or root in path.parents for path in paths for root in roots)


class OperationStore:

    def __init__(self, env: dict | None = None, *, create: bool = True):
        self.path = record_root(env)
        self.fd = -1
        self.lock = -1
        parent = _directory(self.path.parent.parent)
        try:
            log = _store_directory(parent, self.path.parent.name, create=create, private=False)
            try:
                self.fd = _store_directory(log, self.path.name, create=create, private=True)
            finally:
                os.close(log)
            self.lock = self._file(".lock", create=create)
        except BaseException:
            self.close()
            raise
        finally:
            os.close(parent)

    def close(self):
        for name in ("lock", "fd"):
            fd = getattr(self, name, -1)
            if fd >= 0:
                os.close(fd)
                setattr(self, name, -1)

    def _file(self, name: str, create: bool = False, exclusive: bool = False) -> int:
        flags = os.O_RDWR if create else os.O_RDONLY
        flags |= os.O_NOFOLLOW | os.O_NONBLOCK
        if create:
            try:
                fd = os.open(name, flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=self.fd)
            except FileExistsError:
                if exclusive:
                    raise
                fd = os.open(name, flags, dir_fd=self.fd)
        else:
            fd = os.open(name, flags, dir_fd=self.fd)
        metadata = os.fstat(fd)
        if (not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1
                or metadata.st_uid != os.geteuid() or metadata.st_mode & 0o077):
            os.close(fd)
            raise RecordingUnavailable("unsafe-file")
        return fd

    @contextmanager
    def transaction(self):
        deadline = time.monotonic() + LOCK_SECONDS
        while True:
            try:
                fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise RecordingUnavailable("store-busy")
                time.sleep(0.001)
        try:
            yield
        finally:
            fcntl.flock(self.lock, fcntl.LOCK_UN)

    def _read(self, operation_id: str) -> dict:
        if not OPERATION_ID.fullmatch(operation_id):
            raise RecordingUnavailable("invalid-id")
        fd = self._file(operation_id + ".json")
        try:
            if os.fstat(fd).st_size > RECORD_BYTES:
                raise RecordingUnavailable("oversized-record")
            raw = os.read(fd, RECORD_BYTES + 1)
        finally:
            os.close(fd)
        record = json.loads(raw)
        if (not isinstance(record, dict) or record.get("schemaVersion") != RECORD_SCHEMA
                or record.get("operationId") != operation_id
                or type(record.get("revision")) is not int or record["revision"] < 0
                or record.get("lifecycle") not in ("intent", "running", "exited", "spawn-failed", *HELPER_STATES)
                or type(record.get("updatedAt")) not in (int, float) or not math.isfinite(record["updatedAt"])
                or (record.get("exitCode") is not None and type(record["exitCode"]) is not int)
                or (record.get("signal") is not None and type(record["signal"]) is not int)
                or (record.get("lifecycle") == "exited" and (record.get("exitCode") is None) == (record.get("signal") is None))):
            raise RecordingUnavailable("unsupported-record")
        if record.get("lifecycle") in HELPER_STATES and (
                record.get("producer") != "helper-index-lock" or not isinstance(record.get("helper"), dict)):
            raise RecordingUnavailable("unsupported-helper-record")
        return record

    def read(self, operation_id: str) -> dict:
        try:
            with self.transaction():
                record = self._read(operation_id)
                if time.time() - record["updatedAt"] > RECORD_AGE:
                    return diagnostic_failure("expired")
                terminal = record["lifecycle"] in ("exited", "spawn-failed", "helper-ended", "helper-refused")
                return {"availability": "available", "store": str(self.path), "record": record,
                        "observation": {"terminalOutcome": "observed" if terminal else "unobserved",
                                        "processActivity": "not-assessed"}}
        except FileNotFoundError:
            return diagnostic_failure("missing-or-expired")
        except (OSError, ValueError, KeyError, TypeError, RecordingUnavailable) as error:
            return diagnostic_failure("unreadable-record", error)

    def _snapshot(self, record: dict):
        raw = json.dumps(record, ensure_ascii=True, separators=(",", ":")).encode()
        if len(raw) > RECORD_BYTES:
            raise RecordingUnavailable("oversized-record")
        try:
            os.unlink(".pending", dir_fd=self.fd)
        except FileNotFoundError:
            pass
        fd = self._file(".pending", create=True, exclusive=True)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(raw)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(".pending", record["operationId"] + ".json", src_dir_fd=self.fd, dst_dir_fd=self.fd)
            self._sync_directory()
        finally:
            try:
                os.unlink(".pending", dir_fd=self.fd)
            except FileNotFoundError:
                pass

    def _sync_directory(self):
        try:
            os.fsync(self.fd)
        except OSError as exc:
            import errno
            if exc.errno not in (errno.EINVAL, errno.ENOTSUP):
                raise

    def _prune(self):
        names = []
        with os.scandir(self.fd) as entries:
            for entry in entries:
                names.append(entry.name)
                if len(names) > 2 * RECORD_LIMIT + 4:
                    raise RecordingUnavailable("store-scan-limit")
        ids = sorted({name.split(".")[0] for name in names
                      if name.endswith((".json", ".lease")) and OPERATION_ID.fullmatch(name.split(".")[0])})
        candidates = []
        now = time.time()
        for operation_id in ids:
            try:
                record = self._read(operation_id)
                updated = record["updatedAt"]
                priority = 1 if _routine_inspection(record) else 2
            except (OSError, ValueError, KeyError, TypeError, RecordingUnavailable):
                updated, priority = 0, 0
            expired = now - updated > RECORD_AGE
            candidates.append((0 if expired else priority, updated, operation_id))
        remaining = len(ids)
        for _, updated, operation_id in sorted(candidates):
            if remaining < RECORD_LIMIT and now - updated <= RECORD_AGE:
                continue
            lease = self._file(operation_id + ".lease", create=True)
            try:
                try:
                    fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    continue
                for suffix in (".json", ".lease"):
                    try:
                        os.unlink(operation_id + suffix, dir_fd=self.fd)
                    except FileNotFoundError:
                        pass
                remaining -= 1
            finally:
                os.close(lease)
        if remaining >= RECORD_LIMIT:
            raise RecordingUnavailable("active-capacity")

    def _admit(self, operation_id: str):
        self._prune()
        try:
            os.stat(operation_id + ".json", dir_fd=self.fd, follow_symlinks=False)
        except FileNotFoundError:
            return
        raise RecordingUnavailable("id-collision")

    def record_exited(self, category: str, repository: dict, context: dict, parent: str | None,
                      *, producer: str, operation_id: str | None, git: dict | None, started: float,
                      returncode: int | None):
        record = _operation_record(category, repository, context, parent, producer, operation_id or uuid.uuid4().hex)
        now = time.time()
        if git is not None:
            record["git"] = git
        record.update(intentAt=started, startedAt=started if git is not None else None, updatedAt=now, finishedAt=now,
                      lifecycle="spawn-failed" if returncode is None else "exited",
                      exitCode=returncode if returncode is not None and returncode >= 0 else None,
                      signal=-returncode if returncode is not None and returncode < 0 else None)
        with self.transaction():
            self._admit(record["operationId"])
            self._snapshot(record)
        return record

    def begin(self, category: str, repository: dict, context: dict, parent: str | None,
              *, producer: str = "managed-adapter", operation_id: str | None = None,
              helper_purpose: str | None = None):
        record = _operation_record(category, repository, context, parent, producer, operation_id or uuid.uuid4().hex)
        operation_id = record["operationId"]
        if producer == "helper-index-lock":
            record["helper"] = {"purpose": helper_purpose if helper_purpose in HELPER_PURPOSES else "unspecified",
                                "process": process_identity(os.getpid()), "acquiredAt": None, "physical": None,
                                "endedAt": None, "release": "unobserved", "outcome": "unknown"}
        lease = -1
        try:
            with self.transaction():
                self._admit(operation_id)
                lease = self._file(operation_id + ".lease", create=True, exclusive=True)
                fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self._snapshot(record)
            return OperationWriter(self, record, lease)
        except BaseException:
            if lease >= 0:
                os.close(lease)
            raise

    def unavailable(self):
        try:
            fd = self._file("unavailable", create=True)
            try:
                os.utime(fd, None)
            finally:
                os.close(fd)
            self._sync_directory()
        except (OSError, RecordingUnavailable):
            pass

    def has_record_after(self, cutoff):
        deadline = time.monotonic() + LOCK_SECONDS
        with os.scandir(self.fd) as entries:
            for i, entry in enumerate(entries):
                if i >= 2 * RECORD_LIMIT + 4 or time.monotonic() >= deadline:
                    break
                name = entry.name
                if not name.endswith(".json") or not OPERATION_ID.fullmatch(name[:-5]):
                    continue
                try:
                    if entry.stat(follow_symlinks=False).st_mtime_ns > cutoff:
                        self._read(name[:-5])
                        return True
                except (OSError, ValueError, RecordingUnavailable):
                    continue
        return False


def _operation_record(category: str, repository: dict, context: dict, parent: str | None,
                      producer: str, operation_id: str) -> dict:
    if not OPERATION_ID.fullmatch(operation_id):
        raise RecordingUnavailable("invalid-id")
    now = time.time()
    return {"schemaVersion": RECORD_SCHEMA, "operationId": operation_id, "revision": 0,
            "producer": producer if producer in ("managed-adapter", "native", "helper-index-lock") else "managed-adapter",
            "category": "index-lock" if producer == "helper-index-lock" else category if category in CATEGORIES else "redacted",
            "repository": _repository_projection(repository), "context": _context_projection(context),
            "parentOperationId": parent if isinstance(parent, str) and OPERATION_ID.fullmatch(parent) else None,
            "launcher": process_identity(os.getpid()), "git": {"pid": None, "reason": "not-observed"},
            "intentAt": now, "startedAt": None, "updatedAt": now, "finishedAt": None,
            "lifecycle": "intent", "exitCode": None, "signal": None}


class OperationWriter:
    def __init__(self, store, record, lease):
        self.store, self.record, self.lease = store, record, lease
        self.pending = None

    def update(self, *, pid: int | None = None, returncode: int | None = None, spawn_failed: bool = False,
               helper_event: str | None = None, physical=None, release="unobserved", outcome="unknown"):
        if self.lease < 0 or self.record["lifecycle"] in ("exited", "spawn-failed", "helper-ended", "helper-refused"):
            raise RecordingUnavailable("writer-closed")
        with self.store.transaction():
            old = self.store._read(self.record["operationId"])
            if old != self.record:
                raise RecordingUnavailable("revision-conflict")
            record = dict(old, revision=old["revision"] + 1, updatedAt=time.time())
            if record["producer"] == "helper-index-lock":
                if pid is not None or returncode is not None or spawn_failed or helper_event not in ("acquired", "ended"):
                    raise RecordingUnavailable("invalid-helper-observation")
                helper = dict(old["helper"])
                if helper_event == "acquired":
                    if old["lifecycle"] != "intent":
                        raise RecordingUnavailable("already-acquired")
                    helper.update(acquiredAt=time.time(), physical={"device": physical.st_dev, "inode": physical.st_ino})
                    record.update(lifecycle="helper-held", startedAt=helper["acquiredAt"])
                else:
                    helper.update(endedAt=time.time(),
                                  release=release if release in ("unlinked", "index-replaced", "missing", "replaced", "not-acquired") else "unobserved",
                                  outcome=outcome if outcome in ("returned", "raised") else "unknown")
                    record.update(lifecycle="helper-refused" if helper["release"] == "not-acquired" else "helper-ended",
                                  finishedAt=helper["endedAt"])
                record["helper"] = helper
            if pid is not None:
                record.update(git=process_identity(pid), lifecycle="running", startedAt=time.time())
            if returncode is not None:
                record.update(lifecycle="exited", finishedAt=time.time(),
                              exitCode=returncode if returncode >= 0 else None,
                              signal=-returncode if returncode < 0 else None)
            if spawn_failed:
                record.update(lifecycle="spawn-failed", finishedAt=time.time())
            self.pending = record
            self.store._snapshot(record)
            self.record = record
            self.pending = None

    def finish(self, *, returncode: int | None = None, spawn_failed: bool = False):
        if (self.lease < 0 or self.record["producer"] == "helper-index-lock"
                or (returncode is None) == (not spawn_failed)
                or self.record["lifecycle"] in ("exited", "spawn-failed")):
            raise RecordingUnavailable("invalid-terminal-observation")
        observed_at = time.time()
        for attempt in range(TERMINAL_ATTEMPTS):
            try:
                with self.store.transaction():
                    old = self.store._read(self.record["operationId"])
                    if self.pending is not None and old == self.pending:
                        self.record, self.pending = self.pending, None
                    if old != self.record:
                        raise RecordingUnavailable("revision-conflict")
                    if old["lifecycle"] in ("exited", "spawn-failed"):
                        self.store._sync_directory()
                        return
                    record = dict(old, revision=old["revision"] + 1, updatedAt=observed_at,
                                  finishedAt=observed_at, lifecycle="spawn-failed" if spawn_failed else "exited",
                                  exitCode=returncode if returncode is not None and returncode >= 0 else None,
                                  signal=-returncode if returncode is not None and returncode < 0 else None)
                    self.pending = record
                    self.store._snapshot(record)
                    self.record, self.pending = record, None
                    return
            except RecordingUnavailable as error:
                if str(error) != "store-busy" or attempt + 1 == TERMINAL_ATTEMPTS:
                    raise
            except OSError:
                if attempt + 1 == TERMINAL_ATTEMPTS:
                    raise
            time.sleep(TERMINAL_RETRY_SECONDS)

    def close(self):
        if self.lease >= 0:
            os.close(self.lease)
            self.lease = -1


@lru_cache(maxsize=1)
def _boot_identity():
    try:
        if sys.platform.startswith("linux"):
            return Path("/proc/sys/kernel/random/boot_id").read_text()[:64].strip()
        if sys.platform == "darwin":
            class Timeval(ctypes.Structure):
                _fields_ = [("sec", ctypes.c_long), ("usec", ctypes.c_int)]
            value = Timeval()
            length = ctypes.c_size_t(ctypes.sizeof(value))
            libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
            if libc.sysctlbyname(b"kern.boottime", ctypes.byref(value), ctypes.byref(length), None, 0) == 0:
                return f"{value.sec}:{value.usec}"
    except (OSError, ValueError, AttributeError):
        pass
    return None


def process_identity(pid: int) -> dict:
    boot = _boot_identity()
    result = {"pid": pid, "birth": None, "boot": boot, "bootReason": None if boot else "boot-unavailable",
              "reason": "birth-unavailable"}
    try:
        if sys.platform.startswith("linux"):
            raw = Path(f"/proc/{pid}/stat").read_text()[:4096]
            result.update(birth="ticks:" + raw[raw.rfind(")") + 2:].split()[19], reason=None)
        elif sys.platform == "darwin":
            info = ctypes.create_string_buffer(136)
            libproc = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
            if libproc.proc_pidinfo(pid, 3, 0, info, len(info)) == len(info):
                import struct
                sec, usec = struct.unpack_from("=QQ", info.raw, 120)
                result.update(birth=f"timeval:{sec}:{usec}", reason=None)
    except (OSError, ValueError, IndexError, AttributeError):
        pass
    return result


def _context_projection(context: dict) -> dict:
    result = {"provenance": "available-environment-not-authority"}
    for key in ("sessionId", "toolCallId"):
        value = context.get(key)
        if isinstance(value, str) and DIAGNOSTIC_ID.fullmatch(value):
            result[key] = value
    task = context.get("taskPath")
    if isinstance(task, str) and len(task) <= 4096 and Path(task).is_absolute():
        result["taskPath"] = task
    return result


def _repository_projection(repository: dict) -> dict:
    reasons = {None, "unsupported-routing", "identity-timeout", "not-resolved", "identity-unavailable"}
    reason = repository.get("reason")
    if reason not in reasons or (reason is None and not all(key in repository for key in ("gitDir", "commonDir", "index"))):
        reason = "identity-unavailable"
    result = {"reason": reason}
    for key in ("gitDir", "commonDir", "index"):
        entry = repository.get(key)
        if not isinstance(entry, dict):
            continue
        if key == "index" and entry.get("scope") == "helper-private":
            digest = entry.get("pathDigest")
            if isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest):
                result[key] = {"scope": "helper-private", "pathDigest": digest,
                               "device": entry.get("device") if type(entry.get("device")) is int else None,
                               "inode": entry.get("inode") if type(entry.get("inode")) is int else None}
            continue
        path = entry.get("path")
        if not isinstance(path, str) or len(path) > 4096 or not Path(path).is_absolute():
            continue
        result[key] = {"path": path, "device": entry.get("device") if type(entry.get("device")) is int else None,
                       "inode": entry.get("inode") if type(entry.get("inode")) is int else None,
                       "reason": None if entry.get("reason") is None else "not-present-at-observation"}
    checkout = repository.get("checkout")
    result["checkout"] = checkout if isinstance(checkout, str) and len(checkout) <= 4096 and Path(checkout).is_absolute() else None
    result["checkoutReason"] = None if result["checkout"] else "bare-or-unavailable"
    return result


def operation_context(env: dict) -> dict:
    context = {"provenance": "available-environment-not-authority"}
    task = env.get("PIVAN_TASK_PATH", "")
    workspace = env.get("PIVAN_WORKSPACE_ROOT", "")
    if task and workspace:
        try:
            canonical = Path(task).resolve(strict=True)
            relative = canonical.relative_to(Path(workspace).resolve(strict=True))
            if (len(relative.parts) == 3 and relative.parts[0] == "epics"
                    and re.fullmatch(r"E\d{4}-[a-z0-9-]+", relative.parts[1])
                    and re.fullmatch(r"T\d{4}-[a-z0-9-]+", relative.parts[2])):
                context["taskPath"] = str(canonical)[:4096]
        except (OSError, ValueError):
            pass
    for source, legacy, target in (("PIVAN_GIT_DIAGNOSTIC_SESSION", "PIVAN_LOG_ORIGIN_SESSION", "sessionId"),
                                   ("PIVAN_GIT_DIAGNOSTIC_CALL", "PIVAN_LOG_ORIGIN_CALL", "toolCallId")):
        value = env.get(source, env.get(legacy, ""))
        if isinstance(value, str) and DIAGNOSTIC_ID.fullmatch(value):
            context[target] = value
    return context


def operation_prefix(args: list[str]):
    prefix = []
    i = 0
    while i < len(args):
        arg = args[i]
        if arg in ("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"):
            if i + 1 >= len(args):
                return prefix, "redacted", False
            prefix.extend(args[i:i + 2]); i += 2
        elif arg.startswith(("--git-dir=", "--work-tree=", "--namespace=", "--config-env=", "-c", "-C")):
            prefix.append(arg); i += 1
        elif arg in ("--bare", "--no-optional-locks", "--no-replace-objects", "--literal-pathspecs", "--no-lazy-fetch"):
            prefix.append(arg); i += 1
        elif arg in ("--version", "--help"):
            return prefix, "version" if arg == "--version" else "help", False
        elif arg.startswith("-"):
            return prefix, "redacted", False
        else:
            category = arg if arg in CATEGORIES else "redacted"
            supported = category not in ("redacted", "clone", "init", "version", "help")
            return prefix, category, supported
    return prefix, "redacted", False


def repository_identity(executable: str, prefix: list[str], supported: bool, env: dict) -> dict:
    if not supported:
        return {"reason": "unsupported-routing"}
    probe_env = {key: value for key, value in env.items() if not key.startswith("GIT_TRACE")}
    probe_env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0",
                     GIT_TRACE2="0", GIT_TRACE2_EVENT="0", GIT_TRACE2_PERF="0")
    try:
        status, raw = _identity_probe([executable, *prefix, "rev-parse", "--path-format=absolute",
                                       "--absolute-git-dir", "--git-common-dir", "--git-path", "index"], probe_env)
        lines = raw.decode("utf-8", "strict").splitlines()
        if status or len(raw) > 16384 or len(lines) != 3 or not all(Path(line).is_absolute() for line in lines):
            return {"reason": "not-resolved"}
        result = {"reason": None}
        for key, value in zip(("gitDir", "commonDir", "index"), lines):
            path = Path(value).resolve()
            entry = {"path": str(path), "device": None, "inode": None, "reason": "not-present-at-observation"}
            try:
                metadata = path.stat()
                entry.update(device=metadata.st_dev, inode=metadata.st_ino, reason=None)
            except OSError:
                pass
            if key == "index" and env.get("PIVAN_GIT_HELPER_PRIVATE_INDEX") == "1":
                entry.pop("path")
                entry.update(scope="helper-private", pathDigest=hashlib.sha256(os.fsencode(path)).hexdigest())
            result[key] = entry
        status, raw = _identity_probe([executable, *prefix, "rev-parse", "--show-toplevel"], probe_env)
        result["checkout"] = (str(Path(raw.decode("utf-8", "strict").rstrip("\n")).resolve())
                              if status == 0 and len(raw) <= 4096 and raw.count(b"\n") == 1 else None)
        result["checkoutReason"] = None if result["checkout"] else "bare-or-unavailable"
        return result
    except (OSError, ValueError, UnicodeError):
        return {"reason": "identity-unavailable"}


def _identity_probe(argv, env):
    child = subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, start_new_session=True)
    raw = bytearray()
    deadline = time.monotonic() + 1
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise RecordingUnavailable("identity-timeout")
                for key, _ in selector.select(remaining):
                    chunk = os.read(key.fileobj.fileno(), 4096)
                    if not chunk:
                        selector.unregister(key.fileobj)
                    else:
                        raw.extend(chunk)
                        if len(raw) > 16384:
                            raise RecordingUnavailable("identity-output-limit")
            return child.wait(timeout=max(0.001, deadline - time.monotonic())), bytes(raw)
    except (subprocess.TimeoutExpired, RecordingUnavailable):
        return -1, b""
    finally:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait()
        child.stdout.close()

_RECORDING_RECOVERY = {
    "routing-unavailable": "Select an existing workspace or an absolute PIVAN_STATE_LOG_DIR with an existing parent.",
    "unsafe-storage": "Inspect namespace ownership, permissions and symlinks; keep git-operations private. No automatic permission repair is performed.",
    "permission-denied": "Check selected namespace access as the current user; do not chmod shared history or run Git as another user.",
    "storage-missing": "No store is readable here. Confirm routing and run a managed Git command to attempt recording; lookup creates nothing.",
    "storage-full": "Check filesystem capacity for the selected diagnostic store; Git is not retried.",
    "store-busy": "The bounded diagnostic transaction was busy; inspect later without replaying Git.",
    "record-unavailable": "The reference may be unspawned, missing, expired or unreadable; it does not prove Git had no effect.",
    "recording-failed": "A recording write failed. Inspect store access and capacity; readable records do not prove complete history.",
    "storage-io": "Inspect the selected diagnostic store and filesystem. Recording is incomplete; do not replay Git based on missing diagnostics.",
}


def diagnostic_failure(reason: str, error: Exception | None = None) -> dict:
    category = "storage-io"
    if isinstance(error, RecordingUnavailable):
        code = str(error)
        if code in ("workspace-unavailable", "root-unavailable"):
            category = "routing-unavailable"
        elif code in ("unsafe-directory", "nonprivate-store", "unsafe-file"):
            category = "unsafe-storage"
        elif code == "store-busy":
            category = "store-busy"
        elif code in ("invalid-id", "oversized-record", "unsupported-record", "unsupported-helper-record"):
            category = "record-unavailable"
    elif isinstance(error, OSError):
        if error.errno in (errno.EACCES, errno.EPERM):
            category = "permission-denied"
        elif error.errno == errno.ENOENT:
            category = "storage-missing"
        elif error.errno in (errno.ELOOP, errno.ENOTDIR):
            category = "unsafe-storage"
        elif error.errno in (errno.ENOSPC, errno.EDQUOT):
            category = "storage-full"
    elif isinstance(error, (ValueError, KeyError, TypeError)):
        category = "record-unavailable"
    if reason in ("expired", "missing-or-expired", "invalid-id"):
        category = "record-unavailable"
    elif reason == "recording-failed":
        category = "recording-failed"
    return {"availability": "unavailable", "reason": reason, "category": category,
            "recovery": _RECORDING_RECOVERY[category]}


def read_operation(operation_id: str, env: dict | None = None) -> dict:
    if not OPERATION_ID.fullmatch(operation_id):
        return diagnostic_failure("invalid-id")
    store = None
    try:
        store = OperationStore(env, create=False)
        return store.read(operation_id)
    except (OSError, ValueError, RecordingUnavailable) as error:
        return diagnostic_failure("store-unavailable", error)
    finally:
        if store:
            store.close()


def recording_health(env: dict | None = None) -> dict:
    store = None
    try:
        store = OperationStore(env, create=False)
        with store.transaction():
            try:
                fd = store._file("unavailable")
            except FileNotFoundError:
                return {"availability": "available", "store": str(store.path)}
            try:
                before = os.fstat(fd)
                overtaken = store.has_record_after(before.st_mtime_ns)
                latest = os.fstat(fd)
            finally:
                os.close(fd)
            result = {"availability": "available", "store": str(store.path),
                      "lastRecordingFailureAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(latest.st_mtime))}
            if not overtaken or latest.st_mtime_ns != before.st_mtime_ns:
                result.update(diagnostic_failure("recording-failed"), availability="degraded")
            return result
    except (OSError, ValueError, RecordingUnavailable) as error:
        return diagnostic_failure("store-unavailable", error)
    finally:
        if store:
            store.close()


def _lock_stat(parent: int, name: str) -> dict | None:
    try:
        value = os.stat(name, dir_fd=parent, follow_symlinks=False)
    except FileNotFoundError:
        return None
    return {"device": value.st_dev, "inode": value.st_ino, "mode": value.st_mode,
            "changedNs": value.st_ctime_ns, "modifiedNs": value.st_mtime_ns}


def _matching_operations(repository: dict, env: dict, physical: dict | None = None) -> tuple[list[dict], str | None]:
    store = None
    try:
        store = OperationStore(env, create=False)
        with store.transaction():
            names = []
            with os.scandir(store.fd) as entries:
                for entry in entries:
                    if len(names) >= 2 * RECORD_LIMIT + 4:
                        raise RecordingUnavailable("store-scan-limit")
                    names.append(entry.name)
            ids = [name[:-5] for name in names if name.endswith(".json") and OPERATION_ID.fullmatch(name[:-5])]
            ids.sort(key=lambda key: os.stat(key + ".json", dir_fd=store.fd, follow_symlinks=False).st_mtime_ns,
                     reverse=True)
            references = []
            deadline = time.monotonic() + 0.1
            reason = "bounded-recent-window" if len(ids) > 64 else None
            for operation_id in ids[:64]:
                if time.monotonic() >= deadline:
                    reason = "lookup-time-limit"
                    break
                try:
                    record = store._read(operation_id)
                    other = record.get("repository", {})
                    if not isinstance(other, dict) or any(not isinstance(other.get(key, {}), dict) for key in ("index", "gitDir")):
                        reason = "some-records-unavailable"
                        continue
                    gitdir = repository["gitDir"]
                    if (other.get("checkout") != repository.get("checkout")
                            or other.get("index", {}).get("path") != repository["index"]["path"]
                            or any(other.get("gitDir", {}).get(key) != gitdir.get(key)
                                   for key in ("path", "device", "inode"))
                            or gitdir.get("inode") is None):
                        continue
                    if not 0 <= time.time() - record["updatedAt"] <= 900:
                        continue
                    helper = record.get("helper") if record.get("producer") == "helper-index-lock" else None
                    object_match = True
                    if helper is not None:
                        if not isinstance(helper, dict):
                            continue
                        object_match = (isinstance(helper.get("physical"), dict) and physical is not None
                                        and all(helper["physical"].get(key) == physical.get(key) for key in ("device", "inode")))
                    process = helper.get("process", {}) if helper is not None else record.get("git", {})
                    if not isinstance(process, dict):
                        reason = "some-records-unavailable"
                        continue
                    pid = process.get("pid")
                    live = False
                    if object_match and record["lifecycle"] in ("running", "helper-held") and type(pid) is int and pid > 0:
                        fresh = process_identity(pid)
                        live = bool(process.get("birth") and process.get("boot") and
                                    all(fresh.get(key) == process.get(key) for key in ("pid", "birth", "boot")))
                    failed = ((record["lifecycle"] == "exited" and (record.get("signal") or record.get("exitCode")))
                              or (helper is not None and record["lifecycle"] in ("helper-ended", "helper-refused")
                                  and helper.get("outcome") == "raised"))
                    if live or failed:
                        references.append({"store": str(store.path), "operationId": operation_id,
                                           "relation": "candidate" if live else "historical-failure"})
                    if len(references) == 8:
                        reason = "reference-limit"
                        break
                except (OSError, ValueError, KeyError, TypeError, RecordingUnavailable):
                    reason = "some-records-unavailable"
            return references, reason
    except (OSError, ValueError, KeyError, TypeError, RecordingUnavailable):
        return [], "records-unavailable"
    finally:
        if store:
            store.close()


def observe_index_lock(executable: str, env: dict | None = None) -> dict:
    env = os.environ.copy() if env is None else env
    started = int(time.time() * 1000)
    result = {"observationId": uuid.uuid4().hex, "startedAt": started, "observedAt": started,
              "checkout": None, "indexPath": None, "lockPath": None, "presence": "unknown",
              "physical": None, "confidence": "unknown", "holderReason": "holder-inspection-unavailable",
              "reason": "identity-unavailable", "operations": [], "lookupReason": None}
    repository = repository_identity(executable, [], True, env)
    parent = -1
    try:
        if repository.get("reason") or not repository.get("checkout"):
            return result
        index = Path(repository["index"]["path"])
        result.update(checkout=repository["checkout"], indexPath=str(index), lockPath=str(index) + ".lock")
        parent = _directory(index.parent)
        name = index.name + ".lock"
        before = _lock_stat(parent, name)
        operations, lookup_reason = _matching_operations(repository, env, before)
        after = _lock_stat(parent, name)
        route = index.parent.stat()
        opened = os.fstat(parent)
        if before != after or (route.st_dev, route.st_ino) != (opened.st_dev, opened.st_ino):
            result.update(reason="lock-or-parent-replaced")
        elif after is None:
            result.update(presence="absent", reason=None)
        elif not stat.S_ISREG(after["mode"]):
            result.update(reason="nonregular-lock")
        else:
            result.update(presence="present", physical=after, reason=None)
        result.update(operations=operations, lookupReason=lookup_reason)
        if result["presence"] == "present" and any(ref["relation"] == "candidate" for ref in operations):
            result["confidence"] = "candidate"
    except (OSError, ValueError, KeyError, TypeError, RecordingUnavailable):
        result.update(presence="unknown", physical=None, reason="lock-inaccessible")
    finally:
        if parent >= 0:
            os.close(parent)
        result["observedAt"] = int(time.time() * 1000)
    return result


class HelperIndexInterval:

    def __init__(self, workspace, index, task, purpose):
        self.store = self.writer = None
        self.disabled = False
        self.release = "unobserved"
        self.env = os.environ.copy()
        self.env.setdefault("PIVAN_WORKSPACE_ROOT", str(workspace))
        self.env.pop("PIVAN_TASK_PATH", None)
        if task is not None:
            self.env["PIVAN_TASK_PATH"] = str(task)
        try:
            self.store = OperationStore(self.env)
            executable = select("git")["path"]
            repository = repository_identity(executable, ["-C", str(workspace)], True, self.env)
            if repository.get("index", {}).get("path") != str(index.resolve()):
                repository = {"reason": "identity-unavailable"}
            self.writer = self.store.begin("index-lock", repository, operation_context(self.env),
                                           self.env.get("PIVAN_GIT_PARENT_OPERATION"),
                                           producer="helper-index-lock", helper_purpose=purpose)
        except Exception:
            self.degrade()

    def degrade(self):
        self.disabled = True
        if self.store:
            try:
                self.store.unavailable()
            except Exception:
                pass

    def acquired(self, physical):
        self.release = "unobserved"
        self.observe(helper_event="acquired", physical=physical)

    def observe(self, **facts):
        if self.writer and not self.disabled:
            try:
                self.writer.update(**facts)
            except Exception:
                self.degrade()

    def finish(self, outcome):
        self.observe(helper_event="ended", release=self.release, outcome=outcome)
        for owner in (self.writer, self.store):
            if owner:
                try:
                    owner.close()
                except Exception:
                    self.degrade()


@contextmanager
def helper_index_interval(workspace, index, *, task=None, purpose="unspecified"):
    interval = HelperIndexInterval(workspace, index, task, purpose)
    token = _helper_interval.set(interval)
    outcome = "raised"
    try:
        yield interval
        outcome = "returned"
    finally:
        _helper_interval.reset(token)
        interval.finish(outcome)


def helper_git_environment(env: dict, *, private_index=False) -> dict:
    interval = _helper_interval.get()
    if interval is not None:
        env = dict(env)
        for key in ("PIVAN_TASK_PATH", "PIVAN_GIT_DIAGNOSTIC_SESSION", "PIVAN_GIT_DIAGNOSTIC_CALL",
                    "PIVAN_LOG_ORIGIN_SESSION", "PIVAN_LOG_ORIGIN_CALL", "PIVAN_GIT_PARENT_OPERATION",
                    "PIVAN_LOG_ORIGIN_RECEIPT", "PIVAN_LOG_ORIGIN_INVOCATION", "PIVAN_LOG_OWNER_WORKSPACE"):
            env.pop(key, None)
        context = operation_context(interval.env)
        for field, key in (("sessionId", "PIVAN_GIT_DIAGNOSTIC_SESSION"),
                           ("toolCallId", "PIVAN_GIT_DIAGNOSTIC_CALL")):
            if field in context:
                env[key] = context[field]
        if "taskPath" in context:
            env["PIVAN_TASK_PATH"] = context["taskPath"]
        if private_index:
            env["PIVAN_GIT_HELPER_PRIVATE_INDEX"] = "1"
        if interval.writer:
            env["PIVAN_GIT_PARENT_OPERATION"] = interval.writer.record["operationId"]
            env["PIVAN_STATE_LOG_DIR"] = str(interval.store.path.parent)
    return env


def _record_failed_query(executable: str, args: list[str], env: dict, *,
                         producer: str, operation_id: str | None, git: dict | None, started: float,
                         returncode: int | None) -> None:
    store = None
    try:
        store = OperationStore(env)
        prefix, category, supported = operation_prefix(args)
        repository = repository_identity(executable, prefix, supported, env)
        if not outside_managed_roots(repository, env):
            store.record_exited(category, repository, operation_context(env), None, producer=producer,
                                operation_id=operation_id, git=git, started=started, returncode=returncode)
    except Exception:
        if store:
            store.unavailable()
    finally:
        if store:
            store.close()


def run_git(executable: str, args: list[str], *, producer: str = "managed-adapter",
            operation_id: str | None = None, record_queries: bool = False) -> int:
    store = writer = None
    env = os.environ.copy()
    env.setdefault("GIT_OPTIONAL_LOCKS", "0")
    parent = env.get("PIVAN_GIT_PARENT_OPERATION")
    query = not (record_queries or parent) and read_only_query(args, env)
    if not query:
        try:
            store = OperationStore(env)
            prefix, category, supported = operation_prefix(args)
            repository = repository_identity(executable, prefix, supported, env)
            if not outside_managed_roots(repository, env):
                writer = store.begin(category, repository, operation_context(env), parent,
                                     producer=producer, operation_id=operation_id)
                env["PIVAN_GIT_PARENT_OPERATION"] = writer.record["operationId"]
        except Exception:
            if store:
                store.unavailable()

    def record_query(git, returncode):
        _record_failed_query(executable, args, env, producer=producer, operation_id=operation_id,
                             git=git, started=started, returncode=returncode)

    started = time.time()
    observed = None
    child = None
    pending = []
    previous = {}

    def forward(number, frame):
        if child is None:
            pending.append(number)
        else:
            try:
                os.kill(child.pid, number)
            except ProcessLookupError:
                pass

    try:
        for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP, signal.SIGQUIT):
            previous[number] = signal.signal(number, forward)
        try:
            child = subprocess.Popen([executable, *args], env=env)
        except OSError:
            if writer:
                try:
                    writer.finish(spawn_failed=True)
                except Exception:
                    store.unavailable()
            elif query:
                record_query(None, None)
            raise
        for number in pending:
            forward(number, None)
        if writer:
            try:
                writer.update(pid=child.pid)
            except Exception:
                store.unavailable()
        elif query:
            observed = process_identity(child.pid)
        status = child.wait()
        if writer:
            try:
                writer.finish(returncode=status)
            except Exception:
                store.unavailable()
        elif query and (status < 0 or status >= 128):
            record_query(observed, status)
    finally:
        if writer:
            writer.close()
        if store:
            store.close()
        for number, handler in previous.items():
            signal.signal(number, handler)
    if status < 0:
        signal.signal(-status, signal.SIG_DFL)
        os.kill(os.getpid(), -status)
    return status


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    action, tool, *rest = args
    if action == "app-git":
        root, *arguments = rest
        if tool == "managed" and sys.version_info[:2] != (3, 12):
            raise ToolUnavailable(
                f"managed Python 3.12.x required; {sys.executable} reports "
                f"{version_text(sys.version_info[:3])}. Repair/reinstall Install Pivan.pkg "
                "or correct PIVAN_HARNESS_PYTHON."
            )
        if sys.version_info < (3, 9):
            raise ToolUnavailable("Python 3.9 or newer required; select a supported contributor environment.")
        managed_root = Path(root)
        cache_file = (Path(__file__).absolute().with_name(".git-selection")
                      if sys.version_info >= (3, 10) else None)
        try:
            selected = select("git", root=managed_root, cache_file=cache_file)
        except SelectionChanged:
            selected = select("git", root=managed_root)
        return run_git(selected["path"], arguments)
    if action == "observe-index-lock" and tool == "git":
        selected = select("git", root=Path(rest[0]))
        print(json.dumps(observe_index_lock(selected["path"])))
        return 0
    if action == "helper-run" and tool == "git":
        operation_id, *arguments = rest
        selected = select("git")
        return run_git(selected["path"], arguments, operation_id=operation_id, record_queries=True)
    if action == "native-run" and tool == "git":
        executable, operation_id, *arguments = rest
        return run_git(executable, arguments, producer="native", operation_id=operation_id)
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
    if tool == "git":
        return run_git(selected["path"], rest)
    os.execv(selected["path"], [selected["path"], *rest])
    return 127


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ToolUnavailable, OSError, ValueError) as error:
        print(f"Pivan Git/gh: {error}", file=sys.stderr)
        raise SystemExit(127)
