use crate::workspace_scan::FsWorkspaceCatalog;
use pivan_application::workspace::{metadata::read_task_kanban_metadata, scan_workspace};
use pivan_domain::task::metadata::{latest_kanban_done_transition_at, parse_kanban_metadata};
use serde_json::{json, Value};
use std::{fs, path::Path};

fn wire() -> Value {
    serde_json::from_str(include_str!(
        "../../tools/pivan-harness/tests/fixtures/remote-ci-coverage-v1.json"
    ))
    .unwrap()
}

#[test]
fn canonical_coverage_wire_parity_and_preservation() {
    let wire = wire();
    for witness in wire["valid"].as_array().unwrap() {
        let mut value = wire["metadata"].clone();
        value["remoteCi"]["runHistory"][0]["coverage"] = witness.clone();
        let parsed = parse_kanban_metadata(&value.to_string());
        assert!(
            parsed.read_warnings.is_empty(),
            "{:?}",
            parsed.read_warnings
        );
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value);
        assert_eq!(
            parsed.implementation_started_at.as_deref(),
            Some("2026-10-08T11:00:00Z")
        );
        assert_eq!(
            latest_kanban_done_transition_at(Some(&parsed)).as_deref(),
            Some("2026-10-08T14:00:00+02:00")
        );
    }
    let mut delegated = wire["metadata"].clone();
    delegated["remoteCi"]["runHistory"][0]["mergeDelegation"] = serde_json::from_str(include_str!(
        "../../tools/pivan-harness/tests/fixtures/exact-merge-control-v1.json"
    ))
    .unwrap();
    delegated["remoteCi"]["runHistory"][0]["mergeError"] = json!("retained failure");
    let parsed = parse_kanban_metadata(&delegated.to_string());
    assert!(
        parsed.read_warnings.is_empty(),
        "{:?}",
        parsed.read_warnings
    );
    assert_eq!(serde_json::to_value(parsed).unwrap(), delegated);
    for witness in wire["invalid"].as_array().unwrap() {
        let mut value = wire["metadata"].clone();
        value["remoteCi"]["runHistory"][0]["coverage"] = witness.clone();
        let parsed = parse_kanban_metadata(&value.to_string());
        assert!(!parsed.read_warnings.is_empty(), "accepted {witness}");
        assert!(parsed.implementation_started_at.is_none());
    }
    for level in ["top", "history"] {
        let mut value = wire["metadata"].clone();
        if level == "top" {
            value["unexpected"] = json!(true);
        } else {
            value["remoteCi"]["runHistory"][0]["unexpected"] = json!(true);
        }
        let parsed = parse_kanban_metadata(&value.to_string());
        assert!(parsed.read_warnings.is_empty());
        assert_eq!(serde_json::to_value(parsed).unwrap(), value);
    }
    let mut value = wire["metadata"].clone();
    value["remoteCi"]["runHistory"][0]
        .as_object_mut()
        .unwrap()
        .remove("coverage");
    value["warnings"] = json!(["genuine saved diagnostic"]);
    let parsed = parse_kanban_metadata(&value.to_string());
    assert_eq!(serde_json::to_value(parsed).unwrap(), value);
}

fn scan(root: &Path) -> Value {
    serde_json::to_value(
        scan_workspace(
            &FsWorkspaceCatalog,
            root.to_path_buf(),
            &root.join("repositories"),
        )
        .unwrap(),
    )
    .unwrap()
}

#[test]
fn coverage_scan_preserves_timing_and_rescans_only_explicit_cost_update() {
    let wire = wire();
    for witness in std::iter::once(None).chain(wire["valid"].as_array().unwrap().iter().map(Some)) {
        let root = tempfile::tempdir().unwrap();
        let task = root.path().join("epics/E0005-pivan/T1268-fixture");
        fs::create_dir_all(&task).unwrap();
        let mut value = wire["metadata"].clone();
        if let Some(witness) = witness {
            value["remoteCi"]["runHistory"][0]["coverage"] = witness.clone();
        } else {
            value["remoteCi"]["runHistory"][0]
                .as_object_mut()
                .unwrap()
                .remove("coverage");
        }
        fs::write(task.join("checklist.md"), "## Status: ✅ Done").unwrap();
        fs::write(
            task.join("trace.md"),
            "### 2026-10-09 15:00 — must not outrank Done transition",
        )
        .unwrap();
        let path = task.join("kanban.json");
        let original = value.to_string();
        fs::write(&path, &original).unwrap();
        let scanned = scan(root.path());
        let summary = &scanned["epics"][0]["tasks"][0];
        assert_eq!(summary["kanban"], value);
        assert_eq!(summary["completedAt"], "2026-10-08T14:00:00+02:00");
        assert_eq!(
            summary["kanban"]["implementationStartedAt"],
            "2026-10-08T11:00:00Z"
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        let mut metadata = read_task_kanban_metadata(&FsWorkspaceCatalog, &task).unwrap();
        metadata.planning_session_cost_usd = Some(1.25);
        value["planningSessionCostUsd"] = json!(1.25);
        let updated = serde_json::to_string(&metadata).unwrap();
        fs::write(&path, &updated).unwrap();
        let rescanned = scan(root.path());
        assert_eq!(rescanned["epics"][0]["tasks"][0]["kanban"], value);
        assert_eq!(
            rescanned["epics"][0]["tasks"][0]["completedAt"],
            summary["completedAt"]
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), updated);
        value["remoteCi"]["runHistory"][0]["coverage"] = Value::Null;
        fs::write(&path, value.to_string()).unwrap();
        let rejected = scan(root.path());
        let rejected_task = &rejected["epics"][0]["tasks"][0];
        assert_eq!(rejected_task["kanban"]["warnings"], json!([]));
        assert!(!rejected_task["kanbanReadWarnings"]
            .as_array()
            .unwrap()
            .is_empty());
        assert!(rejected_task["kanban"]["implementationStartedAt"].is_null());
        assert_eq!(
            fs::read_to_string(task.join("checklist.md")).unwrap(),
            "## Status: ✅ Done"
        );
        assert_eq!(
            fs::read_to_string(task.join("trace.md")).unwrap(),
            "### 2026-10-09 15:00 — must not outrank Done transition"
        );
    }
}
