use super::*;

#[test]
fn invalid_input_returns_false_not_panic() {
    for path in [
        "epics/E0001-demo/INDEX.md/extra/parts",
        "",
        "epics",
        "epics/",
    ] {
        assert!(!is_operational_state_path(path), "{path}");
        assert_eq!(epic_index_conflict_slug(path), None, "{path}");
        assert_eq!(epic_status_path_slug(path), None, "{path}");
    }
    let _ = is_operational_state_path("epics/E123é-demo/T0001-task/checklist.md");
    let _ = epic_index_conflict_slug("epics/E123é-demo/INDEX.md");
    let _ = epic_status_path_slug("epics/E123é-demo/epic.md");
    assert!(is_operational_state_path("epics/E0001-émoji/INDEX.md"));
}
