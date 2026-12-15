from contextlib import contextmanager
import fcntl
import os
import stat


def channel_value(variable):
    return os.environ.get(variable)


def canonical_channel(channel):
    return channel.is_absolute() and channel.resolve(strict=True) == channel


def ready_producer_lock(channel, *, idle):
    from git_mutation_lock import BACKGROUND, COMMAND, READY, file_writer
    return file_writer(channel / "ready-producer.lock", READY, wait=BACKGROUND if idle else COMMAND)


@contextmanager
def model_client_lock(channel):
    fd = os.open(channel / "models-client.lock", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError("invalid model client lock")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
        else:
            yield True
    finally:
        os.close(fd)


def request_count(channel):
    with os.scandir(channel) as entries:
        return sum(1 for entry in entries if entry.name.startswith("create-request-"))
