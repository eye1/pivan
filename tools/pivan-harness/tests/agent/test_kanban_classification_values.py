import json
from pathlib import Path
import subprocess
import sys


CLI = Path(__file__).resolve().parents[2] / "cli.py"


def run(epic, *flags):
    return subprocess.run([sys.executable, str(CLI), "kanban-classification-values", str(epic), *flags],
                          text=True, capture_output=True)


def write(epic, name, work_type, area):
    task = epic / name
    task.mkdir()
    record = task / "kanban.json"
    record.write_text(json.dumps({"schemaVersion": 1, "classification": {"workType": work_type, "area": area}}))
    return record


def test_counts_verbatim_sorted_values_and_merges_global_list(tmp_path):
    epic = tmp_path.resolve() / "E0001-example"
    epic.mkdir()
    records = [write(epic, "T0001-one", "fix", "Core"), write(epic, "T0002-two", "fix", "Core"),
               write(epic, "T0003-three", "  Custom  ", "beta"), write(epic, "T0004-four", "fix", "Alpha")]
    (epic / "T0005-missing").mkdir()
    original = [path.read_bytes() for path in records]
    result = run(epic, "--json")
    assert result.returncode == 0, result.stderr
    assert not result.stderr
    values = json.loads(result.stdout)
    assert values["area"] == [{"value": "Core", "count": 2}, {"value": "Alpha", "count": 1},
                              {"value": "beta", "count": 1}]
    work_types = values["workType"]
    assert work_types[:2] == [{"value": "fix", "count": 3}, {"value": "  Custom  ", "count": 1}]
    assert len(work_types) == 15
    assert work_types[2:] == sorted(work_types[2:], key=lambda item: item["value"])
    assert {"value": "docs", "count": 0} in work_types
    text = run(epic)
    assert text.returncode == 0, text.stderr
    assert "area:\n  2\t'Core'\n  1\t'Alpha'" in text.stdout
    assert [path.read_bytes() for path in records] == original
    assert not (epic / "T0005-missing" / "kanban.json").exists()


def test_never_follows_symlinks_and_bounds_warnings(tmp_path):
    root = tmp_path.resolve()
    epic = root / "E0001-example"
    epic.mkdir()
    outside = write(root, "T0001-outside", "private", "outside")
    (epic / "T0001-linked-task").symlink_to(outside.parent, target_is_directory=True)
    linked_record = epic / "T0002-linked-record"
    linked_record.mkdir()
    (linked_record / "kanban.json").symlink_to(outside)
    for number in range(3, 10):
        write(epic, f"T{number:04d}-bad", " ", "invalid")
    (epic / "T0010-missing").mkdir()
    result = run(epic, "--json")
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["area"] == []
    assert "private" not in result.stdout
    assert result.stderr.count("skipped unreadable") == 5
    assert "3 additional records skipped" in result.stderr
    alias = root / "E0002-linked-epic"
    alias.symlink_to(epic, target_is_directory=True)
    assert run(alias).returncode == 1
    assert run(alias / "T0010-missing").returncode == 1
