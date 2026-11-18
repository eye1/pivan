"""Bounded transport/refusal contract; real Git restoration lives in test_source_allocations."""
from subprocess import CompletedProcess, TimeoutExpired

import pytest
import task_source_restore as restore


@pytest.mark.parametrize("url,allowed", [
    ("https://github.com/o/r.git", True), ("git@github.com:o/r.git", True),
    ("ssh://git@github.com/o/r.git", True), ("ext::unsafe command", False),
    ("https://user:secret@github.com/o/r", False), ("relative/path", False),
    ("https://token@github.com/o/r", False),
])
def test_verified_origin_grammar(monkeypatch, url, allowed):
    monkeypatch.setattr(restore, "run", lambda *args: CompletedProcess(args, 0, url + "\n", ""))
    if allowed:
        assert restore.origin("primary") == url
    else:
        with pytest.raises(ValueError, match="unsupported or credential"):
            restore.origin("primary")


@pytest.mark.parametrize("result,diagnostic", [
    ((2, ""), "absent locally and on origin"),
    ((128, ""), "unavailable"),
    ((0, "a" * 40 + "\trefs/heads/feature\n" + "b" * 40 + "\trefs/heads/feature\n"), "ambiguous"),
    ((0, "a" * 40 + "\trefs/heads/other\n"), "ambiguous"),
])
def test_established_missing_or_unknown_ref_never_uses_base(monkeypatch, result, diagnostic):
    monkeypatch.setattr(restore, "established_branch", lambda *args: "feature")
    monkeypatch.setattr(restore, "origin", lambda *_: "verified")
    calls = []
    def run(primary, *args):
        calls.append(args)
        code, output = (1, "") if args[0] == "rev-parse" else result
        return CompletedProcess(args, code, output, "bounded private error")
    monkeypatch.setattr(restore, "run", run)
    with pytest.raises(ValueError, match=diagnostic):
        restore.start_point("primary", "workspace", "task", "repo", "feature", "main", False)
    assert not any(args[0] == "fetch" for args in calls)


def test_transport_deadline_is_unavailable_not_absent(monkeypatch):
    def timeout(*args, **kwargs):
        assert kwargs["timeout"] == 15
        assert kwargs["env"]["GIT_TERMINAL_PROMPT"] == "0"
        raise TimeoutExpired(args, 15)
    monkeypatch.setattr(restore.subprocess, "run", timeout)
    with pytest.raises(ValueError, match="unavailable"):
        restore.run("primary", "ls-remote")


def test_changed_origin_after_object_fetch_reports_partial_without_allocating(monkeypatch):
    monkeypatch.setattr(restore, "established_branch", lambda *args: "feature")
    origins = iter(("verified", "verified", "changed"))
    monkeypatch.setattr(restore, "origin", lambda *_: next(origins))
    calls = []
    def run(primary, *args):
        calls.append(args)
        return CompletedProcess(args, 1 if args[0] == "rev-parse" else 0,
                                "a" * 40 + "\trefs/heads/feature\n" if args[0] == "ls-remote" else "", "")
    monkeypatch.setattr(restore, "run", run)
    with pytest.raises(ValueError, match="fetched objects may remain"):
        restore.start_point("primary", "workspace", "task", "repo", "feature", "main", False)
    assert calls[-1] == ("fetch", "--no-tags", "--no-write-fetch-head", "origin", "a" * 40)
