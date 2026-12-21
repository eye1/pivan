#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Restore,
    Patch,
    Unclear,
}

pub fn direction(
    workspace: Option<&[u8]>,
    embedded: &[u8],
    workspace_history: &[Vec<u8>],
    source_history: &[Vec<u8>],
) -> Direction {
    let Some(workspace) = workspace else {
        return Direction::Restore;
    };
    if workspace == embedded {
        return Direction::Unclear;
    }
    let Some((workspace_head, workspace_past)) = workspace_history.split_first() else {
        return Direction::Unclear;
    };
    let Some((source_head, source_past)) = source_history.split_first() else {
        return Direction::Unclear;
    };
    if workspace_head != workspace || source_head != embedded {
        return Direction::Unclear;
    }
    let workspace_used_template = explains_change(workspace_history, source_head, source_past);
    let template_used_workspace = explains_change(source_history, workspace_head, workspace_past);
    match (workspace_used_template, template_used_workspace) {
        (true, false) => Direction::Patch,
        (false, true) => Direction::Restore,
        _ => Direction::Unclear,
    }
}

fn explains_change(changed: &[Vec<u8>], unchanged_head: &[u8], unchanged_past: &[Vec<u8>]) -> bool {
    let shared = changed.iter().position(|blob| blob == unchanged_head);
    shared.is_some_and(|position| {
        !changed
            .iter()
            .take(position)
            .any(|blob| unchanged_past.contains(blob))
    })
}

#[cfg(test)]
mod tests;
