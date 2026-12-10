use super::{conflict_text_changes_are_status_only, diff_text_changes_are_status_only};

#[test]
fn diff_requires_a_change_and_all_hunk_changes_must_be_status_or_blank() {
    let headers = "diff --git a/epic.md b/epic.md\nindex abc..def 100644\n--- a/epic.md\n+++ b/epic.md\n@@ -3 +3,2 @@\n";
    let status_change = "-**Status:** old\n+**Status:**new\n+   \n\\ No newline at end of file\n";
    assert!(diff_text_changes_are_status_only(&format!(
        "{headers}{status_change}"
    )));
    assert!(diff_text_changes_are_status_only("+\t\r\n-\r\n"));
    assert!(!diff_text_changes_are_status_only(""));
    assert!(!diff_text_changes_are_status_only(headers));
    assert!(!diff_text_changes_are_status_only(
        " **Status:** unchanged\n Context\n"
    ));
    for change in [
        "+Body prose",
        "-# Title",
        "+ **Status:** indented",
        "+## Status: new",
        "-**status:** lowercase",
    ] {
        assert!(
            !diff_text_changes_are_status_only(&format!("{headers}{status_change}{change}")),
            "{change}"
        );
    }
}

#[test]
fn conflict_accepts_only_status_and_blank_lines_inside_completed_blocks() {
    let block = "<<<<<<< HEAD\r\n**Status:**old\r\n\t\r\n=======\r\n**Status:** new\r\n>>>>>>> incoming\r\n";
    let empty_block = "<<<<<<< ours\n======= suffix\n=======\n>>>>>>> theirs";
    assert!(conflict_text_changes_are_status_only(&format!(
        "# Unchanged title\n{block}Prose\n{empty_block}"
    )));
    assert!(!conflict_text_changes_are_status_only(
        "# Only unconflicted text\n**Status:** old"
    ));
    for bad_block in [
        "<<<<<<< HEAD\n**Status:** old\n>>>>>>> theirs",
        "<<<<<<< HEAD\n=======\n**Status:** new",
        "<<<<<<< HEAD\n<<<<<<< nested\n=======\n>>>>>>> theirs",
        "<<<<<<< HEAD\n**Status:** old\n=======\nChanged prose\n>>>>>>> theirs",
        "<<<<<<< HEAD\n **Status:** old\n=======\n**Status:** new\n>>>>>>> theirs",
        "<<<<<<< HEAD\n**Status:** old\n||||||| base\n=======\n**Status:** new\n>>>>>>> theirs",
        "<<<<<<< HEAD\n=======\n>>>>>>>\n",
    ] {
        assert!(
            !conflict_text_changes_are_status_only(bad_block),
            "{bad_block}"
        );
        assert!(
            !conflict_text_changes_are_status_only(&format!("{block}{bad_block}")),
            "{bad_block}"
        );
    }
}
