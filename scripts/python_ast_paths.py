from __future__ import annotations

import ast
import posixpath

LOAD_APIS = {
    "importlib.util.spec_from_file_location": (1, "location"),
    "runpy.run_path": (0, "path_name"),
}
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
DEFINITIONS = FUNCTIONS + (ast.ClassDef,)


def imported_names(nodes):
    for node in nodes:
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                yield alias.asname or top, alias.name if alias.asname else top, alias.name, node.lineno
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                source = f"{node.module}.{alias.name}" if node.module else alias.name
                yield alias.asname or alias.name, source, node.module or alias.name, node.lineno


def qualified_name(node, aliases):
    if isinstance(node, ast.Name):
        return aliases.get(node.id, node.id)
    if isinstance(node, ast.Attribute):
        base = qualified_name(node.value, aliases)
        if base:
            return f"{base}.{node.attr}"
    return ""


def scoped_nodes(node):
    yield node
    body = node.body if isinstance(node, DEFINITIONS) else ()
    for child in ast.iter_child_nodes(node):
        if child not in body:
            yield from scoped_nodes(child)


def scopes(body, prefix="", definition=None):
    nodes = [node for statement in body for node in scoped_nodes(statement)]
    yield prefix or "<module>", definition, nodes
    for node in nodes:
        if isinstance(node, DEFINITIONS):
            yield from scopes(node.body, f"{prefix}.{node.name}" if prefix else node.name, node)


def assigned_values(nodes):
    values = {}
    for node in nodes:
        if isinstance(node, ast.Assign):
            targets = node.targets
        elif isinstance(node, (ast.AnnAssign, ast.AugAssign)):
            targets = [node.target]
        else:
            continue
        for target in targets:
            if isinstance(target, ast.Name):
                repeated = target.id in values or isinstance(node, ast.AugAssign)
                values[target.id] = None if repeated else node.value
    return values


def path_values(node, bindings, seen=frozenset(), *, full_path=False):
    def resolve(child):
        return path_values(child, bindings, seen, full_path=full_path)

    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.Name) and node.id in bindings and node.id not in seen:
        return path_values(bindings[node.id], bindings, seen | {node.id}, full_path=full_path)
    if isinstance(node, ast.IfExp):
        return resolve(node.body) | resolve(node.orelse)
    if isinstance(node, ast.BinOp):
        right = resolve(node.right)
        if isinstance(node.op, ast.Div):
            return join_paths(resolve(node.left), right) if full_path else right
        if isinstance(node.op, ast.Add):
            return concatenate(resolve(node.left), right)
    if isinstance(node, ast.JoinedStr):
        values = {""}
        for part in node.values:
            values = concatenate(values, resolve(part))
        return values
    if isinstance(node, ast.FormattedValue) and node.conversion == -1 and node.format_spec is None:
        return resolve(node.value)
    if full_path and isinstance(node, ast.Attribute) and node.attr == "parent":
        return parent_paths(resolve(node.value))
    if isinstance(node, ast.Call) and not node.keywords:
        if isinstance(node.func, ast.Attribute):
            if node.func.attr == "resolve" and not node.args:
                return resolve(node.func.value)
            if node.func.attr == "with_name" and len(node.args) == 1:
                names = resolve(node.args[0])
                return join_paths(parent_paths(resolve(node.func.value)), names) if full_path else names
        name = qualified_name(node.func, {})
        if len(node.args) == 1 and name in {"str", "Path", "pathlib.Path"}:
            return resolve(node.args[0])
        if full_path and name == "os.path.join" and node.args:
            values = resolve(node.args[0])
            for part in node.args[1:]:
                values = join_paths(values, resolve(part))
            return values
    return {None}


def parent_paths(values):
    return {posixpath.dirname(posixpath.normpath(value)) if value is not None else None for value in values}


def join_paths(left, right):
    return {posixpath.join(a or "", b) if b is not None else None for a in left for b in right}


def concatenate(left, right):
    return {a + b if a is not None and b is not None else None for a in left for b in right}


def argument(call, position, keyword):
    if len(call.args) > position and not any(isinstance(arg, ast.Starred) for arg in call.args[:position + 1]):
        return call.args[position]
    return next((item.value for item in call.keywords if keyword and item.arg == keyword), None)
