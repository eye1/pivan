from __future__ import annotations

import json
import os
import signal
import subprocess
import tempfile
import time

from ci_wait_cancellation import CANCELLATION_INTERVAL_SECONDS, Cancellation
from ci_wait_policy import BudgetExpired, ProviderError

LOG_LIMIT = 1024 * 1024


class Provider:
    def __init__(self, deadline, clock=time.monotonic, *, cancellation=None):
        self.deadline, self.clock, self.error = deadline, clock, None
        self.cancellation = cancellation if cancellation is not None else Cancellation()

    def wait_for_process(self, process, deadline, timeout, check_size):
        while True:
            self.cancellation.check()
            check_size()
            remaining = deadline - self.clock()
            if remaining <= 0:
                raise subprocess.TimeoutExpired(process.args, timeout)
            try:
                process.wait(timeout=min(CANCELLATION_INTERVAL_SECONDS, remaining))
            except subprocess.TimeoutExpired:
                continue
            self.cancellation.check()
            return

    def check_budget(self):
        self.cancellation.check()
        now = self.clock()
        if now >= self.deadline:
            self.error = BudgetExpired("observation budget exhausted")
            raise self.error
        return now

    def query(self, args):
        return self._request(args, json.load)

    def failed_log(self, repository, run, attempt):
        return self._request(["run", "view", str(run), "--repo", repository,
                              "--attempt", str(attempt), "--log-failed"],
                             lambda stream: stream.read(LOG_LIMIT), log=True)

    def _request(self, args, read, *, log=False):
        started = self.check_budget()
        remaining = self.deadline - started
        env = {key: value for key, value in os.environ.items()
               if not key.startswith("GIT_") and key not in {"GH_REPO", "GH_HOST"}}
        env["GIT_TERMINAL_PROMPT"] = "0"
        timeout = min(30, remaining)
        process = None
        try:
            with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
                def check_size():
                    if out.tell() > (LOG_LIMIT if log else 4 * 1024 * 1024) or err.tell() > 65536:
                        raise ProviderError("failed-step log exceeds size limit" if log else
                                            "provider response exceeds observation bound")

                process = subprocess.Popen(["gh", *args], env=env, stdout=out, stderr=err,
                                           start_new_session=True)
                self.wait_for_process(process, started + timeout, timeout, check_size if log else lambda: None)
                check_size()
                out.seek(0)
                err.seek(0)
                if process.returncode:
                    raise ProviderError("provider/auth/network refusal: " + err.read(1500).decode(errors="replace").strip())
                return read(out)
        except (OSError, ValueError, subprocess.TimeoutExpired, ProviderError) as exc:
            detail = str(exc)[:1600]
            if isinstance(exc, subprocess.TimeoutExpired) and remaining <= 30:
                self.error = BudgetExpired("observation budget exhausted: " + detail)
            else:
                self.error = ProviderError(detail)
            raise self.error from exc
        finally:
            if process is not None and process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
            self.cancellation.check()
