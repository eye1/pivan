import json

import pytest

from llm_turn_rules import CHECKS, DELIVERY, IMPLEMENTATION, SMOKE, call_phase, render, summarize
from llm_turn_session import MAX_LINE_BYTES, SessionUnavailable, assistant_rows


def turn(*calls, content=None):
    parts = content if content is not None else [{"type": "toolCall", "name": name, "arguments": arguments} for name, arguments in calls]
    return {"type": "message", "message": {"role": "assistant", "content": parts}}


def bash(command):
    return ("bash", {"command": command})


@pytest.mark.parametrize(("name", "arguments", "phase"), [
    pytest.param("read", {"path": "/work/a.py"}, IMPLEMENTATION, id="read"),
    pytest.param("edit", {"path": "/work/a.py"}, IMPLEMENTATION, id="edit"),
    pytest.param("write", {"path": "/work/a.py"}, IMPLEMENTATION, id="write"),
    pytest.param("read", {"path": "/tmp/shot.PNG"}, SMOKE, id="screenshot-read"),
    pytest.param("bash", {"command": "rg -n friction docs"}, IMPLEMENTATION, id="search"),
    pytest.param("bash", {"command": "cd /w && python3 -m pytest tests -q"}, CHECKS, id="pytest"),
    pytest.param("bash", {"command": "FOO=1 npm test -- src/a.test.ts"}, CHECKS, id="env-npm-test"),
    pytest.param("bash", {"command": "npm exec -- prettier --write a.ts"}, CHECKS, id="npm-exec-prettier"),
    pytest.param("bash", {"command": "python3 scripts/check_harness_layers.py"}, CHECKS, id="guard-script"),
    pytest.param("bash", {"command": "pivan-harness checklist verify x/checklist.md"}, CHECKS, id="checklist-verify"),
    pytest.param("bash", {"command": "git diff --check"}, CHECKS, id="diff-check"),
    pytest.param("bash", {"command": "bash scripts/launch_dev_smoke.sh demo-open"}, SMOKE, id="smoke-launcher"),
    pytest.param("bash", {"command": "pivan-harness smoke-evidence --task T1"}, SMOKE, id="smoke-evidence"),
    pytest.param("bash", {"command": "git status --short"}, DELIVERY, id="git"),
    pytest.param("bash", {"command": "gh pr view 1"}, DELIVERY, id="gh"),
    pytest.param("bash", {"command": "pivan-harness task-ci-wait --pr 1"}, DELIVERY, id="harness-ci"),
    pytest.param("bash", {"command": "pivan-harness trace append t --stdin <<'T'\nsmoke pytest\nT"}, DELIVERY, id="heredoc-body-ignored"),
    pytest.param("bash", {"command": "git add . && pytest -q"}, CHECKS, id="mixed-prefers-checks"),
    pytest.param("bash", {"command": "pytest -q; bash launch_dev_smoke.sh"}, SMOKE, id="mixed-prefers-smoke"),
    pytest.param("bash", {"command": "rg -n 'git push|pytest -q|pivan-harness task-pr' docs"}, IMPLEMENTATION, id="pipes-inside-quotes"),
    pytest.param("bash", {"command": "echo \"a;b\" && python3 -m pytest -q"}, CHECKS, id="separator-inside-double-quotes"),
    pytest.param("bash", {"command": "cat f | rg x"}, IMPLEMENTATION, id="plain-pipe"),
    pytest.param("bash", {"command": "rg x | git apply"}, DELIVERY, id="pipe-into-git"),
    pytest.param("bash", {"command": 7}, IMPLEMENTATION, id="non-string-command"),
    pytest.param("bash", None, IMPLEMENTATION, id="no-arguments"),
    pytest.param("unknown", {"command": "pytest"}, IMPLEMENTATION, id="unknown-tool"),
])
def test_call_phase(name, arguments, phase):
    assert call_phase(name, arguments) == phase


def test_mixed_session_counts_every_phase_and_assigns_no_tool_turns_to_the_current_phase():
    rows = [
        turn(("read", {"path": "/a"})),
        turn(content=[{"type": "text", "text": "thinking aloud"}]),
        turn(bash("pytest -q")),
        turn(content=[{"type": "text", "text": "tests passed"}]),
        turn(bash("bash scripts/launch_dev_smoke.sh")),
        turn(bash("git push")),
        turn(content=[]),
        {"type": "message", "message": {"role": "user", "content": []}},
        {"type": "custom"},
    ]
    counts = summarize(rows)
    assert counts == {"Implementation": 2, "Checks": 2, "Smoke": 1, "CI and delivery": 2}
    assert render(counts) == "LLM turns: 7 — Implementation 2 · Checks 2 · Smoke 1 · CI and delivery 2"


def test_leading_no_tool_turn_takes_the_first_classified_phase():
    assert summarize([turn(content=[]), turn(bash("git status"))]) == {
        "Implementation": 0, "Checks": 0, "Smoke": 0, "CI and delivery": 2}


@pytest.mark.parametrize("rows", [[], [{"type": "message", "message": {"role": "user"}}], [{"type": "custom"}]])
def test_no_assistant_turn_is_unavailable(rows):
    assert summarize(rows) is None
    assert render(None) == "LLM turns: unavailable"


def write(path, *lines):
    path.write_bytes(b"".join(lines))
    return str(path)


def line(row):
    return json.dumps(row).encode() + b"\n"


def test_session_reader_returns_assistant_rows_only(tmp_path):
    path = write(tmp_path / "s.jsonl", line({"type": "session"}), line(turn(bash("pytest"))),
                 line({"type": "message", "message": {"role": "user", "content": "x"}}))
    assert [row["message"]["role"] for row in assistant_rows(path)] == ["assistant"]


def test_session_reader_ignores_a_partial_last_line(tmp_path):
    path = write(tmp_path / "s.jsonl", line(turn(bash("pytest"))), b'{"type":"message","message":{"role":"assistant","con')
    assert len(list(assistant_rows(path))) == 1


def test_session_reader_refuses_a_malformed_complete_line(tmp_path):
    path = write(tmp_path / "s.jsonl", line(turn(bash("pytest"))), b'{"message":{"role":"assistant"} broken\n')
    with pytest.raises(SessionUnavailable):
        list(assistant_rows(path))


def test_session_reader_skips_oversize_non_assistant_lines_but_refuses_oversize_assistant_lines(tmp_path):
    big = b'{"type":"custom","data":"' + b"x" * (MAX_LINE_BYTES + 10) + b'"}\n'
    path = write(tmp_path / "s.jsonl", big, line(turn(bash("pytest"))))
    assert len(list(assistant_rows(path))) == 1
    huge = b'{"type":"message","message":{"role":"assistant","content":"' + b"x" * (MAX_LINE_BYTES + 10) + b'"}}\n'
    with pytest.raises(SessionUnavailable):
        list(assistant_rows(write(tmp_path / "h.jsonl", huge)))


def test_session_reader_refuses_a_file_over_the_bound(tmp_path, monkeypatch):
    path = write(tmp_path / "s.jsonl", line(turn(bash("pytest"))))
    monkeypatch.setattr("llm_turn_session.MAX_FILE_BYTES", 10)
    with pytest.raises(SessionUnavailable):
        list(assistant_rows(path))


@pytest.mark.parametrize("path", [None, 5, "relative.jsonl", "/nonexistent/s.jsonl", "/tmp/not-jsonl.txt"])
def test_session_reader_refuses_unusable_paths(path):
    with pytest.raises(SessionUnavailable):
        list(assistant_rows(path))


def test_session_reader_refuses_symlinks_and_directories(tmp_path):
    real = tmp_path / "real.jsonl"
    real.write_bytes(line(turn(bash("pytest"))))
    link = tmp_path / "link.jsonl"
    link.symlink_to(real)
    directory = tmp_path / "dir.jsonl"
    directory.mkdir()
    for path in (link, directory):
        with pytest.raises(SessionUnavailable):
            list(assistant_rows(str(path)))
