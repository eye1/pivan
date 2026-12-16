use super::{
    canonical_task_owner, catalog_folder_selector, is_disposable_scratch_path,
    valid_task_folder_path, valid_task_reference,
};
use std::path::Path;

#[test]
fn task_folder_shapes_match_for_reference_strings_and_path_components() {
    let cases = [
        ("epics/E0001-a/T0001-x", true),
        ("epics/E0000-a/T0001-x", true),
        ("epics/E0005-pivan/T0135-task", true),
        ("epics/E0001-My_Epic/T0001-x", false),
        ("epics/E0001-a/T1", false),
        ("epics/E0001-a/Tfoo", false),
        ("epics/E0001-a/T0000-x", false),
        ("epics/E0001-a/T0001-Bad", false),
        ("epics/E0001-a/T0001-", false),
        ("epics/E000é-x/T0001-a", false),
        ("epics/E0001-a/content", false),
        ("epics/E0005-pivan/task-templates", false),
        ("epics/E0001-a/trace.md", false),
        ("epics/E0001-a/T0001-x/.lock", false),
        ("/epics/E0001-a/T0001-x", false),
    ];
    for (folder, expected) in cases {
        assert_eq!(valid_task_reference(folder), expected, "{folder}");
        assert_eq!(
            valid_task_folder_path(Path::new(folder)),
            expected,
            "{folder}"
        );
    }
}

#[test]
fn invalid_input_identity_parsers_return_correct_result_without_panic() {
    for path in [
        "epics/E123é-demo/T0001-task",
        "",
        "epics",
        "epics/E0001-demo",
    ] {
        assert!(!valid_task_reference(path), "{path}");
        assert!(!valid_task_folder_path(Path::new(path)), "{path}");
    }
    assert_eq!(
        canonical_task_owner("epics/E123é-demo/T0001-task/file.md"),
        None
    );
    assert_eq!(canonical_task_owner(""), None);
    assert_eq!(canonical_task_owner("epics/E0001-demo"), None);
    assert_eq!(
        canonical_task_owner("epics/E0001-demo/T0001-task/child/grandchild"),
        Some("E0001/T0001".to_string())
    );
    use super::task_parts;
    for name in ["T123é-task", "T-task", "T00000-task", "t0001-task", ""] {
        assert_eq!(task_parts(name), None, "{name}");
    }
}

#[test]
fn derives_ownership_only_from_canonical_path_identity() {
    assert_eq!(
        canonical_task_owner("epics/E0009-research/T0006-input/content/日本語\n.md").as_deref(),
        Some("E0009/T0006")
    );
    assert_eq!(
        canonical_task_owner("epics/E0005-pivan/T1402-sync/checklist.md").as_deref(),
        Some("E0005/T1402")
    );
    for path in [
        "authored.md",
        "epics/E0005-pivan/epic.md",
        "epics/E0005-pivan/T1402-sync",
        "epics/E0005-pivan/T1402-sync/../T1401-other/content/x.md",
        "epics/E0005-pivan/T1402-sync/./content/x.md",
        "epics/E0000-invalid/T1402-sync/content/x.md",
        "epics/E0005-pivan/T1402-sync//content/x.md",
        "epics/E0005-pivan/T1402-sync/checklist.md/",
        "epics/E0005-pivan/T0000-invalid/content/x.md",
        "epics/E0005-pivan/T1402-bad_slug/content/x.md",
        "epics/E0005-pivan/T1402-bad--slug/content/x.md",
        "epics/E0005-pivan/T1402--slug/content/x.md",
        "epics/E0005-pivan/T1402-bad-/content/x.md",
        "epics/E0005-pivan/T1402-Bad/content/x.md",
        "epics/E0005-pivan/T1402-/content/x.md",
        "epics/E0005/T1402-sync/content/x.md",
        "epics/E0005-pivan/T1402/content/x.md",
    ] {
        assert_eq!(canonical_task_owner(path), None, "{path}");
    }
}

#[test]
fn disposable_scratch_requires_exact_components_but_admits_zero() {
    for path in ["E0000/T0000/disposable", "E0001//T9999/./disposable/"] {
        assert!(is_disposable_scratch_path(Path::new(path)), "{path}");
    }
    for path in [
        "/E0001/T0001/disposable",
        "./E0001/T0001/disposable",
        "E0001/../T0001/disposable",
        "E0001/T0001",
        "E0001/T0001/disposable/child",
        "E0001/T0001/other",
        "E0001-epic/T0001/disposable",
        "E0001/T0001-task/disposable",
        "T0001/E0001/disposable",
        "E000é/T0001/disposable",
    ] {
        assert!(!is_disposable_scratch_path(Path::new(path)), "{path}");
    }
}

#[test]
fn catalog_selects_bare_ids_or_optionally_opaque_hyphen_suffixes() {
    for allow_suffix in [false, true] {
        assert_eq!(
            catalog_folder_selector(b"E0000", b'E', allow_suffix),
            Some("E0000")
        );
        assert_eq!(
            catalog_folder_selector(b"T0000", b'T', allow_suffix),
            Some("T0000")
        );
        for name in [
            b"E001".as_slice(),
            b"E00012",
            b"E0001_",
            b"e0001",
            b"T0001",
            b"E00\xff1",
        ] {
            assert_eq!(
                catalog_folder_selector(name, b'E', allow_suffix),
                None,
                "{name:?}"
            );
        }
    }
    for name in [b"E0001-".as_slice(), b"E0001--BAD_", b"E0001-\xff"] {
        assert_eq!(catalog_folder_selector(name, b'E', true), Some("E0001"));
        assert_eq!(catalog_folder_selector(name, b'E', false), None);
    }
}
