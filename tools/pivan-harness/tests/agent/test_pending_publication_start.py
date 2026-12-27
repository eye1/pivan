from harness_kit import (
    CLASSIFICATION, EPIC, git, init_repo_with_remote, publication_cli, publication_race_environment, receipts,
)


def test_pending_then_reconciled_publication_never_grants_start_to_creator(tmp_path):
    ws, _ = init_repo_with_remote(tmp_path)
    env = publication_race_environment(tmp_path, ws, "rejected", source_cli=True)
    pending = publication_cli(ws, env, "create-task-stub", f"epics/{EPIC}", "new-task", *CLASSIFICATION,
                              "--title", "New Task", "--json", "--allow-pending", "--max-retries", "1")
    assert pending.returncode == 2, pending.stderr
    retained = pending.json
    task = ws / retained["task_dir"]
    channel = tmp_path / "channel"
    refused = publication_cli(ws, env, "task-start", task)
    assert refused.returncode == 1 and refused.json["status"] == "rejected"
    assert receipts(channel) == []
    git(ws, "push", "origin", retained["commit"] + ":main")
    reconciled = publication_cli(ws, env, "create-task-stub", "--reconcile", retained["publication"]["requestPath"], "--json")
    assert reconciled.returncode == 0, reconciled.stderr
    assert reconciled.json["commit"] == retained["commit"]
    receipt, = receipts(channel)
    assert receipt["eventId"] == retained["commit"]
    after_publication = publication_cli(ws, env, "task-start", task)
    assert after_publication.returncode == 1 and after_publication.json["status"] == "rejected"
    assert receipts(channel) == [receipt]
    assert len(list(task.parent.glob("T*-new-task"))) == 1
