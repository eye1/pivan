//! Process limits are changed only inside an exact-test child, never the suite.
use super::*;
use std::os::fd::AsRawFd;
use std::process::Command;
use std::sync::mpsc::channel;

const CHILD_MODE: &str = "PIVAN_WATCH_CAPACITY_TEST_CHILD";

fn limits() -> libc::rlimit {
    let mut limit = unsafe { std::mem::zeroed() };
    // SAFETY: initialized output pointer; read-only process query.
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
fn capacity_child_fixture() {
    let Ok(mode) = std::env::var(CHILD_MODE) else {
        return;
    };
    let original = limits();
    let mut limit = libc::rlimit {
        rlim_cur: 256,
        rlim_max: original.rlim_max,
    };
    if mode == "hard-bound" {
        // Only this disposable child lowers its hard ceiling to test refusal.
        limit.rlim_max = 256;
    } else if mode == "adequate" {
        limit.rlim_cur = 32_768;
    }
    // SAFETY: valid value; isolated child process, unchanged host/global limits.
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
        // Refusal leaves ordinary file operations usable and no partial watcher.
        fs::write(workspace.join("still-usable.md"), "retained").unwrap();
        assert!(rx.try_recv().is_err());
        return;
    }
    result.unwrap();
    let raised = limits();
    assert_eq!(raised.rlim_max, original.rlim_max);
    if mode == "adequate" {
        assert_eq!(raised.rlim_cur, 32_768);
    } else {
        assert!(raised.rlim_cur > 256);
    }
    // Fresh exact-test child owns this high vnode range exclusively.
    let vnode_flags = unsafe { libc::fcntl(10_240, libc::F_GETFD) };
    assert!(vnode_flags >= 0, "high vnode descriptor must be open");
    assert_eq!(vnode_flags & libc::FD_CLOEXEC, libc::FD_CLOEXEC);
    let artifact = workspace.join("fixture-0.md");
    super::integration_tests::write_until_received(&rx, &artifact, "file-changed", "after");

    // Growth must admit capacity before additions, not only at startup.
    let growth = workspace.join("growth");
    fs::create_dir(&growth).unwrap();
    fs::write(growth.join("later.md"), "new").unwrap();
    super::integration_tests::write_until_received(
        &rx,
        &growth.join("later.md"),
        "file-changed",
        "changed later",
    );
    assert!(state
        .watcher
        .get_mut()
        .unwrap()
        .as_ref()
        .unwrap()
        ._scoped
        .is_active());

    if mode == "finder" {
        assert!(
            limits().rlim_cur > raised.rlim_cur,
            "growth must admit its larger plan budget"
        );
    }

    // High close-on-exec vnode descriptors must not consume spawn's low stdio.
    let child = Command::new("/usr/bin/printf")
        .arg("child-stdio-ok")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    assert!(child.stdout.as_ref().unwrap().as_raw_fd() < 10_240);
    assert!(child.stderr.as_ref().unwrap().as_raw_fd() < 10_240);
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    assert_eq!(output.stdout, b"child-stdio-ok");
    let soft_before_stop = limits().rlim_cur;
    state.stop().unwrap();
    assert!(state.watcher.get_mut().unwrap().is_none());
    assert_eq!(unsafe { libc::fcntl(10_240, libc::F_GETFD) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(libc::EBADF)
    );
    // Do not lower a process limit that other live capabilities may now use.
    assert_eq!(limits().rlim_cur, soft_before_stop);
    assert_eq!(limits().rlim_max, original.rlim_max);
}
