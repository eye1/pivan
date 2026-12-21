import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from task_stub_reservation import allocate_next_task_id, reserve
from task_stub_rules import ReservationError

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


def test_folder_and_index_numbers_reserve_gaps(tmp_path):
    epic = make_epic(tmp_path)
    (epic / "T0001-existing").mkdir()
    (epic / "INDEX.md").write_text("| T0007 | indexed | 0% | Not started |\n")
    assert allocate_next_task_id(epic) == "T0008"


@pytest.mark.parametrize("ids", [
    *([task_id] for task_id in ("T001", "T0000", "T10000", "T٠٠٠١", "T0001junk")),
    pytest.param(["T001", "T0001"], id="mixed-width"), pytest.param(["T0005", "T0005"], id="duplicate"),
])
@pytest.mark.parametrize("domain", ["folder", "index"])
def test_unsafe_ids_refused_without_task_mutation(tmp_path, ids, domain):
    epic = make_epic(tmp_path)
    if domain == "folder":
        for index, task_id in enumerate(ids):
            (epic / f"{task_id}-old-{index}").mkdir()
    else:
        (epic / "INDEX.md").write_text("".join(f"| {task_id} | old |\n" for task_id in ids))
    before = sorted(epic.iterdir())
    with pytest.raises(ReservationError):
        reserve(epic, "new-task", workspace=tmp_path)
    assert sorted(epic.iterdir()) == before


def test_exhaustion_and_concurrent_last_reservation(tmp_path):
    epic = make_epic(tmp_path)
    (epic / "T9998-existing").mkdir()
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: run_reserve(epic), range(8)))
    assert sum(result.returncode == 0 for result in results) == 1
    for result in results:
        if result.returncode:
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


@pytest.mark.parametrize("kind,action", [
    ("invalid-epic", "Invalid epic path"), ("invalid-slug", "lowercase"),
    ("migration", "migration required"), ("duplicate", "Duplicate task IDs found"),
])
def test_operator_wording(tmp_path, kind, action):
    epic = make_epic(tmp_path)
    slug = "new-task"
    if kind == "invalid-epic":
        epic = tmp_path / "not-an-epic"
    elif kind == "invalid-slug":
        slug = "UPPER"
    elif kind == "migration":
        (epic / "T001-legacy").mkdir()
    else:
        (epic / "INDEX.md").write_text("| T0001 | one |\n| T0001 | two |\n")
    result = run_reserve(epic, slug)
    assert result.returncode == 1 and not result.stdout
    assert action in result.stderr


def test_operator_wording_for_exhausted_namespace(tmp_path):
    epic = make_epic(tmp_path)
    (epic / "T9999-existing").mkdir()
    result = run_reserve(epic)
    assert result.returncode != 0 and not result.stdout
    assert "namespace exhausted" in result.stderr


def test_symlink_task_refused(tmp_path):
    epic = make_epic(tmp_path)
    target = tmp_path / "outside"
    target.mkdir()
    (epic / "T0001-linked").symlink_to(target, target_is_directory=True)
    result = run_reserve(epic)
    assert result.returncode == 1
    assert not (epic / "T0002-new-task").exists()
