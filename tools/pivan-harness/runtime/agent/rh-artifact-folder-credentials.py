"""Private config pins and narrow token-only persistence for the folder job.

No general configuration merge: unsupported shapes or changed identities refuse.
Credential material never crosses the adapter's JSON boundary.
"""
from contextlib import contextmanager
import configparser
import fcntl
import json
import os
from pathlib import Path
import re
import stat

LIMIT = 1024 * 1024
RELATIVE = ".pivan/artifact-backup/rclone.conf"


class CapacityError(ValueError):
    pass


def identity(info):
    return [info.st_dev, info.st_ino, info.st_mode, info.st_nlink, info.st_size,
            info.st_mtime_ns, info.st_ctime_ns]


def private_directory(directory):
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700 or info.st_uid != os.getuid():
        raise ValueError("Unsafe private operation directory")


def private_read(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1 or info.st_uid != os.getuid():
            raise ValueError("Unsafe private operation file")
        content = source.read(LIMIT + 1)
        if len(content) > LIMIT:
            raise CapacityError("Private operation file exceeds capacity")
        if identity(info) != identity(os.fstat(source.fileno())):
            raise ValueError("Private operation file changed")
        return content


def private_write(path, content):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as output:
        output.write(content)


def parse(content):
    parser = configparser.RawConfigParser(strict=True, interpolation=None)
    parser.optionxform = str
    try:
        parser.read_string(content.decode("utf-8", errors="strict"))
    except (configparser.Error, UnicodeError):
        # ConfigParser exceptions can quote credential-bearing source lines.
        raise ValueError("Unsupported private config structure") from None
    if parser.defaults():
        raise ValueError("Default config values are unsupported")
    return {section: dict(parser.items(section, raw=True)) for section in parser.sections()}


class Pin:
    def __init__(self, legacy, workspace, directory):
        self.legacy, self.workspace, self.directory = legacy, workspace, directory
        private_directory(directory)
        self.config = directory / "rclone.conf"

    @contextmanager
    def original(self, writable=False):
        self.legacy.private_config(self.workspace, str(self.workspace / RELATIVE))
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        directories = [os.open(self.workspace, flags)]
        try:
            for part in (".pivan", "artifact-backup"):
                directories.append(os.open(part, flags, dir_fd=directories[-1]))
            fd = os.open("rclone.conf", (os.O_RDWR if writable else os.O_RDONLY) | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directories[-1])
            with os.fdopen(fd, "r+b" if writable else "rb") as source:
                fcntl.flock(source, fcntl.LOCK_EX if writable else fcntl.LOCK_SH)
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1 or info.st_uid != os.getuid():
                    raise ValueError("Unsafe dedicated config")
                # Include ancestors: an A -> B -> A path replacement is not the captured pin.
                chain = [identity(os.fstat(d))[:3] for d in directories]
                content = source.read(LIMIT + 1)
                if len(content) > LIMIT:
                    raise CapacityError("Dedicated config exceeds capacity")
                if identity(info) != identity(os.fstat(fd)):
                    raise ValueError("Dedicated config changed")
                def current():
                    self.legacy.private_config(self.workspace, str(self.workspace / RELATIVE))
                    paths = [self.workspace, self.workspace / ".pivan", self.workspace / ".pivan/artifact-backup"]
                    if chain != [identity(p.lstat())[:3] for p in paths] or identity(os.stat("rclone.conf", dir_fd=directories[-1], follow_symlinks=False)) != identity(os.fstat(fd)):
                        raise ValueError("Dedicated config identity changed")
                current()
                yield source, content, chain + [identity(info)], current
        finally:
            for fd in reversed(directories):
                os.close(fd)

    def prepare(self, remote=None):
        with self.original() as (_, content, identities, current):
            if remote is not None:
                settings = parse(content).get(remote, {})
                if settings.get("type") != "drive" or not settings.get("token") or any(settings.get(key) for key in ("service_account_file", "service_account_credentials", "env_auth")):
                    raise ValueError("Existing OAuth Drive remote required")
            private_write(self.directory / "original.conf", content)
            private_write(self.config, content)
            private_write(self.directory / "identity.json", json.dumps(identities).encode())
            current()

    def persist(self, remote):
        before = private_read(self.directory / "original.conf")
        after = private_read(self.config)
        if before == after:
            expected = json.loads(private_read(self.directory / "identity.json"))
            with self.original() as (_, content, identities, current):
                if content != before or identities != expected:
                    raise ValueError("Dedicated config edited since pin")
                current()
            return False
        old, new = parse(before), parse(after)
        if remote is None or remote not in old or old[remote].get("type") != "drive" or remote not in new:
            raise ValueError("Unexpected configuration mutation")
        token = new[remote].get("token")
        if not token or len(token) > 65536 or "\n" in token or "\r" in token:
            raise ValueError("Missing refreshed credential")
        credential = json.loads(token)
        if not isinstance(credential, dict) or not isinstance(credential.get("access_token"), str) or not credential["access_token"]:
            raise ValueError("Unsupported refreshed credential")
        old_token = old[remote].pop("token", None)
        original_credential = json.loads(old_token or "{}")
        if isinstance(original_credential, dict) and original_credential.get("refresh_token") and not (isinstance(credential.get("refresh_token"), str) and credential["refresh_token"]):
            raise ValueError("Refreshed credential lost refresh capability")
        new[remote].pop("token", None)
        # v1.75.2's no-Shared-Drive completion writes an empty team_drive key.
        # Absence and empty have the same backend meaning; retain the original
        # bytes (absence), never permit a nonempty ID or changing an existing one.
        if "team_drive" not in old[remote] and new[remote].get("team_drive") == "":
            new[remote].pop("team_drive")
        if old != new or old_token == token:
            raise ValueError("Non-auth configuration changed")
        # Replace only the existing token line; preserve every other original byte.
        section = None
        lines = before.decode("utf-8").splitlines(keepends=True)
        replacements = 0
        for index, line in enumerate(lines):
            heading = re.fullmatch(r"\[([^\]\r\n]+)\][ \t]*(?:\r?\n)?", line)
            if heading:
                section = heading[1]
            if section == remote and re.match(r"^token[ \t]*=", line):
                ending = "\r\n" if line.endswith("\r\n") else "\n" if line.endswith("\n") else ""
                lines[index] = "token = " + token + ending
                replacements += 1
        if replacements != 1:
            raise ValueError("Unsupported token configuration shape")
        updated = "".join(lines).encode()
        intended = parse(before)
        intended[remote]["token"] = token
        if parse(updated) != intended:
            raise ValueError("Token update changed config structure")
        expected = json.loads(private_read(self.directory / "identity.json"))
        with self.original(writable=True) as (source, content, identities, current):
            if content != before or identities != expected:
                raise ValueError("Dedicated config edited since pin")
            current()
            # Descriptor-bound write never follows a substituted path or replaces
            # another inode. Cooperating folder operations share native exclusion.
            source.seek(0)
            source.write(updated)
            source.truncate()
            source.flush()
            os.fsync(source.fileno())
            current()
            refreshed = identities[:-1] + [identity(os.fstat(source.fileno()))]
        # Advance this operation's baseline for subsequent ordinary token rotation.
        for name, value in (("original.conf", updated), ("rclone.conf", updated), ("identity.json", json.dumps(refreshed).encode())):
            path = self.directory / name
            fd = os.open(path, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW)
            with os.fdopen(fd, "wb") as output:
                output.write(value)
        return True
