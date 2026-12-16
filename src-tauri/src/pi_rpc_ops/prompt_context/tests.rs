use super::*;

fn reference(command: &Command) -> Option<&str> {
    command.get_envs().find_map(|(name, value)| {
        (name == CLI_ORIENTATION_ENV)
            .then(|| value.and_then(|value| value.to_str()))
            .flatten()
    })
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
