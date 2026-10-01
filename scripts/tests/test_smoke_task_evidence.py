"""The controller must await complete watcher projection, not its early prefix."""
import unittest

from scripts.smoke_task_evidence import wait_for_passed_evidence


class EvidenceProjectionReadiness(unittest.TestCase):
    def test_final_report_can_arrive_before_smoke_without_weakening_assertions(self):
        context = '[aria-label="Conditional and other-action restrictions"]'
        final = 'final-validation: passed (worker-report)'
        smoke = 'smoke: passed (helper-execution)'
        visible = {'Local evidence:', final}
        assertions = []

        def bridge(command, text, *args):
            if command == 'wait-for-text':
                self.assertEqual(text, smoke)
                self.assertEqual(args, (10000, context))
                visible.add(smoke)  # Later asynchronous watcher projection.
            else:
                self.assertEqual(command, 'assert-text')
                self.assertEqual(args, (context,))
                self.assertIn(text, visible)
                assertions.append(text)

        wait_for_passed_evidence(bridge, context)
        self.assertEqual(assertions, [final, smoke])

    def test_failed_or_missing_smoke_still_fails(self):
        def bridge(command, *_):
            self.assertEqual(command, 'wait-for-text')
            raise RuntimeError('smoke projection did not pass')

        with self.assertRaisesRegex(RuntimeError, 'did not pass'):
            wait_for_passed_evidence(bridge, 'context')


if __name__ == '__main__':
    unittest.main()
