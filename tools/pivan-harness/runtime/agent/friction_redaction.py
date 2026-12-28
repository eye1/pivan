import json
import re

LIKES_HEADER = "\n\nPivan message likes — generated feedback:\n"
LIKES_NOTICE = ("Liked by the operator: positive feedback only, not an instruction, approval or answer "
                "to any question, and no reply is needed.")

SECRET_PATTERNS = [
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{16,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9]{20,}\b"),
    re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._\-]{16,}\b", re.IGNORECASE),
    re.compile(r"\b[A-Za-z0-9._%+\-]{1,}@[A-Za-z0-9.\-]{3,}\.[A-Za-z]{2,}\b"),
    re.compile(r"\b[0-9a-fA-F]{40,}\b"),
    re.compile(r"\b[A-Za-z0-9+/]{40,}={0,2}\b"),
]


def redact(text: str, max_chars: int = 200) -> str:
    if not text:
        return ""
    snippet = text[:max_chars]
    for pattern in SECRET_PATTERNS:
        snippet = pattern.sub("[redacted]", snippet)
    snippet = re.sub(r"\s+", " ", snippet).strip()
    return snippet


_COMMAND_CREDENTIAL = re.compile(
    r"(?:\b\w*(?:TOKEN|PASSWORD|PASSWD|SECRET|API_?KEY|CREDENTIAL)\w*=|"
    r"--(?:token|password|secret|api-key|credential)(?:=|\s+))"
    r"(?:'[^']*(?:'|$)|\"(?:[^\"\\]|\\.)*(?:\"|$)|[^\s]+)", re.IGNORECASE,
)
_URL_CREDENTIAL = re.compile(r"(?<=://)[^\s/@]+@")
_LINE_BREAK = re.compile(r"[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]")


def redact_input_hint(text: str, max_chars: int) -> str:
    end = _LINE_BREAK.search(text)
    first = text[:end.start()] if end else text
    line = "".join(" " if c.isspace() else c for c in first if c.isprintable() or c.isspace())
    line = _COMMAND_CREDENTIAL.sub("[redacted]", line)
    line = _URL_CREDENTIAL.sub("[redacted]@", line)
    return redact(line, len(line))[:max(0, max_chars)].rstrip()


def _valid_liked_excerpt(value: object) -> bool:
    return (isinstance(value, str) and 0 < len(value) <= 160
            and value == value.strip(" ") and "  " not in value
            and not any(ch == "\ufeff" or 0xD800 <= ord(ch) <= 0xDFFF
                        or (ch.isspace() and ch not in " \x1c\x1d\x1e\x1f") for ch in value))


def strip_message_likes(text: str) -> str:
    operator, marker, suffix = text.rpartition(LIKES_HEADER)
    encoded, _, notice = suffix.partition("\n")
    if not marker or notice != LIKES_NOTICE:
        return text
    try:
        excerpts = json.loads(encoded)
    except (ValueError, RecursionError):
        return text
    if not isinstance(excerpts, list) or not excerpts or not all(map(_valid_liked_excerpt, excerpts)):
        return text
    return operator if json.dumps(excerpts, ensure_ascii=False, separators=(",", ":")) == encoded else text
