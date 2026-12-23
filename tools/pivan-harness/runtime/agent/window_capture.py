from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
import uuid

from task_scratch import no_symlink_components, task_scratch_path
import window_capture_macos as macos
from window_capture_rules import Failure, failure_message, matching_windows


class CaptureRefused(Exception):
    pass


@dataclass(frozen=True)
class Captured:
    path: Path
    title: str
    size: "tuple[int, int]"


def capture_window(task, app, title, workspace=None):
    task_scratch_path(task, workspace)

    def refuse(**facts):
        raise CaptureRefused(failure_message(Failure(app=app, title=title, **facts)))

    if not macos.is_macos():
        refuse(macos=False)
    try:
        windows = macos.snapshot()[0]
    except macos.MacError as exc:
        refuse(matches=None, error=str(exc))
    matches = matching_windows(windows, app, title)
    if len(matches) != 1:
        refuse(matches=tuple(window.title for window in matches),
               permission=None if matches else macos.screen_recording_permission())
    window = matches[0]
    path = _new_picture_path(task, workspace)
    size = None
    try:
        size = macos.capture(window.number, path)
    except macos.MacError as exc:
        error = str(exc)
    finally:
        if size is None:
            path.unlink(missing_ok=True)
    if size is None:
        refuse(attempted=True, error=error, permission=macos.screen_recording_permission(),
               **_facts_after_failure(window.number))
    return Captured(path, window.title, size)


def _new_picture_path(task, workspace):
    evidence = task_scratch_path(task, workspace, create=True, category="evidence")
    directory = evidence / "screenshots"
    no_symlink_components(directory, evidence)
    directory.mkdir(mode=0o700, exist_ok=True)
    no_symlink_components(directory, evidence)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return directory / f"window-{stamp}-{uuid.uuid4().hex[:8]}.png"


def _facts_after_failure(number):
    try:
        windows, locked, asleep = macos.snapshot()
    except macos.MacError:
        return {}
    return {"window_present": any(window.number == number for window in windows),
            "locked": locked, "display_asleep": asleep}
