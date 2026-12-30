use super::*;
use crate::pi_session_grouping::LiveGrouping;
use crate::task_start::StartClaim;
use crate::test_support::{env_guard, HomeGuard, TestEnvironmentGuard};
use PiSessionDisplayType::{Creator, Duty, Epic, Friction, Other, Reviewer, Task};

struct Saved {
    workspace: PathBuf,
    _home: HomeGuard,
    _root: tempfile::TempDir,
    _env: TestEnvironmentGuard,
}

impl Saved {
    fn new() -> Self {
        let env = env_guard();
        let root = tempfile::tempdir().unwrap();
        let home = HomeGuard::set(root.path());
        Self {
            workspace: root.path().canonicalize().unwrap(),
            _home: home,
            _root: root,
            _env: env,
        }
    }

    fn conversation(&self, id: &str, saved: Option<PiSessionDisplayType>) -> String {
        let path = self.workspace.join(format!("{id}.jsonl"));
        let header = serde_json::json!({"type":"session", "id":id, "cwd":self.workspace});
        fs::write(&path, format!("{header}\n")).unwrap();
        let path = path.to_str().unwrap().to_owned();
        if saved.is_some() {
            let mut grouping = LiveGrouping::default();
            grouping.display_type(saved);
            grouping
                .observe(self.workspace.to_str().unwrap(), &path)
                .unwrap();
        }
        path
    }
}

#[test]
fn only_a_saved_record_makes_a_resumed_conversation_an_epic_assistant() {
    let saved = Saved::new();
    let untyped = saved.conversation("untyped", None);
    let assistant = saved.conversation("assistant", Some(Epic));
    let worker = saved.conversation("worker", Some(Task));
    let ordinary = saved.conversation("ordinary", Some(Other));
    let reviewer = saved.conversation("reviewer", Some(Reviewer));
    let friction = saved.conversation("friction", Some(Friction));
    for (case, session, claimed, expected) in [
        ("fresh assistant", None, Some(Epic), Some(Epic)),
        ("fresh ordinary", None, Some(Other), Some(Other)),
        ("fresh duty", None, Some(Duty), Some(Duty)),
        ("name claim", Some(&untyped), Some(Epic), None),
        ("no claim", Some(&untyped), None, None),
        (
            "other pin, untyped",
            Some(&untyped),
            Some(Other),
            Some(Other),
        ),
        ("saved assistant", Some(&assistant), None, Some(Epic)),
        ("epic pin", Some(&assistant), Some(Epic), Some(Epic)),
        ("other pin", Some(&assistant), Some(Other), Some(Epic)),
        ("epic pin, worker", Some(&worker), Some(Epic), Some(Task)),
        (
            "epic pin, ordinary",
            Some(&ordinary),
            Some(Epic),
            Some(Other),
        ),
        ("task launch", Some(&ordinary), Some(Task), Some(Task)),
        (
            "saved friction",
            Some(&friction),
            Some(Other),
            Some(Friction),
        ),
        ("reviewer", Some(&untyped), Some(Reviewer), Some(Reviewer)),
        (
            "saved reviewer",
            Some(&reviewer),
            Some(Epic),
            Some(Reviewer),
        ),
    ] {
        let session = session.map(String::as_str);
        assert_eq!(
            launch_display_type(claimed, LaunchOrigin::Ordinary, session, &saved.workspace),
            expected,
            "{case}"
        );
    }
}

#[test]
fn a_start_successor_repair_or_creator_launch_is_never_an_epic_assistant() {
    let saved = Saved::new();
    let untyped = saved.conversation("untyped", None);
    let assistant = saved.conversation("assistant", Some(Epic));
    let claim = StartClaim {
        session_id: "caller".into(),
        request_id: "request".into(),
    };
    for origin in [
        LaunchOrigin::TaskStart(&claim),
        LaunchOrigin::Successor("next"),
        LaunchOrigin::Repair("key"),
        LaunchOrigin::Creator(&claim),
    ] {
        for (session, claimed, expected) in [
            (Some(&untyped), Some(Epic), None),
            (Some(&assistant), Some(Epic), None),
            (Some(&untyped), Some(Task), Some(Task)),
            (None, Some(Creator), Some(Creator)),
        ] {
            let session = session.map(String::as_str);
            assert_eq!(
                launch_display_type(claimed, origin, session, &saved.workspace),
                expected
            );
        }
    }
}

#[test]
fn a_reopened_duty_conversation_is_on_duty_when_its_epic_has_no_other() {
    let saved = Saved::new();
    fs::create_dir_all(saved.workspace.join("epics/E0001-demo")).unwrap();
    let conversation = |id: &str, kind, epic: &str| {
        let path = saved.conversation(id, None);
        let mut grouping = LiveGrouping::default();
        grouping.display_type(Some(kind));
        grouping.context(Some(epic.into()), true);
        grouping
            .observe(saved.workspace.to_str().unwrap(), &path)
            .unwrap();
        path
    };
    let duty = conversation("duty", Duty, "E0001");
    let assistant = conversation("assistant", Epic, "E0001");
    let resume = |path: &str| resume_duty(LaunchOrigin::Ordinary, Some(path), &saved.workspace);

    assert!(resume(&assistant).is_none());
    assert!(resume_duty(
        LaunchOrigin::Successor("next"),
        Some(&duty),
        &saved.workspace
    )
    .is_none());
    let mut held = resume(&duty).unwrap();
    assert!(resume(&duty).is_none(), "the place is taken");
    held.keep();
    drop(held);

    fs::remove_dir(saved.workspace.join("epics/E0001-demo")).unwrap();
    assert!(resume(&duty).is_none(), "the epic is unknown");
}
