"""Cross-language fixture driven by the native scoped-session regression.

Only the OS process/file-table port is projected to this disposable fixture.
Receipts come from real Rust code; clocks, identity, admission, Git proof and
removal run unchanged. Never use this fixture against an operator workspace.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "runtime/agent"))
import task_retention as retention
import task_retention_scheduled_worktrees as worktrees
import task_worktree_owner as ownership

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
from test_rh_kanban_remote_ci import canonical


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True,
                          capture_output=True, text=True).stdout.strip()


def main():
    root = Path(sys.argv[1]).resolve()
    group = int(sys.argv[2])
    # The native test owns this fresh temp directory and its singleton group.
    assert not (root / ".git").exists()
    holder = root / "epics/E9999-fixture/T0001-fixture"
    assert holder.is_dir()
    (holder / "checklist.md").write_text("## Status: 🟡 In progress\n")
    task = holder.parent / "T0002-terminal"
    task.mkdir()
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    (root / ".gitignore").write_text("tmp/\n")
    git(root, "init", "-b", "main")
    git(root, "config", "user.name", "Native retention fixture")
    git(root, "config", "user.email", "retention@example.invalid")
    repositories = root / "tmp/repositories"
    primary = repositories / "demo"
    primary.mkdir(parents=True)
    remote = root / "tmp/remote.git"
    git(root, "init", "--bare", str(remote))
    git(primary, "init", "-b", "main")
    git(primary, "config", "user.name", "Native retention fixture")
    git(primary, "config", "user.email", "retention@example.invalid")
    git(primary, "remote", "add", "origin", str(remote))
    (primary / "source.txt").write_text("base\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "base")
    git(primary, "push", "origin", "main")
    worktree_root = root / "tmp/worktrees"
    path = worktree_root / "demo/t0002-feature"
    path.parent.mkdir(parents=True)
    git(primary, "worktree", "add", "-b", "t0002-feature", str(path), "main")
    (path / "source.txt").write_text("delivered\n")
    git(path, "commit", "-am", "feature")
    git(primary, "merge", "--no-ff", "t0002-feature", "-m", "delivered merge")
    git(primary, "push", "origin", "main", "t0002-feature")
    os.environ.update(PIVAN_REPOSITORIES_ROOT=str(repositories), PIVAN_WORKTREE_ROOT=str(worktree_root))
    ownership.claim_new(path, task, created=True)
    metadata = canonical()
    metadata.update(currentLane="Done", substate="Complete", repositories=[
        {"name": "demo", "baseBranch": "main", "featureBranch": "t0002-feature",
         "deployTarget": None, "pullRequests": []}])
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal and unrelated holder")
    scratch = root / "tmp/E9999/T0002"
    scratch.mkdir(parents=True)
    (scratch / "source-worktree").symlink_to(path, target_is_directory=True)
    refs = git(primary, "show-ref")
    remote_refs = git(primary, "ls-remote", "--refs", "origin")
    workspace_refs = git(root, "show-ref")
    real_command = retention.command
    parent = os.getppid()
    def probe(args):
        if args[:2] == ["ps", "-axo"]:
            return real_command(["ps", "-p", f"{os.getpid()},{parent},{group}",
                                 "-o", "pid=,ppid=,pgid=,command="])
        if args[0] == "lsof":
            # The three controlled actors pin only workspace admission, not target files.
            return f"p{os.getpid()}\np{parent}\nf3\nn{root}\np{group}\n"
        return real_command(args)
    retention.command = probe
    now = datetime.now(timezone.utc)
    first = retention.sweep(root, apply=True, now=now, app_pid=parent)
    assert first["observationPersisted"] is True and path.exists(), first
    original = worktrees.remove
    effects = []
    def remove(*args, **kwargs):
        print("effects", flush=True)
        assert sys.stdin.readline().strip() == "continue"
        effects.append(str(path))
        return original(*args, **kwargs)
    worktrees.remove = remove
    result = retention.sweep(root, apply=True, now=now + timedelta(days=7), app_pid=parent)
    assert result["counts"]["deleted"] == 1, result
    assert effects == [str(path)]
    assert not path.exists() and not scratch.exists()
    assert git(primary, "show-ref") == refs
    assert git(primary, "ls-remote", "--refs", "origin") == remote_refs
    assert git(root, "show-ref") == workspace_refs
    assert (holder / "checklist.md").read_text() == "## Status: 🟡 In progress\n"
    assert (task / "checklist.md").read_text() == "## Status: ✅ Done\n"
    assert (primary / "source.txt").read_text() == "delivered\n"
    os.kill(group, 0)
    print(json.dumps({"deleted": 1, "nativeReceiptConsumed": True, "holderAlive": True,
                      "refsPreserved": True, "trackedEvidencePreserved": True}), flush=True)


if __name__ == "__main__":
    main()
