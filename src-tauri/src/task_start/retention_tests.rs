use super::*;
use crate::task_start::{read, write, Channel};
use serde_json::json;
use std::{
    os::unix::fs::symlink,
    path::PathBuf,
    process::{Child, Stdio},
    sync::Barrier,
};

struct Fixture {
    _tmp: tempfile::TempDir,
    workspace: PathBuf,
    root: PathBuf,
    runtime: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let workspace = tmp.path().canonicalize().unwrap();
        let runtime = workspace.join("runtime");
        let root = workspace.join("channels");
        fs::create_dir(&runtime).unwrap();
        fs::create_dir(&root).unwrap();
        write(
            &runtime.join("task-start-protocol.json"),
            &json!({"taskStart": 1}),
        )
        .unwrap();
        write(
            &runtime.join("task-create-session-protocol.json"),
            &json!({"taskCreateSession": 1}),
        )
        .unwrap();
        Self {
            _tmp: tmp,
            workspace,
            root,
            runtime,
        }
    }

    fn channel(&self, rpc: &str) -> Channel {
        Channel::provision(&self.root, &self.workspace, rpc, None, None, &self.runtime)
            .unwrap()
            .unwrap()
    }

    fn unheld(&self, name: &str) -> PathBuf {
        let path = self.root.join(name);
        fs::create_dir(&path).unwrap();
        drop(Lease::create(&path).unwrap());
        path
    }
}

#[test]
fn thousands_of_unheld_channels_neither_refuse_provision_nor_survive_it() {
    let f = Fixture::new();
    let held = f.channel("already-live");
    let outside = f.workspace.join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("keep"), "not channel data").unwrap();
    let legacy = f.unheld("session-with-old-records");
    fs::write(
        legacy.join("retired.json"),
        "old or malformed is immaterial",
    )
    .unwrap();
    fs::write(legacy.join("outcome-uncertain.json"), "private fixture").unwrap();
    symlink(&outside, legacy.join("nested-alias")).unwrap();
    for index in 0..4100 {
        f.unheld(&format!("session-abandoned-{index:04}"));
    }
    let current = f.channel("current");
    let mut remaining = fs::read_dir(&f.root)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect::<Vec<_>>();
    remaining.sort();
    let mut expected = vec![
        f.root.join(".retention.lock"),
        held.directory.clone(),
        current.directory.clone(),
    ];
    expected.sort();
    assert_eq!(remaining, expected);
    assert_eq!(
        fs::read_to_string(outside.join("keep")).unwrap(),
        "not channel data"
    );
}

fn swept_after_release(f: &Fixture, path: &Path) -> bool {
    for _ in 0..100 {
        drop(prepare(&f.root).unwrap());
        if !path.exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}

fn spawn_with_lease(origin: &Channel) -> Child {
    let mut command = Command::new("/bin/cat");
    command.stdin(Stdio::piped()).stdout(Stdio::null());
    origin.inherit(&mut command);
    command.spawn().unwrap()
}

fn finish_child(mut child: Child) {
    drop(child.stdin.take());
    assert!(child.wait().unwrap().success());
}

#[test]
fn inherited_lease_protects_the_whole_renewal_chain_after_native_handles_drop() {
    let f = Fixture::new();
    let mut original = f.channel("original");
    let pi = spawn_with_lease(&original);
    let outgoing = spawn_with_lease(&original);
    original.invalidate();
    let mut renewed = original.renew_delegation(&f.workspace, &f.runtime).unwrap();
    original.link_successor(&renewed.directory).unwrap();
    renewed.invalidate();
    let latest = renewed.renew_delegation(&f.workspace, &f.runtime).unwrap();
    renewed.link_successor(&latest.directory).unwrap();
    let paths = [original, renewed, latest].map(|channel| channel.directory.clone());

    let _next = f.channel("with-pi-and-outgoing");
    assert!(paths.iter().all(|path| path.is_dir()));
    finish_child(pi);
    let _other = f.channel("with-only-outgoing");
    for pair in paths.windows(2) {
        assert_eq!(
            read(&pair[0].join("create-revoked.json")).unwrap()["successor"],
            json!(pair[1])
        );
    }
    assert_eq!(
        read(&paths[2].join("create-context.json")).unwrap()["taskCreateSession"],
        1
    );
    finish_child(outgoing);
    assert!(paths.iter().all(|path| swept_after_release(&f, path)));
}

#[test]
fn unsafe_or_unleased_entries_do_not_prevent_other_cleanup_or_provision() {
    let f = Fixture::new();
    let no_lease = f.root.join("session-legacy");
    fs::create_dir(&no_lease).unwrap();
    fs::write(no_lease.join("unknown"), "keep").unwrap();
    let non_directory = f.root.join("session-file");
    fs::write(&non_directory, "keep").unwrap();
    let outside = f.workspace.join("outside");
    fs::create_dir(&outside).unwrap();
    drop(Lease::create(&outside).unwrap());
    fs::write(outside.join("proof"), "keep").unwrap();
    let alias = f.root.join("session-alias");
    symlink(&outside, &alias).unwrap();
    let archive_alias = f.root.join(ARCHIVE);
    symlink(&outside, &archive_alias).unwrap();
    let aliased_lease = f.root.join("session-bad-lease");
    fs::create_dir(&aliased_lease).unwrap();
    symlink(lease_path(&outside), lease_path(&aliased_lease)).unwrap();
    let unheld = f.unheld("session-remove");
    let _next = f.channel("next");
    assert!(!unheld.exists());
    assert!(
        alias.is_symlink() && archive_alias.is_symlink() && lease_path(&aliased_lease).is_symlink()
    );
    for path in [
        no_lease.join("unknown"),
        non_directory,
        outside.join("proof"),
    ] {
        assert_eq!(fs::read_to_string(path).unwrap(), "keep");
    }
}

#[test]
fn canonical_parent_alias_is_normalized_but_store_alias_is_refused() {
    let f = Fixture::new();
    let parent_alias = f.workspace.join("parent-alias");
    symlink(&f.workspace, &parent_alias).unwrap();
    let provision =
        |root: &Path| Channel::provision(root, &f.workspace, "alias", None, None, &f.runtime);
    let channel = provision(&parent_alias.join("channels")).unwrap().unwrap();
    assert_eq!(channel.directory.parent(), Some(f.root.as_path()));
    let store_alias = f.workspace.join("store-alias");
    symlink(&f.root, &store_alias).unwrap();
    assert!(provision(&store_alias).is_err());
    assert!(channel.directory.exists());
}

#[test]
fn closed_archive_and_only_leased_unheld_temporary_dirs_are_removed() {
    let f = Fixture::new();
    let archive = f.root.join(ARCHIVE);
    fs::create_dir_all(archive.join("old")).unwrap();
    fs::write(archive.join("old/fixture"), "old archive bytes").unwrap();
    let unheld = f.unheld(".tmp-unheld");
    let unknown = f.root.join(".tmp-unknown");
    fs::create_dir(&unknown).unwrap();
    let held = f.root.join(".tmp-held");
    fs::create_dir(&held).unwrap();
    let lease = Lease::create(&held).unwrap();
    let _next = f.channel("next");
    assert!(!archive.exists() && !unheld.exists());
    assert!(held.exists() && unknown.exists());
    drop(lease);
    assert!(swept_after_release(&f, &held));
    assert!(unknown.exists());
}

#[test]
fn busy_store_skips_sweep_and_concurrent_provisions_still_succeed() {
    let f = Fixture::new();
    let unheld = f.unheld("session-cleanup-pending");
    let holder = store_file(&f.root).unwrap();
    assert!(matches!(
        exclusive(&holder, Resource::StartStore, Duration::ZERO).unwrap(),
        Admission::Held(())
    ));
    let contender = store_file(&f.root).unwrap();
    assert!(!sweep_if_idle(&f.root, &contender).unwrap());
    assert!(unheld.is_dir());
    drop(holder);

    let start = Barrier::new(8);
    let all_created = Barrier::new(8);
    std::thread::scope(|scope| {
        for index in 0..8 {
            let (f, start, all_created) = (&f, &start, &all_created);
            scope.spawn(move || {
                start.wait();
                let result = Channel::provision(
                    &f.root,
                    &f.workspace,
                    &index.to_string(),
                    None,
                    None,
                    &f.runtime,
                );
                all_created.wait();
                assert!(result.unwrap().unwrap().directory.is_dir());
            });
        }
    });
    assert!(!unheld.exists());
}

#[test]
fn busy_store_refuses_provision_within_budget_and_held_channel_survives() {
    let f = Fixture::new();
    let live = f.channel("live");
    let holder = store_file(&f.root).unwrap();
    assert!(matches!(
        exclusive(&holder, Resource::StartStore, Duration::ZERO).unwrap(),
        Admission::Held(())
    ));
    let started = std::time::Instant::now();
    let refusal = prepare_within(&f.root, Duration::from_millis(80)).unwrap_err();
    assert!(refusal.contains("no session was started"), "{refusal}");
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(live.directory.is_dir());
    drop(holder);
    assert!(prepare_within(&f.root, Duration::ZERO).is_ok());
    assert!(live.directory.is_dir());
}

#[test]
fn closing_one_shared_handle_keeps_the_channel_lease_until_the_last_holder() {
    let f = Fixture::new();
    let directory = f.root.join("session-shared");
    fs::create_dir(&directory).unwrap();
    let lease = Lease::create(&directory).unwrap();
    let child = {
        let mut command = Command::new("/bin/cat");
        command.stdin(Stdio::piped()).stdout(Stdio::null());
        lease.inherit(&mut command);
        command.spawn().unwrap()
    };
    drop(lease);
    let _next = f.channel("after-parent-drop");
    assert!(directory.is_dir());
    finish_child(child);
    assert!(swept_after_release(&f, &directory));
}
