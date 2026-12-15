from __future__ import annotations

import ast

from scripts.locking_contract import LockSite, fingerprint

RAW = {"fcntl.flock", "fcntl.lockf", "fcntl.fcntl"}
RECORD_BLOCKING = {"F_SETLKW", "F_OFD_SETLKW"}
RECORD_IMMEDIATE = {"F_SETLK", "F_OFD_SETLK"}
SHARED = set("hold exclusive_lease immediate_lease lease_probe file_writer checklist_writer "
             "directory_writer task_folder kanban_writer git_mutation index_writer".split())
TERMINAL = (ast.Break, ast.Return, ast.Raise)
FLAGS = ({"fcntl." + flag for flag in RECORD_BLOCKING | RECORD_IMMEDIATE | {"LOCK_NB", "LOCK_UN", "LOCK_EX", "LOCK_SH"}}
         | {"os.O_EXCL"})


def name(node, aliases, values, seen=frozenset()):
    if isinstance(node, ast.Name):
        if node.id in values and node.id not in seen:
            return name(values[node.id], aliases, values, seen | {node.id})
        if aliases.get("*") == "fcntl.*" and (node.id in {"flock", "lockf", "fcntl"} or f"fcntl.{node.id}" in FLAGS):
            return aliases.get(node.id, f"fcntl.{node.id}")
        return aliases.get(node.id, node.id)
    if isinstance(node, ast.Attribute):
        return f"{name(node.value, aliases, values, seen)}.{node.attr}"
    return ""


def bit_options(node, aliases, values, seen=frozenset()):
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
        left = bit_options(node.left, aliases, values, seen)
        right = bit_options(node.right, aliases, values, seen)
        return {a | b for a in left for b in right}
    if isinstance(node, ast.IfExp):
        return bit_options(node.body, aliases, values, seen) | bit_options(node.orelse, aliases, values, seen)
    if isinstance(node, ast.Name) and node.id in values and node.id not in seen:
        return bit_options(values[node.id], aliases, values, seen | {node.id})
    return {frozenset({name(node, aliases, values, seen)} & FLAGS)}


def raw_wait(primitive, call, aliases, values):
    operation = call.args[1] if len(call.args) > 1 else None
    options = bit_options(operation, aliases, values)
    if primitive == "fcntl.fcntl":
        commands = {flag.removeprefix("fcntl.") for flags in options for flag in flags if flag.startswith("fcntl.")}
        if commands & RECORD_BLOCKING:
            return "unbounded"
        return "immediate" if commands & RECORD_IMMEDIATE else None
    if all("fcntl.LOCK_UN" in flags for flags in options):
        return None
    if all(flags & {"fcntl.LOCK_NB", "fcntl.LOCK_UN"} for flags in options):
        return "immediate"
    if any(flags & {"fcntl.LOCK_EX", "fcntl.LOCK_SH"} and not flags & {"fcntl.LOCK_NB", "fcntl.LOCK_UN"}
           for flags in options):
        return "unbounded"
    return "unknown"


def infinite(node, aliases, values, seen=frozenset()):
    if isinstance(node, ast.Name) and node.id in values and node.id not in seen:
        return infinite(values[node.id], aliases, values, seen | {node.id})
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return infinite(node.left, aliases, values, seen) or infinite(node.right, aliases, values, seen)
    if isinstance(node, ast.Constant):
        return node.value == float("inf")
    return name(node, aliases, {}) == "math.inf" or (
        isinstance(node, ast.Call) and name(node.func, aliases, {}) in {"float", "builtins.float"}
        and len(node.args) == 1 and isinstance(node.args[0], ast.Constant)
        and str(node.args[0].value).lower() in {"inf", "+inf", "infinity", "+infinity"})


def clocks(node, aliases):
    return isinstance(node, ast.Call) and name(node.func, aliases, {}) in {"time.monotonic", "time.monotonic_ns"}


def bounded_exit(node, aliases, values):
    if (not isinstance(node, ast.If) or not any(isinstance(item, TERMINAL) for item in node.body)
            or not isinstance(node.test, ast.Compare) or len(node.test.ops) != 1):
        return False
    left, right = node.test.left, node.test.comparators[0]
    op = node.test.ops[0]
    if ((clocks(left, aliases) and isinstance(op, (ast.Gt, ast.GtE)))
            or (clocks(right, aliases) and isinstance(op, (ast.Lt, ast.LtE)))):
        limit = right if clocks(left, aliases) else left
        return isinstance(limit, (ast.Name, ast.Constant)) and not infinite(limit, aliases, values)
    if isinstance(left, ast.Name) and isinstance(op, (ast.Lt, ast.LtE)):
        remaining = values.get(left.id)
        return (isinstance(right, ast.Constant) and right.value == 0
                and isinstance(remaining, ast.BinOp) and isinstance(remaining.op, ast.Sub)
                and isinstance(remaining.left, ast.Name) and not infinite(remaining.left, aliases, values)
                and clocks(remaining.right, aliases))
    return False


def loop_nodes(node):
    yield node
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda,
                         ast.For, ast.AsyncFor, ast.While)):
        return
    for child in ast.iter_child_nodes(node):
        yield from loop_nodes(child)


def open_loops(call, parents):
    node = parents.get(call)
    while node and not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
        if isinstance(node, ast.While) and isinstance(node.test, ast.Constant) and node.test.value in (True, 1):
            yield [child for statement in node.body for child in loop_nodes(statement)]
        node = parents.get(node)


def exclusive_create(primitive, call, loops, aliases, values):
    if not call.args or not isinstance(call.args[0], ast.Constant):
        return False
    path = call.args[0]
    keyword = "flags" if primitive == "os.open" else "mode"
    mode = call.args[1] if len(call.args) >= 2 else next((arg.value for arg in call.keywords if arg.arg == keyword), None)
    if not isinstance(path.value, str) or not path.value.endswith(".lock"):
        return False
    if primitive == "os.open":
        exclusive = all("os.O_EXCL" in flags for flags in bit_options(mode, aliases, values))
    elif primitive in {"open", "io.open"}:
        exclusive = isinstance(mode, ast.Constant) and isinstance(mode.value, str) and "x" in mode.value
    else:
        return False
    return exclusive and any(isinstance(item, ast.ExceptHandler)
                             and name(item.type, aliases, {}) in {"FileExistsError", "builtins.FileExistsError"}
                             for loop in loops for item in loop)


def stable_ast(node):
    if isinstance(node, ast.AST):
        return [type(node).__name__, [(key, stable_ast(value)) for key, value in ast.iter_fields(node)
                                      if key != "type_params" or value]]
    if isinstance(node, list):
        return list(map(stable_ast, node))
    return repr(node)


def sites(path, scope, definition, nodes, aliases, values, parents):
    scope_hash = None
    for node in nodes:
        if not isinstance(node, ast.Call):
            continue
        primitive = name(node.func, aliases, values)
        is_shared = primitive.split(".")[-2:-1] == ["git_mutation_lock"] and primitive.split(".")[-1] in SHARED
        if primitive not in RAW and not is_shared and primitive not in {"os.open", "open", "io.open"}:
            continue
        loops = list(open_loops(node, parents))
        open_ended = any(not any(bounded_exit(item, aliases, values) for item in loop) for loop in loops)
        if primitive in RAW:
            wait = raw_wait(primitive, node, aliases, values)
            if wait is None:
                continue
            if wait == "immediate" and loops:
                wait = "unbounded" if open_ended else "bounded"
        elif is_shared and (open_ended or any(arg.arg in {"wait", "deadline"} and infinite(arg.value, aliases, values)
                                             for arg in node.keywords)):
            primitive, wait = "shared-adapter", "unbounded"
        elif exclusive_create(primitive, node, loops, aliases, values):
            primitive, wait = "exclusive-create", "unbounded" if open_ended else "bounded"
        else:
            continue
        if scope_hash is None:
            scope_hash = fingerprint(stable_ast(definition if definition else nodes))
        yield LockSite(path, node.lineno, scope, ast.unparse(node), primitive, wait, scope_hash)


def has_test(path, symbol):
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    functions = [node for node in tree.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))]
    functions.extend(item for node in tree.body if isinstance(node, ast.ClassDef) and node.name.startswith("Test")
                     for item in node.body if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)))
    return sum(function.name == symbol for function in functions) == 1
