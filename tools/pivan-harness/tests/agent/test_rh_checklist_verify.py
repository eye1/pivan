"""Tests for rh-checklist.py verify script."""
import sys
from pathlib import Path
import tempfile
import subprocess
import importlib.util

import pytest

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
VERIFY_SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-checklist.py"


def _verify(content: str) -> tuple[int, str, str]:
    """Run verify against a temp root checklist, return (exit_code, stdout, stderr)."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        path = Path(tmp_dir) / "checklist.md"
        path.write_text(content, encoding="utf-8")
        original = path.read_bytes()
        result = subprocess.run(
            [sys.executable, str(VERIFY_SCRIPT), "verify", str(path)],
            capture_output=True, text=True,
        )
        assert path.read_bytes() == original
        assert list(path.parent.iterdir()) == [path]
        if result.returncode:
            assert result.stdout == ""
        return result.returncode, result.stdout, result.stderr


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


@pytest.mark.parametrize("has_kanban,declared,warns", [(False, False, False), (True, False, True), (True, True, False)])
def test_lane_declaration_is_an_actionable_read_only_warning(tmp_path, has_kanban, declared, warns):
    path = tmp_path / "checklist.md"
    text = VALID + ("\n## Notes\nLane/state: QA / Working. Next action: Inspect smoke.\n" if declared else "")
    path.write_text(text)
    if has_kanban:
        (tmp_path / "kanban.json").write_text('{"schemaVersion":3,"retained":"untouched"}\n')
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    result = subprocess.run([sys.executable, str(VERIFY_SCRIPT), "verify", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert ("WARNING: Declare or reaffirm Lane/state:" in result.stderr) is warns
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == before


@pytest.mark.parametrize("summary", ["", "- [x] Phase 9 — Missing", "- [x] Phase 2 — Build", "Historical prose"])
def test_legacy_summary_is_optional_inert_and_read_only(summary):
    prefix, rest = VALID.split("## 👉 What's left", 1)
    content = prefix + ("## 👉 What's left\n" + summary + "\n\n" if summary else "") + "## Goal" + rest.split("## Goal", 1)[1]
    code, stdout, stderr = _verify(content)
    assert code == 0, stderr
    assert "2/4 (derived 50%;" in stdout


def test_valid_checklist_passes():
    exit_code, stdout, stderr = _verify(VALID)
    assert exit_code == 0, f"stderr: {stderr}"
    assert stdout.splitlines() == [
        "✅ valid",
        "Checklist completion: 2/4 (derived 50%; eligible phase-leaf checkboxes)",
        "Progress is derived from status and phase leaves; it does not authorize Done.",
    ]
    assert stderr == ""


def with_phases(body: str) -> str:
    return VALID.split("## Phases")[0].replace("- [x] Phase 1", "- [ ] Phase 1") + "## Phases\n" + body


@pytest.mark.parametrize("checked,total,percent", [
    (12, 19, 63), (0, 3, 0), (3, 3, 100), (1, 3, 33), (2, 3, 67),
    (1, 8, 13), (1, 40, 3), (1, 41, 2), (1, 39, 3),
])
def test_completion_fraction_and_nearest_percent(checked, total, percent):
    items = "\n".join(f"- [{'x' if i < checked else ' '}] Item {i}" for i in range(total))
    code, stdout, stderr = _verify(with_phases("### Phase 1 — Work\n" + items))
    assert code == 0, stderr
    assert f"Checklist completion: {checked}/{total} (derived {percent}%;" in stdout
    assert "does not authorize Done" in stdout


@pytest.mark.parametrize("phases", ["## Phases\n", ""])
def test_empty_and_historical_missing_phases_keep_raw_counts(phases):
    content = "# Checklist history\n## Status: ✅ Done\n**Epic:** E0005-pivan\n**Progress:** ██████████ 100%\n" + phases
    code, stdout, stderr = _verify(content)
    assert code == 0, stderr
    assert "Checklist completion: 0/0 (derived 100%; eligible phase-leaf checkboxes)" in stdout
    assert "does not authorize Done" in stdout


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
    code, stdout, stderr = _verify(content)
    assert code == 0, stderr
    assert "Checklist completion: 3/5 (derived 60%;" in stdout


def test_summary_matches_cockpit_bullet_groups_and_subheadings():
    # Pure summary supports the parser's list dialect without relaxing R10.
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
    assert load_verifier().summarize_phase_leaves(content) == (3, 5)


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


def test_rejects_versioned_root_nav_labels():
    content = VALID.replace("[plan](plan.md)", "[v1 plan](plan.md)").replace("[trace](trace.md)", "[v1 trace](trace.md)")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R16" in stderr
    assert "Stale versioned root nav label" in stderr


def test_rejects_slash_form_versioned_root_nav_labels():
    content = VALID.replace("[plan](plan.md)", "[v1/plan](plan.md)").replace("[trace](trace.md)", "[v1/trace](trace.md)")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R16" in stderr
    assert "Stale versioned root nav label" in stderr


def test_accepts_stale_completed_legacy_summary_with_unchecked_phase_items():
    content = VALID.replace("- [ ] Add tests", "- [x] Add tests")
    content = content.replace("- [ ] Phase 2 — Build", "- [x] Phase 2 — Build")
    content = content.replace("- [ ] Write code", "- [x] Write code")
    content = content.replace("- [x] Add tests", "- [ ] Add tests", 1)
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, stderr
    assert "3/4 (derived 75%;" in stdout


def test_accepts_legacy_summary_without_matching_heading():
    content = VALID.replace("- [ ] Phase 2 — Build", "- [x] Phase 9 — Missing")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, stderr


def test_done_task_ignores_phase_completion_drift_for_history():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: ✅ Done")
    content = content.replace("**Progress:** ██████░░░░  60%", "**Progress:** ██████████ 100%")
    content = content.replace("- [ ] Phase 2 — Build", "- [x] Phase 2 — Build")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_done_task_ignores_non_100_metadata():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: ✅ Done")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, stderr
    assert "2/4 (derived 100%;" in stdout


def test_done_task_accepts_100_progress():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: ✅ Done")
    content = content.replace("**Progress:** ██████░░░░  60%", "**Progress:** ██████████ 100%")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_missing_h1():
    content = VALID.replace("# Task T0001 — Test Task", "# Wrong Title")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R1" in stderr


def test_invalid_status_emoji():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: Not started")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R3" in stderr


def test_rejects_noncanonical_not_started_emoji():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: ⚪ Not started")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R3" in stderr


def test_rejects_bare_status_emoji():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: 🟡")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R3" in stderr


def test_accepts_canonical_not_started():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: 🟡 Not started")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_accepts_canonical_e0006_proposed():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: 🔵 Proposed")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_rejects_creating_task_without_created_by():
    content = VALID.replace(
        "**Progress:** ██████░░░░  60%",
        "**Progress:** ██████░░░░  60%\n**Task creation state:** creating",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R14" in stderr
    assert "Created by" in stderr


def test_rejects_creating_task_without_created_at():
    content = VALID.replace(
        "**Epic:** E0007-repohub-gui\n**Progress:** ██████░░░░  60%",
        "**Epic:** E0007-repohub-gui\n**Created by:** Test User\n**Progress:** ██████░░░░  60%\n**Task creation state:** creating",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R15" in stderr
    assert "Created at" in stderr


def test_accepts_creating_task_with_created_by_and_created_at():
    content = VALID.replace(
        "**Epic:** E0007-repohub-gui\n**Progress:** ██████░░░░  60%",
        "**Epic:** E0007-repohub-gui\n**Created by:** Test User\n**Created at:** 2026-07-16T13:45:00Z\n**Progress:** ██████░░░░  60%\n**Task creation state:** creating",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_rejects_blank_created_by_when_present():
    content = VALID.replace(
        "**Epic:** E0007-repohub-gui\n**Progress:** ██████░░░░  60%",
        "**Epic:** E0007-repohub-gui\n**Created by:**   \n**Progress:** ██████░░░░  60%",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R14" in stderr
    assert "must not be blank" in stderr


def test_rejects_blank_created_at_when_present():
    content = VALID.replace(
        "**Epic:** E0007-repohub-gui\n**Progress:** ██████░░░░  60%",
        "**Epic:** E0007-repohub-gui\n**Created at:**   \n**Progress:** ██████░░░░  60%",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R15" in stderr
    assert "must not be blank" in stderr


def test_rejects_invalid_created_at_when_present():
    content = VALID.replace(
        "**Epic:** E0007-repohub-gui\n**Progress:** ██████░░░░  60%",
        "**Epic:** E0007-repohub-gui\n**Created at:** 2026-99-99T99:99:99Z\n**Progress:** ██████░░░░  60%",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R15" in stderr
    assert "RFC3339 UTC" in stderr


def test_rejects_non_utc_created_at_when_present():
    content = VALID.replace(
        "**Epic:** E0007-repohub-gui\n**Progress:** ██████░░░░  60%",
        "**Epic:** E0007-repohub-gui\n**Created at:** 2026-07-16T13:45:00+00:00\n**Progress:** ██████░░░░  60%",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R15" in stderr


def test_accepts_historical_finalized_task_without_created_by_or_created_at():
    content = VALID.replace(
        "**Progress:** ██████░░░░  60%",
        "**Progress:** ██████░░░░  60%\n**Task creation state:** finalized",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_accepts_finalized_task_with_valid_created_at():
    content = VALID.replace(
        "**Progress:** ██████░░░░  60%",
        "**Created at:** 2026-07-16T13:45:00Z\n**Progress:** ██████░░░░  60%\n**Task creation state:** finalized",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_rejects_noncanonical_proposed_symbol():
    content = VALID.replace("## Status: 🟡 In progress", "## Status: 📋 Proposed")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R3" in stderr


def test_missing_epic_meta():
    content = VALID.replace("**Epic:** E0007-repohub-gui\n", "")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R4" in stderr


def test_legacy_progress_bar_is_ignored():
    content = VALID.replace("**Progress:** ██████░░░░  60%", "**Progress:** malformed 60%")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, stderr
    assert "derived 50%" in stdout


def test_missing_legacy_summary_is_valid():
    content = VALID.replace("## 👉 What's left\n- [x] Phase 1 — Setup\n- [ ] Phase 2 — Build\n", "")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, stderr
    assert "2/4 (derived 50%;" in stdout


def test_missing_goal():
    content = VALID.replace("## Goal", "## Skipped")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R7" in stderr


def test_done_task_skips_r6_r7_r8():
    """Done tasks don't need What's left/Goal/Phases."""
    content = VALID.replace("## Status: 🟡 In progress", "## Status: ✅ Done")
    content = content.replace("**Progress:** ██████░░░░  60%", "**Progress:** ██████████ 100%")
    content = content.replace("## 👉 What's left\n\n- [x] Phase 1 — Setup\n- [ ] Phase 2 — Build\n", "")
    content = content.replace("## Goal\n\nTest the verify script.\n", "")
    content = content.replace("## Phases\n\n### Phase 1 — Setup\n- [x] Create project\n- [x] Install deps\n\n### Phase 2 — Build\n- [ ] Write code\n- [ ] Add tests\n", "")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_invalid_phase_heading_format():
    content = VALID.replace("### Phase 1 — Setup", "### Phase 1 Setup")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R9" in stderr


def test_non_checkbox_in_phase():
    content = VALID.replace("- [x] Create project", "Plain text in phase")
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R10" in stderr


def test_accepts_task_level_blocked_by_line_under_status():
    content = VALID.replace(
        "## Status: 🟡 In progress\n",
        "## Status: 🔴 Blocked\nBlocked by: E0012/T0001 — waiting for source archive access\n",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_accepts_phase_level_blocked_by_line_before_checkboxes():
    content = VALID.replace(
        "### Phase 2 — Build\n- [ ] Write code",
        "### Phase 2 — Build\nBlocked by: E0012/T0001 — waiting for source archive access\n- [ ] Write code",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 0, f"stderr: {stderr}"


def test_rejects_phase_level_blocked_by_line_after_checkboxes():
    content = VALID.replace(
        "- [ ] Write code\n- [ ] Add tests",
        "- [ ] Write code\nBlocked by: E0012/T0001 — waiting for source archive access\n- [ ] Add tests",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R10" in stderr


def test_orphaned_text_before_first_section():
    # Insert text between H1 and first ## section (Status)
    content = VALID.replace(
        "## Status: 🟡 In progress",
        "Orphan text here\n\n## Status: 🟡 In progress",
    )
    exit_code, stdout, stderr = _verify(content)
    assert exit_code == 1
    assert "R12" in stderr


def test_valid_body_text_not_orphaned():
    """Text in What's left and Phases is section body, not orphaned."""
    exit_code, stdout, stderr = _verify(VALID)
    assert exit_code == 0, f"stderr: {stderr}"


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


def load_verifier():
    spec = importlib.util.spec_from_file_location("rh_checklist", VERIFY_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_cli_unreadable_file_diagnostic_is_deterministic(tmp_path, monkeypatch, capsys):
    # Inject at the file-read boundary: chmod tests are unreliable as root/on ACL filesystems.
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
    """Running with no args or wrong subcommand shows usage."""
    result = subprocess.run(
        [sys.executable, str(VERIFY_SCRIPT)],
        capture_output=True, text=True,
    )
    assert result.returncode == 1
    assert "Usage" in result.stderr or "verify" in result.stderr.lower()
