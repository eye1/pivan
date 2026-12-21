use super::*;

#[test]
fn status_is_delivered_only_for_os_acceptance() {
    for (code, status) in [
        (0, "delivered"),
        (1, "not-permitted"),
        (2, "not-permitted"),
        (3, "unknown"),
        (4, "unknown"),
        (5, "unknown"),
        (6, "unknown"),
        (-1, "unknown"),
    ] {
        let result = serde_json::json!(native_result(code));
        assert_eq!(result["status"], status, "native result {code}");
        assert!(result["message"]
            .as_str()
            .is_some_and(|text| !text.is_empty()));
    }
}
