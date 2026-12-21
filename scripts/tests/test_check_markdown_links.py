from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from scripts import check_markdown_links as check


class MarkdownLinkTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.tracked = set()

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True)

    def write(self, name, text, *, tracked=True):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        if tracked:
            self.tracked.add(name)
        return path

    def scan(self):
        return check.scan(self.root, self.tracked)

    def test_missing_file_and_heading_report_source_line_link_and_fix(self):
        self.write("README.md", "# Introduction\n\n[old file](docs/gone.md)\n\n[old heading](docs/guide.md#old)\n")
        self.write("docs/guide.md", "# New heading\n")
        self.assertEqual(self.scan().errors, [
            "README.md:3: docs/gone.md: missing file; update the path or add the target to Git",
            "README.md:5: docs/guide.md#old: missing anchor; update it to a heading slug or an explicit <a id> or <a name>",
        ])

    def test_github_heading_slugs_and_explicit_anchors(self):
        self.write("docs/guide.md", "# Café: Try `this_arg` / `next_arg`!\n"
                   "## Repeated\n## Repeated\n## Repeated\n\n"
                   "Setext heading\n--------------\n\n"
                   "## A [linked](#legacy) _heading_\n\n"
                   "<a class='alias' id='legacy'></a> <a name=old-name></a>\n")
        self.write("README.md", "# Same File\n\n[local](#same-file) [top](#)\n"
                   "[code and accents](docs/guide.md#caf%C3%A9-try-this_arg--next_arg)\n"
                   "[first](docs/guide.md#repeated) [second](docs/guide.md#repeated-1) [third](docs/guide.md#repeated-2)\n"
                   "[setext](docs/guide.md#setext-heading) [formatting](docs/guide.md#a-linked-heading)\n"
                   "[old](docs/guide.md#legacy) [older](docs/guide.md#old-name)\n")
        result = self.scan()
        self.assertEqual(result.errors, [])
        self.assertEqual(result.relative_links, 11)

    def test_duplicate_suffix_does_not_reuse_an_existing_slug(self):
        self.write("README.md", "# Run\n# Run-1\n# Run\n\n[second Run](#run-2)\n")
        self.assertEqual(self.scan().errors, [])

    def test_accepts_both_renderings_of_an_ambiguous_emoji_shortcode(self):
        self.write("README.md", "# Spin :rocket:\n\n[emoji](#spin-) [literal](#spin-rocket)\n")
        self.assertEqual(self.scan().errors, [])

    def test_missing_anchor_cannot_be_satisfied_by_fenced_heading_or_inline_html(self):
        self.write("README.md", "```md\n# Example heading\n```\n\n"
                   "`<a id='example-html'></a>`\n\n[heading](#example-heading) [html](#example-html)\n")
        errors = self.scan().errors
        self.assertEqual(len(errors), 2)
        self.assertIn("#example-heading: missing anchor", errors[0])
        self.assertIn("#example-html: missing anchor", errors[1])

    def test_ignores_code_and_non_relative_urls_without_hiding_prose_links(self):
        self.write("README.md", "```md\n[backticks](missing.md)\n````\n\n"
                   "~~~~ md\n~~~\n[tildes](missing.md)\n~~~~\n\n"
                   "> ```md\n> [quoted](missing.md)\n\n"
                   "- ```md\n  [listed](missing.md)\n  ```\n\n"
                   "`[inline](missing.md)` and `` `[long](missing.md)` ``\n\n"
                   "`[multi-line](\nmissing.md)`\n\n"
                   "<!-- [comment](missing.md) -->\n\n"
                   "[web](https://github.com/eye1/pivan/blob/main/missing.md) [mail](mailto:a@example.com)\n"
                   "[site](/missing.md) [protocol relative](//example.com/missing.md)\n"
                   "[`real` link](missing.md)\n")
        result = self.scan()
        self.assertEqual(result.relative_links, 1)
        self.assertEqual(len(result.errors), 1)
        self.assertIn("missing.md: missing file", result.errors[0])

    def test_directories_encoded_paths_non_markdown_fragments_and_relative_components(self):
        self.write("docs/deep/paths.md", "[parent](../) [root](../../) [peer](../deep)\n"
                   "[path](<../with space.md#its-heading> 'title')\n"
                   "[encoded](../with%20space.md#its-heading) [source](../../a.py#L1)\n"
                   "[parentheses](../with(parens).md) [escaped](../with\\(parens\\).md)\n")
        self.write("docs/with space.md", "# Its heading\n")
        self.write("docs/with(parens).md", "# Example\n")
        self.write("a.py", "x = 1\n")
        result = self.scan()
        self.assertEqual(result.relative_links, 8)
        self.assertEqual(result.errors, [])

    def test_prompt_links_resolve_bundled_assets_not_live_workspace_examples(self):
        prompt = "src-tauri/harness-prompts/example.md"
        skill = "src-tauri/harness-skills/.agents/skills/task/SKILL.md"
        self.write(skill, "# Skill\n## Delivery\n")
        self.write(prompt, "# Prompt\n[bundled](.agents/skills/task/SKILL.md#delivery)\n"
                   "[source](../harness-skills/.agents/skills/task/SKILL.md#delivery)\n"
                   "[same prompt](#prompt)\n`task/SKILL.md` → **Delivery**, then report.\n"
                   "[runtime](<created-task-path>/checklist.md)\n"
                   "[workspace example](epics/E0001-example/epic.md)\n"
                   "[unknown workspace](./{{taskPath}}/trace.md)\n")
        result = self.scan()
        self.assertEqual((result.markdown_files, result.relative_links, result.errors), (2, 4, []))
        self.write(skill, "# Skill\n## Renamed\n")
        self.assertEqual([error.split(": missing ")[1].split(";")[0] for error in self.scan().errors],
                         ["anchor", "anchor", "bundled skill heading"])
        (self.root / skill).unlink()
        self.assertEqual([error.split(": missing ")[1].split(";")[0] for error in self.scan().errors],
                         ["file", "file", "bundled skill file"])

    def test_untracked_and_non_markdown_sources_are_not_scanned(self):
        self.write("docs/raw.txt", "[not Markdown](missing.md)\n")
        self.write("docs/draft.md", "[untracked](missing.md)\n", tracked=False)
        result = self.scan()
        self.assertEqual((result.markdown_files, result.relative_links, result.errors), (0, 0, []))

    def test_untracked_target_and_deleted_tracked_target_do_not_mask_failures(self):
        self.write("README.md", "[one](untracked.md) [two](deleted.md)\n")
        deleted = self.write("deleted.md", "# Soon gone\n")
        deleted.unlink()
        self.write("untracked.md", "# Local only\n", tracked=False)
        self.assertEqual(len(self.scan().errors), 2)

    def test_inline_repository_paths_check_tracked_files_and_directories_at_root(self):
        self.write("docs/deep/paths.md", "# Source pointers\n\n`src/live.ts` `src/` `src`\n\n"
                   "`src/missing.ts` and `src/untracked.ts`\n")
        self.write("src/live.ts", "export {}\n")
        self.write("src/untracked.ts", "export {}\n", tracked=False)
        result = self.scan()
        self.assertEqual(result.inline_code_paths, 4)
        self.assertEqual(result.errors, [
            f"docs/deep/paths.md:5: {path}: unresolved code path; use a tracked repository path or remove the code formatting"
            for path in ("src/missing.ts", "src/untracked.ts")
        ])

    def test_inline_paths_ignore_fences_globs_templates_generated_files_and_other_docs(self):
        self.write("README.md", "```text\n`src/fenced.ts`\n```\n\n<!-- `src/comment.ts` -->\n\n"
                   "`src/*.ts` `src/{feature}/view.ts` `docs/<name>.md` `tools/name?.py`\n"
                   "`src-tauri/target/release/pivan` `dist/index.html` `frontend-tooling/node_modules/source.js`\n"
                   "`scripts/tool.py --help` `./relative-file.ts`\n")
        self.write("SETUP.md", "`scripts/setup.py`\n")
        self.write("CONTRIBUTING.md", "`docs/`\n")
        self.write("scripts/setup.py", "pass\n")
        self.write("docs/guide.md", "# Real doc\n")
        self.write("tools/README.md", "`src/outside-scope.ts`\n")
        result = self.scan()
        self.assertEqual(result.inline_code_paths, 2)
        self.assertEqual(result.errors, [])

    def test_cli_fails_for_a_missing_image_and_reference_destination(self):
        self.write("README.md", "![figure](missing.webp)\n\n[guide][manual]\n\n[manual]: docs/missing.md\n")
        self.git("init", "-q")
        self.git("add", "--", "README.md")
        self.write("draft.md", "[untracked](missing.md)\n", tracked=False)
        script = self.root / "scripts/check_markdown_links.py"
        script.parent.mkdir()
        shutil.copyfile(check.__file__, script)
        result = subprocess.run([sys.executable, str(script)], cwd=self.root, capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("README.md:1: missing.webp: missing file", result.stderr)
        self.assertIn("README.md:5: docs/missing.md: missing file", result.stderr)
        self.assertIn("2 broken", result.stdout)
