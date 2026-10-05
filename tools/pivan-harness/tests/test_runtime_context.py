"""Real shell boundaries for invocation-owned interpreter propagation."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PACKAGE))
import runtime_context as context


def poisoned_path(tmp_path, monkeypatch):
    directory = tmp_path / "project bin"
    directory.mkdir()
    marker = tmp_path / "ambient-called"
    python = directory / "python3"
    python.write_text(f'#!/bin/sh\n: > "{marker}"\necho ambient-python >&2\nexit 91\n')
    python.chmod(0o755)
    monkeypatch.setenv("PATH", str(directory) + os.pathsep + os.environ.get("PATH", ""))
    monkeypatch.setenv("VIRTUAL_ENV", str(directory.parent))
    return marker


def shell(env, *args):
    return subprocess.run(["/bin/bash", "-c", 'exec /bin/bash -c \'exec python3 "$@"\' nested "$@"', "outer", *args],
                          env=env, capture_output=True, text=True, timeout=20)


def test_nested_contexts_pin_only_python3_and_preserve_caller(tmp_path, monkeypatch):
    marker = poisoned_path(tmp_path, monkeypatch)
    monkeypatch.setenv("BASH_ENV", "/poison-startup")
    monkeypatch.setenv("ENV", "/poison-startup")
    monkeypatch.setenv("PIVAN_HARNESS_PYTHON", "/untrusted-caller-python")
    before = os.environ.copy()
    venv = tmp_path / "selected 'python with spaces"
    subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(venv)], check=True,
                   capture_output=True, text=True, timeout=20)
    selected = venv / "bin/python3"
    monkeypatch.setattr(context.sys, "executable", str(selected))
    args = ["space value", "quotes'\"", "$HOME; $(false)", "", "--flag"]
    with context.execution_environment(tmp_path, "test") as first:
        directory = Path(first["PATH"].split(os.pathsep)[0])
        assert {p.name for p in directory.iterdir()} == {"git", "gh", "python3"}
        assert "BASH_ENV" not in first and "ENV" not in first
        assert first["VIRTUAL_ENV"] == before["VIRTUAL_ENV"]
        with context.execution_environment(tmp_path, "test") as second:
            other = Path(second["PATH"].split(os.pathsep)[0])
            assert other != directory
            result = shell(first, "-c", "import json, os, sys; print(json.dumps([sys.executable, os.environ['PIVAN_HARNESS_PYTHON'], sys.argv[1:]]))", *args)
            assert result.returncode == 0, result.stderr
            assert json.loads(result.stdout) == [str(selected), str(selected), args]
            assert shell(second, "-c", "import sys; sys.exit(23)").returncode == 23
        assert not other.exists() and directory.exists()
    assert not directory.exists()
    assert os.environ == before
    assert not marker.exists()
    # Outside the owned context, project PATH selection was not changed.
    assert shell(before, "--version").returncode == 91
    assert marker.exists()


def test_context_cleanup_after_exception(tmp_path):
    with pytest.raises(RuntimeError, match="test exception"):
        with context.execution_environment(tmp_path, "test") as env:
            directory = Path(env["PATH"].split(os.pathsep)[0])
            raise RuntimeError("test exception")
    assert not directory.exists()


@pytest.mark.parametrize("kind", ["missing", "non-executable", "broken"])
def test_unusable_selected_python_never_falls_back(tmp_path, monkeypatch, kind):
    marker = poisoned_path(tmp_path, monkeypatch)
    selected = tmp_path / "invalid selected python"
    if kind != "missing":
        selected.write_text("#!/bin/sh\necho selected-runtime-broken >&2\nexit 42\n")
        selected.chmod(0o755 if kind == "broken" else 0o644)
    monkeypatch.setattr(context.sys, "executable", str(selected))
    with context.execution_environment(tmp_path, "test") as env:
        result = shell(env, "--version")
        directory = Path(env["PATH"].split(os.pathsep)[0])
    assert result.returncode != 0 and result.stderr
    assert not marker.exists() and not directory.exists()
