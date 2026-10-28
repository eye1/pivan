"""Socket-coordinated native/public close smoke; provider/data only are substituted."""
from pathlib import Path
import subprocess
import sys

import async_ci_native as base


def main():
    mode = sys.argv[1]
    if mode == "setup":
        root = Path(sys.argv[2]).resolve(strict=True)
        base.setup(root)
        task = root / "epics/E9999-fixture/T0999-fixture"
        if sys.argv[3] == "recovery":
            from terminal_gate_facts import owner
            owner("rh-task-finalize").set_checklist_done(task / "checklist.md", actor="original", judgment="Original accepted lifecycle.")
            (task / ".lock").unlink()
        # One provider query pauses after the production observer read its task
        # snapshot. Bounded socket handshakes prove ordering, without sleep races.
        script = root / ".test-bin/fixture-gh.py"
        script.write_text('''import pathlib, socket, sys
if sys.argv[1:3] == ['run', 'list'] and not pathlib.Path('gate-used').exists():
    pathlib.Path('gate-used').write_text('entered')
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as gate:
        gate.settimeout(25)
        gate.bind('provider-release.sock')
        gate.sendto(b'ready', 'provider-ready.sock')
        assert gate.recv(32) == b'continue'
''' + script.read_text())
        return 0
    if mode == "finalize-lifecycle":
        root = Path(sys.argv[2]).resolve(strict=True)
        command = [sys.executable, str(Path(base.__file__)), "--cli", "task-finalize",
                   str(root / "epics/E9999-fixture/T0999-fixture"), "--close-authorized"]
        result = subprocess.run(command, cwd=root, env=base.environment(root), capture_output=True, text=True, timeout=30)
        sys.stdout.write(result.stdout)
        sys.stderr.write(result.stderr)
        return result.returncode
    return base.main()


if __name__ == "__main__":
    sys.exit(main())
