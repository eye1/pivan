use super::*;
use scoped::{expects_high_vnodes, fixture_ceiling};
use std::os::fd::AsRawFd;
use std::process::Command;
use std::sync::mpsc::channel;

const CHILD_MODE: &str = "PIVAN_WATCH_CAPACITY_TEST_CHILD";
const SPAWN_DESCRIPTOR_BOUNDARY: libc::c_int = 10_240;

fn limits() -> libc::rlimit {
    let mut limit = unsafe { std::mem::zeroed() };
    assert_eq!(
        unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) },
        0
    );
    limit
}

fn run_child(mode: &str) {
    let output = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "file_watcher::startup_capacity_tests::capacity_child_fixture",
            "--nocapture",
        ])
        .env(CHILD_MODE, mode)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{mode}: {}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn finder_soft_limit_supports_large_workspace_growth_and_child_stdio() {
    run_child("finder");
}

#[test]
fn restrictive_hard_limit_refuses_without_partial_observation() {
    run_child("hard-bound");
}

#[test]
fn adequate_soft_limit_is_unchanged_by_watcher_startup() {
    run_child("adequate");
}

#[test]
fn capped_ceiling_supports_finder_and_adequate_startup() {
    run_child("capped-finder");
    run_child("capped-adequate");
}

#[test]
fn capacity_child_fixture() {
    let Ok(mode) = std::env::var(CHILD_MODE) else {
        return;
    };
    let inherited_hard = limits().rlim_max;
    let (hard, adequate) = match mode.as_str() {
        "finder" => (inherited_hard, false),
        "adequate" => (inherited_hard, true),
        "hard-bound" => (256, false),
        "capped-finder" => (inherited_hard.min(SPAWN_DESCRIPTOR_BOUNDARY as _), false),
        "capped-adequate" => (inherited_hard.min(SPAWN_DESCRIPTOR_BOUNDARY as _), true),
        _ => panic!("unknown capacity fixture mode: {mode}"),
    };
    let ceiling = fixture_ceiling(hard);
    let limit = libc::rlimit {
        rlim_cur: if adequate { ceiling.min(32_768) } else { 256 },
        rlim_max: hard,
    };
    assert_eq!(unsafe { libc::setrlimit(libc::RLIMIT_NOFILE, &limit) }, 0);
    let temp = tempfile::tempdir().unwrap();
    let workspace = temp.path().canonicalize().unwrap();
    for i in 0..400 {
        fs::write(workspace.join(format!("fixture-{i}.md")), "before").unwrap();
    }
    let (tx, rx) = channel();
    let mut state = FileWatcherState::default();
    let result = state.replace_with(&workspace, |_| {
        FileWatcher::start_with_sink(
            WatchScope::new(workspace.clone(), None, None),
            move |n, p| tx.send((n.to_owned(), p)).map_err(|e| e.to_string()),
        )
    });
    if mode == "hard-bound" {
        let error = result.expect_err("hard ceiling must reject this plan");
        assert!(error.contains("descriptor capacity"), "{error}");
        assert!(state.watcher.get_mut().unwrap().is_none());
        assert_eq!(limits().rlim_cur, 256);
        assert_eq!(limits().rlim_max, 256);
        fs::write(workspace.join("still-usable.md"), "retained").unwrap();
        assert!(rx.try_recv().is_err());
        return;
    }
    result.unwrap();
    let raised = limits();
    assert_eq!(raised.rlim_max, hard);
    if adequate {
        assert_eq!(raised.rlim_cur, limit.rlim_cur);
    } else {
        assert!(raised.rlim_cur > limit.rlim_cur);
    }
    assert_vnode_descriptor(ceiling);
    assert_live_growth(&mut state, &rx, &workspace, adequate, raised.rlim_cur);
    assert_child_stdio_below_vnode_boundary();
    let soft_before_stop = limits().rlim_cur;
    state.stop().unwrap();
    assert!(state.watcher.get_mut().unwrap().is_none());
    if expects_high_vnodes(ceiling) {
        assert_eq!(
            unsafe { libc::fcntl(SPAWN_DESCRIPTOR_BOUNDARY, libc::F_GETFD) },
            -1
        );
        assert_eq!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::EBADF)
        );
    }
    assert_eq!(limits().rlim_cur, soft_before_stop);
    assert_eq!(limits().rlim_max, hard);
}

fn assert_vnode_descriptor(ceiling: libc::rlim_t) {
    let vnode_flags = unsafe { libc::fcntl(SPAWN_DESCRIPTOR_BOUNDARY, libc::F_GETFD) };
    if expects_high_vnodes(ceiling) {
        assert!(vnode_flags >= 0, "high vnode descriptor must be open");
        assert_eq!(vnode_flags & libc::FD_CLOEXEC, libc::FD_CLOEXEC);
    } else {
        assert_eq!(
            vnode_flags, -1,
            "low-range watcher must not open high vnodes"
        );
        assert_eq!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::EBADF)
        );
    }
}

fn assert_live_growth(
    state: &mut FileWatcherState,
    rx: &std::sync::mpsc::Receiver<(String, FileWatchEvent)>,
    workspace: &Path,
    adequate: bool,
    raised_soft: libc::rlim_t,
) {
    let artifact = workspace.join("fixture-0.md");
    super::integration_tests::write_until_received(rx, &artifact, "file-changed", "after");

    let growth = workspace.join("growth");
    fs::create_dir(&growth).unwrap();
    fs::write(growth.join("later.md"), "new").unwrap();
    super::integration_tests::write_until_received(
        rx,
        &growth.join("later.md"),
        "file-changed",
        "changed later",
    );
    let FileWatcher {
        _scoped: scoped, ..
    } = state.watcher.get_mut().unwrap().as_ref().unwrap();
    assert!(scoped.is_active());

    if !adequate {
        assert!(
            limits().rlim_cur > raised_soft,
            "growth must admit its larger plan budget"
        );
    }
}

fn assert_child_stdio_below_vnode_boundary() {
    let child = Command::new("/usr/bin/printf")
        .arg("child-stdio-ok")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    assert!(child.stdout.as_ref().unwrap().as_raw_fd() < SPAWN_DESCRIPTOR_BOUNDARY);
    assert!(child.stderr.as_ref().unwrap().as_raw_fd() < SPAWN_DESCRIPTOR_BOUNDARY);
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    assert_eq!(output.stdout, b"child-stdio-ok");
}
