import subprocess
import sys
from pathlib import Path, PurePath

import pytest
from checklist_progress import derived_progress_percent, summarize_phase_leaves, visible_lines
from checklist_rules import verify
from harness_kit import load_module
from task_stub_rules import render_stub_files

VERIFY_SCRIPT = Path(__file__).resolve().parents[2] / "runtime/agent/rh-checklist.py"
ROOT_CHECKLIST = PurePath("task/checklist.md")


VALID = """# Task T0001 — Test Task
← [E0007-repohub-gui](../INDEX.md)
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 In progress

**Epic:** E0007-repohub-gui
**Progress:** ██████░░░░  60%

## 👉 What's left
- [x] Phase 1 — Setup
- [ ] Phase 2 — Build

## Goal

Test the verify script.

## Phases

### Phase 1 — Setup
- [x] Create project
- [x] Install deps

### Phase 2 — Build
- [ ] Write code
- [ ] Add tests
"""


def with_phases(body: str) -> str:
    return VALID.split("## Phases")[0].replace("- [x] Phase 1", "- [ ] Phase 1") + "## Phases\n" + body


def rules(text, path=ROOT_CHECKLIST):
    return verify(visible_lines(text), path)


def replace(old, new=""):
    assert old in VALID
    return VALID.replace(old, new)


STATUS = "## Status: 🟡 In progress"
PROGRESS = "**Progress:** ██████░░░░  60%"
SUMMARY = "## 👉 What's left\n- [x] Phase 1 — Setup\n- [ ] Phase 2 — Build\n\n"
BLOCKER = "Blocked by: E0012/T0001 — waiting for source archive access"
CREATING = "\n**Task creation state:** creating"
AUTHOR = "\n**Created by:** Test User"
DATE = "\n**Created at:** 2026-07-16T13:45:00Z"


@pytest.mark.parametrize("text,codes", [
    pytest.param(replace("# Task T0001", "# Wrong"), ("R1",), id="h1"),
    pytest.param(replace(STATUS), ("R2", "R4"), id="missing-status"),
    *(pytest.param(replace(STATUS, f"## Status: {status}"), ("R3",), id=status)
      for status in ("Not started", "⚪ Not started", "🟡", "📋 Proposed")),
    *(pytest.param(replace(STATUS, f"## Status: {status}"), (), id=status)
      for status in ("🟡 Not started", "🔵 Proposed")),
    pytest.param(replace("**Epic:** E0007-repohub-gui\n"), ("R4",), id="epic"),
    pytest.param(replace("## Goal", "## Skipped"), ("R7",), id="active-goal"),
    pytest.param(replace("Phase 1 — Setup", "Phase 1 Setup"), ("R9",), id="phase-heading"),
    pytest.param(replace("- [x] Create project", "Plain text in phase"), ("R10",), id="phase-body"),
    pytest.param(replace(STATUS, f"## Status: 🔴 Blocked\n{BLOCKER}"), (), id="task-dependency"),
    pytest.param(replace("- [ ] Write code", f"{BLOCKER}\n- [ ] Write code"), (), id="phase-dependency"),
    pytest.param(replace("- [ ] Write code", f"- [ ] Write code\n{BLOCKER}"), ("R10",), id="late-dependency"),
    pytest.param(replace(STATUS, "Orphan text here\n\n" + STATUS), ("R12",), id="orphan"),
    pytest.param(replace(PROGRESS, PROGRESS + CREATING + DATE), ("R14: Missing '**Created by:**' metadata line for checklist in task creation state 'creating'",), id="missing-author"),
    pytest.param(replace(PROGRESS, PROGRESS + CREATING + AUTHOR), ("R15: Missing '**Created at:**' metadata line for checklist in task creation state 'creating'",), id="missing-date"),
    pytest.param(replace(PROGRESS, PROGRESS + CREATING + AUTHOR + DATE), (), id="creating"),
    pytest.param(replace(PROGRESS, PROGRESS + "\n**Created by:**   "), ("R14",), id="blank-author"),
    pytest.param(replace(PROGRESS, PROGRESS + "\n**Created at:**   "), ("R15",), id="blank-date"),
    pytest.param(replace(PROGRESS, PROGRESS + DATE.replace("07-16", "99-99")), ("R15",), id="impossible-date"),
    pytest.param(replace(PROGRESS, PROGRESS + DATE.replace("Z", "+00:00")), ("R15",), id="offset-date"),
    pytest.param(replace(PROGRESS, PROGRESS + "\n**Task creation state:** finalized"), (), id="legacy-finalized"),
    pytest.param(replace(PROGRESS, PROGRESS + "\n**Task creation state:** finalized" + DATE), (), id="dated-finalized"),
    pytest.param(VALID.split("## Goal")[0].replace(STATUS, "## Status: ✅ Done"), (), id="terminal-goal-and-phases-optional"),
    pytest.param(VALID + "\n## Notes\nLane/state: QA / Working. Next action: Inspect smoke.\n", (), id="legacy-notes"),
    pytest.param(VALID + "\n## Notes\n## Not last\n", ("R11",), id="notes-position"),
    pytest.param(VALID, (), id="valid-body"),
])
def test_structure_and_metadata(text, codes):
    actual = rules(text)
    assert len(actual) == len(codes)
    for error, expected in zip(actual, codes, strict=True):
        assert (error if ":" in expected else error.split(":", 1)[0]) == expected


@pytest.mark.parametrize("phases", [
    pytest.param("", id="missing"),
    pytest.param("## Phases\n\n### Phase 1 — Setup\n", id="empty"),
    pytest.param("## Phase\n\n### Phase 1 — Setup\n- [ ] Work\n", id="singular-section"),
    pytest.param("## Phases\n\n## Notes\n- [ ] Example\n", id="checkbox-outside"),
    pytest.param("## Phases\n\n```md\n- [ ] Example\n```\n", id="fenced-checkbox"),
    pytest.param("## Phases\n\n## Phases\n### Phase 2 — Build\n- [ ] Work\n", id="second-section-only"),
])
def test_active_checklist_requires_checkboxes_in_first_phases_section(phases):
    content = VALID.split("## Phases")[0] + phases
    assert [violation.split(":", 1)[0] for violation in rules(content)] == ["R17"]


@pytest.mark.parametrize("old,new,expected", [
    pytest.param("## Phases\n\n### Phase 1 — Setup", "## Phase 1 — Setup", "R17: Move '## Phase 1 — Setup' under '## Phases' as '### Phase N — Name'", id="top-level-phase"),
    pytest.param("### Phase 2 — Build", "## Phase 2 — Build", "R17: Move '## Phase 2 — Build' under '## Phases' as '### Phase N — Name'", id="mixed-phase-levels"),
    pytest.param("## Phases", "## Examples", "R17: Add phase checkboxes under '### Phase N — Name' in the first '## Phases' section", id="missing-phases"),
    pytest.param("- [x] Create project", "Plain text in phase", "R10: Non-checkbox line in phase body: 'Plain text in phase'", id="body"),
    pytest.param(PROGRESS, PROGRESS + "\n**Created by:**   ", "R14: '**Created by:**' metadata line must not be blank", id="author"),
    pytest.param(PROGRESS, PROGRESS + "\n**Created at:**   ", "R15: '**Created at:**' metadata line must not be blank", id="date"),
    pytest.param(PROGRESS, PROGRESS + DATE.replace("07-16", "99-99"), "R15: '**Created at:**' metadata line must be an RFC3339 UTC timestamp like 2026-07-16T13:45:00Z", id="timestamp"),
])
def test_operator_wording(old, new, expected):
    assert rules(replace(old, new)) == [expected]


@pytest.mark.parametrize("separator", [" ", "/"], ids=["space", "slash"])
def test_root_nav_labels(separator):
    content = VALID.replace("[plan]", f"[v1{separator}plan]").replace("[trace]", f"[v1{separator}trace]")
    expected = "R16: Stale versioned root nav label on line 3 (use 'plan'/'trace', not 'vN plan'/'vN/plan' labels)"
    assert rules(content) == [expected]
    assert rules(content, PurePath("task/v1/checklist.md")) == []


@pytest.mark.parametrize("summary", ["", "- [x] Phase 9 — Missing", "- [x] Phase 2 — Build", "Historical prose"])
def test_legacy_summary_is_optional_and_inert(summary):
    content = replace(SUMMARY, f"## 👉 What's left\n{summary}\n\n" if summary else "")
    assert rules(content) == []
    assert summarize_phase_leaves(content) == (2, 4)
    assert derived_progress_percent(content) == 50


@pytest.mark.parametrize("checked,total,percent", [
    (12, 19, 63), (0, 3, 0), (3, 3, 100), (1, 3, 33), (2, 3, 67),
    (1, 8, 13), (1, 40, 3), (1, 41, 2), (1, 39, 3),
])
def test_completion_fraction_and_nearest_percent(checked, total, percent):
    items = "\n".join(f"- [{'x' if i < checked else ' '}] Item {i}" for i in range(total))
    content = with_phases("### Phase 1 — Work\n" + items)
    assert rules(content) == []
    assert summarize_phase_leaves(content) == (checked, total)
    assert derived_progress_percent(content) == percent


def test_generated_stub_checklist_is_valid():
    files = render_stub_files(
        task_id="T0001", title="Test Task", slug="test-task", creator="Test User",
        created_at="2026-07-16T13:45:00Z", epic_slug="E0005-pivan", epic_index_link="../INDEX.md",
        plan_checklist_path="checklist.md", state_path=".", checklist_path="checklist.md",
        classification={"workType": "fix", "area": "harness-cli"},
    )
    assert rules(files["checklist.md"]) == []


@pytest.mark.parametrize("status,percent", [("✅ Done", 100), ("❌ Cancelled", 0)])
@pytest.mark.parametrize("phases", ["## Phases\n", "", "## Phase 1 — Setup\n- [x] Historical work\n"])
def test_empty_and_historical_missing_phases_keep_raw_counts(phases, status, percent):
    content = f"# Checklist history\n## Status: {status}\n**Epic:** E0005-pivan\n" + phases
    assert rules(content) == []
    assert summarize_phase_leaves(content) == (0, 0)
    assert derived_progress_percent(content) == percent


@pytest.mark.parametrize("content,counts,percent", [
    (VALID.replace("- [ ] Phase 2 — Build", "- [x] Phase 2 — Build").replace("- [ ] Write code", "- [x] Write code"), (3, 4), 75),
    (replace(PROGRESS, "**Progress:** malformed 60%"), (2, 4), 50),
    (replace(STATUS, "## Status: ✅ Done"), (2, 4), 100),
    (replace(STATUS, "## Status: ✅ Done").replace(PROGRESS, "**Progress:** ██████████ 100%").replace("- [ ] Phase 2 — Build", "- [x] Phase 2 — Build"), (2, 4), 100),
])
def test_legacy_progress_is_not_an_authority(content, counts, percent):
    assert rules(content) == []
    assert summarize_phase_leaves(content) == counts
    assert derived_progress_percent(content) == percent


@pytest.mark.parametrize("valid", [True, False])
def test_cli_verify_is_read_only(tmp_path, valid):
    path = tmp_path / "checklist.md"
    path.write_text(VALID if valid else replace("# Task T0001", "# Wrong"))
    kanban = tmp_path / "kanban.json"
    kanban.write_text('{"schemaVersion":3,"retained":"untouched"}\n')
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    result = subprocess.run([sys.executable, str(VERIFY_SCRIPT), "verify", str(path)], capture_output=True, text=True)
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == before
    if valid:
        assert (result.returncode, result.stderr) == (0, "")
        assert result.stdout.splitlines() == [
            "✅ valid",
            "Checklist completion: 2/4 (derived 50%; eligible phase-leaf checkboxes)",
            "Progress is derived from status and phase leaves; it does not authorize Done.",
        ]
    else:
        assert (result.returncode, result.stdout, result.stderr.split(":", 1)[0]) == (1, "", "R1")


def load_verifier():
    return load_module(VERIFY_SCRIPT, "rh_checklist_verify_cli")


def test_nested_leaves_reset_at_phases_and_exclude_other_sections():
    content = with_phases("""### Phase 1 — Nested
Blocked by: E0005/T0002 — waiting
- [ ] Unchecked parent
  * [x] Checked leaf
  - [x] Checked parent
    - [ ] Unchecked grandchild
- [x] Independent leaf
### Phase 2 — Separate indentation
    - [ ] New phase leaf
\t- [x] Tab-indented sibling
## Dependencies
- [x] Not work
## Outputs
- [x] Not work
## Notes
- [x] Example only
""")
    assert rules(content) == []
    assert summarize_phase_leaves(content) == (3, 5)
    assert derived_progress_percent(content) == 60


def test_summary_matches_cockpit_bullet_groups_and_subheadings():
    content = """## Phases
- [x] Parent of a non-checkbox leaf
  - Description
- Group
  + [X] Checked leaf
  1. Nested group
    * [ ] Unchecked leaf
- [x] Before heading
#### Separate group
    - [x] Independent leaf
###### Another group
    - [ ] Final leaf
## Notes
- [x] Excluded
"""
    assert summarize_phase_leaves(content) == (3, 5)


def test_imported_verifier_keeps_violation_list_contract(tmp_path, capsys):
    module = load_verifier()
    path = tmp_path / "checklist.md"
    path.write_text(VALID, encoding="utf-8")
    assert module.verify(path) == []
    path.write_text(VALID.replace("# Task T0001", "# Wrong"), encoding="utf-8")
    violations = module.verify(path)
    assert isinstance(violations, list)
    assert len(violations) == 1 and violations[0].startswith("R1:")
    assert capsys.readouterr() == ("", "")


def test_cli_validates_and_summarizes_one_read(tmp_path, monkeypatch, capsys):
    path = tmp_path / "checklist.md"
    path.write_text(VALID, encoding="utf-8")
    module = load_verifier()
    monkeypatch.setattr(sys, "argv", [str(VERIFY_SCRIPT), "verify", str(path)])
    reads = []

    def read_once(self, **kwargs):
        reads.append(self)
        assert len(reads) == 1
        assert kwargs == {"encoding": "utf-8"}
        return VALID

    monkeypatch.setattr(Path, "read_text", read_once)
    module.main()
    assert reads == [path]
    assert "Checklist completion: 2/4" in capsys.readouterr().out


@pytest.mark.parametrize("kind", ["directory", "missing", "invalid-utf8"])
def test_cli_file_errors_are_actionable_and_read_only(tmp_path, kind):
    path = tmp_path / "task with spaces" / "checklist.md"
    path.parent.mkdir()
    path.write_text(VALID, encoding="utf-8")
    original = path.read_bytes()
    target = path
    if kind == "directory":
        target = path.parent
    elif kind == "missing":
        target = path.parent / "absent.md"
    else:
        path.write_bytes(b"\xff\xfe")
        original = path.read_bytes()
    result = subprocess.run([sys.executable, str(VERIFY_SCRIPT), "verify", str(target)],
                            capture_output=True, text=True)
    assert result.returncode == 1
    assert result.stdout == ""
    assert "Traceback" not in result.stderr
    assert str(target) in result.stderr
    assert "checklist" in result.stderr.lower()
    if kind == "directory":
        assert str(path) in result.stderr
    if kind == "invalid-utf8":
        assert "UTF-8" in result.stderr
    assert path.read_bytes() == original
    assert list(path.parent.iterdir()) == [path]


def test_cli_unreadable_file_diagnostic_is_deterministic(tmp_path, monkeypatch, capsys):
    path = tmp_path / "checklist.md"
    path.write_text(VALID, encoding="utf-8")
    module = load_verifier()
    monkeypatch.setattr(sys, "argv", [str(VERIFY_SCRIPT), "verify", str(path)])

    def denied(*args, **kwargs):
        raise PermissionError(13, "Permission denied", str(path))

    monkeypatch.setattr(Path, "read_text", denied)
    with pytest.raises(SystemExit) as exc:
        module.main()
    assert exc.value.code == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    error = captured.err
    assert str(path) in error
    assert "Permission denied" in error
    assert "Traceback" not in error


def test_cli_does_not_suppress_internal_verifier_bugs(tmp_path, monkeypatch):
    path = tmp_path / "checklist.md"
    path.write_text(VALID, encoding="utf-8")
    module = load_verifier()
    monkeypatch.setattr(sys, "argv", [str(VERIFY_SCRIPT), "verify", str(path)])

    def broken(*args):
        raise RuntimeError("internal verifier bug")

    monkeypatch.setattr(module, "_verify_content", broken)
    with pytest.raises(RuntimeError, match="internal verifier bug"):
        module.main()


def test_usage_without_args():
    result = subprocess.run(
        [sys.executable, str(VERIFY_SCRIPT)],
        capture_output=True, text=True,
    )
    assert result.returncode == 1
    assert "Usage" in result.stderr or "verify" in result.stderr.lower()
