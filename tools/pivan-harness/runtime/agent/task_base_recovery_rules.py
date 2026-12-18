from __future__ import annotations

import re


def require_commit_ids(commits, oid_length):
    if any(not re.fullmatch(rf"[0-9a-f]{{{oid_length}}}", commit) for commit in commits):
        raise ValueError("Name each reviewed commit by its full lowercase object ID, not a ref or revision expression.")
    if len(set(commits)) != len(commits):
        raise ValueError("Do not repeat a reviewed commit ID.")


def patch_edits(raw):
    sections = []
    for section in raw.split(b"\ndiff --git "):
        lines = section.split(b"\n")
        if any(line.startswith(b"@@ ") for line in lines):
            lines = [re.sub(rb"^@@ -[0-9]+(,[0-9]+)? \+[0-9]+(,[0-9]+)? @@.*$", rb"@@\1\2", line)
                     for line in lines if not line.startswith(b"index ")]
        sections.append(b"\n".join(lines))
    return b"\ndiff --git ".join(sections)
