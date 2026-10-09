"""Owned CLI failure bounds retain diagnostics and collect inherited pipes."""
import os
import sys
import time

import pytest
from fixtures import captured_process


def test_success_and_early_failure_keep_output(tmp_path):
    result = captured_process.run(
        [sys.executable, '-S', '-c', 'import sys; print(sys.stdin.read()); print("failure", file=sys.stderr); sys.exit(7)'],
        cwd=tmp_path, env=os.environ.copy(), input='request', timeout=2)
    assert (result.returncode, result.stdout, result.stderr) == (7, 'request\n', 'failure\n')


def test_launch_failure_is_not_hidden(tmp_path):
    with pytest.raises(FileNotFoundError):
        captured_process.run([str(tmp_path / 'missing')], cwd=tmp_path, env=os.environ.copy())


@pytest.mark.parametrize('parent_exits', [False, True])
def test_deadline_kills_owned_descendant_pipes_and_reports_progress(tmp_path, parent_exits):
    (tmp_path / 'queries.jsonl').write_text('["--version"]\n["api","captured"]\n')
    program = (
        'import subprocess, sys, time; '
        'subprocess.Popen([sys.executable, "-S", "-c", "import time; time.sleep(30)"]); '
        'print("provider boundary", flush=True); '
        + ('sys.exit(0)' if parent_exits else 'time.sleep(30)'))
    started = time.monotonic()
    with pytest.raises(RuntimeError) as error:
        captured_process.run([sys.executable, '-S', '-c', program],
                             cwd=tmp_path, env=os.environ.copy(), timeout=0.5)
    message = str(error.value)
    assert 'deadline=0.5s' in message
    assert 'owned process group killed/reaped' in message
    assert 'provider calls=2' in message
    assert 'provider boundary' in message
    assert time.monotonic() - started < 2
