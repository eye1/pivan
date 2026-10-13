"""A bounded checkpoint lifecycle; no platform-specific UI knowledge."""
from __future__ import annotations

from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
import shutil
import time

from .artifacts import compare, validate_export
from .memory_timeline import validate_memory_timeline
from .snapshot_export import inspect_export
from .model import CaptureError, Limits
from .storage import RunStore, capture_lock


def now():
    return datetime.now(timezone.utc).isoformat()


class Capture:
    def __init__(self, backend, output: Path, limits: Limits, revoke=True, clock=time.monotonic, sleep=time.sleep,
                 mode="heaps", observe_seconds=15):
        limits.validate()
        if mode not in ("heaps", "memory", "snapshot"):
            raise CaptureError("unsupported-capture-mode", "unsupported")
        if mode == "memory" and (type(observe_seconds) not in (int, float)
                or not 1 <= observe_seconds <= 60 or observe_seconds >= limits.duration_seconds):
            raise CaptureError("invalid-observation-duration", "resource")
        self.mode, self.observe_seconds = mode, observe_seconds
        self.backend, self.limits, self.revoke = backend, limits, revoke
        self.clock, self.sleep = clock, sleep
        self.store = RunStore(output)
        self.started = clock()
        self.capture_started = None
        self.cancel_requested = False
        self.artifacts = []
        self.active_file = None
        self.pressure_checked = float("-inf")
        self.manifest = {"schemaVersion": "pivan.web-inspector-run.v1", "createdAt": now(),
                         "outcome": "running", "stage": "preflight", "events": [],
                         "limits": asdict(limits), "checkpoints": [], "explicitSnapshotAttempts": 0,
                         "workload": "observation-only; no app/session mutations or injected scripts",
                         "forcedGC": False, "continuousAllocationHistory": False,
                         "rawArtifactsLocalOnly": True, "cleanup": None, "captureMode": mode}
        if mode == "snapshot":
            self.manifest["automaticAllocationTrackingRequested"] = False
            self.manifest["validatedSnapshotExportMetadata"] = False
            self.manifest["fullHeapGraphValidated"] = False
        if mode == "memory":
            self.manifest["observationSeconds"] = observe_seconds
            self.manifest["validatedMemoryTimeline"] = False
        self.backend.guard = self.guard
        self.persist()

    def persist(self, required=True):
        try:
            self.store.manifest(self.manifest)
        except (OSError, ValueError, TypeError, CaptureError) as error:
            self.manifest["receiptWriteFailed"] = True
            if required:
                raise CaptureError("manifest-write-failed") from error

    def event(self, stage, required=True):
        self.manifest["stage"] = stage
        self.manifest["events"].append({"stage": stage, "at": now(), "elapsedSeconds": round(self.clock() - self.started, 3)})
        self.persist(required)

    def guard(self):
        if self.cancel_requested or self.store.cancelled():
            raise CaptureError("capture-cancelled", "cancelled")
        if self.capture_started is not None and self.clock() - self.capture_started > self.limits.duration_seconds:
            raise CaptureError("duration-budget-exceeded", "resource")
        if shutil.disk_usage(self.store.path).free < self.limits.min_free_bytes:
            raise CaptureError("disk-reserve-exceeded", "resource")
        total = sum(x["bytes"] for x in self.artifacts)
        if self.active_file and self.active_file.exists():
            size = self.active_file.stat().st_size
            if size > self.limits.max_artifact_bytes:
                raise CaptureError("artifact-budget-exceeded", "resource")
            total += size
        if total > self.limits.max_total_bytes:
            raise CaptureError("total-output-budget-exceeded", "resource")
        if self.clock() - self.pressure_checked >= 1:
            self.pressure_checked = self.clock()
            if self.backend.memory_free_percent() < self.limits.min_memory_free_percent:
                raise CaptureError("memory-pressure-admission-failed", "resource")

    def observe(self, name):
        diagnostic, identity = self.backend.observation()
        self.store.write(name + "-memory.json", diagnostic)
        self.manifest.setdefault("footprints", []).append({"checkpoint": name, **identity})
        return identity

    def idle(self, seconds=None):
        end = self.clock() + (self.limits.interval_seconds if seconds is None else seconds)
        while self.clock() < end:
            self.guard()
            self.sleep(min(0.1, max(0, end - self.clock())))

    def exported(self, path):
        self.guard()
        return path.is_file() and not path.is_symlink() and path.stat().st_size > 0

    def checkpoint(self, label, previous):
        self.guard()
        self.observe(label + "-before")
        self.event(label + "-recording")
        self.backend.start()
        self.backend.recording(True)
        self.idle()
        self.guard()
        self.manifest["explicitSnapshotAttempts"] += 1
        self.event(label + "-snapshot-requested")
        self.backend.snapshot()
        self.idle()
        self.backend.stop()
        self.backend.recording(False)
        self.event(label + "-exporting")
        self.active_file = self.store.export_path(label)
        self.backend.export(self.active_file, self.exported)
        export = validate_export(self.active_file, self.limits)
        self.guard()
        self.active_file = None
        meta = export.metadata
        if len(meta["discontinuities"]) != len(previous):
            raise CaptureError("unexpected-recording-discontinuities")
        if previous:
            prior = previous[-1]
            if meta["recordingStart"] != prior.metadata["recordingStart"]:
                raise CaptureError("recording-replaced", "identity")
            if export.latest.metadata["timestamp"] <= prior.metadata["recordingEnd"]:
                raise CaptureError("checkpoint-snapshot-not-new")
            current = {n["snapshotId"]: n["sha256"] for n in meta["snapshots"]}
            if any(current.get(n["snapshotId"]) != n["sha256"] for n in prior.metadata["snapshots"]):
                raise CaptureError("prior-snapshots-replaced", "identity")
            compare(prior.latest, export.latest)  # Reject native node-ID reuse across resumes.
        self.artifacts.append(meta)
        self.manifest["artifacts"] = self.artifacts
        self.observe(label + "-after")
        self.manifest["checkpoints"].append({"label": label, **export.latest.metadata,
            "selection": "newest completed graph in stopped export; may be an automatic stop snapshot",
            "explicitCameraToSnapshotCorrelation": "not-claimed"})
        self.event(label + "-validated")
        return export

    def memory_timeline(self):
        self.observe("memory-before")
        self.event("memory-recording")
        self.backend.start()
        self.backend.recording(True)
        self.idle(self.observe_seconds)
        self.observe("memory-after-observation")
        self.guard()
        self.backend.stop()
        self.backend.recording(False)
        self.event("memory-exporting")
        self.active_file = self.store.export_path("memory")
        self.backend.export(self.active_file, self.exported)
        export = validate_memory_timeline(self.active_file, self.limits)
        self.guard()
        self.active_file = None
        self.artifacts.append(export.metadata)
        self.manifest["artifacts"] = self.artifacts
        self.observe("memory-after-export")
        report = {"schemaVersion": "pivan.web-inspector-memory-analysis.v1",
                  "memorySummary": export.summary, "recordingGaps": [],
                  "footprintObservations": self.manifest["footprints"],
                  "distinctPrimaryFootprintSamples": len({x["sampleId"] for x in self.manifest["footprints"]
                      if x.get("sampleId") is not None})}
        self.store.write("analysis.json", report)
        self.manifest["analysisSummary"] = {"memorySummary": export.summary,
            "recordingGapCount": 0, "distinctPrimaryFootprintSamples": report["distinctPrimaryFootprintSamples"]}
        self.manifest["validatedMemoryTimeline"] = True
        self.event("memory-validated")

    def snapshot_export(self):
        self.guard()
        self.observe("snapshot-before")
        self.backend.recording(False)
        self.manifest["explicitSnapshotAttempts"] += 1
        self.event("snapshot-requested")
        self.backend.snapshot_inactive()
        self.guard()
        self.backend.recording(False)
        self.event("snapshot-exporting")
        self.active_file = self.store.export_path("snapshot")
        self.backend.export(self.active_file, self.exported)
        meta = inspect_export(self.active_file, self.limits, self.guard)
        self.guard()
        self.backend.recording(False)
        self.active_file = None
        self.artifacts.append(meta)
        self.manifest["artifacts"] = self.artifacts
        self.observe("snapshot-after")
        self.store.write("analysis.json", {"schemaVersion": "pivan.web-inspector-snapshot-export.v1",
            "exportMetadata": meta, "footprintObservations": self.manifest["footprints"],
            "partialReferenceAnalysis": "separate bounded offline consumer; not performed by capture"})
        self.manifest["validatedSnapshotExportMetadata"] = True
        self.event("snapshot-metadata-inspected")

    def heap_checkpoints(self):
        exports = []
        for label in ("A", "B", "C"):
            exports.append(self.checkpoint(label, exports))
        report = {"schemaVersion": "pivan.web-inspector-analysis.v1",
                  "AB": compare(exports[0].latest, exports[1].latest),
                  "BC": compare(exports[1].latest, exports[2].latest),
                  "AC": compare(exports[0].latest, exports[2].latest),
                  "recordingGaps": exports[-1].metadata["discontinuities"],
                  "footprintObservations": self.manifest["footprints"],
                  "distinctPrimaryFootprintSamples": len({x["sampleId"] for x in self.manifest["footprints"]
                      if x.get("sampleId") is not None})}
        self.store.write("analysis.json", report)
        self.manifest["analysisSummary"] = {
            "shallowJsByteDeltas": {key: report[key]["shallowBytesDelta"] for key in ("AB", "BC", "AC")},
            "recordingGapCount": len(report["recordingGaps"]),
            "distinctPrimaryFootprintSamples": report["distinctPrimaryFootprintSamples"]}

    def run(self):
        cleanup_allowed = False
        try:
            preflight = self.backend.preflight()
            self.store.write("pre-attachment-memory.json", preflight.pop("diagnostic"))
            self.manifest["admission"] = preflight
            self.persist()
            with capture_lock(self.backend.state_root, preflight["nativeSafari"]["pid"]):
                # Compilation/permission checks have a separate bounded native timeout.
                self.started = self.clock()
                self.capture_started = self.started
                self.guard()
                cleanup_allowed = True
                try:
                    self.event("attaching")
                    self.backend.attach()
                    self.manifest["configuration"] = (self.backend.configure(memory_only=True)
                        if self.mode == "memory" else self.backend.configure())
                    self.observe("attached")
                    if self.mode == "memory":
                        self.memory_timeline()
                    elif self.mode == "snapshot":
                        self.snapshot_export()
                    else:
                        self.heap_checkpoints()
                    self.manifest["outcome"] = "succeeded"
                finally:
                    self.manifest["lastCaptureStage"] = self.manifest["stage"]
                    self.event("cleanup", required=False)
                    try:
                        self.manifest["cleanup"] = self.backend.cleanup(self.revoke)
                    except Exception:
                        self.manifest["cleanup"] = {"recordingStopped": False, "detached": False,
                            "revocationRequested": self.revoke, "revoked": False,
                            "errors": ["unexpected-cleanup-failure"]}
                    self.persist(required=False)
        except CaptureError as error:
            self.manifest.update(outcome=error.outcome, error=error.code)
        except OSError:
            self.manifest.update(outcome="partial", error="artifact-write-failed")
        except (KeyboardInterrupt, SystemExit):
            self.manifest.update(outcome="cancelled", error="capture-interrupted")
        except Exception:
            # Never print native graph strings, bridge payloads or arbitrary exception messages.
            self.manifest.update(outcome="partial", error="unexpected-controller-failure")
        finally:
            cleanup = self.manifest["cleanup"]
            if cleanup_allowed and (not cleanup or not cleanup.get("recordingStopped") or
                                    not cleanup.get("configurationRestored", True) or
                                    not cleanup.get("detached") or (cleanup.get("revocationRequested") and not cleanup.get("revoked"))):
                self.manifest["captureOutcome"] = self.manifest["outcome"]
                self.manifest["outcome"] = "cleanup-incomplete"
            self.manifest["finishedAt"] = now()
            self.event("finished", required=False)
            if self.manifest.get("receiptWriteFailed") and self.manifest["outcome"] == "succeeded":
                self.manifest.update(outcome="partial", error="manifest-write-failed")
                self.persist(required=False)
        return self.manifest
