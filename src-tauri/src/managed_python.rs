//! Session-local python3 default; never expose the managed environment's other tools.
use std::fs;
use std::path::{Path, PathBuf};

const SELECTOR: &str = include_str!("../../scripts/python_runtime.sh");

#[cfg(all(test, unix))]
#[path = "managed_python_tests.rs"]
mod tests;

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// Shell boundary shared by native app-owned helpers and generated adapters.
/// A portable source/test caller may explicitly retain its source interpreter.
pub(crate) fn owned_script(interpreter: &str, managed: bool) -> String {
    if managed {
        format!(
            "PIVAN_HARNESS_PYTHON={}\n{}\npivan_python \"$@\"\n",
            quote(interpreter),
            SELECTOR
        )
    } else {
        format!("exec {} \"$@\"\n", quote(interpreter))
    }
}

pub(crate) fn owned_command(interpreter: &str, managed: bool) -> std::process::Command {
    let mut command = std::process::Command::new("/bin/sh");
    command.args(["-c", &owned_script(interpreter, managed), "pivan-python"]);
    command
}

pub(crate) fn adapter_dir(context: &Path) -> PathBuf {
    context.with_extension("python-bin")
}

pub(crate) fn materialize(context: &Path, interpreter: &str) -> Result<(), String> {
    let dir = adapter_dir(context);
    fs::create_dir_all(&dir).map_err(|e| format!("Create Python adapter: {e}"))?;
    // /bin/sh does not load BASH_ENV: forwarding must not recursively load context.
    let content = format!("#!/bin/sh\n{}", owned_script(interpreter, true));
    let path = dir.join("python3");
    fs::write(&path, content).map_err(|e| format!("Write Python adapter: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Set Python adapter permissions: {e}"))?;
    }
    Ok(())
}

pub(crate) fn child_path(context: &Path, path: &str) -> String {
    let adapter = adapter_dir(context);
    let path = format!("{}:{path}", adapter.display());
    match std::env::var("VIRTUAL_ENV") {
        Ok(project) if Path::new(&project).join("bin/python3").is_file() => {
            format!("{project}/bin:{path}")
        }
        _ => path,
    }
}

pub(crate) fn shell_context(context: &Path) -> String {
    let adapter = quote(&adapter_dir(context).to_string_lossy());
    // Repeated BASH_ENV loads leave activation, deactivation and deliberate PATH
    // overrides alone. Restore only when shell startup has removed our adapter.
    format!(
        r#"
__pivan_python_bin={adapter}
case ":$PATH:" in
  *":$__pivan_python_bin:"*) ;;
  *)
    if [ -n "${{VIRTUAL_ENV:-}}" ] && [ -x "$VIRTUAL_ENV/bin/python3" ]; then
      export PATH="$VIRTUAL_ENV/bin:$__pivan_python_bin:$PATH"
    else
      export PATH="$__pivan_python_bin:$PATH"
    fi
    ;;
esac
unset __pivan_python_bin
"#
    )
}

pub(crate) fn cleanup(context: &Path) {
    let dir = adapter_dir(context);
    let _ = fs::remove_file(dir.join("python3"));
    let _ = fs::remove_dir(dir);
}
