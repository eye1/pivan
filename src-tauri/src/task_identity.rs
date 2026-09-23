//! Canonical task identities and explicitly retained historical associations.
//! Historical paths are evidence aliases, never accepted task selectors.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub(crate) use pivan_domain::task::identity::{
    task_parts, valid_task_reference, ASSOCIATIONS_FILE, MIGRATION_GUIDANCE,
};

pub(crate) fn runtime_supports_ids(runtime: &Path) -> bool {
    fs::read(runtime.join("task-identity-protocol.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|value| {
            value["schemaVersion"] == 1
                && value["digits"] == 4
                && value["minimum"] == 1
                && value["maximum"] == 9999
        })
}

pub(crate) fn read_historical_paths(workspace: &Path) -> Result<BTreeMap<String, String>, String> {
    let file = workspace.join(ASSOCIATIONS_FILE);
    if !file.try_exists().map_err(|error| error.to_string())? {
        return Ok(BTreeMap::new());
    }
    if file.canonicalize().map_err(|error| error.to_string())? != file
        || file.metadata().map_err(|error| error.to_string())?.len() > 2 * 1024 * 1024
    {
        return Err("Unsafe or oversized task identity association file".into());
    }
    let outcomes = pivan_domain::task::identity::parse_historical_paths(
        &fs::read(&file).map_err(|error| error.to_string())?,
    )?;
    let mut paths = BTreeMap::new();
    for outcome in outcomes {
        let (old, new) = outcome?;
        let task = workspace.join(&new);
        let invalid = || format!("Invalid historical task association: {old} -> {new}");
        if task.canonicalize().map_err(|_| invalid())? != task || !task.is_dir() {
            return Err(invalid());
        }
        paths.insert(old, new);
    }
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pivan_domain::task::identity::valid_task_id;

    #[test]
    fn shared_identity_contract_and_runtime_preflight() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/task-id-contract-v1.json"
        ))
        .unwrap();
        for value in fixture["valid"].as_array().unwrap() {
            assert!(valid_task_id(value.as_str().unwrap()));
        }
        for value in fixture["invalid"].as_array().unwrap() {
            assert!(!valid_task_id(value.as_str().unwrap()));
        }
        let temporary = tempfile::tempdir().unwrap();
        assert!(!runtime_supports_ids(temporary.path()));
        fs::write(
            temporary.path().join("task-identity-protocol.json"),
            include_str!("../../tools/pivan-harness/runtime/task-identity-protocol.json"),
        )
        .unwrap();
        assert!(runtime_supports_ids(temporary.path()));
    }

    #[test]
    fn strict_ascii_identity_boundaries() {
        for id in ["T0001", "T0099", "T0100", "T0999", "T1000", "T9999"] {
            assert!(valid_task_id(id), "{id}");
        }
        for id in [
            "T001",
            "T0000",
            "T10000",
            "T０００１",
            "T0001\n",
            "T0001junk",
            "",
        ] {
            assert!(!valid_task_id(id), "{id}");
        }
        assert_eq!(
            task_parts("T1000-valid-task"),
            Some(("T1000", "valid-task"))
        );
        assert!(task_parts("T1000-../escape").is_none());
    }

    #[test]
    fn association_adapter_preserves_first_error_and_rejects_unsafe_inputs_without_writes() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().canonicalize().unwrap();
        fs::create_dir_all(root.join(".pivan")).unwrap();
        let file = root.join(ASSOCIATIONS_FILE);
        // The first target is missing; a later lexical error must not replace it.
        let text = r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T001-example":"epics/E0001-example/T0001-example","epics/E0001-example/T002-example":"epics/E0001-example/T0003-example"}}"#;
        fs::write(&file, text).unwrap();
        assert_eq!(read_historical_paths(&root).unwrap_err(), "Invalid historical task association: epics/E0001-example/T001-example -> epics/E0001-example/T0001-example");
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
        let oversized = vec![b' '; 2 * 1024 * 1024 + 1];
        fs::write(&file, &oversized).unwrap();
        assert_eq!(
            read_historical_paths(&root).unwrap_err(),
            "Unsafe or oversized task identity association file"
        );
        assert_eq!(fs::read(&file).unwrap(), oversized);
    }

    #[cfg(unix)]
    #[test]
    fn association_adapter_rejects_symlink_file_and_target() {
        use std::os::unix::fs::symlink;
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().canonicalize().unwrap();
        fs::create_dir_all(root.join(".pivan")).unwrap();
        fs::create_dir_all(root.join("epics/E0001-example")).unwrap();
        fs::create_dir(root.join("target")).unwrap();
        symlink(
            root.join("target"),
            root.join("epics/E0001-example/T0001-example"),
        )
        .unwrap();
        let file = root.join(ASSOCIATIONS_FILE);
        let text = r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T001-example":"epics/E0001-example/T0001-example"}}"#;
        fs::write(&file, text).unwrap();
        assert!(read_historical_paths(&root)
            .unwrap_err()
            .starts_with("Invalid historical task association:"));
        fs::rename(&file, root.join("association-source")).unwrap();
        symlink(root.join("association-source"), &file).unwrap();
        assert_eq!(
            read_historical_paths(&root).unwrap_err(),
            "Unsafe or oversized task identity association file"
        );
        assert_eq!(
            fs::read_to_string(root.join("association-source")).unwrap(),
            text
        );
    }

    #[test]
    fn retained_alias_requires_exact_numeric_slug_and_epic_identity() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().canonicalize().unwrap();
        fs::create_dir_all(root.join(".pivan")).unwrap();
        fs::create_dir_all(root.join("epics/E0001-example/T0001-example")).unwrap();
        let file = root.join(ASSOCIATIONS_FILE);
        fs::write(&file, r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T001-example":"epics/E0001-example/T0001-example"}}"#).unwrap();
        assert_eq!(read_historical_paths(&root).unwrap().len(), 1);
        fs::write(&file, r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T002-example":"epics/E0001-example/T0001-example"}}"#).unwrap();
        assert!(read_historical_paths(&root).is_err());
    }
}
