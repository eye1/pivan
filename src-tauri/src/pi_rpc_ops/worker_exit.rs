use super::recovery;
use crate::keep_awake::Service;
use std::{
    io,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    process::Child,
    ptr::{null, null_mut},
    sync::Arc,
};
use tauri::{AppHandle, Manager, Runtime};

pub(super) fn track_work<R: Runtime>(
    child: &Child,
    recovery: &recovery::Shared,
    app: &AppHandle<R>,
) {
    let Some(service) = app.try_state::<Service>() else {
        return;
    };
    if let Ok(mut live) = recovery.lock() {
        live.attach_work(service.session());
    }
    let weak = Arc::downgrade(recovery);
    if let Err(error) = observe(child, move || {
        if let Some(recovery) = weak.upgrade() {
            if let Ok(mut live) = recovery.lock() {
                live.disconnect_work();
            }
        }
    }) {
        eprintln!(
            "[keep awake] Could not observe Pi worker exit: {}",
            error.kind()
        );
        if let Ok(mut live) = recovery.lock() {
            live.disconnect_work();
        }
    }
}

pub(super) fn observe(child: &Child, exited: impl FnOnce() + Send + 'static) -> io::Result<()> {
    let queue = unsafe { libc::kqueue() };
    if queue < 0 {
        return Err(io::Error::last_os_error());
    }
    let queue = unsafe { OwnedFd::from_raw_fd(queue) };
    let mut event = unsafe { std::mem::zeroed::<libc::kevent>() };
    event.ident = child.id() as _;
    event.filter = libc::EVFILT_PROC;
    event.flags = libc::EV_ADD | libc::EV_ONESHOT;
    event.fflags = libc::NOTE_EXIT;
    if unsafe { libc::kevent(queue.as_raw_fd(), &event, 1, null_mut(), 0, null()) } < 0 {
        let error = io::Error::last_os_error();
        if error.raw_os_error() != Some(libc::ESRCH) {
            return Err(error);
        }
        exited();
        return Ok(());
    }
    std::thread::Builder::new()
        .name("pi-worker-exit".into())
        .spawn(move || {
            let mut event = unsafe { std::mem::zeroed::<libc::kevent>() };
            loop {
                let result =
                    unsafe { libc::kevent(queue.as_raw_fd(), null(), 0, &mut event, 1, null()) };
                if result >= 0 || io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
                    break;
                }
            }
            exited();
        })?;
    Ok(())
}

#[cfg(test)]
mod tests;
