"""Negative fixtures never run unsafe code; metadata resolves local dummy crates."""
import importlib.util
import json
import copy
import re
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "check-rust-backend-guardrails.py"
spec = importlib.util.spec_from_file_location("rust_guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class WorkspaceCoverageTests(unittest.TestCase):
    def test_every_rust_file_has_an_inventory_owner(self):
        root = SCRIPT.parents[1]
        inventory = json.loads((root / "src-tauri/backend-ownership.json").read_text())
        paths = list(guard.TAURI_SRC.rglob("*.rs")) + list(guard.CORE.rglob("*.rs")) + [guard.BUILD_RS]
        self.assertEqual(guard.check_ownership(inventory, paths), [])
        self.assertEqual(guard.check_ops_boundaries(inventory), [])
        self.assertEqual(guard.check_composition(), [])

    def test_registered_command_names_order_and_argument_names_match_predecessor(self):
        root = SCRIPT.parents[1]
        baseline = json.loads((root / "src-tauri/command-contract.json").read_text())
        source = (guard.TAURI_SRC / "lib.rs").read_text()
        registration = re.search(r'tauri::generate_handler!\[(.*?)\]\)', source, re.S)[1]
        current = {}
        for entry in registration.split(','):
            entry = entry.strip()
            if not entry:
                continue
            module, name = entry.rsplit('::', 1) if '::' in entry else ('state_log', entry)
            text = (guard.TAURI_SRC / (module + '.rs')).read_text()
            signature = re.search(r'\bfn\s+' + name + r'(?:<[^\n]*?>)?\s*\((.*?)\)\s*(?:->.*?)?\{', text, re.S)
            self.assertIsNotNone(signature, entry)
            self.assertNotIn(name, current)
            current[name] = re.findall(r'\b(\w+)\s*:(?!:)', signature[1])
        self.assertEqual(list(current), list(baseline))
        self.assertEqual(current, baseline)

    def test_inventory_rejects_missing_stale_duplicate_and_wrong_layer(self):
        inventory = json.loads(guard.OWNERSHIP.read_text())
        paths = list(guard.TAURI_SRC.rglob('*.rs')) + list(guard.CORE.rglob('*.rs')) + [guard.BUILD_RS]
        for change in ('missing', 'stale', 'duplicate', 'layer'):
            value = copy.deepcopy(inventory)
            if change == 'missing': value['owners'][0]['paths'].pop()
            if change == 'stale': value['owners'][0]['paths'].append('src/removed.rs')
            if change == 'duplicate': value['owners'].append(value['owners'][0])
            if change == 'layer': value['owners'][0]['layer'] = 'domain'
            self.assertTrue(guard.check_ownership(value, paths), change)

    def test_workspace_member_and_default_selection_cannot_silently_shrink_or_expand(self):
        manifests = ['Cargo.toml', 'crates/pivan-domain/Cargo.toml', 'crates/pivan-application/Cargo.toml']
        metadata = {'packages': [{'id': str(i), 'manifest_path': str(guard.ROOT / 'src-tauri' / p)} for i, p in enumerate(manifests)],
                    'workspace_members': ['0','1','2'], 'workspace_default_members': ['0','1','2']}
        self.assertEqual(guard.check_workspace_members(metadata), [])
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
                     'src-tauri/crates/pivan-application/src/task_authority/start.rs'):
            self.assertTrue(classify_paths([path]).rust_ci, path)
            self.assertEqual(evaluate([path]).profile, 'rust', path)

    def test_workspace_members_are_explicitly_validated(self):
        root = SCRIPT.parents[1]
        for file, commands in {
            "scripts/local-full-ci.sh": ["clippy --workspace", "build --workspace", "test --workspace", "udeps --workspace"],
            ".github/workflows/ci.yaml": ["clippy --workspace", "build --workspace", "test --workspace"],
            ".github/workflows/nightly-macos-validation.yaml": ["llvm-cov --workspace"],
            "test-all.sh": ["test --workspace"],
            "package.json": ["fmt --all"],
        }.items():
            text = (root / file).read_text()
            for command in commands:
                self.assertIn(command, text, file)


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
                self.assertTrue(guard.check_ops_boundaries(), text)
                self.assertEqual(guard.check_ops_boundaries(inventory), [], text)
            path.write_text('use crate::{git_ops as git, workspace_ops};')
            self.assertTrue(guard.check_ops_boundaries(inventory))
            path.write_text('fn pure() {}')
            self.assertTrue(guard.check_ops_boundaries(inventory), 'stale edge')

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
                              guard.check_ops_boundaries(inventory), text)
                self.assertTrue(guard.check_pi_live_boundaries([path]), text)
            path.write_text('use crate::{transport as commands};')
            self.assertTrue(guard.check_pi_live_boundaries([path]))
            path.write_text('use crate::task_start::StartClaim;')
            self.assertEqual(guard.check_ops_boundaries(), [])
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
            self.assertEqual(guard.nested_test_modules(), {support})
            lib.write_text('pub(crate) mod test_support;')
            self.assertEqual(guard.nested_test_modules(), set())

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
            self.assertEqual(guard.nested_test_modules(), {tests})
            paths = [p for p in src.rglob("*.rs") if p not in guard.nested_test_modules()]
            self.assertEqual(len(guard.check_forbidden_production_patterns(paths)), 1)
            self.assertEqual(len(guard.check_ops_boundaries()), 1)
            (src / "example_ops.rs").write_text('mod tests;\nmod production;\n')
            self.assertEqual(guard.nested_test_modules(), set())


if __name__ == "__main__":
    unittest.main()
