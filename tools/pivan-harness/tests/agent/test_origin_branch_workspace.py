import importlib
import json
import os
import shlex
import sys

import pytest

from harness_kit import build_task, fake_gh, recorded_calls, write_raw
from origin_branch_fixture import rows
from retention_workspace import git

branches = importlib.import_module("task_retention_branches")
REAL_API = branches.api


@pytest.fixture
def gh_transport(tmp_path, monkeypatch):
    response = tmp_path / "gh-response.json"
    log = tmp_path / "gh-argv"
    script = write_raw(tmp_path / "gh_fixture.py",
        "import json, os, sys\n"
        "entry = json.load(open(os.environ['TEST_GH_RESPONSE']))\n"
        "assert sys.argv[-1] == 'repos/example/demo', 'obsolete permission endpoint'\n"
        "print('HTTP/2.0 ' + str(entry.get('status', 200)))\n"
        "print()\n"
        "print(entry.get('raw', json.dumps(entry.get('body'))))\n"
        "print('credential-secret hostile stderr', file=sys.stderr)\n"
        "sys.exit(entry.get('exit', 0))\n")
    executable = fake_gh(tmp_path / "bin", f'exec {shlex.quote(sys.executable)} {shlex.quote(str(script))} "$@"\n', log)
    monkeypatch.setenv("PATH", str(executable.parent) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("TEST_GH_RESPONSE", str(response))
    value = {"body": {"id": 1, "full_name": "example/demo", "default_branch": "main"}}
    def save():
        response.write_text(json.dumps(value))
    save()
    return value, save, log


@pytest.mark.parametrize("fault", ["valid", "permission", "auth", "hidden", "server", "transport", "invalid", "oversize", "wrong-repo", "missing-default", "default", "invalid-id"])
def test_essential_provider_identity_and_sanitized_failure(branch_fixture, gh_transport, monkeypatch, fault):
    _, _, _, primary, remote, *_ = branch_fixture
    value, save, log = gh_transport
    if fault in ("permission", "auth", "hidden", "server"):
        value.update(status={"permission": 403, "auth": 401, "hidden": 404, "server": 503}[fault], exit=1)
    elif fault == "transport":
        value.update(exit=1, raw="not HTTP JSON credential-secret")
    elif fault == "invalid":
        value["raw"] = "not JSON"
    elif fault == "oversize":
        value["raw"] = "x" * (2 * 1024 * 1024 + 1)
    elif fault == "wrong-repo":
        value["body"]["full_name"] = "other/demo"
    elif fault == "missing-default":
        del value["body"]["default_branch"]
    elif fault == "default":
        value["body"]["default_branch"] = "t0001-feature"
    elif fault == "invalid-id":
        value["body"]["id"] = True
    save()
    monkeypatch.setattr(branches, "api", REAL_API)
    local, origin = git(primary, "show-ref"), git(remote, "show-ref")
    result = rows(branch_fixture, apply=True)
    if fault == "valid":
        assert result[0]["state"] == "deleted", result
    else:
        assert all(row["state"] != "deleted" for row in result), result
        assert git(remote, "show-ref") == origin
    assert recorded_calls(log) == [["api", "--hostname", "github.com", "--include", "repos/example/demo"]]
    assert "credential-secret" not in json.dumps(result)
    assert git(primary, "show-ref") == local


def select_workspace(fixture):
    _, root, _, _, remote, *_ = fixture
    git(root, "remote", "add", "origin", str(remote))
    return root


def test_selected_workspace_outside_managed_root_progresses_readonly(branch_fixture, monkeypatch):
    root = select_workspace(branch_fixture)
    before = git(root, "show-ref"), (root / ".git/config").read_bytes()
    bindings = []
    original = branches.repository
    def bind(*args):
        result = original(*args)
        bindings.append(result[0])
        return result
    monkeypatch.setattr(branches, "repository", bind)
    result = rows(branch_fixture)
    assert result[0]["state"] == "eligible", result
    assert bindings == [root]
    assert not (root / "scratch.noindex/.pivan-maintenance").exists()
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
    assert (git(root, "show-ref"), (root / ".git/config").read_bytes()) == before


def test_selected_workspace_requires_no_managed_clone(branch_fixture):
    select_workspace(branch_fixture)
    branch_fixture[3].rename(branch_fixture[3].with_name("unavailable"))
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"


@pytest.mark.parametrize("case", ["identity", "push", "redirect"])
def test_selected_workspace_binding_mismatch_preserves(branch_fixture, monkeypatch, case):
    root = select_workspace(branch_fixture)
    if case == "identity":
        monkeypatch.setattr(branches, "provider_repository", lambda _url: "example/not-demo")
        metadata = branch_fixture[5]
        metadata["repositories"][0]["name"] = root.name
        (branch_fixture[2] / "kanban.json").write_text(json.dumps(metadata))
    elif case == "push":
        git(root, "config", "remote.origin.pushurl", "https://github.com/other/demo")
    else:
        moved = root.with_name("moved-workspace")
        root.rename(moved)
        root.symlink_to(moved, target_is_directory=True)
    before = git(branch_fixture[4], "show-ref")
    if case == "redirect":
        with pytest.raises(OSError):
            rows(branch_fixture, apply=True)
    else:
        assert not any(row["state"] == "deleted" for row in rows(branch_fixture, apply=True))
    assert git(branch_fixture[4], "show-ref") == before


def test_selected_workspace_same_origin_competing_clone_claim_preserves(branch_fixture):
    root = select_workspace(branch_fixture)
    task = branch_fixture[2]
    other = task.parent / "T0002-other-clone"
    value = json.loads(json.dumps(branch_fixture[5]))
    value["repositories"][0]["name"] = "alias"
    git(root, "clone", str(branch_fixture[4]), str(branch_fixture[3].parent / "alias"))
    build_task(other, status="✅ Done", metadata=value, items=(("x", "Fixture work complete."),))
    before = git(branch_fixture[4], "show-ref")
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(branch_fixture[4], "show-ref") == before


@pytest.mark.parametrize("change", ["origin", "protection"])
def test_selected_workspace_effect_origin_and_server_protection(branch_fixture, monkeypatch, change):
    root = select_workspace(branch_fixture)
    original = branches.apply
    def apply(*args):
        if change == "origin":
            git(root, "remote", "set-url", "origin", "https://github.com/rebound/demo")
        else:
            (branch_fixture[4] / "hooks/deny-delete").touch()
        return original(*args)
    monkeypatch.setattr(branches, "apply", apply)
    before = git(branch_fixture[4], "show-ref")
    result = rows(branch_fixture, apply=True)
    assert not any(row["state"] == "deleted" for row in result), result
    assert git(branch_fixture[4], "show-ref") == before
