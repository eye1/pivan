from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys

import pytest
import task_finalize as finalizer

from harness_kit import build_task, write_raw
from retention_workspace import NOW, git, retention
from remote_ci_fixture import canonical

HISTORICAL = {
    "board-first": ["E0005/T1206", "E0005/T1229", "E0009/T0001"],
    "status-first": ["E0005/T1252", "E0005/T1304", "E0005/T1379", "E0005/T1383"],
    "routing": ["E0005/T1253", "E0005/T1273", "E0005/T1277", "E0005/T1317", "E0007/T0203"],
    "non-kanban": ["E0005/T1248", "E0005/T1278", "E0005/T1279", "E0006/T0033"],
}
AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


def commit(root, message):
    git(root, "add", ".")
    git(root, "commit", "-m", message)


def prepare(root, task):
    build_task(task, status="🟡 In progress")
    metadata = json.loads((task / "kanban.json").read_text())
    commit(root, "open lifecycle")
    return metadata


def legacy_close(root, task, order, at=NOW):
    metadata = prepare(root, task)
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": retention.iso(at) if hasattr(at, "tzinfo") else at,
                                "reason": "finalize helper — task closed"}]
    actions = [lambda: write_raw(task / "kanban.json", json.dumps(metadata)),
               lambda: write_raw(task / "checklist.md", "## Status: ✅ Done\n")]
    if order == "status-first":
        actions.reverse()
    for action in actions:
        action()
        commit(root, "separate auto-sync write")
    return metadata


@pytest.mark.parametrize("pattern", ["board-first", "status-first", "routing"])
def test_audited_async_patterns_expire_at_actual_instant(workspace, pattern):
    root, task, scratch = workspace
    data = legacy_close(root, task, pattern)
    if pattern == "routing":
        for lane in ("Review/PR", "Done"):
            data["transitions"].append({"fromLane": data["currentLane"], "toLane": lane,
                "at": retention.iso(NOW + timedelta(days=2)), "reason": "descriptive routing"})
            data["currentLane"] = lane
            (task / "kanban.json").write_text(json.dumps(data))
            commit(root, "board route without canonical reopen")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), (HISTORICAL[pattern], result)


def test_non_kanban_owner_records_once_and_reclose_replaces_identity(workspace):
    root, task, _ = workspace
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    finalizer.set_checklist_closed(task / "checklist.md", actor="fixture", judgment="accepted")
    text = (task / "checklist.md").read_text()
    assert "**Closed at:**" in text and "**Closure ID:**" in text, HISTORICAL["non-kanban"]
    assert not finalizer.set_checklist_closed(task / "checklist.md", actor="other")
    assert (task / "checklist.md").read_text() == text
    (task / "checklist.md").write_text(text.replace("✅ Done", "🟡 In progress"))
    finalizer.set_checklist_closed(task / "checklist.md", actor="fixture")
    assert (task / "checklist.md").read_text().split("**Closure ID:**")[1] != text.split("**Closure ID:**")[1]


def modern_close(root, task, at=NOW, status="✅ Done"):
    from task_closure import record
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    if (task / "kanban.json").exists():
        (task / "kanban.json").unlink()
    commit(root, "non-Kanban open")
    text = record(f"## Status: {status}\n", (retention.iso(at), "a" * 32))
    (task / "checklist.md").write_text(text)
    commit(root, "owned status and instant together")
    return text


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
@pytest.mark.parametrize("at", ["2026-10-23T11:31:14Z", "2026-10-22T22:22:16Z", "2026-10-23T13:31:14+02:00"])
def test_nonkanban_positive_controls_exact_subsecond_boundary(workspace, status, at):
    root, task, scratch = workspace
    epoch = retention.instant(at)
    modern_close(root, task, epoch, status)
    audit = retention.sweep(root, now=retention.instant("2026-10-28T18:00:00Z"))
    assert audit["counts"]["retained"] == 1 and scratch.exists(), audit
    before = retention.sweep(root, apply=True, now=epoch + timedelta(days=7, microseconds=-1))
    assert before["counts"]["retained"] == 1 and scratch.exists(), before
    result = retention.sweep(root, apply=True, now=epoch + timedelta(days=7))
    assert result["counts"]["deleted"] == 1 and not scratch.exists(), result


@pytest.mark.parametrize("order", ["board-first", "status-first"])
def test_split_tail_uncommitted_event_refuses_then_committed_accepts(workspace, order):
    root, task, scratch = workspace
    metadata = prepare(root, task)
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": retention.iso(NOW),
                                "reason": "finalize helper — task closed"}]
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", str(task / ("kanban.json" if order == "board-first" else "checklist.md")))
    git(root, "commit", "-m", "one half of close committed")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result
    commit(root, "remaining close committed")
    assert retention.sweep(root, apply=True, now=NOW + timedelta(days=8))["counts"]["deleted"] == 0

@pytest.mark.parametrize("change", ["notes", "board", "date", "status", "id"])
def test_modern_semantic_effect_fence(workspace, monkeypatch, change):
    root, task, scratch = workspace
    text = modern_close(root, task)
    original = retention.remove_scratch
    def race(*args, **kwargs):
        if change == "board":
            data = canonical()
            data["currentLane"] = "Review/PR"
            (task / "kanban.json").write_text(json.dumps(data))
        else:
            changed = {"notes": text + "\nNotes observation\n",
                       "date": text.replace(retention.iso(NOW), retention.iso(NOW + timedelta(days=1))),
                       "status": text.replace("✅ Done", "🟡 In progress"),
                       "id": text.replace("a" * 32, "b" * 32)}[change]
            (task / "checklist.md").write_text(changed)
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "remove_scratch", race)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 1, result
    assert not scratch.exists()


@pytest.mark.parametrize("modern", [False, True])
def test_reopen_reclose_identical_final_bytes_never_reuses_old_clock(workspace, modern):
    root, task, scratch = workspace
    if modern:
        text = modern_close(root, task)
    else:
        legacy_close(root, task, "status-first")
        text = (task / "checklist.md").read_text()
    (task / "checklist.md").write_text(text.replace("✅ Done", "🟡 In progress"))
    commit(root, "actual canonical reopen")
    (task / "checklist.md").write_text(text)
    commit(root, "reclose with stale evidence and identical final bytes")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == int(modern), result
    assert scratch.exists() is (not modern)


def test_explicit_resolution_preserves_date_and_attribution_then_commits(workspace):
    from task_closure import resolve_legacy, fact
    root, task, scratch = workspace
    data = legacy_close(root, task, "status-first")
    path = task / "checklist.md"
    text = path.read_text() + "\nTask completion accepted by original actor.\n"
    path.write_text(text)
    commit(root, "original attribution")
    board = (task / "kanban.json").read_bytes()
    resolved = resolve_legacy(root, task, text, data)
    assert fact(resolved)[0] == retention.iso(NOW)
    assert "accepted by original actor" in resolved
    path.write_text(resolved)
    result = retention.sweep(root, now=NOW + timedelta(days=8))
    assert result["counts"]["eligible"] == 1
    commit(root, "explicit owner-backed historical resolution")
    assert resolve_legacy(root, task, resolved, data) == resolved
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 1 and not scratch.exists(), result
    assert (task / "kanban.json").read_bytes() == board


@pytest.mark.parametrize("fault,reason", [("missing", "Closed at"), ("ordering", None),
    ("shallow", None), ("truncated", None), ("future", "future Closed at"), ("malformed", "malformed")])
def test_distinct_actionable_diagnostics(workspace, monkeypatch, fault, reason):
    root, task, scratch = workspace
    at = {"missing": None, "future": NOW + timedelta(days=1), "malformed": "2026-09-21"}.get(fault, NOW)
    data = legacy_close(root, task, "status-first", at=at)
    if fault == "ordering":
        data["transitions"].insert(0, {"toLane": "Coding", "at": retention.iso(NOW + timedelta(days=1))})
    elif fault in ("shallow", "truncated"):
        original = retention.snapshot
        def uncertain(*args, **kwargs):
            value = original(*args, **kwargs)
            if fault == "shallow":
                value["shallow"] = True
            else:
                key = str(task.relative_to(root))
                value["histories"][key] = value["histories"][key][:1]
                value["truncated"] = {key}
            return value
        monkeypatch.setattr(retention, "snapshot", uncertain)
    if fault == "ordering":
        (task / "kanban.json").write_text(json.dumps(data))
        commit(root, "adverse evidence")
    if fault != "missing":
        (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(at) if hasattr(at, 'tzinfo') else at}\n")
    result = retention.sweep(root, now=NOW)
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result
    if reason:
        assert reason in result["items"][0]["reason"], result
    else:
        assert result["counts"]["retained"] == 1


def test_inspection_is_read_only_for_all_inputs_refs_and_ledger(workspace):
    root, task, scratch = workspace
    modern_close(root, task)
    paths = [p for p in root.rglob("*") if p.is_file() and ".git" not in p.parts]
    before = {p: p.read_bytes() for p in paths}
    refs = git(root, "show-ref")
    result = retention.sweep(root, now=NOW + timedelta(days=8))
    assert result["counts"]["eligible"] == 1
    assert all(p.read_bytes() == raw for p, raw in before.items())
    assert git(root, "show-ref") == refs
    assert not (root / "scratch.noindex/.pivan-maintenance").exists()


@pytest.mark.parametrize("status,kanban,close_flags", [
    ("✅ Done", False, ()),
    ("✅ Done", True, ()),
    ("❌ Cancelled", True, ("--cancel",)),
])
def test_public_undated_terminal_close_records_once(tmp_path, status, kanban, close_flags):
    from fixtures.task_completion_workspace import make_workspace
    from harness_kit import cli, isolated_env
    from task_closure import fact, remove
    from task_retention_policy import instant
    root = tmp_path / "undated legacy"
    root.mkdir()
    task = make_workspace(root, status=status, kanban=kanban)
    path = task / "checklist.md"
    before = path.read_text()
    earliest = datetime.now(timezone.utc).replace(microsecond=0)

    def close(*flags):
        result = cli(AGENT.parents[1] / "tests/fixtures/fixture_git_cli.py", AGENT.parents[1], "--workspace", root,
                     "task-finalize", task, "--close-authorized", *flags, env=isolated_env(), cwd=root, timeout=30)
        assert result.returncode == 0, result.stdout + result.stderr

    close(*close_flags)
    after = path.read_text()
    at, _ = fact(after)
    assert earliest <= instant(at) <= datetime.now(timezone.utc)
    assert remove(after) == before
    board = task / "kanban.json"
    if kanban:
        expected = ("Done", "Complete") if status == "✅ Done" else ("Cancelled", "Cancelled")
        data = json.loads(board.read_text())
        assert (data["currentLane"], data["substate"]) == expected
        (event,) = data["transitions"]
        assert (event["at"], event["toLane"]) == (at, expected[0])
    else:
        assert not board.exists()
    board_before_retry = board.read_bytes() if kanban else None
    close()
    assert path.read_text() == after
    if kanban:
        assert board.read_bytes() == board_before_retry


def test_nonkanban_missing_date_resolution_never_fabricates_now(workspace):
    from task_closure import resolve_legacy
    root, task, _ = workspace
    path = task / "checklist.md"
    path.write_text("## Status: 🟡 In progress\n")
    commit(root, "historical open")
    path.write_text("## Status: ✅ Done\nTask completion accepted by original.\n")
    commit(root, "historical non-Kanban undated close")
    text = path.read_text()
    with pytest.raises(ValueError):
        resolve_legacy(root, task, text, None)
    assert path.read_text() == text


@pytest.mark.parametrize("mode", ["resolve", "dry-run", "no-authority", "missing"])
def test_public_finalizer_resolution_only_touches_owned_fact(tmp_path, mode):
    import os
    import subprocess
    from fixtures.task_completion_workspace import make_workspace
    root = tmp_path / "resolution workspace"
    root.mkdir()
    task = make_workspace(root)
    path = task / "checklist.md"
    text = path.read_text().replace("🟡 In progress", "✅ Done") + "\nTask completion accepted by original.\n"
    path.write_text(text)
    commit(root, "status persisted before board")
    metadata = json.loads((task / "kanban.json").read_text())
    if mode != "missing":
        metadata["currentLane"] = "Done"
        metadata["transitions"].append({"at": retention.iso(NOW), "fromLane": "Review/PR", "toLane": "Done",
                                         "reason": "finalize helper — task closed"})
        (task / "kanban.json").write_text(json.dumps(metadata))
        commit(root, "separate dated owner event")
    before = {p: p.read_bytes() for p in root.rglob("*") if p.is_file() and ".git" not in p.parts}
    args = [sys.executable, str(AGENT.parents[1] / "tests/fixtures/fixture_git_cli.py"), str(AGENT.parents[1]), "--workspace", str(root),
            "task-finalize", str(task), "--resolve-closure"]
    if mode != "no-authority":
        args.append("--close-authorized")
    if mode == "dry-run":
        args.append("--dry-run")
    env = {key: value for key, value in os.environ.items() if not key.startswith(("PIVAN_", "GIT_")) and key != "BASH_ENV"}
    result = subprocess.run(args, env=env, cwd=root, capture_output=True, text=True, timeout=30)
    assert result.returncode == (0 if mode in ("resolve", "dry-run") else 2), result.stdout + result.stderr
    if mode == "missing":
        assert "RESULT: finalized-partial" in result.stdout
        assert "Lifecycle preexisting: yes" in result.stdout
        assert "Lifecycle written this invocation: no" in result.stdout
        assert "Pending/refused tail: closure resolution" in result.stdout
        assert "--close-authorized --resolve-closure" in result.stdout
    for file, raw in before.items():
        if file == path and mode == "resolve":
            assert "**Closed at:** " + retention.iso(NOW) in file.read_text()
            assert "accepted by original" in file.read_text()
        else:
            assert file.read_bytes() == raw, file
    assert (task / ".lock").exists(), "resolution does not replay close tails or remove locks"


@pytest.mark.parametrize("order", ["board-first", "status-first"])
def test_preclose_done_then_actual_close_across_commits(workspace, order):
    root, task, scratch = workspace
    metadata = prepare(root, task)
    metadata["currentLane"] = "Done"
    metadata["transitions"] = [{"toLane": "Done", "fromLane": "Coding", "at": retention.iso(NOW - timedelta(days=30)),
                                "reason": "preclose board destination, not actual closure"}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    commit(root, "preclose Done lane")
    metadata["transitions"].append({"toLane": "Done", "fromLane": "Done", "at": retention.iso(NOW),
                                    "reason": "finalize helper — task closed"})
    actions = [lambda: (task / "kanban.json").write_text(json.dumps(metadata)),
               lambda: (task / "checklist.md").write_text("## Status: ✅ Done\n")]
    if order == "status-first":
        actions.reverse()
    for action in actions:
        action()
        commit(root, "async actual close write")
    metadata["currentLane"] = "Review/PR"
    metadata["transitions"].append({"toLane": "Review/PR", "fromLane": "Done", "at": retention.iso(NOW + timedelta(days=1)),
                                    "reason": "descriptive delivery routing"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    commit(root, "later board route")
    assert retention.sweep(root, now=NOW + timedelta(days=6))["counts"]["skipped"] == 1
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result


def test_uncommitted_additional_actual_close_event_is_not_ignored(workspace):
    root, task, scratch = workspace
    metadata = legacy_close(root, task, "board-first")
    metadata["transitions"].append({"toLane": "Done", "at": retention.iso(NOW + timedelta(days=1)),
                                    "reason": "finalize helper — task closed"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result


def test_real_history_truncation_and_shallow_never_invent_age(workspace):
    root, task, scratch = workspace
    import subprocess
    from harness_kit import isolated_env
    modern_close(root, task)
    path = (task / "checklist.md").relative_to(root).as_posix()
    text = (task / "checklist.md").read_text()
    branch, closed = git(root, "branch", "--show-current"), int(git(root, "log", "-1", "--format=%ct"))
    stream = [f"reset refs/heads/{branch}\nfrom {git(root, 'rev-parse', 'HEAD')}\n"]
    for number in range(129):
        text += f"\nObservation {number}\n"
        data, message = text.encode(), f"bookkeeping {number}\n".encode()
        stream.append(f"commit refs/heads/{branch}\n"
                      f"committer Fixture <fixture@example.invalid> {closed + 1 + number} +0000\n"
                      f"data {len(message)}\n{message.decode()}M 100644 inline {path}\ndata {len(data)}\n{text}\n")
    subprocess.run(["git", "-C", str(root), "fast-import", "--quiet"], input="".join(stream).encode(), check=True,
                   env=isolated_env({"GIT_CONFIG_NOSYSTEM": "1"}))
    git(root, "reset", "--quiet", "--hard")
    assert int(git(root, "rev-list", "--count", "HEAD", "--", path)) >= 130
    result = retention.sweep(root, now=NOW + timedelta(days=8))
    assert result["counts"]["eligible"] == 1, result
    (root / ".git/shallow").write_text(git(root, "rev-parse", "HEAD") + "\n")
    result = retention.sweep(root, now=NOW + timedelta(days=8))
    assert result["counts"]["eligible"] == 1 and scratch.exists(), result


def test_unavailable_committed_board_object_is_history_not_absence(workspace, monkeypatch):
    import task_retention_provenance as provenance
    root, task, scratch = workspace
    legacy_close(root, task, "status-first")
    original = provenance.committed_file
    monkeypatch.setattr(provenance, "committed_file", lambda root, revision, path:
                        None if path.endswith("kanban.json") else original(root, revision, path))
    result = retention.sweep(root, now=NOW + timedelta(days=8))
    assert scratch.exists(), result


def test_real_owner_reopen_reclose_gets_new_seven_days(workspace, monkeypatch):
    import task_closure
    from datetime import datetime, timezone
    root, task, scratch = workspace
    text = modern_close(root, task, NOW - timedelta(days=30))
    (task / "checklist.md").write_text(text.replace("✅ Done", "🟡 In progress"))
    commit(root, "genuine reopen retains old evidence, not its permission")
    class Clock(datetime):
        @classmethod
        def now(cls, tz=timezone.utc):
            return NOW
    monkeypatch.setattr(task_closure, "datetime", Clock)
    finalizer.set_checklist_closed(task / "checklist.md", actor="fixture")
    commit(root, "genuine owned reclose")
    assert task_closure.fact((task / "checklist.md").read_text())[0] == retention.iso(NOW)
    assert retention.sweep(root, now=NOW + timedelta(days=7, microseconds=-1))["counts"]["retained"] == 1
    assert retention.sweep(root, apply=True, now=NOW + timedelta(days=7))["counts"]["deleted"] == 1
    assert not scratch.exists()


def test_later_actual_close_reaffirmation_preserves_original_age(workspace):
    root, task, scratch = workspace
    metadata = legacy_close(root, task, "status-first")
    metadata["transitions"].append({"toLane": "Done", "fromLane": "Done", "at": retention.iso(NOW + timedelta(days=6)),
                                    "reason": "finalize helper — task closed"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    commit(root, "later owner reaffirmation without canonical reopen")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result


def test_committed_replacement_date_cannot_expire_early(workspace):
    root, task, scratch = workspace
    metadata = legacy_close(root, task, "board-first")
    metadata["transitions"][-1]["at"] = retention.iso(NOW - timedelta(days=30))
    (task / "kanban.json").write_text(json.dumps(metadata))
    commit(root, "conflicting replacement of historical owner instant")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=1))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result
    assert "Closed at" in result["items"][0]["reason"], result


@pytest.mark.parametrize("modern", [False, True])
def test_removed_then_reintroduced_old_evidence_cannot_cross_reopen(workspace, modern):
    root, task, scratch = workspace
    if modern:
        text = modern_close(root, task)
        board = None
    else:
        legacy_close(root, task, "board-first")
        text = (task / "checklist.md").read_text()
        board = (task / "kanban.json").read_bytes()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    if board:
        (task / "kanban.json").unlink()
    commit(root, "reopen stripped old closure metadata")
    (task / "checklist.md").write_text(text)
    if board:
        (task / "kanban.json").write_bytes(board)
    commit(root, "identical stale final bytes reintroduced after reopen")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert result["counts"]["deleted"] == int(modern), result
    assert scratch.exists() is (not modern)


def test_operator_wording(workspace):
    root, task, scratch = workspace
    legacy_close(root, task, "board-first")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert result["counts"]["deleted"] == 0 and scratch.exists(), result
    assert "Closed at" in result["items"][0]["reason"]
