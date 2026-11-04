"""Disposable native/portable integration fixture. Only provider I/O is replaced."""
import json
from pathlib import Path
import sys
from types import SimpleNamespace

PACKAGE = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(PACKAGE), str(PACKAGE / "runtime/agent"), str(PACKAGE / "tests/agent")]
import app_interface as app
from test_rh_kanban_remote_ci import mod, canonical
from terminal_gate_facts import owner
from hosted_check_fixtures import no_workflows


def setup(root):
    task = root / "epics/E0005-fixture/T1425-fixture"
    task.mkdir(parents=True)
    (root / "AGENTS.md").write_text("# Disposable fixture\n")
    (root / "README.md").write_text("# Fixture\n")
    (task / "checklist.md").write_text("# Task T1425 — Fixture\n## Status: 🟡 In progress\n")
    data = canonical()
    data["autonomyLevel"] = "A3"
    data["scheduler"] = owner("kanban_transition").empty_scheduler()
    data["scheduler"].update(runId="fixture", runState="preflight", taskPath=str(task),
        piSession="kanban-task-fixture", piSessionPath=str(root / "session.jsonl"))
    request = mod.build_request(kanban_path=task / "kanban.json", owner="example", name="fixture", repo_label="fixture",
        kind="feature", workflow={"name": "CI", "path": None, "id": None}, required_checks=[],
        target_branch="feature", target_ref="refs/heads/feature", required_sha="a" * 40,
        pull_request={"number": 42, "url": "https://github.com/example/fixture/pull/42"},
        registered_at="2026-10-26T19:00:00Z", state="merge-pending")
    data["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    (task / "kanban.json").write_text(json.dumps(data))
    pr = dict(number=42, url=request["pullRequest"]["url"], state="OPEN", headRefName="feature", headRefOid="a" * 40,
        baseRefName="main", isDraft=False, statusCheckRollup=[dict(name="test", status="IN_PROGRESS", conclusion=None)])
    (root / "pr.json").write_text(json.dumps(pr))


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "setup":
        setup(Path(sys.argv[2]).resolve())
        return
    request = json.load(sys.stdin)
    root = Path(request["workspace"])
    original_load = app.load_domain
    def load(relative):
        if relative == "agent/rh-kanban-remote-ci.py": return mod
        return original_load(relative)
    app.load_domain = load
    mod.pr_view_for_request = lambda *_args, **_kwargs: json.loads((root / "pr.json").read_text())
    # Native admission still crosses the real hosted-success evaluator. Replace
    # its provider I/O too, never query live GitHub for example/fixture.
    provider = no_workflows(json.loads((root / "pr.json").read_text()))
    def query(args):
        with (root / "provider-reads.jsonl").open("a") as out:
            out.write(json.dumps(args) + "\n")
        return provider(args)
    mod._gh_json = query
    def merge(args):
        assert "--match-head-commit" in args and "--admin" not in args
        with (root / "merges.jsonl").open("a") as out: out.write(json.dumps(args) + "\n")
        pr = json.loads((root / "pr.json").read_text())
        pr.update(state="MERGED", mergedAt="2026-10-26T19:00:00Z", mergeCommit={"oid": "b" * 40})
        (root / "pr.json").write_text(json.dumps(pr))
        return SimpleNamespace(returncode=0, stdout="", stderr="")
    mod.gh_command = merge
    response = app.respond(request, "fixture")
    if (root / "transport-lost").exists():
        print("response lost after persistence")
    else:
        print(json.dumps(response))


if __name__ == "__main__": main()
