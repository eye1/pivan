from dataclasses import dataclass
import json
from pathlib import Path

import pytest

from harness_kit import (
    EPIC, HARNESS_ROOT, build_task, cli, git, head, init_repo_with_remote, isolated_env, repo_catalog_data, write_raw,
)
from task_scratch import path_identity, task_scratch_path
from task_worktree_owner import NAME, bind, registration_paths


REPO = "pivan-workspace"
TASK = Path("epics") / EPIC / "T0999-recover-base"
CATALOG = TASK.parent / "repos.json"
STATE = TASK / "trace.md"
BRANCH = "task-feature"
REPLACEMENT = "reviewed-replacement"
SOURCE_CLI = HARNESS_ROOT / "cli.py"
FIXTURE_CLI = (HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py", HARNESS_ROOT)


def prepare(workspace):
    build_task(workspace / TASK)
    write_raw(workspace / CATALOG, json.dumps(repo_catalog_data(), indent=2) + "\n")
    write_raw(workspace / "README.md", "# Workspace\n\n| [E0001-example](example) | 0% |\n")


def commit(root, path, text):
    write_raw(root / path, text)
    git(root, "add", "--", str(path))
    git(root, "commit", "-m", f"change {path}")
    return head(root)


@dataclass
class Incident:
    workspace: Path
    publisher: Path
    worktrees: Path
    remote: Path

    @property
    def task(self):
        return self.workspace / TASK

    @property
    def source(self):
        return self.worktrees / REPO / BRANCH

    @property
    def replacement(self):
        return self.worktrees / REPO / REPLACEMENT

    @property
    def receipt(self):
        return task_scratch_path(self.task, self.workspace, category="evidence") / "base-recovery" / (REPLACEMENT + ".json")

    def invoke(self, command, *args, real_cli=False):
        entry = (SOURCE_CLI,) if real_cli else FIXTURE_CLI
        env = isolated_env({"PIVAN_WORKTREE_ROOT": str(self.worktrees)}, workspace=self.workspace, drop_prefixes=("GIT_",))
        return cli(*entry, command, self.task, *args, env=env, timeout=90)

    def recover(self, *commits, real_cli=False):
        selects = [arg for commit_id in commits for arg in ("--commit", commit_id)]
        return self.invoke("task-base-recover", "--branch", BRANCH, "--replacement", REPLACEMENT, "--json",
                           *selects, real_cli=real_cli)

    def inspect(self, *, real_cli=False):
        return self.invoke("task-base-recover", "--inspect", "--replacement", REPLACEMENT, "--json", real_cli=real_cli)

    def advance(self, path=STATE, text="remote operational task-state change\n"):
        tip = commit(self.publisher, path, text)
        git(self.publisher, "push", "origin", "main")
        return tip

    def allocations(self):
        scratch = task_scratch_path(self.task, self.workspace)
        registrations = git(self.workspace, "worktree", "list", "--porcelain").stdout.splitlines()
        return (head(self.workspace), (self.task / "kanban.json").read_bytes(),
                (scratch / "source-worktree").readlink(), (scratch / "source-worktrees" / REPO).readlink(),
                [line for line in registrations if line.startswith(("worktree ", "branch "))],
                sorted(self.source.parent.iterdir()))


@pytest.fixture
def incident(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path, prepare=prepare)
    publisher = tmp_path / "publisher"
    git(tmp_path, "clone", str(remote), str(publisher))
    git(publisher, "config", "user.name", "Fixture publisher")
    git(publisher, "config", "user.email", "fixture@example.invalid")
    git(publisher, "config", "commit.gpgsign", "false")
    world = Incident(ws.resolve(), publisher.resolve(), (tmp_path / "worktrees").resolve(), remote.resolve())
    setup = world.invoke("task-source-setup", "--repo", REPO, "--repo-path", ws, "--branch", BRANCH)
    assert setup.returncode == 0, (setup.stdout, setup.stderr)
    return world


def outcome(result, status, code=0):
    assert result.returncode == code, (result.stdout, result.stderr)
    assert result.json["status"] == status, result.json
    return result.json


@pytest.mark.parametrize("reviewed", [False, True], ids=["before-edits", "after-reviewed-catalog"])
def test_source_cli_integrates_without_replacement(incident, reviewed):
    root = incident.source
    start = head(root)
    commits = []
    if reviewed:
        commits.append(commit(root, CATALOG, json.dumps(repo_catalog_data("catalog-review"), indent=2) + "\n"))
    before = incident.allocations()
    feature = head(root)
    patch = git(root, "diff", "--binary", start, feature).stdout
    base = incident.advance()
    refused = outcome(incident.recover(*commits, real_cli=True), "refused", 1)
    assert refused["reason"] == "recovery-retired" and not refused["fetched"]
    assert head(root, "origin/main") == start and head(root) == feature
    assert not incident.receipt.exists() and not incident.replacement.exists()
    args = ("task-base-sync", "--repo", REPO, "--branch", BRANCH, "--json")
    facts = outcome(incident.invoke(*args, real_cli=True), "merged" if reviewed else "fast-forwarded")
    assert facts["beforeHead"] == feature and facts["baseHead"] == head(root, "origin/main") == base
    assert facts["incomingPaths"] == [str(STATE)] and not facts["operationalPaths"]
    assert git(root, "diff", "--binary", base, "HEAD").stdout == patch
    history = git(root, "rev-list", "--parents", f"{base}..HEAD").stdout.splitlines()
    assert history == ([f"{head(root)} {feature} {base}", f"{feature} {start}"] if reviewed else [])
    assert outcome(incident.invoke(*args), "up-to-date")["head"] == facts["head"] == head(root)
    assert incident.allocations() == before and not incident.replacement.exists()
    print(json.dumps(dict(retired=refused, sync=facts, history=history, patch=patch, defaultsPreserved=True)))


def test_retired_request_does_not_adopt_colliding_replacement(incident):
    git(incident.workspace, "worktree", "add", "-b", REPLACEMENT, str(incident.replacement), "main")
    foreign = commit(incident.replacement, "other.txt", "foreign\n")
    incident.advance()
    before = incident.allocations()
    assert outcome(incident.recover(), "refused", 1)["reason"] == "recovery-retired"
    assert outcome(incident.inspect(), "refused", 1)["reason"] == "no-attempt"
    assert head(incident.replacement) == foreign and not incident.receipt.exists()
    assert incident.allocations() == before and head(incident.source, "origin/main") == head(incident.source)


def retained(incident, stage):
    root = incident.replacement
    first = commit(incident.source, "reviewed.txt", "deliverable\n")
    pending = commit(incident.source, CATALOG, "feature edits\n")
    base = incident.advance(CATALOG, "base edits\n")
    git(incident.workspace, "fetch", "origin")
    git(incident.workspace, "worktree", "add", "-b", REPLACEMENT, str(root), base)
    bind(root, incident.workspace, incident.task, created=True)
    record = dict(schemaVersion=1, task=str(incident.task), taskIdentity=path_identity(incident.task),
                  workspaceIdentity=path_identity(incident.workspace), status=stage, repo=REPO, fetched=True,
                  sourceBranch=BRANCH, sourceWorktree=str(incident.source), sourceHead=pending,
                  replacementBranch=REPLACEMENT, replacementWorktree=str(root), replacementHead=None,
                  base="main", baseHead=base, applied=[], pendingCommit=None, requestedCommits=[first, pending])
    if stage != "allocating":
        git(root, "cherry-pick", first)
        record.update(replacementHead=head(root), applied=[dict(source=first, replacement=head(root))])
        if stage == "recovered":
            record.update(requestedCommits=[first], diffPaths=["reviewed.txt"])
        else:
            record.update(pendingCommit=pending)
            if stage == "conflicted":
                assert git(root, "cherry-pick", "--no-commit", pending, check=False).returncode == 1
                record.update(conflictPaths=[str(CATALOG)])
            else:
                write_raw(root / CATALOG, "unconfirmed index changes\n")
                git(root, "add", str(CATALOG))
    task_scratch_path(incident.task, incident.workspace, category="evidence", create=True)
    write_raw(incident.receipt, json.dumps(record))
    return record


@pytest.mark.parametrize("stage", ["allocating", "transferring", "conflicted", "recovered"])
def test_inspect_and_retry_only_observe_retained_progress(incident, stage):
    record = retained(incident, stage)
    root = incident.replacement
    incident.advance()
    index = registration_paths(root)[0] / "index"
    before = incident.allocations(), incident.receipt.read_bytes(), index.read_bytes(), head(root), head(incident.source)
    facts = outcome(incident.inspect(real_cli=True), "inspected")
    retry = outcome(incident.recover(*record["requestedCommits"], real_cli=True), "refused", 1)
    assert retry["reason"] == "attempt-exists"
    for result in (facts, retry):
        assert result["recordedStatus"] == stage and result["fetched"] is False
        for key in ("replacementHead", "requestedCommits", "pendingCommit", "applied", "baseHead"):
            assert result[key] == record[key]
        observed = result["observed"]
        assert observed["head"] == head(root) and observed["pathPresent"]
        assert observed["conflictPaths"] == ([str(CATALOG)] if stage == "conflicted" else [])
        if stage == "transferring":
            assert observed["stagedPaths"] == [str(CATALOG)]
    assert head(root, "origin/main") == record["baseHead"]
    assert before == (incident.allocations(), incident.receipt.read_bytes(), index.read_bytes(), head(root), head(incident.source))
    print(json.dumps(dict(inspection=facts, retry=retry, preserved=True)))


@pytest.mark.parametrize("change", ["missing", "branch", "owner", "task", "replacement"])
def test_retained_attempt_never_adopts_another_target(incident, change):
    record = retained(incident, "allocating")
    root = incident.replacement
    if change == "missing":
        root.rename(root.with_name("moved"))
    elif change == "branch":
        git(root, "switch", "-c", "foreign")
    elif change == "owner":
        write_raw(registration_paths(root)[0] / NAME, "{}")
    else:
        record["task" if change == "task" else "replacementBranch"] = "foreign"
        write_raw(incident.receipt, json.dumps(record))
        assert outcome(incident.inspect(), "refused", 1)["observed"] is None
        assert outcome(incident.recover(), "refused", 1)["observed"] is None
        return
    facts = outcome(incident.inspect(), "inspected")
    assert facts["observed"]["head"] is None and facts["observed"]["conflictPaths"] is None
    assert facts["observed"]["pathPresent"] == (change != "missing")
    assert outcome(incident.recover(), "refused", 1)["reason"] == "attempt-exists"
    assert root.exists() == (change != "missing")
