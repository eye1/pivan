"""Additional public-command race, ancestry, hook and observation regressions."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from test_workspace_operational_publish import PACKAGE, REF, git, invoke, repository  # noqa: F401


@pytest.mark.parametrize("endpoint", ["source", "destination"])
def test_unstaged_rename_requires_both_endpoints(repository, endpoint):
    root, _ = repository
    (root / REF).rename(root / "moved.md")
    before = git(root, "rev-parse", "HEAD")
    _, refused = invoke(root, "--message", "Rename", "--path", REF if endpoint == "source" else "moved.md")
    assert refused["state"] == "refused" and "rename" in refused["failure"].lower(), refused
    assert git(root, "rev-parse", "HEAD") == before
    result, accepted = invoke(root, "--message", "Rename both", "--path", REF, "--path", "moved.md")
    assert result.returncode == 0 and accepted["state"] == "published", accepted


@pytest.mark.parametrize("mutation", ["file", "head", "private-index"])
def test_hook_changes_refuse_publication_and_preserve_partial_commit(repository, mutation):
    root, remote = repository
    parent = git(root, "rev-parse", "HEAD")
    hook = root / ".git/hooks/pre-commit"
    if mutation == "file":
        body = f"printf 'hook changed bytes\\n' > {REF}\n"
    elif mutation == "head":
        tree = git(root, "rev-parse", "HEAD^{tree}").decode()
        # A hook-created sibling commit demonstrates a real HEAD race.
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


def test_pre_push_rejection_is_real_failure_and_managed_records_are_readable(repository):
    root, _ = repository
    hook = root / ".git/hooks/pre-push"
    hook.write_text("#!/bin/sh\necho pre-push-refusal >&2\nexit 1\n")
    hook.chmod(0o700)
    (root / REF).write_text("approved\n")
    _, data = invoke(root, "--message", "Approved", "--path", REF)
    assert data["state"] == "pending" and "pre-push-refusal" in data["failure"]
    operation = data["operationIds"][-1]
    record = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(root), "git-record", operation],
                            capture_output=True, text=True)
    assert record.returncode == 0, record.stderr
    assert json.loads(record.stdout)["availability"] == "available"


def test_remote_accepted_but_client_unknown_is_observed_without_repush(repository, tmp_path):
    root, remote = repository
    # post-receive commits remote effects; a post-push readback refusal leaves
    # publication unknown to this caller, not rolled back. A real git wrapper
    # preserves all actual effects and declines only the first remote readback.
    bin_dir = root / "fixture-bin"
    bin_dir.mkdir()
    real_git = subprocess.check_output(["which", "git"], text=True).strip()
    wrapper = bin_dir / "git"
    marker = bin_dir / "pushed"
    wrapper.write_text(f'''#!{sys.executable}
import os, subprocess, sys
from pathlib import Path
args = sys.argv[1:]
marker = Path({str(marker)!r})
if "ls-remote" in args and marker.exists():
    sys.stderr.write("fixture readback transport unavailable\\n")
    sys.exit(128)
result = subprocess.run([{real_git!r}, *args])
if "push" in args and result.returncode == 0:
    marker.touch()
sys.exit(result.returncode)
''')
    wrapper.chmod(0o700)
    # Select the fixture wrapper through the normal fallback route, independent
    # of an installed managed entrypoint taking precedence on this test host.
    package = tmp_path / "fixture package"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    module = package / "managed_tools.py"
    module.write_text(module.read_text().replace('MANAGED_ROOT = Path("/Library/Pivan/git-tools")',
                                               'MANAGED_ROOT = Path(' + repr(str(tmp_path / "absent managed root")) + ')'))
    (root / REF).write_text("approved\n")
    _, data = invoke(root, "--message", "Approved", "--path", REF, package=package,
                     env={"PATH": str(bin_dir) + os.pathsep + os.environ["PATH"]})
    assert data["state"] == "unknown" and data["commit"], data
    commit = data["commit"]
    assert git(remote, "rev-parse", "refs/heads/main").decode() == commit
    result, observed = invoke(root, "--observe", commit)
    assert result.returncode == 0 and observed["state"] == "published" and not observed["pushAttempted"]
    result, resumed = invoke(root, "--resume", commit, "--path", REF)
    assert result.returncode == 0 and not resumed["pushAttempted"] and not resumed["localCreated"]


def test_remote_advancement_refuses_retry_of_original_commit(repository, tmp_path):
    root, remote = repository
    hook = remote / "hooks/pre-receive"
    hook.write_text("#!/bin/sh\nexit 1\n")
    hook.chmod(0o700)
    (root / REF).write_text("approved\n")
    _, pending = invoke(root, "--message", "Approved", "--path", REF)
    hook.unlink()
    peer = tmp_path / "peer"
    git(root, "clone", str(remote), str(peer))
    git(peer, "config", "user.email", "peer@example.invalid")
    git(peer, "config", "user.name", "Peer")
    (peer / "remote.md").write_text("advanced\n")
    git(peer, "add", ".")
    git(peer, "commit", "-m", "remote advancement")
    git(peer, "push", "origin", "main")
    _, data = invoke(root, "--resume", pending["commit"], "--path", REF)
    assert data["state"] == "local" and not data["pushAttempted"] and "advanced/diverged" in data["failure"], data
    assert git(root, "rev-parse", "HEAD").decode() == pending["commit"]


@pytest.mark.parametrize("key", ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_CONFIG_COUNT"])
def test_redirected_environment_has_no_effect(repository, key):
    root, _ = repository
    before = git(root, "rev-parse", "HEAD")
    _, data = invoke(root, "--message", "Approved", "--path", REF, env={key: "1"})
    assert data["state"] == "refused" and "Unset " + key in data["failure"], data
    assert not data["operationIds"] and git(root, "rev-parse", "HEAD") == before


def test_shared_mutation_preserves_admitted_callers_exception_identity(repository, monkeypatch):
    from test_rh_create_task_stub import load_stub_module
    stub = load_stub_module()
    root, _ = repository
    monkeypatch.setattr(stub, "WORKSPACE", root)
    original = ValueError("caller-owned safety refusal")
    with pytest.raises(ValueError) as caught:
        with stub.managed_creation_mutation():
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
