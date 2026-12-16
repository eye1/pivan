use std::io::Read;
use std::process::{Child, ExitStatus};
use std::thread;

pub(super) fn stop_probe_child(child: &mut Child) -> Option<ExitStatus> {
    crate::child_process::reap(child, true, "prerequisite").ok()
}

pub(super) fn read_child_pipe(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Err(error) = pipe.read_to_end(&mut bytes) {
            eprintln!(
                "[prerequisite] Probe output is incomplete: {:?}",
                error.kind()
            );
        }
        String::from_utf8_lossy(&bytes).into_owned()
    })
}

pub(super) fn join_child_pipe(handle: Option<thread::JoinHandle<String>>) -> String {
    handle
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default()
}
