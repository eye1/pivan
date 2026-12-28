from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import dataclass, field
import json
from pathlib import PurePosixPath
import re
from typing import NamedTuple

from scripts.check_production_file_sizes import CheckError, MANIFEST as PRODUCTION_SIZES, manifest_entries, read_json
from scripts.guardrail_exceptions import normalized_reason, reason_problem
from scripts.rust_source_syntax import group_end, use_leaves

IDENT = re.compile(r'[^\W\d]\w*\Z')
OPEN = {'(': ')', '[': ']', '{': '}'}
FS_METHODS = set('absolute canonicalize create_dir create_dir_all is_dir is_file is_symlink '
                 'read_dir read_link symlink_metadata try_exists set_permissions sync_all '
                 'sync_data read_to_string read_to_end exists'.split())
FS_HEADS = {'fs', 'File', 'OpenOptions', 'WalkDir', 'FSEventStream', 'notify'}
TEMP_HEADS = {'tempfile', 'TempDir', 'NamedTempFile'}
EFFECT_HEADS = set('Command TokioCommand Stdio process env thread socket TcpStream '
                   'UnixStream UdpSocket reqwest ureq tauri_plugin_shell keyring SecurityFramework async_runtime tokio '
                   'libc dispatch crossbeam_channel git2 gix dirs objc2'.split())
EFFECT_METHODS = set('spawn spawn_blocking wait_with_output try_wait kill lock try_lock '
                     'blocking_lock get_or_init get_or_try_init emit emit_to listen unlisten '
                     'manage try_state get_webview_window set_activation_policy '
                     'set_dock_visibility set_badge_count set_menu recv recv_timeout '
                     'read read_exact read_line write write_all send try_send send_timeout notify_all notify_one wait_timeout flush sync_all sync_data app_data_dir app_config_dir app_log_dir app_cache_dir home_dir'.split())
CLOCK_CALLS = {'Instant::now', 'SystemTime::now', 'Utc::now', 'Local::now', 'Uuid::new_v4'}
EFFECT_MACROS = {'println', 'eprintln', 'print', 'eprint', 'dbg', 'tauri::generate_context',
                 'objc2::msg_send', 'tracing::info', 'tracing::warn', 'tracing::error',
                 'log::info', 'log::warn', 'log::error'}
MODIFIERS = {'pub', 'unsafe', 'async', 'const', 'extern', 'default'}
DOMAIN_MIN_PURE_FN_BYTES = 3000
DOMAIN_MIN_PURE_FN_SHARE = 0.25
USE_CASE_MIN_FLOWS = 8
USE_CASE_MIN_EFFECT_SITES = 3
USE_CASE_MIN_BYTES = 8000
FLAGS = ('domainInside', 'useCaseInside', 'transportInside')
LAYERS = ('domain', 'application', 'outer', 'test')
MANIFEST = 'src-tauri/rust-layers.json'
SHRINK_ALLOWANCE = 512


def groups(tokens):
    stack, pairs = [], {}
    for i, t in enumerate(tokens):
        if t in OPEN:
            stack.append(i)
        elif t in OPEN.values():
            if not stack or OPEN[tokens[stack[-1]]] != t:
                raise ValueError('unmatched Rust delimiter')
            start = stack.pop()
            pairs[start], pairs[i] = i, start
    if stack:
        raise ValueError('unclosed Rust delimiter')
    return pairs


def attributes_before(tokens, pairs, i):
    attrs = []
    while i:
        p = tokens[i - 1]
        if p in MODIFIERS or (p.startswith('"') and tokens[i - 2:i - 1] == ['extern']):
            i -= 1
        elif p == ')' and tokens[pairs[i - 1] - 1:pairs[i - 1]] == ['pub']:
            i = pairs[i - 1] - 1
        elif p == ']' and tokens[pairs[i - 1] - 1:pairs[i - 1]] == ['#']:
            start = pairs[i - 1]
            attrs.append(tokens[start + 1:i - 1])
            i = start - 1
        else:
            break
    return i, attrs


def byte_offsets(text):
    result = [0]
    chars = (m[0] for m in re.finditer(r'\r\n|.', text, re.S)) if '\r' in text else text
    for c in chars:
        result.append(result[-1] + len(c.encode('utf-8')))
    return result


def path_before(tokens, i):
    parts = [tokens[i]]
    while i >= 2 and tokens[i - 1] == '::' and IDENT.fullmatch(tokens[i - 2]):
        i -= 2
        parts.append(tokens[i])
    return '::'.join(reversed(parts)), i > 0 and tokens[i - 1] == '.'


def imports(tokens):
    choices = defaultdict(set)
    for i, t in enumerate(tokens):
        if t != 'use' or i + 1 == len(tokens) or tokens[i + 1] == '<':
            continue
        j = i + 1
        try:
            while j < len(tokens) and tokens[j] != ';':
                if tokens[j] == '{':
                    j = group_end(tokens, j)
                j += 1
            for path, name in use_leaves(tokens[i + 1:j]):
                if name != '*':
                    choices[name].add('::'.join(path))
        except ValueError:
            continue
    return {name: next(iter(paths)) for name, paths in choices.items() if len(paths) == 1}


def expanded(path, aliases):
    head, sep, tail = path.partition('::')
    return aliases.get(head, head) + (sep + tail if sep else '')


class Call(NamedTuple):
    path: str
    method: bool
    delimiter: str
    arg: str
    self_call: bool


def calls_in(tokens, lo, hi, aliases):
    calls = []
    for i in range(lo, hi - 1):
        if not IDENT.fullmatch(tokens[i]):
            continue
        j = i + 1
        if tokens[j:j + 2] == ['::', '<']:
            depth = 1
            j += 2
            while j < hi and depth:
                depth += (tokens[j] == '<') - (tokens[j] == '>')
                j += 1
        if j >= hi or tokens[j] not in {'(', '!'}:
            continue
        if tokens[i] in {'if', 'while', 'for', 'match', 'return', 'move', 'fn', 'unsafe', 'use'}:
            continue
        if tokens[i - 1:i] == ['fn']:
            continue
        name, method = path_before(tokens, i)
        calls.append(Call(name if method else expanded(name, aliases), method, tokens[j],
                          tokens[j + 1] if j + 1 < hi else '', i >= 2 and tokens[i - 2:i] == ['self', '.']))
    return calls


def markers(call):
    path, method, delimiter, arg, _ = call
    segments = path.split('::')
    leaf = segments[-1]
    if delimiter == '!':
        return {'runtime'} if path in EFFECT_MACROS else set()
    if (method and leaf in FS_METHODS or len(segments) > 1 and
            (set(segments[:-1]) & FS_HEADS or leaf in FS_METHODS or
             '::os::unix::fs::' in path)):
        return {'fs'}
    if set(segments) & TEMP_HEADS or leaf in {'tempdir', 'tempdir_in', 'tempfile_in'}:
        return {'fs', 'temp'}
    if ((leaf == 'new' and set(segments) & {'Command', 'TokioCommand'}
         or path.endswith('managed_git_tools::command')) and re.fullmatch(r'"(?:[^"\n]*/)?git"', arg)
            or path.endswith('managed_git_tools::direct_query')):
        return {'runtime', 'gitBuilder'}
    if (set(segments[:-1]) & EFFECT_HEADS or path in CLOCK_CALLS or
            '::'.join(segments[-2:]) in CLOCK_CALLS or method and leaf in EFFECT_METHODS):
        return {'runtime'}
    return set()


@dataclass
class Function:
    name: str
    path: str
    family: str
    impl: str | None
    test_route: bool
    span: tuple[int, int]
    test: bool
    command: bool
    flows: int
    calls: list[Call]
    effects: set[str]
    edges: set[int] = field(default_factory=set)


def impl_ranges(tokens, pairs):
    for i, t in enumerate(tokens):
        if t != 'impl' or i not in (0, 1) and tokens[i - 1] not in {'}', ';', '{', ']', 'unsafe'}:
            continue
        j = i + 1
        while j < len(tokens) and tokens[j] not in {'{', ';', '}', '='}:
            j += 1
        if j == len(tokens) or tokens[j] != '{':
            continue
        head = ' '.join(tokens[i + 1:j]).split(' where ', 1)[0].rsplit(' for ', 1)[-1]
        head = re.sub(r'^<.*?>\s*', '', head)
        names = head.split('<', 1)[0].split()
        if names and IDENT.fullmatch(names[-1]):
            yield j, pairs[j], names[-1]


def functions(path, unit, tokens, production_tokens, offsets, byte_at, test_attribute, whole_test):
    pairs = groups(tokens)
    aliases = imports(tokens)
    production_aliases = aliases if production_tokens is tokens else imports(production_tokens)
    impls = list(impl_ranges(tokens, pairs))
    skip = 0
    for i, t in enumerate(tokens):
        if i < skip:
            continue
        if t == 'macro_rules' and tokens[i + 1:i + 2] == ['!'] and i + 3 in pairs:
            skip = pairs[i + 3] + 1
        if t != 'fn' or i + 2 >= len(tokens) or not IDENT.fullmatch(tokens[i + 1]):
            continue
        start, attrs = attributes_before(tokens, pairs, i)
        j = i + 2
        angle = 0
        while j < len(tokens):
            tok = tokens[j]
            if (not angle and tok in {';', '{', '}', '=', ',', ')', ']'}) or angle < 0:
                break
            if tok == '<':
                angle += 1
            elif tok == '>' and tokens[j - 1:j] != ['-']:
                angle -= 1
            elif tok in OPEN:
                j = pairs[j]
            j += 1
        if j == len(tokens) or tokens[j] != '{' or angle:
            continue
        end = pairs[j]
        test = any(test_attribute(a) for a in attrs)
        test_route = whole_test or test or not production_tokens[i]
        body = tokens if test_route else production_tokens
        calls = calls_in(body, j + 1, end, aliases if test_route else production_aliases)
        if path.startswith('src-tauri/crates/'):
            calls = [call for call in calls if not call.method]
        effects = set().union(*(markers(call) for call in calls))
        if 'gitBuilder' in effects:
            effects.remove('gitBuilder')
            if any(call.method and call.path in {'spawn', 'output', 'status'} for call in calls):
                effects.add('git')
        owner = next((name for lo, hi, name in reversed(impls) if lo < i < hi), None)
        yield Function(tokens[i + 1], path, unit, owner, test_route,
                       (byte_at[offsets[start]], byte_at[offsets[end] + 1]), test,
                       any(a[:3] == ['tauri', '::', 'command'] for a in attrs),
                       sum(tok in {'if', 'match'} for tok in body[j + 1:end]), calls, effects)


def reach(functions):
    by_path, by_family, by_module, by_impl, by_family_impl = (defaultdict(list) for _ in range(5))
    for i, f in enumerate(functions):
        if f.impl:
            by_impl[f.path, f.impl, f.name].append(i)
            by_family_impl[f.family, f.impl, f.name].append(i)
        else:
            by_path[f.path, f.name].append(i)
            by_family[f.family, f.name].append(i)
        rel = PurePosixPath(f.path.split('/src/', 1)[-1])
        module = rel.parent.parts if rel.name == 'mod.rs' else rel.with_suffix('').parts
        if not f.impl:
            for k in range(len(module)):
                by_module[module[k:], f.name].append(i)
    for i, f in enumerate(functions):
        for call in f.calls:
            path, method, delimiter, _, self_call = call
            if delimiter != '(' or markers(call):
                continue
            parts = path.split('::')
            name = parts[-1]
            candidates = []
            if self_call or len(parts) == 2 and parts[0] == 'Self':
                candidates = by_impl[f.path, f.impl, name]
            elif not method and len(parts) > 1:
                module = tuple(p for p in parts[:-1] if p not in {'crate', 'super', 'self'})
                if module and module[-1][:1].isupper():
                    candidates = (by_impl[f.path, module[-1], name] or
                                  by_family_impl[f.family, module[-1], name])
                elif module and module[0] not in {'pivan_domain', 'pivan_application'}:
                    candidates = by_module[module, name]
                elif not module and parts[0] in {'super', 'self'}:
                    candidates = by_family[f.family, name]
            elif not method:
                candidates = by_path[f.path, name] or by_family[f.family, name]
            candidates = [k for k in candidates if not functions[k].test and
                          (f.test_route or not functions[k].test_route) and
                          (functions[k].path.split('/src/', 1)[0] == f.path.split('/src/', 1)[0])]
            if len(candidates) == 1 and candidates[0] != i:
                f.edges.add(candidates[0])
    pending = True
    while pending:
        pending = False
        for f in functions:
            effects = f.effects.union(*(functions[i].effects for i in f.edges))
            if effects != f.effects:
                f.effects = effects
                pending = True


def effect_sites(f, all_functions):
    return (sum(bool(markers(c)) for c in f.calls) +
            len({i for i in f.edges if all_functions[i].effects}))


def union(spans):
    result = []
    for start, stop in sorted(spans):
        if result and result[-1][1] >= start:
            result[-1] = (result[-1][0], max(result[-1][1], stop))
        else:
            result.append((start, stop))
    return result


def size(spans):
    return sum(stop - start for start, stop in spans)


def overlap(span, spans):
    start, stop = span
    return sum(max(0, min(stop, b) - max(start, a)) for a, b in spans)


@dataclass
class Source:
    layer: str
    bytes: int
    test_spans: list[tuple[int, int]]
    functions: list[Function]

    def metrics(self, all_functions):
        test_bytes = size(self.test_spans)
        pure = pure_commands = effectful = use_case = 0
        tests = fs = temp = git = commands = 0
        last_end = -1
        for fn in self.functions:
            if fn.test:
                tests += 1
                fs += 'fs' in fn.effects
                temp += 'temp' in fn.effects
                git += 'git' in fn.effects
            start, end = fn.span
            if start < last_end:
                continue
            last_end = end
            charged = end - start - overlap(fn.span, self.test_spans)
            if not charged:
                continue
            commands += fn.command
            if fn.effects:
                effectful += charged
            else:
                pure += charged
                pure_commands += charged if fn.command else 0
            if fn.flows >= USE_CASE_MIN_FLOWS and effect_sites(fn, all_functions) >= USE_CASE_MIN_EFFECT_SITES:
                use_case += charged
        production = self.bytes - test_bytes
        return dict(productionBytes=production, testBytes=test_bytes, tests=tests, fsTests=fs,
                    tempTests=temp, gitTests=git, pureFnBytes=pure, effectfulBytes=effectful,
                    structuralBytes=production - pure - effectful, pureCommandBytes=pure_commands,
                    useCaseBytes=use_case, commands=commands)


def scan_source(root, path, layer, unit, placement, whole_test, test_attribute):
    data = path.read_bytes()
    tokens, offsets, _ = placement.parsed[path]
    production_tokens, _, _ = placement.production_tokens(path)
    byte_at = byte_offsets(data.decode('utf-8'))
    found = list(functions(path.relative_to(root).as_posix(), unit, tokens, production_tokens,
                           offsets, byte_at, test_attribute, whole_test))
    if whole_test:
        test_spans = [(0, len(data))]
    else:
        test_spans = union([
            (byte_at[offsets[a]], byte_at[offsets[b - 1] + len(tokens[b - 1])])
            for a, b in placement.test_only_items.get(path, set())
        ] + [fn.span for fn in found if fn.test])
    if layer == 'test' and not whole_test:
        raise ValueError('test inventory unit has a production route')
    return Source(layer, len(data), test_spans, found)


def measure(root, placement, inventory, unit_of, test_attribute, integration=None):
    owners = {unit: entry['layer'] for entry in inventory['owners'] for unit in entry['units']}
    sources = {}
    for parser in (placement, integration):
        if parser is None:
            continue
        for path in sorted(parser.sources):
            rel = path.relative_to(root / 'src-tauri').as_posix()
            unit = unit_of(rel) if parser is placement else rel
            try:
                if parser is placement and unit not in owners:
                    raise ValueError('missing backend owner')
                if path not in parser.parsed:
                    raise ValueError('test placement could not read or tokenize this source')
                whole_test = parser is integration or path not in parser.production
                layer = owners[unit] if parser is placement else 'test'
                sources[rel] = scan_source(root, path, layer, unit, parser, whole_test, test_attribute)
            except (OSError, ValueError) as error:
                raise ValueError(f'{rel}: {error}') from error
    all_functions = [fn for source in sources.values() for fn in source.functions]
    reach(all_functions)
    return {
        rel: (source.layer, source.bytes, source.metrics(all_functions))
        for rel, source in sources.items()
    }


def flag_hits(sources):
    hits = set()
    for path, (layer, _, row) in sources.items():
        if layer != 'outer' or not path.startswith('src/') or not row['productionBytes']:
            continue
        pure = row['pureFnBytes'] - row['pureCommandBytes']
        if pure >= DOMAIN_MIN_PURE_FN_BYTES and pure >= DOMAIN_MIN_PURE_FN_SHARE * (pure + row['effectfulBytes']):
            hits.add(('domainInside', path))
        if row['useCaseBytes'] >= USE_CASE_MIN_BYTES:
            hits.add(('useCaseInside', path))
        if row['commands'] and path != 'src/transport.rs' and not path.startswith('src/transport/'):
            hits.add(('transportInside', path))
    return hits


def fields(data, keys, label):
    if not isinstance(data, dict):
        raise ValueError(f'{label}: expected an object')
    if data.keys() != set(keys):
        raise ValueError(f'{label}: provide exactly {", ".join(keys)}')


def manifest_rows(raw, name, keys):
    if not isinstance(raw[name], list):
        raise ValueError(f'{MANIFEST}: {name} must be an array')
    for index, row in enumerate(raw[name], 1):
        label = f'{MANIFEST}: {name} row {index}'
        fields(row, keys, label)
        path = row['path']
        if (not isinstance(path, str) or not path.startswith('src/')
                or any(c in path for c in '*?[]\\\0\r\n') or '..' in PurePosixPath(path).parts
                or PurePosixPath(path).as_posix() != path):
            raise ValueError(f'{label}: path must be normalized under src/ with no wildcards: {path!r}')
        label += f' ({path})'
        if problem := reason_problem(normalized_reason(row)):
            raise ValueError(f'{label}: {problem}; provide a file-specific reason')
        yield label, row


def load_manifest(root):
    raw = read_json(root, MANIFEST)
    fields(raw, ('schemaVersion', 'flagAllowlist', 'sizes'), MANIFEST)
    if type(raw['schemaVersion']) is not int or raw['schemaVersion'] != 1:
        raise ValueError(f'{MANIFEST}: expected schemaVersion 1')
    allowances = set()
    for label, row in manifest_rows(raw, 'flagAllowlist', ('flag', 'path', 'reason')):
        flag = row['flag']
        if flag not in FLAGS:
            raise ValueError(f'{label}: unknown flag {flag!r}')
        key = flag, row['path']
        if key in allowances:
            raise ValueError(f'{label}: duplicate {flag} allowance')
        allowances.add(key)
    sizes = {}
    for label, row in manifest_rows(raw, 'sizes', ('path', 'bytes', 'reason')):
        path, count = row['path'], row['bytes']
        if type(count) is not int or count < 0:
            raise ValueError(f'{label}: bytes must be a non-negative integer')
        if path in sizes:
            raise ValueError(f'{label}: duplicate size row')
        sizes[path] = count
    return allowances, sizes


def check(root, placement, inventory, unit_of, test_attribute):
    try:
        allowances, sizes = load_manifest(root)
        shared_sizes = manifest_entries(root)
        sources = measure(root, placement, inventory, unit_of, test_attribute)
    except (OSError, ValueError, CheckError) as error:
        return [f'cannot verify Rust layers: {error}']
    hits = flag_hits(sources)
    violations = [
        f'{path}: {flag} has no allowance; move the code inward or add a reviewed flagAllowlist row in {MANIFEST}'
        for flag, path in sorted(hits - allowances)
    ]
    violations.extend(
        f'{path}: stale {flag} allowance in {MANIFEST}; remove the row in the PR that cleared the flag'
        for flag, path in sorted(allowances - hits)
    )
    covered = {path for _, path in allowances}
    violations.extend(
        f'{path}: missing sizes row in {MANIFEST}; record the current byte size with the reviewed allowance'
        for path in sorted(covered - sizes.keys())
    )
    for path, recorded in sorted(sizes.items()):
        source = sources.get(path)
        if path not in covered or source is None or not source[2]['productionBytes']:
            violations.append(f'{path}: stale sizes row in {MANIFEST} (not an allowlisted production file); remove it')
        else:
            actual = source[1]
            if actual > recorded:
                violations.append(f'{path}: grew from {recorded} to {actual} bytes; move the added code inward or '
                                  f'raise the record in {MANIFEST} with a reviewed reason')
            elif actual < recorded - SHRINK_ALLOWANCE:
                violations.append(f'{path}: shrank from {recorded} to {actual} bytes; lower the record in {MANIFEST}')
        shared = shared_sizes.get(f'src-tauri/{path}')
        if shared is not None and shared != recorded:
            violations.append(f'{path}: {MANIFEST} records {recorded} bytes but {PRODUCTION_SIZES} records {shared}; '
                              'use the same byte count in both records')
    return violations


def report(root, placement, inventory, unit_of, test_attribute, integration):
    allowances, sizes = load_manifest(root)
    sources = measure(root, placement, inventory, unit_of, test_attribute, integration)
    hits = flag_hits(sources)
    rows = [row for _, _, row in sources.values()]

    def total(key):
        return sum(row[key] for row in rows)

    production = total('productionBytes')
    layers = {}
    for layer in LAYERS:
        group = [row for owner, _, row in sources.values() if owner == layer]
        layers[layer] = {key: sum(row[key] for row in group)
                         for key in ('productionBytes', 'testBytes', 'tests', 'fsTests', 'gitTests')}
        layers[layer]['sharePercent'] = round(100 * layers[layer]['productionBytes'] / production, 1) if production else 0.0
    return {
        'productionBytes': production,
        'testBytes': total('testBytes'),
        'layers': layers,
        'outer': {key: sum(row[key] for layer, _, row in sources.values() if layer == 'outer')
                  for key in ('pureFnBytes', 'effectfulBytes', 'structuralBytes')},
        'tests': {'total': total('tests'), 'fs': total('fsTests'), 'temp': total('tempTests'), 'git': total('gitTests'),
                  'fsFiles': sum(row['fsTests'] > 0 for row in rows), 'gitFiles': sum(row['gitTests'] > 0 for row in rows)},
        'flags': {flag: {'count': sum(hit == flag for hit, _ in hits),
                         'files': sorted(path for hit, path in hits if hit == flag),
                         'allowlisted': sorted(path for hit, path in hits & allowances if hit == flag)}
                  for flag in FLAGS},
        'sizes': {'covered': len(sizes), 'bytes': sum(sizes.values())},
    }


def print_report(data):
    print('Rust layer report (effect classification and FS/Git test counts are estimates)')
    print(f"Production: {data['productionBytes']:,} B; test: {data['testBytes']:,} B")
    for layer, row in data['layers'].items():
        print(f"  {layer}: {row['productionBytes']:,} B ({row['sharePercent']:.1f}%), "
              f"{row['testBytes']:,} test B, {row['tests']} tests ({row['fsTests']} FS, {row['gitTests']} Git)")
    outer = data['outer']
    print(f"Outer production: {outer['pureFnBytes']:,} pure function B, {outer['effectfulBytes']:,} effectful B, "
          f"{outer['structuralBytes']:,} structural B")
    tests = data['tests']
    print(f"Tests: {tests['total']} total, {tests['fs']} FS ({tests['fsFiles']} files; {tests['temp']} use temp storage), "
          f"{tests['git']} Git ({tests['gitFiles']} files)")
    for flag, row in data['flags'].items():
        print(f"{flag}: {row['count']} files, {len(row['allowlisted'])} allowlisted")
        for path in row['files']:
            print(f"  {path}{' (allowlisted)' if path in row['allowlisted'] else ''}")
    print(f"Size records: {data['sizes']['covered']} files, {data['sizes']['bytes']:,} B")


def parse_args(argv):
    parser = argparse.ArgumentParser(description='Check Rust backend guardrails or report layer measurements.')
    parser.add_argument('--report', action='store_true', help='report only; effect-based figures are estimates')
    parser.add_argument('--json', action='store_true', help='emit the layer report as JSON')
    args = parser.parse_args(argv)
    if args.json and not args.report:
        parser.error('--json requires --report')
    return args


def emit_report(data, as_json):
    if as_json:
        print(json.dumps(data, indent=2))
    else:
        print_report(data)
