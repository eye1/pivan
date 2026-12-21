from collections import Counter
import math

import pytest

FAMILY_COSTS = {
    "test_cargo_smoke.py": 120.9,
    "ci/test_local_ci_regressions.py": 86.9,
    "agent/test_rh_task_pr.py": 41.7,
    "test_task_worktree_wrapper.py": 37.6,
    "agent/test_rh_task_finalize_python.py": 33.8,
    "test_pr_update_identity.py": 33.6,
    "agent/test_task_ci_wait.py": 31.5,
    "agent/test_source_allocations.py": 28.5,
    "agent/test_task_base_sync.py": 24.4,
    "agent/test_rh_task_source_setup.py": 23.1,
    "agent/test_task_stub_pending.py": 22.4,
    "agent/test_rh_task_pr_merge.py": 21.0,
    "agent/test_task_stub_commit_recovery.py": 21.0,
    "ci/test_ci_linux_dependencies.py": 18.8,
    "agent/test_remote_ci_repair_recovery.py": 18.0,
    "agent/test_attributed_task_completion.py": 17.6,
    "agent/test_superseded_ci_parity.py": 17.0,
    "agent/test_rh_create_task_stub.py": 14.1,
    "agent/test_certification_retirement.py": 14.0,
    "agent/test_source_worktree_destructive.py": 14.0,
    "test_cli.py": 13.9,
    "agent/test_origin_branch_discovery.py": 13.6,
    "agent/test_kanban_transition_bookkeeping.py": 13.1,
    "agent/test_task_publication_refusals.py": 12.7,
    "agent/test_remote_ci_protected_fixture.py": 12.3,
    "test_prompt_helpers.py": 10.8,
    "agent/test_repo_ci_expectations.py": 10.7,
    "agent/test_orphan_worktree_registration.py": 9.7,
    "agent/test_real_ci_incidents.py": 9.6,
    "agent/test_task_content.py": 9.6,
    "agent/test_concurrent_task_completion.py": 9.5,
    "ci/test_validate_harness_generated_progress_repair.py": 9.2,
    "agent/test_manual_worktree_replay.py": 8.9,
    "agent/test_scratch_closure.py": 8.1,
    "agent/test_required_hosted_checks.py": 7.8,
    "agent/test_workspace_publish_recovery.py": 7.4,
    "test_app_interface.py": 7.3,
    "agent/test_retention_resource_planning.py": 7.2,
    "test_cli_caller_paths.py": 7.2,
    "agent/test_remote_ci_repair_identity.py": 7.1,
    "agent/test_scratch_concurrency.py": 6.8,
    "agent/test_rh_task_publication_handoff.py": 6.6,
    "agent/test_attributed_task_completion_safety.py": 6.5,
    "agent/test_scheduled_activity_cleanup.py": 6.5,
    "test_managed_git_safety.py": 6.5,
    "agent/test_retention_physical_discovery.py": 6.3,
    "test_git_operation_records.py": 6.3,
    "agent/test_origin_branch_retention_races.py": 6.0,
    "agent/test_scratch_categories.py": 5.9,
    "agent/test_task_creation_attempt.py": 5.9,
    "agent/test_retained_content_publication.py": 5.7,
    "agent/test_workspace_operational_publish.py": 5.7,
}
COSTS = {"tools/pivan-harness/tests/" + name: value for name, value in FAMILY_COSTS.items()}
UNKNOWN_PER_TEST = 0.02
UNKNOWN_FLOOR = 0.1


def partition(nodeids, costs=COSTS):
    if len(nodeids) != len(set(nodeids)):
        raise ValueError("duplicate collected test identity")
    counts = Counter(node.split("::", 1)[0] for node in nodeids)
    weights = {name: costs.get(name, max(UNKNOWN_FLOOR, UNKNOWN_PER_TEST * count)) for name, count in counts.items()}
    if any(type(value) not in (int, float) or not math.isfinite(value) or value <= 0
           for value in weights.values()):
        raise ValueError("batch cost estimates must be finite positive numbers")
    script_tests = {name for name in counts if name.startswith('scripts/tests/')}
    loads, assignment = [0.0, 0.0], dict.fromkeys(script_tests, 0)
    for name in sorted(counts.keys() - script_tests, key=lambda name: (-weights[name], name)):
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
