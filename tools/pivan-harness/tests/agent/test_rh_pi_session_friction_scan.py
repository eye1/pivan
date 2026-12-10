import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-pi-session-friction-scan.py"

spec = importlib.util.spec_from_file_location("rh_pi_session_friction_scan", SCRIPT)
mod = importlib.util.module_from_spec(spec)
sys.modules["rh_pi_session_friction_scan"] = mod
spec.loader.exec_module(mod)


def make_message(role, content, tool_name=None, is_error=None, tool_call_id="tc-1"):
    msg = {"role": role, "content": content}
    if tool_name is not None:
        msg["toolName"] = tool_name
        msg["toolCallId"] = tool_call_id
    if is_error is not None:
        msg["isError"] = is_error
    return {"type": "message", "id": "m1", "timestamp": "2026-06-19T20:00:00.000Z", "message": msg}


def write_jsonl(path: Path, rows):
    with path.open("w") as fh:
        for row in rows:
            fh.write(json.dumps(row) + "\n")


class TestEncodeAndDiscovery(unittest.TestCase):
    def test_encode_workspace_root(self):
        encoded = mod.encode_workspace_root(Path("/Users/eyeone/IdeaProjects/pivan-workspace"))
        self.assertEqual(encoded, "--Users-eyeone-IdeaProjects-pivan-workspace--")

    def test_encode_simple_path(self):
        self.assertEqual(mod.encode_workspace_root(Path("/home/foo/proj")), "--home-foo-proj--")

    def test_discover_session_dir_direct(self):
        with tempfile.TemporaryDirectory() as tmp:
            pi_root = Path(tmp)
            workspace = Path("/Users/eyeone/IdeaProjects/pivan-workspace")
            expected = pi_root / mod.encode_workspace_root(workspace)
            expected.mkdir(parents=True)
            found = mod.discover_session_dir(workspace, pi_root)
            self.assertEqual(found, expected)

    def test_discover_returns_none_when_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(mod.discover_session_dir(Path("/no/such/workspace"), Path(tmp) / "sessions"))

    def test_iter_session_files_deterministic(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            import os, time
            a = d / "a.jsonl"; a.write_text("{}")
            b = d / "b.jsonl"; b.write_text("{}")
            c = d / "c.jsonl"; c.write_text("{}")
            for i, p in enumerate([a, b, c]):
                os.utime(p, (i, i))
            files = mod.iter_session_files(d, 2)
            self.assertEqual([f.name for f in files], ["c.jsonl", "b.jsonl"])


class TestParsing(unittest.TestCase):
    def test_load_rows_skips_malformed(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "s.jsonl"
            p.write_text('{"type":"session"}\nnot json\n{"type":"x"}\n\n')
            rows = mod.load_rows(p)
            self.assertEqual(len(rows), 2)

    def test_text_of_content_string(self):
        self.assertEqual(mod.text_of_content("hello"), "hello")

    def test_text_of_content_list_skips_thinking(self):
        content = [
            {"type": "thinking", "text": "hidden"},
            {"type": "text", "text": "visible"},
        ]
        self.assertEqual(mod.text_of_content(content), "visible")

    def test_text_of_content_handles_non_dict_parts(self):
        self.assertEqual(mod.text_of_content(["raw"]), "raw")


class TestThinkingSignals(unittest.TestCase):
    def test_extracts_direct_thinking_text(self):
        part = {"type": "thinking", "thinking": "Need to read docs and verify checklist state."}
        self.assertEqual(mod.extract_thinking_texts(part), ["Need to read docs and verify checklist state."])

    def test_extracts_thinking_signature_summary(self):
        part = {
            "type": "thinking",
            "thinkingSignature": json.dumps({
                "summary": "Maybe search files for workflow gaps.",
                "encrypted_content": "do-not-parse",
            }),
        }
        self.assertEqual(mod.extract_thinking_texts(part), ["Maybe search files for workflow gaps."])

    def test_malformed_thinking_signature_is_ignored(self):
        part = {"type": "thinking", "thinkingSignature": "{not-json", "encrypted_content": "secret"}
        self.assertEqual(mod.extract_thinking_texts(part), [])
        summary = mod.summarize_thinking_parts([part])
        self.assertEqual(summary["record_count"], 1)
        self.assertEqual(summary["text_chars"], 0)

    def test_thinking_signal_categories_and_redaction(self):
        part = {
            "type": "thinking",
            "thinking": "Need to read plan.md, maybe verify workflow tool gap with admin@example.com",
        }
        summary = mod.summarize_thinking_parts([part], max_snippets=5, snippet_chars=200)
        signals = summary["signals_by_category"]
        self.assertEqual(signals["research_planning"], 1)
        self.assertEqual(signals["uncertainty_assumption"], 1)
        self.assertEqual(signals["task_state_workflow"], 1)
        self.assertEqual(signals["tooling_gap_manual_retry"], 1)
        rendered = " ".join(item["snippet"] for item in summary["snippets"])
        self.assertNotIn("admin@example.com", rendered)
        self.assertIn("[redacted]", rendered)

    def test_parse_session_thinking_signals_are_opt_in(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "s.jsonl"
            rows = [
                make_message("user", [{"type": "text", "text": "Task: T0116 foo"}]),
                make_message("assistant", [
                    {"type": "thinking", "thinking": "Need to search docs and verify checklist workflow."},
                    {"type": "toolCall", "id": "tc-1", "name": "read", "arguments": {"path": "/ws/x"}},
                ]),
            ]
            write_jsonl(p, rows)
            default_summary = mod.parse_session(p, mod.load_rows(p))
            self.assertIsNone(default_summary.thinking_signals)
            opt_in_summary = mod.parse_session(p, mod.load_rows(p), include_thinking_signals=True)
            self.assertEqual(opt_in_summary.thinking_signals["record_count"], 1)
            self.assertEqual(opt_in_summary.thinking_signals["signals_by_category"]["research_planning"], 1)
            self.assertEqual(opt_in_summary.tool_count, 1)


class TestFailureCategorization(unittest.TestCase):
    def test_bash_real_failure_regex(self):
        self.assertEqual(mod.categorize_failure("bash", True, "Command exited with code 2"), "bash_failure")

    def test_bash_nonzero_exit_without_failure_words(self):
        self.assertEqual(mod.categorize_failure("bash", True, "no output here at all"), "bash_nonzero_exit")

    def test_bash_regex_hit_without_error_flag(self):
        self.assertIsNone(mod.categorize_failure("bash", False, "fatal: not a git repository"))

    def test_bash_successful_test_output(self):
        self.assertIsNone(mod.categorize_failure("bash", False, "test result: ok. 176 passed; 0 failed"))

    def test_bash_clean(self):
        self.assertIsNone(mod.categorize_failure("bash", False, "all tests passed"))

    def test_read_failure_enoent(self):
        self.assertEqual(mod.categorize_failure("read", True, "ENOENT: no such file"), "read_failure")

    def test_read_clean_file_contents_not_overcounted(self):
        self.assertIsNone(mod.categorize_failure("read", False, "the tests failed earlier\n" * 50))

    def test_edit_failure(self):
        self.assertEqual(mod.categorize_failure("edit", True, "oldText did not match"), "edit_failure")

    def test_other_tool_error(self):
        self.assertEqual(mod.categorize_failure("write", True, ""), "edit_failure")
        self.assertEqual(mod.categorize_failure("grep", True, ""), "tool_failure")
        self.assertIsNone(mod.categorize_failure("grep", False, "ok"))


class TestCorrections(unittest.TestCase):
    def test_first_user_not_correction(self):
        self.assertFalse(mod.is_correction_message("stop everything", True))

    def test_boilerplate_not_correction(self):
        self.assertFalse(mod.is_correction_message(
            "You are the single Pivan Kanban task-run session for T0332 blah " * 5, False))
        self.assertFalse(mod.is_correction_message("Questionnaire answers: foo bar", False))

    def test_long_message_not_correction(self):
        self.assertFalse(mod.is_correction_message("stop " * 300, False))

    def test_real_corrections(self):
        self.assertTrue(mod.is_correction_message("stop, that is wrong", False))
        self.assertTrue(mod.is_correction_message("no, do it the other way", False))
        self.assertTrue(mod.is_correction_message("try again, also create the task", False))
        self.assertTrue(mod.is_correction_message("actually, revert that change", False))

    def test_stop_condition_not_correction(self):
        self.assertFalse(mod.is_correction_message(
            "continue until you reach a real stop condition", False))

    def test_no_matches_not_correction(self):
        self.assertFalse(mod.is_correction_message("no matches found in the index", False))


class TestRedaction(unittest.TestCase):
    def test_redacts_github_token(self):
        out = mod.redact("value ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ1234567890 end", 200)
        self.assertNotIn("ghp_", out)
        self.assertIn("[redacted]", out)

    def test_redacts_openai_key(self):
        out = mod.redact("key sk-abcdefghijklmnopqrstuvwxyz0123456789 end", 200)
        self.assertNotIn("sk-", out)

    def test_redacts_email(self):
        out = mod.redact("contact admin@example.com now", 200)
        self.assertNotIn("admin@example.com", out)

    def test_redacts_long_hex(self):
        out = mod.redact("sha " + "a" * 50, 200)
        self.assertNotIn("a" * 50, out)

    def test_bounds_length(self):
        out = mod.redact("x" * 1000, 50)
        self.assertLessEqual(len(out), 60)

    def test_collapses_whitespace(self):
        out = mod.redact("line1\n\n   line2\tline3", 200)
        self.assertNotIn("\n", out)
        self.assertNotIn("\t", out)


class TestDetectTaskRef(unittest.TestCase):
    def test_detects_task_and_epic_from_path(self):
        ref = mod.detect_task_ref("T0112 session", "Task path: epics/E0001-harness-improvements/T0112-foo")
        self.assertEqual(ref["task_id"], "T0112")
        self.assertEqual(ref["epic"], "E0001")
        self.assertEqual(ref["slug"], "foo")

    def test_detects_task_only(self):
        ref = mod.detect_task_ref("", "Task: T0331 rust refactor")
        self.assertEqual(ref["task_id"], "T0331")
        self.assertEqual(ref["epic"], "")

    def test_no_match(self):
        ref = mod.detect_task_ref("", "just a regular session")
        self.assertEqual(ref, {"task_id": "", "slug": "", "epic": ""})


class TestParseSession(unittest.TestCase):
    def test_parse_session_aggregates_tools_reads_failures(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "session.jsonl"
            rows = [
                {"type": "session", "cwd": "/ws"},
                {"type": "session_info", "name": "T0112 foo for epics/E0006-bar"},
                make_message("user", [{"type": "text", "text": "Task: T0112 foo"}]),
                make_message("assistant", [
                    {"type": "toolCall", "id": "tc-1", "name": "read", "arguments": {"path": "/ws/INDEX.md"}},
                ]),
                make_message("assistant", [
                    {"type": "toolCall", "id": "tc-2", "name": "bash", "arguments": {"command": "ls"}},
                ]),
                make_message("toolResult", [{"type": "text", "text": "file contents"}], tool_name="read", is_error=False, tool_call_id="tc-1"),
                make_message("toolResult", [{"type": "text", "text": "Command exited with code 2"}], tool_name="bash", is_error=True, tool_call_id="tc-2"),
                make_message("user", [{"type": "text", "text": "no, stop that is wrong"}]),
            ]
            write_jsonl(p, rows)
            summary = mod.parse_session(p, mod.load_rows(p))
            self.assertEqual(summary.task_id, "T0112")
            self.assertEqual(summary.epic, "E0006")
            self.assertEqual(summary.tool_count, 2)
            self.assertEqual(summary.read_count, 1)
            self.assertEqual(summary.unique_reads, 1)
            self.assertEqual(summary.bash_count, 1)
            self.assertEqual(summary.failure_count, 1)
            self.assertEqual(summary.failures_by_category["bash_failure"], 1)
            self.assertEqual(summary.correction_count, 1)
            self.assertEqual(summary.calls_by_tool["read"], 1)
            self.assertEqual(summary.calls_by_tool["bash"], 1)

    def test_parse_session_tolerates_malformed_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "s.jsonl"
            p.write_text("garbage\n" + json.dumps(make_message("user", [{"type": "text", "text": "hi"}])) + "\n")
            summary = mod.parse_session(p, mod.load_rows(p))
            self.assertEqual(summary.tool_count, 0)


class TestSummarizeAndRouting(unittest.TestCase):
    def test_aggregate_groups_by_epic_and_flags_candidates(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            ws = Path("/ws")
            s1 = mod.SessionSummary(file="a.jsonl", name="T0112 a epics/E0006-x", cwd="/ws",
                                     task_id="T0112", slug="a", epic="E0006", first_user="",
                                     tool_count=10, calls_by_tool={"read": 10}, read_count=10,
                                     unique_reads=5, top_reads=[("/ws/INDEX.md", 3)],
                                     bash_count=0, failure_count=4, failures_by_category={"bash_failure": 4},
                                     failure_samples=[], correction_count=0, correction_samples=[])
            s2 = mod.SessionSummary(file="b.jsonl", name="T0331 b epics/E0007-y", cwd="/ws",
                                     task_id="T0331", slug="b", epic="E0007", first_user="",
                                     tool_count=2, calls_by_tool={"read": 2}, read_count=2,
                                     unique_reads=2, top_reads=[("/ws/README.md", 2)],
                                     bash_count=0, failure_count=0, failures_by_category={},
                                     failure_samples=[], correction_count=0, correction_samples=[])
            agg = mod.summarize([s1, s2], d, ws, top_reads=5)
            self.assertEqual(agg.scanned, 2)
            self.assertEqual(agg.total_tools, 12)
            self.assertEqual(agg.calls_by_tool["read"], 12)
            self.assertIn(("INDEX.md", 3), agg.top_reads)
            epics = [h for h in agg.routing_hints if h["kind"] == "epic"]
            self.assertEqual({h["epic"] for h in epics}, {"E0006", "E0007"})
            cand = [h for h in agg.routing_hints if h["kind"] == "harness_candidates"][0]
            self.assertEqual(cand["count"], 1)
            self.assertEqual(cand["items"][0]["task_id"], "T0112")

    def test_min_tools_skip(self):
        s = mod.SessionSummary(file="a.jsonl", name="", cwd="", task_id="", slug="", epic="",
                               first_user="", tool_count=1, calls_by_tool={}, read_count=0,
                               unique_reads=0, top_reads=[], bash_count=0, failure_count=0,
                               failures_by_category={}, failure_samples=[], correction_count=0,
                               correction_samples=[], skipped=True, skip_reason="low tools")
        agg = mod.summarize([s], Path("/tmp"), Path("/ws"))
        self.assertEqual(agg.scanned, 0)
        self.assertEqual(agg.skipped, 1)


class TestRenderers(unittest.TestCase):
    def setUp(self):
        self.s = mod.SessionSummary(file="a.jsonl", name="n", cwd="/ws", task_id="T0112", slug="a",
                                     epic="E0006", first_user="", tool_count=3, calls_by_tool={"read": 3},
                                     read_count=3, unique_reads=1, top_reads=[("/ws/INDEX.md", 3)],
                                     bash_count=0, failure_count=1, failures_by_category={"bash_failure": 1},
                                     failure_samples=[{"tool": "bash", "category": "bash_failure", "snippet": "err"}],
                                     correction_count=1, correction_samples=["stop, wrong"])
        self.agg = mod.summarize([self.s], Path("/tmp"), Path("/ws"), top_reads=5)

    def test_render_json_is_valid(self):
        data = json.loads(mod.render_json(self.agg))
        self.assertEqual(data["scanned"], 1)
        self.assertEqual(data["sessions"][0]["task_id"], "T0112")

    def test_render_text_has_sections(self):
        out = mod.render_text(self.agg)
        self.assertIn("Pi session friction scan", out)
        self.assertIn("Top read hotspots:", out)
        self.assertIn("INDEX.md", out)
        self.assertIn("bash_failure", out)

    def test_render_markdown_has_tables(self):
        out = mod.render_markdown(self.agg)
        self.assertIn("# Pi Session Friction Scan", out)
        self.assertIn("| Tool | Count |", out)
        self.assertIn("| Path | Reads |", out)

    def test_default_json_omits_thinking_fields(self):
        data = json.loads(mod.render_json(self.agg))
        self.assertNotIn("thinking_signals", data)
        self.assertNotIn("thinking_signals", data["sessions"][0])

    def test_renderers_include_thinking_when_opted_in(self):
        s = mod.SessionSummary(file="t.jsonl", name="n", cwd="/ws", task_id="T0116", slug="a",
                               epic="E0006", first_user="", tool_count=1, calls_by_tool={"read": 1},
                               read_count=1, unique_reads=1, top_reads=[], bash_count=0,
                               failure_count=0, failures_by_category={}, failure_samples=[],
                               correction_count=0, correction_samples=[],
                               thinking_signals={
                                   "record_count": 1,
                                   "text_chars": 42,
                                   "signals_by_category": {
                                       "research_planning": 1,
                                       "uncertainty_assumption": 1,
                                       "task_state_workflow": 0,
                                       "tooling_gap_manual_retry": 0,
                                   },
                                   "snippets": [{"category": "research_planning", "snippet": "Need to read docs"}],
                               })
        agg = mod.summarize([s], Path("/tmp"), Path("/ws"), top_reads=5)
        data = json.loads(mod.render_json(agg))
        self.assertEqual(data["thinking_signals"]["record_count"], 1)
        self.assertIn("Thinking signals", mod.render_text(agg))
        md = mod.render_markdown(agg)
        self.assertIn("## Thinking signals", md)
        self.assertIn("## Per-session thinking signals", md)


class TestOutputStability(unittest.TestCase):
    def test_two_runs_identical(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "s.jsonl"
            rows = [
                {"type": "session", "cwd": "/ws"},
                {"type": "session_info", "name": "T0112 foo epics/E0006-bar"},
                make_message("user", [{"type": "text", "text": "Task: T0112 foo"}]),
                make_message("assistant", [{"type": "toolCall", "id": "tc-1", "name": "read", "arguments": {"path": "/ws/x"}}]),
                make_message("toolResult", [{"type": "text", "text": "ok"}], tool_name="read", is_error=False, tool_call_id="tc-1"),
            ]
            write_jsonl(p, rows)
            a = mod.parse_session(p, mod.load_rows(p))
            b = mod.parse_session(p, mod.load_rows(p))
            self.assertEqual(json.dumps(asdict_safe(a), sort_keys=True),
                             json.dumps(asdict_safe(b), sort_keys=True))


def asdict_safe(s):
    return {
        "file": s.file, "task_id": s.task_id, "tool_count": s.tool_count,
        "read_count": s.read_count, "failure_count": s.failure_count,
        "correction_count": s.correction_count,
    }



class TestFrictionFiles(unittest.TestCase):
    def test_parse_friction_file_extracts_entries_and_redacts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = root / "epics" / "E0001-harness-improvements" / "T0121-friction-file-and-scan-only-helper" / "friction.md"
            f.parent.mkdir(parents=True)
            f.write_text("""← [checklist](checklist.md)

# Friction — Task T0121 (v1)

### 2026-06-23 12:00 — retry

- Scope: task
- Category: retry
- Finding: First command used token ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ1234567890 and failed.
- Evidence: bash exit 2 for helper
- Routed to: inline
""")
            summary = mod.parse_friction_file(f, root)
            self.assertEqual(summary.task_id, "T0121")
            self.assertEqual(summary.epic, "E0001")
            self.assertEqual(summary.version, "")
            self.assertEqual(summary.entry_count, 1)
            self.assertEqual(summary.categories["retry"], 1)
            entry = summary.entries[0]
            self.assertEqual(entry["scope"], "task")
            self.assertNotIn("ghp_", entry["snippet"])
            self.assertIn("[redacted]", entry["finding"])

    def test_discover_friction_files_is_deterministic(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            b = root / "epics" / "E0001-x" / "T0002-b" / "friction.md"
            a = root / "epics" / "E0001-x" / "T0001-a" / "friction.md"
            for f in (b, a):
                f.parent.mkdir(parents=True)
                f.write_text("# friction\n")
            found = mod.discover_friction_files(root)
            self.assertEqual([p.name for p in found], ["friction.md", "friction.md"])
            self.assertLess(str(found[0]), str(found[1]))

    def test_summarize_and_render_include_friction_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = root / "epics" / "E0001-harness-improvements" / "T0121-friction-file-and-scan-only-helper" / "friction.md"
            f.parent.mkdir(parents=True)
            f.write_text("""# Friction

### 2026-06-23 12:00 — ambiguity

- Scope: harness
- Category: ambiguity
- Finding: Operator had to clarify task-state routing.
- Evidence: prompt correction
- Routed to: E0001 proposal
""")
            friction = mod.parse_friction_file(f, root)
            agg = mod.summarize([], Path("/tmp/sessions"), root, friction_files=[friction])
            self.assertEqual(agg.friction_files_scanned, 1)
            self.assertEqual(agg.friction_entries, 1)
            data = json.loads(mod.render_json(agg))
            self.assertEqual(data["friction_categories"]["ambiguity"], 1)
            self.assertIn("Friction files", mod.render_text(agg))
            self.assertIn("## Friction files", mod.render_markdown(agg))


class TestFrictionFormatAndRecentEntries(unittest.TestCase):
    NEW_FORMAT = """# Friction

### 2026-11-24 12:36 — task-pr ignored the worktree branch

- Scope: harness
- Type: tooling-breakdown
- Layer: cli
- Finding: task-pr --repo . read main; derive the head from the selected worktree.
- Evidence: PR 1158 needed explicit --head.
- Cost: Two failed CI rounds.
- Recurs: epics/E0007-x/T0391-y/friction.md
"""

    def _write(self, root, rel, text):
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
        return f

    def test_new_fields_parse_and_routed_to_may_be_omitted(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = self._write(root, "epics/E0005-pivan/T1868-release/friction.md", self.NEW_FORMAT)
            summary = mod.parse_friction_file(f, root)
            entry = summary.entries[0]
            self.assertEqual(entry["type"], "tooling-breakdown")
            self.assertEqual(entry["layer"], "cli")
            self.assertEqual(entry["cost"], "Two failed CI rounds.")
            self.assertIn("T0391", entry["recurs"])
            self.assertEqual(entry["routed_to"], "")
            self.assertEqual(summary.layers, {"cli": 1})
            agg = mod.summarize([], Path("/tmp/sessions"), root, friction_files=[summary])
            data = json.loads(mod.render_json(agg))
            self.assertEqual(data["friction_layers"], {"cli": 1})
            self.assertEqual(data["friction_types"], {"tooling-breakdown": 1})
            self.assertEqual(data["friction_files"][0]["entries"][0]["cost"], "Two failed CI rounds.")
            self.assertIn("cost: Two failed CI rounds.", mod.render_text(agg))
            self.assertIn("cost: Two failed CI rounds.", mod.render_markdown(agg))

    def test_improvement_entry_parses_next_to_an_old_format_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = self._write(root, "epics/E0005-pivan/T1966-bar/friction.md", """# Friction

### 2026-06-23 12:00 — old

- Scope: task
- Category: retry
- Finding: x

### 2026-12-04 12:00 — reusable smoke recipe

- Scope: harness
- Type: improvement
- Layer: repo-recipe
- Finding: One documented smoke command would cover both apps.
- Evidence: smoke run in session 22.
- Cost: none (idea)
- Recurs: none
""")
            summary = mod.parse_friction_file(f, root)
            old, idea = summary.entries
            self.assertEqual(old["category"], "retry")
            self.assertEqual(idea["type"], "improvement")
            self.assertEqual(idea["layer"], "repo-recipe")
            agg = mod.summarize([], Path("/tmp/sessions"), root, friction_files=[summary])
            agg.recent_friction_entries = mod.recent_friction_entries([f], root, 5)
            data = json.loads(mod.render_json(agg))
            self.assertEqual(data["friction_types"], {"improvement": 1})
            self.assertEqual(data["recent_friction_entries"][0]["cost"], "none (idea)")
            self.assertNotIn("cost", data["recent_friction_entries"][1])
            self.assertEqual(agg.friction_entries, 2)

    def test_new_format_fields_are_redacted(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            text = self.NEW_FORMAT.replace("cli", "cli ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ1234567890").replace(
                "epics/E0007-x/T0391-y/friction.md", "admin@example.com").replace(
                "Two failed CI rounds.", "Operator admin@example.com had to intervene.")
            f = self._write(root, "epics/E0005-pivan/T1868-release/friction.md", text)
            entry = mod.parse_friction_file(f, root).entries[0]
            for key in ("layer", "recurs", "cost"):
                self.assertIn("[redacted]", entry[key])
            self.assertNotIn("ghp_", entry["layer"])
            self.assertNotIn("@example.com", entry["recurs"])
            self.assertNotIn("@example.com", entry["cost"])

    def test_legacy_only_files_keep_the_default_json_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = self._write(root, "epics/E0001-x/T0001-a/friction.md",
                            "### 2026-06-23 12:00 — old\n\n- Scope: task\n- Category: retry\n- Finding: x\n")
            agg = mod.summarize([], Path("/tmp/sessions"), root, friction_files=[mod.parse_friction_file(f, root)])
            data = json.loads(mod.render_json(agg))
            for key in ("friction_types", "friction_layers", "recent_friction_entries"):
                self.assertNotIn(key, data)
            friction_file = data["friction_files"][0]
            self.assertNotIn("types", friction_file)
            self.assertNotIn("layers", friction_file)
            self.assertEqual(
                set(friction_file["entries"][0]),
                {"timestamp", "label", "scope", "category", "finding", "evidence", "routed_to", "snippet",
                 "file", "epic", "task_id", "slug", "version"},
            )

    def test_recent_entries_are_newest_first_across_files_and_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            a = self._write(root, "epics/E0001-x/T0001-a/friction.md",
                            "### 2026-11-01 10:00 — oldest\n- Finding: a\n\n"
                            "### 2026-11-03 10:00 — newest\n- Finding: c\n")
            b = self._write(root, "epics/E0002-y/T0002-b/friction.md",
                            "### 2026-11-02 10:00 — middle\n- Finding: b\n")
            recent = mod.recent_friction_entries([a, b], root, 2)
            self.assertEqual([e["label"] for e in recent], ["newest", "middle"])
            self.assertEqual(recent[1]["task_id"], "T0002")
            self.assertEqual(mod.recent_friction_entries([a, b], root, 0), [])

    def test_recent_entries_render_as_markdown_table_with_escaped_cells(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            f = self._write(root, "epics/E0005-pivan/T1868-release/friction.md",
                            self.NEW_FORMAT.replace("Two failed CI rounds.", "Retry of stage a | b."))
            agg = mod.summarize([], Path("/tmp/sessions"), root, friction_files=[mod.parse_friction_file(f, root)])
            agg.recent_friction_entries = mod.recent_friction_entries([f], root, 5)
            md = mod.render_markdown(agg)
            self.assertIn("## Recent friction entries (newest 1)", md)
            self.assertIn("tooling-breakdown / cli", md)
            self.assertIn("| Finding | Cost | Recurs / routed |", md)
            self.assertIn("| Retry of stage a \\| b. |", md)
            self.assertNotIn("## Friction files", md)
            text = mod.render_text(agg)
            self.assertIn("Recent friction entries (newest 1):", text)
            self.assertIn("(cost: Retry of stage a | b.)", text)

    def test_cli_session_file_scans_exactly_one_file_and_recent_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "ws"
            self._write(root, "epics/E0005-pivan/T1868-release/friction.md", self.NEW_FORMAT)
            sdir = Path(tmp) / "sessions"
            sdir.mkdir()
            rows = [
                {"type": "session", "cwd": str(root)},
                make_message("assistant", [{"type": "toolCall", "id": "tc-1", "name": "read", "arguments": {"path": "/x"}}]),
                make_message("toolResult", [{"type": "text", "text": "ENOENT: no such file"}],
                             tool_name="read", is_error=True, tool_call_id="tc-1"),
            ]
            selected = sdir / "selected.jsonl"
            write_jsonl(selected, rows)
            write_jsonl(sdir / "other.jsonl", rows)
            proc = subprocess.run(
                ["python3", str(SCRIPT), "--session-file", str(selected), "--workspace-root", str(root),
                 "--min-tools", "0", "--recent-entries", "5", "--format", "json"],
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            data = json.loads(proc.stdout)
            self.assertEqual([s["file"] for s in data["sessions"]], ["selected.jsonl"])
            self.assertEqual(data["sessions"][0]["failures_by_category"], {"read_failure": 1})
            self.assertEqual(data["recent_friction_entries"][0]["layer"], "cli")
            self.assertEqual(data["recent_friction_entries"][0]["cost"], "Two failed CI rounds.")

    def test_cli_rejects_missing_session_file_and_conflicting_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = subprocess.run(
                ["python3", str(SCRIPT), "--session-file", str(Path(tmp) / "none.jsonl")],
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(missing.returncode, 1)
            self.assertIn("session file not found", missing.stderr)
            both = subprocess.run(
                ["python3", str(SCRIPT), "--session-file", "a.jsonl", "--session-dir", tmp],
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(both.returncode, 2)
            self.assertIn("not allowed with argument", both.stderr)


class TestScanOnlyCLI(unittest.TestCase):
    def test_removed_task_creation_flags_are_rejected_without_mutation(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            proposal = tmp_path / "proposal.json"
            proposal.write_text(json.dumps({"title": "x"}))
            proc = subprocess.run(
                ["python3", str(SCRIPT), "--generate-proposal", "--proposal-input", str(proposal),
                 "--epic-dir", str(tmp_path / "E0001-harness-improvements")],
                cwd=tmp,
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(proc.returncode, 2)
            self.assertIn("unrecognized arguments", proc.stderr)
            self.assertFalse((tmp_path / "E0001-harness-improvements").exists())


class TestCLI(unittest.TestCase):
    def test_cli_version(self):
        proc = subprocess.run(
            ["python3", str(SCRIPT), "--version"],
            text=True, capture_output=True, check=False,
        )
        self.assertEqual(proc.returncode, 0)
        self.assertIn("rh-pi-session-friction-scan.py", proc.stdout)

    def test_cli_scan_json_against_temp_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            pi_root = Path(tmp) / "sessions"
            ws = Path("/Users/eyeone/IdeaProjects/pivan-workspace")
            sdir = pi_root / mod.encode_workspace_root(ws)
            sdir.mkdir(parents=True)
            p = sdir / "s.jsonl"
            rows = [
                {"type": "session", "cwd": str(ws)},
                {"type": "session_info", "name": "T0112 foo epics/E0006-bar"},
                make_message("user", [{"type": "text", "text": "Task: T0112 foo"}]),
                make_message("assistant", [
                    {"type": "thinking", "thinkingSignature": json.dumps({"summary": "Maybe read docs for workflow gap."})},
                    {"type": "toolCall", "id": "tc-1", "name": "read", "arguments": {"path": str(ws) + "/INDEX.md"}},
                ]),
                make_message("toolResult", [{"type": "text", "text": "contents"}], tool_name="read", is_error=False, tool_call_id="tc-1"),
            ]
            write_jsonl(p, rows)
            proc = subprocess.run(
                ["python3", str(SCRIPT), "--session-dir", str(sdir),
                 "--workspace-root", str(ws), "--pi-root", str(pi_root),
                 "--format", "json", "--min-tools", "0"],
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            data = json.loads(proc.stdout)
            self.assertEqual(data["scanned"], 1)
            self.assertEqual(data["sessions"][0]["task_id"], "T0112")
            self.assertNotIn("thinking_signals", data)

            proc = subprocess.run(
                ["python3", str(SCRIPT), "--session-dir", str(sdir),
                 "--workspace-root", str(ws), "--pi-root", str(pi_root),
                 "--format", "json", "--min-tools", "0", "--include-thinking-signals"],
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            data = json.loads(proc.stdout)
            self.assertEqual(data["thinking_signals"]["record_count"], 1)
            self.assertEqual(data["sessions"][0]["thinking_signals"]["record_count"], 1)


if __name__ == "__main__":
    unittest.main()
