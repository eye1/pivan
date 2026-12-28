import importlib.util
import json
import copy
import re
import shutil
import sys
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts.locking_contract import KEY_FIELDS, MANIFEST as LOCK_MANIFEST
from scripts.rust_source_syntax import rust_tokens

SCRIPT = Path(__file__).resolve().parents[1] / "check-rust-backend-guardrails.py"
spec = importlib.util.spec_from_file_location("rust_guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


def rust_paths():
    return list(guard.TAURI_SRC.rglob("*.rs")) + list(guard.CORE.rglob("*.rs")) + [guard.BUILD_RS]


def nested_test_modules():
    placement = guard.test_placement(rust_paths())
    return placement.tests - placement.production


class RustTokenTests(unittest.TestCase):
    def test_tokens_and_offsets_after_comments_and_literals(self):
        for source, spellings, expected in (
            ('  /* outer /* nested */ done */ r#élan::é // trailing',
             ('r#élan', '::', 'é'), ('élan', '::', 'é')),
            ('  r#"x"y"# br"bytes" cr##"a"#b"## next',
             ('r#"x"y"#', 'br"bytes"', 'cr##"a"#b"##', 'next'),
             ('r#"x"y"#', 'br"bytes"', 'cr##"a"#b"##', 'next')),
            (r'''  &'a x 'z' b'\x41' '\u{1F600}' c"\"" b"\n" next''',
             ('&', "'", 'a', 'x', "'z'", r"b'\x41'", r"'\u{1F600}'", r'c"\""', r'b"\n"', 'next'),
             ('&', "'", 'a', 'x', "'z'", r"b'\x41'", r"'\u{1F600}'", r'c"\""', r'b"\n"', 'next')),
        ):
            with self.subTest(source=source):
                offsets = []
                self.assertEqual(rust_tokens(source, offsets), list(expected))
                end = 0
                for offset, spelling in zip(offsets, spellings, strict=True):
                    self.assertEqual(offset, source.index(spelling, end))
                    end = offset + len(spelling)

    def test_unterminated_forms_keep_diagnostics_and_offsets(self):
        for source, message, expected in (
            ('fn /* outer /* closed */', 'unterminated block comment', [0]),
            ('fn r#"missing', 'unterminated raw string', [0, 3]),
            ('fn br##"wrong"#', 'unterminated raw string', [0, 3]),
            ('fn c"missing', 'unterminated string', [0, 3, 4]),
        ):
            with self.subTest(source=source):
                offsets = []
                with self.assertRaisesRegex(ValueError, f'^{message}$'):
                    rust_tokens(source, offsets)
                self.assertEqual(offsets, expected)


class CommandContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.src = self.root / 'src-tauri/src'
        self.src.mkdir(parents=True)
        (self.src / 'lib.rs').write_text(
            'fn register_invoke_handlers() { use transport::{commands}; '
            'tauri::generate_handler![commands::first, second]) }')
        (self.src / 'transport').mkdir()
        (self.src / 'transport/commands.rs').write_text('fn first(value: String) {}')
        (self.src / 'state_log.rs').write_text('fn second() {}')
        self.contract = self.root / 'src-tauri/command-contract.json'

    def check(self, value):
        self.contract.write_text(json.dumps(value))
        return guard.check_command_contract(self.root)

    def test_matching_contract(self):
        self.assertEqual(self.check({'first': ['value'], 'second': []}), [])

    def test_reorder_missing_argument_and_invalid_shape(self):
        for value, message in (({'second': [], 'first': ['value']}, 'order'),
                               ({'first': ['renamed'], 'second': []}, 'first argument names'),
                               ({'first': ['value']}, 'command names'),
                               ({'first': 'value'}, 'expected an object')):
            with self.subTest(value=value):
                errors = self.check(value)
                self.assertTrue(any('src-tauri/command-contract.json' in e and message in e for e in errors), errors)


class WorkspaceCoverageTests(unittest.TestCase):
    def test_every_rust_file_has_an_inventory_owner(self):
        root = SCRIPT.parents[1]
        inventory = json.loads((root / "src-tauri/backend-ownership.json").read_text())
        self.assertEqual(guard.check_ownership(inventory, rust_paths()), [])
        tests = nested_test_modules()
        paths = sorted(p for p in guard.TAURI_SRC.rglob('*.rs') if p not in tests)
        self.assertEqual(guard.check_ops_boundaries(paths, inventory), [])
        self.assertEqual(guard.CapabilityGraph(root / 'src-tauri', inventory).check(), [])
        self.assertEqual(guard.check_composition(), [])

    def test_inventory_rejects_missing_stale_duplicate_misshaped_and_wrong_layer(self):
        inventory = json.loads(guard.OWNERSHIP.read_text())
        paths = rust_paths()
        self.assertEqual(inventory['owners'][0]['layer'], 'outer')
        core = next(i for i, o in enumerate(inventory['owners']) if o['layer'] == 'domain')
        changes = {
            'missing': lambda v: v['owners'][0]['units'].pop(),
            'stale': lambda v: v['owners'][0]['units'].append('src/removed'),
            'duplicate': lambda v: v['owners'].append(v['owners'][0]),
            'nested unit': lambda v: v['owners'][0]['units'].append('src/pi_live/commands'),
            'outside source roots': lambda v: v['owners'][0]['units'].append('tests/fixture'),
            'native labeled inner': lambda v: v['owners'][0].update(layer='domain'),
            'wrong crate layer': lambda v: v['owners'][core].update(layer='application'),
            'blank role': lambda v: v['owners'][0].update(role=' '),
            'missing capability': lambda v: v['owners'][0].pop('capability'),
            'schema v1': lambda v: v.update(schemaVersion=1),
        }
        for change, apply in changes.items():
            value = copy.deepcopy(inventory)
            apply(value)
            self.assertTrue(guard.check_ownership(value, paths), change)
        self.assertIn('src/brand_new.rs: missing backend owner (no declared unit)',
                      guard.check_ownership(inventory, paths + [guard.TAURI_SRC / 'brand_new.rs']))

    def test_new_file_nested_in_a_declared_unit_needs_no_inventory_edit(self):
        inventory = json.loads(guard.OWNERSHIP.read_text())
        nested = [guard.TAURI_SRC / 'pi_live/new_helper.rs', guard.CORE / 'pivan-domain/src/task/new_value.rs']
        self.assertEqual(guard.check_ownership(inventory, rust_paths() + nested), [])

    def test_workspace_member_and_default_selection_cannot_silently_shrink_or_expand(self):
        manifests = ['Cargo.toml', 'crates/pivan-domain/Cargo.toml', 'crates/pivan-application/Cargo.toml']
        metadata = {'packages': [{'id': str(i), 'manifest_path': str(guard.ROOT / 'src-tauri' / p)} for i, p in enumerate(manifests)],
                    'workspace_members': ['0','1','2'], 'workspace_default_members': ['0','1','2']}
        self.assertEqual(guard.check_workspace_members(metadata), [])
        metadata['packages'][0]['dependencies'] = [{'name': 'pivan-domain', 'rename': 'hidden'}]
        self.assertTrue(any('renamed core crate' in v for v in guard.check_workspace_members(metadata)))
        metadata['packages'][0]['dependencies'] = []
        metadata['workspace_default_members'] = ['0']
        self.assertTrue(guard.check_workspace_members(metadata))
        metadata['workspace_default_members'] = ['0','1','2']
        metadata['packages'].append({'id':'extra', 'manifest_path':str(guard.CORE / 'extra/Cargo.toml')})
        metadata['workspace_members'].append('extra')
        self.assertTrue(guard.check_workspace_members(metadata))

    def test_complete_backend_paths_select_local_and_hosted_rust_validation(self):
        from scripts.ci_path_classifier import classify_paths
        from scripts.local_full_ci_applicability import evaluate
        for path in ('src-tauri/src/transport.rs', 'src-tauri/src/test_support.rs',
                     'src-tauri/backend-ownership.json', 'src-tauri/command-contract.json',
                     'src-tauri/crates/pivan-domain/src/task/metadata.rs',
                     'src-tauri/crates/pivan-application/src/task_authority/start.rs',
                     'scripts/check-rust-backend-guardrails.py',
                     'scripts/tests/test_rust_backend_guardrails.py',
                     'docs/adr/0005-unsafe-ffi-invariants.md'):
            self.assertTrue(classify_paths([path]).rust_ci, path)
            self.assertEqual(evaluate([path]).profile, 'rust', path)

    def test_workspace_members_are_explicitly_validated(self):
        root = SCRIPT.parents[1]
        for file, commands in {
            "scripts/local-full-ci.sh": ["python3 scripts/check_rust_lint.py", "build --workspace", "test --workspace", "udeps --workspace"],
            ".github/workflows/ci.yaml": ["python3 scripts/check_rust_lint.py", "build -p pivan --bin Pivan", "test --workspace"],
            "scripts/nightly_macos_selection.py": ["-p", "pivan", "--lib"],
            "package.json": ["fmt --all"],
        }.items():
            text = (root / file).read_text()
            for command in commands:
                self.assertIn(command, text, file)


class RealInventorySeamTests(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.inventory = guard.load_inventory(guard.OWNERSHIP.read_text())
        cls.graph = guard.CapabilityGraph(guard.ROOT / 'src-tauri', cls.inventory)
        cls.files = {}
        for rel in sorted(set(cls.graph.modules.values())):
            cls.files.setdefault(cls.graph.owner(rel), rel)

    def check(self, references, inventory=None):
        graph = copy.copy(self.graph)
        graph.inventory = inventory or self.inventory
        graph.observed = copy.deepcopy(self.graph.observed)
        for source, target in references:
            graph.record(source, 'hypothetical::reference', target)
        return graph.check()

    def assertRejected(self, source, target):
        errors = self.check([(source, target)])
        self.assertTrue(any(v.startswith(source + ' (') and f' {target} (' in v for v in errors),
                        (source, target, errors))

    def test_pi_startup_and_native_start_authority_seams_stay_rejected(self):
        for source, target in (('src/pi_rpc_ops.rs', 'src/task_start_ops.rs'),
                               ('src/pi_live/events.rs', 'src/task_start_ops.rs'),
                               ('src/task_start.rs', 'src/pi_rpc_ops.rs'),
                               ('src/task_successor.rs', 'src/pi_live/delegation.rs'),
                               ('src/task_start.rs', 'src/task_start_ops.rs')):
            with self.subTest(source=source, target=target):
                self.assertRejected(source, target)

    def test_only_composition_reaches_task_start_commands_and_dev_bridge(self):
        for target in ('src/task_start_ops.rs', 'src/dev_bridge.rs'):
            excluded = {'outer:composition', self.graph.owner(target)}
            for owner, source in self.files.items():
                if owner.startswith('outer:') and owner not in excluded:
                    with self.subTest(source=source, target=target):
                        self.assertRejected(source, target)

    def test_resource_admission_references_no_outer_capability_except_native_support(self):
        source = 'src/task_resource_fence.rs'
        self.assertEqual(self.check([(source, 'src/app_paths.rs')]), [])
        for owner, target in self.files.items():
            if owner.startswith('outer:') and owner not in {self.graph.owner(source), 'outer:native-support'}:
                with self.subTest(target=target):
                    self.assertRejected(source, target)

    def test_admission_fence_holders_gain_no_task_lifecycle_access(self):
        for source in ('src/git_ops.rs', 'src/app_operations.rs', 'src/workspace_ops/adapters.rs'):
            for target in ('src/task_start.rs', 'src/task_created.rs', 'src/task_successor.rs',
                           'src/task_start_ops.rs'):
                with self.subTest(source=source, target=target):
                    self.assertRejected(source, target)

    def test_core_never_references_outer_even_when_declared(self):
        target = 'src/workspace_ops.rs'
        target_owner = self.graph.owner(target)
        forged = copy.deepcopy(self.inventory)
        for owner, source in self.files.items():
            if owner.startswith('outer:'):
                continue
            forged['capabilityEdges'].setdefault(owner, {})[target_owner] = 'Forged permission'
            with self.subTest(source=source):
                errors = self.check([(source, target)], forged)
                self.assertTrue(any(v.startswith(source + ' (') and 'forbidden core-to-outer' in v
                                    for v in errors), errors)
                self.assertIn(f'{owner} -> {target_owner}: core-to-outer capability pair cannot be declared', errors)

    def test_inward_and_already_declared_references_need_no_inventory_edit(self):
        shared = sorted({o.split(':', 1)[1] for o in self.files if o.startswith('application:')}
                        & {o.split(':', 1)[1] for o in self.files if o.startswith('domain:')})
        self.assertTrue(shared)
        references = [('src/pi_rpc_ops/model_catalog.rs', 'src/task_start.rs')]
        for capability in shared:
            application, domain = self.files['application:' + capability], self.files['domain:' + capability]
            references += [('src/git_ops.rs', domain), ('src/git_ops.rs', application), (application, domain)]
        self.assertEqual(self.check(references), [])


class CapabilityReferenceTests(unittest.TestCase):

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.src = self.root / 'src-tauri/src'
        self.src.mkdir(parents=True)
        self.inventory = {'schemaVersion': 2, 'owners': [], 'capabilityEdges': {}}
        self.file('lib.rs', 'mod live; mod authority; mod commands; mod facade;', 'composition')
        self.file('live.rs', '', 'pi-live')
        self.file('authority.rs', 'pub struct Claim;', 'task-authority')
        self.file('commands.rs', 'pub fn launch() {}', 'task-start-commands')
        self.file('facade.rs', '', 'pi-live')

    def file(self, name, text, owner=None):
        path = self.src / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        if owner:
            self.inventory['owners'].append({'layer': 'outer', 'capability': owner, 'role': 'fixture',
                                             'units': ['src/' + name.removesuffix('.rs')]})

    def core(self, crate, name, text, capability):
        directory = self.root / 'src-tauri/crates' / crate / 'src'
        directory.mkdir(parents=True, exist_ok=True)
        (directory / (name + '.rs')).write_text(text)
        self.inventory['owners'].append({'layer': crate.removeprefix('pivan-'), 'capability': capability,
                                         'role': 'fixture', 'units': [f'crates/{crate}/src/{name}']})

    def unit_owner(self, unit):
        return next(o for o in self.inventory['owners'] if o['units'] == [unit])

    def declare(self, source, target, reason='Reviewed'):
        self.inventory['capabilityEdges'].setdefault(source, {})[target] = reason

    def graph(self):
        return guard.CapabilityGraph(self.root / 'src-tauri', self.inventory)

    def violations(self, source):
        (self.src / 'live.rs').write_text(source)
        return self.graph().check()

    def test_native_support_is_implicit_but_must_not_be_declared(self):
        self.unit_owner('src/authority')['capability'] = 'native-support'
        self.assertEqual(self.violations('use crate::authority::Claim;'), [])
        self.declare('outer:pi-live', 'outer:native-support')
        self.assertTrue(any('implicit inward capability pair must not be declared' in v
                            for v in self.graph().check()))

    def test_native_support_never_references_outer_even_when_declared(self):
        self.unit_owner('src/live')['capability'] = 'native-support'
        for declared in (False, True):
            with self.subTest(declared=declared):
                if declared:
                    self.declare('outer:native-support', 'outer:task-authority')
                errors = self.violations('use crate::authority::Claim;')
                self.assertTrue(any('forbidden native-support-to-outer capability edge' in v
                                    for v in errors), errors)
                if declared:
                    self.assertTrue(any('native-support-to-outer capability pair cannot be declared' in v
                                        for v in errors), errors)

    def test_native_support_may_reference_core(self):
        self.unit_owner('src/live')['capability'] = 'native-support'
        self.core('pivan-domain', 'lib', 'pub struct Value;', 'values')
        self.assertEqual(self.violations('use pivan_domain::Value;'), [])

    def test_app_support_literal_has_one_production_owner_with_test_exemptions(self):
        self.file('app_paths.rs', 'const ROOT: &str = "com.pivan.app";')
        self.file('authority.rs', 'const ROOT: &str = "com.pivan.app";\n'
                  '#[cfg(test)]\nmod tests { const ROOT: &str = "com.pivan.app"; }')
        self.file('live.rs', '#[cfg(test)]\nmod tests;')
        self.file('live/tests.rs', 'const ROOT: &str = "com.pivan.app";')
        with patch.object(guard, 'ROOT', self.root), patch.object(guard, 'TAURI_SRC', self.src):
            tests = nested_test_modules()
            errors = guard.check_app_support_literal(sorted(p for p in self.src.rglob('*.rs') if p not in tests))
        self.assertEqual(len(errors), 1, errors)
        self.assertIn('src-tauri/src/authority.rs:1: app-support path literal', errors[0])

    def test_task_file_literals_require_an_inner_owner(self):
        literals = ['## Status:', '**Status:**', '**Closed at:**', '🟡 Not started',
                    '🟡 In progress', '🔴 Blocked', '✅ Done', '❌ Cancelled']
        source = '\n'.join(f'const VALUE_{i}: &str = "{literal}";'
                           for i, literal in enumerate(literals))
        self.file('live.rs', source)
        with patch.object(guard, 'ROOT', self.root), patch.object(guard, 'TAURI_SRC', self.src):
            errors = guard.check_task_file_literals([self.src / 'live.rs'], set())
        self.assertEqual(len(errors), len(literals), errors)
        for number, (literal, error) in enumerate(zip(literals, errors), 1):
            self.assertIn(f'src-tauri/src/live.rs:{number}: task-file literal {literal!r}', error)

    def test_task_file_literals_exempt_core_and_nested_tests_not_production_routes(self):
        literal = 'const FIELD: &str = "**Closed at:**";'
        self.core('pivan-domain', 'lib', literal, 'task')
        self.file('live.rs', '#[cfg(test)]\n#[path = "live/tests.rs"]\nmod tests;\n'
                  '#[cfg(test)]\nfn inline_fixture() { let _ = "✅ Done"; }\n'
                  'use pivan_domain::task::metadata::parse_task_status;\n'
                  '#[cfg(any(test, unix))]\n#[path = "live/shared.rs"]\nmod shared;')
        self.file('live/tests.rs', '#[path = "fixture.rs"]\nmod fixture;')
        self.file('live/fixture.rs', literal)
        self.file('live/shared.rs', literal)
        with patch.multiple(guard, ROOT=self.root, TAURI_SRC=self.src,
                            CORE=self.root / 'src-tauri/crates'):
            paths = [*self.src.rglob('*.rs'), *guard.CORE.rglob('*.rs')]
            errors = guard.check_task_file_literals(paths, nested_test_modules())
        self.assertEqual(len(errors), 1, errors)
        self.assertIn('src-tauri/src/live/shared.rs:1:', errors[0])

    def test_task_file_literal_allowlist_requires_exact_path_and_reason(self):
        source = 'const FIELD: &str = "**Status:**";'
        self.file('live.rs', source)
        self.file('nested/live.rs', source)
        self.file('authority.rs', source)
        allowlist = {'src-tauri/src/live.rs': 'Legacy fixture writer',
                     'src-tauri/src/authority.rs': ' '}
        with patch.multiple(guard, ROOT=self.root, TAURI_SRC=self.src,
                            TASK_FILE_LITERAL_ALLOWLIST=allowlist):
            paths = [self.src / name for name in ('live.rs', 'nested/live.rs', 'authority.rs')]
            errors = guard.check_task_file_literals(paths, set())
        self.assertEqual(len(errors), 2, errors)
        self.assertIn('src-tauri/src/nested/live.rs:1:', errors[0])
        self.assertIn('src-tauri/src/authority.rs:1:', errors[1])

    def test_non_ops_group_alias_relative_qualified_and_nested_edges(self):
        for source in ('use crate::commands::launch;',
                       'use crate::{commands::{launch as start}};',
                       'use crate::commands::{self as target}; fn run() { target::launch(); }',
                       'fn run() { ::crate::commands::launch(); }',
                       '#[derive(crate::commands::launch)] struct Value;',
                       '#[cfg_attr(unix, crate::commands::launch)] struct Value;',
                       'use crate::commands as target; fn run() { target::launch(); }',
                       'fn run() { crate::commands::launch(); }',
                       'mod nested { fn run() { super::super::commands::launch(); } }',
                       'use crate as root; fn run() { root::commands::launch(); }'):
            with self.subTest(source=source):
                self.assertTrue(any('src/live.rs' in v and 'src/commands.rs' in v
                                    and 'task-start-commands' in v for v in self.violations(source)))

    def test_task_authority_pair_does_not_grant_separately_owned_command_module(self):
        self.declare('outer:pi-live', 'outer:task-authority', 'Native claim observation')
        self.assertEqual(self.violations('use crate::authority::Claim;'), [])
        self.assertTrue(any('src/live.rs (outer:pi-live): undeclared capability edge '
                            'src/commands.rs (outer:task-start-commands)' in v
                            for v in self.violations('use crate::authority::Claim; use crate::commands::launch;')))
        (self.src / 'lib.rs').write_text('mod live; mod authority; mod facade; #[path="commands.rs"] mod renamed;')
        self.assertTrue(any('src/commands.rs' in v for v in self.violations(
            'use crate::authority::Claim; use crate::renamed::launch;')))

    def test_nested_files_and_more_references_on_a_declared_pair_need_no_edit(self):
        self.declare('outer:pi-live', 'outer:task-authority')
        self.assertEqual(self.violations('use crate::authority::Claim;'), [])
        (self.src / 'authority.rs').write_text('pub struct Claim; pub mod extra;')
        self.file('authority/extra.rs', 'pub fn more() {}')
        self.file('live/helper.rs', 'pub fn call() { crate::authority::extra::more(); }')
        self.assertEqual(self.violations('mod helper; use crate::authority::Claim;'), [])

    def test_reexports_cannot_launder_target_through_facade(self):
        (self.src / 'facade.rs').write_text('pub use crate::commands::launch as start;')
        self.unit_owner('src/facade')['capability'] = 'facade'
        self.declare('outer:pi-live', 'outer:facade', 'Fixture facade use')
        self.declare('outer:facade', 'outer:task-start-commands', 'Fixture forwarding')
        for source in ('use crate::facade::start;', 'fn run() { crate::facade::start(); }',
                       'use crate::facade as renamed; fn run() { renamed::start(); }'):
            self.assertTrue(any('src/live.rs' in v and 'src/commands.rs' in v
                                for v in self.violations(source)), source)
        self.file('middle.rs', 'pub use crate::facade::start as forwarded;', 'pi-live')
        (self.src / 'lib.rs').write_text('mod live; mod authority; mod commands; mod facade; mod middle;')
        self.assertTrue(any('src/live.rs' in v and 'src/commands.rs' in v
                            for v in self.violations('use crate::middle::forwarded;')))

    def test_literals_nested_comments_and_test_items_do_not_invent_edges(self):
        source = '''// use crate::commands::launch;
/* outer /* nested */ use crate::commands::launch; */
const S: &str = r###"use crate::commands; }"###;
const C: char = '}';
#[cfg(test)] mod tests { use crate::commands; const S: &str = "}"; }
#[cfg(test)] fn test_only() { crate::commands::launch(); }
#[cfg(all(unix, test))] #[derive(crate::commands::launch)] struct TestValue;
use crate::facade;
'''
        self.assertEqual(self.violations(source), [])

    def test_cfg_test_list_items_skip_only_test_code(self):
        self.file('commands.rs', 'pub struct Value; pub fn launch() {} '
                  'pub fn make<K, V>() {} pub fn number() -> u8 { 0 }')
        source = '''
struct Fields {
    #[cfg(test)] pub field: HashMap<String, Vec<crate::commands::Value>>,
    #[cfg(test)] callback: Box<dyn Fn() -> crate::commands::Value>,
    #[cfg(test)] last: crate::commands::Value
}
struct Record { #[cfg(test)] field: (), other: bool }
fn run() {
    let _ = Record { #[cfg(test)] field: crate::commands::make::<u8, u16>(), other: true };
    let _ = Comparison { #[cfg(test)] field: crate::commands::number() < 5, other: true };
    #[cfg(test)] let unused = crate::commands::launch();
}
#[cfg(test)] fn helper<A, B>() { crate::commands::launch(); }
impl Record { #[cfg(test)] fn helper<A, B>() { crate::commands::launch(); } }
'''
        self.assertEqual(self.violations(source), [])

    def test_cfg_test_list_skip_preserves_following_production_references(self):
        self.file('commands.rs', 'pub struct Value; pub fn launch() -> i32 { 0 }')
        for source in (
            'struct Record { #[cfg(test)] field: HashMap<K, V>, other: crate::commands::Value }',
            'fn run() { let _ = Record { #[cfg(test)] field: make::<K, V>(), other: crate::commands::launch() }; }',
            'fn run() { let _ = Record { #[cfg(test)] field: x < y, other: crate::commands::launch() > 0 }; }',
            'fn run() { let _ = Record { #[cfg(test)] r#type: true, other: { crate::commands::launch() } }; }',
            '#[cfg(test)] fn helper<A, B>() {} fn run() { crate::commands::launch(); }',
        ):
            with self.subTest(source=source):
                errors = self.violations(source)
                self.assertTrue(any('undeclared capability edge src/commands.rs' in error for error in errors), errors)

    def test_cfg_test_list_requires_closing_delimiters(self):
        self.assertTrue(any('unterminated' in error for error in
                            self.violations('struct Record { #[cfg(test)] field: HashMap<K, V>')))
        self.assertTrue(any('unterminated' in error for error in
                            self.violations('struct Record { #[cfg(test)] field: HashMap<K, V }')))

    def test_cfg_union_and_test_like_filename_are_production(self):
        self.file('tests.rs', 'use crate::commands::launch;', 'pi-live')
        (self.src / 'lib.rs').write_text('mod live; mod authority; mod commands; mod facade; mod tests;')
        self.assertTrue(any('src/tests.rs' in v for v in self.graph().check()))
        (self.src / 'lib.rs').write_text('mod live; mod authority; mod commands; mod facade; #[cfg(test)] mod tests;')
        self.assertEqual(self.graph().check(), [])
        self.assertTrue(self.violations('#[cfg(any(target_os="never", test))] fn run() { crate::commands::launch(); }'))

    def test_same_owner_helpers_and_identical_basenames_resolve_by_module(self):
        self.file('live/helper.rs', 'pub fn call() {}')
        self.file('authority/helper.rs', 'pub fn call() {}')
        (self.src / 'authority.rs').write_text('pub mod helper;')
        self.assertEqual(self.violations('mod helper; use self::helper::call;'), [])
        self.assertTrue(any('src/authority/helper.rs' in v
                            for v in self.violations('use crate::authority::helper::call;')))

    def test_unsupported_syntax_and_missing_modules_fail_explicitly(self):
        for source in ('use crate::commands::*;', 'include!("hidden.rs");',
                       'macro_rules! hidden { () => { crate::commands::launch() } }',
                       '#[cfg_attr(unix, path="hidden.rs")] mod hidden;',
                       'mod absent;', 'use crate::absent::launch;'):
            self.assertTrue(self.violations(source), source)

    def test_module_alias_reexports_keep_transitive_provenance(self):
        (self.src / 'facade.rs').write_text('pub use crate::commands as exposed;')
        for source in ('use crate::facade::exposed::launch;',
                       'use crate::facade::{exposed as alias}; fn run() { alias::launch(); }'):
            self.assertTrue(any('src/live.rs' in v and 'src/commands.rs' in v
                                for v in self.violations(source)), source)

    def test_supported_enum_and_reviewed_external_glob_but_not_module_glob(self):
        (self.src / 'authority.rs').write_text('pub enum Choice { One, Two }')
        self.assertTrue(any('src/authority.rs' in v for v in self.violations(
            'use crate::authority::Choice; use Choice::*;')))
        self.assertEqual(self.violations('use rayon::prelude::*;'), [])
        self.assertEqual(self.violations('use rayon::prelude as parallel; use parallel::*;'), [])
        for source in ('use crate::facade::*;', 'use unknown::prelude::*;'):
            self.assertTrue(self.violations(source), source)

    def test_cfg_boolean_exclusion_never_skips_a_production_branch(self):
        for cfg, excluded in (('test', True), ('all(test, unix)', True),
                              ('all(unix, any(test, all(test, windows)))', True),
                              ('any(test, unix)', False), ('not(test)', False),
                              ('all(unix, not(test))', False)):
            source = '#[cfg(' + cfg + ')] fn run() { crate::commands::launch(); }'
            self.assertEqual(bool(self.violations(source)), not excluded, cfg)

    def test_cyclic_alias_ambiguous_alias_and_duplicate_module_fail(self):
        (self.src / 'facade.rs').write_text('pub use crate::live::looped;')
        for source in ('pub use crate::facade::looped;',
                       'use crate::commands as alias; use crate::authority as alias;',
                       'mod nested {} mod nested {}'):
            self.assertTrue(self.violations(source), source)

    def test_source_symlink_and_path_escape_are_rejected(self):
        outside = self.root / 'outside.rs'
        outside.write_text('pub fn launch() {}')
        (self.src / 'commands.rs').unlink()
        (self.src / 'commands.rs').symlink_to(outside)
        self.assertTrue(any('symlinked' in v for v in self.graph().check()))
        (self.src / 'commands.rs').unlink()
        (self.src / 'commands.rs').write_text('pub fn launch() {}')
        self.assertTrue(self.violations('#[path="../outside.rs"] mod escape;'))

    def test_ownership_change_makes_old_pair_stale_and_new_pair_undeclared(self):
        self.file('claims.rs', 'pub struct Other;', 'task-authority')
        (self.src / 'lib.rs').write_text('mod live; mod authority; mod commands; mod facade; mod claims;')
        self.declare('outer:pi-live', 'outer:task-authority')
        self.assertEqual(self.violations('use crate::authority;'), [])
        self.unit_owner('src/authority')['capability'] = 'new-owner'
        errors = self.graph().check()
        self.assertIn('outer:pi-live -> outer:task-authority: stale capability pair', errors)
        self.assertTrue(any('src/live.rs (outer:pi-live): undeclared capability edge '
                            'src/authority.rs (outer:new-owner)' in v for v in errors), errors)

    def test_stale_blank_unknown_implicit_and_duplicate_pair_metadata(self):
        self.inventory['owners'].append({'layer': 'domain', 'capability': 'values', 'role': 'fixture',
                                         'units': ['crates/pivan-domain/src/values']})
        self.declare('outer:pi-live', 'outer:task-authority', 'Native authority')
        self.assertIn('outer:pi-live -> outer:task-authority: stale capability pair', self.violations(''))
        for reason in ('', '  ', None, {'owner': 'outer:task-authority', 'reason': 'schema-v1 shape'}):
            self.declare('outer:pi-live', 'outer:task-authority', reason)
            self.assertIn('outer:pi-live -> outer:task-authority: unjustified capability pair',
                          self.violations('use crate::authority;'), reason)
        self.inventory['capabilityEdges'] = {'outer:pi-live': {'outer:removed': 'Reviewed'}}
        self.assertTrue(any('unknown owner id' in v for v in self.violations('')))
        self.inventory['capabilityEdges'] = {'outer:removed': {}}
        self.assertTrue(any('invalid capability pair source' in v for v in self.violations('')))
        self.inventory['capabilityEdges'] = {'outer:pi-live': {'domain:values': 'Inward use'}}
        self.assertIn('outer:pi-live -> domain:values: implicit inward capability pair must not be declared',
                      self.violations(''))
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            guard.load_inventory('{"capabilityEdges": {"x": {}, "x": {}}}')

    def test_missing_owner_or_test_label_cannot_hide_production(self):
        self.inventory['owners'] = [o for o in self.inventory['owners'] if o['units'] != ['src/commands']]
        self.assertTrue(any('missing' in v for v in self.violations('use crate::commands;')))
        self.inventory['owners'].append({'layer': 'test', 'capability': 'commands', 'role': 'fixture',
                                         'units': ['src/commands']})
        self.assertTrue(any('src/commands.rs: production module has test owner' in v
                            for v in self.graph().check()))

    def test_core_cross_capability_inward_and_core_to_outer_references(self):
        self.core('pivan-domain', 'lib', 'pub mod first; pub mod second;', 'core-composition')
        self.core('pivan-domain', 'first', 'use crate::second::Value;', 'first')
        self.core('pivan-domain', 'second', 'pub struct Value;', 'second')
        self.core('pivan-application', 'lib', 'pub mod second; pub mod other;', 'core-composition')
        self.core('pivan-application', 'second', 'use pivan_domain::second::Value;', 'second')
        self.core('pivan-application', 'other', 'use pivan_domain::second::Value;', 'other')
        errors = self.violations('use pivan_domain::second::Value; use pivan_application::other;')
        self.assertTrue(any('crates/pivan-domain/src/first.rs (domain:first): undeclared' in v
                            and 'domain:second' in v for v in errors), errors)
        self.assertTrue(any('crates/pivan-application/src/other.rs (application:other): undeclared' in v
                            for v in errors), errors)
        self.assertFalse(any('src/live.rs' in v or 'application/src/second.rs' in v for v in errors), errors)
        self.declare('domain:first', 'domain:second')
        self.declare('application:other', 'domain:second')
        self.assertEqual(self.graph().check(), [])
        domain_first = self.root / 'src-tauri/crates/pivan-domain/src/first.rs'
        domain_first.write_text('use crate::second::Value; use pivan_lib::commands::launch;')
        self.assertTrue(any('first.rs (domain:first): forbidden core-to-outer capability edge src/commands.rs' in v
                            for v in self.graph().check()))
        self.declare('domain:first', 'outer:task-start-commands', 'Declared anyway')
        errors = self.graph().check()
        self.assertIn('domain:first -> outer:task-start-commands: core-to-outer capability pair cannot be declared', errors)
        self.assertTrue(any('forbidden core-to-outer' in v for v in errors))


class CoreBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.core = self.root / "crates"
        self.root.joinpath("Cargo.toml").write_text(
            '[workspace]\nmembers = ["crates/*"]\nresolver = "2"\n'
        )
        self.package("pivan-domain")
        self.package("pivan-application", 'pivan-domain = { path = "../pivan-domain" }\n')

    def package(self, name, dependencies=""):
        root = self.core / name
        (root / "src").mkdir(parents=True)
        (root / "src/lib.rs").write_text("pub fn pure() {}\n")
        (root / "Cargo.toml").write_text(
            f'[package]\nname = "{name}"\nversion = "0.1.0"\nedition = "2021"\n'
            f'[dependencies]\n{dependencies}'
        )
        return root

    def metadata(self):
        return json.loads(subprocess.check_output(
            ["cargo", "metadata", "--offline", "--format-version", "1",
             "--manifest-path", str(self.root / "Cargo.toml")], text=True,
            stderr=subprocess.PIPE,
        ))

    def test_native_diagnostic_policy_has_one_owner(self):
        native = self.root / "memory_ops.rs"
        native.write_text("use pivan_domain::native_diagnostics::stable_values;\n")
        self.assertEqual(guard.check_native_diagnostics_boundaries([native]), [])
        for source in ("fn looks_defunct() {}", "fn looks_like_pi_command() {}",
                       "fn direct_pi_child_rows() {}", "fn stable_values() {}",
                       "struct StalePiChildCleanupResult {}"):
            native.write_text(source)
            self.assertTrue(guard.check_native_diagnostics_boundaries([native]), source)
        native.write_text("#[cfg(test)]\nfn stable_values() {}\n")
        self.assertEqual(guard.check_native_diagnostics_boundaries([native]), [])

    def test_ci_history_policy_and_launch_authority_are_ratchets(self):
        native = self.root / "remote_ci_ops.rs"
        native.write_text("use pivan_application::remote_ci;\n")
        self.assertEqual(guard.check_ci_maintenance_boundaries([native]), [])
        for source in ("fn parse_pr_ci_status() {}", "fn classify_history_line() {}",
                       "fn snapshot_from_raw() {}", "use crate::task_start::launch;"):
            native.write_text(source)
            self.assertTrue(guard.check_ci_maintenance_boundaries([native]), source)
        native.write_text("#[cfg(test)]\nfn parse_pr_ci_status() {}\n")
        self.assertEqual(guard.check_ci_maintenance_boundaries([native]), [])

    def test_time_values_allowed_but_clock_effects_remain_forbidden(self):
        source = self.core / "pivan-domain/src/lib.rs"
        source.write_text("use std::time::{Duration, SystemTime};\n")
        self.assertEqual(guard.check_core_sources(self.core), [])
        for body in ("std::time::SystemTime::now()", "std::time::Instant::now()",
                     "std::thread::sleep(std::time::Duration::ZERO)"):
            source.write_text("fn effect() { " + body + "; }\n")
            self.assertTrue(guard.check_core_sources(self.core), body)

    def test_task_authority_policy_and_ui_authority_are_ratchets(self):
        native = self.root / "task_start.rs"
        native.write_text("use pivan_application::task_authority::start;\n")
        self.assertEqual(guard.check_task_authority_boundaries([native]), [])
        for source in ("struct Request {}", "struct Attempt {}", "fn authorized() {}",
                       "fn validate_request() {}", "use tauri::AppHandle;"):
            native.write_text(source)
            self.assertTrue(guard.check_task_authority_boundaries([native]), source)
        native.write_text("#[cfg(test)]\nfn authorized() {}\n")
        self.assertEqual(guard.check_task_authority_boundaries([native]), [])

    def test_workspace_policy_copies_are_rejected_but_imports_are_allowed(self):
        native = self.root / "workspace.rs"
        native.write_text("use pivan_domain::workspace::files::validate_new_entry_name;\n")
        self.assertEqual(guard.check_workspace_policy_copies([native]), [])
        native.write_text("fn validate_new_entry_name(name: &str) {}\n")
        self.assertTrue(guard.check_workspace_policy_copies([native]))

    def test_source_watch_policy_and_independent_lifecycle_are_ratchets(self):
        source = self.root / "source_browser_ops.rs"
        watch = self.root / "file_watcher.rs"
        source.write_text("use pivan_application::source_browser;\n")
        watch.write_text("use pivan_domain::watching::WatchScope;\n")
        self.assertEqual(guard.check_source_watch_boundaries([source, watch]), [])
        watch.write_text("fn is_git_metadata_path(path: &Path) {}\n")
        self.assertTrue(guard.check_source_watch_boundaries([watch]))
        for text in ("fn ordinary_absolute(path: &Path) {}", "use crate::file_watcher::FileWatcher;", "use crate::git_ops;"):
            source.write_text(text)
            self.assertTrue(guard.check_source_watch_boundaries([source]), text)

    def test_git_inspection_policy_and_read_only_authority_are_ratchets(self):
        native = self.root / "git_ops" / "inspection.rs"
        native.parent.mkdir()
        native.write_text("use pivan_application::git_inspection;\n")
        self.assertEqual(guard.check_git_inspection_boundaries([native]), [])
        for text in ("fn git_text_content(bytes: Vec<u8>) {}", "fn run() { sync_workspace_on_pi_start(); }"):
            native.write_text(text)
            self.assertTrue(guard.check_git_inspection_boundaries([native]), text)

    def test_git_sync_orchestration_copies_are_rejected_but_native_wiring_is_allowed(self):
        native = self.root / "sync.rs"
        native.write_text("use pivan_application::git_sync::execution;\nfn push_main() {}\n")
        self.assertEqual(guard.check_git_sync_boundaries([native]), [])
        for name in ("push_with_rebase_retry", "resolve_generated_summary_conflict_set", "classify_local_ahead_commits", "is_harness_path"):
            native.write_text(f"fn {name}() {{}}\n")
            self.assertTrue(guard.check_git_sync_boundaries([native]), name)
        native.write_text("#[cfg(test)]\nfn push_with_rebase_retry() {}\n")
        self.assertEqual(guard.check_git_sync_boundaries([native]), [])

    def test_readiness_policy_and_adapter_direction_are_ratchets(self):
        native = self.root / "runtime_cli_tools.rs"
        native.write_text("use pivan_domain::readiness::python_version_is_supported;\n")
        self.assertEqual(guard.check_readiness_boundaries([native]), [])
        for name in ("python_version_is_supported", "node_version_satisfies_minimum", "pi_readiness_outcome", "resolve_pi_auth_target", "check_github_access"):
            native.write_text(f"fn {name}() {{}}\n")
            self.assertTrue(guard.check_readiness_boundaries([native]), name)
        native.write_text("fn check() { crate::prerequisite_ops::check(); }\n")
        self.assertTrue(guard.check_readiness_boundaries([native]))
        native.write_text("#[cfg(test)]\nfn pi_readiness_outcome() {}\n")
        self.assertEqual(guard.check_readiness_boundaries([native]), [])

    def test_pi_history_policy_and_live_authority_are_ratchets(self):
        native = self.root / "pi_history.rs"
        native.write_text("use pivan_application::pi_history;\n")
        self.assertEqual(guard.check_pi_history_boundaries([native]), [])
        for source in ("fn hydrated_entry_matches() {}", "fn compute_edit_hunks() {}",
                       "use crate::pi_rpc_ops;", "fn run() { sync_workspace_on_pi_turn_done(); }",
                       "use tauri::AppHandle;"):
            native.write_text(source)
            self.assertTrue(guard.check_pi_history_boundaries([native]), source)
        native.write_text("#[cfg(test)]\nfn hydrated_entry_matches() {}\n")
        self.assertEqual(guard.check_pi_history_boundaries([native]), [])

    def test_live_pi_values_and_wire_projection_authority_are_ratchets(self):
        native = self.root / "pi_live" / "wire.rs"
        native.parent.mkdir()
        native.write_text("use pivan_domain::pi_live::PiRpcEvent;\n")
        self.assertEqual(guard.check_pi_live_boundaries([native]), [])
        for source in ("enum PiRpcEvent {}", "struct ToolCallAccumulatorEntry {}",
                       "fn final_tool_call_args_and_name() {}", "use tauri::AppHandle;",
                       "use crate::task_successor;", "use crate::pi_rpc_ops;"):
            native.write_text(source)
            self.assertTrue(guard.check_pi_live_boundaries([native]), source)
        native = native.with_name("events.rs")
        native.write_text("use tauri::{AppHandle, Emitter};\n")
        self.assertEqual(guard.check_pi_live_boundaries([native]), [])
        native.write_text("fn project() { task_start::settle(); }\n")
        self.assertTrue(guard.check_pi_live_boundaries([native]))

    def test_provider_auth_policy_and_chat_authority_are_ratchets(self):
        native = self.root / "pi_auth_ops.rs"
        native.write_text("use pivan_application::pi_auth;\n")
        self.assertEqual(guard.check_pi_auth_boundaries([native]), [])
        for source in ("struct PiAuthProviderOption {}", "struct PiAuthOperationResult {}",
                       "fn requested_operation_id() {}", "fn operation_result() {}",
                       "fn start() { pi_rpc_ops::start(); }", "use crate::task_start::Launch;"):
            native.write_text(source)
            self.assertTrue(guard.check_pi_auth_boundaries([native]), source)
        native.write_text("#[cfg(test)]\nfn operation_result() {}\n")
        self.assertEqual(guard.check_pi_auth_boundaries([native]), [])

    def test_only_qualified_reviewed_json_value_macro_is_allowed(self):
        source = self.core / "pivan-domain/src/lib.rs"
        source.write_text('fn value() { let _ = serde_json::json!({"retained": true}); }')
        self.assertEqual(guard.check_core_sources(self.core), [])
        for text in ('fn value() { json!({}); }', 'fn value() { other::json!({}); }',
                     'fn value() { serde_json::json!({"data": std::fs::read("x")}); }'):
            source.write_text(text)
            self.assertTrue(guard.check_core_sources(self.core), text)

    def test_pure_cell_values_do_not_enable_native_effects(self):
        source = self.core / "pivan-application/src/lib.rs"
        source.write_text("use std::cell::RefCell;\n")
        self.assertEqual(guard.check_core_sources(self.core), [])
        source.write_text("use std::cell::RefCell;\nuse std::fs;\n")
        self.assertTrue(guard.check_core_sources(self.core))

    def test_pure_workspace_is_accepted(self):
        self.assertEqual(guard.check_core_sources(self.core), [])
        self.assertEqual(guard.check_core_dependencies(self.metadata(), self.core), [])

    def test_renamed_and_transitive_dependency_cannot_hide_inward_violation(self):
        self.package("tauri")
        self.package("innocent-helper", 'hidden = { package = "tauri", path = "../tauri" }\n')
        manifest = self.core / "pivan-domain/Cargo.toml"
        manifest.write_text(manifest.read_text() + 'helper = { package = "innocent-helper", path = "../innocent-helper" }\n')
        violations = guard.check_core_dependencies(self.metadata(), self.core)
        self.assertTrue(any("pivan-domain: forbidden resolved dependency tauri" in v for v in violations))
        self.assertTrue(any("pivan-application: forbidden resolved dependency tauri" in v for v in violations))

    def test_target_dev_and_build_edges_are_checked(self):
        self.package("tauri")
        manifest = self.core / "pivan-domain/Cargo.toml"
        original = manifest.read_text()
        for section in ("dev-dependencies", "build-dependencies", "target.'cfg(windows)'.dependencies"):
            with self.subTest(section=section):
                manifest.write_text(original + f'\n[{section}]\nta = {{ package = "tauri", path = "../tauri" }}\n')
                self.assertTrue(guard.check_core_dependencies(self.metadata(), self.core))

    def test_selected_graph_keeps_target_dev_build_and_transitive_edges(self):
        self.package("tauri")
        self.package("helper", 'hidden = { package = "tauri", path = "../tauri" }\n')
        manifest = self.core / "pivan-domain/Cargo.toml"
        manifest.write_text(manifest.read_text() + '\n[target.\'cfg(windows)\'.dev-dependencies]\nh = { package = "helper", path = "../helper" }\n')
        metadata = self.metadata()
        selected = guard.selected_core_packages(self.root / "Cargo.toml")
        violations = guard.check_core_dependencies(metadata, self.core, selected)
        self.assertTrue(any("forbidden resolved dependency tauri" in v for v in violations))

    def test_local_package_cannot_impersonate_reviewed_registry_parser(self):
        self.package("serde")
        manifest = self.core / "pivan-domain/Cargo.toml"
        manifest.write_text(manifest.read_text() + 'serde = { path = "../serde" }\n')
        self.assertTrue(any("forbidden resolved dependency serde" in v
                            for v in guard.check_core_dependencies(self.metadata(), self.core)))

    def test_clock_features_are_rejected_even_before_resolved_edge_walk(self):
        self.package("chrono")
        manifest = self.core / "pivan-domain/Cargo.toml"
        manifest.write_text(manifest.read_text() + 'chrono = { path = "../chrono" }\n')
        self.assertTrue(any("chrono must disable defaults" in v
                            for v in guard.check_core_dependencies(self.metadata(), self.core)))

    def test_core_build_script_is_rejected(self):
        (self.core / "pivan-domain/build.rs").write_text("fn main() {}\n")
        self.assertTrue(any("build scripts" in v for v in guard.check_core_dependencies(self.metadata(), self.core)))

    def test_external_core_test_module_cannot_use_filesystem(self):
        src = self.core / "pivan-domain/src"
        (src / "lib.rs").write_text("mod owner;\n")
        (src / "owner.rs").write_text("#[cfg(test)]\nmod tests;\n")
        tests = src / "owner/tests.rs"
        tests.parent.mkdir()
        tests.write_text('#[test]\nfn reads_file() { let _ = std::fs::read("fixture"); }\n')

        self.assertIn(f"{tests}: forbidden inner standard capability std::fs",
                      guard.check_core_sources(self.core))

    def test_nested_direct_io_alias_ffi_and_macro_bypasses_are_rejected(self):
        nested = self.core / "pivan-domain/src/git_sync/nested.rs"
        nested.parent.mkdir()
        for source in (
            'fn bad() { std::fs::read("x"); }',
            'use std::process as process; fn bad() { process::Command::new("git"); }',
            'use std::{fs as files};',
            'use std as platform;',
            'extern crate std as platform;',
            'fn bad() { std :: env :: var("HOME"); }',
            'fn bad() { std::time::Instant::now(); }',
            'fn bad() { chrono::Utc::now(); }',
            'fn bad() { std::thread::spawn(|| {}); }',
            'fn bad() { std::path::Path::new("x").exists(); }',
            'fn bad() { std::path::absolute("relative"); }',
            'unsafe extern "C" { fn system(); }',
            'include!("hidden.rs");',
            '#[path="hidden.rs"] mod hidden;',
            'macro_rules! hide { () => {} }',
            'fn bad() { println!("effect"); }',
            'const HOME: &str = env!("HOME");',
            '#[cfg(test)] mod tests { use std::fs; }',
        ):
            with self.subTest(source=source):
                nested.write_text(source)
                self.assertTrue(guard.check_core_sources(self.core))
        nested.write_text('use std::path::Path; // std::fs is not used\npub fn pure() { let _ = "std::process"; }')
        self.assertEqual(guard.check_core_sources(self.core), [])

    def test_symlinked_module_directory_is_rejected(self):
        hidden = self.root / "outside"
        hidden.mkdir()
        (hidden / "mod.rs").write_text("use std::fs;")
        (self.core / "pivan-domain/src/hidden").symlink_to(hidden, target_is_directory=True)
        self.assertTrue(guard.check_core_sources(self.core))

    def test_ops_edges_reject_qualified_grouped_aliased_and_workspace_exception(self):
        src = self.root / 'src-tauri/src'
        src.mkdir(parents=True)
        path = src / 'new_ops.rs'
        inventory = {'nativeOpsEdges': {'src/new_ops.rs': {'workspace_ops': 'Fresh selected-root adapter'}}}
        with patch.object(guard, 'ROOT', self.root), patch.object(guard, 'TAURI_SRC', src), patch.object(guard, 'CORE', self.core):
            for text in ('use crate::workspace_ops::current_workspace_root;',
                         'use crate::{workspace_ops as workspace};',
                         'fn run() { crate::workspace_ops::current_workspace_root(); }'):
                path.write_text(text)
                self.assertTrue(guard.check_ops_boundaries([path]), text)
                self.assertEqual(guard.check_ops_boundaries([path], inventory), [], text)
            path.write_text('use crate::{git_ops as git, workspace_ops};')
            self.assertTrue(guard.check_ops_boundaries([path], inventory))
            path.write_text('fn pure() {}')
            self.assertTrue(guard.check_ops_boundaries([path], inventory), 'stale edge')

    def test_pi_start_cannot_regain_command_transport_edge(self):
        inventory = json.loads(guard.OWNERSHIP.read_text())
        self.assertNotIn('task_start_ops', inventory['nativeOpsEdges']['src/pi_rpc_ops.rs'])
        src = self.root / 'src-tauri/src'
        src.mkdir(parents=True)
        path = src / 'pi_rpc_ops.rs'
        with patch.object(guard, 'ROOT', self.root), patch.object(guard, 'TAURI_SRC', src), patch.object(guard, 'CORE', self.core):
            for text in ('use crate::task_start_ops::StartClaim;',
                         'use crate::{task_start_ops as authority};',
                         'fn launch() { crate::task_start_ops::channel(); }'):
                path.write_text(text)
                self.assertIn('src/pi_rpc_ops.rs: undeclared native ops edge task_start_ops',
                              guard.check_ops_boundaries([path], inventory), text)
                self.assertTrue(guard.check_pi_live_boundaries([path]), text)
            path.write_text('use crate::{transport as commands};')
            self.assertTrue(guard.check_pi_live_boundaries([path]))
            path.write_text('use crate::task_start::StartClaim;')
            self.assertEqual(guard.check_ops_boundaries([path]), [])
            self.assertEqual(guard.check_pi_live_boundaries([path]), [])
            authority = src / 'task_start.rs'
            for owner in ('pi_rpc_ops', 'task_start_ops', 'transport'):
                authority.write_text(f'use crate::{{{owner} as owner}};')
                self.assertTrue(guard.check_task_authority_boundaries([authority]))

    def test_composition_rejects_policy_values_commands_and_native_core_facades(self):
        src = self.root / 'src-tauri/src'
        src.mkdir(parents=True)
        lib = src / 'lib.rs'
        with patch.object(guard, 'TAURI_SRC', src):
            lib.write_text('pub fn run() {}')
            self.assertEqual(guard.check_composition(), [])
            for text in ('fn decide_permission() {}', 'struct WorkspacePolicy {}',
                         '#[tauri::command]\nfn run() {}',
                         'pub(crate) use pivan_domain::workspace::WorkspaceSummary;'):
                lib.write_text(text)
                self.assertTrue(guard.check_composition(), text)

    def test_top_level_test_support_is_explicit_not_a_filename_exception(self):
        src = self.root / 'src-tauri/src'
        src.mkdir(parents=True)
        support = src / 'test_support.rs'
        support.write_text('fn fixture() { Some(1).unwrap(); }')
        lib = src / 'lib.rs'
        lib.write_text('#[cfg(test)]\npub(crate) mod test_support;')
        with patch.object(guard, 'TAURI_SRC', src), patch.object(guard, 'CORE', self.core):
            self.assertEqual(nested_test_modules(), {support})
            lib.write_text('pub(crate) mod test_support;')
            self.assertEqual(nested_test_modules(), set())

    def test_nested_production_checks_and_explicit_test_module_context(self):
        src = self.root / "src-tauri/src"
        nested = src / "example_ops"
        nested.mkdir(parents=True)
        (src / "example_ops.rs").write_text('#[cfg(test)]\nmod tests;\nmod production;\n')
        tests = nested / "tests.rs"
        tests.write_text('fn fixture() { Some(1).unwrap(); }')
        production = nested / "production.rs"
        production.write_text('use crate::git_ops;\nfn bad() { Some(1).unwrap(); }')
        with patch.object(guard, "ROOT", self.root), patch.object(guard, "TAURI_SRC", src), patch.object(guard, "CORE", self.core):
            test_modules = nested_test_modules()
            self.assertEqual(test_modules, {tests})
            paths = [p for p in src.rglob("*.rs") if p not in test_modules]
            self.assertEqual(len(guard.check_forbidden_production_patterns(paths)), 1)
            self.assertEqual(len(guard.check_ops_boundaries(paths)), 1)
            (src / "example_ops.rs").write_text('mod tests;\nmod production;\n')
            self.assertEqual(nested_test_modules(), set())


class TestPathGuardrailTests(unittest.TestCase):
    def test_literal_path_writes_are_refused_in_test_modules(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            lib = root / 'lib.rs'
            tests = root / 'tests.rs'
            lib.write_text('#[cfg(test)]\nmod tests;\n')
            tests.write_text('''fn fixture() {
    std::env::set_var(
        "PATH", fixture_path);
    env::remove_var(r#"PATH"#);
    set_var::<_, _>("PATH", fixture_path);
    std::env::set_var("OTHER", fixture_path);
    std::env::var_os("PATH");
    command.env("PATH", fixture_path);
    EnvVarGuard::set("PATH", fixture_path);
    let source_example = r#"std::env::remove_var("PATH")"#;
}''')
            with patch.object(guard, 'ROOT', root):
                placement = guard.TestPlacement([lib, tests], [lib])
                errors = guard.check_literal_path_writes(placement)
        self.assertEqual(len(errors), 3, errors)
        for line, call, error in zip((2, 4, 5), ('set_var', 'remove_var', 'set_var'), errors, strict=True):
            self.assertIn(f'tests.rs:{line}: {call} must not change process PATH directly', error)
            self.assertIn('relaunch_for_env_isolation() and EnvVarGuard::set', error)


class ProcessAndSecretGuardrailTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.core = self.root / 'src-tauri/crates'
        for name, value in (('ROOT', self.root), ('CORE', self.core)):
            patcher = patch.object(guard, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def source(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_spawn_flags_bare_first_argument_including_build_scripts(self):
        build = self.source('src-tauri/build.rs', '''fn main() {
    std::process::Command::new("ps");
    process::Command::new(r"open");
    tokio::process::Command::new(
        r##"date"##,
    );
    Command::new("relative/program");
}
''')
        placement = guard.TestPlacement([build], [build])
        violations = guard.check_spawn_literals([build], placement)
        self.assertEqual(len(violations), 4)
        for violation, (line, program) in zip(violations, ((2, 'ps'), (3, 'open'), (4, 'date'), (7, 'relative/program'))):
            self.assertIn(f'src-tauri/build.rs:{line}: Command::new("{program}")', violation)
            self.assertIn('resolve it through exec_env or use an absolute system path (ADR 0002)', violation)

    def test_spawn_ignores_nonliteral_absolute_comments_strings_and_test_calls(self):
        entry = self.source('src-tauri/src/lib.rs', r'''#[cfg(test)]
mod fixtures;
#[cfg(test)] fn test_only_hook() { Command::new("git"); }
#[cfg(all(test, unix))] mod inline_test { fn helper() { Command::new(r"git"); } }
fn main() {
    Command::new(program);
    Command::new(&path);
    Command::new("/bin/sh");
    Command::new(r#"/bin/ps"#);
    Command::new("foo".to_owned());
    let _ = "Command::new(\"ps\")";
    let _ = r#"Command::new("date")"#;
    /* Command::new("ignored"); */
}
''')
        fixtures = self.source('src-tauri/src/fixtures.rs', 'fn example() { Command::new("git"); }')
        paths = [entry, fixtures]
        placement = guard.TestPlacement(paths, [entry])
        self.assertEqual(placement.tests - placement.production, {fixtures})
        production = [p for p in paths if p not in placement.tests - placement.production]
        self.assertEqual(guard.check_spawn_literals(production, placement), [])

    def test_test_cfg_does_not_hide_production_on_the_same_line_or_in_literals(self):
        entry = self.source('src-tauri/src/lib.rs', '''#[cfg(test)] fn helper() { Command::new("git"); } fn native() { Command::new("open"); }
const CONFIG: &str = r#"
#[cfg(test)]
Command::new("not code")
"#;
#[cfg(any(test, unix))] fn platform() { Command::new("ps"); }
''')
        placement = guard.TestPlacement([entry], [entry])
        violations = guard.check_spawn_literals([entry], placement)
        self.assertEqual(len(violations), 2)
        self.assertIn('lib.rs:1: Command::new("open")', violations[0])
        self.assertIn('lib.rs:6: Command::new("ps")', violations[1])

    def atomic_writes(self, paths, allowlist=None):
        placement = guard.TestPlacement(paths, paths[:1])
        production = [p for p in paths if p not in placement.tests - placement.production]
        return guard.rust_atomic_writes.check(production, placement.production_tokens, self.root,
                                              {} if allowlist is None else allowlist)

    def test_atomic_writes_reports_each_spelled_form_and_the_fix(self):
        path = self.source('src-tauri/build.rs', '''fn main() {
    fs::write(path, bytes);
    std::fs /* trivia */ ::write(path, bytes);
    File::create(path);
    std::fs::File::create(path);
    options.truncate(
        true,
    );
}
''')
        self.assertEqual(self.atomic_writes([path]), [
            f'src-tauri/build.rs:{line}: in-place write `{form}` (lexical check) — '
            'replace durable files atomically with `atomic_file::replace` or '
            '`atomic_file::replace_with_mode` (ADR 0014)'
            for line, form in enumerate(('fs::write', 'fs::write', 'File::create', 'File::create',
                                         '.truncate(true)'), 2)
        ])

    def test_atomic_writes_ignores_safe_opens_comments_literals_and_test_code(self):
        entry = self.source('src/lib.rs', '''#[cfg(test)] mod fixtures;
#[cfg(test)] fn fixture() { File::create(path); }
fn production() {
    options.create_new(true).open(path);
    options.append(true).open(path);
    options.truncate(false).open(lock);
    atomic_file::replace(path, bytes);
    let _ = r#"fs::write(path, bytes)"#;
    // File::create(path)
    /* options.truncate(true) */
    #[cfg(test)] let _ = options.truncate(true);
}
''')
        fixture = self.source('src/fixtures.rs', '#[test] fn writes() { fs::write(path, bytes); }')
        self.assertEqual(self.atomic_writes([entry, fixture]), [])

    def test_atomic_write_exceptions_allow_only_one_exact_use_and_require_live_reasons(self):
        path = self.source('src/lib.rs', '''fn example() {
    fs::write(path, bytes,);
    fs::write(path, bytes);
    fs::write(other, bytes);
}
''')
        violations = self.atomic_writes([path], {
            ('src/lib.rs', 'fs::write(path, bytes)'): 'one operator save',
            ('src/lib.rs', 'fs::write(other, bytes)'): ' ',
            ('src/lib.rs', 'File::create(gone)'): 'old staging file',
        })
        self.assertEqual(len(violations), 4)
        self.assertIn('reasonless atomic-write allowlist entry', violations[0])
        self.assertIn('src/lib.rs:3: in-place write', violations[1])
        self.assertIn('src/lib.rs:4: in-place write', violations[2])
        self.assertIn('stale atomic-write allowlist entry `File::create(gone)`', violations[3])

    def test_secret_derives_on_either_request_type_are_rejected(self):
        path = self.source('src-tauri/crates/pivan-application/src/pi_auth/mod.rs', '''
#[derive(Clone, Debug)]
#[allow(dead_code)]
pub(crate) struct Login<'a>(&'a str);
#[derive(serde::Serialize, Clone)]
pub enum Request<'a> { Login(Login<'a>) }
''')
        self.assertEqual(guard.check_secret_requests([path], guard.TestPlacement([path], [path])), [
            f'{path.relative_to(self.root)}: {name} must not implement Debug/Serialize '
            '— it carries a provider secret (ADR 0019)' for name in ('Login', 'Request')
        ])

    def test_secret_manual_impls_are_rejected_across_the_application_crate(self):
        path = self.source('src-tauri/crates/pivan-application/src/adapter.rs', '''
impl std::fmt::Debug for crate::pi_auth::Login<'_> {}
impl<'a, T: Wrapper<U>, U> ::serde::Serialize for Request<'a> where U: Clone {}
''')
        violations = guard.check_secret_requests([path], guard.TestPlacement([path], [path]))
        self.assertEqual(len(violations), 2)
        self.assertTrue(any('Login must not implement' in violation for violation in violations))
        self.assertTrue(any('Request must not implement' in violation for violation in violations))

    def test_secret_rules_allow_other_derives_traits_files_and_crates(self):
        auth = self.source('src-tauri/crates/pivan-application/src/pi_auth/mod.rs', r'''
#[derive(Clone)]
pub struct Login<'a>(&'a str);
pub enum Request<'a> { Login(Login<'a>) }
#[derive(Debug, serde::Serialize)] struct Reply;
#[derive(Clone)] struct Other;
impl<T: Debug> OtherTrait for Request<'_> {}
impl Debug for Other<Login<'_>> {}
impl Request<'_> { fn example() { let _ = "impl Debug for Login<'_> {}"; } }
#[cfg(test)] impl Debug for Login<'_> {}
''')
        other = self.source('src-tauri/crates/pivan-domain/src/pi_auth/mod.rs', '''
#[derive(Debug)] struct Login;
impl serde::Serialize for Request {}
''')
        paths = [auth, other]
        self.assertEqual(guard.check_secret_requests(paths, guard.TestPlacement(paths, paths)), [])


class UnsafeInvariantTests(unittest.TestCase):
    ADR = Path('docs/adr/0005-unsafe.md')

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.src = self.root / 'src-tauri/src'

    def file(self, name, text):
        path = self.src / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def record(self, *entries):
        path = self.root / self.ADR
        path.parent.mkdir(parents=True, exist_ok=True)
        lines = ['- `src-tauri/src/' + name + '`' + ''.join(
            (' — ' if i == 0 else ', ') + f'`{call}`' for i, call in enumerate(calls))
            for name, *calls in entries]
        path.write_text('# 0005. Unsafe\n\n## Decision\n\n- `flock` must hold.\n\n'
                        '## Code location\n\n' + '\n'.join(lines) + '\n\n## Notes\n\n- `src-tauri/src/x.rs` — `ignored`\n')

    def check(self):
        paths = list(self.src.rglob('*.rs'))
        placement = guard.TestPlacement(paths, [self.src / 'lib.rs'])
        production = [p for p in paths if p not in placement.tests - placement.production]
        return guard.check_unsafe_invariants(production, self.root, (self.ADR,))

    def lock_file(self):
        self.file('lib.rs', 'mod lock;\n')
        return self.file('lock.rs', '''fn lock(file: &File) -> bool {
    let fd = file.as_raw_fd();
    unsafe { libc::flock(fd, libc::LOCK_EX) } == 0 && unsafe { libc::flock(fd, 0) } == 0
}
fn generic() -> Item { unsafe { std::mem::zeroed::<Item>() } }
''')

    def test_listed_calls_strings_comments_and_test_code_pass(self):
        lock = self.lock_file()
        lock.write_text(lock.read_text() + '''const TEXT: &str = "unsafe { libc::kill(0, 9) }";
const RAW: &str = r#"unsafe { libc::kill(0, 9) }"#;
/* unsafe { libc::kill(0, 9) } */
#[cfg(test)]
mod inline {
    fn probe() { unsafe { libc::kill(0, 9) }; }
}
#[cfg(test)]
mod tests;
''')
        self.file('lock/tests.rs', 'fn probe() { unsafe { libc::getpid() }; }\n')
        self.record(('lock.rs', 'flock', 'zeroed'))
        self.assertEqual(self.check(), [])

    def test_dereference_and_extern_block_are_recorded_names(self):
        self.file('lib.rs', 'mod native;\n')
        self.file('native.rs', '''unsafe extern "C" { fn probe(value: *mut i32); }
fn reset(errno: *mut i32) { unsafe { *errno = 0 }; let ok = unsafe { probe(errno) }; }
''')
        self.record(('native.rs', 'probe', '*errno', 'extern "C"'))
        self.assertEqual(self.check(), [])
        self.record(('native.rs', 'probe'))
        self.assertEqual(sorted(e.split(': unsafe call ')[1].split(' has')[0] for e in self.check()),
                         ['*errno', 'extern "C"'])

    def test_new_call_in_a_listed_file_and_new_file_need_a_reason(self):
        lock = self.lock_file()
        lock.write_text(lock.read_text() + 'fn pid() -> i32 { unsafe { libc::getpid() } }\n')
        self.file('lib.rs', 'mod lock;\nmod signal;\n')
        self.file('signal.rs', 'fn stop(pid: i32) { unsafe { libc::kill(pid, 15) }; }\n')
        self.record(('lock.rs', 'flock', 'zeroed'))
        self.assertEqual(self.check(), [
            'src-tauri/src/lock.rs: unsafe call getpid has no recorded invariant — add it to '
            'docs/adr/0005-unsafe.md (pattern section and Code location) or remove the unsafe use',
            'src-tauri/src/signal.rs: unsafe call kill has no recorded invariant — add it to '
            'docs/adr/0005-unsafe.md (pattern section and Code location) or remove the unsafe use',
        ])

    def test_stale_call_and_deleted_or_safe_file_are_reported(self):
        self.lock_file()
        self.file('safe.rs', 'const NOTE: &str = "unsafe";\n')
        self.record(('lock.rs', 'flock', 'zeroed', 'kill'), ('gone.rs', 'kill'), ('safe.rs',))
        self.assertEqual(self.check(), [
            'docs/adr/0005-unsafe.md: Code location src-tauri/src/gone.rs does not exist or has no unsafe code '
            '— remove that entry',
            'docs/adr/0005-unsafe.md: Code location src-tauri/src/lock.rs lists unsafe call kill that the file '
            'no longer makes — remove kill from that entry',
            'docs/adr/0005-unsafe.md: Code location src-tauri/src/safe.rs does not exist or has no unsafe code '
            '— remove that entry',
        ])

    def test_unsupported_unsafe_forms_fail_with_location(self):
        self.file('lib.rs', 'mod forms;\n')
        self.file('forms.rs', '\npub unsafe fn raw() {}\nunsafe impl Send for Raw {}\n')
        self.record(('forms.rs',))
        errors = self.check()
        self.assertEqual(len(errors), 2, errors)
        self.assertIn('src-tauri/src/forms.rs:2: unsupported unsafe form `unsafe fn raw`', errors[0])
        self.assertIn('src-tauri/src/forms.rs:3: unsupported unsafe form `unsafe impl Send`', errors[1])

    def test_method_calls_and_constructors_are_not_names(self):
        self.file('lib.rs', 'mod spawn;\n')
        self.file('spawn.rs', '''fn inherit(command: &mut Command, fd: i32) {
    unsafe { command.pre_exec(move || if libc::fcntl(fd, 1) < 0 { Err(last()) } else { Ok(()) }); }
}
''')
        self.record(('spawn.rs', 'fcntl', 'last'))
        self.assertEqual(self.check(), [])

    def test_real_tree_records_every_production_unsafe_call(self):
        paths = rust_paths()
        placement = guard.test_placement(paths)
        production = [p for p in paths if p not in placement.tests - placement.production]
        self.assertEqual(guard.check_unsafe_invariants(production), [])


class TestPlacementTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()

    def source(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def check_placement(self, entry):
        placement = guard.TestPlacement(list(self.root.rglob('*.rs')), [entry])
        return sorted(placement.violations)

    def test_embedded_implementations_report_locations_and_remedy(self):
        entry = self.source('lib.rs', '''// leading comment
#[cfg(test)] mod helpers { fn helper() {} }
#[cfg(test)] mod tests { #[test] fn example() {} }
#[allow(dead_code)] /* gap */ #[cfg(all(unix, test))] pub(crate) fn helper() {}
#[cfg(test)] struct Fixture {}
#[cfg(test)] impl Fixture {}
#[cfg(test)] const VALUE: u8 = 1;
#[test] fn direct() {}
#[tokio::test(flavor = "current_thread")] async fn external_attribute() {}
#[cfg_attr(unix, async_std::test)] async fn conditional_attribute() {}
impl Production { #[cfg(test)] fn helper(&self) {} }
''')
        violations = self.check_placement(entry)
        self.assertEqual(len(violations), 10, violations)
        for line in range(2, 12):
            self.assertTrue(any(f'lib.rs:{line}:' in v and 'external' in v for v in violations), violations)

    def test_hooks_cfg_union_and_literals_are_not_tests(self):
        entry = self.source('lib.rs', '''/* /* #[test] fn fake() {} */ */
const TEXT: &str = r###"#[cfg(test)] mod helpers { { \" }"###;
#[cfg(any(test, unix))] mod platform { fn ordinary() {} }
#[cfg(test)] use support::hook;
#[cfg(test)] mod support;
struct Single { #[cfg(test)] value: bool }
struct Record { #[cfg(test)] value: bool, other: bool }
fn record() -> Record { Record { #[cfg(test)] value: true, other: false } }
enum Kind { #[cfg(test)] Mock, Real }
fn run() -> bool {
    #[cfg(test)] let result = hook();
    match Kind::Real {
        #[cfg(test)] Kind::Mock => result,
        Kind::Real => false,
    }
}
''')
        self.source('support.rs', 'pub(super) fn hook() -> bool { true }')
        self.assertEqual(self.check_placement(entry), [])

    def test_only_explicit_reachability_exempts_nested_files(self):
        entry = self.source('lib.rs', '#[cfg(test)] mod support;\n')
        self.source('support.rs', 'mod children;')
        self.source('support/children.rs', '#[test] fn nested() {}')
        self.assertEqual(self.check_placement(entry), [])
        entry.write_text('''#[cfg(test)] mod support;
#[cfg(any(test, unix))] #[path = "support/children.rs"] mod production_tests;
''')
        self.assertRegex('\n'.join(self.check_placement(entry)), r'children\.rs:1: test definition')
        self.source('new_tests.rs', '#[cfg(test)] fn standalone() {}')
        self.assertRegex('\n'.join(self.check_placement(entry)), r'new_tests\.rs:1: test-only fn')

    def test_unsupported_module_routes_fail_closed(self):
        entry = self.source('lib.rs', '''#[cfg(test)] #[path = "../escape.rs"] mod helper;
#[cfg_attr(unix, path = "x.rs")] mod x;
#[cfg(test)] mod missing;
''')
        self.source('x.rs', '')
        result = '\n'.join(self.check_placement(entry))
        self.assertIn('lib.rs:1: module path must stay', result)
        self.assertIn('lib.rs:2: conditional cfg/path', result)
        self.assertIn('lib.rs:3: missing/ambiguous module', result)

    def test_command_rejects_test_placement_and_undeclared_edge_then_accepts_repairs(self):
        root = SCRIPT.parents[1]
        shutil.copytree(root / 'scripts', self.root / 'scripts',
                        ignore=shutil.ignore_patterns('tests', '__pycache__'))
        tauri = root / 'src-tauri'
        for name in ('src', 'crates'):
            shutil.copytree(tauri / name, self.root / 'src-tauri' / name)
        for name in ('Cargo.toml', 'Cargo.lock', 'build.rs', 'backend-ownership.json', 'rust-layers.json',
                     'command-contract.json'):
            self.source('src-tauri/' + name, (tauri / name).read_text())
        for adr in guard.UNSAFE_ADRS:
            self.source(str(adr), (root / adr).read_text())
        owner = self.root / 'src-tauri/src/app_paths.rs'
        with owner.open('a') as stream:
            stream.write('\nmod placement_probe;\n')
        probe = self.source('src-tauri/src/app_paths/placement_probe.rs', '''#[cfg(test)] mod checks { #[test] fn sample() {} }
#[cfg(test)] fn fake_result() -> bool { true }
''')
        ownership = self.root / 'src-tauri/backend-ownership.json'
        original = ownership.read_text()
        inventory = guard.load_inventory(original)
        del inventory['capabilityEdges']['outer:pi-live']['outer:task-authority']
        ownership.write_text(json.dumps(inventory))
        command = [sys.executable, str(self.root / 'scripts' / SCRIPT.name)]
        invalid = subprocess.run(command, text=True, capture_output=True, cwd=self.root)
        self.assertEqual(invalid.returncode, 1, invalid.stdout + invalid.stderr)
        finding = rf'^{re.escape(f"  - {probe}")}:(\d+): '
        self.assertEqual(sorted(map(int, re.findall(finding, invalid.stderr, re.MULTILINE))), [1, 2])
        self.assertIn('src/pi_rpc_ops.rs (outer:pi-live): undeclared capability edge '
                      'src/task_start.rs (outer:task-authority)', invalid.stderr)
        ownership.write_text(original)
        probe.write_text('''#[cfg(test)] mod checks;
#[cfg(test)] use checks::fake_result;
fn probe() -> bool {
    #[cfg(test)] { return fake_result(); }
    #[cfg(not(test))] { false }
}
''')
        self.source('src-tauri/src/app_paths/placement_probe/checks.rs',
                    '#[test] fn sample() {}\npub(super) fn fake_result() -> bool { true }\n')
        valid = subprocess.run(command, text=True, capture_output=True, cwd=self.root)
        self.assertEqual(valid.returncode, 0, valid.stdout + valid.stderr)


class LockingContractTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.write(LOCK_MANIFEST, '{"schemaVersion":1,"exceptions":[]}')

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8')
        return path

    def placement(self):
        files = sorted((self.root / 'src-tauri').rglob('*.rs'))
        return guard.TestPlacement(files, [self.root / 'src-tauri/src/lib.rs'])

    def check_locks(self):
        return '\n'.join(guard.rust_locking.check(self.root, self.placement()))

    def test_aliased_raw_record_lock_file_methods_and_shared_waits(self):
        self.write('src-tauri/src/lib.rs', '''use libc::{self as ffi, flock as take, LOCK_NB as NB};
use std::fs::File as Opened;
use crate::writer_lock::{self as native, exclusive_until_free as settle};
fn probe(fd: i32, file: &Opened) {
    unsafe { take(
        fd, (ffi::LOCK_EX) | (NB),
    ); }
    unsafe { ffi::fcntl(fd, ffi::F_SETLKW, p); }
    unsafe { ffi::fcntl(fd, ffi::F_SETLK, p); }
    file.lock();
    Opened::try_lock_shared(file);
    unsafe { ffi::fcntl(fd, ffi::F_SETFD, ffi::FD_CLOEXEC); }
    unsafe { ffi::flock(fd, ffi::LOCK_UN); }
    settle(file, resource);
    loop { if let Ok(guard) = native::exclusive(file, resource, dur) { break; } }
    let deadline = Instant::now() + dur;
    loop {
        if let Ok(guard) = native::exclusive(file, resource, dur) { break; }
        if Instant::now() >= deadline { return; }
    }
}
''')
        result = self.check_locks()
        for finding in (
            ':5: direct lock acquisition (libc::flock, probe)',
            ':8: unbounded locking wait (libc::fcntl, probe)',
            ':9: direct lock acquisition (libc::fcntl, probe)',
            ':10: unbounded locking wait (File lock, probe)',
            ':11: direct lock acquisition (File lock, probe)',
            ':14: unbounded locking wait (shared-adapter, probe)',
            ':15: unbounded locking wait (shared-adapter, probe)',
        ):
            self.assertIn(finding, result)
        self.assertEqual(len(result.splitlines()), 7, result)

    def test_test_placement_literals_in_memory_and_build_are_not_lock_sites(self):
        self.write('src-tauri/src/lib.rs', '''#[cfg(test)] mod checks;
const TEXT: &str = r#"unsafe { libc::flock(fd, libc::LOCK_EX) }"#;
/* libc::flock(3, libc::LOCK_EX); /* nested comment */ */
fn fresh(mutex: std::sync::Mutex<i32>) {
    mutex.lock();
    std::fs::OpenOptions::new().create_new(true).open("start-claim.lock");
    #[cfg(test)] let unused = unsafe { libc::flock(3, libc::LOCK_EX) };
    #[cfg(test)] if branch { unsafe { libc::flock(4, libc::LOCK_EX); } }
    else { unsafe { libc::flock(5, libc::LOCK_EX); } }
}
''')
        self.write('src-tauri/src/checks.rs', '#[test] fn check() { unsafe { libc::flock(3, libc::LOCK_EX); } }')
        self.write('src-tauri/build.rs', 'fn main() { unsafe { libc::flock(3, libc::LOCK_EX); } }')
        self.write('src-tauri/crates/example/tests/probe.rs', 'fn fake() { unsafe { libc::flock(3, libc::LOCK_EX); } }')
        self.assertEqual(self.check_locks(), '')
        self.write('src-tauri/crates/example/src/lib.rs', '''fn run() {
    loop {
        match std::fs::OpenOptions::new().create_new(true).open("process.lock") {
            Ok(file) => break,
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
        }
    }
}''')
        self.assertIn('crates/example/src/lib.rs:3: unbounded locking wait (exclusive-create, run)', self.check_locks())

    def test_shared_adapter_poll_cannot_lose_its_deadline(self):
        text = '''fn poll() {
    loop {
        if let Some(value) = attempt()? { return Ok(value); }
        if Instant::now() >= deadline { return Err(busy); }
    }
}'''
        path = self.write('src-tauri/src/writer_lock.rs', text)
        self.assertEqual(self.check_locks(), '')
        path.write_text(text.replace('        if Instant::now() >= deadline { return Err(busy); }\n', ''))
        self.assertIn('unbounded locking wait (shared-adapter, poll)', self.check_locks())

    def test_exact_site_stale_duplicate_operation_and_test_reference(self):
        prefix = '#[cfg(test)] mod checks;\n'
        call = 'unsafe { libc::flock(3, libc::LOCK_EX | libc::LOCK_NB); }'
        original = prefix + f'fn original() {{ {call} }}\n'
        path = self.write('src-tauri/src/lib.rs', original)
        regression = self.write('src-tauri/src/checks.rs', '#[test] fn exclusion() {}')
        placement = self.placement()
        site, = guard.rust_locking.sites(path.relative_to(self.root).as_posix(), *placement.production_tokens(path))
        row = dict(zip(KEY_FIELDS, site.key()), resource='fixture', reason='fixture rationale',
                   lifetimeOrder='held until fixture exit', test='src-tauri/src/checks.rs::exclusion')
        self.write(LOCK_MANIFEST, json.dumps({'schemaVersion': 1, 'exceptions': [row]}))
        self.assertEqual(self.check_locks(), '')
        path.write_text(original.replace('libc::flock(3,', 'libc::flock(\n    3,'))
        self.assertEqual(self.check_locks(), '')
        path.write_text(original + f'fn extra() {{ {call} }}\n')
        result = self.check_locks()
        self.assertIn('lib.rs:3: direct lock acquisition (libc::flock, extra)', result)
        self.assertNotIn('stale locking exception', result)
        for source, diagnostic in (
            (prefix + f'fn original() {{ {call} {call} }}\n', 'direct lock acquisition (libc::flock, original)'),
            (original.replace('fn original', 'fn moved'), 'direct lock acquisition (libc::flock, moved)'),
            (original.replace(' | libc::LOCK_NB', ''), 'unbounded locking wait (libc::flock, original)'),
        ):
            with self.subTest(diagnostic=diagnostic):
                path.write_text(source)
                result = self.check_locks()
                self.assertIn('stale locking exception', result)
                self.assertIn(diagnostic, result)
        path.write_text(original)
        regression.write_text('fn exclusion() {}')
        self.assertIn('unresolved regression test', self.check_locks())
        path.write_text(prefix)
        self.assertIn('stale locking exception', self.check_locks())
        self.write(LOCK_MANIFEST, '{"schemaVersion":1,"exceptions":[]}')
        self.assertEqual(self.check_locks(), '')
        self.write(LOCK_MANIFEST, '{"schemaVersion":1,"exceptions":[null]}')
        with self.assertRaisesRegex(ValueError, 'exception #1'):
            self.check_locks()


if __name__ == "__main__":
    unittest.main()
