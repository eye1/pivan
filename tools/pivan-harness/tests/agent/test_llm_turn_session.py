import json

import pytest

import llm_turn_session
from llm_turn_session import count_assistant_turns, render


def line(role, kind="message"):
    return json.dumps({"type": kind, "message": {"role": role, "content": []}}).encode() + b"\n"


def write(path, *chunks):
    path.write_bytes(b"".join(chunks))
    return str(path)


def test_counts_only_assistant_messages(tmp_path):
    path = write(tmp_path / "s.jsonl", line("user"), line("assistant"), line("toolResult"), line("assistant"),
                 line("assistant", kind="custom"), b'{"type":"session"}\n')
    assert count_assistant_turns(path) == 2


def test_ignores_a_partial_last_line_of_a_live_file(tmp_path):
    path = write(tmp_path / "s.jsonl", line("assistant"), b'{"type":"message","message":{"role":"assistant","con')
    assert count_assistant_turns(path) == 1


def test_an_empty_session_has_zero_turns(tmp_path):
    assert count_assistant_turns(write(tmp_path / "s.jsonl")) == 0


def test_file_over_the_bound_is_unavailable(tmp_path, monkeypatch):
    path = write(tmp_path / "s.jsonl", line("assistant"))
    monkeypatch.setattr(llm_turn_session, "MAX_FILE_BYTES", 10)
    assert count_assistant_turns(path) is None


@pytest.mark.parametrize("path", [None, 5, "relative.jsonl", "/nonexistent/s.jsonl", "/tmp/not-jsonl.txt"])
def test_unusable_paths_are_unavailable(path):
    assert count_assistant_turns(path) is None


def test_symlinks_and_directories_are_unavailable(tmp_path):
    real = tmp_path / "real.jsonl"
    real.write_bytes(line("assistant"))
    link = tmp_path / "link.jsonl"
    link.symlink_to(real)
    directory = tmp_path / "dir.jsonl"
    directory.mkdir()
    assert count_assistant_turns(str(link)) is None
    assert count_assistant_turns(str(directory)) is None


def test_render():
    assert render(7) == "LLM turns: 7"
    assert render(0) == "LLM turns: 0"
    assert render(None) == "LLM turns: unavailable"
