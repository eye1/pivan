#!/usr/bin/env python3
from __future__ import annotations

import argparse
from bisect import bisect_right
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from html import unescape
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import subprocess
import sys
import unicodedata
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
PROMPTS = "src-tauri/harness-prompts/"
SKILL_ROUTE = ".agents/skills/"
SKILL_BUNDLE = f"src-tauri/harness-skills/{SKILL_ROUTE}"
WORKSPACE_PATHS = ("epics/", "artifacts/", "scratch.noindex/")
CODE_PATH_DOCS = {"README.md", "SETUP.md", "CONTRIBUTING.md"}
CODE_PATH_ROOTS = {"src", "src-tauri", "scripts", "tools", ".github", "docs", "frontend-tooling", "installer",
                   "test-fixtures", "demo", "release-notes"}
CODE_PATH = re.compile(r"[\w.@+-]+(?:/[\w.@+-]*)+")
PROMPT_SKILL_FILE = re.compile(r"[a-z][a-z0-9-]*/[A-Za-z0-9_-]+\.md")
ROUTE_HEADING = re.compile(r"[ \t]+→[ \t]+(?:\*\*(.+?)\*\*|([^\n]+))")
ROUTE_QUALIFIER = re.compile(r"[,;.)]|\s+\(|\s+(?:and|before|for|own|owns|to)\s+")
QUOTE = re.compile(r"(?: {0,3}>[ \t]?)+")
FENCE = re.compile(r"(`{3,}|~{3,})(.*)$")
FENCE_INDENT = re.compile(r"^ {0,3}(?:(?:[-+*]|[0-9]{1,9}[.)])[ \t]{1,4})?")
CODE_RUN = re.compile(r"`+")
COMMENT = re.compile(r"<!--.*?(?:-->|\Z)", re.DOTALL)
LABEL = r"(?:\\[^\n]|[^\[\]\\\n]|\[(?:\\[^\n]|[^\[\]\\\n])*\])*"
LINK_START = re.compile(rf"(?<!!)!?\[({LABEL})\]\(")
REFERENCE = re.compile(rf"^ {{0,3}}\[({LABEL})\]:[ \t]*", re.MULTILINE)
ESCAPE = re.compile(r"\\([!-\/:-@\[-`{-~])")
TITLE_AND_CLOSE = re.compile(r'''(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?\s*\)''')
ABSOLUTE = re.compile(r"^(?:/|[A-Za-z][A-Za-z0-9+.-]*:)")
ATX = re.compile(r"^ {0,3}#{1,6}(?:[ \t]+(.*)|$)")
SETEXT = re.compile(r"^ {0,3}(?:=+|-+)[ \t]*$")
TAG = re.compile(r"</?[a-zA-Z][\w-]*(?:\s+[^<>]*?)?\s*/?>")
ANCHOR_TAG = re.compile(r"<a\b(?:[^>\"']|\"[^\"]*\"|'[^']*')*>", re.IGNORECASE)
ATTRIBUTE = re.compile(r'''([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?''')
EMPHASIS = re.compile(r"(?<!\w)(_+)(?=\S)(.+?)(?<=\S)\1(?!\w)")
EMOJI_SHORTCODE = re.compile(r"(?<!\w):[a-zA-Z0-9_+-]+:(?!\w)")


def blank(text: str, fill: str = " ") -> str:
    return re.sub(r"[^\n]", fill, text)


def without_fences(text: str) -> str:
    lines = []
    fence = ""
    quote_depth = indent = 0
    for line in text.splitlines(keepends=True):
        quote = QUOTE.match(line)
        depth = quote[0].count(">") if quote else 0
        content = line[quote.end():] if quote else line
        if fence and depth < quote_depth:
            fence = ""
        if fence:
            start = len(content) - len(content.lstrip(" "))
            match = FENCE.match(content, start) if start <= indent + 3 else None
            if match and match[1][0] == fence[0] and len(match[1]) >= len(fence) and not match[2].strip():
                fence = ""
            lines.append(blank(line))
        else:
            prefix = FENCE_INDENT.match(content)[0]
            match = FENCE.match(content, len(prefix))
            if match and (match[1][0] == "~" or "`" not in match[2]):
                fence, quote_depth = match[1], depth
                indent = len(prefix) if prefix.strip() else 0
                lines.append(blank(line))
            else:
                lines.append(line)
    return "".join(lines)


def escaped(text: str, index: int) -> bool:
    start = index
    while start and text[start - 1] == "\\":
        start -= 1
    return (index - start) % 2 == 1


def code_spans(text: str) -> Iterator[tuple[int, int, str]]:
    for block in re.finditer(r"\S[^\n]*(?:\n[^\S\n]*\S[^\n]*)*", text):
        runs = list(CODE_RUN.finditer(text, block.start(), block.end()))
        next_run = {}
        closing = {}
        for run in reversed(runs):
            width = len(run[0])
            closing[run.start()] = next_run.get(width)
            next_run[width] = run
        end = block.start()
        for run in runs:
            if run.start() < end or escaped(text, run.start()):
                continue
            close = closing[run.start()]
            if close:
                end = close.end()
                yield run.start(), end, text[run.end():close.start()]


def without_inline_code(text: str) -> str:
    parts = []
    cursor = 0
    for start, end, _ in code_spans(text):
        parts.extend((text[cursor:start], blank(text[start:end], "\0")))
        cursor = end
    return "".join(parts) + text[cursor:]


def destination(text: str, start: int) -> tuple[str, int] | None:
    if text.startswith("<", start):
        match = re.match(r"<((?:\\[^\n]|[^<>\n\\])*)>", text[start:])
        return (match[1], start + match.end()) if match else None
    end = start
    depth = 0
    while end < len(text) and not text[end].isspace():
        char = text[end]
        if char == "\\" and end + 1 < len(text) and ESCAPE.match(text, end):
            end += 2
            continue
        if char == ")" and not depth:
            break
        depth += (char == "(") - (char == ")")
        end += 1
    return (text[start:end], end) if not depth else None


def inline_links(text: str) -> Iterator[tuple[int, int, str, str]]:
    for match in LINK_START.finditer(text):
        if escaped(text, match.start()):
            continue
        start = match.end()
        while start < len(text) and text[start].isspace():
            start += 1
        parsed = destination(text, start)
        if parsed:
            url, end = parsed
            closing = TITLE_AND_CLOSE.match(text, end)
            if closing:
                yield match.start(), closing.end(), match[1], url


def relative_links(text: str) -> Iterator[tuple[int, str]]:
    text = without_inline_code(text)
    line_breaks = [match.start() for match in re.finditer("\n", text)]
    for start, _, _, url in inline_links(text):
        if url and "\0" not in url and not ABSOLUTE.match(url):
            yield bisect_right(line_breaks, start) + 1, url
    for match in REFERENCE.finditer(text):
        parsed = destination(text, match.end())
        if parsed and parsed[0] and "\0" not in parsed[0] and not ABSOLUTE.match(parsed[0]):
            yield bisect_right(line_breaks, match.start()) + 1, parsed[0]


def heading_text(text: str) -> str:
    code = []
    pieces = []
    cursor = 0
    for start, end, value in code_spans(text):
        pieces.extend((text[cursor:start], f"\0{len(code)}\0"))
        code.append(value)
        cursor = end
    masked = "".join(pieces) + text[cursor:]
    pieces = []
    cursor = 0
    for start, end, label, _ in inline_links(masked):
        pieces.extend((masked[cursor:start], label))
        cursor = end
    prose = TAG.sub("", "".join(pieces) + masked[cursor:])
    prose = EMPHASIS.sub(r"\2", prose)
    return re.sub(r"\0([0-9]+)\0", lambda match: code[int(match[1])], prose) if code else prose


def slug(text: str) -> str:
    return "".join(
        "-" if char == " " else char
        for char in unescape(text).lower()
        if char in " -_" or unicodedata.category(char)[0] in "LMN"
    )


def unique_slug(base: str, names: set[str], suffixes: Counter[str]) -> None:
    name = base
    while name in names:
        suffixes[base] += 1
        name = f"{base}-{suffixes[base]}"
    names.add(name)


def anchors(text: str) -> set[str]:
    literal_names: set[str] = set()
    rendered_names: set[str] = set()
    literal_suffixes: Counter[str] = Counter()
    rendered_suffixes: Counter[str] = Counter()
    previous = ""
    for line in text.splitlines():
        line = QUOTE.sub("", line, count=1) if line.lstrip().startswith(">") else line
        atx = ATX.fullmatch(line)
        heading = None
        if atx:
            heading = re.sub(r"(?:^|[ \t]+)#+[ \t]*$", "", atx[1] or "").strip()
        elif previous and SETEXT.fullmatch(line):
            heading = previous
        previous = line.strip() if not (atx or SETEXT.fullmatch(line) or line.startswith(("    ", "\t"))) else ""
        if heading:
            visible = heading_text(heading)
            unique_slug(slug(visible), literal_names, literal_suffixes)
            unique_slug(slug(EMOJI_SHORTCODE.sub("", visible)), rendered_names, rendered_suffixes)
    names = literal_names | rendered_names
    for tag in ANCHOR_TAG.finditer(without_inline_code(text)):
        for key, double, single, bare in ATTRIBUTE.findall(tag[0][2:-1]):
            if key.lower() in {"id", "name"}:
                names.add(unescape(double or single or bare))
    return names


def tracked_paths(root: Path) -> set[str]:
    raw = subprocess.check_output(["git", "ls-files", "-z", "--cached"], cwd=root)
    return {os.fsdecode(path) for path in raw.split(b"\0") if path}


@dataclass(frozen=True)
class Scan:
    markdown_files: int
    relative_links: int
    inline_code_paths: int
    errors: list[str]


def prompt_skill_routes(text: str) -> Iterator[tuple[int, str, str, set[str]]]:
    for start, end, file in code_spans(text):
        if not PROMPT_SKILL_FILE.fullmatch(file):
            continue
        route = ROUTE_HEADING.match(text, end)
        if route is None:
            continue
        heading = route[1] or route[2]
        candidates = {slug(heading.strip())} | {
            slug(heading[:match.start()].strip()) for match in ROUTE_QUALIFIER.finditer(heading)
        }
        yield text.count("\n", 0, start) + 1, SKILL_BUNDLE + file, heading, candidates


def link_target(source: str, path: str) -> str | None:
    if source.startswith(PROMPTS):
        workspace_path = path.removeprefix("./")
        if workspace_path.startswith(SKILL_ROUTE):
            return posixpath.normpath(SKILL_BUNDLE + workspace_path[len(SKILL_ROUTE):])
        if workspace_path.startswith(WORKSPACE_PATHS) or "{{" in path or "<" in path:
            return None
    return posixpath.normpath(posixpath.join(posixpath.dirname(source), path)) if path else source


def repository_code_paths(text: str) -> Iterator[tuple[int, str, str]]:
    for start, _, span in code_spans(text):
        path = span.strip()
        base, _, _ = path.partition("/")
        if base not in CODE_PATH_ROOTS or not CODE_PATH.fullmatch(path):
            continue
        resolved = posixpath.normpath(path)
        if (resolved == "src-tauri/target" or resolved.startswith("src-tauri/target/")
                or {"dist", "node_modules"}.intersection(resolved.split("/"))):
            continue
        yield text.count("\n", 0, start) + 1, path, resolved


def scan(root: Path, tracked: set[str]) -> Scan:
    directories = {str(parent) for path in tracked for parent in PurePosixPath(path).parents}
    markdown = {}
    for path in sorted(tracked):
        if not path.endswith(".md"):
            continue
        file = root / path
        if file.is_file() and not file.is_symlink() and file.resolve().is_relative_to(root):
            markdown[path] = COMMENT.sub(lambda match: blank(match[0]), without_fences(file.read_text(encoding="utf-8")))

    anchor_cache: dict[str, set[str]] = {}

    def target_anchors(path: str) -> set[str]:
        if path not in anchor_cache:
            anchor_cache[path] = anchors(markdown[path])
        return anchor_cache[path]

    errors = []
    count = code_paths = 0
    for source, text in markdown.items():
        for line, url in relative_links(text):
            target, _, fragment = unescape(ESCAPE.sub(r"\1", url)).partition("#")
            if ABSOLUTE.match(target):
                continue
            path = unquote(target.split("?", 1)[0])
            fragment = unquote(fragment)
            resolved = link_target(source, path)
            if resolved is None:
                continue
            count += 1
            location = root / resolved
            problem = None
            if path.endswith("/") or resolved in directories:
                if resolved not in directories or not location.is_dir():
                    problem = "missing directory; update the link to a tracked directory"
            elif resolved not in tracked or not (location.exists() or location.is_symlink()):
                problem = "missing file; update the path or add the target to Git"
            elif fragment and resolved in markdown and fragment not in target_anchors(resolved):
                problem = "missing anchor; update it to a heading slug or an explicit <a id> or <a name>"
            if problem:
                errors.append(f"{source}:{line}: {url}: {problem}")
        if source.startswith(PROMPTS):
            for line, resolved, heading, candidates in prompt_skill_routes(text):
                count += 1
                if resolved not in markdown:
                    errors.append(f"{source}:{line}: {resolved}: missing bundled skill file")
                elif not candidates & target_anchors(resolved):
                    errors.append(f"{source}:{line}: {resolved} → {heading[:120]}: missing bundled skill heading")
        if source in CODE_PATH_DOCS or source.startswith("docs/"):
            for line, path, resolved in repository_code_paths(text):
                code_paths += 1
                location = root / resolved
                if path.endswith("/") or resolved in directories:
                    exists = resolved in directories and location.is_dir()
                else:
                    exists = resolved in tracked and (location.exists() or location.is_symlink())
                if not exists:
                    errors.append(f"{source}:{line}: {path}: unresolved code path; "
                                  "use a tracked repository path or remove the code formatting")
    return Scan(len(markdown), count, code_paths, errors)


def main() -> int:
    argparse.ArgumentParser(description="Check links, anchors, and inline repository paths in tracked Markdown.").parse_args()
    result = scan(ROOT, tracked_paths(ROOT))
    for error in result.errors:
        print(error, file=sys.stderr)
    print(f"Markdown links: {result.relative_links} relative links and {result.inline_code_paths} inline-code paths "
          f"in {result.markdown_files} tracked files; {len(result.errors)} broken")
    return int(bool(result.errors))


if __name__ == "__main__":
    sys.exit(main())
