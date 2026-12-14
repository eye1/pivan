from __future__ import annotations

from html import unescape
import re
from urllib.parse import unquote

from checklist_progress import visible_lines


LABEL = r"\[((?:\\.|[^\[\]\\]|\[[^\[\]]*\])*)\]"
DESTINATION = r"(?:<([^<>\n]*)>|((?:\\.|[^\s()<>\\]|\([^\s()]*\))*))"
TITLE = r'''(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?'''
LINK = re.compile(r"(?<!\\)!?" + LABEL + r"(?:\([ \t]*" + DESTINATION + TITLE + r"[ \t]*\)|" + LABEL + r")?")
DEFINITION = re.compile(r"^ {0,3}" + LABEL + r":[ \t]*" + DESTINATION + TITLE + r"[ \t]*$")
CODE_SPAN = re.compile(r"(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)")
ATX = re.compile(r"^ {0,3}#{1,6}[ \t]+(.*)$")
SETEXT = re.compile(r"^ {0,3}(?:=+|-+)[ \t]*$")
SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")


def markdown_lines(text: str) -> list[str]:
    visible = "\n".join(visible_lines(text))
    return re.sub(r"<!--.*?-->", lambda match: "\n" * match[0].count("\n"), visible, flags=re.DOTALL).splitlines()


def reference_key(label: str) -> str:
    return " ".join(label.casefold().split())


def link_destinations(text: str):
    definitions = {}
    body = []
    for number, line in enumerate(markdown_lines(text), 1):
        definition = DEFINITION.match(line)
        if definition:
            label, angle, bare = definition.groups()
            definitions.setdefault(reference_key(label), angle if angle is not None else bare)
        else:
            body.append((number, line))
    for number, line in body:
        line = re.sub(r"^\s*(?:[-*+]|\d+[.)])\s+\[[ xX-]\](?=\s|$)", "", line)
        for match in LINK.finditer(CODE_SPAN.sub("code", line)):
            label, angle, bare, reference = match.groups()
            destination = angle if angle is not None else bare
            if destination is None:
                destination = definitions.get(reference_key(reference or label))
            if destination:
                yield number, destination


def relative_target(destination: str) -> tuple[str, str] | None:
    url = unescape(re.sub(r"\\([^\w\s])", r"\1", destination))
    if url.startswith("/") or SCHEME.match(url):
        return None
    path, _, fragment = url.partition("#")
    return unquote(path.partition("?")[0]), unquote(fragment)


def heading_texts(text: str):
    previous = ""
    for line in markdown_lines(text):
        heading = ATX.match(line)
        if heading:
            yield re.sub(r"[ \t]+#+[ \t]*$", "", heading[1]).strip()
        elif SETEXT.fullmatch(line) and previous and not re.match(r"\s*(?:#{1,6} |[-*+] |\d+[.)] |>|\[.*\]:)", previous):
            yield previous.strip()
        previous = line if not heading and not SETEXT.fullmatch(line) else ""


def heading_anchors(text: str) -> set[str]:
    anchors: set[str] = set()
    for heading in heading_texts(text):
        heading = LINK.sub(lambda match: match[1], heading)
        heading = re.sub(r"</?[a-zA-Z][^>]*>", "", heading)
        heading = re.sub(r"(?<!\w)(_+)(\S(?:.*?\S)?)\1(?!\w)", r"\2", heading)
        slug = re.sub(r"[^\w -]", "", unescape(heading).lower()).replace(" ", "-")
        anchor = slug
        suffix = 0
        while anchor in anchors:
            suffix += 1
            anchor = f"{slug}-{suffix}"
        anchors.add(anchor)
    return anchors
