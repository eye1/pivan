use std::io;
use std::process::{Child, ExitStatus};

pub(crate) fn stop(child: &mut Child, tag: &str) -> io::Result<()> {
    match child.kill() {
        Err(error) if error.raw_os_error() == Some(libc::ESRCH) => Ok(()),
        result => result.inspect_err(|error| {
            eprintln!("[{tag}] Could not stop child: {:?}", error.kind());
        }),
    }
}

pub(crate) fn reap(child: &mut Child, terminate: bool, tag: &str) -> io::Result<ExitStatus> {
    if terminate {
        stop(child, tag)?;
    }
    child.wait().inspect_err(|error| {
        eprintln!("[{tag}] Could not reap child: {:?}", error.kind());
    })
}
