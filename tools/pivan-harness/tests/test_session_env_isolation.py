import os
from pathlib import Path
import subprocess
import sys
import textwrap


TESTS_ROOT = Path(__file__).resolve().parent
SENTINELS = {
    "PIVAN_TASK_PATH": "/nonexistent/epics/E0001-live/T0001-live",
    "PIVAN_TASK_START_CHANNEL": "/nonexistent/start-channel",
    "PIVAN_FUTURE_SESSION_CONTEXT": "unlisted",
    "BASH_ENV": "/nonexistent/bash-startup",
    "ENV": "/nonexistent/sh-startup",
}


def test_tests_never_inherit_live_pivan_session_context(tmp_path):
    probe = tmp_path / "test_probe.py"
    probe.write_text(textwrap.dedent(f"""
        import os
        import subprocess
        import sys

        SENTINELS = {sorted(SENTINELS)!r}


        def test_process_environment_is_isolated():
            assert [key for key in SENTINELS if key in os.environ] == []


        def test_child_processes_are_isolated():
            seen = subprocess.run([sys.executable, "-c", "import os; print(sorted(os.environ))"],
                                  capture_output=True, text=True, check=True).stdout
            assert [key for key in SENTINELS if repr(key) in seen] == []
    """))
    env = {key: value for key, value in os.environ.items() if not key.startswith(("PYTEST_", "PIVAN_"))}
    env.update(SENTINELS, PYTHONPATH=os.pathsep.join(filter(None, [str(TESTS_ROOT), env.get("PYTHONPATH")])))
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "-p", "conftest", "-p", "no:cacheprovider", "-q", str(probe)],
        cwd=tmp_path, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "2 passed" in result.stdout, result.stdout


def test_background_pytest_spawns_children_with_default_signals(tmp_path):
    child_probe = textwrap.dedent("""
        import signal

        sigint = signal.getsignal(signal.SIGINT)
        sigquit = signal.getsignal(signal.SIGQUIT)
        assert sigint is signal.default_int_handler, sigint
        assert sigquit == signal.SIG_DFL, sigquit
    """)
    probe = tmp_path / "test_signal_probe.py"
    probe.write_text(textwrap.dedent(f"""
        import subprocess
        import sys

        def test_child_signals():
            subprocess.run([sys.executable, "-c", {child_probe!r}], check=True, timeout=5)
    """))
    env = {key: value for key, value in os.environ.items() if not key.startswith(("PYTEST_", "PIVAN_"))}
    env["PYTHONPATH"] = os.pathsep.join(filter(None, [str(TESTS_ROOT), env.get("PYTHONPATH")]))
    result = subprocess.run(
        ["/bin/bash", "-c", '"$@" & wait "$!"', "bash",
         sys.executable, "-m", "pytest", "-p", "conftest", "-p", "no:cacheprovider", "-q", str(probe)],
        cwd=tmp_path, env=env, capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
