use super::*;
#[test]
fn provider_absence_is_distinct_from_no_pr_and_partial_or_failed_facts() {
    let parse = |json: &[u8]| bind_provider(json, "o/r", "feature", "abc");
    assert!(matches!(
        parse(br#"{"data":{"repository":{"ref":null}}}"#).unwrap(),
        ProviderTarget::Unpublished
    ));
    for json in [
        br#"{"data":{"repository":null}}"#.as_slice(),
        br#"{"data":{"repository":{}}}"#,
        br#"{"errors":[{"message":"denied"}],"data":{"repository":{"ref":null}}}"#,
        br#"{"data":{"repository":{"ref":{"target":{"oid":"abc"}}}}}"#,
        b"not json",
    ] {
        assert!(parse(json).is_err());
    }
    let mut facts = serde_json::json!({"data":{"repository":{"ref":{"target":{"oid":"abc","associatedPullRequests":{"pageInfo":{"hasNextPage":false},"nodes":[]}}}}}});
    assert!(matches!(
        parse(&serde_json::to_vec(&facts).unwrap()).unwrap(),
        ProviderTarget::Published(None)
    ));
    facts["data"]["repository"]["ref"]["target"]["associatedPullRequests"]["pageInfo"]
        ["hasNextPage"] = serde_json::json!(true);
    assert!(parse(&serde_json::to_vec(&facts).unwrap()).is_err());
    facts["data"]["repository"]["ref"]["target"]["associatedPullRequests"]["pageInfo"]
        ["hasNextPage"] = serde_json::json!(false);
    facts["data"]["repository"]["ref"]["target"]["oid"] = serde_json::json!("stale");
    assert!(parse(&serde_json::to_vec(&facts).unwrap()).is_err());
}
#[test]
fn parses_nul_paths_and_rename_endpoints_without_quoting_loss() {
    let (entries, limited) = name_status(b"M\0space name\0R100\0old\0new\0", "branch").unwrap();
    assert!(!limited);
    assert_eq!(entries[0].path, "space name");
    assert_eq!(entries[1].old_path.as_deref(), Some("old"));
    assert_eq!(entries[1].path, "new");
    assert!(name_status(b"R100\0old\0", "branch").is_err());
}
#[test]
fn bounds_metadata_and_does_not_treat_provider_failure_as_no_pr() {
    let input = "M\0a\0".repeat(FILE_LIMIT + 1);
    let (entries, limited) = name_status(input.as_bytes(), "staged").unwrap();
    assert_eq!(entries.len(), FILE_LIMIT);
    assert!(limited);
    assert!(bind_pull(b"not json", "o/r", "feature", "abc").is_err());
    assert_eq!(
        bind_pull(
            br#"{"oid":"abc","hasNextPage":false,"pulls":[]}"#,
            "o/r",
            "feature",
            "abc"
        )
        .unwrap(),
        None
    );
    assert!(bind_pull(
        br#"{"oid":"abc","hasNextPage":true,"pulls":[]}"#,
        "o/r",
        "feature",
        "abc"
    )
    .is_err());
    let json = br#"{"oid":"abc","hasNextPage":false,"pulls":[{"number":7,"head":{"ref":"feature","sha":"abc","repo":{"full_name":"o/r"}},"base":{"ref":"release","sha":"base","repo":{"full_name":"o/base"}}}]}"#;
    assert_eq!(
        bind_pull(json, "o/r", "feature", "abc").unwrap(),
        Some(("o/base".into(), "release".into(), "PR #7".into()))
    );
    assert!(bind_pull(json, "o/r", "feature", "new").is_err());
    let mut facts: serde_json::Value = serde_json::from_slice(json).unwrap();
    let duplicate = facts["pulls"][0].clone();
    facts["pulls"].as_array_mut().unwrap().push(duplicate);
    assert!(bind_pull(
        &serde_json::to_vec(&facts).unwrap(),
        "o/r",
        "feature",
        "abc"
    )
    .unwrap_err()
    .contains("Ambiguous"));
    facts["pulls"].as_array_mut().unwrap().pop();
    facts["oid"] = serde_json::json!("new");
    assert!(bind_pull(
        &serde_json::to_vec(&facts).unwrap(),
        "o/r",
        "feature",
        "new"
    )
    .unwrap_err()
    .contains("stale"));
    assert_eq!(bind_pull(json, "other/r", "feature", "abc").unwrap(), None);
}
