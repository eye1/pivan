from dataclasses import dataclass
import json
import unicodedata

PERMISSION = ("Pivan lacks Screen Recording permission. Turn it on for Pivan in "
              "System Settings → Privacy & Security, then reopen Pivan.")


@dataclass(frozen=True)
class Window:
    number: int
    owner: str
    title: str
    layer: int


@dataclass(frozen=True)
class Failure:
    app: str = ""
    title: str = ""
    macos: bool = True
    matches: "tuple[str, ...] | None" = ()
    attempted: bool = False
    window_present: "bool | None" = None
    locked: "bool | None" = None
    display_asleep: "bool | None" = None
    permission: "bool | None" = None
    error: str = ""


def _text(value):
    return unicodedata.normalize("NFC", value)


def _quoted(value):
    return json.dumps(value, ensure_ascii=False)


def matching_windows(windows, app, title):
    return [window for window in windows
            if window.layer == 0 and _text(window.owner) == _text(app) and _text(title) in _text(window.title)]


def failure_message(failure):
    if not failure.macos:
        return "window-capture works only on macOS."
    if not failure.attempted:
        return _before_capture(failure)
    if failure.window_present is False:
        return "The window was closed. Open it and run the command again."
    observed = [text for text, seen in (("screen is locked", failure.locked),
                                        ("display is off", failure.display_asleep)) if seen]
    if observed:
        return (f"The Mac's {' and its '.join(observed)}. "
                "Wake and unlock it, keep the display on, and run the command again.")
    if failure.permission is False:
        return PERMISSION
    return f"macOS refused the picture for an unknown reason: {failure.error}"


def _before_capture(failure):
    if failure.matches is None:
        return f"macOS did not give the list of open windows: {failure.error}"
    if failure.matches:
        titles = ", ".join(_quoted(title) for title in failure.matches)
        return (f"{len(failure.matches)} windows of {failure.app} have {_quoted(failure.title)} in their title: "
                f"{titles}. Use a longer --title.")
    if failure.permission is False:
        return PERMISSION
    return (f"No open window of {failure.app} has {_quoted(failure.title)} in its title. "
            "Open the document and run the command again.")
