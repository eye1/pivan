from __future__ import annotations

import re

_NON_WHITESPACE = re.compile(r"[^\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]")


def is_classification_value(value: object) -> bool:
    return isinstance(value, str) and _NON_WHITESPACE.search(value) is not None


def classification_issue(value: object) -> str | None:
    if not isinstance(value, dict):
        return "classification must be an object with workType and area"
    for key in ("workType", "area"):
        if not is_classification_value(value.get(key)):
            return f"classification.{key} must be a non-empty string"
    return None
