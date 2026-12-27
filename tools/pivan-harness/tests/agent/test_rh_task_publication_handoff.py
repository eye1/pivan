import json
from pathlib import Path
import sys

import pytest

from harness_kit import (
    CLASSIFICATION, EPIC, HARNESS_ROOT, git, init_repo_with_remote,
    publication_cli, publication_race_environment, run,
)


@pytest.mark.parametrize("mode", ["tip", "descendant"])
def test_recovered_publication_does_not_grant_start(tmp_path, mode):
    ws, remote = init_repo_with_remote(tmp_path)
    env = publication_race_environment(tmp_path, ws, mode, source_cli=True)
    published = publication_cli(ws, env, "create-task-stub", f"epics/{EPIC}", "new-task", *CLASSIFICATION,
                                "--title", "New Task", "--json", "--max-retries", "1")
    assert published.returncode == 0, published.stderr
    publication = published.json
    original = (tmp_path / "attempted").read_text().strip()
    assert publication["commit"] == original
    assert publication["attempts"][0]["result"] == "already-published"
    task = ws / publication["task_dir"]
    assert publication["task_id"] == "T0001"
    channel = tmp_path / "channel"
    receipts = list(channel.glob("receipt-*.json"))
    assert len(receipts) == 1
    receipt_bytes = receipts[0].read_bytes()
    assert json.loads(receipt_bytes)["eventId"] == original
    assert (channel / "sequence").read_text() == "1"
    local_head = git(ws, "rev-parse", "HEAD").stdout
    remote_head = git(remote, "rev-parse", "main").stdout
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    result = publication_cli(ws, env, "task-start", task)
    assert result.returncode == 1 and result.json["status"] == "rejected"
    assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before
    assert receipts[0].read_bytes() == receipt_bytes
    assert git(ws, "rev-parse", "HEAD").stdout == local_head
    assert git(remote, "rev-parse", "main").stdout == remote_head
    assert len(list((task.parent).glob("T*-new-task"))) == 1
@pytest.mark.parametrize("consumer", ["rust-prepare", "app-smoke-prepare"])
def test_publication_fixture_consumers_work_without_site_packages(tmp_path, consumer):
    if consumer == "rust-prepare":
        command = [sys.executable, "-I", "-S", "-c",
                   "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); "
                   "from test_rh_create_task_stub import init_repo_with_remote; "
                   "init_repo_with_remote(Path(sys.argv[2]))",
                   str(Path(__file__).parent), str(tmp_path)]
        workspace = tmp_path / "ws"
    else:
        root = tmp_path / "smoke"
        command = [sys.executable, "-I", "-S",
                   str(HARNESS_ROOT / "tests/fixtures/task_created_rpc_driver.py"),
                   "--prepare", str(root)]
        workspace = root / "scenario/ws"
    result = run(command, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert (workspace / "epics/E9999-test-epic/INDEX.md").is_file()
    assert git(workspace, "rev-parse", "HEAD").stdout == git(workspace, "rev-parse", "origin/main").stdout
