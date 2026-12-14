use super::*;
use pivan_domain::workspace::dropped_entries::{DropOutcome, Resolution};
use std::cell::RefCell;

#[derive(Default)]
struct FixtureTransfer {
    cross_device_source: Option<PathBuf>,
    report_exdev: bool,
    fail_trash: bool,
    trashed: RefCell<Vec<PathBuf>>,
}

impl Transfer for FixtureTransfer {
    fn canonical_path(&self, path: &Path) -> Result<PathBuf, String> {
        NativeTransfer.canonical_path(path)
    }

    fn entry(&self, path: &Path) -> Result<Option<Entry>, String> {
        Ok(NativeTransfer.entry(path)?.map(|mut entry| {
            if self.cross_device_source.as_deref() == Some(path) {
                entry.device ^= 1;
            }
            entry
        }))
    }

    fn move_exclusive(&self, source: &Path, destination: &Path) -> Result<(), MoveError> {
        if self.report_exdev {
            Err(MoveError::CrossDevice)
        } else {
            NativeTransfer.move_exclusive(source, destination)
        }
    }

    fn copy_exclusive(&self, source: &Path, destination: &Path) -> Result<(), String> {
        NativeTransfer.copy_exclusive(source, destination)
    }

    fn trash(&self, path: &Path) -> Result<(), String> {
        if self.fail_trash {
            return Err("Fixture Trash refusal".into());
        }
        self.trashed.borrow_mut().push(path.to_owned());
        fs::rename(path, path.with_file_name("fixture-trash")).map_err(|error| error.to_string())
    }
}

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    outside: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let root = base.join("workspace");
        let outside = base.join("incoming");
        for path in [
            root.join("scratch.noindex/sub"),
            root.join("artifacts"),
            root.join("epics"),
            outside.clone(),
        ] {
            fs::create_dir_all(path).unwrap();
        }
        Self {
            _temp: temp,
            root,
            outside,
        }
    }

    fn source(&self, name: &str) -> PathBuf {
        let path = self.outside.join(name);
        fs::write(&path, "new").unwrap();
        path
    }

    fn drop(
        &self,
        io: &impl Transfer,
        target: &str,
        items: &[DroppedEntry],
    ) -> Result<Vec<DropOutcome>, String> {
        dropped_entries::import(io, &self.root, &self.root.join(target), items)
            .map(|results| results.into_iter().map(|item| item.outcome).collect())
    }
}

fn item(path: &Path, resolution: Option<Resolution>) -> DroppedEntry {
    DroppedEntry {
        source: path.display().to_string(),
        resolution,
    }
}

#[test]
fn checks_canonical_target_and_never_creates_missing_roots() {
    let f = Fixture::new();
    let source = f.source("one");
    symlink(&f.outside, f.root.join("artifacts/escape")).unwrap();
    symlink(
        f.root.join("scratch.noindex/sub"),
        f.root.join("artifacts/inside"),
    )
    .unwrap();
    for target in [
        "artifacts",
        "scratch.noindex",
        "scratch.noindex/sub",
        "artifacts/inside",
    ] {
        assert!(f.drop(&NativeTransfer, target, &[]).is_ok(), "{target}");
    }
    for target in [
        "",
        "epics",
        "artifacts/escape",
        "artifacts/../epics",
        "artifacts/../artifacts",
    ] {
        assert!(
            f.drop(&NativeTransfer, target, &[item(&source, None)])
                .is_err(),
            "{target}"
        );
    }
    fs::remove_dir_all(f.root.join("artifacts")).unwrap();
    assert!(f
        .drop(&NativeTransfer, "artifacts", &[item(&source, None)])
        .is_err());
    symlink(&f.outside, f.root.join("artifacts")).unwrap();
    assert!(f
        .drop(&NativeTransfer, "artifacts", &[item(&source, None)])
        .is_err());
    assert_eq!(fs::read_to_string(source).unwrap(), "new");
}

#[test]
fn refuses_self_ancestor_and_move_from_tracked_area_but_skips_existing_child() {
    let f = Fixture::new();
    let scratch = f.root.join("scratch.noindex");
    let target = scratch.join("sub");
    let child = target.join("child");
    let tracked = f.root.join("epics/one");
    fs::write(&child, "existing").unwrap();
    fs::write(&tracked, "tracked").unwrap();
    let results = f
        .drop(
            &NativeTransfer,
            "scratch.noindex/sub",
            &[
                item(&target, None),
                item(&scratch, None),
                item(&tracked, None),
                item(&child, Some(Resolution::Replace)),
            ],
        )
        .unwrap();
    assert!(matches!(
        results.as_slice(),
        [
            DropOutcome::Failed { .. },
            DropOutcome::Failed { .. },
            DropOutcome::Failed { .. },
            DropOutcome::Skipped
        ]
    ));
    assert_eq!(fs::read_to_string(child).unwrap(), "existing");
    assert_eq!(fs::read_to_string(tracked).unwrap(), "tracked");
}

#[test]
fn moves_on_the_same_device_and_keeps_a_top_level_symlink_as_a_link() {
    let f = Fixture::new();
    let file = f.source("file");
    let link = f.outside.join("link");
    symlink("does-not-exist", &link).unwrap();
    let results = f
        .drop(
            &NativeTransfer,
            "artifacts",
            &[item(&file, None), item(&link, None)],
        )
        .unwrap();
    assert!(results
        .iter()
        .all(|result| matches!(result, DropOutcome::Moved { .. })));
    assert!(!file.exists());
    assert!(link.symlink_metadata().is_err());
    assert_eq!(
        fs::read_to_string(f.root.join("artifacts/file")).unwrap(),
        "new"
    );
    assert_eq!(
        fs::read_link(f.root.join("artifacts/link")).unwrap(),
        Path::new("does-not-exist")
    );
}

#[test]
fn copies_recursively_across_devices_and_when_rename_returns_exdev() {
    let f = Fixture::new();
    let source = f.outside.join("folder");
    fs::create_dir(&source).unwrap();
    fs::write(source.join("file"), "contents").unwrap();
    symlink("file", source.join("link")).unwrap();
    let other = f.source("other");
    for (io, path, destination) in [
        (
            FixtureTransfer {
                cross_device_source: Some(source.clone()),
                ..Default::default()
            },
            &source,
            "artifacts",
        ),
        (
            FixtureTransfer {
                report_exdev: true,
                ..Default::default()
            },
            &other,
            "scratch.noindex",
        ),
    ] {
        let results = f.drop(&io, destination, &[item(path, None)]).unwrap();
        assert!(matches!(results.as_slice(), [DropOutcome::Copied { .. }]));
        assert!(path.exists());
    }
    let copy = f.root.join("artifacts/folder");
    assert_eq!(fs::read_to_string(copy.join("file")).unwrap(), "contents");
    assert_eq!(fs::read_link(copy.join("link")).unwrap(), Path::new("file"));
    assert_eq!(
        fs::metadata(copy.join("file")).unwrap().modified().unwrap(),
        fs::metadata(source.join("file"))
            .unwrap()
            .modified()
            .unwrap()
    );
}

#[test]
fn detects_dangling_link_conflicts_and_supports_all_resolutions() {
    let f = Fixture::new();
    let source = f.source("file.md");
    let target = f.root.join("artifacts");
    let destination = target.join("file.md");
    symlink("missing", &destination).unwrap();
    fs::write(target.join("file 2.md"), "old").unwrap();
    assert!(matches!(
        f.drop(&NativeTransfer, "artifacts", &[item(&source, None)])
            .unwrap()
            .as_slice(),
        [DropOutcome::Conflict { .. }]
    ));
    assert_eq!(
        f.drop(
            &NativeTransfer,
            "artifacts",
            &[item(&source, Some(Resolution::Skip))]
        )
        .unwrap(),
        vec![DropOutcome::Skipped]
    );
    assert!(source.exists());
    f.drop(
        &NativeTransfer,
        "artifacts",
        &[item(&source, Some(Resolution::KeepBoth))],
    )
    .unwrap();
    assert_eq!(fs::read_to_string(target.join("file 3.md")).unwrap(), "new");
    let source = f.source("file.md");
    let io = FixtureTransfer::default();
    f.drop(
        &io,
        "artifacts",
        &[item(&source, Some(Resolution::Replace))],
    )
    .unwrap();
    assert_eq!(*io.trashed.borrow(), vec![destination.clone()]);
    assert_eq!(
        fs::read_link(target.join("fixture-trash")).unwrap(),
        Path::new("missing")
    );
    assert_eq!(fs::read_to_string(destination).unwrap(), "new");
}

#[test]
fn failure_is_per_item_and_trash_failure_preserves_both_items() {
    let f = Fixture::new();
    let clash = f.source("clash");
    let success = f.source("ok");
    let old = f.root.join("artifacts/clash");
    fs::write(&old, "old").unwrap();
    let io = FixtureTransfer {
        fail_trash: true,
        ..Default::default()
    };
    let results = f
        .drop(
            &io,
            "artifacts",
            &[
                item(&f.outside.join("missing"), None),
                item(&clash, Some(Resolution::Replace)),
                item(&success, None),
            ],
        )
        .unwrap();
    assert!(matches!(
        results.as_slice(),
        [
            DropOutcome::Failed { .. },
            DropOutcome::Failed { .. },
            DropOutcome::Moved { .. }
        ]
    ));
    assert_eq!(fs::read_to_string(old).unwrap(), "old");
    assert_eq!(fs::read_to_string(clash).unwrap(), "new");
    assert!(!success.exists());
}

#[test]
fn failed_staging_and_exclusive_publish_leave_existing_destination_untouched() {
    let f = Fixture::new();
    let source = f.outside.join("folder");
    let target = f.root.join("artifacts");
    fs::create_dir(&source).unwrap();
    fs::write(source.join("file"), "contents").unwrap();
    let fifo = CString::new(source.join("fifo").as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
    assert!(NativeTransfer
        .copy_exclusive(&source, &target.join("bad"))
        .is_err());
    assert_eq!(target.read_dir().unwrap().count(), 0);
    let existing = target.join("file");
    fs::write(&existing, "original").unwrap();
    assert!(NativeTransfer
        .copy_exclusive(&source.join("file"), &existing)
        .is_err());
    assert!(NativeTransfer
        .move_exclusive(&source.join("file"), &existing)
        .is_err());
    assert_eq!(fs::read_to_string(existing).unwrap(), "original");
    assert_eq!(target.read_dir().unwrap().count(), 1);
    assert!(source.join("file").exists());
}
