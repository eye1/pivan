use super::canonical_task_owner;

#[test]
fn derives_ownership_only_from_canonical_path_identity() {
    assert_eq!(
        canonical_task_owner("epics/E0009-research/T0006-input/content/日本語\n.md"),
        Some("E0009/T0006".into())
    );
    assert_eq!(
        canonical_task_owner("epics/E0005-pivan/T1402-sync/content/input.md"),
        Some("E0005/T1402".into())
    );
    for path in [
        "authored.md",
        "epics/E0005-pivan/epic.md",
        "epics/E0005-pivan/T1402-sync/../T1401-other/content/x.md",
        "epics/E0000-invalid/T1402-sync/content/x.md",
        "epics/E0005-pivan/T1402-sync//content/x.md",
        "epics/E0005-pivan/T0000-invalid/content/x.md",
        "epics/E0005-pivan/T1402-bad_slug/content/x.md",
    ] {
        assert_eq!(canonical_task_owner(path), None, "{path}");
    }
}
