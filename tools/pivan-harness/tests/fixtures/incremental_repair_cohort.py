"""T1297 four immutable base contracts and exact provider responses."""
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import current_ci_cohort

DATA = Path(__file__).with_name("incremental_repair_cohort.json.gz")


def load():
    with gzip.open(DATA, "rt") as stream:
        return json.load(stream)


def setup(root):
    from agent.test_rh_kanban_remote_ci import mod
    dataset = load()
    # Independent synthetic unavailable sentinel, not the operator's fifth request.
    args = ["run", "list", "--repo", "eye1/pivan", "--workflow", ".github/workflows/ci.yaml",
            "--branch", "unavailable-sentinel", "--limit", "20", "--json",
            "databaseId,url,headSha,headBranch,status,conclusion,workflowName,name,displayTitle,createdAt,updatedAt"]
    dataset["responses"][json.dumps(args, separators=(",", ":"))] = {"error": "independent unavailable sentinel"}
    tasks = current_ci_cohort.setup(root, dataset=dataset)
    sentinel = root / "epics/E9999-fixture/T0999-fixture/kanban.json"
    metadata = json.loads(sentinel.read_text())
    request = mod.build_request(kanban_path=sentinel, owner="eye1", name="pivan", repo_label="pivan", kind="base",
                                workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None}, required_checks=[],
                                target_branch="unavailable-sentinel", target_ref="refs/heads/unavailable-sentinel",
                                required_sha="sentinel", pull_request=None, registered_at="2026-10-10T00:00:00Z", state="unavailable")
    metadata["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    sentinel.write_text(json.dumps(metadata, indent=2) + "\n")
    return tasks


if __name__ == "__main__":
    if sys.argv[1:2] != ["--setup"]:
        raise ValueError("expected --setup <disposable workspace>")
    setup(Path(sys.argv[2]).resolve(strict=True))
