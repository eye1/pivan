"""Keep capture-smoke absence assertions distinct from native provisioning."""
import base64
import importlib.util
import struct
import zlib
from pathlib import Path
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("capture_smoke", SOURCE / "scripts/smoke_guided_prompt_capture.py")
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


class CaptureSmokeAssertions(unittest.TestCase):
    def test_synthetic_image_is_an_inspectable_png_not_only_base64(self):
        data = base64.b64decode(smoke.PNG, validate=True)
        self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
        position, compressed = 8, b""
        while position < len(data):
            size = struct.unpack(">I", data[position:position + 4])[0]
            kind = data[position + 4:position + 8]
            body = data[position + 8:position + 8 + size]
            crc = struct.unpack(">I", data[position + 8 + size:position + 12 + size])[0]
            self.assertEqual(zlib.crc32(kind + body), crc)
            if kind == b"IDAT":
                compressed += body
            position += size + 12
        self.assertEqual(len(zlib.decompress(compressed)), 100 * (1 + 160 * 3))

    def test_component_contract_refuses_aliases_traversal_and_final_links(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve(strict=True)
            image = root / "source.png"
            image.write_bytes(b"synthetic")
            smoke.assert_component_safe(image)
            alias = root / "alias"
            alias.symlink_to(root, target_is_directory=True)
            final = root / "final.png"
            final.symlink_to(image)
            for path in (alias / "source.png", final, root / ".." / root.name / "source.png", Path("source.png")):
                with self.subTest(path=path), self.assertRaises(AssertionError):
                    smoke.assert_component_safe(path)
            self.assertEqual(image.read_bytes(), b"synthetic")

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
