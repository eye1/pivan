use std::cell::Cell;
use std::io;
use std::net::Shutdown;
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;

struct Child {
    pid: libc::pid_t,
    release: UnixStream,
}

impl Child {
    fn fork() -> io::Result<Self> {
        let (release, wait) = UnixStream::pair()?;
        let (release_fd, wait_fd) = (release.as_raw_fd(), wait.as_raw_fd());
        let mut byte = 0u8;
        let pid = unsafe { libc::fork() };
        if pid == 0 {
            unsafe {
                libc::close(release_fd);
                let size = libc::read(wait_fd, (&mut byte as *mut u8).cast(), 1);
                libc::_exit(if size == 0 { 0 } else { 1 });
            }
        }
        if pid < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self { pid, release })
    }
}

impl Drop for Child {
    fn drop(&mut self) {
        drop(self.release.shutdown(Shutdown::Write));
        let mut status = 0;
        loop {
            let reaped = unsafe { libc::waitpid(self.pid, &mut status, 0) };
            if reaped == self.pid {
                assert!(libc::WIFEXITED(status) && libc::WEXITSTATUS(status) == 0);
                return;
            }
            let error = io::Error::last_os_error();
            if error.kind() != io::ErrorKind::Interrupted {
                panic!("Could not reap lock-inheriting test child: {error}");
            }
        }
    }
}

enum Probe {
    Idle,
    Armed,
    Forked(io::Result<Child>),
}

thread_local! {
    static PROBE: Cell<Probe> = const { Cell::new(Probe::Idle) };
}

pub(crate) fn after_lock_acquired() {
    if matches!(PROBE.replace(Probe::Idle), Probe::Armed) {
        PROBE.set(Probe::Forked(Child::fork()));
    }
}

pub(crate) fn check_while_child_holds_descriptors<T>(
    first_write: impl FnOnce(),
    next_write: impl FnOnce() -> T,
) -> T {
    PROBE.set(Probe::Armed);
    first_write();
    let Probe::Forked(child) = PROBE.replace(Probe::Idle) else {
        panic!("First write did not acquire the writer lock");
    };
    let child = child.expect("Fork under the writer lock");
    let result = next_write();
    drop(child);
    result
}
