"""The hosted runner executes the unsharded suite once and preserves failures."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]


def invoke(root):
    return subprocess.run(
        [sys.executable, "-m", "pytest", "tools/pivan-harness/tests", "-q"],
        cwd=root, text=True, capture_output=True, timeout=20,
        env={**os.environ, "PYTHONPATH": str(ROOT), "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1"},
    )


def test_complete_suite_invocation_runs_all_collected_tests_and_preserves_failure(tmp_path):
    suite = tmp_path / "tools/pivan-harness/tests"
    suite.mkdir(parents=True)
    (suite / "test_a.py").write_text("def test_pass(): pass\n")
    (suite / "test_new_file.py").write_text("def test_failure(): assert False, 'meaningful failure'\n")
    result = invoke(tmp_path)
    assert result.returncode == 1
    assert "meaningful failure" in result.stdout
    assert "1 failed, 1 passed" in result.stdout


def test_complete_suite_invocation_does_not_hide_skips_or_failures(tmp_path):
    suite = tmp_path / "tools/pivan-harness/tests"
    suite.mkdir(parents=True)
    (suite / "test_cases.py").write_text(
        "import pytest\ndef test_pass(): pass\n"
        "@pytest.mark.skip(reason='platform limitation')\ndef test_skip(): pass\n"
    )
    result = invoke(tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "1 passed, 1 skipped" in result.stdout
