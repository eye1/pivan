from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yaml"
SCAN_SCRIPT = HARNESS_ROOT / "runtime" / "ci" / "scan-open-kanban.sh"


def test_pivan_ci_owns_portable_harness_tests():
    text = WORKFLOW.read_text()

    assert "harness-tooling:" in text
    assert "Harness tooling (Linux / Bash 3.2)" in text
    assert "python3 -m pytest tools/pivan-harness/tests" in text
    assert "find tools/pivan-harness/runtime" in text
    assert "scripts/ci/run-script-tests.sh" not in text


def test_open_kanban_scan_script_declares_manual_operational_role():
    text = SCAN_SCRIPT.read_text()

    assert "Manual/report operational-health scanner" in text
    assert "Required Harness Guardrails intentionally does not invoke this helper" in text
    assert "rh-kanban-terminal-state.py" in text
    assert "--scan-open" in text
