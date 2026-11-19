"""Two CI-only pytest batches; local/standalone full-suite entry points stay full.

Historical family phase sums guide scheduling, never cache results or omit new
files. Assignment is deterministic and file-cohesive; every collected item goes
to exactly one batch. Each CI job uses four workers, eight across both machines.
"""
from collections import Counter
import math

import pytest


# Run 44432082561/1 (e19cbdfc), four workers per Linux batch. Top reported
# family phase sums across concurrent workers (not CPU/wall seconds).
# Unknown/new files use a bounded count estimate and are always enrolled.
FAMILY_COSTS = {
    "agent/test_workspace_operational_publish.py": 242.63,
    "agent/test_workspace_publish_recovery.py": 215.73,
    "ci/test_local_ci_regressions.py": 117.73,
    "test_cargo_smoke.py": 86.43,
    "agent/test_rh_create_task_stub.py": 76.39,
    "test_task_worktree_wrapper.py": 65.01,
    "agent/test_rh_task_source_setup.py": 62.61,
    "agent/test_source_allocations.py": 53.37,
    "ci/test_ci_linux_dependencies.py": 48.01,
    "test_pr_update_identity.py": 41.85,
    "agent/test_attributed_task_completion.py": 36.93,
    "test_cli.py": 36.38,
    "agent/test_scratch_closure.py": 33.34,
    "agent/test_task_stub_pending.py": 32.54,
    "agent/test_rh_task_pr.py": 31.00,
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
