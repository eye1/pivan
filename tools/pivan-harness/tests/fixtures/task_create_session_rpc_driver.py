#!/usr/bin/env python3
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid
from task_ready_rpc_driver import run, prepare_ready, create_tickets, append, rough_idea, REPO

pending_prompt = None
awaiting_launch_answers = False


def assistant(emit, session, text):
    message = {"role": "assistant", "content": [{"type": "text", "text": text}], "api": "openai-responses", "provider": "fixture", "model": "smoke", "stopReason": "stop", "timestamp": int(time.time() * 1000), "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}}
    emit({"type": "message_end", "message": message})
    append(session, {"type": "message", "id": uuid.uuid4().hex, "parentId": None, "message": message})


def name_creator(workspace, root, slug):
    result = subprocess.run(["pivan-harness", "task-create-name", "--slug", slug],
                            cwd=workspace, capture_output=True, text=True, timeout=5)
    append(root / "creator-names.jsonl", {"slug": slug, "returncode": result.returncode, "error": result.stderr})
    if result.returncode:
        raise RuntimeError("fixture self-naming helper refused; see creator-names.jsonl")


def handle(workspace, root, message, emit, session, model, thinking):
    global pending_prompt, awaiting_launch_answers
    if session.name.startswith("kanban__"):
        append(root / "implementation.jsonl", {"session": str(session), "model": model["id"], "thinking": thinking})
        return
    if message == "discover models":
        result = subprocess.run(["pivan-harness", "models"], cwd=workspace,
                                capture_output=True, text=True, timeout=45)
        outcome = json.loads(result.stdout)
        entry = {"outcome": outcome, "returncode": result.returncode}
        if outcome.get("models"):
            first = outcome["models"][0]
            target = workspace / "epics/E9999-test-epic/T9999-model-smoke"
            start = subprocess.run(["pivan-harness", "task-start", str(target), "--model", first["ref"]],
                                   cwd=workspace, capture_output=True, text=True, timeout=5)
            entry["startValidation"] = json.loads(start.stdout)
            create = subprocess.run(["pivan-harness", "task-create-session", "--input", "-",
                                     "--observe", "--request-id", uuid.uuid4().hex], cwd=workspace,
                                    input=json.dumps({"epicId": "E9999", "idea": "Model smoke",
                                                      "planningOverrides": {"model": {key: first[key] for key in ("provider", "id")}}}),
                                    capture_output=True, text=True, timeout=5)
            entry["createValidation"] = json.loads(create.stdout)
        append(root / "model-discovery.jsonl", entry)
        assistant(emit, session, "Model discovery " + outcome["status"] + ".")
        return
    if message == "launch questionnaire":
        result = subprocess.run(["pivan-harness", "task-create-session", "--questionnaire"], cwd=workspace,
                                capture_output=True, text=True, timeout=45, check=True)
        block = json.loads(result.stdout)
        append(root / "launch-questionnaire.jsonl", {"block": block, "stderr": result.stderr})
        awaiting_launch_answers = True
        assistant(emit, session, "```json\n" + result.stdout.rstrip() + "\n```")
        return
    launch_ref = None
    if message.startswith("Questionnaire answers:") and awaiting_launch_answers:
        answers = set(message.splitlines()[1:])
        launch_ref = "fixture/worker"
        if not {f"- Planning model (planningModel): user selected: worker [{launch_ref}]",
                "- Implementation model (implementationModel): user selected: App default [app-default]",
                "- Autostart implementation (autostart): user selected: No [no]"} <= answers:
            raise RuntimeError("fixture expects worker, App default, and No in the launch questionnaire")
        awaiting_launch_answers = False
    if message.startswith("delegate ") or launch_ref:
        scenario = "launch-ref" if launch_ref else message.split(" ", 1)[1].strip()
        if scenario == "replay":
            saved = json.loads((root / "last-create-request.json").read_text())
        else:
            epic = {"negative": "E1111", "folder": "E9999-test-epic", "folder-typo": "E9999-typo"}.get(scenario, "E9999")
            value = {"epicId": epic, "idea": "Delegated creator smoke " + scenario}
            if scenario == "hint":
                value["slug"] = "billing-r2"
            elif scenario == "invalid-slug":
                value["slug"] = "INVALID_HINT"
            if scenario == "overrides":
                value.update(autostartImplementation=True, planningOverrides={"model": {"provider": "fixture", "id": "smoke"}, "thinkingLevel": "high"}, implementationOverrides={"model": {"provider": "fixture", "id": "worker"}, "thinkingLevel": "off"})
            if launch_ref:
                value.update(autostartImplementation=False, planningOverrides={"model": launch_ref})
            saved = {"id": uuid.uuid4().hex, "input": value}
            (root / "last-create-request.json").write_text(json.dumps(saved))
        path = root / ("create-input-" + saved["id"] + ".json")
        path.write_text(json.dumps(saved["input"]))
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), "task-create-session", "--input", str(path), "--request-id", saved["id"]], cwd=workspace, env=os.environ.copy(), text=True, capture_output=True, timeout=25)
        outcome = json.loads(result.stdout)
        inherited = Path(os.environ.get("PIVAN_TASK_START_CHANNEL", "/nonexistent"))
        append(root / "creator-requests.jsonl", {"scenario": scenario, "requestId": saved["id"], "outcome": outcome, "returncode": result.returncode,
                                                  "inheritedOrigin": (inherited / ("create-request-" + saved["id"] + ".json")).exists(),
                                                  "inheritedRevoked": (inherited / "create-revoked.json").exists()})
        assistant(emit, session, "Creator request " + outcome["status"] + ". No ticket publication is implied.")
        return
    if ("Operator's rough idea:" in message or
            "### Operator additions — rough idea from creation dialog\n\n" in message):
        pending_prompt = message
        slug_hint = next((line for line in message.splitlines() if line.startswith("Proposed slug (caller hint, refinable): ")), None)
        append(root / "creators.jsonl", {"session": str(session), "model": model["id"], "provider": model.get("provider"), "thinking": thinking, "autostart": "Autostart implementation — captured" in message, "slugHint": slug_hint})
        if "Delegated creator smoke self-name" in rough_idea(message):
            if "pivan-harness task-create-name --slug <slug>" not in message:
                raise RuntimeError("fixture creator did not receive the self-naming rule")
            name_creator(workspace, root, "temporary-billing")
        questionnaire = {"type": "pivan-questionnaire", "questions": [{"id": "scope", "label": "Delegated creator", "prompt": "Confirm the disposable integration ticket?", "options": [{"value": "yes", "label": "Create fixture ticket"}], "allowOther": False}]}
        assistant(emit, session, "Background guided creator is ready.\n\n~~~json\n" + json.dumps(questionnaire) + "\n~~~")
        return
    if message.startswith("Questionnaire answers:") and pending_prompt:
        create_tickets(workspace, root, pending_prompt)
        pending_prompt = None
        assistant(emit, session, "Disposable ticket finalized through the canonical publication helper.")
        return
    if message == "late name" and "PIVAN_TASK_CREATED_CHANNEL" in os.environ:
        name_creator(workspace, root, "late-name")
        assistant(emit, session, "Late naming record sent by the fixture.")
        return
    assistant(emit, session, "Caller ready. Send launch questionnaire, delegate defaults, delegate folder, delegate folder-typo, delegate hint, delegate invalid-slug, delegate self-name, delegate overrides, delegate replay or delegate negative.")


def launch_fixture_receipt(run):
    receipt = json.loads((run / "receipt.json").read_text())
    if receipt.get("status") != "ready" or receipt.get("rpcFixture") != "task-create-session" or receipt.get("runDir") != str(run):
        raise ValueError("Launch questionnaire setup requires the ready task-create-session smoke run directory")
    return receipt


def prepare_launch_catalog(run):
    from remote_ci_repair_app import prepare_model_catalog

    _, bucket = model_history_fixture(run)
    bucket.mkdir(parents=True, exist_ok=True)
    prepare_model_catalog(run, additional_ids=("worker-2", "old", "foreign", "unused"))


def model_history_fixture(run):
    receipt = launch_fixture_receipt(run)
    workspace = Path(receipt["workspace"]).resolve(strict=True)
    home = run / "home"
    encoded = str(workspace).lstrip("/").replace("/", "-").replace("\\", "-").replace(":", "-")
    bucket = home / ".pi" / "agent" / "sessions" / f"--{encoded}--"
    if receipt.get("home") != str(home) or bucket.resolve() != bucket:
        raise ValueError("Launch fixture history must stay in the disposable home")
    return workspace, bucket


def seed_model_history(run):
    workspace, bucket = model_history_fixture(run)
    now = time.time_ns() // 1_000_000
    old = now - 20 * 24 * 60 * 60 * 1000
    for name, cwd, turns in (
        ("recent-fixture", workspace, [("worker", now), ("old", old), ("removed", now)]),
        ("foreign-fixture", workspace.with_name("other-workspace"), [("foreign", now)]),
    ):
        header = {"type": "session", "version": 3, "id": uuid.uuid4().hex, "cwd": str(cwd),
                  "timestamp": datetime.fromtimestamp(old / 1000, timezone.utc).isoformat()}
        with (bucket / f"{name}.jsonl").open("x") as stream:
            stream.write(json.dumps(header) + "\n")
            for model, stamp in turns:
                message = {"role": "assistant", "provider": "fixture", "model": model, "timestamp": stamp, "stopReason": "stop"}
                stream.write(json.dumps({"type": "message", "id": uuid.uuid4().hex, "parentId": None, "message": message}) + "\n")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare_ready(Path(sys.argv[2]).resolve())
    elif len(sys.argv) == 3 and sys.argv[1] == "--prepare-catalog":
        prepare_launch_catalog(Path(sys.argv[2]).resolve(strict=True))
    elif len(sys.argv) == 3 and sys.argv[1] == "--seed-model-history":
        seed_model_history(Path(sys.argv[2]).resolve(strict=True))
    elif "--version" in sys.argv:
        print("0.87.1")
    else:
        run(handle)
