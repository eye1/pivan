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

_spec = importlib.util.spec_from_file_location("immutable_backup", Path(__file__).with_name("rh-artifact-backup.py"))
legacy = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(legacy)
BackupError = legacy.BackupError
_credentials_spec = importlib.util.spec_from_file_location("folder_credentials", Path(__file__).with_name("rh-artifact-folder-credentials.py"))
credentials = importlib.util.module_from_spec(_credentials_spec)
_credentials_spec.loader.exec_module(credentials)


class DiagnosticError(BackupError):
    """Internal text stays local; only fixed code/stage tokens cross the boundary."""
    def __init__(self, code, message, stage=None):
        super().__init__(message)
        self.code = code
        self.stage = stage
        self.copy_completed = False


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
        code = "capacity" if isinstance(exc, credentials.CapacityError) else "local-mutation" if mutation else "malformed" if stage != "configuration" and isinstance(exc, (ValueError, TypeError)) else fallback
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


class AuthEvidence:
    """Bounded ephemeral complete-line recognizer; never exposes provider bytes."""
    pattern = re.compile(rb"couldn't fetch token: (?:oauth2: )?\"?invalid_grant(?:\"|:| |$)")

    def __init__(self):
        self.pending = bytearray()
        self.discarding = False
        self.rejected = False

    def feed(self, block):
        for part in block.splitlines(keepends=True):
            complete = part.endswith(b"\n")
            if len(self.pending) + len(part) > 8192:
                self.pending.clear()
                self.discarding = True
            if not self.discarding:
                self.pending.extend(part)
            if complete:
                if not self.discarding:
                    try:
                        self.pending.decode("utf-8", errors="strict")
                        self.rejected |= self.pattern.search(self.pending.rstrip(b"\r\n")) is not None
                    except UnicodeDecodeError:
                        pass
                self.pending.clear()
                self.discarding = False


class FolderRclone(legacy.Rclone):
    def run(self, *args):
        # Bound both streams while draining them; never retain provider stderr.
        import threading
        argv = [self.executable, *args, "--config", str(self.config), "--ask-password=false", "--retries", "1", "--low-level-retries", "1", "--contimeout", "15s", "--timeout", "60s"]
        process = legacy.subprocess.Popen(argv, stdout=legacy.subprocess.PIPE, stderr=legacy.subprocess.PIPE, env=self.environment)
        exceeded = threading.Event()
        output = bytearray()
        auth = AuthEvidence()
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
                    else:
                        auth.feed(block)
        readers = [threading.Thread(target=drain, args=(process.stdout, True)), threading.Thread(target=drain, args=(process.stderr, False))]
        for reader in readers:
            reader.start()
        code = None
        try:
            code = process.wait(timeout=300)
        except legacy.subprocess.TimeoutExpired as exc:
            process.kill()
            process.wait()
            raise DiagnosticError("timeout", "rclone operation timed out; partial effects retained") from exc
        finally:
            for reader in readers:
                reader.join()
            if getattr(self, "persist", None):
                try:
                    with diagnose("configuration", "configuration"):
                        self.persist()
                except DiagnosticError as exc:
                    # A later local credential-save refusal cannot erase the
                    # known successful copy process. This internal fact is never
                    # accepted from provider text or exposed as backup verification.
                    exc.copy_completed = code == 0 and bool(args) and args[0] == "copyto"
                    raise
        if exceeded.is_set():
            raise DiagnosticError("capacity", "rclone exceeded diagnostic capacity; partial effects retained")
        if code:
            raise DiagnosticError("authentication-rejected" if auth.rejected else "remote-operation", "rclone operation failed; partial effects retained")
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


def supported_client(config, recovery=False):
    with diagnose("dependency", "dependency"):
        client = FolderRclone(config)
        versions = client.run("version").splitlines()
        pattern = r"rclone v1\.75\.2(?: .*)?" if recovery else r"rclone v1\.(?:[7-9]\d|[1-9]\d{2,})\.\d+.*"
        if not versions or not re.fullmatch(pattern, versions[0]):
            raise DiagnosticError("dependency", "Supported rclone version required")
        return client


@legacy.contextmanager
def client_for(workspace, remote=None):
    with tempfile.TemporaryDirectory(prefix="pivan-artifact-config-") as temporary:
        with diagnose("configuration", "configuration"):
            pin = credentials.Pin(legacy, workspace, Path(temporary))
            pin.prepare()
        client = supported_client(pin.config)
        client.persist = lambda: pin.persist(remote)
        yield client


def recovery(workspace, args):
    """Native owns directory/lifetime; only the operator runs interactive auth."""
    with diagnose("configuration", "configuration"):
        remote, _ = target(args.destination or "")
        directory = Path(args.recovery_directory or "")
        if not directory.is_absolute() or directory.resolve() != directory:
            raise BackupError("Canonical recovery directory required")
        pin = credentials.Pin(legacy, workspace, directory)
        binding = {"workspace": str(workspace), "target": args.destination}
        if args.recovery == "prepare":
            pin.prepare(remote)
            client = supported_client(pin.config, recovery=True)
            if remote not in aliases(client):
                raise BackupError("Dedicated Drive alias required")
            credentials.private_write(directory / "binding.json", json.dumps(binding).encode())
            return {"prepared": True}
        if json.loads(credentials.private_read(directory / "binding.json")) != binding:
            raise BackupError("Recovery binding changed")
    if args.recovery == "authenticate":
        # stdout/stderr belong solely to the operator's private Terminal. Neither
        # stream is captured, logged or passed to the UI/AI. A receipt requires
        # complete successful PostConfig exit, not browser completion alone.
        client = supported_client(pin.config, recovery=True)
        code = legacy.subprocess.run([client.executable, "config", "reconnect", remote + ":", "--config", str(pin.config), "--ask-password=false"], env=client.environment, timeout=900).returncode
        if code:
            raise DiagnosticError("authentication-rejected", "Reconnect did not complete", "configuration")
        with diagnose("configuration", "configuration"):
            credentials.private_write(directory / "completed", b"completed\n")
        return {"completed": True}
    with diagnose("configuration", "configuration"):
        if credentials.private_read(directory / "completed") != b"completed\n":
            raise BackupError("Complete private reconnect before verification")
        pin.persist(remote)
    # Fresh process reads a new dedicated-config pin after save. Stat plus exact
    # ancestor lookup rejects missing, ambiguous and case-colliding directories.
    with client_for(workspace, remote) as client:
        with diagnose("verification", "verification"):
            alias, parts = target(args.destination)
            row = client.lookup(alias, parts)
            metadata = json.loads(client.run("lsjson", args.destination, "--stat"))
            if not row or row.get("IsDir") is not True or not isinstance(metadata, dict) or metadata.get("IsDir") is not True or not isinstance(metadata.get("ID"), str) or not metadata["ID"] or row.get("ID") != metadata["ID"]:
                raise BackupError("Destination directory access not verified")
    return {"accessVerified": True}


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
                    try:
                        client.run("copyto", str(snapshot), alias + ":" + "/".join(parts), "--checksum", "--ignore-times", "--no-traverse")
                    except DiagnosticError as exc:
                        if exc.copy_completed:
                            counts["replaced" if row else "uploaded"] += 1
                        raise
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


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination")
    parser.add_argument("--list-remotes", action="store_true")
    parser.add_argument("--recovery", choices=("prepare", "authenticate", "finish"))
    parser.add_argument("--recovery-directory")
    args = parser.parse_args(argv)
    try:
        workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
        if not workspace.is_absolute() or workspace.is_symlink() or workspace.resolve() != workspace:
            raise DiagnosticError("configuration", "Workspace must be the selected canonical non-aliased root", "configuration")
        if args.recovery:
            result = recovery(workspace, args)
            print(json.dumps({"ok": True, "result": result}))
            return 0
        with client_for(workspace, target(args.destination)[0] if args.destination else None) as client:
            if args.list_remotes:
                with diagnose("discovery", "configuration"):
                    result = {"aliases": aliases(client)}
            else:
                result = transfer(workspace, args.destination or "", client)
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
