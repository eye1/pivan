import re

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
