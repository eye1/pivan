use super::*;

fn header(
    branch: Option<&str>,
    upstream: Option<&str>,
    counts: Option<(u32, u32)>,
) -> BranchHeader {
    BranchHeader {
        branch: branch.map(str::to_string),
        upstream: upstream.map(str::to_string),
        ahead_by: counts.map(|(ahead, _)| ahead),
        behind_by: counts.map(|(_, behind)| behind),
        unborn: false,
    }
}

#[test]
fn branch_header_matches_separate_query_results() {
    let rows = [
        (
            "## main...origin/main",
            Some(header(Some("main"), Some("origin/main"), Some((0, 0)))),
        ),
        (
            "## main...origin/main [ahead 1]",
            Some(header(Some("main"), Some("origin/main"), Some((1, 0)))),
        ),
        (
            "## main...origin/main [behind 2]",
            Some(header(Some("main"), Some("origin/main"), Some((0, 2)))),
        ),
        (
            "## main...origin/main [ahead 3, behind 4]",
            Some(header(Some("main"), Some("origin/main"), Some((3, 4)))),
        ),
        (
            "## topic...main",
            Some(header(Some("topic"), Some("main"), Some((0, 0)))),
        ),
        (
            "## feature/a.b...origin/feature/a.b",
            Some(header(
                Some("feature/a.b"),
                Some("origin/feature/a.b"),
                Some((0, 0)),
            )),
        ),
        (
            "## gone...origin/gone [gone]",
            Some(header(Some("gone"), None, None)),
        ),
        ("## noup", Some(header(Some("noup"), None, None))),
        ("## HEAD (no branch)", Some(header(None, None, None))),
        (
            "## No commits yet on main",
            Some(BranchHeader {
                unborn: true,
                ..header(Some("main"), None, None)
            }),
        ),
        ("## main...origin/main [diverged]", None),
        ("## main...origin/main [ahead x]", None),
        ("## Initial commit on main", None),
        ("?? untracked", None),
        ("", None),
    ];
    for (line, expected) in rows {
        assert_eq!(parse_branch_header(line), expected, "{line}");
    }
}
