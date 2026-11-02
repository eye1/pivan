"""Pending preparation cannot replace the real same-origin publication Start gate."""
import json
import sys

from test_rh_create_task_stub import HARNESS_ROOT, git, init_repo_with_remote, publication_race_environment, run


def test_supported_start_refuses_pending_then_uses_one_reconciled_publication(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    (ws / "AGENTS.md").write_text("# Isolated pending Start fixture\n")
    git(ws, "add", "AGENTS.md")
    git(ws, "commit", "-m", "fixture marker")
    git(ws, "push", "origin", "main")
    env = publication_race_environment(tmp_path, ws, "rejected", source_cli=True)
    cli = [sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"),
           str(HARNESS_ROOT), "--workspace", str(ws)]
    pending = run([*cli, "create-task-stub", "epics/E9999-test-epic", "new-task", "--title", "New Task",
                   "--json", "--allow-pending", "--max-retries", "1"], cwd=ws, env=env)
    assert pending.returncode == 2, pending.stderr
    retained = json.loads(pending.stdout)
    task = ws / retained["task_dir"]
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("creation state:** creating", "creation state:** finalized"))
    channel = tmp_path / "channel"
    (channel / "ready-capability.json").write_text(json.dumps({"taskReady": 1, "enabled": True}))
    refused = run([*cli, "task-start", str(task)], cwd=ws, env=env)
    assert refused.returncode == 1, refused.stderr
    assert json.loads(refused.stdout)["reason"] == "publication-missing"
    requests = lambda: [path for path in channel.glob("ready-*.json") if path.name != "ready-capability.json"]
    assert requests() == []
    git(ws, "push", "origin", retained["commit"] + ":main")
    reconciled = run([*cli, "create-task-stub", "--reconcile", retained["publication"]["requestPath"], "--json"], cwd=ws, env=env)
    assert reconciled.returncode == 0, reconciled.stderr
    assert json.loads(reconciled.stdout)["commit"] == retained["commit"]
    assert requests() == []
    # This is helper transport acknowledgment, not proof a native worker started.
    outcome = {"status": "started", "message": "fixture transport acknowledgment only"}
    (channel / f"outcome-{retained['commit']}.json").write_text(json.dumps(outcome))
    started = run([*cli, "task-start", str(task)], cwd=ws, env=env)
    assert started.returncode == 0 and json.loads(started.stdout) == outcome
    assert len(requests()) == 1
    request = requests()[0]
    before = request.read_bytes(), request.stat().st_ino
    assert json.loads(before[0])["publicationId"] == retained["commit"]
    replay = run([*cli, "task-start", str(task)], cwd=ws, env=env)
    assert replay.returncode == 0
    assert (request.read_bytes(), request.stat().st_ino) == before
    assert len(requests()) == 1
    assert len(list(task.parent.glob("T*-new-task"))) == 1
