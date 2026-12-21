from contextlib import nullcontext
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import textwrap
from unittest import mock

import pytest
from harness_kit import (AGENT, CLASSIFICATION, EPIC, HARNESS_ROOT, KINDS, FakeClock, StubWorkspace, channel, executable, git,
                         head, load_module, receipts)
import task_stub_publication as publication
from task_stub_git import CommandResult, CommitInputs, CommitSafetyError, IndexLockRecovery, commit_with_recovery
from task_stub_rules import StubError

TASK = f"epics/{EPIC}/T0001-new-task"
ARGS = ["create-task-stub", f"epics/{EPIC}", "new-task", *CLASSIFICATION, "--title", "New Task", "--json"]


class Repo(StubWorkspace):
    def __init__(self, root):
        super().__init__(root)
        self.clock = FakeClock()
        self.recovery = IndexLockRecovery(lambda *args, **kwargs: self.stub.run(*args, **kwargs),
                                          self.stub.report, clock=self.clock.monotonic, sleep=self.clock.sleep)
        self.index = Path(git(self.ws, "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.strip())
        self.lock = self.index.with_name("index.lock")
        self.before = head(self.ws)

    def hold(self):
        self.lock.write_bytes(b"foreign fixture bytes\n")

    def release_on_sleep(self, lock=None):
        self.recovery.sleep = lambda delay: (self.clock.sleep(delay), (lock or self.lock).unlink())

    def hook(self, body=""):
        executable(self.ws / ".git/hooks/pre-commit", f"printf 'hook\\n' >> {shlex.quote(str(self.root / 'hook-count'))}\n{body}")

    def hooks_run(self):
        marker = self.root / "hook-count"
        return len(marker.read_text().splitlines()) if marker.exists() else 0

    def advance_remote(self):
        return self.push_from_clone({"incoming": "remote advancement\n"})

    def merges(self, command):
        return [call.args[0] for call in command.call_args_list if call.args[0][:2] == ["git", "merge"]]

    def sync(self):
        with mock.patch.object(self.stub, "run", wraps=self.stub.run) as command:
            try:
                return self.stub.fetch_and_fast_forward_main(self.recovery), self.merges(command)
            except StubError as error:
                return error, self.merges(command)


@pytest.fixture
def repo(tmp_path):
    return Repo(tmp_path / "initial sync with spaces")


def test_transient_wait_fast_forwards_behind_main_preserving_unrelated_dirt(repo):
    target = repo.advance_remote()
    (repo.ws / "scripts/agent/task_ids.py").write_text("unrelated dirty content\n")
    (repo.ws / "untracked with spaces").write_text("untouched\n")
    (repo.ws / "foreign staged").write_text("foreign staged bytes\n")
    git(repo.ws, "add", "foreign staged")
    staged = git(repo.ws, "diff", "--cached", "--binary").stdout
    repo.hold()
    repo.release_on_sleep()
    assert repo.sync()[0] == target
    assert repo.clock.delays == [0.1] and repo.recovery.remaining == pytest.approx(9.9)
    assert (repo.ws / "incoming").read_text() == "remote advancement\n"
    assert git(repo.ws, "diff", "--cached", "--binary").stdout == staged
    assert (repo.ws / "untracked with spaces").read_text() == "untouched\n"
    assert (repo.ws / "scripts/agent/task_ids.py").read_text() == "unrelated dirty content\n"


def test_persistent_or_zero_budget_wait_preserves_state_and_never_merges(repo):
    repo.advance_remote()
    repo.hold()
    index = repo.index.read_bytes()
    error, merges = repo.sync()
    assert isinstance(error, StubError) and merges == []
    assert (repo.clock.now, repo.recovery.remaining) == (10, 0)
    assert (repo.index.read_bytes(), repo.lock.read_bytes(), head(repo.ws)) == (index, b"foreign fixture bytes\n", repo.before)
    assert repo.sync()[1] == [] and repo.clock.now == 10
    git(repo.ws, "remote", "set-url", "origin", str(repo.root / "missing.git"))
    error, merges = repo.sync()
    assert "stopped at fetch" in str(error) and merges == [] and repo.lock.exists()


@pytest.mark.parametrize("mode", ["HEAD", "branch", "index", "tracked", "untracked", "target"])
def test_changed_inputs_during_wait_refuse_before_merge(repo, mode):
    ws = repo.ws
    repo.hold()
    def change(delay):
        repo.clock.sleep(delay)
        repo.lock.unlink()
        if mode == "HEAD":
            git(ws, "commit", "--allow-empty", "-m", "other writer")
        elif mode == "branch":
            git(ws, "checkout", "-b", "other")
        elif mode == "index":
            (ws / "other").write_text("staged\n")
            git(ws, "add", "other")
        elif mode in ("tracked", "untracked"):
            (ws / ("README.md" if mode == "tracked" else "new file")).write_text("changed\n")
        else:
            git(ws, "update-ref", "-d", "refs/remotes/origin/main")
    repo.recovery.sleep = change
    error, merges = repo.sync()
    assert isinstance(error, StubError) and merges == []
    assert repo.clock.delays == [0.1]


@pytest.mark.parametrize("mode", ["lock", "non-lock", "unobserved"])
def test_merge_attempt_is_never_replayed_and_partial_effects_are_kept(repo, mode):
    target = repo.advance_remote()
    attempted = []
    def race(args, **kwargs):
        if args[:2] != ["git", "merge"]:
            return repo.real_run(args, **kwargs)
        attempted.append(args)
        if mode == "non-lock":
            raise StubError("command failed (1): merge; permission denied")
        if mode == "lock":
            repo.hold()
            return repo.real_run(args, **kwargs)
        repo.real_run(args, **kwargs)
        (repo.ws / "hook-side-effect").write_text("retained\n")
        raise UnicodeError("simulated observation failure after fast-forward/hook")
    with mock.patch.object(repo.stub, "run", side_effect=race):
        with pytest.raises(StubError):
            repo.stub.fetch_and_fast_forward_main(repo.recovery)
    assert len(attempted) == 1 and repo.clock.delays == []
    if mode == "lock":
        assert repo.lock.read_bytes() == b"foreign fixture bytes\n"
    if mode == "unobserved":
        assert head(repo.ws) == target and (repo.ws / "hook-side-effect").read_text() == "retained\n"


def test_linked_worktree_uses_git_resolved_index(repo):
    git(repo.ws, "branch", "-m", "primary")
    linked = repo.root / "linked worktree"
    git(repo.ws, "worktree", "add", "-b", "main", str(linked))
    repo.stub.workspace = linked
    lock = Path(git(linked, "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.strip() + ".lock")
    lock.write_text("fixture\n")
    repo.release_on_sleep(lock)
    repo.stub.fetch_and_fast_forward_main(repo.recovery)
    assert repo.clock.delays == [0.1] and (linked / ".git").is_file()


def test_persistent_lock_command_has_no_publication_effects(repo, capsys):
    repo.advance_remote()
    (repo.ws / "foreign staged").write_text("preserved\n")
    git(repo.ws, "add", "foreign staged")
    index = repo.index.read_bytes()
    outbox = channel(repo.root, repo.ws, "initial-sync-fixture")
    repo.hook()
    repo.hold()
    with mock.patch.dict(os.environ, {"PIVAN_WORKSPACE_ROOT": str(repo.ws), "PIVAN_TASK_CREATED_CHANNEL": str(outbox)}), \
            mock.patch.object(publication, "IndexLockRecovery", side_effect=lambda run, report: repo.recovery):
        shell = load_module(AGENT / "rh-create-task-stub.py", "stub_shell_lock_test")
        assert shell.main([str(repo.ws / f"epics/{EPIC}"), *ARGS[2:]]) == 1
    output = capsys.readouterr()
    assert output.out == ''
    assert (repo.clock.now, repo.lock.read_bytes(), repo.index.read_bytes()) == (10, b"foreign fixture bytes\n", index)
    assert head(repo.ws) == repo.before and repo.hooks_run() == 0
    assert not list((repo.ws / f"epics/{EPIC}").glob("T*")) and receipts(outbox) == []
    assert not (repo.ws / "scratch.noindex/task-id-reservation-locks").exists()


def test_source_cli_waits_for_a_released_lock_then_publishes_once(repo):
    repo.advance_remote()
    outbox = channel(repo.root, repo.ws, "initial-sync-fixture")
    (repo.ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
    repo.hook()
    repo.hold()
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(repo.ws), "PIVAN_TASK_CREATED_CHANNEL": str(outbox)}
    process = subprocess.Popen([sys.executable, str(HARNESS_ROOT / "cli.py"), *ARGS], cwd=repo.ws, env=env,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert "initial sync: waiting" in process.stderr.readline()
        assert repo.lock.read_bytes() == b"foreign fixture bytes\n"
        repo.lock.unlink()
        stdout, stderr = process.communicate(timeout=30)
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()
    assert process.returncode == 0, stderr
    payload = json.loads(stdout)
    assert (payload["task_id"], len(payload["attempts"]), repo.hooks_run()) == ("T0001", 1, 1)
    assert [(r["commit"], r["sequence"]) for r in receipts(outbox)] == [(payload["commit"], 1)]
    assert head(repo.ws) == head(repo.ws, "origin/main") == payload["commit"]
    assert (repo.ws / TASK / "checklist.md").is_file()
    assert git(repo.ws, "diff", "HEAD", "--", "epics", "README.md").stdout == ""
    operations = [json.loads(p.read_text()) for p in (repo.ws / ".pivan-state-log/git-operations").glob("*.json")]
    assert {"commit", "push"} <= {r["category"] for r in operations}
    assert all(r["lifecycle"] == "exited" for r in operations)
    assert len(operations) == len({r["operationId"] for r in operations})


class Commit(Repo):
    def __init__(self, root):
        super().__init__(root)
        (self.ws / "owned").write_text("task content\n")
        git(self.ws, "add", "owned")
        self.args = ["git", "commit", "-m", "task-stub(T0001): create owned", "--only", "--", "owned"]
        self.attempts = 0
        self.hook()

    def inject_lock(self, args, **kwargs):
        if args == self.args:
            self.attempts += 1
            if self.attempts == 1:
                self.lock.write_text("fixture-owned\n")
        return self.real_run(args, **kwargs)

    def commit(self, side_effect=None):
        with mock.patch.object(self.stub, "run", side_effect=side_effect or self.inject_lock):
            return commit_with_recovery(self.stub.workspace, self.stub.run, self.args, ["owned"], self.recovery)


@pytest.fixture
def commit(tmp_path):
    return Commit(tmp_path / "commit boundary spaces")


def test_transient_real_acquisition_retries_before_hooks_exactly_once(commit):
    def clear(delay):
        assert commit.hooks_run() == 0 and head(commit.ws) == commit.before
        commit.clock.sleep(delay)
        commit.lock.unlink()
    commit.recovery.sleep = clear
    assert commit.commit() == head(commit.ws)
    assert (commit.attempts, commit.clock.delays, commit.hooks_run()) == (2, [0.1], 1)
    assert head(commit.ws, "HEAD^") == commit.before
    assert git(commit.ws, "show", "--format=", "--name-only", "HEAD").stdout.strip() == "owned"


def test_staging_race_after_last_snapshot_cannot_contaminate_commit(commit):
    def late_stage(args, **kwargs):
        if args == commit.args:
            (commit.ws / "unrelated").write_text("late staging\n")
            git(commit.ws, "add", "unrelated")
        return commit.real_run(args, **kwargs)
    commit.commit(late_stage)
    assert git(commit.ws, "show", "--format=", "--name-only", "HEAD").stdout.strip() == "owned"
    assert git(commit.ws, "diff", "--cached", "--name-only").stdout.strip() == "unrelated"


def test_git_resolved_linked_worktree_index(commit):
    linked = commit.root / "linked worktree"
    git(commit.ws, "worktree", "add", "--detach", str(linked), "HEAD")
    (linked / "owned").write_text("task content\n")
    git(linked, "add", "owned")
    commit.stub.workspace = linked
    commit.lock = Path(git(linked, "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.strip() + ".lock")
    commit.release_on_sleep()
    commit.commit()
    assert (commit.attempts, commit.hooks_run()) == (2, 1)


def test_shared_stage_commit_budget_and_persistent_exhaustion(commit):
    locked = CommandResult([], 128, "", "fatal: Unable to create '.git/index.lock': File exists\n")
    with mock.patch.object(commit.stub, "run", side_effect=[locked, CommandResult([], 0, "", "")]):
        commit.recovery.stage(["owned"])
    stage_time = commit.clock.now
    assert 0 < stage_time < 10
    with pytest.raises(StubError):
        commit.commit()
    assert (commit.clock.now, commit.recovery.remaining, commit.lock.read_text()) == (10, 0, "fixture-owned\n")
    assert commit.hooks_run() == 0 and head(commit.ws) == commit.before


@pytest.mark.parametrize("mode", ["oversleep", "slow-validation", "final-wait-mutation", "interrupt"])
def test_no_retry_after_the_budget_or_an_interrupt(commit, mode):
    def wait(delay):
        commit.clock.sleep(delay if mode == "slow-validation" else 11)
        if mode == "final-wait-mutation":
            (commit.ws / "owned").write_text("concurrent final-wait change\n")
        if mode == "interrupt":
            raise KeyboardInterrupt
    commit.recovery.sleep = wait
    original, calls = CommitInputs.verify, []
    def verify(inputs):
        calls.append(1)
        original(inputs)
        if len(calls) == 2:
            commit.clock.now += 11
    expected = {"final-wait-mutation": CommitSafetyError, "interrupt": KeyboardInterrupt}.get(mode, StubError)
    with mock.patch.object(CommitInputs, "verify", verify), pytest.raises(expected):
        commit.commit()
    assert commit.attempts == 1 and commit.lock.exists()
    assert head(commit.ws) == commit.before and commit.hooks_run() == 0
    if mode == "final-wait-mutation":
        assert (commit.ws / "owned").read_text() == "concurrent final-wait change\n"
    if mode != "interrupt":
        assert commit.recovery.remaining == 0


@pytest.mark.parametrize("mode", ["index", "helper", "HEAD", "ref"])
def test_concurrent_inputs_refused_and_preserved(commit, mode):
    ws = commit.ws
    snapshots = []

    def state():
        return (head(ws), git(ws, "symbolic-ref", "HEAD").stdout,
                (ws / ".git/index").read_bytes(), (ws / "owned").read_bytes())

    def mutate(delay):
        commit.clock.sleep(delay)
        commit.lock.unlink()
        if mode == "index":
            (ws / "unrelated").write_text("concurrent staging\n")
            git(ws, "add", "unrelated")
        elif mode == "helper":
            (ws / "owned").write_text("concurrent helper edit\n")
        elif mode == "HEAD":
            new = git(ws, "commit-tree", head(ws, "HEAD^{tree}"), "-p", "HEAD", "-m", "concurrent").stdout.strip()
            git(ws, "update-ref", "HEAD", new)
        else:
            git(ws, "symbolic-ref", "HEAD", "refs/heads/other")
            git(ws, "update-ref", "HEAD", commit.before)
        snapshots.append(state())
    commit.recovery.sleep = mutate
    with pytest.raises(CommitSafetyError):
        commit.commit()
    assert commit.attempts == 1 and commit.hooks_run() == 0
    assert snapshots == [state()]


@pytest.mark.parametrize("body,refused", [("echo \"fatal: Unable to create '.git/index.lock': File exists\" >&2\nexit 128\n", 1),
                                          ("printf fixture > .git/refs/heads/main.lock\n", 1),
                                          ('echo "index.lock File exists" >&2\n', 0)])
def test_hook_output_and_late_native_failure_are_never_replayed(commit, body, refused):
    commit.hook(body)
    with pytest.raises(CommitSafetyError) if refused else nullcontext():
        commit.commit(commit.real_run)
    assert commit.clock.delays == [] and commit.hooks_run() == 1


@pytest.mark.parametrize("mode", ["missing", "permission", "committed"])
def test_unproven_or_post_commit_failures_are_refused(commit, mode):
    def ambiguous(args, **kwargs):
        if args != commit.args:
            return commit.real_run(args, **kwargs)
        if mode == "committed":
            commit.real_run(args, **kwargs)
        message = "fatal: Permission denied\n" if mode == "permission" else "fatal: Unable to create '.git/index.lock': File exists\n"
        return CommandResult(args, 128, "", message)
    with pytest.raises(CommitSafetyError):
        commit.commit(ambiguous)
    assert commit.clock.delays == [] and commit.hooks_run() == (1 if mode == "committed" else 0)
    if mode == "committed":
        assert head(commit.ws, "HEAD^") == commit.before
    else:
        assert head(commit.ws) == commit.before


@pytest.mark.parametrize("mode", ["changed", "tracked", "failed-reset", "changed-during-cleanup"])
def test_precommit_cleanup_refuses_changed_or_tracked_task(tmp_path, mode):
    repo = Repo(tmp_path.resolve())
    task = repo.ws / TASK
    task.mkdir()
    (task / "trace.md").write_text("owned\n")
    if mode == "tracked":
        git(repo.ws, "add", ".")
        git(repo.ws, "commit", "-m", "concurrent publication")
    reservation = {"task_dir": str(task)}
    inputs = CommitInputs(repo.ws, repo.stub.run, repo.stub.publication_paths(task.parent, reservation))
    if mode == "changed":
        (task / "trace.md").write_text("concurrent work\n")
    def command(args, **kwargs):
        if args[:2] == ["git", "reset"] and mode == "failed-reset":
            return CommandResult(args, 128, "", "fixture reset refusal")
        outcome = repo.real_run(args, **kwargs)
        if args[:2] == ["git", "checkout"] and mode == "changed-during-cleanup":
            (task / "trace.md").write_text("concurrent work\n")
        return outcome
    with mock.patch.object(repo.stub, "run", side_effect=command):
        repo.stub.cleanup_helper_changes(task.parent, reservation, inputs)
    assert (task / "trace.md").read_text() == ("concurrent work\n" if "changed" in mode else "owned\n")


def test_unobserved_push_result_never_enters_cleanup(tmp_path):
    repo = Repo(tmp_path.resolve())
    lost_observation = OSError("fixture lost process observation")
    def command(args, **kwargs):
        outcome = repo.real_run(args, **kwargs)
        if args[:2] == ["git", "push"]:
            raise lost_observation
        return outcome
    with mock.patch.dict(os.environ, {"PIVAN_WORKSPACE_ROOT": str(repo.ws)}), \
            mock.patch.multiple(repo.stub, run=mock.Mock(side_effect=command), cleanup_helper_changes=mock.DEFAULT,
                                notify_task_created=mock.DEFAULT) as patched:
        with pytest.raises(CommitSafetyError) as failure:
            repo.stub.publish_with_retries(repo.ws / f"epics/{EPIC}", "new-task", "New Task", 3,
                                           classification=KINDS)
    assert failure.value.__cause__ is lost_observation
    patched["cleanup_helper_changes"].assert_not_called()
    patched["notify_task_created"].assert_not_called()
    assert (repo.ws / TASK / "checklist.md").is_file() and head(repo.ws) == head(repo.ws, "origin/main")


COMMIT_PAYLOAD = r'''
import os, subprocess, sys
from pathlib import Path
root = Path(os.environ["COMMIT_FIXTURE_ROOT"])
ws, mode = root / "ws", os.environ["COMMIT_FIXTURE_MODE"]
assert Path.cwd().resolve() == ws.resolve() and "PIVAN_WORKSPACE_EFFECT_FD" not in os.environ
marker, lock = root / "commit-attempts", ws / ".git/index.lock"
first = not marker.exists()
with marker.open("a") as output:
    output.write("commit\n")
if first and mode in ("transient", "persistent", "concurrent"):
    with lock.open("x") as output:
        output.write("fixture-owned\n")
result = subprocess.run(sys.argv[1:], text=True, capture_output=True)
if first and mode in ("transient", "concurrent"):
    assert result.returncode == 128 and not (ws / "hook-count").exists()
    lock.unlink()
    if mode == "concurrent":
        (ws / "unrelated-staged").write_text("preserve concurrent staging\n")
        subprocess.run(["git", "add", "unrelated-staged"], cwd=ws, check=True, capture_output=True)
        (ws / "README.md").write_text("preserve concurrent helper change\n")
if first and mode == "ambiguous":
    assert result.returncode == 0
    result.returncode, result.stdout = 128, ""
    result.stderr = "fatal: Unable to create '.git/index.lock': File exists\n"
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
sys.exit(result.returncode)
'''

COMMIT_INJECTION = '''\
import os, subprocess, sys
from pathlib import Path
original_popen = subprocess.Popen
def popen(args, *positional, **kwargs):
    root = Path(os.environ["COMMIT_FIXTURE_ROOT"])
    if (isinstance(args, list) and args[:2] == ["git", "commit"]
            and Path(kwargs.get("cwd", ".")).resolve() == (root / "ws").resolve()):
        args = [sys.executable, "-I", "-B", str(root / "commit-payload.py"), *args]
    return original_popen(args, *positional, **kwargs)
subprocess.Popen = popen
'''


@pytest.mark.parametrize("mode", ["transient", "persistent", "hook", "concurrent", "ambiguous"])
def test_supported_cli_commit_recovery_publication_and_cleanup_boundaries(tmp_path, mode):
    root = tmp_path / "CLI commit spaces"
    repo = Repo(root)
    ws = repo.ws
    (ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
    (ws / "unrelated-untracked").write_text("preserve untracked\n")
    tracked = ws / "scripts/agent/task_ids.py"
    tracked.write_text(tracked.read_text() + "\n# preserve unrelated tracked edit\n")
    repo.hook("echo \"fatal: Unable to create '.git/index.lock': File exists\" >&2\nexit 128\n" if mode == "hook" else "")
    outbox = channel(root, ws, "commit-cli-fixture")
    (root / "injection").mkdir()
    (root / "commit-payload.py").write_text(COMMIT_PAYLOAD)
    (root / "injection/sitecustomize.py").write_text(textwrap.dedent(COMMIT_INJECTION))
    env = {**os.environ, "PYTHONPATH": str(root / "injection"), "PYTHONDONTWRITEBYTECODE": "1",
           "COMMIT_FIXTURE_ROOT": str(root), "COMMIT_FIXTURE_MODE": mode, "PIVAN_WORKSPACE_ROOT": str(ws),
           "PIVAN_TASK_CREATED_CHANNEL": str(outbox)}
    result = subprocess.run([sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"), str(HARNESS_ROOT),
                             "--workspace", str(ws), *ARGS], cwd=ws, env=env, text=True, capture_output=True)
    attempts = len((root / "commit-attempts").read_text().splitlines())
    remote = int(git(ws, "rev-list", "--count", "origin/main").stdout)
    assert (ws / "unrelated-untracked").read_text() == "preserve untracked\n"
    assert tracked.read_text().endswith("# preserve unrelated tracked edit\n") and (ws / TASK / "checklist.md").is_file()
    if mode == "transient":
        assert result.returncode == 0, result.stderr
        assert (attempts, len(receipts(outbox)), remote, repo.hooks_run()) == (2, 1, 2, 1)
        assert json.loads(result.stdout)["commit"] == head(ws, "origin/main")
        return
    assert result.returncode == 1 and result.stdout == "" and receipts(outbox) == [] and remote == 1
    assert repo.hooks_run() == (1 if mode in ("hook", "ambiguous") else 0)
    assert int(git(ws, "rev-list", "--count", "HEAD").stdout) == (2 if mode == "ambiguous" else 1)
    if mode == "persistent":
        assert "recovery exhausted" in result.stderr and (ws / ".git/index.lock").read_text() == "fixture-owned\n"
    else:
        assert attempts == 1 and "cleanup not attempted" in result.stderr
    if mode == "concurrent":
        assert git(ws, "show", ":unrelated-staged").stdout == "preserve concurrent staging\n"
        assert (ws / "README.md").read_text() == "preserve concurrent helper change\n"
