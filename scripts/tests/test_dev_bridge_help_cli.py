import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/dev_bridge.sh"
SOURCE = SCRIPT.read_text()
RECORDING_FAILURE = '#!/bin/bash\nprintf \'%s\\n\' "$0 $*" >> "$CALL_LOG"\nexit 97\n'
ECHO_CURL = ('#!/bin/bash\nprintf \'%s\\n\' "$*" >> "$CALL_LOG"\nwhile [ $# -gt 0 ]; do\ncase "$1" in\n'
             '-o) out=$2; shift 2;;\n--data-binary) payload=$2; shift 2;;\n*) shift;;\nesac\ndone\n'
             'printf \'%s\' "$payload" > "$out"\nprintf \'%s\' "${TEST_HTTP_STATUS:-200}"\n')


def case_labels(block, indent):
    labels = re.findall(rf"^{indent}([a-z][a-z|-]*)\)$", block, re.M)
    return {name for label in labels for name in label.split("|")}


DISPATCHED = case_labels(SOURCE.rsplit('case "${1:-}" in', 1)[1], "  ")
TOPICS = case_labels(SOURCE.split("command_help() {", 1)[1].split("\n}\n", 1)[0], "    ")


class BridgeCli(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="bridge help cli ")
        self.addCleanup(self.tmp.cleanup)
        self.bin = Path(self.tmp.name) / "bin"
        self.bin.mkdir()
        self.calls = Path(self.tmp.name) / "calls.log"
        self.env = {key: value for key, value in os.environ.items()
                    if key not in ("BASH_ENV", "ENV", "PIVAN_HARNESS_PYTHON")}
        self.env.update(PATH=str(self.bin) + os.pathsep + os.environ["PATH"], CALL_LOG=str(self.calls))

    def fake(self, name, body):
        path = self.bin / name
        path.write_text(body)
        path.chmod(0o755)

    def run_cli(self, *args, **env):
        return subprocess.run(["/bin/bash", str(SCRIPT), *args], env={**self.env, **env},
                              text=True, capture_output=True)

    def recorded(self):
        return self.calls.read_text() if self.calls.exists() else ""


class BridgeHelp(BridgeCli):
    def setUp(self):
        super().setUp()
        for name in ("curl", "python3"):
            self.fake(name, RECORDING_FAILURE)

    def help(self, *args, **env):
        result = self.run_cli(*args, **env)
        self.assertEqual("", self.recorded(), args)
        return result

    def test_list_aliases_print_the_same_command_list(self):
        listed = self.help("help")
        self.assertEqual(0, listed.returncode, listed.stderr)
        for alias in ((), ("-h",), ("--help",)):
            result = self.help(*alias)
            self.assertEqual((0, listed.stdout, ""), (result.returncode, result.stdout, result.stderr), alias)
        self.assertEqual(listed.stdout, self.help("help", PIVAN_HARNESS_PYTHON="/nonexistent/python3").stdout)

    def test_every_dispatched_command_is_listed_and_has_its_own_help(self):
        self.assertGreater(len(DISPATCHED), 25)
        self.assertEqual(DISPATCHED | {"results"}, TOPICS)
        listed = [line.strip() for line in self.help("help").stdout.splitlines()]
        for command in sorted(DISPATCHED):
            with self.subTest(command=command):
                result = self.help("help", command)
                self.assertEqual((0, ""), (result.returncode, result.stderr))
                usage = result.stdout.splitlines()[0]
                self.assertTrue(usage == f"Usage: scripts/dev_bridge.sh {command}"
                                or usage.startswith(f"Usage: scripts/dev_bridge.sh {command} "), usage)
                self.assertIn(usage.removeprefix("Usage: "), listed)
                self.assertRegex(result.stdout, rf"(?m)^Example:\n(?:  .*\n)*?  .*scripts/dev_bridge\.sh {command}\b")
                self.assertIn("scripts/dev_bridge.sh help results", result.stdout)

    def test_shared_results_topic_explains_unknown_and_failed_outcomes(self):
        result = self.help("help", "results")
        self.assertEqual((0, ""), (result.returncode, result.stderr))
        for fact in ("409", "504", "unknown", "22", "17654"):
            self.assertIn(fact, result.stdout)

    def test_unknown_or_malformed_topics_fail_without_falling_through(self):
        for args in (("help", "no-such-command"), ("help", ""), ("help", "help"),
                     ("help", "get-state", "extra"), ("help", "--help")):
            with self.subTest(args=args):
                result = self.help(*args)
                self.assertEqual((2, ""), (result.returncode, result.stdout))
                self.assertIn("help", result.stderr)

    def test_mode_lines_match_the_native_capture_only_allowlist(self):
        native = (ROOT / "src-tauri/src/dev_bridge.rs").read_text()
        allowlist = native.split("fn is_capture_only_safe_command", 1)[1].split("\n}\n", 1)[0]
        capture_safe = set(re.findall(r'"([a-z-]+)"', allowlist))
        self.assertIn("capture-self", capture_safe)
        for command in sorted(DISPATCHED - {"health", "raw"}):
            with self.subTest(command=command):
                mode = re.search(r"(?m)^Mode: .*$", self.help("help", command).stdout)
                self.assertIsNotNone(mode)
                self.assertEqual(command in capture_safe, "capture-only" in mode[0], mode[0])


class BridgeDispatch(BridgeCli):
    def setUp(self):
        super().setUp()
        self.fake("curl", ECHO_CURL)

    def payload(self, *args):
        result = self.run_cli(*args)
        self.assertEqual(0, result.returncode, result.stderr)
        return json.loads(result.stdout)

    def test_documented_defaults_are_the_defaults_the_wrapper_sends(self):
        cases = (
            (("wait-for-selector", ".a"), {"type": "wait-for-selector", "selector": ".a", "timeoutMs": 5000,
                                           "responseTimeoutMs": 6000, "index": 0}, ("5000", "1000")),
            (("wait-for-text", "hi"), {"type": "wait-for-text", "text": "hi", "timeoutMs": 5000,
                                       "responseTimeoutMs": 6000}, ("5000", "1000")),
            (("scroll-selector", ".a", "10"), {"type": "scroll-selector", "selector": ".a", "scrollTop": 10,
                                                "scrollLeft": 0, "index": 0}, ("default 0",)),
            (("click-selector", ".a"), {"type": "click-selector", "selector": ".a", "index": 0}, ("default 0",)),
            (("set-input-value", ".a", "v"), {"type": "set-input-value", "selector": ".a", "value": "v",
                                               "index": 0}, ("default 0",)),
            (("memory-diagnostic-export",), {"type": "memory-diagnostic-export", "responseTimeoutMs": 20000},
             ("20000",)),
            (("send-pi-input", "a", "b"), {"type": "send-pi-input", "text": "a b"}, ()),
            (("close-pi-session",), {"type": "close-pi-session"}, ()),
        )
        for args, expected, documented in cases:
            with self.subTest(command=args[0]):
                self.assertEqual(expected, self.payload(*args))
                text = self.run_cli("help", args[0]).stdout
                for fact in documented:
                    self.assertIn(fact, text)
        capture = self.payload("capture-self", "relative.png")
        self.assertEqual((30000, True), (capture["responseTimeoutMs"], os.path.isabs(capture["out"])))
        self.assertIn("30000", self.run_cli("help", "capture-self").stdout)

    def test_demo_capture_sends_an_explicit_scale_and_an_optional_selector(self):
        self.assertNotIn("scale", self.payload("capture-self", "a.png"))
        default = self.payload("demo-capture", "a.png")
        self.assertEqual(("demo-capture", 2, True, False), (default["type"], default["scale"],
                         os.path.isabs(default["out"]), "selector" in default))
        self.assertEqual((".card", 3), (lambda p: (p["selector"], p["scale"]))(
            self.payload("demo-capture", "a.png", ".card", "3")))
        self.assertNotIn("selector", self.payload("demo-capture", "a.png", "", "1"))
        for args in (("demo-capture",), ("demo-capture", "a.png", "", "x"), ("demo-capture", "a.png", "", "2", "9")):
            with self.subTest(args=args):
                self.calls.unlink(missing_ok=True)
                self.assertNotEqual(0, self.run_cli(*args).returncode)
                self.assertEqual("", self.recorded())

    def test_capture_methods_are_opt_in_arguments_and_invalid_values_never_post(self):
        for command, args, default in (("capture-self", (), "self-dom"),
                                       ("demo-capture", ("2",), "native")):
            with self.subTest(command=command):
                self.assertNotIn("method", self.payload(command, "a.png"))
                self.assertIn(f"{default} (default", self.run_cli("help", command).stdout)
                for method in ("native", "self-dom"):
                    payload = self.payload(command, "a.png", "", *args, method)
                    self.assertEqual(method, payload["method"])
                    self.assertNotIn("selector", payload)
                for invalid in ("unavailable", ""):
                    self.calls.unlink(missing_ok=True)
                    result = self.run_cli(command, "a.png", "", *args, invalid)
                    self.assertEqual(2, result.returncode)
                    self.assertEqual("", self.recorded())

    def test_operator_wording(self):
        result = self.run_cli("capture-self", "a.png", "", "unavailable")
        self.assertEqual(2, result.returncode)
        self.assertIn("method must be native or self-dom", result.stderr)

    def test_help_looking_arguments_to_operational_commands_still_dispatch(self):
        self.assertEqual({"type": "assert-text", "text": "--help"}, self.payload("assert-text", "--help"))
        self.assertEqual({"type": "send-pi-input", "text": "help"}, self.payload("send-pi-input", "help"))
        self.assertEqual({"type": "get-state"}, self.payload("get-state", "help"))

    def test_failure_bodies_statuses_and_argument_refusals_are_unchanged(self):
        for status in ("409", "504"):
            result = self.run_cli("assert-selector", ".missing", TEST_HTTP_STATUS=status)
            self.assertEqual(22, result.returncode)
            self.assertEqual(".missing", json.loads(result.stdout)["selector"])
        self.calls.unlink()
        for args in (("no-such-command",), ("click-selector",), ("raw",), ("open-git-diff",),
                     ("wait-health", "soon"), ("focus-selector", ""), ("dispatch", "not json"),
                     ("memory-diagnostic-export", "15")):
            with self.subTest(args=args):
                result = self.run_cli(*args)
                self.assertNotEqual(0, result.returncode)
                self.assertEqual("", result.stdout)
                self.assertEqual("", self.recorded())


class BridgeHealth(BridgeCli):
    def test_health_gives_up_on_an_app_that_never_answers(self):
        with socket.create_server(("127.0.0.1", 0)) as silent:
            result = self.run_cli("health", PIVAN_DEV_BRIDGE_PORT=str(silent.getsockname()[1]))
        self.assertEqual(28, result.returncode)
        self.assertIn("health check failed (2s limit)", result.stderr)


if __name__ == "__main__":
    unittest.main()
