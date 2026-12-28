#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HARNESS_TESTS = "tools/pivan-harness/tests"

PYTHON_FILES = (
    f"{HARNESS_TESTS}/agent/test_scratch_readonly.py",
    f"{HARNESS_TESTS}/agent/test_scratch_readonly_safety.py",
    f"{HARNESS_TESTS}/agent/test_scratch_expiry.py",
    f"{HARNESS_TESTS}/test_git_index_lock_recovery.py",
    f"{HARNESS_TESTS}/test_git_lock_observations.py",
    f"{HARNESS_TESTS}/test_git_operation_records.py",
)
PYTHON_REQUIRED_EXECUTED = (
    "test_git_index_lock_recovery.py::test_public_dispatch_recovery_and_live_unrecorded_holder",
    "test_git_index_lock_recovery.py::test_unpatched_public_dispatch_refuses_real_unrelated_git_without_mutation",
    "test_scratch_readonly.py::test_real_partial_failure_preserves_report_and_sibling_hourly_progress",
)

RUST_FILTERS = (
    "single_instance::",
    "file_watcher::",
    "task_retention_ops::",
    "storage_usage::scan",
    "lifecycle_diagnostics::",
    "web_inspector_ops::",
    "bundled_skills::retention",
    "task_created::",
    "memory_ops::",
    "needs_you::",
    "keep_awake::",
    "worker_exit::tests::",
    "task_sessions::daily_cost::",
    "source_browser_ops::",
    "workspace_ops::adapters",
    "workspace_ops::storage_change",
    "pi_attachments::guided_tests::drop_source_error_classification_",
    "workspace_ops::dropped_entries::tests::moves_on_the_same_device_",
)
RUST_REQUIRED_EXECUTED = (
    "actual_vnode_registration_excludes_churn_and_reports_partial_failure",
    "representative_vnode_scope_preserves_child_stdio_spawn",
    "source_native_hourly_fixture_disposes_overdue_worktrees_and_scratch_despite_activity",
    "allocated_sparse_hidden_ignored_hardlinks_and_no_follow_are_read_only",
    "drop_source_error_classification_separates_macos_permission_missing_and_link_failures",
    "status_is_delivered_only_for_os_acceptance",
    "deadline_kills_and_reaps_the_running_process",
    "worker_exit_ends_the_hold_even_while_a_descendant_keeps_stdout_open",
    "moves_on_the_same_device_and_keeps_a_top_level_symlink_as_a_link",
)
RUST_CFG_OWNERS = {
    "src-tauri/src/lib.rs": "application wiring; native launch is outside this evidence",
    "src-tauri/src/memory_footprint.rs": "memory_ops::",
    "src-tauri/src/memory_footprint/tests.rs": "memory_ops::",
    "src-tauri/src/bundled_skills/retention.rs": "bundled_skills::retention",
    "src-tauri/src/file_watcher.rs": "file_watcher::",
    "src-tauri/src/file_watcher/scoped.rs": "file_watcher::",
    "src-tauri/src/file_watcher/scoped/tests.rs": "file_watcher::",
    "src-tauri/src/lifecycle_diagnostics.rs": "lifecycle_diagnostics::",
    "src-tauri/src/lifecycle_diagnostics/tests.rs": "lifecycle_diagnostics::",
    "src-tauri/src/memory_ops/tests.rs": "memory_ops::",
    "src-tauri/src/keep_awake.rs": "keep_awake::",
    "src-tauri/src/needs_you.rs": "needs_you::",
    "src-tauri/src/needs_you/tests.rs": "needs_you::",
    "src-tauri/src/pi_attachments/drop_storage.rs": "pi_attachments::guided_tests::drop_source_error_classification_",
    "src-tauri/src/pi_attachments/guided_tests.rs": "pi_attachments::guided_tests::drop_source_error_classification_",
    "src-tauri/src/pi_live/connection_recovery.rs": "native wake/connectivity bridge smoke is outside this evidence",
    "src-tauri/src/pi_live/connection_recovery/connectivity.rs": "platform resolver bridge smoke is outside this evidence",
    "src-tauri/src/pi_live/recovery/work.rs": "worker_exit::tests::",
    "src-tauri/src/pi_rpc_ops.rs": "worker_exit::tests::",
    "src-tauri/src/pi_rpc_ops/live_process.rs": "worker_exit::tests::",
    "src-tauri/src/pi_rpc_ops/task_sessions/daily_cost.rs": "task_sessions::daily_cost::",
    "src-tauri/src/quit_confirmation.rs": "native quit confirmation bridge smoke is outside this evidence",
    "src-tauri/src/screenshot_ops.rs": "live WebKit bridge smoke is outside this evidence",
    "src-tauri/src/screenshot_ops/native.rs": "live WebKit bridge smoke is outside this evidence",
    "src-tauri/src/single_instance.rs": "single_instance::",
    "src-tauri/src/source_browser_ops.rs": "source_browser_ops::",
    "src-tauri/src/storage_usage/scan.rs": "storage_usage::scan",
    "src-tauri/src/task_created/notification.rs": "task_created::",
    "src-tauri/src/task_retention_ops/tests.rs": "task_retention_ops::",
    "src-tauri/src/web_inspector_ops.rs": "web_inspector_ops::",
    "src-tauri/src/workspace_ops/adapters.rs": "workspace_ops::adapters",
    "src-tauri/src/workspace_ops/dropped_entries.rs": "workspace_ops::dropped_entries::tests::moves_on_the_same_device_",
    "src-tauri/src/workspace_ops/storage_change/inventory.rs": "workspace_ops::storage_change",
}


def run_python() -> int:
    junit = ROOT / "tmp-nightly-pytest.xml"
    cmd = [sys.executable, "-m", "pytest", *PYTHON_FILES, "-q", "-rs", f"--junitxml={junit}", "-p", "no:cacheprovider"]
    code = subprocess.run(cmd, cwd=ROOT).returncode
    try:
        executed = _junit_executed(junit)
    finally:
        junit.unlink(missing_ok=True)
    return code or _require(PYTHON_REQUIRED_EXECUTED, executed, "harness")


def _junit_executed(path: Path) -> set[str]:
    executed = set()
    for case in ET.parse(path).getroot().iter("testcase"):
        if case.find("skipped") is None:
            module = case.get("classname", "").rsplit(".", 1)[-1]
            executed.add(f"{module}.py::{case.get('name')}")
    return executed


def unselected_cfg_owners() -> list[str]:
    return [path for path, owner in RUST_CFG_OWNERS.items()
            if owner not in RUST_FILTERS and not owner.endswith("outside this evidence")]


def build_rust() -> int:
    cmd = ["cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "-p", "pivan", "--lib",
           "--locked", "--no-run", "--message-format=json-render-diagnostics"]
    result = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, text=True)
    if result.returncode:
        return result.returncode
    binaries = [Path(row["executable"]) for row in map(json.loads, result.stdout.splitlines())
                if row["reason"] == "compiler-artifact" and row.get("executable")
                and row["target"]["name"] == "pivan_lib" and row["profile"]["test"]]
    if len(binaries) != 1 or not binaries[0].is_file() or not os.access(binaries[0], os.X_OK):
        print(f"ERROR: expected one executable pivan_lib test binary, found {binaries}", file=sys.stderr)
        return 1
    print(binaries[0].resolve())
    return 0


def run_rust(binary: Path) -> int:
    if unselected_cfg_owners():
        print(f"ERROR: owners not selected: {unselected_cfg_owners()}", file=sys.stderr)
        return 1
    base = [str(binary.resolve()), *RUST_FILTERS, "--test-threads=1"]
    cwd = ROOT / "src-tauri"
    listing = subprocess.run(base + ["--list"], cwd=cwd, capture_output=True, text=True)
    if listing.returncode:
        sys.stderr.write(listing.stdout + listing.stderr)
        return listing.returncode
    selected = [m.group(1) for m in re.finditer(r"^(\S+): test$", listing.stdout, re.M)]
    print(f"Selected Rust tests: {len(selected)}")
    if not selected:
        print("ERROR: Rust selection is empty", file=sys.stderr)
        return 1
    result = subprocess.run(base, cwd=cwd, capture_output=True, text=True)
    sys.stdout.write(result.stdout)
    sys.stderr.write(result.stderr)
    if result.returncode:
        return result.returncode
    passed = {m.group(1) for m in re.finditer(r"^test (\S+) \.\.\. ok$", result.stdout, re.M)}
    print(f"Executed Rust tests passed: {len(passed)}")
    return _require(RUST_REQUIRED_EXECUTED, {name.rsplit("::", 1)[-1] for name in passed}, "Rust",
                    match=lambda needed, have: needed in have)


def _require(required, executed, label, match=None) -> int:
    match = match or (lambda needed, have: needed in have)
    missing = [name for name in required if not match(name, executed)]
    if missing:
        print(f"ERROR: required {label} native cases did not execute: {missing}", file=sys.stderr)
        return 1
    print(f"Required {label} native cases executed: {len(required)}")
    return 0


def main(argv: list[str]) -> int:
    if argv[1:] == ["python"]:
        return run_python()
    if argv[1:] == ["rust-build"]:
        return build_rust()
    if len(argv) == 3 and argv[1] == "rust":
        return run_rust(Path(argv[2]))
    print("usage: nightly_macos_selection.py python|rust-build|rust TEST_BINARY", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
