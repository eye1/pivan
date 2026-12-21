use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

const SOURCE: &str = include_str!("../../tools/pivan-harness/managed_tools.py");

#[cfg(all(test, unix))]
#[path = "managed_git_tools_tests.rs"]
mod tests;

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct Selection {
    pub(crate) tool: String,
    pub(crate) minimum: String,
    pub(crate) path: String,
    pub(crate) version: String,
    pub(crate) origin: String,
    pub(crate) reason: String,
    pub(crate) repair: String,
}

impl Selection {
    pub(crate) fn diagnostic(&self) -> String {
        format!(
            "{} >= {}; selected {} ({}; {}); {} {}",
            self.tool, self.minimum, self.path, self.version, self.origin, self.reason, self.repair
        )
    }
}

pub(crate) fn python() -> Result<(String, bool), String> {
    let installed = crate::harness_runtime::INSTALLED_HARNESS_PYTHON;
    if cfg!(debug_assertions) {
        if let Ok(selected) = std::env::var("PIVAN_HARNESS_PYTHON") {
            return Ok((selected, true));
        }
        if !std::path::Path::new(installed).is_file() {
            return crate::exec_env::resolved_path("python3")
                .map(|path| (path, false))
                .ok_or_else(|| {
                    "Git/gh policy requires Python; repair Install Pivan.pkg".to_string()
                });
        }
    }
    Ok((installed.to_string(), true))
}

fn python_command() -> Result<Command, String> {
    let (interpreter, managed) = python()?;
    Ok(crate::managed_python::owned_command(&interpreter, managed))
}

fn managed_root() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(root) = std::env::var_os("PIVAN_MANAGED_GIT_TOOLS_ROOT") {
        return PathBuf::from(root);
    }
    #[cfg(test)]
    {
        std::env::temp_dir().join(format!("pivan-native-test-{}-absent", std::process::id()))
    }
    #[cfg(not(test))]
    {
        PathBuf::from("/Library/Pivan/git-tools")
    }
}

#[derive(PartialEq, Eq)]
struct FileIdentity {
    path: PathBuf,
    modified: SystemTime,
    length: u64,
    #[cfg(unix)]
    node: (u64, u64, u32),
}

type Identity = Option<FileIdentity>;
fn identity(path: &std::path::Path) -> Identity {
    let metadata = fs::metadata(path).ok()?;
    Some(FileIdentity {
        path: fs::canonicalize(path).ok()?,
        modified: metadata.modified().ok()?,
        length: metadata.len(),
        #[cfg(unix)]
        node: {
            use std::os::unix::fs::MetadataExt;
            (metadata.dev(), metadata.ino(), metadata.mode())
        },
    })
}
struct CachedSelection {
    selected: Selection,
    identity: Identity,
    managed_identity: Identity,
    checked: Instant,
}

pub(crate) fn select(tool: &str) -> Result<Selection, String> {
    static CACHE: OnceLock<Mutex<HashMap<String, CachedSelection>>> = OnceLock::new();
    let path = crate::exec_env::startup_safe_augmented_path();
    let root = managed_root();
    let entry = root.join("bin").join(tool);
    let key = format!(
        "{tool}:{path}:{}:{}",
        std::env::var("HOME").unwrap_or_default(),
        root.display()
    );
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(entries) = cache.lock() {
        if let Some(entry) = entries.get(&key) {
            if entry.checked.elapsed() < Duration::from_secs(2)
                && entry.identity.is_some()
                && identity(std::path::Path::new(&entry.selected.path)) == entry.identity
                && identity(&root.join("bin").join(tool)) == entry.managed_identity
            {
                return Ok(entry.selected.clone());
            }
        }
    }
    let output = python_command()?
        .args(["-I", "-B", "-c", SOURCE, "select", tool, "--managed-root"])
        .arg(&root)
        .env("PATH", path)
        .env_remove("BASH_ENV")
        .stdin(Stdio::null())
        .output()
        .map_err(|error| format!("Git/gh policy could not run: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let selected: Selection = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("Invalid Git/gh selection: {error}"))?;
    if let Ok(mut entries) = cache.lock() {
        if entries.len() > 32 {
            entries.clear();
        }
        entries.insert(
            key,
            CachedSelection {
                identity: identity(std::path::Path::new(&selected.path)),
                managed_identity: identity(&entry),
                selected: selected.clone(),
                checked: Instant::now(),
            },
        );
    }
    Ok(selected)
}

pub(crate) fn select_for_diagnostics(tool: &str) -> Result<Selection, String> {
    let output = crate::diagnostic_probe::output(
        python_command()?
            .args(["-I", "-B", "-c", SOURCE, "select", tool, "--managed-root"])
            .arg(managed_root())
            .env("PATH", crate::exec_env::startup_safe_augmented_path()),
        Duration::from_secs(12),
    )?;
    serde_json::from_str(&output).map_err(|error| format!("Invalid Git/gh selection: {error}"))
}

fn adapters() -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    use std::os::unix::fs::{DirBuilderExt, MetadataExt};
    use std::path::Path;

    let root = managed_root();
    let (interpreter, managed) = python()?;
    let scripts = |module: &Path| {
        [
            git_adapter_script(module, &root, &interpreter, managed),
            format!(
                "#!/bin/sh\n# Pivan Git/gh adapter\nset -- -I -B {} run gh --managed-root {} -- \"$@\"\n{}",
                quote(&module.to_string_lossy()),
                quote(&root.to_string_lossy()),
                crate::managed_python::owned_script(&interpreter, managed)
            ),
        ]
    };
    let mut hash = Sha256::new();
    hash.update(SOURCE);
    for script in scripts(Path::new("managed_tools.py")) {
        hash.update(script.len().to_be_bytes());
        hash.update(script);
    }
    let key: String = format!("{:x}", hash.finalize()).chars().take(24).collect();
    #[cfg(not(test))]
    let support = crate::app_paths::pivan_app_support_dir()
        .filter(|path| path.is_absolute())
        .ok_or("Git/gh adapter storage unavailable")?;
    #[cfg(test)]
    let support =
        crate::app_paths::test_runtime_support_dir().map_err(|error| error.to_string())?;

    let install = || -> std::io::Result<PathBuf> {
        fs::create_dir_all(&support)?;
        let mut directory = support;
        for component in ["runtime", "git-tools", key.as_str()] {
            directory.push(component);
            match fs::DirBuilder::new().mode(0o700).create(&directory) {
                Ok(()) => (),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
                Err(error) => return Err(error),
            }
            let info = fs::symlink_metadata(&directory)?;
            if !info.is_dir() || info.uid() != unsafe { libc::getuid() } || info.mode() & 0o022 != 0
            {
                return Err(std::io::Error::other("unsafe Git/gh adapter directory"));
            }
        }
        let module = directory.join("managed_tools.py");
        let [git, gh] = scripts(&module);
        for (file, bytes, mode) in [
            (module, SOURCE.as_bytes(), 0o600),
            (directory.join("git"), git.as_bytes(), 0o755),
            (directory.join("gh"), gh.as_bytes(), 0o755),
        ] {
            let matches = fs::symlink_metadata(&file).is_ok_and(|info| {
                info.is_file()
                    && info.uid() == unsafe { libc::getuid() }
                    && info.mode() & 0o7777 == mode
                    && info.len() == bytes.len() as u64
                    && fs::read(&file).is_ok_and(|current| current == bytes)
            });
            if !matches {
                crate::atomic_file::replace_with_mode(&file, bytes, mode)?;
            }
        }
        Ok(directory)
    };
    install().map_err(|error| format!("Cannot prepare Git/gh adapters: {error}"))
}

fn git_adapter_script(
    module: &std::path::Path,
    root: &std::path::Path,
    interpreter: &str,
    managed: bool,
) -> String {
    let (python, requirement, runtime) = if managed {
        (
            "\"$PIVAN_HARNESS_PYTHON\"".to_string(),
            format!(
                r#"PIVAN_HARNESS_PYTHON={}
case "$PIVAN_HARNESS_PYTHON" in
  /*) [ -f "$PIVAN_HARNESS_PYTHON" ] && [ -x "$PIVAN_HARNESS_PYTHON" ] ;;
  *) false ;;
esac || {{
  printf 'Pivan Git: expected an absolute executable managed Python 3.12.x at %s; repair/reinstall Install Pivan.pkg or correct PIVAN_HARNESS_PYTHON\n' "$PIVAN_HARNESS_PYTHON" >&2
  exit 127
}}
"#,
                quote(interpreter)
            ),
            "managed",
        )
    } else {
        (quote(interpreter), String::new(), "contributor")
    };
    format!(
        "#!/bin/sh\n# Pivan Git/gh adapter\n{requirement}exec {python} -I -B {} app-git {runtime} {} \"$@\"\n",
        quote(&module.to_string_lossy()),
        quote(&root.to_string_lossy()),
    )
}

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

pub(crate) fn child_path(path: &str) -> Result<String, String> {
    Ok(format!("{}:{path}", adapters()?.display()))
}

pub(crate) fn command(tool: &str) -> Command {
    match select(tool).and_then(|selected| {
        let path = child_path(&crate::exec_env::startup_safe_augmented_path())?;
        let mut command = if tool == "git" {
            use sha2::{Digest, Sha256};
            use std::sync::atomic::{AtomicU64, Ordering};
            static SERIAL: AtomicU64 = AtomicU64::new(0);
            let seed = format!(
                "{}:{:?}:{}",
                std::process::id(),
                SystemTime::now(),
                SERIAL.fetch_add(1, Ordering::Relaxed)
            );
            let id: String = format!("{:x}", Sha256::digest(seed.as_bytes())).chars().take(32).collect();
            let mut command = python_command()?;
            command.args([
                "-I",
                "-B",
                "-c",
                SOURCE,
                "native-run",
                "git",
                &selected.path,
                &id,
            ]);
            command.env_remove("PIVAN_TASK_PATH");
            command.env_remove("PIVAN_LOG_ORIGIN_SESSION");
            command.env_remove("PIVAN_LOG_ORIGIN_CALL");
            command.env_remove("PIVAN_GIT_DIAGNOSTIC_SESSION");
            command.env_remove("PIVAN_GIT_DIAGNOSTIC_CALL");
            command.env_remove("PIVAN_GIT_PARENT_OPERATION");
            command.env_remove("PIVAN_LOG_ORIGIN_RECEIPT");
            command.env_remove("PIVAN_LOG_ORIGIN_INVOCATION");
            command.env_remove("PIVAN_LOG_OWNER_WORKSPACE");
            let workspace = crate::workspace_ops::selection_state::runtime_workspace_root().or_else(|| {
                cfg!(debug_assertions)
                    .then(|| std::env::var_os("PIVAN_WORKSPACE_ROOT").map(PathBuf::from))
                    .flatten()
            });
            if let Some(workspace) = workspace {
                command.env("PIVAN_WORKSPACE_ROOT", &workspace);
                let store = std::env::var_os("PIVAN_STATE_LOG_DIR")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| workspace.join(".pivan-state-log"))
                    .join("git-operations");
                REFERENCES.with(|references| {
                    let mut references = references.borrow_mut();
                    if references.len() == 8 {
                        references.remove(0);
                    }
                    references.push(serde_json::json!({
                        "store": store,
                        "operationId": id,
                        "availability": "unverified",
                        "reason": "persistence-unverified",
                        "recovery": "Attempted reference only; command may be unspawned or recording may have failed. Use git-record for this ID and doctor for current store category/recovery; neither proves complete history."
                    }));
                });
            }
            command
        } else {
            Command::new(&selected.path)
        };
        command.env("PATH", path);
        if tool == "git" { command.env("GIT_OPTIONAL_LOCKS", "0"); }
        Ok(command)
    }) {
        Ok(command) => command,
        Err(error) => {
            let mut command = Command::new("/bin/sh");
            command.args([
                "-c",
                "printf '%s\\n' \"$1\" >&2; exit 127",
                "pivan-git-tools",
                &error,
            ]);
            command
        }
    }
}

pub(crate) fn direct_query() -> Result<Command, String> {
    let selected = select("git")?;
    let mut command = Command::new(&selected.path);
    command
        .env(
            "PATH",
            child_path(&crate::exec_env::startup_safe_augmented_path())?,
        )
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env_remove("PIVAN_GIT_PARENT_OPERATION");
    Ok(command)
}

thread_local! {
    static REFERENCES: std::cell::RefCell<Vec<serde_json::Value>> = const { std::cell::RefCell::new(Vec::new()) };
}

pub(crate) fn with_operation_references<T>(
    job: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    REFERENCES.with(|references| references.borrow_mut().clear());
    let result = job();
    let references = REFERENCES.with(|references| std::mem::take(&mut *references.borrow_mut()));
    result.map_err(|error| {
        if references.is_empty() {
            error
        } else {
            format!(
                "{error}\n[Pivan Git operation references: {}]",
                serde_json::json!(references)
            )
        }
    })
}

pub(crate) fn observe_index_lock(workspace: &std::path::Path) -> Result<serde_json::Value, String> {
    let raw = crate::diagnostic_probe::output(
        python_command()?
            .args(["-I", "-B", "-c", SOURCE, "observe-index-lock", "git"])
            .arg(managed_root())
            .current_dir(workspace)
            .env("PIVAN_WORKSPACE_ROOT", workspace)
            .env("PATH", crate::exec_env::startup_safe_augmented_path()),
        Duration::from_secs(5),
    )?;
    serde_json::from_str(&raw).map_err(|error| format!("Invalid Git lock observation: {error}"))
}

pub(crate) fn shell_context(git_bin: &str) -> String {
    format!(
        "export PATH={}:\"$PATH\"\nhash -r 2>/dev/null || true\n",
        quote(git_bin)
    )
}
