from __future__ import annotations

import re


def patch_edits(raw):
    sections = []
    for section in raw.split(b"\ndiff --git "):
        lines = section.split(b"\n")
        if any(line.startswith(b"@@ ") for line in lines):
            lines = [re.sub(rb"^@@ -[0-9]+(,[0-9]+)? \+[0-9]+(,[0-9]+)? @@.*$", rb"@@\1\2", line)
                     for line in lines if not line.startswith(b"index ")]
        sections.append(b"\n".join(lines))
    return b"\ndiff --git ".join(sections)
