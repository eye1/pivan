import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from task_stub_reservation import allocate_next_task_id, reserve
from task_stub_rules import ReservationError

ROOT = Path(__file__).resolve().parents[4]
RUNTIME = ROOT / "tools/pivan-harness/runtime/agent"
RESERVE = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from task_stub_reservation import reserve
from task_stub_rules import ReservationError
try:
    print(json.dumps(reserve(Path(sys.argv[2]), sys.argv[3], workspace=Path(sys.argv[2]).parent)))
except ReservationError as error:
    sys.exit(f"error: {error}")
"""


def make_epic(tmp: Path) -> Path:
    epic = tmp / "E9999-test-epic"
    epic.mkdir()
    (epic / "INDEX.md").write_text("| # | Task | Progress | Status |\n|---|---|---|---|\n")
    return epic


def run_reserve(epic: Path, slug: str = "new-task") -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(epic.parent)
    return subprocess.run(
        [sys.executable, "-c", RESERVE, str(RUNTIME), str(epic), slug],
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
    action = "Duplicate task IDs found" if len(set(ids)) != len(ids) else "T0001–T9999"
    with pytest.raises(ReservationError, match=action):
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
            assert not result.stdout and "namespace exhausted" in result.stderr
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


@pytest.mark.parametrize("slug,action", [("new-task", "Invalid epic path"), ("UPPER", "lowercase")])
def test_cli_rejects_bad_epic_or_slug(tmp_path, slug, action):
    epic = tmp_path / "not-an-epic" if slug == "new-task" else make_epic(tmp_path)
    result = run_reserve(epic, slug)
    assert result.returncode == 1 and not result.stdout
    assert action in result.stderr


def test_symlink_task_refused(tmp_path):
    epic = make_epic(tmp_path)
    target = tmp_path / "outside"
    target.mkdir()
    (epic / "T0001-linked").symlink_to(target, target_is_directory=True)
    result = run_reserve(epic)
    assert result.returncode == 1
    assert not (epic / "T0002-new-task").exists()
