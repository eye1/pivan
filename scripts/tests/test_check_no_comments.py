import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import venv

from scripts import check_no_comments as check, check_python_lint as lint, pre_push_ratchet_scope as scope

ROOT = Path(__file__).resolve().parents[2]
BUDGETED_DOCS = ("README.md", "src-tauri/workspace-scaffold/AGENTS.md", "docs/pivan-overview.md",
                 "docs/dev-bridge.md", "docs/dev-bridge/scenario.md",
                 "src-tauri/harness-skills/.agents/skills/task/SKILL.md", "src-tauri/harness-prompts/role.md")


def found(path, text):
    return [comment for comment in check.scan(path, text) if not comment.allowed]


def snippets(path, text):
    return [text[comment.start:comment.end] for comment in found(path, text)]


class SeededCommentsFail(unittest.TestCase):
    def test_every_language_rejects_a_seeded_comment(self):
        cases = {
            "a.ts": "const a = 1; // note\n",
            "a.tsx": "const a = <div>{/* note */}</div>;\n",
            "a.mjs": "/* note */ export {};\n",
            "a.js": "// note\nmodule.exports = {};\n",
            "a.rs": "fn main() {} // note\n",
            "a.m": "int main(void) { return 0; } /* note */\n",
            "a.css": "a { color: red; } /* note */\n",
            "a.sh": "echo hi # note\n",
            "a.py": "x = 1  # note\n",
        }
        for path, text in cases.items():
            with self.subTest(path=path):
                self.assertEqual(len(found(path, text)), 1)

    def test_python_docstrings_are_comments(self):
        text = 'def f():\n    """Explain."""\n    return 1\n\nclass C:\n    "Explain."\n'
        self.assertEqual(len(found("a.py", text)), 2)

    def test_rust_doc_and_nested_block_comments_fail(self):
        text = "/// doc\n//! inner\n/* a /* nested */ still */\nfn f() {}\n"
        self.assertEqual(len(found("a.rs", text)), 3)

    def test_jsx_text_and_attribute_comments_fail(self):
        text = "const a = <A b={1 /* x */}>{/* y */}</A>;\n"
        self.assertEqual(len(found("a.tsx", text)), 2)


class NonCommentsPass(unittest.TestCase):
    def test_strings_templates_regexes_and_urls(self):
        text = (
            'const a = "// not a comment";\n'
            "const b = '/* nor this */';\n"
            "const c = `// ${x} /* nor */ ${`// nested`}`;\n"
            "const d = /\\/\\/ [/*]/g;\n"
            "const e = a / b / c;\n"
            'const f = "http://example.com/a//b";\n'
            "const g = x < y ? 1 : 2;\n"
        )
        self.assertEqual(found("a.ts", text), [])

    def test_jsx_text_with_slashes_is_text(self):
        text = "const a = <p>see http://x.dev // and /* more */</p>;\n"
        self.assertEqual(found("a.tsx", text), [])

    def test_template_expression_comment_is_found(self):
        text = "const a = `${b /* x */}`;\n"
        self.assertEqual(snippets("a.ts", text), ["/* x */"])

    def test_rust_strings_raw_strings_chars_and_lifetimes(self):
        text = (
            'let a = "// no"; let b = r#"/* no */ "quoted""#; let c = \'/\';\n'
            "fn f<'a>(x: &'a str) -> &'a str { x }\n"
            'let d = b"// no"; let e = \'"\';\n'
        )
        self.assertEqual(found("a.rs", text), [])

    def test_c_strings_includes_and_directives(self):
        text = '#include <a//b.h>\n#define X "//"\nconst char *s = "/* no */";\n'
        self.assertEqual(found("a.m", text), [])

    def test_css_strings_and_urls(self):
        text = 'a { background: url("http://x/a//b"); content: "/* no */"; }\n'
        self.assertEqual(found("a.css", text), [])

    def test_shell_hash_inside_words_strings_and_expansions(self):
        text = (
            'echo "a # b" \'c # d\' e#f\n'
            'echo ${#array[@]} $# $((2#101))\n'
            "grep -c '#' file\n"
            "cat <<'EOF'\n# inside heredoc\nEOF\n"
            "cat <<-EOF\n\t# inside tab heredoc\n\tEOF\n"
        )
        self.assertEqual(found("a.sh", text), [])

    def test_python_hash_and_triple_quotes_inside_strings(self):
        text = 's = "# no"\nt = """\n# no\n"""\nu = f"{s}#"\nv = r"#"\n'
        self.assertEqual(found("a.py", text), [])

    def test_uncovered_file_types_are_ignored(self):
        self.assertFalse(check.covered("a.md"))
        self.assertFalse(check.covered("a.yaml"))
        self.assertTrue(check.covered("scripts/a.py"))


class AllowedForms(unittest.TestCase):
    def test_tool_directives_and_shebangs_pass(self):
        cases = {
            "a.ts": "// @ts-expect-error reason\nconst a: string = 1;\n"
                    "// eslint-disable-next-line no-console -- reason\nconsole.log(1);\n"
                    "/* eslint-disable no-console */\n/** @public */\nexport const b = 1;\n"
                    '/// <reference types="vite/client" />\n',
            "a.mjs": "#!/usr/bin/env node\nimport(/* @vite-ignore */ x);\n",
            "a.tsx": "// @vitest-environment node\n",
            "a.py": "#!/usr/bin/env python3\n# -*- coding: utf-8 -*-\n"
                    "import os  # noqa: F401\nx = 1  # type: ignore\n"
                    "if x:  # pragma: no cover\n    pass\n",
            "a.sh": "#!/bin/bash\n# shellcheck disable=SC2086\necho $x\n",
        }
        for path, text in cases.items():
            with self.subTest(path=path):
                self.assertEqual(found(path, text), [])

    def test_a_prose_public_tag_is_not_a_directive(self):
        self.assertEqual(len(found("a.ts", "/** @public Used by a script. */\nexport const a = 1;\n")), 1)

    def test_argparse_module_docstring_passes_only_when_read_through_doc(self):
        kept = '"""Usage text."""\nimport argparse\nargparse.ArgumentParser(description=__doc__)\n'
        dropped = '"""Usage text."""\nimport argparse\nargparse.ArgumentParser()\n'
        self.assertEqual(found("a.py", kept), [])
        self.assertEqual(len(found("a.py", dropped)), 1)

    def test_other_docstrings_still_fail_in_an_argparse_script(self):
        text = '"""Usage."""\nimport argparse\nargparse.ArgumentParser(description=__doc__)\n\ndef f():\n    """No."""\n'
        self.assertEqual(len(found("a.py", text)), 1)

    def test_noqa_must_lead_the_comment(self):
        self.assertEqual(len(found("a.py", "x = 1  # because noqa\n")), 1)


class Entrypoint(unittest.TestCase):
    def run_check(self, files, stage=True):
        with tempfile.TemporaryDirectory(prefix="comment check ") as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            for name, text in files.items():
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text(text)
            if stage:
                subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = check.main(["--root", str(root)])
            return code, out.getvalue(), err.getvalue()

    def test_reports_path_line_and_text_and_fails(self):
        code, out, err = self.run_check({"a.py": "x = 1\ny = 2  # note\n", "b.ts": "const a = 1;\n"})
        self.assertEqual(code, 1)
        self.assertIn("a.py:2: # note", out)
        self.assertIn("docs/adr", err)

    def test_untracked_covered_file_is_checked(self):
        code, out, _ = self.run_check({"new.py": "x = 1  # note\n"}, stage=False)
        self.assertEqual(code, 1)
        self.assertIn("new.py:1: # note", out)

    def test_ignored_file_is_skipped(self):
        files = {".gitignore": "build/\n", "build/out.py": "x = 1  # note\n", "a.py": "x = 1\n"}
        code, out, _ = self.run_check(files, stage=False)
        self.assertEqual(code, 0)

    def test_clean_tree_passes(self):
        code, out, _ = self.run_check({"a.py": "x = 1\n", "notes.md": "<!-- fine -->\n"})
        self.assertEqual(code, 0)


class PrePushSelection(unittest.TestCase):
    def test_selects_nightly_macos_inventory_for_rust_and_assertion_inputs(self):
        for path in ("src-tauri/src/nested/file.rs", "src-tauri/crates/module/src/lib.rs",
                     "scripts/nightly_macos_selection.py", "scripts/tests/test_nightly_macos_gate.py", "unknown.cfg"):
            with self.subTest(path=path):
                self.assertIn("macos-selection", scope.selected_checks({path}))
        for path in ("docs/guide.md", "src/view.ts", "src-tauri/build.rs", "src-tauri/src/dock_icon.m"):
            with self.subTest(path=path):
                self.assertNotIn("macos-selection", scope.selected_checks({path}))
        self.assertEqual(scope.selected_checks(set()), set())


class PrePushHook(unittest.TestCase):
    macos_selection = "scripts/nightly_macos_selection.py"
    macos_test = "scripts/tests/test_nightly_macos_gate.py"
    cfg_file = "src-tauri/crates/fixture/src/probe.rs"
    domain = "tools/pivan-harness/domain.py"
    adr = "docs/adr/0001-fixture.md"
    fragment = "release-notes/unreleased/T0123-fixture.md"
    registered_doc = "docs/registered.md"
    input_reader = "scripts/tests/doc_reader.py"
    repo_check_output = {
        "fragments": "release-note fragment(s) valid",
        "enrollment": "Script test enrollment:",
        "inputs": "Test inputs:",
        "macos": "Ran 1 test in",
    }
    ratchet_paths = {
        "Python dead code": domain,
        "production Knip": "src/view.ts",
        "Rust Clippy": "src-tauri/src/lib.rs",
    }
    frontend_records = {
        "scripts/check_frontend_decisions.mjs": "frontend decisions",
        "scripts/check_frontend_test_types.mjs": "frontend test types",
    }
    rust_guards = ("Rust formatting", "Rust backend guardrails")
    ratchets = (*ratchet_paths, *frontend_records.values(), *rust_guards)

    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="pre-push ")
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.repo = root / "checkout"
        self.remote = root / "remote.git"
        self.env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        self.git("init", "-q", "--bare", str(self.remote), cwd=root)
        self.git("init", "-q", str(self.repo), cwd=root)
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("config", "core.hooksPath", ".githooks")
        scripts = ("check_no_comments", "check_adr_code_locations", "check_harness_layers",
                   "check_production_file_sizes", "check_doc_budgets", "check_markdown_links", "check_python_lint",
                   "python_locking", "python_test_separation", "locking_contract", "python_ast_paths",
                   "pre_push_ratchet_scope", "local_full_ci_applicability", "ci_path_classifier", "doc_test_inputs",
                   "check_script_test_enrollment", "check_doc_test_inputs", "doc_test_readers", "rust_source_syntax",
                   "collect_release_note_fragments", "cargo_worktree", "nightly_macos_gate", "merge_checks")
        for path in (".githooks/pre-push", ".pivan/merge-checks", "scripts/cargo_worktree.sh", lint.CONFIG,
                     lint.PIN_FILE, self.macos_test,
                     *(f"scripts/{name}.py" for name in scripts)):
            destination = self.repo / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / path, destination)
        self.write_macos_owners()
        for path in BUDGETED_DOCS:
            self.write(path, "# Doc\n")
        self.write("docs/doc-budgets.json",
                   '{"schemaVersion": 1, "procedurePrompts": [], "exceptions": []}\n')
        self.write("docs/adr/README.md", "## Index\n| [Fixture](0001-fixture.md) |\n")
        self.write(self.adr, f"## Code location\n- `{self.domain}` — `VALUE`\n")
        self.write(self.domain, "VALUE = 1\n")
        self.write("tools/pivan-harness/harness-layers.json", json.dumps({
            "schemaVersion": 3,
            "families": [{"name": "fixture", "layer": "domain", "role": "Pure fixture", "modules": ["domain"]}],
            "baseline": [], "flagAllowlist": [], "sizes": [],
        }))
        self.write("scripts/locking-contract-exceptions.json", '{"schemaVersion": 1, "exceptions": []}\n')
        self.write("scripts/production-file-sizes.json", '{"schemaVersion": 1, "entries": []}\n')
        self.write(".github/workflows/ci.yaml", "jobs:\n  repository-checks:\n    steps:\n"
                   f"      - run: python3 -m pytest {self.macos_test}\n")
        self.write("package.json", "{}\n")
        self.write("scripts/script-test-enrollment-exceptions.json", '{"schemaVersion": 1, "entries": []}\n')
        self.write("release-notes/unreleased/README.md", "# Fragments\n")
        self.write(self.registered_doc, "# Registered doc\n")
        self.write(self.input_reader, f'from pathlib import Path\nVALUE = Path("{self.registered_doc}").read_text()\n')
        self.write("scripts/doc-test-inputs.json", json.dumps({
            "schemaVersion": 1,
            "inputs": [{"path": self.registered_doc, "domains": ["harness"], "reader": self.input_reader}],
        }))
        self.ruff_version = lint.pinned_version(self.repo)
        self.write_lint_manifest()
        self._install_ratchet_probes(root)
        self.commit("guard")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def _install_ratchet_probes(self, root):
        bin_dir = root / "bin"
        bin_dir.mkdir()
        self.ratchet_log = root / "ratchets.log"
        self.env.update(PATH=str(bin_dir) + os.pathsep + self.env["PATH"],
                        FIXTURE_PYTHON=sys.executable, RATCHET_LOG=str(self.ratchet_log),
                        RATCHET_TOOLS="missing", RATCHET_STATUS="0", RUST_GUARD_FAILURE="")
        for command, script in {
            "python3": '''if [ "$*" = '-I -c import vulture' ]; then
  test "$RATCHET_TOOLS" = installed
  exit $?
fi
exec "$FIXTURE_PYTHON" "$@"
''',
            "cargo": '''test "$RUSTUP_AUTO_INSTALL" = 0 && test "$RATCHET_TOOLS" = installed || exit 2
case "$*" in
  'clippy --version'|'fmt --version') exit 0 ;;
  'fmt --all --manifest-path src-tauri/Cargo.toml -- --check')
    printf '%s\\n' 'Rust formatting' >> "$RATCHET_LOG"
    printf '%s\\n' 'Rust formatting fixture finding' >&2
    test "$RUST_GUARD_FAILURE" != 'Rust formatting' && exit "$RATCHET_STATUS" ;;
esac
exit 1
''',
            "node": '''if [ "$1" = -e ]; then
  test "$RATCHET_TOOLS" = installed
  exit $?
fi
printf '%s\\n' "$1" >> "$RATCHET_LOG"
printf '%s fixture finding\\n' "$1" >&2
exit "$RATCHET_STATUS"
''',
            "npx": '''test "$*" = 'knip --production' && test "$npm_config_offline" = true || exit 2
printf '%s\\n' 'production Knip' >> "$RATCHET_LOG"
printf '%s\\n' 'production Knip fixture finding' >&2
exit "$RATCHET_STATUS"
''',
        }.items():
            path = bin_dir / command
            path.write_text("#!/bin/sh\n" + script)
            path.chmod(0o755)
        self.write(".gitignore", "node_modules/\n*.pyc\n")
        self.write("node_modules/.bin/knip", "")
        (self.repo / "node_modules/.bin/knip").chmod(0o755)
        for name, label in (("check_python_dead_code", "Python dead code"), ("check_rust_lint", "Rust Clippy"),
                            ("check-rust-backend-guardrails", "Rust backend guardrails")):
            self.write(f"scripts/{name}.py", f'''import os
from pathlib import Path

with Path(os.environ["RATCHET_LOG"]).open("a") as log:
    print({label!r}, file=log)
print({label + " fixture finding"!r})
raise SystemExit(1 if os.environ["RUST_GUARD_FAILURE"] == {label!r} else int(os.environ["RATCHET_STATUS"]))
''')

    def assert_ratchets(self, *expected):
        calls = self.ratchet_log.read_text().splitlines() if self.ratchet_log.exists() else []
        self.ratchet_log.unlink(missing_ok=True)
        if "production Knip" in expected:
            expected += tuple(self.frontend_records.values())
        if "Rust Clippy" in expected:
            expected += self.rust_guards
        self.assertCountEqual([self.frontend_records.get(call, call) for call in calls], expected)

    def assert_repository_checks(self, result, *expected, status=0):
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode, status, output)
        seen = [name for name, marker in self.repo_check_output.items() if marker in output]
        self.assertCountEqual(seen, expected, output)

    def write_macos_owners(self, *paths):
        owners = dict.fromkeys(paths, "fixture owner")
        self.write(self.macos_selection, f"PYTHON_FILES = ()\nRUST_CFG_OWNERS = {owners!r}\n")

    def write_lint_manifest(self, *entries):
        self.write(lint.MANIFEST, json.dumps({
            "schemaVersion": 1, "ruff": self.ruff_version, "entries": entries,
        }))

    def repository_violations(self):
        return {
            "large.mjs": ('export default "' + "x" * 32_768 + '";\n', "'large.mjs': 32787 bytes exceeds"),
            self.domain: ("import os\nVALUE = os.path.sep\n", f"({self.domain}:1)"),
            self.adr: ("## Code location\n- `missing.py`\n", f"{self.adr}: Code location `missing.py` does not resolve"),
            "README.md": ("[Anchor](docs/adr/README.md#removed)\n",
                          "README.md:1: docs/adr/README.md#removed: missing anchor"),
        }

    def write(self, path, text):
        destination = self.repo / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(text)

    def git(self, *args, cwd=None, check=True):
        return subprocess.run(["git", *args], cwd=cwd or self.repo, env=self.env,
                              check=check, text=True, capture_output=True, timeout=30)

    def commit(self, message):
        self.git("add", ".")
        self.git("commit", "-qm", message)

    def push(self, *refspecs, cwd=None):
        return self.git("push", str(self.remote), *refspecs, cwd=cwd, check=False)

    def test_only_pushed_languages_including_new_ref_and_both_rename_paths(self):
        self.env["RATCHET_TOOLS"] = "installed"
        for label, path in self.ratchet_paths.items():
            with self.subTest(path=path):
                self.write(path, "VALUE = 2\n" if path == self.domain else "\n")
                self.commit(path)
                result = self.push("HEAD:refs/heads/topic")
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assert_ratchets(label)
        self.write("docs/guide.md", "# New docs\n")
        self.commit("docs only after source changes")
        result = self.push("HEAD:refs/heads/topic")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assert_ratchets()

        self.write("scripts/python-dead-code.json", "{}\n")
        self.commit("known Python ratchet input")
        self.git("push", str(self.remote), "HEAD:refs/heads/topic")
        self.assert_ratchets("Python dead code")
        self.git("mv", "scripts/python-dead-code.json", "src/moved.json")
        self.commit("rename across domains")
        result = self.push("HEAD:refs/heads/topic")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assert_ratchets("Python dead code", "production Knip")

    def test_either_rust_guard_refuses_the_push_without_skipping_other_checks(self):
        self.env["RATCHET_TOOLS"] = "installed"
        self.write(self.ratchet_paths["Rust Clippy"], "\n")
        self.commit("Rust change")
        for guard in self.rust_guards:
            with self.subTest(guard=guard):
                self.env["RUST_GUARD_FAILURE"] = guard
                result = self.push("HEAD:refs/heads/topic")
                self.assertNotEqual(result.returncode, 0, result.stderr)
                self.assertIn(f"{guard} check failed;", result.stderr)
                self.assert_ratchets("Rust Clippy")
                self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

    def test_scoped_repository_checks_for_single_and_mixed_ranges(self):
        self.env["RATCHET_TOOLS"] = "installed"
        self.write(self.fragment, "---\ntask: T0123\ncategory: Changed\nrelease_note_required: true\n---\n\n- Fixture\n")
        self.commit("valid release note")
        self.assert_repository_checks(self.push("HEAD:refs/heads/topic"), "fragments")
        self.assert_ratchets()

        self.write(self.registered_doc, "# Revised registered doc\n")
        self.commit("registered doc only")
        self.assert_repository_checks(self.push("HEAD:refs/heads/topic"), "inputs")
        self.assert_ratchets()

        self.write("scripts/test-fixture.mjs", "export {};\n")
        self.write("package.json", '{"scripts":{"test:fixture":"node scripts/test-fixture.mjs"}}\n')
        self.commit("enrolled script test")
        self.assert_repository_checks(self.push("HEAD:refs/heads/topic"), "enrollment")
        self.assert_ratchets(*self.ratchet_paths)

        self.write(self.registered_doc, "# Mixed change\n")
        self.git("mv", self.fragment, "docs/archived-note.md")
        self.write(self.ratchet_paths["production Knip"], "\n")
        self.commit("rename out of release notes, change registered doc and frontend")
        self.assert_repository_checks(self.push("HEAD:refs/heads/topic"), "fragments", "inputs")
        self.assert_ratchets("production Knip")

        self.git("rm", self.registered_doc)
        self.commit("delete registered input")
        self.assert_repository_checks(self.push("HEAD:refs/heads/topic"), "inputs")
        self.assert_ratchets()

    def test_nightly_macos_inventory_checks_rust_added_renamed_and_deleted(self):
        self.env["RATCHET_TOOLS"] = "installed"
        topic = "HEAD:refs/heads/topic"
        self.write(self.cfg_file, '#[cfg(target_os = "macos")]\npub fn probe() {}\n')
        self.commit("add macOS cfg file without owner")
        result = self.push(topic)
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0, output)
        for diagnostic in ("test_selected_files_exist_and_cfg_owners_are_listed", self.cfg_file,
                           f"RUST_CFG_OWNERS in {self.macos_selection}"):
            self.assertIn(diagnostic, output)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

        self.write_macos_owners(self.cfg_file)
        self.commit("add owner")
        self.assert_repository_checks(self.push(topic), "inputs", "macos")

        self.git("mv", self.cfg_file, "docs/guide.md")
        self.commit("rename out of Rust without removing owner")
        result = self.push(topic)
        self.assertNotEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RUST_CFG_OWNERS in {self.macos_selection}", result.stderr)

        self.git("mv", "docs/guide.md", self.cfg_file)
        self.commit("restore original path")
        self.git("rm", self.cfg_file)
        self.commit("delete Rust file without removing owner")
        result = self.push(topic)
        self.assertNotEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RUST_CFG_OWNERS in {self.macos_selection}", result.stderr)

        self.write_macos_owners()
        self.commit("remove owner along with file")
        self.assert_repository_checks(self.push(topic), "inputs", "macos")
        self.assertEqual(self.git("rev-parse", "refs/heads/topic", cwd=self.remote).stdout,
                         self.git("rev-parse", "HEAD").stdout)

    def test_nightly_macos_inventory_runs_for_its_test_or_selection_and_skips_frontend(self):
        self.env["RATCHET_TOOLS"] = "installed"
        topic = "HEAD:refs/heads/topic"
        self.write("src/view.ts", "export {};\n")
        self.commit("frontend only")
        self.assert_repository_checks(self.push(topic))

        path = self.repo / self.macos_test
        self.write(self.macos_test, path.read_text() + "\n")
        self.commit("edit assertion file only")
        self.assert_repository_checks(self.push(topic), "enrollment", "inputs", "macos")

        path = self.repo / self.macos_selection
        self.write(self.macos_selection, path.read_text() + "\n")
        self.commit("edit selection only")
        self.assert_repository_checks(self.push(topic), "macos")

    def test_selected_repository_failures_are_reported_together(self):
        unenrolled = "scripts/test-unenrolled.mjs"
        unregistered = "docs/unregistered.md"
        self.write(self.fragment, "---\ntask: TXXXX\ncategory: Fixed\nrelease_note_required: true\n---\n\n- Fixture\n")
        self.write(unenrolled, "export {};\n")
        self.write(unregistered, "# Unregistered doc\n")
        self.write(self.input_reader, (self.repo / self.input_reader).read_text()
                   + f'OTHER = Path("{unregistered}").read_text()\n')
        self.commit("three repository findings")
        result = self.push("HEAD:refs/heads/topic")
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0, output)
        for finding in (f"{self.fragment}: expected a four-digit task ID",
                        f"{unenrolled}: script test enrollment: enroll this test",
                        f"{self.input_reader}: {unregistered}: test inputs: add a row"):
            self.assertIn(finding, output)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

    def test_frontend_size_records_refuse_a_push_without_knip(self):
        self.env["RATCHET_TOOLS"] = "installed"
        (self.repo / "node_modules/.bin/knip").unlink()
        self.write("src/view.ts", "export {};\n")
        self.commit("frontend")
        self.env["RATCHET_STATUS"] = "1"
        result = self.push("HEAD:refs/heads/topic")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        for path in self.frontend_records:
            self.assertIn(f"{path} fixture finding", result.stderr)
        self.assert_ratchets(*self.frontend_records.values())
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

    def test_multiple_updates_use_the_union_of_individual_ranges(self):
        self.env["RATCHET_TOOLS"] = "installed"
        base = self.git("rev-parse", "HEAD").stdout.strip()
        self.write(self.ratchet_paths["production Knip"], "\n")
        self.commit("frontend")
        frontend = self.git("rev-parse", "HEAD").stdout.strip()
        self.git("push", str(self.remote), f"{base}:refs/heads/web", f"{frontend}:refs/heads/native")
        self.assert_ratchets("production Knip")
        self.write(self.ratchet_paths["Rust Clippy"], "\n")
        self.commit("Rust")
        result = self.push(f"{frontend}:refs/heads/web", "HEAD:refs/heads/native")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assert_ratchets("production Knip", "Rust Clippy")

    def test_docs_only_new_ref_and_ref_deletion_do_not_run_ratchets(self):
        self.env["RATCHET_TOOLS"] = "installed"
        self.write("docs/guide.md", "# New docs\n")
        self.commit("docs only")
        self.assert_repository_checks(self.push("HEAD:refs/heads/topic"))
        self.assert_ratchets()
        self.write(self.ratchet_paths["Rust Clippy"], "\n")
        self.write(self.fragment, "No front matter\n")
        self.commit("not pushed")
        self.assert_repository_checks(self.push(":refs/heads/topic"))
        self.assert_ratchets()

    def test_ambiguous_path_reports_all_findings_and_refuses(self):
        self.env.update(RATCHET_TOOLS="installed", RATCHET_STATUS="1")
        self.write("unknown.cfg", "\n")
        self.commit("unknown input")
        result = self.push("HEAD:refs/heads/topic")
        self.assertNotEqual(result.returncode, 0, result.stderr)
        output = result.stdout + result.stderr
        for label in (*self.ratchet_paths, *self.frontend_records, *self.rust_guards):
            self.assertIn(f"{label} fixture finding", output)
        for marker in self.repo_check_output.values():
            self.assertIn(marker, output)
        self.assert_ratchets(*self.ratchet_paths)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

    def test_missing_base_and_tools_report_skips_and_refuse_without_rustfmt(self):
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        result = self.push("HEAD:refs/heads/topic")
        self.assert_repository_checks(result, "fragments", "inputs", "macos", status=1)
        self.assertIn("Could not determine pushed paths", result.stderr)
        self.assertIn("Cannot check Rust formatting:", result.stderr)
        self.assertIn("rustup toolchain install", result.stderr)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")
        for label, recipe in (("script test enrollment", "git fetch origin"),
                              ("Python dead code", "-r scripts/python-dead-code-requirements.txt"),
                              ("production Knip", "npm ci --no-audit --no-fund"),
                              ("frontend size records", "npm ci --no-audit --no-fund"),
                              ("Rust Clippy", "rustup toolchain install")):
            skips = [line for line in result.stderr.splitlines() if line.startswith(f"Skipping {label}:")]
            self.assertEqual(len(skips), 1, result.stderr)
            self.assertIn(recipe, skips[0])
        self.assert_ratchets("Rust backend guardrails")

    def test_committed_comments_are_refused_with_path_and_line(self):
        cases = {"bad.mjs": "export {};\n// note\n", "bad.py": "x = 1\n# note\n",
                 "bad.sh": "echo hi\n# note\n"}
        for path, text in cases.items():
            with self.subTest(path=path):
                file = self.repo / path
                file.write_text(text)
                self.commit(path)
                result = self.push("HEAD:refs/heads/topic")
                self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertIn(f"{path}:2:", result.stdout + result.stderr)
                file.unlink()
                self.commit(f"remove {path}")

    def test_oversized_doc_section_is_refused_with_file_and_section(self):
        self.write("docs/guide.md", "## Contract\n" + "x" * 6_144)
        self.commit("oversized")
        result = self.push("HEAD:refs/heads/topic")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("docs/guide.md [## Contract]: new violation", result.stderr)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

    def test_each_added_repository_guard_refuses_push_with_path(self):
        for path, (content, diagnostic) in self.repository_violations().items():
            with self.subTest(path=path):
                file = self.repo / path
                original = file.read_text() if file.exists() else None
                self.write(path, content)
                result = self.push("HEAD:refs/heads/topic")
                self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertIn(diagnostic, result.stdout + result.stderr)
                if original is None:
                    file.unlink()
                else:
                    self.write(path, original)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")

    def test_all_repository_guards_report_in_one_refused_push(self):
        self.write("bad.py", "x = 1\n# note\n")
        self.write("docs/guide.md", "## Contract\n" + "x" * 6_144)
        violations = self.repository_violations()
        for path, (content, _) in violations.items():
            self.write(path, content)
        result = self.push("HEAD:refs/heads/topic")
        output = result.stdout + result.stderr
        self.assertNotEqual(result.returncode, 0, output)
        self.assertIn("bad.py:2:", output)
        self.assertIn("docs/guide.md [## Contract]", output)
        for _, diagnostic in violations.values():
            self.assertIn(diagnostic, output)

    def test_ruff_refuses_a_stale_record_with_path(self):
        version = subprocess.run(["python3", "-I", "-m", "ruff", "--version"], cwd=self.repo, env=self.env,
                                 check=False, text=True, capture_output=True, timeout=30)
        if version.returncode or version.stdout.strip() != f"ruff {self.ruff_version}":
            self.skipTest(f"requires pinned Ruff {self.ruff_version} on PATH Python")
        self.write_lint_manifest({
            "path": self.domain, "rule": "F541", "count": 1, "reason": "A fixed lint violation",
        })
        result = self.push("HEAD:refs/heads/topic")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn(f"stale: {self.domain} F541", result.stdout + result.stderr)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")
        self.write_lint_manifest()
        result = self.push("HEAD:refs/heads/topic")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn(f"Ruff {self.ruff_version}:", result.stdout + result.stderr)

    def test_push_without_ruff_succeeds_with_one_install_hint(self):
        python_env = self.repo.parent / "without-ruff"
        venv.EnvBuilder(symlinks=True).create(python_env)
        self.env["PATH"] = str(python_env / "bin") + os.pathsep + self.env["PATH"]
        result = self.push("HEAD:refs/heads/topic")
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode, 0, output)
        skips = [line for line in output.splitlines() if "Skipping Python lint:" in line]
        self.assertEqual(len(skips), 1, output)
        self.assertIn("python3 -m pip install", skips[0])
        self.assertIn("-r scripts/python-lint-requirements.txt", skips[0])

    def test_clean_push_succeeds(self):
        result = self.push("HEAD:refs/heads/topic")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.git("rev-parse", "refs/heads/topic", cwd=self.remote).stdout,
                         self.git("rev-parse", "HEAD").stdout)

    def test_linked_worktree_scans_untracked_files_even_on_mixed_push(self):
        self.git("push", str(self.remote), "HEAD:refs/heads/old")
        linked = self.repo.parent / "linked checkout"
        self.git("worktree", "add", "--detach", str(linked))
        (linked / "untracked.py").write_text("# note\n")
        result = self.push(":refs/heads/old", "HEAD:refs/heads/topic", cwd=linked)
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("untracked.py:1:", result.stdout + result.stderr)
        self.git("show-ref", "--verify", "refs/heads/old", cwd=self.remote)

    def test_deletion_only_push_skips_guard(self):
        self.git("push", str(self.remote), "HEAD:refs/heads/old")
        (self.repo / "untracked.py").write_text("# note\n")
        self.write("docs/guide.md", "## Contract\n" + "x" * 6_144)
        result = self.push(":refs/heads/old")
        output = result.stdout + result.stderr
        self.assertEqual(result.returncode, 0, output)
        self.assertNotIn("Skipping Python lint:", output)
        self.assertNotIn("Ruff ", output)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")


class RepositoryIsClean(unittest.TestCase):
    def test_tracked_covered_files_have_no_comments(self):
        paths = check.repository_paths(ROOT)
        self.assertGreater(len(paths), 1000)
        self.assertEqual(check.violations(ROOT, paths), [])


if __name__ == "__main__":
    unittest.main()
