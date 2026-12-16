use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

const OUTPUT_LIMIT: u64 = 16 * 1024;

fn reader(pipe: impl Read + Send + 'static, limit: u64) -> Receiver<Result<String, String>> {
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = pipe.take(limit + 1).read_to_end(&mut bytes);
        let result = match result {
            Err(error) => Err(error.to_string()),
            Ok(_) if bytes.len() as u64 > limit => Err("diagnostic output limit exceeded".into()),
            Ok(_) => Ok(String::from_utf8_lossy(&bytes).trim().to_string()),
        };
        let _probe_stopped_receiving = sender.send(result);
    });
    receiver
}

pub(crate) fn output(command: &mut Command, timeout: Duration) -> Result<String, String> {
    output_cancellable(
        command,
        timeout,
        &std::sync::atomic::AtomicBool::new(false),
        OUTPUT_LIMIT,
    )
}

pub(crate) fn output_cancellable(
    command: &mut Command,
    timeout: Duration,
    cancelled: &std::sync::atomic::AtomicBool,
    limit: u64,
) -> Result<String, String> {
    if cancelled.load(std::sync::atomic::Ordering::Acquire) {
        return Err("diagnostic probe cancelled".into());
    }
    command
        .env_remove("BASH_ENV")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|error| error.to_string())?;
    let stdout = reader(
        child.stdout.take().ok_or("missing diagnostic stdout")?,
        limit,
    );
    let stderr = reader(
        child.stderr.take().ok_or("missing diagnostic stderr")?,
        OUTPUT_LIMIT,
    );
    let deadline = Instant::now() + timeout;
    let status = loop {
        if cancelled.load(std::sync::atomic::Ordering::Acquire) {
            #[cfg(unix)]
            if let Ok(group) = i32::try_from(child.id()) {
                unsafe { libc::kill(-group, libc::SIGTERM) };
            }
            let grace = Instant::now() + Duration::from_secs(1);
            while matches!(child.try_wait(), Ok(None)) && Instant::now() < grace {
                std::thread::sleep(Duration::from_millis(10));
            }
            break Err("diagnostic probe cancelled".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            Ok(None) => break Err("diagnostic probe timed out".to_string()),
            Err(error) => break Err(error.to_string()),
        }
    };
    #[cfg(unix)]
    if let Ok(group) = i32::try_from(child.id()) {
        unsafe { libc::kill(-group, libc::SIGKILL) };
    }
    crate::child_process::reap(&mut child, true, "diagnostic-probe").ok();
    let status = status?;
    let receive = |receiver: Receiver<Result<String, String>>| {
        receiver
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_e| "diagnostic output timed out".to_string())?
    };
    let stdout = receive(stdout)?;
    let stderr = receive(stderr)?;
    if !status.success() {
        return Err(if stderr.is_empty() {
            format!("diagnostic probe exited with {status}")
        } else {
            stderr
        });
    }
    if stdout.is_empty() {
        return Err("diagnostic probe returned no version/output".into());
    }
    Ok(stdout)
}

#[cfg(all(test, unix))]
mod tests;
