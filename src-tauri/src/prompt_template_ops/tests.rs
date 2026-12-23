use super::*;
use pivan_domain::workspace::files::prompt_relative_path;

#[test]
fn browser_corpus_is_complete_exact_and_finite_without_a_session() {
    let assets = list_built_in_assets();
    let keys: std::collections::BTreeSet<_> = assets.iter().map(|asset| &asset.key).collect();
    assert_eq!(keys.len(), assets.len());
    assert_eq!(
        assets.len(),
        crate::bundled_skills::browser_assets().count() + BUILT_IN_PROMPTS.len()
    );
    for asset in assets {
        let read = read_built_in_asset(asset.key.clone()).unwrap();
        assert_eq!(read.asset, asset);
        let path = if asset.category == "skill" {
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("harness-skills/.agents/skills")
                .join(&asset.relative_path)
        } else {
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("harness-prompts")
                .join(&asset.relative_path)
        };
        assert_eq!(read.content.as_bytes(), std::fs::read(path).unwrap());
    }
    for name in ["epic", "gh-git", "resolve-conflicts", "task"] {
        let key = format!("pivan-bundled://harness-skills/.agents/skills/{name}/SKILL.md");
        let read = read_built_in_asset(key).unwrap();
        assert!(read.content.starts_with(&format!("---\nname: {name}\n")));
        assert!(read_built_in_asset(format!(
            "pivan-bundled://harness-skills/.agents/skills/rh-{name}/SKILL.md"
        ))
        .is_err());
    }
    for key in [
        "",
        "../task/SKILL.md",
        "/etc/passwd",
        "pivan-bundled://harness-skills/package.json",
        "pivan-bundled://harness-skills/pivan-skill-context.txt",
        "pivan-bundled://harness-prompts/../kanban-dispatcher.md",
        "pivan-bundled://harness-prompts/missing.md",
        "pivan-bundled:\\harness-prompts\\kanban-dispatcher.md",
    ] {
        assert!(read_built_in_asset(key.into()).is_err(), "{key}");
    }
    let dispatcher =
        read_built_in_asset("pivan-bundled://harness-prompts/kanban-dispatcher.md".into()).unwrap();
    assert!(dispatcher.content.contains("{{"));
}

#[test]
fn complete_fixed_corpus_has_truthful_identity_and_exact_compiled_bytes() {
    let asset_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("harness-prompts");
    let mut expected = Vec::new();
    for (relative, text) in BUILT_IN_PROMPTS {
        let filename = relative.strip_prefix("harness-prompts/").unwrap();
        let id = filename.strip_suffix(".md").unwrap();
        assert_eq!(prompt_relative_path(id), Some(*relative));
        expected.push(filename.to_string());
        let template = read_bundled_prompt_template(id.into()).unwrap();
        assert_eq!(template.id, id);
        assert_eq!(template.relative_path, *relative);
        assert_eq!(template.path, format!("pivan-bundled://{relative}"));
        assert_eq!(template.content, *text);
        assert_eq!(
            template.content,
            std::fs::read_to_string(asset_root.join(filename)).unwrap()
        );
        assert!(!text.trim().is_empty());
        assert!(text.len() <= 256 * 1024);
    }
    expected.sort();
    let mut actual: Vec<_> = std::fs::read_dir(asset_root)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    actual.sort();
    assert_eq!(actual, expected);
    assert_eq!(expected.len(), 18);
    assert_eq!(prompt_relative_path("artifact-backup-setup"), None);
    assert!(read_bundled_prompt_template("artifact-backup-setup".into()).is_err());
    assert!(NativePromptRead
        .bundled_content("harness-prompts/artifact-backup-setup.md")
        .is_err());
    assert!(read_bundled_prompt_template("../../escape".into()).is_err());
    assert!(NativePromptRead
        .bundled_content("harness-prompts/missing.md")
        .is_err());
}
