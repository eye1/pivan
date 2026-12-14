import contextlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from scripts import check_no_comments as check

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
        self.assertIn("No comments in 1 covered file(s).", out)

    def test_clean_tree_passes(self):
        code, out, _ = self.run_check({"a.py": "x = 1\n", "notes.md": "<!-- fine -->\n"})
        self.assertEqual(code, 0)
        self.assertIn("No comments", out)


class PrePushHook(unittest.TestCase):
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
        for path in (".githooks/pre-push", "scripts/check_no_comments.py", "scripts/check_doc_budgets.py"):
            destination = self.repo / path
            destination.parent.mkdir(exist_ok=True)
            shutil.copy2(ROOT / path, destination)
        for path in BUDGETED_DOCS:
            self.write(path, "# Doc\n")
        self.write("docs/doc-budgets.json",
                   '{"schemaVersion": 1, "procedurePrompts": [], "exceptions": []}\n')
        self.commit("guard")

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

    def test_both_guards_report_in_one_refused_push(self):
        self.write("bad.py", "x = 1\n# note\n")
        self.write("docs/guide.md", "## Contract\n" + "x" * 6_144)
        result = self.push("HEAD:refs/heads/topic")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("bad.py:2:", result.stdout + result.stderr)
        self.assertIn("docs/guide.md [## Contract]", result.stderr)

    def test_clean_push_succeeds(self):
        result = self.push("HEAD:refs/heads/topic")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("No comments in", result.stdout + result.stderr)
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
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.git("for-each-ref", cwd=self.remote).stdout, "")


class RepositoryIsClean(unittest.TestCase):
    def test_tracked_covered_files_have_no_comments(self):
        paths = check.repository_paths(ROOT)
        self.assertGreater(len(paths), 1000)
        self.assertEqual(check.violations(ROOT, paths), [])


if __name__ == "__main__":
    unittest.main()
