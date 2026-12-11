import json
import os
import stat
import tempfile

RECORD_LIMIT = 16384
TASK_METADATA_LIMIT = 1048576
START_REQUEST_LIMIT = 262144


def read_record(path, *, limit=RECORD_LIMIT):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size > limit:
            raise ValueError(f"invalid successor record type/size (limit {limit} encoded bytes)")
        payload = stream.read(limit + 1)
        if len(payload) > limit:
            raise ValueError(f"successor record exceeds limit {limit} encoded bytes")
        return json.loads(payload.decode("utf-8"))


def publish(path, context, *, limit=RECORD_LIMIT):
    payload = json.dumps(context).encode("utf-8")
    if len(payload) > limit:
        raise ValueError(f"successor publication exceeds limit {limit} encoded bytes")
    fd, temporary = tempfile.mkstemp(prefix=".successor-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError:
            if read_record(path, limit=limit) != context:
                raise ValueError("successor record conflicts; inspect retained outcome before recovery")
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        os.unlink(temporary)


def read_object(path):
    record = json.loads(path.read_text())
    if not isinstance(record, dict):
        raise ValueError("not an object")
    return record
