use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct KanbanGuardrail {
    label: String,
    checked: bool,
    status: Option<String>,
    group: Option<String>,
    evidence: Option<String>,
    reason: Option<String>,
    command: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct KanbanTransition {
    raw: String,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct KanbanPushback {
    failed_check: Option<String>,
    observed: Option<String>,
    expected: Option<String>,
    repro: Option<String>,
    evidence: Option<String>,
    return_criteria: Option<String>,
}

impl KanbanPushback {
    fn empty() -> Self {
        Self {
            failed_check: None,
            observed: None,
            expected: None,
            repro: None,
            evidence: None,
            return_criteria: None,
        }
    }

    fn has_recognized_fields(&self) -> bool {
        self.failed_check.is_some()
            || self.observed.is_some()
            || self.expected.is_some()
            || self.repro.is_some()
            || self.evidence.is_some()
            || self.return_criteria.is_some()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct KanbanScheduler {
    run_state: Option<String>,
    run_id: Option<String>,
    attempt: Option<u32>,
    controller: Option<String>,
    task_path: Option<String>,
    version: Option<String>,
    pi_session: Option<String>,
    pi_session_name: Option<String>,
    pi_session_path: Option<String>,
    continuation_of: Option<String>,
    execution_model: Option<String>,
    session_cost_usd: Option<f64>,
    started: Option<String>,
    deadline: Option<String>,
    last_heartbeat: Option<String>,
    pause_requested: Option<String>,
    stop_requested: Option<String>,
    stop_reason: Option<String>,
    last_outcome: Option<String>,
}

impl KanbanScheduler {
    fn empty() -> Self {
        Self {
            run_state: None,
            run_id: None,
            attempt: None,
            controller: None,
            task_path: None,
            version: None,
            pi_session: None,
            pi_session_name: None,
            pi_session_path: None,
            continuation_of: None,
            execution_model: None,
            session_cost_usd: None,
            started: None,
            deadline: None,
            last_heartbeat: None,
            pause_requested: None,
            stop_requested: None,
            stop_reason: None,
            last_outcome: None,
        }
    }

    fn has_recognized_fields(&self) -> bool {
        self.run_state.is_some()
            || self.run_id.is_some()
            || self.attempt.is_some()
            || self.controller.is_some()
            || self.task_path.is_some()
            || self.version.is_some()
            || self.pi_session.is_some()
            || self.pi_session_name.is_some()
            || self.pi_session_path.is_some()
            || self.continuation_of.is_some()
            || self.execution_model.is_some()
            || self.session_cost_usd.is_some()
            || self.started.is_some()
            || self.deadline.is_some()
            || self.last_heartbeat.is_some()
            || self.pause_requested.is_some()
            || self.stop_requested.is_some()
            || self.stop_reason.is_some()
            || self.last_outcome.is_some()
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct KanbanHitlGates {
    qa_manual_smoke: bool,
    review_pr: bool,
}

impl KanbanHitlGates {
    fn empty() -> Self {
        Self {
            qa_manual_smoke: false,
            review_pr: false,
        }
    }

    fn has_selected(&self) -> bool {
        self.qa_manual_smoke || self.review_pr
    }
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct KanbanMetadata {
    mode_type: Option<String>,
    autonomy_level: Option<String>,
    owner_session: Option<String>,
    last_updated: Option<String>,
    allowed_actions: Vec<String>,
    forbidden_actions: Vec<String>,
    time_budget: Option<String>,
    stop_conditions: Vec<String>,
    lane_persona: Option<String>,
    hitl_gates: Option<KanbanHitlGates>,
    current_lane: Option<String>,
    substate: Option<String>,
    return_count: Option<u32>,
    target_return_lane: Option<String>,
    repos: Vec<String>,
    base_branch: Option<String>,
    feature_branch: Option<String>,
    pr: Option<String>,
    pr_number: Option<String>,
    pr_url: Option<String>,
    pr_state: Option<String>,
    pr_ci: Option<String>,
    pr_task_link: Option<String>,
    deploy_target: Option<String>,
    guardrails: Vec<KanbanGuardrail>,
    handoff_next_action: Option<String>,
    handoff_resume_prompt: Option<String>,
    handoff_evidence: Option<String>,
    transitions: Vec<KanbanTransition>,
    pushback: Option<KanbanPushback>,
    scheduler: Option<KanbanScheduler>,
    warnings: Vec<String>,
}

impl KanbanMetadata {
    fn empty() -> Self {
        Self {
            mode_type: None,
            autonomy_level: None,
            owner_session: None,
            last_updated: None,
            allowed_actions: Vec::new(),
            forbidden_actions: Vec::new(),
            time_budget: None,
            stop_conditions: Vec::new(),
            lane_persona: None,
            hitl_gates: None,
            current_lane: None,
            substate: None,
            return_count: None,
            target_return_lane: None,
            repos: Vec::new(),
            base_branch: None,
            feature_branch: None,
            pr: None,
            pr_number: None,
            pr_url: None,
            pr_state: None,
            pr_ci: None,
            pr_task_link: None,
            deploy_target: None,
            guardrails: Vec::new(),
            handoff_next_action: None,
            handoff_resume_prompt: None,
            handoff_evidence: None,
            transitions: Vec::new(),
            pushback: None,
            scheduler: None,
            warnings: Vec::new(),
        }
    }

    fn has_recognized_fields(&self) -> bool {
        self.mode_type.is_some()
            || self.autonomy_level.is_some()
            || self.owner_session.is_some()
            || self.last_updated.is_some()
            || !self.allowed_actions.is_empty()
            || !self.forbidden_actions.is_empty()
            || self.time_budget.is_some()
            || !self.stop_conditions.is_empty()
            || self.lane_persona.is_some()
            || self.hitl_gates.is_some()
            || self.current_lane.is_some()
            || self.substate.is_some()
            || self.return_count.is_some()
            || self.target_return_lane.is_some()
            || !self.repos.is_empty()
            || self.base_branch.is_some()
            || self.feature_branch.is_some()
            || self.pr.is_some()
            || self.pr_number.is_some()
            || self.pr_url.is_some()
            || self.pr_state.is_some()
            || self.pr_ci.is_some()
            || self.pr_task_link.is_some()
            || self.deploy_target.is_some()
            || !self.guardrails.is_empty()
            || self.handoff_next_action.is_some()
            || self.handoff_resume_prompt.is_some()
            || self.handoff_evidence.is_some()
            || !self.transitions.is_empty()
            || self.pushback.is_some()
            || self.scheduler.is_some()
    }
}

pub(crate) fn read_task_status(
    checklist_path: &Path,
) -> (Option<String>, Option<String>, Option<u8>) {
    let content = match fs::read_to_string(checklist_path) {
        Ok(content) => content,
        Err(_) => return (None, None, None),
    };

    let status_text = content.lines().find_map(|line| {
        line.strip_prefix("**Status:** ")
            .or_else(|| line.strip_prefix("## Status: "))
            .map(|value| value.trim().to_string())
    });

    let progress_text = content.lines().find_map(|line| {
        line.strip_prefix("**Progress:** ")
            .map(|value| value.trim().to_string())
    });

    let progress_percent = progress_text.as_deref().and_then(parse_progress_percent);

    (status_text, progress_text, progress_percent)
}

pub(crate) fn read_task_creation_state(checklist_path: &Path, plan_path: Option<&Path>) -> String {
    let checklist_content = fs::read_to_string(checklist_path).unwrap_or_default();
    if let Some(marker_state) = parse_task_creation_state_marker(&checklist_content) {
        return marker_state;
    }

    let plan_content = plan_path
        .and_then(|path| fs::read_to_string(path).ok())
        .unwrap_or_default();
    if looks_like_remote_published_stub(&checklist_content, &plan_content) {
        "creating".to_string()
    } else {
        "finalized".to_string()
    }
}

pub(crate) fn read_task_created_by(checklist_path: &Path) -> Option<String> {
    let content = fs::read_to_string(checklist_path).ok()?;
    parse_task_created_by(&content)
}

fn parse_task_created_by(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (label, value) = parse_field_line(line.trim())?;
        if label == "created by" && !value.is_empty() {
            Some(value)
        } else {
            None
        }
    })
}

fn parse_task_creation_state_marker(content: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let (label, value) = parse_field_line(line.trim())?;
        if label != "task creation state" && label != "creation state" {
            return None;
        }
        let normalized = normalize_label(&value);
        if matches!(normalized.as_str(), "finalized" | "final" | "ready") {
            Some("finalized".to_string())
        } else {
            Some("creating".to_string())
        }
    })
}

fn looks_like_remote_published_stub(checklist_content: &str, plan_content: &str) -> bool {
    let checklist = checklist_content.to_lowercase();
    let plan = plan_content.to_lowercase();
    checklist.contains("remote-published stub for")
        || checklist.contains("created by `scripts/rh-create-task-stub.py`")
        || checklist.contains("created by scripts/rh-create-task-stub.py")
        || plan.contains("## stub notice")
        || plan.contains("this is a remote-published repohub task stub")
}

pub(crate) fn read_task_kanban_metadata(
    task_path: &Path,
    latest_version: Option<&str>,
) -> Option<KanbanMetadata> {
    let version = latest_version?;
    let kanban_path = task_path.join(version).join("kanban.json");
    let content = fs::read_to_string(kanban_path).ok()?;
    let mut metadata: KanbanMetadata = match serde_json::from_str(&content) {
        Ok(metadata) => metadata,
        Err(error) => {
            let mut metadata = KanbanMetadata::empty();
            metadata
                .warnings
                .push(format!("Could not parse kanban.json: {error}"));
            metadata
        }
    };
    apply_checklist_pr_fallback(task_path, version, &mut metadata);
    Some(metadata)
}

fn apply_checklist_pr_fallback(task_path: &Path, version: &str, metadata: &mut KanbanMetadata) {
    if metadata.pr.is_some() || metadata.pr_url.is_some() {
        return;
    }
    let checklist_path = task_path.join(version).join("checklist.md");
    let Ok(content) = fs::read_to_string(&checklist_path) else {
        return;
    };
    let Some(pr_value) = find_pr_reference(&content) else {
        return;
    };
    metadata.pr = Some(pr_value.clone());
    if pr_value.starts_with("http://") || pr_value.starts_with("https://") {
        metadata.pr_url = Some(pr_value.clone());
    }
    if let Some(number) = extract_pr_number(&pr_value) {
        metadata.pr_number = Some(format!("#{number}"));
    }
    if metadata.pr_task_link.is_none() {
        metadata.pr_task_link = Some(checklist_path.to_string_lossy().to_string());
    }
}

fn find_pr_reference(content: &str) -> Option<String> {
    for line in content.lines() {
        if let Some(value) = line
            .split_whitespace()
            .find(|part| part.contains("/pull/") && part.starts_with("http"))
        {
            return Some(value.trim_end_matches([')', ',', '.']).to_string());
        }
        let lower = line.to_lowercase();
        if lower.trim_start().starts_with("pr:") || lower.contains(" pr #") {
            if let Some(number) = extract_pr_number(line) {
                return Some(format!("#{number}"));
            }
        }
    }
    None
}

fn extract_pr_number(value: &str) -> Option<String> {
    if let Some((_, rest)) = value.split_once("/pull/") {
        let digits: String = rest.chars().take_while(|ch| ch.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return Some(digits);
        }
    }
    if let Some((_, rest)) = value.split_once('#') {
        let digits: String = rest.chars().take_while(|ch| ch.is_ascii_digit()).collect();
        if !digits.is_empty() {
            return Some(digits);
        }
    }
    None
}

#[allow(dead_code)]
fn parse_kanban_metadata(content: &str) -> KanbanMetadata {
    let mut metadata = KanbanMetadata::empty();
    let mut section = String::new();

    for raw_line in content.replace("\r\n", "\n").lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }

        if update_kanban_section(&mut section, line) {
            continue;
        }
        if handle_kanban_special_section(&mut metadata, &section, line) {
            continue;
        }
        if let Some((label, value)) = parse_non_empty_field_line(line) {
            assign_kanban_metadata_field(&mut metadata, &section, &label, value);
        }
    }

    finalize_kanban_metadata(metadata)
}

fn update_kanban_section(section: &mut String, line: &str) -> bool {
    let Some(heading) = line.strip_prefix("## ") else {
        return false;
    };
    *section = normalize_label(heading);
    true
}

fn handle_kanban_special_section(metadata: &mut KanbanMetadata, section: &str, line: &str) -> bool {
    match section {
        "guardrails" => {
            if let Some(guardrail) = parse_guardrail_line(line) {
                metadata.guardrails.push(guardrail);
            }
            true
        }
        "transitions" => {
            if let Some(raw) = parse_bullet_line(line) {
                metadata.transitions.push(KanbanTransition { raw });
            }
            true
        }
        _ => false,
    }
}

fn parse_non_empty_field_line(line: &str) -> Option<(String, String)> {
    let (label, value) = parse_field_line(line)?;
    if value.is_empty() {
        None
    } else {
        Some((label, value))
    }
}

fn assign_kanban_metadata_field(
    metadata: &mut KanbanMetadata,
    section: &str,
    label: &str,
    value: String,
) {
    match (section, label) {
        ("mode", "type") => metadata.mode_type = Some(value),
        ("mode", "autonomy level") => metadata.autonomy_level = Some(value),
        ("mode", "owner/session") => metadata.owner_session = Some(value),
        ("mode", "last updated") => metadata.last_updated = Some(value),
        ("mode", "allowed actions") | ("autonomy", "allowed actions") => {
            metadata.allowed_actions = parse_list(&value)
        }
        ("mode", "forbidden actions") | ("autonomy", "forbidden actions") => {
            metadata.forbidden_actions = parse_list(&value)
        }
        ("mode", "time/budget")
        | ("mode", "time budget")
        | ("autonomy", "time/budget")
        | ("autonomy", "time budget") => metadata.time_budget = Some(value),
        ("mode", "stop conditions") | ("autonomy", "stop conditions") => {
            metadata.stop_conditions = parse_list(&value)
        }
        ("mode", "lane persona")
        | ("mode", "persona")
        | ("autonomy", "lane persona")
        | ("autonomy", "persona") => metadata.lane_persona = Some(value),
        ("hitl gates", "qa manual smoke") | ("mode", "qa manual smoke") => {
            hitl_gates_mut(metadata).qa_manual_smoke = parse_selected_bool(&value)
        }
        ("hitl gates", "review/pr approval")
        | ("hitl gates", "review/pr")
        | ("mode", "review/pr approval") => {
            hitl_gates_mut(metadata).review_pr = parse_selected_bool(&value)
        }
        ("lane", "current lane") => metadata.current_lane = Some(value),
        ("lane", "substate") => metadata.substate = Some(value),
        ("lane", "return count") => metadata.return_count = value.parse::<u32>().ok(),
        ("lane", "target return lane") => metadata.target_return_lane = Some(value),
        ("repo/branch/pr", "repo(s)") | ("repo/branch/pr", "repo") => {
            metadata.repos = parse_csv(&value)
        }
        ("repo/branch/pr", "base branch") => metadata.base_branch = Some(value),
        ("repo/branch/pr", "feature branch") => metadata.feature_branch = Some(value),
        ("repo/branch/pr", "pr") => metadata.pr = Some(value),
        ("repo/branch/pr", "pr number") | ("repo/branch/pr", "pr #") => {
            metadata.pr_number = Some(value)
        }
        ("repo/branch/pr", "pr url") | ("repo/branch/pr", "pr link") => {
            metadata.pr_url = Some(value)
        }
        ("repo/branch/pr", "pr state") | ("repo/branch/pr", "merge state") => {
            metadata.pr_state = Some(value)
        }
        ("repo/branch/pr", "pr ci") | ("repo/branch/pr", "ci state") => {
            metadata.pr_ci = Some(value)
        }
        ("repo/branch/pr", "pr task link") | ("repo/branch/pr", "task link") => {
            metadata.pr_task_link = Some(value)
        }
        ("repo/branch/pr", "deploy target") => metadata.deploy_target = Some(value),
        ("handoff", "next action") => metadata.handoff_next_action = Some(value),
        ("handoff", "resume prompt") => metadata.handoff_resume_prompt = Some(value),
        ("handoff", "evidence") => metadata.handoff_evidence = Some(value),
        ("pushback", "failed check") => pushback_mut(metadata).failed_check = Some(value),
        ("pushback", "observed") => pushback_mut(metadata).observed = Some(value),
        ("pushback", "expected") => pushback_mut(metadata).expected = Some(value),
        ("pushback", "repro") => pushback_mut(metadata).repro = Some(value),
        ("pushback", "evidence") => pushback_mut(metadata).evidence = Some(value),
        ("pushback", "return criteria") => pushback_mut(metadata).return_criteria = Some(value),
        ("scheduler", "run state") => scheduler_mut(metadata).run_state = Some(value),
        ("scheduler", "run id") => scheduler_mut(metadata).run_id = Some(value),
        ("scheduler", "attempt") => scheduler_mut(metadata).attempt = value.parse::<u32>().ok(),
        ("scheduler", "controller") => scheduler_mut(metadata).controller = Some(value),
        ("scheduler", "task path") => scheduler_mut(metadata).task_path = Some(value),
        ("scheduler", "version") => scheduler_mut(metadata).version = Some(value),
        ("scheduler", "pi session") => scheduler_mut(metadata).pi_session = Some(value),
        ("scheduler", "pi session name") => scheduler_mut(metadata).pi_session_name = Some(value),
        ("scheduler", "pi session path") => scheduler_mut(metadata).pi_session_path = Some(value),
        ("scheduler", "continuation of") => scheduler_mut(metadata).continuation_of = Some(value),
        ("scheduler", "execution model") | ("scheduler", "pi model") => {
            scheduler_mut(metadata).execution_model = Some(value)
        }
        ("scheduler", "session cost (usd)") | ("scheduler", "session cost") => {
            scheduler_mut(metadata).session_cost_usd = parse_scheduler_cost_usd(&value)
        }
        ("scheduler", "started") => scheduler_mut(metadata).started = Some(value),
        ("scheduler", "deadline") => scheduler_mut(metadata).deadline = Some(value),
        ("scheduler", "last heartbeat") => scheduler_mut(metadata).last_heartbeat = Some(value),
        ("scheduler", "pause requested") => scheduler_mut(metadata).pause_requested = Some(value),
        ("scheduler", "stop requested") => scheduler_mut(metadata).stop_requested = Some(value),
        ("scheduler", "stop reason") => scheduler_mut(metadata).stop_reason = Some(value),
        ("scheduler", "last outcome") => scheduler_mut(metadata).last_outcome = Some(value),
        _ => {}
    }
}

fn finalize_kanban_metadata(mut metadata: KanbanMetadata) -> KanbanMetadata {
    if metadata
        .pushback
        .as_ref()
        .is_some_and(|pushback| !pushback.has_recognized_fields())
    {
        metadata.pushback = None;
    }

    if metadata
        .scheduler
        .as_ref()
        .is_some_and(|scheduler| !scheduler.has_recognized_fields())
    {
        metadata.scheduler = None;
    }

    if metadata
        .hitl_gates
        .as_ref()
        .is_some_and(|gates| !gates.has_selected())
    {
        metadata.hitl_gates = None;
    }

    if !metadata.has_recognized_fields() {
        metadata
            .warnings
            .push("No recognized Kanban metadata fields found.".to_string());
    }

    metadata
}

fn hitl_gates_mut(metadata: &mut KanbanMetadata) -> &mut KanbanHitlGates {
    metadata
        .hitl_gates
        .get_or_insert_with(KanbanHitlGates::empty)
}

fn parse_selected_bool(value: &str) -> bool {
    matches!(
        normalize_label(value).as_str(),
        "selected" | "true" | "yes" | "on" | "required" | "enabled"
    )
}

fn parse_scheduler_cost_usd(value: &str) -> Option<f64> {
    let normalized = value
        .trim()
        .replace(['$', ','], "")
        .replace("USD", "")
        .replace("usd", "")
        .trim()
        .to_string();
    let cost = normalized.parse::<f64>().ok()?;
    if cost.is_finite() && cost >= 0.0 {
        Some(cost)
    } else {
        None
    }
}

fn pushback_mut(metadata: &mut KanbanMetadata) -> &mut KanbanPushback {
    metadata.pushback.get_or_insert_with(KanbanPushback::empty)
}

fn scheduler_mut(metadata: &mut KanbanMetadata) -> &mut KanbanScheduler {
    metadata
        .scheduler
        .get_or_insert_with(KanbanScheduler::empty)
}

fn parse_field_line(line: &str) -> Option<(String, String)> {
    let rest = line.strip_prefix("**")?;
    let (label, value) = rest.split_once(":**")?;
    Some((normalize_label(label), value.trim().to_string()))
}

fn parse_guardrail_line(line: &str) -> Option<KanbanGuardrail> {
    let rest = line.strip_prefix("- [")?;
    let (marker, label) = rest.split_once("]")?;
    let mut guardrail = KanbanGuardrail {
        label: label.trim().to_string(),
        checked: matches!(marker.trim(), "x" | "X"),
        status: None,
        group: None,
        evidence: None,
        reason: None,
        command: None,
    };

    if let Some((plain_label, metadata)) = split_guardrail_metadata(label.trim()) {
        guardrail.label = plain_label.to_string();
        parse_guardrail_metadata(metadata, &mut guardrail);
    }

    if guardrail.status.as_deref() == Some("passed") {
        guardrail.checked = true;
    }

    Some(guardrail)
}

fn split_guardrail_metadata(value: &str) -> Option<(&str, &str)> {
    value
        .split_once(" — ")
        .or_else(|| value.split_once(" -- "))
        .map(|(label, metadata)| (label.trim(), metadata.trim()))
        .filter(|(label, metadata)| !label.is_empty() && !metadata.is_empty())
}

fn parse_guardrail_metadata(metadata: &str, guardrail: &mut KanbanGuardrail) {
    for segment in metadata.split(';') {
        let Some((key, value)) = segment.split_once(':') else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match normalize_label(key).as_str() {
            "status" => guardrail.status = normalize_guardrail_status(value),
            "group" => guardrail.group = Some(value.to_string()),
            "evidence" => guardrail.evidence = Some(value.to_string()),
            "reason" => guardrail.reason = Some(value.to_string()),
            "command" => guardrail.command = Some(value.to_string()),
            _ => {}
        }
    }
}

fn normalize_guardrail_status(value: &str) -> Option<String> {
    match normalize_label(value).as_str() {
        "not required" | "not-required" => Some("not-required".to_string()),
        "not started" | "not-started" | "pending" => Some("not-started".to_string()),
        "running" => Some("running".to_string()),
        "passed" | "pass" => Some("passed".to_string()),
        "failed" | "fail" => Some("failed".to_string()),
        "skipped" | "skipped with reason" | "skipped-with-reason" => Some("skipped".to_string()),
        "needs operator" | "needs-operator" => Some("needs-operator".to_string()),
        _ => None,
    }
}

fn parse_bullet_line(line: &str) -> Option<String> {
    line.strip_prefix("- ")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn parse_csv(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToString::to_string)
        .collect()
}

fn parse_list(value: &str) -> Vec<String> {
    value
        .split([',', ';'])
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToString::to_string)
        .collect()
}

fn normalize_label(value: &str) -> String {
    value.trim().to_lowercase()
}

pub(crate) fn find_latest_version_name(task_path: &Path) -> Result<Option<String>, String> {
    let mut versions = fs::read_dir(task_path)
        .map_err(|err| format!("Failed to read {}: {}", task_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", task_path.display(), err))?
        .into_iter()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('v') {
                let version_number = name.trim_start_matches('v').parse::<u32>().ok()?;
                Some((version_number, name))
            } else {
                None
            }
        })
        .collect::<Vec<_>>();

    versions.sort_by_key(|(version, _)| *version);
    Ok(versions.pop().map(|(_, name)| name))
}

fn parse_progress_percent(progress_text: &str) -> Option<u8> {
    let digits = progress_text
        .split(|ch: char| !ch.is_ascii_digit())
        .find(|part| !part.is_empty())?;

    digits.parse::<u8>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn test_parse_kanban_metadata_full_shape() {
        let content = r#"# Kanban — T001 Demo

## Mode

**Type:** Hybrid
**Autonomy level:** A2
**Owner/session:** pi
**Last updated:** 2026-06-03 19:50
**Allowed actions:** Edit docs, Run local tests
**Forbidden actions:** Merge, Deploy
**Time/budget:** 45 min / $2
**Stop conditions:** Guardrail fails; Branch mismatch
**Lane persona:** Coder

## HITL Gates

**QA manual smoke:** selected
**Review/PR approval:** not selected

## Lane

**Current lane:** Review/PR
**Substate:** Needs operator
**Return count:** 2
**Target return lane:** Coding

## Repo/branch/PR

**Repo(s):** repohub-gui, scripts
**Base branch:** origin/main
**Feature branch:** e0007-demo
**PR:** https://example.test/pr/1
**PR number:** #1
**PR URL:** https://example.test/pr/1
**PR state:** clean
**PR CI:** green
**PR task link:** epics/E0007/T001-demo/v2/checklist.md
**Deploy target:** none

## Guardrails

- [x] Tests passed — status: passed; group: Tests; evidence: trace 12:00; command: npm test
- [ ] Smoke passed — status: failed; group: Smoke; evidence: screenshot.png; reason: Detail rail stayed open

## Handoff

**Next action:** Review the PR.
**Resume prompt:** Continue from review.
**Evidence:** trace.md

## Transitions

- 2026-06-03 19:50 — Coding → QA — tests ready.

## Scheduler

**Run state:** running
**Run ID:** sched-20260605-101500
**Attempt:** 2
**Controller:** gui-single-card-dispatcher
**Task path:** /ws/epics/E0007/T001-demo
**Version:** v2
**Pi session:** pi-session-123 cockpit:7
**Pi session name:** T001 sched-20260605-101500
**Pi session path:** /Users/test/.pi/agent/sessions/ws/pi-session-123.jsonl
**Continuation of:** old-pi-session cockpit:5
**Execution model:** openai/gpt-5 (explicit Start override)
**Session cost (USD):** $0.0123
**Started:** 2026-06-05 10:15
**Deadline:** 2026-06-05 10:45
**Last heartbeat:** 2026-06-05 10:20
**Pause requested:** no
**Stop requested:** no
**Stop reason:** none
**Last outcome:** started

## Pushback

**Failed check:** Smoke test
**Observed:** Details stayed open.
**Expected:** Details close.
**Repro:** Click Details then Close.
**Evidence:** screenshot.png
**Return criteria:** Detail rail collapses.
"#;

        let metadata = parse_kanban_metadata(content);

        assert_eq!(metadata.mode_type.as_deref(), Some("Hybrid"));
        assert_eq!(metadata.autonomy_level.as_deref(), Some("A2"));
        assert_eq!(
            metadata.allowed_actions,
            vec!["Edit docs", "Run local tests"]
        );
        assert_eq!(metadata.forbidden_actions, vec!["Merge", "Deploy"]);
        assert_eq!(metadata.time_budget.as_deref(), Some("45 min / $2"));
        assert_eq!(
            metadata.stop_conditions,
            vec!["Guardrail fails", "Branch mismatch"]
        );
        assert_eq!(metadata.lane_persona.as_deref(), Some("Coder"));
        let hitl_gates = metadata.hitl_gates.as_ref().unwrap();
        assert!(hitl_gates.qa_manual_smoke);
        assert!(!hitl_gates.review_pr);
        assert_eq!(metadata.current_lane.as_deref(), Some("Review/PR"));
        assert_eq!(metadata.substate.as_deref(), Some("Needs operator"));
        assert_eq!(metadata.return_count, Some(2));
        assert_eq!(metadata.target_return_lane.as_deref(), Some("Coding"));
        assert_eq!(metadata.repos, vec!["repohub-gui", "scripts"]);
        assert_eq!(metadata.base_branch.as_deref(), Some("origin/main"));
        assert_eq!(metadata.feature_branch.as_deref(), Some("e0007-demo"));
        assert_eq!(metadata.pr.as_deref(), Some("https://example.test/pr/1"));
        assert_eq!(metadata.pr_number.as_deref(), Some("#1"));
        assert_eq!(
            metadata.pr_url.as_deref(),
            Some("https://example.test/pr/1")
        );
        assert_eq!(metadata.pr_state.as_deref(), Some("clean"));
        assert_eq!(metadata.pr_ci.as_deref(), Some("green"));
        assert_eq!(
            metadata.pr_task_link.as_deref(),
            Some("epics/E0007/T001-demo/v2/checklist.md")
        );
        assert_eq!(metadata.guardrails.len(), 2);
        assert!(metadata.guardrails[0].checked);
        assert_eq!(metadata.guardrails[0].label, "Tests passed");
        assert_eq!(metadata.guardrails[0].status.as_deref(), Some("passed"));
        assert_eq!(metadata.guardrails[0].group.as_deref(), Some("Tests"));
        assert_eq!(metadata.guardrails[0].command.as_deref(), Some("npm test"));
        assert!(!metadata.guardrails[1].checked);
        assert_eq!(metadata.guardrails[1].label, "Smoke passed");
        assert_eq!(metadata.guardrails[1].status.as_deref(), Some("failed"));
        assert_eq!(
            metadata.guardrails[1].reason.as_deref(),
            Some("Detail rail stayed open")
        );
        assert_eq!(
            metadata.handoff_next_action.as_deref(),
            Some("Review the PR.")
        );
        assert_eq!(metadata.transitions.len(), 1);
        let scheduler = metadata.scheduler.as_ref().unwrap();
        assert_eq!(scheduler.run_state.as_deref(), Some("running"));
        assert_eq!(scheduler.run_id.as_deref(), Some("sched-20260605-101500"));
        assert_eq!(scheduler.attempt, Some(2));
        assert_eq!(
            scheduler.controller.as_deref(),
            Some("gui-single-card-dispatcher")
        );
        assert_eq!(
            scheduler.task_path.as_deref(),
            Some("/ws/epics/E0007/T001-demo")
        );
        assert_eq!(scheduler.version.as_deref(), Some("v2"));
        assert_eq!(
            scheduler.pi_session.as_deref(),
            Some("pi-session-123 cockpit:7")
        );
        assert_eq!(
            scheduler.pi_session_name.as_deref(),
            Some("T001 sched-20260605-101500")
        );
        assert_eq!(
            scheduler.pi_session_path.as_deref(),
            Some("/Users/test/.pi/agent/sessions/ws/pi-session-123.jsonl")
        );
        assert_eq!(
            scheduler.continuation_of.as_deref(),
            Some("old-pi-session cockpit:5")
        );
        assert_eq!(
            scheduler.execution_model.as_deref(),
            Some("openai/gpt-5 (explicit Start override)")
        );
        assert_eq!(scheduler.session_cost_usd, Some(0.0123));
        assert_eq!(scheduler.started.as_deref(), Some("2026-06-05 10:15"));
        assert_eq!(scheduler.deadline.as_deref(), Some("2026-06-05 10:45"));
        assert_eq!(
            scheduler.last_heartbeat.as_deref(),
            Some("2026-06-05 10:20")
        );
        assert_eq!(scheduler.pause_requested.as_deref(), Some("no"));
        assert_eq!(scheduler.stop_requested.as_deref(), Some("no"));
        assert_eq!(scheduler.stop_reason.as_deref(), Some("none"));
        assert_eq!(scheduler.last_outcome.as_deref(), Some("started"));

        let pushback = metadata.pushback.as_ref().unwrap();
        assert_eq!(pushback.failed_check.as_deref(), Some("Smoke test"));
        assert_eq!(pushback.observed.as_deref(), Some("Details stayed open."));
        assert_eq!(pushback.expected.as_deref(), Some("Details close."));
        assert_eq!(
            pushback.return_criteria.as_deref(),
            Some("Detail rail collapses.")
        );
        assert!(metadata.warnings.is_empty());
    }

    #[test]
    fn test_parse_kanban_metadata_accepts_singular_repo_label() {
        let content = r#"# Kanban

## Repo/branch/PR

**Repo:** repohub-gui
**Feature branch:** e0007-t145
"#;

        let metadata = parse_kanban_metadata(content);

        assert_eq!(metadata.repos, vec!["repohub-gui"]);
        assert_eq!(metadata.feature_branch.as_deref(), Some("e0007-t145"));
    }

    #[test]
    fn test_parse_kanban_metadata_partial_and_unrecognized() {
        let metadata = parse_kanban_metadata("# Kanban\n\n## Lane\n\n**Current lane:** QA\n");

        assert_eq!(metadata.current_lane.as_deref(), Some("QA"));
        assert!(metadata.mode_type.is_none());
        assert!(metadata.warnings.is_empty());
    }

    #[test]
    fn test_parse_kanban_metadata_empty_warns() {
        let metadata = parse_kanban_metadata("# Kanban\n\nNo recognized fields here.");

        assert_eq!(
            metadata.warnings,
            vec!["No recognized Kanban metadata fields found."]
        );
    }

    #[test]
    fn test_read_task_kanban_metadata_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();

        assert!(read_task_kanban_metadata(dir.path(), Some("v1")).is_none());
        assert!(read_task_kanban_metadata(dir.path(), None).is_none());
    }

    #[test]
    fn test_read_task_kanban_metadata_from_latest_version() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();
        fs::write(
            dir.path().join("v1").join("kanban.json"),
            r#"{"currentLane":"Coding"}"#,
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path(), Some("v1")).unwrap();
        assert_eq!(metadata.current_lane.as_deref(), Some("Coding"));
    }

    #[test]
    fn test_read_task_kanban_metadata_falls_back_to_checklist_pr() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();
        fs::write(
            dir.path().join("v1").join("kanban.json"),
            r#"{"currentLane":"Review/PR"}"#,
        )
        .unwrap();
        fs::write(
            dir.path().join("v1").join("checklist.md"),
            "## Status: 🟡 In progress\n\nPR: https://github.com/OWNER/repohub-gui/pull/55\n",
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path(), Some("v1")).unwrap();
        assert_eq!(
            metadata.pr_url.as_deref(),
            Some("https://github.com/OWNER/repohub-gui/pull/55")
        );
        assert_eq!(metadata.pr_number.as_deref(), Some("#55"));
        assert!(metadata
            .pr_task_link
            .as_deref()
            .is_some_and(|value| value.ends_with("v1/checklist.md")));
    }

    #[test]
    fn test_parse_progress_percent() {
        assert_eq!(parse_progress_percent("50%"), Some(50));
        assert_eq!(parse_progress_percent("100%"), Some(100));
        assert_eq!(parse_progress_percent("0%"), Some(0));
        assert_eq!(parse_progress_percent("7%"), Some(7));
    }

    #[test]
    fn test_parse_progress_percent_no_percent_sign() {
        assert_eq!(parse_progress_percent("75"), Some(75));
        assert_eq!(parse_progress_percent("Progress 42 complete"), Some(42));
    }

    #[test]
    fn test_parse_progress_percent_non_numeric() {
        assert_eq!(parse_progress_percent("done"), None);
        assert_eq!(parse_progress_percent(""), None);
    }

    #[test]
    fn test_read_task_status_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "# T001\n\n**Status:** 🟡 In progress\n**Progress:** 60%\n\n## What's left\n",
        )
        .unwrap();

        let (status, progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("🟡 In progress"));
        assert_eq!(progress_text.as_deref(), Some("60%"));
        assert_eq!(progress_percent, Some(60));
    }

    #[test]
    fn test_read_task_status_done() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(&checklist, "## Status: ✅ Done\n**Progress:** 100%\n").unwrap();

        let (status, _progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("✅ Done"));
        assert_eq!(progress_percent, Some(100));
    }

    #[test]
    fn test_read_task_status_missing_file() {
        let (status, progress_text, progress_percent) =
            read_task_status(&PathBuf::from("/nonexistent/checklist.md"));
        assert!(status.is_none());
        assert!(progress_text.is_none());
        assert!(progress_percent.is_none());
    }

    #[test]
    fn test_read_task_created_by_reads_canonical_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:** Kanban Agent\n**Task creation state:** finalized\n",
        )
        .unwrap();

        assert_eq!(
            read_task_created_by(&checklist).as_deref(),
            Some("Kanban Agent")
        );
    }

    #[test]
    fn test_read_task_created_by_absent_or_empty() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:**    \n",
        )
        .unwrap();
        assert!(read_task_created_by(&checklist).is_none());

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\nCreated by: prose only\n",
        )
        .unwrap();
        assert!(read_task_created_by(&checklist).is_none());
    }

    #[test]
    fn test_read_task_creation_state_from_explicit_marker() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Task creation state:** finalized\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "finalized");

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Task creation state:** creating\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "creating");
    }

    #[test]
    fn test_read_task_creation_state_treats_markerless_legacy_as_finalized() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n\n## Goal\n\nReal task.\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "finalized");
    }

    #[test]
    fn test_read_task_creation_state_falls_back_for_known_stub_placeholders() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        let plan = dir.path().join("plan.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n\n## Goal\n\nRemote-published stub for `demo`.\n",
        )
        .unwrap();
        fs::write(
            &plan,
            "## Stub notice\n\nThis is a remote-published Pivan task stub.\n",
        )
        .unwrap();

        assert_eq!(
            read_task_creation_state(&checklist, Some(&plan)),
            "creating"
        );
    }

    #[test]
    fn test_find_latest_version_name() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("v1")).unwrap();
        fs::create_dir(dir.path().join("v3")).unwrap();
        fs::create_dir(dir.path().join("v2")).unwrap();
        // Some non-version directories
        fs::create_dir(dir.path().join("tmp")).unwrap();
        fs::create_dir(dir.path().join("content")).unwrap();

        let latest = find_latest_version_name(dir.path()).unwrap();
        assert_eq!(latest.as_deref(), Some("v3"));
    }

    #[test]
    fn test_find_latest_version_name_no_versions() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("tmp")).unwrap();
        fs::create_dir(dir.path().join("content")).unwrap();

        let latest = find_latest_version_name(dir.path()).unwrap();
        assert!(latest.is_none());
    }

    #[test]
    fn test_find_latest_version_name_empty_dir() {
        let dir = tempfile::tempdir().unwrap();
        let latest = find_latest_version_name(dir.path()).unwrap();
        assert!(latest.is_none());
    }
}
