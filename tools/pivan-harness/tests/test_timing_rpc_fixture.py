import json
import os
from pathlib import Path
import subprocess
import sys

DRIVER = Path(__file__).parent / "fixtures/pi_fidelity_rpc_driver.py"


def test_fidelity_resume_preserves_exact_saved_identity_and_original_entries(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    home = tmp_path / "home"
    folder = home / ".pi/agent/sessions"
    folder.mkdir(parents=True)
    saved = folder / "prior.jsonl"
    entries = [
        {"type": "session", "version": 3, "id": "prior", "cwd": str(workspace)},
        {"type": "message", "id": "u1", "timestamp": "2026-11-03T10:00:00Z",
         "message": {"role": "user", "content": "legacy fixture"}},
    ]
    original = "\n".join(json.dumps(entry) for entry in entries) + "\n"
    saved.write_text(original)
    commands = [
        {"type": "switch_session", "sessionPath": str(saved)},
        {"type": "get_state"}, {"type": "get_entries"},
    ]
    result = subprocess.run(
        [sys.executable, str(DRIVER)],
        input="\n".join(json.dumps(command) for command in commands) + "\n",
        text=True, capture_output=True, timeout=10,
        env={**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)},
    )
    assert result.returncode == 0, result.stderr
    replies = [json.loads(line) for line in result.stdout.splitlines()]
    assert replies[1]["data"]["sessionFile"] == str(saved)
    assert replies[1]["data"]["sessionId"] == "prior"
    assert replies[2]["data"]["entries"] == entries[1:]
    assert saved.read_text() == original


def test_fidelity_name_is_persisted_and_restored_by_a_fresh_process(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    home = tmp_path / "home"
    env = {**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)}

    def run(commands, *args):
        result = subprocess.run([sys.executable, str(DRIVER), *args],
            input="\n".join(json.dumps(command) for command in commands) + "\n",
            text=True, capture_output=True, timeout=10, env=env)
        assert result.returncode == 0, result.stderr
        return [json.loads(line) for line in result.stdout.splitlines()]

    first = run([{"type": "set_session_name", "name": "CI widget"}, {"type": "get_state"}])
    path = first[-1]["data"]["sessionFile"]
    original = Path(path).read_bytes()
    restarted = run([{"type": "get_state"}], "--session", path)
    assert restarted[-1]["data"]["sessionName"] == "CI widget"
    switched = run([{"type": "switch_session", "sessionPath": path}, {"type": "get_state"}])
    assert switched[-1]["data"]["sessionName"] == "CI widget"
    assert Path(path).read_bytes() == original


def test_fidelity_continuation_uses_the_selected_original_parent_chain(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    home = tmp_path / "home"
    folder = home / ".pi/agent/sessions"
    folder.mkdir(parents=True)
    saved = folder / "prior.jsonl"
    saved.write_text(json.dumps({"type": "session", "id": "prior", "cwd": str(workspace)}) + "\n" + json.dumps({"type": "message", "id": "u1", "parentId": None, "message": {"role": "user", "content": "authored"}}) + "\n")
    commands = [{"type": "switch_session", "sessionPath": str(saved)}, {"type": "prompt", "message": "continue"}, {"type": "get_entries"}]
    result = subprocess.run([sys.executable, str(DRIVER)], input="\n".join(json.dumps(command) for command in commands) + "\n", text=True, capture_output=True, timeout=10,
                            env={**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)})
    assert result.returncode == 0, result.stderr
    entries = [json.loads(line) for line in saved.read_text().splitlines()[1:]]
    assert len(entries) == 4
    for prior, current in zip(entries, entries[1:]):
        assert current["parentId"] == prior["id"]
    replies = [json.loads(line) for line in result.stdout.splitlines()]
    assert replies[-1]["data"]["entries"] == entries


def test_widget_fixture_retains_complete_raw_calls_and_captures_analysis_without_execution(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    prompt = "You are a dedicated Pivan widget-analysis session launched from an Indicators widget wrench."
    commands = [{"type": "prompt", "message": "widget-evidence"}, {"type": "prompt", "message": prompt}, {"type": "get_entries"}]
    result = subprocess.run([sys.executable, str(DRIVER)], input="\n".join(json.dumps(command) for command in commands) + "\n", text=True, capture_output=True, timeout=10,
                            env={**os.environ, "HOME": str(tmp_path / "home"), "PIVAN_WORKSPACE_ROOT": str(workspace)})
    assert result.returncode == 0, result.stderr
    events = [json.loads(line) for line in result.stdout.splitlines()]
    calls = [event for event in events if event["type"] == "tool_execution_end"]
    assert len(calls) == 48
    assert sum(call["isError"] for call in calls) == 12
    entries = events[-1]["data"]["entries"]
    assert entries[-1]["message"]["content"] == prompt
    assert len([entry for entry in entries if entry["message"]["role"] == "toolResult"]) == 48
    args = entries[1]["message"]["content"][0]["arguments"]
    assert args["offset"] == 0 and args["limit"] == 80


def test_widget_live_fixture_remains_active_before_history_refresh(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    commands = [{"type": "prompt", "message": "widget-evidence-live"}, {"type": "get_state"}]
    result = subprocess.run([sys.executable, str(DRIVER)], input="\n".join(json.dumps(command) for command in commands) + "\n", text=True, capture_output=True, timeout=10,
                            env={**os.environ, "HOME": str(tmp_path / "home"), "PIVAN_WORKSPACE_ROOT": str(workspace)})
    assert result.returncode == 0, result.stderr
    events = [json.loads(line) for line in result.stdout.splitlines()]
    assert events[-1]["data"]["isStreaming"] is True
    assert not any(event["type"] == "agent_settled" for event in events)
    assert len([event for event in events if event["type"] == "tool_execution_end"]) == 48


def test_fidelity_source_availability_reports_the_bash_environment(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    command = {"type": "prompt", "message": "source-availability"}
    for value, expected in (("0", "0"), ("1", "1"), ("", "unavailable")):
        result = subprocess.run(
            [sys.executable, str(DRIVER)], input=json.dumps(command) + "\n",
            text=True, capture_output=True, timeout=10,
            env={**os.environ, "HOME": str(tmp_path / "home"),
                 "PIVAN_WORKSPACE_ROOT": str(workspace), "PIVAN_SOURCE_AVAILABLE": value},
        )
        assert result.returncode == 0, result.stderr
        messages = [event["message"] for line in result.stdout.splitlines()
                    if (event := json.loads(line))["type"] == "message_end"]
        assert messages[0]["content"][0]["text"] == f"Source availability from Bash: {expected}"


def test_fidelity_tool_links_runs_real_bash_with_recorded_origin(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi fidelity smoke\n")
    (workspace / "release-tool-links").write_text("")
    home = tmp_path / "home"
    process = subprocess.Popen([sys.executable, str(DRIVER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, text=True,
                               env={**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)})
    process.stdin.write(json.dumps({"type": "prompt", "id": "1", "message": "tool-links"}) + "\n")
    process.stdin.flush()
    events = []
    while not events or events[-1].get("type") != "agent_settled":
        events.append(json.loads(process.stdout.readline()))
    process.stdin.close()
    assert process.wait(timeout=30) == 0, process.stderr.read()
    ends = [event for event in events if event["type"] == "tool_execution_end"]
    updates = [event for event in events if event["type"] == "tool_execution_update"]
    scratch = workspace / "scratch.noindex/E0001/T0001"
    assert len(ends) == len(updates) >= 6
    for end in ends:
        origin = end["result"]["details"]["pivanOrigin"]
        assert origin["toolCallId"] == end["toolCallId"]
        assert origin["values"]["PIVAN_TASK_SCRATCH"] == str(scratch)
    assert {path.name for path in scratch.iterdir()} == {
        "x.log", "report.json", "build.log", "shot.png",
        "ci-wait.progress", "checked-merge.stderr", "ci-wait.progress.json",
    }
    assert (scratch / "ci-wait.progress").read_text() == "CI wait started\n"
    assert (scratch / "checked-merge.stderr").read_text() == "Merge preflight started\n"
    assert json.loads((scratch / "ci-wait.progress.json").read_text()) == {"checked": True}
    assert not (workspace / "release-tool-links").exists()
    assert events[-1] == {"type": "agent_settled", "aborted": False}
