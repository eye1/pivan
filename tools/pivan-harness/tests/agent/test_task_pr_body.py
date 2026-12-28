import pytest
from checklist_goal import task_brief
from task_pr_body import compose

IDENTITY = ("T0961", "task-pr")
REFERENCE = "Task: T0961 — task-pr"


@pytest.mark.parametrize("body, expected, disposition", [
    pytest.param("", f"{REFERENCE}\n", "added", id="empty-file"),
    pytest.param("Text\n", f"Text\n\n{REFERENCE}\n", "added", id="paragraph"),
    pytest.param("Text\r\n\r\n", f"Text\r\n\r\n{REFERENCE}\r\n", "added", id="crlf"),
    pytest.param(f"Text mentions {REFERENCE} in prose.",
                 f"Text mentions {REFERENCE} in prose.\n\n{REFERENCE}\n", "added", id="inline-prose"),
    pytest.param(f"```md\n{REFERENCE}\n```", f"```md\n{REFERENCE}\n```\n\n{REFERENCE}\n", "added", id="example"),
    pytest.param(f"> {REFERENCE}", f"> {REFERENCE}\n\n{REFERENCE}\n", "added", id="quote"),
    pytest.param(f"Text\n\n{REFERENCE}\n", f"Text\n\n{REFERENCE}\n", "present", id="already-present"),
    pytest.param("Task: T0961 - task-pr", "Task: T0961 - task-pr", "present", id="alternate-dash"),
    pytest.param("Task: T0961 — other-slug", "Task: T0961 — other-slug", "conflict", id="stale-slug"),
    pytest.param(f"{REFERENCE}\n\nTask: T0962 — other", f"{REFERENCE}\n\nTask: T0962 — other", "conflict", id="competing"),
])
def test_reference_composition(body, expected, disposition):
    assert compose("", body, IDENTITY) == (expected, disposition)


@pytest.mark.parametrize("checklist, brief", [
    pytest.param("## Goal\n\nShow the [task brief](plan.md)\non each PR.\n## Phases\n", "Show the task brief on each PR.", id="links-and-lines"),
    pytest.param("## Phases\n\n- [ ] Step.\n", None, id="no-goal"),
    pytest.param("## Goal\n\n## Phases\n", None, id="empty-goal"),
    pytest.param("**Task creation state:** creating\n\n## Goal\n\nA real brief.", None, id="not-finalized"),
    pytest.param("## Goal\n\nTask stub for `task-pr`. Expand this.", None, id="stub-goal"),
])
def test_goal_controls_brief_not_reference(checklist, brief):
    assert task_brief(checklist) == brief
    expected = f"{brief}\n\n" if brief else ""
    assert compose(brief or "", "Body", IDENTITY) == (f"{expected}Body\n\n{REFERENCE}\n", "added")


def test_existing_brief_is_not_added_twice():
    body = "Task brief.\n\nWorker body."
    assert compose("Task brief.", body, IDENTITY) == (f"{body}\n\n{REFERENCE}\n", "added")
