from __future__ import annotations

from collections.abc import Iterator
import re


_RAW_STRING = re.compile(r'(?:br|cr|r)(\#*)"')
_QUOTED_LITERAL = re.compile(r'''(?:b|c)?"(?:\\.|[^"\\])*"|b?'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\])' ''', re.S | re.X)
_WORD = re.compile(r'(?:r#)?[^\W\d]\w*|::')


def rust_tokens(text: str, offsets: list[int] | None = None) -> list[str]:
    tokens = []
    i = 0
    while i < len(text):
        if text[i].isspace():
            i += 1
            continue
        if text.startswith('//', i):
            end = text.find('\n', i)
            i = len(text) if end < 0 else end
            continue
        if text.startswith('/*', i):
            depth = 1
            i += 2
            while depth and i < len(text):
                if text.startswith('/*', i):
                    depth += 1
                    i += 2
                elif text.startswith('*/', i):
                    depth -= 1
                    i += 2
                else:
                    i += 1
            if depth:
                raise ValueError('unterminated block comment')
            continue
        if offsets is not None:
            offsets.append(i)
        raw = _RAW_STRING.match(text, i)
        if raw:
            end = text.find('"' + raw[1], raw.end())
            if end < 0:
                raise ValueError('unterminated raw string')
            end += 1 + len(raw[1])
            tokens.append(text[i:end])
            i = end
            continue
        literal = _QUOTED_LITERAL.match(text, i)
        if literal:
            tokens.append(literal[0])
            i = literal.end()
            continue
        word = _WORD.match(text, i)
        if word:
            tokens.append(word[0].removeprefix('r#'))
            i = word.end()
        else:
            if text[i] == '"':
                raise ValueError('unterminated string')
            tokens.append(text[i])
            i += 1
    return tokens


def group_end(tokens: list[str], start: int) -> int:
    pairs = {'(': ')', '[': ']', '{': '}'}
    stack = [pairs[tokens[start]]]
    for i in range(start + 1, len(tokens)):
        token = tokens[i]
        if token in pairs:
            stack.append(pairs[token])
        elif token in pairs.values():
            if token != stack.pop():
                raise ValueError('mismatched Rust delimiter')
            if not stack:
                return i
    raise ValueError('unterminated Rust delimiter')


def _angle_end(tokens: list[str], start: int) -> int:
    depth = 1
    i = start + 1
    while i < len(tokens):
        token = tokens[i]
        if token in ('{', '(', '['):
            i = group_end(tokens, i)
        elif token == '<':
            depth += 1
        elif token == '>' and tokens[i - 1] != '-':
            depth -= 1
            if not depth:
                return i + 1
        i += 1
    raise ValueError('unterminated Rust generic arguments')


def single_token_first_arguments(tokens: list[str], names: set[str]) -> Iterator[tuple[int, str]]:
    for i, token in enumerate(tokens):
        if token not in names or (i and tokens[i - 1] == '.'):
            continue
        opening = i + 1
        if tokens[opening:opening + 2] == ['::', '<']:
            try:
                opening = _angle_end(tokens, opening + 1)
            except ValueError:
                continue
        if (tokens[opening:opening + 1] == ['('] and opening + 2 < len(tokens)
                and tokens[opening + 2] in {',', ')'}):
            yield i, tokens[opening + 1]


def after_generic_parameters(tokens: list[str], start: int) -> int:
    if tokens[start:start+1] != ['<']:
        return start
    depth = 1
    i = start + 1
    while i < len(tokens):
        if tokens[i] in ('{', '(', '['):
            i = group_end(tokens, i) + 1
            continue
        if tokens[i] == '<':
            depth += 1
        if tokens[i] == '>' and tokens[i-1] != '-':
            depth -= 1
            if not depth:
                return i + 1
        i += 1
    return i


def path_tail(tokens: list[str], start: int) -> tuple[str, int]:
    i = start + (tokens[start:start+1] == ['::'])
    if i == len(tokens) or not re.fullmatch(r'[^\W\d]\w*', tokens[i]):
        return '', i
    while tokens[i+1:i+2] == ['::'] and i+2 < len(tokens) and re.fullmatch(r'[^\W\d]\w*', tokens[i+2]):
        i += 2
    return tokens[i], i+1


def declaration_list(tokens: list[str], start: int) -> dict[int, str]:
    kind = tokens[start]
    if kind not in ('struct', 'union', 'fn') or not re.fullmatch(r'[^\W\d]\w*', tokens[start + 1]):
        return {}
    i = start + 2
    if tokens[i:i + 1] == ['<']:
        i = _angle_end(tokens, i)
    if tokens[i:i + 1] == ['(']:
        return {i: 'type'}
    if kind == 'fn':
        return {}
    if tokens[i:i + 1] == ['where']:
        while i < len(tokens) and tokens[i] not in ('{', ';'):
            if tokens[i] == '<':
                i = _angle_end(tokens, i)
            elif tokens[i] in ('(', '['):
                i = group_end(tokens, i) + 1
            else:
                i += 1
    return {i: 'type'} if tokens[i:i + 1] == ['{'] else {}


def skip_test_item(tokens: list[str], i: int, list_kind: str | None) -> int:
    named_entry = tokens[i + 1:i + 2] == [':']
    if list_kind is None or (list_kind != 'type' and not named_entry and tokens[i] in (
        'pub', 'fn', 'mod', 'use', 'struct', 'union', 'enum', 'impl', 'trait', 'type',
        'const', 'static', 'extern', 'unsafe', 'async', 'default', 'let',
    )):
        while i < len(tokens) and tokens[i] not in ('{', ';'):
            i = group_end(tokens, i) + 1 if tokens[i] in ('(', '[') else i + 1
        if i == len(tokens):
            raise ValueError('unterminated cfg(test) item')
        return group_end(tokens, i) + 1 if tokens[i] == '{' else i + 1

    value_start = i + 2 if named_entry else i
    while i < len(tokens):
        token = tokens[i]
        if token in (',', ';'):
            return i + 1
        starts_generic_path = i == value_start or tokens[i - 1:i] == ['::']
        if token == '<' and (list_kind == 'type' or starts_generic_path):
            i = _angle_end(tokens, i)
        elif token in ('{', '(', '['):
            end = group_end(tokens, i) + 1
            if token == '{' and not named_entry and list_kind != 'type':
                return end
            i = end
        else:
            i += 1
    return i


def cfg_test_only(attribute: list[str]) -> bool:
    def values(tokens):
        if tokens == ['test']:
            return {False}
        if len(tokens) >= 3 and tokens[0] in ('all', 'any', 'not') and tokens[1] == '(':
            groups, start, depth = [], 2, 0
            for i in range(2, len(tokens) - 1):
                if tokens[i] == '(':
                    depth += 1
                elif tokens[i] == ')':
                    depth -= 1
                elif tokens[i] == ',' and depth == 0:
                    groups.append(values(tokens[start:i]))
                    start = i + 1
            if start < len(tokens) - 1:
                groups.append(values(tokens[start:-1]))
            if tokens[0] == 'not' and len(groups) == 1:
                return {not value for value in groups[0]}
            result = {tokens[0] == 'all'}
            for group in groups:
                result = {a and b if tokens[0] == 'all' else a or b for a in result for b in group}
            return result
        return {True, False}
    return attribute[:2] == ['cfg', '('] and values(attribute[2:-1]) == {False}


def use_leaves(tokens: list[str], prefix: tuple = ()) -> list[tuple[tuple, str]]:
    result = []
    i = 0
    path = prefix

    def leaf(value, alias=None):
        if len(value) > 1 and value[-1] == 'self':
            value = value[:-1]
        return value, alias or value[-1]
    while i < len(tokens):
        token = tokens[i]
        if token == '::':
            i += 1
        elif token == '{':
            end = group_end(tokens, i)
            result.extend(use_leaves(tokens[i + 1:end], path))
            i = end + 1
            path = prefix
        elif token == ',':
            if path != prefix:
                result.append(leaf(path))
            path = prefix
            i += 1
        elif token == 'as':
            if not path or i + 1 >= len(tokens):
                raise ValueError('unsupported use alias')
            result.append(leaf(path, tokens[i + 1]))
            path = prefix
            i += 2
        elif token == '*':
            result.append((path + ('*',), '*'))
            path = prefix
            i += 1
        elif not re.fullmatch(r'[^\W\d]\w*', token):
            raise ValueError(f'unsupported use tree token {token!r}')
        else:
            path += (token,)
            i += 1
    if path != prefix:
        result.append(leaf(path))
    return result
