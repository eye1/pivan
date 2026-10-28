"""Selected workspace binding and real gh subprocess capability contracts."""
import importlib
import json
import os
import sys

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401

branches = importlib.import_module("task_retention_branches")
REAL_API = branches.api
RESTRICTION = "Upgrade to GitHub Pro or make this repository public to enable this feature."


@pytest.fixture
def gh_transport(tmp_path, monkeypatch):
    response = tmp_path / "gh-response.json"
    binary = tmp_path / "bin"
    binary.mkdir()
    executable = binary / "gh"
    executable.write_text(
        f"#!{sys.executable}\n"
        "import json, os, sys\n"
        "value = json.load(open(os.environ['TEST_GH_RESPONSE']))\n"
        "endpoint = sys.argv[-1]\n"
        "entry = value['rules'] if '/rules/branches/' in endpoint else (\n"
        "    value['branch'] if '/branches/' in endpoint else (\n"
        "    value['prs'] if '/pulls?' in endpoint else value['repo']))\n"
        "print('HTTP/2.0 ' + str(entry.get('status', 200)))\n"
        "for name, content in entry.get('headers', {'x-ratelimit-remaining': '4999'}).items():\n"
        "    print(name + ': ' + content)\n"
        "print()\n"
        "print(entry.get('raw', json.dumps(entry.get('body'))))\n"
        "print('credential-secret hostile stderr', file=sys.stderr)\n"
        "sys.exit(entry.get('exit', 0))\n"
    )
    executable.chmod(0o700)
    monkeypatch.setenv("PATH", str(binary) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("TEST_GH_RESPONSE", str(response))
    value = {
        "repo": {"body": {"id": 1, "full_name": "example/demo", "default_branch": "main",
                            "private": True, "visibility": "private"}},
        "branch": {"body": {"name": "t0001-feature", "protected": False, "commit": {"sha": "a" * 40}}},
        "rules": {"status": 403, "exit": 1, "body": {"message": RESTRICTION}},
        "prs": {"body": []},
    }
    def save():
        response.write_text(json.dumps(value))
    save()
    return value, save


def test_known_rules_capability_restriction_reaches_subprocess_boundary(workspace, gh_transport):
    root, *_ = workspace
    assert branches.provider_proof(branches.Budget(retention), root, "example/demo", "t0001-feature", "a" * 40, "main") == ([], 1)


@pytest.mark.parametrize("case", ["unsupported", "supported", "rules", "generic403", "auth", "scope", "rate", "secondary",
    "hidden", "server", "transport", "invalid", "nonlist", "oversize", "hostile", "protected",
    "missing-protection", "wrong-sha", "wrong-repo", "public", "missing-private"])
def test_provider_unknown_or_protected_preserves(branch_fixture, gh_transport, monkeypatch, case):
    _, root, task, primary, remote, *_ = branch_fixture
    value, save = gh_transport
    value["branch"]["body"]["commit"]["sha"] = git(primary, "rev-parse", "t0001-feature")
    if case == "unsupported":
        pass
    elif case == "supported":
        value["rules"] = {"body": []}
    elif case == "rules":
        value["rules"] = {"body": [{"type": "deletion"}]}
    elif case in ("generic403", "scope", "secondary", "hostile"):
        value["rules"]["body"]["message"] = {"generic403": "Forbidden", "scope": "Resource not accessible by personal access token",
            "secondary": "You have exceeded a secondary rate limit", "hostile": RESTRICTION + " credential-secret"}[case]
    elif case in ("auth", "hidden", "server"):
        value["rules"]["status"] = {"auth": 401, "hidden": 404, "server": 503}[case]
    elif case == "rate":
        value["rules"]["headers"] = {"x-ratelimit-remaining": "0"}
    elif case == "transport":
        value["rules"] = {"exit": 1, "raw": "credential-secret not HTTP JSON"}
    elif case == "invalid":
        value["rules"] = {"raw": "invalid JSON"}
    elif case == "nonlist":
        value["rules"] = {"body": {}}
    elif case == "oversize":
        value["rules"] = {"raw": "x" * (2 * 1024 * 1024 + 1)}
    elif case == "protected":
        value["branch"]["body"]["protected"] = True
    elif case == "missing-protection":
        del value["branch"]["body"]["protected"]
    elif case == "wrong-sha":
        value["branch"]["body"]["commit"]["sha"] = "b" * 40
    elif case == "wrong-repo":
        value["repo"]["body"]["id"] = None
    elif case == "public":
        value["repo"]["body"].update(private=False, visibility="public")
    else:
        del value["repo"]["body"]["private"]
    save()
    monkeypatch.setattr(branches, "api", REAL_API)
    local, origin = git(primary, "show-ref"), git(remote, "show-ref")
    config, task_bytes = (primary / ".git/config").read_bytes(), (task / "kanban.json").read_bytes()
    result = rows(branch_fixture, apply=True)
    if case in ("supported", "unsupported"):
        assert result[0]["state"] == "deleted", result
    else:
        assert all(row["state"] != "deleted" for row in result), result
        assert git(remote, "show-ref") == origin
    assert "credential-secret" not in json.dumps(result)
    assert git(primary, "show-ref") == local
    assert (primary / ".git/config").read_bytes() == config
    assert (task / "kanban.json").read_bytes() == task_bytes


def select_workspace(fixture):
    _, root, _, _, remote, *_ = fixture
    git(root, "remote", "add", "origin", str(remote))
    return root


def test_selected_workspace_outside_managed_root_progresses_and_inspection_is_readonly(branch_fixture):
    root = select_workspace(branch_fixture)
    before = git(root, "show-ref"), (root / ".git/config").read_bytes()
    result = rows(branch_fixture)
    assert result[0]["state"] == "eligible", result
    proven = branches.proof(root, branch_fixture[2], branch_fixture[5]["repositories"][0], NOW, retention, branches.Budget(retention))
    assert proven["primary"] == root  # even when a same-name managed clone exists
    assert not (root / "tmp/.pivan-maintenance").exists()
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
    assert (git(root, "show-ref"), (root / ".git/config").read_bytes()) == before


def test_selected_workspace_requires_no_managed_clone(branch_fixture, monkeypatch):
    root = select_workspace(branch_fixture)
    branch_fixture[3].rename(branch_fixture[3].with_name("unavailable"))
    # The provider fixture's git read must use the selected primary too.
    original = branches.api
    def api(budget, primary, endpoint):
        if "/branches/" in endpoint and "/rules/" not in endpoint:
            return {"name": "t0001-feature", "protected": False,
                    "commit": {"sha": git(root, "ls-remote", "origin", "refs/heads/t0001-feature").split()[0]}}
        return original(budget, primary, endpoint)
    monkeypatch.setattr(branches, "api", api)
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"


@pytest.mark.parametrize("case", ["identity", "push", "redirect"])
def test_selected_workspace_binding_mismatch_preserves(branch_fixture, monkeypatch, case):
    root = select_workspace(branch_fixture)
    if case == "identity":
        monkeypatch.setattr(branches, "provider_repository", lambda _url: "example/not-demo")
        # No same-named managed fallback may rescue a selected identity mismatch.
        metadata = branch_fixture[5]
        metadata["repositories"][0]["name"] = root.name
        (branch_fixture[2] / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "mismatched selected identity")
    elif case == "push":
        git(root, "config", "remote.origin.pushurl", "https://github.com/other/demo")
    else:
        moved = root.with_name("moved-workspace")
        root.rename(moved)
        root.symlink_to(moved, target_is_directory=True)
    remote = branch_fixture[4]
    before = git(remote, "show-ref")
    if case == "redirect":
        # Native workspace admission rejects a redirected root before planning.
        with pytest.raises(OSError):
            rows(branch_fixture, apply=True)
    else:
        assert all(row["state"] != "deleted" for row in rows(branch_fixture, apply=True))
    assert git(remote, "show-ref") == before


@pytest.mark.parametrize("case", ["missing-rate", "retry-after", "wrong-status", "unrelated-endpoint"])
def test_restriction_needs_exact_http_and_endpoint_evidence(workspace, gh_transport, case):
    root, *_ = workspace
    value, save = gh_transport
    endpoint = "repos/example/demo/rules/branches/t0001-feature"
    if case == "missing-rate":
        value["rules"]["headers"] = {}
    elif case == "retry-after":
        value["rules"]["headers"] = {"x-ratelimit-remaining": "10", "retry-after": "1"}
    elif case == "wrong-status":
        value["rules"]["body"]["status"] = "401"
    else:
        endpoint = "repos/example/demo"
        value["repo"] = value["rules"]
    save()
    with pytest.raises(ValueError) as caught:
        branches.api(branches.Budget(retention), root, endpoint)
    assert not isinstance(caught.value, branches.RulesUnavailable)
    assert "credential-secret" not in str(caught.value)


def test_selected_workspace_same_origin_competing_clone_claim_preserves(branch_fixture):
    root = select_workspace(branch_fixture)
    task = branch_fixture[2]
    other = task.parent / "T0002-other-clone"
    other.mkdir()
    value = json.loads(json.dumps(branch_fixture[5]))
    value["repositories"][0]["name"] = "alias"
    git(root, "clone", str(branch_fixture[4]), str(branch_fixture[3].parent / "alias"))
    (other / "kanban.json").write_text(json.dumps(value))
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "same-origin competing clone")
    before = git(branch_fixture[4], "show-ref")
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(branch_fixture[4], "show-ref") == before


@pytest.mark.parametrize("change", ["origin", "protection", "repository-id"])
def test_selected_workspace_late_identity_and_protection_fences(branch_fixture, monkeypatch, change):
    root = select_workspace(branch_fixture)
    original = branches.api
    probes = []
    def api(budget, primary, endpoint):
        if "/branches/" in endpoint and "/rules/" not in endpoint:
            probes.append(True)
            if len(probes) == 3:
                if change == "origin":
                    git(root, "remote", "set-url", "origin", "https://github.com/rebound/demo")
                elif change == "protection":
                    branch_fixture[6]["protected"] = True
                else:
                    branch_fixture[6]["id"] = 2
        return original(budget, primary, endpoint)
    monkeypatch.setattr(branches, "api", api)
    before = git(branch_fixture[4], "show-ref")
    result = rows(branch_fixture, apply=True)
    assert all(row["state"] != "deleted" for row in result), result
    assert git(branch_fixture[4], "show-ref") == before
