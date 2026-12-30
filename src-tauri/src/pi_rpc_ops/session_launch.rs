use super::boundary_assets::materialize_pivan_tool_boundary_guard;
use super::launch_origin::LaunchOrigin;
use super::live_process::stop_child;
use super::session_catalog::materialize_pivan_session_catalog;
use super::shell_context::{self, materialize_pi_rpc_shell_context};
use super::{
    default_session_dir_for_cwd, installed_harness_python, ownership, primary_checkout,
    prompt_context, require_app_support_dir, task_watch, LaunchOriginInput, PiRpcSessionHandle,
    PiRpcShellContextInput, RpcGlobalState, APP_SUPPORT_HOME_ERROR,
};
use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use crate::harness_runtime::INSTALLED_HARNESS_RUNTIME;
use crate::pi_runtime;
use crate::workspace_ops::current_workspace_root;
use pivan_application::pi_live;
use pivan_domain::pi_history::PiSessionDisplayType;
use pivan_domain::pi_live::task_watch::Role;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, Runtime};

fn task_path(shell_context: Option<&PiRpcShellContextInput>) -> Option<&str> {
    shell_context.and_then(|context| context.task_path.as_deref())
}

pub(crate) struct PiRpcStartRequest<'a> {
    pub(crate) display_type: Option<PiSessionDisplayType>,
    pub(crate) creator_epic_id: Option<String>,
    pub(crate) session_file_path: Option<&'a str>,
    pub(crate) fresh_conversation: bool,
    pub(crate) task_guidance_role: Option<&'a str>,
    pub(crate) duty_epic_id: Option<&'a str>,
    pub(crate) hold_for_model: bool,
    pub(crate) authority: LaunchOriginInput<'a>,
}

pub(crate) fn spawn_rpc_session<R: Runtime>(
    session_id: &str,
    session_prompt: Option<&str>,
    request: PiRpcStartRequest<'_>,
    shell_context: Option<PiRpcShellContextInput>,
    app_handle: AppHandle<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    numeric_id: u32,
) -> Result<(), String> {
    let PiRpcStartRequest {
        display_type,
        creator_epic_id,
        session_file_path,
        fresh_conversation,
        task_guidance_role,
        duty_epic_id,
        hold_for_model,
        authority,
    } = request;
    let origin = authority.resolve(shell_context.is_some(), session_file_path.is_some())?;
    let workspace_root = current_workspace_root()?;
    let display_type =
        launch_display_type(display_type, origin, session_file_path, &workspace_root);
    let role = display_type
        .and_then(PiSessionDisplayType::side_session_role)
        .unwrap_or(Role::Implementation);
    if role == Role::Friction {
        admit_friction(origin, session_file_path, &workspace_root)
            .map_err(|message| pre_spawn_rejection(session_id, message))?;
    }
    static SIDE_SESSION_START: Mutex<()> = Mutex::new(());
    let _side_start = role
        .is_side_session()
        .then(|| SIDE_SESSION_START.lock())
        .transpose()
        .map_err(|error| error.to_string())?;
    let ownership = ownership::Ownership::acquire(
        &require_app_support_dir()?.join("pi-worker-ownership"),
        session_id,
    )?;
    if let Some(path) = session_file_path {
        ownership.transcript(Path::new(path))?;
    }
    if let Some(task) = task_path(shell_context.as_ref()) {
        if role.is_side_session() {
            check_task_is_free(&state, task, role)
                .map_err(|message| pre_spawn_rejection(session_id, message))?;
        } else {
            if let LaunchOrigin::TaskStart(claim) = origin {
                set_aside_earlier_worker(&state, claim, task)
                    .map_err(|message| pre_spawn_rejection(session_id, message))?;
            }
            ownership.task(Path::new(task))?;
        }
        crate::task_start::check_worker_controls(task)?;
    }
    if matches!(
        origin,
        LaunchOrigin::TaskStart(_) | LaunchOrigin::Successor(_) | LaunchOrigin::Repair(_)
    ) {
        let task = task_path(shell_context.as_ref()).ok_or("Missing successor task context")?;
        if !role.is_side_session() {
            check_task_is_free(&state, task, role)?;
        }
    }
    let duty = match duty_epic_id {
        Some(epic) => Some(admit_duty(
            origin,
            session_file_path,
            &workspace_root,
            epic,
        )?),
        None => resume_duty(origin, session_file_path, &workspace_root),
    };
    let display_type = duty
        .as_ref()
        .map(|_| PiSessionDisplayType::Duty)
        .or(display_type);

    pi_live::start(&mut NativeStartup {
        session_id,
        session_prompt,
        hold_for_model,
        display_type,
        creator_epic_id,
        session_file_path,
        fresh_conversation,
        task_guidance_role,
        role,
        origin,
        shell_context,
        app_handle,
        state,
        numeric_id,
        workspace_root,
        ownership: Some(ownership),
        duty,
    })
}

fn set_aside_earlier_worker(
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    claim: &crate::task_start::StartClaim,
    task: &str,
) -> Result<(), String> {
    let channel = RpcGlobalState(state.clone()).start_channel(&claim.session_id)?;
    let earlier = channel
        .lock()
        .map_err(|e| e.to_string())?
        .earlier_worker(&claim.request_id, task);
    let Some(earlier) = earlier else {
        return Ok(());
    };
    crate::task_start::check_worker_controls(task)?;
    task_watch::earlier_worker::set_aside(state, &earlier, task)
}

fn admit_duty(
    origin: LaunchOrigin<'_>,
    session_file: Option<&str>,
    workspace_root: &Path,
    epic: &str,
) -> Result<crate::duty::Lease, String> {
    if !matches!(origin, LaunchOrigin::Ordinary) || session_file.is_some() {
        return Err("A duty session starts fresh and carries no other authority".into());
    }
    let workspace = workspace_root.to_str().ok_or("Invalid workspace path")?;
    crate::duty::on_since(workspace).ok_or("Duty is off")?;
    crate::duty::slots().admit(workspace, epic)
}

fn resume_duty(
    origin: LaunchOrigin<'_>,
    session_file: Option<&str>,
    workspace_root: &Path,
) -> Option<crate::duty::Lease> {
    let path = session_file.filter(|_| matches!(origin, LaunchOrigin::Ordinary))?;
    let saved = crate::pi_session_grouping::saved_grouping(Path::new(path), workspace_root)
        .inspect_err(|error| eprintln!("[duty] {error}"))
        .ok()??;
    let epic = saved
        .epic_id
        .filter(|_| saved.display_type == Some(PiSessionDisplayType::Duty))?;
    crate::pi_session_grouping::epic_folder(workspace_root, &epic)?;
    crate::duty::slots().resume(workspace_root.to_str()?, &epic)
}

fn admit_friction(
    origin: LaunchOrigin<'_>,
    session_file: Option<&str>,
    workspace: &Path,
) -> Result<(), String> {
    let allowed = matches!(origin, LaunchOrigin::TaskStart(_))
        || (matches!(origin, LaunchOrigin::Ordinary)
            && session_file.is_some_and(|path| {
                crate::pi_session_grouping::saved_display_type(Path::new(path), workspace)
                    == Some(PiSessionDisplayType::Friction)
            }));
    allowed
        .then_some(())
        .ok_or_else(|| "Friction needs a task-start claim or a saved friction session".into())
}

fn launch_display_type(
    claimed: Option<PiSessionDisplayType>,
    origin: LaunchOrigin<'_>,
    session_file: Option<&str>,
    workspace_root: &Path,
) -> Option<PiSessionDisplayType> {
    use PiSessionDisplayType::{Duty, Epic, Other, Reviewer};
    let saved = session_file.and_then(|path| {
        crate::pi_session_grouping::saved_display_type(Path::new(path), workspace_root)
    });
    if let Some(side) = saved.filter(|kind| kind.side_session_role().is_some()) {
        return Some(side);
    }
    if matches!(claimed, Some(Reviewer | PiSessionDisplayType::Friction)) {
        return claimed;
    }
    let unproven = claimed.filter(|claimed| !claimed.is_assistant());
    match (origin, session_file) {
        (LaunchOrigin::Ordinary, None) => claimed,
        (LaunchOrigin::Ordinary, Some(_))
            if matches!(claimed, None | Some(Epic | Duty | Other)) =>
        {
            saved.or(unproven)
        }
        _ => unproven,
    }
}

pub(crate) fn check_task_is_free(
    state: &Mutex<HashMap<String, PiRpcSessionHandle>>,
    task: &str,
    role: Role,
) -> Result<(), String> {
    let sessions = state.lock().map_err(|e| e.to_string())?;
    if sessions
        .values()
        .any(|handle| handle.task_path.as_deref() == Some(task) && handle.watch_role() == role)
    {
        return Err(if role.is_side_session() {
            format!(
                "A {} session is already open on this task; use task-message --role {}",
                role.label(),
                role.label()
            )
        } else {
            "Successor already has a live app session; inspect it and use normal Resume".into()
        });
    }
    Ok(())
}

pub(super) struct NativeStartup<'a, R: Runtime> {
    pub(super) session_id: &'a str,
    pub(super) session_prompt: Option<&'a str>,
    pub(super) hold_for_model: bool,
    pub(super) display_type: Option<PiSessionDisplayType>,
    pub(super) creator_epic_id: Option<String>,
    pub(super) session_file_path: Option<&'a str>,
    pub(super) fresh_conversation: bool,
    pub(super) task_guidance_role: Option<&'a str>,
    pub(super) role: Role,
    pub(super) origin: LaunchOrigin<'a>,
    pub(super) shell_context: Option<PiRpcShellContextInput>,
    pub(super) app_handle: AppHandle<R>,
    pub(super) state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    pub(super) numeric_id: u32,
    pub(super) workspace_root: PathBuf,
    pub(super) ownership: Option<Arc<ownership::Ownership>>,
    pub(super) duty: Option<crate::duty::Lease>,
}

pub(super) struct PreparedSession {
    pub(super) tool_boundary_guard:
        Arc<Mutex<crate::tool_boundary_guard::SessionToolBoundaryGuard>>,
    pub(super) command: Command,
    pub(super) shell_context_path: PathBuf,
    pub(super) task_created_channel: Option<crate::task_created::Channel>,
    pub(super) successor_channel: Option<PathBuf>,
    pub(super) start_channel: Option<crate::task_start::Channel>,
    pub(super) watch_transcript: String,
}

pub(super) struct SessionCommandEnvironment<'a> {
    pub(super) workspace_root: &'a Path,
    pub(super) repositories_root: &'a Path,
    pub(super) worktree_root: &'a Path,
    pub(super) shell_context_path: &'a Path,
    pub(super) guard_config: &'a Path,
    pub(super) skill_package: &'a Path,
    pub(super) task_created_channel: Option<&'a Path>,
    pub(super) successor_channel: Option<&'a Path>,
    pub(super) start_channel: Option<&'a Path>,
}

pub(super) fn assemble_session_command(
    pi_command: &pi_runtime::PiCommandSpec,
    command_args: Vec<String>,
    environment: SessionCommandEnvironment<'_>,
) -> Result<Command, String> {
    let mut full_args = pi_command.args_prefix.clone();
    full_args.extend(command_args);

    let mut command = Command::new(&pi_command.program);
    command
        .args(&full_args)
        .env(
            "PATH",
            crate::managed_python::child_path(
                environment.shell_context_path,
                &pi_rpc_child_path()?,
            ),
        )
        .env("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", environment.guard_config)
        .env(
            "PIVAN_BUILTIN_SKILLS_ROOT",
            environment.skill_package.join(".agents/skills"),
        )
        .env("PIVAN_WORKSPACE_ROOT", environment.workspace_root)
        .env(
            "PIVAN_SOURCE_AVAILABLE",
            crate::workspace_source_available::session_value(environment.workspace_root),
        )
        .env("PIVAN_REPOSITORIES_ROOT", environment.repositories_root)
        .env("PIVAN_WORKTREE_ROOT", environment.worktree_root)
        .env("PIVAN_HARNESS_PYTHON", installed_harness_python())
        .env("BASH_ENV", environment.shell_context_path)
        .env_remove(shell_context::LOADED_SHELL_CONTEXT)
        .env(
            "PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT",
            crate::tool_boundary_context::manifest_path(environment.shell_context_path),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .current_dir(environment.workspace_root);

    if pi_command.source == "bundled" {
        let root = Path::new(&pi_command.pi_path)
            .ancestors()
            .nth(5)
            .ok_or("Bundled parser dependency root unavailable")?;
        command.env("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", root);
    } else {
        command.env_remove("PIVAN_TOOL_BOUNDARY_PARSER_ROOT");
    }
    for (name, directory) in [
        (
            "PIVAN_TASK_CREATED_CHANNEL",
            environment.task_created_channel,
        ),
        (
            "PIVAN_TASK_SUCCESSOR_CHANNEL",
            environment.successor_channel,
        ),
        ("PIVAN_TASK_START_CHANNEL", environment.start_channel),
    ] {
        if let Some(directory) = directory {
            command.env(name, directory);
        } else {
            command.env_remove(name);
        }
    }

    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    Ok(command)
}

struct StartupRuntime {
    resource_dir: Option<PathBuf>,
    pi_command: pi_runtime::PiCommandSpec,
    harness_runtime_root: PathBuf,
    tool_boundary_guard: Arc<Mutex<crate::tool_boundary_guard::SessionToolBoundaryGuard>>,
    guard_config: PathBuf,
    guard_path: PathBuf,
    skill_package: PathBuf,
}

fn prepare_startup_runtime<R: Runtime>(app: &AppHandle<R>) -> Result<StartupRuntime, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(app);
    let pi_command = pi_runtime::resolve_pi_command(resource_dir.as_deref())?;
    let harness_runtime_root = std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(INSTALLED_HARNESS_RUNTIME));
    if !crate::task_identity::runtime_supports_ids(&harness_runtime_root) {
        return Err("Incompatible Pivan harness: install/rebuild the app and four-digit task-ID runtime together before starting a writer. For contributor verification select the matching PIVAN_HARNESS_RUNTIME_ROOT.".into());
    }

    let tool_boundary_guard = Arc::new(Mutex::new(
        crate::tool_boundary_guard::SessionToolBoundaryGuard::new(
            &app.path().app_cache_dir().map_err(|e| e.to_string())?,
        )?,
    ));
    let guard_config = tool_boundary_guard
        .lock()
        .map_err(|e| e.to_string())?
        .config_path();
    let guard_path = materialize_pivan_tool_boundary_guard()?;
    materialize_pivan_session_catalog(&guard_path.with_file_name("pivanSessionCatalog.ts"))?;
    prompt_context::materialize_tool_prompt_wording(
        &guard_path.with_file_name(prompt_context::TOOL_PROMPT_WORDING_FILE),
    )?;
    super::model_refresh::materialize(
        &guard_path.with_file_name(pivan_domain::pi_live::model_refresh::EXTENSION_FILE),
    )?;
    let skill_package = crate::bundled_skills::materialize(&require_app_support_dir()?)?;
    Ok(StartupRuntime {
        resource_dir,
        pi_command,
        harness_runtime_root,
        tool_boundary_guard,
        guard_config,
        guard_path,
        skill_package,
    })
}

struct ProvisionedChannels {
    created: Option<crate::task_created::Channel>,
    successor: Option<PathBuf>,
    start: Option<crate::task_start::Channel>,
}

fn provision_session_channels(
    workspace_root: &Path,
    session_id: &str,
    task: Option<&str>,
    session_file: Option<&str>,
    role: Role,
    harness_runtime_root: &Path,
) -> Result<ProvisionedChannels, String> {
    let created = if crate::task_created::should_attempt_receipt_channel(
        harness_runtime_root,
        session_file.is_some(),
    ) {
        crate::task_created::Channel::provision(
            &require_app_support_dir()?.join("task-created-receipts"),
            &default_session_dir_for_cwd(workspace_root),
            workspace_root,
            session_id,
            session_file,
        )?
    } else {
        None
    };
    #[cfg(unix)]
    let created = created.map(|mut channel| {
        if session_file.is_none() {
            channel.enable_creator_name(harness_runtime_root);
        }
        channel
    });
    let successor = match (task.filter(|_| !role.is_side_session()), session_file) {
        (Some(task), Some(session)) => crate::task_successor::provision(
            workspace_root,
            task,
            session_id,
            session,
            harness_runtime_root,
        )?,
        _ => None,
    };
    let start = crate::task_start::Channel::provision(
        &require_app_support_dir()?.join("task-start-channels"),
        workspace_root,
        session_id,
        task.filter(|_| !role.is_side_session()),
        session_file,
        harness_runtime_root,
    )?;
    Ok(ProvisionedChannels {
        created,
        successor,
        start,
    })
}

fn select_session_file(
    workspace_root: &Path,
    session_file: Option<&str>,
    creator_channel: Option<&crate::task_created::Channel>,
    owner: Option<&ownership::Ownership>,
) -> Result<String, String> {
    let path = if let Some(channel) = creator_channel {
        channel.session_path.to_string_lossy().into_owned()
    } else if let Some(path) = session_file {
        path.to_owned()
    } else {
        let directory = default_session_dir_for_cwd(workspace_root);
        fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        directory
            .join(format!(
                "pivan-{}-{}.jsonl",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(|error| error.to_string())?
                    .as_nanos()
            ))
            .to_string_lossy()
            .into_owned()
    };
    if let Some(owner) = owner {
        owner.transcript(Path::new(&path))?;
    }
    Ok(path)
}

impl<R: Runtime> NativeStartup<'_, R> {
    fn prepare_command(
        &self,
        runtime: &StartupRuntime,
        channels: &ProvisionedChannels,
        session_file: &str,
    ) -> Result<(Command, PathBuf), String> {
        let mut command_args = prompt_context::session_command_args(
            Some(session_file),
            &runtime.guard_path,
            &runtime.skill_package,
        );
        append_claude_code_extension(
            &mut command_args,
            crate::claude_code_subscription::enabled()?,
            runtime.resource_dir.as_deref(),
        )?;
        append_web_search_extension(
            &mut command_args,
            crate::claude_code_subscription::web_search_enabled()?,
            runtime.resource_dir.as_deref(),
        )?;
        let repositories_root = pivan_repositories_root().ok_or(APP_SUPPORT_HOME_ERROR)?;
        let worktree_root = pivan_worktrees_root().ok_or(APP_SUPPORT_HOME_ERROR)?;
        let shell_context_path = materialize_pi_rpc_shell_context(
            self.session_id,
            self.numeric_id,
            &self.workspace_root,
            &repositories_root,
            &worktree_root,
            &self.shell_context,
        )?;
        let mut command = assemble_session_command(
            &runtime.pi_command,
            command_args,
            SessionCommandEnvironment {
                workspace_root: &self.workspace_root,
                repositories_root: &repositories_root,
                worktree_root: &worktree_root,
                shell_context_path: &shell_context_path,
                guard_config: &runtime.guard_config,
                skill_package: &runtime.skill_package,
                task_created_channel: channels
                    .created
                    .as_ref()
                    .map(|channel| channel.directory.as_path()),
                successor_channel: channels.successor.as_deref(),
                start_channel: channels
                    .start
                    .as_ref()
                    .map(|channel| channel.directory.as_path()),
            },
        )?;
        prompt_context::attach_checklist_reminder(
            &mut command,
            self.origin.worker_task(
                self.role,
                self.task_guidance_role,
                task_path(self.shell_context.as_ref()),
            ),
            session_file,
            &runtime.guard_path,
            &runtime.harness_runtime_root,
        );
        command.env_remove("PIVAN_TEMPLATE_REPAIR_BYTES");
        if let Some(expected) = self
            .shell_context
            .as_ref()
            .and_then(|context| context.template_repair_root.as_deref())
        {
            if self.workspace_root != Path::new(expected)
                || current_workspace_root()? != self.workspace_root
            {
                return Err("Selected workspace changed before starting template repair.".into());
            }
            command.env(
                "PIVAN_TEMPLATE_REPAIR_BYTES",
                crate::workspace_ops::template_repair::app_template_payload()?,
            );
        }
        if let Some(owner) = &self.ownership {
            owner.inherit(&mut command)?;
        }
        if let Some(channel) = &channels.start {
            channel.inherit(&mut command);
        }
        prompt_context::attach_task_guidance(
            &mut command,
            self.fresh_conversation,
            self.task_guidance_role
                .filter(|_| !self.role.is_side_session()),
            || crate::bundled_skills::startup_task_guidance(&runtime.skill_package),
        );
        prompt_context::attach_cli_orientation(&mut command, self.fresh_conversation, || {
            prompt_context::cli_help(&self.workspace_root)
        });
        Ok((command, shell_context_path))
    }

    fn prepare_session(&self) -> Result<PreparedSession, String> {
        let runtime = prepare_startup_runtime(&self.app_handle)?;
        let channels = provision_session_channels(
            &self.workspace_root,
            self.session_id,
            task_path(self.shell_context.as_ref()),
            self.session_file_path,
            self.role,
            &runtime.harness_runtime_root,
        )?;
        let session_file = select_session_file(
            &self.workspace_root,
            self.session_file_path,
            channels.created.as_ref(),
            self.ownership.as_deref(),
        )?;
        let (command, shell_context_path) =
            self.prepare_command(&runtime, &channels, &session_file)?;
        Ok(PreparedSession {
            tool_boundary_guard: runtime.tool_boundary_guard,
            command,
            shell_context_path,
            task_created_channel: channels.created,
            successor_channel: channels.successor,
            start_channel: channels.start,
            watch_transcript: session_file,
        })
    }
}

impl<R: Runtime> pi_live::Startup for NativeStartup<'_, R> {
    type Lease = crate::task_resource_fence::AdmissionLease;
    type Prepared = PreparedSession;
    type Process = std::process::Child;

    fn admit(&mut self) -> Result<Self::Lease, String> {
        (|| {
            let task = task_path(self.shell_context.as_ref()).map(Path::new);
            if let Some(message) = self
                .origin
                .worker_task(
                    self.role,
                    self.task_guidance_role,
                    task_path(self.shell_context.as_ref()),
                )
                .and_then(|task| {
                    pivan_repositories_root().and_then(|root| {
                        primary_checkout::refusal(&self.workspace_root, task, &root)
                    })
                })
            {
                return Err(message);
            }
            let lease = crate::task_resource_fence::admit(&self.workspace_root)?;
            lease.invalidate(&self.workspace_root, task)?;
            Ok(lease)
        })()
        .map_err(|message| pre_spawn_rejection(self.session_id, message))
    }

    fn prepare(&mut self) -> Result<Self::Prepared, String> {
        self.prepare_session()
            .map_err(|message| pre_spawn_rejection(self.session_id, message))
    }

    fn launch(
        &mut self,
        resource_lease: &Self::Lease,
        prepared: &mut Self::Prepared,
    ) -> Result<Self::Process, String> {
        let session_file_path = self.session_file_path;
        let state = &self.state;
        let task = task_path(self.shell_context.as_ref());
        let workspace_root = &self.workspace_root;
        let session_id = self.session_id;
        let mut spawn = |origin: Option<&crate::task_start::ChannelLease>| {
            if let Some(task) = task {
                crate::task_start::check_worker_controls(task)?;
            }
            if let Some(origin) = origin {
                origin.inherit(&mut prepared.command);
            }
            let mut child = prepared.command.spawn().map_err(format_pi_spawn_error)?;
            if let Err(error) = resource_lease.record_process_group(child.id()) {
                stop_child(&mut child);
                return Err(error);
            }
            Ok(child)
        };
        let child = match self.origin {
            LaunchOrigin::Creator(claim) => {
                let channel = RpcGlobalState(state.clone())
                    .creator_channel(&claim.session_id, &claim.request_id)?;
                let result = channel.lock().map_err(|e| e.to_string())?.launch_creator(
                    &current_workspace_root()?,
                    &claim.request_id,
                    session_id,
                    || spawn(None),
                );
                result?
            }
            LaunchOrigin::TaskStart(claim) => {
                let channel = RpcGlobalState(state.clone()).start_channel(&claim.session_id)?;
                let mut channel = channel.lock().map_err(|e| e.to_string())?;
                channel.check_launch_role(&claim.request_id, self.role)?;
                let result = channel.launch(
                    &claim.request_id,
                    task.ok_or("Missing task-start target")?,
                    session_id,
                    session_file_path.ok_or("Missing task-start session identity")?,
                    crate::pi_history::resolve_session_path,
                    |origin| spawn(Some(origin)),
                );
                result?
            }
            LaunchOrigin::Successor(request) => crate::task_successor::launch(
                workspace_root,
                request,
                task.ok_or("Missing successor task context")?,
                session_id,
                session_file_path.ok_or("Missing successor session identity")?,
                || spawn(None),
            )?,
            LaunchOrigin::Repair(key) => {
                if current_workspace_root()? != *workspace_root {
                    return Err("repair workspace changed before native Start".into());
                }
                crate::task_start::begin_repair(
                    workspace_root,
                    key,
                    task.ok_or("Missing repair task context")?,
                    session_id,
                    session_file_path.ok_or("Missing repair session identity")?,
                )?;
                spawn(None)?
            }
            LaunchOrigin::Ordinary => spawn(None)?,
        };

        if let Some(channel) = &mut prepared.start_channel {
            channel.worker_started();
        }
        Ok(child)
    }

    fn install(&mut self, child: Self::Process, prepared: &Self::Prepared) -> Result<(), String> {
        self.install_started(child, prepared)
    }

    fn retain(
        &mut self,
        resource_lease: Self::Lease,
        prepared: Self::Prepared,
    ) -> Result<(), String> {
        let PreparedSession {
            task_created_channel,
            successor_channel,
            start_channel,
            watch_transcript,
            ..
        } = prepared;
        if let Some(handle) = self
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .get_mut(self.session_id)
        {
            handle.resource_lease = Some(resource_lease);
            handle.task_created_channel =
                task_created_channel.map(|channel| Arc::new(Mutex::new(channel)));
            handle.successor_channel = successor_channel;
            handle.start_channel = start_channel.map(|channel| Arc::new(Mutex::new(channel)));
            handle.task_path = self
                .shell_context
                .as_ref()
                .and_then(|context| context.task_path.clone());
            handle.task_watch.display_type = self.display_type;
            handle.notification.history = self.session_file_path.map(str::to_owned);
        }
        task_watch::start(self, &watch_transcript);
        Ok(())
    }
}

fn pre_spawn_rejection(session_id: &str, message: String) -> String {
    format!(
        "PIVAN_PRESPAWN_REJECTED:{}",
        serde_json::json!({
            "schemaVersion": 1, "sessionId": session_id, "message": message
        })
    )
}

pub(super) fn append_claude_code_extension(
    args: &mut Vec<String>,
    enabled: bool,
    resource_dir: Option<&Path>,
) -> Result<(), String> {
    if enabled {
        push_extension(args, pi_runtime::claude_code_extension(resource_dir)?);
    }
    Ok(())
}

pub(super) fn append_web_search_extension(
    args: &mut Vec<String>,
    enabled: bool,
    resource_dir: Option<&Path>,
) -> Result<(), String> {
    if enabled {
        push_extension(args, pi_runtime::web_search_extension(resource_dir)?);
    }
    Ok(())
}

fn push_extension(args: &mut Vec<String>, extension: PathBuf) {
    args.push("--extension".into());
    args.push(extension.to_string_lossy().into_owned());
}

pub(super) fn pi_rpc_child_path() -> Result<String, String> {
    crate::managed_git_tools::child_path(&crate::exec_env::augmented_path())
}

pub(super) fn format_pi_spawn_error(error: std::io::Error) -> String {
    format!("Failed to spawn pi --mode rpc --no-extensions --extension <pivan-tool-boundary-guard>: {error}")
}

#[cfg(test)]
#[path = "session_launch/tests.rs"]
mod tests;
