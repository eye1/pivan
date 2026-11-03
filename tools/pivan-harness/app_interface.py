"""Versioned application adapter. No agent command dispatch or arbitrary execution."""
from __future__ import annotations

import importlib.util
import io
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
from contextlib import nullcontext, redirect_stdout, redirect_stderr
from dataclasses import asdict
from pathlib import Path

from runtime_context import RUNTIME_ROOT, execution_environment

VERSION = 1
LIMIT = 1024 * 1024
OPERATIONS = {
    "workspace.validate": [],
    "task.ready-verify": [],
    "task.ready-inspect": [],
    "task.publication-reconcile": ["exact-task-publication"],
    "workspace.check-and-repair": ["generated-summaries"],
    "remote-ci.repair-inspect": [],
    "remote-ci.repair-create": ["exact-task-publication"],
    "remote-ci.repair-start": ["repair-start-commitment"],
    "remote-ci.observe": ["local-ci-evidence"],
    "remote-ci.execute-delegation": ["checked-pr-merge", "local-ci-evidence"],
    "remote-ci.merge-control": ["merge-delegation-control"],
    "remote-ci.merge-handoff": ["merge-delegation-control"],
    "summaries.regenerate": ["generated-summaries"],
    "processes.cleanup-safe": ["safe-stale-process-termination"],
    "storage.disposable-inventory": [],
    "retention.inspect": [],
    "retention.sweep": ["task-local-resource-deletion", "origin-branch-deletion"],
    "source-worktree.inspect": [],
    "source-worktree.remove": ["worktree-only-removal"],
    "source-worktree.inspect-destructive": [],
    "source-worktree.remove-destructive": ["destructive-worktree-only-removal"],
}
PAYLOAD_KEYS = {
    "retention.sweep": {"parentPid"},
    "source-worktree.inspect": {"parentPid", "checkout"},
    "source-worktree.remove": {"parentPid", "checkout", "expected"},
    "source-worktree.inspect-destructive": {"parentPid", "checkout"},
    "source-worktree.remove-destructive": {"parentPid", "checkout", "expected", "confirmation"},
    "task.ready-verify": {"taskPath"},
    "task.ready-inspect": {"taskPath"},
    "task.publication-reconcile": {"requestPath", "origin"},
    "remote-ci.repair-inspect": {"taskPath", "requestId"},
    "remote-ci.repair-create": {"taskPath", "requestId", "selection", "action"},
    "remote-ci.repair-start": {"taskPath", "key", "rpcSessionId", "sessionPath"},
    "summaries.regenerate": {"epic", "task"},
    "remote-ci.execute-delegation": {"taskPath", "requestId", "expectedHead", "expectedGeneration"},
    "remote-ci.merge-control": {"taskPath", "requestId", "action", "expectedHead", "baseBranch", "generation", "origin", "messageId"},
    "remote-ci.merge-handoff": {"taskPath", "requestId", "expectedHead", "baseBranch", "generation", "repository", "prNumber",
                                "rpcSessionId", "runId", "sessionPath", "taskIdentity", "submissionId", "pendingRefusal"},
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


def parent_owns_request(pid: int) -> bool:
    """Bounded ancestry proof tolerates Python launchers, not unrelated apps."""
    cursor = os.getppid()
    for _ in range(8):
        if cursor == pid:
            return True
        if cursor <= 1:
            return False
        try:
            result = subprocess.run(["ps", "-p", str(cursor), "-o", "ppid="],
                                    capture_output=True, text=True, timeout=2, check=False)
            if result.returncode or result.stderr.strip():
                return False
            cursor = int(result.stdout.strip())
        except (OSError, ValueError, subprocess.SubprocessError):
            return False
    return False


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
    expected = PAYLOAD_KEYS.get(operation, set())
    scoped = operation in ("retention.sweep", "retention.inspect") and isinstance(payload, dict) and set(payload) == expected | {"smokeScope"}
    if not isinstance(payload, dict) or (set(payload) != expected and not scoped):
        raise ContractError("invalid-request", "Unexpected or missing operation payload fields")
    if any(not isinstance(value, str) or not value or len(value) > (16000 if key == "selection" else 4096)
           for key, value in payload.items()):
        raise ContractError("invalid-request", "Operation identity fields must be bounded nonempty strings")
    if operation == "source-worktree.remove-destructive" and payload["confirmation"] != "discard-worktree":
        raise ContractError("invalid-request", "Explicit discard-worktree confirmation required")
    if (operation == "retention.sweep" or operation.startswith("source-worktree.")) and (not payload["parentPid"].isdigit()
            or int(payload["parentPid"]) <= 1 or not parent_owns_request(int(payload["parentPid"]))):
        raise ContractError("invalid-request", "Retention parent process identity changed; no automatic work after app exit")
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
    if operation in ("remote-ci.repair-inspect", "remote-ci.repair-create", "remote-ci.repair-start", "remote-ci.execute-delegation", "remote-ci.merge-control", "remote-ci.merge-handoff", "task.ready-verify", "task.ready-inspect"):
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


def execute(operation: str, workspace: Path, payload: dict, parent_stream=None) -> dict:
    if operation == "storage.disposable-inventory":
        return load_domain("agent/storage_disposable.py").inventory(workspace)
    if operation.startswith("source-worktree."):
        destructive = operation.endswith("-destructive")
        domain = load_domain("agent/source_worktree_destructive.py" if destructive else "agent/source_worktree_lifecycle.py")
        previous = signal.signal(signal.SIGTERM, domain.retention.cancel)
        try:
            intent = {"confirmation": payload.get("confirmation")} if destructive else {}
            return domain.execute(workspace, payload["checkout"], expected=payload.get("expected"),
                                  app_pid=int(payload["parentPid"]), parent_stream=parent_stream, **intent)
        finally:
            signal.signal(signal.SIGTERM, previous)
    if operation.startswith("retention."):
        domain = load_domain("agent/task_retention.py")
        previous = signal.signal(signal.SIGTERM, domain.cancel)
        try:
            scope = None
            if "smokeScope" in payload:
                from task_retention_smoke_scope import Scope
                scope = Scope(workspace, payload["smokeScope"])
            return domain.sweep(workspace, apply=operation == "retention.sweep",
                                app_pid=int(payload["parentPid"]) if operation == "retention.sweep" else None,
                                parent_stream=parent_stream, smoke_scope=scope)
        finally:
            signal.signal(signal.SIGTERM, previous)
    if operation == "task.publication-reconcile":
        domain = load_domain("agent/rh-create-task-stub.py")
        # stdout remains the app envelope; post-publication notification is stderr.
        with redirect_stdout(io.StringIO()):
            return domain.reconcile_pending(Path(payload["requestPath"]), publish=True, native_origin=payload["origin"])
    if operation == "task.ready-inspect":
        verifier = load_domain("agent/rh-task-ready.py")
        try:
            verifier.verify(Path(payload["taskPath"]), workspace)
        except ValueError as exc:
            return {"ready": False, "reason": str(exc)[:600]}
        return {"ready": True}
    if operation == "task.ready-verify":
        return {"digest": load_domain("agent/rh-task-ready.py").verify(Path(payload["taskPath"]), workspace)}
    if operation.startswith("workspace."):
        return validation_pipeline(workspace, operation == "workspace.check-and-repair")
    if operation in ("remote-ci.repair-inspect", "remote-ci.repair-create", "remote-ci.repair-start"):
        repair = load_domain("agent/remote_ci_repair_tasks.py")
        with redirect_stdout(io.StringIO()):
            if operation == "remote-ci.repair-start":
                return repair.begin_start(workspace, payload["key"], payload["taskPath"], payload["rpcSessionId"], payload["sessionPath"])
            if operation == "remote-ci.repair-inspect":
                return repair.inspect_failure(workspace, payload["taskPath"], payload["requestId"])
            return repair.create_task(workspace, payload["taskPath"], payload["requestId"], payload["selection"], payload["action"])
    if operation.startswith("remote-ci."):
        remote = load_domain("agent/rh-kanban-remote-ci.py")
        if operation == "remote-ci.observe":
            return remote.observe_workspace_result(workspace, allow_merge=False)
        path = Path(payload["taskPath"]).resolve() / "kanban.json"
        if operation == "remote-ci.merge-handoff":
            return remote.merge_handoff(path, payload)
        if operation == "remote-ci.merge-control":
            return remote.merge_control(path, payload["requestId"], payload["action"], payload["expectedHead"],
                                        payload["baseBranch"], int(payload["generation"]), payload["origin"],
                                        None if payload["messageId"] == "none" else payload["messageId"])
        return remote.observe_kanban(path, allow_merge=True, request_id=payload["requestId"],
                                    expected_head=payload["expectedHead"], expected_generation=int(payload["expectedGeneration"]))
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


def respond(request: object, version: str, parent_stream=None) -> dict:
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
                    # Explicit physical worktree removal has no task-catalog prerequisite.
                    if operation not in ("storage.disposable-inventory", "processes.cleanup-safe", "task.ready-verify", "task.ready-inspect",
                                         "source-worktree.inspect-destructive", "source-worktree.remove-destructive"):
                        sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
                        from task_ids import validate_workspace_ids
                        validate_workspace_ids(workspace)
                    envelope["effects"] = OPERATIONS[operation]
                    sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
                    from task_resource_fence import admission
                    # Directory-inode admission does not allocate files for probes.
                    owns_admission = operation == "retention.sweep" or operation.startswith("source-worktree.")
                    lease = nullcontext() if owns_admission else admission(workspace)
                    with lease:
                        result = (execute(operation, workspace, payload, parent_stream=parent_stream)
                                  if parent_stream is not None else execute(operation, workspace, payload))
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
        streaming = args == ["--parent-stream"]
        if args and not streaming:
            raise ValueError("app accepts one JSON request; only retention supports --parent-stream")
        raw = sys.stdin.readline(LIMIT + 1) if streaming else sys.stdin.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError("app request exceeds 1 MiB")
        request = json.loads(raw)
        if streaming and (not isinstance(request, dict) or request.get("operation") not in (
                "retention.sweep", "source-worktree.inspect", "source-worktree.remove",
                "source-worktree.inspect-destructive", "source-worktree.remove-destructive")):
            raise ValueError("parent stream is reserved for retention/worktree lifecycle operations")
        response = respond(request, version, parent_stream=sys.stdin.fileno() if streaming else None)
    except (ValueError, OSError) as exc:
        response = {"version": VERSION, "id": None, "operation": None, "ok": False,
                    "result": None, "effects": [], "error": {"category": "invalid-request", "message": str(exc), "nextAction": "Send a v1 app request"}}
    print(json.dumps(response, ensure_ascii=False))
    return 0 if response["ok"] else 1
