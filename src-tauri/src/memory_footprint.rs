//! Physical-footprint collection and verified per-host XPC attribution.
//! No private APIs, coalition/name/age ownership heuristics, or resident-size fallback.
use std::collections::{BTreeMap, HashSet};
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub(super) const TIMEOUT: Duration = Duration::from_millis(7_500);
const OUTPUT_LIMIT: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Process {
    pub(super) pid: u32,
    pub(super) kind: Kind,
    pub(super) service: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Kind {
    App,
    WebContent,
    Gpu,
    Networking,
}

#[derive(Clone, Debug)]
pub(super) struct Usage {
    pub(super) start: u64,
    pub(super) footprint_kb: u64,
}

pub(super) fn parse_domain(raw: &str, app_pid: u32) -> Result<Vec<Process>, String> {
    let lines: Vec<_> = raw.lines().collect();
    if lines.first().copied() != Some(format!("pid/{app_pid} = {{").as_str())
        || !lines.contains(&format!("\thandle = {app_pid}").as_str())
        || !lines
            .iter()
            .any(|line| line.starts_with("\tcreator = ") && line.ends_with(&format!("[{app_pid}]")))
        || lines.last().copied() != Some("}")
    {
        return Err("launchd PID domain identity unavailable".into());
    }
    let starts: Vec<_> = lines
        .iter()
        .enumerate()
        .filter(|(_, line)| **line == "\tservices = {")
        .map(|(i, _)| i)
        .collect();
    if starts.len() != 1 {
        return Err("launchd services block unavailable".into());
    }
    let mut processes = vec![Process {
        pid: app_pid,
        kind: Kind::App,
        service: format!("pid/{app_pid}"),
    }];
    let mut pids = HashSet::from([app_pid]);
    let mut services = HashSet::new();
    let mut closed = false;
    for line in &lines[starts[0] + 1..] {
        if *line == "\t}" {
            closed = true;
            break;
        }
        let fields: Vec<_> = line.split_whitespace().collect();
        if fields.len() != 3 {
            return Err("malformed launchd service row".into());
        }
        let pid: u32 = fields[0]
            .parse()
            .map_err(|_| "invalid launchd service PID")?;
        let name = fields[2];
        let kind = if name == "com.apple.WebKit.WebContent"
            || name.starts_with("com.apple.WebKit.WebContent.")
        {
            Some(Kind::WebContent)
        } else if name == "com.apple.WebKit.GPU" || name.starts_with("com.apple.WebKit.GPU.") {
            Some(Kind::Gpu)
        } else if name == "com.apple.WebKit.Networking"
            || name.starts_with("com.apple.WebKit.Networking.")
        {
            Some(Kind::Networking)
        } else {
            None
        };
        if let Some(kind) = kind {
            if pid == 0 {
                continue;
            }
            if !pids.insert(pid) || !services.insert(name.to_string()) {
                return Err("duplicate launchd WebKit identity".into());
            }
            processes.push(Process {
                pid,
                kind,
                service: name.into(),
            });
        }
    }
    if !closed {
        return Err("incomplete launchd services block".into());
    }
    processes.sort();
    Ok(processes)
}

#[cfg(unix)]
fn drain(stream: &mut impl Read, output: &mut Vec<u8>) -> Result<bool, String> {
    let mut buffer = [0; 8192];
    // Yield after a bounded chunk so a constantly writing stream cannot starve
    // the other stream or prevent the deadline from being checked.
    match stream.read(&mut buffer) {
        Ok(0) => Ok(true),
        Ok(n) => {
            if output.len() + n > OUTPUT_LIMIT {
                return Err("discovery output limit exceeded".into());
            }
            output.extend_from_slice(&buffer[..n]);
            Ok(false)
        }
        Err(err)
            if matches!(
                err.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted
            ) =>
        {
            Ok(false)
        }
        Err(_) => Err("failed reading discovery output".into()),
    }
}

#[cfg(unix)]
pub(super) fn run_bounded(command: &mut Command, timeout: Duration) -> Result<String, String> {
    use std::os::fd::AsRawFd;
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "discovery command unavailable")?;
    let started = Instant::now();
    let result = (|| {
        let mut stdout = child.stdout.take().ok_or("missing discovery stdout")?;
        let mut stderr = child.stderr.take().ok_or("missing discovery stderr")?;
        for fd in [stdout.as_raw_fd(), stderr.as_raw_fd()] {
            // SAFETY: both descriptors are owned by this live child invocation.
            let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
            if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0
            {
                return Err("cannot configure bounded discovery drain".into());
            }
        }
        let mut out = Vec::new();
        let mut err = Vec::new();
        let mut out_done = false;
        let mut err_done = false;
        loop {
            if started.elapsed() >= timeout {
                return Err("discovery timed out".into());
            }
            let previous_len = out.len() + err.len();
            if !out_done {
                out_done = drain(&mut stdout, &mut out)?;
            }
            if !err_done {
                err_done = drain(&mut stderr, &mut err)?;
            }
            if let Some(status) = child
                .try_wait()
                .map_err(|_| "cannot inspect discovery child")?
            {
                if out_done && err_done {
                    if !status.success() {
                        return Err("discovery command failed or permission denied".into());
                    }
                    return String::from_utf8(out).map_err(|_| "invalid discovery encoding".into());
                }
            }
            if out.len() + err.len() == previous_len {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
    })();
    // Reap on every path, including drain/encoding/try_wait errors. Nonblocking
    // reads avoid reader threads hanging on inherited descendant pipe handles.
    if result.is_err() {
        let _ = child.kill();
    }
    let _ = child.wait();
    result
}

#[cfg(not(unix))]
pub(super) fn run_bounded(_command: &mut Command, _timeout: Duration) -> Result<String, String> {
    Err("physical footprint unsupported on this OS".into())
}

pub(super) fn discover(app_pid: u32) -> Result<Vec<Process>, String> {
    if !cfg!(target_os = "macos") {
        return Err("physical footprint unsupported on this OS".into());
    }
    let raw = run_bounded(
        Command::new("/bin/launchctl").args(["print", &format!("pid/{app_pid}")]),
        TIMEOUT,
    )?;
    parse_domain(&raw, app_pid)
}

#[cfg(target_os = "macos")]
pub(super) fn usage(pid: u32) -> Result<Usage, String> {
    // Public ABI from sys/resource.h: rusage_info_v0, available since macOS 10.9.
    // Resident/wired fields are ABI padding here, never read or serialized.
    #[repr(C)]
    #[derive(Default)]
    struct RusageInfoV0 {
        uuid: [u8; 16],
        counters: [u64; 7],
        phys_footprint: u64,
        start: u64,
        exit: u64,
    }
    unsafe extern "C" {
        fn proc_pid_rusage(
            pid: libc::c_int,
            flavor: libc::c_int,
            buffer: *mut std::ffi::c_void,
        ) -> libc::c_int;
    }
    let mut info = RusageInfoV0::default();
    let pid = i32::try_from(pid).map_err(|_| "invalid process PID")?;
    // SAFETY: flavor 0 writes exactly the repr(C) public v0 structure above.
    let result = unsafe { proc_pid_rusage(pid, 0, (&mut info as *mut RusageInfoV0).cast()) };
    if result != 0 || info.start == 0 || info.exit != 0 {
        return Err(format!(
            "footprint unavailable for PID {pid} (exited or permission denied)"
        ));
    }
    Ok(Usage {
        start: info.start,
        footprint_kb: info.phys_footprint.div_ceil(1024),
    })
}

#[cfg(not(target_os = "macos"))]
pub(super) fn usage(_pid: u32) -> Result<Usage, String> {
    Err("physical footprint unsupported on this OS".into())
}

pub(super) fn measure(processes: &[Process]) -> BTreeMap<u32, Result<Usage, String>> {
    processes
        .iter()
        .map(|process| (process.pid, usage(process.pid)))
        .collect()
}

#[cfg(test)]
mod tests {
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
}
