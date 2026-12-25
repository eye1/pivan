use super::*;

fn checkpoint() -> Checkpoint {
    Checkpoint {
        schema_version: 1,
        epic_id: Some("E0001".into()),
        task_path: None,
        session_id: Some("same-live-worker".into()),
        surface: Surface::Editor,
        sidebar_view: None,
        files_subtab: None,
        cockpit_panel: None,
        timings: vec![],
        recents: vec![Recent {
            path: "/fixture/readme.md".into(),
            source: RecentSource::Project,
            position: Some(Position {
                scroll_top: 42.0,
                cursor_line: 7,
                cursor_column: 3,
            }),
        }],
    }
}

#[test]
fn fresh_document_keeps_intent_but_fresh_native_owner_is_blank() {
    let mut owner = CheckpointOwner::default();
    owner.workspace_changed(Some("A".into()));
    owner.document_started();
    let (old, _) = owner.read();
    owner.write(&old, 1, checkpoint()).unwrap();
    owner.document_started();
    assert_eq!(owner.read().1, Some(checkpoint()));
    assert!(owner.write(&old, 2, checkpoint()).is_err());
    assert!(CheckpointOwner::default().read().1.is_none());
}

#[test]
fn workspace_round_trip_and_out_of_order_writes_never_restore_old_intent() {
    let mut owner = CheckpointOwner::default();
    owner.workspace_changed(Some("A".into()));
    let (old, _) = owner.read();
    owner.write(&old, 2, checkpoint()).unwrap();
    assert!(owner.write(&old, 1, checkpoint()).is_err());
    owner.workspace_changed(Some("B".into()));
    owner.workspace_changed(Some("A".into()));
    assert!(owner.write(&old, 3, checkpoint()).is_err());
    assert!(owner.read().1.is_none());
}

#[test]
fn brief_checkpoint_is_accepted_and_survives_document_replacement() {
    let mut value = serde_json::to_value(checkpoint()).unwrap();
    value["cockpitPanel"] = serde_json::json!("brief");
    let mut owner = CheckpointOwner::default();
    owner.workspace_changed(Some("A".into()));
    owner.document_started();
    let (lease, _) = owner.read();
    owner
        .write(&lease, 1, serde_json::from_value(value).unwrap())
        .unwrap();
    owner.document_started();
    let recovered = serde_json::to_value(owner.read().1.unwrap()).unwrap();
    assert_eq!(recovered["cockpitPanel"], "brief");
}

#[test]
fn validates_tab_enums_numeric_bounds_and_legacy_defaults() {
    let mut value = serde_json::to_value(checkpoint()).unwrap();
    for key in ["sidebarView", "filesSubtab", "cockpitPanel", "timings"] {
        value.as_object_mut().unwrap().remove(key);
    }
    assert!(serde_json::from_value::<Checkpoint>(value.clone())
        .unwrap()
        .timings
        .is_empty());
    value["sidebarView"] = serde_json::json!("unknown");
    assert!(serde_json::from_value::<Checkpoint>(value.clone()).is_err());
    value["sidebarView"] = serde_json::json!("pi-sessions");
    value["filesSubtab"] = serde_json::json!("sources");
    value["cockpitPanel"] = serde_json::json!("tech-spec");
    value["timings"] = serde_json::json!([{"sessionId":"worker", "sessionPath":"/saved", "generation":2,
            "totals":{"idle":100,"wait":200,"stream":300,"tool":400}, "pendingIdle":{"questionId":"q","ms":20}}]);
    let baseline: Checkpoint = serde_json::from_value(value).unwrap();
    assert!(baseline.validate().is_ok());
    let mut invalid = baseline.clone();
    invalid.timings[0].totals.wait = -1.0;
    assert!(invalid.validate().is_err());
    invalid = baseline.clone();
    invalid.timings.push(invalid.timings[0].clone());
    assert!(invalid.validate().is_err());
    invalid = baseline.clone();
    invalid.timings = vec![baseline.timings[0].clone(); 65];
    assert!(invalid.validate().is_err());
}

#[test]
fn rejects_oversized_duplicate_invalid_and_unknown_metadata() {
    let mut value = checkpoint();
    value.recents.push(value.recents[0].clone());
    assert!(value.validate().is_err());
    value.recents.pop();
    value.recents[0].position.as_mut().unwrap().scroll_top = f64::NAN;
    assert!(value.validate().is_err());
    let mut json = serde_json::to_value(checkpoint()).unwrap();
    json["draft"] = serde_json::json!("must not persist");
    assert!(serde_json::from_value::<Checkpoint>(json).is_err());
}
