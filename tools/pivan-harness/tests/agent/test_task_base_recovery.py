from dataclasses import dataclass
import json
from pathlib import Path
import os
import shlex
import signal
import subprocess
import sys
import time

import pytest

from harness_kit import (
    EPIC, HARNESS_ROOT, build_task, cli, git, head, init_repo_with_remote, isolated_env, repo_catalog_data, write_raw,
)
from git_mutation_lock import git_mutation
from task_scratch import task_scratch_path
from task_worktree_owner import registration_paths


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

    def env(self, **overrides):
        return isolated_env({"PIVAN_WORKTREE_ROOT": str(self.worktrees), **overrides}, workspace=self.workspace,
                            drop_prefixes=("GIT_",))

    def invoke(self, command, *args, real_cli=False, **overrides):
        entry = (SOURCE_CLI,) if real_cli else FIXTURE_CLI
        return cli(*entry, command, self.task, *args, env=self.env(**overrides), timeout=90)

    def recover(self, *commits, **options):
        selects = [arg for commit_id in commits for arg in ("--commit", commit_id)]
        return self.invoke("task-base-recover", "--branch", BRANCH, "--replacement", REPLACEMENT, "--json",
                           *selects, **options)

    def inspect(self, *, real_cli=False):
        return self.invoke("task-base-recover", "--inspect", "--replacement", REPLACEMENT, "--json", real_cli=real_cli)

    def advance(self, path=STATE, text="remote operational task-state change\n"):
        tip = commit(self.publisher, path, text)
        git(self.publisher, "push", "origin", "main")
        return tip

    def preserved(self):
        scratch = task_scratch_path(self.task, self.workspace)
        rows = json.loads((self.task / "kanban.json").read_text())["repositories"]
        return (head(self.workspace), head(self.source),
                git(self.source, "status", "--porcelain").stdout, rows[0],
                (scratch / "source-worktree").readlink(), (scratch / "source-worktrees" / REPO).readlink())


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
    assert result.returncode == code, (result.json.get("message"), result.stdout, result.stderr)
    assert result.json["status"] == status, result.json
    return result.json


@pytest.mark.parametrize("reviewed", [False, True], ids=["before-edits", "after-reviewed-catalog"])
def test_source_cli_recovers_incident_shaped_refusal(incident, reviewed):
    commits = []
    if reviewed:
        catalog = repo_catalog_data("catalog-review")
        commits.append(commit(incident.source, CATALOG, json.dumps(catalog, indent=2) + "\n"))
        commit(incident.source, "unselected.txt", "not selected\n")
    preserved = incident.preserved()
    base = incident.advance()
    refused = incident.invoke("task-base-sync", "--repo", REPO, "--branch", BRANCH, "--json", real_cli=True)
    assert outcome(refused, "refused", 1)["reason"] == "workspace-task-state"
    facts = outcome(incident.recover(*commits, real_cli=True), "recovered")
    assert facts["baseHead"] == base and facts["sourceHead"] == preserved[1]
    assert facts["requestedCommits"] == commits
    assert [entry["source"] for entry in facts["applied"]] == commits
    assert facts["replacementHead"] == head(incident.replacement)
    assert git(incident.replacement, "diff", "--name-only", base, "HEAD").stdout.splitlines() == ([str(CATALOG)] if reviewed else [])
    assert git(incident.replacement, "rev-list", "--count", f"{base}..HEAD").stdout.strip() == str(len(commits))
    if reviewed:
        patch = git(incident.replacement, "diff", base, "HEAD").stdout
        selected = git(incident.source, "diff", commits[0] + "^", commits[0]).stdout
        assert patch == selected
    else:
        assert head(incident.replacement) == base
    assert incident.preserved() == preserved
    inspected = outcome(incident.inspect(real_cli=True), "inspected")
    assert inspected["recordedStatus"] == "recovered" and inspected["observed"]["head"] == facts["replacementHead"]
    print(json.dumps({"refusal": refused.json, "recovery": facts, "inspection": inspected,
                      "originalAndDefaultsPreserved": True}, sort_keys=True))


@pytest.mark.parametrize("kind", ["abbreviated", "duplicate", "upstream", "unrelated", "merge", "operational", "generated"])
def test_rejects_nonexact_or_operational_selections_before_allocation(incident, kind):
    start = head(incident.source)
    selected = commit(incident.source, "reviewed.txt", "deliverable\n")
    if kind == "abbreviated":
        commits = [selected[:12]]
    elif kind == "duplicate":
        commits = [selected, selected]
    elif kind == "upstream":
        commits = [start]
    elif kind == "unrelated":
        commits = [git(incident.source, "commit-tree", "HEAD^{tree}", "-p", start, "-m", "unrelated").stdout.strip()]
    elif kind == "merge":
        merged = git(incident.source, "commit-tree", "HEAD^{tree}", "-p", selected, "-p", start, "-m", "merge").stdout.strip()
        git(incident.source, "merge", "--ff-only", merged)
        commits = [merged]
    elif kind == "operational":
        commits = [commit(incident.source, STATE, "feature task-state change\n")]
    else:
        commits = [commit(incident.source, "README.md", "# Workspace\n\n| [E0001-example](example) | 50% |\n")]
    before = incident.preserved()
    base = incident.advance()
    data = outcome(incident.recover(*commits), "refused", 1)
    assert data["reason"] == "invalid-commit" and data["baseHead"] == base
    assert not Path(data["receipt"]).exists() and not incident.replacement.exists()
    assert incident.preserved() == before


def test_human_readme_edit_preserves_incoming_generated_row(incident):
    reviewed = commit(incident.source, "README.md", "# Reviewed title\n\n| [E0001-example](example) | 0% |\n")
    base = incident.advance("README.md", "# Workspace\n\n| [E0001-example](example) | 25% |\n")
    data = outcome(incident.recover(reviewed), "recovered")
    assert data["baseHead"] == base and data["diffPaths"] == ["README.md"]
    assert (incident.replacement / "README.md").read_text() == "# Reviewed title\n\n| [E0001-example](example) | 25% |\n"


def test_does_not_recover_a_stale_operational_refusal(incident):
    incident.advance()
    refusal = incident.invoke("task-base-sync", "--repo", REPO, "--branch", BRANCH, "--json")
    assert outcome(refusal, "refused", 1)["reason"] == "workspace-task-state"
    incident.advance(STATE, (incident.source / STATE).read_text())
    data = outcome(incident.recover(), "refused", 1)
    assert data["reason"] == "not-workspace-task-state" and not incident.replacement.exists()


@pytest.mark.parametrize("collision", ["local", "remote", "alias", "absent-registration"])
def test_refuses_replacement_collisions_without_adopting_them(incident, collision):
    if collision == "local":
        git(incident.workspace, "branch", REPLACEMENT)
    elif collision == "remote":
        git(incident.workspace, "push", "origin", f"main:refs/heads/{REPLACEMENT}")
    elif collision == "alias":
        alias = task_scratch_path(incident.task, incident.workspace) / "source-allocations" / REPO / REPLACEMENT
        alias.parent.mkdir(parents=True)
        alias.symlink_to(incident.source)
    else:
        git(incident.workspace, "worktree", "add", "-b", "foreign", str(incident.replacement), "main")
        incident.replacement.rename(incident.replacement.with_name("moved-foreign"))
    before = incident.preserved()
    incident.advance()
    data = outcome(incident.recover(), "refused", 1)
    assert data["reason"] in {"target-occupied", "target-unavailable"}
    assert not Path(data["receipt"]).exists() and not incident.replacement.exists()
    assert incident.preserved() == before


def test_refuses_competing_managed_git_writer_before_fetch(incident):
    incident.advance()
    _, common = registration_paths(incident.source)
    before = head(incident.source)
    with git_mutation(common, anchor=incident.source):
        data = outcome(incident.recover(), "refused", 1)
    assert data["reason"] == "busy" and data["fetched"] is False
    assert git(incident.source, "rev-parse", "origin/main").stdout.strip() == before
    assert not incident.replacement.exists()


def test_conflict_retains_verified_prefix_and_refuses_exact_retry(incident):
    first = commit(incident.source, "reviewed.txt", "deliverable\n")
    second = commit(incident.source, CATALOG, "feature catalog edits\n")
    before = incident.preserved()
    incident.advance()
    base = incident.advance(CATALOG, "different main catalog edits\n")
    facts = outcome(incident.recover(first, second, real_cli=True), "conflicted", 3)
    assert facts["baseHead"] == base and facts["pendingCommit"] == second
    assert facts["conflictPaths"] == [str(CATALOG)]
    assert [entry["source"] for entry in facts["applied"]] == [first]
    assert facts["replacementHead"] == head(incident.replacement)
    assert (incident.replacement / "reviewed.txt").read_text() == "deliverable\n"
    assert incident.preserved() == before
    retry = outcome(incident.recover(first, second, real_cli=True), "refused", 1)
    assert retry["reason"] == "attempt-exists" and retry["recordedStatus"] == "conflicted"
    inspected = outcome(incident.inspect(real_cli=True), "inspected")
    assert inspected["observed"]["conflictPaths"] == [str(CATALOG)]
    assert inspected["observed"]["head"] == facts["replacementHead"] == head(incident.replacement)
    assert incident.preserved() == before
    print(json.dumps({"conflict": facts, "retry": retry, "inspection": inspected,
                      "originalAndDefaultsPreserved": True}, sort_keys=True))


def allocator_wrapper(path, body):
    helper = HARNESS_ROOT / "runtime/agent/rh-task-worktree.sh"
    write_raw(path, '#!/bin/bash\nset -eu\n' + body.replace("@HELPER@", shlex.quote(str(helper))))
    return str(path)


def test_main_moving_during_allocation_does_not_replace_pinned_base(incident, tmp_path):
    base = incident.advance()
    new_base = commit(incident.publisher, "later.txt", "landed after fetch\n")
    publish = shlex.join(["git", "-C", str(incident.publisher), "push", "origin", "main"])
    wrapper = allocator_wrapper(tmp_path / "advance-main.sh", publish + '\nexec /bin/bash @HELPER@ "$@"\n')
    facts = outcome(incident.recover(PIVAN_TASK_WORKTREE_HELPER=wrapper), "recovered")
    assert git(incident.remote, "rev-parse", "refs/heads/main").stdout.strip() == new_base
    assert facts["baseHead"] == head(incident.replacement) == base
    assert not (incident.replacement / "later.txt").exists()


def test_changed_source_after_allocator_returns_blocks_transfer(incident, tmp_path):
    start = head(incident.source)
    selected = commit(incident.source, "reviewed.txt", "deliverable\n")
    base = incident.advance()
    move_source = shlex.join(["git", "-C", str(incident.source), "update-ref", f"refs/heads/{BRANCH}", start, selected])
    wrapper = allocator_wrapper(tmp_path / "move-source.sh", '/bin/bash @HELPER@ "$@"\n' + move_source + "\n")
    facts = outcome(incident.recover(selected, PIVAN_TASK_WORKTREE_HELPER=wrapper), "partial", 4)
    assert facts["sourceHead"] == selected and head(incident.source) == start
    assert facts["applied"] == [] and facts["observed"]["head"] == head(incident.replacement) == base
    assert not (incident.replacement / "reviewed.txt").exists()
    assert outcome(incident.inspect(), "inspected")["recordedStatus"] == "allocating"


def test_interruption_after_real_allocation_can_be_inspected_but_not_replayed(incident, tmp_path):
    reviewed = commit(incident.source, "reviewed.txt", "deliverable\n")
    before = incident.preserved()
    base = incident.advance()
    marker, barrier = tmp_path / "allocated", tmp_path / "barrier"
    os.mkfifo(barrier)
    wrapper = allocator_wrapper(tmp_path / "wait-after-allocation.sh", '/bin/bash @HELPER@ "$@"\n'
                                + f"touch {shlex.quote(str(marker))}\nread -r _ < {shlex.quote(str(barrier))}\n")
    argv = [sys.executable, *map(str, FIXTURE_CLI), "task-base-recover", str(incident.task), "--branch", BRANCH,
            "--replacement", REPLACEMENT, "--commit", reviewed, "--json"]
    with subprocess.Popen(argv, env=incident.env(PIVAN_TASK_WORKTREE_HELPER=wrapper), start_new_session=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as proc:
        try:
            deadline = time.monotonic() + 60
            while not marker.exists() and proc.poll() is None and time.monotonic() < deadline:
                time.sleep(0.02)
            if not marker.exists():
                pytest.fail("allocator did not reach the interruption boundary")
            assert head(incident.replacement) == base
        finally:
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGKILL)
            proc.communicate(timeout=10)
    data = outcome(incident.inspect(), "inspected")
    assert data["recordedStatus"] == "allocating" and data["requestedCommits"] == [reviewed]
    assert data["replacementHead"] is None and data["observed"]["head"] == base
    retry = outcome(incident.recover(reviewed), "refused", 1)
    assert retry["reason"] == "attempt-exists" and retry["observed"]["head"] == base
    assert incident.preserved() == before
    assert not (incident.replacement / "reviewed.txt").exists()
