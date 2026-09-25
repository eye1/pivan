"""Capture policy and wire-independent validation."""
from __future__ import annotations

from dataclasses import dataclass
import math
import re


EXIT = {"unsupported": 2, "permission": 3, "identity": 4, "partial": 5,
        "cancelled": 6, "cleanup-incomplete": 7, "resource": 8, "busy": 9}


class CaptureError(Exception):
    """Only fixed, content-free codes cross the CLI boundary."""
    def __init__(self, code: str, outcome: str = "partial"):
        super().__init__(code)
        self.code = code
        self.outcome = outcome


@dataclass(frozen=True)
class Limits:
    duration_seconds: float = 120
    interval_seconds: float = 2
    max_snapshots: int = 24
    max_artifact_bytes: int = 128 * 1024 * 1024
    max_total_bytes: int = 384 * 1024 * 1024
    min_free_bytes: int = 2 * 1024 * 1024 * 1024
    min_memory_free_percent: int = 15

    def validate(self):
        values = (self.duration_seconds, self.interval_seconds)
        if not all(math.isfinite(x) for x in values):
            raise CaptureError("invalid-limits", "resource")
        if not 15 <= self.duration_seconds <= 300 or not 0 <= self.interval_seconds <= 30:
            raise CaptureError("invalid-time-limits", "resource")
        if not 3 <= self.max_snapshots <= 64:
            raise CaptureError("invalid-snapshot-limit", "resource")
        if not 1024 <= self.max_artifact_bytes <= 256 * 1024 * 1024:
            raise CaptureError("invalid-artifact-limit", "resource")
        if not self.max_artifact_bytes <= self.max_total_bytes <= 1024 * 1024 * 1024:
            raise CaptureError("invalid-total-limit", "resource")
        if self.min_free_bytes < self.max_total_bytes or not 5 <= self.min_memory_free_percent <= 95:
            raise CaptureError("invalid-resource-reserve", "resource")


def admission(diagnostic: dict, expected_pid: int) -> dict:
    """A footprint observation is useful only with verified, available attribution."""
    try:
        if diagnostic["schemaVersion"] != "pivan.memory-diagnostic.v2":
            raise CaptureError("unsupported-memory-export", "unsupported")
        identity, memory, webview = (diagnostic[k] for k in ("identity", "memory", "webview"))
        if identity["pid"] != expected_pid or not webview["pivanIdentifiable"]:
            raise CaptureError("wrong-target", "identity")
        if identity["packageName"] != "pivan" or identity["buildMode"] not in ("production", "development"):
            raise CaptureError("wrong-app", "identity")
        if memory["attributionStatus"] != "verified" or memory["footprintStatus"] != "available":
            raise CaptureError("unverified-footprint", "identity")
        cohort = memory["processes"]["webContent"]
        if len(cohort) != 1 or memory["webContentCount"] != 1 or not isinstance(cohort[0]["processIdentity"], str):
            raise CaptureError("ambiguous-webcontent", "identity")
        if not re.fullmatch(r"[1-9][0-9]*:[0-9]+", cohort[0]["processIdentity"]):
            raise CaptureError("invalid-webcontent-identity", "identity")
        app_identity = memory["appIdentity"]
        if not isinstance(app_identity, str) or not re.fullmatch(str(expected_pid) + r":[0-9]+", app_identity):
            raise CaptureError("missing-app-birth", "identity")
        if not all(type(memory[k]) is int and memory[k] >= 0 for k in ("footprintTotalKb", "measuredAtMs")):
            raise CaptureError("invalid-footprint-observation", "identity")
        return {"pid": expected_pid, "appIdentity": app_identity,
                "webContentIdentities": [cohort[0]["processIdentity"]],
                "buildMode": identity["buildMode"], "appVersion": identity["version"],
                "sourceSha": identity["commitSha"], "origin": webview["origin"],
                "primaryAppAndWebContentFootprintKb": memory["footprintTotalKb"],
                "measuredAtMs": memory["measuredAtMs"], "footprintAgeMs": memory.get("footprintAgeMs"),
                "sampleId": memory.get("sampleId"), "appFootprintKb": memory.get("appFootprintKb"),
                "webContentFootprintKb": memory.get("webContentFootprint", {}).get("totalKb"),
                "helperFootprints": {"gpuKb": memory.get("webKitGpuFootprint", {}).get("totalKb"),
                                     "networkingKb": memory.get("webKitNetworkingFootprint", {}).get("totalKb")},
                "helperStatus": memory.get("diagnosticFootprintStatus", "unavailable"),
                "footprintCaveat": "Primary samples may be cached for 30s; repeated sampleId is not a new measurement."}
    except (KeyError, TypeError, ValueError) as error:
        raise CaptureError("invalid-memory-export", "identity") from error


def same_cohort(before: dict, after: dict):
    for key in ("pid", "appIdentity", "webContentIdentities", "buildMode", "sourceSha", "origin"):
        if before.get(key) != after.get(key):
            raise CaptureError("target-or-cohort-changed", "identity")
