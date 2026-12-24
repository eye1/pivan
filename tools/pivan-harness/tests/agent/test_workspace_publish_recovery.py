import shlex
import shutil

import pytest

from fixture_git import policy as managed_tools
import git_mutation_lock as locks
from harness_kit import FakeClock, cli, git as setup_git, git_mutation_holder, isolated_env, lock_clock_env, lock_clock_waits, write_raw
from workspace_publish_fixture import PACKAGE, REF, git, invoke
from workspace_publish_fixture import publish_module as publish_module, repository as repository


def test_unstaged_rename_requires_both_endpoints(repository, publish_module):
    root, remote = repository
    (root / REF).rename(root / "moved.md")
    publisher = publish_module.Publisher(root)
    head = git(root, "rev-parse", "HEAD")
    index = root / ".git/index"
    original_index = index.read_bytes()

    def assert_unchanged():
        assert git(root, "rev-parse", "HEAD") == head == git(remote, "rev-parse", "refs/heads/main")
        assert index.read_bytes() == original_index
        assert not list(index.parent.glob("pivan-rename-probe-*"))

    for endpoint in (REF, "moved.md"):
        with pytest.raises(publish_module.Refusal):
            publisher.paths([endpoint])
        assert_unchanged()
    assert publisher.paths([REF, "moved.md"]) == [REF, "moved.md"]
    assert_unchanged()


def test_unstaged_rename_publishes_both_endpoints(repository):
    root, remote = repository
    (root / REF).rename(root / "moved.md")
    result, accepted = invoke(root, "--message", "Rename both", "--path", REF, "--path", "moved.md")
    assert result.returncode == 0 and accepted["state"] == "published", accepted
    assert git(remote, "rev-parse", "refs/heads/main").decode() == accepted["commit"]
    assert git(remote, "diff-tree", "--no-commit-id", "--name-status", "-r", "-M", "main").split() == [
        b"R100", REF.encode(), b"moved.md"
    ]


@pytest.mark.parametrize("mutation", ["file", "head", "private-index"])
def test_hook_changes_refuse_publication_and_preserve_partial_commit(repository, mutation):
    root, remote = repository
    parent = git(root, "rev-parse", "HEAD")
    hook = root / ".git/hooks/pre-commit"
    if mutation == "file":
        body = f"printf 'hook changed bytes\\n' > {REF}\n"
    elif mutation == "head":
        tree = git(root, "rev-parse", "HEAD^{tree}").decode()
        body = f"new=$(printf 'other writer\\n' | git commit-tree {tree} -p HEAD)\ngit update-ref refs/heads/main $new\n"
    else:
        body = "git add -- unrelated.md\n"
        (root / "unrelated.md").write_text("not approved\n")
    hook.write_text("#!/bin/sh\nset -e\n" + body)
    hook.chmod(0o700)
    original_index = (root / ".git/index").read_bytes()
    (root / REF).write_text("approved\n")
    result, data = invoke(root, "--message", "Approved", "--path", REF)
    assert result.returncode == 3 and data["state"] == "local", data
    assert data["commit"] and not data["pushAttempted"]
    assert git(remote, "rev-parse", "refs/heads/main") == parent
    assert (root / ".git/index").read_bytes() == original_index
    assert not (root / ".git/index.lock").exists()


def test_pre_push_rejection_is_real_and_resume_refuses_after_remote_advancement(repository, tmp_path):
    root, remote = repository
    hook = root / ".git/hooks/pre-push"
    hook.write_text("#!/bin/sh\necho pre-push-refusal >&2\nexit 1\n")
    hook.chmod(0o700)
    (root / REF).write_text("approved\n")
    _, pending = invoke(root, "--message", "Approved", "--path", REF, managed_helper=("push",))
    assert pending["state"] == "pending" and "pre-push-refusal" in pending["failure"]
    for operation in reversed(pending["operationIds"]):
        record = cli(PACKAGE / "cli.py", "--workspace", root, "git-record", operation, cwd=root,
                     env=isolated_env(workspace=root, drop_prefixes=("GIT_",)))
        if record.returncode == 0:
            break
    assert record.json["availability"] == "available" and record.json["record"]["category"] == "push", record.stdout
    hook.unlink()
    peer = tmp_path / "peer"
    setup_git(tmp_path, "clone", str(remote), str(peer))
    setup_git(peer, "config", "user.email", "peer@example.invalid")
    setup_git(peer, "config", "user.name", "Peer")
    write_raw(peer / "remote.md", "advanced\n")
    setup_git(peer, "add", ".")
    setup_git(peer, "commit", "-m", "remote advancement")
    setup_git(peer, "push", "origin", "main")
    _, data = invoke(root, "--resume", pending["commit"], "--path", REF)
    assert data["state"] == "local" and not data["pushAttempted"] and "advanced/diverged" in data["failure"], data
    assert git(root, "rev-parse", "HEAD").decode() == pending["commit"]


def test_remote_accepted_but_client_unknown_is_observed_without_repush(repository, tmp_path):
    root, remote = repository
    bin_dir = root / "fixture-bin"
    bin_dir.mkdir()
    real_git = managed_tools.select("git")["path"]
    wrapper = bin_dir / "git"
    marker = bin_dir / "pushed"
    git_path, marker_path = shlex.quote(real_git), shlex.quote(str(marker))
    wrapper.write_text(f'''#!/bin/sh
readback=0 push=0
for arg; do
  case "$arg" in ls-remote) readback=1 ;; push) push=1 ;; esac
done
if [ "$readback" = 1 ] && [ -e {marker_path} ]; then
  echo "fixture readback transport unavailable" >&2
  exit 128
fi
[ "$push" = 1 ] || exec {git_path} "$@"
{git_path} "$@" || exit
: > {marker_path}
''')
    wrapper.chmod(0o700)
    package = tmp_path / "fixture package"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    module = package / "managed_tools.py"
    module.write_text(module.read_text().replace('MANAGED_ROOT = Path("/Library/Pivan/git-tools")',
                                               'MANAGED_ROOT = Path(' + repr(str(tmp_path / "absent managed root")) + ')'))
    (root / REF).write_text("approved\n")
    wrapper_path = isolated_env(bin_dir=bin_dir)["PATH"]
    _, data = invoke(root, "--message", "Approved", "--path", REF, package=package,
                     env={"PATH": wrapper_path})
    assert "fixture readback transport unavailable" in (data["failure"] or ""), data
    assert data["state"] == "unknown" and data["commit"], data
    commit = data["commit"]
    assert git(remote, "rev-parse", "refs/heads/main").decode() == commit
    result, observed = invoke(root, "--observe", commit)
    assert result.returncode == 0 and observed["state"] == "published" and not observed["pushAttempted"]
    result, resumed = invoke(root, "--resume", commit, "--path", REF)
    assert result.returncode == 0 and not resumed["pushAttempted"] and not resumed["localCreated"]


def test_publish_waits_out_transient_git_operation(repository, publish_module, monkeypatch):
    root, remote = repository
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    common = root / ".git"
    merge = common / "MERGE_HEAD"
    write_raw(root / REF, "approved\n")
    clock = FakeClock()
    with git_mutation_holder(common, root) as child:
        merge.write_bytes(git(root, "rev-parse", "HEAD") + b"\n")

        def finish_merge(delay):
            FakeClock.sleep(clock, delay)
            merge.unlink()
            child.communicate(timeout=60)
            assert child.returncode == 0

        monkeypatch.setattr(clock, "sleep", finish_merge)
        monkeypatch.setattr(locks, "time", clock)
        result = publish_module.Publisher(root).publish([REF], "Approved")
    assert clock.delays and result["state"] == "published", result
    assert git(remote, "rev-parse", "refs/heads/main").decode() == result["commit"]
    assert git(remote, "show", f"main:{REF}") == b"approved"


@pytest.mark.parametrize("resource", ["mutation", "index"])
def test_operator_wording_for_busy_publication(repository, tmp_path, resource):
    root, remote = repository
    common = root / ".git"
    index = common / "index"
    before = git(root, "rev-parse", "HEAD")
    original_index = index.read_bytes()
    write_raw(root / REF, "approved\n")
    if resource == "mutation":
        clock = tmp_path / "clock"
        merge = common / "MERGE_HEAD"
        merge.write_bytes(before + b"\n")
        with locks.git_mutation(common, anchor=root):
            result, data = invoke(root, "--message", "Approved", "--path", REF, env=lock_clock_env(clock), managed_helper=True)
        assert result.returncode == 3 and lock_clock_waits(clock) == [10.0]
        assert not data["operationIds"] and not (common / "index.lock").exists()
        assert "Another Pivan Git operation is running. Nothing was changed." in data["failure"]
        assert data["nextAction"] == "Run the same command again shortly."
        active_result, active = invoke(root, "--message", "Approved", "--path", REF)
        assert active_result.returncode == 3 and active["state"] == "refused" and "MERGE_HEAD" in active["failure"]
        assert merge.read_bytes() == before + b"\n"
    else:
        lock = common / "index.lock"
        lock.write_bytes(b"foreign lock")
        result, data = invoke(root, "--message", "Approved", "--path", REF)
        assert lock.read_bytes() == b"foreign lock"
        assert "Git index writer is busy" in data["failure"] and "never blindly recommit" in data["nextAction"]
    assert result.returncode == 3 and data["state"] == "refused"
    assert not (data["localCreated"] or data["pushAttempted"] or data["indexReconciled"] or data["commit"])
    assert git(root, "rev-parse", "HEAD") == before == git(remote, "rev-parse", "refs/heads/main")
    assert index.read_bytes() == original_index and (root / REF).read_text() == "approved\n"


def test_redirected_environment_has_no_effect(repository):
    root, _ = repository
    before = git(root, "rev-parse", "HEAD")
    _, data = invoke(root, "--message", "Approved", "--path", REF, env={"GIT_INDEX_FILE": "1"})
    assert data["state"] == "refused" and "Unset GIT_INDEX_FILE" in data["failure"], data
    assert not data["operationIds"] and git(root, "rev-parse", "HEAD") == before


def test_shared_mutation_preserves_admitted_callers_exception_identity(repository):
    from functools import partial
    from task_stub_git import managed_creation_mutation, run_command

    root, _ = repository
    original = ValueError("caller-owned safety refusal")
    with pytest.raises(ValueError) as caught:
        with managed_creation_mutation(root, partial(run_command, root)):
            raise original
    assert caught.value is original


def test_merge_ancestry_with_unchanged_final_tree_is_not_published(repository):
    root, _ = repository
    parent = git(root, "rev-parse", "HEAD").decode()
    tree = git(root, "rev-parse", "HEAD^{tree}").decode()
    side = git(root, "commit-tree", tree, "-p", parent, "-m", "unapproved side history").decode()
    merged = git(root, "commit-tree", tree, "-p", parent, "-p", side, "-m", "same final tree").decode()
    git(root, "update-ref", "refs/heads/main", merged)
    (root / REF).write_text("approved\n")
    _, data = invoke(root, "--message", "Approved", "--path", REF)
    assert data["state"] == "refused" and "ancestry" in data["failure"], data
    assert git(root, "rev-parse", "HEAD").decode() == merged


def test_replaced_real_index_lock_is_preserved_without_push(repository):
    root, remote = repository
    before = git(root, "rev-parse", "HEAD")
    hook = root / ".git/hooks/pre-commit"
    hook.write_text("#!/bin/sh\nmv .git/index.lock .git/original-helper-lock\nprintf foreign > .git/index.lock\n")
    hook.chmod(0o700)
    (root / REF).write_text("approved\n")
    _, data = invoke(root, "--message", "Approved", "--path", REF)
    assert data["state"] == "local" and not data["pushAttempted"] and "identity changed" in data["failure"], data
    assert (root / ".git/index.lock").read_text() == "foreign"
    assert git(remote, "rev-parse", "refs/heads/main") == before
