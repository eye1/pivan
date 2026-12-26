from importlib import import_module
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

import_module("scripts.tests")


class TestScriptSessionEnvironment(unittest.TestCase):
    def test_import_restores_ignored_signals(self):
        probe = """
import signal
signal.signal(signal.SIGINT, signal.SIG_IGN)
signal.signal(signal.SIGQUIT, signal.SIG_IGN)
import scripts.tests
assert signal.getsignal(signal.SIGINT) == signal.default_int_handler
assert signal.getsignal(signal.SIGQUIT) == signal.SIG_DFL
"""
        result = subprocess.run(
            [sys.executable, "-c", probe],
            cwd=Path(__file__).resolve().parents[2],
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_discovery_clears_session_routing_and_preserves_unrelated_environment(self):
        session_vars = {
            "PIVAN_WORKSPACE_ROOT": "/not-the-test-workspace",
            "PIVAN_SOURCE_WORKTREE": "/not-the-test-checkout",
            "PIVAN_FUTURE_SESSION_SETTING": "inherited",
            "BASH_ENV": "/not-the-test-bash-startup",
            "ENV": "/not-the-test-shell-startup",
        }
        unrelated = {"SCRIPT_TEST_SENTINEL": "keep"}
        probe = """
import json, os, sys, unittest
unittest.TestLoader().discover("scripts/tests", pattern=sys.argv[1])
print(json.dumps({key: os.environ.get(key) for key in sys.argv[2:]}))
"""
        result = subprocess.run(
            [sys.executable, "-c", probe, Path(__file__).name, *session_vars, *unrelated],
            cwd=Path(__file__).resolve().parents[2],
            env={**os.environ, **session_vars, **unrelated},
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {**dict.fromkeys(session_vars), **unrelated})
