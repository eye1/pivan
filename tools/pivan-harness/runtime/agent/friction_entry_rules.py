import re


_LINE_END = re.compile(r"\r?\n")
_FENCE = re.compile(r" {0,3}(`{3,}|~{3,})([^\r\u2028\u2029]*)")
_ENTRY_HEADING = re.compile(r"### [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2} — ([^\r\u2028\u2029]+)")


def _markdown_whitespace(character: str) -> bool:
    return character == "\ufeff" or (character.isspace() and character not in "\x1c\x1d\x1e\x1f\x85")


def entry_blocks(content: str):
    fence = ""
    block = None
    for line in _LINE_END.split(content):
        delimiter = _FENCE.fullmatch(line)
        if delimiter:
            marker, rest = delimiter.groups()
            if fence:
                if marker.startswith(fence) and all(map(_markdown_whitespace, rest)):
                    fence = ""
            elif marker[0] == "~" or "`" not in rest:
                fence = marker
            if block is not None:
                block.append((line, False))
            continue
        if not fence:
            heading = _ENTRY_HEADING.fullmatch(line)
            if heading and not _markdown_whitespace(heading[1][0]):
                if block is not None:
                    yield block
                block = []
        if block is not None:
            block.append((line, not fence))
    if block is not None:
        yield block


def count_entries(content: str) -> int:
    return sum(1 for _ in entry_blocks(content))
