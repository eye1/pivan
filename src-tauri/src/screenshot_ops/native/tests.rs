use super::{validate, wait_for_snapshot, SnapshotRequest};
use serde_json::json;
use std::{
    sync::mpsc::sync_channel,
    time::{Duration, Instant},
};

#[test]
fn requires_a_debug_build_and_the_main_webview() {
    let request = SnapshotRequest {
        scale: 2.,
        rect: None,
    };
    assert!(validate(true, "main", &request).is_ok());
    assert!(validate(false, "main", &request)
        .unwrap_err()
        .contains("development builds"));
    assert!(validate(true, "other", &request)
        .unwrap_err()
        .contains("main WebView"));
}

#[test]
fn rejects_invalid_scale_and_crop_before_dispatch() {
    for scale in [f64::NAN, 0., 4.] {
        let request = SnapshotRequest { scale, rect: None };
        assert!(validate(true, "main", &request)
            .unwrap_err()
            .contains("scale"));
    }
    let value = json!({"scale": 2, "rect": {"x": -1, "y": 0, "width": 1, "height": 2}});
    let request = serde_json::from_value(value).unwrap();
    assert!(validate(true, "main", &request)
        .unwrap_err()
        .contains("capture rect"));
    assert!(
        serde_json::from_value::<SnapshotRequest>(json!({"scale": 2, "afterUpdates": false}))
            .is_err()
    );
}

#[test]
fn acknowledgement_returns_errors_and_values_without_waiting_for_disconnect() {
    let deadline = Instant::now() + Duration::from_secs(5);
    let (send, receive) = sync_channel(1);
    send.try_send(Ok(7)).unwrap();
    assert_eq!(wait_for_snapshot(receive, deadline), Ok(7));

    let (send, receive) = sync_channel::<Result<(), String>>(1);
    send.try_send(Err("native-snapshot: WebKit error".into()))
        .unwrap();
    assert_eq!(
        wait_for_snapshot(receive, deadline),
        Err("native-snapshot: WebKit error".into())
    );
}

#[test]
fn missing_and_late_completions_cannot_supply_a_bitmap() {
    let (send, receive) = sync_channel(1);
    let err = wait_for_snapshot(receive, Instant::now() + Duration::from_millis(5)).unwrap_err();
    assert!(err.contains("timed out"));
    assert!(send.try_send(Ok(7)).is_err());

    let (send, receive) = sync_channel(1);
    let expired = Instant::now();
    send.try_send(Ok(7)).unwrap();
    assert!(wait_for_snapshot(receive, expired)
        .unwrap_err()
        .contains("timed out"));
}
