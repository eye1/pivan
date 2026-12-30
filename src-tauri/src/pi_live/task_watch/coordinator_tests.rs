use super::*;
use crate::test_support::task_world::TaskWorld;
use pivan_domain::pi_live::task_watch::Role;
use serde_json::json;
use std::{fs, path::PathBuf};

fn assistant() -> Grant {
    Grant {
        session_id: "caller".into(),
        grant_id: "a".repeat(32),
        duty: false,
    }
}

fn caller_watch(workspace: &Path, assistant: Option<Grant>) -> StartWatch {
    StartWatch {
        binding: Binding {
            workspace: workspace.to_string_lossy().into_owned(),
            transcript: "/caller".into(),
            store: workspace.join("watch.json"),
        },
        assistant,
        duty: None,
        origin_task: None,
        sessions: Vec::new(),
    }
}

fn start_channel(workspace: &Path) -> Result<crate::task_start::Channel, String> {
    let runtime = workspace.join("runtime");
    fs::create_dir(&runtime).map_err(|e| e.to_string())?;
    fs::write(
        runtime.join("task-start-protocol.json"),
        br#"{"taskStart":1}"#,
    )
    .map_err(|e| e.to_string())?;
    crate::task_start::Channel::provision(
        &workspace.join("start"),
        workspace,
        "caller",
        None,
        None,
        &runtime,
    )?
    .ok_or_else(|| "missing start channel".into())
}

#[test]
fn coordinator_start_and_resume_report_live_owners_without_claiming_a_launch() -> Result<(), String>
{
    let root = tempfile::tempdir().map_err(|e| e.to_string())?;
    let workspace = root.path().canonicalize().map_err(|e| e.to_string())?;
    let target = TaskWorld::new(&workspace).task("E0001-demo", "T0001-first", "🟡 In progress");
    fs::write(target.join("kanban.json"), br#"{"scheduler":{"runState":"failed","piSession":"old cockpit:2","piSessionPath":"/exact.jsonl"}}"#).map_err(|e| e.to_string())?;
    let target = target.to_str().ok_or("target path")?;
    let grant = assistant();
    let mut watch = caller_watch(&workspace, Some(grant.clone()));
    watch.subscribe(&[target])?;
    let mut channel = start_channel(&workspace)?;
    for (token, action, task, transcript, role) in [
        ("a", "start", Some(target), "/new.jsonl", Role::Planning),
        ("b", "resume", None, "/exact.jsonl", Role::Implementation),
    ] {
        watch.sessions = vec![LiveSession {
            id: "live-rpc".into(),
            task: task.map(str::to_owned),
            transcript: Some(transcript.into()),
            role,
            idle: role != Role::Planning,
        }];
        let id = token.repeat(64);
        let request = json!({"taskStart":1,"id":id,"coordinatorGrantId":grant.grant_id,"target":target,
            "targetIdentity":crate::task_successor::directory_identity(Path::new(target))?,
            "action":action,"snapshot":[]});
        fs::write(
            channel.directory.join(format!("request-{id}.json")),
            request.to_string(),
        )
        .map_err(|e| e.to_string())?;
        let outcome = channel.operation_with_watch(
            &workspace,
            "claim",
            Some(&id),
            None,
            Some(&watch),
            |_| panic!("no subscription effect"),
        )?;
        assert_eq!(outcome["status"], "live-session");
        assert_eq!(outcome["taskPath"], target);
        assert_eq!(outcome["sessionId"], "live-rpc");
        assert_eq!(outcome["role"], json!(role));
        assert!(channel
            .operation(&workspace, "verify", Some(&id), None)
            .is_err());
        let saved = fs::read(channel.directory.join(format!("outcome-{id}.json")))
            .map_err(|e| e.to_string())?;
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&saved).map_err(|e| e.to_string())?,
            outcome
        );
    }
    watch.sessions[0].role = Role::Planning;
    watch.sessions[0].task = Some(target.into());
    watch.sessions[0].idle = true;
    assert!(crate::task_start::CoordinatorAuthority::live_owner(&watch, target).is_none());
    watch.sessions[0].role = Role::Implementation;
    watch.sessions[0].task = None;
    watch.sessions[0].id = "old".into();
    watch.sessions[0].transcript = Some("/different.jsonl".into());
    assert!(crate::task_start::CoordinatorAuthority::live_owner(&watch, target).is_none());
    Ok(())
}

#[test]
fn native_chain_claim_checks_every_member_and_records_the_admitting_coordinator(
) -> Result<(), String> {
    let root = tempfile::tempdir().map_err(|e| e.to_string())?;
    let workspace = root.path().canonicalize().map_err(|e| e.to_string())?;
    let world = TaskWorld::new(&workspace);
    let target = world.task("E0001-demo", "T0001-first", "🟡 Not started");
    let next = world.task("E0001-demo", "T0002-next", "🟡 Not started");
    let last = world.task("E0001-demo", "T0003-last", "🟡 Not started");
    fs::write(
        next.join("kanban.json"),
        br#"{"successor":"epics/E0001-demo/T0003-last"}"#,
    )
    .map_err(|e| e.to_string())?;
    fs::write(
        target.join("kanban.json"),
        br#"{"successor":"epics/E0001-demo/T0002-next"}"#,
    )
    .map_err(|e| e.to_string())?;
    let mut watch = caller_watch(&workspace, None);
    watch.subscribe(&[target.to_str().ok_or("target path")?])?;
    let mut channel = start_channel(&workspace)?;
    let target = target.to_str().ok_or("target path")?;
    let snapshot = crate::task_successor::chain_snapshot(&workspace, target)?;
    let claim = |watch: &StartWatch,
                 channel: &mut crate::task_start::Channel,
                 token: &str,
                 grant: &str,
                 no_subscribe: bool| {
        let id = token.repeat(64);
        let payload = json!({"taskStart":1,"id":id,"coordinatorGrantId":grant,"target":target,
            "targetIdentity":crate::task_successor::directory_identity(Path::new(target))?,
            "action":"approve-chain","snapshot":snapshot,"noSubscribe":no_subscribe});
        fs::write(
            channel.directory.join(format!("request-{id}.json")),
            payload.to_string(),
        )
        .map_err(|e| e.to_string())?;
        channel.operation_with_watch(&workspace, "claim", Some(&id), None, Some(watch), |tasks| {
            watch.subscribe(tasks)
        })
    };
    assert_eq!(
        claim(&watch, &mut channel, "a", "forged", false)?["status"],
        "rejected"
    );
    let grant = assistant();
    watch.assistant = Some(grant.clone());
    assert!(
        claim(&watch, &mut channel, "b", &grant.grant_id, false)?["message"]
            .as_str()
            .is_some_and(|message| message.contains("T0002-next"))
    );
    store::update(&watch.binding.store, &watch.binding.workspace, |w| {
        for task in [&next, &last] {
            let path = task_reference(&workspace, task.to_str().ok_or("member path")?, true)?;
            w.bind_creator(
                &watch.binding.transcript,
                &path,
                &crate::task_successor::directory_identity(task)?,
            )?;
        }
        Ok(())
    })?;
    let watched = || {
        store::read(&watch.binding.store, &watch.binding.workspace, |w| {
            w.tasks("/caller").map(str::to_owned).collect::<Vec<_>>()
        })
    };
    assert_eq!(
        claim(&watch, &mut channel, "c", &grant.grant_id, true)?["status"],
        "applied"
    );
    assert_eq!(watched()?.len(), 1);
    let outcome = claim(&watch, &mut channel, "d", &grant.grant_id, false)?;
    assert_eq!(
        watched()?,
        [
            "epics/E0001-demo/T0001-first",
            "epics/E0001-demo/T0002-next",
            "epics/E0001-demo/T0003-last"
        ]
    );
    assert_eq!(outcome["status"], "applied");
    assert_eq!(outcome["coordinator"]["sessionId"], "caller");
    assert_eq!(outcome["coordinator"]["grantId"], grant.grant_id);
    watch.assistant = Some(Grant {
        grant_id: "b".repeat(32),
        ..grant.clone()
    });
    assert_eq!(
        claim(&watch, &mut channel, "e", &grant.grant_id, false)?["status"],
        "rejected"
    );
    Ok(())
}

struct SideSessionWorld {
    workspace: PathBuf,
    grant: Grant,
    watch: StartWatch,
    channel: crate::task_start::Channel,
    _root: tempfile::TempDir,
}

impl SideSessionWorld {
    fn new() -> Result<Self, String> {
        let root = tempfile::tempdir().map_err(|e| e.to_string())?;
        let workspace = root.path().canonicalize().map_err(|e| e.to_string())?;
        let grant = assistant();
        let watch = caller_watch(&workspace, Some(grant.clone()));
        let channel = start_channel(&workspace)?;
        Ok(Self {
            workspace,
            grant,
            watch,
            channel,
            _root: root,
        })
    }

    fn task(&self, name: &str, status: &str) -> Result<String, String> {
        TaskWorld::new(&self.workspace)
            .task("E0001-demo", name, status)
            .to_str()
            .map(str::to_owned)
            .ok_or_else(|| "task path".into())
    }

    fn claim(
        &mut self,
        task: &str,
        operator: bool,
        role: Role,
    ) -> Result<(String, serde_json::Value), String> {
        self.channel
            .operator_input(&format!("Review it, please {task} {operator}"))?;
        let message: serde_json::Value = serde_json::from_slice(
            &fs::read(self.channel.directory.join("operator-message.json"))
                .map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().simple().to_string().repeat(2);
        let mut request = json!({"taskStart":1,"id":id,"target":task,
            "targetIdentity":crate::task_successor::directory_identity(Path::new(task))?,
            "action":role.label(),"snapshot":[]});
        if role == Role::Review {
            request["reviewRequest"] = json!("Make it faster");
        }
        if operator {
            request["operatorMessageId"] = message["id"].clone();
        } else {
            request["coordinatorGrantId"] = json!(self.grant.grant_id);
        }
        fs::write(
            self.channel.directory.join(format!("request-{id}.json")),
            request.to_string(),
        )
        .map_err(|e| e.to_string())?;
        let outcome = self.channel.operation_with_watch(
            &self.workspace,
            "claim",
            Some(&id),
            None,
            Some(&self.watch),
            |_| panic!("no subscription before launch"),
        )?;
        Ok((id, outcome))
    }
}

fn session_on(task: &str, id: &str, role: Role) -> LiveSession {
    LiveSession {
        id: id.into(),
        task: Some(task.to_owned()),
        transcript: Some(format!("/{id}.jsonl")),
        role,
        idle: true,
    }
}

#[test]
fn friction_needs_a_done_task_authority_and_no_live_friction_session() -> Result<(), String> {
    let mut world = SideSessionWorld::new()?;
    let done = world.task("T0001-done", "✅ Done")?;
    let open = world.task("T0002-open", "🟡 In progress")?;

    let (_, outside) = world.claim(&done, false, Role::Friction)?;
    assert_eq!(outside["status"], "rejected");
    assert!(outside["message"]
        .as_str()
        .is_some_and(|m| m.contains("outside")));
    let (_, not_done) = world.claim(&open, true, Role::Friction)?;
    assert_eq!(not_done["status"], "rejected");
    assert_eq!(not_done["action"], "friction");
    assert!(not_done["message"]
        .as_str()
        .is_some_and(|m| m.contains("Done")));

    world.watch.subscribe(&[&done])?;
    world.watch.sessions = vec![session_on(&done, "friction", Role::Friction)];
    for operator in [false, true] {
        let (_, refused) = world.claim(&done, operator, Role::Friction)?;
        assert_eq!(refused["status"], "live-session");
        assert_eq!(refused["sessionId"], "friction");
        assert_eq!(refused["role"], "friction");
    }
    assert!(crate::task_start::CoordinatorAuthority::live_owner(&world.watch, &done).is_none());
    Ok(())
}

#[test]
fn a_reviewer_launches_beside_the_worker_and_is_confirmed_by_its_session() -> Result<(), String> {
    let mut world = SideSessionWorld::new()?;
    let done = world.task("T0001-done", "✅ Done")?;
    let done = done.as_str();
    world.watch.subscribe(&[done])?;
    world.watch.sessions = vec![
        session_on(done, "worker", Role::Implementation),
        session_on(done, "friction", Role::Friction),
    ];
    let (id, claimed) = world.claim(done, false, Role::Review)?;
    assert_eq!(claimed["status"], "claimed");
    assert_eq!(claimed["action"], "review");
    assert_eq!(claimed["reviewRequest"], "Make it faster");
    let channel = &mut world.channel;
    assert!(
        channel
            .check_launch_role(&id, Role::Implementation)
            .is_err(),
        "not a worker start"
    );
    channel.check_launch_role(&id, Role::Review)?;
    channel.launch(
        &id,
        done,
        "reviewer",
        "/reviewer.jsonl",
        |_| Err("no history".into()),
        |_| Ok(()),
    )?;
    world
        .watch
        .sessions
        .push(session_on(done, "reviewer", Role::Review));
    let mut subscribed = Vec::new();
    let finished = world.channel.operation_with_watch(
        &world.workspace,
        "finish",
        Some(&id),
        Some("started"),
        Some(&world.watch),
        |tasks| {
            subscribed.extend(tasks.iter().map(|task| task.to_string()));
            Ok(())
        },
    )?;
    assert_eq!(finished["status"], "started");
    assert!(finished.get("reviewRequest").is_none());
    assert_eq!(subscribed, [done]);
    assert!(!Path::new(done).join("kanban.json").exists());
    Ok(())
}

#[test]
fn only_a_lone_idle_worker_of_a_reopened_task_can_be_replaced() -> Result<(), String> {
    let world = SideSessionWorld::new()?;
    let task = world.task("T0001-reopened", "🟡 In progress")?;
    let board = |substate: &str, run_state: &str| {
        fs::write(
            Path::new(&task).join("kanban.json"),
            json!({"substate":substate, "scheduler":{"runState":run_state,
                "piSession":"worker", "piSessionPath":"/worker.jsonl"}})
            .to_string(),
        )
        .map_err(|e| e.to_string())
    };
    let worker = || session_on(&task, "worker", Role::Implementation);
    let mut watch = world.watch;
    let mut replaced = |sessions: Vec<LiveSession>| {
        watch.sessions = sessions;
        crate::task_start::CoordinatorAuthority::earlier_worker(&watch, &task)
            .map(|earlier| earlier.session_id)
    };
    board("Reopened", "idle")?;
    let reviewer = session_on(&task, "reviewer", Role::Review);
    assert_eq!(
        replaced(vec![
            worker(),
            reviewer,
            session_on(&task, "friction", Role::Friction)
        ])
        .as_deref(),
        Some("worker")
    );
    let busy = LiveSession {
        idle: false,
        ..worker()
    };
    assert_eq!(replaced(vec![busy]), None);
    let planner = session_on(&task, "planner", Role::Planning);
    assert_eq!(replaced(vec![worker(), planner]).as_deref(), Some("worker"));
    let busy_planner = LiveSession {
        idle: false,
        ..session_on(&task, "planner", Role::Planning)
    };
    assert_eq!(replaced(vec![worker(), busy_planner]), None);
    let planner = session_on(&task, "planner", Role::Planning);
    assert_eq!(replaced(vec![planner]), None);
    for (substate, run_state) in [("Running", "running"), ("Failed", "failed")] {
        board(substate, run_state)?;
        assert_eq!(replaced(vec![worker()]), None, "{substate}");
    }
    Ok(())
}
