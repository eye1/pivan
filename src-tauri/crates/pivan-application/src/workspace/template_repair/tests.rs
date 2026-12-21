use super::*;

fn history(items: &[&str]) -> Vec<Vec<u8>> {
    items
        .iter()
        .map(|value| value.as_bytes().to_vec())
        .collect()
}

#[test]
fn requires_a_shared_version_and_one_explained_change() {
    for (workspace, app, observed, expected) in [
        (
            &["local", "app"][..],
            &["app"][..],
            "local",
            Direction::Patch,
        ),
        (&["local"], &["app", "local"], "local", Direction::Restore),
        (
            &["local", "base"],
            &["app", "base"],
            "local",
            Direction::Unclear,
        ),
        (
            &["local", "app"],
            &["app", "local"],
            "local",
            Direction::Unclear,
        ),
        (
            &["local", "crossed", "app"],
            &["app", "crossed"],
            "local",
            Direction::Unclear,
        ),
        (&["local", "app"], &["app"], "dirty", Direction::Unclear),
        (&[], &["app"], "local", Direction::Unclear),
        (&["local"], &[], "local", Direction::Unclear),
    ] {
        assert_eq!(
            direction(
                Some(observed.as_bytes()),
                b"app",
                &history(workspace),
                &history(app)
            ),
            expected,
            "{workspace:?}, {app:?}, {observed}"
        );
    }
    assert_eq!(direction(None, b"app", &[], &[]), Direction::Restore);
}
