use super::selection_state::{
    json_string, load_persisted_workspace_root, persisted_workspace_state_path,
    runtime_workspace_root,
};
use super::setup::{
    clone_workspace, copy_workspace_scaffold, create_workspace_scaffold, initialize_local_git,
    is_workspace_root, materialize_scaffold_artifacts, WORKSPACE_SCAFFOLD_FILES,
};
use super::*;

fn fixture(root: &Path) {
    fs::create_dir_all(root.join("epics")).unwrap();
    fs::create_dir_all(root.join(".agents/skills")).unwrap();
    fs::write(root.join("AGENTS.md"), "instructions").unwrap();
    fs::write(root.join("README.md"), "workspace").unwrap();
}

#[test]
fn scaffold_artifacts_are_exclusive_and_do_not_follow_symlinks() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("sentinel"), b"retained").unwrap();
    for name in ["artifacts", ".tools"] {
        for kind in ["directory", "file", "symlink", "broken-symlink"] {
            let target = root.path().join(format!("{name}-{kind}"));
            fs::create_dir(&target).unwrap();
            let collision = target.join(name);
            match kind {
                "directory" => fs::create_dir(&collision).unwrap(),
                "file" => fs::write(&collision, b"retained").unwrap(),
                "symlink" => symlink(outside.path(), &collision).unwrap(),
                _ => symlink(outside.path().join("missing"), &collision).unwrap(),
            }
            let error = materialize_scaffold_artifacts(&target).unwrap_err();
            assert!(error.contains("prior scaffold files were retained"));
            assert!(error.contains(name));
            assert!(fs::symlink_metadata(&collision).is_ok());
        }
    }
    let fresh = root.path().join("fresh");
    fs::create_dir(&fresh).unwrap();
    materialize_scaffold_artifacts(&fresh).unwrap();
    assert!(fs::symlink_metadata(fresh.join("artifacts"))
        .unwrap()
        .is_dir());
    assert!(fs::symlink_metadata(fresh.join(".tools")).unwrap().is_dir());
    let linked_root = root.path().join("linked-root");
    symlink(outside.path(), &linked_root).unwrap();
    assert!(materialize_scaffold_artifacts(&linked_root).is_err());
    assert!(!outside.path().join("artifacts").exists());
    assert!(!outside.path().join(".tools").exists());
    assert_eq!(
        fs::read(outside.path().join("sentinel")).unwrap(),
        b"retained"
    );
}

#[test]
fn selection_file_story_preserves_outside_and_failed_selection_state() {
    let _environment = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let _runtime = RuntimeWorkspaceRootGuard::clear();
    let root = home.path().join("workspace");
    fixture(&root);
    let outside = home.path().join("outside.md");
    fs::write(&outside, "outside unchanged").unwrap();
    select_workspace_root(root.display().to_string()).unwrap();
    let state_path = persisted_workspace_state_path().unwrap();
    let enriched = format!(
        "{{\"workspaceRoot\":{},\"unknown\":42}}",
        json_string(&root.display().to_string())
    );
    fs::write(&state_path, &enriched).unwrap();
    let file = create_workspace_file(
        root.display().to_string(),
        "story.md".into(),
        Some("before".into()),
    )
    .unwrap();
    write_workspace_file(file.clone(), "after".into(), Some("before".into())).unwrap();
    assert_eq!(read_workspace_file(file.clone()).unwrap(), "after");
    assert!(
        write_workspace_file(file.clone(), "stale".into(), Some("before".into()))
            .unwrap_err()
            .contains("changed since read")
    );
    assert!(
        write_workspace_file(outside.display().to_string(), "wrong".into(), None)
            .unwrap_err()
            .contains("outside workspace")
    );
    assert!(select_workspace_root(outside.display().to_string()).is_err());
    assert_eq!(fs::read_to_string(&state_path).unwrap(), enriched);
    assert_eq!(runtime_workspace_root().unwrap(), root);
    assert_eq!(fs::read_to_string(&outside).unwrap(), "outside unchanged");
    clear_workspace_selection().unwrap();
    assert!(!state_path.exists());
    assert!(runtime_workspace_root().is_none());
    select_workspace_root(root.display().to_string()).unwrap();
    assert_eq!(load_persisted_workspace_root().unwrap(), root);
    assert_eq!(read_workspace_file(file.clone()).unwrap(), "after");
    delete_workspace_entry(file).unwrap();
    assert!(!root.join("story.md").exists());
    assert_eq!(
        fs::read_to_string(root.join("README.md")).unwrap(),
        "workspace"
    );
}

#[test]
fn selection_scan_failure_retains_durable_selection_but_not_runtime() {
    let _environment = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let _runtime = RuntimeWorkspaceRootGuard::clear();
    let root = home.path().join("workspace");
    fixture(&root);
    fs::create_dir_all(root.join("epics/E0001-example/T001-invalid")).unwrap();
    assert!(select_workspace_root(root.display().to_string()).is_err());
    assert_eq!(load_persisted_workspace_root().unwrap(), root);
    assert!(runtime_workspace_root().is_none());
}

#[test]
fn scaffold_copy_failure_retains_prior_files_and_manifest_bytes_match() {
    let root = tempfile::tempdir().unwrap();
    let target = root.path().join("complete");
    copy_workspace_scaffold(&target).unwrap();
    assert!(!target.join(".agents/prompts").exists());
    assert!(!target.join(".agents/commands").exists());
    assert!(is_workspace_root(&target));
    for file in WORKSPACE_SCAFFOLD_FILES {
        assert_eq!(fs::read(target.join(file.path)).unwrap(), file.bytes);
    }
    let partial = root.path().join("partial");
    let collision = &WORKSPACE_SCAFFOLD_FILES[1];
    fs::create_dir_all(partial.join(collision.path).parent().unwrap()).unwrap();
    fs::write(partial.join(collision.path), b"preserved").unwrap();
    assert!(copy_workspace_scaffold(&partial)
        .unwrap_err()
        .contains("Refusing to overwrite"));
    assert_eq!(
        fs::read(partial.join(WORKSPACE_SCAFFOLD_FILES[0].path)).unwrap(),
        WORKSPACE_SCAFFOLD_FILES[0].bytes
    );
    assert_eq!(
        fs::read(partial.join(collision.path)).unwrap(),
        b"preserved"
    );
}

#[test]
fn scaffold_scratch_preserves_allocated_files_and_rejects_collisions() {
    let root = tempfile::tempdir().unwrap();
    let target = root.path().join("allocated tmp");
    fs::create_dir_all(target.join("scratch.noindex")).unwrap();
    fs::write(target.join("scratch.noindex/sentinel"), b"scratch retained").unwrap();
    copy_workspace_scaffold(&target).unwrap();
    let seed = target.join("scratch.noindex/.gitkeep");
    let metadata = fs::symlink_metadata(&seed).unwrap();
    assert!(metadata.is_file());
    assert_eq!(metadata.len(), 0);
    assert_eq!(
        fs::read(target.join("scratch.noindex/sentinel")).unwrap(),
        b"scratch retained"
    );
    for directory_seed in [false, true] {
        let target = root.path().join(format!("collision-{directory_seed}"));
        fs::create_dir_all(target.join("scratch.noindex")).unwrap();
        let seed = target.join("scratch.noindex/.gitkeep");
        if directory_seed {
            fs::create_dir(&seed).unwrap();
            fs::write(seed.join("sentinel"), b"directory retained").unwrap();
        } else {
            fs::write(&seed, b"file retained").unwrap();
        }
        let error = copy_workspace_scaffold(&target).unwrap_err();
        assert!(error.contains(seed.to_str().unwrap()));
        assert!(error.contains("prior scaffold files were retained"));
        for file in WORKSPACE_SCAFFOLD_FILES {
            if file.path == "scratch.noindex/.gitkeep" {
                continue;
            }
            assert_eq!(fs::read(target.join(file.path)).unwrap(), file.bytes);
        }
        let sentinel = if directory_seed {
            seed.join("sentinel")
        } else {
            seed
        };
        assert_eq!(
            fs::read(sentinel).unwrap(),
            if directory_seed {
                b"directory retained".as_slice()
            } else {
                b"file retained".as_slice()
            }
        );
        assert!(!target.join(".git").exists());
    }
    let target = root.path().join("tmp file");
    fs::create_dir(&target).unwrap();
    fs::write(target.join("scratch.noindex"), b"not a directory").unwrap();
    assert!(copy_workspace_scaffold(&target)
        .unwrap_err()
        .contains(target.join("scratch.noindex").to_str().unwrap()));
    assert_eq!(
        fs::read(target.join("scratch.noindex")).unwrap(),
        b"not a directory"
    );
}

#[cfg(unix)]
#[test]
fn scaffold_scratch_seed_preserves_collisions_and_outside_bytes() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    for link in [false, true] {
        let target = root.path().join(format!("seed-{link}"));
        fs::create_dir_all(target.join("scratch.noindex")).unwrap();
        let seed = target.join("scratch.noindex/.gitkeep");
        let outside = root.path().join(format!("outside-seed-{link}"));
        fs::write(&outside, b"outside seed retained").unwrap();
        if link {
            symlink(&outside, &seed).unwrap();
        } else {
            fs::write(&seed, b"seed retained").unwrap();
        }
        assert!(copy_workspace_scaffold(&target)
            .unwrap_err()
            .contains(seed.to_str().unwrap()));
        assert_eq!(fs::read(&outside).unwrap(), b"outside seed retained");
        if link {
            assert_eq!(fs::read_link(&seed).unwrap(), outside);
        } else {
            assert_eq!(fs::read(&seed).unwrap(), b"seed retained");
        }
    }
}

#[cfg(unix)]
#[test]
fn scaffold_scratch_never_follows_root_or_seed_symlinks() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    for root_link in [false, true] {
        for dangling in [false, true] {
            let target = root.path().join(format!("links-{root_link}-{dangling}"));
            fs::create_dir_all(&target).unwrap();
            let outside = root.path().join(format!("outside-{root_link}-{dangling}"));
            if !dangling {
                if root_link {
                    fs::create_dir(&outside).unwrap();
                    fs::write(outside.join("sentinel"), b"outside retained").unwrap();
                } else {
                    fs::write(&outside, b"outside retained").unwrap();
                }
            }
            let link = if root_link {
                target.join("scratch.noindex")
            } else {
                fs::create_dir(target.join("scratch.noindex")).unwrap();
                target.join("scratch.noindex/.gitkeep")
            };
            symlink(&outside, &link).unwrap();
            let error = copy_workspace_scaffold(&target).unwrap_err();
            assert!(error.contains(link.to_str().unwrap()));
            assert_eq!(fs::read_link(&link).unwrap(), outside);
            if dangling {
                assert!(!outside.exists());
            } else if root_link {
                assert_eq!(
                    fs::read(outside.join("sentinel")).unwrap(),
                    b"outside retained"
                );
                assert!(!outside.join(".gitkeep").exists());
            } else {
                assert_eq!(fs::read(&outside).unwrap(), b"outside retained");
            }
            for file in WORKSPACE_SCAFFOLD_FILES {
                if file.path == "scratch.noindex/.gitkeep" {
                    continue;
                }
                assert_eq!(fs::read(target.join(file.path)).unwrap(), file.bytes);
            }
            assert!(!target.join(".git").exists());
        }
    }
}

#[test]
fn scaffold_rejected_creation_preserves_target_and_selection() {
    let _environment = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let selected = home.path().join("selected");
    fixture(&selected);
    let _runtime = RuntimeWorkspaceRootGuard::clear();
    select_workspace_root(selected.display().to_string()).unwrap();
    let selection = fs::read(persisted_workspace_state_path().unwrap()).unwrap();
    let target = home.path().join("unconfirmed");
    assert!(
        create_workspace_scaffold(target.display().to_string(), false)
            .err()
            .unwrap()
            .contains("explicit confirmation")
    );
    assert!(!target.exists());
    let target = home.path().join("nonempty");
    fs::create_dir(&target).unwrap();
    fs::write(target.join("sentinel"), b"untouched").unwrap();
    assert!(
        create_workspace_scaffold(target.display().to_string(), true)
            .err()
            .unwrap()
            .contains("not empty")
    );
    assert_eq!(fs::read(target.join("sentinel")).unwrap(), b"untouched");
    assert!(!target.join("scratch.noindex").exists());
    assert_eq!(
        fs::read(persisted_workspace_state_path().unwrap()).unwrap(),
        selection
    );
    assert_eq!(runtime_workspace_root().unwrap(), selected);
}

#[test]
fn prompt_connected_read_ignores_missing_colliding_and_hostile_legacy_files() {
    let _environment = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let root = home.path().join("workspace");
    fixture(&root);
    let read = crate::prompt_template_ops::read_bundled_prompt_template;
    let _runtime = RuntimeWorkspaceRootGuard::clear();
    let baseline = read("guided-create-task".into()).unwrap().content;
    assert!(read("../unknown".into())
        .err()
        .unwrap()
        .contains("Unknown Pivan"));
    let _selected = RuntimeWorkspaceRootGuard::set(&root);
    assert_eq!(read("guided-create-task".into()).unwrap().content, baseline);
    assert!(!root.join(".agents/prompts").exists());
    let path = root.join(".agents/prompts/guided-create-task.md");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let custom = root.join(".agents/prompts/custom.md");
    fs::write(&custom, "custom preserved").unwrap();
    for bytes in [
        b"legacy override".to_vec(),
        vec![b'a'; 256 * 1024 + 1],
        vec![0xff],
    ] {
        fs::write(&path, &bytes).unwrap();
        assert_eq!(read("guided-create-task".into()).unwrap().content, baseline);
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
    assert!(is_workspace_root(&root));
    assert_eq!(fs::read_to_string(custom).unwrap(), "custom preserved");
    #[cfg(unix)]
    {
        fs::remove_file(&path).unwrap();
        let outside = home.path().join("secret");
        fs::write(&outside, "untouched").unwrap();
        std::os::unix::fs::symlink(&outside, &path).unwrap();
        assert_eq!(read("guided-create-task".into()).unwrap().content, baseline);
        assert_eq!(fs::read_link(&path).unwrap(), outside);
        assert_eq!(fs::read_to_string(&outside).unwrap(), "untouched");
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(home.path().join("missing"), &path).unwrap();
        assert_eq!(read("guided-create-task".into()).unwrap().content, baseline);
        assert!(fs::symlink_metadata(&path)
            .unwrap()
            .file_type()
            .is_symlink());
    }
}

#[test]
fn clone_executes_real_git_against_only_local_fixture_and_retains_failure_state() {
    let _environment = crate::test_support::env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = crate::test_support::HomeGuard::set(home.path());
    let _runtime = RuntimeWorkspaceRootGuard::clear();
    let source = home.path().join("source");
    fixture(&source);
    fs::write(source.join("epics/.keep"), "").unwrap();
    fs::write(source.join(".agents/skills/.keep"), "").unwrap();
    initialize_local_git(&source).unwrap();
    let remote = "https://fixture.invalid/workspace.git";
    let key = format!("url.{}.insteadOf", source.display());
    let _config_count = crate::test_support::EnvVarGuard::set("GIT_CONFIG_COUNT", "1");
    let _config_key = crate::test_support::EnvVarGuard::set("GIT_CONFIG_KEY_0", key);
    let _config_value = crate::test_support::EnvVarGuard::set("GIT_CONFIG_VALUE_0", remote);
    let target = home.path().join("clone");
    let result = clone_workspace(target.display().to_string(), Some(remote.into()), true).unwrap();
    assert!(result.selected);
    assert_eq!(fs::read(target.join("README.md")).unwrap(), b"workspace");
    assert_eq!(load_persisted_workspace_root().unwrap(), target);
    assert!(clone_workspace(target.display().to_string(), Some(remote.into()), true).is_err());
    let selected_bytes = fs::read(persisted_workspace_state_path().unwrap()).unwrap();
    let _missing_source = crate::test_support::EnvVarGuard::set(
        "GIT_CONFIG_KEY_0",
        format!("url.{}.insteadOf", home.path().join("absent").display()),
    );
    let failed_target = home.path().join("failed-clone");
    let error = clone_workspace(
        failed_target.display().to_string(),
        Some(remote.into()),
        true,
    )
    .err()
    .unwrap();
    assert!(error.contains("git clone failed"));
    assert!(error.contains("cloned files, if any, were retained for review"));
    assert!(
        !failed_target.exists(),
        "Git's baseline failure creates no destination for a missing local source"
    );
    assert_eq!(
        fs::read(persisted_workspace_state_path().unwrap()).unwrap(),
        selected_bytes
    );
    assert_eq!(runtime_workspace_root().unwrap(), target);
    assert_eq!(fs::read(source.join("README.md")).unwrap(), b"workspace");
}
