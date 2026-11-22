use super::*;
#[test]
fn rollup_precedence_normalization_and_malformed_evidence() {
    for (input, expected) in [
        (r#"{}"#, "unknown"),
        (
            r#"{"statusCheckRollup":[{"workflowName":" Build ","status":"COMPLETED","conclusion":"SUCCESS"}]}"#,
            "passed",
        ),
        (
            r#"{"statusCheckRollup":[{"name":"Build","status":"IN_PROGRESS"}]}"#,
            "pending",
        ),
        (
            r#"{"statusCheckRollup":[{"name":"Build","status":"IN_PROGRESS"},{"name":"Test","conclusion":"CANCELLED"}]}"#,
            "failed",
        ),
    ] {
        let result = parse_pr_ci_status(input, "fixed".into()).unwrap();
        assert_eq!(result.state, expected);
        assert_eq!(result.checked_at, "fixed");
    }
    assert!(parse_pr_ci_status("not JSON", "fixed".into())
        .unwrap_err()
        .starts_with("Failed to parse gh PR status JSON:"));
}
