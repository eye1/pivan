import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[3]


def executable(path, body):
    path.write_text("#!/bin/sh\n" + body)
    path.chmod(0o755)
    return path


@pytest.fixture
def fixture(tmp_path):
    repo = tmp_path / "checkout with spaces"
    (repo / "scripts").mkdir(parents=True)
    (repo / "src-tauri").mkdir()
    for name in ("python_runtime.sh", "dev_bridge.sh", "capture_app_window.sh", "cargo_worktree.py", "cargo_worktree.sh"):
        shutil.copy2(ROOT / "scripts" / name, repo / "scripts" / name)
    shutil.copy2(ROOT / "launch-dev.sh", repo)
    runtime = repo / "tools/pivan-harness/runtime"
    runtime.mkdir(parents=True)
    for name in ("repository_paths.py", "worktree_paths.py"):
        shutil.copy2(ROOT / "tools/pivan-harness/runtime" / name, runtime / name)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    selected = executable(tmp_path / "managed Python", f'''
if [ "$1" = -I ] && [ "$2" = -B ] && [ "$3" = -c ]; then echo 3.12.99; exit 0; fi
echo managed >> "$INVOCATIONS"
exec {shlex.quote(sys.executable)} "$@"
''')
    executable(bin_dir / "python3", 'echo ambient >> "$INVOCATIONS"; exit 89\n')
    executable(bin_dir / "npm", 'echo npm >> "$INVOCATIONS"; exit 47\n')
    executable(bin_dir / "curl", '''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) shift; output=$1 ;;
    --data-binary) shift; printf '%s' "$1" > "$PAYLOAD" ;;
  esac
  shift
done
printf '{"ok":true}' > "$output"
printf 200
''')
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("PIVAN_", "GIT_")) and k != "BASH_ENV"}
    env.update(PATH=f"{bin_dir}:{env['PATH']}", PIVAN_HARNESS_PYTHON=str(selected),
               PIVAN_WORKSPACE_ROOT=str(tmp_path), PIVAN_REPOSITORIES_ROOT=str(tmp_path / "repos"),
               HOME=str(tmp_path), INVOCATIONS=str(tmp_path / "invocations"),
               PAYLOAD=str(tmp_path / "payload"))
    return repo, env, selected


def run(fixture, script, *args):
    repo, env, _ = fixture
    return subprocess.run(["/bin/bash", str(repo / script), *args], env=env,
                          text=True, capture_output=True, timeout=15)


@pytest.mark.parametrize("args,expected", [
    (("get-state",), {"type": "get-state"}),
    (("dispatch", '{"type":"test/value","payload":"with spaces"}'),
     {"type": "dispatch", "action": {"type": "test/value", "payload": "with spaces"}}),
    (("set-input-value", "input", "a'b spaced", "2"),
     {"type": "set-input-value", "selector": "input", "value": "a'b spaced", "index": 2}),
])
def test_bridge_managed_json_under_hostile_project_path(fixture, args, expected):
    _, env, _ = fixture
    env["VIRTUAL_ENV"] = str(Path(env["HOME"]) / "project env")
    result = run(fixture, "scripts/dev_bridge.sh", *args)
    assert result.returncode == 0, result.stderr
    assert json.loads(Path(env["PAYLOAD"]).read_text()) == expected
    assert Path(env["INVOCATIONS"]).read_text() == "managed\n"


def test_launcher_resolves_repo_with_selected_python_before_preparation(fixture):
    result = run(fixture, "launch-dev.sh")
    assert result.returncode == 47, result.stdout + result.stderr
    assert Path(fixture[1]["INVOCATIONS"]).read_text() == "managed\nmanaged\nmanaged\nnpm\n"


@pytest.mark.parametrize("kind", ["missing", "nonexecutable", "broken", "unsupported", "empty", "relative"])
@pytest.mark.parametrize("script,args", [("launch-dev.sh", ()), ("scripts/dev_bridge.sh", ("get-state",)),
                                         ("scripts/capture_app_window.sh", ())])
def test_owned_helpers_fail_without_ambient_or_launch_side_effects(fixture, kind, script, args):
    _, env, selected = fixture
    if kind == "missing":
        selected.unlink()
    elif kind == "nonexecutable":
        selected.chmod(0o644)
    elif kind == "broken":
        executable(selected, "exit 37\n")
    elif kind == "unsupported":
        executable(selected, "echo 3.11.0\n")
    else:
        env["PIVAN_HARNESS_PYTHON"] = "" if kind == "empty" else "python3"
    result = run(fixture, script, *args)
    assert result.returncode != 0
    assert not Path(env["INVOCATIONS"]).exists()
    assert not Path(env["PAYLOAD"]).exists()


def test_operator_wording(fixture):
    _, _, selected = fixture
    selected.unlink()
    result = run(fixture, "launch-dev.sh")
    assert result.returncode != 0
    assert "Install Pivan.pkg" in result.stderr


def test_bridge_payload_failure_is_not_false_success(fixture):
    result = run(fixture, "scripts/dev_bridge.sh", "dispatch", "not-json")
    assert result.returncode != 0
    assert not Path(fixture[1]["PAYLOAD"]).exists()


def test_version_probe_ignores_import_hooks_but_child_keeps_them(tmp_path):
    audit = tmp_path / "audit"
    audit.mkdir()
    log = tmp_path / "identity.jsonl"
    (audit / "sitecustomize.py").write_text(
        "import json, os, sys\n"
        "with open(os.environ['IDENTITY_LOG'], 'a') as log:\n"
        "    log.write(json.dumps(sys.argv) + '\\n')\n"
    )
    bin_dir = tmp_path / "contributor bin"
    bin_dir.mkdir()
    (bin_dir / "python3").symlink_to(sys.executable)
    env = {k: v for k, v in os.environ.items()
           if not k.startswith("PIVAN_") and k != "BASH_ENV"}
    env.update(PATH=f"{bin_dir}:{env['PATH']}", PYTHONPATH=str(audit), IDENTITY_LOG=str(log))
    script = '. "$1"; pivan_python -c "print(42)"'
    result = subprocess.run(["/bin/sh", "-ec", script, "probe", str(ROOT / "scripts/python_runtime.sh")],
                            env=env, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stderr
    assert result.stdout == "42\n"
    assert [json.loads(line) for line in log.read_text().splitlines()] == [["-c"]]


@pytest.mark.parametrize("workflow", ["ci.yaml", "nightly-macos-validation.yaml"])
def test_hosted_harness_uses_managed_python_and_test_dependency_pins(workflow):
    content = (ROOT / ".github/workflows" / workflow).read_text()
    if workflow == "ci.yaml":
        jobs = [content.split(f"  harness-batch-{batch}:", 1)[1].split("\n  #", 1)[0].split("\n  harness-", 1)[0]
                for batch in (1, 2)]
        commands = ["-p scripts.harness_test_batches tools/pivan-harness/tests -q -n 4"] * 2
    else:
        jobs = content.split("\n  macos-validation:\n", 1)[1].split("\n  macos-rust:\n", 1)
        commands = ["scripts/nightly_macos_selection.py python", 'scripts/nightly_macos_selection.py rust "$RUST_TEST_BINARY"']
    for job, command in zip(jobs, commands, strict=True):
        assert 'uses: actions/setup-python@v6\n        with:\n          python-version: "3.12"' in job
        assert "install --only-binary=:all: --no-deps -r installer/pivan-python-requirements.txt" in job
        assert command in job
    assert "pip install pytest" not in content


@pytest.mark.parametrize(("package", "version"), [("pytest-xdist", "3.9.0"), ("execnet", "2.1.2")])
def test_installer_pins_parallel_test_runtime(package, version):
    requirements = (ROOT / "installer/pivan-python-requirements.txt").read_text()
    pins = [line.partition("#")[0].partition("==") for line in requirements.splitlines()]
    actual = [value.strip() for name, separator, value in pins if separator and name.strip() == package]
    assert actual == [version]


def test_standalone_contributor_bridge(fixture):
    _, env, _ = fixture
    del env["PIVAN_HARNESS_PYTHON"]
    executable(Path(env["HOME"]) / "bin/python3", f'exec {shlex.quote(sys.executable)} "$@"\n')
    result = run(fixture, "scripts/dev_bridge.sh", "get-state")
    assert result.returncode == 0, result.stderr
