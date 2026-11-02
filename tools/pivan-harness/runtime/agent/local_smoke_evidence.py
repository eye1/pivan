"""Local, expiring visual evidence text shared by the helper and terminal verifier.

No evidence database or post-retention filesystem requirement: the inspected-at,
content hash and successful inspection declaration are durable task/PR evidence.
"""
from datetime import datetime
import json
import re
from pathlib import PurePosixPath

PREFIX = "Local smoke evidence: "


def raster(data, extension):
    return {
        ".png": data.startswith(b"\x89PNG\r\n\x1a\n"),
        ".jpg": data.startswith(b"\xff\xd8\xff"),
        ".jpeg": data.startswith(b"\xff\xd8\xff"),
        ".gif": data.startswith((b"GIF87a", b"GIF89a")),
        ".webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    }.get(extension, False)


def records(text):
    result = []
    for line in text.splitlines():
        if line.startswith(PREFIX):
            try:
                result.append(json.loads(line[len(PREFIX):]))
            except ValueError:
                result.append(None)
    return result


def valid(record, task_relative):
    if not isinstance(record, dict):
        return False
    task = PurePosixPath(task_relative)
    if (len(task.parts) != 3 or task.parts[0] != "epics"
            or not re.fullmatch(r"E[0-9]{4}-.+", task.parts[1])
            or not re.fullmatch(r"T(?!0000)[0-9]{4}-.+", task.parts[2])):
        return False
    screenshot = PurePosixPath(str(record.get("screenshot", "")))
    root = PurePosixPath("tmp", task.parts[1][:5], task.parts[2][:5])
    expected = (root / "screenshots", root / "evidence/screenshots")
    if (record.get("task") != str(task) or screenshot.parent not in expected
            or screenshot.name.startswith(".") or screenshot.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp", ".gif")
            or ".." in screenshot.parts or "\\" in str(screenshot) or str(screenshot) != record.get("screenshot")):
        return False
    if (record.get("capture") != "passed" or record.get("inspection") != "passed"
            or record.get("temporary") is not True
            or not isinstance(record.get("bytes"), int) or isinstance(record["bytes"], bool)
            or not 0 < record["bytes"] <= 16 * 1024 * 1024):
        return False
    for field in ("scenario", "analysis"):
        if not isinstance(record.get(field), str) or not record[field].strip():
            return False
    if not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", str(record.get("sourceRevision", ""))):
        return False
    if not re.fullmatch(r"[0-9a-f]{64}", str(record.get("sha256", ""))):
        return False
    try:
        inspected = datetime.fromisoformat(record["inspectedAt"].replace("Z", "+00:00"))
        if inspected.tzinfo is None:
            return False
    except (ValueError, KeyError, TypeError, AttributeError):
        return False
    return True


def accepted(text, task_relative):
    found = records(text)
    return bool(found) and all(valid(record, task_relative) for record in found)
