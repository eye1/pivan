import os
import signal
from pathlib import Path
from runpy import run_path

fixture_environment = Path(__file__).resolve().parents[2] / "tools/pivan-harness/tests/agent/fixture_environment.py"
ambient_session_env_keys = run_path(str(fixture_environment))["ambient_session_env_keys"]
for key in ambient_session_env_keys(os.environ):
    del os.environ[key]

if signal.getsignal(signal.SIGINT) == signal.SIG_IGN:
    signal.signal(signal.SIGINT, signal.default_int_handler)
if signal.getsignal(signal.SIGQUIT) == signal.SIG_IGN:
    signal.signal(signal.SIGQUIT, signal.SIG_DFL)
