use super::*;
use crate::test_support::task_world::TaskWorld;
use serde_json::json;
use std::fs;

#[test]
fn revocation_invalidates_a_stale_control_and_clears_all_shared_observations() -> Result<(), String>
{
    let control = Control::notifying(|| {});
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
    assert!(!Control::notifying(|| {}).view()?.enabled);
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
    fs::write(
        target.join("kanban.json"),
        br#"{"successor":"epics/E0001-demo/T0002-next"}"#,
    )
    .map_err(|e| e.to_string())?;
    let control = Control::notifying(|| {});
    let watch = StartWatch {
        binding: Binding {
            workspace: workspace.to_string_lossy().into_owned(),
            transcript: "/caller".into(),
            store: workspace.join("watch.json"),
        },
        control: Some(control.clone()),
        origin_task: None,
    };
    watch.subscribe(target.to_str().ok_or("target path")?)?;
    let runtime = workspace.join("runtime");
    fs::create_dir(&runtime).map_err(|e| e.to_string())?;
    fs::write(
        runtime.join("task-start-protocol.json"),
        br#"{"taskStart":1}"#,
    )
    .map_err(|e| e.to_string())?;
    let mut channel = crate::task_start::Channel::provision(
        &workspace.join("start"),
        &workspace,
        "caller",
        None,
        None,
        &runtime,
    )?
    .ok_or("missing start channel")?;
    let target = target.to_str().ok_or("target path")?;
    let snapshot = crate::task_successor::chain_snapshot(&workspace, target)?;
    let claim = |channel: &mut crate::task_start::Channel, token: &str, grant: &str| {
        let id = token.repeat(64);
        let payload = json!({"taskStart":1,"id":id,"coordinatorGrantId":grant,"target":target,
            "targetIdentity":crate::task_successor::directory_identity(Path::new(target))?,
            "action":"approve-chain","snapshot":snapshot,"noSubscribe":true});
        fs::write(
            channel.directory.join(format!("request-{id}.json")),
            payload.to_string(),
        )
        .map_err(|e| e.to_string())?;
        channel.operation_with_watch(&workspace, "claim", Some(&id), None, Some(&watch), |_| {
            Ok(())
        })
    };
    assert_eq!(claim(&mut channel, "a", "forged")?["status"], "rejected");
    control.set(&control.view()?.revision, true, "caller")?;
    let grant = control.grant().ok_or("missing grant")?;
    assert!(claim(&mut channel, "b", &grant.grant_id)?["message"]
        .as_str()
        .is_some_and(|message| message.contains("T0002-next")));
    watch.subscribe(next.to_str().ok_or("next path")?)?;
    let outcome = claim(&mut channel, "c", &grant.grant_id)?;
    assert_eq!(outcome["status"], "applied");
    assert_eq!(outcome["coordinator"]["sessionId"], "caller");
    assert_eq!(outcome["coordinator"]["grantId"], grant.grant_id);
    control.revoke();
    assert_eq!(
        claim(&mut channel, "d", &grant.grant_id)?["status"],
        "rejected"
    );
    Ok(())
}
