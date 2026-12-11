from pathlib import Path

from task_channel_records import read_record
from task_create_input import LIMIT, LocalError

MAX_ORIGINS = 16
RECORD_ERRORS = (OSError, ValueError, KeyError, TypeError, RecursionError)


def origins(channel):
    chain = [channel]
    while True:
        try:
            marker_path = chain[-1] / "create-revoked.json"
            if not marker_path.exists():
                return chain, False
            marker = read_record(marker_path, limit=LIMIT)
            if not isinstance(marker, dict) or marker.get("revoked") is not True:
                raise ValueError()
        except RECORD_ERRORS:
            raise LocalError("Local creator revocation read failed; inspect app/runtime compatibility. No request published by this invocation.") from None
        successor = marker.get("successor")
        if successor is None:
            return chain, True
        try:
            following = Path(successor)
            valid = (isinstance(successor, str) and following.is_absolute() and following.resolve(strict=True) == following
                     and following.parent == channel.parent and following.name.startswith("session-")
                     and following not in chain and len(chain) < MAX_ORIGINS)
        except (OSError, ValueError, RuntimeError, TypeError):
            valid = False
        if not valid:
            raise LocalError("Invalid fresh creator capability link; use manual Create. No request published by this invocation.")
        chain.append(following)
