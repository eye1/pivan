#!/usr/bin/env python3
import ast
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = 'scripts/script-tests.txt'
EXCEPTIONS = 'scripts/script-test-enrollment-exceptions.json'
TEST_PATH = re.compile(r'scripts/(?:tests/test_\w+\.py|test-[\w-]+\.mjs)')
MODULE = re.compile(r'scripts\.tests\.(test_\w+)(?:\.\w+)*')
PYTEST_TREE = 'tools/pivan-harness/tests'
RULE = 'script test enrollment'


def named_module(name):
    match = MODULE.fullmatch(name)
    return f'scripts/tests/{match[1]}.py' if match else None


def workflow_commands(text):
    lines = text.splitlines()
    for index, line in enumerate(lines):
        match = re.match(r'^([ ]*)(?:- )?run:\s+(.+)$', line)
        if not match:
            continue
        if match[2] not in {'|', '|-', '>', '>-'}:
            yield match[2]
            continue
        body = []
        indent = len(match[1]) + (2 if line.lstrip().startswith('- ') else 0)
        for child in lines[index + 1:]:
            if child.strip() and len(child) - len(child.lstrip(' ')) <= indent:
                break
            if child.strip():
                body.append(child.strip())
        if match[2].startswith('>'):
            yield ' '.join(body)
        else:
            yield from '\n'.join(body).replace('\\\n', ' ').splitlines()


def enrolled_by_commands(commands, paths, read_text):
    seen = set()
    shim_tree = False
    for command in commands:
        try:
            args = shlex.split(command, comments=True, posix=True)
        except ValueError:
            continue
        if not args:
            continue
        if args[0] == 'node' and len(args) > 1:
            seen.add(args[1].removeprefix('./'))
        if args[0] not in {'python3', 'python'} or args[1:2] != ['-m']:
            continue
        if args[2:3] == ['unittest']:
            seen.update(unittest_inputs(args[3:], paths, read_text))
        if args[2:3] == ['pytest'] and not {'--collect-only', '--co', '--help', '--version'}.intersection(args):
            found, uses_shims = pytest_inputs(args[3:], paths, read_text)
            seen.update(found)
            shim_tree |= uses_shims
    return seen & paths, shim_tree


def unittest_inputs(args, paths, read_text):
    for arg in args:
        path = named_module(arg)
        if path not in paths:
            continue
        tree = ast.parse(read_text(path), filename=path)
        case_classes = {'TestCase'}
        tests = set()
        for node in tree.body:
            if isinstance(node, ast.ClassDef) and any(
                (isinstance(base, ast.Attribute) and base.attr == 'TestCase') or
                (isinstance(base, ast.Name) and base.id in case_classes) for base in node.bases
            ):
                case_classes.add(node.name)
                if any(isinstance(member, ast.FunctionDef) and member.name.startswith('test_') for member in node.body):
                    tests.add(node.name)
        selected = arg.split('.')[3:]
        if tests and (not selected or selected[0] in tests):
            yield path


def pytest_inputs(args, paths, read_text):
    tests = set()
    if f'@{MANIFEST}' in args:
        entries = read_text(MANIFEST).splitlines()
        if (len(entries) != len(set(entries)) or any(not TEST_PATH.fullmatch(path) or not path.endswith('.py')
                                                    or path not in paths for path in entries)):
            raise ValueError(f'{MANIFEST}: use distinct, tracked scripts/tests Python test paths, one per line')
        tests.update(entries)
    option_values = {'-p', '-n', '-o', '-k', '-m', '--dist', '--ignore', '--ignore-glob', '--deselect', '--harness-batch'}
    sources = {arg.removeprefix('./').split('::', 1)[0].rstrip('/') for index, arg in enumerate(args)
               if not arg.startswith('-') and (index == 0 or args[index - 1] not in option_values)}
    sources -= {arg.split('=', 1)[1] for arg in args if arg.startswith('--ignore=')}
    if 'scripts/tests' in sources:
        tests.update(path for path in paths if path.startswith('scripts/tests/'))
    tests.update(sources & paths)
    return tests, PYTEST_TREE in sources


def collected_symbols(text):
    return {node.name for node in ast.parse(text).body if
            (isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith('test_')) or
            (isinstance(node, ast.ClassDef) and (node.name.startswith('Test') or any(
                isinstance(member, ast.FunctionDef) and member.name.startswith('test_') for member in node.body)))}


def enrolled_by_shims(tracked, candidates, read_text):
    seen = set()
    for path in sorted(tracked):
        if not path.startswith(f'{PYTEST_TREE}/') or not Path(path).name.startswith('test_') or not path.endswith('.py'):
            continue
        text = read_text(path)
        if 'from scripts.tests.' not in text:
            continue
        for node in ast.parse(text, filename=path).body:
            if isinstance(node, ast.ImportFrom) and (target := named_module(node.module or '')) in candidates:
                if collected_symbols(read_text(target)).intersection(alias.name for alias in node.names):
                    seen.add(target)
    return seen


def parse_exceptions(raw):
    data = json.loads(raw)
    if (not isinstance(data, dict) or set(data) != {'schemaVersion', 'entries'}
            or type(data['schemaVersion']) is not int or data['schemaVersion'] != 1 or not isinstance(data['entries'], list)):
        raise ValueError(f'{EXCEPTIONS}: expected schemaVersion 1 and entries')
    exceptions = set()
    for item in data['entries']:
        if (not isinstance(item, dict) or set(item) != {'path', 'reason'} or not isinstance(item['path'], str)
                or not TEST_PATH.fullmatch(item['path']) or not isinstance(item['reason'], str) or not item['reason'].strip()):
            raise ValueError(f'{EXCEPTIONS}: each entry needs one literal test path and a nonempty reason')
        if item['path'] in exceptions:
            raise ValueError(f'{EXCEPTIONS}: remove duplicate entry {item["path"]}')
        exceptions.add(item['path'])
    return exceptions


def enrollment_violations(candidates, enrolled, exceptions, prior):
    missing = [f'{path}: {RULE}: enroll this test in CI or remove it if no longer used'
               for path in sorted(candidates - enrolled - exceptions)]
    stale = [f'{path}: {RULE}: remove the stale entry from {EXCEPTIONS}; already enrolled or removed'
             for path in sorted((exceptions & enrolled) | (exceptions - candidates))]
    growth = [f'{path}: {RULE}: remove the new entry from shrink-only {EXCEPTIONS} and enroll the test'
              for path in sorted(exceptions - prior)]
    return missing + stale + growth


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True, encoding='utf-8', timeout=60)


def base_exceptions(tracked):
    base = git('rev-parse', 'HEAD^').strip() if os.environ.get('GITHUB_REF') == 'refs/heads/main' else git(
        'merge-base', 'origin/main', 'HEAD').strip()
    old_paths = set(git('ls-tree', '-r', '-z', '--name-only', base).split('\0'))
    if EXCEPTIONS in old_paths:
        return parse_exceptions(git('show', f'{base}:{EXCEPTIONS}'))
    return {path for path in old_paths & tracked if TEST_PATH.fullmatch(path)}


def repository_enrollment(tracked, candidates):
    def read_text(path):
        return (ROOT / path).read_text(encoding='utf-8')

    workflow_files = sorted(path for path in tracked if path.startswith('.github/workflows/') and path.endswith(('.yaml', '.yml')))
    commands = [command for path in workflow_files for command in workflow_commands(read_text(path))]
    package = json.loads(read_text('package.json'))
    hosted, uses_shims = enrolled_by_commands(commands, candidates, read_text)
    advertised, _ = enrolled_by_commands(package.get('scripts', {}).values(), candidates, read_text)
    return hosted | advertised | (enrolled_by_shims(tracked, candidates, read_text) if uses_shims else set())


def main():
    try:
        tracked = set(git('ls-files', '-z', '--cached').split('\0')) - {''}
        candidates = {path for path in tracked if TEST_PATH.fullmatch(path)}
        enrolled = repository_enrollment(tracked, candidates)
        exceptions = parse_exceptions((ROOT / EXCEPTIONS).read_text(encoding='utf-8'))
        issues = enrollment_violations(candidates, enrolled, exceptions, base_exceptions(tracked))
    except (OSError, ValueError, SyntaxError, subprocess.SubprocessError) as exc:
        print(f'{RULE}: cannot check repository enrollment: {exc}', file=sys.stderr)
        return 1
    for issue in issues:
        print(issue, file=sys.stderr)
    if issues:
        return 1
    print(f'Script test enrollment: {len(candidates)} files, {len(enrolled)} enrolled, {len(exceptions)} manual-only')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
