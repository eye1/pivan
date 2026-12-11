#!/usr/bin/env python3
"""Check the Python harness layers without importing or executing harness code."""
from __future__ import annotations

import argparse
import ast
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
HARNESS = Path("tools/pivan-harness")
MANIFEST = HARNESS / "harness-layers.json"
ENTRY_POINTS = {"cli", "app_interface"}
ALLOWED = {
    "domain": set(),
    "adapter": {"domain", "adapter"},
    "application": {"domain", "adapter", "application"},
    "shell": {"domain", "adapter", "application"},
}
HINTS = {
    "membership": "declare each production module in exactly one family",
    "direction": "move the shared rule to an inner module or pass in the facts",
    "shell-to-shell": "move the shared rule to a domain module or run the command as a child process",
    "computed-load": "use a literal target or import the shared code directly",
    "domain-effect-import": "move the effect to an adapter and pass in the facts",
    "domain-effect-call": "move the effect to an adapter and pass in the facts",
}
EFFECT_MODULES = set("subprocess shutil fcntl socket tempfile signal select threading multiprocessing "
                     "importlib secrets random uuid time os sys pwd ctypes runpy urllib.request http".split())
OS_PURE = set("path fspath sep linesep name fsencode fsdecode PathLike O_RDONLY O_WRONLY O_CREAT O_EXCL "
              "O_NOFOLLOW O_NONBLOCK O_DIRECTORY O_TRUNC O_APPEND O_CLOEXEC O_RDWR W_OK R_OK X_OK F_OK "
              "stat_result SEEK_SET SEEK_END curdir pardir devnull EX_OK".split())
OS_PATH_EFFECT = set("exists isfile isdir islink realpath getsize getmtime lexists samefile expanduser abspath ismount".split())
TIME_EFFECT = set("time sleep monotonic time_ns monotonic_ns perf_counter localtime gmtime strftime process_time".split())
SYS_EFFECT = set("exit stdout stderr stdin argv executable path modules".split())
PATH_EFFECT = set("read_text write_text read_bytes write_bytes exists is_file is_dir mkdir unlink iterdir glob rglob "
                  "stat lstat resolve open rename touch rmdir is_symlink readlink chmod samefile symlink_to expanduser "
                  "cwd home is_mount absolute hardlink_to walk is_fifo is_socket exec_module".split())
BUILTIN_EFFECT = set("open print input exit quit __import__ exec eval".split())
LOAD_APIS = {
    "importlib.util.spec_from_file_location": (1, "location"),
    "runpy.run_path": (0, "path_name"),
}
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
DEFINITIONS = FUNCTIONS + (ast.ClassDef,)
CALLER_ARGUMENT = "\0"


def nonempty(value):
    return isinstance(value, str) and bool(value.strip())


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON field: {key}")
        result[key] = value
    return result


def read_manifest(path):
    try:
        doc = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)
        if (not isinstance(doc, dict) or set(doc) != {"schemaVersion", "families", "baseline"}
                or type(doc["schemaVersion"]) is not int or doc["schemaVersion"] != 1
                or not isinstance(doc["families"], list) or not isinstance(doc["baseline"], list)):
            raise ValueError("expected a version-1 manifest with families and baseline arrays")
        names, entries = set(), set()
        for index, family in enumerate(doc["families"], 1):
            if (not isinstance(family, dict) or set(family) - {"name", "layer", "entry", "role", "modules"}
                    or not nonempty(family.get("name")) or not nonempty(family.get("role"))
                    or not nonempty(family.get("layer")) or family["layer"] not in ALLOWED
                    or type(family.get("entry", False)) is not bool
                    or not isinstance(family.get("modules"), list) or not all(map(nonempty, family["modules"]))):
                raise ValueError(f"invalid family #{index}")
            if family["name"] in names:
                raise ValueError(f"duplicate family name: {family['name']}")
            names.add(family["name"])
            if family.get("entry", False):
                if family["layer"] != "shell" or not set(family["modules"]) <= ENTRY_POINTS:
                    raise ValueError("only cli and app_interface may be marked as shell entry points")
                entries.update(family["modules"])
        baseline = {}
        for index, row in enumerate(doc["baseline"], 1):
            fields = {"rule", "from", "to", "reason"}
            if not isinstance(row, dict) or not all(nonempty(row.get(key)) for key in fields):
                raise ValueError(f"invalid baseline row #{index}")
            targets = row.get("targets")
            if row["rule"] == "computed-load":
                fields.add("targets")
                if (not isinstance(targets, list) or not targets or not all(map(nonempty, targets))
                        or len(set(targets)) != len(targets)):
                    raise ValueError(f"baseline row #{index} needs distinct computed-load targets")
            if set(row) != fields or row["rule"] not in HINTS:
                raise ValueError(f"invalid fields or rule in baseline row #{index}")
            key = row["rule"], row["from"], row["to"]
            if key in baseline:
                raise ValueError(f"duplicate baseline row #{index}: {key}")
            baseline[key] = (index, targets or [])
        return doc["families"], entries, baseline
    except (OSError, ValueError) as error:
        raise ValueError(f"{path}: {error}") from error


def python_paths(directory):
    for path in sorted(directory.iterdir()):
        if path.is_dir():
            if path.name not in {"tests", "__pycache__"} and not path.is_symlink():
                yield from python_paths(path)
        elif path.suffix == ".py":
            yield path


def read_modules(root):
    modules = {}
    for path in python_paths(root / HARNESS):
        stem = path.stem
        if stem in modules:
            raise ValueError(f"duplicate stem {stem}: {modules[stem][0]} and {path}")
        try:
            modules[stem] = path, ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        except (OSError, ValueError) as error:
            raise ValueError(f"{path}: {error}") from error
    return modules


def membership(families, modules, findings):
    layers = {}
    for family in families:
        for stem in family["modules"]:
            if stem not in modules:
                findings["membership", stem, "missing file"] = MANIFEST, 1
            elif stem in layers:
                findings["membership", stem, "multiple declarations"] = modules[stem][0], 1
            layers[stem] = family["layer"]
    for stem in modules.keys() - layers.keys():
        findings["membership", stem, "undeclared"] = modules[stem][0], 1
    return layers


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


def effect_import(name):
    if name == "urllib.request" or name.startswith("urllib.request."):
        return "urllib.request"
    top = name.split(".", 1)[0]
    return top if top in EFFECT_MODULES else None


def direct_effect(node, aliases):
    if isinstance(node, (ast.Name, ast.Attribute)):
        name = qualified_name(node, aliases)
        owner, _, member = name.rpartition(".")
        return name == "os.environ" or (owner == "sys" and member in SYS_EFFECT and member != "exit")
    if not isinstance(node, ast.Call):
        return False
    name = qualified_name(node.func, aliases)
    if name in BUILTIN_EFFECT or (isinstance(node.func, ast.Attribute) and node.func.attr in PATH_EFFECT):
        return True
    owner, _, member = name.rpartition(".")
    if owner == "os.path":
        return member in OS_PATH_EFFECT
    if owner == "os":
        return member not in OS_PURE
    if owner == "time":
        return member in TIME_EFFECT
    if owner == "sys":
        return member in SYS_EFFECT
    if owner in {"datetime", "date", "datetime.datetime", "datetime.date"}:
        return member in {"now", "utcnow", "today"}
    if owner == "uuid":
        return member in {"uuid1", "uuid4"}
    if owner == "json":
        return member in {"dump", "load"}
    return bool(effect_import(owner))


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


def path_values(node, bindings, seen=frozenset()):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.Name) and node.id in bindings and node.id not in seen:
        return path_values(bindings[node.id], bindings, seen | {node.id})
    if isinstance(node, ast.IfExp):
        return path_values(node.body, bindings, seen) | path_values(node.orelse, bindings, seen)
    if isinstance(node, ast.BinOp):
        right = path_values(node.right, bindings, seen)
        if isinstance(node.op, ast.Div):
            return right
        if isinstance(node.op, ast.Add):
            return concatenate(path_values(node.left, bindings, seen), right)
    if isinstance(node, ast.JoinedStr):
        values = {""}
        for part in node.values:
            values = concatenate(values, path_values(part, bindings, seen))
        return values
    if isinstance(node, ast.FormattedValue) and node.conversion == -1 and node.format_spec is None:
        return path_values(node.value, bindings, seen)
    if isinstance(node, ast.Call) and not node.keywords:
        if isinstance(node.func, ast.Attribute):
            if node.func.attr == "resolve" and not node.args:
                return path_values(node.func.value, bindings, seen)
            if node.func.attr == "with_name" and len(node.args) == 1:
                return path_values(node.args[0], bindings, seen)
        if len(node.args) == 1 and qualified_name(node.func, {}) in {"str", "Path", "pathlib.Path"}:
            return path_values(node.args[0], bindings, seen)
    return {None}


def concatenate(left, right):
    return {a + b if a is not None and b is not None else None for a in left for b in right}


def argument(call, position, keyword):
    if len(call.args) > position and not any(isinstance(arg, ast.Starred) for arg in call.args[:position + 1]):
        return call.args[position]
    return next((item.value for item in call.keywords if keyword and item.arg == keyword), None)


def first_parameter(definition):
    if isinstance(definition, FUNCTIONS):
        args = definition.args.posonlyargs + definition.args.args
        if args:
            return args[0].arg
    return None


def target_stem(value, modules, *, prefix=False):
    stem = Path(value).name.removesuffix(".py")
    for candidate in (stem, "rh-" + stem) if prefix else (stem,):
        if candidate in modules:
            return candidate
    return None


def static_targets(source, module, modules):
    candidates = {module, module.split(".")[-1], source}
    return candidates & modules.keys()


def scan_sources(modules, layers, baseline, findings):
    edges, loaders, calls = {}, {}, []
    for stem, (path, tree) in modules.items():
        bindings = {"": ({}, {})}
        domain = layers.get(stem) == "domain"
        for scope, definition, nodes in scopes(tree.body):
            parent = scope.rpartition(".")[0] or ("<module>" if definition else "")
            outer_aliases, outer_values = bindings[parent]
            local_values = assigned_values(nodes)
            aliases, values = dict(outer_aliases), {**outer_values, **local_values}
            parameter = first_parameter(definition)
            if isinstance(definition, FUNCTIONS):
                for param in ast.walk(definition.args):
                    if isinstance(param, ast.arg):
                        aliases.pop(param.arg, None)
                        if param.arg not in local_values:
                            values[param.arg] = None
            prefix = stem if definition is None else f"{stem}.{scope}"
            for node in nodes:
                if isinstance(node, FUNCTIONS):
                    aliases[node.name] = f"{prefix}.{node.name}"
            for local, source, module, line in imported_names(nodes):
                aliases[local] = source
                for target in static_targets(source, module, modules):
                    edges.setdefault((stem, target), (path, line))
                forbidden = (effect_import(source) or effect_import(module)) if domain else None
                if forbidden:
                    findings.setdefault(("domain-effect-import", stem, forbidden), (path, line))
            bindings[scope] = aliases, dict(values)
            if parameter and parameter not in local_values:
                values[parameter] = ast.Constant(CALLER_ARGUMENT)
            for node in nodes:
                if domain and direct_effect(node, aliases):
                    findings.setdefault(("domain-effect-call", stem, scope), (path, node.lineno))
                if not isinstance(node, ast.Call):
                    continue
                name = qualified_name(node.func, aliases)
                location = path, node.lineno
                if name in LOAD_APIS:
                    arg = argument(node, *LOAD_APIS[name])
                    for value in path_values(arg, values):
                        if value is None:
                            computed_load(stem, arg, location, modules, baseline, edges, findings)
                        elif CALLER_ARGUMENT in value:
                            loaders.setdefault(prefix, (parameter, set()))[1].add(value)
                        elif target := target_stem(value, modules):
                            edges.setdefault((stem, target), location)
                else:
                    calls.append((stem, name, node, location))
    for stem, name, call, location in calls:
        loader = loaders.get(name)
        if loader is None:
            continue
        parameter, patterns = loader
        arg = argument(call, 0, parameter)
        for value in path_values(arg, {}):
            if value is None:
                computed_load(stem, arg, location, modules, baseline, edges, findings)
                continue
            for pattern in patterns:
                if target := target_stem(pattern.replace(CALLER_ARGUMENT, value), modules, prefix=True):
                    edges.setdefault((stem, target), location)
    return edges


def computed_load(stem, arg, location, modules, baseline, edges, findings):
    expression = ast.unparse(arg) if arg is not None else "<missing target>"
    key = "computed-load", stem, expression
    findings.setdefault(key, location)
    for target in baseline.get(key, (0, []))[1]:
        if target not in modules:
            raise ValueError(f"{MANIFEST}: computed-load target {target!r} is not a production module")
        edges.setdefault((stem, target), location)


def check(root):
    families, entries, baseline = read_manifest(root / MANIFEST)
    modules = read_modules(root)
    findings = {}
    layers = membership(families, modules, findings)
    for (source, target), location in scan_sources(modules, layers, baseline, findings).items():
        source_layer, target_layer = layers.get(source), layers.get(target)
        if not source_layer or not target_layer or target_layer in ALLOWED[source_layer]:
            continue
        if source_layer == target_layer == "shell":
            if source != target and source in entries and target in entries:
                continue
            rule = "shell-to-shell"
        else:
            rule = "direction"
        findings[rule, source, target] = location
    for rule, source, target in sorted(findings.keys() - baseline.keys()):
        path, line = findings[rule, source, target]
        display = path.relative_to(root) if path.is_absolute() else path
        print(f"{rule}: {source} → {target} ({display}:{line}); {HINTS[rule]}")
    for rule, source, target in sorted(baseline.keys() - findings.keys()):
        index, _ = baseline[rule, source, target]
        print(f"{rule}: {source} → {target} ({MANIFEST}:1); remove stale baseline row #{index}")
    if findings.keys() != baseline.keys():
        return 1
    print(f"Harness layers: {len(modules)} modules, {len(baseline)} baseline violations, no new or stale entries.")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)
    try:
        return check(args.root.resolve())
    except (OSError, ValueError, SyntaxError) as error:
        print(f"Harness layers: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
