#!/usr/bin/env python3
"""Fail when maintained source code contains comments.

Tool directives, shebangs and module docstrings that the script itself reads
through __doc__ are allowed. Decisions belong in docs/adr/ (see
docs/adr/0001-no-code-comments.md).
"""
from __future__ import annotations

import argparse
import ast
from dataclasses import dataclass
import io
from pathlib import Path
import re
import subprocess
import sys
import tokenize

ROOT = Path(__file__).resolve().parents[1]

LANGUAGES = {
    ".ts": "js", ".mjs": "js", ".cjs": "js", ".js": "js", ".tsx": "jsx", ".jsx": "jsx",
    ".rs": "rust", ".py": "python", ".sh": "shell", ".css": "css", ".m": "c",
}

EXCLUDED_PREFIXES: tuple[str, ...] = ()

JS_DIRECTIVE = re.compile(
    r"(?://|/\*)\s*(?:eslint-disable|eslint-enable|@ts-expect-error|@ts-ignore|@ts-nocheck"
    r"|@ts-check|@vitest-environment|@vite-ignore|prettier-ignore|(?:istanbul|c8|v8) ignore"
    r"|[@#]__PURE__)|///\s*<reference\s"
)
JS_PUBLIC_TAG = re.compile(r"/\*\*\s*@public\s*\*/$")
PYTHON_DIRECTIVE = re.compile(
    r"#\s*(?:noqa\b|type:\s*ignore\b|pragma:|nosec\b|fmt:\s*(?:off|on|skip)\b|pylint:|isort:|ruff:|pyright:)"
)
PYTHON_CODING = re.compile(r"#.*coding[:=]")
SHELL_DIRECTIVE = re.compile(r"#\s*shellcheck\s")

JS_EXPRESSION_KEYWORDS = frozenset({
    "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case",
    "do", "else", "yield", "await", "extends", "default",
})


@dataclass(frozen=True)
class Comment:
    start: int
    end: int
    kind: str
    allowed: bool = False


class _JsLexer:
    def __init__(self, text: str, jsx: bool) -> None:
        self.s = text
        self.n = len(text)
        self.i = 0
        self.jsx = jsx
        self.found: list[tuple[int, int, str]] = []

    def run(self) -> list[tuple[int, int, str]]:
        if self.s.startswith("#!"):
            self.found.append((0, self._line_end(0), "shebang"))
            self.i = self._line_end(0)
        self.code(nested=False)
        return self.found

    def _line_end(self, start: int) -> int:
        end = self.s.find("\n", start)
        return self.n if end < 0 else end

    def _comment(self) -> bool:
        s, i = self.s, self.i
        if s.startswith("//", i):
            end = self._line_end(i)
            self.found.append((i, end, "line"))
            self.i = end
            return True
        if s.startswith("/*", i):
            end = s.find("*/", i + 2)
            end = self.n if end < 0 else end + 2
            self.found.append((i, end, "block"))
            self.i = end
            return True
        return False

    def code(self, nested: bool) -> None:
        s = self.s
        depth = 0
        expression_allowed = True
        while self.i < self.n:
            c = s[self.i]
            if c in " \t\r\n\ufeff":
                self.i += 1
            elif self._comment():
                pass
            elif c in "\"'":
                self.string(c)
                expression_allowed = False
            elif c == "`":
                self.template()
                expression_allowed = False
            elif c == "/":
                if expression_allowed and self.regex():
                    expression_allowed = False
                else:
                    self.i += 1
                    expression_allowed = True
            elif c == "<" and self.jsx and expression_allowed and self._jsx_start():
                self.jsx_element()
                expression_allowed = False
            elif c == "{":
                depth += 1
                self.i += 1
                expression_allowed = True
            elif c == "}":
                self.i += 1
                if depth == 0 and nested:
                    return
                depth -= 1
                expression_allowed = True
            elif c.isalpha() or c in "_$" or ord(c) > 127:
                start = self.i
                while self.i < self.n and (s[self.i].isalnum() or s[self.i] in "_$" or ord(s[self.i]) > 127):
                    self.i += 1
                expression_allowed = s[start:self.i] in JS_EXPRESSION_KEYWORDS
            elif c.isdigit() or (c == "." and self.i + 1 < self.n and s[self.i + 1].isdigit()):
                while self.i < self.n and (s[self.i].isalnum() or s[self.i] in "._"):
                    self.i += 1
                expression_allowed = False
            elif c in ")]":
                self.i += 1
                expression_allowed = False
            else:
                self.i += 1
                expression_allowed = True

    def string(self, quote: str) -> None:
        s = self.s
        self.i += 1
        while self.i < self.n:
            c = s[self.i]
            if c == "\\":
                self.i += 2
            elif c == quote:
                self.i += 1
                return
            elif c == "\n":
                return
            else:
                self.i += 1

    def template(self) -> None:
        s = self.s
        self.i += 1
        while self.i < self.n:
            c = s[self.i]
            if c == "\\":
                self.i += 2
            elif c == "`":
                self.i += 1
                return
            elif s.startswith("${", self.i):
                self.i += 2
                self.code(nested=True)
            else:
                self.i += 1

    def regex(self) -> bool:
        s = self.s
        j = self.i + 1
        in_class = False
        while j < self.n:
            c = s[j]
            if c == "\n":
                return False
            if c == "\\":
                j += 2
                continue
            if c == "[":
                in_class = True
            elif c == "]":
                in_class = False
            elif c == "/" and not in_class:
                j += 1
                while j < self.n and s[j].isalpha():
                    j += 1
                self.i = j
                return True
            j += 1
        return False

    def _jsx_start(self) -> bool:
        nxt = self.s[self.i + 1:self.i + 2]
        return nxt == ">" or nxt.isalpha() or nxt == "_"

    def jsx_element(self) -> None:
        s = self.s
        self.i += 1
        while self.i < self.n:
            c = s[self.i]
            if c in " \t\r\n":
                self.i += 1
            elif self._comment():
                pass
            elif s.startswith("/>", self.i):
                self.i += 2
                return
            elif c == ">":
                self.i += 1
                break
            elif c == "{":
                self.i += 1
                self.code(nested=True)
            elif c in "\"'":
                end = s.find(c, self.i + 1)
                self.i = self.n if end < 0 else end + 1
            else:
                self.i += 1
        while self.i < self.n:
            c = s[self.i]
            if c == "{":
                self.i += 1
                self.code(nested=True)
            elif s.startswith("</", self.i):
                end = s.find(">", self.i)
                self.i = self.n if end < 0 else end + 1
                return
            elif c == "<":
                self.jsx_element()
            else:
                self.i += 1


def _scan_js(text: str, jsx: bool) -> list[Comment]:
    comments = []
    for start, end, kind in _JsLexer(text, jsx).run():
        body = text[start:end]
        allowed = kind == "shebang" or bool(JS_DIRECTIVE.match(body) or JS_PUBLIC_TAG.match(body))
        comments.append(Comment(start, end, kind, allowed))
    return comments


def _skip_quoted(s: str, i: int, quote: str, escapes: bool = True) -> int:
    i += 1
    while i < len(s):
        if escapes and s[i] == "\\":
            i += 2
        elif s[i] == quote:
            return i + 1
        else:
            i += 1
    return len(s)


def _scan_c_like(text: str, *, rust: bool) -> list[Comment]:
    s, n, i = text, len(text), 0
    comments: list[Comment] = []
    while i < n:
        c = s[i]
        if s.startswith("//", i):
            end = s.find("\n", i)
            end = n if end < 0 else end
            comments.append(Comment(i, end, "line"))
            i = end
        elif s.startswith("/*", i):
            start, i, depth = i, i + 2, 1
            while i < n and depth:
                if rust and s.startswith("/*", i):
                    depth += 1
                    i += 2
                elif s.startswith("*/", i):
                    depth -= 1
                    i += 2
                else:
                    i += 1
            comments.append(Comment(start, i, "block"))
        elif c == '"':
            i = _skip_quoted(s, i, '"')
        elif rust and c in "rbc" and (i == 0 or not (s[i - 1].isalnum() or s[i - 1] == "_")):
            j = i + 1
            if c in "bc" and j < n and s[j] == "r":
                j += 1
            raw = s[i + 1:j + 1] != "" and (j > i + 1 or c == "r")
            hashes = 0
            while raw and j < n and s[j] == "#":
                hashes += 1
                j += 1
            if raw and j < n and s[j] == '"':
                close = s.find('"' + "#" * hashes, j + 1)
                i = n if close < 0 else close + 1 + hashes
            elif c in "bc" and j == i + 1 and j < n and s[j] in "\"'":
                i = _skip_quoted(s, j, s[j])
            else:
                i += 1
                while i < n and (s[i].isalnum() or s[i] == "_"):
                    i += 1
        elif c == "'":
            if rust:
                if s[i + 1:i + 2] == "\\":
                    close = s.find("'", i + 3)
                    i = n if close < 0 else close + 1
                elif s[i + 2:i + 3] == "'":
                    i += 3
                else:
                    i += 1
            else:
                i = _skip_quoted(s, i, "'")
        elif not rust and c == "#" and (i == 0 or s[i - 1] == "\n"):
            end = s.find("\n", i)
            while end > 0 and s[end - 1] == "\\":
                end = s.find("\n", end + 1)
            if s.startswith("#include", i) or s.startswith("#import", i):
                i = n if end < 0 else end
            else:
                i += 1
        else:
            i += 1
    return comments


def _scan_css(text: str) -> list[Comment]:
    s, n, i = text, len(text), 0
    comments: list[Comment] = []
    while i < n:
        if s.startswith("/*", i):
            end = s.find("*/", i + 2)
            end = n if end < 0 else end + 2
            comments.append(Comment(i, end, "block"))
            i = end
        elif s[i] in "\"'":
            i = _skip_quoted(s, i, s[i])
        else:
            i += 1
    return comments


def _scan_shell(text: str) -> list[Comment]:
    s, n, i = text, len(text), 0
    comments: list[Comment] = []
    heredocs: list[tuple[str, bool]] = []
    while i < n:
        c = s[i]
        if c == "\n":
            i += 1
            for delimiter, strip_tabs in heredocs:
                while i < n:
                    end = s.find("\n", i)
                    end = n if end < 0 else end
                    line = s[i:end]
                    i = min(end + 1, n)
                    if (line.lstrip("\t") if strip_tabs else line) == delimiter:
                        break
            heredocs = []
        elif c == "#" and (i == 0 or s[i - 1] in " \t\n;&|()"):
            end = s.find("\n", i)
            end = n if end < 0 else end
            body = s[i:end]
            allowed = (i == 0 and body.startswith("#!")) or bool(SHELL_DIRECTIVE.match(body))
            comments.append(Comment(i, end, "shebang" if i == 0 and body.startswith("#!") else "line", allowed))
            i = end
        elif c == "\\":
            i += 2
        elif c == "'":
            ansi = i > 0 and s[i - 1] == "$"
            i = _skip_quoted(s, i, "'", escapes=ansi)
        elif c in "\"`":
            i = _skip_quoted(s, i, c)
        elif s.startswith("<<", i) and not s.startswith("<<<", i):
            j = i + 2
            strip_tabs = j < n and s[j] == "-"
            if strip_tabs:
                j += 1
            while j < n and s[j] in " \t":
                j += 1
            match = re.match(r"""(['"]?)\\?([A-Za-z_][\w-]*)\1""", s[j:])
            if match:
                heredocs.append((match.group(2), strip_tabs))
                i = j + match.end()
            else:
                i += 2
        else:
            i += 1
    return comments


def _line_offsets(text: str) -> list[int]:
    offsets = [0]
    for line in text.splitlines(keepends=True):
        offsets.append(offsets[-1] + len(line))
    return offsets


def _offset(text: str, offsets: list[int], line: int, byte_col: int) -> int:
    start = offsets[line - 1]
    raw = text[start:offsets[line] if line < len(offsets) else len(text)]
    return start + len(raw.encode("utf-8")[:byte_col].decode("utf-8", errors="ignore"))


def _scan_python(text: str) -> list[Comment]:
    offsets = _line_offsets(text)
    comments: list[Comment] = []
    for token in tokenize.generate_tokens(io.StringIO(text).readline):
        if token.type != tokenize.COMMENT:
            continue
        line, col = token.start
        start = offsets[line - 1] + col
        body = token.string
        if line == 1 and body.startswith("#!"):
            comments.append(Comment(start, start + len(body), "shebang", True))
            continue
        allowed = bool(PYTHON_DIRECTIVE.match(body)) or (line <= 2 and bool(PYTHON_CODING.match(body)))
        comments.append(Comment(start, start + len(body), "line", allowed))
    tree = ast.parse(text)
    reads_doc = any(isinstance(node, ast.Name) and node.id == "__doc__" for node in ast.walk(tree))
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
                and isinstance(node.value.value, str)):
            continue
        allowed = reads_doc and bool(tree.body) and tree.body[0] is node
        start = _offset(text, offsets, node.lineno, node.col_offset)
        end = _offset(text, offsets, node.end_lineno, node.end_col_offset)
        comments.append(Comment(start, end, "docstring", allowed))
    return sorted(comments, key=lambda comment: comment.start)


def scan(path: str, text: str) -> list[Comment]:
    language = LANGUAGES.get(Path(path).suffix)
    if language in ("js", "jsx"):
        return _scan_js(text, language == "jsx")
    if language == "rust":
        return _scan_c_like(text, rust=True)
    if language == "c":
        return _scan_c_like(text, rust=False)
    if language == "css":
        return _scan_css(text)
    if language == "shell":
        return _scan_shell(text)
    if language == "python":
        return _scan_python(text)
    return []


def covered(path: str) -> bool:
    return Path(path).suffix in LANGUAGES and not path.startswith(EXCLUDED_PREFIXES)


def repository_paths(root: Path) -> list[str]:
    output = subprocess.run(["git", "-C", str(root), "ls-files", "-z", "--cached", "--others",
                             "--exclude-standard"], check=True, capture_output=True, text=True).stdout
    return sorted(path for path in output.split("\0") if path and covered(path))


def violations(root: Path, paths: list[str]) -> list[str]:
    found = []
    for path in paths:
        file = root / path
        if not file.is_file():
            continue
        text = file.read_text(encoding="utf-8")
        for comment in scan(path, text):
            if comment.allowed:
                continue
            line = text.count("\n", 0, comment.start) + 1
            snippet = text[comment.start:comment.end].splitlines()[0].strip()[:120]
            found.append(f"{path}:{line}: {snippet}")
    return found


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="*", help="repository-relative files (default: all tracked and untracked, not ignored, covered files)")
    parser.add_argument("--root", type=Path, default=ROOT, help="repository root")
    args = parser.parse_args(argv)
    paths = [path for path in args.paths if covered(path)] if args.paths else repository_paths(args.root)
    found = violations(args.root, paths)
    for line in found:
        print(line)
    if found:
        print(f"{len(found)} comment(s) found; record decisions in docs/adr/ instead "
              "(docs/adr/0001-no-code-comments.md).", file=sys.stderr)
        return 1
    print(f"No comments in {len(paths)} covered file(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
