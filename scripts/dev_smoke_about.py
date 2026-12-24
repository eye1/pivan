"""Disposable launcher About probe and its readiness evidence."""
from __future__ import annotations

import json
import os
import subprocess
import tempfile
import time

ABOUT_FAILURE_LOG = "about-failure.log"
ATTEMPT_TIMEOUT = 15
OUTPUT_LIMIT = 4096


def checked_about(payload: dict, receipt: dict) -> int:
    result = payload.get("result", {})
    about = result.get("about", {})
    expected = {
        "workspaceRoot": receipt["workspace"],
        "devInstanceId": receipt["instance"],
        "devPort": str(receipt["ports"][0]),
        "devBridgePort": str(receipt["ports"][2]),
        "buildMode": "development",
    }
    if payload.get("ok") is not True or result.get("ok") is not True:
        raise ValueError("bridge identity command did not succeed")
    for key, value in expected.items():
        if about.get(key) != value:
            raise ValueError(f"bridge identity mismatch for {key}: expected {value!r}, got {about.get(key)!r}")
    pid = about.get("pid")
    if type(pid) is not int or pid <= 0 or os.getpgid(pid) != os.getpid():
        raise ValueError("ready app PID is not owned by this supervisor")
    return pid


def about_response(port, stdout, stderr, deadline, check_launch):
    command = ["curl", "--disable", "--noproxy", "*", "-sS", "-o", stdout.name, "-w", "%{http_code}",
               "-H", "Content-Type: application/json", "--data-binary", '{"type":"get-about-info"}',
               f"http://127.0.0.1:{port}/command"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=stderr) as probe:
        try:
            while True:
                check_launch()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None, ""
                try:
                    status, _ = probe.communicate(timeout=min(0.1, remaining))
                    return probe.returncode, status.decode("ascii")
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if probe.poll() is None:
                probe.kill()


def record_failure(evidence, attempt, reason, stdout, stderr):
    with (evidence / ABOUT_FAILURE_LOG).open("wb") as log:
        log.write(f"Attempt {attempt}: {reason}\n".encode("utf-8"))
        for name, stream in (("stdout", stdout), ("stderr", stderr)):
            stream.seek(0)
            data = stream.read(OUTPUT_LIMIT + 1)
            log.write(b"\n--- " + name.encode("ascii") + b" ---\n")
            log.write(data[:OUTPUT_LIMIT])
            if len(data) > OUTPUT_LIMIT:
                log.write(b"\n[truncated]\n")


def wait_about(receipt, evidence, deadline, health_log, check_launch):
    started = time.monotonic()
    attempt = 0
    while True:
        check_launch()
        attempt += 1
        attempt_deadline = min(deadline, time.monotonic() + ATTEMPT_TIMEOUT)
        retry = False
        with tempfile.NamedTemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
            try:
                code, status = about_response(receipt["ports"][2], stdout, stderr, attempt_deadline, check_launch)
                if code is None:
                    reason, retry = "request subprocess timed out", True
                elif code:
                    reason = f"curl exited {code}"
                elif not status.startswith("2"):
                    reason, retry = f"HTTP {status}", status == "504"
                else:
                    payload = json.load(stdout)
                    pid = checked_about(payload, receipt)
                    (evidence / "about.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
                    if attempt > 1:
                        print(f"About matched after {attempt} attempts in {time.monotonic() - started:.2f}s", file=health_log, flush=True)
                    return pid
            except (OSError, ValueError, AttributeError) as error:
                reason = str(error)[:512]
            record_failure(evidence, attempt, reason, stdout, stderr)
        if not retry:
            raise RuntimeError(f"get-about-info failed: {reason}; see {ABOUT_FAILURE_LOG}")
        remaining = deadline - time.monotonic()
        if remaining > 0:
            time.sleep(min(0.1, remaining))
        if time.monotonic() >= deadline:
            raise RuntimeError(f"get-about-info readiness deadline exceeded: {reason}; see {ABOUT_FAILURE_LOG}")
