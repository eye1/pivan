#[cfg(test)]
mod contracts {
    use super::super::*;
    use crate::writer_lock::{exclusive, Admission, Resource};
    use std::io::{BufRead, BufReader};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::process::ExitStatusExt;
    use std::process::{Command, Output, Stdio};
    use std::time::Duration;

    struct Fixture {
        root: PathBuf,
        context: PathBuf,
        runtime: PathBuf,
        path: String,
    }

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!(
                "pivan python {} {}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir_all(root.join("ambient")).unwrap();
            let runtime = root.join("managed python");
            executable(
                &runtime,
                "if [ \"$1\" = -I ] && [ \"$2\" = -B ] && [ \"$3\" = -c ]; then echo 3.12.99; else printf 'managed:%s\\n' \"$*\"; fi\n",
            );
            executable(
                &root.join("ambient/python3"),
                "echo ambient-called >&2; exit 89\n",
            );
            executable(&root.join("ambient/node"), "echo original-node\n");
            let context = root.join("session.sh");
            materialize(&context, &runtime.to_string_lossy()).unwrap();
            fs::write(&context, shell_context(&context)).unwrap();
            let path = format!("{}:/usr/bin:/bin", root.join("ambient").display());
            Self {
                root,
                context,
                runtime,
                path,
            }
        }

        fn run(&self, script: &str) -> Output {
            Command::new("/bin/bash")
                .args(["-ec", script])
                .env_remove("VIRTUAL_ENV")
                .env("BASH_ENV", &self.context)
                .env("PATH", &self.path)
                .env("FIXTURE", &self.root)
                .output()
                .unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.root).unwrap();
        }
    }

    fn executable(path: &Path, body: &str) {
        fs::write(path, format!("#!/bin/sh\n{body}")).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn passed(output: Output) -> String {
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    }

    #[test]
    fn session_default_nested_shells_and_unrelated_tools() {
        let f = Fixture::new();
        let output = passed(f.run("python3 'space argument'; /bin/bash -ec 'python3 nested'; node; command python3 explicit-command; before=$PATH; . \"$BASH_ENV\"; test \"$before\" = \"$PATH\"; test ! -e \"${BASH_ENV%.sh}.python-bin/python\"; test ! -e \"${BASH_ENV%.sh}.python-bin/pip\""));
        assert_eq!(
            output,
            "managed:space argument\nmanaged:nested\noriginal-node\nmanaged:explicit-command\n"
        );
        let output = Command::new("/bin/sh")
            .args(["-c", "python3 child"])
            .env("PATH", child_path(&f.context, &f.path))
            .output()
            .unwrap();
        assert_eq!(passed(output), "managed:child\n");
    }

    #[test]
    fn activation_deactivation_explicit_interpreter_and_owned_helper() {
        let f = Fixture::new();
        fs::create_dir_all(f.root.join("project env/bin")).unwrap();
        executable(&f.root.join("project env/bin/python3"), "echo project\n");
        let script = format!(
            r#"
old_path=$PATH
export VIRTUAL_ENV="$FIXTURE/project env"
export PATH="$VIRTUAL_ENV/bin:$PATH"
python3
export EXPECTED_PATH=$PATH
/bin/bash -ec 'python3; test "$PATH" = "$EXPECTED_PATH"'
"$VIRTUAL_ENV/bin/python3"
{}
PIVAN_HARNESS_PYTHON="$FIXTURE/managed python" pivan_python owned
export PATH=$old_path
unset VIRTUAL_ENV
hash -r
python3 deactivated
/bin/bash -ec 'python3 nested-deactivated'
"#,
            SELECTOR
        );
        assert_eq!(passed(f.run(&script)), "project\nproject\nproject\nmanaged:owned\nmanaged:deactivated\nmanaged:nested-deactivated\n");
    }

    #[test]
    fn failures_never_fall_back_and_non_python_and_project_recover() {
        for failure in ["missing", "nonexecutable", "broken", "unsupported"] {
            let f = Fixture::new();
            assert_eq!(passed(f.run("python3 before")), "managed:before\n");
            match failure {
                "missing" => fs::remove_file(&f.runtime).unwrap(),
                "nonexecutable" => {
                    fs::set_permissions(&f.runtime, fs::Permissions::from_mode(0o644)).unwrap()
                }
                "broken" => executable(&f.runtime, "exit 37\n"),
                _ => executable(&f.runtime, "echo 3.11.0\n"),
            }
            let output = f.run("python3 fail");
            assert!(!output.status.success(), "{failure}");
            let error = String::from_utf8(output.stderr).unwrap();
            assert!(error.contains("Install Pivan.pkg"), "{failure}: {error}");
            assert!(error.contains("/Library/Pivan/python/bin/python3"));
            assert!(!error.contains("ambient-called"));
            assert_eq!(
                passed(f.run("printf 'continue anyway'; node >/dev/null")),
                "continue anyway"
            );
            executable(&f.root.join("project-python"), "echo independent-project\n");
            assert_eq!(
                passed(f.run("\"$FIXTURE/project-python\"")),
                "independent-project\n"
            );
            executable(
                &f.runtime,
                "if [ \"$1\" = -I ] && [ \"$2\" = -B ] && [ \"$3\" = -c ]; then echo 3.12.99; else echo repaired; fi\n",
            );
            assert_eq!(passed(f.run("python3")), "repaired\n");
        }
    }

    #[test]
    fn real_venv_activation_nested_bash_and_deactivation() {
        let f = Fixture::new();
        let python = std::env::var("PIVAN_HARNESS_PYTHON").unwrap_or_else(|_| "python3".into());
        let project = f.root.join("real project env");
        passed(
            Command::new(python)
                .args(["-m", "venv", "--without-pip"])
                .arg(&project)
                .env_remove("BASH_ENV")
                .output()
                .unwrap(),
        );
        let output = passed(f.run(r#"
. "$FIXTURE/real project env/bin/activate"
python3 -c 'import sys; assert sys.prefix.endswith("real project env"); print("project")'
/bin/bash -ec 'python3 -c '\''import sys; assert sys.prefix.endswith("real project env"); print("nested project")'\'''
deactivate
python3 deactivated
"#));
        assert_eq!(output, "project\nnested project\nmanaged:deactivated\n");
    }

    #[test]
    fn native_owned_command_ignores_project_and_reports_runtime_failure() {
        let f = Fixture::new();
        let output = owned_command(&f.runtime.to_string_lossy(), true)
            .arg("native")
            .env("PATH", &f.path)
            .output()
            .unwrap();
        assert_eq!(passed(output), "managed:native\n");
        fs::remove_file(&f.runtime).unwrap();
        let output = owned_command(&f.runtime.to_string_lossy(), true)
            .arg("native")
            .env("PATH", &f.path)
            .output()
            .unwrap();
        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains("Install Pivan.pkg"));
    }

    #[test]
    fn killed_session_adapter_releases_python_lock_immediately() {
        let f = Fixture::new();
        let python = std::env::var_os("PIVAN_HARNESS_PYTHON").unwrap_or_else(|| "python3".into());
        executable(
            &f.runtime,
            "if [ \"$1\" = -I ]; then echo 3.12.99; else exec \"$TEST_PYTHON\" \"$@\"; fi\n",
        );
        let lock_path = f.root.join("lock");
        let lock = fs::File::create(&lock_path).unwrap();
        let mut child = Command::new(adapter_dir(&f.context).join("python3"))
            .args([
                "-c",
                "import fcntl, sys\nwith open(sys.argv[1], 'r+') as lock:\n fcntl.flock(lock, fcntl.LOCK_EX)\n print('held', flush=True)\n sys.stdin.readline()",
            ])
            .arg(lock_path)
            .env("TEST_PYTHON", python)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let mut ready = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut ready)
            .unwrap();
        let held = exclusive(&lock, Resource::GitMutation, Duration::ZERO);
        child.kill().unwrap();
        let status = child.wait().unwrap();
        let released = exclusive(&lock, Resource::GitMutation, Duration::ZERO);
        drop(stdin);

        assert_eq!(ready.trim(), "held");
        assert!(matches!(held.unwrap(), Admission::Busy(_)));
        assert_eq!(status.signal(), Some(libc::SIGKILL));
        assert!(
            matches!(released.unwrap(), Admission::Held(())),
            "Python still holds the lock after its wrapper was killed"
        );
    }

    #[test]
    fn materialize_replaces_complete_executable_and_cleans_failed_rename() {
        let root = tempfile::tempdir().unwrap();
        let context = root.path().join("session.sh");
        let dir = adapter_dir(&context);
        fs::create_dir(&dir).unwrap();
        let path = dir.join("python3");
        fs::write(&path, b"old").unwrap();
        let reader = root.path().join("old-python");
        fs::hard_link(&path, &reader).unwrap();

        let interpreter = "/fixture/a python";
        materialize(&context, interpreter).unwrap();
        assert_eq!(fs::read(&reader).unwrap(), b"old");
        assert_eq!(
            fs::read(&path).unwrap(),
            format!("#!/bin/sh\n{}", owned_script(interpreter, true)).as_bytes()
        );
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o700
        );

        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        fs::write(path.join("keep"), b"prior").unwrap();
        assert!(materialize(&context, interpreter)
            .unwrap_err()
            .starts_with("Write Python adapter:"));
        assert_eq!(fs::read(path.join("keep")).unwrap(), b"prior");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn cleanup_removes_only_owned_adapter() {
        let f = Fixture::new();
        assert!(adapter_dir(&f.context).join("python3").is_file());
        cleanup(&f.context);
        assert!(!adapter_dir(&f.context).exists());
        assert!(f.context.is_file());
        assert!(f.runtime.is_file());
    }
}
