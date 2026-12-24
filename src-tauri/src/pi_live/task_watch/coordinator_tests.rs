use super::*;
use crate::test_support::task_world::TaskWorld;
use serde_json::json;
use std::fs;
use std::path::PathBuf;

fn quiet_control() -> Control {
    Control::notifying(|| {}, |_| {})
}

#[test]
fn revocation_invalidates_a_stale_control_and_clears_all_shared_observations() -> Result<(), String>
{
    let control = quiet_control();
    let observer = control.clone();
    assert!(!control.view()?.enabled);
    control.set(&control.view()?.revision, true, "coordinator")?;
    let before_stop = control.view()?.revision;
    let first = observer.grant().ok_or("missing grant")?;
    assert_eq!(first.session_id, "coordinator");
    control.revoke();
    assert!(!observer.view()?.enabled);
    assert!(control.set(&before_stop, true, "coordinator").is_err());
    control.set(&control.view()?.revision, true, "coordinator")?;
    assert_ne!(
        observer.grant().ok_or("missing grant")?.grant_id,
        first.grant_id
    );
    assert!(!quiet_control().view()?.enabled);
    Ok(())
}

#[test]
fn only_an_ended_grant_produces_a_live_notice() -> Result<(), String> {
    let notices = Arc::new(Mutex::new(Vec::new()));
    let observed = notices.clone();
    let control = Control::notifying(
        || {},
        move |reason| observed.lock().unwrap().push(reason.notice()),
    );
    let mut watch = WatchSession::default();
    watch.coordinator = Some(control.clone());
    watch.revoke_operator(GrantEnd::Stop);
    control.set(&control.view()?.revision, true, "coordinator")?;
    control.set(&control.view()?.revision, false, "coordinator")?;
    assert!(notices.lock().unwrap().is_empty());

    for reason in [GrantEnd::Stop, GrantEnd::SessionClosed] {
        control.set(&control.view()?.revision, true, "coordinator")?;
        watch.revoke_operator(reason);
        watch.revoke_operator(reason);
        assert!(!control.view()?.enabled);
    }
    control.set(&control.view()?.revision, true, "coordinator")?;
    drop(watch);
    assert_eq!(
        *notices.lock().unwrap(),
        [
            "Coordinator mode turned off: Stop",
            "Coordinator mode turned off: session closed",
            "Coordinator mode ended",
        ]
    );
    Ok(())
}

#[test]
fn identity_notice_waits_for_the_matching_reply_and_does_not_invent_success() -> Result<(), String>
{
    let mut watch = WatchSession::default();
    let id = json!("current");
    for (command, reason, changed, expected) in [
        (
            "new_session",
            GrantEnd::ConversationChanged,
            true,
            "Coordinator mode turned off: conversation changed",
        ),
        (
            "switch_session",
            GrantEnd::Reopened,
            true,
            "Coordinator mode turned off: conversation reopened",
        ),
        (
            "switch_session",
            GrantEnd::Reopened,
            false,
            "Coordinator mode ended",
        ),
    ] {
        watch.defer_identity_grant_end(command, Some(id.clone()), reason);
        assert!(watch
            .finish_identity_grant_end(command, Some(&json!("other")), changed)
            .is_none());
        assert!(watch
            .finish_identity_grant_end("get_state", Some(&id), changed)
            .is_none());
        let notice = watch
            .finish_identity_grant_end(command, Some(&id), changed)
            .ok_or("missing notice")?;
        assert_eq!(notice.notice(), expected);
        assert!(watch
            .finish_identity_grant_end(command, Some(&id), changed)
            .is_none());
    }
    Ok(())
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
    let control = quiet_control();
    control.set(&control.view()?.revision, true, "caller")?;
    let grant = control.grant().ok_or("missing grant")?;
    let mut watch = StartWatch {
        binding: Binding {
            workspace: workspace.to_string_lossy().into_owned(),
            transcript: "/caller".into(),
            store: workspace.join("watch.json"),
        },
        control: Some(control),
        duty: None,
        origin_task: None,
        sessions: Vec::new(),
    };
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
    let control = quiet_control();
    let watch = StartWatch {
        binding: Binding {
            workspace: workspace.to_string_lossy().into_owned(),
            transcript: "/caller".into(),
            store: workspace.join("watch.json"),
        },
        control: Some(control.clone()),
        duty: None,
        origin_task: None,
        sessions: Vec::new(),
    };
    watch.subscribe(&[target.to_str().ok_or("target path")?])?;
    let mut channel = start_channel(&workspace)?;
    let target = target.to_str().ok_or("target path")?;
    let snapshot = crate::task_successor::chain_snapshot(&workspace, target)?;
    let claim =
        |channel: &mut crate::task_start::Channel, token: &str, grant: &str, no_subscribe: bool| {
            let id = token.repeat(64);
            let payload = json!({"taskStart":1,"id":id,"coordinatorGrantId":grant,"target":target,
            "targetIdentity":crate::task_successor::directory_identity(Path::new(target))?,
            "action":"approve-chain","snapshot":snapshot,"noSubscribe":no_subscribe});
            fs::write(
                channel.directory.join(format!("request-{id}.json")),
                payload.to_string(),
            )
            .map_err(|e| e.to_string())?;
            channel.operation_with_watch(
                &workspace,
                "claim",
                Some(&id),
                None,
                Some(&watch),
                |tasks| watch.subscribe(tasks),
            )
        };
    assert_eq!(
        claim(&mut channel, "a", "forged", false)?["status"],
        "rejected"
    );
    control.set(&control.view()?.revision, true, "caller")?;
    let grant = control.grant().ok_or("missing grant")?;
    assert!(claim(&mut channel, "b", &grant.grant_id, false)?["message"]
        .as_str()
        .is_some_and(|message| message.contains("T0002-next")));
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
        claim(&mut channel, "c", &grant.grant_id, true)?["status"],
        "applied"
    );
    assert_eq!(watched()?.len(), 1);
    let outcome = claim(&mut channel, "d", &grant.grant_id, false)?;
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
    control.revoke();
    assert_eq!(
        claim(&mut channel, "e", &grant.grant_id, false)?["status"],
        "rejected"
    );
    Ok(())
}

struct ReviewWorld {
    workspace: PathBuf,
    grant: Grant,
    watch: StartWatch,
    channel: crate::task_start::Channel,
    _root: tempfile::TempDir,
}

impl ReviewWorld {
    fn new() -> Result<Self, String> {
        let root = tempfile::tempdir().map_err(|e| e.to_string())?;
        let workspace = root.path().canonicalize().map_err(|e| e.to_string())?;
        let control = quiet_control();
        control.set(&control.view()?.revision, true, "caller")?;
        let grant = control.grant().ok_or("missing grant")?;
        let watch = StartWatch {
            binding: Binding {
                workspace: workspace.to_string_lossy().into_owned(),
                transcript: "/caller".into(),
                store: workspace.join("watch.json"),
            },
            control: Some(control),
            duty: None,
            origin_task: None,
            sessions: Vec::new(),
        };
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

    fn claim(&mut self, task: &str, operator: bool) -> Result<(String, serde_json::Value), String> {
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
            "action":"review","snapshot":[],"reviewRequest":"Make it faster"});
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
    }
}

#[test]
fn a_review_needs_a_done_task_authority_and_no_live_reviewer() -> Result<(), String> {
    let mut world = ReviewWorld::new()?;
    let done = world.task("T0001-done", "✅ Done")?;
    let open = world.task("T0002-open", "🟡 In progress")?;

    let (_, outside) = world.claim(&done, false)?;
    assert_eq!(outside["status"], "rejected");
    assert!(outside["message"]
        .as_str()
        .is_some_and(|m| m.contains("outside")));
    let (_, not_done) = world.claim(&open, true)?;
    assert_eq!(not_done["status"], "rejected");
    assert_eq!(not_done["action"], "review");
    assert!(not_done["message"]
        .as_str()
        .is_some_and(|m| m.contains("Done")));

    world.watch.subscribe(&[&done])?;
    world.watch.sessions = vec![session_on(&done, "reviewer", Role::Review)];
    for operator in [false, true] {
        let (_, refused) = world.claim(&done, operator)?;
        assert_eq!(refused["status"], "live-session");
        assert_eq!(refused["sessionId"], "reviewer");
        assert_eq!(refused["role"], "review");
    }
    assert!(crate::task_start::CoordinatorAuthority::live_owner(&world.watch, &done).is_none());
    Ok(())
}

#[test]
fn a_reviewer_launches_beside_the_worker_and_is_confirmed_by_its_session() -> Result<(), String> {
    let mut world = ReviewWorld::new()?;
    let done = world.task("T0001-done", "✅ Done")?;
    let done = done.as_str();
    world.watch.subscribe(&[done])?;
    world.watch.sessions = vec![session_on(done, "worker", Role::Implementation)];
    let (id, claimed) = world.claim(done, false)?;
    assert_eq!(claimed["status"], "claimed");
    assert_eq!(claimed["action"], "review");
    assert_eq!(claimed["reviewRequest"], "Make it faster");
    let channel = &mut world.channel;
    assert!(
        channel.check_launch_role(&id, false).is_err(),
        "not a worker start"
    );
    channel.check_launch_role(&id, true)?;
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
