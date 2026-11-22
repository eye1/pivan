#!/usr/bin/env python3
"""Pivan Rust backend guardrails.

Clippy handles generic Rust lints. This script enforces repo-specific rules that
are either production-only or architecture-shaped enough that a custom Clippy lint
would be overkill.
"""

from __future__ import annotations

from bisect import bisect_left
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TAURI_SRC = ROOT / "src-tauri" / "src"
BUILD_RS = ROOT / "src-tauri" / "build.rs"
CORE = ROOT / "src-tauri" / "crates"
CORE_NAMES = ("pivan-domain", "pivan-application")
# Reviewed pure parsing/serialization closure, including their compile-time derives.
# Only registry packages qualify; a same-named local adapter is not trusted.
PURE_PACKAGES = {"serde", "serde_core", "serde_derive", "serde_json", "chrono",
                 "num-traits", "autocfg", "itoa", "memchr", "zmij", "ryu",
                 "proc-macro2", "quote", "syn", "unicode-ident"}


def selected_core_packages(manifest: Path) -> dict[str, set[tuple[str, str]]]:
    """Resolve the actual per-core build closure, not outer feature unification.

    cargo metadata includes chrono's outer clock features even though the core
    explicitly disables them. cargo tree -p uses the selected package's features;
    all target, dev and build edges remain included.
    """
    selected = {}
    for name in CORE_NAMES:
        output = subprocess.check_output(
            ["cargo", "tree", "--manifest-path", str(manifest), "--locked",
             "-p", name, "--target", "all", "--edges", "normal,build,dev",
             "--prefix", "none", "--format", "{p}"], text=True,
            stderr=subprocess.PIPE,
        )
        selected[name] = {(parts[0], parts[1].removeprefix("v"))
                          for line in output.splitlines() if len(parts := line.split()) >= 2}
    return selected

PRODUCTION_FORBIDDEN = re.compile(
    r"(?P<pattern>\.(?:unwrap|expect)\s*\(|\b(?:panic|dbg|todo|unimplemented)!\s*\()"
)
OWNERSHIP = ROOT / "src-tauri/backend-ownership.json"
# Ownership units are direct children of these roots, relative to src-tauri.
SOURCE_ROOTS = {"src/": "outer", "crates/pivan-domain/src/": "domain",
                "crates/pivan-application/src/": "application"}
# Preserve line boundaries while ignoring comments and literal protocol/diagnostic text.
TRIVIA = re.compile(r'//[^\n]*|/\*.*?\*/|r(\#*)".*?"\1|"(?:\\.|[^"\\])*"', re.S)


def source_code(text: str) -> str:
    return TRIVIA.sub(lambda m: "\n" * m[0].count("\n"), text)


def unit_of(rel: str) -> str | None:
    """Top-level module owning a src-tauri-relative Rust path: `X` owns `X.rs` and `X/**`."""
    if rel == "build.rs":
        return "build"
    for root in SOURCE_ROOTS:
        if rel.startswith(root):
            name = rel[len(root):].split("/")[0].removesuffix(".rs")
            return root + name if name else None
    return None


def crate_layer(rel: str) -> str:
    return next((layer for root, layer in SOURCE_ROOTS.items() if rel.startswith(root)), "outer")


def implicit_pair(source: str, target: str) -> bool:
    """Inward references and outer -> native-support need no entry."""
    source_layer, source_capability = source.split(":", 1)
    target_layer, target_capability = target.split(":", 1)
    if source_layer == "outer":
        return target_layer in ("domain", "application") or target == "outer:native-support"
    return (source_layer, target_layer) == ("application", "domain") and source_capability == target_capability


def core_to_outer(source: str, target: str) -> bool:
    """Domain/application never reference native modules, whatever the inventory says."""
    return not source.startswith("outer:") and target.startswith("outer:")


def native_support_to_outer(source: str, target: str) -> bool:
    """Native support is a leaf, even when an outward pair is declared."""
    return source == "outer:native-support" and target.startswith("outer:") and target != source


def load_inventory(text: str) -> dict:
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate backend inventory key: {key}")
            result[key] = value
        return result
    return json.loads(text, object_pairs_hook=unique)


def rust_tokens(text: str, offsets: list[int] | None = None) -> list[str]:
    """Lex source, not expanded Rust. Keep literals opaque for #[path] handling."""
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
    """Prove cfg false with test=false; unknown platform/feature atoms stay both."""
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
    """Expand use groups and aliases without importing guessed glob exports."""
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


class CapabilityGraph:
    """Bounded source-reference graph. No type inference, Cargo or macro expansion.

    Module keys include crate identity. Top-level module units own capabilities;
    nested files and inline modules inherit their unit owner. Imports are
    conservatively unioned within a module (including block-local imports);
    ambiguous local aliases are rejected. Observations are keyed by owner-id
    pair and keep source file, reference and target file provenance.
    """

    def __init__(self, root: Path, inventory: dict):
        self.root = root
        self.inventory = inventory
        self.units = {}
        self.owner_ids = set()
        self.modules = {}
        self.imports = {}
        self.items = {}
        self.references = []
        self.errors = []
        self.observed = {}
        self.loaded = set()
        for owner in inventory.get('owners', []):
            if owner['layer'] != 'test':
                self.owner_ids.add(owner['layer'] + ':' + owner['capability'])
            for unit in owner['units']:
                if unit in self.units:
                    self.errors.append(f'{unit}: duplicate capability owner')
                self.units[unit] = (owner['layer'], owner['capability'])
        roots = {'pivan_lib': 'src/lib.rs', 'pivan_binary': 'src/main.rs',
                 'pivan_domain': 'crates/pivan-domain/src/lib.rs',
                 'pivan_application': 'crates/pivan-application/src/lib.rs'}
        for crate, rel in roots.items():
            if (root / rel).is_file():
                self.load((crate,), root / rel, (root / rel).parent)
        for source, module, reference in self.references:
            try:
                for target in self.resolve(module, reference, ()):
                    self.record(source, '::'.join(reference), target)
            except ValueError as error:
                self.errors.append(f'{source}: reference {"::".join(reference)}: {error}')

    def owner(self, rel: str) -> str | None:
        """Production owner id: the file's crate layer and its unit's capability."""
        unit = self.units.get(unit_of(rel))
        return None if unit is None else crate_layer(rel) + ':' + unit[1]

    def record(self, source: str, reference: str, target: str):
        """Observe one resolved reference; same-owner and unowned files add no pair."""
        pair = (self.owner(source), self.owner(target))
        if None not in pair and pair[0] != pair[1]:
            self.observed.setdefault(pair, {}).setdefault((source, target), set()).add(reference)

    def load(self, module: tuple, path: Path, directory: Path):
        rel = str(path.relative_to(self.root))
        ancestors = [self.root / p for p in path.relative_to(self.root).parents]
        if (any(p.is_symlink() for p in (path, *ancestors))
                or not path.resolve().is_relative_to(self.root.resolve())):
            self.errors.append(f'{rel}: module source escapes root or is symlinked')
            return
        if module in self.modules:
            self.errors.append(f'{rel}: duplicate/conditional module declaration {"::".join(module)}')
            return
        if path in self.loaded:
            self.errors.append(f'{rel}: source loaded under multiple module identities')
            return
        self.loaded.add(path)
        self.modules[module] = rel
        self.imports[module] = {}
        self.items[module] = set()
        unit = self.units.get(unit_of(rel))
        if unit is None:
            self.errors.append(f'{rel}: missing capability owner')
        elif unit[0] == 'test':
            self.errors.append(f'{rel}: production module has test owner')
        try:
            self.scan(rust_tokens(path.read_text()), module, path, directory)
        except (OSError, ValueError) as error:
            self.errors.append(f'{rel}: unsupported capability source: {error}')

    def scan(self, tokens: list[str], module: tuple, path: Path, directory: Path):
        rel = str(path.relative_to(self.root))
        i = 0
        attributes = []
        while i < len(tokens):
            token = tokens[i]
            if token == '#' and tokens[i + 1:i + 2] == ['[']:
                end = group_end(tokens, i + 1)
                attribute = tokens[i + 2:end]
                attributes.append(attribute)
                if attribute and attribute[0] == 'cfg_attr' and 'path' in attribute:
                    raise ValueError('conditional module paths are unsupported')
                i = end + 1
                continue
            if any(cfg_test_only(attribute) for attribute in attributes):
                # Skip precisely one item including all its attributes/body.
                while i < len(tokens) and tokens[i] not in ('{', ';'):
                    if tokens[i] in ('(', '['):
                        i = group_end(tokens, i)
                    i += 1
                if i == len(tokens):
                    raise ValueError('unterminated cfg(test) item')
                i = group_end(tokens, i) + 1 if tokens[i] == '{' else i + 1
                attributes = []
                continue
            if token == 'pub':
                i += 1
                if tokens[i:i + 1] == ['(']:
                    i = group_end(tokens, i) + 1
                continue
            for attribute in attributes:
                if attribute and attribute[0] not in ('cfg', 'path'):
                    # Visible procedural/derive paths count; expansions do not.
                    self.scan(attribute, module, path, directory)
            if token == 'mod' and i + 2 < len(tokens):
                name, delimiter = tokens[i + 1:i + 3]
                child = module + (name,)
                if delimiter == ';':
                    paths = [a for a in attributes if a and a[0] == 'path']
                    if paths:
                        if len(paths) != 1 or len(paths[0]) != 3 or paths[0][1] != '=':
                            raise ValueError('unsupported module path attribute')
                        value = json.loads(paths[0][2])
                        if not isinstance(value, str) or Path(value).is_absolute() or '..' in Path(value).parts:
                            raise ValueError('module path must stay inside its source directory')
                        candidate = path.parent / value
                    else:
                        candidates = [directory / (name + '.rs'), directory / name / 'mod.rs']
                        existing = [p for p in candidates if p.is_file()]
                        if len(existing) != 1:
                            raise ValueError(f'missing/ambiguous module {name}')
                        candidate = existing[0]
                    child_dir = candidate.parent if candidate.name == 'mod.rs' else candidate.with_suffix('')
                    self.load(child, candidate, child_dir)
                    i += 3
                elif delimiter == '{':
                    if child in self.modules:
                        raise ValueError(f'duplicate inline module {name}')
                    if any(a and a[0] == 'path' for a in attributes):
                        raise ValueError('path attributes on inline modules are unsupported')
                    self.modules[child] = rel
                    self.imports[child] = {}
                    self.items[child] = set()
                    end = group_end(tokens, i + 2)
                    self.scan(tokens[i + 3:end], child, path, directory / name)
                    i = end + 1
                else:
                    raise ValueError('unsupported module declaration')
                attributes = []
                continue
            attributes = []
            if token == 'use':
                end = i + 1
                while end < len(tokens) and tokens[end] != ';':
                    end += 1
                if end == len(tokens):
                    raise ValueError('unterminated use tree')
                for reference, alias in use_leaves(tokens[i + 1:end]):
                    self.references.append((rel, module, reference))
                    if alias in ('*', '_'):
                        continue
                    previous = self.imports[module].get(alias)
                    if previous is not None and previous != reference:
                        raise ValueError(f'ambiguous module/block import alias {alias}')
                    self.imports[module][alias] = reference
                i = end + 1
                continue
            if token in ('fn', 'struct', 'enum', 'trait', 'type', 'const', 'static', 'union') and i + 1 < len(tokens):
                self.items[module].add(tokens[i + 1])
            if token in ('macro_rules', 'extern') and tokens[i + 1:i + 2] in (['!'], ['crate']):
                raise ValueError('macro definitions and extern crate aliases are unsupported')
            if token == 'include' and tokens[i + 1:i + 2] == ['!']:
                end = group_end(tokens, i + 2)
                reviewed = rust_tokens('include!(concat!(env!("OUT_DIR"), "/workspace_scaffold_manifest.rs"))')
                if rel != 'src/workspace_ops.rs' or tokens[i:end + 1] != reviewed:
                    raise ValueError('source include is unsupported (only fixed scaffold-data generation is reviewed)')
                i = end + 1
                continue
            if token in ('{', '(', '['):
                end = group_end(tokens, i)
                self.scan(tokens[i + 1:end], module, path, directory)
                i = end + 1
                continue
            if re.fullmatch(r'[^\W\d]\w*', token) and tokens[i + 1:i + 2] == ['::']:
                reference = [token]
                end = i + 1
                while end + 1 < len(tokens) and tokens[end] == '::' and re.fullmatch(r'[^\W\d]\w*', tokens[end + 1]):
                    reference.append(tokens[end + 1])
                    end += 2
                self.references.append((rel, module, tuple(reference)))
                i = end
                continue
            i += 1

    def resolve(self, module: tuple, reference: tuple, trail: tuple) -> set[str]:
        """Follow use aliases/re-exports with provenance; unknown local roots fail."""
        if not reference:
            return {self.modules[module]}
        first, *tail = reference
        if first == 'crate':
            return self.descend((module[0],), tuple(tail), trail)
        if first in ('self', 'super'):
            base = module
            parts = reference
            while parts and parts[0] in ('self', 'super'):
                if parts[0] == 'super':
                    if len(base) == 1:
                        raise ValueError('super escapes crate root')
                    base = base[:-1]
                parts = parts[1:]
            return self.descend(base, parts, trail)
        if (first,) in self.modules:
            return self.descend((first,), tuple(tail), trail)
        if module + (first,) in self.modules:
            return self.descend(module + (first,), tuple(tail), trail)
        if first in self.imports[module]:
            key = (module, first)
            if key in trail:
                # `use external::Value` binds Value, not external; a root alias
                # such as `use std as std` is external and outside this graph.
                raise ValueError(f'cyclic/ambiguous import alias {first}')
            target = self.imports[module][first]
            if target == reference and len(reference) == 1:
                return set()
            return self.resolve(module, target + tuple(tail), trail + (key,))
        if first in self.items[module]:
            return {self.modules[module]}
        # Only this resolved external prelude glob is currently reviewed.
        # Other glob roots require explicit coverage, not guessed imports.
        if '*' in reference and reference != ('rayon', 'prelude', '*'):
            raise ValueError('unsupported external/unknown glob import')
        # Non-local external crate/type roots are outside source ownership.
        return set()

    def descend(self, module: tuple, parts: tuple, trail: tuple) -> set[str]:
        if not parts:
            return {self.modules[module]}
        first, *tail = parts
        if first == '*':
            raise ValueError('unsupported local module glob import')
        child = module + (first,)
        if child in self.modules:
            return self.descend(child, tuple(tail), trail)
        if first in self.imports[module]:
            key = (module, first)
            if key in trail:
                raise ValueError(f'cyclic import/re-export {first}')
            targets = self.resolve(module, self.imports[module][first] + tuple(tail), trail + (key,))
            return {self.modules[module]} | targets
        if first not in self.items[module]:
            raise ValueError(f'unresolved local module/item {first}')
        return {self.modules[module]}

    def check(self) -> list[str]:
        """Compare observed owner-id pairs with implicit inward rules and declared pairs."""
        errors = list(self.errors)
        declared = self.inventory.get('capabilityEdges', {})
        if not isinstance(declared, dict):
            return errors + ['capabilityEdges must be a source/target owner-id object']
        for source, targets in declared.items():
            if not isinstance(targets, dict) or not targets:
                errors.append(f'{source}: invalid capability pair source')
                continue
            for target, reason in targets.items():
                if source not in self.owner_ids or target not in self.owner_ids:
                    errors.append(f'{source} -> {target}: capability pair names an unknown owner id')
                    continue
                if core_to_outer(source, target):
                    errors.append(f'{source} -> {target}: core-to-outer capability pair cannot be declared')
                elif native_support_to_outer(source, target):
                    errors.append(f'{source} -> {target}: native-support-to-outer capability pair cannot be declared')
                elif implicit_pair(source, target):
                    errors.append(f'{source} -> {target}: implicit inward capability pair must not be declared')
                if not isinstance(reason, str) or not reason.strip():
                    errors.append(f'{source} -> {target}: unjustified capability pair')
                if (source, target) not in self.observed:
                    errors.append(f'{source} -> {target}: stale capability pair')
        for (source, target), files in sorted(self.observed.items()):
            if core_to_outer(source, target):
                problem = 'forbidden core-to-outer capability edge'
            elif native_support_to_outer(source, target):
                problem = 'forbidden native-support-to-outer capability edge'
            elif implicit_pair(source, target) or target in declared.get(source, {}):
                continue
            else:
                problem = 'undeclared capability edge'
            for (source_file, target_file), references in sorted(files.items()):
                errors.append(f'{source_file} ({source}): {problem} {target_file} ({target}) '
                              f'via {", ".join(sorted(references))}')
        return errors


def native_ops_edges(path: Path) -> set[str]:
    """Explicit/grouped/aliased/qualified references all contain the owner token."""
    text = source_code("\n".join(line for _, line in production_lines(path)))
    own = path.relative_to(TAURI_SRC).parts[0].removesuffix(".rs")
    return set(re.findall(r'\b\w+_ops\b', text)) - {own}


def brace_delta(line: str) -> int:
    """Best-effort brace counter for skipping #[cfg(test)] modules."""
    return line.count("{") - line.count("}")


def production_lines(path: Path) -> list[tuple[int, str]]:
    """Return lines outside #[cfg(test)] modules/functions."""
    lines = path.read_text().splitlines()
    result: list[tuple[int, str]] = []
    pending_test_attr = False
    test_depth: int | None = None

    for number, line in enumerate(lines, start=1):
        stripped = line.strip()

        if test_depth is not None:
            test_depth += brace_delta(line)
            if test_depth <= 0:
                test_depth = None
            continue

        if stripped == "#[cfg(test)]" or stripped.startswith("#[cfg(test,"):
            pending_test_attr = True
            continue

        if pending_test_attr:
            if "{" in line:
                depth = brace_delta(line)
                if depth > 0:
                    test_depth = depth
                pending_test_attr = False
                continue
            if stripped and not stripped.startswith("#"):
                pending_test_attr = False

        result.append((number, line))

    return result


def check_forbidden_production_patterns(paths: list[Path]) -> list[str]:
    violations: list[str] = []
    for path in paths:
        for number, line in production_lines(path):
            match = PRODUCTION_FORBIDDEN.search(line)
            if match:
                rel = path.relative_to(ROOT)
                violations.append(
                    f"{rel}:{number}: forbidden production Rust pattern `{match.group('pattern').strip()}`"
                )
    return violations


def check_app_support_literal(paths: list[Path]) -> list[str]:
    """The app-owned support path has one production definition."""
    tests = nested_test_modules()
    violations = []
    for path in paths:
        if path == TAURI_SRC / 'app_paths.rs' or path in tests:
            continue
        for number, line in production_lines(path):
            if 'com.pivan.app' in line:
                violations.append(f'{path.relative_to(ROOT)}:{number}: app-support path literal belongs in src/app_paths.rs')
    return violations


def check_ops_boundaries(inventory: dict | None = None) -> list[str]:
    """Permanent exact native edges, not a blanket workspace_ops migration exception."""
    edges = (inventory or {}).get("nativeOpsEdges", {})
    violations = []
    tests = nested_test_modules()
    for path in sorted(TAURI_SRC.rglob("*.rs")):
        if path in tests:
            continue
        rel = str(path.relative_to(ROOT / "src-tauri"))
        observed = native_ops_edges(path)
        declared = edges.get(rel, {})
        for owner in sorted(observed - declared.keys()):
            violations.append(f"{rel}: undeclared native ops edge {owner}")
        for owner, reason in declared.items():
            if owner not in observed or not isinstance(reason, str) or not reason.strip():
                violations.append(f"{rel}: stale/unjustified native ops edge {owner}")
    for rel in edges:
        if not (ROOT / "src-tauri" / rel).is_file():
            violations.append(f"{rel}: stale native edge source")
    return violations


def check_ownership(inventory: dict, paths: list[Path]) -> list[str]:
    """Every source (including tests/build glue) resolves to exactly one declared unit."""
    violations = []
    declared = set()
    if inventory.get("schemaVersion") != 2:
        violations.append("unsupported backend ownership schema (expected 2)")
    for group in inventory.get("owners", []):
        layer = group.get("layer")
        if (layer not in {"domain", "application", "outer", "test"}
                or not str(group.get("capability") or "").strip() or not str(group.get("role") or "").strip()):
            violations.append("invalid backend capability/layer/role")
        for unit in group.get("units", []):
            if unit in declared:
                violations.append(f"{unit}: duplicate backend owner")
            declared.add(unit)
            if not isinstance(unit, str) or unit_of(unit + ".rs") != unit:
                violations.append(f"{unit}: backend unit must be a direct child of a source root")
                continue
            expected = crate_layer(unit + ".rs")
            if expected != "outer" and layer != expected:
                violations.append(f"{unit}: wrong inner layer {layer}")
            elif expected == "outer" and layer in {"domain", "application"}:
                violations.append(f"{unit}: native source mislabeled as inner")
    found = set()
    for path in paths:
        rel = str(path.relative_to(ROOT / "src-tauri"))
        unit = unit_of(rel)
        if unit not in declared:
            violations.append(f"{rel}: missing backend owner (no declared unit)")
        found.add(unit)
    for unit in sorted(declared - found, key=str):
        violations.append(f"{unit}: stale backend owner (unit matches no Rust file)")
    for path in paths:
        if path.is_symlink():
            violations.append(f"{path}: backend source symlink is forbidden")
    return violations


def check_composition() -> list[str]:
    text = source_code("\n".join(line for _, line in production_lines(TAURI_SRC / "lib.rs")))
    allowed = {"run", "main_window_state_flags", "start_workspace_runtime", "build_app_menu",
               "setup_app_runtime", "set_dock_badge", "set_app_dock_icon"}
    violations = []
    for name in set(re.findall(r'\bfn\s+(\w+)', text)) - allowed - {"set_dev_dock_badge", "set_app_dock_icon_from_png"}:
        violations.append(f"lib.rs: non-composition function {name}")
    if re.search(r'#\[tauri::command\]|\b(?:struct|enum)\s', text):
        violations.append("lib.rs: command/value ownership belongs in transport or capability")
    for path in TAURI_SRC.rglob("*.rs"):
        if re.search(r'pub(?:\([^)]*\))?\s+use\s+pivan_domain::', source_code(path.read_text())):
            violations.append(f"{path}: obsolete native core re-export; import the domain owner")
    return violations


TEST_ITEM_KINDS = {'fn', 'struct', 'enum', 'union', 'impl', 'const', 'static', 'type', 'trait', 'extern', 'macro'}
ASYNC_TEST_ATTRIBUTES = {('tokio', '::', 'test'), ('async_std', '::', 'test'),
                         ('tauri', '::', 'async_test')}


def test_attribute(attribute: list[str]) -> bool:
    """Recognize only known test attributes, including conditional application."""
    if attribute[:2] == ['cfg_attr', '(']:
        start = 2
        i = start
        arguments = []
        while i < len(attribute) - 1:
            if attribute[i] in ('(', '[', '{'):
                i = group_end(attribute, i)
            elif attribute[i] == ',':
                arguments.append(attribute[start:i])
                start = i + 1
            i += 1
        return any(test_attribute(part) for part in [*arguments, attribute[start:i]][1:])
    head = tuple(attribute[:attribute.index('(')] if '(' in attribute else attribute)
    return head == ('test',) or head in ASYNC_TEST_ATTRIBUTES


class TestPlacement:
    """Check spelling and module reachability, independently of the capability graph."""

    def __init__(self, paths: list[Path], roots: list[Path]):
        self.sources = set(paths)
        self.routes = set()
        self.visiting = set()
        self.production = set()
        self.tests = set()
        self.violations = set()
        self.parsed = {}
        for path in roots:
            if path in self.sources:
                self.load(path, path.parent, False)
        # Unknown or newly added files cannot claim a filename exemption. Visit
        # conventional parents before descendants in disconnected source units.
        for path in sorted(paths, key=lambda p: (len(p.parts), p.name == 'mod.rs', p)):
            if path not in self.production and path not in self.tests:
                directory = path.parent if path.name == 'mod.rs' else path.with_suffix('')
                self.load(path, directory, False)

    def load(self, path: Path, directory: Path, test_only: bool):
        route = (path, directory, test_only)
        if path in self.visiting:
            self.violations.add(f'{path}: cyclic module route; test placement cannot be verified')
            return
        if route in self.routes:
            return
        self.routes.add(route)
        # Paths are admitted only from the recursive source inventory, which
        # does not descend into symlink directories. The checkout's own parent
        # can be reached through a system alias (e.g. macOS /var).
        if path not in self.sources or path.is_symlink():
            self.violations.add(f'{path}: module source is outside discovered Rust sources or symlinked')
            return
        (self.tests if test_only else self.production).add(path)
        self.visiting.add(path)
        try:
            if path not in self.parsed:
                offsets = []
                text = path.read_text()
                tokens = rust_tokens(text, offsets)
                newlines = [match.start() for match in re.finditer(r'\n', text)]
                self.parsed[path] = tokens, offsets, newlines
            tokens, _, _ = self.parsed[path]
            self.scan(path, directory, path.parent, test_only, 0, len(tokens), True)
        except (OSError, ValueError, RecursionError) as error:
            self.violations.add(f'{path}: unsupported test placement syntax: {error}')
        finally:
            self.visiting.remove(path)

    def report(self, path: Path, index: int, message: str):
        _, offsets, newlines = self.parsed[path]
        line = bisect_left(newlines, offsets[index]) + 1
        self.violations.add(f'{path}:{line}: {message}')

    def external_module(self, directory, literal_directory, name, attributes):
        paths = [a for a in attributes if a[:1] == ['path']]
        if not paths:
            candidates = [directory / (name + '.rs'), directory / name / 'mod.rs']
            found = [path for path in candidates if path in self.sources]
            if len(found) != 1:
                raise ValueError(f'missing/ambiguous module {name}; declare one source file')
            path = found[0]
            return path, (path.parent if path.name == 'mod.rs' else path.with_suffix(''))
        if len(paths) != 1 or len(paths[0]) != 3 or paths[0][1] != '=':
            raise ValueError('unsupported module path attribute')
        value = json.loads(paths[0][2])
        if not isinstance(value, str) or Path(value).is_absolute() or '..' in Path(value).parts:
            raise ValueError('module path must stay inside its source directory')
        path = literal_directory / value
        return path, path.parent

    def scan(self, path, directory, literal_directory, test_only, start, end, module_scope):
        tokens, _, _ = self.parsed[path]
        i = start
        while i < end:
            item = i
            attributes = []
            while tokens[i:i+2] == ['#', '[']:
                stop = group_end(tokens, i+1)
                attributes.append(tokens[i+2:stop])
                i = stop + 1
            if tokens[i:i+3] == ['#', '!', '[']:
                stop = group_end(tokens, i+2)
                if not test_only and cfg_test_only(tokens[i+3:stop]):
                    self.report(path, i, 'test-only inner cfg must instead use an external cfg-gated module declaration')
                i = stop + 1
                continue
            if i >= end:
                if attributes:
                    raise ValueError('attribute has no item')
                return
            if tokens[i] == 'pub':
                i += 1
                if tokens[i:i+1] == ['(']:
                    i = group_end(tokens, i) + 1
            while tokens[i:i+1] in (['unsafe'], ['async'], ['default']) or tokens[i:i+2] == ['const','fn']:
                i += 1
            if i >= end:
                return
            token = tokens[i]
            gated = any(cfg_test_only(a) for a in attributes)
            if any(a[:1] == ['cfg_attr'] and {'path', 'cfg'}.intersection(a) for a in attributes):
                self.report(path, item, 'conditional cfg/path attributes are unsupported for test placement')
            if not test_only and any(test_attribute(a) for a in attributes):
                self.report(path, item, 'test definition: move it to an external #[cfg(test)] module')
            if token == 'mod' and i+2 < end and re.fullmatch(r'[^\W\d]\w*', tokens[i+1]):
                name, delimiter = tokens[i+1:i+3]
                try:
                    if delimiter == ';':
                        child, child_dir = self.external_module(directory, literal_directory, name, attributes)
                        self.load(child, child_dir, test_only or gated)
                        i += 3
                        continue
                    if delimiter == '{':
                        if gated and not test_only:
                            self.report(path, item, f'inline test-only module {name}: extract its body to an external module file')
                        if any(a[:1] == ['path'] for a in attributes):
                            raise ValueError('path attributes on inline modules are unsupported')
                        stop = group_end(tokens, i+2)
                        child_dir = directory / name
                        self.scan(path, child_dir, child_dir, test_only or gated, i+3, stop, True)
                        i = stop + 1
                        continue
                    raise ValueError(f'unsupported module declaration {name}')
                except ValueError as error:
                    self.report(path, item, str(error))
            # Macro token trees are opaque; cfg-gated module-level invocations
            # must still be separated, unlike statements inside a production body.
            macro = i
            while tokens[macro+1:macro+2] == ['::'] and macro+2 < end:
                macro += 2
            if tokens[macro+1:macro+2] == ['!'] and re.fullmatch(r'[^\W\d]\w*', token):
                opening = macro + (3 if token == 'macro_rules' else 2)
                if opening < end and tokens[opening] in ('(', '[', '{'):
                    if gated and not test_only and (module_scope or token == 'macro_rules'):
                        self.report(path, item, 'test-only macro implementation: move it to an external #[cfg(test)] module')
                    i = group_end(tokens, opening) + 1
                    continue
            if gated and not test_only and token in TEST_ITEM_KINDS:
                self.report(path, item, f'test-only {token} implementation: move it to an external #[cfg(test)] module')
            elif gated and not test_only and module_scope and token != 'use':
                self.report(path, item, f'unsupported test placement syntax near {token!r}; extract into an external #[cfg(test)] module')
            if token == '{':
                stop = group_end(tokens, i)
                self.scan(path, directory, literal_directory, test_only, i+1, stop, False)
                i = stop + 1
            elif token in ('(', '['):
                i = group_end(tokens, i) + 1
            else:
                i += 1


def test_placement(paths: list[Path]) -> TestPlacement:
    roots = [TAURI_SRC / 'lib.rs', TAURI_SRC / 'main.rs', BUILD_RS,
             *(CORE / name / 'src/lib.rs' for name in CORE_NAMES)]
    return TestPlacement(paths, roots)


def nested_test_modules() -> set[Path]:
    placement = test_placement([*TAURI_SRC.rglob('*.rs'), *CORE.rglob('*.rs')])
    return placement.tests - placement.production


def check_core_sources(core: Path = CORE) -> list[str]:
    """Fail-closed source ratchet for the small migrated core, including tests.

    This is not a general Rust parser/security sandbox. Migrated inner
    code follows a narrow syntax rule: explicit pure standard modules, no alias
    of the standard root, FFI, generated source or arbitrary macro expansion.
    """
    violations: list[str] = []
    pure_modules = {"borrow", "cell", "cmp", "collections", "convert", "default", "fmt",
                    "hash", "iter", "marker", "mem", "num", "ops", "option",
                    "path", "result", "slice", "str", "string", "time", "vec"}
    pure_macros = {"assert", "assert_eq", "assert_ne", "debug_assert", "debug_assert_eq",
                   "debug_assert_ne", "matches", "vec", "format", "write", "writeln",
                   "panic", "unreachable"}
    # Preserve newlines for diagnostics; remove comments/strings before syntax checks.
    for name in CORE_NAMES:
        for entry in (core / name).rglob("*"):
            if entry.is_symlink():
                violations.append(f"{entry}: core source symlinks are forbidden")
        for path in sorted((core / name).rglob("*.rs")):
            if not path.resolve().is_relative_to((core / name).resolve()):
                violations.append(f"{path}: source escapes core crate")
                continue
            text = source_code(path.read_text())
            patterns = [r'\bunsafe\b', r'\bextern\b', r'#\s*\[\s*path\b',
                        r'\bmacro_rules\s*!', r'\b(?:std|core|alloc)\s*(?:as\b|;)',
                        r'(?:\.|::)\s*(?:now|today|now_utc|now_local)\s*\(',
                        r'(?:\.|::)\s*(?:exists|try_exists|is_file|is_dir|is_symlink|metadata|symlink_metadata|canonicalize|read_dir|read_link|absolute)\s*\(']
            for pattern in patterns:
                if re.search(pattern, text):
                    violations.append(f"{path}: forbidden inner source construct {pattern}")
            for match in re.finditer(r'\b(?:std|core|alloc)\s*::\s*(\w+|\{)', text):
                if match[1] not in pure_modules:
                    violations.append(f"{path}: forbidden inner standard capability {match[0]}")
            for match in re.finditer(r'\b(\w+)\s*!\s*[({\[]', text):
                # Reviewed serde_json value construction only, never a bare/aliased macro.
                qualified_json = match[1] == "json" and text[:match.start()].endswith("serde_json::")
                if match[1] not in pure_macros and not qualified_json:
                    violations.append(f"{path}: unapproved inner macro {match[1]}")
    return violations


def check_workspace_members(metadata: dict) -> list[str]:
    expected = {(ROOT / "src-tauri" / rel).resolve() for rel in (
        "Cargo.toml", "crates/pivan-domain/Cargo.toml", "crates/pivan-application/Cargo.toml")}
    packages = {p["id"]: Path(p["manifest_path"]).resolve() for p in metadata["packages"]}
    actual = {packages[member] for member in metadata["workspace_members"]}
    defaults = {packages[member] for member in metadata["workspace_default_members"]}
    violations = [] if actual == defaults == expected else [
        "workspace members/defaults must exactly include reviewed outer, domain and application packages"]
    for package in metadata['packages']:
        if package['id'] not in metadata['workspace_members']:
            continue
        for dependency in package.get('dependencies', []):
            if dependency['name'] in CORE_NAMES and dependency.get('rename'):
                violations.append(f"{package['id']}: renamed core crate is unsupported by capability reference coverage")
    return violations


def check_core_dependencies(metadata: dict, core: Path = CORE,
                            selected: dict[str, set[tuple[str, str]]] | None = None) -> list[str]:
    """Inspect resolved edges of every kind/target, including renamed/transitive deps."""
    violations: list[str] = []
    packages = {p["id"]: p for p in metadata["packages"]}
    ids = {}
    for name in CORE_NAMES:
        expected = (core / name / "Cargo.toml").resolve()
        matches = [p for p in packages.values() if Path(p["manifest_path"]).resolve() == expected]
        if len(matches) != 1 or matches[0]["id"] not in metadata["workspace_members"]:
            violations.append(f"{name}: missing canonical workspace member")
            continue
        package = matches[0]
        for dependency in package.get("dependencies", []):
            if dependency["name"] == "chrono" and (
                dependency.get("uses_default_features", True)
                or set(dependency.get("features", [])) - {"std", "alloc"}
            ):
                violations.append(f"{name}: chrono must disable defaults and clock features")
        ids[name] = package["id"]
        if any("custom-build" in t["kind"] or t.get("proc_macro", False)
               or "proc-macro" in t["kind"] for t in package["targets"]):
            violations.append(f"{name}: core build scripts/procedural macros are forbidden")
    nodes = {n["id"]: n for n in metadata["resolve"]["nodes"]}
    for name, package_id in ids.items():
        allowed = {ids.get("pivan-domain")} if name == "pivan-application" else set()
        pending = [package_id]
        visited = set()
        while pending:
            current = pending.pop()
            if current in visited:
                continue
            visited.add(current)
            for edge in nodes[current]["deps"]:
                dependency = edge["pkg"]
                package = packages[dependency]
                if selected is not None and (package["name"], package["version"]) not in selected[name]:
                    continue
                pure = (package["name"] in PURE_PACKAGES
                        and (package.get("source") or "").startswith("registry+"))
                if dependency not in allowed and not pure:
                    violations.append(f"{name}: forbidden resolved dependency {package['name']}")
                pending.append(dependency)
    return violations


def check_workspace_policy_copies(paths: list[Path]) -> list[str]:
    """Migrated lexical rules have one inner owner; native ports are not copies."""
    migrated = r"(?:prompt_relative_path|validate_new_entry_name|should_skip_search_directory|repository_name_from_remote|normalize_workspace_candidate)"
    violations = []
    for path in paths:
        if re.search(r"\bfn\s+" + migrated + r"\s*\(", path.read_text()):
            violations.append(f"{path}: workspace policy must use its inner owner")
    return violations


def check_source_watch_boundaries(paths: list[Path]) -> list[str]:
    """Keep migrated routing/admission policy inward and sources on-demand."""
    violations = []
    pure = r"(?:ordinary_absolute|checkout_at_depth|validate_target_request|validate_target_identity|is_git_metadata_path|is_ignored|rejects_external_source_path)"
    for path in paths:
        if path.name not in {"source_browser_ops.rs", "file_watcher.rs"}:
            continue
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\bfn\s+" + pure + r"\s*\(", text):
            violations.append(f"{path}: source/watch policy must use its inner owner")
        if path.name == "source_browser_ops.rs" and re.search(
            r"\b(?:FileWatcher|FileWatcherState|notify|notify_debouncer_mini|git_ops|sync_workspace_on_pi_turn_done)\b", text
        ):
            violations.append(f"{path}: source operations must not acquire watch/native-sync effects")
    return violations


def check_git_inspection_boundaries(paths: list[Path]) -> list[str]:
    """Prevent migrated inspection policy copies and obvious sync authority leaks."""
    violations = []
    pure = r"(?:git_text_content|normalize_git_hub_remote|parse_git_status_line|repo_sort_key|build_repo_status|collect_non_empty_repo_status)"
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\bfn\s+" + pure + r"\s*\(", text):
            violations.append(f"{path}: Git inspection policy must use its inner owner")
        if path.name == "git_image.rs" or (path.name == "inspection.rs" and path.parent.name == "git_ops"):
            if re.search(r"\b(?:sync_workspace\w*|commit_and_push\w*|run_git_command\w*|git_add_paths)\b", text):
                violations.append(f"{path}: Git inspection adapter must not acquire mutation effects")
    return violations


def check_git_sync_boundaries(paths: list[Path]) -> list[str]:
    """Sync sequencing stays inward; native composition/adapters retain effects."""
    migrated = r"(?:push_with_rebase_retry|resolve_generated_summary_rebase_conflicts|resolve_generated_summary_conflict_set|classify_generated_conflicts|build_generated_sync_targets|align_primary_main_to_origin_preserving_worktree|sync_operational_state_paths_from_primary_main|classify_local_ahead_commits|is_operational_local_ahead_path|is_harness_path)"
    violations = []
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\bfn\s+" + migrated + r"\s*\(", text):
            violations.append(f"{path}: Git sync orchestration must use its inner owner")
    return violations


def check_readiness_boundaries(paths: list[Path]) -> list[str]:
    """Readiness policy stays inward; native transport is not a command domain API."""
    migrated = r"(?:python_version_is_supported|node_version_satisfies_minimum|pi_readiness_outcome|resolve_pi_auth_target|build_pi_readiness_report|check_github_access|classify_github_ssh|evaluate_managed_python|evaluate_node)"
    violations = []
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\bfn\s+" + migrated + r"\s*\(", text):
            violations.append(f"{path}: readiness policy must use its inner owner")
        if path.name in {"runtime_cli_tools.rs", "managed_git_tools.rs", "managed_python.rs", "pi_runtime.rs", "app_operations.rs"} and re.search(r"\bprerequisite_ops\s*::", text):
            violations.append(f"{path}: runtime adapters must not depend on readiness command composition")
    return violations


def check_pi_history_boundaries(paths: list[Path]) -> list[str]:
    """Persisted reads cannot regain live authority; normalized policy has one owner."""
    violations = []
    migrated = r"(?:frontend_to_settings_key|parse_settings_response|hydrated_entry_matches|bounded_session_activity_entries|supported_prompt_image_mime_type|prompt_image_extension|compute_edit_hunks|compute_write_hunks|diff_payload_from_lines)"
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\bfn\s+" + migrated + r"\s*\(", text):
            violations.append(f"{path}: Pi history policy must use its inner owner")
        if path.name in {"pi_history.rs", "pi_protocol.rs", "pi_attachments.rs", "pi_rpc_diff.rs"} or path.parent.name == "pi_history":
            if re.search(r"\b(?:pi_rpc_ops|AppHandle|Emitter|PiRpcSessionHandle|spawn_rpc_session|emit_event|sync_workspace\w*)\b", text):
                violations.append(f"{path}: persisted Pi adapters must not acquire live/session-sync authority")
    return violations


def check_pi_live_boundaries(paths: list[Path]) -> list[str]:
    """Normalized facts have one owner; wire adapters cannot regain UI authority."""
    violations = []
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\b(?:enum\s+(?:PiRpcEvent|PiRpcSkippedReason)|struct\s+ToolCallAccumulatorEntry|fn\s+(?:streaming_tool_call_update_id|final_tool_call_args_and_name))\b", text):
            violations.append(f"{path}: live Pi policy must use its inner owner")
        if path.name == "pi_rpc_ops.rs" or path.parent.name == "pi_rpc_ops":
            if re.search(r"\b(?:task_start_ops|transport)\b", source_code(text)):
                violations.append(f"{path}: native Pi startup must not depend on command transport")
        if path.parent.name == "pi_live" and path.name in {"wire.rs", "commands.rs"}:
            if re.search(r"\b(?:tauri|AppHandle|Emitter|task_start|task_successor|task_created|pi_rpc_ops)\b", text):
                violations.append(f"{path}: Pi wire adapters must not acquire UI/session authority")
        if path.parent.name == "pi_live" and path.name == "events.rs":
            if re.search(r"\b(?:task_start|task_successor|task_created|task_resource_fence)\b", text):
                violations.append(f"{path}: Tauri projection must not acquire lifecycle authority")
    return violations


def check_pi_auth_boundaries(paths: list[Path]) -> list[str]:
    """Auth result/correlation policy has one owner; do not couple auth to chat authority."""
    violations = []
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\b(?:struct\s+PiAuth(?:MethodOption|ProviderOption|ListResult|OperationResult|StartResult)|fn\s+(?:sanitize_operation_id|requested_operation_id|operation_result))\b", text):
            violations.append(f"{path}: provider auth policy must use its inner owner")
        if path.name == "pi_auth_ops.rs" or path.parent.name == "pi_auth_ops":
            if re.search(r"\b(?:pi_rpc_ops|task_start|task_successor|task_created|task_resource_fence)\s*::", text):
                violations.append(f"{path}: provider auth adapters must not acquire chat/task authority")
    return violations


def check_task_authority_boundaries(paths: list[Path]) -> list[str]:
    """Task evidence policy stays inward; native adapters never navigate the UI."""
    violations = []
    owners = {"task_created", "task_start", "task_successor"}
    for path in paths:
        if path.stem not in owners and path.parent.name not in owners:
            continue
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\b(?:struct\s+(?:Receipt|ChainNode|Binding|Edge|Run|Ledger|Request|Attempt)|fn\s+(?:authorized|valid_id|validate_request|apply_request))\b", text):
            violations.append(f"{path}: task authority policy must use its inner owner")
        if path.stem == "task_start" or path.parent.name == "task_start":
            if re.search(r"\b(?:pi_rpc_ops|task_start_ops|transport)\b", source_code(text)):
                violations.append(f"{path}: native task-start authority must not depend on registry/command transport")
        if re.search(r"\b(?:AppHandle|Emitter|WebviewWindow)\b", text):
            violations.append(f"{path}: task authority adapters must not acquire UI delivery authority")
    return violations


def check_ci_maintenance_boundaries(paths: list[Path]) -> list[str]:
    """Classifiers have one inner owner; CI adapters cannot acquire launch authority."""
    violations = []
    owners = {"ci_monitor_ops", "remote_ci_ops", "local_ci_history", "task_retention_ops"}
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\bfn\s+(?:parse_pr_ci_status|classify_history_line|classify_history_event|is_exact_concurrent_kanban_overwrite_error|snapshot_from_raw|local_history_observation)\s*\(", text):
            violations.append(f"{path}: CI/history policy must use its inner owner")
        if path.stem in owners or path.parent.name in owners:
            if re.search(r"\b(?:pi_rpc_ops|task_start|task_successor|task_created)\s*::", text):
                violations.append(f"{path}: maintenance adapters must not acquire task launch authority")
    return violations


def check_native_diagnostics_boundaries(paths: list[Path]) -> list[str]:
    """Diagnostic classification stays inward; native handles/effects stay outer."""
    violations = []
    for path in paths:
        text = "\n".join(line for _, line in production_lines(path))
        if re.search(r"\b(?:fn\s+(?:looks_defunct|looks_like_pi_command|direct_pi_child_rows|stable_values)|struct\s+StalePiChildCleanupResult)\b", text):
            violations.append(f"{path}: native diagnostic policy must use its inner owner")
    return violations


def main() -> int:
    rust_paths = sorted(TAURI_SRC.rglob("*.rs")) + sorted(CORE.rglob("*.rs")) + [BUILD_RS]
    violations = []
    placement = test_placement(rust_paths)
    violations.extend(sorted(placement.violations))
    test_modules = placement.tests - placement.production
    violations.extend(check_forbidden_production_patterns(
        [p for p in rust_paths if p not in test_modules]))
    try:
        inventory = load_inventory(OWNERSHIP.read_text())
        violations.extend(check_ownership(inventory, rust_paths))
        violations.extend(check_ops_boundaries(inventory))
        violations.extend(CapabilityGraph(ROOT / 'src-tauri', inventory).check())
    except (OSError, ValueError, TypeError, KeyError) as error:
        violations.append(f"cannot verify backend ownership: {error}")
    violations.extend(check_app_support_literal(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_composition())
    violations.extend(check_core_sources())
    violations.extend(check_workspace_policy_copies(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_source_watch_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_git_inspection_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    # Apply the existing production-only sync policy check to the same source
    # contexts after its formerly inline test bindings move to a child file.
    violations.extend(check_git_sync_boundaries(
        sorted(p for p in TAURI_SRC.rglob('*.rs') if p not in test_modules)))
    violations.extend(check_readiness_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_pi_history_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_pi_live_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_pi_auth_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_task_authority_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_ci_maintenance_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_native_diagnostics_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    try:
        result = subprocess.run(
            ["cargo", "metadata", "--manifest-path", str(ROOT / "src-tauri/Cargo.toml"),
             "--format-version", "1", "--locked"],
            check=True, capture_output=True, text=True,
        )
        metadata = json.loads(result.stdout)
        violations.extend(check_workspace_members(metadata))
        violations.extend(check_core_dependencies(
            metadata,
            selected=selected_core_packages(ROOT / "src-tauri/Cargo.toml"),
        ))
    except (OSError, subprocess.CalledProcessError, ValueError, KeyError) as error:
        violations.append(f"cannot verify resolved core dependency graph: {error}")

    if violations:
        print("Rust backend guardrail violations:", file=sys.stderr)
        for violation in violations:
            print(f"  - {violation}", file=sys.stderr)
        return 1

    print("Rust backend guardrails passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
