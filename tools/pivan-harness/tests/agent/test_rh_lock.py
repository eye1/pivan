"""Unit tests for scripts/agent/rh-lock.py — deterministic lock management."""
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-lock.py"


def _run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["python3", str(SCRIPT), *args],
        text=True,
        capture_output=True,
        check=False,
    )


class TestCreateLock(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lock_path = os.path.join(self.tmp.name, ".lock")

    def tearDown(self):
        self.tmp.cleanup()

    def test_creates_lock_when_none_exists(self):
        result = _run(self.lock_path)
        self.assertEqual(result.returncode, 0)
        self.assertTrue(os.path.exists(self.lock_path))
        with open(self.lock_path) as f:
            data = json.load(f)
        self.assertIn("owner", data)
        self.assertIn("started", data)
        # Valid ISO 8601 UTC
        self.assertTrue(data["started"].endswith("Z"))
        self.assertIn("T", data["started"])

    def test_prints_confirmation_on_stdout(self):
        result = _run(self.lock_path)
        self.assertIn("Locked", result.stdout)

    def test_same_owner_updates_started(self):
        _run(self.lock_path)
        with open(self.lock_path) as f:
            first = json.load(f)

        # Seed an older timestamp instead of waiting for a wall-clock tick.
        # The bounded freshness check also rejects a hardcoded replacement.
        first["started"] = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        Path(self.lock_path).write_text(json.dumps(first))
        before = datetime.now(timezone.utc).replace(microsecond=0)
        result = _run(self.lock_path)
        after = datetime.now(timezone.utc)
        self.assertEqual(result.returncode, 0)
        with open(self.lock_path) as f:
            second = json.load(f)

        self.assertEqual(first["owner"], second["owner"])
        self.assertNotEqual(first["started"], second["started"])
        refreshed = datetime.strptime(second["started"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        self.assertLessEqual(before, refreshed)
        self.assertLessEqual(refreshed, after)
        self.assertIn("updated", result.stdout.lower())


class TestRejectLock(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lock_path = os.path.join(self.tmp.name, ".lock")

    def tearDown(self):
        self.tmp.cleanup()

    def test_different_owner_rejected(self):
        os.makedirs(os.path.dirname(self.lock_path), exist_ok=True)
        with open(self.lock_path, "w") as f:
            json.dump({"owner": "other-user", "started": "2026-01-01T00:00:00Z"}, f)

        result = _run(self.lock_path)
        self.assertEqual(result.returncode, 1)
        self.assertIn("other-user", result.stderr)

    def test_different_owner_lock_not_modified(self):
        os.makedirs(os.path.dirname(self.lock_path), exist_ok=True)
        original = {"owner": "other-user", "started": "2026-01-01T00:00:00Z"}
        with open(self.lock_path, "w") as f:
            json.dump(original, f)

        _run(self.lock_path)
        with open(self.lock_path) as f:
            current = json.load(f)
        self.assertEqual(current, original)

    def test_force_claim_overwrites(self):
        os.makedirs(os.path.dirname(self.lock_path), exist_ok=True)
        with open(self.lock_path, "w") as f:
            json.dump({"owner": "other-user", "started": "2026-01-01T00:00:00Z"}, f)

        result = _run(self.lock_path, "--force")
        self.assertEqual(result.returncode, 0)
        self.assertIn("Force-claimed", result.stdout)

        with open(self.lock_path) as f:
            data = json.load(f)
        self.assertNotEqual(data["owner"], "other-user")


class TestCorruptLock(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lock_path = os.path.join(self.tmp.name, ".lock")

    def tearDown(self):
        self.tmp.cleanup()

    def test_corrupt_lock_overwritten(self):
        os.makedirs(os.path.dirname(self.lock_path), exist_ok=True)
        with open(self.lock_path, "w") as f:
            f.write("not valid json {{{")

        result = _run(self.lock_path)
        self.assertEqual(result.returncode, 0)

        with open(self.lock_path) as f:
            data = json.load(f)
        self.assertIn("owner", data)
        self.assertIn("started", data)


class TestArgumentErrors(unittest.TestCase):
    def test_missing_path_exits_2(self):
        result = _run()
        self.assertEqual(result.returncode, 2)

    def test_bad_flag_exits_2(self):
        result = _run("/tmp/x.lock", "--bogus")
        self.assertEqual(result.returncode, 2)

    def test_session_id_accepted(self):
        result = _run("/tmp/test-sid.lock", "--session-id", "claude:pid:123")
        self.assertEqual(result.returncode, 0)
        self.assertTrue(os.path.exists("/tmp/test-sid.lock"))
        os.unlink("/tmp/test-sid.lock")


class TestOwnerDetection(unittest.TestCase):
    def test_git_user_name_used(self):
        """Owner should match git config when available."""
        git_name = subprocess.run(
            ["git", "config", "user.name"],
            text=True, capture_output=True, check=False,
        ).stdout.strip()
        if not git_name:
            self.skipTest("git user.name not configured")

        with tempfile.TemporaryDirectory() as tmp:
            lock_path = os.path.join(tmp, ".lock")
            _run(lock_path)
            with open(lock_path) as f:
                data = json.load(f)
            self.assertEqual(data["owner"], git_name)

    def test_fallback_to_user_env(self):
        """When git returns no user.name, fall back to $USER."""
        with tempfile.TemporaryDirectory() as tmp:
            lock_path = os.path.join(tmp, ".lock")
            # Empty HOME → git config returns empty string → falls back to $USER
            env = {**os.environ, "USER": "testuser", "HOME": tmp}
            result = subprocess.run(
                ["python3", str(SCRIPT), lock_path],
                text=True, capture_output=True, check=False,
                cwd=tmp,
                env=env,
            )
            self.assertEqual(result.returncode, 0)
            with open(lock_path) as f:
                data = json.load(f)
            self.assertEqual(data["owner"], "testuser")


class TestAtomicWrite(unittest.TestCase):
    def test_no_temp_file_left_behind(self):
        with tempfile.TemporaryDirectory() as tmp:
            lock_path = os.path.join(tmp, ".lock")
            before = set(os.listdir(tmp))
            _run(lock_path)
            after = set(os.listdir(tmp))
            # Only .lock should exist, no temp files
            new_files = after - before
            self.assertEqual(new_files, {".lock"})


class TestDeriveTaskPath(unittest.TestCase):
    def test_derives_task_from_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = os.path.join(tmp, "ws")
            os.makedirs(os.path.join(ws, "epics", "E0007", "T0001"))
            with open(os.path.join(ws, "AGENTS.md"), "w") as f:
                f.write("# test")
            lock_path = os.path.join(ws, "epics", "E0007", "T0001", ".lock")
            _run(lock_path)
            self.assertTrue(os.path.exists(lock_path))


# ============================================================================
# Edge cases — subprocess
# ============================================================================

class TestMissingOwnerKey(unittest.TestCase):
    """Lock file with valid JSON but missing 'owner' key → overwritten."""

    def test_missing_owner_key_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            lock_path = os.path.join(tmp, ".lock")
            os.makedirs(tmp, exist_ok=True)
            with open(lock_path, "w") as f:
                json.dump({"started": "2026-01-01T00:00:00Z"}, f)

            result = _run(lock_path)
            self.assertEqual(result.returncode, 0)
            with open(lock_path) as f:
                data = json.load(f)
            self.assertIn("owner", data)


class TestSessionLabelArg(unittest.TestCase):
    def test_label_accepted(self):
        with tempfile.TemporaryDirectory() as tmp:
            lock_path = os.path.join(tmp, ".lock")
            result = _run(lock_path, "--session-id", "s1", "--session-label", "my-label")
            self.assertEqual(result.returncode, 0)


# ============================================================================
# Unit tests for internal helpers (imported module)
# ============================================================================

spec = importlib.util.spec_from_file_location("rh_lock", SCRIPT)
lock_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lock_mod)

_find_workspace_root = lock_mod._find_workspace_root
_derive_task_path = lock_mod._derive_task_path
_detect_session_id = lock_mod._detect_session_id


class TestFindWorkspaceRoot(unittest.TestCase):
    def test_finds_workspace_with_agents_md(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = os.path.join(tmp, "ws")
            os.makedirs(os.path.join(ws, "epics"))
            with open(os.path.join(ws, "AGENTS.md"), "w") as f:
                f.write("# test")
            lock = os.path.join(ws, "epics", "E0001", "T0001", ".lock")
            os.makedirs(os.path.dirname(lock))
            result = _find_workspace_root(lock)
            self.assertEqual(result, ws)

    def test_legacy_claude_md_without_agents_md_is_not_a_workspace_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = os.path.join(tmp, "ws")
            os.makedirs(os.path.join(ws, "epics"))
            with open(os.path.join(ws, "CLAUDE.md"), "w") as f:
                f.write("# legacy")
            lock = os.path.join(ws, "epics", "E0001", "T0001", ".lock")
            os.makedirs(os.path.dirname(lock))
            result = _find_workspace_root(lock)
            self.assertIsNone(result)

    def test_no_context_file_returns_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, "epics"))
            lock = os.path.join(tmp, "epics", "E0001", "T0001", ".lock")
            os.makedirs(os.path.dirname(lock))
            result = _find_workspace_root(lock)
            self.assertIsNone(result)

    def test_no_epics_dir_returns_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "AGENTS.md"), "w") as f:
                f.write("# test")
            lock = os.path.join(tmp, "some", "nested", ".lock")
            os.makedirs(os.path.dirname(lock))
            result = _find_workspace_root(lock)
            self.assertIsNone(result)


class TestDeriveTaskPathInternal(unittest.TestCase):
    def test_from_lock(self):
        result = _derive_task_path("/ws/epics/E0007/T0024/.lock", "/ws")
        self.assertEqual(result, "/ws/epics/E0007/T0024")

    def test_too_shallow_returns_none(self):
        result = _derive_task_path("/ws/epics/E0007/.lock", "/ws")
        self.assertIsNone(result)

    def test_outside_epics_returns_none(self):
        result = _derive_task_path("/ws/repos/x/.lock", "/ws")
        self.assertIsNone(result)


class TestDetectSessionID(unittest.TestCase):
    def test_claude_directory_does_not_create_gui_session_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, ".claude"))
            sid = _detect_session_id(tmp)
            self.assertIn("local:pid:", sid)
            self.assertNotIn("claude", sid)

    def test_pi_workspace(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, ".pi", "extensions"))
            sid = _detect_session_id(tmp)
            # Either pi:pid: if no sessions, or a session file path
            self.assertTrue(sid.startswith("pi:pid:") or "/.pi/sessions/" in sid)

    def test_no_harness_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            sid = _detect_session_id(tmp)
            self.assertIn("pid:", sid)
            self.assertNotIn("claude", sid)
            self.assertNotIn("/.pi/", sid)


if __name__ == "__main__":
    unittest.main()
