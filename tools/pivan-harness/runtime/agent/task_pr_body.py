import re

from checklist_progress import visible_lines

_REFERENCE = re.compile(r" {0,3}Task:[ \t]+(T[0-9]{4})[ \t]+[—–-][ \t]+(\S.*)")


def compose(brief: str, body: str, task_reference: tuple[str, str] | None) -> tuple[str, str]:
    authored = [match.groups() for line in visible_lines(body) if (match := _REFERENCE.fullmatch(line.rstrip()))]
    newline = "\r\n" if "\r\n" in body else "\n"
    if brief and body != brief and not body.startswith((brief + "\n", brief + "\r\n")):
        body = brief + newline * 2 + body
    if task_reference is None:
        return body, ""

    task_id, slug = task_reference
    reference = f"Task: {task_id} — {slug}"
    if any(entry != task_reference for entry in authored):
        return body, "conflict"
    if authored:
        return body, "present"
    if not body:
        separator = ""
    elif body.endswith(newline * 2):
        separator = ""
    elif body.endswith(newline):
        separator = newline
    else:
        separator = newline * 2
    return body + separator + reference + newline, "added"
