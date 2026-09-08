"""Black-box allocation contract, including contention and refusal purity."""

import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
SCRIPT = ROOT / "tools/pivan-harness/runtime/agent/rh-reserve-task-id.py"


def make_epic(tmp: Path) -> Path:
    epic = tmp / "E9999-test-epic"
    epic.mkdir()
    (epic / "INDEX.md").write_text("| # | Task | Progress | Status |\n|---|---|---|---|\n")
    return epic


def run_reserve(epic: Path, slug: str = "new-task") -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(epic.parent)
    return subprocess.run(
        ["python3", str(SCRIPT), str(epic), slug, "--json"],
        env=env, text=True, capture_output=True, check=False,
    )


def test_first_id(tmp_path):
    epic = make_epic(tmp_path)
    result = run_reserve(epic)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["task_id"] == "T0001"
    assert payload["version"] is None
    assert (epic / "T0001-new-task").is_dir()


@pytest.mark.parametrize("existing,expected", [
    ("T0001", "T0002"), ("T0099", "T0100"), ("T0100", "T0101"),
    ("T0999", "T1000"), ("T1000", "T1001"), ("T9998", "T9999"),
])
def test_boundary_allocation(tmp_path, existing, expected):
    epic = make_epic(tmp_path)
    (epic / f"{existing}-existing").mkdir()
    result = run_reserve(epic)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["task_id"] == expected


def test_folder_and_index_numbers_reserve_gaps(tmp_path):
    epic = make_epic(tmp_path)
    (epic / "T0001-existing").mkdir()
    (epic / "INDEX.md").write_text("| T0007 | indexed | 0% | Not started |\n")
    result = run_reserve(epic)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["task_id"] == "T0008"


@pytest.mark.parametrize("existing", ["T001", "T0000", "T10000", "T٠٠٠١", "T0001junk"])
@pytest.mark.parametrize("domain", ["folder", "index"])
def test_invalid_workspace_refused_without_task_mutation(tmp_path, existing, domain):
    epic = make_epic(tmp_path)
    if domain == "folder":
        (epic / f"{existing}-old").mkdir()
    else:
        (epic / "INDEX.md").write_text(f"| {existing} | old | 0% | Not started |\n")
    before = sorted(epic.iterdir())
    result = run_reserve(epic)
    assert result.returncode == 1
    assert "migration required" in result.stderr
    assert not result.stdout
    assert sorted(epic.iterdir()) == before


def test_mixed_width_alias_is_refused(tmp_path):
    epic = make_epic(tmp_path)
    (epic / "T001-old").mkdir()
    (epic / "T0001-canonical").mkdir()
    result = run_reserve(epic)
    assert result.returncode == 1
    assert "migration required" in result.stderr
    assert not (epic / "T0002-new-task").exists()


@pytest.mark.parametrize("domain", ["folder", "index"])
def test_duplicate_ids_fail(tmp_path, domain):
    epic = make_epic(tmp_path)
    if domain == "folder":
        (epic / "T0005-one").mkdir()
        (epic / "T0005-two").mkdir()
    else:
        (epic / "INDEX.md").write_text("| T0005 | one |\n| T0005 | two |\n")
    result = run_reserve(epic)
    assert result.returncode == 1
    assert "Duplicate task IDs found" in result.stderr
    assert not (epic / "T0006-new-task").exists()


def test_exhaustion_and_concurrent_last_reservation(tmp_path):
    epic = make_epic(tmp_path)
    (epic / "T9998-existing").mkdir()
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: run_reserve(epic), range(8)))
    assert sum(result.returncode == 0 for result in results) == 1
    for result in results:
        if result.returncode:
            assert "namespace exhausted" in result.stderr
            assert not result.stdout
    assert (epic / "T9999-new-task").is_dir()
    assert not (epic / "T10000-new-task").exists()


def test_concurrent_reservations_are_unique(tmp_path):
    epic = make_epic(tmp_path)
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: run_reserve(epic), range(8)))
    assert all(result.returncode == 0 for result in results)
    assert sorted(json.loads(result.stdout)["task_id"] for result in results) == [
        f"T{n:04d}" for n in range(1, 9)
    ]


def test_invalid_slug_and_epic(tmp_path):
    epic = make_epic(tmp_path)
    assert "Invalid slug" in run_reserve(epic, "Bad_Slug").stderr
    assert "Invalid epic path" in run_reserve(tmp_path / "not-an-epic").stderr


def test_symlink_task_refused(tmp_path):
    epic = make_epic(tmp_path)
    target = tmp_path / "outside"
    target.mkdir()
    (epic / "T0001-linked").symlink_to(target, target_is_directory=True)
    result = run_reserve(epic)
    assert result.returncode == 1
    assert not (epic / "T0002-new-task").exists()
