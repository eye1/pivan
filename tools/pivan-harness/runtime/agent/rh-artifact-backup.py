#!/usr/bin/env python3
"""Explicit, immutable Drive backup of catalogued retained outputs (no OAuth setup)."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tempfile


class BackupError(Exception):
    pass


def relative_path(value):
    if not isinstance(value, str) or not value or "\\" in value or any(ord(c) < 32 for c in value):
        raise BackupError("Invalid catalog path")
    path = PurePosixPath(value)
    if path.is_absolute() or any(p in ("", ".", "..") for p in value.split("/")):
        raise BackupError("Catalog paths must be normalized workspace-relative paths")
    return path


def catalog_entries(path):
    if path.stat().st_size > 1024 * 1024:
        raise BackupError("Catalog exceeds 1 MiB")
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or set(data) != {"schemaVersion", "artifacts"} or type(data["schemaVersion"]) is not int or data["schemaVersion"] != 1:
        raise BackupError("Unsupported catalog schema")
    entries = data["artifacts"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= 1000:
        raise BackupError("Catalog must contain 1–1000 artifacts")
    seen = set()
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"sourcePath", "artifactPath", "sizeBytes", "sha256"}:
            raise BackupError("Invalid catalog entry fields")
        relative_path(entry["sourcePath"])  # provenance only; never opened
        target = relative_path(entry["artifactPath"])
        if len(target.parts) != 4 or target.parts[0] != "artifacts" or not re.fullmatch(r"E\d{4}", target.parts[1]) or not re.fullmatch(r"T\d{4}", target.parts[2]):
            raise BackupError("Artifact path must be artifacts/E000N/TNNNN/filename")
        # Deliberately narrow binary/document formats; never a credential/config selector.
        if target.suffix.lower() not in {".pptx", ".pdf", ".mp4", ".png"}:
            raise BackupError("Unsupported retained-output format (pptx/pdf/mp4/png only)")
        if type(entry["sizeBytes"]) is not int or entry["sizeBytes"] < 0 or not isinstance(entry["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]):
            raise BackupError("Invalid size/SHA-256 identity")
        if str(target).casefold() in seen:
            raise BackupError("Duplicate artifact destination")
        seen.add(str(target).casefold())
    return entries


@contextmanager
def open_artifact(workspace, relative):
    """Pin every directory; never follow root/ancestor/leaf symlinks or block on FIFO."""
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.open(workspace, flags | os.O_DIRECTORY)
    try:
        for part in PurePosixPath(relative).parts[:-1]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        file_fd = os.open(PurePosixPath(relative).name, flags | os.O_NONBLOCK, dir_fd=fd)
        with os.fdopen(file_fd, "rb") as source:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                raise BackupError("Artifact is not a regular file")
            yield source
    finally:
        os.close(fd)


def identity(source, destination=None):
    before = os.fstat(source.fileno())
    sha, md5 = hashlib.sha256(), hashlib.md5()
    length = 0
    for block in iter(lambda: source.read(1024 * 1024), b""):
        sha.update(block)
        md5.update(block)
        length += len(block)
        if destination:
            destination.write(block)
    after = os.fstat(source.fileno())
    if (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
        raise BackupError("Local content changed while reading")
    return length, sha.hexdigest(), md5.hexdigest()


def check_local(workspace, entry, destination=None):
    with open_artifact(workspace, entry["artifactPath"]) as source:
        result = identity(source, destination)
    if result[:2] != (entry["sizeBytes"], entry["sha256"]):
        raise BackupError("Local size/SHA-256 changed: " + entry["artifactPath"])
    return result[2]


def private_config(workspace, raw):
    path = Path(raw)
    expected = workspace / ".pivan/artifact-backup/rclone.conf"
    if not path.is_absolute() or path != expected:
        raise BackupError("Use the dedicated absolute <workspace>/.pivan/artifact-backup/rclone.conf")
    for current in (workspace / ".pivan", path.parent, path):
        metadata = current.lstat()
        if stat.S_ISLNK(metadata.st_mode):
            raise BackupError("Private config path must not use symlinks")
    if not stat.S_ISREG(path.stat().st_mode) or stat.S_IMODE(path.stat().st_mode) != 0o600 or stat.S_IMODE(path.parent.stat().st_mode) != 0o700:
        raise BackupError("Config requires a 0700 directory and 0600 regular file")
    ignored = subprocess.run(["git", "-C", str(workspace), "check-ignore", "--no-index", "-q", "--", str(path)], capture_output=True, timeout=10)
    tracked = subprocess.run(["git", "-C", str(workspace), "ls-files", "--", str(path)], capture_output=True, timeout=10)
    if ignored.returncode != 0 or tracked.returncode != 0 or tracked.stdout:
        raise BackupError("Private config must be Git-ignored and untracked before use")
    return path


class Rclone:
    def __init__(self, config):
        self.executable = shutil.which("rclone")
        if not self.executable:
            raise BackupError("Optional rclone is missing; install it through a supported free path")
        self.config = config
        # Never inherit alternate configs, credentials, backends, filters or unsafe flags.
        self.environment = {k: v for k, v in os.environ.items() if not k.upper().startswith("RCLONE_")}

    def run(self, *args):
        argv = [self.executable, *args, "--config", str(self.config), "--ask-password=false", "--retries", "1", "--low-level-retries", "1", "--contimeout", "15s", "--timeout", "60s"]
        # No raw provider output on failure: it may contain tokens or authenticated URLs.
        with tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
            try:
                result = subprocess.run(argv, stdout=output, stderr=errors, env=self.environment, timeout=300)
            except subprocess.TimeoutExpired as exc:
                raise BackupError("rclone operation timed out; earlier effects may remain") from exc
            if result.returncode:
                raise BackupError(f"rclone {args[0]} failed (exit {result.returncode}); check dedicated remote authentication/permissions/conflicts privately; earlier effects retained")
            if output.tell() > 4 * 1024 * 1024:
                raise BackupError("rclone response exceeds bounded listing limit")
            output.seek(0)
            return output.read().decode("utf-8")

    def listing(self, remote):
        rows = json.loads(self.run("lsjson", remote, "--hash-type", "MD5"))
        if not isinstance(rows, list):
            raise BackupError("Invalid remote listing")
        result = {}
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("Name"), str) or row.get("Path") != row["Name"] or "/" in row["Name"] or row["Name"] in (".", ".."):
                raise BackupError("Invalid remote entry")
            name = row["Name"]
            if name.casefold() in result:
                raise BackupError("Ambiguous duplicate remote name; no replacement allowed")
            result[name.casefold()] = row
        return result

    def lookup(self, alias, parts):
        parent = alias + ":"
        for index, part in enumerate(parts):
            row = self.listing(parent).get(part.casefold())
            if row is None:
                return None
            if row["Name"] != part:
                raise BackupError("Remote case collision")
            if index == len(parts) - 1:
                return row
            if row.get("IsDir") is not True:
                raise BackupError("Remote ancestor is not a directory")
            parent += ("" if parent.endswith(":") else "/") + part
        raise BackupError("Missing remote path")


def same_remote(row, entry, md5):
    # rclone lsjson emits "md5"; tolerate algorithm-key casing, never missing,
    # malformed or ambiguous evidence. Checksum content and size remain mandatory.
    hashes = row.get("Hashes")
    values = [value for key, value in hashes.items() if isinstance(key, str) and key.lower() == "md5"] if isinstance(hashes, dict) else []
    checksum = values[0] if len(values) == 1 else None
    if row.get("IsDir") is not False or row.get("Size") != entry["sizeBytes"] or not isinstance(checksum, str) or not re.fullmatch(r"[0-9a-fA-F]{32}", checksum) or checksum.lower() != md5:
        raise BackupError("Remote conflict or missing MD5 evidence: " + entry["artifactPath"])


def execute(args):
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"])
    entries = catalog_entries(Path(args.catalog))
    match = re.fullmatch(r"([A-Za-z][A-Za-z0-9_-]*):(.+)", args.destination)
    if not match:
        raise BackupError("Destination must be named-remote:folder, never a local path/backend URL")
    alias, folder = match.groups()
    folder_parts = relative_path(folder).parts
    config = private_config(workspace, args.config)
    client = Rclone(config)
    version = client.run("version").splitlines()[0]
    if not re.fullmatch(r"rclone v1\.(?:[7-9]\d|[1-9]\d{2,})\.\d+.*", version):
        raise BackupError("rclone 1.70+ required; inspect supported version/help before use")
    remotes = json.loads(client.run("listremotes", "--json"))
    if not isinstance(remotes, list) or len([r for r in remotes if r.get("name") == alias and r.get("type") == "drive" and r.get("source") == "file"]) != 1:
        raise BackupError("Selected remote must be a dedicated config-file Google Drive backend")
    with tempfile.TemporaryDirectory(prefix="pivan-artifact-snapshot-") as temporary:
        selections = []
        # Snapshot ALL verified inputs before the first network operation; never hand
        # a subsequently redirectable workspace path to rclone.
        for index, entry in enumerate(entries):
            snapshot = Path(temporary) / str(index)
            with snapshot.open("xb") as output:
                md5 = check_local(workspace, entry, output)
            parts = (*folder_parts, *PurePosixPath(entry["artifactPath"]).parts[1:])
            selections.append((entry, snapshot, md5, parts))
        print(version)
        # Validate the entire remote selection before any upload.
        plans = []
        for entry, snapshot, md5, parts in selections:
            row = client.lookup(alias, parts)
            if row is not None:
                same_remote(row, entry, md5)
            plans.append((entry, snapshot, md5, parts, row is not None))
            print(json.dumps({"artifactPath": entry["artifactPath"], "disposition": "identical" if row else "would-upload", "sizeBytes": entry["sizeBytes"]}))
        if not args.apply:
            print("Preview only; no folders created or files uploaded")
            return 0
        for entry, snapshot, md5, parts, exists in plans:
            try:
                check_local(workspace, entry)
                # Recheck immediately before the effect; not an atomic third-party lock.
                current = client.lookup(alias, parts)
                if current is not None:
                    same_remote(current, entry, md5)
                else:
                    client.run("copyto", str(snapshot), alias + ":" + "/".join(parts), "--immutable", "--checksum", "--no-traverse")
                verified = client.lookup(alias, parts)
                if verified is None:
                    raise BackupError("Uploaded file missing during independent listing")
                same_remote(verified, entry, md5)
                check_local(workspace, entry)
                print(json.dumps({"artifactPath": entry["artifactPath"], "disposition": "verified-identical" if current else "uploaded-verified", "verification": "size+MD5", "remoteId": verified.get("ID")}))
            except (BackupError, OSError, ValueError) as exc:
                print(json.dumps({"artifactPath": entry["artifactPath"], "disposition": "failed", "error": str(exc)[:300]}))
                raise BackupError("Stopped after per-file failure; successful effects retained") from exc
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", required=True)
    parser.add_argument("--destination", required=True)
    parser.add_argument("--config", required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--apply", action="store_true")
    args = parser.parse_args(argv)
    try:
        return execute(args)
    except (BackupError, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        # OS exceptions can contain local paths, but never print raw config/provider contents.
        print("artifact-backup: " + str(exc)[:400], file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
