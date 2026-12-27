import os
from pathlib import Path

from task_channel_records import read_record


def duty_setting():
    try:
        record = read_record(Path.home() / "Library/Application Support/com.pivan.app/duty.json")
    except FileNotFoundError:
        return True
    except (OSError, ValueError, RuntimeError):
        return None
    if not isinstance(record, dict) or record.get("schemaVersion") != 1 or type(record.get("on")) is not bool:
        return None
    return record["on"]


def channel_value(variable):
    return os.environ.get(variable)


def canonical_channel(channel):
    return channel.is_absolute() and channel.resolve(strict=True) == channel


def model_client_lock(channel):
    from git_mutation_lock import MODEL_CLIENT, immediate_lease
    return immediate_lease(channel / "models-client.lock", MODEL_CLIENT)


def request_count(channel):
    with os.scandir(channel) as entries:
        return sum(1 for entry in entries if entry.name.startswith("create-request-"))
