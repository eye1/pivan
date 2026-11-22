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
fn cancellation_kills_and_reaps_held_work() {
    let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = cancelled.clone();
    let cancel = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(30));
        flag.store(true, std::sync::atomic::Ordering::Release);
    });
    let start = Instant::now();
    let result = output_cancellable(
        Command::new("/bin/sh").args(["-c", "sleep 20"]),
        Duration::from_secs(5),
        &cancelled,
        OUTPUT_LIMIT,
    );
    assert!(cancel.join().is_ok());
    assert!(result.unwrap_err().contains("cancelled"));
    assert!(start.elapsed() < Duration::from_secs(2));
}

#[test]
fn bounds_time_output_and_descendant_pipes() {
    let start = Instant::now();
    assert!(probe("sleep 20").unwrap_err().contains("timed out"));
    assert!(start.elapsed() < Duration::from_secs(2));
    assert!(probe("yes x").is_err());
    assert_eq!(probe("sleep 20 & printf '1.2.3'"), Ok("1.2.3".into()));
}
