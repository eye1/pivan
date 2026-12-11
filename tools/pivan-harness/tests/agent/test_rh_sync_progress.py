import os

import pytest
from harness_kit import AGENT, cli


def test_sync_script_resolves_short_selectors_and_updates_summaries(tmp_path):
    epic = tmp_path / "epics/E9999-demo"
    checklist = epic / "T0001-one/checklist.md"
    checklist.parent.mkdir(parents=True)
    checklist.write_text("## Status: ✅ Done\n")
    index = epic / "INDEX.md"
    index.write_text("# Index\n| # | Slug | Progress | Status |\n|---|---|---|---|\n")
    (epic / "epic.md").write_text("# Demo\n")
    (tmp_path / "README.md").write_text("## Initiatives\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n")
    result = cli(AGENT / "rh-sync-progress.py", "E9999", "1", cwd=tmp_path,
                 env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(tmp_path)})
    assert result.returncode == 0
    assert "| T0001 | [one](T0001-one/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |" in index.read_text()
    assert "**Status:** ✅ Done" in (epic / "epic.md").read_text()
    assert "| ✅ Done | 1 done |" in (tmp_path / "README.md").read_text()


@pytest.mark.parametrize("count", [0, 2])
def test_operator_wording_for_non_unique_short_epic(tmp_path, count):
    for number in range(count):
        (tmp_path / f"epics/E9999-demo-{number}").mkdir(parents=True)
    result = cli(AGENT / "rh-sync-progress.py", "E9999", "1", cwd=tmp_path,
                 env={**os.environ, "PIVAN_WORKSPACE_ROOT": str(tmp_path)})
    assert result.returncode == 1
    assert result.stdout == ""
    assert result.stderr == f"Error: epic ID E9999 matches {count} epic folders; pass the full folder name\n"
