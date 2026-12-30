from __future__ import annotations

import json
import re

RESULT_VERSION = 1
DEFAULT_RULES_VERSION = "default-2"
RULES_PATH = ".pivan/change-size.json"
RULES_SCHEMA = 1
SCRIPT_SCHEMA = 1

CATEGORIES = (
    ("production", "Production code", True),
    ("test", "Tests", True),
    ("supporting", "Supporting / tooling", True),
    ("docs", "Docs", True),
    ("release-notes", "Release notes", True),
    ("shipped-guidance", "Shipped skills / prompts / scaffold", True),
    ("generated", "Lockfiles / generated", False),
)
CATEGORY_IDS = {row[0] for row in CATEGORIES}

MAX_RULES_BYTES = 256 * 1024
MAX_RENAMES = 50
SCRIPT_OUTPUT_BYTES = 1024 * 1024

LANGUAGES = {
    ".rs": "Rust", ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".mjs": "JavaScript",
    ".cjs": "JavaScript", ".jsx": "JavaScript", ".py": "Python", ".sh": "Shell", ".bash": "Shell",
    ".zsh": "Shell", ".css": "CSS", ".html": "HTML", ".json": "JSON", ".yml": "YAML", ".yaml": "YAML",
    ".toml": "TOML", ".md": "Markdown", ".mdx": "Markdown", ".m": "Objective-C", ".swift": "Swift",
    ".lock": "Lockfile", ".plist": "XML", ".xml": "XML", ".svg": "SVG",
}
LANGUAGE_NAMES = {"Dockerfile": "Dockerfile", "Makefile": "Makefile"}

DEFAULT_RULES = (
    ("generated", ("package-lock.json", "**/package-lock.json", "**/Cargo.lock", "**/yarn.lock",
                   "**/pnpm-lock.yaml", "**/*.lock", "**/*.min.js", "**/*.min.css", "**/generated/**",
                   "**/*.generated.*", "**/dist/**", "src-tauri/gen/**", "src-tauri/bundled-node/**",
                   "src-tauri/bundled-pi-cli/**", "**/vendor/**")),
    ("release-notes", ("release-notes/**", "RELEASE_NOTES.md")),
    ("shipped-guidance", ("src-tauri/harness-skills/**", "src-tauri/harness-prompts/**",
                          "src-tauri/workspace-scaffold/**")),
    ("test", ("**/tests/**", "**/test/**", "**/__tests__/**", "**/test-fixtures/**", "**/test_*.py",
              "**/*_test.py", "**/conftest.py", "**/*.test.*", "**/*.spec.*", "**/tests.rs",
              "**/*_tests.rs", "**/test_support.rs", "**/test_support/**")),
    ("docs", ("docs/**", "**/*.md", "**/*.mdx", "LICENSE")),
    ("production", ("src/**", "src-tauri/src/**", "src-tauri/crates/**", "tools/pivan-harness/runtime/**",
                    "tools/pivan-harness/*.py", "index.html")),
)


_glob_cache: dict[str, re.Pattern] = {}


class MeasureError(RuntimeError):
    pass


def glob_regex(pattern: str) -> re.Pattern:
    if pattern in _glob_cache:
        return _glob_cache[pattern]
    out, i = [], 0
    while i < len(pattern):
        if pattern.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif pattern.startswith("**", i):
            out.append(".*")
            i += 2
        elif pattern[i] == "*":
            out.append("[^/]*")
            i += 1
        elif pattern[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(pattern[i]))
            i += 1
    compiled = re.compile("".join(out) + r"\Z")
    _glob_cache[pattern] = compiled
    return compiled


def glob_match(pattern: str, path: str) -> bool:
    return glob_regex(pattern).match(path) is not None


def language_for(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    if name in LANGUAGE_NAMES:
        return LANGUAGE_NAMES[name]
    dot = name.rfind(".")
    return LANGUAGES.get(name[dot:].lower(), "other") if dot > 0 else "other"


def default_classify(path: str) -> tuple[str, str]:
    for category, globs in DEFAULT_RULES:
        if any(glob_match(glob, path) for glob in globs):
            return category, language_for(path)
    return "supporting", language_for(path)


class Rules:
    def __init__(self, source: str, version: str, rules, exclude, script, fallback):
        self.source, self.version, self.rules = source, version, rules
        self.exclude, self.script, self.fallback = exclude, script, fallback
        self.overrides: dict[str, tuple[str, str]] = {}

    def classify(self, path: str) -> tuple[str, str]:
        if path in self.overrides:
            return self.overrides[path]
        if any(glob_match(glob, path) for glob in self.exclude):
            return "generated", language_for(path)
        for glob, category, language in self.rules:
            if glob_match(glob, path):
                return category, language or language_for(path)
        return default_classify(path)

def default_rules(fallback_reason: str | None = None) -> Rules:
    fallback = {"used": fallback_reason is not None, "reason": fallback_reason}
    return Rules("default", DEFAULT_RULES_VERSION, (), (), None, fallback)

def parse_rules_file(raw: bytes) -> tuple[list, list, str | None]:
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise MeasureError(f"rules file is not valid JSON: {exc}") from exc
    if not isinstance(data, dict) or data.get("schemaVersion") != RULES_SCHEMA:
        raise MeasureError("rules file schemaVersion is unknown")
    rules = []
    for item in data.get("rules", []):
        if (not isinstance(item, dict) or not isinstance(item.get("glob"), str)
                or item.get("category") not in CATEGORY_IDS
                or not isinstance(item.get("language", ""), str)):
            raise MeasureError("rules file has an invalid rule entry")
        rules.append((item["glob"], item["category"], item.get("language") or None))
    exclude = data.get("exclude", [])
    if not isinstance(exclude, list) or any(not isinstance(glob, str) for glob in exclude):
        raise MeasureError("rules file exclude must be a list of globs")
    script = data.get("script")
    if script is not None and (not isinstance(script, str) or script.startswith("/") or ".." in script.split("/")
                               or not script.endswith((".py", ".sh"))):
        raise MeasureError("rules file script must be a repo-relative .py or .sh path")
    return rules, exclude, script


def apply_script_output(rules: Rules, paths: list[str], output: bytes) -> str | None:
    if len(output) > SCRIPT_OUTPUT_BYTES:
        return "rules script: output too large"
    try:
        data = json.loads(output.decode("utf-8"))
        if not isinstance(data, dict) or data.get("schemaVersion") != SCRIPT_SCHEMA:
            return "rules script: unknown output schemaVersion"
        known = set(paths)
        overrides = {}
        for item in data["files"]:
            if (not isinstance(item, dict) or not isinstance(item.get("path"), str)
                    or item.get("category") not in CATEGORY_IDS
                    or not isinstance(item.get("language", ""), str)):
                return "rules script: malformed file entry"
            if item["path"] in known:
                overrides[item["path"]] = (item["category"], item.get("language") or language_for(item["path"]))
    except (UnicodeDecodeError, ValueError, KeyError, TypeError):
        return "rules script: output is not valid JSON in the documented format"
    rules.overrides = overrides
    return None


def parse_raw(raw: bytes) -> list[dict]:
    parts = raw.split(b"\0")
    entries, i = [], 0
    while i < len(parts) and parts[i]:
        header = parts[i].decode("ascii", "replace").lstrip(":").split()
        old_mode, new_mode, status = header[0], header[1], header[4]
        kind = status[0]
        if kind in ("R", "C"):
            old, new = parts[i + 1].decode("utf-8", "replace"), parts[i + 2].decode("utf-8", "replace")
            i += 3
        else:
            old = new = parts[i + 1].decode("utf-8", "replace")
            i += 2
        entries.append({"kind": kind, "old": old, "path": new, "oldMode": old_mode, "newMode": new_mode})
    return entries


class PatchTally:
    def __init__(self, files):
        self.files = files
        self.index = -1
        self.in_hunk = False

    def accept(self, raw_line):
        if raw_line.startswith(b"diff --git "):
            self.index += 1
            self.in_hunk = False
            return
        if self.index < 0 or self.index >= len(self.files):
            return
        current = self.files[self.index]
        if raw_line.startswith(b"Binary files ") or raw_line.startswith(b"GIT binary patch"):
            current["binary"] = True
        elif raw_line.startswith(b"@@"):
            self.in_hunk = True
        elif self.in_hunk and not current["binary"]:
            sign = raw_line[:1]
            if sign in (b"+", b"-"):
                text = raw_line[1:].decode("utf-8", "replace")
                chars = sum(1 for char in text if not char.isspace())
                if sign == b"+":
                    current["linesAdded"] += 1
                    current["charsAdded"] += chars
                else:
                    current["linesRemoved"] += 1
                    current["charsRemoved"] += chars


def empty_counts() -> dict:
    return {"files": 0, "linesAdded": 0, "linesRemoved": 0, "charsAdded": 0, "charsRemoved": 0}


def add_counts(total: dict, item: dict) -> None:
    total["files"] += 1
    for key in ("linesAdded", "linesRemoved", "charsAdded", "charsRemoved"):
        total[key] += item[key]


def aggregate(files: list[dict], truncated: bool, meta: dict) -> dict:
    by_category: dict[str, dict] = {}
    headline, everything = empty_counts(), empty_counts()
    renames = []
    for item in sorted(files, key=lambda row: row["path"]):
        bucket = by_category.setdefault(item["category"], {"counts": empty_counts(), "languages": {}})
        add_counts(bucket["counts"], item)
        add_counts(bucket["languages"].setdefault(item["language"], empty_counts()), item)
        add_counts(everything, item)
        if item["category"] != "generated":
            add_counts(headline, item)
        if item["kind"] == "R" and len(renames) < MAX_RENAMES:
            renames.append({"from": item["old"], "to": item["path"], "category": item["category"],
                            **{key: item[key] for key in ("linesAdded", "linesRemoved", "charsAdded", "charsRemoved")}})
    categories = []
    for identifier, label, counts_toward_headline in CATEGORIES:
        bucket = by_category.get(identifier)
        if bucket is None:
            continue
        categories.append({"id": identifier, "label": label, "headline": counts_toward_headline, **bucket["counts"],
                           "languages": [{"language": name, **counts}
                                         for name, counts in sorted(bucket["languages"].items())]})
    return {"schemaVersion": RESULT_VERSION, **meta, "truncated": truncated,
            "totals": {"headline": headline, "all": everything},
            "categories": categories, "renames": renames,
            "renameCount": sum(1 for item in files if item["kind"] == "R"),
            "binaryFiles": sum(1 for item in files if item["binary"])}


COMMENT_MARKER = "<!-- pivan-change-size:v1 -->"


def signed(added: int, removed: int) -> str:
    return f"+{added:,} / −{removed:,}"


def compact_characters(count: int) -> str:
    if count < 1000:
        return str(count)
    whole, decimal = divmod((count + 50) // 100, 10)
    return f"{whole:,}.{decimal}k"


def format_character_delta(counts: dict) -> str:
    added, removed = counts["charsAdded"], counts["charsRemoved"]
    return f"+{compact_characters(added)} / −{compact_characters(removed)}"


def render_markdown(record: dict) -> str:
    rows = ["| Category | Files | Lines | Characters |", "| --- | ---: | ---: | ---: |"]
    total = record["totals"]["headline"]

    def row(label, counts, *, bold=False):
        cells = [label, f"{counts['files']:,}", signed(counts["linesAdded"], counts["linesRemoved"]),
                 format_character_delta(counts)]
        rows.append("| " + " | ".join(f"**{cell}**" if bold else cell for cell in cells) + " |")

    for category in record["categories"]:
        suffix = "" if category["headline"] else " (excluded from total)"
        row(category["label"] + suffix, category)
        if len(category["languages"]) > 1 or category["languages"][0]["language"] != "other":
            for language in category["languages"]:
                row("  ↳ " + language["language"], language)
    row("Total (excluding lockfiles / generated)", total, bold=True)
    notes = ["Whitespace-only changes are ignored. Characters exclude whitespace."]
    if record["renameCount"]:
        notes.append(f"{record['renameCount']} renamed file(s) are counted once, not as delete + add.")
    if record["binaryFiles"]:
        notes.append(f"{record['binaryFiles']} binary or submodule file(s) are counted as files only.")
    if record["truncated"]:
        notes.append("Very large change: figures are truncated and incomplete.")
    source = f"Rules: {record['rulesSource']} (version {record['rulesVersion']})"
    if record["fallback"]["used"]:
        source += f"; fell back to defaults — {record['fallback']['reason']}"
    base, head = record["baseCommit"][:12], (record["mergeCommit"] or "")[:12]
    return "\n".join([COMMENT_MARKER, "### Change size", "", *rows, "", *(f"_{note}_" for note in notes),
                      f"_{source}. Measured `{base}`..`{head}` by Pivan; informational only._", ""])
