use super::*;
use serde_json::json;
use std::fs::FileTimes;

#[test]
fn requires_a_recorded_refusal_strictly_inside_the_delivery_window() {
    let directory = tempfile::tempdir().unwrap();
    let request = directory.path().join("request.json");
    let request_file = fs::File::create(&request).unwrap();
    let recorded = SystemTime::UNIX_EPOCH + Duration::from_secs(60);
    for (label, status, submitted, quiet) in [
        (
            "timely refusal",
            "rejected",
            recorded - Duration::from_secs(13),
            true,
        ),
        (
            "starts margin",
            "rejected",
            recorded - Duration::from_secs(14),
            false,
        ),
        (
            "past wait",
            "rejected",
            recorded - Duration::from_secs(16),
            false,
        ),
        (
            "reversed clock",
            "rejected",
            recorded + Duration::from_secs(1),
            false,
        ),
        ("uncertain", "uncertain", recorded, false),
        ("model refusal", "model-refused", recorded, false),
    ] {
        request_file
            .set_times(FileTimes::new().set_modified(submitted))
            .unwrap();
        let result = with_refusal_timing(json!({"status":status}), &request, recorded);
        assert_eq!(
            result.get("refusedDuringHelperWait"),
            quiet.then_some(&Value::Bool(true)),
            "{label}"
        );
    }
    let missing = directory.path().join("missing");
    let rejected = json!({"status":"rejected"});
    assert_eq!(
        with_refusal_timing(rejected.clone(), &missing, recorded),
        rejected
    );
}
