"""The provider-free fixture exercises normal Resume without injecting phase totals."""
import json
import os
from pathlib import Path
import subprocess
import sys

DRIVER = Path(__file__).parent / "fixtures/pi_fidelity_rpc_driver.py"


def test_fidelity_resume_preserves_exact_saved_identity_and_original_entries(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    home = tmp_path / "home"
    folder = home / ".pi/agent/sessions"
    folder.mkdir(parents=True)
    saved = folder / "prior.jsonl"
    entries = [
        {"type": "session", "version": 3, "id": "prior", "cwd": str(workspace)},
        {"type": "message", "id": "u1", "timestamp": "2026-11-03T10:00:00Z",
         "message": {"role": "user", "content": "legacy fixture"}},
    ]
    original = "\n".join(json.dumps(entry) for entry in entries) + "\n"
    saved.write_text(original)
    commands = [
        {"type": "switch_session", "sessionPath": str(saved)},
        {"type": "get_state"}, {"type": "get_entries"},
    ]
    result = subprocess.run(
        [sys.executable, str(DRIVER)],
        input="\n".join(json.dumps(command) for command in commands) + "\n",
        text=True, capture_output=True, timeout=10,
        env={**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)},
    )
    assert result.returncode == 0, result.stderr
    replies = [json.loads(line) for line in result.stdout.splitlines()]
    assert replies[1]["data"]["sessionFile"] == str(saved)
    assert replies[1]["data"]["sessionId"] == "prior"
    assert replies[2]["data"]["entries"] == entries[1:]
    assert saved.read_text() == original
