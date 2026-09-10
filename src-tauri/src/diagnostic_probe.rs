//! Bounded, non-interactive subprocess output for read-only diagnostics.
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

const OUTPUT_LIMIT: u64 = 16 * 1024;

fn reader(pipe: impl Read + Send + 'static) -> Receiver<Result<String, String>> {
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = pipe.take(OUTPUT_LIMIT + 1).read_to_end(&mut bytes);
        let result = match result {
            Err(error) => Err(error.to_string()),
            Ok(_) if bytes.len() as u64 > OUTPUT_LIMIT => {
                Err("diagnostic output limit exceeded".into())
            }
            Ok(_) => Ok(String::from_utf8_lossy(&bytes).trim().to_string()),
        };
        let _ = sender.send(result);
    });
    receiver
}

pub(crate) fn output(command: &mut Command, timeout: Duration) -> Result<String, String> {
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
    let stdout = reader(child.stdout.take().ok_or("missing diagnostic stdout")?);
    let stderr = reader(child.stderr.take().ok_or("missing diagnostic stderr")?);
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            Ok(None) => break Err("diagnostic probe timed out".to_string()),
            Err(error) => break Err(error.to_string()),
        }
    };
    // Also close inherited pipes held by descendants; never wait indefinitely
    // for a version wrapper that leaves children running.
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
    let status = status?;
    let receive = |receiver: Receiver<Result<String, String>>| {
        receiver
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| "diagnostic output timed out".to_string())?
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
mod tests {
    use super::*;

    fn probe(script: &str) -> Result<String, String> {
        output(
            Command::new("/bin/sh").args(["-c", script]),
            Duration::from_millis(200),
        )
    }

    #[test]
    fn captures_success_and_reports_failure_without_inventing_output() {
        assert_eq!(probe("printf '1.2.3\\n'"), Ok("1.2.3".into()));
        assert!(probe("exit 0").unwrap_err().contains("no version"));
        assert!(probe("echo rejected >&2; exit 1")
            .unwrap_err()
            .contains("rejected"));
    }

    #[test]
    fn bounds_time_output_and_descendant_pipes() {
        let start = Instant::now();
        assert!(probe("sleep 20").unwrap_err().contains("timed out"));
        assert!(start.elapsed() < Duration::from_secs(2));
        assert!(probe("yes x").is_err());
        assert_eq!(probe("sleep 20 & printf '1.2.3'"), Ok("1.2.3".into()));
    }
}
