from remote_ci_receipt_compat import RecordRefusal
import remote_ci_registration as registration
import json
import subprocess
import sys
from unittest.mock import patch

import pytest

import remote_ci_fixture as remote
import branch_health
from branch_health_provider import Provider
import remote_ci_observation as observation

RUNTIME = remote.HARNESS_ROOT / "runtime"


@pytest.fixture(autouse=True)
def selected_runtime(monkeypatch):
    monkeypatch.setattr(registration, "_VALIDATOR_CACHE", None)
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(RUNTIME))


def test_explicit_registration_validates_each_record_again(tmp_path, monkeypatch):
    helper = remote
    task = helper.make_task(tmp_path, hosted_gate=True)
    path, request = task / "kanban.json", helper.make_base_request(task)
    validate = registration.validate_schema
    calls = []

    def checked(data, *, profile):
        calls.append(profile)
        return validate(data, profile=profile)

    monkeypatch.setattr(registration, "validate_schema", checked)
    with patch.object(observation, "_gh_json", side_effect=AssertionError("unexpected provider query")):
        assert registration.upsert_request(path, request)["changed"]
        first = len(calls)
        assert first > 0
        assert not registration.upsert_request(path, request)["changed"]
        assert len(calls) > first and set(calls) == {"active"}
        metadata = json.loads(path.read_text())
        metadata["returnCount"] = "bad"
        path.write_text(json.dumps(metadata))
        before = path.read_bytes()
        prior_calls = len(calls)
        with pytest.raises(ValueError):
            registration.upsert_request(path, request)
        assert path.read_bytes() == before
        assert calls[prior_calls:] == ["active"]


def test_routine_observation_never_validates_archival_tasks(tmp_path, monkeypatch):
    task = remote.make_task(tmp_path)
    path = task / "kanban.json"
    path.write_text(json.dumps({**remote.canonical(), "returnCount": "bad"}))
    before = path.read_bytes()
    monkeypatch.setattr(registration, "selected_validator", lambda: pytest.fail("archival validation"))
    result = branch_health.observe(tmp_path, provider=Provider(lambda _: pytest.fail("no enrolled repository")),
                                  now="2026-10-10T16:30:00Z")
    assert result["summary"]["enrolledRepositories"] == 0
    assert path.read_bytes() == before


def copy_rule(root, marker):
    file = root / "agent/kanban_schema.py"
    file.parent.mkdir(parents=True)
    file.write_text(f"def validate(data, **options):\n    return {marker!r}, data\n")
    return file


def test_runtime_selection_uses_the_canonical_root_and_current_copy(tmp_path, monkeypatch):
    a, b = tmp_path / "a", tmp_path / "b"
    rule = copy_rule(a, "a")
    copy_rule(b, "b")
    alias = tmp_path / "alias"
    alias.symlink_to(a, target_is_directory=True)
    linked = tmp_path / "linked/agent/kanban_schema.py"
    linked.parent.mkdir(parents=True)
    linked.symlink_to(rule)
    identities = []
    for i, (root, marker) in enumerate(((a, "a"), (alias, "a"), (b, "b"), (a, "a"), (linked.parent.parent, "a"))):
        monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(root))
        validate = registration.selected_validator()
        assert validate({"record": i}) == (marker, {"record": i})
        identities.append(validate)
    first, alias, second, again, linked = identities
    assert first is alias and first is not second and first is not again and linked is not again


def test_missing_or_failed_selected_copy_cannot_fall_back(tmp_path, monkeypatch):
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(tmp_path))
    with patch.object(registration.importlib.util, "spec_from_file_location", return_value=None) as loader:
        with pytest.raises(RecordRefusal):
            registration.selected_validator()
    assert loader.call_count == 1
    assert loader.call_args.args[1] == tmp_path / "agent/kanban_schema.py"
    with pytest.raises(FileNotFoundError):
        registration.selected_validator()
    root = tmp_path / "good"
    copy_rule(root, "good")
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(root))
    first = registration.selected_validator()
    module_name = first.func.__module__
    previous = sys.modules[module_name]
    path = tmp_path / "agent/kanban_schema.py"
    path.parent.mkdir()
    path.write_text("raise RuntimeError(73)\n")
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(tmp_path))
    for _ in range(2):
        with pytest.raises(RuntimeError) as failure:
            registration.selected_validator()
        assert failure.value.args == (73,)
        assert sys.modules[module_name] is previous and registration._VALIDATOR_CACHE is None
    path.write_text("def validate(data, **kwargs):\n    return 'recovered'\n")
    recovered = registration.selected_validator()
    assert recovered({}) == "recovered" and registration.selected_validator() is recovered


def test_fresh_process_validates_from_its_selected_runtime(tmp_path, monkeypatch):
    copy_rule(tmp_path, "external")
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(tmp_path))
    code = """
import sys
sys.path.insert(0, sys.argv[1])
from remote_ci_registration import selected_validator
assert selected_validator()({'record': 1}) == ('external', {'record': 1})
"""
    subprocess.run([sys.executable, "-c", code, str(RUNTIME / "agent")], check=True)
