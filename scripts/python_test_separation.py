from __future__ import annotations

import ast
from collections import defaultdict
import os
import posixpath
from pathlib import Path

from scripts.python_ast_paths import (
    FUNCTIONS, LOAD_APIS, argument, assigned_values, imported_names, path_values, qualified_name, scopes,
)

TEST_DIRS = {"tests", "__tests__", "test-fixtures", "fixtures", "test_support"}
TEST_FRAMEWORKS = {"pytest", "_pytest", "unittest"}
PATH_APIS = {
    **LOAD_APIS,
    "sys.path.insert": (1, None),
    "sys.path.append": (0, None),
    "importlib.machinery.SourceFileLoader": (1, None),
    "importlib.machinery.SourcelessFileLoader": (1, None),
}
MODULE_APIS = {
    "__import__": (0, "name"),
    "builtins.__import__": (0, "name"),
    "importlib.import_module": (0, "name"),
    "runpy.run_module": (0, "mod_name"),
}
DEFINITION_HINT = "move tests and test framework dependencies to a test-side file"
LOAD_HINT = "move the load to test-side code or extract the shared code into a production module"


def is_test_side(path):
    if TEST_DIRS.intersection(path.parts):
        return True
    if path.suffix != ".py":
        return False
    return (path.name == "conftest.py" or path.stem.startswith("test_") or path.stem.endswith("_test")
            or (path.parent == Path("scripts") and path.stem.startswith("smoke_")))


def python_files(root):
    for directory in (root / "scripts", root / "tools/pivan-harness"):
        for parent, dirs, names in os.walk(directory, followlinks=False):
            dirs[:] = sorted(name for name in dirs if not name.startswith(".") and name != "__pycache__")
            for name in sorted(names):
                path = Path(parent) / name
                if path.suffix == ".py" and not path.is_symlink():
                    yield path.relative_to(root)


def import_index(paths):
    absolute, relative = defaultdict(set), defaultdict(set)
    for path in paths:
        locations = {parent: is_test_side(parent) for parent in path.parents if parent.parts}
        module = path.parent if path.name == "__init__.py" else path.with_suffix("")
        locations[module] = is_test_side(path)
        for location, is_test in locations.items():
            parts = location.parts
            relative[parts].add(is_test)
            for start in range(len(parts) - 1, -1, -1):
                if not parts[start].isidentifier():
                    break
                absolute[parts[start:]].add(is_test)
    return absolute, relative


def is_test_import(index, name):
    return index.get(name) == {True}


def static_imports(node, path, absolute, relative):
    if isinstance(node, ast.Import):
        for alias in node.names:
            parts = tuple(alias.name.split("."))
            if is_test_import(absolute, parts):
                yield alias.name
    elif isinstance(node, ast.ImportFrom):
        prefix = tuple(node.module.split(".")) if node.module else ()
        index = absolute
        if node.level:
            if node.level >= len(path.parts):
                return
            prefix = path.parts[:-node.level] + prefix
            index = relative
        if is_test_import(index, prefix):
            yield ".".join(prefix)
        else:
            for alias in node.names:
                parts = (*prefix, alias.name)
                if is_test_import(index, parts):
                    yield ".".join(parts)


def framework_imports(node):
    if isinstance(node, ast.Import):
        return {alias.name.split(".")[0] for alias in node.names} & TEST_FRAMEWORKS
    if isinstance(node, ast.ImportFrom) and not node.level:
        return {(node.module or "").split(".")[0]} & TEST_FRAMEWORKS
    return set()


def defines_fixture(node, aliases):
    for decorator in node.decorator_list:
        target = decorator.func if isinstance(decorator, ast.Call) else decorator
        if qualified_name(target, aliases) == "pytest.fixture":
            return True
    return False


def test_definition(node, aliases, plugin):
    frameworks = framework_imports(node) - ({"pytest"} if plugin else set())
    if frameworks:
        return f"imports {', '.join(sorted(frameworks))}"
    if isinstance(node, ast.ClassDef):
        if any(qualified_name(base, aliases).rsplit(".", 1)[-1].endswith("TestCase") for base in node.bases):
            return "subclasses a TestCase"
        if plugin and node.name.startswith("Test"):
            return "defines a test class in a pytest plugin"
    if isinstance(node, FUNCTIONS) and plugin:
        if node.name.startswith("test"):
            return "defines a test function in a pytest plugin"
        if defines_fixture(node, aliases):
            return "defines a fixture in a pytest plugin"
    return None


def called_test_code(root, node, aliases, bindings, absolute):
    name = qualified_name(node.func, aliases)
    if name in PATH_APIS:
        expression = argument(node, *PATH_APIS[name])
        for value in sorted(v for v in path_values(expression, bindings, full_path=True) if v):
            target = Path(posixpath.normpath(value))
            if target.is_relative_to(root):
                target = target.relative_to(root)
            if is_test_side(target):
                yield name, target.as_posix()
    elif name in MODULE_APIS:
        expression = argument(node, *MODULE_APIS[name])
        for value in sorted(v for v in path_values(expression, bindings) if v):
            if is_test_import(absolute, tuple(value.split("."))):
                yield name, value


def inspect_module(root, path, tree, absolute, relative):
    plugin = any(isinstance(node, FUNCTIONS) and node.name.startswith("pytest_") for node in tree.body)
    contexts = {"": ({}, {"__file__": ast.Constant(str(root / path))})}
    for scope, definition, nodes in scopes(tree.body):
        parent = scope.rpartition(".")[0] or ("<module>" if definition else "")
        outer_aliases, outer_bindings = contexts[parent]
        aliases = dict(outer_aliases)
        local_bindings = assigned_values(nodes)
        bindings = {**outer_bindings, **local_bindings}
        if isinstance(definition, FUNCTIONS):
            for parameter in (node.arg for node in ast.walk(definition.args) if isinstance(node, ast.arg)):
                aliases.pop(parameter, None)
                if parameter not in local_bindings:
                    bindings.pop(parameter, None)
        aliases.update((local, source) for local, source, _, _ in imported_names(nodes))
        contexts[scope] = aliases, bindings
        for node in nodes:
            if reason := test_definition(node, aliases, plugin):
                yield f"python-test-definition: {path}:{node.lineno} {reason}; {DEFINITION_HINT}"
            for name in static_imports(node, path, absolute, relative):
                yield f"python-test-load: {path}:{node.lineno} imports {name}; {LOAD_HINT}"
            if isinstance(node, ast.Call):
                for name, target in called_test_code(root, node, aliases, bindings, absolute):
                    yield f"python-test-load: {path}:{node.lineno} {name} targets {target}; {LOAD_HINT}"


def violations(root, harness_modules):
    paths = list(python_files(root))
    absolute, relative = import_index(paths)
    parsed = {module.path.relative_to(root): module.tree for module in harness_modules.values()}
    for path in paths:
        if is_test_side(path):
            continue
        tree = parsed.get(path)
        if tree is None:
            try:
                tree = ast.parse((root / path).read_text(encoding="utf-8"), filename=str(path))
            except SyntaxError as error:
                yield f"python-test-separation: {path}:{error.lineno} {error.msg}; fix the Python syntax"
                continue
        yield from inspect_module(root, path, tree, absolute, relative)
