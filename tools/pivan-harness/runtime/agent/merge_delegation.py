"""Strict persisted controls for one exact unattended merge, not task policy."""
from datetime import datetime
import re


def timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})", value):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def validate(value):
    keys = {"version", "generation", "headSha", "baseBranch", "state", "executionStartedAt", "history"}
    if not isinstance(value, dict) or not keys <= set(value):
        raise ValueError("mergeDelegation is missing required fields")
    if type(value["version"]) is not int or value["version"] != 1:
        raise ValueError("mergeDelegation requires control version 1")
    if type(value["generation"]) is not int or value["generation"] < 1:
        raise ValueError("mergeDelegation requires a positive generation")
    if any(not isinstance(value[key], str) or not value[key].strip() for key in ("headSha", "baseBranch")):
        raise ValueError("mergeDelegation requires exact head and base branch")
    if value["state"] not in {"granted", "revoked", "executing", "merged"}:
        raise ValueError("mergeDelegation state is unsupported")
    if value["executionStartedAt"] is not None and not timestamp(value["executionStartedAt"]):
        raise ValueError("mergeDelegation execution marker must be a timestamp or null")
    history = value["history"]
    if not isinstance(history, list) or not 1 <= len(history) <= 128:
        raise ValueError("mergeDelegation requires bounded retained control history")
    for generation, event in enumerate(history, 1):
        if not isinstance(event, dict) or not {"generation", "action", "origin", "messageId", "at"} <= set(event):
            raise ValueError("mergeDelegation control history is malformed")
        if type(event["generation"]) is not int or event["generation"] != generation:
            raise ValueError("mergeDelegation history generation changed")
        if event["action"] not in {"grant", "revoke"} or event["origin"] not in {"ui", "chat"}:
            raise ValueError("mergeDelegation requires operator-origin grant/revoke")
        if not timestamp(event["at"]):
            raise ValueError("mergeDelegation history requires time")
        message = event["messageId"]
        if (event["origin"] == "ui" and message is not None) or (event["origin"] == "chat" and (
                not isinstance(message, str) or len(message) != 64 or any(c not in "0123456789abcdef" for c in message))):
            raise ValueError("mergeDelegation chat requires native operator message identity")
    if value["generation"] != history[-1]["generation"]:
        raise ValueError("mergeDelegation generation does not match history")
    if value["state"] == "granted" and (history[-1]["action"] != "grant" or value["executionStartedAt"] is not None):
        raise ValueError("mergeDelegation cannot replay an attempted effect")
    if value["state"] == "revoked" and history[-1]["action"] != "revoke":
        raise ValueError("mergeDelegation revocation history missing")
    if value["state"] == "executing" and not value["executionStartedAt"]:
        raise ValueError("mergeDelegation execution marker missing")
