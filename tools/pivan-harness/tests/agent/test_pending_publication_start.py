import json

from harness_kit import (
    CLASSIFICATION, EPIC, finalize_stub_checklist, git, handoff_requests, init_repo_with_remote, publication_cli,
    publication_race_environment, ready_capability, start_outcome,
)


def test_supported_start_refuses_pending_then_uses_one_reconciled_publication(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    env = publication_race_environment(tmp_path, ws, "rejected", source_cli=True)
    pending = publication_cli(ws, env, "create-task-stub", f"epics/{EPIC}", "new-task", *CLASSIFICATION,
                              "--title", "New Task", "--json", "--allow-pending", "--max-retries", "1")
    assert pending.returncode == 2, pending.stderr
    retained = pending.json
    task = ws / retained["task_dir"]
    finalize_stub_checklist(task)
    channel = tmp_path / "channel"
    ready_capability(channel)
    refused = publication_cli(ws, env, "task-start", task)
    assert refused.returncode == 1, refused.stderr
    assert refused.json["reason"] == "publication-missing"
    assert handoff_requests(channel) == []
    git(ws, "push", "origin", retained["commit"] + ":main")
    reconciled = publication_cli(ws, env, "create-task-stub", "--reconcile", retained["publication"]["requestPath"], "--json")
    assert reconciled.returncode == 0, reconciled.stderr
    assert reconciled.json["commit"] == retained["commit"]
    assert handoff_requests(channel) == []
    outcome = start_outcome(channel, retained["commit"])
    started = publication_cli(ws, env, "task-start", task)
    assert started.returncode == 0 and started.json == outcome
    assert len(handoff_requests(channel)) == 1
    request = handoff_requests(channel)[0]
    before = request.read_bytes(), request.stat().st_ino
    assert json.loads(before[0])["publicationId"] == retained["commit"]
    replay = publication_cli(ws, env, "task-start", task)
    assert replay.returncode == 0
    assert (request.read_bytes(), request.stat().st_ino) == before
    assert len(handoff_requests(channel)) == 1
    assert len(list(task.parent.glob("T*-new-task"))) == 1
