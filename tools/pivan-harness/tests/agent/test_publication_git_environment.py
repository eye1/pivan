from harness_kit import AGENT
from epic_creation import EpicPublication
from epic_creation_rules import EpicError
from task_stub_publication import TaskStubPublication
from task_stub_rules import StubError

import pytest


@pytest.mark.parametrize("command", ["task", "epic"])
@pytest.mark.parametrize("key", ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"])
def test_redirected_git_is_refused_before_publication_observation(tmp_path, monkeypatch, command, key):
    workspace = tmp_path / "not inspected"
    if command == "task":
        publisher, error = TaskStubPublication(workspace, AGENT.parent), StubError
    else:
        publisher, error = EpicPublication(workspace), EpicError
    monkeypatch.setenv(key, "/not-selected")

    def unexpected_git(*args, **kwargs):
        pytest.fail("redirected publication must refuse before Git observation/mutation")

    monkeypatch.setattr(publisher, "run", unexpected_git)
    with pytest.raises(error, match="Unset " + key):
        publisher.ensure_on_main()
