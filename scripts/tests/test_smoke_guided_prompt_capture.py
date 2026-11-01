"""Keep capture-smoke absence assertions distinct from native provisioning."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("capture_smoke", SOURCE / "scripts/smoke_guided_prompt_capture.py")
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


class CaptureSmokeAssertions(unittest.TestCase):
    def test_empty_provisioned_capability_is_not_an_operational_request(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            home, workspace = root / "home", root / "workspace"
            channel = home / "channels/origin"
            channel.mkdir(parents=True)
            workspace.mkdir()
            (channel / "context.json").write_text("{}")
            (channel / "ready-capability.json").write_text("{}")
            smoke.assert_no_operational_effects(home, workspace)
            for name in ("receipt-publication.json", "ready-publication.json", "request-start.json",
                         "outcome-start.json", "kanban__implementation.jsonl"):
                with self.subTest(name=name):
                    path = channel / name
                    path.write_text("{}")
                    with self.assertRaises(AssertionError):
                        smoke.assert_no_operational_effects(home, workspace)
                    path.unlink()
            (workspace / ".pivan").mkdir()
            with self.assertRaises(AssertionError):
                smoke.assert_no_operational_effects(home, workspace)


if __name__ == "__main__":
    unittest.main()
