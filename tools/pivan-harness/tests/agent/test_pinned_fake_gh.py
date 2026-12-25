import json
import os
from pathlib import Path
import sys

import pytest
from fixtures.async_ci_workspace import fixture as ci_workspace
from harness_kit import HARNESS_ROOT, recorded_calls, recording_proxy

sys.path.insert(0, str(HARNESS_ROOT))
import app_interface
from fixtures.pinned_fake_gh import pinned_fake_gh
import managed_tools


@pytest.fixture
def competing_gh(tmp_path, monkeypatch):
    ambient_log = tmp_path / "ambient.log"
    managed_log = tmp_path / "managed.log"
    ambient = recording_proxy(tmp_path / "ambient", "gh", "exit 97", ambient_log)
    monkeypatch.setenv("PATH", str(ambient.parent), prepend=os.pathsep)
    original = managed_tools.write_adapters

    def write_adapters(directory, module, python, root=managed_tools.MANAGED_ROOT):
        original(directory, module, python, root)
        recording_proxy(directory, "gh", "exit 98", managed_log)

    monkeypatch.setattr(managed_tools, "write_adapters", write_adapters)
    yield ambient
    assert recorded_calls(ambient_log) == recorded_calls(managed_log) == []


def observe(root):
    return app_interface.respond({"version": 1, "id": "pinned-fake-gh", "workspace": str(root),
                                  "operation": "remote-ci.observe", "payload": {}}, "test")


@pytest.fixture
def observation_workspace(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    task, metadata, _ = ci_workspace(root)
    metadata["repositories"][0]["pullRequests"][0]["state"] = "open"
    (task / "kanban.json").write_text(json.dumps(metadata))
    return root


def test_observe_uses_only_the_pinned_recording_gh(tmp_path, competing_gh, observation_workspace):
    log = tmp_path / "pinned.log"
    fake = recording_proxy(tmp_path / "fixture bin", "recording-gh", '''\
case "$*" in
  'api --hostname github.com repos/example-org/repohub-gui')
    printf '%s\\n' '{"id":7313,"full_name":"example-org/repohub-gui"}' ;;
  'api --hostname github.com repos/example-org/repohub-gui/branches?protected=true&per_page=100&page=1')
    printf '%s\\n' '[]' ;;
  'api --hostname github.com repos/example-org/repohub-gui/actions/workflows?per_page=100&page=1')
    printf '%s\\n' '{"total_count":0,"workflows":[]}' ;;
  'pr view 12 --repo example-org/repohub-gui --json state,mergeCommit')
    printf '%s\\n' '{"state":"OPEN","mergeCommit":null}' ;;
  'api --hostname github.com repos/example-org/repohub-gui/pulls/12')
    printf '%s\\n' '{"number":12,"merged":false,"merge_commit_sha":null}' ;;
  *) exit 99 ;;
esac
''', log)
    original = managed_tools.write_adapters
    with pinned_fake_gh(fake):
        response = observe(observation_workspace)
    assert managed_tools.write_adapters is original
    assert response["ok"], response
    assert response["result"]["repositories"][0]["providerId"] == 7313
    repo = "example-org/repohub-gui"
    api = ["api", "--hostname", "github.com", f"repos/{repo}"]
    assert recorded_calls(log) == [
        api,
        [*api[:-1], api[-1] + "/branches?protected=true&per_page=100&page=1"],
        [*api[:-1], api[-1] + "/actions/workflows?per_page=100&page=1"],
        ["pr", "view", "12", "--repo", repo, "--json", "state,mergeCommit"],
        [*api[:-1], api[-1] + "/pulls/12"],
    ]


@pytest.mark.parametrize("condition", ["missing", "nonexecutable", "symlink", "relative"])
def test_invalid_fake_refuses_before_changing_the_writer(tmp_path, competing_gh, condition):
    fake = tmp_path / "missing"
    if condition == "nonexecutable":
        fake.touch(mode=0o644)
    elif condition == "symlink":
        fake.symlink_to(competing_gh)
    elif condition == "relative":
        fake = Path("gh")
    original = managed_tools.write_adapters
    with pytest.raises(ValueError):
        with pinned_fake_gh(fake):
            pytest.fail("invalid fake admitted")
    assert managed_tools.write_adapters is original


def test_wrong_adapter_target_refuses_before_provider_dispatch(tmp_path, monkeypatch, competing_gh, observation_workspace):
    log = tmp_path / "pinned.log"
    fake = recording_proxy(tmp_path / "fixture bin", "recording-gh", "exit 99", log)
    symlink_to = Path.symlink_to

    def misdirect_adapter(path, target, target_is_directory=False):
        return symlink_to(path, competing_gh if target == fake else target, target_is_directory)

    monkeypatch.setattr(Path, "symlink_to", misdirect_adapter)
    original = managed_tools.write_adapters
    with pinned_fake_gh(fake):
        response = observe(observation_workspace)
    assert managed_tools.write_adapters is original
    assert not response["ok"] and response["effects"] == []
    assert response["error"]["category"] == "failed"
    assert recorded_calls(log) == []
