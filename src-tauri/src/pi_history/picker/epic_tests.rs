use super::*;
use sha2::{Digest, Sha256};
use std::{fs, os::unix::fs::MetadataExt};

fn associate(agent: &Path, path: &Path, workspace: &Path, id: &str, epic: &str) -> PathBuf {
    let inode = fs::metadata(path).unwrap().ino();
    let mut hash = Sha256::new();
    for field in [
        path.as_os_str().as_encoded_bytes(),
        workspace.as_os_str().as_encoded_bytes(),
        id.as_bytes(),
    ] {
        hash.update((field.len() as u64).to_le_bytes());
        hash.update(field);
    }
    hash.update(inode.to_le_bytes());
    let sidecar = agent
        .join("pivan-session-groups")
        .join(format!("{:x}.json", hash.finalize()));
    fs::create_dir_all(sidecar.parent().unwrap()).unwrap();
    fs::write(&sidecar, serde_json::json!({"schemaVersion":2,"generation":1,"epicId":epic,"displayType":"other","identity":{"transcript":path,"workspace":workspace,"headerId":id,"inode":inode}}).to_string()).unwrap();
    sidecar
}

#[test]
fn scope_intersects_full_catalog_search_before_paging_and_binds_continuations() {
    let dir = tempfile::tempdir().unwrap();
    let agent = dir.path().canonicalize().unwrap();
    let sessions = agent.join("sessions");
    let workspace = agent.join("workspace");
    fs::create_dir(&sessions).unwrap();
    for epic in ["E0001-one", "E0002-two"] {
        fs::create_dir_all(workspace.join("epics").join(epic)).unwrap();
    }
    let mut sidecars = Vec::new();
    for i in 0..241 {
        let path = sessions.join(format!("run-{i:03}.jsonl"));
        let id = format!("header-{i:03}");
        fs::write(&path, format!("{}\n{}\n", serde_json::json!({"type":"session","id":id,"cwd":workspace}), serde_json::json!({"type":"session_info","name":format!("Renamed duplicate label {}", i % 2)}))).unwrap();
        if i < 240 {
            sidecars.push(associate(
                &agent,
                &path,
                &workspace,
                &id,
                if i % 2 == 0 { "E0001" } else { "E0002" },
            ));
        }
    }
    let view = |filter| PickerView {
        workspace_root: Some(workspace.clone()),
        epic_filter: filter,
    };
    let first = super::page(
        &sessions,
        "",
        None,
        &view(EpicFilter::Epic {
            epic_id: "E0001".into(),
        }),
        &|| false,
    )
    .unwrap();
    assert_eq!(first["sessions"].as_array().unwrap().len(), 100);
    let cursor = first["nextCursor"].as_str().unwrap();
    let second = super::page(
        &sessions,
        "",
        Some(cursor),
        &view(EpicFilter::Epic {
            epic_id: "E0001".into(),
        }),
        &|| false,
    )
    .unwrap();
    assert_eq!(second["sessions"].as_array().unwrap().len(), 20);
    assert_eq!(second["offset"], 100);
    let search = super::page(
        &sessions,
        "header-000",
        None,
        &view(EpicFilter::Epic {
            epic_id: "E0001".into(),
        }),
        &|| false,
    )
    .unwrap();
    assert_eq!(search["sessions"].as_array().unwrap().len(), 1);
    for (header, run) in [
        ("header-000", "run-000"),
        ("header-001", "run-001"),
        ("header-240", "run-240"),
    ] {
        let all = super::page(&sessions, header, None, &view(EpicFilter::All), &|| false).unwrap();
        let rows = all["sessions"].as_array().unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], run);
    }
    for filter in [
        EpicFilter::All,
        EpicFilter::Epic {
            epic_id: "E0002".into(),
        },
    ] {
        assert!(super::page(&sessions, "", Some(cursor), &view(filter), &|| false).is_err());
    }
    assert!(super::page(
        &sessions,
        "different",
        Some(cursor),
        &view(EpicFilter::Epic {
            epic_id: "E0001".into()
        }),
        &|| false
    )
    .is_err());
    check_scope_boundary_and_error_cases(&sessions, cursor, &sidecars, &agent, &workspace);
}

#[cfg(test)]
fn check_scope_boundary_and_error_cases(
    sessions: &Path,
    cursor: &str,
    sidecars: &[std::path::PathBuf],
    agent: &Path,
    workspace: &Path,
) {
    let view = |filter| PickerView {
        workspace_root: Some(workspace.to_owned()),
        epic_filter: filter,
    };
    let foreign = agent.join("foreign");
    fs::create_dir_all(foreign.join("epics/E0001-collision")).unwrap();
    let foreign_view = PickerView {
        workspace_root: Some(foreign),
        epic_filter: EpicFilter::Epic {
            epic_id: "E0001".into(),
        },
    };
    assert!(
        super::page(sessions, "", None, &foreign_view, &|| false).unwrap()["sessions"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(super::page(sessions, "", Some(cursor), &foreign_view, &|| false).is_err());
    let mut saved: serde_json::Value =
        serde_json::from_slice(&fs::read(&sidecars[0]).unwrap()).unwrap();
    saved["epicId"] = serde_json::json!("E0002");
    fs::write(&sidecars[0], saved.to_string()).unwrap();
    assert!(super::page(
        sessions,
        "",
        Some(cursor),
        &view(EpicFilter::Epic {
            epic_id: "E0001".into()
        }),
        &|| false
    )
    .unwrap_err()
    .contains("changed"));
    let mut accounting = catalog::ReadAccounting::default();
    super::page_with_accounting(
        sessions,
        "",
        None,
        &view(EpicFilter::Epic {
            epic_id: "E0001".into(),
        }),
        &|| false,
        &mut accounting,
    )
    .unwrap();
    assert_eq!((accounting.opens, accounting.bytes), (0, 0));
    assert!(super::page(
        sessions,
        "",
        None,
        &PickerView {
            workspace_root: None,
            epic_filter: EpicFilter::Epic {
                epic_id: "E0001".into(),
            },
        },
        &|| false
    )
    .unwrap_err()
    .contains("Choose a workspace"));
    assert!(super::page(
        sessions,
        "",
        None,
        &view(EpicFilter::Epic {
            epic_id: "E9999".into()
        }),
        &|| false
    )
    .is_err());
}

#[test]
fn picker_request_rejects_removed_other_scope() {
    let removed =
        serde_json::json!({"scope":"picker","generation":1,"epicFilter":{"kind":"other"}});
    assert!(serde_json::from_value::<PickerRequest>(removed).is_err());
}
