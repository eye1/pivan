use super::is_log_path;

#[test]
fn classifies_only_the_final_log_suffix_ignoring_ascii_case() {
    for (path, expected) in [
        ("/outside/BUILD.LOG", true),
        ("/outside/ci-wait.PROGRESS", true),
        ("/outside/checked-merge.Stderr", true),
        ("/outside/ci-wait-1.err", true),
        ("/outside/ci-wait-1.ERR", true),
        ("/outside/ci-wait-1.err.json", false),
        ("/outside/ci-wait-1.err.txt", false),
        ("/outside/file.md", false),
        ("/outside/file.log.txt", false),
        ("/outside/ci-wait.progress.json", false),
        ("/outside/checked-merge.stderr.txt", false),
        ("/outside/parent.stderr/readme", false),
    ] {
        assert_eq!(is_log_path(path), expected, "{path}");
    }
}
