from datetime import datetime


KANBAN_CLOSE_REASON = "finalize helper — task closed"


def _event_instant(item):
    try:
        at = datetime.fromisoformat(item["at"].replace("Z", "+00:00"))
        return at if at.tzinfo is not None else None
    except (KeyError, TypeError, AttributeError, ValueError):
        return None


def kanban_close_recorded(metadata, closed_at=None):
    if metadata.get("currentLane") != "Done":
        return False
    transitions = metadata["transitions"]
    closes = [
        (index, item) for index, item in enumerate(transitions) if isinstance(item, dict)
        and item.get("reason") == KANBAN_CLOSE_REASON and item.get("toLane") == "Done"
    ]
    if closed_at is not None:
        return any(item.get("at") == closed_at for _, item in closes)
    latest_close, close_index = max(
        ((at, index) for index, item in closes if (at := _event_instant(item)) is not None),
        default=(None, -1),
    )
    if latest_close is None:
        return False
    for index, item in enumerate(transitions):
        if isinstance(item, dict) and item.get("toLane") not in (None, "Done"):
            at = _event_instant(item)
            if (at is None and index > close_index) or (at is not None and at > latest_close):
                return False
    return True
