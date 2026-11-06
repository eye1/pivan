"""Stdlib source-helper oracle for native/disposable monitoring, never live data.

Incident metadata is sanitized persisted input; all provider envelopes below are
reconstructed synthetic contracts. The source app adapter, store, provider and
reducer execute unchanged. No provider effects or Pi workers exist in this oracle.
"""
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import parse_qs, unquote, urlsplit

HERE = Path(__file__).resolve().parent
HARNESS = HERE.parents[1]
sys.path[:0] = [str(HARNESS), str(HARNESS / "runtime/agent")]
import app_interface
import branch_health
from branch_health_provider import Provider

REPOSITORY = "codexa-bh/ai-garmin-trainer"
REVISION = "9f8bdb3241f813f4037cb37d5d170b2ae6d13444"
NOW = "2026-11-05T20:00:00Z"


def setup(root):
    if not (root / ".git").exists():
        subprocess.run(["git", "init", "-q", str(root)], check=True)
    for name in ("AGENTS.md", "README.md"):
        if not (root / name).exists():
            (root / name).write_text("# Disposable protected-branch fixture\n")
    assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n", "Never adopt a live workspace"
    os.environ["PIVAN_WORKSPACE_ROOT"] = str(root)
    (root / ".agents/skills").mkdir(parents=True, exist_ok=True)
    task = root / "epics/E0007-fixture/T0280-incident"
    task.mkdir(parents=True, exist_ok=True)
    path = task / "kanban.json"
    if not path.exists():
        incident = json.loads((HERE / "protected-branch-incident.json").read_text())
        publisher = app_interface.load_domain("agent/rh-create-task-stub.py")
        publisher.write_stub_files(task.parent, {"task_id": "T0280", "task_dir": str(task), "version_dir": str(task)},
                                   "Protected branch incident fixture", "incident", "Fixture", NOW)
        config = json.loads(path.read_text())
        config.update(currentLane="Done", substate="Complete")
        config["stopConditions"] = ["no-start-fixture"]
        config["remoteCi"] = incident["remoteCi"]
        request = config["remoteCi"]["activeRequests"][0]
        request.update(epicId="E0007", epicPath=str(task.parent), taskId="T0280", taskPath=str(task),
            workflow={"name": "CI", "path": ".github/workflows/ci.yml", "id": None},
            requiredChecks=["Validate"], targetBranch="main", targetRef="e0007-t0280-catalog-model-memory-and-chat-titles",
            pullRequest={"number": 149, "url": f"https://github.com/{REPOSITORY}/pull/149"},
            registeredAt="2026-11-05T18:20:21Z")
        receipt = config["remoteCi"]["runHistory"][0]
        receipt.update(epicId="E0007", taskId="T0280", requestIds=["E0007-T0280-codexa-bh-ai-garmin-trainer-base-4dee6972502f44d0"],
            checks=[{"name": "Validate", "status": "completed", "conclusion": "success", "detailsUrl": receipt["runUrl"] + "/job/127447347779"}])
        for item in (request, receipt):
            item["repository"]["label"] = "incident-fixture"
        config["repositories"] = [{"name": "incident-fixture", "baseBranch": "main", "featureBranch": None,
            "deployTarget": None, "pullRequests": [{"number": 149, "url": f"https://github.com/{REPOSITORY}/pull/149",
            "state": "MERGED", "ci": None, "taskLink": str(task / "checklist.md")}]}]
        path.write_text(json.dumps(config, indent=2))
        (task / "checklist.md").write_text("# Task T0280 — Protected branch incident fixture\n← [epic](../INDEX.md)\n\n## Status: ✅ Done\n**Epic:** E0007-fixture\n**Task creation state:** finalized\n**Technical specification:** not applicable — synthetic fixture\n\n## Goal\nRetain receipt-less historical input without a branch alarm.\n\n## Phases\n### Phase 1 — Fixture\n- [x] Retain source-shaped evidence.\n\n## Notes\nLane/state: Done / Complete. Next action: no worker launch.\n")
        (task.parent / "epic.md").write_text("# E0007 — Protected branch monitoring fixture\n\n## Status: 🟡 In progress\n")
        (task.parent / "INDEX.md").write_text("# E0007 — Fixture\n\n| ID | Name | Status | Progress |\n| --- | --- | --- | --- |\n| [T0280](T0280-incident/checklist.md) | Protected branch incident fixture | ✅ Done | 100% |\n")
    return task


class Github:
    def __init__(self, scenario):
        self.scenario = scenario

    def run(self, branch):
        sentinel = branch == "release/foo"
        revision = ("b" * 40 if self.scenario != "failure" else "a" * 40) if sentinel else REVISION
        conclusion = (None if self.scenario == "pending" else "success" if self.scenario == "recovered" else "failure") if sentinel else "success"
        return {"id": 20 if sentinel and self.scenario != "failure" else 10 if sentinel else 42084929393,
                "workflow_id": 2, "run_attempt": 1, "head_sha": revision, "head_branch": branch,
                "event": "push", "repository": {"full_name": REPOSITORY},
                "html_url": f"https://github.com/{REPOSITORY}/actions/runs/{20 if sentinel and self.scenario != 'failure' else 10 if sentinel else 42084929393}",
                "path": ".github/workflows/ci.yml", "name": "CI", "created_at":
                "2026-11-05T19:10:00Z" if sentinel and self.scenario != "failure" else "2026-11-05T19:00:00Z",
                "status": "in_progress" if conclusion is None else "completed", "conclusion": conclusion}

    def __call__(self, endpoint):
        if self.scenario == "unavailable":
            raise ValueError("synthetic provider HTTP 403; retained failure is not cleared")
        prefix = f"repos/{REPOSITORY}"
        if endpoint == prefix:
            return {"id": 1, "full_name": REPOSITORY}
        if endpoint == prefix + "/pulls/149":
            return {"number": 149, "html_url": f"https://github.com/{REPOSITORY}/pull/149", "merged": True,
                    "merge_commit_sha": REVISION, "base": {"ref": "main", "repo": {"full_name": REPOSITORY}}}
        if "/branches?" in endpoint:
            return [{"name": branch, "protected": True} for branch in ("main", "release/foo")]
        if "/branches/" in endpoint and "/rules/" not in endpoint:
            branch = unquote(endpoint.split("/branches/")[1])
            return {"name": branch, "protected": True, "commit": {"sha": self.run(branch)["head_sha"]},
                    "protection": {"required_status_checks": {"contexts": [], "checks": []}}}
        if "/rules/branches/" in endpoint:
            return []
        if "/actions/workflows/" in endpoint:
            return {"id": 2, "path": ".github/workflows/ci.yml", "state": "active"}
        if "/actions/runs?" in endpoint:
            branch = parse_qs(urlsplit(endpoint).query)["branch"][0]
            return {"total_count": 1, "workflow_runs": [self.run(branch)]}
        if "/actions/runs/" in endpoint:
            number = int(endpoint.split("/actions/runs/")[1].split("/")[0])
            item = self.run("main" if number == 42084929393 else "release/foo")
            if "/jobs?" in endpoint:
                job = {"id": number * 10, "run_id": number, "head_sha": item["head_sha"],
                       "run_attempt": 1, "name": "Validate", "status": item["status"],
                       "conclusion": item["conclusion"], "html_url": item["html_url"] + f"/job/{number * 10}"}
                return {"total_count": 1, "jobs": [job]}
            return copy.deepcopy(item)
        if "/compare/" in endpoint:
            older = endpoint.split("/compare/")[1].split("...")[0]
            return {"status": "ahead", "merge_base_commit": {"sha": older}}
        raise AssertionError(endpoint)


def main():
    if sys.argv[1:2] == ["--gh"]:
        root = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
        assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n"
        args = sys.argv[2:]
        assert len(args) == 2 and args[0] == "api", "Synthetic GitHub accepts read-only exact API calls; no live fallback"
        scenario = (root / "provider-state").read_text().strip() if (root / "provider-state").exists() else "failure"
        print(json.dumps(Github(scenario)(args[1])))
        return
    if len(sys.argv) == 3 and sys.argv[1] == "setup":
        setup(Path(sys.argv[2]).resolve())
        return
    assert sys.argv[1:] == ["app"]
    request = json.load(sys.stdin)
    if request["operation"] == "capabilities":
        print(json.dumps(app_interface.respond(request, "source-fixture")))
        return
    root = Path(request["workspace"]).resolve()
    assert (root / "AGENTS.md").read_text() == "# Disposable protected-branch fixture\n"
    from task_ids import validate_workspace_ids
    validate_workspace_ids(root)
    setup(root)
    scenario = (root / "provider-state").read_text().strip() if (root / "provider-state").exists() else "failure"
    branch_health.Provider = lambda: Provider(Github(scenario))
    branch_health.now_iso = lambda: NOW
    with (root / "native-calls.jsonl").open("a") as stream:
        stream.write(json.dumps(request["operation"]) + "\n")
    print(json.dumps(app_interface.respond(request, "source-fixture")))


if __name__ == "__main__":
    main()
