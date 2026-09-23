#!/usr/bin/env python3
"""Pivan Rust backend guardrails.

Clippy handles generic Rust lints. This script enforces repo-specific rules that
are either production-only or architecture-shaped enough that a custom Clippy lint
would be overkill.
"""

from __future__ import annotations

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
# Preserve line boundaries while ignoring comments and literal protocol/diagnostic text.
TRIVIA = re.compile(r'//[^\n]*|/\*.*?\*/|r(\#*)".*?"\1|"(?:\\.|[^"\\])*"', re.S)


def source_code(text: str) -> str:
    return TRIVIA.sub(lambda m: "\n" * m[0].count("\n"), text)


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
    """Every source (including tests/build glue) has exactly one durable owner."""
    violations = []
    declared = {}
    if inventory.get("schemaVersion") != 1:
        violations.append("unsupported backend ownership schema")
    for group in inventory.get("owners", []):
        layer = group.get("layer")
        if layer not in {"domain", "application", "outer", "test"} or not group.get("capability") or not group.get("role"):
            violations.append("invalid backend capability/layer/role")
        for rel in group.get("paths", []):
            if rel in declared:
                violations.append(f"{rel}: duplicate backend owner")
            declared[rel] = layer
            if rel.startswith("crates/"):
                expected = "domain" if rel.startswith("crates/pivan-domain/") else "application"
                if layer != expected:
                    violations.append(f"{rel}: wrong inner layer {layer}")
            elif layer in {"domain", "application"}:
                violations.append(f"{rel}: native source mislabeled as inner")
    actual = {str(path.relative_to(ROOT / "src-tauri")) for path in paths}
    for rel in sorted(actual - declared.keys()):
        violations.append(f"{rel}: missing backend owner")
    for rel in sorted(declared.keys() - actual):
        violations.append(f"{rel}: stale backend owner")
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


def nested_test_modules() -> set[Path]:
    """Recognize explicit cfg(test) external modules, not test-like filenames.

    Explicit top-level test support is also test-only. An ordinary declaration
    of the same file cancels exemption; a test-like filename alone grants nothing.
    """
    tests: set[Path] = set()
    production: set[Path] = set()
    declaration = re.compile(r'(?:#\[path\s*=\s*"([^"\n]+)"\]\s*)?(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;')
    for parent in list(TAURI_SRC.rglob("*.rs")) + list(CORE.rglob("*.rs")):
        text = parent.read_text()
        for match in declaration.finditer(text):
            base = parent.parent if parent.name in ("lib.rs", "main.rs", "mod.rs") else parent.with_suffix("")
            candidate = parent.parent / match[1] if match[1] else base / (match[2] + ".rs")
            if not candidate.exists() and not match[1]:
                candidate = base / match[2] / "mod.rs"
            prefix = text[:match.start()].rstrip()
            if prefix.endswith("#[cfg(test)]"):
                tests.add(candidate)
            else:
                production.add(candidate)
    return tests - production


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
    return [] if actual == defaults == expected else [
        "workspace members/defaults must exactly include reviewed outer, domain and application packages"]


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
    test_modules = nested_test_modules()
    violations.extend(check_forbidden_production_patterns(
        [p for p in rust_paths if p not in test_modules]))
    try:
        inventory = json.loads(OWNERSHIP.read_text())
        violations.extend(check_ownership(inventory, rust_paths))
        violations.extend(check_ops_boundaries(inventory))
    except (OSError, ValueError, TypeError, KeyError) as error:
        violations.append(f"cannot verify backend ownership: {error}")
    violations.extend(check_composition())
    violations.extend(check_core_sources())
    violations.extend(check_workspace_policy_copies(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_source_watch_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_git_inspection_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
    violations.extend(check_git_sync_boundaries(sorted(TAURI_SRC.rglob("*.rs"))))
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
