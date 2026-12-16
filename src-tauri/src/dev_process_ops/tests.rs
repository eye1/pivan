use super::*;

#[test]
fn disabled_and_unresolved_workspace_skip_without_starting_adapter() {
    let _guard = crate::test_support::env_guard();
    let key = "PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP";
    let previous = std::env::var_os(key);
    std::env::set_var(key, "true");
    let disabled = cleanup_stale_dev_processes(String::new()).unwrap();
    assert!(disabled.disabled);
    match previous {
        Some(value) => std::env::set_var(key, value),
        None => std::env::remove_var(key),
    }
    let skipped = cleanup_stale_dev_processes(String::new()).unwrap();
    assert_eq!(skipped.stopped_group_count, 0);
    assert!(skipped.summary.contains("skipped") || skipped.disabled);
}

#[test]
fn parse_cleanup_json_summarizes_stopped_and_reclaimed_groups() {
    let result = parse_cleanup_json(
        r#"{
              "errors": [],
              "groups": [],
              "apply": {
                "stopped_groups": [{"pgid": 101}],
                "skipped_groups": [{"pgid": 202}, {"pgid": 303}],
                "reclaimed_rss_kb": 4096,
                "errors": []
              }
            }"#,
    )
    .unwrap();

    assert_eq!(result.stopped_group_count, 1);
    assert_eq!(result.skipped_group_count, 2);
    assert_eq!(result.reclaimed_rss_kb, 4096);
    assert_eq!(
        result.summary,
        "stopped 1 stale dev-process group(s), reclaimed 4.0 MB RSS"
    );
}

#[test]
fn parse_cleanup_json_saturates_only_the_summary_for_out_of_range_rss() {
    let result = parse_cleanup_json(
        r#"{
              "errors": [],
              "groups": [],
              "apply": {
                "stopped_groups": [{"pgid": 101}],
                "skipped_groups": [],
                "reclaimed_rss_kb": 18446744073709551615,
                "errors": []
              }
            }"#,
    )
    .unwrap();

    assert_eq!(result.reclaimed_rss_kb, u64::MAX);
    assert_eq!(
        result.summary,
        "stopped 1 stale dev-process group(s), reclaimed 4194304.0 MB RSS"
    );
}

#[test]
fn parse_cleanup_json_combines_scan_and_apply_errors() {
    let result = parse_cleanup_json(
        r#"{
              "errors": ["lsof not available"],
              "groups": [],
              "apply": {
                "stopped_groups": [],
                "skipped_groups": [],
                "reclaimed_rss_kb": 0,
                "errors": ["PGID 10: permission denied"]
              }
            }"#,
    )
    .unwrap();

    assert_eq!(
        result.errors,
        vec!["PGID 10: permission denied", "lsof not available"]
    );
    assert_eq!(
        result.summary,
        "stale dev-process cleanup reported 2 error(s)"
    );
}

#[test]
fn cleanup_result_counts_non_safe_groups_when_apply_skip_list_missing() {
    let value = serde_json::json!({
        "errors": [],
        "groups": [
            {"bucket": "safe-stale-task-process"},
            {"bucket": "review-ambiguous"},
            {"bucket": "review-dirty-unknown"}
        ],
        "apply": {"stopped_groups": [], "reclaimed_rss_kb": 0, "errors": []}
    });
    let result = cleanup_result_from_value(&value);

    assert_eq!(result.skipped_group_count, 2);
    assert_eq!(
        result.summary,
        "no safe stale dev-process groups stopped; skipped 2 non-safe group(s)"
    );
}
