"""Portable contracts. Native GUI proof is a separate isolated macOS smoke."""
import copy
import json
import os
from pathlib import Path
import sys
import subprocess
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from web_inspector.artifacts import compare, read_json, validate_export, validate_heap
from web_inspector.controller import Capture
from web_inspector.model import CaptureError, Limits, admission, same_cohort
from web_inspector.safari import Safari, control, select, INSTRUMENTS
from web_inspector.memory_timeline import CATEGORIES, MEMORY, public_summary, validate_memory_timeline
from web_inspector_cli import summary
from web_inspector.storage import RunStore, capture_lock


def diagnostic():
    return {"schemaVersion": "pivan.memory-diagnostic.v2",
            "identity": {"pid": 123, "packageName": "pivan", "buildMode": "production", "version": "1", "commitSha": "abc"},
            "webview": {"pivanIdentifiable": True, "origin": "pivan://localhost"},
            "memory": {"attributionStatus": "verified", "footprintStatus": "available", "appIdentity": "123:456",
                       "webContentCount": 1, "processes": {"webContent": [{"processIdentity": "124:457"}]},
                       "footprintTotalKb": 1024, "measuredAtMs": 1}}


def heap_record(index=1):
    graph = {"version": 3, "type": "Inspector", "nodes": [0, 0, 0, 0, 1, 8 * index, 1, 0, index + 10, 4, 2, 0],
             "edges": [0, 1, 0, 0, 1, index + 10, 1, 0], "nodeClassNames": ["(root)", "Array", "PRIVATE_SENTINEL"],
             "edgeTypes": ["Internal", "Property"], "edgeNames": ["PRIVATE_PROPERTY"]}
    return {"type": "timeline-record-type-heap-allocations", "title": "Page Snapshot " + str(index),
            "target": {"identifier": "page-9"}, "timestamp": index * 10 + 1, "snapshotStringData": json.dumps(graph)}


def export_data(count=1):
    return {"version": 1, "recording": {"startTime": 10, "endTime": count * 10 + 2,
        "discontinuities": [{"startTime": i * 10 + 2, "endTime": i * 10 + 9} for i in range(1, count)],
        "instrumentTypes": ["timeline-record-type-memory", "timeline-record-type-heap-allocations"],
        "records": [{"type": "timeline-record-type-memory", "timestamp": 10,
                     "categories": [{"type": "javascript", "size": 12}]}] + [heap_record(i) for i in range(1, count + 1)]}}


def memory_data():
    return {"version": 1, "recording": {"startTime": 1, "endTime": 5,
        "discontinuities": [], "instrumentTypes": [MEMORY], "records": [
            {"type": MEMORY, "timestamp": i + 1, "private": "PRIVATE_SENTINEL",
             "categories": [{"type": name, "size": value} for name in CATEGORIES]}
            for i, value in enumerate((100, 150, 80))]}}


class MemoryArtifacts(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.file = Path(temporary.name).resolve() / "memory.json"

    def validate(self, data, limits=None):
        self.file.write_text(json.dumps(data))
        return validate_memory_timeline(self.file, limits or Limits())

    def test_numeric_categories_not_heap_or_content(self):
        result = self.validate(memory_data())
        self.assertEqual([], result.metadata["snapshots"])
        self.assertEqual(3, result.summary["samples"])
        self.assertEqual(2, result.summary["durationSeconds"])
        self.assertEqual({"firstBytes": 100, "lastBytes": 80, "minBytes": 80,
                          "maxBytes": 150, "deltaBytes": -20}, result.summary["categories"]["javascript"])
        self.assertNotIn("PRIVATE", json.dumps(result.summary))
        with self.assertRaises(CaptureError):
            validate_export(self.file, Limits())
        with self.assertRaises(CaptureError):
            self.validate(export_data())

    def test_rejects_heaps_gaps_order_categories_and_bounds(self):
        mutations = (
            lambda r: r["instrumentTypes"].append("timeline-record-type-heap-allocations"),
            lambda r: r["records"].append(heap_record()),
            lambda r: r["discontinuities"].append({"startTime": 2, "endTime": 3}),
            lambda r: r["records"][1].update(timestamp=1),
            lambda r: r["records"][1].update(timestamp=float("nan")),
            lambda r: r["records"][1].update(timestamp=999),
            lambda r: r.update(endTime=True),
            lambda r: r.update(records=[]),
            lambda r: r["records"][0]["categories"].pop(),
            lambda r: r["records"][0]["categories"][0].update(type="jit"),
            lambda r: r["records"][0]["categories"][0].update(type="PRIVATE_SENTINEL"),
            lambda r: r["records"][0]["categories"][0].update(size=True),
            lambda r: r["records"][0]["categories"][0].update(size=-1),
            lambda r: r["records"][0]["categories"][0].update(size=2**64),
        )
        for mutate in mutations:
            data = memory_data()
            mutate(data["recording"])
            with self.subTest(mutate=mutate), self.assertRaises(CaptureError):
                self.validate(data)
        with self.assertRaises(CaptureError):
            self.validate(memory_data(), Limits(max_artifact_bytes=16))

    def test_observed_native_incidental_records_are_counted_without_payloads(self):
        data = memory_data()
        recording = data["recording"]
        recording["instrumentTypes"].insert(0, "timeline-record-type-rendering-frame")
        for kind in ("network", "script", "rendering-frame", "layout"):
            recording["records"].append({"type": "timeline-record-type-" + kind,
                                          "url": "PRIVATE_SENTINEL", "details": "PRIVATE_SCRIPT"})
        result = self.validate(data)
        self.assertEqual({"network": 1, "script": 1, "rendering-frame": 1, "layout": 1},
                         result.summary["incidentalRecords"])
        self.assertEqual(3, result.summary["samples"])
        self.assertNotIn("PRIVATE", json.dumps(result.summary))
        self.assertNotIn("PRIVATE", json.dumps(result.metadata))
        recording["records"][-1]["snapshotStringData"] = "PRIVATE_HEAP"
        with self.assertRaisesRegex(CaptureError, "heap-record-rejected"):
            self.validate(data)
        recording["records"].pop()
        recording["instrumentTypes"].append("timeline-record-type-cpu")
        with self.assertRaisesRegex(CaptureError, "memory-only-instruments-required"):
            self.validate(data)
        bad = copy.deepcopy(result.summary)
        bad["incidentalRecords"]["url"] = "PRIVATE_SENTINEL"
        with self.assertRaises(CaptureError):
            public_summary(bad)

    def test_legacy_three_counter_summary_normalizes_only_missing_layout(self):
        summary = self.validate(memory_data()).summary
        legacy = copy.deepcopy(summary)
        del legacy["incidentalRecords"]["layout"]
        self.assertEqual(summary, public_summary(legacy))
        del legacy["incidentalRecords"]["network"]
        with self.assertRaises(CaptureError):
            public_summary(legacy)
        summary["incidentalRecords"]["layout"] = True
        with self.assertRaises(CaptureError):
            public_summary(summary)

    def test_layout_counting_does_not_admit_unknown_records(self):
        data = memory_data()
        data["recording"]["records"].append({"type": "timeline-record-type-layout-private"})
        with self.assertRaisesRegex(CaptureError, "non-memory-record-rejected"):
            self.validate(data)

    def test_native_leading_interval_is_validated_excluded_and_counted(self):
        data = memory_data()
        data["recording"]["startTime"] = 1.4
        result = self.validate(data)
        self.assertEqual(2, result.summary["samples"])
        self.assertEqual(1, result.summary["excludedLeadingSamples"])
        self.assertEqual(150, result.summary["categories"]["javascript"]["firstBytes"])
        self.assertEqual(-70, result.summary["categories"]["javascript"]["deltaBytes"])
        data["recording"]["records"][0]["categories"][0]["size"] = -1
        with self.assertRaises(CaptureError):
            self.validate(data)
        data = memory_data()
        data["recording"]["startTime"] = 2.4
        with self.assertRaisesRegex(CaptureError, "insufficient-in-window-memory-samples"):
            self.validate(data)

    def test_status_summary_rejects_private_or_invalid_persisted_fields(self):
        good = self.validate(memory_data()).summary
        manifest = {"schemaVersion": "pivan.web-inspector-run.v1", "outcome": "succeeded",
                    "captureMode": "memory", "validatedMemoryTimeline": True,
                    "analysisSummary": {"memorySummary": good}, "checkpoints": []}
        result = summary(manifest, "/unused")
        self.assertEqual(good, result["memorySummary"])
        self.assertEqual(0, result["validatedCheckpoints"])
        for mutate in (lambda s: s.update(secret="PRIVATE_SENTINEL"),
                       lambda s: s.update(samples=True),
                       lambda s: s.update(durationSeconds=float("inf")),
                       lambda s: s["categories"]["page"].update(deltaBytes="PRIVATE_SENTINEL"),
                       lambda s: s["categories"]["page"].update(deltaBytes=9)):
            bad = copy.deepcopy(good)
            mutate(bad)
            manifest["analysisSummary"]["memorySummary"] = bad
            with self.assertRaises(CaptureError):
                summary(manifest, "/unused")


class Artifacts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.file = self.root / "native.json"
        self.file.write_text(json.dumps(export_data(3)))

    def test_actual_ids_gaps_and_private_strings(self):
        result = validate_export(self.file, Limits())
        self.assertEqual([1, 2, 3], [x["snapshotId"] for x in result.metadata["snapshots"]])
        self.assertEqual(2, len(result.metadata["discontinuities"]))
        report = compare(validate_heap(heap_record(1)), result.latest)
        self.assertEqual(1, report["observedSurvivingNodes"])
        self.assertEqual(16, report["shallowBytesDelta"])
        self.assertNotIn("PRIVATE", json.dumps(report))
        self.assertIsNone(report["retainedSize"])
        self.assertIsNone(report["rootPaths"])

    def test_numeric_bounds_and_gap_metadata_redaction(self):
        for key, value in (("title", "Page Snapshot " + "1" * 30),
                           ("target", {"identifier": "page-" + "1" * 30})):
            record = heap_record()
            record[key] = value
            with self.assertRaises(CaptureError):
                validate_heap(record)
        record = heap_record()
        graph = json.loads(record["snapshotStringData"])
        graph["nodes"][5] = 2**64
        record["snapshotStringData"] = json.dumps(graph)
        with self.assertRaises(CaptureError):
            validate_heap(record)
        data = export_data(3)
        data["recording"]["discontinuities"][0]["extra"] = "PRIVATE_SENTINEL"
        self.file.write_text(json.dumps(data))
        self.assertNotIn("PRIVATE", json.dumps(validate_export(self.file, Limits()).metadata))

    def test_invalid_graph_references(self):
        for key, value in (("nodes", [0, 0, 0, 0, 0, 1, 0, 0]), ("edges", [0, 999, 0, 0]),
                           ("edges", [0, 1, 1, 999]), ("nodes", [0, 0, 999, 0]), ("edges", [0])):
            with self.subTest(key=key, value=value):
                record = heap_record()
                graph = json.loads(record["snapshotStringData"])
                graph[key] = value
                record["snapshotStringData"] = json.dumps(graph)
                with self.assertRaises(CaptureError):
                    validate_heap(record)

    def test_version_memory_and_target_guards(self):
        for mutation in (lambda d: d.update(version=2),
                         lambda d: d["recording"]["records"].pop(0),
                         lambda d: d["recording"]["records"][-1]["target"].update(identifier="page-10")):
            data = export_data(3)
            mutation(data)
            self.file.write_text(json.dumps(data))
            with self.assertRaises(CaptureError):
                validate_export(self.file, Limits())

    def test_oversized_truncated_link_and_fifo(self):
        with self.assertRaises(CaptureError):
            read_json(self.file, 10)
        self.file.write_text('{"version":')
        with self.assertRaises(CaptureError):
            read_json(self.file, 100)
        link = self.root / "link"
        link.symlink_to(self.file)
        with self.assertRaises(CaptureError):
            read_json(link, 100)
        fifo = self.root / "fifo"
        os.mkfifo(fifo)
        with self.assertRaises(CaptureError):
            read_json(fifo, 100)

    def test_native_snapshot_budget_and_gap_validation(self):
        self.file.write_text(json.dumps(export_data(4)))
        with self.assertRaisesRegex(CaptureError, "snapshot-budget"):
            validate_export(self.file, Limits(max_snapshots=3))
        data = export_data(3)
        data["recording"]["discontinuities"][0]["endTime"] = 999
        self.file.write_text(json.dumps(data))
        with self.assertRaisesRegex(CaptureError, "discontinuity"):
            validate_export(self.file, Limits())

    def test_native_memory_instrument_and_size_are_real(self):
        data = export_data()
        data["recording"]["records"][0]["categories"][0]["size"] = -1
        self.file.write_text(json.dumps(data))
        with self.assertRaisesRegex(CaptureError, "memory-size"):
            validate_export(self.file, Limits())
        data = export_data()
        data["recording"]["instrumentTypes"] = []
        self.file.write_text(json.dumps(data))
        with self.assertRaisesRegex(CaptureError, "instruments-missing"):
            validate_export(self.file, Limits())

    def test_output_control_characters_fail_before_creation(self):
        path = self.root / "unsafe\nname"
        with self.assertRaisesRegex(CaptureError, "native-save-path"):
            RunStore(path)
        self.assertFalse(path.exists())

    def test_id_reuse_fails_comparison(self):
        first, second = validate_heap(heap_record(1)), validate_heap(heap_record(2))
        second.nodes[1] = ("Object", 20)
        with self.assertRaisesRegex(CaptureError, "node-identity-not-stable"):
            compare(first, second)

    def test_run_exclusion_and_private_artifacts(self):
        store = RunStore(self.root / "run")
        store.write("test.json", {"safe": True})
        self.assertEqual(0o700, store.path.stat().st_mode & 0o777)
        self.assertEqual(0o600, (store.path / "test.json").stat().st_mode & 0o777)
        with self.assertRaises(CaptureError):
            RunStore(store.path)
        state = self.root / "state"
        with capture_lock(state, 9):
            with self.assertRaisesRegex(CaptureError, "already-active"):
                with capture_lock(state, 9):
                    self.fail("second capture acquired lock")
        with capture_lock(state, 9):
            pass


class FakeSafari:
    def __init__(self, root, fail=None):
        self.state_root = root / "state"
        self.fail = fail
        self.calls = []
        self.count = 0
        self.guard = lambda: None

    def preflight(self):
        if self.fail == "permission":
            raise CaptureError("accessibility-and-post-events-required", "permission")
        return {"diagnostic": diagnostic(), "nativeSafari": {"pid": 99}}

    def observation(self):
        self.calls.append("observe")
        if self.fail == "identity" and self.count:
            raise CaptureError("target-or-cohort-changed", "identity")
        return diagnostic(), admission(diagnostic(), 123)

    def attach(self): self.calls.append("attach")
    def configure(self): self.calls.append("configure")
    def start(self): self.calls.append("start")
    def recording(self, expected): self.calls.append("recording:" + str(expected))
    def stop(self): self.calls.append("stop")
    def memory_free_percent(self): return 0 if self.fail == "pressure" else 100

    def snapshot(self):
        self.calls.append("snapshot")
        self.count += 1
        if self.fail == "snapshot":
            raise CaptureError("native-operation-unacknowledged")
        if self.fail == "cancel":
            (self.root / "run/cancel.request").touch()
        if self.fail == "receipt-failure":
            self.capture.store.manifest = mock.Mock(side_effect=OSError("PRIVATE_SENTINEL"))

    def export(self, path, check):
        self.calls.append("export")
        data = export_data(self.count)
        if self.fail == "automatic-snapshots":
            data = export_data(self.count * 3)
            data["recording"]["discontinuities"] = [
                {"startTime": i * 30 + 2, "endTime": i * 30 + 9} for i in range(1, self.count)]
        if self.fail == "recording-replaced" and self.count == 2:
            data["recording"]["startTime"] = 9
        path.write_text(json.dumps(data))
        check(path)

    def cleanup(self, revoke):
        self.calls.append("cleanup")
        if self.fail == "cleanup-exception":
            raise RuntimeError("PRIVATE_SENTINEL")
        return {"recordingStopped": True, "detached": self.fail != "cleanup", "revocationRequested": revoke,
                "revoked": revoke, "errors": []}


class MemorySafari(FakeSafari):
    def configure(self, memory_only=False):
        assert memory_only
        self.calls.append("configure-memory-only")
        if self.fail == "configure":
            raise CaptureError("instrument-readback-mismatch")

    def start(self):
        self.calls.append("start")
        if self.fail == "start":
            raise CaptureError("native-acknowledgment-timeout")
        if self.fail == "cancel":
            self.capture.cancel_requested = True
        if self.fail == "cancel-file":
            (self.capture.store.path / "cancel.request").touch()

    def memory_free_percent(self):
        if self.fail == "pressure-during" and "start" in self.calls:
            return 0
        return super().memory_free_percent()

    def snapshot(self):
        raise AssertionError("Memory mode must never request a heap")

    def observation(self):
        self.calls.append("observe")
        if self.fail == "identity" and "start" in self.calls:
            raise CaptureError("target-or-cohort-changed", "identity")
        return diagnostic(), admission(diagnostic(), 123)

    def export(self, path, check):
        self.calls.append("export")
        if self.fail == "export":
            raise CaptureError("focus-changed")
        path.write_text(json.dumps(export_data() if self.fail == "heap" else memory_data()))
        if self.fail == "receipt":
            self.capture.store.manifest = mock.Mock(side_effect=OSError("PRIVATE_SENTINEL"))
        check(path)


class MemoryLifecycle(unittest.TestCase):
    def run_capture(self, failure=None):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        backend = MemorySafari(root, failure)
        tick = [0.0]
        def sleep(seconds):
            tick[0] += seconds
        capture = Capture(backend, root / "run", Limits(), mode="memory", observe_seconds=1,
                          clock=lambda: tick[0], sleep=sleep)
        backend.capture = capture
        with mock.patch("web_inspector.controller.shutil.disk_usage", return_value=mock.Mock(free=10**12)):
            result = capture.run()
        return backend, capture, result

    def test_one_recording_one_export_zero_heap_requests(self):
        backend, capture, result = self.run_capture()
        self.assertEqual("succeeded", result["outcome"])
        self.assertEqual(0, result["explicitSnapshotAttempts"])
        self.assertEqual([], result["checkpoints"])
        self.assertTrue(result["validatedMemoryTimeline"])
        self.assertEqual(1, backend.calls.count("start"))
        self.assertEqual(1, backend.calls.count("export"))
        self.assertEqual(1, backend.calls.count("stop"))
        self.assertEqual(1, backend.calls.count("cleanup"))
        self.assertTrue((capture.store.path / "memory/native-timeline.json").is_file())
        self.assertNotIn("shallowJsByteDeltas", result["analysisSummary"])

    def test_cancel_identity_start_export_heap_and_cleanup_failures(self):
        for failure, outcome in (("cancel", "cancelled"), ("cancel-file", "cancelled"),
                                 ("identity", "identity"), ("pressure-during", "resource"),
                                 ("configure", "partial"), ("start", "partial"),
                                 ("export", "partial"), ("heap", "partial"), ("receipt", "partial"),
                                 ("cleanup", "cleanup-incomplete")):
            with self.subTest(failure=failure):
                backend, _, result = self.run_capture(failure)
                self.assertEqual(outcome, result["outcome"])
                self.assertEqual(0, result["explicitSnapshotAttempts"])
                self.assertEqual(1, backend.calls.count("cleanup"))
                if failure in ("cancel", "cancel-file", "identity", "start", "pressure-during", "configure"):
                    self.assertNotIn("export", backend.calls)
                self.assertNotIn("PRIVATE", json.dumps(result))
                self.assertLessEqual(backend.calls.count("export"), 1)
        for failure in ("permission", "pressure"):
            backend, _, result = self.run_capture(failure)
            self.assertIn(result["outcome"], ("permission", "resource"))
            self.assertNotIn("attach", backend.calls)

    def test_bad_duration_refuses_before_run_creation(self):
        for seconds in (0, True, float("nan"), float("inf"), 61, "15"):
            with self.subTest(seconds=seconds), self.assertRaises(CaptureError):
                Capture(None, Path("/unused/must-not-be-created"), Limits(), mode="memory", observe_seconds=seconds)

    def test_adapter_enables_only_memory(self):
        backend = Safari(123, 18635, Path("/unused"))
        tree = {"children": [
            {"AXRole": "AXRadioButton", "AXTitle": "Timelines", "AXValue": 1},
            {"AXRole": "AXRow", "AXTitle": "Memory"},
            {"AXRole": "AXCheckBox", "AXTitle": "Stop recording once page loads", "AXValue": 0}]}
        backend.tree = mock.Mock(return_value=tree)
        backend.edit_configuration = mock.Mock(return_value=tree)
        backend.instruments = mock.Mock(return_value={name: True for name in INSTRUMENTS})
        backend.apply_instruments = mock.Mock()
        backend.action = mock.Mock()
        backend.recording = mock.Mock()
        result = backend.configure(memory_only=True)
        self.assertEqual({name: name == "Memory" for name in INSTRUMENTS}, result["during"])
        backend.apply_instruments.assert_called_once_with(result["during"])
        self.assertEqual("Memory", backend.action.call_args.args[0]["AXTitle"])


class Lifecycle(unittest.TestCase):
    def run_capture(self, failure=None):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        backend = FakeSafari(root, failure)
        backend.root = root
        capture = Capture(backend, root / "run", Limits(interval_seconds=0))
        backend.capture = capture
        with mock.patch("web_inspector.controller.shutil.disk_usage", return_value=mock.Mock(free=10**12)):
            result = capture.run()
        return backend, capture, result

    def test_success_three_real_ids_and_cleanup(self):
        backend, capture, result = self.run_capture()
        self.assertEqual("succeeded", result["outcome"])
        self.assertEqual([1, 2, 3], [x["snapshotId"] for x in result["checkpoints"]])
        self.assertEqual(3, backend.calls.count("snapshot"))
        self.assertEqual(1, backend.calls.count("cleanup"))
        self.assertTrue((capture.store.path / "analysis.json").is_file())
        self.assertEqual({"AB": 8, "BC": 8, "AC": 16}, result["analysisSummary"]["shallowJsByteDeltas"])

    def test_automatic_snapshots_use_exported_ids_not_request_numbers(self):
        backend, _, result = self.run_capture("automatic-snapshots")
        self.assertEqual("succeeded", result["outcome"])
        self.assertEqual([3, 6, 9], [x["snapshotId"] for x in result["checkpoints"]])
        self.assertEqual(3, backend.calls.count("snapshot"))
        self.assertEqual(9, len(result["artifacts"][-1]["snapshots"]))

    def test_uncertain_expensive_operation_never_retried(self):
        backend, _, result = self.run_capture("snapshot")
        self.assertEqual("partial", result["outcome"])
        self.assertEqual(1, backend.calls.count("snapshot"))
        self.assertEqual(1, backend.calls.count("cleanup"))

    def test_receipt_write_failure_cannot_skip_cleanup(self):
        backend, _, result = self.run_capture("receipt-failure")
        self.assertEqual("partial", result["outcome"])
        self.assertEqual("manifest-write-failed", result["error"])
        self.assertTrue(result["receiptWriteFailed"])
        self.assertEqual(1, backend.calls.count("cleanup"))
        self.assertNotIn("PRIVATE", json.dumps(result))

    def test_permission_and_pressure_do_not_attach(self):
        for failure, outcome in (("permission", "permission"), ("pressure", "resource")):
            backend, _, result = self.run_capture(failure)
            self.assertEqual(outcome, result["outcome"])
            self.assertNotIn("attach", backend.calls)
            self.assertNotIn("cleanup", backend.calls)

    def test_cancel_identity_cleanup_and_recording_failures(self):
        for failure, outcome in (("cancel", "cancelled"), ("identity", "identity"),
                                 ("cleanup", "cleanup-incomplete"), ("cleanup-exception", "cleanup-incomplete"),
                                 ("recording-replaced", "identity")):
            with self.subTest(failure=failure):
                backend, _, result = self.run_capture(failure)
                self.assertEqual(outcome, result["outcome"])
                self.assertEqual(1, backend.calls.count("cleanup"))


class Admission(unittest.TestCase):
    def test_cohort_guards(self):
        original = admission(diagnostic(), 123)
        changed = copy.deepcopy(original)
        changed["webContentIdentities"] = ["125:999"]
        with self.assertRaises(CaptureError):
            same_cohort(original, changed)
        data = diagnostic()
        data["memory"]["attributionStatus"] = "ambiguous"
        with self.assertRaises(CaptureError):
            admission(data, 123)

    def test_limits_reject_nan_and_unsafe_budget(self):
        for limits in (Limits(duration_seconds=float("nan")), Limits(max_snapshots=2), Limits(min_free_bytes=0)):
            with self.assertRaises(CaptureError):
                limits.validate()

    def test_semantic_native_controls_are_unique(self):
        node = {"AXRole": "AXButton", "AXDescription": "Start recording (Space)\nCreate new recording (⇧Space)"}
        self.assertIs(node, control(node, "Start recording"))
        with self.assertRaises(CaptureError):
            control({"children": [node, node]}, "Start recording")
        with self.assertRaises(CaptureError):
            select(node, AXIdentifier="not-present")

    def test_start_waits_for_enabled_recording_ack(self):
        backend = Safari(123, 18635, Path("/unused"))
        start = {"AXRole": "AXButton", "AXDescription": "Start recording (Space)", "AXEnabled": True}
        stop = {"AXRole": "AXButton", "AXDescription": "Stop recording (Space)", "AXEnabled": False}
        backend.tree = mock.Mock(side_effect=[start, start, stop, {**stop, "AXEnabled": True}])
        backend.action = mock.Mock()
        backend.sleep = lambda _: None
        backend.start()
        self.assertEqual(4, backend.tree.call_count)
        backend.action.assert_called_once()

    def test_title_only_recording_controls_are_acknowledged(self):
        for field in ("AXTitle", "AXDescription"):
            with self.subTest(field=field):
                backend = Safari(123, 18635, Path("/unused"))
                start = {"AXRole": "AXButton", field: "Start recording (Space)", "AXEnabled": True}
                stop = {"AXRole": "AXButton", field: "Stop recording (Space)", "AXEnabled": True}
                backend.tree = mock.Mock(side_effect=[start, start, start, stop])
                backend.action = mock.Mock()
                backend.sleep = lambda _: None
                backend.start()
                backend.action.assert_called_once()
                backend.tree = mock.Mock(side_effect=[stop, start])
                backend.action.reset_mock()
                backend.stop()
                backend.action.assert_called_once_with(stop)
                self.assertFalse(backend.stop_requested)

    def test_ambiguous_recording_controls_refuse_before_effects(self):
        start = {"AXRole": "AXButton", "AXTitle": "Start recording (Space)", "AXEnabled": True}
        stop = {"AXRole": "AXButton", "AXTitle": "Stop recording (Space)", "AXEnabled": True}
        conflict = {**start, "AXDescription": "Stop recording (Space)"}
        for tree in (conflict, {"children": [start, start]}, {"children": [stop, stop]},
                     {"children": [start, stop]}):
            with self.subTest(tree=tree):
                backend = Safari(123, 18635, Path("/unused"))
                backend.tree = mock.Mock(return_value=tree)
                backend.action = mock.Mock()
                with self.assertRaisesRegex(CaptureError, "recording-control-not-unique"):
                    backend.stop()
                backend.action.assert_not_called()
        for tree in (conflict, {"children": [start, stop]}):
            backend = Safari(123, 18635, Path("/unused"))
            backend.tree = mock.Mock(return_value=tree)
            backend.action = mock.Mock()
            with self.assertRaisesRegex(CaptureError, "recording-control-not-unique"):
                backend.start()
            backend.action.assert_not_called()

    def test_disabled_title_recording_control_is_not_acknowledged(self):
        backend = Safari(123, 18635, Path("/unused"))
        backend.tree = mock.Mock(return_value={
            "AXRole": "AXButton", "AXTitle": "Stop recording (Space)", "AXEnabled": False})
        backend.action = mock.Mock()
        with self.assertRaisesRegex(CaptureError, "recording-state-unacknowledged"):
            backend.recording(True)
        backend.action.assert_not_called()

    def test_uncertain_stop_toggle_is_not_repressed_by_cleanup(self):
        backend = Safari(123, 18635, Path("/unused"))
        stop = {"AXRole": "AXButton", "AXDescription": "Stop recording (Space)", "AXEnabled": True}
        start = {"AXRole": "AXButton", "AXDescription": "Start recording (Space)", "AXEnabled": True}
        backend.tree = mock.Mock(return_value=stop)
        backend.action = mock.Mock(side_effect=CaptureError("native-operation-unacknowledged"))
        def immediate(predicate):
            value = predicate()
            if value:
                return value
            raise CaptureError("native-acknowledgment-timeout")
        backend.wait = immediate
        with self.assertRaises(CaptureError):
            backend.stop()
        self.assertTrue(backend.stop_requested)
        with self.assertRaises(CaptureError):
            backend.stop()
        backend.action.assert_called_once()
        backend.tree.return_value = start
        backend.stop()
        self.assertFalse(backend.stop_requested)
        backend.action.assert_called_once()

    def test_revocation_waits_for_window_closure_without_close_race(self):
        backend = Safari(123, 18635, Path("/unused"))
        backend.app = {"name": "Pivan"}
        backend.inspector = "owned-inspector"
        backend.owned_inspector = backend.attach_attempted = True
        backend.stop = mock.Mock()
        backend.inspection = mock.Mock(return_value=False)
        backend.tree = mock.Mock(side_effect=AssertionError("must not scan Pivan UI"))
        backend.action = mock.Mock()
        backend.windows = mock.Mock(side_effect=[[backend.inspector], []])
        backend.sleep = lambda _: None
        result = backend.cleanup(True)
        self.assertTrue(result["revoked"])
        self.assertTrue(result["detached"])
        self.assertEqual([], result["errors"])
        backend.inspection.assert_called_once_with(revoke=True)
        backend.tree.assert_not_called()
        backend.action.assert_not_called()

    def test_failed_native_revocation_retains_failure_and_detaches_without_retry(self):
        backend = Safari(123, 18635, Path("/unused"))
        backend.inspector = "owned-inspector"
        backend.owned_inspector = backend.attach_attempted = True
        backend.stop = mock.Mock()
        backend.inspection = mock.Mock(side_effect=CaptureError("native-inspection-unacknowledged"))
        backend.tree = mock.Mock(return_value={"AXRole": "AXButton", "AXSubrole": "AXCloseButton"})
        backend.action = mock.Mock()
        backend.windows = mock.Mock(side_effect=[[backend.inspector], []])
        result = backend.cleanup(True)
        self.assertFalse(result["revoked"])
        self.assertTrue(result["revocationRequested"])
        self.assertTrue(result["detached"])
        self.assertEqual(["native-inspection-unacknowledged"], result["errors"])
        backend.inspection.assert_called_once_with(revoke=True)
        backend.action.assert_called_once()

    def test_diagnostic_connection_is_fixed_loopback_and_rejects_redirects(self):
        backend = Safari(123, 18635, Path("/unused"))
        with mock.patch("web_inspector.safari.http.client.HTTPConnection") as factory:
            connection = factory.return_value
            response = connection.getresponse.return_value
            response.status = 302
            with self.assertRaisesRegex(CaptureError, "memory-diagnostic-unavailable"):
                backend.diagnostic()
            factory.assert_called_once_with("127.0.0.1", 18635, timeout=22)
            response.read.assert_not_called()
            connection.close.assert_called_once()
            self.assertEqual(("POST", "/command"), connection.request.call_args.args[:2])
            self.assertEqual("memory-diagnostic-export", json.loads(connection.request.call_args.args[2])["type"])

    def test_cleanup_deadline_does_not_dispatch_late_effects(self):
        backend = Safari(123, 18635, Path("/unused"))
        backend.cleanup_deadline = -1
        with mock.patch("web_inspector.safari.subprocess.run") as run:
            with self.assertRaisesRegex(CaptureError, "cleanup-deadline"):
                backend.call("action")
            run.assert_not_called()

    def test_cleanup_does_not_revoke_other_inspectors(self):
        backend = Safari(123, 18635, Path("/unused"))
        backend.call = mock.Mock(side_effect=AssertionError("must not touch UI"))
        result = backend.cleanup(True)
        self.assertTrue(result["detached"])
        self.assertFalse(result["revocationRequested"])
        backend.call.assert_not_called()


class NativeInspectionBridge(unittest.TestCase):
    def setUp(self):
        self.backend = Safari(123, 18635, Path("/unused"))
        self.backend.baseline = admission(diagnostic(), 123)
        self.backend.tree = mock.Mock(side_effect=AssertionError("Pivan UI must not be scanned"))
        patch = mock.patch("web_inspector.safari.http.client.HTTPConnection")
        self.factory = patch.start()
        self.addCleanup(patch.stop)
        self.connection = self.factory.return_value
        self.response = self.connection.getresponse.return_value
        self.response.status = 200

    def reply(self, enabled=True, revoke=False):
        data = {"ok": True, "accepted": "web-inspector-revoke" if revoke else "web-inspector-status",
                "result": {"ok": True, "inspection": {"schemaVersion": "pivan.web-inspector-status.v1",
                    "appIdentity": "123:456", "status": {"available": True, "enabled": enabled, "reason": None}}}}
        self.response.read.return_value = json.dumps(data).encode()
        return data

    def test_native_readback_and_disable_only_requests_need_no_about(self):
        for revoke, enabled in ((False, True), (False, False), (True, False)):
            with self.subTest(revoke=revoke, enabled=enabled):
                self.reply(enabled=enabled, revoke=revoke)
                self.assertIs(enabled, self.backend.inspection(revoke=revoke))
                self.factory.assert_called_with("127.0.0.1", 18635, timeout=7)
                request = self.connection.request.call_args.args
                self.assertEqual(("POST", "/command"), request[:2])
                self.assertEqual({"type": "web-inspector-revoke" if revoke else "web-inspector-status",
                                  "expectedAppIdentity": "123:456"}, json.loads(request[2]))
        self.backend.tree.assert_not_called()
        self.assertEqual(3, self.connection.close.call_count)

    def test_unavailable_legacy_api_redirect_and_stale_target_fail_without_fallback(self):
        for status, code in ((403, "api-unavailable"), (404, "api-unavailable"),
                             (302, "unacknowledged"), (409, "process-changed"), (503, "unacknowledged")):
            with self.subTest(status=status):
                self.response.status = status
                with self.assertRaisesRegex(CaptureError, code):
                    self.backend.inspection()
        self.response.read.assert_not_called()
        self.backend.tree.assert_not_called()

    def test_strict_status_identity_schema_and_resource_bounds(self):
        for change in (
            lambda v: v.update(appIdentity="123:999"),
            lambda v: v.update(schemaVersion="unknown"),
            lambda v: v.update(private="PRIVATE_SENTINEL"),
            lambda v: v["status"].update(enabled=1),
            lambda v: v["status"].update(available=False),
            lambda v: v["status"].update(reason="PRIVATE_SENTINEL"),
            lambda v: v["status"].pop("enabled"),
        ):
            data = self.reply()
            change(data["result"]["inspection"])
            self.response.read.return_value = json.dumps(data).encode()
            with self.assertRaises(CaptureError) as caught:
                self.backend.inspection()
            self.assertNotIn("PRIVATE_SENTINEL", str(caught.exception))
        for content in (b"bad-json", b"[]", b"x" * 8193):
            self.response.read.return_value = content
            with self.assertRaises(CaptureError):
                self.backend.inspection()

    def test_revoke_failure_is_not_retried_or_reported_disabled(self):
        self.reply(revoke=True, enabled=True)
        with self.assertRaisesRegex(CaptureError, "revocation-unacknowledged"):
            self.backend.inspection(revoke=True)
        self.connection.request.assert_called_once()
        self.connection.request.reset_mock()
        self.connection.getresponse.side_effect = TimeoutError()
        with self.assertRaisesRegex(CaptureError, "unacknowledged"):
            self.backend.inspection(revoke=True)
        self.connection.request.assert_called_once()

    def test_deadline_prevents_late_native_revoke(self):
        self.backend.cleanup_deadline = -1
        with self.assertRaisesRegex(CaptureError, "cleanup-deadline"):
            self.backend.inspection(revoke=True)
        self.factory.assert_not_called()

    def preflight_fixture(self):
        app = {"pid": 123, "birth": "1:2", "processIdentity": "123:456",
               "bundle": "com.pivan.app", "name": "Pivan",
               "version": "1", "executable": "/fixture/Pivan"}
        safari = {"pid": 99, "version": "26.6.2"}
        self.backend.compile = mock.Mock()
        self.backend.call = mock.Mock(side_effect=lambda operation, **kw:
            {"accessibility": True, "postEvents": True, "macOS": "26.6.2", "safari": [safari]}
            if operation == "probe" else app)
        self.backend.diagnostic = mock.Mock(return_value=diagnostic())
        return app, safari

    def test_preflight_native_enabled_and_disabled_without_any_app_tree(self):
        self.preflight_fixture()
        self.reply(enabled=True)
        self.assertEqual("123:456", self.backend.preflight()["identity"]["appIdentity"])
        self.reply(enabled=False)
        with self.assertRaisesRegex(CaptureError, "native-inspection-not-enabled"):
            self.backend.preflight()
        self.backend.tree.assert_not_called()

    def test_running_app_with_newer_disk_bundle_stays_exactly_bound(self):
        app, _ = self.preflight_fixture()
        app["version"] = "2"  # updated bundle, still running version 1
        self.reply(enabled=True)
        result = self.backend.preflight()
        self.assertEqual("1", result["identity"]["appVersion"])
        self.assertEqual("2", result["nativeApp"]["version"])
        self.assertEqual(result["identity"]["appIdentity"], result["nativeApp"]["processIdentity"])
        self.backend.tree.assert_not_called()

    def test_missing_or_wrong_native_birth_refuses_before_inspection(self):
        app, _ = self.preflight_fixture()
        for identity in (None, "123:999", "999:456", 456):
            with self.subTest(identity=identity):
                app["processIdentity"] = identity
                self.connection.request.reset_mock()
                with self.assertRaisesRegex(CaptureError, "native-process-changed"):
                    self.backend.preflight()
                self.connection.request.assert_not_called()
        self.backend.tree.assert_not_called()

    def test_disk_update_does_not_admit_bad_origin_bundle_or_tool_version(self):
        app, safari = self.preflight_fixture()
        app["version"] = "2"
        self.reply(enabled=True)
        self.backend.diagnostic.return_value["webview"]["origin"] = "http://localhost"
        with self.assertRaisesRegex(CaptureError, "app-origin-mismatch"):
            self.backend.preflight()
        self.backend.diagnostic.return_value["webview"]["origin"] = "pivan://localhost"
        app["bundle"] = "com.other.app"
        with self.assertRaisesRegex(CaptureError, "unsupported-target-bundle"):
            self.backend.preflight()
        app["bundle"] = "com.pivan.app"
        safari["version"] = "unsupported"
        with self.assertRaisesRegex(CaptureError, "unvalidated-native-tool-version"):
            self.backend.preflight()
        self.backend.tree.assert_not_called()

    def test_observation_refuses_changed_native_public_birth(self):
        self.backend.app = {"pid": 123, "birth": "1:2", "processIdentity": "123:456",
                            "bundle": "com.pivan.app", "executable": "/fixture/Pivan"}
        self.backend.safari = {"pid": 99, "birth": "1:1", "processIdentity": "99:400",
                               "bundle": "com.apple.Safari", "executable": "/fixture/Safari"}
        self.backend.call = mock.Mock(return_value={**self.backend.app, "processIdentity": "123:999"})
        self.backend.diagnostic = mock.Mock()
        with self.assertRaisesRegex(CaptureError, "native-process-changed"):
            self.backend.observation()
        self.backend.diagnostic.assert_not_called()


class Cli(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.script = Path(__file__).resolve().parents[1] / "web_inspector_cli.py"

    def invoke(self, *args):
        return subprocess.run([sys.executable, str(self.script), *map(str, args)],
                              text=True, capture_output=True, timeout=10)

    def test_status_and_cancel_are_private_receipt_operations(self):
        store = RunStore(self.root / "run with spaces")
        store.manifest({"schemaVersion": "pivan.web-inspector-run.v1", "outcome": "running", "checkpoints": []})
        status = self.invoke("status", store.path)
        self.assertEqual(0, status.returncode)
        self.assertEqual("running", json.loads(status.stdout)["outcome"])
        cancelled = self.invoke("cancel", store.path)
        self.assertEqual(0, cancelled.returncode)
        self.assertTrue(json.loads(cancelled.stdout)["cancellationRequested"])
        self.assertTrue((store.path / "cancel.request").is_file())
        self.assertEqual(0o600, (store.path / "cancel.request").stat().st_mode & 0o777)

    def test_status_summary_allows_only_bounded_numeric_deltas(self):
        store = RunStore(self.root / "run")
        manifest = {"schemaVersion": "pivan.web-inspector-run.v1", "outcome": "succeeded", "checkpoints": [],
                    "analysisSummary": {"shallowJsByteDeltas": {"AB": 1, "BC": -2, "AC": -1,
                                                                  "extra": "PRIVATE_SENTINEL"}}}
        store.manifest(manifest)
        result = self.invoke("status", store.path)
        self.assertEqual({"AB": 1, "BC": -2, "AC": -1}, json.loads(result.stdout)["shallowJsByteDeltas"])
        self.assertNotIn("PRIVATE", result.stdout)
        manifest["analysisSummary"]["shallowJsByteDeltas"]["AB"] = 2**128
        store.manifest(manifest)
        self.assertNotIn("shallowJsByteDeltas", json.loads(self.invoke("status", store.path).stdout))
        manifest["analysisSummary"] = None
        store.manifest(manifest)
        self.assertEqual(5, self.invoke("status", store.path).returncode)

    def test_memory_cli_analyze_status_and_explicit_mode(self):
        artifact = self.root / "memory.json"
        artifact.write_text(json.dumps(memory_data()))
        analyzed = self.invoke("analyze", artifact, "--mode", "memory")
        self.assertEqual(0, analyzed.returncode)
        value = json.loads(analyzed.stdout)
        self.assertEqual(0, value["nativeSnapshots"])
        self.assertEqual(3, value["memorySummary"]["samples"])
        self.assertEqual("not-proved-by-standalone-file", value["processCohort"])
        self.assertNotIn("PRIVATE", analyzed.stdout)
        self.assertNotEqual(0, self.invoke("analyze", artifact).returncode)
        store = RunStore(self.root / "memory-run")
        store.manifest({"schemaVersion": "pivan.web-inspector-run.v1", "outcome": "succeeded",
                        "captureMode": "memory", "validatedMemoryTimeline": True, "checkpoints": [],
                        "analysisSummary": {"memorySummary": value["memorySummary"]}})
        status = self.invoke("status", store.path)
        self.assertEqual(0, status.returncode)
        self.assertEqual(value["memorySummary"], json.loads(status.stdout)["memorySummary"])
        rejected = self.invoke("capture", "--pid", 123, "--bridge-port", 18635,
                               "--output", self.root / "not-created", "--authorize-capture", "--observe-seconds", 5)
        self.assertEqual("observation-requires-memory-mode", json.loads(rejected.stdout)["error"])
        self.assertFalse((self.root / "not-created").exists())

    def test_explicit_authorization_and_pid_guards_before_run_creation(self):
        output = self.root / "not-created"
        missing = self.invoke("capture", "--pid", "123", "--bridge-port", "18635", "--output", output)
        self.assertEqual(2, missing.returncode)
        bad_pid = self.invoke("capture", "--pid", "1", "--bridge-port", "18635", "--output", output,
                              "--authorize-capture")
        self.assertEqual(4, bad_pid.returncode)
        self.assertEqual("invalid-target", json.loads(bad_pid.stdout)["error"])
        self.assertFalse(output.exists())


def load_tests(loader, tests, pattern):
    # Existing CI/local-full commands name this module. Keep the new contracts
    # enrolled there; discovery already selects the separate file itself.
    if pattern is None:
        from scripts.tests import test_web_inspector_snapshot
        tests.addTests(loader.loadTestsFromModule(test_web_inspector_snapshot))
    return tests


if __name__ == "__main__":
    unittest.main()
