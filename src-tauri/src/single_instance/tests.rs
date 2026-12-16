use super::*;
use std::io::{BufReader, Read, Write};
use std::process::{Child, Stdio};

struct OwnedChild(Child);

impl std::ops::Deref for OwnedChild {
    type Target = Child;
    fn deref(&self) -> &Child {
        &self.0
    }
}

impl std::ops::DerefMut for OwnedChild {
    fn deref_mut(&mut self) -> &mut Child {
        &mut self.0
    }
}

impl Drop for OwnedChild {
    fn drop(&mut self) {
        if !matches!(self.0.try_wait(), Ok(Some(_))) {
            drop(self.0.kill());
            drop(self.0.wait());
        }
    }
}

fn child(path: &Path, action: &str) -> OwnedChild {
    OwnedChild(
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
            .unwrap(),
    )
}

const FRAME: &str = "PIVAN_SINGLETON_FIXTURE:";

pub(super) fn report(message: &str) {
    println!("\n{FRAME}{message}");
    std::io::stdout().flush().unwrap();
}

pub(super) fn advance_restart_deadline() -> bool {
    if std::env::var("PIVAN_SINGLETON_TEST_ACTION").as_deref() != Ok("expire-restart") {
        return false;
    }
    let mut byte = [0];
    std::io::stdin().read_exact(&mut byte).unwrap();
    assert_eq!(byte, *b"x");
    true
}

fn read_decision<R: Read + AsRawFd>(
    reader: &mut BufReader<R>,
    timeout: Duration,
) -> Result<String, String> {
    let deadline = Instant::now() + timeout;
    let mut transcript = Vec::new();
    let mut line_start = 0;
    let failure = |reason: &str, bytes: &[u8]| {
        format!(
            "{reason}; fixture transcript: {:?}",
            String::from_utf8_lossy(bytes)
        )
    };
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(failure("fixture handshake deadline", &transcript));
        }
        if transcript.len() >= 8192 {
            return Err(failure("fixture output bound", &transcript));
        }
        if reader.buffer().is_empty() {
            let mut poll = libc::pollfd {
                fd: reader.get_ref().as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            let milliseconds = i32::try_from(remaining.as_millis().max(1)).unwrap_or(i32::MAX);
            let ready = unsafe { libc::poll(&mut poll, 1, milliseconds) };
            if ready < 0
                && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted
            {
                continue;
            }
            if ready <= 0 {
                return Err(failure(
                    "fixture handshake deadline/poll failure",
                    &transcript,
                ));
            }
        }
        let mut byte = [0];
        if reader.read(&mut byte).map_err(|error| error.to_string())? == 0 {
            return Err(failure("fixture exited before decision", &transcript));
        }
        transcript.push(byte[0]);
        if byte[0] != b'\n' {
            continue;
        }
        let line = String::from_utf8_lossy(&transcript[line_start..transcript.len() - 1]);
        if let Some(message) = line.strip_prefix(FRAME) {
            if matches!(message, "START" | "ADMITTED" | "WAITING")
                || message
                    .strip_prefix("REFUSED: ")
                    .is_some_and(|reason| !reason.is_empty())
            {
                return Ok(message.into());
            }
            return Err(failure("malformed fixture frame", &transcript));
        }
        line_start = transcript.len();
    }
}

fn decision(reader: &mut BufReader<std::process::ChildStdout>) -> String {
    read_decision(reader, Duration::from_secs(10)).unwrap()
}

#[test]
fn fixture_protocol_preserves_frames_with_serial_libtest_banners() {
    use std::os::unix::net::UnixStream;
    for banner in [
        "running 1 test\n",
        "test single_instance::tests::process_fixture ... ",
    ] {
        let (mut writer, socket) = UnixStream::pair().unwrap();
        write!(
            writer,
            "{banner}\n{FRAME}START\n\n{FRAME}WAITING\n\n{FRAME}ADMITTED\n"
        )
        .unwrap();
        let mut reader = BufReader::new(socket);
        expect_start(&read_decision(&mut reader, Duration::from_secs(1)).unwrap());
        assert_eq!(
            read_decision(&mut reader, Duration::from_secs(1)).unwrap(),
            "WAITING"
        );
        assert_eq!(
            read_decision(&mut reader, Duration::from_secs(1)).unwrap(),
            "ADMITTED"
        );
    }
}

#[test]
fn fixture_protocol_rejects_malformed_eof_partial_and_unbounded_output() {
    use std::os::unix::net::UnixStream;
    for (output, expected, close) in [
        (
            format!("{FRAME}ADMITTEDextra\n"),
            "malformed fixture frame",
            true,
        ),
        (
            format!("{FRAME}REFUSED: \n"),
            "malformed fixture frame",
            true,
        ),
        ("ADMITTED\n".into(), "fixture exited before decision", true),
        (
            format!("{FRAME}START"),
            "fixture exited before decision",
            true,
        ),
        (format!("{FRAME}START"), "fixture handshake deadline", false),
    ] {
        let (mut writer, socket) = UnixStream::pair().unwrap();
        writer.write_all(output.as_bytes()).unwrap();
        if close {
            writer.shutdown(std::net::Shutdown::Write).unwrap();
        }
        let error =
            read_decision(&mut BufReader::new(socket), Duration::from_millis(100)).unwrap_err();
        assert!(error.contains(expected), "{error}");
        assert!(error.contains("fixture transcript:"), "{error}");
    }
    let (mut writer, socket) = UnixStream::pair().unwrap();
    let flood = std::thread::spawn(move || writer.write_all(&[b'x'; 8193]));
    let error = read_decision(&mut BufReader::new(socket), Duration::from_secs(1)).unwrap_err();
    assert!(error.contains("fixture output bound"), "{error}");
    let _reader_may_have_closed = flood.join().unwrap();
    let (mut writer, socket) = UnixStream::pair().unwrap();
    writeln!(writer, "{FRAME}REFUSED: unsafe inode").unwrap();
    assert_eq!(
        read_decision(&mut BufReader::new(socket), Duration::from_secs(1)).unwrap(),
        "REFUSED: unsafe inode"
    );
}

#[test]
#[should_panic(expected = "fixture must start before any decision")]
fn fixture_protocol_rejects_out_of_order_admission() {
    expect_start("ADMITTED");
}

#[test]
fn fixture_child_is_reaped_on_early_drop() {
    let root = tempfile::tempdir().unwrap();
    let mut process = child(&root.path().join("production"), "hold");
    let (_reader, result) = admitted(&mut process);
    assert_eq!(result, "ADMITTED");
    let pid = process.id() as libc::pid_t;
    drop(process);
    assert_eq!(
        unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) },
        -1
    );
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(libc::ECHILD)
    );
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
    report("START");
    let guard = match acquire(&path) {
        Ok(guard) => guard,
        Err(error) => {
            report(&format!("REFUSED: {error}"));
            return;
        }
    };
    report("ADMITTED");
    if action == "restart" || action == "live-parent" {
        let replacement_action = if action == "restart" {
            "try"
        } else {
            "expire-restart"
        };
        let mut replacement = child(&path, replacement_action);
        let mut reader = BufReader::new(replacement.stdout.take().unwrap());
        expect_start(&decision(&mut reader));
        assert_eq!(decision(&mut reader), "WAITING");
        if action == "restart" {
            drop(guard);
            assert_eq!(decision(&mut reader), "ADMITTED");
        } else {
            replacement.stdin.take().unwrap().write_all(b"x").unwrap();
            assert_eq!(
                decision(&mut reader),
                "REFUSED: another production Pivan owns admission (restart wait is bounded)"
            );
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

fn expect_start(message: &str) {
    assert_eq!(message, "START", "fixture must start before any decision");
}

fn admitted(child: &mut Child) -> (BufReader<std::process::ChildStdout>, String) {
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    expect_start(&decision(&mut reader));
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
    next.kill().unwrap();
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
    assert_eq!(RESTART_WAIT, Duration::from_secs(5));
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
    std::fs::remove_file(&lock).unwrap();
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
