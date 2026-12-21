import os
from pathlib import Path
import subprocess
import sys

import pytest

from scripts.harness_test_batches import COSTS, partition

ROOT = Path(__file__).resolve().parents[4]


def test_partition_is_complete_disjoint_cohesive_and_order_independent():
    nodes = [f"{name}.py::test_{index}" for name, count in (("heavy", 20), ("medium", 10),
             ("small", 4), ("new", 100)) for index in range(count)]
    costs = {"heavy.py": 100, "medium.py": 60, "small.py": 30}
    first, second = partition(nodes, costs)
    assert set(first).isdisjoint(second)
    assert set(first) | set(second) == set(nodes)
    assert len(first) + len(second) == len(nodes)
    assert first and second
    reversed_groups = partition(list(reversed(nodes)), costs)
    assert [set(group) for group in (first, second)] == [set(group) for group in reversed_groups]
    owners = {}
    for batch, group in enumerate((first, second)):
        for node in group:
            name = node.split("::", 1)[0]
            assert owners.setdefault(name, batch) == batch
    assert owners["heavy.py"] != owners["medium.py"]
    assert "new.py" in owners
    loads = [sum(costs.get(name, 20) for name, owner in owners.items() if owner == batch)
             for batch in (0, 1)]
    assert abs(loads[0] - loads[1]) <= 100


@pytest.mark.parametrize("bad", [-1, float("inf"), float("nan"), "bad", True])
def test_invalid_costs_fail_closed(bad):
    with pytest.raises(ValueError):
        partition(["a.py::test_a", "b.py::test_b"], {"a.py": bad})


def test_every_cost_entry_names_an_existing_test_file():
    stale = sorted(name for name in COSTS if not (ROOT / name).is_file())
    assert not stale, f"remove or refresh batch cost entries for moved or deleted files: {stale}"


def test_unknown_files_enroll_with_a_count_based_estimate():
    nodes = [f"known.py::test_{index}" for index in range(2)] + [f"new.py::test_{index}" for index in range(500)]
    first, second = partition(nodes, {"known.py": 5})
    owners = {node.split("::", 1)[0] for node in first}, {node.split("::", 1)[0] for node in second}
    assert owners == ({"new.py"}, {"known.py"})


def test_additional_script_modules_stay_in_batch_one_without_reshuffling_existing_tests():
    existing = ["tools/pivan-harness/tests/slow.py::test_a", "tools/pivan-harness/tests/fast.py::test_b"]
    added = ["scripts/tests/test_example.py::test_c", "scripts/tests/test_example.py::test_d"]
    original = partition(existing)
    assert partition(existing + added) == [original[0] + added, original[1]]


def test_duplicate_identity_refuses_instead_of_hiding_work():
    with pytest.raises(ValueError):
        partition(["a.py::test_a", "a.py::test_a"])


def invoke(root, *options):
    return subprocess.run(
        [sys.executable, "-m", "pytest", "-p", "scripts.harness_test_batches", "-q", *options],
        cwd=root, text=True, capture_output=True, timeout=20,
        env={**os.environ, "PYTHONPATH": str(ROOT), "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1"},
    )


def test_real_batches_preserve_failure_and_default_full_suite(tmp_path):
    (tmp_path / "test_a.py").write_text("def test_a(): pass\ndef test_b(): pass\n")
    (tmp_path / "test_b.py").write_text("def test_failure(): assert False, 'meaningful failure'\n")
    first = invoke(tmp_path, "--harness-batch=1")
    second = invoke(tmp_path, "--harness-batch=2")
    full = invoke(tmp_path)
    assert first.returncode == 0 and "2 passed, 1 deselected" in first.stdout, first.stdout + first.stderr
    assert second.returncode == 1 and "meaningful failure" in second.stdout, second.stdout + second.stderr
    assert "1 failed, 2 deselected" in second.stdout
    assert full.returncode == 1 and "1 failed, 2 passed" in full.stdout, full.stdout + full.stderr


def test_empty_batch_and_invalid_batch_never_pass(tmp_path):
    (tmp_path / "test_only.py").write_text("def test_a(): pass\n")
    empty = invoke(tmp_path, "--harness-batch=2")
    invalid = invoke(tmp_path, "--harness-batch=3")
    assert empty.returncode == 4 and "both harness batches must contain tests" in empty.stderr
    assert invalid.returncode == 4 and "invalid choice" in invalid.stderr
