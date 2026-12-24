from datetime import datetime
import json
from pathlib import Path, PurePosixPath
import re
import subprocess

from scripts import required_ci
from scripts.required_ci import MAIN_REF, REPOSITORY, WORKFLOW
ACTIONS_APP = 15368
SHA = re.compile(r"[0-9a-f]{40}")
RECEIPT_PREFIX = "Feature CI proof v1 "
EVENT_LIMIT = 4 * 1024 * 1024
PAGE_LIMIT = 20
FULL_RUN_NAMES = frozenset((
    "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "package.json", "package-lock.json", "pyproject.toml",
    "rust_ci_setup.py", "prepare-ci-git.sh", "prepare-ci-linux-deps.sh", "prepare_ci_linux_deps.py",
    "ci_path_classifier.py", "ci_feature_reuse.py", "required_ci.py", "doc_test_inputs.py", "doc-test-inputs.json",
    "harness_test_batches.py", "script-tests.txt", "rust_test_timing.py", "vitest-sequencer.ts", "vitest.config.ts",
    "conftest.py", "pytest.ini"))
SIGNATURE_QUERY = """query($sha: String!) {
  repository(owner: "eye1", name: "pivan") {
    object(expression: $sha) {
      ... on Commit { oid signature { isValid state wasSignedByGitHub } }
    }
  }
}"""


class ReuseUnavailable(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise ReuseUnavailable(reason)


def positive_id(value):
    return type(value) is int and value > 0


def valid_sha(value):
    return isinstance(value, str) and SHA.fullmatch(value) and value != "0" * 40


def full_run_path(paths):
    return next((path for path in paths if path.startswith(".github/") or path.endswith("requirements.txt")
                 or PurePosixPath(path).name in FULL_RUN_NAMES), None)


def one(items, predicate, reason):
    require(isinstance(items, list) and all(isinstance(item, dict) for item in items), reason)
    matches = [item for item in items if predicate(item)]
    require(len(matches) == 1, reason)
    return matches[0]


def complete_page(raw, key):
    rows, total = raw[key], raw["total_count"]
    require(isinstance(rows, list) and all(isinstance(row, dict) for row in rows)
            and type(total) is int and 0 <= total == len(rows) <= PAGE_LIMIT, "incomplete provider listing")
    return rows


def timestamp(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value),
            "missing provider timestamp")
    return datetime.fromisoformat(value[:-1] + "+00:00")


def push_tree(after, base, env, git):
    require(required_ci.allows_reuse(env) and env.get("GITHUB_SHA") == after,
            "not the first attempt of the Pivan main push workflow")
    with Path(env["GITHUB_EVENT_PATH"]).open("rb") as event_file:
        raw = event_file.read(EVENT_LIMIT + 1)
    require(len(raw) <= EVENT_LIMIT, "push event exceeds supported bound")
    event = json.loads(raw)
    repository_id = event["repository"]["id"]
    require(positive_id(repository_id) and str(repository_id) == env.get("GITHUB_REPOSITORY_ID")
            and event["repository"]["full_name"] == REPOSITORY and event["ref"] == MAIN_REF
            and event["after"] == after and all(event[key] is False for key in ("created", "deleted", "forced")),
            "not an ordinary same-repository main push")
    require(event["before"] == base and valid_sha(base) and base != after,
            "push parent is not the last-green main base")
    require(git("rev-parse", "HEAD").strip() == after
            and git("show", "-s", "--format=%P", after).split() == [base],
            "checkout is not the single new commit on the push base")
    tree = git("rev-parse", "HEAD^{tree}").strip()
    require(valid_sha(tree), "checkout tree unavailable")
    return repository_id, tree


def squash_pr(after, base, tree, repository_id, query):
    associations = query(f"commits/{after}/pulls?per_page=2")
    require(isinstance(associations, list) and len(associations) == 1, "no unique associated pull request")
    number = associations[0]["number"]
    require(positive_id(number), "invalid associated pull request")
    pr = query(f"pulls/{number}")
    require(pr["number"] == number and pr["merged"] is True and pr["merge_commit_sha"] == after
            and pr["base"]["ref"] == "main" and pr["base"]["sha"] == base
            and pr["head"]["repo"]["id"] == pr["base"]["repo"]["id"] == repository_id,
            "no exact same-repository merged pull request")
    head = pr["head"]["sha"]
    require(valid_sha(head) and head != after and pr["head"]["ref"] != "main", "invalid source head")
    feature = query(f"git/commits/{head}")
    require(feature["sha"] == head and feature["tree"]["sha"] == tree, "source head tree differs")
    response = query("graphql", {"query": SIGNATURE_QUERY, "variables": {"sha": after}})
    commit = response["data"]["repository"]["object"]
    signature = commit["signature"]
    require(not response.get("errors") and commit["oid"] == after and signature["state"] == "VALID"
            and signature["isValid"] is True and signature["wasSignedByGitHub"] is True,
            "not a GitHub-signed squash commit")
    return number, head, pr["head"]["ref"], timestamp(pr["merged_at"])


def feature_run(query, head, branch, repository_id):
    path = f"actions/workflows/ci.yaml/runs?event=push&head_sha={head}&per_page={PAGE_LIMIT}"
    rows = complete_page(query(path), "workflow_runs")
    require(len(rows) == 1, "no unique feature run for the source head")
    run = rows[0]
    require(positive_id(run["id"]) and positive_id(run["run_attempt"]) and positive_id(run["check_suite_id"])
            and positive_id(run["workflow_id"]) and run["path"] == WORKFLOW and run["event"] == "push"
            and run["repository"]["id"] == run["head_repository"]["id"] == repository_id
            and run["head_sha"] == head and run["head_branch"] == branch
            and run["status"] == "completed" and run["conclusion"] == "success",
            "feature push run is not an exact completed success")
    return run


def success_step(job, matches, reason):
    step = one(job["steps"], matches, reason)
    require(step["status"] == "completed" and step["conclusion"] == "success", reason)
    return step["name"]


def feature_coverage(query, run, head, base, tree, merged_at, selected):
    run_id, attempt = run["id"], run["run_attempt"]
    jobs = complete_page(query(f"actions/runs/{run_id}/attempts/{attempt}/jobs?per_page={PAGE_LIMIT}"), "jobs")
    try:
        required_ci.judge_jobs(selected, jobs, run_id=run_id, attempt=attempt, head=head)
        required_ci.require_expected_jobs(selected, jobs)
    except required_ci.InvalidVerdict as exc:
        raise ReuseUnavailable("feature jobs did not cover the main selection") from exc
    require(all(timestamp(job["completed_at"]) < merged_at for job in jobs if job["conclusion"] == "success"),
            "feature jobs did not complete before merge")
    scope = one(jobs, lambda row: row["name"] == required_ci.SCOPE_JOB, "missing feature scope job")
    receipt = success_step(scope, lambda step: isinstance(step["name"], str) and step["name"].startswith(RECEIPT_PREFIX),
                           "missing successful feature checkout receipt")
    require(receipt == f"{RECEIPT_PREFIX}{base} {tree}", "feature comparison base or checkout tree differs")
    scoped_checks = one(jobs, lambda row: row["name"] == required_ci.SCOPED_REPOSITORY_JOB,
                        "missing feature scoped repository checks job")
    for name in ("Python production dead code", "Python correctness lint"):
        success_step(scoped_checks, lambda step, name=name: step["name"] == name,
                     "feature Python analysis did not succeed")
    if selected["node_ci"]:
        node = one(jobs, lambda row: row["name"] == "Node checks / Build / Knip", "missing feature Node build")
        success_step(node, lambda step: step["name"] == "Fetch frontend ratchet base", "feature ratchet base not verified")
    verdict = one(jobs, lambda row: row["name"] == "Required CI", "no unique Required CI job in the feature attempt")
    require(verdict["status"] == "completed" and verdict["conclusion"] == "success", "feature Required CI did not pass")
    return verdict["id"]


def proved_reuse(after, base, selected, env, query, git):
    try:
        repository_id, tree = push_tree(after, base, env, git)
        number, head, branch, merged_at = squash_pr(after, base, tree, repository_id, query)
        run = feature_run(query, head, branch, repository_id)
        job_id = feature_coverage(query, run, head, base, tree, merged_at, selected)
        checks = complete_page(query(f"commits/{head}/check-runs?check_name=Required%20CI&filter=latest"
                                     f"&per_page={PAGE_LIMIT}"), "check_runs")
        check = one(checks, lambda row: row["name"] == "Required CI", "no unique current feature check")
        run_id = run["id"]
        require(check["id"] == job_id and check["check_suite"]["id"] == run["check_suite_id"]
                and check["app"]["id"] == ACTIONS_APP and check["head_sha"] == head
                and check["details_url"] == f"https://github.com/{REPOSITORY}/actions/runs/{run_id}/job/{job_id}"
                and check["status"] == "completed" and check["conclusion"] == "success"
                and timestamp(check["completed_at"]) < merged_at, "unverified provider Required CI check")
        current = feature_run(query, head, branch, repository_id)
        require(all(current[key] == run[key] for key in ("id", "run_attempt", "workflow_id", "check_suite_id")),
                "feature run changed during proof")
        return f"{after}:{number}:{head}:{run_id}:{run['run_attempt']}:{tree}"
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        raise ReuseUnavailable("provider or checkout evidence unavailable (" + type(exc).__name__ + ")") from exc
