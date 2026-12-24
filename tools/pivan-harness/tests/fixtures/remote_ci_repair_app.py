#!/usr/bin/env python3
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
from urllib.parse import parse_qs, urlsplit

REPO = Path(__file__).resolve().parents[4]
PACKAGE = REPO / "tools/pivan-harness"
sys.path[:0] = [str(PACKAGE), str(PACKAGE / "tests/agent")]

from harness_kit import build_epic, build_task, git, head, init_repository, repo_catalog_data, repository_record, saved_ci_record, write_repo_catalog


def catalog(name="repair-fixture"):
    remote = f"codexa-fixture/{name}"
    ci = saved_ci_record(remote, checks=[{"context": "Required CI", "appId": 15368}])
    result = repo_catalog_data(name, ci_expectations=[ci])
    result["repositories"][0].update(remote=remote, protected="main")
    return result


def second_epic(workspace):
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    return build_epic(workspace, "E8888-second", title="Second fixture epic", status="✅ Done", catalog=catalog())


def instant(offset_seconds=0):
    at = datetime.now(timezone.utc) + timedelta(seconds=offset_seconds)
    return at.strftime("%Y-%m-%dT%H:%M:%SZ")


def environment(run, workspace, live=False):
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    prepare_model_catalog(run)
    source = init_repository(run / "repositories/repair-fixture", name="Fixture", email="fixture@example.invalid")
    (source / "README.md").write_text("# Synthetic source; no real provider\n")
    git(source, "add", "."); git(source, "commit", "-m", "fixture source")
    git(source, "remote", "add", "origin", "https://github.com/codexa-fixture/repair-fixture.git")
    sha = head(source)
    epic = workspace / "epics/E9999-test-epic"
    (epic / "epic.md").write_text("# Test epic\n\n**Status:** ✅ Done\n")
    build_epic(workspace, "E7777-unrelated", title="Unrelated fixture epic", kind="ongoing", catalog=catalog("unrelated"))
    write_repo_catalog(epic, catalog())
    task = build_task(epic / "T0001-original-failure", title="Observation reference", status="✅ Done", creator="Fixture",
                      created_at="2026-11-01T00:00:00Z", closed_at="2026-11-01T01:00:00Z",
                      goal="Reference the synthetic repository for observation only, without any receipt or repair association.",
                      items=(("x", "Retain repository observation reference."),), metadata=dict(
                          repositories=[repository_record("repair-fixture")], remoteCi={"activeRequests": [], "runHistory": []}))
    root = workspace.parent.parent
    selection = {"sha": sha}
    if live:
        # Duty counts only runs newer than its switch, so this scenario keeps real time:
        # an open task keeps the repository monitored and the seeded failure is an hour old.
        selection.update(live=True, nightly=42, nightlyAt=instant(-3600), ci=41, ciAt=instant(-3600))
        build_task(epic / "T0002-open-work", title="Keeps the repository monitored", status="🟡 In progress",
                   creator="Fixture", created_at=instant(-3600), goal="Keep the synthetic repository monitored.",
                   items=((" ", "Stay open."),), metadata=dict(repositories=[repository_record("repair-fixture")]))
    (root / "provider.json").write_text(json.dumps(selection))
    (root / "original-before.json").write_text(json.dumps({p.name: p.read_text() for p in task.iterdir()}))
    git(workspace, "add", "."); git(workspace, "commit", "-m", "Seed receipt-less isolated protected nightly"); git(workspace, "push", "origin", "HEAD:main")


def prepare_model_catalog(run, additional_ids=()):
    core = run / "core"
    (core / "extensions").mkdir(parents=True)
    (core / "package.json").write_text('{"type":"module"}\n')
    (core / "extensions/loader.js").write_text(
        'export function loadExtensions() { throw new Error("Fixture has no extensions"); }\n'
    )
    ids = json.dumps(["worker", *additional_ids])
    (core / "model-runtime.js").write_text('''
export class ModelRuntime {
  static async create({ allowModelNetwork, refreshOnCreate }) {
    if (allowModelNetwork || refreshOnCreate) throw new Error("Fixture has no provider network");
    return new ModelRuntime();
  }
  async getAvailable() {
    return ''' + ids + '''.map(id => ({ provider: "fixture", id, reasoning: true, availableThinkingLevels: ["off", "high"] }));
  }
  isUsingOAuth() { return false; }
}
''')


def query(workspace, args, timeout=None):
    selected = json.loads((workspace.parent.parent / "provider.json").read_text())
    sha, attempt = selected["sha"], selected.get("attempt", 2)
    prefix = "repos/codexa-fixture/repair-fixture"
    # A live scenario replaces either workflow's run with a newer failed one.
    ci_run, nightly_run = selected.get("ci", 41), selected.get("nightly", 42)
    def raw(rid):
        nightly = rid == nightly_run
        first = rid in (41, 42)
        at = selected.get("nightlyAt" if nightly else "ciAt")
        return {"id": rid, "run_number": 1 if first else rid, "run_attempt": attempt if nightly else 1,
            "repository": {"full_name": "codexa-fixture/repair-fixture", "id": 501},
            "head_repository": {"full_name": "codexa-fixture/repair-fixture", "id": 501},
            "html_url": f"https://github.com/codexa-fixture/repair-fixture/actions/runs/{rid}", "head_sha": sha,
            "head_branch": "main", "event": "schedule" if nightly else "push", "workflow_id": 7 if nightly else 8,
            "path": ".github/workflows/nightly.yaml" if nightly else ".github/workflows/ci.yaml",
            "name": "Nightly macOS Validation" if nightly else "CI", "status": selected.get("status", "completed") if nightly else "completed",
            "conclusion": selected.get("conclusion", "failure") if nightly else "success" if rid == 41 else "failure",
            "created_at": at or "2026-11-03T00:00:00Z", "updated_at": at or "2026-11-03T00:01:00Z"}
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
            'path':raw(rid)['path'],'state':'active'} for rid in (ci_run,nightly_run)]}
    if path == prefix + '/contents/.github/workflows':
        return [{'path':raw(rid)['path'],'type':'file'} for rid in (ci_run,nightly_run)]
    for rid in (ci_run, nightly_run):
        run = raw(rid)
        if path == prefix + f"/actions/runs/{rid}": return run
        if path == prefix + f"/actions/workflows/{run['workflow_id']}":
            return {"id": run["workflow_id"], "path": run["path"], "name": run["name"], 'state':'active'}
        if path == prefix + f'/actions/workflows/{run["workflow_id"]}/runs':
            return {'total_count':1,'workflow_runs':[run]}
        if path == prefix + f"/actions/runs/{rid}/attempts/{run['run_attempt']}/jobs":
            if rid == nightly_run:
                if selected.get("inventory") == "unavailable":
                    raise RuntimeError("Synthetic provider inventory unavailable")
                if selected.get("inventory") == "oversize":
                    return {"total_count": 1001, "jobs": []}
                if selected.get("noJobs"):
                    return {"total_count": 0, "jobs": []}
            return {"total_count": 3 if rid == nightly_run else 1, "jobs": [{"id": job, "run_id": rid, "run_attempt": run["run_attempt"],
                "head_sha": sha, "head_branch": "main", "workflow_name": run["name"],
                "name": "Required CI" if job == 703 else "Tests", "status": "completed", "conclusion": run["conclusion"],
                "html_url": f"https://github.com/codexa-fixture/repair-fixture/actions/runs/{rid}/job/{job}"}
                for job in ((701, 702, 703) if rid == nightly_run else (704,))]}
    if path == prefix + "/actions/runs":
        event = params.get("event", [None])[0]
        rows = [raw(nightly_run)] if event == "schedule" else [raw(ci_run)] if event == "push" else []
        return {"total_count": len(rows), "workflow_runs": rows}
    if endpoint == "user": return {"login": "fixture"}
    raise RuntimeError("Unsupported synthetic provider query; no live network fallback: " + endpoint)


def main():
    if sys.argv[1:2] == ["--environment"]:
        environment(Path(sys.argv[2]), Path(sys.argv[3]), live=sys.argv[4:] == ["--live"]); return 0
    import app_interface as app
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    sys.path.insert(0, str(PACKAGE / "runtime/agent"))
    import branch_health
    from branch_health_provider import Provider
    branch_health.Provider = lambda: Provider(query=lambda endpoint: query(workspace, ["api", endpoint]))
    if not json.loads((workspace.parent.parent / "provider.json").read_text()).get("live"):
        branch_health.now_iso = lambda: "2026-11-03T00:02:00Z"
    import remote_ci_observation as observation
    observation._run_gh_json = lambda args, timeout: query(workspace, args, timeout)
    assert sys.argv[1:] == ["app"]
    return app.main([], json.loads((REPO / "package.json").read_text())["version"])


if __name__ == "__main__":
    raise SystemExit(main())
