use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Stdio};

fn child(path: &Path, action: &str) -> Child {
    replacement_command(&std::env::current_exe().unwrap(), std::iter::empty())
        .args([
            "--exact",
            "single_instance::tests::process_fixture",
            "--nocapture",
        ])
        .env("PIVAN_SINGLETON_TEST_PATH", path)
        .env("PIVAN_SINGLETON_TEST_ACTION", action)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap()
}

fn decision(reader: &mut BufReader<std::process::ChildStdout>) -> String {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        assert!(Instant::now() < deadline, "fixture handshake deadline");
        if reader.buffer().is_empty() {
            let mut poll = libc::pollfd {
                fd: reader.get_ref().as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            assert!(
                unsafe { libc::poll(&mut poll, 1, 10_000) } > 0,
                "fixture handshake deadline"
            );
        }
        let mut line = String::new();
        assert!(
            reader.read_line(&mut line).unwrap() > 0,
            "fixture exited before decision"
        );
        if line.starts_with("ADMITTED")
            || line.starts_with("REFUSED")
            || line.starts_with("START")
            || line.starts_with("WAITING")
        {
            return line.trim().into();
        }
    }
}

#[test]
fn process_fixture() {
    let Some(path) = std::env::var_os("PIVAN_SINGLETON_TEST_PATH") else {
        return;
    };
    let path = std::path::PathBuf::from(path);
    assert_eq!(
        unsafe { libc::getpgrp() },
        std::process::id() as libc::pid_t
    );
    let action = std::env::var("PIVAN_SINGLETON_TEST_ACTION").unwrap();
    println!("START");
    std::io::stdout().flush().unwrap();
    let guard = match acquire(&path) {
        Ok(guard) => guard,
        Err(error) => {
            println!("REFUSED: {error}");
            return;
        }
    };
    println!("ADMITTED");
    std::io::stdout().flush().unwrap();
    if action == "restart" || action == "live-parent" {
        let mut replacement = child(&path, "try");
        let mut reader = BufReader::new(replacement.stdout.take().unwrap());
        assert_eq!(decision(&mut reader), "START");
        assert_eq!(decision(&mut reader), "WAITING");
        if action == "restart" {
            drop(guard);
            assert_eq!(decision(&mut reader), "ADMITTED");
        } else {
            assert!(decision(&mut reader).starts_with("REFUSED"));
            drop(guard);
        }
        assert!(wait(&mut replacement).success());
    } else if action == "hold" {
        let mut byte = [0];
        std::io::stdin().read_exact(&mut byte).unwrap();
    }
}

fn wait(child: &mut Child) -> std::process::ExitStatus {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            return status;
        }
        if Instant::now() >= deadline {
            child.kill().unwrap();
            child.wait().unwrap();
            panic!("owned fixture exit deadline");
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn admitted(child: &mut Child) -> (BufReader<std::process::ChildStdout>, String) {
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    assert_eq!(decision(&mut reader), "START");
    let result = decision(&mut reader);
    (reader, result)
}

#[test]
fn race_has_one_winner_survives_rejection_and_releases_on_exit_and_crash() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("production");
    let mut children: Vec<_> = (0..6).map(|_| child(&path, "hold")).collect();
    let mut winner = None;
    let mut readers = Vec::new();
    for (index, process) in children.iter_mut().enumerate() {
        let (reader, result) = admitted(process);
        readers.push(reader);
        if result == "ADMITTED" {
            assert!(winner.replace(index).is_none());
        } else {
            assert!(result.starts_with("REFUSED"));
            assert!(wait(process).success());
        }
    }
    let owner = &mut children[winner.expect("one winner")];
    assert!(
        owner.try_wait().unwrap().is_none(),
        "rejection must not stop survivor"
    );
    owner.stdin.take().unwrap().write_all(b"x").unwrap();
    assert!(wait(owner).success());
    let inode = path.join("instance-v1.lock").metadata().unwrap().ino();
    let mut next = child(&path, "hold");
    let (_next_reader, result) = admitted(&mut next);
    assert_eq!(result, "ADMITTED");
    next.kill().unwrap(); // Only the exact task-owned child, never a PID from disk.
    wait(&mut next);
    let mut after_crash = child(&path, "try");
    let (_after_reader, result) = admitted(&mut after_crash);
    assert_eq!(result, "ADMITTED");
    assert!(wait(&mut after_crash).success());
    assert_eq!(
        path.join("instance-v1.lock").metadata().unwrap().ino(),
        inode
    );
}

#[test]
fn actual_parent_restart_reacquires_without_stealing() {
    let root = tempfile::tempdir().unwrap();
    let mut parent = child(&root.path().join("production"), "restart");
    let (_reader, result) = admitted(&mut parent);
    assert_eq!(result, "ADMITTED");
    assert!(wait(&mut parent).success());
}

#[test]
fn live_parent_is_not_stolen_after_restart_deadline() {
    let root = tempfile::tempdir().unwrap();
    let mut parent = child(&root.path().join("production"), "live-parent");
    let (_reader, result) = admitted(&mut parent);
    assert_eq!(result, "ADMITTED");
    assert!(wait(&mut parent).success());
}

#[test]
fn unsafe_namespace_and_inode_fail_closed_without_deletion_or_truncation() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let root = tempfile::tempdir().unwrap();
    let actual = root.path().join("actual");
    std::fs::create_dir(&actual).unwrap();
    std::fs::set_permissions(&actual, std::fs::Permissions::from_mode(0o700)).unwrap();
    let alias = root.path().join("alias");
    symlink(&actual, &alias).unwrap();
    assert!(acquire(&alias).is_err());
    let lock = actual.join("instance-v1.lock");
    symlink(root.path().join("absent"), &lock).unwrap();
    assert!(acquire(&actual).is_err());
    assert!(lock.symlink_metadata().unwrap().is_symlink());
    std::fs::remove_file(&lock).unwrap(); // Fixture construction only.
    std::fs::write(&lock, b"stale PID bytes are not authority").unwrap();
    std::fs::set_permissions(&lock, std::fs::Permissions::from_mode(0o600)).unwrap();
    drop(acquire(&actual).unwrap());
    assert_eq!(
        std::fs::read(&lock).unwrap(),
        b"stale PID bytes are not authority"
    );
    std::fs::hard_link(&lock, root.path().join("hardlink")).unwrap();
    assert!(acquire(&actual).is_err());
    std::fs::remove_file(root.path().join("hardlink")).unwrap();
    std::fs::set_permissions(&lock, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert!(acquire(&actual).is_err());
    std::fs::remove_file(&lock).unwrap();
    std::fs::create_dir(&lock).unwrap();
    assert!(acquire(&actual).is_err());
    std::fs::set_permissions(&actual, std::fs::Permissions::from_mode(0o777)).unwrap();
    assert!(acquire(&actual).is_err());
}

#[test]
fn replacement_command_keeps_exact_argv_and_reports_spawn_failure() {
    let args = vec![
        std::ffi::OsString::from("argument with spaces"),
        std::ffi::OsString::from("--literal"),
    ];
    let mut command = replacement_command(Path::new("/nonexistent-pivan-fixture"), args.clone());
    assert_eq!(command.get_program(), "/nonexistent-pivan-fixture");
    assert_eq!(
        command.get_args().collect::<Vec<_>>(),
        args.iter().collect::<Vec<_>>()
    );
    assert!(command.spawn().is_err());
}

#[test]
fn development_admission_has_no_production_owner() {
    const {
        assert!(cfg!(debug_assertions));
    }
    assert!(acquire_if_enabled().unwrap().is_none());
    let root = tempfile::tempdir().unwrap();
    let mut production = child(&root.path().join("production"), "hold");
    let (_reader, result) = admitted(&mut production);
    assert_eq!(result, "ADMITTED");
    assert!(acquire_if_enabled().unwrap().is_none());
    assert!(production.try_wait().unwrap().is_none());
    production.stdin.take().unwrap().write_all(b"x").unwrap();
    assert!(wait(&mut production).success());
}
