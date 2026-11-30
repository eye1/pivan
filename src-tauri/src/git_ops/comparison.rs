//! Bounded, freshly admitted read-only Cockpit comparisons. No fetch/index/ref writes.
use super::inspection::NativeDiff;
use pivan_application::{
    git_comparison::{bind_provider, name_status, ProviderTarget, FILE_LIMIT},
    git_inspection::GitPaths,
};
use pivan_domain::{
    git_comparison::{ComparisonContent, ComparisonEntry, ComparisonTarget, GitComparison},
    git_inspection::normalize_git_hub_remote,
};
use std::{
    collections::VecDeque,
    io::Read,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

mod image;

const BYTE_LIMIT: usize = 512 * 1024;
type TargetCache = VecDeque<(String, Result<ProviderTarget, String>)>;
static TARGETS: OnceLock<Mutex<TargetCache>> = OnceLock::new();
static CONTENT: OnceLock<Mutex<VecDeque<(String, ComparisonContent)>>> = OnceLock::new();
type MetadataCache = VecDeque<(String, (Vec<ComparisonEntry>, bool))>;
static METADATA: OnceLock<Mutex<MetadataCache>> = OnceLock::new();

// Read both pipes concurrently and kill/wait the process group on every outcome.
// Overflow is an honest unavailable result, never a truncated successful patch.
fn output(command: &mut Command) -> Result<Vec<u8>, String> {
    output_bounded(command, BYTE_LIMIT)
}
fn output_bounded(command: &mut Command, limit: usize) -> Result<Vec<u8>, String> {
    #[cfg(test)]
    PROCESS_COUNT.with(|count| count.set(count.get() + 1));
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("BASH_ENV");
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let read = |pipe: Box<dyn Read + Send>, limit: usize| {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let result = pipe
                .take((limit + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())
                .and_then(|_| {
                    if bytes.len() > limit {
                        Err(format!(
                            "Comparison output exceeds {} KiB limit",
                            limit / 1024
                        ))
                    } else {
                        Ok(bytes)
                    }
                });
            let _ = tx.send(result);
        });
        rx
    };
    let stdout = read(
        Box::new(child.stdout.take().ok_or("Missing stdout")?),
        limit,
    );
    let stderr = read(
        Box::new(child.stderr.take().ok_or("Missing stderr")?),
        BYTE_LIMIT,
    );
    let deadline = Instant::now() + Duration::from_secs(15);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            Ok(None) => break Err("Comparison read timed out (15 seconds)".to_string()),
            Err(e) => break Err(e.to_string()),
        }
    };
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
    let status = status?;
    let receive = |rx: std::sync::mpsc::Receiver<Result<Vec<u8>, String>>| {
        rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| "Comparison output timed out".to_string())?
    };
    let stdout = receive(stdout)?;
    let stderr = receive(stderr)?;
    if status.success() {
        Ok(stdout)
    } else {
        Err(String::from_utf8_lossy(&stderr)
            .chars()
            .take(1000)
            .collect())
    }
}
fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    output(
        crate::managed_git_tools::command("git")
            // Every command in this comparison owner is read-only. Optional
            // locks alone do not guard diff's refresh_index_quietly path.
            .args(["-c", "diff.autoRefreshIndex=false"])
            .arg("-C")
            .arg(root)
            .args(args),
    )
}
fn text(root: &Path, args: &[&str]) -> Result<String, String> {
    String::from_utf8(git(root, args)?)
        .map(|s| s.trim().to_string())
        .map_err(|_| "Non-UTF8 Git identity".into())
}
fn sha(root: &Path, reference: &str) -> Result<String, String> {
    text(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{reference}^{{commit}}"),
        ],
    )
}
fn root(reader: &NativeDiff<'_>, requested: &str) -> Result<PathBuf, String> {
    let admitted = reader.admit(requested)?;
    let root = reader
        .root(&admitted)?
        .ok_or("Git checkout unavailable")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if root != admitted.canonicalize().map_err(|e| e.to_string())? {
        return Err("Expected an exact Git checkout root".into());
    }
    Ok(root)
}
fn relative(reader: &NativeDiff<'_>, root: &Path, requested: &str) -> Result<PathBuf, String> {
    let path = Path::new(requested);
    if path.as_os_str().is_empty()
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err("Invalid repo-relative comparison path".into());
    }
    if std::fs::symlink_metadata(root.join(path)).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("Symbolic-link comparison content unavailable".into());
    }
    let file = reader.admit(&root.join(path).to_string_lossy())?;
    if !file.starts_with(root) {
        return Err("Comparison path escapes checkout".into());
    }
    Ok(file)
}
fn repositories(root: &Path) -> Result<Vec<(String, String)>, String> {
    // Git expands insteadOf URLs here just as remote get-url does. One native
    // observation replaces remote-list + origin + one lookup per remote.
    let remotes = text(root, &["remote", "-v"])?;
    Ok(remotes
        .lines()
        .filter_map(|line| {
            let (name, value) = line.split_once('\t')?;
            let url = value.strip_suffix(" (fetch)")?;
            let normalized = normalize_git_hub_remote(url)?;
            let repo = normalized.trim_start_matches("https://github.com/");
            (repo.split('/').count() == 2
                && repo
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "/-_.".contains(c)))
            .then(|| (name.to_string(), repo.to_string()))
        })
        .collect())
}
fn provider(
    root: &Path,
    repo: &str,
    branch: &str,
    head: &str,
    refresh: bool,
) -> Result<(ProviderTarget, bool), String> {
    let key = format!("{}:{repo}:{branch}:{head}", root.display());
    let cache = TARGETS.get_or_init(|| Mutex::new(VecDeque::new()));
    if !refresh {
        if let Some((_, fact)) = cache
            .lock()
            .map_err(|e| e.to_string())?
            .iter()
            .find(|(k, _)| k == &key)
        {
            return fact.clone().map(|fact| (fact, false));
        }
    }
    // Commit-associated PRs include fork -> upstream targets. Listing only the
    // origin repository's base PRs would falsely confirm no-PR for a fork.
    let (owner, name) = repo
        .split_once('/')
        .ok_or("Missing repository owner/name")?;
    const QUERY: &str = "query($owner:String!,$name:String!,$branch:String!){repository(owner:$owner,name:$name){ref(qualifiedName:$branch){target{... on Commit{oid associatedPullRequests(first:100){pageInfo{hasNextPage} nodes{number state headRefName headRefOid headRepository{nameWithOwner} baseRefName baseRefOid baseRepository{nameWithOwner}}}}}}}}";
    let json = output(crate::managed_git_tools::command("gh").args([
        "api",
        "graphql",
        "-f",
        &format!("query={QUERY}"),
        "-f",
        &format!("owner={owner}"),
        "-f",
        &format!("name={name}"),
        "-f",
        &format!("branch=refs/heads/{branch}"),
    ]));
    let result = json.and_then(|json| bind_provider(&json, repo, branch, head));
    let mut entries = cache.lock().map_err(|e| e.to_string())?;
    entries.retain(|(k, _)| k != &key);
    entries.push_back((key, result.clone()));
    while entries.len() > 16 {
        entries.pop_front();
    }
    result.map(|fact| (fact, true))
}
fn target(
    root: &Path,
    branch: &str,
    head: &str,
    recorded_base: &str,
    refresh: bool,
) -> Result<ComparisonTarget, String> {
    if branch.is_empty() {
        return Err("Detached HEAD: branch comparison unavailable".into());
    }
    let remotes = repositories(root)?;
    let origins: Vec<_> = remotes
        .iter()
        .filter(|(name, _)| name == "origin")
        .collect();
    if origins.len() != 1 {
        return Err("PR target provider unavailable or ambiguous for this origin".into());
    }
    let origin = origins[0].1.clone();
    let (outcome, fresh) = provider(root, &origin, branch, head, refresh)?;
    let (repo, base, source, confirmed, recorded) = match outcome {
        ProviderTarget::Published(Some((repo, base, source))) => (repo, base, source, fresh, false),
        ProviderTarget::Published(None) => (
            origin,
            recorded_base.into(),
            "Recorded base (no open PR)".into(),
            fresh,
            true,
        ),
        ProviderTarget::Unpublished => (
            origin,
            recorded_base.into(),
            "Recorded base · unpublished branch".into(),
            false,
            true,
        ),
    };
    if base.is_empty() {
        return Err("No recorded target branch".into());
    }
    git(root, &["check-ref-format", "--branch", &base])?;
    let remote_names = if recorded {
        text(root, &["remote"])?
    } else {
        String::new()
    };
    let qualifiers: Vec<_> = remote_names
        .lines()
        .filter_map(|remote| {
            base.strip_prefix(remote)
                .and_then(|rest| rest.strip_prefix('/'))
                .map(|branch| (remote, branch))
        })
        .collect();
    let mut refs = Vec::new();
    for (remote, repository) in &remotes {
        if repository.eq_ignore_ascii_case(&repo) {
            let reference = format!("refs/remotes/{remote}/{base}");
            if let Ok(commit) = sha(root, &reference) {
                refs.push((reference, commit));
            }
        }
    }
    if !qualifiers.is_empty() {
        // A recognized qualifier cannot silently fall back to another remote or
        // repository. A simultaneously existing bare interpretation is ambiguous.
        if qualifiers.len() != 1 || !refs.is_empty() {
            return Err(
                "Target remote-tracking ref missing or ambiguous; fetch separately if needed"
                    .into(),
            );
        }
        let (remote, branch) = qualifiers[0];
        if branch.is_empty()
            || !remotes
                .iter()
                .any(|(name, repository)| name == remote && repository.eq_ignore_ascii_case(&repo))
        {
            return Err(
                "Target remote-tracking ref missing or ambiguous; fetch separately if needed"
                    .into(),
            );
        }
        git(root, &["check-ref-format", "--branch", branch])?;
        let reference = format!("refs/remotes/{remote}/{branch}");
        if let Ok(commit) = sha(root, &reference) {
            refs.push((reference, commit));
        }
    }
    if refs.len() != 1 {
        return Err(
            "Target remote-tracking ref missing or ambiguous; fetch separately if needed".into(),
        );
    }
    let (reference, target_sha) = refs.remove(0);
    let merge_base = text(root, &["merge-base", head, &target_sha])
        .map_err(|error| format!("Merge-base unavailable: {error}"))?;
    if merge_base.lines().count() != 1 || merge_base.is_empty() {
        return Err("Merge-base unavailable".into());
    }
    Ok(ComparisonTarget {
        repository: repo,
        reference,
        source,
        confirmed,
        sha: target_sha,
        merge_base,
    })
}
fn committed_entries(
    root: &Path,
    branch: &str,
    head: &str,
    target: &ComparisonTarget,
) -> Result<(Vec<ComparisonEntry>, bool), String> {
    let key = serde_json::to_string(&(
        root,
        branch,
        head,
        &target.repository,
        &target.reference,
        &target.sha,
        &target.merge_base,
    ))
    .map_err(|e| e.to_string())?;
    let cache = METADATA.get_or_init(|| Mutex::new(VecDeque::new()));
    if let Some((_, value)) = cache
        .lock()
        .map_err(|e| e.to_string())?
        .iter()
        .find(|(k, _)| k == &key)
    {
        return Ok(value.clone());
    }
    let value = diff_entries(root, &[&target.merge_base, head], "branch")?;
    let mut entries = cache.lock().map_err(|e| e.to_string())?;
    entries.push_back((key, value.clone()));
    while entries.len() > 16 {
        entries.pop_front();
    }
    Ok(value)
}
fn diff_entries(
    root: &Path,
    revisions: &[&str],
    scope: &str,
) -> Result<(Vec<ComparisonEntry>, bool), String> {
    let mut args = vec![
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--name-status",
        "-z",
        "-M",
    ];
    args.extend(revisions);
    args.push("--");
    name_status(&git(root, &args)?, scope)
}
fn local_entries(root: &Path) -> Result<(Vec<ComparisonEntry>, bool), String> {
    let (mut staged, staged_limited) = diff_entries(root, &["--cached"], "staged")?;
    let (working, working_limited) = diff_entries(root, &[], "unstaged")?;
    staged.extend(working);
    let untracked = git(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    let paths =
        std::str::from_utf8(&untracked).map_err(|_| "Non-UTF8 untracked paths unavailable")?;
    staged.extend(
        paths
            .split('\0')
            .filter(|p| !p.is_empty())
            .take(FILE_LIMIT + 1)
            .map(|path| ComparisonEntry {
                path: path.into(),
                old_path: None,
                status: "?".into(),
                scope: "untracked".into(),
            }),
    );
    let limited = staged_limited || working_limited || staged.len() > FILE_LIMIT;
    staged.truncate(FILE_LIMIT);
    Ok((staged, limited))
}
fn metadata_paths(
    root: &Path,
    branch: &str,
    target: Option<&ComparisonTarget>,
    admitted_directories: &[PathBuf],
) -> Result<Vec<String>, String> {
    let directories: Vec<PathBuf> = if admitted_directories.len() == 2 {
        admitted_directories.to_vec()
    } else {
        text(
            root,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--git-dir",
                "--git-common-dir",
            ],
        )?
        .lines()
        .map(PathBuf::from)
        .collect()
    };
    if directories.len() != 2 {
        return Err("Git metadata directories unavailable".into());
    }
    let git = directories[0].canonicalize().map_err(|e| e.to_string())?;
    let common = directories[1].canonicalize().map_err(|e| e.to_string())?;
    let mut paths: Vec<_> = [
        git.join("index"),
        git.join("HEAD"),
        git.join("logs/HEAD"),
        common.join("packed-refs"),
    ]
    .into_iter()
    .map(|p| p.display().to_string())
    .collect();
    if !branch.is_empty() {
        paths.push(
            common
                .join(format!("refs/heads/{branch}"))
                .display()
                .to_string(),
        );
    }
    paths.push(match target {
        Some(target) => common.join(&target.reference).display().to_string(),
        None => format!("{}/refs/", common.display()),
    });
    paths.sort();
    paths.dedup();
    Ok(paths)
}

// One process captures related native identities; this is not cached admission.
type FeatureIdentity = (String, String, PathBuf, Vec<PathBuf>);
fn feature_identity(root: &Path) -> Result<FeatureIdentity, String> {
    let bytes = match git(
        root,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            "index",
            "--git-dir",
            "--git-common-dir",
            "HEAD",
            "--symbolic-full-name",
            "HEAD",
        ],
    ) {
        Ok(bytes) => bytes,
        Err(error) => {
            // Unborn branches have no commit yet, but still admit local content.
            if !sha(root, "HEAD").unwrap_or_default().is_empty() {
                return Err(error);
            }
            let branch = text(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
            return Ok((String::new(), branch, index_path(root)?, vec![]));
        }
    };
    let value = std::str::from_utf8(&bytes).map_err(|_| "Non-UTF8 Git identity")?;
    let lines: Vec<_> = value.lines().collect();
    if lines.len() != 5 {
        return Err("Git feature identity unavailable".into());
    }
    Ok((
        lines[3].into(),
        lines[4].strip_prefix("refs/heads/").unwrap_or("").into(),
        PathBuf::from(lines[0]),
        vec![PathBuf::from(lines[1]), PathBuf::from(lines[2])],
    ))
}

pub(super) fn observe_part(
    reader: &NativeDiff<'_>,
    requested: &str,
    base: &str,
    refresh: bool,
    part: &str,
) -> Result<GitComparison, String> {
    let root = root(reader, requested)?;
    if !matches!(part, "full" | "local" | "branch") {
        return Err("Invalid comparison part".into());
    }
    let (head, branch, _, directories) = feature_identity(&root).unwrap_or_else(|_| {
        (
            String::new(),
            text(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).unwrap_or_default(),
            PathBuf::new(),
            vec![],
        )
    });
    let (local_entries, local_limited) = if part == "branch" {
        (vec![], false)
    } else {
        local_entries(&root)?
    };
    let comparison = if part == "local" {
        Err("Branch validation pending".into())
    } else if head.is_empty() {
        Err("Feature HEAD unavailable".into())
    } else {
        target(&root, &branch, &head, base, refresh)
    }
    .and_then(|target| {
        let (entries, limited) = committed_entries(&root, &branch, &head, &target)?;
        Ok((target, entries, limited))
    });
    // Reject a moving feature rather than pairing metadata from different revisions.
    let final_identity = feature_identity(&root).ok();
    if final_identity
        .as_ref()
        .map(|x| x.0.as_str())
        .unwrap_or_default()
        != head
        || final_identity.as_ref().is_some_and(|x| x.1 != branch)
    {
        return Err("Feature HEAD/branch changed during comparison; refresh".into());
    }
    let (target, branch_entries, branch_limited, branch_error) = match comparison {
        Ok((target, entries, limited)) => (Some(target), entries, limited, None),
        Err(error) => (None, vec![], false, Some(error)),
    };
    let metadata_paths = metadata_paths(&root, &branch, target.as_ref(), &directories)?;
    Ok(GitComparison {
        metadata_paths,
        root: root.display().to_string(),
        branch,
        head,
        target,
        branch_error,
        branch_entries,
        local_entries,
        branch_limited,
        local_limited,
        observed_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
    })
}
fn blob(root: &Path, revision: &str, path: &str) -> Result<Vec<u8>, String> {
    git(root, &["show", &format!("{revision}:{path}")])
}
fn working(file: &Path, missing: bool) -> Result<Vec<u8>, String> {
    match std::fs::symlink_metadata(file) {
        Err(e) if missing && e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.to_string()),
        Ok(meta) if !meta.is_file() || meta.len() > BYTE_LIMIT as u64 => {
            Err("Working content is non-regular or exceeds 512 KiB".into())
        }
        Ok(_) => {
            let file = std::fs::File::open(file).map_err(|e| e.to_string())?;
            let mut bytes = Vec::new();
            file.take((BYTE_LIMIT + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())?;
            if bytes.len() > BYTE_LIMIT {
                Err("Working content exceeds 512 KiB".into())
            } else {
                Ok(bytes)
            }
        }
    }
}
pub(super) fn content(
    reader: &NativeDiff<'_>,
    comparison: &GitComparison,
    entry: &ComparisonEntry,
) -> Result<ComparisonContent, String> {
    let root = root(reader, &comparison.root)?;
    let is_image = image::supported_path(&entry.path);
    let file = if is_image {
        image::relative(reader, &root, &entry.path)?
    } else {
        relative(reader, &root, &entry.path)?
    };
    let old = entry.old_path.as_deref().unwrap_or(&entry.path);
    if old != entry.path {
        if is_image {
            image::relative(reader, &root, old)?;
        } else {
            relative(reader, &root, old)?;
        }
    }
    let valid_sha = |value: &str| {
        (value.len() == 40 || value.len() == 64) && value.bytes().all(|c| c.is_ascii_hexdigit())
    };
    if !comparison.head.is_empty() && !valid_sha(&comparison.head) {
        return Err("Invalid feature commit identity".into());
    }
    let identity = feature_identity(&root).ok();
    if identity.as_ref().map(|x| x.0.as_str()).unwrap_or_default() != comparison.head
        || identity.as_ref().map(|x| x.1.as_str()).unwrap_or_default() != comparison.branch
    {
        return Err("Feature HEAD/branch changed; refresh comparison".into());
    }
    if let Some(target) = comparison
        .target
        .as_ref()
        .filter(|_| entry.scope == "branch")
    {
        if !valid_sha(&target.sha)
            || !valid_sha(&target.merge_base)
            || !target.reference.starts_with("refs/remotes/")
        {
            return Err("Invalid target identity".into());
        }
        git(&root, &["check-ref-format", &target.reference])?;
    }
    let local = entry.scope != "branch";
    let stamp = if local {
        if !selected_local_entry(&root, entry)? {
            return Err("Local comparison changed; refresh".into());
        }
        let index = match &identity {
            Some(identity) => identity.2.clone(),
            None => index_path(&root)?,
        };
        Some((index.clone(), index_stamp(&index)?))
    } else {
        None
    };
    let result = (|| {
        if is_image {
            if entry.scope == "branch" {
                let target = comparison.target.as_ref().ok_or("Target unavailable")?;
                if sha(&root, &target.reference)? != target.sha
                    || text(&root, &["merge-base", &comparison.head, &target.sha])?
                        != target.merge_base
                {
                    return Err("Target identity changed; refresh comparison".into());
                }
            }
            // Images never enter the native committed-text cache.
            return image::content(&root, &file, comparison, entry);
        }
        let (original, modified) = match entry.scope.as_str() {
            "branch" => {
                let target = comparison.target.as_ref().ok_or("Target unavailable")?;
                if sha(&root, &target.reference)? != target.sha {
                    return Err("Target identity changed; refresh comparison".into());
                }
                // Retained immutable bytes/proof never replace fresh admission/revision checks.
                let key = serde_json::to_string(&(
                    &root,
                    &comparison.branch,
                    &comparison.head,
                    &target.repository,
                    &target.reference,
                    &target.sha,
                    &target.merge_base,
                    entry,
                ))
                .map_err(|e| e.to_string())?;
                let cache = CONTENT.get_or_init(|| Mutex::new(VecDeque::new()));
                {
                    let mut entries = cache.lock().map_err(|e| e.to_string())?;
                    if let Some(index) = entries.iter().position(|(k, _)| k == &key) {
                        let cached = entries.remove(index).ok_or("Missing retained content")?;
                        let content = cached.1.clone();
                        entries.push_back(cached);
                        return Ok(content);
                    }
                }
                // Only a prior native-validated pinned result can reuse immutable
                // merge-base proof. Frontend-supplied identities cannot seed it.
                if text(&root, &["merge-base", &comparison.head, &target.sha])? != target.merge_base
                {
                    return Err("Target identity changed; refresh comparison".into());
                }
                let original = if entry.status.starts_with('A') {
                    vec![]
                } else {
                    blob(&root, &target.merge_base, old)?
                };
                let modified = if entry.status.starts_with('D') {
                    vec![]
                } else {
                    blob(&root, &comparison.head, &entry.path)?
                };
                let content = render(original, modified)?;
                let mut entries = cache.lock().map_err(|e| e.to_string())?;
                let bytes = |key: &str, value: &ComparisonContent| {
                    512 + 4
                        * (key.len()
                            + value.original.as_ref().map_or(0, String::len)
                            + value.modified.as_ref().map_or(0, String::len)
                            + value.notice.as_ref().map_or(0, String::len))
                };
                if bytes(&key, &content) <= 1024 * 1024 {
                    entries.push_back((key, content.clone()));
                    while entries.len() > 8
                        || entries.iter().map(|(k, v)| bytes(k, v)).sum::<usize>() > 2 * 1024 * 1024
                    {
                        entries.pop_front();
                    }
                }
                return Ok(content);
            }
            "staged" => {
                let original = if entry.status.starts_with('A') || comparison.head.is_empty() {
                    vec![]
                } else {
                    blob(&root, &comparison.head, old)?
                };
                let modified = if entry.status.starts_with('D') {
                    vec![]
                } else {
                    blob(&root, "", &entry.path)?
                };
                (original, modified)
            }
            "unstaged" => {
                let original = blob(&root, "", old)?;
                let modified = working(&file, entry.status.starts_with('D'))?;
                (original, modified)
            }
            "untracked" => (vec![], working(&file, false)?),
            _ => return Err("Unsupported comparison scope".into()),
        };
        render(original, modified)
    })();
    if (entry.scope == "branch"
        && comparison
            .target
            .as_ref()
            .is_some_and(|target| sha(&root, &target.reference).ok().as_ref() != Some(&target.sha)))
        || feature_identity(&root)
            .ok()
            .as_ref()
            .is_none_or(|after| after.0 != comparison.head || after.1 != comparison.branch)
        || stamp.is_some_and(|(path, before)| index_stamp(&path).ok().as_ref() != Some(&before))
    {
        return Err("Git identity changed during content read; refresh".into());
    }
    // A failed content read is not empty content, including binary or huge blobs.
    Ok(result.unwrap_or_else(|error: String| ComparisonContent {
        original: None,
        modified: None,
        notice: Some(error),
        preview: None,
    }))
}
fn selected_local_entry(root: &Path, entry: &ComparisonEntry) -> Result<bool, String> {
    let old = entry.old_path.as_deref().unwrap_or(&entry.path);
    if entry.scope == "untracked" {
        let bytes = git(
            root,
            &[
                "--literal-pathspecs",
                "ls-files",
                "--others",
                "--exclude-standard",
                "-z",
                "--",
                &entry.path,
            ],
        )?;
        return Ok(
            entry.status == "?" && bytes.split(|b| *b == 0).any(|p| p == entry.path.as_bytes())
        );
    }
    let mut args = vec![
        "--literal-pathspecs",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--name-status",
        "-z",
        "-M",
    ];
    if entry.scope == "staged" {
        args.push("--cached");
    } else if entry.scope != "unstaged" {
        return Err("Unsupported comparison scope".into());
    }
    args.extend(["--", old, &entry.path]);
    let (entries, _) = name_status(&git(root, &args)?, &entry.scope)?;
    Ok(entries.contains(entry))
}
fn index_path(root: &Path) -> Result<PathBuf, String> {
    let path = text(
        root,
        &["rev-parse", "--path-format=absolute", "--git-path", "index"],
    )?;
    Ok(PathBuf::from(path))
}
fn index_stamp(path: &Path) -> Result<String, String> {
    match std::fs::metadata(path) {
        Ok(metadata) => Ok(format!(
            "{}:{:?}:{:?}",
            metadata.len(),
            metadata.modified(),
            metadata.created()
        )),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok("missing".into()),
        Err(error) => Err(error.to_string()),
    }
}
fn render(original: Vec<u8>, modified: Vec<u8>) -> Result<ComparisonContent, String> {
    use pivan_domain::git_inspection::git_text_content;
    if original.contains(&0)
        || modified.contains(&0)
        || std::str::from_utf8(&original).is_err()
        || std::str::from_utf8(&modified).is_err()
    {
        return Ok(ComparisonContent {
            original: None,
            modified: None,
            notice: None,
            preview: Some(pivan_domain::git_inspection::fallback(
                "unsupported",
                "Binary file — no preview",
            )),
        });
    }
    Ok(ComparisonContent {
        original: Some(git_text_content(original)?),
        modified: Some(git_text_content(modified)?),
        notice: None,
        preview: None,
    })
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::{observe, PROCESS_COUNT};
