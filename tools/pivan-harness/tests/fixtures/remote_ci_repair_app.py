#!/usr/bin/env python3
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import parse_qs, urlsplit

REPO = Path(__file__).resolve().parents[4]
PACKAGE = REPO / "tools/pivan-harness"
sys.path.insert(0, str(PACKAGE))


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True).stdout.strip()


def catalog():
    setup = {"schemaVersion": 2, "repositories": [{"repository": "codexa-fixture/repair-fixture", "base": "main",
        "hostedCi": True, "checks": [{"context": "Required CI", "appId": 15368}], "origin": "operator-declared"}]}
    return json.dumps({"schemaVersion": 1, "repositories": [{"name": "repair-fixture",
        "path": "${PIVAN_REPOSITORIES_ROOT}/repair-fixture", "remote": "codexa-fixture/repair-fixture",
        "base": "main", "protected": "main"}], "ciExpectations": setup}) + "\n"


def second_epic(workspace):
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    epic = workspace / "epics/E8888-second"
    epic.mkdir()
    (epic / "epic.md").write_text("# Second fixture epic\n\n**Status:** ✅ Done\n")
    (epic / "INDEX.md").write_text("← [README](../../README.md)\n\n# E8888-second — Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n")
    (epic / "repos.json").write_text(catalog())
    return epic


def environment(run, workspace):
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    prepare_model_catalog(run)
    source = run / "repositories/repair-fixture"; source.mkdir()
    git(source, "init", "-b", "main"); git(source, "config", "user.name", "Fixture"); git(source, "config", "user.email", "fixture@example.invalid")
    (source / "README.md").write_text("# Synthetic source; no real provider\n")
    git(source, "add", "."); git(source, "commit", "-m", "fixture source")
    git(source, "remote", "add", "origin", "https://github.com/codexa-fixture/repair-fixture.git")
    sha = git(source, "rev-parse", "HEAD")
    epic = workspace / "epics/E9999-test-epic"; task = epic / "T0001-original-failure"; task.mkdir()
    (epic / "epic.md").write_text("# Test epic\n\n**Status:** ✅ Done\n")
    unrelated = workspace / "epics/E7777-unrelated"
    unrelated.mkdir()
    (unrelated / "epic.md").write_text("# Unrelated active epic\n\n**Status:** 🔵 Active\n")
    (unrelated / "INDEX.md").write_text("# Unrelated fixture epic\n")
    (unrelated / "repos.json").write_text(catalog().replace("repair-fixture", "unrelated"))
    (epic / "repos.json").write_text(catalog())
    sys.path.insert(0, str(PACKAGE / "runtime/agent"))
    from remote_ci_repair_tasks import module
    publisher = module("rh-create-task-stub")
    publisher.write_stub_files(epic, {"task_id": "T0001", "task_dir": str(task), "version_dir": str(task)}, "Observation reference", "original-failure", "Fixture", "2026-11-01T00:00:00Z")
    (task / "checklist.md").write_text("""# Task T0001 — Observation reference
← [epic](../INDEX.md)
→ [plan](plan.md) · [trace](trace.md)

## Status: ✅ Done
**Epic:** E9999-test-epic
**Created by:** Fixture
**Created at:** 2026-11-01T00:00:00Z
**Closed at:** 2026-11-01T01:00:00Z
**Task creation state:** finalized
**Technical specification:** not applicable — synthetic reference fixture

## Goal
Reference the synthetic repository for observation only, without any run receipt or repair association.

## Phases
### Phase 1 — Reference
- [x] Retain repository observation reference.

## Notes
Lane/state: Done / Complete. Next action: independent observation, never automatic repair.
""")
    (task / "plan.md").write_text("← [checklist](checklist.md)\n\n# Plan\n\nSynthetic repository reference, not a failed-run receipt.\n")
    (task / "trace.md").write_text("← [checklist](checklist.md)\n\n# Trace\n\nNo run receipt or repair association.\n")
    config = json.loads((task / "kanban.json").read_text()); config.update(currentLane="Done", substate="Complete")
    config["repositories"] = [{"name": "repair-fixture", "baseBranch": "main", "featureBranch": None, "deployTarget": None, "pullRequests": []}]
    config["remoteCi"] = {"activeRequests": [], "runHistory": []}
    (task / "kanban.json").write_text(json.dumps(config, indent=2) + "\n")
    root = workspace.parent.parent
    (root / "provider.json").write_text(json.dumps({"sha": sha}))
    (root / "original-before.json").write_text(json.dumps({p.name: p.read_text() for p in task.iterdir()}))
    git(workspace, "add", "."); git(workspace, "commit", "-m", "Seed receipt-less isolated protected nightly"); git(workspace, "push", "origin", "HEAD:main")


def prepare_model_catalog(run):
    core = run / "core"
    (core / "extensions").mkdir(parents=True)
    (core / "package.json").write_text('{"type":"module"}\n')
    (core / "extensions/loader.js").write_text(
        'export function loadExtensions() { throw new Error("Fixture has no extensions"); }\n'
    )
    (core / "model-runtime.js").write_text('''
export class ModelRuntime {
  static async create({ allowModelNetwork, refreshOnCreate }) {
    if (allowModelNetwork || refreshOnCreate) throw new Error("Fixture has no provider network");
    return new ModelRuntime();
  }
  async getAvailable() {
    return [{ provider: "fixture", id: "worker", reasoning: true, availableThinkingLevels: ["off", "high"] }];
  }
  isUsingOAuth() { return false; }
}
''')


def query(workspace, args, timeout=None):
    selected = json.loads((workspace.parent.parent / "provider.json").read_text())
    sha, attempt = selected["sha"], selected.get("attempt", 2)
    prefix = "repos/codexa-fixture/repair-fixture"
    def raw(rid):
        nightly = rid == 42
        return {"id": rid, "run_number": 1, "run_attempt": attempt if nightly else 1,
            "repository": {"full_name": "codexa-fixture/repair-fixture", "id": 501},
            "head_repository": {"full_name": "codexa-fixture/repair-fixture", "id": 501},
            "html_url": f"https://github.com/codexa-fixture/repair-fixture/actions/runs/{rid}", "head_sha": sha,
            "head_branch": "main", "event": "schedule" if nightly else "push", "workflow_id": 7 if nightly else 8,
            "path": ".github/workflows/nightly.yaml" if nightly else ".github/workflows/ci.yaml",
            "name": "Nightly macOS Validation" if nightly else "CI", "status": selected.get("status", "completed") if nightly else "completed",
            "conclusion": selected.get("conclusion", "failure") if nightly else "success",
            "created_at": "2026-11-03T00:00:00Z", "updated_at": "2026-11-03T00:01:00Z"}
    assert args[:1] == ["api"], "Synthetic provider accepts exact read-only API calls only"
    endpoint = args[1]; path = urlsplit(endpoint).path; params = parse_qs(urlsplit(endpoint).query)
    with (workspace.parent.parent / "provider-reads.jsonl").open("a") as stream: stream.write(json.dumps(endpoint) + "\n")
    if path == prefix: return {"id": 501, "full_name": "codexa-fixture/repair-fixture", "default_branch": "main"}
    if path == prefix + "/branches": return [{"name": "main", "protected": True}]
    if path == prefix + "/branches/main":
        return {"name": "main", "protected": True, "commit": {"sha": sha}, "protection": {"required_status_checks": None}}
    if path == prefix + '/rules/branches/main': return []
    if path == prefix + '/actions/workflows':
        return {'total_count':2,'workflows':[{'id':raw(rid)['workflow_id'],'name':raw(rid)['name'],
            'path':raw(rid)['path'],'state':'active'} for rid in (41,42)]}
    if path == prefix + '/contents/.github/workflows':
        return [{'path':raw(rid)['path'],'type':'file'} for rid in (41,42)]
    for rid in (41, 42):
        run = raw(rid)
        if path == prefix + f"/actions/runs/{rid}": return run
        if path == prefix + f"/actions/workflows/{run['workflow_id']}":
            return {"id": run["workflow_id"], "path": run["path"], "name": run["name"], 'state':'active'}
        if path == prefix + f'/actions/workflows/{run["workflow_id"]}/runs':
            return {'total_count':1,'workflow_runs':[run]}
        if path == prefix + f"/actions/runs/{rid}/attempts/{run['run_attempt']}/jobs":
            if rid == 42:
                if selected.get("inventory") == "unavailable":
                    raise RuntimeError("Synthetic provider inventory unavailable")
                if selected.get("inventory") == "oversize":
                    return {"total_count": 1001, "jobs": []}
                if selected.get("noJobs"):
                    return {"total_count": 0, "jobs": []}
            return {"total_count": 3 if rid == 42 else 1, "jobs": [{"id": job, "run_id": rid, "run_attempt": run["run_attempt"],
                "head_sha": sha, "head_branch": "main", "workflow_name": run["name"],
                "name": "Required CI" if job == 703 else "Tests", "status": "completed", "conclusion": run["conclusion"],
                "html_url": f"https://github.com/codexa-fixture/repair-fixture/actions/runs/{rid}/job/{job}"}
                for job in ((701, 702, 703) if rid == 42 else (704,))]}
    if path == prefix + "/actions/runs":
        event = params.get("event", [None])[0]
        rows = [raw(42)] if event == "schedule" else [raw(41)] if event == "push" else []
        return {"total_count": len(rows), "workflow_runs": rows}
    if endpoint == "user": return {"login": "fixture"}
    raise RuntimeError("Unsupported synthetic provider query; no live network fallback: " + endpoint)


def main():
    if sys.argv[1:2] == ["--environment"]:
        environment(Path(sys.argv[2]), Path(sys.argv[3])); return 0
    import app_interface as app
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    sys.path.insert(0, str(PACKAGE / "runtime/agent"))
    import branch_health
    from branch_health_provider import Provider
    branch_health.Provider = lambda: Provider(query=lambda endpoint: query(workspace, ["api", endpoint]))
    branch_health.now_iso = lambda: "2026-11-03T00:02:00Z"
    actual_load = app.load_domain
    def load(relative):
        value = actual_load(relative)
        if relative == "agent/remote_ci_repair_tasks.py":
            value.module("rh-kanban-remote-ci")._run_gh_json = lambda args, timeout: query(workspace, args, timeout)
        elif relative == "agent/rh-kanban-remote-ci.py":
            value._run_gh_json = lambda args, timeout: query(workspace, args, timeout)
        return value
    app.load_domain = load
    assert sys.argv[1:] == ["app"]
    return app.main([], json.loads((REPO / "package.json").read_text())["version"])


if __name__ == "__main__":
    raise SystemExit(main())
