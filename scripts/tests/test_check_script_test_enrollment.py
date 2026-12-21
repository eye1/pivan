import unittest

from scripts import check_script_test_enrollment as enrollment

MODULE = 'scripts/tests/test_sample.py'
MANUAL = 'scripts/test-sample.mjs'
PYTEST_SOURCE = 'def test_contract():\n    assert True\n'


class TestScriptEnrollment(unittest.TestCase):
    def test_unenrolled_module_diagnostic_names_rule_and_fix(self):
        self.assertEqual(enrollment.enrollment_violations({MODULE}, set(), set(), set()), [
            f'{MODULE}: script test enrollment: enroll this test in CI or remove it if no longer used',
        ])

    def test_registered_exception_must_remain_manual_and_cannot_grow(self):
        for candidates, enrolled, exceptions, prior, expected in (
            ({MANUAL}, set(), {MANUAL}, {MANUAL}, None),
            ({MANUAL}, {MANUAL}, {MANUAL}, {MANUAL}, 'remove the stale entry'),
            (set(), set(), {MANUAL}, {MANUAL}, 'remove the stale entry'),
            ({MANUAL}, set(), {MANUAL}, set(), 'remove the new entry'),
        ):
            with self.subTest(candidates=candidates, enrolled=enrolled, prior=prior):
                problems = enrollment.enrollment_violations(candidates, enrolled, exceptions, prior)
                if expected:
                    self.assertEqual(len(problems), 1)
                    self.assertIn(f'{MANUAL}: script test enrollment: {expected}', problems[0])
                else:
                    self.assertEqual(problems, [])

    def test_pytest_module_requires_a_runner_that_collects_its_function(self):
        files = {MODULE: PYTEST_SOURCE, enrollment.MANIFEST: MODULE + '\n'}
        for command, expected in (
            ('python3 -m unittest scripts.tests.test_sample', set()),
            (f'python3 -m pytest --collect-only {MODULE}', set()),
            (f'python3 -m pytest --ignore {MODULE}', set()),
            (f'python3 -m pytest {MODULE}', {MODULE}),
            (f'python3 -m pytest @{enrollment.MANIFEST}', {MODULE}),
            (f'echo python3 -m pytest {MODULE}', set()),
        ):
            with self.subTest(command=command):
                found, _ = enrollment.enrolled_by_commands([command], {MODULE}, files.__getitem__)
                self.assertEqual(found, expected)

    def test_shim_imports_test_symbols_not_helpers(self):
        shim = 'tools/pivan-harness/tests/test_enrollment.py'
        files = {MODULE: PYTEST_SOURCE + '\ndef helper():\n    pass\n'}
        for name, expected in (('helper', set()), ('test_contract', {MODULE})):
            with self.subTest(name=name):
                files[shim] = f'from scripts.tests.test_sample import {name}\n'
                found = enrollment.enrolled_by_shims(set(files), {MODULE}, files.__getitem__)
                self.assertEqual(found, expected)

    def test_workflow_run_blocks_count_commands_but_step_names_do_not(self):
        text = f'      - name: node {MANUAL}\n        run: |\n          echo fixture\n          node {MANUAL}\n'
        commands = list(enrollment.workflow_commands(text))
        self.assertEqual(commands, ['echo fixture', f'node {MANUAL}'])
        self.assertEqual(enrollment.enrolled_by_commands(commands, {MANUAL}, {}.__getitem__)[0], {MANUAL})

    def test_exception_requires_a_reason(self):
        with self.assertRaisesRegex(ValueError, 'nonempty reason'):
            enrollment.parse_exceptions('{"schemaVersion": 1, "entries": [{"path": "scripts/test-sample.mjs", "reason": ""}]}')
