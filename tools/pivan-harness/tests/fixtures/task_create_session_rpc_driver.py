#!/usr/bin/env python3
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid
from task_ready_rpc_driver import run, prepare_ready, create_tickets, append, append_history, git, rough_idea, REPO

COORDINATOR_ANSWER = "Questionnaire answers:\n- Scope (scope): user selected: Fixture only [fixture]"
CREATOR_ANSWER = "Questionnaire answers:\n- Delegated creator (scope): user selected: Create fixture ticket [yes]"
FINALIZE = "Finalize the first disposable chain member."
REVIEW_REQUEST = "Original fixture request: keep the change small."

pending_prompt = None
awaiting_launch_answers = False


def assistant(emit, session, text):
    message = {"role": "assistant", "content": [{"type": "text", "text": text}], "api": "openai-responses", "provider": "fixture", "model": "smoke", "stopReason": "stop", "timestamp": int(time.time() * 1000), "usage": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 0, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}}
    emit({"type": "message_end", "message": message})
    append_history(session, {"type": "message", "id": uuid.uuid4().hex, "message": message})


def name_creator(workspace, root, slug):
    result = subprocess.run(["pivan-harness", "task-create-name", "--slug", slug],
                            cwd=workspace, capture_output=True, text=True, timeout=5)
    append(root / "creator-names.jsonl", {"slug": slug, "returncode": result.returncode, "error": result.stderr})
    if result.returncode:
        raise RuntimeError("fixture self-naming helper refused; see creator-names.jsonl")


def watch_smoke(workspace, root, message, emit, session, steer_during_hold):
    global pending_prompt
    if not (root / "session-watch-smoke").is_file():
        return False
    if message.startswith("[Pivan session delivery]\n"):
        append(root / "watch-deliveries.jsonl", {"session": str(session), "prompt": message})
        if (root / "coordinator-loop-smoke").is_file():
            decisions = coordinator_decisions(message)
            if pending_prompt and CREATOR_ANSWER in decisions:
                create_tickets(workspace, root, pending_prompt)
                pending_prompt = None
                assistant(emit, session, "Delegated creator answered and published.")
                return True
            if session.name.startswith("kanban__") and FINALIZE in decisions:
                from task_chain_fixture import cli, finish

                task = bound_fixture_task(workspace)
                cli(workspace, root, task, "lock", str(task / ".lock"))
                finish(workspace, root, task)
                assistant(emit, session, "First chain member finalized.")
                return True
        if (root / "coordinator-smoke").is_file():
            record_coordinator_answer(workspace, message)
        assistant(emit, session, "Received session input.")
        return True
    if not message.startswith("watch "):
        return False
    command, _, target = message.removeprefix("watch ").partition(" ")
    if command in {"hold", "hold-tool", "hold-compaction", "hold-question"}:
        start, end = {
            "hold": (None, None),
            "hold-tool": ({"type": "tool_execution_start", "toolName": "read", "toolCallId": "held-tool", "args": {}},
                          {"type": "tool_execution_end", "toolName": "read", "toolCallId": "held-tool", "result": {"content": []}}),
            "hold-compaction": ({"type": "compaction_start", "reason": "manual"},
                                {"type": "compaction_end", "reason": "manual", "willRetry": False}),
            "hold-question": ({"type": "extension_ui_request", "method": "confirm", "id": "held-question", "title": "Fixture question"},
                              {"type": "ui_prompt_end"}),
        }[command]
        if start:
            emit(start)
        append(root / "watch-held.jsonl", {"session": str(session), "hold": command})
        deadline = time.monotonic() + 40
        steered = False
        while time.monotonic() < deadline and not (root / "release-watch").exists():
            if command == "hold" and steer_during_hold():
                steered = True
            time.sleep(0.1)
        if end:
            emit(end)
        if not steered:
            assistant(emit, session, "Busy smoke turn released.")
    elif command == "settle":
        assistant(emit, session, target)
    else:
        args = {"subscribe": ["task-subscribe", target], "list": ["task-subscriptions"],
                "unsubscribe": ["task-unsubscribe", target], "message": ["task-message", target, "--stdin"],
                "start": ["task-start", target], "resume": ["task-start", target, "--resume"],
                "answer": ["task-message", target, "--role", "implementation", "--stdin"],
                "answer-creator": ["task-message", "--creator", target, "--stdin"],
                "close-creator": ["task-session-close", "--creator", target],
                "close-planner": ["task-session-close", target, "--role", "planning"],
                "close-worker": ["task-session-close", target, "--role", "implementation"],
                "approve-chain": ["task-start", target, "--approve-chain"],
                "finalize": ["task-message", target, "--role", "implementation", "--stdin"],
                "review": ["task-start", target, "--review", "--stdin", "--model", "fixture/worker"],
                "review-operator": ["task-start", target, "--review", "--stdin", "--operator-message", "latest"],
                "message-reviewer": ["task-message", target, "--role", "review", "--stdin"],
                "close-reviewer": ["task-session-close", target, "--role", "review"],
                "friction": ["task-start", target, "--friction"],
                "message-friction": ["task-message", target, "--role", "friction", "--stdin"],
                "close-friction": ["task-session-close", target, "--role", "friction"],
                "reopen": ["task-reopen", target, "--reason", "Fixture finding", "--item", "Address the fixture finding.", "--json"]}[command]
        text = {"answer": COORDINATOR_ANSWER, "answer-creator": CREATOR_ANSWER, "finalize": FINALIZE,
                "review": REVIEW_REQUEST, "review-operator": REVIEW_REQUEST}
        result = subprocess.run(["pivan-harness", *args], cwd=workspace,
                                input=text.get(command, "Follow the agreed fixture plan."),
                                capture_output=True, text=True, timeout=28)
        append(root / "watch-commands.jsonl", {"session": str(session), "command": command, "result": json.loads(result.stdout), "exit": result.returncode})
        assistant(emit, session, "Task session command recorded.")
    return True


def review_turn(workspace, root, message, emit, session, model):
    if not session.name.startswith("kanban__review-"):
        return False
    task = Path(next(line.removeprefix("Task path: ") for line in message.splitlines() if line.startswith("Task path: ")))
    assert task.is_relative_to(workspace / "epics")
    append(root / "reviews.jsonl", {"session": str(session), "model": model["id"], "prompt": message})
    subprocess.run(["pivan-harness", "trace", "append", str(task / "review.md"), "--note", "Review",
                    "--bullet", "Verdict: Keep (fixture reviewer)."],
                   cwd=workspace, check=True, capture_output=True, timeout=10)
    assistant(emit, session, "Verdict: Keep (fixture reviewer).")
    return True


def harness(workspace, *args, **options):
    result = subprocess.run(["pivan-harness", *args], cwd=workspace, capture_output=True,
                            text=True, timeout=45, **options)
    return {"exit": result.returncode, "output": result.stdout, "error": result.stderr}


def attached_epic(root):
    records = [json.loads(line) for line in (root / "session-epic.jsonl").read_text().splitlines()]
    receipts = [json.loads(record["attach"]["output"]) for record in records if record["attach"]["exit"] == 0]
    return Path(receipts[-1]["epicPath"])


def epic_smoke(workspace, root, message, emit, session):
    if not message.startswith("epic "):
        return False
    command, _, value = message.removeprefix("epic ").partition(" ")
    if command == "trace":
        harness(workspace, "trace", "append", str(attached_epic(root) / "trace.md"),
                "--bullet", "Fixture: the epic was created from a shaped idea.")
        assistant(emit, session, "Epic trace appended.")
        return True
    if command == "brief":
        result = harness(workspace, "session-brief", value)
        assistant(emit, session, "Brief result: " + result["output"])
        return True
    record = {"session": str(session)}
    if command == "create":
        for section in ("goal", "why", "scope"):
            (root / f"epic-{section}.md").write_text(f"Disposable {section}.\n")
        record["create"] = harness(
            workspace, "create-epic", value, "--title", "Shaped fixture", "--kind", "initiative",
            "--goal-file", str(root / "epic-goal.md"), "--why-file", str(root / "epic-why.md"),
            "--scope-file", str(root / "epic-scope.md"), "--json")
        value = json.loads(record["create"]["output"])["epic_id"]
    record["attach"] = harness(workspace, "session-epic", value)
    append(root / "session-epic.jsonl", record)
    assistant(emit, session, "Attach result: " + record["attach"]["output"])
    return True


def bound_fixture_task(workspace):
    origin = Path(os.environ["PIVAN_TASK_START_CHANNEL"])
    task = Path(json.loads((origin / "start-context.json").read_text())["taskPath"]).resolve(strict=True)
    assert task.is_relative_to(workspace / "epics")
    return task


def coordinator_decisions(message):
    lines = message.splitlines()
    return [json.loads(content)["text"] for heading, content in zip(lines, lines[1:])
            if heading.startswith("Operator decision via coordinator ")]


def record_coordinator_answer(workspace, message):
    lines = message.splitlines()
    for heading, content in zip(lines, lines[1:]):
        if heading.startswith("Operator decision via coordinator ") and json.loads(content).get("text") == COORDINATOR_ANSWER:
            task = bound_fixture_task(workspace)
            sender = heading.removeprefix("Operator decision via coordinator ").removesuffix(":")
            subprocess.run(["pivan-harness", "trace", "append", str(task / "trace.md"),
                            "--bullet", f"Decision: Fixture only (operator via coordinator {sender})."],
                           cwd=workspace, check=True, capture_output=True, timeout=10)


def handle(workspace, root, message, emit, session, model, thinking, steer_during_hold):
    global pending_prompt, awaiting_launch_answers
    if watch_smoke(workspace, root, message, emit, session, steer_during_hold):
        return
    if review_turn(workspace, root, message, emit, session, model):
        return
    if session.name.startswith("kanban__friction-"):
        append(root / "friction-replies.jsonl", {"session": str(session), "prompt": message})
        assistant(emit, session, "Fixture finding: no ticket; the existing owner covers it.")
        return
    if epic_smoke(workspace, root, message, emit, session):
        return
    if session.name.startswith("kanban__"):
        append(root / "implementation.jsonl", {"session": str(session), "model": model["id"], "thinking": thinking})
        if (root / "coordinator-smoke").is_file():
            task = bound_fixture_task(workspace)
            append(root / "coordinator-worker-inputs.jsonl", {"task": task.name, "text": message})
            if message == "Continue from where you left off.":
                assistant(emit, session, "Fixture resume input received.")
            elif (root / "coordinator-loop-smoke").is_file() and task.name.endswith("-ready-smoke"):
                assistant(emit, session, "Second chain member started.")
            else:
                questionnaire = {"type": "pivan-questionnaire", "title": "Fixture scope", "questions": [
                    {"id": "scope", "label": "Scope", "prompt": "Which scope?", "options": [{"value": "fixture", "label": "Fixture only"}]}]}
                assistant(emit, session, "```json\n" + json.dumps(questionnaire) + "\n```")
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
            if scenario.startswith("attached"):
                epic = attached_epic(root).name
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
        if "Delegated creator smoke close-prepublish" in rough_idea(message):
            assistant(emit, session, "Fixture creator finished without publishing.")
            return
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


def seed_review_tasks(run):
    from task_chain_fixture import cli, successor_metadata, task_packet
    from task_ready_rpc_driver import persist_fixture

    receipt = launch_fixture_receipt(run)
    workspace = Path(receipt["workspace"]).resolve(strict=True)
    if not (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke"):
        raise ValueError("Review task setup requires the disposable workspace")
    root = workspace.parent.parent
    for name, done, paused in (("T9990-review-worker", False, False), ("T9991-review-done", True, False),
                               ("T9992-review-paused", True, True), ("T9993-review-open", False, False)):
        task = workspace / "epics/E9999-test-epic" / name
        task_packet(task)
        metadata = successor_metadata()
        if done:
            checklist = task / "checklist.md"
            checklist.write_text(checklist.read_text().replace("🟡 Not started", "✅ Done").replace("- [ ]", "- [x]"))
            metadata.update(currentLane="Done", substate="Complete")
        if name == "T9991-review-done":
            (task / "friction.md").write_text(
                "### 2026-01-01 09:00 — Fixture finding\n- Finding: The existing owner covers it.\n"
            )
        if paused:
            metadata["scheduler"] = {"runState": "succeeded", "pauseRequested": True}
        (task / "kanban.json").write_text(json.dumps(metadata))
        cli(workspace, root, task, "sync-progress", task.parent.name, task.name[:5])
    persist_fixture(workspace)


def prepare_shaping(root):
    prepare_ready(root)
    workspace = root / "scenario/ws"
    for number, name in (("E0001", "test-epic"), ("E0002", "other-epic")):
        previous = "E9999" if name == "test-epic" else "E9998"
        folder = workspace / "epics" / f"{number}-{name}"
        (workspace / "epics" / f"{previous}-{name}").rename(folder)
        for path in (workspace / "README.md", folder / "epic.md", folder / "INDEX.md"):
            path.write_text(path.read_text().replace(previous, number))
    git(workspace, "add", "--all", env=os.environ)
    git(workspace, "commit", "-m", "Number the shaping fixture epics low", env=os.environ)
    git(workspace, "push", "origin", "HEAD:main", env=os.environ)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        prepare_ready(Path(sys.argv[2]).resolve())
    elif len(sys.argv) == 3 and sys.argv[1] == "--prepare-shaping":
        prepare_shaping(Path(sys.argv[2]).resolve())
    elif len(sys.argv) == 3 and sys.argv[1] == "--prepare-catalog":
        prepare_launch_catalog(Path(sys.argv[2]).resolve(strict=True))
    elif len(sys.argv) == 3 and sys.argv[1] == "--seed-review-tasks":
        seed_review_tasks(Path(sys.argv[2]).resolve(strict=True))
    elif len(sys.argv) == 3 and sys.argv[1] == "--seed-task-models":
        seed_task_models(Path(sys.argv[2]).resolve(strict=True))
    elif "--version" in sys.argv:
        print("0.87.1")
    else:
        run(handle)
