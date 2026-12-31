use super::*;
use serde_json::{json, to_value};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use tauri::{
    test::{mock_builder, mock_context, noop_assets},
    Listener,
};

#[test]
fn projection_reads_only_the_requested_workspace_and_refuses_invalid_storage() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("watches.json");
    let workspace = root.path().join("workspace");
    store::update(&path, workspace.to_str().unwrap(), |watches| {
        watches.subscribe("epics/E0001-demo/T0001-task", "/watcher.jsonl")
    })
    .unwrap();
    assert_eq!(
        to_value(read_from(&path, &workspace, &HashMap::new()).unwrap()).unwrap(),
        json!({"creators": [], "tasks": [{
            "task": "epics/E0001-demo/T0001-task",
            "createdBy": null,
            "watchers": ["/watcher.jsonl"]
        }]})
    );
    assert_eq!(
        to_value(read_from(&path, &root.path().join("other"), &HashMap::new()).unwrap()).unwrap(),
        json!({"creators": [], "tasks": []})
    );
    std::fs::write(&path, b"invalid data").unwrap();
    assert!(read_from(&path, &workspace, &HashMap::new()).is_err());
}

#[test]
fn successful_update_hints_once_after_store_is_readable_and_refused_update_does_not_hint() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path();
    let path = workspace.join("watches.json");
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let hints = Arc::new(AtomicUsize::new(0));
    let observed = hints.clone();
    let read_path = path.clone();
    let read_workspace = workspace.to_path_buf();
    app.listen("pi-rpc:session-relations-changed", move |event| {
        assert_eq!(event.payload(), "null");
        assert_eq!(
            to_value(read_from(&read_path, &read_workspace, &HashMap::new()).unwrap()).unwrap()
                ["tasks"][0]["watchers"],
            json!(["watcher"])
        );
        observed.fetch_add(1, Ordering::SeqCst);
    });
    store::update_with_hint(
        &path,
        workspace.to_str().unwrap(),
        |watches| watches.subscribe("task", "watcher"),
        || emit_hint(app.handle()),
    )
    .unwrap();
    assert_eq!(hints.load(Ordering::SeqCst), 1);
    assert!(store::update_with_hint::<()>(
        &path,
        workspace.to_str().unwrap(),
        |_| Err("refused".into()),
        || emit_hint(app.handle()),
    )
    .is_err());
    assert_eq!(hints.load(Ordering::SeqCst), 1);
}
