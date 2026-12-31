use std::fs;
use std::path::{Path, PathBuf};

const SELECTOR: &str = include_str!("../../scripts/python_runtime.sh");

#[cfg(all(test, unix))]
#[path = "managed_python_tests.rs"]
mod tests;

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

pub(crate) fn owned_script(interpreter: &str, managed: bool) -> String {
    if managed {
        format!(
            "PIVAN_HARNESS_PYTHON={}\n{}\npivan_select_python || exit $?\nexec \"$PYTHON\" \"$@\"\n",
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
    let content = format!("#!/bin/sh\n{}", owned_script(interpreter, true));
    let path = dir.join("python3");
    crate::atomic_file::replace_with_mode(&path, content.as_bytes(), 0o700).map_err(|error| {
        if error
            .get_ref()
            .is_some_and(|cause| cause.is::<crate::atomic_file::SetPermissionsError>())
        {
            format!("Set Python adapter permissions: {error}")
        } else {
            format!("Write Python adapter: {error}")
        }
    })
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
    if fs::remove_file(dir.join("python3"))
        .is_err_and(|error| error.kind() != std::io::ErrorKind::NotFound)
    {
        eprintln!("[managed-python] Could not remove the Python adapter");
    }
    if fs::remove_dir(dir).is_err_and(|error| error.kind() != std::io::ErrorKind::NotFound) {
        eprintln!("[managed-python] Could not remove the Python adapter directory");
    }
}
