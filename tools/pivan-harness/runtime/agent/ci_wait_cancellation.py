from __future__ import annotations

import time

from ci_wait_policy import Cancelled


CANCELLATION_INTERVAL_SECONDS = 0.1


class Cancellation:
    def __init__(self):
        self.requested = False

    def request(self, _signum, _frame):
        self.requested = True

    def check(self):
        if self.requested:
            raise Cancelled()

    def pause(self, seconds):
        deadline = time.monotonic() + seconds
        while True:
            self.check()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(min(CANCELLATION_INTERVAL_SECONDS, remaining))
