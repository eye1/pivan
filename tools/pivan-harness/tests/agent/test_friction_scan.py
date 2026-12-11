from pathlib import Path

import pytest

import friction_scan
from friction_scan_rules import DEFAULT_FRICTION_GLOB

WORKSPACE = Path("/ws")
PI_ROOT = Path("/pi")
SESSION_DIR = PI_ROOT / "--ws--"
SESSIONS = [SESSION_DIR / "active.jsonl", SESSION_DIR / "quiet.jsonl"]
FRICTION_FILES = [
    WORKSPACE / "epics/E0001-test/T0001-a/friction.md",
    WORKSPACE / "epics/E0001-test/T0002-b/friction.md",
]


def scan(**overrides):
    return friction_scan.scan(WORKSPACE, **{
        "session_path": None, "session_dir": None, "pi_root": str(PI_ROOT), "limit": 2,
        "min_tools": 1, "top_reads": 10, "max_snippets": 5, "snippet_chars": 200,
        "include_thinking_signals": False, "scan_friction_files": True,
        "friction_glob": DEFAULT_FRICTION_GLOB, "recent_entries": 0, "include_skipped": False,
        **overrides,
    })


@pytest.fixture
def effects(monkeypatch):
    events = []
    reads = dict.fromkeys(FRICTION_FILES, 0)

    def discover_session_dir(workspace, pi_root):
        events.append(("discover-sessions", workspace, pi_root))
        return SESSION_DIR

    def iter_session_files(session_dir, limit):
        events.append(("list", session_dir, limit))
        return SESSIONS

    def load_rows(path):
        events.append(("session", path))
        return [{"type": "message", "message": {
            "role": "assistant", "content": [{"type": "toolCall", "name": "read", "arguments": {"path": "/ws/x"}}],
        }}] if path == SESSIONS[0] else []

    def discover_friction_files(workspace, glob):
        events.append(("discover-friction", workspace, glob))
        return FRICTION_FILES

    def read_friction_text(path):
        events.append(("friction", path))
        reads[path] += 1
        return f"### 2026-03-01 12:00 — read {reads[path]}\n- Finding: fixture\n"

    def summarize(*args, **kwargs):
        events.append(("summarize",))
        return real_summarize(*args, **kwargs)

    real_summarize = friction_scan.summarize
    for effect in (discover_session_dir, iter_session_files, load_rows, discover_friction_files, read_friction_text, summarize):
        monkeypatch.setattr(friction_scan, effect.__name__, effect)
    return events


@pytest.mark.parametrize("recent", [0, 1], ids=["no-reread", "reread-after-summary"])
def test_scan_effect_order_and_recent_pass(effects, recent):
    report = scan(recent_entries=recent, include_skipped=True)
    friction_reads = [("friction", path) for path in FRICTION_FILES]
    assert effects == [
        ("discover-sessions", WORKSPACE, PI_ROOT), ("list", SESSION_DIR, 2),
        *(("session", path) for path in SESSIONS),
        ("discover-friction", WORKSPACE, DEFAULT_FRICTION_GLOB), *friction_reads, ("summarize",),
        *(friction_reads if recent else []),
    ]
    assert (report.scanned, report.skipped) == (1, 1)
    assert [session["skipped"] for session in report.sessions] == [False, True]
    assert [f["entries"][0]["label"] for f in report.friction_files] == ["read 1", "read 1"]
    assert [e["label"] for e in report.recent_friction_entries] == (["read 2"] if recent else [])


def test_exact_file_and_no_friction_skip_other_effects(effects):
    report = scan(session_path=SESSIONS[0], scan_friction_files=False, recent_entries=5)
    assert effects == [("session", SESSIONS[0]), ("summarize",)]
    assert report.session_dir == str(SESSION_DIR)
    assert [session["file"] for session in report.sessions] == [SESSIONS[0].name]
    assert report.friction_files == report.recent_friction_entries == []


def test_explicit_dir_skips_discovery(effects):
    report = scan(session_dir=SESSION_DIR, scan_friction_files=False)
    assert effects == [("list", SESSION_DIR, 2), *(("session", path) for path in SESSIONS), ("summarize",)]
    assert [session["file"] for session in report.sessions] == [SESSIONS[0].name]


def test_discovery_failure_stops_before_loading(effects, monkeypatch):
    monkeypatch.setattr(friction_scan, "discover_session_dir", lambda workspace, root: None)
    with pytest.raises(friction_scan.SessionDiscoveryError):
        scan()
    assert effects == []


def test_session_read_failure_propagates_before_friction(effects, monkeypatch):
    failure = OSError("read failed")

    def load_rows(path):
        raise failure

    monkeypatch.setattr(friction_scan, "load_rows", load_rows)
    with pytest.raises(OSError) as exc:
        scan(session_path=SESSIONS[0])
    assert exc.value is failure
    assert effects == []
