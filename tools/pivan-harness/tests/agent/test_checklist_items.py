from __future__ import annotations

import fcntl
import importlib.util
import os
from pathlib import Path
import stat
import subprocess
import sys
from types import SimpleNamespace

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime" / "agent"
sys.path.insert(0, str(AGENT))
import checklist_items as items
from checklist_progress import visible_lines
from checklist_rules import checked_content, index_items, select_items

SCRIPT = AGENT / "rh-checklist.py"
CONTENT = """# Task T0001 — Batch résumé
## Status: 🟡 In progress
**Epic:** E0005-pivan
## Goal
Check only selected states.
## 👉 What's left
- [ ] Phase A — inert legacy summary
## Phases
### Phase A: — Nested
- [ ] Parent [brackets] / 中文
\t* [X] Child
  + [ ] Grandchild
- Description
- [-] Cancelled
- [ ] Sibling
```md
### Phase fake
- [ ] Fake checkbox
```
~~~~
### Phase also-fake
- [ ] Fake tilde checkbox
~~~~
### Phase V3.1 — Separate
+ [ ] Final
## Dependencies
- [ ] Untouched dependency
## Phases
### Phase ignored
- [ ] Second section
## Notes
Lane/state: QA / Working. Next action: Inspect CLI.
- [ ] Untouched note
"""


def cli(path, operation, *selectors, env=None):
    return subprocess.run([sys.executable, str(SCRIPT), operation, str(path), *selectors],
                          capture_output=True, text=True, env=env)


@pytest.fixture
def checklist(tmp_path):
    path = tmp_path / "task with spaces" / "checklist.md"
    path.parent.mkdir()
    path.write_bytes(CONTENT.encode())
    return path


def assert_not_rewritten(path, before):
    after = path.stat()
    for field in ("st_dev", "st_ino", "st_mode", "st_nlink", "st_uid", "st_gid",
                  "st_size", "st_mtime_ns", "st_ctime_ns"):
        assert getattr(after, field) == getattr(before, field), f"{field} changed"


def verifier():
    spec = importlib.util.spec_from_file_location("rh_checklist_items_cli", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_no_rewrite_guard_allows_read_access_time_changes(checklist, monkeypatch):
    before = checklist.stat()
    after = SimpleNamespace(**{field: getattr(before, field) for field in dir(before) if field.startswith("st_")})
    after.st_atime_ns += 1_000_000_000
    after.st_atime += 1
    monkeypatch.setattr(Path, "stat", lambda self: after)
    assert_not_rewritten(checklist, before)


@pytest.mark.parametrize("field", ["st_ino", "st_mode", "st_size", "st_mtime_ns", "st_ctime_ns"])
def test_no_rewrite_guard_still_rejects_write_metadata_changes(checklist, monkeypatch, field):
    before = checklist.stat()
    after = SimpleNamespace(**{name: getattr(before, name) for name in dir(before) if name.startswith("st_")})
    setattr(after, field, getattr(after, field) + 1)
    monkeypatch.setattr(Path, "stat", lambda self: after)
    with pytest.raises(AssertionError, match=field):
        assert_not_rewritten(checklist, before)


def test_list_addresses_include_parents_cancelled_tabs_and_labels(checklist):
    before = checklist.stat()
    result = cli(checklist, "list")
    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == [
        "A/1 [ ] - [ ] Parent [brackets] / 中文",
        "A/2 [X] \t* [X] Child",
        "A/3 [ ]   + [ ] Grandchild",
        "A/4 [-] - [-] Cancelled",
        "A/5 [ ] - [ ] Sibling",
        "V3.1/1 [ ] + [ ] Final",
    ]
    assert checklist.read_bytes() == CONTENT.encode()
    assert_not_rewritten(checklist, before)
    assert list(checklist.parent.iterdir()) == [checklist]


def domain_index(content):
    return index_items(content, visible_lines(content))


@pytest.mark.parametrize("newline,final_newline", [("\n", True), ("\r\n", True), ("\n", False), ("\r\n", False)])
def test_checked_content_preserves_all_other_bytes(newline, final_newline):
    original = CONTENT.replace("\n", newline)
    if not final_newline:
        original = original.rstrip("\r\n")
    index = domain_index(original)
    chosen = select_items(index, ["A/1", "V3.1/1", "A/2", "A/01", "A:/1"])
    assert [(item.address, item.state) for item in chosen] == [("A/1", " "), ("V3.1/1", " "), ("A/2", "X")]
    expected = original.replace("- [ ] Parent", "- [x] Parent").replace("+ [ ] Final", "+ [x] Final")
    assert checked_content(original, chosen).encode() == expected.encode()
    assert checked_content(expected, select_items(domain_index(expected), ["A/1", "A/2", "V3.1/1"])) == expected


def test_mixed_batch_preserves_every_unselected_byte_and_mode(checklist):
    original = CONTENT.replace("\n", "\r\n").rstrip("\r\n")
    checklist.write_bytes(original.encode())
    checklist.chmod(0o640)
    adjacent = checklist.parent / "kanban.json"
    adjacent.write_bytes(b'{"retained":"untouched"}\n')
    result = cli(checklist, "check", "A/1", "V3.1/1", "A/2", "A/01", "A:/1")
    assert result.returncode == 0, result.stderr
    expected = original.replace("- [ ] Parent", "- [x] Parent").replace("+ [ ] Final", "+ [x] Final")
    assert checklist.read_bytes() == expected.encode()
    assert stat.S_IMODE(checklist.stat().st_mode) == 0o640
    assert adjacent.read_bytes() == b'{"retained":"untouched"}\n'
    assert len(list(checklist.parent.iterdir())) == 2
    lines = result.stdout.splitlines()
    assert lines[:3] == ["A/1 changed: - [ ] Parent [brackets] / 中文",
                         "V3.1/1 changed: + [ ] Final", "A/2 already-done: \t* [X] Child"]
    assert len(lines) == 4
    assert "does not authorize Done" in lines[-1]
    assert "task-state sweep" in lines[-1]
    assert "trace history, Kanban bookkeeping" in lines[-1]
    assert "  + [ ] Grandchild" in checklist.read_text()
    before = checklist.stat()
    again = cli(checklist, "check", "A/1", "A/2", "V3.1/1")
    assert again.returncode == 0, again.stderr
    assert again.stdout.count("already-done") == 3
    assert_not_rewritten(checklist, before)
    assert cli(checklist, "verify").returncode == 0
    assert "## Status: 🟡 In progress" in checklist.read_text()


@pytest.mark.parametrize("selectors,diagnostic", [
    ([], "requires at least one"),
    *((["A/1", invalid], "Malformed selector") for invalid in
      ["A/0", "A/-1", "A", "A/1/2", "A/1x", "A/١", "A /1"]),
    (["A/1", "A/6"], "out-of-range"),
    (["A/1", "missing/1"], "Unknown phase"),
    (["A/1", "A/4"], "Cancelled item cannot be checked"),
])
def test_selectors_refuse_whole_batch(selectors, diagnostic):
    with pytest.raises(ValueError, match=diagnostic):
        select_items(domain_index(CONTENT), selectors)


@pytest.mark.parametrize("selector", ["A/0", "A/6", "A/4"])
def test_mixed_invalid_batch_is_all_or_nothing(checklist, selector):
    before = checklist.stat()
    result = cli(checklist, "check", "A/1", selector)
    assert result.returncode == 1
    assert result.stdout == ""
    assert "Traceback" not in result.stderr
    assert checklist.read_bytes() == CONTENT.encode()
    assert_not_rewritten(checklist, before)
    assert list(checklist.parent.iterdir()) == [checklist]


@pytest.mark.parametrize("operation,args", [("check", []), ("list", ["A/1"])])
def test_required_arity(checklist, operation, args):
    result = cli(checklist, operation, *args)
    assert result.returncode == 1
    assert result.stdout == ""
    assert checklist.read_bytes() == CONTENT.encode()


@pytest.mark.parametrize("replacement,diagnostic", [
    ("### Phase A. — Separate", "Ambiguous duplicate"),
    ("### Phase A/2 — Separate", "Unaddressable"),
])
def test_phase_labels_must_be_unambiguous_and_addressable(replacement, diagnostic):
    with pytest.raises(ValueError, match=diagnostic):
        domain_index(CONTENT.replace("### Phase V3.1 — Separate", replacement))


@pytest.mark.parametrize("replacement,diagnostic", [
    ("### Phase A. — Separate", "Ambiguous duplicate"),
    ("### Phase A/2 — Separate", "Unaddressable"),
    ("### Wrong heading", "R9"),
])
@pytest.mark.parametrize("operation", ["list", "check"])
def test_ambiguous_or_invalid_index_rejected_before_output(checklist, replacement, diagnostic, operation):
    data = CONTENT.replace("### Phase V3.1 — Separate", replacement).encode()
    checklist.write_bytes(data)
    result = cli(checklist, operation, *(["A/1"] if operation == "check" else []))
    assert result.returncode == 1
    assert diagnostic in result.stderr
    assert result.stdout == ""
    assert checklist.read_bytes() == data


def test_empty_phases_and_boundaries():
    assert domain_index("## Phases\n### Phase empty\n## Notes\n- [ ] Outside") == {}
    assert list(domain_index("## Phases\n### Phase 2\n- [ ] item\n# End\n- [ ] Outside")) == ["2/1"]
    assert domain_index("## Phase\n### Phase 2\n- [ ] Not canonical") == {}
    assert domain_index("## Phases\n- [ ] Not in a named phase") == {}


@pytest.mark.parametrize("operation", ["list", "check"])
@pytest.mark.parametrize("kind", ["directory", "missing", "invalid-utf8", "symlink", "hardlink", "fifo", "parent-symlink"])
def test_invalid_files_are_actionable_non_destructive(checklist, operation, kind):
    target = checklist
    original = checklist.read_bytes()
    if kind == "directory":
        target = checklist.parent
    elif kind == "missing":
        target = checklist.parent / "missing.md"
    elif kind == "invalid-utf8":
        checklist.write_bytes(b"\xff")
        original = b"\xff"
    elif kind in {"symlink", "hardlink", "fifo"}:
        target = checklist.parent / "alias.md"
        if kind == "symlink":
            target.symlink_to(checklist)
        elif kind == "hardlink":
            os.link(checklist, target)
        else:
            os.mkfifo(target)
    elif kind == "parent-symlink":
        alias = checklist.parent.parent / "alias"
        alias.symlink_to(checklist.parent, target_is_directory=True)
        target = alias / checklist.name
    result = cli(target, operation, *(["A/1"] if operation == "check" else []))
    assert result.returncode == 1
    assert result.stdout == ""
    assert "Traceback" not in result.stderr
    assert str(target) in result.stderr
    assert checklist.read_bytes() == original


def test_unreadable_file_boundary(checklist, monkeypatch, capsys):
    module = verifier()
    def denied(*args, **kwargs):
        raise PermissionError("Permission denied")
    monkeypatch.setattr(items.os, "open", denied)
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "list", str(checklist)])
    with pytest.raises(SystemExit) as exc:
        module.main()
    assert exc.value.code == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert "Permission denied" in output.err


@pytest.mark.parametrize("kind", ["in-place", "replacement", "mode", "parent-replacement"])
def test_detected_stale_snapshot_never_overwritten(checklist, kind):
    with items.read_snapshot(checklist, writable=True) as snapshot:
        if kind == "in-place":
            checklist.write_bytes(b"external edit")
        elif kind == "replacement":
            other = checklist.parent / "new.md"
            other.write_bytes(snapshot.data)
            os.replace(other, checklist)
        elif kind == "mode":
            checklist.chmod(0o600)
        else:
            moved = checklist.parent.with_name("moved")
            checklist.parent.rename(moved)
            checklist.parent.mkdir()
            checklist.write_bytes(b"external edit")
        current = checklist.read_bytes()
        with pytest.raises(ValueError, match="changed"):
            snapshot.replace(snapshot.data.replace(b"- [ ] Parent", b"- [x] Parent"))
        assert checklist.read_bytes() == current
        assert not list(checklist.parent.glob(".checklist-check-*"))


def test_overlapping_writer_is_rejected_without_artifacts(checklist, tmp_path):
    from harness_kit import lock_clock_env, lock_clock_waits
    import git_mutation_lock as locks
    clock = tmp_path / "lock-clock"
    with checklist.open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = cli(checklist, "check", "A/1", env={**os.environ, **lock_clock_env(clock)})
        assert result.returncode == 1
        assert "busy" in result.stderr
        assert result.stdout == ""
        assert lock_clock_waits(clock) == [locks.COMMAND]
    assert checklist.read_bytes() == CONTENT.encode()
    assert list(checklist.parent.iterdir()) == [checklist]


@pytest.mark.parametrize("boundary", ["fsync", "replace", "fchmod"])
def test_write_failure_has_no_false_success_or_partial_target(checklist, monkeypatch, capsys, boundary):
    module = verifier()
    before = checklist.stat()
    def fail(*args, **kwargs):
        raise OSError("injected write failure")
    monkeypatch.setattr(items.os, boundary, fail)
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "check", str(checklist), "A/1"])
    with pytest.raises(SystemExit) as exc:
        module.main()
    assert exc.value.code == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert "injected write failure" in output.err
    assert checklist.read_bytes() == CONTENT.encode()
    assert_not_rewritten(checklist, before)
    assert list(checklist.parent.iterdir()) == [checklist]


def test_temp_collision_is_not_removed(checklist, monkeypatch):
    collision = checklist.parent / ".checklist-check-collision"
    collision.write_bytes(b"unrelated")
    monkeypatch.setattr(items.secrets, "token_hex", lambda count: "collision")
    with items.read_snapshot(checklist, writable=True) as snapshot:
        with pytest.raises(FileExistsError):
            snapshot.replace(b"candidate")
    assert collision.read_bytes() == b"unrelated"
    assert checklist.read_bytes() == CONTENT.encode()


def test_candidate_validation_precedes_any_mutation(checklist, monkeypatch, capsys):
    module = verifier()
    calls = []
    def validate(content, path):
        calls.append(content)
        return ["candidate rejected"] if len(calls) == 2 else []
    monkeypatch.setattr(module, "_verify_content", validate)
    monkeypatch.setattr(sys, "argv", [str(SCRIPT), "check", str(checklist), "A/1"])
    with pytest.raises(SystemExit):
        module.main()
    assert len(calls) == 2
    assert "- [x] Parent" in calls[1]
    assert checklist.read_bytes() == CONTENT.encode()
    assert capsys.readouterr().out == ""
