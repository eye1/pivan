from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

import pr_change_size as engine

VECTORS = json.loads((Path(__file__).resolve().parents[4] / "test-fixtures/change-size-format.json").read_text())


@pytest.mark.parametrize("case", VECTORS, ids=lambda case: case["name"])
def test_compact_character_format(case):
    counts = {"charsAdded": case["added"], "charsRemoved": case["removed"]}
    assert engine.format_character_delta(counts) == case["text"]


def git(repo, *args, env=None):
    base = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True,
                          env={**base, **(env or {})}).stdout.strip()


def commit(repo, message):
    git(repo, "add", "-A")
    git(repo, "commit", "-qm", message)
    return git(repo, "rev-parse", "HEAD")


def write(repo, path, content, *, binary=False):
    target = repo / path
    target.parent.mkdir(parents=True, exist_ok=True)
    if binary:
        target.write_bytes(content)
    else:
        target.write_text(content)


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    git(root, "init", "-q", "-b", "main")
    git(root, "config", "user.email", "t@example.invalid")
    git(root, "config", "user.name", "t")
    git(root, "config", "commit.gpgsign", "false")
    return root


def category(result, identifier):
    return next((row for row in result["categories"] if row["id"] == identifier), None)


def test_every_default_category_and_language_is_classified(repo):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    files = {
        "src/app.tsx": "const a = 1;\n", "src-tauri/src/lib.rs": "fn a() {}\n", "tools/pivan-harness/runtime/agent/x.py": "a = 1\n",
        "src/__tests__/app.test.ts": "it();\n", "tools/pivan-harness/tests/test_x.py": "def test_a(): pass\n",
        "docs/guide.md": "# Guide\n", "release-notes/unreleased/T1-x.md": "note\n",
        "src-tauri/harness-skills/.agents/skills/a/SKILL.md": "skill\n", "src-tauri/harness-prompts/p.md": "prompt\n",
        "package-lock.json": "{}\n", "src-tauri/Cargo.lock": "lock\n", ".github/workflows/ci.yml": "on: push\n",
        "scripts/run.sh": "echo hi\n", "odd/file.zzz": "x\n",
    }
    for path, content in files.items():
        write(repo, path, content)
    head = commit(repo, "all")
    result = engine.measure_commits(repo, base, head, include_files=True)
    by_path = {item["path"]: (item["category"], item["language"]) for item in result["files"]}
    assert by_path["src/app.tsx"] == ("production", "TypeScript")
    assert by_path["src-tauri/src/lib.rs"] == ("production", "Rust")
    assert by_path["tools/pivan-harness/runtime/agent/x.py"] == ("production", "Python")
    assert by_path["src/__tests__/app.test.ts"] == ("test", "TypeScript")
    assert by_path["tools/pivan-harness/tests/test_x.py"] == ("test", "Python")
    assert by_path["docs/guide.md"] == ("docs", "Markdown")
    assert by_path["release-notes/unreleased/T1-x.md"][0] == "release-notes"
    assert by_path["src-tauri/harness-skills/.agents/skills/a/SKILL.md"][0] == "shipped-guidance"
    assert by_path["src-tauri/harness-prompts/p.md"][0] == "shipped-guidance"
    assert by_path["package-lock.json"][0] == "generated" and by_path["src-tauri/Cargo.lock"][0] == "generated"
    assert by_path[".github/workflows/ci.yml"] == ("supporting", "YAML")
    assert by_path["scripts/run.sh"] == ("supporting", "Shell")
    assert by_path["odd/file.zzz"] == ("supporting", "other")


def test_lockfiles_are_shown_but_excluded_from_the_headline(repo):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    write(repo, "src/a.ts", "a\nb\n")
    write(repo, "package-lock.json", "l1\nl2\nl3\n")
    head = commit(repo, "x")
    result = engine.measure_commits(repo, base, head)
    assert result["totals"]["headline"]["files"] == 1 and result["totals"]["headline"]["linesAdded"] == 2
    assert result["totals"]["all"]["linesAdded"] == 5
    lock = category(result, "generated")
    assert lock["linesAdded"] == 3 and lock["headline"] is False


def test_whitespace_only_changes_count_nothing_and_characters_ignore_whitespace(repo):
    write(repo, "src/a.ts", "a b\nc d\nkeep\n")
    base = commit(repo, "seed")
    write(repo, "src/a.ts", "a  b\n  c d\nkeep\nnew line\n")
    head = commit(repo, "ws")
    result = engine.measure_commits(repo, base, head)
    production = category(result, "production")
    assert (production["linesAdded"], production["linesRemoved"]) == (1, 0)
    assert (production["charsAdded"], production["charsRemoved"]) == (7, 0)
    write(repo, "src/b.ts", "x\ny\n")
    base2 = commit(repo, "b")
    write(repo, "src/b.ts", "x \n\ty\n")
    head2 = commit(repo, "ws-only")
    empty = engine.measure_commits(repo, base2, head2)
    assert empty["totals"]["all"]["files"] == 0 and empty["categories"] == []


def test_crlf_only_change_counts_nothing(repo):
    write(repo, "src/a.ts", "one\ntwo\n")
    base = commit(repo, "seed")
    write(repo, "src/a.ts", "one\r\ntwo\r\n", binary=False)
    (repo / "src/a.ts").write_bytes(b"one\r\ntwo\r\n")
    head = commit(repo, "crlf")
    assert engine.measure_commits(repo, base, head)["totals"]["all"]["files"] == 0


def test_rename_is_reported_separately_and_counts_only_its_edit(repo):
    write(repo, "src/old.ts", "".join(f"line{i}\n" for i in range(20)))
    base = commit(repo, "seed")
    git(repo, "mv", "src/old.ts", "src/new.ts")
    write(repo, "src/new.ts", "".join(f"line{i}\n" for i in range(19)) + "changed\n")
    head = commit(repo, "rename")
    result = engine.measure_commits(repo, base, head)
    assert result["renameCount"] == 1
    assert result["renames"][0]["from"] == "src/old.ts" and result["renames"][0]["to"] == "src/new.ts"
    production = category(result, "production")
    assert (production["files"], production["linesAdded"], production["linesRemoved"]) == (1, 1, 1)


def test_binary_and_mode_only_changes_count_as_files_without_lines(repo):
    write(repo, "assets/logo.png", b"\x00\x01\x02", binary=True)
    write(repo, "scripts/run.sh", "echo hi\n")
    base = commit(repo, "seed")
    write(repo, "assets/logo.png", b"\x00\x09\x09\x09", binary=True)
    (repo / "scripts/run.sh").chmod(0o755)
    head = commit(repo, "bin")
    result = engine.measure_commits(repo, base, head, include_files=True)
    by_path = {item["path"]: item for item in result["files"]}
    assert by_path["assets/logo.png"]["binary"] is True
    assert by_path["assets/logo.png"]["linesAdded"] == 0
    assert result["binaryFiles"] == 1
    assert by_path["scripts/run.sh"]["linesAdded"] == 0


def test_non_utf8_text_does_not_fail(repo):
    write(repo, "src/a.ts", "ok\n")
    base = commit(repo, "seed")
    (repo / "src/a.ts").write_bytes(b"ok\n\xff\xfe caf\xe9\n")
    head = commit(repo, "latin1")
    assert engine.measure_commits(repo, base, head)["totals"]["all"]["linesAdded"] == 1


def test_submodule_and_symlink_entries_are_files_only(repo):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    git(repo, "update-index", "--add", "--cacheinfo", f"160000,{base},vendor/mod")
    (repo / "link").symlink_to("README.md")
    git(repo, "add", "link")
    git(repo, "commit", "-qm", "links")
    head = git(repo, "rev-parse", "HEAD")
    result = engine.measure_commits(repo, base, head, include_files=True)
    by_path = {item["path"]: item for item in result["files"]}
    assert by_path["vendor/mod"]["binary"] is True
    assert by_path["link"]["linesAdded"] == 1


def test_empty_diff(repo):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    result = engine.measure_commits(repo, base, base)
    assert result["categories"] == [] and result["totals"]["headline"]["files"] == 0


def test_result_is_deterministic_and_ignores_hostile_local_git_config(repo, tmp_path):
    write(repo, "src/a.ts", "a\nb\n")
    base = commit(repo, "seed")
    write(repo, "src/a.ts", "a\nB\nc\n")
    write(repo, "docs/x.md", "doc\n")
    head = commit(repo, "change")
    first = engine.measure_commits(repo, base, head)
    assert engine.measure_commits(repo, base, head) == first
    git(repo, "config", "core.autocrlf", "true")
    git(repo, "config", "diff.external", "/bin/false")
    git(repo, "config", "diff.noprefix", "true")
    git(repo, "config", "diff.renames", "false")
    git(repo, "config", "diff.context", "9")
    (repo / ".git/info").mkdir(exist_ok=True)
    (repo / ".git/info/attributes").write_text("*.ts diff=weird\n")
    git(repo, "config", "diff.weird.textconv", "/bin/false")
    home = tmp_path / "home"
    home.mkdir()
    (home / ".gitconfig").write_text("[diff]\n\texternal = /bin/false\n[core]\n\tautocrlf = true\n")
    previous = os.environ.get("HOME")
    os.environ["HOME"] = str(home)
    try:
        assert engine.measure_commits(repo, base, head) == first
    finally:
        os.environ["HOME"] = previous


def test_gitattributes_cannot_change_the_numbers(repo):
    write(repo, "src/a.ts", "a\n")
    base = commit(repo, "seed")
    write(repo, "src/a.ts", "a\nb\n")
    write(repo, ".gitattributes", "*.ts diff=weird -diff\n")
    head = commit(repo, "attrs")
    (repo / ".git/info").mkdir(exist_ok=True)
    (repo / ".git/info/attributes").write_text("*.ts -diff\n")
    result = engine.measure_commits(repo, base, head, include_files=True)
    by_path = {item["path"]: item for item in result["files"]}
    assert by_path["src/a.ts"]["linesAdded"] == 1 and by_path["src/a.ts"]["binary"] is False


def rules_file(repo, **content):
    write(repo, ".pivan/change-size.json", json.dumps({"schemaVersion": 1, **content}))


def test_repo_rules_file_is_read_from_the_merged_commit(repo):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    rules_file(repo, rules=[{"glob": "engine/**", "category": "production", "language": "Go"}],
               exclude=["gen/**"])
    write(repo, "engine/a.go", "package a\n")
    write(repo, "gen/b.go", "package b\n")
    head = commit(repo, "rules")
    result = engine.measure_commits(repo, base, head, include_files=True)
    by_path = {item["path"]: (item["category"], item["language"]) for item in result["files"]}
    assert by_path["engine/a.go"] == ("production", "Go")
    assert by_path["gen/b.go"][0] == "generated"
    assert result["rulesSource"] == f"repo@{head[:12]}:.pivan/change-size.json"
    assert result["fallback"] == {"used": False, "reason": None}
    (repo / ".pivan/change-size.json").write_text("{}")
    later = commit(repo, "break rules later")
    again = engine.measure_commits(repo, base, head, include_files=True)
    assert again == result
    assert later != head


@pytest.mark.parametrize("content", ["not json", '{"schemaVersion": 99}',
                                     '{"schemaVersion": 1, "rules": [{"glob": "a", "category": "bogus"}]}',
                                     '{"schemaVersion": 1, "script": "/abs/run.py"}'])
def test_invalid_rules_file_falls_back_to_default_and_says_so(repo, content):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    write(repo, ".pivan/change-size.json", content)
    write(repo, "src/a.ts", "a\n")
    head = commit(repo, "bad rules")
    result = engine.measure_commits(repo, base, head, include_files=True)
    assert result["fallback"]["used"] is True and result["rulesSource"] == "default"
    assert category(result, "production")["files"] == 1


def script_repo(repo, body):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    rules_file(repo, script="tools/classify.py")
    write(repo, "tools/classify.py", body)
    write(repo, "vendor_x/a.ts", "a\n")
    write(repo, "src/b.ts", "b\n")
    return base, commit(repo, "script")


def test_rules_script_overrides_listed_paths(repo):
    body = ("import json, sys\n"
            "assert len(sys.argv) == 3\n"
            "print(json.dumps({'schemaVersion': 1, 'files': [{'path': 'vendor_x/a.ts', 'category': 'generated', 'language': 'TypeScript'}]}))\n")
    base, head = script_repo(repo, body)
    result = engine.measure_commits(repo, base, head, include_files=True)
    by_path = {item["path"]: item["category"] for item in result["files"]}
    assert by_path["vendor_x/a.ts"] == "generated" and by_path["src/b.ts"] == "production"
    assert result["fallback"]["used"] is False


@pytest.mark.parametrize("body,reason", [
    ("import sys\nsys.exit(3)\n", "status 3"),
    ("print('not json')\n", "valid JSON"),
    ("import json\nprint(json.dumps({'schemaVersion': 7, 'files': []}))\n", "schemaVersion"),
    ("import json\nprint(json.dumps({'schemaVersion': 1, 'files': [{'path': 'x', 'category': 'nope'}]}))\n", "malformed"),
    ("print('x' * 2000000)\n", "output too large"),
])
def test_rules_script_failures_fall_back_to_default_with_reason(repo, body, reason):
    base, head = script_repo(repo, body)
    result = engine.measure_commits(repo, base, head, include_files=True)
    assert result["fallback"]["used"] is True and reason in result["fallback"]["reason"]
    assert result["rulesSource"] == "default"
    assert result["totals"]["all"]["files"] == 4


def test_rules_script_timeout_falls_back(repo, monkeypatch):
    monkeypatch.setattr(engine, "SCRIPT_TIMEOUT_SECONDS", 1)
    base, head = script_repo(repo, "import time\ntime.sleep(30)\n")
    result = engine.measure_commits(repo, base, head)
    assert result["fallback"]["used"] is True and "timed out" in result["fallback"]["reason"]


def test_rules_script_cannot_see_the_environment(repo, monkeypatch):
    monkeypatch.setenv("PIVAN_SECRET_PROBE", "leak")
    body = ("import json, os\n"
            "ok = 'PIVAN_SECRET_PROBE' not in os.environ\n"
            "print(json.dumps({'schemaVersion': 1, 'files': [{'path': 'src/b.ts', 'category': 'docs' if ok else 'test'}]}))\n")
    base, head = script_repo(repo, body)
    result = engine.measure_commits(repo, base, head, include_files=True)
    assert {i["path"]: i["category"] for i in result["files"]}["src/b.ts"] == "docs"


def test_oversized_diffs_are_marked_truncated_not_dropped_silently(repo, monkeypatch):
    write(repo, "README.md", "seed\n")
    base = commit(repo, "seed")
    for index in range(6):
        write(repo, f"src/f{index}.ts", "x\n")
    head = commit(repo, "many")
    monkeypatch.setattr(engine, "MAX_FILES", 3)
    result = engine.measure_commits(repo, base, head)
    assert result["truncated"] is True and result["totals"]["all"]["files"] == 3
    assert "truncated" in engine.render_markdown(result)


def test_worktree_measurement_matches_the_committed_case_and_includes_working_changes(repo):
    write(repo, "src/a.ts", "a\n")
    base = commit(repo, "seed")
    git(repo, "update-ref", "refs/remotes/origin/main", base)
    write(repo, "src/a.ts", "a\nb\n")
    committed_head = commit(repo, "feature")
    committed = engine.measure_commits(repo, base, committed_head)
    live = engine.measure_worktree(repo, "origin/main")
    assert live["totals"] == committed["totals"] and live["categories"] == committed["categories"]
    write(repo, "docs/new.md", "doc line\n")
    write(repo, "src/a.ts", "a\nb\nc\n")
    dirty = engine.measure_worktree(repo, "origin/main")
    assert dirty["totals"]["all"]["files"] == 2 and dirty["totals"]["all"]["linesAdded"] == 3
    assert git(repo, "status", "--porcelain").count("\n") == 1
    assert engine.measure_worktree(repo, "origin/main") == dirty


def test_markdown_comment_has_marker_headline_exclusions_and_fallback_note(repo):
    write(repo, "src/a.ts", "b" * 320 + "\n")
    write(repo, "src/b.rs", "b" * 813 + "\n")
    base = commit(repo, "seed")
    write(repo, "src/a.ts", "a" * 5200 + "\n")
    write(repo, "src/b.rs", "a" * 2279 + "\n")
    write(repo, "package-lock.json", "l" * 2500 + "\n")
    head = commit(repo, "x")
    result = engine.measure_commits(repo, base, head)
    result["fallback"] = {"used": True, "reason": "rules script: timed out"}
    text = engine.render_markdown(result)
    assert text.startswith(engine.COMMENT_MARKER)
    assert "| Production code | 2 | +2 / −2 | +7.5k / −1.1k |" in text
    assert "|   ↳ TypeScript | 1 | +1 / −1 | +5.2k / −320 |" in text
    assert "(excluded from total) | 1 | +1 / −0 | +2.5k / −0 |" in text
    assert "|   ↳ JSON | 1 | +1 / −0 | +2.5k / −0 |" in text
    assert "| **Total (excluding lockfiles / generated)** | **2** | **+2 / −2** | **+7.5k / −1.1k** |" in text
    assert "_Whitespace-only changes are ignored. Characters exclude whitespace._" in text
    assert "fell back to defaults — rules script: timed out" in text
