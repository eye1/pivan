use super::super::{pin, read_small, Descriptor, Node};
use std::path::{Component, Path, PathBuf};

pub(in super::super) fn worktree_task(
    desc: &Descriptor,
    workspace: &Path,
    repos: &Path,
) -> Option<PathBuf> {
    let pointer = read_small(&desc.path.join(".git"), 4096)?;
    let admin = PathBuf::from(pointer.trim().strip_prefix("gitdir: ")?);
    let relative = admin.strip_prefix(repos).ok()?;
    let parts: Vec<_> = relative.components().collect();
    if parts.len() != 4
        || parts[1].as_os_str() != ".git"
        || parts[2].as_os_str() != "worktrees"
        || parts.iter().any(|p| !matches!(p, Component::Normal(_)))
    {
        return None;
    }
    let registration = pin(&admin).ok()?;
    let registration_node = Node::file(&registration).ok()?;
    let back = read_small(&admin.join("gitdir"), 4096)?;
    if Path::new(back.trim()) != desc.path.join(".git") {
        return None;
    }
    let receipt = read_small(&admin.join("pivan-task-owner-v1.json"), 32 * 1024)?;
    let data: serde_json::Value = serde_json::from_str(&receipt).ok()?;
    let matches = |value: &serde_json::Value, node: Node| {
        let Some(v) = value.as_array() else {
            return false;
        };
        v.len() == 4
            && v[0].as_u64().is_some()
            && v[1].as_u64() == Some(node.inode)
            && v[2].as_u64() == Some(libc::S_IFDIR as u64)
            && match node.birth {
                Some([s, ns]) => v[3]
                    .as_f64()
                    .is_some_and(|n| (n - (s as f64 + ns as f64 / 1e9)).abs() < 0.00001),
                None => v[3].is_null(),
            }
    };
    if data["schemaVersion"] != 1
        || data["exclusive"] != true
        || data["workspace"].as_str() != workspace.to_str()
        || !matches(&data["identity"], desc.identity)
        || !matches(&data["registration"], registration_node)
        || !matches(
            &data["workspaceIdentity"],
            Node::file(&pin(workspace).ok()?).ok()?,
        )
    {
        return None;
    }
    let task = Path::new(data["task"].as_str()?);
    let components: Vec<_> = task.components().collect();
    if components.len() != 3
        || components[0].as_os_str() != "epics"
        || components
            .iter()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let task = workspace.join(task);
    if !matches(&data["taskIdentity"], Node::file(&pin(&task).ok()?).ok()?) {
        return None;
    }
    Some(task)
}
