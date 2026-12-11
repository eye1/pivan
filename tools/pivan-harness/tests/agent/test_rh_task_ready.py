from pathlib import Path
import json
import subprocess
import sys

from fixtures.task_ready_fixture import finalize

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


def test_verify_only_cli_keeps_safe_target_classification(tmp_path):
    ticket = finalize(tmp_path / "epics/E0005-test/T0951-ready")
    (ticket / "checklist.md").write_bytes(b"\xffMARKER-SECRET")
    result = subprocess.run([sys.executable, str(AGENT / "rh-task-ready.py"), str(ticket), "--verify-only", str(tmp_path)], capture_output=True, text=True, timeout=10)
    assert result.returncode == 1
    assert json.loads(result.stdout)["reason"] == "target-rejected"
    assert "MARKER-SECRET" not in result.stdout + result.stderr
    assert result.stderr == ""
