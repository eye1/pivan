import json
import re
from pathlib import Path

import pytest

import friction_scan_rules as rules
from friction_read_paths import ReadHotspot, normalize_read_path
from friction_redaction import redact_input_hint


@pytest.mark.parametrize(("content", "expected"), [
    pytest.param("hello", "hello", id="string"),
    pytest.param([{"type": "thinking", "text": "hidden"}, {"type": "text", "text": "visible"}],
                 "visible", id="skip-thinking"),
    pytest.param(["raw"], "raw", id="non-dict"),
])
def test_text_of_content(content, expected):
    assert rules.text_of_content(content) == expected


@pytest.mark.parametrize(("part", "expected"), [
    pytest.param({"thinking": "Need to read docs"}, ["Need to read docs"], id="direct"),
    pytest.param({"thinkingSignature": '{"summary":"Maybe search files","encrypted_content":"private"}'},
                 ["Maybe search files"], id="signature-summary-only"),
    pytest.param({"thinkingSignature": "{not-json", "encrypted_content": "private"}, [], id="malformed-signature"),
])
def test_extract_thinking_texts(part, expected):
    assert rules.extract_thinking_texts({"type": "thinking", **part}) == expected


def test_thinking_signal_categories_and_redaction():
    parts = [
        {"type": "thinking", "thinking": "Need to read plan.md, maybe verify workflow tool gap with admin@example.com"},
        {"type": "thinking", "thinkingSignature": "{not-json"},
    ]
    summary = rules.summarize_thinking_parts(parts)
    assert summary["record_count"] == 2
    assert summary["text_chars"] == len(parts[0]["thinking"])
    assert summary["signals_by_category"] == dict.fromkeys(rules.THINKING_SIGNAL_CATEGORIES, 1)
    assert all("admin@example.com" not in item["snippet"] and "[redacted]" in item["snippet"]
               for item in summary["snippets"])


@pytest.mark.parametrize(("tool", "error", "text", "expected"), [
    pytest.param("bash", True, "Command exited with code 2", "bash_failure", id="bash-failure"),
    pytest.param("bash", True, "no output here at all", "bash_nonzero_exit", id="bash-nonzero-only"),
    pytest.param("bash", False, "fatal: not a git repository", None, id="bash-regex-without-error"),
    pytest.param("bash", False, "test result: ok. 176 passed; 0 failed", None, id="bash-successful-tests"),
    pytest.param("bash", False, "all tests passed", None, id="bash-clean"),
    pytest.param("read", True, "ENOENT: no such file", "read_failure", id="read-failure"),
    pytest.param("read", False, "the tests failed earlier\n" * 50, None, id="read-clean-contents"),
    pytest.param("edit", True, "oldText did not match", "edit_failure", id="edit-failure"),
    pytest.param("write", True, "", "edit_failure", id="write-failure"),
    pytest.param("grep", True, "", "tool_failure", id="other-failure"),
    pytest.param("grep", False, "ok", None, id="other-clean"),
])
def test_failure_categories(tool, error, text, expected):
    assert rules.categorize_failure(tool, error, text) == expected


@pytest.mark.parametrize(("text", "first", "expected"), [
    pytest.param("stop everything", True, False, id="first-user"),
    pytest.param("You are the single Pivan runner; retry if needed", False, False, id="run-prompt"),
    pytest.param("Questionnaire answers: retry now", False, False, id="questionnaire"),
    pytest.param("stop " * 300, False, False, id="too-long"),
    pytest.param("stop, that is wrong", False, True, id="stop"),
    pytest.param("no, do it the other way", False, True, id="no"),
    pytest.param("try again, also create the task", False, True, id="again"),
    pytest.param("actually, revert that change", False, True, id="actually"),
    pytest.param("continue until you reach a real stop condition", False, False, id="stop-condition"),
    pytest.param("no matches found in the index", False, False, id="no-matches"),
])
def test_correction_detection(text, first, expected):
    assert rules.is_correction_message(text, first) is expected


@pytest.mark.parametrize(("text", "limit", "expected"), [
    pytest.param("value ghp_" + "Z" * 36 + " end", 200, "value [redacted] end", id="github-token"),
    pytest.param("key sk-" + "Z" * 36 + " end", 200, "key [redacted] end", id="openai-key"),
    pytest.param("contact admin@example.com now", 200, "contact [redacted] now", id="email"),
    pytest.param("sha " + "a" * 50, 200, "sha [redacted]", id="long-hex"),
    pytest.param("x" * 1000, 50, "[redacted]", id="long-token"),
    pytest.param("x-" * 100, 5, "x-x-x", id="snippet-limit"),
    pytest.param("line1\n\n   line2\tline3", 200, "line1 line2 line3", id="collapse-whitespace"),
])
def test_redaction(text, limit, expected):
    assert rules.redact(text, limit) == expected


@pytest.mark.parametrize(("name", "first_user", "task_id", "slug", "epic"), [
    pytest.param("T0112 session", "Task path: epics/E0001-harness-improvements/T0112-foo",
                 "T0112", "foo", "E0001", id="task-and-epic-from-path"),
    pytest.param("", "Task: T0331 rust refactor", "T0331", "rust", "", id="task-only"),
    pytest.param("", "just a regular session", "", "", "", id="no-task"),
])
def test_task_reference(name, first_user, task_id, slug, epic):
    assert rules.detect_task_ref(name, first_user) == {"task_id": task_id, "slug": slug, "epic": epic}


def message(role, content, **fields):
    return {"type": "message", "message": {"role": role, "content": content, **fields}}


@pytest.mark.parametrize("thinking", [False, True], ids=["default", "opt-in"])
def test_parse_session(thinking):
    rows = [
        {"type": "session", "cwd": "/ws"},
        {"type": "session_info", "name": "T0112 foo for epics/E0006-bar"},
        message("user", "Task: T0112 foo"),
        message("assistant", [
            {"type": "thinking", "thinking": "Need to search docs and verify checklist workflow."},
            {"type": "toolCall", "name": "read", "arguments": {"path": "/ws/INDEX.md"}},
            {"type": "toolCall", "name": "bash", "arguments": {"command": "ls"}},
        ]),
        {"type": "message", "message": None},
        message("toolResult", "file contents", toolName="read", isError=False),
        message("toolResult", "Command exited with code 2", toolName="bash", isError=True),
        message("user", "no, stop that is wrong"),
    ]
    summary = rules.parse_session(Path("session.jsonl"), rows, include_thinking_signals=thinking)
    assert (summary.task_id, summary.epic) == ("T0112", "E0006")
    assert summary.tool_count == 2
    assert summary.read_count == summary.unique_reads == summary.bash_count == 1
    assert summary.calls_by_tool == {"read": 1, "bash": 1}
    assert summary.failure_count == summary.correction_count == 1
    assert summary.failures_by_category == {"bash_failure": 1}
    if thinking:
        assert summary.thinking_signals["record_count"] == 1
        assert summary.thinking_signals["signals_by_category"]["research_planning"] == 1
    else:
        assert summary.thinking_signals is None


def test_likes_do_not_turn_assistant_text_into_operator_corrections():
    source = (Path(__file__).resolve().parents[4]
              / "src-tauri/crates/pivan-domain/src/pi_history/prompt_context.rs").read_text(encoding="utf-8")
    constants = dict(re.findall(r'^const (LIKES_HEADER|LIKES_NOTICE): &str = (".*");$', source, re.M))
    header, notice = (json.loads(constants[key]) for key in ("LIKES_HEADER", "LIKES_NOTICE"))
    excerpt = 'That is wrong; try "shorter" instead.'
    suffix = f"{header}{json.dumps([excerpt])}\n{notice}"
    authored = "No, keep the example."
    quoted = f'Quoted protocol:{header}[ "Wrong" ]\n{notice}'
    summary = rules.parse_session(Path("session.jsonl"), [
        message("user", "Please give an example."),
        message("user", "Please expand." + suffix),
        message("user", authored + suffix),
        message("user", quoted),
    ])
    assert summary.correction_count == 2
    assert summary.correction_samples == [authored, rules.redact(quoted, rules.DEFAULT_SNIPPET_CHARS)]


@pytest.mark.parametrize(("minimum", "skipped"), [(1, True), (0, False)], ids=["below", "at-limit"])
def test_min_tools_skip(minimum, skipped):
    session = rules.parse_session(Path("a.jsonl"), [])
    rules.apply_min_tools(session, minimum)
    assert session.skipped is skipped
    assert session.skip_reason == ("tool_count 0 < min_tools 1" if skipped else "")
    agg = rules.summarize([session], Path("/sessions"), Path("/ws"))
    assert (agg.scanned, agg.skipped) == (int(not skipped), int(skipped))


READ_ROOTS = rules.ReadPathRoots(
    workspace=Path("/ws"), repositories=Path("/app/repositories"), worktrees=Path("/app/worktrees"),
    home=Path("/home/me"), epic_repos={"E0005": "pivan"},
)


@pytest.mark.parametrize(("raw", "expected"), [
    pytest.param("", "(unknown)", id="empty"),
    pytest.param("docs/a.md", "docs/a.md", id="relative-unchanged"),
    pytest.param("/ws/epics/E0005-x/INDEX.md", "epics/E0005-x/INDEX.md", id="workspace"),
    pytest.param("/ws/./README.md", "README.md", id="normalized-dots"),
    pytest.param("/app/harness-skills/abc123/.agents/skills/task/SKILL.md", "skills/task/SKILL.md",
                 id="skill-generation"),
    pytest.param("/app/repositories/pivan/docs/a.md", "pivan:docs/a.md", id="primary-clone"),
    pytest.param("/app/worktrees/pivan/e0005-t1-x/docs/a.md", "pivan:docs/a.md", id="app-worktree"),
    pytest.param("/app/worktrees/pivan/e0005-t1-x/src-tauri/harness-skills/.agents/skills/task/SKILL.md",
                 "pivan:src-tauri/harness-skills/.agents/skills/task/SKILL.md", id="skill-source-in-worktree"),
    pytest.param("/ws/scratch.noindex/E0005/T0001/source-worktree/docs/a.md", "pivan:docs/a.md",
                 id="scratch-default-alias"),
    pytest.param("/ws/scratch.noindex/E0005/T0001/source-worktrees/pivan/docs/a.md", "pivan:docs/a.md",
                 id="scratch-named-alias"),
    pytest.param("/ws/scratch.noindex/E0009/T0001/source-worktree/docs/a.md",
                 "scratch.noindex/E0009/T0001/source-worktree/docs/a.md", id="scratch-unknown-epic-repo"),
    pytest.param("/ws/scratch.noindex/E0005/T0001/evidence/a.md", "scratch.noindex/E0005/T0001/evidence/a.md",
                 id="scratch-other"),
    pytest.param("/home/me/notes/a.md", "~/notes/a.md", id="home"),
    pytest.param("/etc/hosts", "/etc/hosts", id="other-absolute"),
    pytest.param("/app/worktrees/pivan", "/app/worktrees/pivan", id="worktree-root-only"),
])
def test_normalize_read_path(raw, expected):
    assert normalize_read_path(raw, READ_ROOTS) == expected
    assert normalize_read_path(expected, READ_ROOTS) == expected


def read_message(paths):
    return message("assistant", [
        {"type": "toolCall", "name": "read", "id": f"read-{i}",
         "arguments": {"path": path, "offset": 40, "limit": 2}} for i, path in enumerate(paths)
    ])


def read_result(i, content, error=False):
    return message("toolResult", content, toolName="read", toolCallId=f"read-{i}", isError=error)


@pytest.mark.parametrize(("raw", "limit", "expected"), [
    pytest.param("rg docs/" + "ghp_" + "Z" * 36 + ".md", 15, "rg docs/[redact", id="redact-before-truncating"),
    pytest.param("docs/admin@example.com.md", 80, "docs/[redacted]", id="path"),
    pytest.param("API_TOKEN='two words' cmd", 80, "[redacted] cmd", id="assignment"),
    pytest.param('cmd --password="two \\" words" x', 80, "cmd [redacted] x", id="quoted-option"),
    pytest.param("cmd https://name:pass@example.org/x", 80, "cmd https://[redacted]@example.org/x", id="url"),
    pytest.param("printf x <<'END'\nundisclosed body\nEND", 80, "printf x <<'END'", id="only-first-line"),
    pytest.param("rg\t --files\x1b", 80, "rg --files", id="control-characters"),
    pytest.param("rg --files", 0, "", id="disabled"),
])
def test_redacted_input_hint(raw, limit, expected):
    assert redact_input_hint(raw, limit) == expected


def test_largest_tool_results_rank_by_text_size_and_keep_source_position():
    body = "private result text"
    token = "ghp_" + "Z" * 36
    rows = [read_message(["docs/a.md"]), message("assistant", [
        {"type": "toolCall", "name": "bash", "id": "shell", "arguments": {"command": "rg " + token}},
        {"type": "toolCall", "name": "write", "id": "empty", "arguments": {"path": "out"}},
    ]), message("toolResult", [{"type": "image", "data": "blobs"}], toolName="write", toolCallId="empty"),
        read_result(0, body), message("toolResult", [{"type": "text", "text": "é😀"}, {"text": body}],
                                    toolName="bash", toolCallId="shell"),
        message("toolResult", body, toolName="other", toolCallId="no-paired-call")]
    summary = rules.parse_session(Path("s.jsonl"), rows, max_snippets=2, include_largest_results=True)
    agg = rules.summarize([summary], Path("/sessions"), Path("/ws"))
    assert agg.sessions[0]["largest_tool_results"] == [
        {"returned_chars": len(body) + 3, "result": 3, "tool": "bash", "input_hint": "rg [redacted]"},
        {"returned_chars": len(body), "result": 2, "tool": "read", "input_hint": "docs/a.md"},
    ]
    for render in (rules.render_json, rules.render_text, rules.render_markdown):
        text = render(agg)
        assert "rg [redacted]" in text
        assert body not in text and token not in text
    all_rows = rules.parse_session(Path("s.jsonl"), rows, include_largest_results=True)
    assert rules.session_public_dict(all_rows)["largest_tool_results"][-1] == {
        "returned_chars": len(body), "result": 4, "tool": "other", "input_hint": "",
    }


def test_aggregate_ranks_by_returned_chars_across_full_sessions():
    partial = "é😀\nprivate partial content"
    first = rules.parse_session(Path("first.jsonl"), [read_message([
        "/app/repositories/pivan/docs/shared.md", "/ws/short.md", "/ws/short.md", "/ws/short.md",
        "/app/worktrees/pivan/e0005-t1-x/docs/shared.md", "/ws/short.md",
    ]), read_result(4, [{"type": "text", "text": partial}, {"type": "image", "data": "image bytes"}]),
        read_result(1, "abc"), read_result(0, "12"), read_result(2, "!", error=True),
    ], top_reads=1, read_roots=READ_ROOTS)
    second = rules.parse_session(Path("second.jsonl"), [read_message([
        "/ws/short.md", "/ws/scratch.noindex/E0005/T0001/source-worktree/docs/shared.md",
    ]), read_result(1, "345"), read_result(0, ""), read_result(8, "unmatched"),
        message("toolResult", "abcde", toolName="bash"),
    ], top_reads=1)
    quiet = rules.parse_session(Path("quiet.jsonl"), [read_message(["/ws/excluded.md"]), read_result(0, "x" * 100)])
    rules.apply_min_tools(quiet, 2)

    report = rules.summarize([first, second, quiet], Path("/sessions"), Path("/ws"), top_reads=2,
                             read_roots=READ_ROOTS)
    assert [s["top_reads"] for s in report.sessions] == [[("short.md", 4)], [("/ws/short.md", 1)]]
    assert (report.scanned, report.skipped, report.total_reads) == (2, 1, 8)
    shared_chars = len(partial) + 5
    assert report.top_reads == [ReadHotspot("pivan:docs/shared.md", 3, shared_chars, 2),
                                ReadHotspot("short.md", 5, 3, 2)]
    assert {group: data["chars"] for group, data in report.tool_output_shares.items()} == {
        "docs": shared_chars + 3, "command output": 5, "other tool output": 10,
    }
    assert report.tool_output_shares["command output"]["percent"] == round(500 / (shared_chars + 18), 1)
    for render in (rules.render_json, rules.render_text, rules.render_markdown):
        assert partial not in render(report)
        assert "private partial content" not in render(report)


def test_hotspot_ties_use_read_count_then_path():
    session = rules.parse_session(Path("a.jsonl"), [read_message(["c", "b", "c", "a", "b"])])
    report = rules.summarize([session], Path("/sessions"), Path("/ws"), top_reads=2)
    assert report.top_reads == [ReadHotspot("b", 2, 0, 0), ReadHotspot("c", 2, 0, 0)]


def test_read_aliases_fold_into_one_row_and_distinct_skills_stay_apart():
    rows = [read_message([
        "/app/harness-skills/g1/.agents/skills/task/SKILL.md",
        "/app/harness-skills/g2/.agents/skills/epic/SKILL.md",
        "/ws/scratch.noindex/E0005/T0001/source-worktree/docs/a.md",
        "/app/worktrees/pivan/e0005-t2-y/docs/a.md",
    ])]
    session = rules.parse_session(Path("s.jsonl"), rows, read_roots=READ_ROOTS)
    assert session.read_count == 4
    assert session.unique_reads == 3
    other = rules.parse_session(Path("o.jsonl"), [read_message([
        "/app/repositories/pivan/docs/a.md", "/app/repositories/pivan/docs/a.md",
        "/app/harness-skills/g3/.agents/skills/task/SKILL.md",
    ])])
    report = rules.summarize([session, other], Path("/sessions"), Path("/ws"), read_roots=READ_ROOTS)
    assert {row.path: row.reads for row in report.top_reads} == {
        "pivan:docs/a.md": 4, "skills/task/SKILL.md": 2, "skills/epic/SKILL.md": 1,
    }


def test_aggregate_groups_by_epic_and_flags_candidates():
    first = rules.parse_session(Path("a.jsonl"), [
        message("user", "epics/E0006-x/T0112-foo"), read_message(["/ws/INDEX.md"] * 3),
        *[message("toolResult", "failed", toolName="read", isError=True)] * 4,
    ])
    second = rules.parse_session(Path("b.jsonl"), [
        message("user", "epics/E0007-y/T0331-bar"), read_message(["/ws/README.md"] * 2),
    ])
    report = rules.summarize([first, second], Path("/sessions"), Path("/ws"), top_reads=5)
    assert report.scanned == 2
    assert report.total_tools == 5
    assert report.calls_by_tool == {"read": 5}
    assert report.top_reads == [ReadHotspot("INDEX.md", 3, 0, 0), ReadHotspot("README.md", 2, 0, 0)]
    assert {hint["epic"] for hint in report.routing_hints if hint["kind"] == "epic"} == {"E0006", "E0007"}
    candidates = next(hint for hint in report.routing_hints if hint["kind"] == "harness_candidates")
    assert candidates["count"] == 1
    assert candidates["items"][0]["task_id"] == "T0112"


WORKSPACE = Path("/ws")
FRICTION_PATH = WORKSPACE / "epics/E0005-pivan/T1868-release/friction.md"
OLD_ENTRY = "### 2026-06-23 12:00 — old\n- Scope: task\n- Category: retry\n- Finding: Used token ghp_" + "Z" * 36
NEW_ENTRY = """### 2026-11-24 12:36 — task-pr ignored the worktree branch

- Scope: harness
- Type: tooling-breakdown
- Layer: cli
- Finding: Read main; derive the head from the selected worktree.
- Evidence: PR 1158 needed explicit --head.
- Cost: Retry of stage a | b.
- Recurs: epics/E0007-x/T0391-y/friction.md
"""
IMPROVEMENT_ENTRY = """### 2026-12-04 12:00 — reusable smoke recipe

- Scope: harness
- Type: improvement
- Layer: repo-recipe
- Finding: One documented smoke command would cover both apps.
- Evidence: smoke run in session 22.
- Cost: none (idea)
- Recurs: none
"""


def test_parse_mixed_friction_file():
    summary = rules.parse_friction_file(FRICTION_PATH, WORKSPACE, "\n\n".join([OLD_ENTRY, NEW_ENTRY, IMPROVEMENT_ENTRY]))
    assert (summary.task_id, summary.epic, summary.version, summary.entry_count) == ("T1868", "E0005", "", 3)
    assert summary.categories == {"retry": 1, "uncategorized": 2}
    assert summary.layers == {"cli": 1, "repo-recipe": 1}
    old, new, idea = summary.entries
    assert (old["scope"], old["category"]) == ("task", "retry")
    assert "ghp_" not in old["snippet"] and "[redacted]" in old["finding"]
    assert (new["type"], new["layer"], new["cost"], new["routed_to"]) == (
        "tooling-breakdown", "cli", "Retry of stage a | b.", "",
    )
    assert "T0391" in new["recurs"]
    assert (idea["type"], idea["layer"]) == ("improvement", "repo-recipe")


def test_new_friction_fields_are_redacted():
    text = NEW_ENTRY.replace("Layer: cli", "Layer: cli ghp_" + "Z" * 36).replace(
        "epics/E0007-x/T0391-y/friction.md", "admin@example.com").replace(
        "Retry of stage a | b.", "Operator admin@example.com had to intervene.")
    entry, = rules.parse_friction_entries(FRICTION_PATH, WORKSPACE, text)
    assert entry.layer == "cli [redacted]"
    assert entry.recurs == "[redacted]"
    assert entry.cost == "Operator [redacted] had to intervene."


def test_recent_entries_choose_newest_across_files():
    a = WORKSPACE / "epics/E0001-x/T0001-a/friction.md"
    b = WORKSPACE / "epics/E0002-y/T0002-b/friction.md"
    entries = rules.parse_friction_entries(a, WORKSPACE, OLD_ENTRY + "\n" + IMPROVEMENT_ENTRY)
    entries += rules.parse_friction_entries(b, WORKSPACE, NEW_ENTRY)
    recent = rules.newest_friction_entries(entries, 2)
    assert [entry["task_id"] for entry in recent] == ["T0001", "T0002"]
    assert [entry["label"] for entry in recent] == ["reusable smoke recipe", "task-pr ignored the worktree branch"]
    assert rules.newest_friction_entries(entries, 0) == []


def report(friction_text, thinking=False):
    session = rules.parse_session(Path("t.jsonl"), [
        message("user", "Task: T0116 sample"),
        message("assistant", [
            {"type": "thinking", "thinking": "Need to read docs"},
            {"type": "toolCall", "name": "read", "arguments": {"path": "/ws/INDEX.md"}},
        ]),
        message("toolResult", "error: fixture", toolName="bash", isError=True),
    ], include_thinking_signals=thinking)
    friction = rules.parse_friction_file(FRICTION_PATH, WORKSPACE, friction_text)
    return rules.summarize([session], Path("/sessions"), WORKSPACE, friction_files=[friction])


def test_default_renderers_and_legacy_json_shape():
    agg = report(OLD_ENTRY)
    data = json.loads(rules.render_json(agg))
    assert data["scanned"] == data["friction_files_scanned"] == data["friction_entries"] == 1
    assert data["sessions"][0]["task_id"] == "T0116"
    assert data["friction_categories"] == {"retry": 1}
    assert not {"friction_types", "friction_layers", "recent_friction_entries", "thinking_signals"} & data.keys()
    assert set(data["sessions"][0]) == {
        "file", "name", "cwd", "task_id", "slug", "epic", "first_user", "tool_count", "calls_by_tool",
        "read_count", "unique_reads", "top_reads", "bash_count", "failure_count", "failures_by_category",
        "failure_samples", "correction_count", "correction_samples", "skipped", "skip_reason",
    }
    friction_file, = data["friction_files"]
    assert not {"types", "layers"} & friction_file.keys()
    assert set(friction_file["entries"][0]) == {
        "timestamp", "label", "scope", "category", "finding", "evidence", "routed_to", "snippet",
        "file", "epic", "task_id", "slug", "version",
    }
    text = rules.render_text(agg)
    assert all(part in text for part in ("Pi session friction scan", "Top read hotspots:", "INDEX.md", "bash_failure", "Friction files:"))
    md = rules.render_markdown(agg)
    assert all(part in md for part in ("# Pi Session Friction Scan", "| Tool | Count |",
                                      "| Path | Reads | Returned chars | Sessions |", "## Friction files"))


def test_renderers_include_opt_in_thinking():
    agg = report(NEW_ENTRY, thinking=True)
    data = json.loads(rules.render_json(agg))
    assert data["thinking_signals"]["record_count"] == data["sessions"][0]["thinking_signals"]["record_count"] == 1
    assert "Thinking signals" in rules.render_text(agg)
    md = rules.render_markdown(agg)
    assert "## Thinking signals" in md and "## Per-session thinking signals" in md


def test_renderers_include_friction_fields_and_recent_entries():
    text = "\n\n".join([OLD_ENTRY, NEW_ENTRY, IMPROVEMENT_ENTRY])
    agg = report(text)
    data = json.loads(rules.render_json(agg))
    assert data["friction_layers"] == {"cli": 1, "repo-recipe": 1}
    assert data["friction_types"] == {"tooling-breakdown": 1, "improvement": 1}
    assert data["friction_files"][0]["entries"][1]["cost"] == "Retry of stage a | b."
    assert "cost: Retry of stage a | b." in rules.render_text(agg)
    assert "cost: Retry of stage a | b." in rules.render_markdown(agg)

    entries = rules.parse_friction_entries(FRICTION_PATH, WORKSPACE, text)
    agg.recent_friction_entries = rules.newest_friction_entries(entries, 3)
    data = json.loads(rules.render_json(agg))
    assert data["friction_entries"] == 3
    assert data["recent_friction_entries"][0]["cost"] == "none (idea)"
    assert "cost" not in data["recent_friction_entries"][-1]
    md = rules.render_markdown(agg)
    assert all(part in md for part in ("## Recent unprocessed friction entries (newest 3)", "tooling-breakdown / cli",
                                      "| Finding | Cost | Recurs / routed |", "| Retry of stage a \\| b. |"))
    assert "## Friction files" not in md
    rendered = rules.render_text(agg)
    assert "Recent unprocessed friction entries (newest 3):" in rendered
    assert "(cost: Retry of stage a | b.)" in rendered
