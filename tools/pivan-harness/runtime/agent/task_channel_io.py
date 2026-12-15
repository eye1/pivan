import os


def channel_value(variable):
    return os.environ.get(variable)


def canonical_channel(channel):
    return channel.is_absolute() and channel.resolve(strict=True) == channel


def ready_producer_lock(channel, *, idle):
    from git_mutation_lock import BACKGROUND, COMMAND, READY, file_writer
    return file_writer(channel / "ready-producer.lock", READY, wait=BACKGROUND if idle else COMMAND)


def model_client_lock(channel):
    from git_mutation_lock import MODEL_CLIENT, immediate_lease
    return immediate_lease(channel / "models-client.lock", MODEL_CLIENT)


def request_count(channel):
    with os.scandir(channel) as entries:
        return sum(1 for entry in entries if entry.name.startswith("create-request-"))
