from __future__ import annotations

from bisect import bisect_left
import re

from scripts.locking_contract import LockSite, check_sites, fingerprint
from scripts.rust_source_syntax import rust_tokens, use_leaves

WORD = re.compile(r"[^\W\d]\w*\Z")
OPEN = {"(": ")", "[": "]", "{": "}"}
FILE = ("std", "fs", "File")
FILE_EXT = ("fs2", "FileExt")
LOCK_METHODS = {"lock", "lock_shared", "lock_exclusive", "try_lock", "try_lock_shared", "try_lock_exclusive"}
SHARED = set("exclusive_until_free acquire exclusive shared file_lease inherited_lease kanban".split())
PROBES = {"flock", "fcntl", "create_new", "writer_lock", "exclusive_until_free"}
FILE_HINTS = {"File", "FileExt", "OpenOptions"}
WRITER = "src-tauri/src/writer_lock.rs"


def word(token):
    return bool(WORD.fullmatch(token))


def path_parts(tokens):
    if tokens and tokens[0] == "::":
        tokens = tokens[1:]
    if tokens and len(tokens) % 2 and all(map(word, tokens[::2])) and set(tokens[1::2]) <= {"::"}:
        return tuple(tokens[::2])
    return ()


class Source:
    def __init__(self, tokens):
        self.tokens = [token for token in tokens if token]
        self.indices = [index for index, token in enumerate(tokens) if token]
        self.ends, self.parents = self.groups()
        self.uses, self.functions, self.types, self.values = {}, {}, {}, {}
        self.scan_bindings()

    def groups(self):
        ends, parents, stack = {}, [], []
        for index, token in enumerate(self.tokens):
            parents.append(stack[-1] if stack else -1)
            if token in OPEN:
                stack.append(index)
            elif token in OPEN.values():
                if not stack or OPEN[self.tokens[stack[-1]]] != token:
                    raise ValueError("mismatched Rust delimiter while checking locks")
                ends[stack.pop()] = index
        if stack:
            raise ValueError("unclosed Rust delimiter while checking locks")
        return ends, parents

    def scan_bindings(self):
        tokens = self.tokens
        for index, token in enumerate(tokens):
            tail = tokens[index+1:index+3]
            parent = self.parents[index]
            if token == "use" and tail and (word(tail[0]) or tail[0] in ("::", "{")):
                end = self.until(index+1, {";", "}"})
                if end < len(tokens) and tokens[end] == ";":
                    for target, alias in use_leaves(tokens[index+1:end]):
                        self.uses.setdefault(parent, {})[alias] = target
            if token == "fn" and len(tail) == 2 and word(tail[0]) and tail[1] in ("(", "<"):
                body = self.until(index+2, {"{", ";", "}"})
                if body in self.ends and tokens[body] == "{":
                    self.functions[body] = index
                    for cursor in range(index+2, body-1):
                        if word(tokens[cursor]) and tokens[cursor+1] == ":":
                            self.types[body, tokens[cursor]] = self.type_at(cursor+2)
            if token in {"let", "const"} and tail and tail[0] == "mut":
                self.binding(index+2, parent)
            elif token in {"let", "const"} and tail and word(tail[0]):
                self.binding(index+1, parent)

    def until(self, index, stops):
        while index < len(self.tokens) and self.tokens[index] not in stops:
            index = self.ends.get(index, index) + 1
        return index

    def type_at(self, index):
        index += self.tokens[index:index+1] == ["&"]
        index += self.tokens[index:index+1] == ["mut"]
        return path_parts(self.tokens[index:self.path_end(index)])

    def path_end(self, index):
        while index+2 < len(self.tokens) and self.tokens[index+1] == "::" and word(self.tokens[index+2]):
            index += 2
        return index+1

    def binding(self, start, parent):
        tokens = self.tokens
        if start+1 >= len(tokens):
            return
        binding = parent, tokens[start]
        delimiter = tokens[start+1]
        if delimiter == ":":
            self.types[binding] = self.type_at(start+2)
        if delimiter in (":", "="):
            equal = self.until(start+1, {"=", ";", "}"})
            if tokens[equal:equal+1] == ["="]:
                end = self.until(equal+1, {";", "}"})
                value = tokens[equal+1:end]
                self.values[binding] = (equal, value) if binding not in self.values else (-1, [])

    def ancestors(self, index):
        parent = self.parents[index]
        while parent >= 0:
            yield parent
            parent = self.parents[parent]
        yield -1

    def resolve(self, path, index):
        if not path:
            return ()
        for parent in self.ancestors(index):
            aliases = self.uses.get(parent, {})
            if path[0] in aliases:
                return aliases[path[0]] + path[1:]
            if aliases.get("*") == ("libc", "*") and path[0] in {"fcntl", "flock"} | set(FLAGS):
                return ("libc", *path)
        return path

    def value(self, name, index):
        for parent in self.ancestors(index):
            where, value = self.values.get((parent, name), (-1, []))
            if 0 <= where < index:
                return where, value
            if (parent, name) in self.types or (parent, name) in self.values:
                break
        return index, []

    def file_receiver(self, index):
        name = self.tokens[index]
        if not word(name):
            return False
        for parent in self.ancestors(index):
            if (parent, name) in self.types:
                return self.resolve(self.types[parent, name], index) == FILE
            if (parent, name) in self.values:
                where, value = self.value(name, index)
                end = self.path_end(where+1)
                constructor = self.resolve(path_parts(self.tokens[where+1:end]), where)
                return bool(value and (constructor[:-1] == FILE and constructor[-1] in {"open", "create", "create_new"}
                                       or constructor in (FILE + ("options",), ("std", "fs", "OpenOptions", "new"))
                                       and [".", "open"] in [value[i:i+2] for i in range(len(value))]))
        return False

    def qualified_call(self, end):
        start = end
        while start >= 2 and self.tokens[start-1] == "::" and word(self.tokens[start-2]):
            start -= 2
        path = self.resolve(path_parts(self.tokens[start:end+1]), end)
        if len(path) == 1:
            where, value = self.value(path[0], end)
            path = self.resolve(path_parts(value), where) or path
        return start, path

    def arguments(self, start):
        tokens, end = self.tokens, self.ends[start]
        arguments = []
        index = cursor = start+1
        while cursor < end:
            if tokens[cursor] == ",":
                arguments.append(tokens[index:cursor])
                index = cursor+1
            cursor = self.ends.get(cursor, cursor) + 1
        if index != end:
            arguments.append(tokens[index:end])
        return arguments

    def flags(self, tokens, index):
        pieces, start, depth = [], 0, 0
        for i, token in enumerate(tokens):
            if token in OPEN:
                depth += 1
            elif token in OPEN.values():
                depth -= 1
                if start == 0 and i == len(tokens)-1 and depth == 0 and tokens[0] == "(":
                    return self.flags(tokens[1:-1], index)
            elif token == "|" and depth == 0:
                pieces.append(tokens[start:i])
                start = i+1
        if pieces:
            return set().union(*(self.flags(piece, index) for piece in [*pieces, tokens[start:]]))
        path = self.resolve(path_parts(tokens), index)
        if len(path) == 1:
            where, value = self.value(path[0], index)
            return self.flags(value, where) if value else set()
        return {path[-1]} if path[:-1] == ("libc",) else set()

    def loop_wait(self, index):
        waits = []
        for parent in self.ancestors(index):
            head = self.tokens[max(0, parent-2):parent]
            if head[-1:] == ["loop"] or head == ["while", "true"]:
                waits.append(retry_wait(self.tokens[parent+1:self.ends[parent]]))
        if "unbounded" in waits:
            return "unbounded"
        return "bounded" if "bounded" in waits else "immediate"

    def scope(self, index):
        for parent in self.ancestors(index):
            if parent in self.functions:
                start = self.functions[parent]
                return self.tokens[start+1], self.tokens[start:self.ends[parent]+1]
        return "<module>", self.tokens


FLAGS = ("LOCK_EX", "LOCK_SH", "LOCK_NB", "LOCK_UN", "F_SETLK", "F_SETLKW", "F_OFD_SETLK", "F_OFD_SETLKW",
         "O_EXCL")


def retry_wait(tokens):
    text = " ".join(tokens)
    if re.search(r"\bWouldBlock = > return\b", text) and re.search(r"\bInterrupted = > continue\b", text):
        return "immediate"
    if re.search(r"\bif (?:[\w:]+ )*Instant :: now \( \) > =? *\w+ \{ (?:return|break)\b", text):
        return "bounded"
    return "unbounded"


def raw_wait(primitive, flags):
    if primitive == "libc::flock":
        if "LOCK_UN" in flags:
            return None
        if "LOCK_NB" in flags:
            return "immediate"
        return "unbounded" if flags & {"LOCK_EX", "LOCK_SH"} else "unknown"
    if flags & {"F_SETLKW", "F_OFD_SETLKW"}:
        return "unbounded"
    return "immediate" if flags & {"F_SETLK", "F_OFD_SETLK"} else None


def classed_call(source, end, start, path):
    tokens = source.tokens
    leaf = path[-1] if path else ""
    method = start > 1 and tokens[start-1] == "."
    raw = "::".join(path)
    if not method and raw in {"libc::flock", "libc::fcntl"}:
        arguments = source.arguments(end+1)
        flags = source.flags(arguments[1], end) if len(arguments) >= 2 else set()
        wait = raw_wait(raw, flags)
        return (raw, wait) if wait else None
    if not method and leaf in SHARED and path[-2:-1] == ("writer_lock",):
        if (leaf == "exclusive_until_free" or source.loop_wait(end) == "unbounded"
                or any(arg[-3:] == ["Duration", "::", "MAX"] for arg in source.arguments(end+1))):
            return "shared-adapter", "unbounded"
    file_lock = (tokens[end] in LOCK_METHODS and source.file_receiver(start-2)) if method else (
        leaf in LOCK_METHODS and path[:-1] in (FILE, FILE_EXT))
    if file_lock:
        wait = "immediate" if (tokens[end] if method else leaf).startswith("try_") else "unbounded"
        return "File lock", wait
    return None


def exclusive_create(source, index):
    tokens = source.tokens
    if tokens[index:index+3] != [".", "open", "("]:
        return None
    arguments = source.arguments(index+2)
    if len(arguments) != 1 or len(arguments[0]) != 1 or not arguments[0][0].endswith('.lock"'):
        return None
    before = tokens[max(0, index-5):index]
    if before != [".", "create_new", "(", "true", ")"]:
        return None
    for parent in source.ancestors(index):
        head = tokens[max(0, parent-2):parent]
        if (head[-1:] == ["loop"] or head == ["while", "true"]) and "AlreadyExists" in tokens[parent:source.ends[parent]]:
            return "exclusive-create", source.loop_wait(index)
    return None


def sites(path, tokens, offsets, newlines):
    names = set(tokens)
    if (path != WRITER and PROBES.isdisjoint(names)
            and (FILE_HINTS.isdisjoint(names) or LOCK_METHODS.isdisjoint(names))):
        return
    source = Source(tokens)
    for index, token in enumerate(source.tokens):
        if source.tokens[index+1:index+2] != ["("] or not word(token):
            continue
        start, resolved = source.qualified_call(index)
        if source.tokens[start-1:start] == ["fn"]:
            continue
        classified = classed_call(source, index, start, resolved)
        if (path == WRITER and token == "attempt" and source.scope(index)[0] == "poll"
                and source.loop_wait(index) == "unbounded"):
            classified = "shared-adapter", "unbounded"
        if not classified and token == "open" and source.tokens[index-1:index] == ["."]:
            classified = exclusive_create(source, index-1)
        if not classified:
            continue
        primitive, wait = classified
        if wait == "immediate" and primitive != "exclusive-create":
            wait = source.loop_wait(index)
        scope, syntax = source.scope(index)
        call = " ".join(source.tokens[start:source.ends[index+1]+1])
        line = bisect_left(newlines, offsets[source.indices[start]])+1
        yield LockSite(path, line, scope, call, primitive, wait, fingerprint(syntax))


def has_test(path, symbol):
    tokens = rust_tokens(path.read_text(encoding="utf-8"))
    headers = 0
    start = 0
    for index, token in enumerate(tokens):
        if token in {"{", "}", ";"}:
            start = index+1
        elif tokens[index:index+2] == ["fn", symbol]:
            attributes = " ".join(tokens[start:index])
            headers += bool(re.search(r"# \[ (?:[\w]+ :: )*test \]", attributes))
    return headers == 1


def check(root, placement):
    findings = []
    errors = []
    for path in sorted(placement.production):
        parts = path.relative_to(root).parts
        if parts[1] != "src" and parts[1:2] + parts[3:4] != ("crates", "src"):
            continue
        relative = path.relative_to(root).as_posix()
        try:
            findings.extend(sites(relative, *placement.production_tokens(path)))
        except (ValueError, RecursionError) as error:
            errors.append(f"{relative}: cannot verify locking syntax: {error}")
    return errors + check_sites(root, "rust", findings, lambda path, name: path in placement.tests and has_test(path, name))
