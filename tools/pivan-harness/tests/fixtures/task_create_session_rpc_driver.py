#!/usr/bin/env python3
"""Disposable helper → native → background creator → questionnaire/publication smoke.

Only Pi/provider transport is substituted. Never writes channel records or launches
creators/workers itself. The real packaged helper and normal guided dispatcher do it.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid
from task_ready_rpc_driver import run, prepare_ready, create_tickets, append, REPO

pending_prompt = None


def assistant(emit, session, text):
    message = {"role": "assistant", "content": [{"type": "text", "text": text}], "api": "openai-responses", "provider": "fixture", "model": "smoke", "stopReason": "stop", "timestamp": int(time.time() * 1000), "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}}
    emit({"type": "message_end", "message": message})
    append(session, {"type": "message", "id": uuid.uuid4().hex, "parentId": None, "message": message})


def handle(workspace, root, message, emit, session, model, thinking):
    global pending_prompt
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
            # No Start authority: a syntactically valid ref reaches the consent guard.
            target = workspace / "epics/E9999-test-epic/T9999-model-smoke"
            start = subprocess.run(["pivan-harness", "task-start", str(target), "--model", first["ref"]],
                                   cwd=workspace, capture_output=True, text=True, timeout=5)
            entry["startValidation"] = json.loads(start.stdout)
            # Observe a never-submitted ID: the real helper validates the overrides
            # before looking for a retained record, without launching a creator.
            create = subprocess.run(["pivan-harness", "task-create-session", "--input", "-",
                                     "--observe", "--request-id", uuid.uuid4().hex], cwd=workspace,
                                    input=json.dumps({"epicId": "E9999", "idea": "Model smoke",
                                                      "planningOverrides": {"model": {key: first[key] for key in ("provider", "id")}}}),
                                    capture_output=True, text=True, timeout=5)
            entry["createValidation"] = json.loads(create.stdout)
        append(root / "model-discovery.jsonl", entry)
        assistant(emit, session, "Model discovery " + outcome["status"] + ".")
        return
    if message.startswith("delegate "):
        scenario = message.split(" ", 1)[1].strip()
        if scenario == "replay":
            saved = json.loads((root / "last-create-request.json").read_text())
        else:
            value = {"epicId": "E1111" if scenario == "negative" else "E9999", "idea": "Delegated creator smoke " + scenario}
            if scenario == "overrides":
                value.update(autostartImplementation=True, planningOverrides={"model": {"provider": "fixture", "id": "smoke"}, "thinkingLevel": "high"}, implementationOverrides={"model": {"provider": "fixture", "id": "worker"}, "thinkingLevel": "off"})
            saved = {"id": uuid.uuid4().hex, "input": value}
            (root / "last-create-request.json").write_text(json.dumps(saved))
        path = root / ("create-input-" + saved["id"] + ".json")
        path.write_text(json.dumps(saved["input"]))
        result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), "task-create-session", "--input", str(path), "--request-id", saved["id"]], cwd=workspace, env=os.environ.copy(), text=True, capture_output=True, timeout=25)
        outcome = json.loads(result.stdout)
        # Which origin holds the request: the inherited (pre-identity-change) channel or a fresh one.
        inherited = Path(os.environ.get("PIVAN_TASK_START_CHANNEL", "/nonexistent"))
        append(root / "creator-requests.jsonl", {"scenario": scenario, "requestId": saved["id"], "outcome": outcome, "returncode": result.returncode,
                                                  "inheritedOrigin": (inherited / ("create-request-" + saved["id"] + ".json")).exists(),
                                                  "inheritedRevoked": (inherited / "create-revoked.json").exists()})
        assistant(emit, session, "Creator request " + outcome["status"] + ". No ticket publication is implied.")
        return
    # Both retained and current guided launchers deliver ordinary prompt text;
    # only the Pi/provider fixture is substituted, never publication or authority.
    if ("Operator's rough idea:" in message or
            "### Operator additions — rough idea from creation dialog\n\n" in message):
        pending_prompt = message
        append(root / "creators.jsonl", {"session": str(session), "model": model["id"], "thinking": thinking, "autostart": "Autostart implementation — captured" in message})
        questionnaire = {"type": "pivan-questionnaire", "questions": [{"id": "scope", "label": "Delegated creator", "prompt": "Confirm the disposable integration ticket?", "options": [{"value": "yes", "label": "Create fixture ticket"}], "allowOther": False}]}
        assistant(emit, session, "Background guided creator is ready.\n\n~~~json\n" + json.dumps(questionnaire) + "\n~~~")
        return
    if message.startswith("Questionnaire answers:") and pending_prompt:
        create_tickets(workspace, root, pending_prompt)
        pending_prompt = None
        assistant(emit, session, "Disposable ticket finalized through the canonical publication helper.")
        return
    assistant(emit, session, "Caller ready. Send delegate defaults, delegate overrides, delegate replay or delegate negative.")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare_ready(Path(sys.argv[2]).resolve())
    elif "--version" in sys.argv:
        print("0.87.1")
    else:
        run(handle)
