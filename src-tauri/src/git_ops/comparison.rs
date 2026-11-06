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

const BYTE_LIMIT: usize = 512 * 1024;
type TargetCache = VecDeque<(String, Result<ProviderTarget, String>)>;
static TARGETS: OnceLock<Mutex<TargetCache>> = OnceLock::new();
static CONTENT: OnceLock<Mutex<VecDeque<(String, ComparisonContent)>>> = OnceLock::new();
type MetadataCache = VecDeque<(String, (Vec<ComparisonEntry>, bool))>;
static METADATA: OnceLock<Mutex<MetadataCache>> = OnceLock::new();

// Read both pipes concurrently and kill/wait the process group on every outcome.
// Overflow is an honest unavailable result, never a truncated successful patch.
fn output(command: &mut Command) -> Result<Vec<u8>, String> {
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
    let read = |pipe: Box<dyn Read + Send>| {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let result = pipe
                .take((BYTE_LIMIT + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|e| e.to_string())
                .and_then(|_| {
                    if bytes.len() > BYTE_LIMIT {
                        Err("Comparison output exceeds 512 KiB limit".into())
                    } else {
                        Ok(bytes)
                    }
                });
            let _ = tx.send(result);
        });
        rx
    };
    let stdout = read(Box::new(child.stdout.take().ok_or("Missing stdout")?));
    let stderr = read(Box::new(child.stderr.take().ok_or("Missing stderr")?));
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
fn repository(root: &Path, remote: &str) -> Result<String, String> {
    let url = text(root, &["remote", "get-url", remote])?;
    let normalized =
        normalize_git_hub_remote(&url).ok_or("PR target provider unavailable for this remote")?;
    let repo = normalized.trim_start_matches("https://github.com/");
    if repo.split('/').count() != 2
        || !repo
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/-_.".contains(c))
    {
        return Err("Ambiguous GitHub repository identity".into());
    }
    Ok(repo.to_string())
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
    let origin = repository(root, "origin")?;
    let (outcome, fresh) = provider(root, &origin, branch, head, refresh)?;
    let (repo, base, source, confirmed) = match outcome {
        ProviderTarget::Published(Some((repo, base, source))) => (repo, base, source, fresh),
        ProviderTarget::Published(None) => (
            origin,
            recorded_base.into(),
            "Recorded base (no open PR)".into(),
            fresh,
        ),
        ProviderTarget::Unpublished => (
            origin,
            recorded_base.into(),
            "Recorded base · unpublished branch".into(),
            false,
        ),
    };
    if base.is_empty() {
        return Err("No recorded target branch".into());
    }
    git(root, &["check-ref-format", "--branch", &base])?;
    let mut refs = Vec::new();
    for remote in text(root, &["remote"])?.lines() {
        if repository(root, remote).is_ok_and(|r| r.eq_ignore_ascii_case(&repo)) {
            let reference = format!("refs/remotes/{remote}/{base}");
            if let Ok(commit) = sha(root, &reference) {
                refs.push((reference, commit));
            }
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
) -> Result<Vec<String>, String> {
    let directories = text(
        root,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--git-dir",
            "--git-common-dir",
        ],
    )?;
    let directories: Vec<_> = directories.lines().collect();
    if directories.len() != 2 {
        return Err("Git metadata directories unavailable".into());
    }
    let git = Path::new(directories[0])
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let common = Path::new(directories[1])
        .canonicalize()
        .map_err(|e| e.to_string())?;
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

pub(super) fn observe(
    reader: &NativeDiff<'_>,
    requested: &str,
    base: &str,
    refresh: bool,
) -> Result<GitComparison, String> {
    let root = root(reader, requested)?;
    let head = sha(&root, "HEAD").unwrap_or_default();
    let branch = text(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).unwrap_or_default();
    let (local_entries, local_limited) = local_entries(&root)?;
    let comparison = if head.is_empty() {
        Err("Feature HEAD unavailable".into())
    } else {
        target(&root, &branch, &head, base, refresh)
    }
    .and_then(|target| {
        let (entries, limited) = committed_entries(&root, &branch, &head, &target)?;
        Ok((target, entries, limited))
    });
    // Reject a moving feature rather than pairing metadata from different revisions.
    if sha(&root, "HEAD").unwrap_or_default() != head {
        return Err("Feature HEAD changed during comparison; refresh".into());
    }
    let (target, branch_entries, branch_limited, branch_error) = match comparison {
        Ok((target, entries, limited)) => (Some(target), entries, limited, None),
        Err(error) => (None, vec![], false, Some(error)),
    };
    let metadata_paths = metadata_paths(&root, &branch, target.as_ref())?;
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
    let file = relative(reader, &root, &entry.path)?;
    let old = entry.old_path.as_deref().unwrap_or(&entry.path);
    relative(reader, &root, old)?;
    let valid_sha = |value: &str| {
        (value.len() == 40 || value.len() == 64) && value.bytes().all(|c| c.is_ascii_hexdigit())
    };
    if !comparison.head.is_empty() && !valid_sha(&comparison.head) {
        return Err("Invalid feature commit identity".into());
    }
    if sha(&root, "HEAD").unwrap_or_default() != comparison.head
        || text(&root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).unwrap_or_default()
            != comparison.branch
    {
        return Err("Feature HEAD/branch changed; refresh comparison".into());
    }
    if let Some(target) = &comparison.target {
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
        let (entries, _) = local_entries(&root)?;
        if !entries.contains(entry) {
            return Err("Local comparison changed; refresh".into());
        }
        Some(index_stamp(&root)?)
    } else {
        None
    };
    let result = (|| {
        let (original, modified) = match entry.scope.as_str() {
            "branch" => {
                let target = comparison.target.as_ref().ok_or("Target unavailable")?;
                if sha(&root, &target.reference)? != target.sha
                    || text(&root, &["merge-base", &comparison.head, &target.sha])?
                        != target.merge_base
                {
                    return Err("Target identity changed; refresh comparison".into());
                }
                // Cache is bytes only. Admission and revision checks above always run.
                let key = serde_json::to_string(&(
                    comparison.root.as_str(),
                    &comparison.head,
                    target,
                    entry,
                ))
                .map_err(|e| e.to_string())?;
                let cache = CONTENT.get_or_init(|| Mutex::new(VecDeque::new()));
                if let Some((_, content)) = cache
                    .lock()
                    .map_err(|e| e.to_string())?
                    .iter()
                    .find(|(k, _)| k == &key)
                {
                    return Ok(content.clone());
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
                entries.push_back((key, content.clone()));
                while entries.len() > 8 {
                    entries.pop_front();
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
        || sha(&root, "HEAD").unwrap_or_default() != comparison.head
        || stamp.is_some_and(|before| index_stamp(&root).ok().as_ref() != Some(&before))
    {
        return Err("Git identity changed during content read; refresh".into());
    }
    // A failed content read is not empty content, including binary or huge blobs.
    Ok(result.unwrap_or_else(|error: String| ComparisonContent {
        original: None,
        modified: None,
        notice: Some(error),
    }))
}
fn index_stamp(root: &Path) -> Result<String, String> {
    let path = text(root, &["rev-parse", "--git-path", "index"])?;
    let path = if Path::new(&path).is_absolute() {
        PathBuf::from(path)
    } else {
        root.join(path)
    };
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
    Ok(ComparisonContent {
        original: Some(git_text_content(original)?),
        modified: Some(git_text_content(modified)?),
        notice: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(root: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(args)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_AUTHOR_NAME", "Fixture")
            .env("GIT_AUTHOR_EMAIL", "fixture@example.invalid")
            .env("GIT_COMMITTER_NAME", "Fixture")
            .env("GIT_COMMITTER_EMAIL", "fixture@example.invalid")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }
    fn fixture() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        run(root, &["init", "-b", "main"]);
        std::fs::write(root.join("file.txt"), "base\n").unwrap();
        run(root, &["add", "."]);
        run(root, &["commit", "-m", "base"]);
        run(
            root,
            &[
                "remote",
                "add",
                "origin",
                "https://github.com/fixture/comparison.git",
            ],
        );
        run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
        run(root, &["checkout", "-b", "feature"]);
        std::fs::write(root.join("committed.txt"), "feature\n").unwrap();
        run(root, &["add", "."]);
        run(root, &["commit", "-m", "feature"]);
        seed(root, Ok(None));
        dir
    }
    fn seed(root: &Path, fact: Result<Option<(String, String, String)>, String>) {
        seed_outcome(root, fact.map(ProviderTarget::Published));
    }
    fn seed_outcome(root: &Path, fact: Result<ProviderTarget, String>) {
        let key = format!(
            "{}:fixture/comparison:feature:{}",
            root.canonicalize().unwrap().display(),
            run(root, &["rev-parse", "HEAD"])
        );
        let mut cache = TARGETS
            .get_or_init(|| Mutex::new(VecDeque::new()))
            .lock()
            .unwrap();
        cache.retain(|(previous, _)| previous != &key);
        cache.push_back((key, fact));
    }
    fn reader(root: &Path) -> NativeDiff<'_> {
        NativeDiff {
            workspace: root,
            worktrees: None,
        }
    }
    fn snapshot(root: &Path) -> (String, String, Vec<u8>, Vec<u8>) {
        (
            run(root, &["show-ref"]),
            run(root, &["rev-parse", "HEAD"]),
            std::fs::read(root.join(".git/index")).unwrap(),
            std::fs::read(root.join("file.txt")).unwrap(),
        )
    }
    #[test]
    fn unpublished_local_base_is_not_no_pr_and_keeps_metadata_and_nonmutation_bounds() {
        let dir = fixture();
        let root = dir.path();
        let reader = reader(root);
        run(root, &["reset", "--hard", "origin/main"]);
        std::fs::write(root.join("file.txt"), "local edit\n").unwrap();
        let absent = || {
            bind_provider(
                br#"{"data":{"repository":{"ref":null}}}"#,
                "fixture/comparison",
                "feature",
                &run(root, &["rev-parse", "HEAD"]),
            )
        };
        seed_outcome(root, absent());
        let before = snapshot(root);
        let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert!(comparison.branch_entries.is_empty());
        assert_eq!(comparison.local_entries.len(), 1);
        let target = comparison.target.unwrap();
        assert_eq!(target.source, "Recorded base · unpublished branch");
        assert!(!target.confirmed);
        assert!(comparison.metadata_paths.contains(
            &root
                .canonicalize()
                .unwrap()
                .join(".git/index")
                .display()
                .to_string()
        ));
        assert_eq!(before, snapshot(root));
        run(root, &["add", "."]);
        run(root, &["commit", "-m", "local implementation"]);
        seed_outcome(root, absent());
        let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert_eq!(comparison.branch_entries.len(), 1);
        run(
            root,
            &[
                "remote",
                "add",
                "duplicate",
                "https://github.com/fixture/comparison.git",
            ],
        );
        run(root, &["update-ref", "refs/remotes/duplicate/main", "HEAD"]);
        assert!(observe(&reader, root.to_str().unwrap(), "main", false)
            .unwrap()
            .branch_error
            .unwrap()
            .contains("ambiguous"));
    }
    #[test]
    fn comparison_topology_staging_cache_and_nonmutation_story() {
        let dir = fixture();
        let root = dir.path();
        let reader = reader(root);
        run(root, &["checkout", "main"]);
        std::fs::write(root.join("target-only.txt"), "target\n").unwrap();
        run(root, &["add", "."]);
        run(root, &["commit", "-m", "target only"]);
        run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
        run(root, &["checkout", "feature"]);
        let before = snapshot(root);
        let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert!(comparison.branch_error.is_none());
        assert_eq!(comparison.branch_entries.len(), 1);
        assert_eq!(comparison.branch_entries[0].path, "committed.txt");
        assert!(comparison.local_entries.is_empty());
        let first = content(&reader, &comparison, &comparison.branch_entries[0]).unwrap();
        assert_eq!(first.original.as_deref(), Some(""));
        assert_eq!(first.modified.as_deref(), Some("feature\n"));
        let reused = content(&reader, &comparison, &comparison.branch_entries[0]).unwrap();
        assert_eq!(first.modified, reused.modified);
        assert_eq!(before, snapshot(root));
        std::fs::write(root.join("file.txt"), "staged\n").unwrap();
        run(root, &["add", "file.txt"]);
        std::fs::write(root.join("file.txt"), "base\n").unwrap();
        std::fs::write(root.join("new file.txt"), "new\n").unwrap();
        let before = snapshot(root);
        let local = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert_eq!(local.local_entries.len(), 3);
        let staged = local
            .local_entries
            .iter()
            .find(|e| e.scope == "staged")
            .unwrap();
        let unstaged = local
            .local_entries
            .iter()
            .find(|e| e.scope == "unstaged")
            .unwrap();
        let result = content(&reader, &local, staged).unwrap();
        assert_eq!(result.original.as_deref(), Some("base\n"));
        assert_eq!(result.modified.as_deref(), Some("staged\n"));
        let result = content(&reader, &local, unstaged).unwrap();
        assert_eq!(result.original.as_deref(), Some("staged\n"));
        assert_eq!(result.modified.as_deref(), Some("base\n"));
        assert_eq!(before, snapshot(root));
        run(root, &["restore", "--staged", "file.txt"]);
        run(root, &["merge", "origin/main", "--no-edit"]);
        seed(root, Ok(None));
        let merged = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert_ne!(comparison.head, merged.head);
        assert_eq!(merged.branch_entries.len(), 1);
        assert!(content(&reader, &comparison, &comparison.branch_entries[0]).is_err());
    }
    #[test]
    fn rename_binary_limits_rebase_and_unrelated_history() {
        let dir = fixture();
        let root = dir.path();
        let reader = reader(root);
        let original_head = run(root, &["rev-parse", "HEAD"]);
        run(root, &["checkout", "main"]);
        std::fs::write(root.join("target-only.txt"), "target").unwrap();
        run(root, &["add", "."]);
        run(root, &["commit", "-m", "advance target"]);
        run(root, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
        run(root, &["checkout", "feature"]);
        run(root, &["rebase", "origin/main"]);
        assert_ne!(original_head, run(root, &["rev-parse", "HEAD"]));
        run(root, &["mv", "file.txt", "renamed.txt"]);
        std::fs::write(root.join("binary.dat"), b"a\0b").unwrap();
        std::fs::write(root.join("large.txt"), vec![b'x'; BYTE_LIMIT + 1]).unwrap();
        run(root, &["add", "."]);
        run(root, &["commit", "-m", "rename and binary"]);
        seed(root, Ok(None));
        let comparison = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert!(!comparison
            .branch_entries
            .iter()
            .any(|e| e.path == "target-only.txt"));
        let rename = comparison
            .branch_entries
            .iter()
            .find(|e| e.path == "renamed.txt")
            .unwrap();
        assert_eq!(rename.old_path.as_deref(), Some("file.txt"));
        let rendered = content(&reader, &comparison, rename).unwrap();
        assert_eq!(rendered.original, rendered.modified);
        for path in ["binary.dat", "large.txt"] {
            let entry = comparison
                .branch_entries
                .iter()
                .find(|e| e.path == path)
                .unwrap();
            let rendered = content(&reader, &comparison, entry).unwrap();
            assert!(rendered.notice.is_some());
            assert!(rendered.modified.is_none());
        }
        run(root, &["checkout", "--orphan", "unrelated"]);
        run(root, &["commit", "--allow-empty", "-m", "unrelated root"]);
        run(
            root,
            &["update-ref", "refs/remotes/origin/unrelated", "HEAD"],
        );
        run(root, &["checkout", "feature"]);
        let unavailable = observe(&reader, root.to_str().unwrap(), "unrelated", false).unwrap();
        assert!(unavailable
            .branch_error
            .unwrap()
            .contains("Merge-base unavailable"));
        let escape = ComparisonEntry {
            path: "../escape".into(),
            ..rename.clone()
        };
        assert!(content(&reader, &comparison, &escape).is_err());
    }
    #[test]
    fn missing_target_detached_unborn_and_admission_remain_honest() {
        let dir = fixture();
        let root = dir.path();
        let reader = reader(root);
        let result = observe(&reader, root.to_str().unwrap(), "missing", false).unwrap();
        assert!(result.target.is_none());
        assert!(result.branch_error.is_some());
        seed(root, Err("Provider unavailable".into()));
        let result = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert!(result
            .branch_error
            .unwrap()
            .contains("Provider unavailable"));
        run(root, &["checkout", "--detach"]);
        let result = observe(&reader, root.to_str().unwrap(), "main", false).unwrap();
        assert!(result.branch_error.unwrap().contains("Detached"));
        let outside = tempfile::tempdir().unwrap();
        assert!(observe(&reader, outside.path().to_str().unwrap(), "main", false).is_err());
        let unborn = tempfile::tempdir().unwrap();
        run(unborn.path(), &["init", "-b", "main"]);
        std::fs::write(unborn.path().join("new.txt"), "new").unwrap();
        let result = observe(
            &self::reader(unborn.path()),
            unborn.path().to_str().unwrap(),
            "main",
            false,
        )
        .unwrap();
        assert!(result.branch_error.is_some());
        assert_eq!(result.local_entries.len(), 1);
    }
}
