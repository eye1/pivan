import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


class CompareRulesTest(unittest.TestCase):
    def test_comparison_uses_its_checkout_and_rejects_unknown_commit(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            scripts = repo / 'scripts'
            scripts.mkdir()
            script = scripts / 'compare_rules.py'
            shutil.copy(Path(__file__).resolve().parents[1] / 'compare_rules.py', script)

            def git(*args):
                return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True, text=True).stdout.strip()

            git('init', '-q')
            git('config', 'user.email', 'test@example.com')
            git('config', 'user.name', 'Test')
            prompts = repo / 'src-tauri/harness-prompts'
            prompts.mkdir(parents=True)
            original = prompts / 'original.md'
            original.write_text('You must keep this sentence.\nYou must move this sentence.\nYou must lose this sentence.\n')
            git('add', '.')
            git('commit', '-qm', 'before')
            before = git('rev-parse', 'HEAD')
            original.write_text('You must keep this sentence.\n')
            (prompts / 'other.md').write_text('You must move this sentence.\n')
            git('add', '.')
            git('commit', '-qm', 'after')
            after = git('rev-parse', 'HEAD')
            result = subprocess.run(['python3', str(script), before, 'HEAD'], cwd='/', capture_output=True, text=True, check=True)
            self.assertIn(f'comparing {before[:10]} -> {after[:10]}', result.stdout)
            self.assertIn('GONE  You must lose this sentence.', result.stdout)
            self.assertIn('moved You must move this sentence.', result.stdout)
            self.assertNotIn('You must keep this sentence.', result.stdout)
            self.assertIn('total 2', result.stdout)
            missing = subprocess.run(['python3', str(script), before, 'not-a-commit'], capture_output=True, text=True)
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn('commit not found: not-a-commit', missing.stderr)


if __name__ == '__main__':
    unittest.main()
