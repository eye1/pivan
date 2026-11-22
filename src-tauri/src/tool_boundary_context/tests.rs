use super::*;

#[test]
fn manifest_binds_exact_bytes_and_replaces_late_context_without_dynamic_facts() {
    let root = tempfile::tempdir().unwrap();
    let startup = root.path().join("context.sh");
    for content in ["export PIVAN_WORKSPACE_ROOT='/one'\n", "# changed\n"] {
        publish(
            &startup,
            content,
            "/managed/git/bin",
            &root.path().join("python-bin"),
            BTreeMap::from([("PIVAN_WORKSPACE_ROOT".into(), "/one".into())]),
        )
        .unwrap();
        let value: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(manifest_path(&startup)).unwrap())
                .unwrap();
        assert_eq!(value["kind"], "pivan-bash-startup-v1");
        assert_eq!(value["startupPath"], startup.to_str().unwrap());
        assert_eq!(
            value["startupSha256"],
            format!("{:x}", Sha256::digest(content.as_bytes()))
        );
        assert!(value["literals"].get("PIVAN_SOURCE_WORKTREE").is_none());
    }
}
