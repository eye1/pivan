from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from fixtures.task_completion_workspace import make_workspace

import pr_change_size as engine
import pr_change_size_record as record

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
REPOSITORY = "example/fixture"
PR_URL = f"https://github.com/{REPOSITORY}/pull/42"


def load_script(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), AGENT / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def git(repo, *args):
    base = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True,
                          env=base).stdout.strip()


class FakeGh:
    def __init__(self, *, merge_commit=None, headlines=("Squashed change",), fail_comments=False, state="MERGED"):
        self.merge_commit, self.headlines, self.fail_comments, self.state = merge_commit, list(headlines), fail_comments, state
        self.comments: dict[int, str] = {}
        self.calls: list[list[str]] = []
        self.next_id = 100

    def __call__(self, args, stdin=None):
        self.calls.append(list(args))
        if args[:2] == ["pr", "view"]:
            fields = args[args.index("--json") + 1]
            if fields == "commits":
                return json.dumps({"commits": [{"messageHeadline": line} for line in self.headlines]})
            return json.dumps({"state": self.state, "mergeCommit": {"oid": self.merge_commit}})
        if self.fail_comments:
            raise record.RecordError("comment API unavailable")
        if args[0] == "api" and "--paginate" in args:
            return "".join(f"{key}\n" for key, body in self.comments.items() if engine.COMMENT_MARKER in body)
        if args[0] == "api" and "--jq" in args:
            return self.comments[int(args[1].rsplit("/", 1)[1])]
        if args[:3] == ["api", "-X", "PATCH"]:
            self.comments[int(args[3].rsplit("/", 1)[1])] = json.loads(stdin)["body"]
            return ""
        if args[:3] == ["api", "-X", "POST"]:
            self.next_id += 1
            self.comments[self.next_id] = json.loads(stdin)["body"]
            return ""
        raise AssertionError(f"unexpected gh call {args}")

    def posted(self, kind):
        return [c for c in self.calls if c[:3] == ["api", "-X", kind]]


@pytest.fixture
def scene(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    git(source, "init", "-q", "-b", "main")
    git(source, "config", "user.email", "t@example.invalid")
    git(source, "config", "user.name", "t")
    git(source, "config", "commit.gpgsign", "false")
    git(source, "remote", "add", "origin", f"https://github.com/{REPOSITORY}.git")
    (source / "src").mkdir()
    (source / "src/a.ts").write_text("a\n")
    git(source, "add", "-A")
    git(source, "commit", "-qm", "seed")
    base = git(source, "rev-parse", "HEAD")
    (source / "src/a.ts").write_text("a\nb\nc\n")
    (source / "docs").mkdir()
    (source / "docs/x.md").write_text("doc\n")
    git(source, "add", "-A")
    git(source, "commit", "-qm", "Squashed change")
    merge = git(source, "rev-parse", "HEAD")
    pr = {"number": 42, "url": PR_URL, "state": "MERGED", "ci": "success", "taskLink": None}
    (tmp_path / "ws").mkdir()
    task = make_workspace(tmp_path / "ws", repositories=[
        {"name": "fixture", "baseBranch": "main", "featureBranch": "t", "deployTarget": None, "pullRequests": [pr]}])
    return type("Scene", (), {"source": source, "base": base, "merge": merge, "task": task})


def stored(task):
    metadata = json.loads((task / "kanban.json").read_text())
    return metadata["repositories"][0]["pullRequests"][0].get("changeSize")


def test_merge_event_records_once_and_posts_one_comment(scene):
    gh = FakeGh(merge_commit=scene.merge)
    first = record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                                checkout=scene.source, strategy="squash", gh=gh)
    assert first["record"] == "recorded" and first["comment"] == "created" and first["warnings"] == []
    saved = stored(scene.task)
    assert saved["baseCommit"] == scene.base and saved["mergeCommit"] == scene.merge
    assert saved["rulesSource"] == "default" and saved["totals"]["headline"]["linesAdded"] == 3
    assert len(gh.comments) == 1
    before = (scene.task / "kanban.json").read_bytes()
    second = record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                                 checkout=scene.source, strategy="squash", gh=gh)
    assert second["record"] == "already-recorded" and second["comment"] == "unchanged"
    assert (scene.task / "kanban.json").read_bytes() == before
    assert len(gh.comments) == 1 and gh.posted("POST") != [] and len(gh.posted("POST")) == 1 and gh.posted("PATCH") == []


def test_rerun_updates_the_same_comment_in_place(scene):
    gh = FakeGh(merge_commit=scene.merge)
    record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                        checkout=scene.source, strategy="squash", gh=gh)
    (comment_id,) = gh.comments
    gh.comments[comment_id] = engine.COMMENT_MARKER + "\nstale body"
    record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                        checkout=scene.source, strategy="squash", gh=gh)
    assert list(gh.comments) == [comment_id] and "stale body" not in gh.comments[comment_id]
    assert len(gh.posted("PATCH")) == 1 and len(gh.posted("POST")) == 1


def test_comment_failure_still_records_and_next_event_posts_it(scene):
    broken = FakeGh(merge_commit=scene.merge, fail_comments=True)
    result = record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                                 checkout=scene.source, strategy="squash", gh=broken)
    assert result["record"] == "recorded" and result["comment"] == "failed"
    assert any("comment not posted" in line for line in result["warnings"]) and stored(scene.task)
    healthy = FakeGh(merge_commit=scene.merge)
    retry = record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                                gh=healthy, checkout=scene.source)
    assert retry["record"] == "already-recorded" and retry["comment"] == "created"


def test_measurement_failure_never_raises_and_leaves_the_record_missing(scene):
    gh = FakeGh(merge_commit=scene.merge)
    result = record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit="f" * 40,
                                 checkout=scene.source, strategy="squash", gh=gh)
    assert result["record"] == "failed" and result["warnings"] and stored(scene.task) is None
    assert gh.posted("POST") == []
    no_checkout = record.record_merge(scene.task, repository="other/repo", number=42, merge_commit=scene.merge,
                                      checkout=scene.source, gh=gh)
    assert no_checkout["record"] == "failed" and stored(scene.task) is None


def test_unknown_task_entry_warns_but_still_comments(scene):
    gh = FakeGh(merge_commit=scene.merge)
    result = record.record_merge(scene.task, repository=REPOSITORY, number=99, merge_commit=scene.merge,
                                 checkout=scene.source, strategy="squash", gh=gh)
    assert result["record"] == "no-entry" and result["comment"] == "created"
    assert stored(scene.task) is None


def test_recorded_kanban_still_validates_and_old_readers_ignore_the_field(scene):
    record.record_merge(scene.task, repository=REPOSITORY, number=42, merge_commit=scene.merge,
                        checkout=scene.source, strategy="squash", gh=FakeGh(merge_commit=scene.merge))
    validator = load_script("rh-kanban-json-validate")
    data = json.loads((scene.task / "kanban.json").read_text())
    validator.validate(data, profile="active")
    again = json.loads(json.dumps(data))
    again["repositories"][0]["pullRequests"][0].pop("changeSize")
    validator.validate(again, profile="active")


def test_rebase_merge_base_is_the_commit_before_the_replayed_series(tmp_path):
    repo = tmp_path / "r"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.email", "t@example.invalid")
    git(repo, "config", "user.name", "t")
    git(repo, "config", "commit.gpgsign", "false")
    for name in ("seed", "one", "two"):
        (repo / f"{name}.txt").write_text(name)
        git(repo, "add", "-A")
        git(repo, "commit", "-qm", name)
    tip = git(repo, "rev-parse", "HEAD")
    seed = git(repo, "rev-parse", "HEAD~2")
    assert record.base_commit_for(repo, tip, lambda: ["one", "two"], "rebase") == seed
    assert record.base_commit_for(repo, tip, lambda: ["one"], "rebase") == git(repo, "rev-parse", "HEAD~1")
    assert record.base_commit_for(repo, tip, lambda: ["one", "two"], "squash") == git(repo, "rev-parse", "HEAD~1")


def test_merge_commit_base_is_the_first_parent(tmp_path):
    repo = tmp_path / "r"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.email", "t@example.invalid")
    git(repo, "config", "user.name", "t")
    git(repo, "config", "commit.gpgsign", "false")
    (repo / "a").write_text("a")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "a")
    git(repo, "switch", "-qc", "feature")
    (repo / "b").write_text("b")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "b")
    git(repo, "switch", "-q", "main")
    (repo / "c").write_text("c")
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", "c")
    first_parent = git(repo, "rev-parse", "HEAD")
    git(repo, "merge", "--no-ff", "-qm", "merge", "feature")
    merge = git(repo, "rev-parse", "HEAD")
    assert record.base_commit_for(repo, merge, lambda: ["b"], "merge") == first_parent
    result = engine.measure_commits(repo, first_parent, merge)
    assert result["totals"]["all"]["files"] == 1


def test_monitor_sweep_records_provider_merged_prs_lacking_a_record(scene, monkeypatch):
    gh = FakeGh(merge_commit=scene.merge)
    monkeypatch.setattr(record, "find_checkout", lambda *a, **k: scene.source)
    metadata = json.loads((scene.task / "kanban.json").read_text())
    metadata["repositories"][0]["pullRequests"][0]["state"] = "OPEN"
    metadata["currentLane"], metadata["substate"] = "Review/PR", "PR open"
    (scene.task / "kanban.json").write_text(json.dumps(metadata))
    workspace = scene.task.parents[2]
    outcomes = record.sweep_merged(workspace, gh=gh, rotation=0)
    assert [o["record"] for o in outcomes] == ["recorded"] and outcomes[0]["comment"] == "created"
    assert stored(scene.task)["mergeCommit"] == scene.merge
    assert record.sweep_merged(workspace, gh=gh, rotation=0) == []
    assert len(gh.comments) == 1


def test_monitor_hook_never_raises_and_skips_unmerged_prs(scene, monkeypatch):
    remote = load_script("rh-kanban-remote-ci")
    gh = FakeGh(merge_commit=scene.merge, state="OPEN")
    monkeypatch.setattr(record, "default_gh", gh)
    metadata = json.loads((scene.task / "kanban.json").read_text())
    metadata["currentLane"], metadata["substate"] = "Review/PR", "PR open"
    (scene.task / "kanban.json").write_text(json.dumps(metadata))
    remote.record_merged_change_sizes(scene.task.parents[2])
    assert stored(scene.task) is None
    monkeypatch.setattr(record, "sweep_merged", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    remote.record_merged_change_sizes(scene.task.parents[2])


def test_finalize_backstop_fills_only_a_missing_record(scene, monkeypatch):
    finalize = load_script("rh-task-finalize")
    ctx = finalize.resolve_context(scene.task)
    gh = FakeGh(merge_commit=scene.merge)
    real = record.record_merge
    monkeypatch.setattr(record, "default_gh", gh)
    monkeypatch.setattr(record, "record_merge", lambda *a, **k: real(*a, checkout=scene.source, strategy="squash", **k))
    result = finalize.FinalizeResult(outcome="failed")
    finalize.backstop_change_size(ctx, result)
    assert stored(scene.task)["mergeCommit"] == scene.merge
    assert "recorded PR change-size breakdown" in result.changed
    calls_after_first = len(gh.calls)
    again = finalize.FinalizeResult(outcome="failed")
    finalize.backstop_change_size(ctx, again)
    assert len(gh.calls) == calls_after_first and again.changed == []


def test_finalize_backstop_never_blocks_completion_on_failure(scene, monkeypatch):
    finalize = load_script("rh-task-finalize")
    ctx = finalize.resolve_context(scene.task)
    monkeypatch.setattr(record, "backfill_missing", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    result = finalize.FinalizeResult(outcome="failed")
    assert finalize.backstop_change_size(ctx, result) is None
    assert result.blockers == [] and result.outcome == "failed"


def test_task_pr_merge_records_after_confirmed_merge_and_failures_do_not_change_the_result(scene, monkeypatch):
    merge = load_script("rh-task-pr-merge")
    seen = {}

    def fake_record(task, **kwargs):
        seen.update(kwargs, task=task)
        return {"record": "recorded", "comment": "created", "warnings": []}

    monkeypatch.setattr(record, "record_merge", fake_record)
    args = type("Args", (), {"task": str(scene.task), "strategy": "squash"})
    outcome = merge.record_change_size(args, scene.source, REPOSITORY, 42, scene.merge)
    assert outcome["record"] == "recorded"
    assert seen["repository"] == REPOSITORY and seen["number"] == 42 and seen["merge_commit"] == scene.merge
    assert seen["checkout"] == scene.source and seen["strategy"] == "squash"
    monkeypatch.setattr(record, "record_merge", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    failed = merge.record_change_size(args, scene.source, REPOSITORY, 42, scene.merge)
    assert failed["record"] == "failed"
