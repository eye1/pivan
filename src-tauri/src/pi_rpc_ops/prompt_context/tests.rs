use super::*;

fn reference(command: &Command) -> Option<&str> {
    command.get_envs().find_map(|(name, value)| {
        (name == CLI_ORIENTATION_ENV)
            .then(|| value.and_then(|value| value.to_str()))
            .flatten()
    })
}

#[test]
fn checklist_reminder_uses_native_worker_classification() {
    use super::super::launch_origin::LaunchOrigin;
    use pivan_domain::pi_live::task_watch::Role;

    let claim = crate::task_start::StartClaim {
        session_id: "coordinator".into(),
        request_id: "request".into(),
    };
    let task_path = "/workspace/epics/E0001-tools/T0001-test";
    for (origin, role, guidance, task, expected) in [
        (
            LaunchOrigin::Ordinary,
            Role::Planning,
            Some("guided-create"),
            None,
            false,
        ),
        (
            LaunchOrigin::Creator(&claim),
            Role::Planning,
            Some("guided-create"),
            Some(task_path),
            false,
        ),
        (
            LaunchOrigin::Ordinary,
            Role::Implementation,
            None,
            Some(task_path),
            false,
        ),
        (
            LaunchOrigin::Ordinary,
            Role::Implementation,
            None,
            None,
            false,
        ),
        (
            LaunchOrigin::Ordinary,
            Role::Implementation,
            Some("task-worker"),
            Some(task_path),
            true,
        ),
        (
            LaunchOrigin::TaskStart(&claim),
            Role::Implementation,
            None,
            Some(task_path),
            true,
        ),
        (
            LaunchOrigin::Successor("successor"),
            Role::Implementation,
            None,
            Some(task_path),
            true,
        ),
        (
            LaunchOrigin::Repair("repair"),
            Role::Implementation,
            None,
            Some(task_path),
            true,
        ),
        (
            LaunchOrigin::Ordinary,
            Role::Review,
            Some("task-worker"),
            Some(task_path),
            false,
        ),
        (
            LaunchOrigin::Ordinary,
            Role::Friction,
            Some("task-worker"),
            Some(task_path),
            false,
        ),
    ] {
        assert_eq!(
            origin.worker_task(role, guidance, task),
            expected.then(|| Path::new(task_path))
        );
    }
}

#[test]
fn checklist_reminder_binds_the_extension_to_the_worker_task_and_transcript() {
    let root = tempfile::tempdir().unwrap();
    let guard = root.path().join("guard.ts");
    let runtime = root.path().join("runtime");
    let task_path = "/workspace/epics/E0001-tools/T0001-test";
    let extension = guard.with_file_name(CHECKLIST_REMINDER_FILE);
    for task in [None, Some(Path::new(task_path))] {
        let expected = task.is_some();
        let mut pi = Command::new("pi");
        pi.env("PIVAN_CHECKLIST_WORKER_TASK", "/inherited-task");
        attach_checklist_reminder(&mut pi, task, "/saved.jsonl", &guard, &runtime);
        let args: Vec<_> = pi.get_args().collect();
        assert_eq!(
            args.iter().any(|arg| *arg == extension.as_os_str()),
            expected
        );
        let env = |key| {
            pi.get_envs()
                .find_map(|(name, value)| (name == key).then_some(value).flatten())
        };
        assert_eq!(
            env("PIVAN_CHECKLIST_WORKER_TASK"),
            expected.then(|| Path::new(task_path).as_os_str())
        );
        assert_eq!(
            env("PIVAN_CHECKLIST_WORKER_SESSION"),
            expected.then(|| std::ffi::OsStr::new("/saved.jsonl"))
        );
        assert_eq!(
            env("PIVAN_CHECKLIST_WORKER_HELPER"),
            expected
                .then(|| runtime.join("agent/checklist_reminder.py"))
                .as_deref()
                .map(Path::as_os_str)
        );
    }
    assert_eq!(
        std::fs::read_to_string(extension).unwrap(),
        include_str!("../../../../src/piExtensions/pivanChecklistReminder.ts")
    );
}

#[test]
fn shared_guidance_uses_only_explicit_fresh_roles_and_is_independent_of_cli_help() {
    for (fresh, role, available, expected) in [
        (true, Some("guided-create"), true, Some("guides")),
        (true, Some("task-worker"), true, Some("guides")),
        (false, Some("task-worker"), true, None),
        (false, Some("guided-create"), true, None),
        (true, Some("repair"), true, None),
        (true, Some("future-role"), true, None),
        (true, None, true, None),
        (false, None, true, None),
        (true, Some("guided-create"), false, None),
    ] {
        let mut pi = Command::new("pi");
        pi.env(TASK_GUIDANCE_ENV, "inherited guidance must not survive");
        let mut requested = false;
        attach_task_guidance(&mut pi, fresh, role, || {
            requested = true;
            available.then(|| "guides".into())
        });
        attach_cli_orientation(&mut pi, fresh, || None);
        assert_eq!(
            requested,
            expected.is_some() || !available,
            "{fresh} {role:?}"
        );
        let env = pi
            .get_envs()
            .find(|(name, _)| *name == TASK_GUIDANCE_ENV)
            .unwrap();
        assert_eq!(env.1.and_then(|value| value.to_str()), expected);
        assert_eq!(reference(&pi).is_some(), fresh);
        assert_eq!(pi.get_args().count(), 0);
    }
}

#[test]
fn startup_passes_the_source_cli_catalog_once_and_only_for_fresh_work() {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/cli.py");
    let mut cli = Command::new("python3");
    cli.args(["-E", "-s", "-B"]).arg(source).arg("--help");
    let expected = cli.output().unwrap();
    assert!(expected.status.success());
    let expected = std::str::from_utf8(&expected.stdout).unwrap().trim();
    for (fresh, path) in [
        (true, None),
        (true, Some("/reserved.jsonl")),
        (false, Some("/saved.jsonl")),
        (false, None),
    ] {
        let mut pi = Command::new("pi");
        pi.args(session_command_args(
            path,
            Path::new("/guard"),
            Path::new("/skills"),
        ));
        pi.env(CLI_ORIENTATION_ENV, "inherited reference must not survive");
        let mut calls = 0;
        attach_cli_orientation(&mut pi, fresh, || {
            calls += 1;
            capture_help(&mut cli, Duration::from_secs(5))
        });
        assert_eq!(calls, usize::from(fresh));
        assert_eq!(
            reference(&pi).and_then(|block| block
                .split_once("\n\nUsage:")
                .map(|(_, rest)| format!("Usage:{rest}"))),
            fresh.then(|| expected.to_owned())
        );
        assert!(!pi
            .get_args()
            .any(|arg| arg.to_string_lossy().contains(expected)));
    }
}

#[test]
fn failed_help_keeps_launchable_reference_free_of_diagnostic_output() {
    for script in [
        "printf 'Usage:\\n  pivan-harness private\\n'; echo secret >&2; exit 1",
        "true",
        "echo unrelated-data",
        "printf 'Usage:\\n  pivan-harness \\377'",
        "printf 'Usage:\\n  pivan-harness \\033'",
        "printf 'Usage:\\n  pivan-harness '; head -c 17000 /dev/zero",
        "printf 'Usage:\\n  pivan-harness private\\n'; sleep 30",
    ] {
        let mut help = Command::new("/bin/sh");
        help.args(["-c", script]);
        let mut pi = Command::new("/usr/bin/true");
        attach_cli_orientation(&mut pi, true, || {
            capture_help(&mut help, Duration::from_millis(250))
        });
        let text = reference(&pi).expect("help failure still supplies a reference");
        assert!(text.contains("could not retrieve"), "{script}: {text}");
        assert!(
            !text.contains("Usage:") && !text.contains("secret"),
            "{script}"
        );
        assert!(pi.status().unwrap().success());
    }
    let mut missing = Command::new("/missing-pivan-harness");
    assert!(capture_help(&mut missing, HELP_TIMEOUT).is_none());
}
