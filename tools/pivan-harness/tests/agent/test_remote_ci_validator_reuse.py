"""Implementation reuse must never reuse record truth or validation outcomes."""
import importlib.machinery
import json
from contextlib import contextmanager
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

import pytest

import test_rh_kanban_remote_ci as remote
import branch_health
from branch_health_provider import Provider

mod = remote.mod
RUNTIME = remote.HARNESS_ROOT / "runtime"
NOW = "2026-10-10T16:30:00Z"


@contextmanager
def count_validator():
    counts = {"loads": 0, "validations": 0}
    execute = importlib.machinery.SourceFileLoader.exec_module

    def instrument(loader, module):
        execute(loader, module)
        if Path(loader.path).name == "rh-kanban-json-validate.py":
            counts["loads"] += 1
            validate = module.validate

            def counted(*args, **kwargs):
                counts["validations"] += 1
                assert kwargs["profile"] == "active"
                return validate(*args, **kwargs)
            module.validate = counted

    with patch.object(importlib.machinery.SourceFileLoader, "exec_module", instrument):
        yield counts


@pytest.fixture(autouse=True)
def cold_validator(monkeypatch):
    monkeypatch.setattr(mod, "_VALIDATOR_CACHE", None, raising=False)
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(RUNTIME))


def test_explicit_registration_reuses_code_but_always_validates_fresh_records(tmp_path):
    helper = remote.RemoteCiRegistrationTests()
    task = helper.make_task(tmp_path, hosted_gate=True)
    path = task / "kanban.json"
    request = helper.make_base_request(task)
    with count_validator() as counts, patch.object(mod, "_gh_json", side_effect=AssertionError("unexpected provider query")):
        assert mod.upsert_request(path, request)["changed"]
        first = counts["validations"]
        assert not mod.upsert_request(path, request)["changed"]
        assert counts["validations"] > first
        metadata = json.loads(path.read_text())
        metadata["returnCount"] = "bad"
        path.write_text(json.dumps(metadata))
        before = path.read_bytes()
        with pytest.raises(ValueError, match="returnCount"):
            mod.upsert_request(path, request)
        assert path.read_bytes() == before
    assert counts["loads"] == 1


def test_routine_branch_observation_does_not_load_archival_task_validators(tmp_path):
    task = remote.RemoteCiRegistrationTests().make_task(tmp_path)
    path = task / "kanban.json"
    path.write_text(json.dumps({**remote.canonical(), "returnCount": "bad"}))
    before = path.read_bytes()
    with patch.object(mod, "load_validator", side_effect=AssertionError("archival validator traversal")):
        result = branch_health.observe(tmp_path, provider=Provider(lambda _: pytest.fail("no enrolled repository")), now=NOW)
    assert result["summary"]["enrolledRepositories"] == 0
    assert path.read_bytes() == before


def test_runtime_identity_is_canonical_bounded_and_resets_dependent_state(tmp_path, monkeypatch):
    roots = [tmp_path / "a", tmp_path / "b"]
    for root in roots:
        agent = root / "agent"
        agent.mkdir(parents=True)
        (agent / "rh-kanban-json-validate.py").write_bytes((RUNTIME / "agent/rh-kanban-json-validate.py").read_bytes())
        (agent / "rh-kanban-terminal-state.py").write_text(f"identity = {root.name!r}\n")
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(roots[0]))
    first = mod.load_validator()
    assert first.terminal_state_module().identity == "a"
    alias = tmp_path / "alias"
    alias.symlink_to(roots[0], target_is_directory=True)
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(alias))
    assert mod.load_validator() is first
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(roots[1]))
    second = mod.load_validator()
    assert second is not first
    assert second.terminal_state_module().identity == "b"
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(roots[0]))
    again = mod.load_validator()
    assert again is not first  # Single entry, not an unbounded root registry.
    assert again._terminal_state_module is None
    assert again.terminal_state_module().identity == "a"
    # Sharing just the validator file does not mean sharing its dependent runtime.
    linked = tmp_path / "linked/agent"
    linked.mkdir(parents=True)
    (linked / "rh-kanban-json-validate.py").symlink_to(roots[0] / "agent/rh-kanban-json-validate.py")
    (linked / "rh-kanban-terminal-state.py").write_text("identity = 'linked runtime'\n")
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(linked.parent))
    selected = mod.load_validator()
    assert selected is not again
    assert selected.terminal_state_module().identity == "linked runtime"


def test_missing_spec_remains_diagnostic_and_retryable():
    with patch.object(mod.importlib.util, "spec_from_file_location", return_value=None):
        with pytest.raises(SystemExit, match="could not load validator"):
            mod.load_validator()
    assert mod.load_validator().SCHEMA_VERSION == 1


def test_failed_load_is_not_cached_and_recovers(tmp_path, monkeypatch):
    good = mod.load_validator()
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(tmp_path))
    with pytest.raises(FileNotFoundError):
        mod.load_validator()
    agent = tmp_path / "agent"
    agent.mkdir()
    validator = agent / "rh-kanban-json-validate.py"
    validator.write_text("raise RuntimeError('broken validator import')\n")
    for _ in range(2):
        with pytest.raises(RuntimeError, match="broken validator import"):
            mod.load_validator()
        assert sys.modules[good.__name__] is good
        assert mod._VALIDATOR_CACHE is None
    validator.write_text("identity = 'recovered implementation'\n")
    loaded = mod.load_validator()
    assert loaded is not good and loaded.identity == "recovered implementation"
    assert mod.load_validator() is loaded


def test_fresh_process_starts_cold():
    code = f"""
import importlib.util, sys
spec = importlib.util.spec_from_file_location('observer', {str(RUNTIME / 'agent/rh-kanban-remote-ci.py')!r})
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
assert m._VALIDATOR_CACHE is None
assert m.load_validator() is m.load_validator()
print('fresh process: one reusable implementation')
"""
    for _ in range(2):
        result = subprocess.run([sys.executable, "-c", code], text=True, capture_output=True, check=True)
        assert result.stdout.strip() == "fresh process: one reusable implementation"
