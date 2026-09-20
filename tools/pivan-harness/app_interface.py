"""Versioned application adapter. No agent command dispatch or arbitrary execution."""
from __future__ import annotations

import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
from contextlib import redirect_stdout, redirect_stderr
from dataclasses import asdict
from pathlib import Path

from runtime_context import RUNTIME_ROOT, execution_environment

VERSION = 1
LIMIT = 1024 * 1024
OPERATIONS = {
    "workspace.validate": [],
    "task.ready-verify": [],
    "workspace.check-and-repair": ["generated-summaries"],
    "remote-ci.observe": ["local-ci-evidence"],
    "remote-ci.execute-delegation": ["checked-pr-merge", "local-ci-evidence"],
    "summaries.regenerate": ["generated-summaries"],
    "processes.cleanup-safe": ["safe-stale-process-termination"],
}
PAYLOAD_KEYS = {
    "task.ready-verify": {"taskPath"},
    "summaries.regenerate": {"epic", "task"},
    "remote-ci.execute-delegation": {"taskPath", "requestId", "expectedHead"},
}


class ContractError(ValueError):
    def __init__(self, category: str, message: str):
        super().__init__(message)
        self.category = category


def load_domain(relative: str):
    path = RUNTIME_ROOT / relative
    sys.path.insert(0, str(path.parent))
    name = "pivan_app_" + path.stem.replace("-", "_")
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ContractError("unavailable", "Packaged operation missing; reinstall compatible Pivan.pkg")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def validate_request(request: object) -> tuple[str, Path | None, dict]:
    if not isinstance(request, dict) or set(request) != {"version", "id", "operation", "workspace", "payload"}:
        raise ContractError("invalid-request", "Expected only version, id, operation, workspace, payload")
    if type(request["version"]) is not int or request["version"] != VERSION:
        raise ContractError("incompatible", "App contract v1 required; install a compatible app/runtime pair")
    if not isinstance(request["id"], str) or not 0 < len(request["id"]) <= 200:
        raise ContractError("invalid-request", "A bounded nonempty correlation id is required")
    operation = request["operation"]
    if not isinstance(operation, str) or operation not in {*OPERATIONS, "capabilities"}:
        raise ContractError("invalid-request", "Unsupported app operation; arbitrary commands are not accepted")
    payload = request["payload"]
    if not isinstance(payload, dict) or set(payload) != PAYLOAD_KEYS.get(operation, set()):
        raise ContractError("invalid-request", "Unexpected or missing operation payload fields")
    if any(not isinstance(value, str) or not value or len(value) > 4096 for value in payload.values()):
        raise ContractError("invalid-request", "Operation identity fields must be bounded nonempty strings")
    if operation == "capabilities":
        return operation, None, payload
    raw = request["workspace"]
    if not isinstance(raw, str) or not Path(raw).is_absolute():
        raise ContractError("invalid-request", "An exact absolute workspace root is required")
    workspace = Path(raw).resolve()
    if not ((workspace / "AGENTS.md").is_file() and (workspace / "README.md").is_file() and (workspace / "epics").is_dir()):
        raise ContractError("invalid-request", "Invalid selected workspace (requires AGENTS.md, README.md, epics/)")
    if operation == "summaries.regenerate":
        if not re.fullmatch(r"E[0-9]{4}-[A-Za-z0-9_-]+", payload["epic"]) or not re.fullmatch(r"T(?!0000)[0-9]{4}", payload["task"]):
            raise ContractError("invalid-request", "Invalid epic/task identity")
        epic = workspace / "epics" / payload["epic"]
        if not epic.is_dir() or epic.resolve().parent != workspace / "epics":
            raise ContractError("invalid-request", "Epic is outside the selected workspace or missing")
    if operation in ("remote-ci.execute-delegation", "task.ready-verify"):
        task = Path(payload["taskPath"])
        if not task.is_absolute() or task.resolve().parent.parent != workspace / "epics":
            raise ContractError("invalid-request", "Task must belong to the selected workspace")
        if not re.fullmatch(r"T(?!0000)[0-9]{4}-.+", task.name):
            raise ContractError("invalid-request", "Invalid task identity")
    return operation, workspace, payload


def validation_pipeline(workspace: Path, repair: bool) -> dict:
    # This packaged pipeline is shared with the legacy CLI, not an app-controlled
    # command/argument escape hatch. Its existing repair and noise rules are kept.
    command = ["/bin/bash", str(RUNTIME_ROOT / "ci/validate-harness.sh"),
               "--repair-generated-progress", "--local-check-noise-policy"] if repair else [
                   sys.executable, str(RUNTIME_ROOT / "agent/rh-validate-harness.py")]
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        completed = subprocess.run(command, cwd=workspace, stdout=out, stderr=err, check=False)
        def tail(handle):
            size = handle.tell()
            handle.seek(max(0, size - 12000))
            return handle.read().decode("utf-8", errors="replace")
        return {"exitCode": completed.returncode, "stdout": tail(out), "stderr": tail(err)}


def execute(operation: str, workspace: Path, payload: dict) -> dict:
    if operation == "task.ready-verify":
        return {"digest": load_domain("agent/rh-task-ready.py").verify(Path(payload["taskPath"]), workspace)}
    if operation.startswith("workspace."):
        return validation_pipeline(workspace, operation == "workspace.check-and-repair")
    if operation.startswith("remote-ci."):
        remote = load_domain("agent/rh-kanban-remote-ci.py")
        if operation == "remote-ci.observe":
            return remote.observe_workspace_result(workspace, allow_merge=False)
        path = Path(payload["taskPath"]).resolve() / "kanban.json"
        return remote.observe_kanban(path, request_id=payload["requestId"], expected_head=payload["expectedHead"])
    if operation == "summaries.regenerate":
        domain = load_domain("agent/rh-sync-progress.py")
        out, err = io.StringIO(), io.StringIO()
        code = 0
        with redirect_stdout(out), redirect_stderr(err):
            try:
                domain.sync_progress(payload["epic"], payload["task"])
            except SystemExit as exc:
                code = exc.code if isinstance(exc.code, int) else 1
        return {"exitCode": code, "stdout": out.getvalue()[-12000:], "stderr": err.getvalue()[-12000:]}
    domain = load_domain("hygiene/rh-dev-process-audit.py")
    groups, errors = domain.build_audit()
    applied = domain.apply_safe_only(groups, term_timeout=2.0)
    return {"errors": errors, "groups": [asdict(group) for group in groups], "apply": asdict(applied)}


def respond(request: object, version: str) -> dict:
    envelope = {"version": VERSION, "id": request.get("id") if isinstance(request, dict) else None,
                "operation": request.get("operation") if isinstance(request, dict) else None,
                "ok": False, "result": None, "effects": [], "error": None}
    try:
        operation, workspace, payload = validate_request(request)
        if operation == "capabilities":
            result = {"version": VERSION, "operations": list(OPERATIONS)}
        else:
            assert workspace is not None
            # Each app invocation is one process. Save/restore for embedding/tests.
            previous_env, previous_cwd = os.environ.copy(), Path.cwd()
            try:
                with execution_environment(workspace, version) as env:
                    # App Check owns the entire explicitly selected local scope;
                    # agent/CI change selectors are not part of this contract.
                    for key in ("CHANGED_EPICS", "CHANGED_DIRS", "GITHUB_ACTIONS"):
                        env.pop(key, None)
                    os.environ.clear()
                    os.environ.update(env)
                    os.chdir(workspace)
                    if operation not in ("processes.cleanup-safe", "task.ready-verify"):
                        sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
                        from task_ids import validate_workspace_ids
                        validate_workspace_ids(workspace)
                    envelope["effects"] = OPERATIONS[operation]
                    result = execute(operation, workspace, payload)
            finally:
                os.environ.clear()
                os.environ.update(previous_env)
                os.chdir(previous_cwd)
        envelope.update(ok=True, result=result)
    except ContractError as exc:
        envelope["error"] = {"category": exc.category, "message": str(exc), "nextAction": "Repair request or install a compatible app/runtime pair; no agent fallback"}
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, SystemExit) as exc:
        envelope["error"] = {"category": "conflict" if "concurrent" in str(exc) else "failed",
                             "message": str(exc)[-12000:], "nextAction": "Reconcile persisted and authoritative state before retrying mutation"}
    return envelope


def main(args: list[str], version: str) -> int:
    request = None
    try:
        if args:
            raise ValueError("app accepts only one JSON request on stdin")
        raw = sys.stdin.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError("app request exceeds 1 MiB")
        request = json.loads(raw)
        response = respond(request, version)
    except (ValueError, OSError) as exc:
        response = {"version": VERSION, "id": None, "operation": None, "ok": False,
                    "result": None, "effects": [], "error": {"category": "invalid-request", "message": str(exc), "nextAction": "Send a v1 app request"}}
    print(json.dumps(response, ensure_ascii=False))
    return 0 if response["ok"] else 1
