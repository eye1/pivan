use super::{open_verified, same_metadata, Tree};
use crate::bundled_skills::{digest_asset_header, generation_digest, CONTEXT_FILE, DIGEST_ROOT};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

pub(super) fn owned(parent: &File, path: &Path, name: &str, tree: &Tree) -> Result<(), String> {
    let directory = open_verified(
        parent,
        path.file_name().ok_or("missing generation name")?,
        tree,
    )?;
    let (context_name, context_tree) = tree
        .children
        .iter()
        .find(|(name, tree)| name == CONTEXT_FILE && tree.metadata.is_file())
        .ok_or("missing regular skill context")?;
    let mut context = String::new();
    let mut file = open_verified(&directory, context_name, context_tree)?;
    file.by_ref()
        .take(context_tree.metadata.len().saturating_add(1))
        .read_to_string(&mut context)
        .map_err(|e| format!("cannot read skill context: {e}"))?;
    if context.len() as u64 != context_tree.metadata.len()
        || !same_metadata(
            &file.metadata().map_err(|e| e.to_string())?,
            &context_tree.metadata,
        )
    {
        return Err("skill context changed during ownership verification".into());
    }
    let skills = path.join(".agents/skills").display().to_string();
    if !context.contains(&skills) {
        return Err("retained context does not identify this package path".into());
    }
    let normalized = context.replace(&skills, &format!("{DIGEST_ROOT}/.agents/skills"));
    let mut digest = generation_digest(&normalized);
    hash_assets(&directory, tree, "", &mut digest)?;
    if !format!("{:x}", digest.finalize()).starts_with(name) {
        return Err("retained bytes do not match the generation digest".into());
    }
    Ok(())
}

fn hash_assets(
    directory: &File,
    tree: &Tree,
    prefix: &str,
    digest: &mut Sha256,
) -> Result<(), String> {
    let mut children = tree
        .children
        .iter()
        .map(|(name, child)| {
            let segment = name
                .to_str()
                .filter(|name| !name.contains('\\'))
                .ok_or("invalid skill asset path")?;
            let suffix = if child.metadata.is_dir() { "/" } else { "" };
            Ok((format!("{prefix}{segment}{suffix}"), name, child))
        })
        .collect::<Result<Vec<_>, String>>()?;
    children.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    for (relative, name, child) in children {
        if relative == CONTEXT_FILE {
            continue;
        }
        let result = (|| {
            let mut file = open_verified(directory, name, child)?;
            if child.metadata.is_dir() {
                return hash_assets(&file, child, &relative, digest);
            }
            let len = child.metadata.len();
            digest_asset_header(digest, &relative, len);
            let copied = io::copy(&mut file.by_ref().take(len.saturating_add(1)), digest)
                .map_err(|e| e.to_string())?;
            if copied != len
                || !same_metadata(
                    &file.metadata().map_err(|e| e.to_string())?,
                    &child.metadata,
                )
            {
                return Err("skill asset changed during ownership verification".into());
            }
            Ok(())
        })();
        result.map_err(|e| format!("{relative}: {e}"))?;
    }
    Ok(())
}
