"""Publication target safety survives removal of overlap-only admission."""
import importlib.util
from pathlib import Path
import sys

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


@pytest.mark.parametrize("filename,error_type", [
    ("rh-create-task-stub.py", "StubError"),
    ("rh-create-epic.py", "EpicError"),
])
@pytest.mark.parametrize("key", ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"])
def test_redirected_git_is_refused_before_publication_observation(monkeypatch, filename, error_type, key):
    spec = importlib.util.spec_from_file_location("publication_environment_fixture", AGENT / filename)
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)
    monkeypatch.setenv(key, "/not-selected")

    def unexpected_git(*args, **kwargs):
        pytest.fail("redirected publication must refuse before Git observation/mutation")

    monkeypatch.setattr(module, "run", unexpected_git)
    with pytest.raises(getattr(module, error_type), match="Unset " + key):
        module.ensure_on_main()
