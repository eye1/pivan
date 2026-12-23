use super::*;
use std::{fs, os::unix::fs::PermissionsExt, path::PathBuf};

const WAIT: Duration = Duration::from_secs(3);

fn program(dir: &tempfile::TempDir, script: &str) -> PathBuf {
    let path = dir.path().join("fake-voice");
    fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
    path
}

#[test]
fn one_worker_sanitizes_and_drains_in_order_without_overlap() {
    let (started, playing) = mpsc::channel();
    let (resume, next) = mpsc::channel();
    let worker = Speaker::start(move |text, _| {
        started.send((text.to_owned(), Instant::now())).unwrap();
        next.recv_timeout(WAIT).unwrap();
    })
    .unwrap();
    let not_before = Instant::now() + Duration::from_millis(40);
    let first = worker
        .enqueue("alpha [[slnc 5000]] bravo", not_before)
        .unwrap();
    let (text, started_at) = playing.recv_timeout(WAIT).unwrap();
    assert!(started_at >= not_before);
    assert_eq!(text, "alpha   slnc 5000   bravo");

    let now = Instant::now();
    let queued: Vec<_> = (0..CAPACITY)
        .map(|i| worker.enqueue(&i.to_string(), now).unwrap())
        .collect();
    assert!(worker.enqueue("overflow", now).is_none());
    assert!(playing.try_recv().is_err());
    assert!(first.try_recv().is_err());
    resume.send(()).unwrap();
    first.recv_timeout(WAIT).unwrap();
    for (i, completion) in queued.into_iter().enumerate() {
        assert_eq!(playing.recv_timeout(WAIT).unwrap().0, i.to_string());
        resume.send(()).unwrap();
        completion.recv_timeout(WAIT).unwrap();
    }
    worker.shutdown();
}

#[test]
fn text_goes_to_stdin_and_process_exit_is_observed() {
    let dir = tempfile::tempdir().unwrap();
    let exiting = AtomicBool::new(false);
    assert_eq!(
        play(&dir.path().join("missing"), "", WAIT, &exiting)
            .unwrap_err()
            .kind(),
        io::ErrorKind::NotFound
    );
    let voice = program(
        &dir,
        r#"test "$#:$1:$2" = '2:-f:-' && test "$(cat)" = '-v not a voice: café'"#,
    );
    assert_eq!(
        play(&voice, "-v not a voice: café", WAIT, &exiting).unwrap(),
        Playback::Finished
    );
    assert_eq!(
        play(&voice, "wrong body", WAIT, &exiting).unwrap(),
        Playback::Failed
    );
}

fn hanging_program(dir: &tempfile::TempDir) -> PathBuf {
    program(
        dir,
        r#"echo "$$" > "${0%/*}/pid"
while :; do :; done"#,
    )
}

fn assert_reaped(dir: &tempfile::TempDir) {
    let pid = fs::read_to_string(dir.path().join("pid"))
        .unwrap()
        .trim()
        .parse::<i32>()
        .unwrap();
    assert_eq!(unsafe { libc::kill(pid, 0) }, -1);
    assert_eq!(io::Error::last_os_error().raw_os_error(), Some(libc::ESRCH));
}

#[test]
fn deadline_kills_and_reaps_the_running_process() {
    let dir = tempfile::tempdir().unwrap();
    let limit = Duration::from_millis(500);
    assert_eq!(
        play(
            &hanging_program(&dir),
            "hello",
            limit,
            &AtomicBool::new(false)
        )
        .unwrap(),
        Playback::TimedOut
    );
    assert_reaped(&dir);
}

#[test]
fn shutdown_kills_the_current_process_and_drops_the_queue() {
    let dir = tempfile::tempdir().unwrap();
    let voice = hanging_program(&dir);
    let (outcome, result) = mpsc::channel();
    let worker = Speaker::start(move |text, exiting| {
        outcome
            .send(play(&voice, text, SPEECH_LIMIT, exiting).unwrap())
            .unwrap();
    })
    .unwrap();
    let first = worker.enqueue("running", Instant::now()).unwrap();
    let deadline = Instant::now() + WAIT;
    while !dir.path().join("pid").exists() && Instant::now() < deadline {
        thread::sleep(POLL);
    }
    let pending = worker.enqueue("do not play", Instant::now()).unwrap();
    worker.shutdown();
    assert_eq!(result.recv().unwrap(), Playback::Stopped);
    assert!(result.recv().is_err());
    first.recv().unwrap();
    assert!(pending.recv().is_err());
    assert!(worker.enqueue("too late", Instant::now()).is_none());
    assert_reaped(&dir);
}
