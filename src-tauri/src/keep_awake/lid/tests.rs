use super::*;
use std::{
    fs,
    io::{BufRead, BufReader},
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};

const HELPER_DIRECTORY: &str = "PIVAN_TEST_LID_HELPER";
const PARENT_DIRECTORY: &str = "PIVAN_TEST_LID_PARENT";
const PARENT_LEAKS: &str = "PIVAN_TEST_LID_LEAK";
const LONG: Duration = Duration::from_secs(20);

impl LidOwner {
    fn helper_id(&self) -> Option<u32> {
        self.helper.as_ref().map(|helper| helper.child.id())
    }
}

fn test_process(name: &str) -> Command {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command.args([
        &format!("keep_awake::lid::tests::{name}"),
        "--exact",
        "--nocapture",
        "--test-threads=1",
    ]);
    command
}

pub(in super::super) fn helper_command(switch: &Switch) -> Command {
    let mut command = test_process("helper_process");
    command
        .env(HELPER_DIRECTORY, switch.directory())
        .env(super::super::switch::SELECTION, "fake");
    command
}

#[test]
fn helper_process() {
    if let Some(directory) = std::env::var_os(HELPER_DIRECTORY) {
        helper::run(directory.into());
    }
}

#[test]
fn parent_process() {
    let Some(directory) = std::env::var_os(PARENT_DIRECTORY) else {
        return;
    };
    let mut owner = owner(Path::new(&directory));
    owner.hold();
    assert_eq!(owner.status(), Some(LidStatus::Covered));
    if std::env::var_os(PARENT_LEAKS).is_some() {
        let input = owner.helper.as_ref().unwrap().input.as_raw_fd();
        assert!(unsafe { libc::dup(input) } >= 0);
    }
    let mut worker = Command::new("/bin/sleep")
        .arg("20")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut output = io::stdout();
    writeln!(
        output,
        "\nready {} {}",
        owner.helper_id().unwrap(),
        worker.id()
    )
    .unwrap();
    output.flush().unwrap();
    std::thread::sleep(LONG);
    worker.wait().unwrap();
}

fn owner_with(
    directory: &Path,
    command: impl Fn(&Switch) -> io::Result<Command> + Send + 'static,
    patience: Duration,
) -> LidOwner {
    LidOwner::new(
        Some(Switch::fake(directory.to_path_buf())),
        command,
        || {},
        patience,
    )
}

fn owner(directory: &Path) -> LidOwner {
    owner_with(directory, |switch| Ok(helper_command(switch)), LONG)
}

fn file(directory: &Path, name: &str) -> PathBuf {
    Switch::fake(directory.to_path_buf()).file(name)
}

fn writes(directory: &Path) -> String {
    fs::read_to_string(file(directory, "log")).unwrap_or_default()
}

fn marked(directory: &Path) -> bool {
    file(directory, "marker").exists()
}

fn until(mut done: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    true
}

fn alive(pid: u32) -> bool {
    unsafe { libc::kill(libc::pid_t::try_from(pid).unwrap(), 0) == 0 }
}

fn signal(pid: u32, signal: i32) {
    assert_eq!(
        unsafe { libc::kill(libc::pid_t::try_from(pid).unwrap(), signal) },
        0
    );
}

#[test]
fn a_hold_sets_the_switch_and_release_ends_the_helper() {
    let directory = tempfile::tempdir().unwrap();
    let mut owner = owner(directory.path());
    owner.hold();
    assert_eq!(owner.status(), Some(LidStatus::Covered));
    assert!(marked(directory.path()));
    let helper = owner.helper_id().unwrap();
    owner.release();
    assert!(!alive(helper));
    assert_eq!(owner.status(), None);
    assert_eq!(owner.problem(), None);
    assert_eq!(writes(directory.path()), "set\nclear\n");
    assert!(!marked(directory.path()));
}

#[test]
fn a_killed_parent_leaves_the_switch_clear() {
    for leak in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        let mut command = test_process("parent_process");
        command
            .env(PARENT_DIRECTORY, directory.path())
            .stdout(Stdio::piped());
        if leak {
            command.env(PARENT_LEAKS, "1");
        }
        let mut parent = command.spawn().unwrap();
        let ids: Vec<u32> = BufReader::new(parent.stdout.take().unwrap())
            .lines()
            .map_while(Result::ok)
            .find_map(|line| {
                line.strip_prefix("ready ")
                    .map(|ids| ids.split(' ').map(|id| id.parse().unwrap()).collect())
            })
            .expect("the parent holds");
        let (helper, worker) = (ids[0], ids[1]);
        assert!(marked(directory.path()));
        parent.kill().unwrap();
        parent.wait().unwrap();
        assert!(
            until(|| !marked(directory.path()) && !alive(helper)),
            "leaked pipe: {leak}"
        );
        assert_eq!(writes(directory.path()), "set\nclear\n");
        assert!(alive(worker));
        signal(worker, libc::SIGKILL);
    }
}

#[test]
fn a_signalled_or_killed_helper_leaves_the_switch_clear() {
    for number in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP, libc::SIGKILL] {
        let directory = tempfile::tempdir().unwrap();
        let mut owner = owner(directory.path());
        owner.hold();
        signal(owner.helper_id().unwrap(), number);
        assert!(
            until(|| {
                owner.refresh();
                owner.status() == Some(LidStatus::Failed)
            }),
            "signal {number}"
        );
        assert_eq!(owner.problem(), Some(NOT_COVERED));
        assert!(!marked(directory.path()), "signal {number}");
        assert_eq!(writes(directory.path()), "set\nclear\n", "signal {number}");
        owner.hold();
        assert_eq!(owner.status(), Some(LidStatus::Covered));
        assert_eq!(owner.problem(), None);
        owner.release();
    }
}

#[test]
fn the_helper_itself_clears_on_a_signal() {
    for number in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        let directory = tempfile::tempdir().unwrap();
        let switch = Switch::fake(directory.path().to_path_buf());
        let mut command = helper_command(&switch);
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = child.stdin.take().unwrap();
        writeln!(input, "{}", helper::HOLD).unwrap();
        let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
        assert!(output
            .by_ref()
            .map_while(Result::ok)
            .any(|line| Report::parse(&line) == Some(Report::Covered)));
        signal(child.id(), number);
        assert!(child.wait().unwrap().success(), "signal {number}");
        assert_eq!(writes(directory.path()), "set\nclear\n", "signal {number}");
        assert!(!marked(directory.path()), "signal {number}");
        drop(input);
    }
}

#[test]
fn a_missing_acknowledgement_clears_directly() {
    let directory = tempfile::tempdir().unwrap();
    let mut silent = owner_with(
        directory.path(),
        |_| {
            let mut command = Command::new("/bin/sleep");
            command.arg("20");
            Ok(command)
        },
        Duration::from_millis(100),
    );
    fs::write(file(directory.path(), "marker"), []).unwrap();
    silent.hold();
    assert_eq!(silent.status(), Some(LidStatus::Failed));
    assert_eq!(silent.problem(), Some(NOT_COVERED));
    assert!(!marked(directory.path()));

    let mut owner = owner_with(
        directory.path(),
        |switch| Ok(helper_command(switch)),
        Duration::from_secs(5),
    );
    owner.hold();
    let helper = owner.helper_id().unwrap();
    signal(helper, libc::SIGSTOP);
    owner.release();
    assert!(!alive(helper));
    assert!(!marked(directory.path()));
    assert_eq!(writes(directory.path()), "clear\nset\nclear\n");
}

#[test]
fn a_helper_that_cannot_start_fails_only_the_lid_part() {
    let directory = tempfile::tempdir().unwrap();
    let mut owner = owner_with(
        directory.path(),
        |_| Ok(Command::new("/var/empty/no-helper")),
        LONG,
    );
    owner.hold();
    assert_eq!(owner.status(), Some(LidStatus::Failed));
    assert_eq!(owner.problem(), Some(NOT_COVERED));
    owner.release();
    assert_eq!(writes(directory.path()), "");
}

#[test]
fn a_marker_is_cleared_at_launch_and_kept_while_clearing_is_refused() {
    let directory = tempfile::tempdir().unwrap();
    let mut owner = owner(directory.path());
    owner.release();
    assert_eq!(writes(directory.path()), "");

    fs::write(file(directory.path(), "marker"), "stale").unwrap();
    fs::write(file(directory.path(), "refuse-clear"), []).unwrap();
    owner.release();
    assert_eq!(owner.problem(), Some(STUCK));
    assert!(marked(directory.path()));

    fs::remove_file(file(directory.path(), "refuse-clear")).unwrap();
    owner.release();
    assert_eq!(owner.problem(), None);
    assert!(!marked(directory.path()));
    assert_eq!(writes(directory.path()), "clear\n");
}

#[test]
fn an_unreadable_marker_still_clears() {
    let directory = tempfile::tempdir().unwrap();
    fs::create_dir(file(directory.path(), "marker")).unwrap();
    owner(directory.path()).release();
    assert_eq!(writes(directory.path()), "clear\n");
}

#[test]
fn a_reported_sleep_stays_visible_until_the_next_hold() {
    let directory = tempfile::tempdir().unwrap();
    let mut owner = owner(directory.path());
    owner.hold();
    owner.take_report(Report::Slept);
    owner.release();
    assert_eq!(owner.problem(), Some(SLEPT));
    owner.hold();
    assert_eq!(owner.problem(), None);
    owner.release();
}
