#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import sys

from caller_paths import resolve_arg
from window_capture import CaptureRefused, capture_window


def nonblank(value):
    if not value.strip():
        raise argparse.ArgumentTypeError("must not be blank")
    return value


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="pivan-harness window-capture", allow_abbrev=False,
        description="Save a picture of one named window of another app to the task's evidence scratch (macOS).",
        epilog="Makes one attempt and never captures the screen or another window. "
               "Exit 1 says why no picture was made.")
    parser.add_argument("task", type=lambda value: str(resolve_arg(value)), help="absolute canonical task directory")
    parser.add_argument("--app", required=True, type=nonblank, help='window owner name, for example "Microsoft Word"')
    parser.add_argument("--title", required=True, type=nonblank, help="text contained in the window title")
    args = parser.parse_args(argv)
    try:
        captured = capture_window(args.task, args.app, args.title, os.environ.get("PIVAN_WORKSPACE_ROOT"))
    except (CaptureRefused, OSError, ValueError) as exc:
        print(f"window-capture: {exc}", file=sys.stderr)
        return 1
    print(captured.path)
    print(f"Title: {json.dumps(captured.title, ensure_ascii=False)}")
    print(f"Size: {captured.size[0]} x {captured.size[1]} pixels")
    return 0


if __name__ == "__main__":
    sys.exit(main())
