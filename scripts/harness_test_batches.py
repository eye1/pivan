"""Two CI-only pytest batches; local/standalone full-suite entry points stay full.

Historical family phase sums guide scheduling, never cache results or omit new
files. Assignment is deterministic and file-cohesive; every collected item goes
to exactly one batch. Each CI job uses four workers, eight across both machines.
"""
from collections import Counter
import math

import pytest


# 6e84c1df hosted profile, seconds summed across concurrent phases (not CPU/wall).
# Unknown/new files use a bounded count estimate and are always enrolled.
FAMILY_COSTS = {
    "ci/test_local_ci_regressions.py": 269.48,
    "agent/test_rh_create_task_stub.py": 159.93,
    "test_task_worktree_wrapper.py": 143.94,
    "agent/test_real_ci_incidents.py": 83.89,
    "agent/test_rh_task_finalize_python.py": 81.69,
    "agent/test_task_content.py": 73.67,
    "agent/test_attributed_task_completion.py": 71.56,
    "test_cli.py": 70.29,
    "agent/test_current_ci_cohort.py": 66.98,
    "agent/test_rh_task_pr.py": 64.66,
    "agent/test_task_publication_refusals.py": 59.20,
    "agent/test_successful_reruns.py": 51.88,
    "agent/test_rh_task_source_setup.py": 51.26,
    "agent/test_superseded_ci_parity.py": 50.62,
    "agent/test_stranded_remote_ci.py": 48.65,
}
COSTS = {"tools/pivan-harness/tests/" + name: value for name, value in FAMILY_COSTS.items()}


def partition(nodeids, costs=COSTS):
    """Return two disjoint complete lists, stable even if collection is reordered."""
    if len(nodeids) != len(set(nodeids)):
        raise ValueError("duplicate collected test identity")
    counts = Counter(node.split("::", 1)[0] for node in nodeids)
    weights = {name: costs.get(name, max(1, min(count, 20))) for name, count in counts.items()}
    if any(type(value) not in (int, float) or not math.isfinite(value) or value <= 0
           for value in weights.values()):
        raise ValueError("batch cost estimates must be finite positive numbers")
    loads, assignment = [0.0, 0.0], {}
    for name in sorted(counts, key=lambda name: (-weights[name], name)):
        batch = min(range(2), key=lambda index: (loads[index], index))
        assignment[name] = batch
        loads[batch] += weights[name]
    return [[node for node in nodeids if assignment[node.split("::", 1)[0]] == batch]
            for batch in range(2)]


def pytest_addoption(parser):
    parser.addoption("--harness-batch", type=int, choices=(1, 2),
                     help="CI-only complete-suite batch (two standard runners, four workers each)")


def pytest_collection_modifyitems(config, items):
    batch = config.getoption("harness_batch")
    if batch is None:
        return
    try:
        groups = partition([item.nodeid for item in items])
    except ValueError as error:
        raise pytest.UsageError(str(error)) from error
    if not all(groups):
        raise pytest.UsageError("both harness batches must contain tests; refusing incomplete enrollment")
    selected = set(groups[batch - 1])
    excluded = [item for item in items if item.nodeid not in selected]
    items[:] = [item for item in items if item.nodeid in selected]
    config.hook.pytest_deselected(items=excluded)
