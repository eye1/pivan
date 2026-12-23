import ctypes
import json
import os
import struct
import subprocess
import sys

from window_capture_rules import Window

OSASCRIPT = "/usr/bin/osascript"
SCREENCAPTURE = "/usr/sbin/screencapture"
CORE_GRAPHICS = "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"
TIMEOUT_SECONDS = 30
ERROR_LIMIT = 300

SNAPSHOT_SCRIPT = """
ObjC.import('CoreGraphics'); ObjC.import('Foundation');
function run() {
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(16, 0)));
  const session = ObjC.deepUnwrap(ObjC.castRefToObject($.CGSessionCopyCurrentDictionary()));
  return JSON.stringify({
    windows: list.map(w => [w.kCGWindowNumber, w.kCGWindowOwnerName || '', w.kCGWindowName || '', w.kCGWindowLayer]),
    locked: session ? Boolean(session.CGSSessionScreenIsLocked) : null,
    asleep: Boolean($.CGDisplayIsAsleep($.CGMainDisplayID())),
  });
}
"""


class MacError(Exception):
    pass


def is_macos():
    return sys.platform == "darwin"


def _error_line(text):
    return " ".join(text.split())[:ERROR_LIMIT]


def _run(command):
    name = os.path.basename(command[0])
    try:
        done = subprocess.run(command, capture_output=True, text=True, errors="replace",
                              timeout=TIMEOUT_SECONDS, check=False)
    except subprocess.TimeoutExpired:
        raise MacError(f"{name} did not finish within {TIMEOUT_SECONDS} seconds") from None
    except OSError as exc:
        raise MacError(f"{name} could not start: {exc.strerror}") from None
    if done.returncode:
        raise MacError(_error_line(done.stderr) or f"{name} exited with status {done.returncode}")
    return done


def snapshot():
    done = _run([OSASCRIPT, "-l", "JavaScript", "-e", SNAPSHOT_SCRIPT])
    try:
        data = json.loads(done.stdout)
        windows = [Window(int(number), str(owner), str(title), int(layer))
                   for number, owner, title, layer in data["windows"]]
        return windows, data["locked"], data["asleep"]
    except (ValueError, KeyError, TypeError):
        raise MacError("the window list could not be parsed") from None


def screen_recording_permission():
    try:
        check = ctypes.CFUNCTYPE(ctypes.c_bool)(("CGPreflightScreenCaptureAccess", ctypes.CDLL(CORE_GRAPHICS)))
    except (OSError, AttributeError):
        return None
    return bool(check())


def capture(number, path):
    done = _run([SCREENCAPTURE, "-x", "-o", "-l", str(number), str(path)])
    size = png_size(path)
    if size is None:
        raise MacError(_error_line(done.stderr) or "screencapture wrote no PNG picture")
    return size


def png_size(path):
    try:
        with open(path, "rb") as stream:
            header = stream.read(24)
    except FileNotFoundError:
        return None
    if len(header) != 24 or header[:8] != b"\x89PNG\r\n\x1a\n" or header[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", header[16:])
    return (width, height) if width and height else None
