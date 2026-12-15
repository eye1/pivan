#!/usr/bin/env python3
"""Set or refine this guided Create session's temporary tab slug; does not publish or start a task."""
import argparse
import json
import os
from pathlib import Path
import stat
import sys
import time

from atomic_write import PersistedWriteError, write_atomic
from creator_slug import SLUG_ERROR, valid_slug
from git_mutation_lock import BACKGROUND, CREATOR_NAME, file_writer, lease_probe

LIMIT = 512
UNAVAILABLE = "Creator naming unavailable: use a fresh guided Create session with a compatible app and runtime."


def open_record(path):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    stream = os.fdopen(descriptor, "rb")
    if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
        stream.close()
        raise ValueError(UNAVAILABLE)
    return stream


def read_record(stream):
    data = stream.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError(UNAVAILABLE)
    return json.loads(data)


def identity(info):
    return info.st_dev, info.st_ino


def set_slug(slug):
    if not valid_slug(slug):
        raise ValueError(SLUG_ERROR)
    raw_channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not raw_channel:
        raise ValueError(UNAVAILABLE)
    channel = Path(raw_channel)
    if not channel.is_absolute() or channel.resolve(strict=True) != channel or not channel.name.startswith("origin-"):
        raise ValueError(UNAVAILABLE)
    info = channel.lstat()
    if not stat.S_ISDIR(info.st_mode):
        raise ValueError(UNAVAILABLE)
    channel_id = identity(info)
    capability = channel / "creator-name-capability.json"
    with lease_probe(capability) as (lease, active):
        raw = os.pread(lease, LIMIT + 1, 0)
        if len(raw) > LIMIT:
            raise ValueError(UNAVAILABLE)
        context = json.loads(raw)
        if (not isinstance(context, dict) or set(context) != {"creatorName", "origin", "expiresAt"}
                or type(context["creatorName"]) is not int or context["creatorName"] != 1
                or context["origin"] != channel.name or type(context["expiresAt"]) is not int):
            raise ValueError(UNAVAILABLE)

        def require_live():
            if (identity(channel.lstat()) != channel_id or os.pread(lease, LIMIT + 1, 0) != raw
                    or not active() or time.time() >= context["expiresAt"]):
                raise ValueError(UNAVAILABLE)

        require_live()
        path = channel / "creator-name.json"
        record = {"schemaVersion": 1, "origin": channel.name, "slug": slug}
        with file_writer(channel / "creator-name-writer.lock", CREATOR_NAME, wait=BACKGROUND, mode=0o600) as verify:
            def check_live():
                verify()
                require_live()

            check_live()
            try:
                with open_record(path) as previous:
                    if read_record(previous) == record:
                        return
            except (FileNotFoundError, ValueError, RecursionError):
                pass
            write_atomic(path, json.dumps(record, separators=(",", ":")), before_publish=check_live)


def main():
    parser = argparse.ArgumentParser(prog="pivan-harness task-create-name", description=__doc__)
    parser.add_argument("--slug", required=True, help="1–64 lowercase letters or digits separated by optional single hyphens")
    args = parser.parse_args()
    try:
        set_slug(args.slug)
    except PersistedWriteError:
        print("Creator name update may have been sent; check the session tab.", file=sys.stderr)
        return 1
    except (OSError, RuntimeError, UnicodeError, json.JSONDecodeError):
        print(UNAVAILABLE, file=sys.stderr)
        return 1
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
