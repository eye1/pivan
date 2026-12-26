import os
from pathlib import Path
from runpy import run_path

fixture_environment = Path(__file__).resolve().parents[2] / "tools/pivan-harness/tests/agent/fixture_environment.py"
ambient_session_env_keys = run_path(str(fixture_environment))["ambient_session_env_keys"]
for key in ambient_session_env_keys(os.environ):
    del os.environ[key]
