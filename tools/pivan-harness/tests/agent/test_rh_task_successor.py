import json
from pathlib import Path
import subprocess
import sys

from test_task_successor_application import fixture

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


def test_legacy_script_registers_once_without_starting(fixture):
    _, predecessor, target, channel, binding = fixture
    args = [sys.executable, str(AGENT / "rh-task-successor.py")]
    rejected = subprocess.run([*args, str(predecessor)], capture_output=True, text=True, timeout=10)
    assert rejected.returncode == 1 and not rejected.stderr
    assert json.loads(rejected.stdout)["status"] == "rejected"
    assert not (channel / "request.json").exists()
    accepted = subprocess.run([*args, str(target)], capture_output=True, text=True, timeout=10)
    assert accepted.returncode == 0 and not accepted.stderr
    assert json.loads(accepted.stdout)["status"] == "registered"
    assert json.loads((channel / "request.json").read_text()) == binding
    assert not (channel / "completion.json").exists()
