from pathlib import Path

from harness_kit import build_task, build_workspace, cli

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


def test_verify_only_cli_keeps_safe_target_classification(tmp_path):
    ticket = build_task(build_workspace(tmp_path, "E0005-test") / "T0951-ready")
    (ticket / "checklist.md").write_bytes(b"\xffMARKER-SECRET")
    result = cli(AGENT / "rh-task-ready.py", ticket, "--verify-only", tmp_path, workspace=tmp_path, timeout=10)
    assert result.returncode == 1
    assert result.json["reason"] == "target-rejected"
    assert "MARKER-SECRET" not in result.stdout + result.stderr
    assert result.stderr == ""
