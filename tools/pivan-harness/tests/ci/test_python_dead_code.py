import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[4]
CHECK = ROOT / "scripts/check_python_dead_code.py"
spec = importlib.util.spec_from_file_location("python_dead_code_check", CHECK)
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


@pytest.fixture
def repo(tmp_path):
    try:
        check.scanner()
    except check.CheckError as unavailable:
        if os.environ.get("CI") == "true":
            raise
        pytest.skip(f"pinned scanner unavailable locally; hosted CI installs it: {unavailable}")
    root = tmp_path / "checkout with spaces"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    (root / "scripts").mkdir()
    (root / check.CONFIG).write_text(json.dumps({"schemaVersion": 1, "entries": []}))
    return root


def put(repo, path, source):
    target = repo / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(source)
    return target


def invoke(repo, *args):
    return subprocess.run([sys.executable, str(CHECK), "--root", str(repo), *args],
                          capture_output=True, text=True)


def candidate_report(repo):
    result = invoke(repo, "--candidates")
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def findings(repo):
    return {(entry["path"], entry["kind"], entry["symbol"]) for entry in candidate_report(repo)["entries"]}


def accept(repo, disposition="debt"):
    config = candidate_report(repo)
    for entry in config["entries"]:
        entry.update(disposition=disposition, reason="Fixture review: exact intentional candidate.")
    (repo / check.CONFIG).write_text(json.dumps(config))
    return config


def test_test_only_calls_aliases_and_imports_are_not_production_usage(repo):
    put(repo, "helper.py", "def uniquely_test_consumed():\n    return 42\n")
    put(repo, "tests/test_helper.py", "from helper import uniquely_test_consumed as alias\nalias()\n")
    put(repo, "tests/support.py", "from helper import uniquely_test_consumed\nuniquely_test_consumed()\n")
    result = invoke(repo)
    assert result.returncode == 3, result.stderr
    assert findings(repo) == {("helper.py", "function", "uniquely_test_consumed")}
    paths, excluded = check.inventory(repo)
    assert paths == ["helper.py"]
    assert set(excluded) == {"tests/test_helper.py", "tests/support.py"}
    put(repo, "caller.py", "from helper import uniquely_test_consumed\nprint(uniquely_test_consumed())\n")
    result = invoke(repo)
    assert result.returncode == 0, result.stderr
    assert not findings(repo)


def test_unused_class_and_function_are_reported_without_execution(repo):
    marker = repo / "executed"
    put(repo, "unused.py", f"raise RuntimeError('must not execute')\nopen({str(marker)!r}, 'w')\n"
                          "class UnusedClass:\n    pass\ndef unused_function():\n    return 1\n")
    result = invoke(repo)
    assert result.returncode == 3
    assert {("unused.py", "class", "UnusedClass"), ("unused.py", "function", "unused_function")} <= findings(repo)
    assert not marker.exists()


@pytest.mark.parametrize("disposition", ["debt", "dynamic"])
def test_exact_disposition_never_accepts_same_named_new_finding(repo, disposition):
    put(repo, "old.py", "def same_name():\n    return 1\n")
    accept(repo, disposition)
    assert invoke(repo).returncode == 0
    put(repo, "new.py", "def same_name():\n    return 1\n")
    result = invoke(repo)
    assert result.returncode == 3
    assert findings(repo) == {("old.py", "function", "same_name"), ("new.py", "function", "same_name")}


def test_changed_baseline_and_now_used_finding_are_stale(repo):
    put(repo, "source.py", "def stale_helper():\n    return 1\n")
    (accepted,) = accept(repo)["entries"]
    put(repo, "source.py", "def stale_helper():\n    return 2\n")
    result = invoke(repo)
    assert result.returncode == 3
    (current,) = candidate_report(repo)["entries"]
    assert current["symbol"] == accepted["symbol"] == "stale_helper"
    assert check.identity(current) != check.identity(accepted)
    put(repo, "source.py", "def stale_helper():\n    return 1\nstale_helper()\n")
    assert invoke(repo).returncode == 3
    assert not findings(repo)


def test_cross_module_name_use_requires_stale_disposition_maintenance(repo):
    original = "def discover():\n    return 1\n"
    put(repo, "old.py", original)
    config = accept(repo)
    assert len(config["entries"]) == 1
    assert config["entries"][0]["path"] == "old.py"
    assert invoke(repo).returncode == 0

    put(repo, "new.py", "def discover():\n    return 2\n")
    put(repo, "caller.py", "import new\nprint(new.discover())\n")
    result = invoke(repo)
    assert result.returncode == 3, result.stderr
    assert not findings(repo)
    assert (repo / "old.py").read_text() == original

    config["entries"].clear()
    (repo / check.CONFIG).write_text(json.dumps(config))
    result = invoke(repo)
    assert result.returncode == 0, result.stderr

    put(repo, "caller.py", "print('no production discover call')\n")
    result = invoke(repo)
    assert result.returncode == 3, result.stderr
    assert findings(repo) == {("old.py", "function", "discover"), ("new.py", "function", "discover")}


def test_unrelated_line_movement_retains_content_identity(repo):
    put(repo, "source.py", "def stable_helper():\n    return 1\n")
    accept(repo)
    put(repo, "source.py", "# unrelated introduction\n\ndef stable_helper():\n    return 1\n")
    assert invoke(repo).returncode == 0


@pytest.mark.parametrize("operation", ["delete", "rename"])
def test_removed_or_renamed_baseline_requires_maintenance(repo, operation):
    path = put(repo, "old.py", "def old_helper():\n    return 1\n")
    accept(repo)
    if operation == "rename":
        path.rename(repo / "new.py")
    else:
        path.unlink()
    put(repo, "keep.py", "print('nonempty inventory')\n")
    result = invoke(repo)
    assert result.returncode != 0 and "old.py" in result.stderr + result.stdout


def test_worktree_additions_and_staged_deletions(repo):
    path = put(repo, "source.py", "print('live')\n")
    subprocess.run(["git", "-C", str(repo), "add", "source.py"], check=True)
    assert invoke(repo).returncode == 0
    path.unlink()
    put(repo, "new.py", "def newly_unused():\n    return 1\n")
    assert invoke(repo).returncode == 1
    subprocess.run(["git", "-C", str(repo), "add", "-u"], check=True)
    assert invoke(repo).returncode == 3
    assert findings(repo) == {("new.py", "function", "newly_unused")}


def test_test_fixtures_are_excluded_but_live_pytest_plugin_is_not(repo):
    for path in ["conftest.py", "src-tauri/test-fixtures/driver.py", "fixtures/support.py"]:
        put(repo, path, "this is not valid Python and must not be parsed")
    put(repo, "scripts/plugin.py", "def pytest_addoption(parser):\n    parser.addoption('--sample')\n")
    assert invoke(repo).returncode == 3
    assert findings(repo) == {("scripts/plugin.py", "function", "pytest_addoption")}
    accept(repo, "dynamic")
    assert invoke(repo).returncode == 0


def test_dynamic_string_registration_remains_exact_exception(repo):
    put(repo, "plugin.py", "def dynamic_callback():\n    return 1\nregistry = {'handler': 'dynamic_callback'}\nprint(registry)\n")
    assert invoke(repo).returncode == 3
    accept(repo, "dynamic")
    assert invoke(repo).returncode == 0
    put(repo, "second.py", "def other_callback():\n    return 1\n")
    assert invoke(repo).returncode == 3


def test_duplicate_symbols_are_ambiguous_but_lexical_owners_are_distinct(repo):
    put(repo, "duplicate.py", "def repeated():\n    return 1\ndef repeated():\n    return 1\n")
    result = invoke(repo)
    assert result.returncode == 1 and "ambiguous duplicate" in result.stderr
    put(repo, "duplicate.py", "class First:\n    def repeated(self):\n        return 1\n"
                              "class Second:\n    def repeated(self):\n        return 1\n")
    result = invoke(repo, "--candidates")
    assert result.returncode == 0, result.stderr
    symbols = [entry['symbol'] for entry in json.loads(result.stdout)['entries']]
    assert "First.repeated" in symbols and "Second.repeated" in symbols


@pytest.mark.parametrize("value", ["{broken", '{"schemaVersion":1,"schemaVersion":1,"entries":[]}',
                                   '{"schemaVersion":true,"entries":[]}',
                                   '{"schemaVersion":1,"entries":[{}]}'])
def test_malformed_config_fails(repo, value):
    put(repo, "source.py", "print('live')\n")
    (repo / check.CONFIG).write_text(value)
    result = invoke(repo)
    assert result.returncode == 1
    assert result.stdout == ""


def test_duplicate_disposition_fails(repo):
    put(repo, "source.py", "def duplicate_entry():\n    return 1\n")
    config = accept(repo)
    config['entries'] *= 2
    (repo / check.CONFIG).write_text(json.dumps(config))
    result = invoke(repo)
    assert result.returncode == 1 and "duplicate disposition" in result.stderr


def test_review_candidates_are_not_acceptance(repo):
    put(repo, "source.py", "def review_me():\n    return 1\n")
    result = invoke(repo, "--candidates")
    assert result.returncode == 0
    assert json.loads((repo / check.CONFIG).read_text())['entries'] == []
    (repo / check.CONFIG).write_text(result.stdout)
    assert invoke(repo).returncode == 1


@pytest.mark.parametrize("source", ["def invalid(:", "x = '\x00'", "# coding: ascii\ntext = 'é'\n"])
def test_parse_and_encoding_errors_refuse(repo, source):
    put(repo, "bad.py", source)
    result = invoke(repo)
    assert result.returncode == 1
    assert result.stdout == ""


def test_empty_inventory_and_git_failure_refuse(repo):
    assert invoke(repo).returncode == 1
    put(repo, "nested/source.py", "print('live')\n")
    result = invoke(repo / "nested")
    assert result.returncode == 1 and "exact Git checkout root" in result.stderr
    result = invoke(repo.parent)
    assert result.returncode == 1 and "Git discovery failed" in result.stderr


def test_symlink_inputs_and_parent_aliases_refuse(repo, tmp_path):
    outside = put(tmp_path, "outside/source.py", "print('outside')\n")
    (repo / "alias.py").symlink_to(outside)
    result = invoke(repo)
    assert result.returncode == 1 and "symlink" in result.stderr
    (repo / "alias.py").unlink()
    (repo / "alias").symlink_to(outside.parent, target_is_directory=True)
    with pytest.raises(check.CheckError, match="symlink"):
        check.regular_path(repo, "alias/source.py")


@pytest.mark.parametrize("kind,actions", [
    ("missing-tool", ("installer/pivan-python-requirements.txt", "scripts/python-dead-code-requirements.txt",
                      "PIVAN_HARNESS_PYTHON", "env -u BASH_ENV", "docs/contributor-setup.md#prepare-a-checkout")),
    ("wrong-version", ("expected 2.16",)),
    ("unstaged-deletion", ("stage intentional deletions",)),
])
def test_operator_wording(repo, monkeypatch, kind, actions):
    if kind == "unstaged-deletion":
        path = put(repo, "source.py", "print('live')\n")
        subprocess.run(["git", "-C", str(repo), "add", path.name], check=True)
        path.unlink()
        result = invoke(repo)
        assert result.returncode == 1
        message = result.stderr
    else:
        if kind == "missing-tool":
            monkeypatch.setitem(sys.modules, "vulture", None)
        else:
            import vulture
            monkeypatch.setattr(vulture, "__version__", "0.0")
        with pytest.raises(check.CheckError) as refusal:
            check.scanner()
        message = str(refusal.value)
    assert all(action in message for action in actions)


def test_read_failure_refuses_not_clean(repo, monkeypatch):
    put(repo, "live.py", "print('live')\n")
    def refuse(_path):
        raise PermissionError("fixture denied source read")
    monkeypatch.setattr(check.tokenize, "open", refuse)
    with pytest.raises(PermissionError, match="denied source read"):
        tool, _version = check.scanner()
        check.analyze(repo, tool, ["live.py"])
