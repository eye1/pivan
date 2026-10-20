"""The single proved English Safari AX route. Effects never enable inspection."""
from __future__ import annotations

import hashlib
import http.client
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

from .model import CaptureError, admission, same_cohort
from .storage import private_directory

INSTRUMENTS = ("Memory", "JavaScript Allocations", "Screenshots", "Network Requests", "Layout & Rendering",
               "Media & Animations", "JavaScript & Events", "CPU")


def rows(node):
    yield node
    for child in node.get("children", []):
        yield from rows(child)


def select(tree, **fields):
    found = [node for node in rows(tree) if all(node.get(k) == v for k, v in fields.items())]
    if len(found) != 1:
        raise CaptureError("native-control-not-unique", "unsupported")
    return found[0]


def _matches_control(node, label, role="AXButton"):
    if node.get("AXRole") != role:
        return False
    labels = (node.get("AXTitle", ""), node.get("AXDescription", ""))
    if label in ("Start recording", "Stop recording"):
        return any(text.startswith(label + " (Space)") for text in labels)
    return label in labels


def control(tree, label, role="AXButton"):
    found = [node for node in rows(tree) if _matches_control(node, label, role)]
    if len(found) != 1:
        raise CaptureError("native-control-not-unique", "unsupported")
    return found[0]


class Safari:
    def __init__(self, pid: int, port: int, state_root: Path, allow_development=False):
        self.pid, self.port, self.state_root = pid, port, state_root
        self.allow_development = allow_development
        self.previous_instruments = None
        self.previous_auto_stop = None
        self.native = None
        self.app = self.safari = self.baseline = None
        self.inspector = None
        self.inspector_candidates = set()
        self.owned_inspector = False
        self.attach_attempted = False
        self.owned_sheet = False
        self.stop_requested = False
        self.guard = lambda: None
        self.cleanup_deadline = None
        self.sleep = time.sleep

    def compile(self):
        if platform.system() != "Darwin":
            raise CaptureError("macos-required", "unsupported")
        self.guard()  # Resource/cancellation admission precedes a cold compiler invocation.
        root = private_directory(self.state_root)
        source = Path(__file__).with_name("safari_ax.m")
        digest = hashlib.sha256(source.read_bytes()).hexdigest()[:20]
        self.native = root / ("safari-ax-" + digest)
        if self.native.exists():
            if self.native.is_symlink() or self.native.stat().st_uid != os.getuid():
                raise CaptureError("unsafe-native-helper")
            return
        fd, temporary = tempfile.mkstemp(prefix=".native-", dir=root)
        os.close(fd)
        try:
            with (root / "compile.log").open("wb") as log:
                result = subprocess.run(["/usr/bin/xcrun", "clang", "-fobjc-arc", "-Wall", "-Wextra", "-Werror",
                    "-framework", "AppKit", "-framework", "ApplicationServices", str(source), "-o", temporary],
                    stdout=log, stderr=log, timeout=60, check=False)
            if result.returncode:
                raise CaptureError("native-compiler-unavailable", "unsupported")
            os.chmod(temporary, 0o700)
            os.replace(temporary, self.native)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise CaptureError("native-compiler-unavailable", "unsupported") from error
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)

    def call(self, operation, target=None, **arguments):
        request = {"operation": operation, **(target or {}), **arguments}
        timeout = 15
        if self.cleanup_deadline is not None:
            timeout = min(timeout, self.cleanup_deadline - time.monotonic())
            if timeout <= 0:
                raise CaptureError("cleanup-deadline-exceeded", "cleanup-incomplete")
        try:
            result = subprocess.run([str(self.native)], input=json.dumps(request), text=True,
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout)
            if len(result.stdout) > 8 * 1024 * 1024:
                raise CaptureError("native-response-budget", "resource")
            value = json.loads(result.stdout)
            if value.get("error"):
                code = value["error"]
                outcome = ("permission" if "permission" in code else "identity"
                           if "identity" in code or code.startswith("process-") else "partial")
                raise CaptureError(code, outcome)
            if result.returncode:
                raise CaptureError("native-helper-failed")
            return value
        except (OSError, ValueError, subprocess.TimeoutExpired) as error:
            raise CaptureError("native-operation-unacknowledged") from error

    def diagnostic(self):
        body = json.dumps({"type": "memory-diagnostic-export", "responseTimeoutMs": 20000, "limit": 15}).encode()
        # A fixed loopback connection has no proxy, cookie jar or redirect handler.
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=22)
        try:
            connection.request("POST", "/command", body, {"Content-Type": "application/json"})
            response = connection.getresponse()
            if response.status != 200:
                raise CaptureError("memory-diagnostic-unavailable", "identity")
            content = response.read(2 * 1024 * 1024 + 1)
            if len(content) > 2 * 1024 * 1024:
                raise CaptureError("diagnostic-response-budget", "resource")
            return json.loads(content)["result"]["export"]
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as error:
            raise CaptureError("memory-diagnostic-unavailable", "identity") from error
        finally:
            connection.close()

    def inspection(self, revoke=False):
        """Native truth, independent of About/DOM. Never enables or toggles."""
        self.guard()
        command = "web-inspector-revoke" if revoke else "web-inspector-status"
        body = json.dumps({"type": command, "expectedAppIdentity": self.baseline["appIdentity"]}).encode()
        timeout = 7
        if self.cleanup_deadline is not None:
            timeout = min(timeout, self.cleanup_deadline - time.monotonic())
            if timeout <= 0:
                raise CaptureError("cleanup-deadline-exceeded", "cleanup-incomplete")
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        try:
            connection.request("POST", "/command", body, {"Content-Type": "application/json"})
            response = connection.getresponse()
            if response.status in (403, 404):
                raise CaptureError("native-inspection-api-unavailable", "unsupported")
            if response.status == 409:
                raise CaptureError("native-inspection-process-changed", "identity")
            if response.status != 200:
                raise CaptureError("native-inspection-unacknowledged")
            content = response.read(8193)
            if len(content) > 8192:
                raise CaptureError("native-inspection-response-budget", "resource")
            envelope = json.loads(content)
            snapshot = envelope["result"]["inspection"]
            status = snapshot["status"]
            if (envelope.get("ok") is not True or envelope.get("accepted") != command or
                    envelope["result"].get("ok") is not True or
                    set(snapshot) != {"schemaVersion", "appIdentity", "status"} or
                    snapshot["schemaVersion"] != "pivan.web-inspector-status.v1" or
                    set(status) != {"available", "enabled", "reason"} or
                    type(status["available"]) is not bool or type(status["enabled"]) is not bool):
                raise CaptureError("native-inspection-invalid-response")
            if snapshot["appIdentity"] != self.baseline["appIdentity"]:
                raise CaptureError("native-inspection-process-changed", "identity")
            if not status["available"]:
                raise CaptureError("native-inspection-unavailable", "unsupported")
            if status["reason"] is not None:
                raise CaptureError("native-inspection-invalid-response")
            if revoke and status["enabled"]:
                raise CaptureError("native-inspection-revocation-unacknowledged")
            return status["enabled"]
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as error:
            raise CaptureError("native-inspection-unacknowledged") from error
        finally:
            connection.close()

    def preflight(self):
        self.compile()
        probe = self.call("probe")
        if not probe["accessibility"] or not probe["postEvents"]:
            raise CaptureError("accessibility-and-post-events-required", "permission")
        if len(probe["safari"]) != 1:
            raise CaptureError("one-running-safari-required", "unsupported")
        self.safari = probe["safari"][0]
        self.app = self.call("identity", pid=self.pid)
        diagnostic = self.diagnostic()
        self.baseline = admission(diagnostic, self.pid)
        if self.app.get("processIdentity") != self.baseline["appIdentity"]:
            raise CaptureError("native-process-changed", "identity")
        origin = urlsplit(self.baseline["origin"])
        if origin.username or origin.password or origin.hostname not in ("localhost", "pivan.localhost"):
            raise CaptureError("unsupported-webview-origin", "identity")
        development = self.baseline["buildMode"] == "development"
        if development:
            if not self.allow_development:
                raise CaptureError("development-capture-requires-opt-in", "unsupported")
            instance = diagnostic["identity"].get("devInstanceId", "")
            if (not re.fullmatch(r"[A-Za-z0-9]{1,64}", instance) or origin.scheme != "http"
                    or str(origin.port) != str(diagnostic["identity"].get("devPort"))
                    or str(self.port) != str(diagnostic["identity"].get("bridgePort"))):
                raise CaptureError("development-instance-mismatch", "identity")
        else:
            # NSBundle version describes files on disk, which an updater can replace
            # while the admitted older process keeps running. PID/start plus native
            # status bind the live target; keep both versions as separate provenance.
            if origin.scheme != "pivan":
                raise CaptureError("app-origin-mismatch", "identity")
        if not self.app["bundle"] and development and self.app["executable"].endswith("/src-tauri/target/debug/Pivan"):
            self.app["allowUnbundledDevelopment"] = True
        elif not (self.app["bundle"] == "com.pivan.app" or self.app["bundle"].startswith("com.pivan.app.")):
            raise CaptureError("unsupported-target-bundle", "identity")
        self.page_labels = {host + suffix for host in (origin.hostname, origin.netloc) for suffix in ("", " — ")}
        if self.safari["version"] != "26.6.2" or "26.6.2" not in probe["macOS"]:
            raise CaptureError("unvalidated-native-tool-version", "unsupported")
        if not self.inspection():
            raise CaptureError("native-inspection-not-enabled", "permission")
        return {"diagnostic": diagnostic, "identity": self.baseline, "nativeApp": self.app,
                "nativeSafari": self.safari, "macOS": probe["macOS"]}

    def observation(self):
        for expected in (self.app, self.safari):
            actual = self.call("identity", pid=expected["pid"])
            if any(actual[k] != expected[k] for k in ("pid", "birth", "processIdentity", "bundle", "executable")):
                raise CaptureError("native-process-changed", "identity")
        diagnostic = self.diagnostic()
        current = admission(diagnostic, self.pid)
        same_cohort(self.baseline, current)
        return diagnostic, current

    def tree(self, target=None, scope="window", name=None):
        value = self.call("tree", target or self.safari, scope=scope, name=name or self.inspector)["tree"]
        if any(n.get("truncated") for n in rows(value)):
            raise CaptureError("native-tree-budget", "resource")
        return value

    def action(self, node, action="press", target=None, scope="window", name=None, **arguments):
        self.guard()
        path = [int(x) for x in node["path"].split("/") if x]
        return self.call("action", target or self.safari, scope=scope, name=name or self.inspector,
                         path=path, expected={k: node.get(k, "") for k in
                         ("AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXIdentifier")},
                         action=action, **arguments)

    def wait(self, predicate, seconds=8, *, timeout_code="native-acknowledgment-timeout"):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            self.guard()
            value = predicate()
            # Native observation may block: a late acknowledgment must not evade
            # cancellation, the overall capture budget or this phase's deadline.
            self.guard()
            if time.monotonic() >= end:
                break
            if value:
                return value
            self.sleep(0.15)
        raise CaptureError(timeout_code)

    def windows(self):
        return self.call("windows", self.safari)["titles"]

    def attach(self):
        if self.windows():
            raise CaptureError("existing-inspector-session", "busy")
        menu = self.tree(self.safari, "menu", "Develop")
        self.action(menu, "frontmost", target=self.safari, scope="menu", name="Develop")
        self.action(menu, target=self.safari, scope="menu", name="Develop")
        menu = self.tree(self.safari, "menu", "Develop")
        hosts = [n for n in rows(menu) if n.get("AXRole") == "AXMenuItem"
                 and "\nmacOS " in n.get("AXTitle", "")]
        if len(hosts) != 1 or not hosts[0]["AXTitle"].endswith("\nmacOS 26.6.2"):
            raise CaptureError("local-host-not-unique", "identity")
        self.action(hosts[0], target=self.safari, scope="menu", name="Develop")
        menu = self.tree(self.safari, "menu", "Develop")
        host = select(menu, AXRole="AXMenuItem", AXTitle=hosts[0]["AXTitle"])
        items = host.get("children", [{}])[0].get("children", [])
        headers = [i for i, n in enumerate(items) if n.get("AXTitle") == self.app["name"]]
        if len(headers) != 1:
            raise CaptureError("inspectable-app-not-unique", "identity")
        index = headers[0] + 1
        if index >= len(items):
            raise CaptureError("inspectable-page-missing", "identity")
        candidate = items[index]
        if candidate.get("AXIdentifier") != "inspectDebuggable:" or not candidate.get("AXEnabled"):
            raise CaptureError("inspectable-page-missing", "identity")
        if index + 1 < len(items) and items[index + 1].get("AXIdentifier") == "inspectDebuggable:":
            raise CaptureError("inspectable-target-not-unique", "identity")
        if candidate.get("AXTitle") not in self.page_labels:
            raise CaptureError("unsupported-page-label", "identity")
        expected = "Web Inspector — " + self.app["name"] + " — " + candidate["AXTitle"]
        self.inspector = expected
        self.inspector_candidates = {expected, expected.removesuffix(" — "), expected.removesuffix(" — ") + " — "}
        self.attach_attempted = True
        self.action(candidate, target=self.safari, scope="menu", name="Develop")
        def attached_window():
            windows = self.windows()
            return windows[0] if len(windows) == 1 and windows[0] in self.inspector_candidates else None
        self.inspector = self.wait(attached_window)
        self.owned_inspector = True
        self.wait(lambda: any(n.get("AXRole") == "AXRadioButton" and n.get("AXTitle") == "Timelines"
                              for n in rows(self.tree())))

    def button(self, description, action="press"):
        node = control(self.tree(), description)
        self.action(node, action)

    def edit_configuration(self):
        tree = self.tree()
        if not any(n.get("AXTitle") == "Save configuration" for n in rows(tree)):
            self.action(control(tree, "Edit configuration", "AXCheckBox"))
            self.wait(lambda: any(n.get("AXTitle") == "Save configuration" for n in rows(self.tree())))
        return self.tree()

    @staticmethod
    def instruments(tree):
        result = {}
        for name in INSTRUMENTS:
            value = select(control(tree, name, "AXRow"), AXRole="AXCheckBox").get("AXValue")
            if value not in (0, 1):
                raise CaptureError("instrument-state-unavailable")
            result[name] = bool(value)
        return result

    def apply_instruments(self, desired):
        self.edit_configuration()
        for name, enabled in desired.items():
            checkbox = select(control(self.tree(), name, "AXRow"), AXRole="AXCheckBox")
            if bool(checkbox.get("AXValue")) != enabled:
                self.action(checkbox, expectedRow=name)
                self.wait(lambda: self.instruments(self.tree())[name] == enabled)
        if self.instruments(self.tree()) != desired:
            raise CaptureError("instrument-readback-mismatch")
        self.action(control(self.tree(), "Save configuration", "AXCheckBox"))
        self.wait(lambda: any(n.get("AXTitle") == "Edit configuration" for n in rows(self.tree())))

    def configure(self, memory_only=False):
        timelines = control(self.tree(), "Timelines", "AXRadioButton")
        if not timelines.get("AXValue"):
            self.action(timelines)
        self.previous_instruments = self.instruments(self.edit_configuration())
        selected = ("Memory",) if memory_only else ("Memory", "JavaScript Allocations")
        desired = {name: name in selected for name in INSTRUMENTS}
        self.apply_instruments(desired)
        tree = self.tree()
        for title in selected:
            control(tree, title, "AXRow")
        self.action(control(tree, selected[-1], "AXRow"))
        auto_stop = control(self.tree(), "Stop recording once page loads", "AXCheckBox")
        self.previous_auto_stop = bool(auto_stop.get("AXValue"))
        if self.previous_auto_stop:
            self.action(auto_stop)
        self.wait(lambda: control(self.tree(), "Stop recording once page loads", "AXCheckBox").get("AXValue") == 0)
        self.recording(False)
        return {"before": self.previous_instruments, "during": desired,
                "autoStopBefore": self.previous_auto_stop, "autoStopDuring": False}

    def _recording_control(self, expected=None):
        controls = []
        for node in rows(self.tree()):
            if not node.get("AXEnabled"):
                continue
            states = [state for state, label in ((False, "Start recording"), (True, "Stop recording"))
                      if _matches_control(node, label)]
            if len(states) > 1:
                raise CaptureError("recording-control-not-unique")
            if states:
                controls.append((node, states[0]))
        if len(controls) > 1:
            raise CaptureError("recording-control-not-unique")
        if not controls or (expected is not None and controls[0][1] != expected):
            return None
        return controls[0][0]

    def recording(self, expected=True):
        if self._recording_control(expected) is None:
            raise CaptureError("recording-state-unacknowledged")

    def start(self):
        self.recording(False)
        self.button("Start recording")
        self.wait(lambda: self._recording_control(True))

    def snapshot(self):
        self.recording(True)
        self.button("Take snapshot")  # Exactly once. Exported graph, not AXPress, is the acknowledgment.

    def _completed_snapshot_row(self):
        return any(node.get("AXRole") in ("AXStaticText", "AXCell") and
                   any(isinstance(node.get(key), str) and
                       re.fullmatch(r"Page Snapshot [1-9][0-9]{0,19}", node[key])
                       for key in ("AXValue", "AXTitle", "AXDescription"))
                   for node in rows(self.tree()))

    def snapshot_inactive(self):
        self.recording(False)
        if self._completed_snapshot_row():
            raise CaptureError("preexisting-snapshot-row", "identity")
        self.button("Take snapshot")  # One public camera, no Start/Stop/tracking.
        # Heap completion is asynchronous work, not an ordinary UI acknowledgment.
        # Observe longer without another camera request; the capture guard still
        # enforces its unchanged overall duration/resource/cancellation budgets.
        self.wait(self._completed_snapshot_row, seconds=60,
                  timeout_code="inactive-snapshot-completion-timeout")
        # This Inspector refreshes timeline Export on attachment/capturing-state
        # changes, not inactive heap-record addition. Reattach through public tabs;
        # never start a recording just to make Export available.
        self.action(control(self.tree(), "Elements", "AXRadioButton"))
        self.action(control(self.tree(), "Timelines", "AXRadioButton"))
        self.wait(lambda: control(self.tree(), "Export").get("AXEnabled"),
                  timeout_code="inactive-snapshot-export-readiness-timeout")
        self.recording(False)  # Export readiness is not evidence of inactivity.

    def stop(self):
        if not self.stop_requested:
            node = self.wait(lambda: self._recording_control())
            if _matches_control(node, "Stop recording"):
                # The same UI button toggles Start/Stop. An uncertain Stop must
                # never be re-pressed during cleanup and accidentally restart it.
                self.stop_requested = True
                self.action(node)
        self.wait(lambda: self._recording_control(False))
        self.stop_requested = False

    def export(self, path, check_file):
        if path.exists() or path.is_symlink():
            raise CaptureError("export-destination-exists")
        self.button("Export")
        self.owned_sheet = True
        self.wait(lambda: any(n.get("AXIdentifier") == "save-panel" for n in rows(self.tree())))
        root = self.tree()
        self.action(root, "frontmost")
        self.action(root, "raise")
        sheet = select(self.tree(), AXRole="AXSheet", AXIdentifier="save-panel")
        self.action(sheet, "go-to-folder")
        self.wait(lambda: any(n.get("AXIdentifier") == "GoToWindow" for n in rows(self.tree())))
        sheet = select(self.tree(), AXRole="AXSheet", AXIdentifier="GoToWindow")
        self.action(sheet, "type-folder", value=str(path.parent))
        field = select(self.tree(), AXIdentifier="PathTextField", AXRole="AXTextField")
        if field.get("AXValue") != str(path.parent):
            raise CaptureError("save-path-readback-mismatch")
        sheet = select(self.tree(), AXRole="AXSheet", AXIdentifier="GoToWindow")
        self.action(sheet, "confirm-folder")
        self.wait(lambda: not any(n.get("AXIdentifier") == "GoToWindow" for n in rows(self.tree())))
        folder = select(self.tree(), AXIdentifier="where popup", AXRole="AXPopUpButton")
        if folder.get("AXValue") != path.parent.name:
            raise CaptureError("save-directory-unacknowledged")
        self.action(select(self.tree(), AXIdentifier="saveAsNameTextField"), "filename", value=path.name)
        if select(self.tree(), AXIdentifier="saveAsNameTextField").get("AXValue") != path.name:
            raise CaptureError("save-filename-unacknowledged")
        self.action(select(self.tree(), AXIdentifier="OKButton", AXRole="AXButton"))
        self.wait(lambda: check_file(path) and not any(n.get("AXIdentifier") == "save-panel" for n in rows(self.tree())), 15)
        self.owned_sheet = False
        os.chmod(path, 0o600)

    def cleanup(self, revoke):
        previous_guard = self.guard
        self.cleanup_deadline = time.monotonic() + 30
        self.guard = lambda: None  # Cancellation cannot suppress stop/detach attempts.
        result = {"recordingStopped": not self.attach_attempted, "detached": not self.attach_attempted,
                  "revocationRequested": revoke and self.attach_attempted, "revoked": False,
                  "configurationRestored": self.previous_instruments is None, "errors": []}
        try:
            if self.attach_attempted and not self.owned_inspector:
                try:
                    matches = self.inspector_candidates.intersection(self.windows())
                    if len(matches) > 1:
                        raise CaptureError("inspector-not-unique", "identity")
                    self.owned_inspector = bool(matches)
                    if matches:
                        self.inspector = next(iter(matches))
                    if not self.owned_inspector:
                        result["recordingStopped"] = True
                        result["detached"] = True
                except CaptureError as error:
                    result["errors"].append(error.code)
            if self.owned_inspector:
                try:
                    if self.owned_sheet:
                        self.action(select(self.tree(), AXIdentifier="CancelButton", AXRole="AXButton"))
                        self.owned_sheet = False
                    self.stop()
                    result["recordingStopped"] = True
                except CaptureError as error:
                    result["errors"].append(error.code)
            if self.owned_inspector and self.previous_instruments is not None and result["recordingStopped"]:
                try:
                    self.apply_instruments(self.previous_instruments)
                    if self.previous_auto_stop is not None:
                        checkbox = control(self.tree(), "Stop recording once page loads", "AXCheckBox")
                        if bool(checkbox.get("AXValue")) != self.previous_auto_stop:
                            self.action(checkbox)
                        self.wait(lambda: bool(control(self.tree(), "Stop recording once page loads", "AXCheckBox")
                                               .get("AXValue")) == self.previous_auto_stop)
                    result["configurationRestored"] = True
                except CaptureError as error:
                    result["errors"].append(error.code)
            if revoke and self.attach_attempted:
                try:
                    self.inspection(revoke=True)
                    result["revoked"] = True
                except CaptureError as error:
                    result["errors"].append(error.code)
            if self.owned_inspector:
                try:
                    # Native revocation already initiates closure. Do not race it by
                    # querying/pressing a Close control on the disappearing window.
                    if not result["revoked"] and self.inspector in self.windows():
                        try:
                            self.action(select(self.tree(), AXRole="AXButton", AXSubrole="AXCloseButton"))
                        except CaptureError:
                            if self.inspector in self.windows():
                                raise
                    self.wait(lambda: self.inspector not in self.windows())
                    result["detached"] = True
                except CaptureError as error:
                    result["errors"].append(error.code)
        finally:
            self.guard = previous_guard
            self.cleanup_deadline = None
        return result

    @staticmethod
    def memory_free_percent():
        try:
            result = subprocess.run(["/usr/bin/memory_pressure", "-Q"], text=True, capture_output=True,
                                    env={**os.environ, "LC_ALL": "C"}, timeout=5, check=True)
            match = re.search(r"System-wide memory free percentage: (\d+)%", result.stdout)
            if not match:
                raise CaptureError("memory-pressure-unavailable", "resource")
            return int(match[1])
        except (OSError, subprocess.SubprocessError) as error:
            raise CaptureError("memory-pressure-unavailable", "resource") from error
