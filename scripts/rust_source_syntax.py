from __future__ import annotations

import re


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
        raw = re.match(r'(?:br|cr|r)(\#*)"', text[i:])
        if raw:
            end = text.find('"' + raw[1], i + raw.end())
            if end < 0:
                raise ValueError('unterminated raw string')
            end += 1 + len(raw[1])
            tokens.append(text[i:end])
            i = end
            continue
        literal = re.match(r'''(?:b|c)?"(?:\\.|[^"\\])*"|b?'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\])' ''', text[i:], re.S | re.X)
        if literal:
            tokens.append(literal[0])
            i += literal.end()
            continue
        word = re.match(r'(?:r#)?[^\W\d]\w*|::', text[i:])
        if word:
            tokens.append(word[0].removeprefix('r#'))
            i += word.end()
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
