use pivan_domain::workspace::dropped_entries::{DropOutcome, DropResult, DroppedEntry, Resolution};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
use std::path::{Component, Path, PathBuf};

const TARGET_REFUSAL: &str = "Drop files into Scratch or Artifacts.";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    Directory,
    File,
    Symlink,
    Unsupported,
}

#[derive(Clone, Copy)]
pub struct Entry {
    pub kind: EntryKind,
    pub device: u64,
    pub inode: u64,
}

#[derive(Debug)]
pub enum MoveError {
    CrossDevice,
    Failed(String),
}

pub trait Transfer {
    fn canonical_path(&self, path: &Path) -> Result<PathBuf, String>;
    fn entry(&self, path: &Path) -> Result<Option<Entry>, String>;
    fn move_exclusive(&self, source: &Path, destination: &Path) -> Result<(), MoveError>;
    fn copy_exclusive(&self, source: &Path, destination: &Path) -> Result<(), String>;
    fn trash(&self, path: &Path) -> Result<(), String>;
}

pub fn import(
    io: &impl Transfer,
    workspace: &Path,
    target: &Path,
    sources: &[DroppedEntry],
) -> Result<Vec<DropResult>, String> {
    if !target.is_absolute() || target.components().any(|part| part == Component::ParentDir) {
        return Err(TARGET_REFUSAL.into());
    }
    let workspace = io.canonical_path(workspace)?;
    let (target, original) = eligible_target(io, &workspace, target)?;
    Ok(sources
        .iter()
        .map(|item| {
            let result = eligible_target(io, &workspace, &target).and_then(|(current, entry)| {
                if current != target || !same_entry(entry, original) {
                    return Err("The drop folder changed.".into());
                }
                transfer_one(io, &workspace, &target, entry, item)
            });
            DropResult {
                source: item.source.clone(),
                outcome: result.unwrap_or_else(|reason| DropOutcome::Failed { reason }),
            }
        })
        .collect())
}

fn eligible_target(
    io: &impl Transfer,
    workspace: &Path,
    target: &Path,
) -> Result<(PathBuf, Entry), String> {
    let target = io
        .canonical_path(target)
        .map_err(|error| format!("Drop folder unavailable: {error}"))?;
    if !in_drop_roots(workspace, &target) {
        return Err(TARGET_REFUSAL.into());
    }
    let entry = io
        .entry(&target)?
        .filter(|entry| entry.kind == EntryKind::Directory)
        .ok_or("Drop target is not a folder.")?;
    Ok((target, entry))
}

fn in_drop_roots(workspace: &Path, path: &Path) -> bool {
    path.starts_with(workspace.join(WORKSPACE_SCRATCH_DIR))
        || path.starts_with(workspace.join("artifacts"))
}

fn transfer_one(
    io: &impl Transfer,
    workspace: &Path,
    target: &Path,
    target_entry: Entry,
    item: &DroppedEntry,
) -> Result<DropOutcome, String> {
    if matches!(item.resolution, Some(Resolution::Skip)) {
        return Ok(DropOutcome::Skipped);
    }
    let requested = Path::new(&item.source);
    if !requested.is_absolute() {
        return Err("Expected an absolute path to a file or folder.".into());
    }
    let name = requested
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("This item has no file name.")?;
    let parent = io.canonical_path(
        requested
            .parent()
            .ok_or("This item has no parent folder.")?,
    )?;
    let source = parent.join(name);
    let entry = io.entry(&source)?.ok_or("The source no longer exists.")?;
    if entry.kind == EntryKind::Unsupported {
        return Err("This kind of file cannot be transferred.".into());
    }
    if entry.kind == EntryKind::Directory && at_or_below(io, target, entry)? {
        return Err("A folder can't be dropped into itself.".into());
    }
    if io
        .entry(&parent)?
        .is_some_and(|entry| same_entry(entry, target_entry))
    {
        return Ok(DropOutcome::Skipped);
    }
    let same_device = entry.device == target_entry.device;
    if same_device && source.starts_with(workspace) && !in_drop_roots(workspace, &parent) {
        return Err(
            "Moving this item would change the workspace outside Scratch and Artifacts.".into(),
        );
    }
    let mut destination = target.join(name);
    if let Some(existing) = io.entry(&destination)? {
        match item.resolution {
            None => {
                return Ok(DropOutcome::Conflict {
                    destination: display(&destination),
                })
            }
            Some(Resolution::KeepBoth) => {
                destination = keep_both(io, target, name, entry.kind == EntryKind::Directory)?;
            }
            Some(Resolution::Replace) => {
                if existing.kind == EntryKind::Directory && at_or_below(io, &parent, existing)? {
                    return Err("Can't replace a folder that contains the source item.".into());
                }
                io.trash(&destination).map_err(|error| {
                    format!("Couldn't move the existing item to the Trash: {error}")
                })?;
            }
            Some(Resolution::Skip) => return Ok(DropOutcome::Skipped),
        }
    }
    if same_device {
        match io.move_exclusive(&source, &destination) {
            Ok(()) => {
                return Ok(DropOutcome::Moved {
                    destination: display(&destination),
                })
            }
            Err(MoveError::CrossDevice) => {}
            Err(MoveError::Failed(error)) => return Err(error),
        }
    }
    io.copy_exclusive(&source, &destination)?;
    Ok(DropOutcome::Copied {
        destination: display(&destination),
    })
}

fn at_or_below(io: &impl Transfer, path: &Path, directory: Entry) -> Result<bool, String> {
    for ancestor in path.ancestors() {
        if io
            .entry(ancestor)?
            .is_some_and(|entry| same_entry(entry, directory))
        {
            return Ok(true);
        }
    }
    Ok(false)
}

fn same_entry(left: Entry, right: Entry) -> bool {
    (left.device, left.inode) == (right.device, right.inode)
}

fn keep_both(
    io: &impl Transfer,
    target: &Path,
    name: &str,
    directory: bool,
) -> Result<PathBuf, String> {
    let path = Path::new(name);
    let (stem, extension) = if directory {
        (name, None)
    } else {
        (
            path.file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or(name),
            path.extension().and_then(|extension| extension.to_str()),
        )
    };
    for number in 2..=u32::MAX {
        let mut candidate = format!("{stem} {number}");
        if let Some(extension) = extension {
            candidate.push('.');
            candidate.push_str(extension);
        }
        let candidate = target.join(candidate);
        if io.entry(&candidate)?.is_none() {
            return Ok(candidate);
        }
    }
    Err("No free name for this item.".into())
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}
