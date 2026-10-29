//! Cooperating workspace transactions, not authorization or Git's index lock.
//! Actual commands inherit no operation descriptor. The embedded coordinator
//! retains ownership across native loss and settles failed protected supervisors.
use std::cell::Cell;
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

const EXECUTOR: &str = include_str!("../../tools/pivan-harness/runtime/agent/workspace_effects.py");
thread_local! {
    static ACTIVE: Cell<Option<RawFd>> = const { Cell::new(None) };
}

pub(crate) struct Guard {
    _file: File,
    directory: PathBuf,
    directory_file: File,
    prefix: String,
    _thread: std::marker::PhantomData<std::rc::Rc<()>>,
}
impl Drop for Guard {
    fn drop(&mut self) {
        ACTIVE.with(|active| active.set(None));
        // Close only: LOCK_UN would release surviving executor copies too.
    }
}

fn directory(root: &Path) -> Result<(PathBuf, String, File), String> {
    use std::io::ErrorKind;
    let info = root.metadata().map_err(|error| error.to_string())?;
    let dotgit = root.join(".git");
    let (base, names, prefix) = match dotgit.symlink_metadata() {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            return Err("Symlinked workspace Git metadata is unsafe".into());
        }
        Ok(_) => {
            let output = crate::managed_git_tools::command("git")
                .arg("-C")
                .arg(root)
                .args([
                    "rev-parse",
                    "--path-format=absolute",
                    "--git-common-dir",
                    "--show-toplevel",
                ])
                .output()
                .map_err(|error| error.to_string())?;
            if !output.status.success() || output.stdout.len() > 8192 {
                return Err("Cannot resolve workspace effect Git metadata".into());
            }
            let text = std::str::from_utf8(&output.stdout).map_err(|error| error.to_string())?;
            let paths = text.lines().collect::<Vec<_>>();
            if paths.len() != 2
                || Path::new(paths[1])
                    .canonicalize()
                    .map_err(|error| error.to_string())?
                    != root
            {
                return Err("Workspace effect requires the exact Git checkout root".into());
            }
            (
                PathBuf::from(paths[0])
                    .canonicalize()
                    .map_err(|error| error.to_string())?,
                vec!["pivan-effects-v1"],
                format!("{}-{}-", info.dev(), info.ino()),
            )
        }
        Err(error) if error.kind() == ErrorKind::NotFound => (
            root.to_path_buf(),
            vec!["tmp", ".pivan-maintenance"],
            String::new(),
        ),
        Err(error) => return Err(error.to_string()),
    };
    let mut path = base;
    let parent = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(&path)
        .map_err(|error| error.to_string())?;
    let device = parent.metadata().map_err(|error| error.to_string())?.dev();
    let mut parent = parent;
    for name in names {
        let component = std::ffi::CString::new(name).map_err(|error| error.to_string())?;
        if unsafe { libc::mkdirat(parent.as_raw_fd(), component.as_ptr(), 0o700) } < 0
            && std::io::Error::last_os_error().raw_os_error() != Some(libc::EEXIST)
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                component.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        parent = unsafe { File::from_raw_fd(fd) };
        let metadata = parent.metadata().map_err(|error| error.to_string())?;
        if metadata.dev() != device
            || metadata.uid() != unsafe { libc::getuid() }
            || metadata.mode() & 0o022 != 0
        {
            return Err("Unsafe workspace effect directory identity/permissions".into());
        }
        path.push(name);
    }
    Ok((path, prefix, parent))
}

/// None means finite/nonblocking contention. Real errors deny the mutation.
pub(crate) fn acquire(root: &Path, interactive: bool) -> Result<Option<Guard>, String> {
    acquire_after_open(root, interactive, || {})
}

fn acquire_after_open(
    root: &Path,
    interactive: bool,
    opened: impl FnOnce(),
) -> Result<Option<Guard>, String> {
    if ACTIVE.with(Cell::get).is_some() {
        return Err("Nested native workspace transactions are unsupported".into());
    }
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
    ] {
        if std::env::var_os(key).is_some_and(|value| !value.is_empty()) {
            return Err(format!(
                "Unset {key}; workspace Git effects require the selected checkout"
            ));
        }
    }
    let root = root.canonicalize().map_err(|error| error.to_string())?;
    let identity = root.metadata().map_err(|error| error.to_string())?;
    let (directory, prefix, directory_file) = directory(&root)?;
    let name = std::ffi::CString::new(format!("{prefix}workspace-git-v1.lock"))
        .map_err(|error| error.to_string())?;
    let path = directory.join(name.to_str().map_err(|error| error.to_string())?);
    let flags = libc::O_RDWR | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;
    let mut fd = unsafe {
        libc::openat(
            directory_file.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_CREAT | libc::O_EXCL,
            0o600,
        )
    };
    if fd < 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::EEXIST) {
        // Existing ownership inodes must only be opened, never recreated after
        // a concurrent disappearance. Match the helper's first-admission path.
        fd = unsafe { libc::openat(directory_file.as_raw_fd(), name.as_ptr(), flags) };
    }
    if fd < 0 {
        return Err(format!(
            "Cannot open workspace effect lock: {}",
            std::io::Error::last_os_error()
        ));
    }
    let file = unsafe { File::from_raw_fd(fd) };
    let info = file.metadata().map_err(|error| error.to_string())?;
    if !info.is_file()
        || info.nlink() != 1
        || info.uid() != unsafe { libc::getuid() }
        || info.mode() & 0o077 != 0
    {
        return Err("Unsafe workspace effect lock identity/permissions".into());
    }
    opened();
    let deadline = Instant::now()
        + if interactive {
            Duration::from_secs(3)
        } else {
            Duration::ZERO
        };
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
            break;
        }
        let error = std::io::Error::last_os_error();
        match error.raw_os_error() {
            Some(libc::EINTR) if Instant::now() < deadline => continue,
            Some(code) if code == libc::EWOULDBLOCK || code == libc::EAGAIN => {
                if Instant::now() >= deadline {
                    return Ok(None);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            _ => return Err(format!("Workspace effect acquisition failed: {error}")),
        }
    }
    let current = root.symlink_metadata().map_err(|error| error.to_string())?;
    let current_lock = path.symlink_metadata().map_err(|error| error.to_string())?;
    let (_, current_prefix, fresh_directory) = self::directory(&root)?;
    let before_directory = directory_file
        .metadata()
        .map_err(|error| error.to_string())?;
    let after_directory = fresh_directory
        .metadata()
        .map_err(|error| error.to_string())?;
    if current_prefix != prefix
        || (before_directory.dev(), before_directory.ino())
            != (after_directory.dev(), after_directory.ino())
        || !current.is_dir()
        || (current.dev(), current.ino()) != (identity.dev(), identity.ino())
        || !current_lock.is_file()
        || current_lock.nlink() != 1
        || current_lock.uid() != unsafe { libc::getuid() }
        || current_lock.mode() & 0o077 != 0
        || (current_lock.dev(), current_lock.ino()) != (info.dev(), info.ino())
    {
        return Err("Workspace effect identity changed during acquisition".into());
    }
    ACTIVE.with(|active| active.set(Some(file.as_raw_fd())));
    Ok(Some(Guard {
        _file: file,
        directory,
        directory_file,
        prefix,
        _thread: std::marker::PhantomData,
    }))
}

pub(crate) fn interactive(root: &Path) -> Result<Guard, String> {
    acquire(root, true)?
        .ok_or_else(|| "Workspace Git busy; retry after the current operation finishes".into())
}

impl Guard {
    /// Scheduling state only, never ownership or mutation authority. Explicit
    /// requests note attempts with zero minimum; background contenders use 60s.
    pub(crate) fn git_attempt(&self, minimum_seconds: u64) -> Result<bool, String> {
        use std::io::{Read, Write};
        let pinned = self
            .directory_file
            .metadata()
            .map_err(|error| error.to_string())?;
        let current = self
            .directory
            .symlink_metadata()
            .map_err(|error| error.to_string())?;
        if !current.is_dir() || (pinned.dev(), pinned.ino()) != (current.dev(), current.ino()) {
            return Err("Git cadence directory changed".into());
        }
        let name = std::ffi::CString::new(format!("{}git-background-cadence-v1.json", self.prefix))
            .map_err(|error| error.to_string())?;
        let now = chrono::Utc::now().timestamp_millis();
        let mut previous = None;
        let fd = unsafe {
            libc::openat(
                self.directory_file.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
            )
        };
        let opened = if fd < 0 {
            Err(std::io::Error::last_os_error())
        } else {
            Ok(unsafe { File::from_raw_fd(fd) })
        };
        match opened {
            Ok(file) => {
                let info = file.metadata().map_err(|error| error.to_string())?;
                if !info.is_file()
                    || info.len() > 4096
                    || info.nlink() != 1
                    || info.uid() != unsafe { libc::getuid() }
                    || info.mode() & 0o077 != 0
                {
                    return Err("Unsafe Git cadence state".into());
                }
                let mut data = Vec::new();
                file.take(4097)
                    .read_to_end(&mut data)
                    .map_err(|error| error.to_string())?;
                let value: serde_json::Value =
                    serde_json::from_slice(&data).map_err(|error| error.to_string())?;
                if value["schemaVersion"] != 1
                    || value.as_object().is_none_or(|fields| fields.len() != 2)
                {
                    return Err("Unsupported Git cadence state".into());
                }
                previous = Some(
                    value["lastAttemptMs"]
                        .as_i64()
                        .filter(|value| *value >= 0)
                        .ok_or("Malformed Git cadence state")?,
                );
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
        let rollback = previous.is_some_and(|at| at > now);
        if !rollback
            && minimum_seconds > 0
            && previous.is_some_and(|at| now - at < (minimum_seconds * 1000) as i64)
        {
            return Ok(false);
        }
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let temporary = std::ffi::CString::new(format!(
            ".git-cadence-{}-{}-{}.tmp",
            std::process::id(),
            now,
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
        .map_err(|error| error.to_string())?;
        let result = (|| {
            let fd = unsafe {
                libc::openat(
                    self.directory_file.as_raw_fd(),
                    temporary.as_ptr(),
                    libc::O_WRONLY
                        | libc::O_CREAT
                        | libc::O_EXCL
                        | libc::O_NOFOLLOW
                        | libc::O_CLOEXEC,
                    0o600,
                )
            };
            if fd < 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let mut file = unsafe { File::from_raw_fd(fd) };
            let bytes =
                serde_json::to_vec(&serde_json::json!({"schemaVersion": 1, "lastAttemptMs": now}))
                    .map_err(|error| error.to_string())?;
            file.write_all(&bytes)
                .and_then(|()| file.sync_all())
                .map_err(|error| error.to_string())?;
            if unsafe {
                libc::renameat(
                    self.directory_file.as_raw_fd(),
                    temporary.as_ptr(),
                    self.directory_file.as_raw_fd(),
                    name.as_ptr(),
                )
            } < 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            self.directory_file
                .sync_all()
                .map_err(|error| error.to_string())
        })();
        // Failed private temporary data is retained for diagnosis, never removed
        // merely because a guessed filename exists. The lock inode is untouched.
        result?;
        Ok(!rollback || minimum_seconds == 0)
    }
}

fn inherit(command: &mut Command, fd: RawFd) {
    // Toggle only in this exact child's pre-exec context, never globally.
    unsafe {
        command.pre_exec(move || {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags < 0 || libc::fcntl(fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

/// Used before stdio configuration by the existing managed Git boundary.
pub(crate) fn protect_git(original: Command) -> Result<Command, String> {
    let Some(fd) = ACTIVE.with(Cell::get) else {
        return Ok(original);
    };
    let mut protected = crate::managed_git_tools::python_command()?;
    protected
        .args(["-I", "-B", "-c", EXECUTOR, "native"])
        .arg(fd.to_string())
        .args(["120", EXECUTOR])
        .arg(original.get_program())
        .args(original.get_args());
    for (key, value) in original.get_envs() {
        if let Some(value) = value {
            protected.env(key, value);
        } else {
            protected.env_remove(key);
        }
    }
    if let Some(directory) = original.get_current_dir() {
        protected.current_dir(directory);
    }
    inherit(&mut protected, fd);
    Ok(protected)
}

/// Only the exact summary helper receives the FD and validates its lock inode.
pub(crate) fn inherit_summary(command: &mut Command) {
    if let Some(fd) = ACTIVE.with(Cell::get) {
        command.env("PIVAN_WORKSPACE_EFFECT_FD", fd.to_string());
        inherit(command, fd);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::os::unix::net::UnixListener;
    use std::process::{Output, Stdio};

    fn probe(root: &Path, wait: f64) -> Output {
        let module =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent");
        crate::managed_git_tools::python_command().unwrap()
            .args(["-I", "-B", "-c", "import sys; sys.path.insert(0,sys.argv[1]); import workspace_effects as e\ntry:\n with e.effect(sys.argv[2],wait=float(sys.argv[3])): print('entered')\nexcept e.Busy: print('busy')"])
            .arg(module).arg(root).arg(wait.to_string()).output().unwrap()
    }

    #[test]
    fn native_python_alias_isolation_release_and_stable_inode() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let aliases = tempfile::tempdir().unwrap();
        let alias = aliases.path().join("alias");
        std::os::unix::fs::symlink(first.path(), &alias).unwrap();
        let guard = acquire(first.path(), false).unwrap().unwrap();
        let path = first
            .path()
            .join("tmp/.pivan-maintenance/workspace-git-v1.lock");
        let inode = path.metadata().unwrap().ino();
        assert_eq!(probe(&alias, 0.0).stdout, b"busy\n");
        assert_eq!(probe(second.path(), 0.0).stdout, b"entered\n");
        drop(guard);
        assert_eq!(probe(first.path(), 0.0).stdout, b"entered\n");
        assert_eq!(path.metadata().unwrap().ino(), inode);
        // File existence/content is never ownership; acquisition cannot truncate.
        std::fs::write(&path, "stale diagnostic pid=1 timestamp=old").unwrap();
        drop(acquire(first.path(), false).unwrap().unwrap());
        assert_eq!(
            std::fs::read_to_string(path).unwrap(),
            "stale diagnostic pid=1 timestamp=old"
        );
    }

    #[test]
    fn native_python_git_metadata_key_and_cadence_agree() {
        let _environment = crate::test_support::env_guard();
        let root = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let logs = tempfile::tempdir().unwrap();
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(root.path(), home.path());
        let _logs = crate::test_support::EnvVarGuard::set(
            "PIVAN_STATE_LOG_DIR",
            logs.path().to_str().unwrap(),
        );
        let output = crate::managed_git_tools::command("git")
            .arg("init")
            .arg(root.path())
            .output()
            .unwrap();
        assert!(output.status.success());
        let guard = acquire(root.path(), false).unwrap().unwrap();
        assert_eq!(probe(root.path(), 0.0).stdout, b"busy\n");
        assert!(guard.git_attempt(60).unwrap());
        assert!(!guard.git_attempt(60).unwrap());
        let path = guard
            .directory
            .join(format!("{}git-background-cadence-v1.json", guard.prefix));
        let inode = guard._file.metadata().unwrap().ino();
        drop(guard);
        let module =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/agent");
        let output = crate::managed_git_tools::python_command().unwrap()
            .args(["-I", "-B", "-c", "import sys; sys.path.insert(0,sys.argv[1]); import workspace_effects as e\nwith e.effect(sys.argv[2]): print(e.cadence(sys.argv[2],'git-background',60000)>0)"])
            .arg(module).arg(root.path()).output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(output.stdout, b"True\n");
        let guard = acquire(root.path(), false).unwrap().unwrap();
        assert_eq!(guard._file.metadata().unwrap().ino(), inode);
        assert!(!root.path().join("tmp").exists());
        std::fs::write(&path, "malformed").unwrap();
        assert!(guard.git_attempt(60).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "malformed");
    }

    #[test]
    fn cadence_rejects_nonprivate_state_without_replacing_it() {
        let root = tempfile::tempdir().unwrap();
        let guard = acquire(root.path(), false).unwrap().unwrap();
        assert!(guard.git_attempt(60).unwrap());
        let path = guard.directory.join("git-background-cadence-v1.json");
        let bytes = std::fs::read(&path).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(guard.git_attempt(0).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
    }

    #[test]
    fn unrelated_exec_does_not_keep_native_guard() {
        let root = tempfile::tempdir().unwrap();
        let guard = acquire(root.path(), false).unwrap().unwrap();
        let mut unrelated = Command::new("/bin/cat")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        drop(guard);
        assert_eq!(probe(root.path(), 0.0).stdout, b"entered\n");
        unrelated.kill().unwrap();
        unrelated.wait().unwrap();
    }

    #[test]
    fn namespace_redirect_after_open_is_refused_without_replacing_lock() {
        let root = tempfile::tempdir().unwrap();
        let state = root.path().join("tmp/.pivan-maintenance");
        std::fs::create_dir_all(&state).unwrap();
        let path = state.join("workspace-git-v1.lock");
        let owner = File::options()
            .read(true)
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .unwrap();
        assert_eq!(
            unsafe { libc::flock(owner.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        let inode = owner.metadata().unwrap().ino();
        let (opened_tx, opened_rx) = std::sync::mpsc::channel();
        let (continue_tx, continue_rx) = std::sync::mpsc::channel();
        let target = root.path().to_path_buf();
        let contender = std::thread::spawn(move || {
            acquire_after_open(&target, true, || {
                opened_tx.send(()).unwrap();
                continue_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            })
            .is_err()
        });
        opened_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let moved = root.path().join("tmp/held-maintenance");
        std::fs::rename(&state, &moved).unwrap();
        std::os::unix::fs::symlink(&moved, &state).unwrap();
        drop(owner);
        continue_tx.send(()).unwrap();
        assert!(contender.join().unwrap());
        assert_eq!(
            moved
                .join("workspace-git-v1.lock")
                .metadata()
                .unwrap()
                .ino(),
            inode
        );
    }

    #[test]
    fn simultaneous_first_native_admissions_keep_one_inode() {
        let root = tempfile::tempdir().unwrap();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(4));
        let contenders = (0..4)
            .map(|_| {
                let root = root.path().to_path_buf();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    let guard = acquire(&root, true).unwrap().unwrap();
                    let marker = root.join("inside");
                    let file = File::options()
                        .write(true)
                        .create_new(true)
                        .open(&marker)
                        .unwrap();
                    std::thread::sleep(Duration::from_millis(20));
                    drop(file);
                    std::fs::remove_file(marker).unwrap();
                    guard._file.metadata().unwrap().ino()
                })
            })
            .collect::<Vec<_>>();
        let inodes = contenders
            .into_iter()
            .map(|thread| thread.join().unwrap())
            .collect::<Vec<_>>();
        assert!(inodes.iter().all(|inode| *inode == inodes[0]));
        assert_eq!(
            root.path()
                .join("tmp/.pivan-maintenance/workspace-git-v1.lock")
                .metadata()
                .unwrap()
                .ino(),
            inodes[0]
        );
    }

    #[test]
    fn unsafe_inode_is_error_not_contention() {
        let root = tempfile::tempdir().unwrap();
        let state = root.path().join("tmp/.pivan-maintenance");
        std::fs::create_dir_all(&state).unwrap();
        std::os::unix::fs::symlink(
            root.path().join("other"),
            state.join("workspace-git-v1.lock"),
        )
        .unwrap();
        assert!(acquire(root.path(), false).is_err());
        assert!(!root.path().join("other").exists());
    }

    #[test]
    fn protected_native_owner_fixture() {
        let Some(root) = std::env::var_os("PIVAN_EFFECT_FIXTURE_ROOT") else {
            return;
        };
        let root = Path::new(&root);
        let _guard = acquire(root, false).unwrap().unwrap();
        let mut actual = crate::managed_git_tools::python_command().unwrap();
        actual.args(["-I", "-B", "-c", "import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(b'ready'); s.recv(2); s.sendall(b'done'); s.close()"])
            .arg(root.join("event.sock"));
        let output = protect_git(actual).unwrap().output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn native_parent_crash_retains_protected_executor_until_settled() {
        let root = tempfile::tempdir().unwrap();
        let listener = UnixListener::bind(root.path().join("event.sock")).unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut owner = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "workspace_effects::tests::protected_native_owner_fixture",
                "--nocapture",
            ])
            .env("PIVAN_EFFECT_FIXTURE_ROOT", root.path())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(15);
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error)
                    if error.kind() == std::io::ErrorKind::WouldBlock
                        && Instant::now() < deadline =>
                {
                    std::thread::sleep(Duration::from_millis(10))
                }
                Err(error) => {
                    let _ = owner.kill();
                    let output = owner.wait_with_output().unwrap();
                    panic!(
                        "protected child handshake failed: {error}; {}",
                        String::from_utf8_lossy(&output.stderr)
                    );
                }
            }
        };
        stream.set_nonblocking(false).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut ready = [0; 5];
        stream.read_exact(&mut ready).unwrap();
        assert_eq!(&ready, b"ready");
        // A genuine second native process cannot enter or timer-steal from this
        // live owner. The finite interactive wait leaves that owner untouched.
        let started = Instant::now();
        assert!(acquire(root.path(), true).unwrap().is_none());
        assert!(started.elapsed() < Duration::from_secs(7));
        owner.kill().unwrap();
        owner.wait().unwrap();
        assert_eq!(probe(root.path(), 0.0).stdout, b"busy\n");
        stream.write_all(b"go").unwrap();
        let mut done = [0; 4];
        stream.read_exact(&mut done).unwrap();
        assert_eq!(&done, b"done");
        assert_eq!(probe(root.path(), 3.0).stdout, b"entered\n");
    }
}
