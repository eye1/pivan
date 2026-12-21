import ast
from collections import defaultdict
from dataclasses import dataclass
from fnmatch import fnmatchcase
from pathlib import PurePosixPath
import posixpath
import re

from scripts.doc_test_inputs import is_routable_doc
from scripts.rust_source_syntax import cfg_test_only, group_end, rust_tokens, skip_test_item

PY_READ = {'read_text', 'read_bytes', 'is_file', 'is_dir', 'exists', 'open', 'glob', 'rglob', 'iterdir'}
JS_READ = ('readFileSync', 'readFile', 'copyFileSync', 'copyFile', 'readdirSync', 'readdir', 'existsSync', 'statSync', 'globSync', 'glob')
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


@dataclass(frozen=True)
class LiteralGlob:
    path: str
    recursive: bool = False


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
                    yield LiteralGlob(under(base, pattern), node.func.attr == 'rglob')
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


JS_TOKEN = re.compile(r'''//[^\n]*|/\*[\s\S]*?\*/|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|`(?:\\.|[^`\\])*`|[\w$]+|[^\s]''')


def string_token(token: str) -> str | None:
    if len(token) < 2 or token[0] not in "\"'`" or token[-1] != token[0] or '\\' in token:
        return None
    if token[0] == '`' and '${' in token:
        return token[1:-1].split('${', 1)[0] + '*'
    return token[1:-1]


def argument_lists(tokens, start):
    current, depth = [], 0
    for index in range(start, len(tokens)):
        token = tokens[index]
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
    if tokens == ['import', '.', 'meta', '.', 'url']:
        return js_path(bindings['__filename'], bindings, seen)
    if tokens == ['process', '.', 'cwd', '(', ')']:
        return '.'
    if tokens[:2] == ['path', '.']:
        tokens = tokens[2:]
    if tokens[:2] == ['dirname', '('] or tokens[:2] == ['fileURLToPath', '(']:
        part = js_path(next(argument_lists(tokens, 2), []), bindings, seen)
        return posixpath.dirname(part) if part is not None and tokens[0] == 'dirname' else part
    if tokens[:3] == ['new', 'URL', '(']:
        parts = list(argument_lists(tokens, 3))
        if len(parts) == 2:
            segment, base = (js_path(part, bindings, seen) for part in parts)
            if segment is not None and base is not None:
                path = under(base if base.endswith('/') else posixpath.dirname(base), segment)
                return path + '/' if segment.endswith('/') else path
        return None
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
    bindings = {'__dirname': [repr(posixpath.dirname(reader))], '__filename': [repr(reader)]}
    for index, token in enumerate(tokens[:-1]):
        if token in {'from', 'import'} and (source := string_token(tokens[index + 1])):
            if source.startswith('.'):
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
            path = js_path(first, bindings)
            if path is not None and token in {'copyFile', 'copyFileSync'} and '*' in path:
                continue
            yield LiteralGlob(path) if path is not None and token in {'glob', 'globSync'} else path


def rust_test_file(reader: str) -> bool:
    parts = PurePosixPath(reader).parts
    return 'tests' in parts or parts[-1] == 'tests.rs' or parts[-1].endswith(('_test.rs', '_tests.rs'))


def rust_test_tokens(reader: str, tokens: list[str]):
    if rust_test_file(reader):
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
    if not rust_test_file(reader) and not re.search(r'#\s*\[\s*(?:test\b|cfg\s*\([^]]*\btest\b)', text):
        return
    for tokens in rust_test_tokens(reader, rust_tokens(text)):
        for index, token in enumerate(tokens[:-2]):
            if token in {'include_str', 'include_bytes'} and tokens[index + 1:index + 3] == ['!', '(']:
                args = next(argument_lists(tokens, index + 3), [])
                if path := rust_include_path(args, reader):
                    yield path
            if token in RUST_READ and tokens[index - 1:index] == ['::'] and tokens[index + 1] == '(':
                args = next(argument_lists(tokens, index + 2), [])
                if len(args) == 1 and (path := string_token(args[0])):
                    yield under(rust_crate(reader), path)
                elif path := rust_manifest_path(args, reader):
                    yield path
            if token == 'join' and tokens[index + 1] == '(':
                expr = tokens[max(0, index - 20):index + 4]
                offset = len(expr) - 1 - expr[::-1].index(';') if ';' in expr else -1
                path = rust_manifest_path(expr[offset + 1:], reader)
                if path and (is_routable_doc(path) or path.startswith(('src-tauri/harness-', 'src-tauri/workspace-scaffold'))):
                    yield path


def rust_include_path(tokens: list[str], reader: str) -> str | None:
    if len(tokens) == 1 and (literal := string_token(tokens[0])) is not None:
        return under(posixpath.dirname(reader), literal)
    if tokens[:3] == ['concat', '!', '(']:
        parts = list(argument_lists(tokens, 3))
        if parts and parts[0] == ['env', '!', '(', '"CARGO_MANIFEST_DIR"', ')']:
            suffix = [string_token(part[0]) if len(part) == 1 else None for part in parts[1:]]
            if suffix and all(part is not None for part in suffix):
                return posixpath.normpath(rust_crate(reader) + ''.join(suffix))
    return None


def rust_manifest_path(tokens: list[str], reader: str) -> str | None:
    if '"CARGO_MANIFEST_DIR"' not in tokens:
        return None
    path = rust_crate(reader)
    for index, token in enumerate(tokens[:-1]):
        if tokens[index - 1:index] != ['.'] or tokens[index + 1] != '(':
            continue
        if token == 'parent':
            path = posixpath.dirname(path)
        if token == 'join':
            parts = tokens[index + 2:index + 4]
            if len(parts) != 2 or parts[1] != ')' or (literal := string_token(parts[0])) is None:
                return None
            path = under(path, literal)
    return path


def rust_crate(reader: str) -> str:
    parts = reader.split('/')
    return '/'.join(parts[:3]) if parts[1] == 'crates' else parts[0]


def read_inputs(reader: str, text: str, doc_directories: set[str], foreign_sources: set[str] | frozenset[str] = frozenset()):
    domain = reader_domain(reader)
    if domain is None:
        return set()
    if not foreign_sources and not re.search(r'\.md|\bdocs\b|harness-(?:prompts|skills)|workspace-scaffold', text):
        return set()
    scan = {'node': js_literals, 'rust': rust_literals, 'harness': python_literals}[domain]
    inputs = set()
    for read in scan(text, reader):
        literal = read.path if isinstance(read, LiteralGlob) else read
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
            if isinstance(read, LiteralGlob):
                inputs.update(p for p in foreign_sources if source_glob_matches(p, path, read.recursive))
        elif path in doc_directories:
            if path == 'docs' or path.startswith(('docs/', 'src-tauri/harness-skills', 'src-tauri/harness-prompts',
                                                  'src-tauri/workspace-scaffold')):
                inputs.add(path + '/')
        elif is_routable_doc(path) or path in foreign_sources:
            inputs.add(path)
    return inputs


def source_glob_matches(path: str, pattern: str, recursive: bool) -> bool:
    head = posixpath.dirname(re.split(r'[*?]', pattern, maxsplit=1)[0] + '*')
    if head and not path.startswith(head + '/'):
        return False
    candidate = path.removeprefix(head + '/') if head else path
    expected = pattern.removeprefix(head + '/') if head else pattern
    return fnmatchcase(candidate, expected) and (recursive or '**' in expected or candidate.count('/') == expected.count('/'))
