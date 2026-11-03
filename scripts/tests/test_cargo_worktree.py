"""Real directory leases and shell inheritance; no compiler/toolchain mocks."""
import fcntl
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts import cargo_worktree as lease

ROOT = Path(__file__).resolve().parents[2]


class CargoWorktreeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="cargo worktree ' ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / 'checkout'
        (self.repo / 'src-tauri').mkdir(parents=True)
        self.env = {k: v for k, v in os.environ.items() if k not in ('BASH_ENV', 'ENV')}

    def shell(self, body, *, inherited=()):
        return subprocess.run(['/bin/bash', '-ec', body, 'lease', sys.executable,
                               str(ROOT), str(self.repo)], env=self.env, text=True,
                              capture_output=True, pass_fds=inherited, timeout=10)

    def test_shell_descriptor_survives_python_exit_and_nested_commands(self):
        result = self.shell('''
. "$2/scripts/cargo_worktree.sh"
# Point the fixture's script path at the real reviewed helper, not fake Python.
mkdir -p "$3/scripts"
ln -s "$2/scripts/cargo_worktree.py" "$3/scripts/cargo_worktree.py"
pivan_cargo_admit "$1" "$3"
"$1" -c 'import fcntl, os, sys; fd=os.open(sys.argv[1], os.O_RDONLY);\ntry: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(0)\nsys.exit(42)' "$3/src-tauri"
/bin/bash -ec '. "$2/scripts/cargo_worktree.sh"; pivan_cargo_admit "$1" "$3"' nested "$1" "$2" "$3"
''')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        with lease.lease(self.repo) as fd:
            self.assertTrue(lease.inherited(self.repo, fd))

    def test_competing_source_writer_refuses_and_distinct_worktrees_remain_independent(self):
        other = self.root / 'other'
        (other / 'src-tauri').mkdir(parents=True)
        with lease.lease(self.repo):
            result = self.shell('exec 9< "$3/src-tauri"; "$1" -B "$2/scripts/cargo_worktree.py" acquire "$3"')
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('writer/run busy', result.stderr)
            command = [sys.executable, '-c', 'from scripts.cargo_worktree import lease; from pathlib import Path; import sys;\nwith lease(Path(sys.argv[1])): print("admitted")', str(other)]
            result = subprocess.run(command, cwd=ROOT, env=self.env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(list((self.repo / 'src-tauri').iterdir()), [])

    def test_existing_raw_cargo_writer_and_target_redirect_refuse_without_writes(self):
        target = self.repo / 'src-tauri/target'
        lock = target / 'debug/.cargo-lock'
        lock.parent.mkdir(parents=True)
        lock.write_bytes(b'original')
        with lock.open('rb') as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaisesRegex(ValueError, 'active writer'):
                with lease.lease(self.repo):
                    self.fail('must refuse')
        self.assertEqual(lock.read_bytes(), b'original')
        target.rename(target.with_name('saved-target'))
        target.symlink_to(self.root, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'alias'):
            with lease.lease(self.repo):
                self.fail('must refuse')

    def test_replaced_native_directory_does_not_reuse_inherited_lease(self):
        with lease.lease(self.repo) as fd:
            native = self.repo / 'src-tauri'
            native.rename(self.repo / 'old-native')
            native.mkdir()
            self.assertFalse(lease.inherited(self.repo, fd))
            with self.assertRaisesRegex(ValueError, 'does not match'):
                lease.acquire(self.repo, fd)

    def test_cancellation_releases_only_owned_lease(self):
        script = '''import os, signal, sys
from pathlib import Path
from scripts.cargo_worktree import lease
with lease(Path(sys.argv[1])):
    print('admitted', flush=True)
    signal.pause()
'''
        child = subprocess.Popen([sys.executable, '-c', script, str(self.repo)], cwd=ROOT,
                                 env=self.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            self.assertEqual(child.stdout.readline().strip(), 'admitted')
            child.terminate()
            child.communicate(timeout=5)
            self.assertLess(child.returncode, 0)
            with lease.lease(self.repo) as fd:
                self.assertTrue(lease.inherited(self.repo, fd))
        finally:
            if child.poll() is None:
                child.kill()
            child.communicate()
