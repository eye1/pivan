"""Bounded owned-process execution for the offline captured CI replay."""
import os
from pathlib import Path
import signal
import subprocess
import time

# A complete replay measured ~5.4s locally before contention, including real
# per-query adapter/version checks. Keep seconds-scale headroom, not 60s waits.
REPLAY_TIMEOUT = 15


def run(command, *, cwd, env, input=None, timeout=REPLAY_TIMEOUT):
    started = time.monotonic()
    child = subprocess.Popen(command, cwd=cwd, env=env, text=True,
                             stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             start_new_session=True)
    try:
        stdout, stderr = child.communicate(input=input, timeout=timeout)
        return subprocess.CompletedProcess(command, child.returncode, stdout, stderr)
    except subprocess.TimeoutExpired as error:
        # Killing only the CLI leaves its runtime/provider children holding pipes
        # open. This private session contains only the fixture's owned children.
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        stdout, stderr = child.communicate(timeout=1)
        queries = Path(cwd) / 'queries.jsonl'
        lines = queries.read_text().splitlines() if queries.exists() else []
        raise RuntimeError(
            f'captured CLI deadline={timeout}s elapsed={time.monotonic() - started:.2f}s '
            f'exit={child.returncode}; owned process group killed/reaped; '
            f'provider calls={len(lines)} last={lines[-3:]}; '
            f'stdout={stdout[-1000:]!r} stderr={stderr[-1000:]!r}'
        ) from error
    finally:
        try:
            if child.poll() is None:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait(timeout=1)
        finally:
            for stream in (child.stdin, child.stdout, child.stderr):
                if stream is not None:
                    stream.close()
