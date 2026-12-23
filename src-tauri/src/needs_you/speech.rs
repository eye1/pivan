use std::{
    io::{self, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, SyncSender, TrySendError},
        Arc, Mutex, OnceLock,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const CAPACITY: usize = 8;
const SOUND_DELAY: Duration = Duration::from_millis(1500);
const SPEECH_LIMIT: Duration = Duration::from_secs(30);
const POLL: Duration = Duration::from_millis(25);
const MAX_PIPE_WRITE: usize = 512;
static SPEAKER: OnceLock<Option<Speaker>> = OnceLock::new();

pub(super) fn enqueue(body: &str, accepted_at: Instant) -> Option<Receiver<()>> {
    SPEAKER
        .get_or_init(|| {
            Speaker::start(|text, exiting| {
                speak(Path::new("/usr/bin/say"), text, SPEECH_LIMIT, exiting)
            })
            .inspect_err(|error| {
                eprintln!("[notifications] Could not start speaker: {}", error.kind())
            })
            .ok()
        })
        .as_ref()?
        .enqueue(body, accepted_at + SOUND_DELAY)
}

pub(super) fn shutdown() {
    if let Some(speaker) = SPEAKER.get_or_init(|| None) {
        speaker.shutdown();
    }
}

struct Utterance {
    text: String,
    not_before: Instant,
    done: mpsc::Sender<()>,
}

struct Worker {
    sender: SyncSender<Utterance>,
    thread: JoinHandle<()>,
}

struct Speaker {
    worker: Mutex<Option<Worker>>,
    exiting: Arc<AtomicBool>,
}

impl Speaker {
    fn start(mut play: impl FnMut(&str, &AtomicBool) + Send + 'static) -> io::Result<Self> {
        let (sender, receiver) = mpsc::sync_channel::<Utterance>(CAPACITY);
        let exiting = Arc::new(AtomicBool::new(false));
        let stop = exiting.clone();
        let worker = thread::Builder::new()
            .name("notification-speech".into())
            .spawn(move || {
                while let Ok(message) = receiver.recv() {
                    while !stop.load(Ordering::Acquire) && Instant::now() < message.not_before {
                        thread::park_timeout(
                            message.not_before.saturating_duration_since(Instant::now()),
                        );
                    }
                    if stop.load(Ordering::Acquire) {
                        break;
                    }
                    play(&message.text, &stop);
                    message.done.send(()).ok();
                }
            })?;
        Ok(Self {
            worker: Mutex::new(Some(Worker {
                sender,
                thread: worker,
            })),
            exiting,
        })
    }

    fn enqueue(&self, body: &str, not_before: Instant) -> Option<Receiver<()>> {
        if body.len() > MAX_PIPE_WRITE {
            eprintln!("[notifications] Speech input exceeds the pipe write limit");
            return None;
        }
        let (done, completion) = mpsc::channel();
        let worker = self.worker.lock().ok()?;
        match worker.as_ref()?.sender.try_send(Utterance {
            text: body.replace(['[', ']'], " "),
            not_before,
            done,
        }) {
            Ok(()) => Some(completion),
            Err(TrySendError::Full(_)) => {
                eprintln!("[notifications] Speech queue is full");
                None
            }
            Err(TrySendError::Disconnected(_)) => {
                eprintln!("[notifications] Speech worker is unavailable");
                None
            }
        }
    }

    fn shutdown(&self) {
        let Some(Worker { sender, thread }) =
            self.worker.lock().ok().and_then(|mut slot| slot.take())
        else {
            return;
        };
        self.exiting.store(true, Ordering::Release);
        drop(sender);
        thread.thread().unpark();
        thread.join().ok();
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Playback {
    Finished,
    Failed,
    TimedOut,
    Stopped,
}

fn speak(program: &Path, text: &str, limit: Duration, exiting: &AtomicBool) {
    match play(program, text, limit, exiting) {
        Ok(Playback::Finished | Playback::Stopped) => {}
        Ok(Playback::Failed) => eprintln!("[notifications] Speech process failed"),
        Ok(Playback::TimedOut) => eprintln!("[notifications] Speech timed out"),
        Err(error) => eprintln!("[notifications] Speech I/O failed: {}", error.kind()),
    }
}

fn play(program: &Path, text: &str, limit: Duration, exiting: &AtomicBool) -> io::Result<Playback> {
    let deadline = Instant::now() + limit;
    let mut child = Command::new(program)
        .args(["-f", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let written = child
        .stdin
        .take()
        .ok_or_else(|| io::Error::other("speech stdin unavailable"))
        .and_then(|mut pipe| pipe.write_all(text.as_bytes()));
    if let Err(error) = written {
        stop_child(&mut child)?;
        return Err(error);
    }
    loop {
        if exiting.load(Ordering::Acquire) {
            stop_child(&mut child)?;
            return Ok(Playback::Stopped);
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                return Ok(if status.success() {
                    Playback::Finished
                } else {
                    Playback::Failed
                })
            }
            Ok(None) => {}
            Err(error) => {
                stop_child(&mut child)?;
                return Err(error);
            }
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            stop_child(&mut child)?;
            return Ok(Playback::TimedOut);
        }
        thread::park_timeout(POLL.min(remaining));
    }
}

fn stop_child(child: &mut Child) -> io::Result<()> {
    let killed = child.kill();
    if let Err(error) = killed {
        if child.try_wait()?.is_none() {
            return Err(error);
        }
    }
    child.wait()?;
    Ok(())
}

#[cfg(test)]
mod tests;
