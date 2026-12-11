from pathlib import Path

from harness_kit import load_module
from task_stub_publication import TaskStubPublication
from task_stub_rules import StubError

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


@pytest.mark.parametrize("command", ["task", "epic"])
@pytest.mark.parametrize("key", ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"])
def test_redirected_git_is_refused_before_publication_observation(monkeypatch, command, key):
    if command == "task":
        publisher, error = TaskStubPublication(Path("/fixture"), AGENT.parent), StubError
    else:
        publisher = load_module(AGENT / "rh-create-epic.py", "publication_environment_fixture")
        error = publisher.EpicError
    monkeypatch.setenv(key, "/not-selected")

    def unexpected_git(*args, **kwargs):
        pytest.fail("redirected publication must refuse before Git observation/mutation")

    monkeypatch.setattr(publisher, "run", unexpected_git)
    with pytest.raises(error, match="Unset " + key):
        publisher.ensure_on_main()
