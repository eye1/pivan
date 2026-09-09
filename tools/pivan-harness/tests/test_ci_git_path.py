"""CI Git publication must not reorder the runner's Python or Node runtimes."""
import os
from pathlib import Path
import re
import subprocess
import sys

import pytest

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "scripts/prepare-ci-git.sh"
POLICY = REPO / "tools/pivan-harness/managed_tools.py"


def executable(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n" + body + "\n")
    path.chmod(0o755)
    return path


def fixture(tmp_path, later):
    preferred = tmp_path / "preferred"
    preferred.mkdir()
    (preferred / "python3").symlink_to(sys.executable)
    executable(preferred / "node", "echo preferred-node")
    selected = executable(tmp_path / "system/git", "echo 'git version 2.55.0'")
    executable(selected.parent / "python3", "echo WRONG-PYTHON; exit 91")
    executable(selected.parent / "node", "echo WRONG-NODE; exit 91")
    paths = [preferred]
    if later:
        paths.append(executable(tmp_path / "old/git", "echo 'git version 2.24.3'").parent)
    paths.extend([selected.parent, Path("/usr/bin"), Path("/bin")])
    env = {**os.environ, "PATH": os.pathsep.join(map(str, paths))}
    env.pop("BASH_ENV", None)
    return preferred, selected, env


def publish(prefix, path_file, binary, env, owned=False):
    # Execute the actual publication functions. Selection/version parsing is
    # independently covered; the real policy probe still validates this binary.
    script = SCRIPT.read_text()
    functions = [re.search(r"^" + name + r"\(\) \{\n.*?^\}", script, re.M | re.S).group(0)
                 for name in ("require_fresh_prefix", "record_path")]
    shell = "\n".join(functions) + '\nprefix=$1; path_file=$2; policy=$3; record_path "$4" "$5"\n'
    return subprocess.run(["/bin/bash", "-ec", shell, "ci-git-test", str(prefix), str(path_file),
                           str(POLICY), str(binary), "yes" if owned else "no"],
                          env=env, text=True, capture_output=True, timeout=15)


@pytest.mark.parametrize("later", [False, True])
def test_compatible_git_publication_preserves_python_and_node(tmp_path, later):
    preferred, selected, env = fixture(tmp_path, later)
    prefix, path_file = tmp_path / "owned-ci-git", tmp_path / "github-path"
    result = publish(prefix, path_file, selected, env)
    assert result.returncode == 0, result.stderr
    if later:
        assert path_file.read_text().splitlines() == [str(prefix / "bin")]
        assert list((prefix / "bin").iterdir()) == [prefix / "bin/git"]
        assert (prefix / "bin/git").resolve() == selected
        env["PATH"] = str(prefix / "bin") + os.pathsep + env["PATH"]
    else:
        assert not path_file.exists(), "Already-correct Git must not prepend its system directory"
        assert not prefix.exists()
    paths = subprocess.check_output(["/bin/bash", "-c", "command -v python3; command -v node; command -v git"],
                                    env=env, text=True).splitlines()
    assert paths[:2] == [str(preferred / "python3"), str(preferred / "node")]
    assert subprocess.check_output(["git", "--version"], env=env, text=True).strip() == "git version 2.55.0"


def test_adapter_refuses_to_overlay_unknown_prefix(tmp_path):
    _, selected, env = fixture(tmp_path, later=True)
    prefix, path_file = tmp_path / "existing", tmp_path / "github-path"
    prefix.mkdir()
    sentinel = prefix / "operator-owned"
    sentinel.write_text("preserve")
    result = publish(prefix, path_file, selected, env)
    assert result.returncode != 0
    assert "already exists" in result.stderr
    assert sentinel.read_text() == "preserve"
    assert list(prefix.iterdir()) == [sentinel]
    assert not path_file.exists()


def test_owned_git_build_exposes_only_its_own_prefix(tmp_path):
    preferred, _, env = fixture(tmp_path, later=True)
    prefix, path_file = tmp_path / "built", tmp_path / "github-path"
    binary = executable(prefix / "bin/git", "echo 'git version 2.55.0'")
    result = publish(prefix, path_file, binary, env, owned=True)
    assert result.returncode == 0, result.stderr
    assert path_file.read_text().splitlines() == [str(prefix / "bin")]
    env["PATH"] = str(prefix / "bin") + os.pathsep + env["PATH"]
    python = subprocess.check_output(["/bin/bash", "-c", "command -v python3"], env=env, text=True).strip()
    assert python == str(preferred / "python3")
