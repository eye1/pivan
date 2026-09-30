import re
import unittest
from pathlib import Path


WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "ci.yaml"


class TestCiWorkflowTrigger(unittest.TestCase):
    def test_ci_push_trigger_is_branch_only(self):
        text = WORKFLOW.read_text(encoding="utf-8")

        self.assertIn("release tag pushes are intentionally excluded", text)
        self.assertRegex(
            text,
            re.compile(
                r"(?ms)^on:\n"
                r"  push:\n"
                r"    branches:\n"
                r"      - \"\*\*\"\n"
            ),
        )
        self.assertNotRegex(text, re.compile(r"(?m)^\s+tags:"))

    def test_branch_tag_examples_match_trigger_contract(self):
        text = WORKFLOW.read_text(encoding="utf-8")
        branch_push_only = bool(
            re.search(
                r"(?ms)^on:\n"
                r"  push:\n"
                r"    branches:\n"
                r"      - \"\*\*\"\n",
                text,
            )
        )

        examples = {
            "refs/heads/main": True,
            "refs/heads/t1083-skip-release-tag-ci": True,
            "refs/tags/v0.1.52": False,
        }

        for ref, expected in examples.items():
            with self.subTest(ref=ref):
                eligible = branch_push_only and ref.startswith("refs/heads/")
                self.assertIs(eligible, expected)


if __name__ == "__main__":
    unittest.main()
