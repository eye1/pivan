"""Creation-owned initialization; never migration, readiness or execution consent.

The stub publication transaction owns these new files. No existing-task entrypoint
calls this writer; explicit adoption remains terminal_readiness.activate.
"""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import uuid

CAPABILITY = {
    "protocol": "pivan-terminal-readiness", "version": 1,
    "consumers": ["terminal-verifier/1", "task-finalizer/1", "delegated-merge/1", "app-handoff/1"],
}
DESCRIPTOR = {"schemaVersion": 1, "initialization": 1, "consumerCapability": CAPABILITY}
ENVIRONMENT = "PIVAN_TERMINAL_READINESS_CAPABILITY"


def check_runtime(runtime):
    """Exact packaged producer/consumer handshake; no version-number inference."""
    def parse(raw):
        def unique(pairs):
            result = {}
            for key, value in pairs:
                if key in result:
                    raise ValueError("duplicate capability field")
                result[key] = value
            return result
        if len(raw) > 4096:
            raise ValueError("oversized capability")
        return json.loads(raw, object_pairs_hook=unique)

    def exact(actual, expected):
        # JSON distinguishes booleans from integer versions; Python equality does not.
        return json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)

    try:
        path = Path(runtime) / "terminal-evidence-protocol.json"
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 4096:
            raise ValueError("missing, unsafe or oversized descriptor")
        descriptor = parse(path.read_text())
        if not exact(descriptor, DESCRIPTOR):
            raise ValueError("unsupported descriptor")
        supplied = os.environ.get(ENVIRONMENT)
        if supplied is not None:
            if not exact(parse(supplied), CAPABILITY):
                raise ValueError("incompatible app consumer capability")
        elif os.environ.get("PIVAN_TASK_CREATED_CHANNEL"):
            raise ValueError("app creation channel has no structured consumer handshake")
    except (OSError, ValueError) as error:
        raise ValueError(
            "Structured task creation unavailable: select matching app/harness readers and writers; "
            "do not downgrade to legacy creation or remove selected records. " + str(error)
        ) from error


def initialize_new_task(workspace, task):
    """Only for the reservation owner's unpublished new directory.

    Empty source/declaration lists mean unknown requirements, not non-applicability.
    The canonical assessor reports them incomplete until session-authored evidence
    is recorded. No Kanban, scheduler, receipt or successful result is invented.
    """
    payload = {
        "schemaVersion": 1, "mode": "draft", "workspace": str(workspace),
        "task": str(task.relative_to(workspace)), "declarationId": uuid.uuid4().hex,
        "revision": 1, "sources": [], "declarations": [], "receipts": [],
        "operational": {"version": 1, "facts": [], "authorities": [], "pullRequests": [], "hosted": []},
        "recordedAt": datetime.now(timezone.utc).isoformat(), "observations": {},
    }
    selector = {**CAPABILITY, "mode": "structured", "workspace": str(workspace), "task": payload["task"]}
    paths = [task / "terminal-evidence.json", task / "terminal-readiness.json"]
    if any(path.exists() or path.is_symlink() for path in paths):
        raise ValueError("Creation initialization cannot overwrite existing evidence or mode; use explicit adoption.")
    for path, value in zip(paths, [payload, selector]):
        # A failure remains inside the unpublished reservation's existing rollback
        # boundary. Exclusive creation protects unexpected concurrent input.
        with path.open("x") as stream:
            json.dump(value, stream, indent=2)
            stream.write("\n")
    return selector
