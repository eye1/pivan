use super::*;
use crate::storage_usage::merge_category;
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};

fn fixture() -> tempfile::TempDir {
    tempfile::Builder::new()
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir()
        .unwrap()
}

fn scan(path: &Path) -> Category {
    measure(path, &AtomicBool::new(false), MAX_ENTRIES, MAX_TIME)
}

fn allocate(root: &Path, name: &str) -> u64 {
    let path = root.join(name);
    fs::write(&path, [7; 8192]).unwrap();
    let bytes = blocks(&path);
    assert!(bytes > 0);
    bytes
}

fn blocks(path: &Path) -> u64 {
    path.symlink_metadata().unwrap().blocks() * 512
}

#[test]
fn cleanup_scope_counts_allocated_blocks_once_without_following_links() {
    let temp = fixture();
    let root = temp.path();
    let tool = allocate(root, "pi-claude-code-run");
    let private = allocate(root, "pivan-data");
    fs::hard_link(root.join("pivan-data"), root.join("pivan-duplicate")).unwrap();
    fs::create_dir_all(root.join("node-compile-cache/v1")).unwrap();
    let cache = allocate(root, "node-compile-cache/v1/chunk");
    allocate(root, "another-tool");
    allocate(root, "pivan-pi-rpc-image-attachments");
    allocate(root, "pivanx-not-a-prefix");
    symlink(root.join("another-tool"), root.join("pivan-file-link")).unwrap();
    let outside = fixture();
    allocate(outside.path(), "data");
    symlink(outside.path(), root.join("pivan-dir-link")).unwrap();
    let row = scan(root);
    let expected = tool
        + private
        + cache
        + blocks(&root.join("node-compile-cache"))
        + blocks(&root.join("node-compile-cache/v1"))
        + blocks(&root.join("pivan-file-link"))
        + blocks(&root.join("pivan-dir-link"));
    assert_eq!(row.status, "complete");
    assert_eq!(row.allocated_bytes, Some(expected));
    assert!(row.reasons.is_empty());
}

#[test]
fn empty_scope_is_measured_but_missing_or_unsafe_root_is_not() {
    let temp = fixture();
    let root = temp.path();
    allocate(root, "other-tool");
    assert_eq!(scan(root).allocated_bytes, Some(0));
    assert_eq!(scan(root).status, "complete");
    assert_eq!(scan(&root.join("missing")).reasons, ["root-missing"]);
    let alias = root.join("alias");
    symlink(root, &alias).unwrap();
    let alias_with_slash = Path::new(&format!("{}/", alias.display())).to_path_buf();
    let dot = root.join(".");
    let dot_dot = root.join("../");
    let real = root.join("public");
    fs::create_dir(&real).unwrap();
    fs::set_permissions(&real, fs::Permissions::from_mode(0o755)).unwrap();
    for unsafe_path in [
        &alias,
        &alias_with_slash,
        &dot,
        &dot_dot,
        &real,
        Path::new("relative"),
    ] {
        let row = scan(unsafe_path);
        assert_eq!(row.allocated_bytes, None, "{unsafe_path:?}");
        assert_eq!(row.status, "unavailable");
        assert_eq!(row.reasons, ["unsafe-or-unreadable"]);
    }
    let foreign_uid = unsafe { libc::getuid() } ^ 1;
    assert!(private_metadata(root, foreign_uid).is_err());
}

#[test]
fn budgets_charge_foreign_names_and_keep_an_earlier_complete_value() {
    let temp = fixture();
    let root = temp.path();
    let cancelled = AtomicBool::new(false);
    let bytes = allocate(root, "pivan-completed");
    let old = merge_category(&Category::unknown(), scan(root), 10, 1);
    assert_eq!(old.allocated_bytes, Some(bytes));
    allocate(root, "foreign");
    for (entries, time, reason) in [
        (1, MAX_TIME, "entry-budget"),
        (MAX_ENTRIES, Duration::ZERO, "time-budget"),
    ] {
        let capped = measure(root, &cancelled, entries, time);
        assert_eq!(capped.status, "partial");
        assert_eq!(capped.reasons, [reason]);
        let retained = merge_category(&old, capped, 20, 2);
        assert_eq!(retained.allocated_bytes, Some(bytes));
        assert_eq!(retained.observed_at, Some(10));
        assert_eq!(retained.attempt_status, "partial");
        assert!(retained.retained);
    }
}

#[test]
fn cancellation_stops_before_measuring() {
    let temp = fixture();
    allocate(temp.path(), "pivan-entry");
    let row = measure(temp.path(), &AtomicBool::new(true), MAX_ENTRIES, MAX_TIME);
    assert_eq!(row.status, "partial");
    assert_eq!(row.reasons, ["cancelled"]);
    assert_eq!(row.allocated_bytes, Some(0));
}

#[test]
fn allowlist_matches_scheduled_cleanup() {
    let cleanup = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tools/pivan-harness/runtime/agent/system_temp_cleanup.py"
    ));
    let values = |assignment| {
        cleanup
            .lines()
            .find_map(|line| line.trim_start().strip_prefix(assignment))
            .unwrap_or_else(|| panic!("cleanup assignment missing: {assignment}"))
            .split('"')
            .skip(1)
            .step_by(2)
            .collect::<Vec<_>>()
    };
    assert_eq!(values("PREFIXES = "), PREFIXES);
    assert_eq!(values("EXCLUDED = "), [EXCLUDED]);
    let cache_name = cleanup.split_once("    def compile_cache(").unwrap().1;
    assert_eq!(
        cache_name.lines().nth(1).unwrap().trim(),
        format!("name = {COMPILE_CACHE:?}")
    );
}
