from collections import deque
from contextlib import contextmanager
from pathlib import Path
from subprocess import CompletedProcess

import pytest

from workspace_publish_fixture import publish_module as publish_module
from workspace_publish_rules import MARKER, Refusal


ROOT = Path("/fixture")
DIRECTORY = ROOT / ".git"
INDEX = DIRECTORY / "index"
LOCK = DIRECTORY / "index.lock"
FD = 10
TEMP = DIRECTORY / "temporary"
PRIVATE = TEMP / "selected-index"
RECONCILED = TEMP / "reconciled-index"
ORIGIN = "/origin.git"
HEAD, COMMIT, ADVANCED = (character * 40 for character in "abc")
NONCE = "1" * 32
PATHS = ["selected"]
INPUTS = [("selected", "original digest")]
MESSAGE = "Publish selection"
OLD_INDEX = b"original index"
NEW_INDEX = b"reconciled index"
ADMITTED_TREE = "admitted tree"
OLD_TREE = "old tree"


def step(name, *args, gives=None, **options):
    return (name, args, options), gives


class Script:
    def __init__(self):
        self.steps = deque()

    def effect(self, name, *args, **options):
        actual = name, args, options
        assert self.steps, f"Unexpected effect: {actual!r}"
        expected, result = self.steps.popleft()
        assert actual == expected
        if isinstance(result, Exception):
            raise result
        return result

    def patch(self, monkeypatch, owner, names):
        def make_effect(name):
            return lambda *args, **options: self.effect(name, *args, **options)

        for name in names:
            monkeypatch.setattr(owner, name, make_effect(name))

    def patch_context(self, monkeypatch, owner, name):
        @contextmanager
        def context(*args, **options):
            value = self.effect(name, *args, **options)
            try:
                yield value
            finally:
                self.effect(f"leave {name}")

        monkeypatch.setattr(owner, name, context)


def remote(tip):
    return step("text", "ls-remote", "--refs", "--", ORIGIN, "refs/heads/main", gives=f"{tip}\trefs/heads/main")


def recovery_facts():
    return [step("text", "rev-list", "--parents", "-n", "1", COMMIT, gives=f"{COMMIT} {HEAD}"),
            step("text", "show", "-s", "--format=%B", COMMIT, gives=MESSAGE + "\n\n" + MARKER + NONCE),
            step("run", "diff-tree", "--no-commit-id", "--name-only", "-r", "--no-renames", "-z", COMMIT, gives=b"selected\x00")]


def begin_locked(head, tip):
    return [step("state", gives=(DIRECTORY, head)), step("mutation", ROOT, DIRECTORY, wait=False),
            step("state", gives=(DIRECTORY, head)), step("paths", PATHS, gives=PATHS),
            step("snapshot", ROOT, PATHS, gives=INPUTS),
            step("index_lock", ROOT, DIRECTORY, gives=(INDEX, LOCK, FD)),
            step("index_bytes", INDEX, gives=OLD_INDEX), step("state", gives=(DIRECTORY, head)), remote(tip)]


def recheck(head, index):
    return [step("state", gives=(DIRECTORY, head)), step("index_bytes", INDEX, gives=index),
            step("paths", PATHS, gives=PATHS), step("snapshot", ROOT, PATHS, gives=INPUTS)]


def prepare_commit(tree):
    return [step("temporary_directory", DIRECTORY, prefix="pivan-workspace-publish-", gives=TEMP),
            step("run", "read-tree", HEAD, index=PRIVATE), step("path_exists", ROOT, "selected", gives=True),
            step("run", "add", "--", "selected", index=PRIVATE), step("text", "write-tree", index=PRIVATE, gives=tree),
            step("text", "rev-parse", f"{HEAD}^{{tree}}", gives=OLD_TREE)]


def commit_and_read_head(tree, error=None):
    calls = [step("publication_id", gives=NONCE),
             step("run", "commit", "-m", MESSAGE + "\n\n" + MARKER + NONCE, index=PRIVATE, gives=error),
             step("text", "rev-parse", "HEAD", gives=COMMIT)]
    if error is None:
        calls.extend([step("text", "rev-list", "--parents", "-n", "1", COMMIT, gives=f"{COMMIT} {HEAD}"),
                      step("text", "rev-parse", f"{COMMIT}^{{tree}}", gives=tree)])
    return calls


def reconcile_commit():
    return [*recheck(COMMIT, OLD_INDEX), step("prepare_index", RECONCILED, OLD_INDEX),
            step("run", "reset", "--quiet", COMMIT, "--", "selected", index=RECONCILED),
            *recheck(COMMIT, OLD_INDEX), step("lock_identity_unchanged", FD, LOCK, gives=True),
            step("install_index", RECONCILED, INDEX), step("leave temporary_directory"),
            step("index_bytes", INDEX, gives=NEW_INDEX), *recheck(COMMIT, NEW_INDEX)]


def end_locked():
    return [step("leave index_lock"), step("leave mutation")]


def cat_file(tip, code):
    return step("run", "cat-file", "-e", f"{tip}^{{commit}}", check=False, gives=CompletedProcess([], code))


def ancestor(tip, code):
    return step("run", "merge-base", "--is-ancestor", COMMIT, tip, check=False, gives=CompletedProcess([], code))


@pytest.fixture
def sequence(monkeypatch, publish_module):
    publish = publish_module
    script = Script()
    publisher = publish.Publisher(ROOT)
    publisher.remote = ORIGIN
    script.patch(monkeypatch, publisher, ("state", "paths"))
    script.patch(monkeypatch, publish.files, ("snapshot", "index_bytes", "path_exists", "prepare_index",
                                             "install_index", "lock_identity_unchanged"))
    script.patch(monkeypatch, publish.git, ("publication_id",))
    for name in ("run", "text"):
        def runner(session, *args, effect=name, **options):
            assert session is publisher.session
            return script.effect(effect, *args, **options)
        monkeypatch.setattr(publish.git, name, runner)
    script.patch_context(monkeypatch, publish, "mutation")
    script.patch_context(monkeypatch, publish.files, "index_lock")
    script.patch_context(monkeypatch, publish.files, "temporary_directory")
    yield publisher, script.steps.extend
    assert not script.steps, f"Unreached effects: {list(script.steps)!r}"


@pytest.mark.parametrize("tip, extra, state", [
    pytest.param(COMMIT, [], "published", id="tip"),
    pytest.param(ADVANCED, [cat_file(ADVANCED, 0), ancestor(ADVANCED, 0)], "published", id="contained"),
    pytest.param(ADVANCED, [cat_file(ADVANCED, 1)], "pending", id="unavailable"),
])
def test_observe_validates_commit_before_readback_and_never_takes_index_lock(sequence, tip, extra, state):
    publisher, expect = sequence
    expect([step("state", gives=(DIRECTORY, HEAD)), step("mutation", ROOT, DIRECTORY, wait=False),
            step("state", gives=(DIRECTORY, HEAD)), *recovery_facts(), remote(tip), *extra, step("leave mutation")])
    result = publisher.publish([], None, observe=COMMIT)
    assert (result["state"], result["commit"], result["pushAttempted"], result["indexReconciled"]) == (state, COMMIT, False, False)


@pytest.mark.parametrize("head, tip, after, detail", [
    pytest.param(COMMIT, COMMIT, [], None, id="already-published"),
    pytest.param(HEAD, COMMIT, [], "HEAD differs from the original commit", id="wrong-head"),
    pytest.param(COMMIT, ADVANCED, [cat_file(ADVANCED, 0), ancestor(ADVANCED, 1)], "Remote advanced/diverged", id="advanced"),
])
def test_resume_only_pushes_after_exact_original_admission(sequence, head, tip, after, detail):
    publisher, expect = sequence
    expect([*begin_locked(head, tip), *recovery_facts(), *after, *end_locked()])
    if detail:
        with pytest.raises(Refusal, match=detail) as refusal:
            publisher.publish(PATHS, None, resume=COMMIT)
        result = publisher.failed_result(refusal.value)
        assert result["state"] == "local"
    else:
        result = publisher.publish(PATHS, None, resume=COMMIT)
        assert result["state"] == "published"
        assert result["nextAction"] == "Remote already contains the original commit; no push repeated."
    assert result["commit"] == COMMIT
    assert not (result["localCreated"] or result["pushAttempted"] or result["indexReconciled"])


def test_noop_reports_history_without_commit_or_push(sequence):
    publisher, expect = sequence
    expect([*begin_locked(HEAD, HEAD), *prepare_commit(OLD_TREE),
            step("run", "log", "-1", "--format=%H%x00%s", HEAD, "--", "selected", gives=HEAD.encode() + b"\x00subject\n"),
            step("leave temporary_directory"), *end_locked()])
    result = publisher.publish(PATHS, MESSAGE)
    assert (result["state"], result["commit"], result["pushAttempted"]) == ("no-op", None, False)
    assert result["pathProvenance"] == [{"path": "selected", "commit": HEAD, "subject": "subject", "remoteConfirmed": True}]


@pytest.mark.parametrize("tip, after, detail, created", [
    pytest.param(ADVANCED, [], "Remote changed before commit", False, id="remote-before-commit"),
    pytest.param(HEAD, commit_and_read_head("new tree"), "Commit/hooks changed the admitted tree", True, id="hook-tree"),
    pytest.param(HEAD, commit_and_read_head(None, Refusal("commit diagnostic")), "commit diagnostic", True, id="commit-failure-readback"),
])
def test_commit_refusals_stop_before_index_reconciliation(sequence, tip, after, detail, created):
    publisher, expect = sequence
    expect([*begin_locked(HEAD, HEAD), *prepare_commit(ADMITTED_TREE), *recheck(HEAD, OLD_INDEX),
            remote(tip), *after, step("leave temporary_directory"), *end_locked()])
    with pytest.raises(Refusal, match=detail) as refusal:
        publisher.publish(PATHS, MESSAGE)
    result = publisher.failed_result(refusal.value)
    expected = ("local", True, COMMIT) if created else ("refused", False, None)
    assert (result["state"], result["localCreated"], result["commit"]) == expected
    assert not (result["indexReconciled"] or result["pushAttempted"])


@pytest.mark.parametrize("before, after, state, failure", [
    pytest.param(ADVANCED, [remote(ADVANCED), cat_file(ADVANCED, 0), ancestor(ADVANCED, 0)], "published", None, id="remote-changed-before-push"),
    pytest.param(HEAD, [*recheck(COMMIT, NEW_INDEX), step("lock_identity_unchanged", FD, LOCK, gives=True),
                        step("run", "push", "--", ORIGIN, f"{COMMIT}:refs/heads/main", check=False,
                             gives=CompletedProcess([], 1, b"", b"rejected")),
                        remote(HEAD), cat_file(HEAD, 0), ancestor(HEAD, 1)], "pending", "rejected", id="push-refusal"),
])
def test_observe_remote_after_reconcile_instead_of_replaying_push(sequence, before, after, state, failure):
    publisher, expect = sequence
    expect([*begin_locked(HEAD, HEAD), *prepare_commit(ADMITTED_TREE), *recheck(HEAD, OLD_INDEX), remote(HEAD),
            *commit_and_read_head(ADMITTED_TREE), *reconcile_commit(), remote(before), *after, *end_locked()])
    result = publisher.publish(PATHS, MESSAGE)
    assert (result["state"], result["commit"], result["failure"], result["indexReconciled"]) == (state, COMMIT, failure, True)
    assert result["pushAttempted"] == (failure is not None)
