use super::*;
fn domain(pid: u32, services: &str) -> String {
    format!("pid/{pid} = {{\n\thandle = {pid}\n\tcreator = Test[{pid}]\n\tservices = {{\n{services}\t}}\n}}\n")
}
#[test]
fn per_host_domains_exclude_other_hosts_regardless_of_shared_coalition_or_age() {
    let a = parse_domain(
        &domain(
            10,
            "\t\t20 - com.apple.WebKit.WebContent.A\n\t\t0 - com.apple.WebKit.GPU\n",
        ),
        10,
    )
    .unwrap();
    let b = parse_domain(&domain(11, "\t\t21 - com.apple.WebKit.WebContent.B\n"), 11).unwrap();
    assert_eq!(a.iter().map(|p| p.pid).collect::<Vec<_>>(), [10, 20]);
    assert_eq!(b.iter().map(|p| p.pid).collect::<Vec<_>>(), [11, 21]);
}
#[test]
fn empty_verified_domain_differs_from_missing_or_malformed_discovery() {
    assert_eq!(parse_domain(&domain(10, ""), 10).unwrap().len(), 1);
    for text in [
        String::new(),
        domain(11, ""),
        domain(10, "\t\tnot-a-pid - com.apple.WebKit.WebContent.A\n"),
        domain(10, "").replace("\tservices = {", "\tservice stubs = {"),
    ] {
        assert!(parse_domain(&text, 10).is_err());
    }
    let duplicate = domain(
        10,
        "\t\t20 - com.apple.WebKit.WebContent.A\n\t\t20 - com.apple.WebKit.WebContent.B\n",
    );
    assert!(parse_domain(&duplicate, 10).is_err());
}
#[cfg(unix)]
#[test]
fn drains_more_than_pipe_capacity_on_both_streams() {
    let mut cmd = Command::new("sh");
    cmd.args([
        "-c",
        "head -c 1048576 /dev/zero; head -c 1048576 /dev/zero >&2",
    ]);
    assert_eq!(
        run_bounded(&mut cmd, Duration::from_secs(5)).unwrap().len(),
        1_048_576
    );
}
#[cfg(unix)]
#[test]
fn timeout_and_output_limit_are_bounded() {
    let started = Instant::now();
    assert!(run_bounded(
        Command::new("sh").args(["-c", "exec sleep 10"]),
        Duration::from_millis(50)
    )
    .unwrap_err()
    .contains("timed out"));
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(run_bounded(
        Command::new("sh").args(["-c", "head -c 5000000 /dev/zero"]),
        Duration::from_secs(5)
    )
    .unwrap_err()
    .contains("output limit"));
}
#[cfg(target_os = "macos")]
#[test]
fn public_native_api_returns_self_identity_and_footprint() {
    let sample = usage(std::process::id()).unwrap();
    assert!(sample.start > 0);
    assert!(sample.footprint_kb > 0);
    assert!(usage(u32::MAX).is_err());
}
