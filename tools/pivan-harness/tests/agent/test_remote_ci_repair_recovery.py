import json
import multiprocessing
import os
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import pytest
from remote_ci_repair_fixture import repair as repair, incident as incident, inspect, provider, create, AGENT
from harness_kit import git, isolated_env, run
from task_stub_git import CommandResult, StubError
from test_remote_ci_protected_no_jobs import no_jobs


def setup_creation(repair, incident, monkeypatch):
    ws, task, _ = incident
    return ws, task, inspect(repair, ws, task)["selection"]


LOCK_REFUSAL = "initial sync recovery exhausted (10s invocation budget, 13 waits): .git/index.lock"


def record_path(ws, key):
    return ws / ".git/pivan-remote-ci-repairs" / (key + ".json")


def refuse_before_allocation(repair, ws, task, selected):
    with mock.patch.object(repair.TaskStubPublication, "publish_with_retries", side_effect=StubError(LOCK_REFUSAL)):
        return create(repair, ws, task, selected)


@pytest.mark.parametrize("retry", [False, True], ids=["new", "retry"])
def test_concurrent_clicks_coalesce_one_publication_one_live_start_intent(repair, incident, monkeypatch, retry):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    if retry:
        assert refuse_before_allocation(repair, ws, task, selected)["retryable"] is True
    context = multiprocessing.get_context("fork"); queue = context.Queue()
    def click(): queue.put(create(repair, ws, task, selected, "create-and-start"))
    children = [context.Process(target=click) for _ in range(2)]
    for child in children: child.start()
    results = [queue.get(timeout=30) for _ in children]
    for child in children:
        child.join(30); assert child.exitcode == 0
    assert len({value["taskPath"] for value in results}) == 1
    assert sorted(value["start"]["state"] for value in results) == ["authorized", "uncertain"]
    assert sorted(value["replayed"] for value in results) == [False, True]
    assert len(list(task.parent.glob("T*"))) == 2


@pytest.mark.parametrize("device_key", [False, True], ids=["durable-key", "device-bearing-key"])
def test_before_allocation_refusal_retries_after_fresh_verification(repair, incident, device_key):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    first = refuse_before_allocation(repair, ws, task, selected)
    assert first["publication"]["state"] == "uncertain"
    assert first["retryable"] is True and not first["replayed"]
    assert first["taskPath"] is None and list(task.parent.glob("T*")) == [task]
    key = first["key"]
    path = record_path(ws, key)
    if device_key:
        record = json.loads(path.read_text())
        record["facts"]["workspaceIdentity"][0] += 1
        key = record["key"] = repair.logical_key(record["facts"])
        path = path.rename(record_path(ws, key))
        path.write_text(json.dumps(record))
    before = path.read_bytes()
    changed = json.loads(selected)
    changed["failures"][0]["name"] = "Different job name"
    with pytest.raises(ValueError, match="immutable failure inventory"):
        create(repair, ws, task, json.dumps(changed))
    def recovered(args):
        value = provider(args)
        if args[1].endswith("/actions/runs/100"):
            value["conclusion"] = "success"
        return value
    with pytest.raises(ValueError, match="recover"):
        create(repair, ws, task, selected, query=recovered)
    assert path.read_bytes() == before and list(task.parent.glob("T*")) == [task]
    again = create(repair, ws, task, selected)
    assert again["key"] == key and again["publication"]["state"] == "published"
    assert not again["replayed"] and "retryable" not in again
    record = json.loads(path.read_text())
    assert repair.valid_key(record) and record["refusals"] == [{"error": LOCK_REFUSAL}]
    assert "error" not in record and len(list(path.parent.glob("*.json"))) == 1
    assert len(list(task.parent.glob("T*"))) == 2
    assert create(repair, ws, task, selected)["replayed"] is True


def test_repeated_no_effect_refusals_keep_only_five_bounded_prior_errors(repair, incident):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    errors = [f"refusal {n} " + "x" * 1210 for n in range(7)]
    with mock.patch.object(repair.TaskStubPublication, "publish_with_retries", side_effect=list(map(StubError, errors))) as publish:
        for _ in errors:
            result = create(repair, ws, task, selected)
            assert result["retryable"] is True and not result["replayed"]
            assert result["taskPath"] is None
        assert publish.call_count == len(errors)
    path = record_path(ws, result["key"])
    assert json.loads(path.read_text())["refusals"] == [{"error": error[:1200]} for error in errors[1:6]]
    assert create(repair, ws, task, selected)["publication"]["state"] == "published"
    assert json.loads(path.read_text())["refusals"] == [{"error": error[:1200]} for error in errors[-5:]]
    assert len(list(task.parent.glob("T*"))) == 2


def test_other_attempt_can_allocate_after_no_effect_refusal_but_then_blocks_old_retry(repair, incident):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    first = refuse_before_allocation(repair, ws, task, selected)
    facts = json.loads(selected)
    locator = {**{field: facts[field] for field in repair.protected.FIELDS}, "attempt": 3}
    def newer(args):
        value = provider(args)
        if "run_attempt" in value:
            value["run_attempt"] = 3
        for job in value.get("jobs", []) if isinstance(value, dict) else []:
            job["run_attempt"] = 3
        return value
    alternate = repair.inspect_protected(ws, json.dumps(locator), query=newer)["selection"]
    owner = create(repair, ws, task, alternate, query=newer)
    assert owner["key"] != first["key"] and owner["publication"]["state"] == "published"
    path = record_path(ws, first["key"])
    before = path.read_bytes()
    with pytest.raises(ValueError, match="overlap.*" + owner["key"]):
        create(repair, ws, task, selected)
    assert path.read_bytes() == before and len(list(task.parent.glob("T*"))) == 2


@pytest.mark.parametrize("point", ["crash-before-allocation", "refusal-after-bind"])
def test_crash_or_effect_records_replay_without_reallocating(repair, incident, monkeypatch, point):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    if point == "crash-before-allocation":
        with mock.patch.object(repair.TaskStubPublication, "publish_with_retries", side_effect=KeyboardInterrupt):
            with pytest.raises(KeyboardInterrupt):
                create(repair, ws, task, selected, "create-and-start")
        path, = (ws / ".git/pivan-remote-ci-repairs").glob("*.json")
        crash = json.loads(path.read_text())
        assert crash["start"]["state"] == "not-requested" and "error" not in crash
        key = crash["key"]
    else:
        with mock.patch.object(repair.RepairPacket, "expand", side_effect=RuntimeError("interrupted after bind")):
            first = create(repair, ws, task, selected, "create-and-start")
        assert first["publication"]["state"] == "uncertain" and "retryable" not in first
        key = first["key"]
    identities = sorted(str(path) for path in task.parent.glob("T*"))
    again = create(repair, ws, task, selected, "create-and-start")
    assert again["key"] == key and again["start"]["state"] != "authorized"
    assert again["replayed"] and "retryable" not in again
    assert sorted(str(path) for path in task.parent.glob("T*")) == identities


def test_pending_push_reconciles_same_identity_without_push_or_start_replay(repair, incident, monkeypatch):
    ws, task, selected = setup_creation(repair, incident, monkeypatch)
    publisher = repair.TaskStubPublication; actual_run = publisher.run; pushes = []
    def refused(self, args, **kwargs):
        if args[:3] == ["git", "push", "origin"]:
            pushes.append(args); return CommandResult(args, 1, "", "fixture push refusal")
        return actual_run(self, args, **kwargs)
    with mock.patch.object(publisher, "run", new=refused):
        first = create(repair, ws, task, selected, "create-and-start")
        again = create(repair, ws, task, selected, "create-and-start")
    assert first["publication"]["state"] == "pending", first
    assert again["taskPath"] == first["taskPath"] and len(pushes) == 1
    git(ws, "push", "origin", "HEAD:main")
    recovered = create(repair, ws, task, selected, "create-and-start")
    assert recovered["taskPath"] == first["taskPath"] and recovered["publication"]["state"] == "published"
    assert recovered["start"]["state"] != "authorized" and len(list(task.parent.glob("T*"))) == 2


@pytest.mark.parametrize("provider_query", [provider, no_jobs], ids=["jobs", "no-jobs"])
@pytest.mark.parametrize("refusal", [None, "directory", "repair-stop", "repair-pause", "session", "recovered", "epic", "catalog"])
def test_exact_native_start_once_with_fresh_failure_destination_and_controls(repair, incident, monkeypatch, refusal, provider_query):
    ws, original, _ = incident
    selected = inspect(repair, ws, original, query=provider_query)["selection"]
    result = create(repair, ws, original, selected, "create-and-start", query=provider_query)
    assert result["start"]["state"] == "authorized", result
    task = Path(result["taskPath"]); config_path = task / "kanban.json"; config = json.loads(config_path.read_text())
    config["scheduler"] = {"runId": "fixture-run", "piSession": "kanban-task-fixture-run", "piSessionPath": str(ws / "worker.jsonl")}
    if refusal == "directory":
        task.rename(task.with_name(task.name + "-retained"))
        import shutil
        shutil.copytree(task.with_name(task.name + "-retained"), task)
    if refusal == "repair-stop": config["scheduler"]["stopRequested"] = True
    if refusal == "repair-pause": config["scheduler"]["pauseRequested"] = True
    if refusal == "session": config["scheduler"]["piSession"] = "foreign-worker"
    if refusal == "epic": (original.parent / "epic.md").write_text("**Status:** ❌ Cancelled\n")
    if refusal == "catalog": (original.parent / "repos.json").write_text("# Changed catalog\n")
    config_path.write_text(json.dumps(config))
    def current(args):
        value = provider_query(args)
        if refusal == "recovered" and args[1].endswith("/actions/runs/100"): value["conclusion"] = "success"
        return value
    begin = lambda: repair.begin_start(ws, result["key"], str(task), "kanban-task-fixture-run", str(ws / "worker.jsonl"), query=current)
    if refusal:
        with pytest.raises((ValueError, RuntimeError)): begin()
    else:
        assert begin()["status"] == "committed"
    with pytest.raises(ValueError, match="consumed|unbound"): begin()
    assert not (ws / "worker.jsonl").exists()


def test_recovery_after_publication_retains_task_without_live_start(repair, incident):
    ws, original, _ = incident
    selection = inspect(repair, ws, original)["selection"]
    publisher = repair.TaskStubPublication; actual = publisher.publish_with_retries; published = []
    def publish(*args, **kwargs):
        value = actual(*args, **kwargs); published.append(value); return value
    def query(args):
        value = provider(args)
        if published and args[1].endswith("/actions/runs/100"): value["conclusion"] = "success"
        return value
    with mock.patch.object(publisher, "publish_with_retries", new=publish):
        result = create(repair, ws, original, selection, "create-and-start", query=query)
    assert result["publication"]["state"] == "published" and result["start"]["state"] == "refused"
    assert Path(result["taskPath"]).is_dir() and len(list(original.parent.glob("T*"))) == 2
    assert "retryable" not in result
    replay = create(repair, ws, original, selection, "create-and-start")
    assert replay["start"]["state"] == "refused" and replay["replayed"] and "retryable" not in replay


def test_cancelled_destination_refuses_before_allocation(repair, incident):
    ws, task, _ = incident
    selected = inspect(repair, ws, task)["selection"]
    (task.parent / "epic.md").write_text("**Status:** ❌ Cancelled\n")
    with pytest.raises(ValueError, match="status"):
        create(repair, ws, task, selected, "create-and-start")
    assert len(list(task.parent.glob("T*"))) == 1


def test_explicit_new_owner_resources_and_own_closure_without_adoption(repair, incident, monkeypatch, tmp_path):
    import task_worktree_owner as ownership
    import task_retention_worktrees as worktrees
    from task_retention_policy import current_closure
    import task_scratch_categories as categories
    import task_retention as retention
    ws, original, remote = incident
    task = Path(create(repair, ws, original, inspect(repair, ws, original)["selection"])["taskPath"])
    monkeypatch.setenv("PIVAN_TASK_PATH", str(original))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(tmp_path / "worktrees"))
    primary = Path(os.environ["PIVAN_REPOSITORIES_ROOT"]) / "source"
    git(primary, "remote", "set-url", "origin", str(remote))
    import sys
    command = [sys.executable, str(AGENT / "rh-task-source-setup.py"), str(task), "--repo-path", str(primary), "--repo", "source", "--branch", "repair-owned", "--base", "origin/main"]
    explicit = {key: os.environ[key] for key in ("PIVAN_TASK_PATH", "PIVAN_WORKTREE_ROOT", "PIVAN_REPOSITORIES_ROOT")}
    created = run(command, cwd=ws, env=isolated_env(explicit), workspace=ws, timeout=30)
    assert created.returncode == 0, created.stdout + created.stderr
    path = tmp_path / "worktrees/source/repair-owned"
    assert worktrees.exclusive_owner(ws, task, path)["task"] == str(task.relative_to(ws))
    with pytest.raises(ValueError): worktrees.exclusive_owner(ws, original, path)
    evidence = categories.resolve(task, "evidence", ws, create=True)
    disposable = categories.resolve(task, "disposable", ws, create=True)
    assert task.name.split("-", 1)[0] in str(evidence) and categories.verify(task, "disposable", ws)
    now = datetime(2026, 11, 3, tzinfo=timezone.utc)
    assert current_closure((task / "checklist.md").read_text(), now, 21600)["state"] == "nonterminal"
    active = retention.sweep(ws, apply=False, now=now)
    rows = [row for row in active["items"] if row.get("resource") == "worktree" and row.get("target") == str(path)]
    assert rows and all(row["task"] == str(task.relative_to(ws)) and row["state"] != "eligible" for row in rows)
    (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** 2026-11-02T00:00:00Z\n")
    closed = retention.sweep(ws, apply=False, now=now)
    assert any(row.get("target") == str(path) and row["task"] == str(task.relative_to(ws)) and row["state"] == "eligible" for row in closed["items"])
    assert path.exists() and Path(disposable).exists()
    legacy = tmp_path / "worktrees/source/legacy"
    git(primary, "worktree", "add", "-b", "legacy", str(legacy), "origin/main")
    ownership.bind(legacy, ws, None, created=True)
    admin, _ = ownership.registration_paths(legacy); before = (admin / ownership.NAME).read_bytes()
    ownership.bind(legacy, ws, task, created=False)
    assert (admin / ownership.NAME).read_bytes() == before
    with pytest.raises(ValueError, match="legacy|conflicting"): worktrees.exclusive_owner(ws, task, legacy)
