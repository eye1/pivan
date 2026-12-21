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
    let committed_workspace = workspace_history
        .first()
        .is_some_and(|head| head == workspace);
    let committed_template = source_history.first().is_some_and(|head| head == embedded);
    if !committed_workspace || !committed_template {
        return Direction::Unclear;
    }
    let workspace_used_template = explains_change(workspace_history, source_history);
    let template_used_workspace = explains_change(source_history, workspace_history);
    match (workspace_used_template, template_used_workspace) {
        (true, false) => Direction::Patch,
        (false, true) => Direction::Restore,
        _ => Direction::Unclear,
    }
}

fn explains_change(changed: &[Vec<u8>], unchanged: &[Vec<u8>]) -> bool {
    let shared = changed[1..].iter().position(|blob| blob == &unchanged[0]);
    shared.is_some_and(|offset| {
        !changed[..=offset]
            .iter()
            .any(|blob| unchanged[1..].contains(blob))
    })
}

#[cfg(test)]
mod tests;
