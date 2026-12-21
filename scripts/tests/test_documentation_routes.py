from pathlib import Path
import re
import unittest

from scripts.check_markdown_links import link_target, relative_links, without_fences

ROOT = Path(__file__).resolve().parents[2]
BRIDGE_RUNBOOK = 'docs/dev-bridge.md'
TEXT_EXTENSIONS = {'.md', '.sh', '.json', '.yaml', '.yml'}
JEST_FLAGS = re.compile(r'--(?:runInBand|watchAll|detectOpenHandles|forceExit|testPathPattern|testNamePattern|coverageReporters)')
WARNING = re.compile(r'\b(Do not|Jest-only|unsupported|not supported|is not a Vitest|is not installed)\b', re.I)


def local_targets(relative):
    text = (ROOT / relative).read_text(encoding='utf-8')
    return {link_target(relative, href.split('#', 1)[0]) for _, href in relative_links(without_fences(text))}


def text_files(root):
    if root.is_file():
        yield root
    elif root.is_dir():
        yield from (path for path in root.rglob('*') if path.is_file()
                    and (path.suffix in TEXT_EXTENSIONS or '.' not in path.relative_to(ROOT).as_posix()))


class TestDocumentationRoutes(unittest.TestCase):
    def test_every_scenario_page_is_routed_from_the_runbook_and_links_back(self):
        pages = sorted(path.relative_to(ROOT).as_posix() for path in (ROOT / 'docs/dev-bridge').glob('*.md'))
        self.assertTrue(pages, 'The dev bridge runbook has no scenario recipes')
        routed = local_targets(BRIDGE_RUNBOOK)
        for page in pages:
            with self.subTest(page=page):
                self.assertIn(page, routed, f'Contributors cannot find {page} from {BRIDGE_RUNBOOK}')
                self.assertIn(BRIDGE_RUNBOOK, local_targets(page), f'Contributors cannot get back to the read map from {page}')

    def test_no_jest_only_flags_in_runnable_validation_examples(self):
        violations = []
        for root in ('README.md', 'docs', 'scripts', 'package.json', '.github/workflows'):
            for path in sorted(text_files(ROOT / root)):
                for number, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
                    flag = JEST_FLAGS.search(line)
                    if flag and not WARNING.search(line):
                        violations.append(f'{path.relative_to(ROOT)}:{number}: {flag[0]}: {line.strip()}')
        self.assertFalse(violations, '\n'.join(violations))
