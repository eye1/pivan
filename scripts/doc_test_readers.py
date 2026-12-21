"""Bounded source discovery for CI test reads of repository documentation."""

import ast
from collections import defaultdict
from pathlib import PurePosixPath
import posixpath
import re

from scripts.doc_test_inputs import is_routable_doc
from scripts.rust_source_syntax import cfg_test_only, group_end, rust_tokens, skip_test_item

PY_READ = {'read_text', 'read_bytes', 'is_file', 'is_dir', 'exists', 'open', 'glob', 'rglob', 'iterdir'}
JS_READ = ('readFileSync', 'readFile', 'readdirSync', 'readdir', 'existsSync', 'statSync', 'globSync', 'glob')
RUST_READ = ('read_to_string', 'read', 'read_dir', 'open', 'exists', 'is_file', 'is_dir')
TEST_ROOTS = ('src/__tests__/', 'tools/pivan-harness/tests/', 'scripts/tests/')


def reader_domain(path: str) -> str | None:
    if path.startswith(TEST_ROOTS[0]) and path.endswith(('.ts', '.tsx', '.js', '.mjs')):
        return 'node'
    if path.startswith(TEST_ROOTS[1:]) and path.endswith('.py'):
        return 'harness'
    if path.startswith('src-tauri/') and path.endswith('.rs'):
        return 'rust'
    return None


def under(base: str, part: str) -> str:
    return posixpath.normpath(posixpath.join(base, part))


def python_literals(text: str, reader: str):
    tree = ast.parse(text, filename=reader)
    assignments = defaultdict(list)
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    assignments[target.id].append(node.value)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value is not None:
            assignments[node.target.id].append(node.value)

    def value(node, seen=frozenset()):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return node.value
        if isinstance(node, ast.Name) and node.id not in seen:
            if node.id == '__file__':
                return reader
            candidates = assignments[node.id]
            return value(candidates[0], seen | {node.id}) if len(candidates) == 1 else None
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
            left, right = value(node.left, seen), value(node.right, seen)
            if left is not None and right is not None:
                return under(left, right)
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Attribute) and node.value.attr == 'parents':
            base, index = value(node.value.value, seen), node.slice
            if base is not None and isinstance(index, ast.Constant) and type(index.value) is int:
                parents = PurePosixPath(base).parents
                return str(parents[index.value]) if 0 <= index.value < len(parents) else None
        if isinstance(node, ast.Attribute) and node.attr == 'parent':
            base = value(node.value, seen)
            return str(PurePosixPath(base).parent) if base is not None else None
        if isinstance(node, ast.Call):
            return python_path_call(node, lambda operand: value(operand, seen))
        return None

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if isinstance(node.func, ast.Attribute) and node.func.attr in PY_READ:
            base = value(node.func.value)
            if node.func.attr in {'glob', 'rglob'} and base is not None and node.args:
                pattern = value(node.args[0])
                if pattern is not None:
                    yield under(base, pattern)
            elif base is not None and node.func.attr != 'open':
                yield base
            elif base is not None and read_mode(node.args):
                yield base
        elif isinstance(node.func, ast.Name) and node.func.id == 'open' and node.args and read_mode(node.args[1:]):
            yield value(node.args[0])
        elif isinstance(node.func, ast.Attribute) and node.func.attr in {'copytree', 'copyfile', 'copy2'} and node.args:
            source = value(node.args[0])
            if source and source.startswith(('docs/', 'src-tauri/workspace-scaffold', 'src-tauri/harness-skills')):
                yield source


def read_mode(args) -> bool:
    return not args or isinstance(args[0], ast.Constant) and args[0].value in {'r', 'rb', 'rt'}


def python_path_call(node, value):
    if isinstance(node.func, ast.Name) and node.func.id in {'Path', 'PurePath', 'PurePosixPath'}:
        parts = [value(arg) for arg in node.args]
        if all(part is not None for part in parts):
            return posixpath.join(*parts) if parts else '.'
    if isinstance(node.func, ast.Attribute):
        base = value(node.func.value)
        if node.func.attr in {'resolve', 'absolute'}:
            return base
        if node.func.attr == 'joinpath' and base is not None:
            parts = [value(arg) for arg in node.args]
            if all(part is not None for part in parts):
                return under(base, posixpath.join('.', *parts))
    return None


JS_TOKEN = re.compile(r'''//[^\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[\w$]+|[^\s]''')


def string_token(token: str) -> str | None:
    if len(token) < 2 or token[0] not in "\"'`" or token[-1] != token[0] or '\\' in token:
        return None
    if token[0] == '`' and '${' in token:
        return token[1:-1].split('${', 1)[0] + '*'
    return token[1:-1]


def argument_lists(tokens, start):
    current, depth = [], 0
    for token in tokens[start:]:
        if token in {')', ']', '}'} and depth == 0:
            break
        if token == ',' and depth == 0:
            yield current
            current = []
        else:
            current.append(token)
        depth += (token in {'(', '[', '{'}) - (token in {')', ']', '}'})
    if current:
        yield current


def js_path(tokens, bindings, seen=frozenset()):
    if len(tokens) == 1:
        name = tokens[0]
        if name in bindings and name not in seen:
            return js_path(bindings[name], bindings, seen | {name})
        return string_token(name)
    if len(tokens) >= 3 and tokens[0] in {'join', 'resolve'} and tokens[1] == '(':
        parts = [js_path(part, bindings, seen) for part in argument_lists(tokens, 2)]
        if parts and parts[0] is not None:
            path = parts[0]
            for part in parts[1:]:
                path = under(path, part if part is not None else '*')
                if part is None:
                    break
            return path
    return None


def js_literals(text: str, reader: str):
    tokens = [match[0] for match in JS_TOKEN.finditer(text) if not match[0].startswith(('//', '/*'))]
    bindings = {'__dirname': [repr(posixpath.dirname(reader))]}
    for index, token in enumerate(tokens[:-1]):
        if token in {'from', 'import'} and (source := string_token(tokens[index + 1])):
            if source.startswith('.') and source.endswith(('.md', '.md?raw')):
                yield under(posixpath.dirname(reader), source.removesuffix('?raw'))
        if token == 'const' and tokens[index + 2:index + 3] == ['=']:
            end = index + 3
            while end < len(tokens) and tokens[end] not in {';', '{', '}'}:
                end += 1
            name = tokens[index + 1]
            if name in bindings:
                bindings[name] = []
            elif end < len(tokens) and tokens[end] == ';':
                bindings[name] = tokens[index + 3:end]
        if token in JS_READ and tokens[index + 1] == '(':
            first = next(argument_lists(tokens, index + 2), [])
            yield js_path(first, bindings)


def rust_test_tokens(reader: str, tokens: list[str]):
    parts = PurePosixPath(reader).parts
    if 'tests' in parts or parts[-1] == 'tests.rs' or parts[-1].endswith(('_test.rs', '_tests.rs')):
        yield tokens
        return
    index = 0
    while index < len(tokens) - 4:
        if tokens[index:index + 2] == ['#', '[']:
            stop = group_end(tokens, index + 1)
            attr = tokens[index + 2:stop]
            if attr == ['test'] or cfg_test_only(attr):
                end = skip_test_item(tokens, stop + 1, 'items')
                yield tokens[stop + 1:end]
                index = end
                continue
        index += 1


def rust_literals(text: str, reader: str):
    for tokens in rust_test_tokens(reader, rust_tokens(text)):
        for index, token in enumerate(tokens[:-2]):
            if token in {'include_str', 'include_bytes'} and tokens[index + 1:index + 3] == ['!', '(']:
                path = string_token(tokens[index + 3]) if index + 3 < len(tokens) else None
                if path is not None:
                    yield under(posixpath.dirname(reader), path)
            if token in RUST_READ and tokens[index - 1:index] == ['::'] and tokens[index + 1] == '(':
                if path := string_token(tokens[index + 2]):
                    yield under(rust_crate(reader), path)
            if token == 'join' and tokens[index + 1] == '(' and (path := string_token(tokens[index + 2])):
                expr = tokens[max(0, index - 20):index]
                offset = len(expr) - 1 - expr[::-1].index(';') if ';' in expr else -1
                expr = expr[offset + 1:]
                if '"CARGO_MANIFEST_DIR"' in expr:
                    base = rust_crate(reader)
                    for _ in range(expr.count('parent')):
                        base = posixpath.dirname(base)
                    yield under(base, path)


def rust_crate(reader: str) -> str:
    parts = reader.split('/')
    return '/'.join(parts[:3]) if parts[1] == 'crates' else parts[0]


def read_inputs(reader: str, text: str, doc_directories: set[str]):
    domain = reader_domain(reader)
    if domain is None:
        return set()
    if not re.search(r'\.md|\bdocs\b|harness-(?:prompts|skills)|workspace-scaffold', text):
        return set()
    scan = {'node': js_literals, 'rust': rust_literals, 'harness': python_literals}[domain]
    inputs = set()
    for literal in scan(text, reader):
        if not literal or not re.fullmatch(r'[\w.*? /-]+', literal):
            continue
        path = posixpath.normpath(literal)
        if path.startswith(('/', '../')) or path in {'.', '..'}:
            continue
        if '*' in path or '?' in path:
            base = posixpath.dirname(re.split(r'[*?]', path, maxsplit=1)[0] + '*')
            suffix = posixpath.splitext(path)[1]
            if base in doc_directories and (suffix in {'', '.md'} or base == 'docs' or base.startswith('docs/')):
                inputs.add(base + '/')
        elif path in doc_directories:
            if path == 'docs' or path.startswith(('docs/', 'src-tauri/harness-skills', 'src-tauri/harness-prompts',
                                                  'src-tauri/workspace-scaffold')):
                inputs.add(path + '/')
        elif is_routable_doc(path):
            inputs.add(path)
    return inputs
