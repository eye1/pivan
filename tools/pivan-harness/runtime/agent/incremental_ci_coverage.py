"""Conservative input proof for the supported Pivan push workflow.

The classifier is a byte-identical packaged copy of scripts/ci_path_classifier.py,
not fetched executable code. Unknown versions/topologies fail closed.
"""
from __future__ import annotations

import base64
import hashlib
import importlib.util
from pathlib import Path
import sys
from typing import Callable

import remote_ci_attempts as attempts

# Git blob identities bind the mapping to reviewed source, including all commands,
# conditional expressions, dependencies and the classifier's fail-closed policy.
SUPPORTED_INPUTS = {
    "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
    ".github/workflows/ci.yaml": "446ac8b28d45455ff4a66b6790479b73d3475886",
    "scripts/harness_test_batches.py": "2ad875edbf071cbd2a76c2bd2148df7bb89363cb",
}
# T1734 restored the two-batch harness topology (same reviewed workflow blob as
# the T1725 overlap version); its logical gate requires both static batch jobs
# and binds the selector. Whole versions only, never arbitrary per-path
# mixes/unknown fingerprints. Historical one-runner topologies stay readable.
LEGACY_CLASSIFIER = "5b52032009d2ac749aab7507e78a8ecb07d179b7"
SUPPORTED_INPUT_VERSIONS = (
    SUPPORTED_INPUTS,
    # T1734 prior four-Rust/five-Node topology remains readable, never transferable.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "70162f1278d21f39cc4f4be80d272986f97e8b38",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # Pre-T1726 complete-suite/two-runner workflow remains readable as history.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "889513b81955e29743eb51431cab0349ea74cd38",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # T1726 one-runner topology with the T1725 Rust overlap (reverted by T1734).
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "022343b5bed498d011ab00843159a7ebcc031056",
    },
    # T1726's one-runner topology without the T1725 Rust setup change remains readable.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "e7fe6b5c230b5bb169efb3add89c0d428c11ae5a",
    },
    # Prior Required CI/two-frontend-shard topology remains source-qualified.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "5967374f6ec9c98b8782b0c98de21fc735ef6fa2",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    {
        "scripts/ci_path_classifier.py": LEGACY_CLASSIFIER,
        ".github/workflows/ci.yaml": "66970ceb98d6ee8e9c1d60ab14384a58a5566c4b",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    {
        "scripts/ci_path_classifier.py": "5b52032009d2ac749aab7507e78a8ecb07d179b7",
        ".github/workflows/ci.yaml": "d28335c43431f861f1b29965229b022f1ab2f795",
    },
    {
        "scripts/ci_path_classifier.py": "5b52032009d2ac749aab7507e78a8ecb07d179b7",
        ".github/workflows/ci.yaml": "ba3cbde78e234b85a38fbbe0b48b6416fa35bb68",
    },
    # Prior release-metadata topology remains readable for independent history.
    # Required CI is additive; no old result is a pass for that new check.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "6b7557c03404cc979ddc320be64091d9f959aaf1",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # Pre-attribution three-shard workflow stays source-qualified, without pass transfer.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "036341a57ee3af4afdb64748f6667287289ec1db",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # Pre-Python-ratchet three-shard version stays readable as historical fact.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "644bc925d9a3c6de2a73d10441ce163efa4ea508",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # Original selector under the same restored-workflow topology.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "446ac8b28d45455ff4a66b6790479b73d3475886",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # T1801's two-worker harness experiment remains readable after its revert.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "64ceeab06d0c8527ab1fa51fe1973c9a818cf471",
        "scripts/harness_test_batches.py": "47e2ff9f473fe5f58f21f33e30aa1cee528eb5ff",
    },
    # T1801's two-worker Vitest experiment remains readable after its revert.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "e69f0af16f248a2d8d772a2386db17863243c60c",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # T1744's pre-cache-repair consolidated workflow remains readable, never transferable.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "2f525fca06a45b1f917bfff26f495806fc745090",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
    # Pre-flag-alignment consolidated workflow retains its exact historical binding.
    {
        "scripts/ci_path_classifier.py": "d9a7b9ec3de1a661ebeeba22031ac470547cbb26",
        ".github/workflows/ci.yaml": "8b55cea3fa7fcffbf99478279491b39f7d6e28bc",
        "scripts/harness_test_batches.py": "6773195f88336053662ccabd060d8c51d1840f03",
    },
)
_CLASSIFIER = Path(__file__).with_name("ci_path_classifier.py")
_content = _CLASSIFIER.read_bytes()
_blob = hashlib.sha1(b"blob " + str(len(_content)).encode() + b"\0" + _content).hexdigest()
if _blob != SUPPORTED_INPUTS["scripts/ci_path_classifier.py"]:
    raise RuntimeError("incremental CI proof unavailable: unsupported packaged classifier")
_spec = importlib.util.spec_from_file_location("pivan_incremental_classifier", _CLASSIFIER)
assert _spec and _spec.loader
_classifier = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = _classifier
_spec.loader.exec_module(_classifier)

SPLIT_HARNESS_CHECKS = ("Harness tooling (Linux)", "Harness tests (Linux 1/2)",
                        "Harness tests (Linux 2/2)")
# T1726's historical one-runner job; never substitutes for the split members.
SINGLE_RUNNER_HARNESS_CHECKS = ("Harness tests (Linux)",)
SINGLE_RUNNER_WORKFLOWS = frozenset(("022343b5bed498d011ab00843159a7ebcc031056",
                                     "e7fe6b5c230b5bb169efb3add89c0d428c11ae5a"))
HARNESS_CHECKS = (*SPLIT_HARNESS_CHECKS, *SINGLE_RUNNER_HARNESS_CHECKS)
CONDITIONAL_CHECKS = frozenset(("Scaffold ownership", "Release-note fragments", *HARNESS_CHECKS))

LEGACY_FRONTEND = ("Frontend Tests (Vitest 1/2)", "Frontend Tests (Vitest 2/2)")
FRONTEND = tuple(f"Frontend Tests (Vitest {index}/3)" for index in (1, 2, 3))
CONSOLIDATED_WORKFLOWS = frozenset((SUPPORTED_INPUTS[".github/workflows/ci.yaml"],
                                    "64ceeab06d0c8527ab1fa51fe1973c9a818cf471",
                                    "e69f0af16f248a2d8d772a2386db17863243c60c",
                                    "2f525fca06a45b1f917bfff26f495806fc745090",
                                    "8b55cea3fa7fcffbf99478279491b39f7d6e28bc"))


def frontend_checks(tree):
    """Select concrete historical members only after complete_tree binds a version."""
    return (FRONTEND if tree[".github/workflows/ci.yaml"] in {
        *CONSOLIDATED_WORKFLOWS, "70162f1278d21f39cc4f4be80d272986f97e8b38",
        "022343b5bed498d011ab00843159a7ebcc031056",
        "e7fe6b5c230b5bb169efb3add89c0d428c11ae5a", "644bc925d9a3c6de2a73d10441ce163efa4ea508",
        "036341a57ee3af4afdb64748f6667287289ec1db",
    } else LEGACY_FRONTEND)


def harness_checks(tree):
    """Select the exact split or historical one-runner harness topology for a bound tree."""
    if tree[".github/workflows/ci.yaml"] in SINGLE_RUNNER_WORKFLOWS:
        return SINGLE_RUNNER_HARNESS_CHECKS
    return SPLIT_HARNESS_CHECKS


DOMAINS = {
    "Node checks / Build / Knip": "node_ci",
    "Rust checks": "rust_ci",
    "Lint / Format / TS Build": "node_ci",
    **dict.fromkeys((*LEGACY_FRONTEND, *FRONTEND), "node_ci"),
    "Dead Code Check (knip)": "node_ci",
    "Rust Format / Backend Guardrails": "rust_ci",
    "Rust Build": "rust_ci",
    "Rust Tests": "rust_ci",
    "Rust Clippy": "rust_ci",
    **dict.fromkeys(HARNESS_CHECKS, "harness_ci"),
}


def matrix_groups(tree):
    """Concrete children for this reviewed whole workflow, never a union of versions."""
    if tree[".github/workflows/ci.yaml"] in CONSOLIDATED_WORKFLOWS:
        return {"node_ci": {"Node checks / Build / Knip", *FRONTEND},
                "rust_ci": {"Rust checks", "Rust Tests"}}
    frontend = set(frontend_checks(tree))
    return {"node_ci": {"Lint / Format / TS Build", "Dead Code Check (knip)", *frontend},
            "rust_ci": {"Rust Format / Backend Guardrails", "Rust Build", "Rust Tests", "Rust Clippy"}}


class InputTree(dict):
    """Keep legacy path/blob mapping API while retaining exact provider modes."""
    def __init__(self):
        super().__init__()
        self.modes = {}


def classify_input_trees(query, repository, old, new):
    paths = sorted(path for path in old.keys() | new.keys() if old.get(path) != new.get(path)
                   or getattr(old, "modes", {}).get(path) != getattr(new, "modes", {}).get(path))
    # Historical workflows never had a content-aware exception. The packaged
    # classify_paths contract is unchanged and remains their reviewed decoder.
    if new.get("scripts/ci_path_classifier.py") != _blob:
        return _classifier.classify_paths(paths)
    snapshots = [{path: (getattr(tree, "modes", {}).get(path), sha) for path, sha in tree.items()}
                 for tree in (old, new)]
    cache = {}
    def read_blob(sha):
        if sha not in cache:
            prefix = f"repos/{repository['owner']}/{repository['name']}"
            raw = query(["api", f"{prefix}/git/blobs/{sha}"])
            limit = _classifier.MAX_METADATA_BYTES
            if (not isinstance(raw, dict) or raw.get("sha") != sha or raw.get("encoding") != "base64"
                    or type(raw.get("size")) is not int or not 0 < raw["size"] <= limit
                    or not isinstance(raw.get("content"), str) or len(raw["content"]) > 2 * limit):
                raise RuntimeError("incremental CI proof unavailable: invalid/bounded metadata blob")
            content = base64.b64decode(raw["content"].replace("\n", ""), validate=True)
            identity = hashlib.sha1(b"blob " + str(len(content)).encode() + b"\0" + content).hexdigest()
            if len(content) != raw["size"] or identity != sha:
                raise RuntimeError("incremental CI proof unavailable: metadata blob identity mismatch")
            cache[sha] = content.decode("utf-8")
        return cache[sha]
    return _classifier.classify_trees(*snapshots, read_blob)


def complete_tree(query: Callable, repository: dict, revision: str) -> dict[str, str]:
    raw = query(["api", f"repos/{repository['owner']}/{repository['name']}/git/trees/{revision}?recursive=1"])
    if not isinstance(raw, dict) or raw.get("truncated") is not False or not isinstance(raw.get("tree"), list):
        raise RuntimeError("incremental CI proof unavailable: incomplete provider input tree")
    result = InputTree()
    for item in raw["tree"]:
        if not isinstance(item, dict) or not item.get("path") or not item.get("sha") or item.get("type") not in {"tree", "blob", "commit"}:
            raise RuntimeError("incremental CI proof unavailable: malformed provider input tree")
        if item["type"] != "tree":
            if item["path"] in result:
                raise RuntimeError("incremental CI proof unavailable: duplicate provider input path")
            result[item["path"]] = item["sha"]
            result.modes[item["path"]] = item.get("mode")
    if not any(
        _blob == SUPPORTED_INPUTS["scripts/ci_path_classifier.py"]
        and version["scripts/ci_path_classifier.py"] in {_blob, LEGACY_CLASSIFIER}
        and all(result.get(path) == sha for path, sha in version.items())
        for version in SUPPORTED_INPUT_VERSIONS
    ):
        raise RuntimeError("incremental CI proof unavailable: unsupported workflow/classifier inputs")
    return result


def push_classification(query: Callable, repository: dict, revision: str):
    """Supported main push inputs: the exact commit's single parent, not net ancestry."""
    prefix = f"repos/{repository['owner']}/{repository['name']}"
    commit = query(["api", f"{prefix}/commits/{revision}"])
    if (not isinstance(commit, dict) or commit.get("sha") != revision
        or len(commit.get("parents") or []) != 1 or not commit["parents"][0].get("sha")):
        raise RuntimeError("incremental CI proof unavailable: ambiguous push input parent")
    old = complete_tree(query, repository, commit["parents"][0]["sha"])
    new = complete_tree(query, repository, revision)
    paths = sorted(path for path in old.keys() | new.keys() if old.get(path) != new.get(path))
    if not paths:
        raise RuntimeError("incremental CI proof unavailable: empty push classification inputs")
    classification = classify_input_trees(query, repository, old, new)
    if classification.release_metadata_only:
        # Actions' run/commit APIs do not expose event.before. A single-parent
        # commit is not proof of a one-commit push: an earlier source change may
        # be hidden by a final version commit. Do not guess main N/A from it.
        raise RuntimeError("incremental CI proof unavailable: actual main push base unavailable for release metadata")
    return classification


def supported_push_witness(query: Callable, repository: dict, witness: dict) -> dict:
    """Bind applicability to an explicit attempt, or conservative legacy attempt 1."""
    rid = witness.get("runId") or witness.get("databaseId")
    revision = witness.get("headSha")
    branch = witness.get("branch") or witness.get("headBranch")
    prefix = f"repos/{repository['owner']}/{repository['name']}"
    run = (attempts.provider_run(query, repository, witness) if attempts.attempt(witness) is not None
           else query(["api", f"{prefix}/actions/runs/{rid}"]))
    if (type(rid) is not int or rid <= 0 or not isinstance(run, dict)
        or run.get("id") != rid or run.get("head_sha") != revision
        or not branch or run.get("head_branch") != branch or run.get("event") != "push"
        or run.get("path") != ".github/workflows/ci.yaml" or type(run.get("run_attempt")) is not int
        or run.get("run_attempt") != (attempts.attempt(witness) or 1)
        or (run.get("repository") or {}).get("full_name") != f"{repository['owner']}/{repository['name']}"
        or run.get("status") != "completed" or run.get("name") != "CI"
        or run.get("conclusion") not in {"success", "failure", "cancelled"}
        or (witness.get("status") == "completed" and run.get("conclusion") != witness.get("conclusion"))):
        raise RuntimeError("incremental CI proof unavailable: applicability push identity/attempt mismatch")
    complete_tree(query, repository, revision)
    return run


def classified_skip_applies(query: Callable, repository: dict, witness: dict, checks: list[dict], name: str) -> bool:
    """Supported conditional output, not skipped-as-pass or a feature-parent guess.

    The reviewed workflow gates these jobs solely on classifier outputs. Feature
    classification uses the whole branch delta, not a guessed push parent. Bind
    its actual successful classification and skipped output to the reviewed tree.
    Main retains the additional complete push-parent input proof.
    """
    if name not in CONDITIONAL_CHECKS:
        return False
    tree = complete_tree(query, repository, witness.get("headSha"))
    current = tree[".github/workflows/ci.yaml"] in CONSOLIDATED_WORKFLOWS
    if current and name in {"Scaffold ownership", "Release-note fragments"}:
        return False
    if name in HARNESS_CHECKS and name not in harness_checks(tree):
        return False
    classification_name = "Change scope / Repository checks" if current else "Classify changed paths"
    classified = [job for job in checks if job.get("name") == classification_name]
    conditional = [job for job in checks if job.get("name") == name]
    if (len(classified) != 1 or len(conditional) != 1
        or classified[0].get("status") != "completed" or classified[0].get("conclusion") != "success"
        or conditional[0].get("status") != "completed" or conditional[0].get("conclusion") != "skipped"):
        return False
    run = supported_push_witness(query, repository, witness)
    # Re-read the two provider outputs, not just a retained observation's labels.
    if attempts.attempt(witness) is not None:
        jobs = attempts.jobs(query, repository, run)
        if not attempts.same_jobs(checks, jobs):
            return False
    else:
        raw = query(["run", "view", str(run["id"]), "--repo",
                     f"{repository['owner']}/{repository['name']}", "--json", "jobs"])
        jobs = raw.get("jobs") if isinstance(raw, dict) else None
    if not isinstance(jobs, list) or any(not isinstance(job, dict) for job in jobs):
        return False
    for label, conclusion in ((classification_name, "success"), (name, "skipped")):
        outputs = [job for job in jobs if job.get("name") == label]
        if len(outputs) != 1 or outputs[0].get("status") != "completed" or outputs[0].get("conclusion") != conclusion:
            return False
    if run["head_branch"] != "main":
        return True
    return push_job_not_applicable(query, repository, run["head_sha"], name)


def push_job_not_applicable(query: Callable, repository: dict, revision: str, name: str) -> bool:
    classification = push_classification(query, repository, revision)
    if name in HARNESS_CHECKS:
        tree = complete_tree(query, repository, revision)
        return name in harness_checks(tree) and not classification.harness_ci
    if name in {"Scaffold ownership", "Release-note fragments"}:
        tree = complete_tree(query, repository, revision)
        if tree[".github/workflows/ci.yaml"] in CONSOLIDATED_WORKFLOWS:
            return False
    if name == "Release-note fragments":
        return not classification.release_notes_changed
    return name == "Scaffold ownership" and not _classifier.has_scaffold_changes(classification.files)


def cancelled_check_not_applicable(query: Callable, repository: dict, cancelled: dict,
                                   witnesses: list[dict], name: str) -> bool:
    """Original obligation N/A requires positive evidence at its own revision."""
    if name not in CONDITIONAL_CHECKS:
        return False
    run = supported_push_witness(query, repository, cancelled)
    if run["conclusion"] != "cancelled":
        return False
    if run["head_branch"] == "main":
        return push_job_not_applicable(query, repository, run["head_sha"], name)
    return any(witness.get("headSha") == cancelled.get("headSha")
               and (witness.get("branch") or witness.get("headBranch")) == run["head_branch"]
               and classified_skip_applies(query, repository, witness, witness.get("checks") or [], name)
               for witness in witnesses)


def cancelled_before_jobs(query: Callable, repository: dict, witness: dict) -> bool:
    """No empty-failure exemption: prove exact cancelled run and complete zero jobs."""
    run = supported_push_witness(query, repository, witness)
    if run["conclusion"] != "cancelled":
        return False
    prefix = f"repos/{repository['owner']}/{repository['name']}"
    if attempts.attempt(witness) is not None:
        return attempts.jobs(query, repository, run) == []
    jobs = query(["api", f"{prefix}/actions/runs/{run['id']}/jobs?per_page=100"])
    return (isinstance(jobs, dict) and type(jobs.get("total_count")) is int
            and jobs["total_count"] == 0 and jobs.get("jobs") == [])


def matrix_obligation_checks(query: Callable, request: dict, success: dict, checks: list[dict], failed_placeholder: bool,
                             witnesses: list[dict] = ()) -> set[str]:
    """Resolve the two reviewed matrix job slots, never a skipped-as-pass label.

    A cancelled/failed unexpanded slot conservatively requires actual children
    from both domains. For a pinned base slot, complete parent/input trees prove
    original applicability; ordinary per-child proof still owns carry-forward.
    Duplicate placeholder labels remain separate raw slots.
    """
    repository = request["repository"]
    revision = success.get("headSha") or success.get("head_sha")
    tree = complete_tree(query, repository, revision)  # binds the reviewed two-matrix topology
    if attempts.attempt(success) is not None:
        provider = supported_push_witness(query, repository, success)
        if provider.get("conclusion") != "success" or not attempts.same_jobs(checks, attempts.jobs(query, repository, provider)):
            raise RuntimeError("incremental CI proof unavailable: matrix attempt jobs mismatch")
    frontend = set(frontend_checks(tree))
    groups = matrix_groups(tree)
    opposite = {name for name, domain in DOMAINS.items() if domain in groups} - set().union(*groups.values())
    if any(job.get("name") in opposite for job in checks):
        raise RuntimeError("incremental CI proof unavailable: children contradict workflow topology")
    if any(job.get("name") in set((*LEGACY_FRONTEND, *FRONTEND)) - frontend for job in checks):
        raise RuntimeError("incremental CI proof unavailable: frontend children contradict workflow topology")
    # A failed-jobs-only rerun can omit earlier passing children. The earlier
    # complete executable topology establishes obligations, NOT job successes;
    # the shared per-check owner still proves every actual/inherited replacement.
    all_children = set().union(*groups.values())
    current_names = {job.get("name") for job in checks}
    if attempts.attempt(success) is not None and "matrix.name" not in current_names and not all_children <= current_names:
        target = attempts.manifest(supported_push_witness(query, repository, success))
        for witness in witnesses:
            if (witness.get("runId") or witness.get("databaseId")) != target["databaseId"]:
                continue
            original = attempts.associate(query, repository, witness, target)
            names = [job["name"] for job in original["checks"]]
            if (attempts.precedes(original, target) and "matrix.name" not in names
                and all(names.count(name) == 1 for name in all_children)):
                return all_children
        raise RuntimeError("incremental CI proof unavailable: missing complete original rerun matrix topology")
    executed = set()
    for domain, names in groups.items():
        jobs = [job for job in checks if job.get("name") in names]
        if jobs:
            if (len(jobs) != len(names) or {job.get("name") for job in jobs} != names
                or any(job.get("status") != "completed" or job.get("conclusion") != "success" for job in jobs)):
                raise RuntimeError("incremental CI proof unavailable: incomplete/ambiguous matrix children")
            executed.add(domain)
    placeholders = [job for job in checks if job.get("name") == "matrix.name"]
    if (len(placeholders) != len(groups) - len(executed)
        or any(job.get("status") != "completed" or job.get("conclusion") != "skipped" for job in placeholders)):
        raise RuntimeError("incremental CI proof unavailable: unsupported matrix placeholder topology")
    if len(executed) == len(groups):
        return set().union(*groups.values())
    rid = success.get("runId") or success.get("databaseId")
    prefix = f"repos/{repository['owner']}/{repository['name']}"
    run = (attempts.provider_run(query, repository, success) if attempts.attempt(success) is not None
           else query(["api", f"{prefix}/actions/runs/{rid}"]))
    if (not isinstance(run, dict) or run.get("id") != rid or run.get("head_sha") != revision
        or run.get("head_branch") != (success.get("branch") or success.get("headBranch"))
        or run.get("event") != "push" or run.get("path") != ".github/workflows/ci.yaml"
        or (run.get("repository") or {}).get("full_name") != f"{repository['owner']}/{repository['name']}"
        or run.get("status") != "completed" or run.get("conclusion") != "success"
        or type(run.get("run_attempt")) is not int or run.get("run_attempt") != (attempts.attempt(success) or 1)):
        raise RuntimeError("incremental CI proof unavailable: matrix push identity/attempt mismatch")
    applicability = push_classification(query, repository, revision)
    if executed != {domain for domain in groups if getattr(applicability, domain)}:
        raise RuntimeError("incremental CI proof unavailable: matrix slots disagree with push applicability")
    if failed_placeholder:
        return set().union(*groups.values())  # per-child failing replacement cannot inherit a skip
    if request.get("kind") != "base":
        raise RuntimeError("incremental CI proof unavailable: missing original matrix applicability")
    original = push_classification(query, repository, request.get("requiredSha"))
    return set().union(*(names for domain, names in groups.items() if getattr(original, domain)))


def unchanged_inputs(query: Callable, repository: dict, before: str, after: str, name: str) -> bool:
    """Complete trees prove input equality even across verified squash bridges.

    Inclusion, contract and provider order are caller-owned. This function proves
    only source/config/dependency applicability, never revision inclusion or pass.
    Net unchanged inputs can inherit a prior actual pass; missing/failed checks
    are handled separately by the effective-check owner.
    """
    if not before or not after or (name not in DOMAINS and name not in {"Scaffold ownership", "Release-note fragments"}):
        return False
    old = complete_tree(query, repository, before)
    new = complete_tree(query, repository, after)
    if name in DOMAINS and DOMAINS[name] in {"node_ci", "rust_ci"}:
        if name not in matrix_groups(old)[DOMAINS[name]] or name not in matrix_groups(new)[DOMAINS[name]]:
            return False
    if name in {"Scaffold ownership", "Release-note fragments"} and any(
        tree[".github/workflows/ci.yaml"] in CONSOLIDATED_WORKFLOWS
        for tree in (old, new)
    ):
        return False
    if name in HARNESS_CHECKS and (name not in harness_checks(old) or name not in harness_checks(new)):
        return False
    paths = sorted(path for path in old.keys() | new.keys() if old.get(path) != new.get(path)
                   or getattr(old, "modes", {}).get(path) != getattr(new, "modes", {}).get(path))
    # Same trees need no classifier invocation (empty classifier input means
    # failed discovery, not a positive unchanged-input witness).
    if not paths:
        return True
    classification = _classifier.classify_paths(paths)
    if name in DOMAINS:
        return not getattr(classification, DOMAINS[name])
    # These conditional jobs also depend on their scripts/configuration. Unknown
    # inputs select every domain and must not authorize a conditional skip.
    if classification.node_ci and classification.rust_ci and classification.harness_ci:
        return False
    if name == "Scaffold ownership":
        return not _classifier.has_scaffold_changes(paths)
    return not classification.release_notes_changed
