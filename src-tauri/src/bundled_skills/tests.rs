use super::*;

#[test]
fn complete_baseline_is_readable_repeatable_and_content_preserving() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    assert_eq!(root, materialize(support.path()).unwrap());
    assert_eq!(
        ASSETS
            .iter()
            .filter(|(p, _)| p.ends_with("SKILL.md"))
            .count(),
        12
    );
    assert!(root.join(".agents/skills/task/task-state.md").is_file());
    let execution = root.join(".agents/skills/task/task-execution.md");
    assert_eq!(
        preview_path(support.path(), &execution),
        Some(execution.canonicalize().unwrap())
    );
    let schema = root.join(".agents/skills/epic/repo-catalog-schema.md");
    assert_eq!(
        preview_path(support.path(), &schema),
        Some(schema.canonicalize().unwrap())
    );
    assert_eq!(
        fs::read(root.join(".agents/skills/task/kanban-stages.md")).unwrap(),
        ASSETS
            .iter()
            .find(|(path, _)| *path == ".agents/skills/task/kanban-stages.md")
            .unwrap()
            .1
    );
    let smoke = root.join(".agents/skills/smoke-testing/SKILL.md");
    assert_eq!(
        preview_path(support.path(), &smoke),
        Some(smoke.canonicalize().unwrap())
    );
    let ci = root.join(".agents/skills/ci-design/SKILL.md");
    assert_eq!(
        preview_path(support.path(), &ci),
        Some(ci.canonicalize().unwrap())
    );
    let documentation = root.join(".agents/skills/documentation/SKILL.md");
    assert_eq!(
        preview_path(support.path(), &documentation),
        Some(documentation.canonicalize().unwrap())
    );
    let ui = root.join(".agents/skills/ui-design/SKILL.md");
    assert_eq!(
        preview_path(support.path(), &ui),
        Some(ui.canonicalize().unwrap())
    );
    let judgment = root.join(".agents/skills/pragmatic-engineering/SKILL.md");
    assert_eq!(
        preview_path(support.path(), &judgment),
        Some(judgment.canonicalize().unwrap())
    );
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("package.json")).unwrap()).unwrap();
    assert_eq!(manifest["pi"]["extensions"], serde_json::json!([]));
    assert_eq!(manifest["pi"]["themes"], serde_json::json!([]));
    assert_eq!(manifest["pi"]["prompts"], serde_json::json!([]));
    assert!(!root.join("prompts").exists());
    assert_eq!(
        manifest["pi"]["skills"],
        serde_json::json!(["./.agents/skills"])
    );
}

#[test]
fn startup_guidance_matches_three_full_advertised_files_in_order() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let section = startup_task_guidance(&root).unwrap();
    let mut files = section.split("\n### Bundled file: ");
    assert!(files
        .next()
        .unwrap()
        .starts_with("## Pivan shared task guidance\n"));
    for name in ["SKILL.md", "task-state.md", "kanban-stages.md"] {
        let (path, body) = files.next().unwrap().split_once("\n\n").unwrap();
        let expected = root.join(".agents/skills/task").join(name);
        assert_eq!(Path::new(path), expected);
        assert_eq!(
            body.strip_suffix('\n').unwrap(),
            fs::read_to_string(expected).unwrap()
        );
    }
    assert!(files.next().is_none());
    assert_eq!(
        startup_task_guidance(&materialize(support.path()).unwrap()),
        Some(section)
    );
}

#[test]
fn materialized_context_carries_guided_routing_once_on_creation_and_reuse() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let prompt = root.join("pivan-skill-context.txt");
    let initial = fs::read_to_string(&prompt).unwrap();
    assert_eq!(initial.matches(GUI_CREATION_ROUTING).count(), 1);
    assert!(!initial.contains("CLI-orientation"));
    assert!(!initial.contains("pivan-harness --help"));
    for legacy in ["rh-epic", "rh-gh-git", "rh-resolve-conflicts", "rh-task"] {
        assert!(!initial.contains(legacy));
    }
    assert!(initial.contains(&root.join(".agents/skills").display().to_string()));
    assert!(GUI_CREATION_ROUTING.contains("task-create-session --input"));
    assert!(initial.contains("Before delegating, run `pivan-harness task-create-session --questionnaire` with `--omit` for each already stated launch choice"));
    assert!(
        initial.contains("wait for answers, then pass the latest choices as `--help` describes")
    );
    assert!(GUI_CREATION_ROUTING.contains("include a proposed slug when possible"));
    assert!(GUI_CREATION_ROUTING.contains("detailed request in `idea`"));
    assert!(GUI_CREATION_ROUTING.contains("in `brief` for the Cockpit"));
    assert!(GUI_CREATION_ROUTING.contains("explicit operator instruction"));
    assert!(GUI_CREATION_ROUTING.contains("friction sweeps"));
    assert!(GUI_CREATION_ROUTING.contains("dedicated guided Create session"));
    assert_eq!(initial, context(&root));
    assert_eq!(materialize(support.path()).unwrap(), root);
    assert_eq!(fs::read_to_string(prompt).unwrap(), initial);
}

#[test]
fn compiled_inventory_covers_every_source_asset() {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("harness-skills");
    let mut actual = BTreeSet::new();
    asset_paths(&source, &source, &mut actual).unwrap();
    let expected = ASSETS.iter().map(|(path, _)| path.to_string()).collect();
    assert_eq!(actual, expected);
    for (path, bytes) in ASSETS {
        assert_eq!(fs::read(source.join(path)).unwrap(), *bytes);
    }
}

#[test]
fn editor_preview_is_finite_regular_markdown_only() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let helper = root.join(".agents/skills/task/task-state.md");
    assert_eq!(
        preview_path(support.path(), &helper),
        Some(helper.canonicalize().unwrap())
    );
    assert!(preview_path(support.path(), &root.join("package.json")).is_none());
    assert!(preview_path(support.path(), &root.join(".agents/skills/task")).is_none());
    assert!(preview_path(
        support.path(),
        &root.join(".agents/skills/task/../task/SKILL.md")
    )
    .is_none());
    let outside = tempfile::NamedTempFile::new().unwrap();
    assert!(preview_path(support.path(), outside.path()).is_none());
    #[cfg(unix)]
    {
        fs::remove_file(&helper).unwrap();
        std::os::unix::fs::symlink(outside.path(), &helper).unwrap();
        assert!(preview_path(support.path(), &helper).is_none());
    }
}

#[test]
fn missing_or_changed_generation_fails_without_overwrite() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let skill = root.join(".agents/skills/task/SKILL.md");
    fs::write(&skill, "custom bytes").unwrap();
    assert!(materialize(support.path())
        .unwrap_err()
        .contains("changed bundled asset"));
    assert_eq!(fs::read_to_string(&skill).unwrap(), "custom bytes");
    fs::remove_file(&skill).unwrap();
    assert!(materialize(support.path()).is_err());
}

#[test]
fn additive_asset_damage_is_rejected_without_repairing_bytes() {
    for relative in [
        "smoke-testing/SKILL.md",
        "pragmatic-engineering/SKILL.md",
        "ci-design/SKILL.md",
        "documentation/SKILL.md",
        "task/task-execution.md",
        "ui-design/SKILL.md",
        "task/task-create.md",
    ] {
        for damage in ["changed", "missing", "symlink"] {
            let support = tempfile::tempdir().unwrap();
            let root = materialize(support.path()).unwrap();
            let skill = root.join(".agents/skills").join(relative);
            if damage == "changed" {
                fs::write(&skill, "retained damaged bytes").unwrap();
            } else {
                fs::remove_file(&skill).unwrap();
                #[cfg(unix)]
                if damage == "symlink" {
                    std::os::unix::fs::symlink(root.join("package.json"), &skill).unwrap();
                }
            }
            assert!(materialize(support.path()).is_err());
            if damage == "changed" {
                assert_eq!(
                    fs::read_to_string(&skill).unwrap(),
                    "retained damaged bytes"
                );
            }
        }
    }
}

#[test]
fn prompt_inventory_rejects_damage_without_mutating_retained_generations() {
    for relative in ["prompts/rh-hygiene.md", "prompts/unexpected.md"] {
        let support = tempfile::tempdir().unwrap();
        let retained = support
            .path()
            .join("harness-skills/retained-generation/prompts");
        fs::create_dir_all(&retained).unwrap();
        fs::write(retained.join("rh-hygiene.md"), "retained session bytes").unwrap();
        let root = materialize(support.path()).unwrap();
        let prompt = root.join(relative);
        fs::create_dir_all(prompt.parent().unwrap()).unwrap();
        fs::write(&prompt, "custom bytes").unwrap();
        assert!(materialize(support.path()).is_err());
        assert_eq!(fs::read_to_string(&prompt).unwrap(), "custom bytes");
        assert_eq!(
            fs::read_to_string(retained.join("rh-hygiene.md")).unwrap(),
            "retained session bytes"
        );
        fs::remove_file(&prompt).unwrap();
        if relative == "prompts/rh-hygiene.md" {
            assert!(materialize(support.path()).is_err());
            #[cfg(unix)]
            {
                std::os::unix::fs::symlink(retained.join("rh-hygiene.md"), &prompt).unwrap();
                assert!(materialize(support.path()).is_err());
            }
        }
    }
}

#[test]
fn concurrent_sessions_share_one_complete_generation() {
    let support = tempfile::tempdir().unwrap();
    let threads: Vec<_> = (0..4)
        .map(|_| {
            let path = support.path().to_path_buf();
            std::thread::spawn(move || materialize(&path).unwrap())
        })
        .collect();
    let roots: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
    assert!(roots.iter().all(|root| root == &roots[0]));
    validate(&roots[0]).unwrap();
}

#[test]
fn unexpected_skill_cannot_enter_authoritative_discovery() {
    let support = tempfile::tempdir().unwrap();
    let root = materialize(support.path()).unwrap();
    let unexpected = root.join(".agents/skills/unexpected.md");
    fs::write(
        &unexpected,
        "---\nname: unexpected\ndescription: Must not load\n---\n",
    )
    .unwrap();
    assert!(materialize(support.path())
        .unwrap_err()
        .contains("unexpected bundled asset inventory"));
    assert!(unexpected.exists());
}

#[test]
fn interrupted_staging_is_not_selected() {
    let support = tempfile::tempdir().unwrap();
    fs::create_dir_all(support.path().join("harness-skills/.preparing-interrupted")).unwrap();
    let root = materialize(support.path()).unwrap();
    assert!(root.join("package.json").is_file());
    assert!(!root.ends_with(".preparing-interrupted"));
}

#[cfg(unix)]
#[test]
fn symlinked_cache_or_helpers_are_rejected() {
    let support = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(outside.path(), support.path().join("harness-skills")).unwrap();
    assert!(materialize(support.path())
        .unwrap_err()
        .contains("not a symlink"));
    fs::remove_file(support.path().join("harness-skills")).unwrap();
    let root = materialize(support.path()).unwrap();
    let helper = root.join(".agents/skills/task/task-state.md");
    fs::remove_file(&helper).unwrap();
    std::os::unix::fs::symlink(outside.path(), &helper).unwrap();
    assert!(materialize(support.path()).is_err());
}
