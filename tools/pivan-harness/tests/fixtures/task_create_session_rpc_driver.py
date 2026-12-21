#!/usr/bin/env python3
from datetime import datetime, timedelta, timezone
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


def watch_smoke(workspace, root, message, emit, session):
    if not (root / "session-watch-smoke").is_file():
        return False
    if message.startswith("[Pivan session delivery]\n"):
        append(root / "watch-deliveries.jsonl", {"session": str(session), "prompt": message})
        assistant(emit, session, "Received session input.")
        return True
    if not message.startswith("watch "):
        return False
    command, _, target = message.removeprefix("watch ").partition(" ")
    if command == "hold":
        append(root / "watch-held.jsonl", {"session": str(session)})
        deadline = time.monotonic() + 40
        while time.monotonic() < deadline and not (root / "release-watch").exists():
            time.sleep(0.1)
        assistant(emit, session, "Busy smoke turn released.")
    elif command == "settle":
        assistant(emit, session, target)
    else:
        args = {"subscribe": ["task-subscribe", target], "list": ["task-subscriptions"],
                "unsubscribe": ["task-unsubscribe", target], "message": ["task-message", target, "--stdin"]}[command]
        result = subprocess.run(["pivan-harness", *args], cwd=workspace, input="Follow the agreed fixture plan.",
                                capture_output=True, text=True, timeout=15)
        append(root / "watch-commands.jsonl", {"session": str(session), "command": command, "result": json.loads(result.stdout), "exit": result.returncode})
        assistant(emit, session, "Task session command recorded.")
    return True


def handle(workspace, root, message, emit, session, model, thinking):
    global pending_prompt, awaiting_launch_answers
    if watch_smoke(workspace, root, message, emit, session):
        return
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
    launch_autostart = False
    launch_implementation = None
    if message.startswith("Questionnaire answers:") and awaiting_launch_answers:
        answers = set(message.splitlines()[1:])
        launch_ref = "fixture/worker"
        planning = f"- Planning model (planningModel): user selected: worker [{launch_ref}]"
        if planning not in answers:
            raise RuntimeError("fixture expects the worker planning model in the launch questionnaire")
        start = "- Start implementation (implementation): user selected: "
        if start + "Don't start [no-start]" in answers:
            launch_autostart = False
        elif start + "worker [fixture/worker]" in answers:
            launch_autostart = True
            launch_implementation = {"provider": "fixture", "id": "worker"}
        else:
            raise RuntimeError("fixture expects Don't start or the worker model in the combined start question")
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
            if scenario in {"brief", "no-brief"}:
                value["slug"] = f"billing-{scenario}"
                value["idea"] = (
                    "Improve the **billing overview** without changing exports.\n\n"
                    + "Keep <billing> and `status` literal. " * 9 + "\n\n"
                    + "\n\n".join(f"{n}. Keep the existing invoice filters and explain what changed for the operator." for n in range(1, 21))
                    + "\n\nKeep the final confirmation visible. " + "LongUnbrokenReference" * 8
                )
                if scenario == "brief":
                    value["brief"] = "Make pending invoices easier to scan."
            elif scenario == "invalid-slug":
                value["slug"] = "INVALID_HINT"
            if scenario == "overrides":
                value.update(autostartImplementation=True, planningOverrides={"model": {"provider": "fixture", "id": "smoke"}, "thinkingLevel": "high"}, implementationOverrides={"model": {"provider": "fixture", "id": "worker"}, "thinkingLevel": "off"})
            if launch_ref:
                value.update(autostartImplementation=launch_autostart, planningOverrides={"model": launch_ref})
                if launch_implementation:
                    value["implementationOverrides"] = {"model": launch_implementation}
            saved = {"id": uuid.uuid4().hex, "input": value}
            (root / "last-create-request.json").write_text(json.dumps(saved))
        path = root / ("create-input-" + saved["id"] + ".json")
        path.write_text(json.dumps(saved["input"]))
        opt_out = ["--no-subscribe"] if scenario == "watch-opt-out" else []
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), "task-create-session", "--input", str(path), "--request-id", saved["id"], *opt_out], cwd=workspace, env=os.environ.copy(), text=True, capture_output=True, timeout=25)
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

    launch_fixture_receipt(run)
    prepare_model_catalog(run, additional_ids=("worker-2", "old", "unused"))


def seed_task_models(run):
    from harness_kit import build_task

    workspace = Path(launch_fixture_receipt(run)["workspace"]).resolve(strict=True)
    if not (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke"):
        raise ValueError("Task model setup requires the disposable workspace")
    now = datetime.now(timezone.utc)
    for number, (model, age) in enumerate((("worker", 1), ("old", 20), ("removed", 1)), 90):
        task = workspace / "epics/E9999-test-epic" / f"T{number:04d}-{model}"
        if task.exists():
            raise ValueError("Task model fixture already exists")
        created_at = (now - timedelta(days=age)).strftime("%Y-%m-%dT%H:%M:%SZ")
        build_task(task, title=f"Task model fixture: {model}", created_at=created_at,
                   metadata={"plannerModel": f"fixture/{model}"})


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare_ready(Path(sys.argv[2]).resolve())
    elif len(sys.argv) == 3 and sys.argv[1] == "--prepare-catalog":
        prepare_launch_catalog(Path(sys.argv[2]).resolve(strict=True))
    elif len(sys.argv) == 3 and sys.argv[1] == "--seed-task-models":
        seed_task_models(Path(sys.argv[2]).resolve(strict=True))
    elif "--version" in sys.argv:
        print("0.87.1")
    else:
        run(handle)
