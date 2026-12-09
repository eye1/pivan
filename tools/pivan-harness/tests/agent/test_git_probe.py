import subprocess
from unittest.mock import Mock

import pytest

from git_probe import run_git_probe


@pytest.mark.parametrize("text", [False, True])
def test_probe_preserves_output_mode_and_trailing_newline(tmp_path, text):
    result = run_git_probe(tmp_path, "--version", text=text)
    prefix = "git version " if text else b"git version "
    newline = "\n" if text else b"\n"
    assert result.returncode == 0
    assert result.stdout.startswith(prefix)
    assert result.stdout.endswith(newline)
    assert result.stderr == prefix[:0]


def test_probe_returns_nonzero_outcome_without_reformatting(tmp_path):
    result = run_git_probe(tmp_path, "-c", "core.fsmonitor=false", "--pivan-invalid-option")
    assert result.returncode != 0
    assert result.stdout == b""
    assert result.stderr.endswith(b"\n")


def test_probe_preserves_exact_arguments_environment_and_timeout(tmp_path, monkeypatch):
    root = tmp_path / "checkout with spaces"
    args = ["git", "-C", str(root), "status", "--", "file with spaces"]
    env = {"GIT_OPTIONAL_LOCKS": "0", "ONLY_FOR_THIS_PROBE": "true"}
    timeout = subprocess.TimeoutExpired(args, 0.25, output=b"partial", stderr=b"reason")
    run = Mock(side_effect=timeout)
    monkeypatch.setattr(subprocess, "run", run)

    with pytest.raises(subprocess.TimeoutExpired) as raised:
        run_git_probe(root, "status", "--", "file with spaces", env=env, timeout=0.25)
    assert raised.value is timeout
    run.assert_called_once_with(args, env=env, timeout=0.25, text=False, capture_output=True, check=False)
