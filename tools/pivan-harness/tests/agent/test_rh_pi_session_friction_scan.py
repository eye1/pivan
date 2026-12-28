import json
import shutil

import pytest

from harness_kit import AGENT, HARNESS_ROOT, cli, minimal_workspace

SCRIPT = AGENT / "rh-pi-session-friction-scan.py"


def test_copied_runtime_dispatches_exact_session(tmp_path):
    package = tmp_path / "package"
    shutil.copytree(HARNESS_ROOT / "runtime", package / "runtime", ignore=shutil.ignore_patterns("__pycache__"))
    for name in ("cli.py", "managed_tools.py", "runtime_context.py"):
        shutil.copy2(HARNESS_ROOT / name, package / name)

    ws = minimal_workspace(tmp_path / "ws")
    rows = [{"type": "message", "message": msg} for msg in [
        {"role": "assistant", "content": [
            {"type": "toolCall", "name": "read", "id": "r1", "arguments": {"path": "docs/example.md"}},
        ]},
        {"role": "toolResult", "toolName": "read", "toolCallId": "r1", "isError": False,
         "content": "fixture body"},
    ]]
    selected = ws / "selected.jsonl"
    for path in (selected, ws / "other.jsonl"):
        path.write_text("".join(json.dumps(row) + "\n" for row in rows))
    result = cli(package / "cli.py", "--workspace", ws, "pi-session-friction-scan", "--workspace-root", ws,
                 "--session-file", selected, "--format", "json", "--min-tools", "0", "--no-friction-files", cwd=ws)
    assert result.returncode == 0, result.stderr
    assert result.json["scanned"] == result.json["total_tools"] == 1
    assert [s["file"] for s in result.json["sessions"]] == [selected.name]
    assert result.json["top_reads"] == [{"path": "docs/example.md", "reads": 1, "returned_chars": 12, "sessions": 1}]
    assert result.json["sessions"][0]["largest_tool_results"] == [
        {"returned_chars": 12, "result": 1, "tool": "read", "input_hint": "docs/example.md"},
    ]
    assert "fixture body" not in result.stdout


def test_version():
    result = cli(SCRIPT, "--version")
    assert result.returncode == 0
    assert result.stdout == "rh-pi-session-friction-scan.py 2.0 scan-only\n"


@pytest.mark.parametrize(("args", "status", "wording"), [
    pytest.param(("--session-file", "none.jsonl"), 1, "session file not found", id="missing-file"),
    pytest.param(("--session-dir", "no-sessions"), 1, "session dir not found", id="missing-dir"),
    pytest.param(("--pi-root", "no-pi"), 1, "could not discover Pi session dir", id="discovery-failed"),
    pytest.param(("--recent-entries", "-1", "--session-file", "none.jsonl"), 2,
                 "--recent-entries must be 0 or positive", id="negative-recent-before-file-check"),
    pytest.param(("--session-file", "a.jsonl", "--session-dir", "."), 2, "not allowed with argument", id="source-conflict"),
    pytest.param(("--generate-proposal", "--proposal-input", "proposal.json", "--epic-dir", "E0001-test"), 2,
                 "unrecognized arguments", id="no-mutation-flags"),
])
def test_operator_wording(tmp_path, args, status, wording):
    (tmp_path / "proposal.json").write_text(json.dumps({"title": "x"}))
    result = cli(SCRIPT, "--workspace-root", tmp_path, *args, cwd=tmp_path)
    assert result.returncode == status
    assert wording in result.stderr
    assert result.stdout == ""
    assert sorted(p.name for p in tmp_path.iterdir()) == ["proposal.json"]
