from pathlib import Path
import struct
import subprocess
import sys

import pytest

from agent.harness_kit import load_module, minimal_workspace
import window_capture
import window_capture_macos as macos
from window_capture_rules import PERMISSION, Failure, Window, failure_message, matching_windows

HARNESS = Path(__file__).resolve().parents[2]
SHELL = load_module(HARNESS / "runtime/agent/rh-window-capture.py", "window_capture_shell")
sys.path.insert(0, str(HARNESS))
CLI = load_module(HARNESS / "cli.py", "window_capture_cli")
sys.path.remove(str(HARNESS))

PNG = b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", 640, 480)
WORD = Window(7, "Microsoft Word", "poskusna-ocena  -  Compatibility Mode", 0)
OTHERS = [Window(8, "Microsoft Word", "private-letter", 0), Window(9, "Mail", "poskusna-ocena", 0),
          Window(10, "Microsoft Word", "poskusna-ocena", 3)]


def test_matching_takes_normal_windows_of_the_exact_app_and_normalizes_unicode():
    assert matching_windows([WORD, *OTHERS], "Microsoft Word", "poskusna-ocena") == [WORD]
    assert matching_windows([WORD], "Microsoft", "poskusna-ocena") == []
    decomposed = Window(1, "Microsoft Word", "poroc\u030cilo", 0)
    assert matching_windows([decomposed], "Microsoft Word", "poro\u010dilo") == [decomposed]


FAILED = {"attempted": True, "error": "could not create image from window"}
MESSAGES = {
    "not macOS": ({"macos": False, "permission": False}, "works only on macOS"),
    "windows unreadable": ({"matches": None, "error": "osascript broke"}, "list of open windows: osascript broke"),
    "no match, no permission": ({"permission": False}, PERMISSION),
    "no match": ({"permission": True}, 'No open window of Word has "Report" in its title. Open the document'),
    "no match, permission unknown": ({}, "No open window of Word"),
    "several": ({"matches": ("Report A", "Report B")}, '2 windows of Word have "Report" in their title: '
                '"Report A", "Report B". Use a longer --title.'),
    "closed": ({**FAILED, "window_present": False, "locked": True, "permission": False}, "window was closed"),
    "locked": ({**FAILED, "locked": True, "display_asleep": False, "permission": False}, "Mac's screen is locked. Wake"),
    "display off": ({**FAILED, "locked": None, "display_asleep": True}, "Mac's display is off. Wake"),
    "locked and off": ({**FAILED, "locked": True, "display_asleep": True}, "screen is locked and its display is off"),
    "failed, no permission": ({**FAILED, "window_present": True, "permission": False}, PERMISSION),
    "failed, all fine": ({**FAILED, "window_present": True, "locked": False, "display_asleep": False,
                          "permission": True}, "unknown reason: could not create image from window"),
    "failed, nothing readable": (FAILED, "unknown reason: could not create image from window"),
}


@pytest.mark.parametrize("facts, expected", MESSAGES.values(), ids=MESSAGES)
def test_operator_wording(facts, expected):
    assert expected in failure_message(Failure(app="Word", title="Report", **facts))


@pytest.fixture
def task(tmp_path, monkeypatch):
    workspace = tmp_path.resolve()
    folder = workspace / "epics/E0001-fixture/T0001-capture"
    folder.mkdir(parents=True)
    (folder / "checklist.md").write_text("# Task T0001\n")
    minimal_workspace(workspace)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(workspace))
    return folder


class FakeMac:
    def __init__(self, monkeypatch, windows, *, after=None, result=(640, 480), locked=False, permission=True):
        self.snapshots = [(windows, locked, False), (windows if after is None else after, locked, False)]
        self.result, self.captured = result, []
        monkeypatch.setattr(macos, "is_macos", lambda: True)
        monkeypatch.setattr(macos, "snapshot", lambda: self.snapshots.pop(0))
        monkeypatch.setattr(macos, "screen_recording_permission", lambda: permission)
        monkeypatch.setattr(macos, "capture", self.capture)

    def capture(self, number, path):
        self.captured.append(number)
        path.write_bytes(PNG)
        if isinstance(self.result, BaseException):
            raise self.result
        return self.result


def arguments(task):
    return [str(task), "--app", "Microsoft Word", "--title", "poskusna-ocena"]


def pictures(task):
    return list((task.parents[2] / "scratch.noindex").glob("E0001/T0001/evidence/screenshots/*"))


def test_one_match_is_captured_once_into_task_evidence(task, monkeypatch, capsys):
    mac = FakeMac(monkeypatch, [WORD, *OTHERS])
    assert SHELL.main(arguments(task)) == 0
    [picture] = pictures(task)
    assert mac.captured == [WORD.number]
    assert capsys.readouterr().out.splitlines() == [
        str(picture), f'Title: "{WORD.title}"', "Size: 640 x 480 pixels"]


@pytest.mark.parametrize("windows", [OTHERS, [WORD, Window(11, WORD.owner, "poskusna-ocena 2", 0), *OTHERS]],
                         ids=["no match", "several matches"])
def test_without_exactly_one_match_nothing_is_attempted(task, monkeypatch, capsys, windows):
    mac = FakeMac(monkeypatch, windows)
    assert SHELL.main(arguments(task)) == 1
    assert mac.captured == [] and pictures(task) == []
    assert "private-letter" not in capsys.readouterr().err


@pytest.mark.parametrize("options, expected", [
    ({"result": macos.MacError("screencapture did not finish within 30 seconds")}, "did not finish within 30 seconds"),
    ({"result": macos.MacError("refused"), "after": []}, "window was closed"),
    ({"result": macos.MacError("refused"), "locked": True}, "screen is locked"),
], ids=["timeout", "window gone", "locked"])
def test_failed_capture_is_attempted_once_and_leaves_no_file(task, monkeypatch, capsys, options, expected):
    mac = FakeMac(monkeypatch, [WORD], **options)
    assert SHELL.main(arguments(task)) == 1
    assert mac.captured == [WORD.number] and pictures(task) == []
    assert expected in capsys.readouterr().err


def test_interrupted_capture_leaves_no_file(task, monkeypatch):
    FakeMac(monkeypatch, [WORD], result=KeyboardInterrupt())
    with pytest.raises(KeyboardInterrupt):
        window_capture.capture_window(task, WORD.owner, "poskusna", task.parents[2])
    assert pictures(task) == []


def fake_tool(tmp_path, body):
    tool = tmp_path / "tool"
    tool.write_text(f"#!/bin/sh\n{body}\n")
    tool.chmod(0o755)
    return str(tool)


@pytest.mark.parametrize("body, expected", [
    ("echo 'could not create image from window' >&2; exit 1", "could not create image from window"),
    ("exit 0", "wrote no PNG picture"),
    ('for last; do :; done; printf junk > "$last"', "wrote no PNG picture"),
    ("exec sleep 30", "did not finish within"),
], ids=["system error", "no file", "not a PNG", "timeout"])
def test_capture_reports_why_there_is_no_png(tmp_path, monkeypatch, body, expected):
    monkeypatch.setattr(macos, "SCREENCAPTURE", fake_tool(tmp_path, body))
    if body.startswith("exec sleep"):
        monkeypatch.setattr(macos, "TIMEOUT_SECONDS", 0.2)
    with pytest.raises(macos.MacError, match=expected):
        macos.capture(7, tmp_path / "picture.png")


def test_capture_returns_the_pixel_size_of_the_written_png(tmp_path, monkeypatch):
    (tmp_path / "source.png").write_bytes(PNG)
    monkeypatch.setattr(macos, "SCREENCAPTURE",
                        fake_tool(tmp_path, f'for last; do :; done; cp "{tmp_path}/source.png" "$last"'))
    assert macos.capture(7, tmp_path / "picture.png") == (640, 480)


def test_snapshot_parses_windows_and_session_state(tmp_path, monkeypatch):
    reply = '{"windows": [[7, "Microsoft Word", "a", 0]], "locked": true, "asleep": false}'
    monkeypatch.setattr(macos, "OSASCRIPT", fake_tool(tmp_path, f"echo '{reply}'"))
    assert macos.snapshot() == ([Window(7, "Microsoft Word", "a", 0)], True, False)
    monkeypatch.setattr(macos, "OSASCRIPT", fake_tool(tmp_path, "echo '{}'"))
    with pytest.raises(macos.MacError):
        macos.snapshot()


def test_app_and_title_text_is_not_checked_as_a_path():
    checks = CLI.argument_checks("window-capture",
                                 ["/task", "--app", "/Applications/X", "--title", "epics/E0001-a/T0001-b"])
    assert [value for kind, value in checks if kind == "path"] == ["/task", "--app", "--title"]


@pytest.mark.parametrize("options", [["--app", "Word"], ["--app", "Word", "--title", "  "]],
                         ids=["missing title", "blank title"])
def test_usage_errors_exit_2_through_the_cli(task, options):
    result = subprocess.run([sys.executable, HARNESS / "cli.py", "window-capture", task, *options],
                            capture_output=True, text=True, timeout=60)
    assert result.returncode == 2
    assert "--title" in result.stderr
