from copy import deepcopy
import json
import os
import subprocess
import sys

import pytest

from fixtures.prompt_helpers import ROOT, command, installed as installed, transition_workspace as transition_workspace


def pr(number=959, **fields):
    return {"number": number, "url": f"https://github.com/o/r/pull/{number}",
            "state": "open", "ci": "pending", "taskLink": "T0999", **fields}


def repository(name="sample", prs=None):
    return {"name": name, "baseBranch": "main", "featureBranch": "feature",
            "deployTarget": None, "pullRequests": [pr()] if prs is None else prs,
            "future": {"repository": name}}


@pytest.fixture(params=["source", "package"])
def invoke_pr(request, installed):
    def invoke(*args):
        flags = [installed[2], "--phase", "qa", "--next-action", "Continue.",
                 "--evidence", "Identity fixture.", *args]
        if request.param == "package":
            return command(installed, "kanban-transition", *flags)
        env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(installed[1]),
               "PIVAN_TASK_PATH": str(installed[2])}
        return subprocess.run([sys.executable, str(ROOT / "tools/pivan-harness/runtime/agent/kanban_transition.py"),
                               *map(str, flags)], env=env, capture_output=True, text=True)
    return invoke


def seed(installed, repositories):
    workspace, task = installed[1:]
    path = task / "kanban.json"
    value = json.loads(path.read_text())
    value["repositories"] = repositories
    value["future"] = {"opaque": [1, None]}
    value["hitlGates"].update(reviewPr=True, qaManualSmoke=True, deployRelease=True)
    value["scheduler"].update(stopRequested=True, pauseRequested=True)
    path.write_text(json.dumps(value))
    (task.parent / "INDEX.md").write_text("unchanged index\n")
    maintenance = workspace / "scratch.noindex/.pivan-maintenance"
    maintenance.mkdir(parents=True)
    for name in ("workspace-generation.json", "E9999-T0999-generation.json"):
        (maintenance / name).write_text(json.dumps({"token": "retained-token"}))
    return value


def snapshot(installed):
    return {str(path.relative_to(installed[1])): path.read_bytes()
            for path in installed[1].rglob("*") if path.is_file()}


@pytest.mark.parametrize("flags", [
    ["--pr-ci", "success"], ["--pr-state", "merged"],
    ["--pr-state", "merged", "--pr-ci", "success"], ["--pr-task-link", "T0999"],
    ["--pr-number", "0"], ["--pr-number", "-1"], ["--pr-number", "bad"],
    ["--pr-url", "https://github.com/o/r/pull/0"],
    ["--pr-url", "https://github.com/o/r/pull/959?extra"],
    ["--pr-url", "https://github.com/o/r/pull/no"],
    ["--pr-number", "959", "--pr-url", "https://github.com/o/r/pull/960"],
])
@pytest.mark.parametrize("prs", [[], [pr()], [pr(), pr(960)]])
def test_invalid_scalar_identity_is_atomic(installed, invoke_pr, flags, prs):
    seed(installed, [repository(prs=prs)])
    before = snapshot(installed)
    result = invoke_pr(*flags)
    assert result.returncode != 0, result.stdout
    assert snapshot(installed) == before


@pytest.mark.parametrize("prs,flags", [
    ([pr(), pr()], ["--pr-number", "959"]),
    ([pr(number=None, url="https://github.com/o/r/pull/959"),
      pr(number=None, url="https://github.com/o/r/pull/959")],
     ["--pr-url", "https://github.com/o/r/pull/959"]),
    ([pr(), pr(960)], ["--pr-number", "959", "--pr-url", "https://github.com/o/r/pull/960"]),
    ([pr(url="https://github.com/other/repo/pull/959")],
     ["--pr-number", "959", "--pr-url", "https://github.com/o/r/pull/959"]),
    ([pr(url="https://github.com/o/r/pull/960")], ["--pr-number", "959"]),
    ([pr(number=None, url="https://github.com/o/r/pull/959"), pr()], ["--pr-number", "959"]),
])
def test_conflicting_or_duplicate_candidates_refuse(installed, invoke_pr, prs, flags):
    seed(installed, [repository(prs=prs)])
    before = snapshot(installed)
    result = invoke_pr("--repo", "sample", *flags, "--pr-ci", "success")
    assert result.returncode != 0
    assert snapshot(installed) == before


@pytest.mark.parametrize("entrypoint", ["pr-json", "repository-json"])
@pytest.mark.parametrize("invalid", [
    pr(number=None, url=None), pr(number=True, url=None), pr(number=0, url=None),
    pr(number=-1, url=None), pr(number="959", url=None),
    pr(url="https://github.com/o/r/pull/960"), pr(url="https://github.com/o/r/pull/0"),
    pr(url="https://github.com/o/r/pull/959?extra"),
])
def test_full_json_requires_coherent_identity(installed, invoke_pr, entrypoint, invalid):
    seed(installed, [repository()])
    flag, payload = (("--pull-request-json", {"repository": "sample", **invalid})
                     if entrypoint == "pr-json" else ("--repository-json", repository(prs=[invalid])))
    before = snapshot(installed)
    result = invoke_pr(flag, json.dumps(payload))
    assert result.returncode != 0
    assert snapshot(installed) == before


def test_duplicate_replacement_identity_refuses(installed, invoke_pr):
    seed(installed, [repository()])
    before = snapshot(installed)
    result = invoke_pr("--repository-json", json.dumps(repository(prs=[pr(960), pr(960)])))
    assert result.returncode != 0
    assert snapshot(installed) == before


@pytest.mark.parametrize("entrypoint", ["scalar", "pr-json", "repository-json"])
def test_late_invalid_identity_does_not_leak_earlier_valid_updates(installed, invoke_pr, entrypoint):
    seed(installed, [repository()])
    valid = repository("earlier", [pr(1)])
    invalid = pr(number=None, url=None)
    flags = ["--repository-json", json.dumps(valid)]
    if entrypoint == "scalar":
        flags += ["--repo", "sample", "--pr-ci", "success"]
    elif entrypoint == "pr-json":
        flags += ["--pull-request-json", json.dumps({"repository": "sample", **invalid})]
    else:
        flags += ["--repository-json", json.dumps(repository(prs=[invalid]))]
    before = snapshot(installed)
    result = invoke_pr(*flags)
    assert result.returncode != 0
    assert snapshot(installed) == before


@pytest.mark.parametrize("identity", [
    ["--pr-number", "959"], ["--pr-url", "https://github.com/o/r/pull/959"],
    ["--pr-number", "959", "--pr-url", "https://github.com/o/r/pull/959"],
])
@pytest.mark.parametrize("explicit_repo", [False, True])
@pytest.mark.parametrize("flag,field,value", [("--pr-ci", "ci", "success"),
                                             ("--pr-state", "state", "merged"),
                                             ("--pr-task-link", "taskLink", "updated-link")])
def test_identified_scalar_patch_preserves_omissions_and_controls(installed, invoke_pr, identity, explicit_repo, flag, field, value):
    legacy = pr(number=None, url=None)
    selected = pr(future={"pr": "selected"}, deliveryDisposition={
        "kind": "accepted-unmerged", "reason": "Retained independent decision"})
    repos = [repository(prs=[legacy, selected, pr(960)])]
    if explicit_repo:
        repos.append(repository("other"))
    before = seed(installed, repos)
    result = invoke_pr(*(["--repo", "sample"] if explicit_repo else []), *identity, flag, value)
    assert result.returncode == 0, result.stderr
    after = json.loads((installed[2] / "kanban.json").read_text())
    expected = deepcopy(repos)
    expected[0]["pullRequests"][1][field] = value
    assert after["repositories"] == expected
    for key in ("future", "hitlGates", "guardrails", "ownerSession"):
        assert after[key] == before[key]
    for key in ("stopRequested", "pauseRequested", "runId", "attempt"):
        assert after["scheduler"][key] == before["scheduler"][key]


@pytest.mark.parametrize("identity", [["--pr-number", "961"],
                                     ["--pr-url", "https://github.com/o/r/pull/961"]])
def test_new_explicit_identity_completes_nullable_fields(installed, invoke_pr, identity):
    seed(installed, [repository()])
    result = invoke_pr("--repo", "sample", *identity, "--pr-state", "open")
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())["repositories"][0]["pullRequests"]
    assert saved[0] == pr()
    assert saved[1] == {"number": 961, "url": ("https://github.com/o/r/pull/961" if "--pr-url" in identity else None),
                        "state": "open", "ci": None, "taskLink": None}


def test_full_json_url_only_identity_keeps_explicit_null_number(installed, invoke_pr):
    seed(installed, [repository()])
    incoming = pr(number=None, url="https://github.com/o/r/pull/959", ci=None)
    result = invoke_pr("--pull-request-json", json.dumps({"repository": "sample", **incoming}))
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())
    assert saved["repositories"][0]["pullRequests"] == [incoming]
    result = invoke_pr("--pr-number", "959", "--pr-ci", "success")
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())
    assert saved["repositories"][0]["pullRequests"] == [{**incoming, "number": 959, "ci": "success"}]


def test_full_json_null_and_membership_replacement_remain_explicit(installed, invoke_pr):
    seed(installed, [repository(prs=[pr(future="one"), pr(960, future="two"), pr(961)]), repository("other")])
    complete = pr(state=None, ci=None, taskLink=None, url=None)
    result = invoke_pr("--pull-request-json", json.dumps({"repository": "sample", **complete}))
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())
    assert saved["repositories"][0]["pullRequests"][0] == {**complete, "future": "one"}
    replacement = repository(prs=[pr(960), complete])
    replacement.pop("future")
    result = invoke_pr("--repository-json", json.dumps(replacement))
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())
    assert saved["repositories"][0] == repository(prs=[pr(960, future="two"), {**complete, "future": "one"}])
    assert saved["repositories"][1] == repository("other")
    result = invoke_pr("--repository-json", json.dumps(repository(prs=[])))
    assert result.returncode == 0, result.stderr
    assert json.loads((installed[2] / "kanban.json").read_text())["repositories"][0]["pullRequests"] == []


@pytest.mark.parametrize("repositories", [[], [repository(), repository("other")]])
def test_missing_repository_context_does_not_guess(installed, invoke_pr, repositories):
    seed(installed, repositories)
    before = snapshot(installed)
    result = invoke_pr("--pr-number", "959", "--pr-ci", "success")
    assert result.returncode != 0
    assert snapshot(installed) == before


@pytest.mark.parametrize("entrypoint", ["scalar", "pr-json", "repository-json"])
def test_branch_specific_allocation_pr_update_preserves_other_history(installed, invoke_pr, entrypoint):
    first = repository()
    second = {**repository(prs=[pr(960, opaque="second")]), "featureBranch": "second"}
    seed(installed, [first, second])
    if entrypoint == "scalar":
        flags = ["--repo", "sample", "--feature-branch", "second", "--pr-number", "960", "--pr-ci", "success"]
    elif entrypoint == "pr-json":
        flags = ["--pull-request-json", json.dumps({"repository": "sample", "featureBranch": "second", **pr(960, ci="success")})]
    else:
        flags = ["--repository-json", json.dumps({**second, "pullRequests": [pr(960, ci="success")]})]
    result = invoke_pr(*flags)
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())["repositories"]
    assert saved[0] == first
    assert saved[1] == {**second, "pullRequests": [pr(960, ci="success", opaque="second")]}


def test_unselected_multiple_allocations_pr_patch_refuses_atomically(installed, invoke_pr):
    seed(installed, [repository(), {**repository(prs=[]), "featureBranch": "second"}])
    before = snapshot(installed)
    result = invoke_pr("--repo", "sample", "--pr-number", "959", "--pr-ci", "success")
    assert result.returncode != 0
    assert snapshot(installed) == before


@pytest.mark.parametrize("repositories,flags,action", [
    ([], ("--pr-number", "959", "--pr-ci", "success"), "--repo"),
    ([repository(), {**repository(prs=[]), "featureBranch": "second"}],
     ("--repo", "sample", "--pr-number", "959", "--pr-ci", "success"), "--feature-branch"),
])
def test_operator_wording(installed, invoke_pr, repositories, flags, action):
    seed(installed, repositories)
    result = invoke_pr(*flags)
    assert result.returncode != 0
    assert action in result.stderr
