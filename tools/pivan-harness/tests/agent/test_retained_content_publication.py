"""Disposable publication ancestry and retained-content reconciliation integrity."""
from unittest import mock

import pytest

from test_rh_create_task_stub import create_stub, git, init_repo_with_remote, load_stub_module


def commit(ws, path, text, title="Actual local change"):
    target = ws / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text)
    git(ws, "add", "--", path)
    git(ws, "commit", "-qm", title)
    return git(ws, "rev-parse", "HEAD").stdout.strip()


def snapshot(ws):
    return (git(ws, "rev-parse", "HEAD").stdout,
            git(ws, "diff", "--cached", "--binary").stdout,
            git(ws, "diff", "--binary").stdout,
            {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()})


@pytest.mark.parametrize("kind", ["content", "mixed", "cancelled", "unknown", "unicode", "epic-prose", "merge"])
def test_unsafe_ancestry_refuses_before_reservation_and_preserves_dirt(tmp_path, kind):
    ws, remote = init_repo_with_remote(tmp_path)
    base = git(remote, "rev-parse", "main").stdout
    path = "epics/E9999-test-epic/T0999-retained/content/input.md"
    if kind == "unknown":
        path = "authored.md"
    elif kind == "unicode":
        path = "epics/E9999-test-epic/T0999-retained/content/日本語\nnotice.md"
    elif kind == "epic-prose":
        path = "epics/E9999-test-epic/epic.md"
    retained = commit(ws, path, "authored deliverable\n", "Actual title\n\nnot an owner")
    if kind == "mixed":
        commit(ws, "epics/E9999-test-epic/T0999-retained/trace.md", "operational\n")
    if kind == "cancelled":
        git(ws, "rm", "--", path)
        git(ws, "commit", "-qm", "Cancel content tree change, not history")
    if kind == "merge":
        git(ws, "checkout", "-b", "other", "origin/main")
        commit(ws, "README.md", "operational README\n")
        git(ws, "checkout", "main")
        git(ws, "merge", "--no-ff", "other", "-m", "Merge local history")
    dirty = ws / "epics/E9999-test-epic/T0998-other/trace.md"
    dirty.parent.mkdir(parents=True)
    dirty.write_text("staged\n")
    git(ws, "add", "--", str(dirty))
    dirty.write_text("unstaged\n")
    (dirty.parent / "untracked.md").write_text("untracked\n")
    before = snapshot(ws)
    result = create_stub(ws)
    assert result.returncode != 0
    assert "publication blocked" in result.stderr, result.stderr
    assert "No task reservation" in result.stderr
    assert "retained-content-publication-and-primary-reconciliation" in result.stderr
    assert snapshot(ws) == before
    assert not (ws / "tmp/task-id-reservation-locks").exists()
    assert git(remote, "rev-parse", "main").stdout == base
    assert git(remote, "cat-file", "-e", retained, check=False).returncode != 0
    assert not list((ws / "epics/E9999-test-epic").glob("T*-new-task"))
    if kind == "unicode":
        assert "\\n" in result.stderr and "\\u65e5" in result.stderr


@pytest.mark.parametrize("kind", ["clean", "task-state", "status-only", "readme"])
def test_supported_publication_pushes_only_admitted_ancestry(tmp_path, kind):
    ws, remote = init_repo_with_remote(tmp_path)
    if kind != "clean":
        path, text = {
            "task-state": ("epics/E9999-test-epic/T0999-retained/trace.md", "operational\n"),
            "status-only": ("epics/E9999-test-epic/epic.md", "# E9999-test-epic\n\n**Status:** ✅ Done\n"),
            "readme": ("README.md", (ws / "README.md").read_text() + "\n"),
        }[kind]
        commit(ws, path, text)
    admitted = git(ws, "rev-parse", "HEAD").stdout.strip()
    result = create_stub(ws)
    assert result.returncode == 0, result.stderr
    assert git(remote, "rev-parse", "main^").stdout.strip() == admitted
    assert git(ws, "rev-parse", "HEAD").stdout == git(remote, "rev-parse", "main").stdout


def configure(stub, ws):
    stub.WORKSPACE = ws
    stub.README = ws / "README.md"


@pytest.mark.parametrize("when", ["before-commit", "after-commit", "at-push"])
def test_concurrent_authored_commit_cannot_ride_stub_push(tmp_path, when):
    ws, remote = init_repo_with_remote(tmp_path)
    base = git(remote, "rev-parse", "main").stdout
    stub = load_stub_module()
    configure(stub, ws)
    original_commit, original_verify, original_run = stub.commit_stub, stub.verify_and_sync, stub.run
    outsider = []

    def inject():
        outsider.append(commit(ws, "concurrent.md", "unrelated writer\n"))

    def verify(*args):
        original_verify(*args)
        if when == "before-commit":
            inject()

    def committed(*args):
        sha = original_commit(*args)
        if when == "after-commit":
            inject()
        return sha

    def run(args, **kwargs):
        if args[:3] == ["git", "push", "origin"] and when == "at-push":
            assert args[3] != "HEAD:main"
            inject()
        return original_run(args, **kwargs)

    with mock.patch.object(stub, "verify_and_sync", verify), mock.patch.object(stub, "commit_stub", committed), mock.patch.object(stub, "run", run):
        if when == "at-push":
            result = stub.create_and_publish(ws / "epics/E9999-test-epic", "new-task", "New Task", 1)
            assert result["push_status"] == "pushed"
            assert git(remote, "rev-parse", "main").stdout.strip() == result["commit"]
        else:
            with pytest.raises(stub.CommitSafetyError, match="HEAD changed|snapshot changed"):
                stub.create_and_publish(ws / "epics/E9999-test-epic", "new-task", "New Task", 1)
            assert git(remote, "rev-parse", "main").stdout == base
    assert git(ws, "rev-parse", "HEAD").stdout.strip() == outsider[0]
    assert (ws / "concurrent.md").read_text() == "unrelated writer\n"
    assert git(remote, "cat-file", "-e", outsider[0], check=False).returncode != 0
    assert list((ws / "epics/E9999-test-epic").glob("T*-new-task"))  # partial effects retained


def test_unreadable_history_stops_before_reservation(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    stub = load_stub_module()
    configure(stub, ws)
    original = stub.run

    def run(args, **kwargs):
        if args[:3] == ["git", "rev-list", "--reverse"]:
            raise stub.StubError("unreadable ancestry")
        return original(args, **kwargs)

    before = snapshot(ws)
    with mock.patch.object(stub, "run", run), pytest.raises(stub.StubError, match="unreadable ancestry"):
        stub.create_and_publish(ws / "epics/E9999-test-epic", "new-task", "New Task", 1)
    assert snapshot(ws) == before
    assert not (ws / "tmp/task-id-reservation-locks").exists()


@pytest.mark.parametrize("remote_advance", [False, True])
def test_reviewed_content_history_merge_preserves_primary_index_and_bytes(tmp_path, remote_advance):
    ws, remote = init_repo_with_remote(tmp_path)
    retained = commit(ws, "epics/E9999-test-epic/T0999-retained/content/input.md", "retained\n")
    # Unrelated staging and working bytes must survive publication and alignment.
    dirty = ws / "epics/E9999-test-epic/T0999-retained/trace.md"
    dirty.write_text("staged task state\n")
    git(ws, "add", "--", str(dirty))
    dirty.write_text("unstaged task state\n")
    (dirty.parent / "untracked.md").write_text("untracked\n")
    before = snapshot(ws)
    feature = tmp_path / "reviewed-feature"
    git(ws, "worktree", "add", "-b", "retained-review", str(feature), "origin/main")
    if remote_advance:
        other = tmp_path / "remote-writer"
        git(ws, "clone", str(remote), str(other))
        git(other, "config", "user.email", "test@example.com")
        git(other, "config", "user.name", "Remote Writer")
        commit(other, "remote.md", "remote advancement\n")
        git(other, "push", "origin", "main")
        git(feature, "fetch", "origin", "main")
        git(feature, "merge", "--ff-only", "origin/main")
    git(feature, "merge", "--no-ff", retained, "-m", "Review retained content ancestry")
    git(feature, "push", "origin", "HEAD:refs/heads/retained-review")
    assert snapshot(ws) == before
    # Disposable bare remote models an authorized ancestry-preserving checked PR
    # merge, not a production direct-main delivery recipe.
    git(remote, "update-ref", "refs/heads/main", git(feature, "rev-parse", "HEAD").stdout.strip())
    git(ws, "fetch", "origin", "main")
    lock = ws / ".git/index.lock"
    lock.write_text("live writer\n")
    refused = git(ws, "merge", "--ff-only", "origin/main", check=False)
    assert refused.returncode != 0 and lock.read_text() == "live writer\n"
    assert snapshot(ws) == before
    lock.unlink()  # fixture owns this simulated writer; never operator lock recovery
    git(ws, "merge", "--ff-only", "origin/main")
    after = snapshot(ws)
    assert after[1:] == before[1:]
    assert git(ws, "merge-base", "--is-ancestor", retained, "HEAD").returncode == 0
    assert git(ws, "rev-parse", "HEAD").stdout == git(remote, "rev-parse", "main").stdout
    assert (ws / "epics/E9999-test-epic/T0999-retained/content/input.md").read_text() == "retained\n"


def test_squash_equivalent_publication_is_not_primary_ancestry_alignment(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    retained = commit(ws, "epics/E9999-test-epic/T0999-retained/content/input.md", "retained\n")
    feature = tmp_path / "squash-policy"
    git(ws, "worktree", "add", "-b", "squash-review", str(feature), "origin/main")
    git(feature, "merge", "--squash", retained)
    git(feature, "commit", "-qm", "Content-equivalent squash policy")
    git(feature, "push", "origin", "HEAD:refs/heads/squash-review")
    git(remote, "update-ref", "refs/heads/main", git(feature, "rev-parse", "HEAD").stdout.strip())
    git(ws, "fetch", "origin", "main")
    before = snapshot(ws)
    assert git(ws, "merge-base", "--is-ancestor", retained, "origin/main", check=False).returncode == 1
    assert git(ws, "merge", "--ff-only", "origin/main", check=False).returncode != 0
    assert snapshot(ws) == before  # report published but unaligned; no reset/replay


def test_remote_collision_never_resets_preexisting_operational_ancestry(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    retained = commit(ws, "epics/E9999-test-epic/T0999-retained/trace.md", "operational local commit\n")
    peer = tmp_path / "peer"
    git(ws, "clone", str(remote), str(peer))
    git(peer, "config", "user.name", "Peer")
    git(peer, "config", "user.email", "peer@example.com")
    stub = load_stub_module()
    configure(stub, ws)
    original = stub.run
    pushed = []

    def run(args, **kwargs):
        if args[:3] == ["git", "push", "origin"]:
            pushed.append(args)
            commit(peer, "remote.md", "remote moved\n")
            git(peer, "push", "origin", "main")
        return original(args, **kwargs)

    with mock.patch.object(stub, "run", run), pytest.raises(stub.StubError, match="pre-existing operational ancestry must be retained"):
        stub.create_and_publish(ws / "epics/E9999-test-epic", "new-task", "New Task", 3)
    assert len(pushed) == 1
    assert git(ws, "merge-base", "--is-ancestor", retained, "HEAD").returncode == 0
    assert (ws / "epics/E9999-test-epic/T0999-retained/trace.md").read_text() == "operational local commit\n"
    assert list((ws / "epics/E9999-test-epic").glob("T*-new-task"))
