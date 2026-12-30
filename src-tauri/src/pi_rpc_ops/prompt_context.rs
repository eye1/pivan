use std::path::Path;
use std::process::Command;
use std::time::Duration;

pub(super) const TOOL_PROMPT_WORDING_FILE: &str = "pivanToolPromptWording.ts";
const TOOL_PROMPT_WORDING_SOURCE: &str =
    include_str!("../../../src/piExtensions/pivanToolPromptWording.ts");
const CHECKLIST_REMINDER_FILE: &str = "pivanChecklistReminder.ts";
const CHECKLIST_REMINDER_SOURCE: &str =
    include_str!("../../../src/piExtensions/pivanChecklistReminder.ts");
pub(super) const QUESTIONNAIRE_CLARIFICATION: &str =
    include_str!("../../harness-prompts/questionnaire-clarification.md");
pub(super) const OPERATOR_STOP_MESSAGES: &str =
    include_str!("../../harness-prompts/operator-stop-messages.md");
const CLI_ORIENTATION_ENV: &str = "PIVAN_STARTUP_CLI_ORIENTATION";
const TASK_GUIDANCE_ENV: &str = "PIVAN_STARTUP_TASK_GUIDANCE";
const HELP_TIMEOUT: Duration = Duration::from_secs(1);

pub(super) fn materialize_tool_prompt_wording(path: &Path) -> Result<(), String> {
    if std::fs::read_to_string(path).ok().as_deref() != Some(TOOL_PROMPT_WORDING_SOURCE) {
        crate::atomic_file::replace(path, TOOL_PROMPT_WORDING_SOURCE.as_bytes()).map_err(
            |error| format!("Failed to materialize Pi tool prompt wording extension: {error}"),
        )?;
    }
    Ok(())
}

pub(super) fn session_command_args(
    session_path: Option<&str>,
    guard_path: &Path,
    skill_package: &Path,
) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(path) = session_path.filter(|path| !path.trim().is_empty()) {
        args.push("--session".to_string());
        args.push(path.to_string());
    }
    args.extend(pi_rpc_command_args(guard_path, skill_package));
    args
}

pub(super) fn pi_rpc_command_args(guard_path: &Path, skill_package: &Path) -> Vec<String> {
    vec![
        "--mode".to_string(),
        "rpc".to_string(),
        "--no-extensions".to_string(),
        "--extension".to_string(),
        guard_path.to_string_lossy().to_string(),
        "--extension".to_string(),
        guard_path
            .with_file_name("pivanSessionCatalog.ts")
            .to_string_lossy()
            .to_string(),
        "--extension".to_string(),
        guard_path
            .with_file_name(TOOL_PROMPT_WORDING_FILE)
            .to_string_lossy()
            .to_string(),
        "--extension".to_string(),
        guard_path
            .with_file_name(pivan_domain::pi_live::model_refresh::EXTENSION_FILE)
            .to_string_lossy()
            .to_string(),
        "--extension".to_string(),
        skill_package.to_string_lossy().to_string(),
        "--append-system-prompt".to_string(),
        skill_package
            .join("pivan-skill-context.txt")
            .to_string_lossy()
            .to_string(),
        "--append-system-prompt".to_string(),
        OPERATOR_STOP_MESSAGES.to_string(),
        "--append-system-prompt".to_string(),
        QUESTIONNAIRE_CLARIFICATION.to_string(),
    ]
}

pub(super) fn attach_checklist_reminder(
    pi: &mut Command,
    task: Option<&Path>,
    session_file: &str,
    guard_path: &Path,
    runtime: &Path,
) {
    const TASK: &str = "PIVAN_CHECKLIST_WORKER_TASK";
    const SESSION: &str = "PIVAN_CHECKLIST_WORKER_SESSION";
    const HELPER: &str = "PIVAN_CHECKLIST_WORKER_HELPER";
    pi.env_remove(TASK).env_remove(SESSION).env_remove(HELPER);
    let Some(task) = task else { return };
    let extension = guard_path.with_file_name(CHECKLIST_REMINDER_FILE);
    if std::fs::read_to_string(&extension).ok().as_deref() != Some(CHECKLIST_REMINDER_SOURCE) {
        if let Err(error) =
            crate::atomic_file::replace(&extension, CHECKLIST_REMINDER_SOURCE.as_bytes())
        {
            eprintln!("Pivan startup: checklist reminder extension unavailable: {error}");
            return;
        }
    }
    pi.arg("--extension")
        .arg(extension)
        .env(TASK, task)
        .env(SESSION, session_file)
        .env(HELPER, runtime.join("agent/checklist_reminder.py"));
}

pub(super) fn attach_task_guidance(
    pi: &mut Command,
    fresh_conversation: bool,
    role: Option<&str>,
    guidance: impl FnOnce() -> Option<String>,
) {
    pi.env_remove(TASK_GUIDANCE_ENV);
    if fresh_conversation && matches!(role, Some("guided-create" | "task-worker")) {
        if let Some(section) = guidance() {
            pi.env(TASK_GUIDANCE_ENV, section);
        }
    }
}

pub(super) fn attach_cli_orientation(
    pi: &mut Command,
    fresh_conversation: bool,
    lookup: impl FnOnce() -> Option<String>,
) {
    if !fresh_conversation {
        pi.env_remove(CLI_ORIENTATION_ENV);
        return;
    }
    let reference = match lookup() {
        Some(help) => format!(
            "## Pivan harness CLI reference\n\nPivan already ran `pivan-harness --help` to show the commands this session can use. This read-only catalog is reference, not permission; use command-specific help as needed.\n\n{help}"
        ),
        None => {
            eprintln!("Pivan startup: CLI orientation unavailable (help lookup failed or returned invalid output)");
            "Pivan could not retrieve the harness CLI catalog at startup. Command help remains available on demand.".into()
        }
    };
    pi.env(CLI_ORIENTATION_ENV, reference);
}

pub(super) fn cli_help(workspace: &Path) -> Option<String> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("PIVAN_APP_OPERATIONS_CLI") {
        let path = Path::new(&path);
        return path
            .is_absolute()
            .then(|| read_help(path, workspace))
            .flatten();
    }
    read_help(
        Path::new(crate::harness_runtime::INSTALLED_HARNESS_CLI),
        workspace,
    )
}

fn read_help(executable: &Path, workspace: &Path) -> Option<String> {
    let mut command = Command::new(executable);
    command
        .arg("--help")
        .current_dir(workspace)
        .env_remove("ENV")
        .env_remove("PYTHONHOME")
        .env_remove("PYTHONPATH")
        .env("PYTHONNOUSERSITE", "1")
        .env("PYTHONDONTWRITEBYTECODE", "1");
    capture_help(&mut command, HELP_TIMEOUT)
}

fn capture_help(command: &mut Command, timeout: Duration) -> Option<String> {
    let help = crate::diagnostic_probe::output(command, timeout).ok()?;
    (help.starts_with("Usage:\n  pivan-harness ")
        && !help.contains('\u{fffd}')
        && !help
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t'))
    .then_some(help)
}

#[cfg(test)]
mod tests;
