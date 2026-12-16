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
    let [_, git, worktrees, _] = parts.as_slice() else {
        return None;
    };
    if git.as_os_str() != ".git"
        || worktrees.as_os_str() != "worktrees"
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
        let Some([device, inode, kind, birth]) = value.as_array().map(Vec::as_slice) else {
            return false;
        };
        device.as_u64().is_some()
            && inode.as_u64() == Some(node.inode)
            && kind.as_u64() == Some(libc::S_IFDIR as u64)
            && match node.birth {
                Some([s, ns]) => birth
                    .as_f64()
                    .is_some_and(|n| (n - (s as f64 + ns as f64 / 1e9)).abs() < 0.00001),
                None => birth.is_null(),
            }
    };
    let field = |key: &str| data.get(key).unwrap_or(&serde_json::Value::Null);
    if field("schemaVersion") != 1
        || field("exclusive") != true
        || field("workspace").as_str() != workspace.to_str()
        || !matches(field("identity"), desc.identity)
        || !matches(field("registration"), registration_node)
        || !matches(
            field("workspaceIdentity"),
            Node::file(&pin(workspace).ok()?).ok()?,
        )
    {
        return None;
    }
    let task = Path::new(field("task").as_str()?);
    let components: Vec<_> = task.components().collect();
    let [epics, _, _] = components.as_slice() else {
        return None;
    };
    if epics.as_os_str() != "epics"
        || components
            .iter()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return None;
    }
    let task = workspace.join(task);
    if !matches(field("taskIdentity"), Node::file(&pin(&task).ok()?).ok()?) {
        return None;
    }
    Some(task)
}
