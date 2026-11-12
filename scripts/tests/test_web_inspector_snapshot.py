"""Snapshot-only contracts; portable results are not native GUI qualification."""
import copy
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from web_inspector.controller import Capture
from web_inspector.model import CaptureError, Limits
from web_inspector.safari import Safari
from web_inspector.snapshot_export import ENVELOPE, Reader, inspect_export
from web_inspector_cli import main, parser, summary, tool_identity
from scripts.tests.test_web_inspector_cli import FakeSafari, export_data


def snapshot_data():
    data = export_data()
    data["recording"]["records"].pop(0)  # Inactive camera needs no Memory samples.
    data["recording"]["startTime"] = data["recording"]["endTime"] = 11
    return data


class SnapshotMetadata(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.path = self.root / "native.json"

    def inspect(self, data):
        self.path.write_text(json.dumps(data))
        return inspect_export(self.path, Limits())

    def test_single_inactive_export_metadata_hash_privacy_and_scope(self):
        data = snapshot_data()
        data["overview"] = {"url": "PRIVATE_SENTINEL"}
        meta = self.inspect(data)
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), meta["sha256"])
        self.assertEqual(1, len(meta["snapshots"]))
        self.assertFalse(meta["fullHeapGraphValidated"])
        self.assertFalse(meta["referencesValidated"])
        self.assertFalse(meta["retainerAnalysisPerformed"])
        self.assertNotIn("PRIVATE", json.dumps(meta))

    def test_unqueried_graph_body_is_not_certified(self):
        data = snapshot_data()
        data["recording"]["records"][0]["snapshotStringData"] = '{"version":3,"type":"Inspector","nodes":[INVALID GRAPH BODY'
        meta = self.inspect(data)
        self.assertFalse(meta["fullHeapGraphValidated"])
        self.assertEqual("outer-envelope-and-snapshot-header-only", meta["validationScope"])

    def test_refuses_version_multiple_snapshot_gaps_time_identity_and_header(self):
        mutations = (
            lambda d: d.update(version=True),
            lambda d: d["recording"].update(discontinuities=[{}]),
            lambda d: d["recording"].update(startTime=True),
            lambda d: d["recording"].update(endTime=10),
            lambda d: d["recording"].update(instrumentTypes=[]),
            lambda d: d["recording"]["instrumentTypes"].append("timeline-record-type-cpu"),
            lambda d: d["recording"]["records"].append(copy.deepcopy(d["recording"]["records"][0])),
            lambda d: d["recording"]["records"][0].update(timestamp=999),
            lambda d: d["recording"]["records"][0].update(title="PRIVATE_SENTINEL"),
            lambda d: d["recording"]["records"][0].update(target={"identifier": "other-9"}),
            lambda d: d["recording"]["records"][0].update(snapshotStringData='{"version":9,"type":"Inspector","nodes":['),
            lambda d: d["recording"]["records"][0].update(snapshotStringData=[]),
            lambda d: d["recording"]["records"][0].update(snapshotStringData='{"version":3.0,"type":"Inspector","nodes":['),
            lambda d: d["recording"].update(records=[]),
        )
        for mutate in mutations:
            data = snapshot_data()
            mutate(data)
            with self.subTest(mutation=mutate), self.assertRaises(CaptureError):
                self.inspect(data)

    def test_outer_json_duplicate_escape_trailing_truncation_and_nan_refusal(self):
        for raw in ('{"version":1,"version":1}', '{"x":"\\z"}', '{"x":"bad\n"}',
                    '{"x":NaN}', '{"x":01}', '{}garbage', '{"recording":'):
            self.path.write_text(raw)
            with self.subTest(raw=raw), self.assertRaises(CaptureError):
                inspect_export(self.path, Limits())

    def test_byte_limits_alias_fifo_hardlink_and_cancellation(self):
        self.inspect(snapshot_data())
        with self.assertRaisesRegex(CaptureError, "artifact-budget"):
            inspect_export(self.path, Limits(max_artifact_bytes=16))
        link = self.root / "link"
        link.symlink_to(self.path)
        with self.assertRaises(CaptureError):
            inspect_export(link, Limits())
        import os
        os.link(self.path, self.root / "hardlink")
        with self.assertRaises(CaptureError):
            inspect_export(self.path, Limits())
        (self.root / "hardlink").unlink()
        fifo = self.root / "fifo"
        os.mkfifo(fifo)
        with self.assertRaises(CaptureError):
            inspect_export(fifo, Limits())
        def cancelled():
            raise CaptureError("capture-cancelled", "cancelled")
        with self.assertRaisesRegex(CaptureError, "capture-cancelled"):
            inspect_export(self.path, Limits(), cancelled)

    def test_growth_or_replacement_during_inspection_refused(self):
        for change in ("grow", "replace"):
            self.inspect(snapshot_data())
            mutated = False
            def mutate():
                nonlocal mutated
                if mutated:
                    return
                mutated = True
                if change == "grow":
                    with self.path.open("ab") as stream:
                        stream.write(b" ")
                else:
                    alternate = self.root / "replacement.json"
                    alternate.write_bytes(self.path.read_bytes())
                    alternate.replace(self.path)
            with self.subTest(change=change), self.assertRaisesRegex(CaptureError, "snapshot-export-changed"):
                inspect_export(self.path, Limits(), mutate)

    def test_cli_standalone_is_numeric_metadata_only(self):
        self.inspect(snapshot_data())
        with mock.patch("sys.stdout", new_callable=io.StringIO) as output:
            status = main(["analyze", str(self.path), "--mode", "snapshot"])
        result = json.loads(output.getvalue())
        self.assertEqual(0, status)
        self.assertEqual("metadata-inspected", result["outcome"])
        self.assertFalse(result["fullHeapGraphValidated"])
        self.assertFalse(result["referencesValidated"])
        self.assertNotIn("PRIVATE", output.getvalue())
        self.assertEqual("not-proved-by-standalone-file", result["processCohort"])

    def test_chunk_boundaries_and_large_discarded_payload(self):
        data = snapshot_data()
        data["private"] = "\\\"😀" * 100_000
        raw = json.dumps(data).encode()
        with mock.patch("web_inspector.snapshot_export.CHUNK", 17):
            reader = Reader(io.BytesIO(raw), len(raw), lambda: None)
            value = reader.value(ENVELOPE)
            reader.whitespace()
            self.assertEqual("", reader.peek())
        self.assertEqual(1, value["version"])
        self.assertNotIn("private", value)
        baseline = snapshot_data()
        baseline["private"] = "small"
        small = Reader(io.BytesIO(json.dumps(baseline).encode()), len(raw), lambda: None)
        small.value(ENVELOPE)
        self.assertEqual(small.budget, reader.budget)  # Discarded payload size adds no state.
        self.assertLess(reader.budget, 8 * 1024**2)

    def test_deadline_depth_and_metadata_state_budget(self):
        reader = Reader(io.BytesIO(b'{}'), 1024, lambda: None, clock=lambda: 0)
        reader.clock = lambda: 21
        with self.assertRaisesRegex(CaptureError, "deadline"):
            reader.value(ENVELOPE)
        self.path.write_text('[' * 34 + '0' + ']' * 34)
        with self.assertRaisesRegex(CaptureError, "container-budget"):
            inspect_export(self.path, Limits())
        self.path.write_text(json.dumps({"private": [0] * 40_000}))
        with self.assertRaisesRegex(CaptureError, "metadata-budget"):
            inspect_export(self.path, Limits())
        data = snapshot_data()
        data["recording"]["records"][0]["title"] = "x" * 257
        with self.assertRaisesRegex(CaptureError, "string-budget"):
            self.inspect(data)


class SnapshotSafari(FakeSafari):
    def snapshot_inactive(self):
        self.calls.append("snapshot-inactive")
        self.count += 1
        if self.fail == "snapshot":
            raise CaptureError("native-operation-unacknowledged")
        if self.fail in ("inactive-snapshot-completion-timeout", "inactive-snapshot-export-readiness-timeout"):
            raise CaptureError(self.fail)
        if self.fail == "cancel":
            self.capture.cancel_requested = True

    def start(self):
        raise AssertionError("snapshot mode must never Start")

    def stop(self):
        raise AssertionError("snapshot mode must never Stop outside acknowledged cleanup")

    def snapshot(self):
        raise AssertionError("snapshot mode must never use recording camera")

    def export(self, path, check):
        self.calls.append("export")
        path.write_text(json.dumps(snapshot_data()))
        check(path)


class SnapshotLifecycle(unittest.TestCase):
    def run_capture(self, fail=None):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        backend = SnapshotSafari(root, fail)
        capture = Capture(backend, root / "run", Limits(), mode="snapshot")
        backend.capture = capture
        with mock.patch("web_inspector.controller.shutil.disk_usage", return_value=mock.Mock(free=10**12)):
            result = capture.run()
        return backend, capture, result

    def test_disk_reserve_guard_rejects_low_space(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        backend = SnapshotSafari(root)
        capture = Capture(backend, root / "run", Limits(), mode="snapshot")
        with mock.patch("web_inspector.controller.shutil.disk_usage", return_value=mock.Mock(free=0)):
            with self.assertRaisesRegex(CaptureError, "disk-reserve-exceeded"):
                capture.guard()

    def test_one_camera_export_zero_full_checkpoints_default_cleanup(self):
        backend, capture, result = self.run_capture()
        self.assertEqual("succeeded", result["outcome"])
        self.assertEqual(1, backend.calls.count("snapshot-inactive"))
        self.assertEqual(1, backend.calls.count("export"))
        self.assertEqual([], result["checkpoints"])
        self.assertTrue(result["validatedSnapshotExportMetadata"])
        self.assertTrue(result["cleanup"]["revoked"])
        self.assertTrue((capture.store.path / "snapshot/native-timeline.json").is_file())
        public = summary(result, capture.store.manifest_path)
        self.assertFalse(public["fullHeapGraphValidated"])
        self.assertEqual(0, public["validatedCheckpoints"])
        self.assertNotIn("PRIVATE", json.dumps(public))

    def test_failure_cancel_identity_and_cleanup_never_replay_camera(self):
        for failure, outcome in (("snapshot", "partial"), ("cancel", "cancelled"),
                                 ("inactive-snapshot-completion-timeout", "partial"),
                                 ("inactive-snapshot-export-readiness-timeout", "partial"),
                                 ("identity", "identity"), ("cleanup", "cleanup-incomplete")):
            with self.subTest(failure=failure):
                backend, _, result = self.run_capture(failure)
                self.assertEqual(outcome, result["outcome"])
                self.assertEqual(1, backend.calls.count("snapshot-inactive"))
                self.assertEqual(1, backend.calls.count("cleanup"))
                if failure in ("snapshot", "cancel", "inactive-snapshot-completion-timeout",
                               "inactive-snapshot-export-readiness-timeout"):
                    self.assertNotIn("export", backend.calls)
                    self.assertTrue(result["cleanup"]["revoked"])
                if failure.startswith("inactive-snapshot-"):
                    self.assertEqual(failure, result["error"])
                    self.assertFalse(result["validatedSnapshotExportMetadata"])

    def test_preflight_pressure_and_permission_no_camera(self):
        for failure in ("permission", "pressure"):
            backend, _, result = self.run_capture(failure)
            self.assertNotEqual("succeeded", result["outcome"])
            self.assertNotIn("snapshot-inactive", backend.calls)

    def test_manifest_scope_cannot_claim_full_checkpoint(self):
        _, capture, result = self.run_capture()
        for mutation in (lambda d: d.update(fullHeapGraphValidated=True),
                         lambda d: d["checkpoints"].append({}),
                         lambda d: d.update(validatedSnapshotExportMetadata="yes")):
            bad = copy.deepcopy(result)
            mutation(bad)
            with self.assertRaises(CaptureError):
                summary(bad, capture.store.manifest_path)
        self.assertIn("web_inspector/snapshot_export.py", tool_identity()["files"])
        self.assertEqual("snapshot", parser().parse_args(["analyze", "/test", "--mode", "snapshot"]).mode)


class SnapshotAdapter(unittest.TestCase):
    def clocked_backend(self):
        backend = self.backend()
        clock = [0.0]
        backend.wait = lambda callback, **kwargs: Safari.wait(backend, callback, **kwargs)
        backend.sleep = lambda seconds: clock.__setitem__(0, clock[0] + seconds)
        return backend, clock

    def test_slow_inactive_completion_does_not_repeat_camera(self):
        backend, clock = self.clocked_backend()
        backend._completed_snapshot_row.side_effect = lambda: clock[0] >= 12
        with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
            backend.snapshot_inactive()
        backend.button.assert_called_once_with("Take snapshot")
        self.assertGreaterEqual(clock[0], 12)
        self.assertEqual([mock.call(False), mock.call(False)], backend.recording.call_args_list)

    def test_missing_completion_has_bounded_specific_failure(self):
        backend, clock = self.clocked_backend()
        backend._completed_snapshot_row.side_effect = lambda: False
        with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
            with self.assertRaisesRegex(CaptureError, "inactive-snapshot-completion-timeout"):
                backend.snapshot_inactive()
        self.assertGreaterEqual(clock[0], 60)
        self.assertLess(clock[0], 61)
        backend.button.assert_called_once_with("Take snapshot")
        backend.action.assert_not_called()

    def test_completion_wait_preserves_cancel_resource_and_duration_guards(self):
        for code, outcome in (("capture-cancelled", "cancelled"),
                              ("duration-budget-exceeded", "resource"),
                              ("memory-pressure-admission-failed", "resource")):
            with self.subTest(code=code):
                backend, clock = self.clocked_backend()
                backend._completed_snapshot_row.side_effect = lambda: False
                def guard():
                    if clock[0] >= 10:
                        raise CaptureError(code, outcome)
                backend.guard = guard
                with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
                    with self.assertRaisesRegex(CaptureError, code) as caught:
                        backend.snapshot_inactive()
                self.assertEqual(outcome, caught.exception.outcome)
                self.assertLess(clock[0], 11)
                backend.button.assert_called_once_with("Take snapshot")
                backend.action.assert_not_called()

    def test_ordinary_acknowledgments_keep_eight_second_limit(self):
        backend, clock = self.clocked_backend()
        with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
            with self.assertRaisesRegex(CaptureError, "native-acknowledgment-timeout"):
                backend.wait(lambda: clock[0] >= 12)
        self.assertGreaterEqual(clock[0], 8)
        self.assertLess(clock[0], 9)
        backend.button.assert_not_called()

    def test_late_success_cannot_bypass_phase_deadline(self):
        backend, clock = self.clocked_backend()
        def delayed_observation():
            clock[0] = 61
            return True
        with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
            with self.assertRaisesRegex(CaptureError, "inactive-snapshot-completion-timeout"):
                backend.wait(delayed_observation, seconds=60,
                             timeout_code="inactive-snapshot-completion-timeout")
        backend.action.assert_not_called()

    def test_late_success_cannot_bypass_overall_guard(self):
        backend, clock = self.clocked_backend()
        calls = 0
        def completed():
            nonlocal calls
            calls += 1
            if calls == 1:
                return False
            clock[0] = 121
            return True
        backend._completed_snapshot_row.side_effect = completed
        def guard():
            if clock[0] > 120:
                raise CaptureError("duration-budget-exceeded", "resource")
        backend.guard = guard
        with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
            with self.assertRaisesRegex(CaptureError, "duration-budget-exceeded"):
                backend.snapshot_inactive()
        backend.button.assert_called_once_with("Take snapshot")
        backend.action.assert_not_called()

    def backend(self):
        backend = Safari(123, 17654, Path("/unused"))
        backend.recording = mock.Mock()
        backend.button = mock.Mock()
        backend.wait = mock.Mock(side_effect=lambda callback, **kwargs: callback())
        backend.action = mock.Mock()
        backend._completed_snapshot_row = mock.Mock(side_effect=[False, True])
        backend.tree = mock.Mock(return_value={"children": [
            {"AXRole": "AXButton", "AXDescription": "Export", "AXEnabled": True},
            {"AXRole": "AXRadioButton", "AXTitle": "Elements", "AXEnabled": True},
            {"AXRole": "AXRadioButton", "AXTitle": "Timelines", "AXEnabled": True}]})
        return backend

    def test_inactive_camera_enabled_export_and_inactive_readback(self):
        backend = self.backend()
        backend.snapshot_inactive()
        self.assertEqual([mock.call(False), mock.call(False)], backend.recording.call_args_list)
        backend.button.assert_called_once_with("Take snapshot")
        self.assertEqual(2, backend.wait.call_count)
        self.assertEqual(["Elements", "Timelines"], [call.args[0]["AXTitle"] for call in backend.action.call_args_list])

    def test_disabled_export_times_out_and_post_camera_active_readback_refuses(self):
        backend, clock = self.clocked_backend()
        backend.tree.return_value["children"][0]["AXEnabled"] = False
        with mock.patch("web_inspector.safari.time.monotonic", side_effect=lambda: clock[0]):
            with self.assertRaisesRegex(CaptureError, "inactive-snapshot-export-readiness-timeout"):
                backend.snapshot_inactive()
        self.assertGreaterEqual(clock[0], 8)
        self.assertLess(clock[0], 9)
        backend.button.assert_called_once_with("Take snapshot")
        backend = self.backend()
        backend.recording.side_effect = [None, CaptureError("recording-state-unacknowledged")]
        with self.assertRaises(CaptureError):
            backend.snapshot_inactive()
        backend.button.assert_called_once_with("Take snapshot")

    def test_completed_snapshot_readiness_only_exact_public_labels(self):
        backend = self.backend()
        del backend._completed_snapshot_row
        for role, label, expected in (("AXStaticText", "Page Snapshot 1", True),
                                     ("AXCell", "Page Snapshot 2", True),
                                     ("AXStaticText", "PRIVATE_LABEL", False),
                                     ("AXStaticText", "Page Snapshot 0", False),
                                     ("AXButton", "Page Snapshot 1", False)):
            backend.tree.return_value = {"AXRole": role, "AXValue": label}
            self.assertIs(expected, backend._completed_snapshot_row())

    def test_existing_or_missing_snapshot_refuses_without_camera_replay(self):
        backend = self.backend()
        backend._completed_snapshot_row.side_effect = None
        backend._completed_snapshot_row.return_value = True
        with self.assertRaisesRegex(CaptureError, "preexisting-snapshot-row"):
            backend.snapshot_inactive()
        backend.button.assert_not_called()
        backend = self.backend()
        backend.wait.side_effect = CaptureError("native-acknowledgment-timeout")
        with self.assertRaises(CaptureError):
            backend.snapshot_inactive()
        backend.button.assert_called_once_with("Take snapshot")
        backend.action.assert_not_called()

    def test_ambiguous_active_start_or_failed_ack_no_repeat(self):
        backend = self.backend()
        backend.recording.side_effect = CaptureError("recording-state-unacknowledged")
        with self.assertRaises(CaptureError):
            backend.snapshot_inactive()
        backend.button.assert_not_called()
        backend = self.backend()
        backend.wait.side_effect = CaptureError("native-acknowledgment-timeout")
        with self.assertRaises(CaptureError):
            backend.snapshot_inactive()
        backend.button.assert_called_once_with("Take snapshot")


if __name__ == "__main__":
    unittest.main()
