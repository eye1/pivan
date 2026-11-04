"""Installation-wide cleanup policy. Reads never write, repair, or run cleanup.

The native Settings owner atomically replaces this file. Each helper sweep reads
one immutable snapshot; standalone inspection uses the identical file/validation.
"""
from dataclasses import asdict, dataclass
import json
import os
from pathlib import Path
import pwd
import stat

MAX_SECONDS = 87600 * 3600  # ten 365-day years; exact whole hours in every reader


@dataclass(frozen=True)
class Policy:
    worktreeSeconds: int = 21600
    disposableScratchSeconds: int = 21600
    evidenceScratchSeconds: int = 604800
    originBranchSeconds: int = 604800

    def __post_init__(self):
        for value in asdict(self).values():
            if type(value) is not int or not 3600 <= value <= MAX_SECONDS or value % 3600:
                raise ValueError("Cleanup periods must be whole hours from 1 to 87600; preserve resources")

    def as_dict(self):
        return asdict(self)


def configuration_path():
    # Match workspace_ops::pivan_app_support_home_dir, not Path.home's root quirk.
    home = os.environ.get("HOME")
    if not home or (home == "/var/root" and os.getuid() != 0):
        home = pwd.getpwuid(os.getuid()).pw_dir
    if not home or not Path(home).is_absolute():
        raise ValueError("Cleanup settings home unavailable; preserve resources")
    return Path(home) / "Library/Application Support/com.pivan.app/task-cleanup.json"


def validate(value):
    if (not isinstance(value, dict) or type(value.get("schemaVersion")) is not int
            or value["schemaVersion"] != 1 or type(value.get("revision")) is not int
            or not 0 <= value["revision"] <= 9007199254740991 or not isinstance(value.get("policy"), dict)
            or set(value["policy"]) != set(Policy().as_dict())):
        raise ValueError("Malformed or unsupported cleanup settings; preserve resources")
    return Policy(**value["policy"])


def load(path=None):
    path = configuration_path() if path is None else Path(path)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        # A dangling symlink is invalid, not absent configuration.
        if os.path.lexists(path):
            raise ValueError("Invalid cleanup settings path; preserve resources") from None
        return Policy()
    except OSError as exc:
        raise ValueError("Cannot read cleanup settings; preserve resources") from exc
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > 65536:
            raise ValueError("Invalid cleanup settings file; preserve resources")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(65537)
        if len(raw) > 65536:
            raise ValueError("Oversized cleanup settings; preserve resources")
        def unique(pairs):
            value = {}
            for key, item in pairs:
                if key in value:
                    raise ValueError("Duplicate cleanup settings field; preserve resources")
                value[key] = item
            return value
        return validate(json.loads(raw, object_pairs_hook=unique))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("Cannot decode cleanup settings; preserve resources") from exc
    finally:
        os.close(fd)
