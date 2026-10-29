#!/usr/bin/env python3
"""Native artifact job transfer adapter; distinct from immutable catalog backup."""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import time
import workspace_effects

_spec = importlib.util.spec_from_file_location("immutable_backup", Path(__file__).with_name("rh-artifact-backup.py"))
legacy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(legacy)
BackupError = legacy.BackupError


class DiagnosticError(BackupError):
    """Internal text stays local; only fixed code/stage tokens cross the boundary."""
    def __init__(self, code, message, stage=None):
        super().__init__(message)
        self.code = code
        self.stage = stage


@legacy.contextmanager
def diagnose(stage, fallback):
    try:
        yield
    except DiagnosticError as exc:
        if exc.stage is None:
            exc.stage = stage
        raise
    except (BackupError, OSError, ValueError, TypeError, legacy.subprocess.SubprocessError) as exc:
        # Trusted immutable-helper assertions, never provider strings.
        mutation = isinstance(exc, BackupError) and str(exc).startswith(("Local content changed while reading", "Local size/SHA-256 changed:"))
        code = "local-mutation" if mutation else "malformed" if isinstance(exc, (ValueError, TypeError)) else fallback
        raise DiagnosticError(code, str(exc), stage) from exc


def diagnostic(exc):
    return {"code": getattr(exc, "code", "unknown"), "stage": getattr(exc, "stage", None) or "unknown"}


def target(value):
    match = re.fullmatch(r"([A-Za-z][A-Za-z0-9_-]*):(.+)", value)
    if not match:
        raise BackupError("Choose a dedicated Drive alias and relative destination folder")
    alias, folder = match.groups()
    parts = legacy.relative_path(folder).parts
    if any(p.startswith(".") or ":" in p for p in parts):
        raise BackupError("Destination must be an explicit non-hidden relative folder")
    return alias, parts


class FolderRclone(legacy.Rclone):
    def run(self, *args):
        # Bound both streams while draining them; never retain provider stderr.
        import threading
        argv = [self.executable, *args, "--config", str(self.config), "--ask-password=false", "--retries", "1", "--low-level-retries", "1", "--contimeout", "15s", "--timeout", "60s"]
        if workspace_effects._ACTIVE.get() is not None:
            try:
                completed = workspace_effects.run(argv, capture_output=True, env=self.environment, timeout=300, output_limit=4 * 1024 * 1024)
            except legacy.subprocess.TimeoutExpired as exc:
                raise DiagnosticError("timeout", "rclone operation timed out; owned work settled; partial effects retained") from exc
            except workspace_effects.Capacity as exc:
                raise DiagnosticError("capacity", "rclone exceeded diagnostic capacity; partial effects retained") from exc
            except (OSError, ValueError) as exc:
                raise DiagnosticError("remote-operation", "rclone executor failed; owned work settled; partial effects retained") from exc
            if completed.returncode:
                raise DiagnosticError("remote-operation", "rclone operation failed; partial effects retained")
            return completed.stdout.decode("utf-8")
        process = legacy.subprocess.Popen(argv, stdout=legacy.subprocess.PIPE, stderr=legacy.subprocess.PIPE, env=self.environment)
        exceeded = threading.Event()
        output = bytearray()
        def drain(stream, capture):
            count = 0
            with stream:
                for block in iter(lambda: stream.read(8192), b""):
                    count += len(block)
                    if count > 4 * 1024 * 1024:
                        exceeded.set()
                        process.kill()
                        break
                    if capture:
                        output.extend(block)
        readers = [threading.Thread(target=drain, args=(process.stdout, True)), threading.Thread(target=drain, args=(process.stderr, False))]
        for reader in readers:
            reader.start()
        try:
            code = process.wait(timeout=300)
        except legacy.subprocess.TimeoutExpired as exc:
            process.kill()
            process.wait()
            raise DiagnosticError("timeout", "rclone operation timed out; partial effects retained") from exc
        finally:
            for reader in readers:
                reader.join()
        if exceeded.is_set():
            raise DiagnosticError("capacity", "rclone exceeded diagnostic capacity; partial effects retained")
        if code:
            raise DiagnosticError("remote-operation", "rclone operation failed; partial effects retained")
        return output.decode("utf-8")


class FolderInventory(legacy.Rclone):
    """One comparison generation or independent post-effect verification pass."""
    def __init__(self, client):
        self.client = client
        self.directories = {}
        self.bytes = 0

    def listing(self, remote):
        if remote not in self.directories:
            # Reuse the raw-row validation (including duplicate/case collisions)
            # before retaining any map; immutable lookup itself stays unchanged.
            rows = self.client.listing(remote)
            self.bytes += len(remote.encode("utf-8")) + len(json.dumps(rows, ensure_ascii=True).encode("utf-8"))
            if self.bytes > 16 * 1024 * 1024:
                raise DiagnosticError("capacity", "Folder inventory exceeds 16 MiB capacity")
            self.directories[remote] = rows
        return self.directories[remote]


@legacy.contextmanager
def client_for(workspace):
    with diagnose("configuration", "configuration"):
        config = legacy.private_config(workspace, str(workspace / ".pivan/artifact-backup/rclone.conf"))
    # Pin the dedicated config too: rclone must not follow a later symlink swap
    # or consume unrelated defaults. Never print or persist credential bytes.
    with tempfile.TemporaryDirectory(prefix="pivan-artifact-config-") as temporary:
        snapshot = Path(temporary) / "rclone.conf"
        with diagnose("configuration", "configuration"):
            with legacy.open_artifact(workspace, ".pivan/artifact-backup/rclone.conf") as source:
                contents = source.read(1024 * 1024 + 1)
                if len(contents) > 1024 * 1024:
                    raise DiagnosticError("capacity", "Dedicated rclone config exceeds 1 MiB capacity")
        fd = os.open(snapshot, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as output:
            output.write(contents)
        # The fixture explicitly binds its state to the dedicated config path;
        # production rclone needs only the pinned snapshot, not that directory.
        with diagnose("dependency", "dependency"):
            client = FolderRclone(snapshot)
            versions = client.run("version").splitlines()
            if not versions or not re.fullmatch(r"rclone v1\.(?:[7-9]\d|[1-9]\d{2,})\.\d+.*", versions[0]):
                raise DiagnosticError("dependency", "rclone 1.70+ required")
        yield client


def aliases(client):
    rows = json.loads(client.run("listremotes", "--json"))
    if not isinstance(rows, list):
        raise BackupError("Invalid configured remote inventory")
    result = []
    for row in rows:
        if isinstance(row, dict) and row.get("type") == "drive" and row.get("source") == "file" and isinstance(row.get("name"), str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]*", row["name"]):
            if row["name"] in result:
                raise BackupError("Ambiguous configured Drive alias")
            result.append(row["name"])
    return result


def selected_files(workspace, deadline, counts):
    """Descriptor-relative, bounded breadth per directory; no symlink traversal."""
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    root = os.open(workspace, flags)
    try:
        try:
            artifacts = os.open("artifacts", flags, dir_fd=root)
        except FileNotFoundError:
            return
        try:
            yield from walk(artifacts, (), deadline, counts)
        finally:
            os.close(artifacts)
    finally:
        os.close(root)


def walk(fd, parts, deadline, counts):
    if len(parts) > 128:
        raise DiagnosticError("capacity", "Artifact directory depth exceeds safe traversal capacity")
    names = []
    budget = 0
    seen = set()
    with os.scandir(fd) as entries:
        for entry in entries:
            if time.monotonic() >= deadline:
                raise DiagnosticError("timeout", "Artifact reconciliation deadline exceeded; partial effects retained")
            if entry.name.startswith("."):
                counts["excluded"] += 1
                continue
            # Names are passed as argv, never flags/shell. Control characters and
            # non-roundtrippable names cannot be represented by the transport.
            if any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF for c in entry.name):
                raise BackupError("Artifact name cannot be safely represented")
            folded = entry.name.casefold()
            if folded in seen:
                raise BackupError("Ambiguous local case-colliding artifact names")
            seen.add(folded)
            names.append(entry.name)
            budget += len(entry.name.encode("utf-8")) + 128
            if budget > 4 * 1024 * 1024:
                raise DiagnosticError("capacity", "Artifact directory inventory exceeds 4 MiB capacity")
    for name in sorted(names):
        metadata = os.stat(name, dir_fd=fd, follow_symlinks=False)
        relative = (*parts, name)
        if stat.S_ISDIR(metadata.st_mode):
            child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            try:
                yield from walk(child, relative, deadline, counts)
            finally:
                os.close(child)
        elif stat.S_ISREG(metadata.st_mode):
            yield "artifacts/" + "/".join(relative)
        else:
            counts["excluded"] += 1


def remote_identity(row):
    hashes = row.get("Hashes")
    values = [v for k, v in hashes.items() if isinstance(k, str) and k.lower() == "md5"] if isinstance(hashes, dict) else []
    if row.get("IsDir") is not False or type(row.get("Size")) is not int or len(values) != 1 or not isinstance(values[0], str) or not re.fullmatch(r"[a-fA-F0-9]{32}", values[0]):
        raise BackupError("Remote file has no unambiguous size/MD5 evidence")
    return row["Size"], values[0].lower()


def tree_identity(workspace, deadline):
    digest = legacy.hashlib.sha256()
    for relative in selected_files(workspace, deadline, {"excluded": 0}):
        with legacy.open_artifact(workspace, relative) as source:
            info = os.fstat(source.fileno())
            digest.update(json.dumps([relative, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns], ensure_ascii=True).encode())
    return digest.digest()


class PartialTransferError(BackupError):
    def __init__(self, counts, cause):
        super().__init__("Folder reconciliation failed; admitted partial effects retained")
        self.counts = dict(counts)
        self.diagnostic = diagnostic(cause)


def transfer(workspace, destination, client):
    counts = {"verified": 0, "identical": 0, "uploaded": 0, "replaced": 0, "excluded": 0}
    try:
        with diagnose("selection", "local-input"):
            return transfer_selected(workspace, destination, client, counts)
    except (BackupError, OSError, ValueError, TypeError, legacy.subprocess.SubprocessError) as exc:
        # Carry actual known prior effects, not provider text or an implied rollback.
        error = PartialTransferError(counts, exc)
        raise error from exc


def transfer_selected(workspace, destination, client, counts):
    with diagnose("configuration", "configuration"):
        alias, folder = target(destination)
    with diagnose("discovery", "configuration"):
        if alias not in aliases(client):
            raise BackupError("Selected alias is not a dedicated config-file Drive backend")
    deadline = time.monotonic() + 900
    with diagnose("selection", "local-input"):
        before = tree_identity(workspace, deadline)
    comparison = FolderInventory(client)
    pending = []
    pending_bytes = 0
    # One private snapshot at a time, not an unbounded duplicate tree. Retain only
    # bounded identities for the independent final verification generation.
    with tempfile.TemporaryDirectory(prefix="pivan-artifact-folder-") as temporary:
        snapshot = Path(temporary) / "content"
        for relative in selected_files(workspace, deadline, counts):
            if time.monotonic() >= deadline:
                raise DiagnosticError("timeout", "Artifact reconciliation deadline exceeded; partial effects retained", "selection")
            with diagnose("selection", "local-input"):
                with legacy.open_artifact(workspace, relative) as source:
                    size, sha, md5 = legacy.identity(source)
            entry = {"artifactPath": relative, "sizeBytes": size, "sha256": sha}
            parts = (*folder, *relative.split("/")[1:])
            with diagnose("comparison", "verification"):
                row = comparison.lookup(alias, parts)
                identical = row is not None and remote_identity(row) == (size, md5)
            record = (entry, md5, parts, identical)
            pending_bytes += len(json.dumps(record, ensure_ascii=True).encode("utf-8"))
            if pending_bytes > 4 * 1024 * 1024:
                raise DiagnosticError("capacity", "Folder verification records exceed 4 MiB capacity; effects retained", "comparison")
            if identical:
                with diagnose("selection", "local-input"):
                    legacy.check_local(workspace, entry)
            else:
                # Snapshot only a required copy, on the existing pre-effect read.
                # Refuse changed content before rclone can consume the closed snapshot.
                with diagnose("selection", "local-input"):
                    with snapshot.open("wb") as output:
                        legacy.check_local(workspace, entry, output)
                # --checksum may fall back to size when a provider omits MD5.
                # We reject missing MD5 above and force known-different content;
                # independent listing below is the success authority.
                with diagnose("copy", "remote-operation"):
                    client.run("copyto", str(snapshot), alias + ":" + "/".join(parts), "--checksum", "--ignore-times", "--no-traverse")
                counts["replaced" if row else "uploaded"] += 1
                # Stop before admitting another copy if this effect observed local
                # mutation; final verification rechecks content independently.
                with diagnose("selection", "local-input"):
                    legacy.check_local(workspace, entry)
            pending.append(record)
    # Discard all pre-effect rows. A fresh pass verifies shared directories once,
    # including files copied earlier in the run, never from comparison evidence.
    del comparison
    check_tree(workspace, deadline, before)
    verification = FolderInventory(client)
    for entry, md5, parts, identical in pending:
        if time.monotonic() >= deadline:
            raise DiagnosticError("timeout", "Artifact reconciliation deadline exceeded; partial effects retained", "verification")
        with diagnose("verification", "verification"):
            verified = verification.lookup(alias, parts)
            if verified is None:
                raise BackupError("Transferred file absent from independent verification; effects retained")
            legacy.same_remote(verified, entry, md5)
        with diagnose("verification", "local-input"):
            legacy.check_local(workspace, entry)
        counts["verified"] += 1
        counts["identical"] += int(identical)
    check_tree(workspace, deadline, before)
    return counts


def check_tree(workspace, deadline, before):
    with diagnose("verification", "local-input"):
        if tree_identity(workspace, deadline) != before:
            raise DiagnosticError("local-mutation", "Artifact tree changed during reconciliation; effects retained, not current verified success")


def deferred(delay):
    return {**{key: 0 for key in ("verified", "identical", "uploaded", "replaced", "excluded")},
            "deferred": True, "retryAfterMs": max(1, min(delay, 300_000))}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination")
    parser.add_argument("--list-remotes", action="store_true")
    args = parser.parse_args(argv)
    try:
        workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
        if not workspace.is_absolute() or workspace.is_symlink() or workspace.resolve() != workspace:
            raise DiagnosticError("configuration", "Workspace must be the selected canonical non-aliased root", "configuration")
        with client_for(workspace) as client:
            if args.list_remotes:
                with diagnose("discovery", "configuration"):
                    result = {"aliases": aliases(client)}
            else:
                try:
                    with workspace_effects.effect(workspace, "artifact-folder", wait=0):
                        delay = workspace_effects.cadence(workspace, "artifact-folder", 300_000)
                        result = deferred(delay) if delay else transfer(workspace, args.destination or "", client)
                except workspace_effects.Busy:
                    result = deferred(30_000)
        print(json.dumps({"ok": True, "result": result}))
        return 0
    except PartialTransferError as exc:
        print(json.dumps({"ok": False, "result": exc.counts, "diagnostic": exc.diagnostic, "error": "Folder reconciliation failed; admitted partial effects retained"}))
        return 1
    except (BackupError, OSError, ValueError, KeyError, TypeError, legacy.subprocess.SubprocessError) as exc:
        # No raw filesystem/provider/config data leaves this subprocess. Detailed
        # non-secret categories are tested at the adapter boundary.
        print(json.dumps({"ok": False, "diagnostic": diagnostic(exc), "error": "Artifact backup failed; inspect the safe diagnostic category; partial effects may remain."}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
