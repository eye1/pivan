use super::files;
use pivan_domain::git_inspection::normalize_git_hub_remote;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SCAFFOLD: &str = "src-tauri/workspace-scaffold";
const HISTORY_LIMIT: &str = "--max-count=16";

pub(super) fn scaffold_path(path: &str) -> String {
    format!("{SCAFFOLD}/{path}")
}

fn command(root: &Path) -> Command {
    let mut command = Command::new("/usr/bin/git");
    command
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "--no-pager",
            "--no-replace-objects",
            "--literal-pathspecs",
            "-c",
            "core.fsmonitor=false",
        ])
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command
}

fn run(command: &mut Command, limit: usize, deadline: Instant, expected: i32) -> Option<Vec<u8>> {
    if Instant::now() >= deadline {
        return None;
    }
    let mut child = command.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take((limit + 1) as u64).read_to_end(&mut bytes);
        drop(sender.send(result.ok().filter(|_| bytes.len() <= limit).map(|_| bytes)));
    });
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return (status.code() == Some(expected))
                    .then(|| {
                        receiver
                            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                            .ok()
                            .flatten()
                    })
                    .flatten();
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => {
                drop(crate::child_process::reap(
                    &mut child,
                    true,
                    "template-history",
                ));
                return None;
            }
        }
    }
}

fn hex_id(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Checkout {
    pub(super) root: PathBuf,
    pub(super) head: String,
    pub(super) origin: Option<String>,
    pub(super) identity: (u64, u64),
}

pub(super) struct Revision {
    pub(super) commit: String,
    pub(super) bytes: Vec<u8>,
}

pub(super) struct History {
    deadline: Instant,
}

impl History {
    pub(super) fn new() -> Self {
        Self {
            deadline: Instant::now() + Duration::from_secs(8),
        }
    }

    fn bytes(&self, root: &Path, args: &[&str], limit: usize) -> Option<Vec<u8>> {
        run(command(root).args(args), limit, self.deadline, 0)
    }

    fn text(&self, root: &Path, args: &[&str]) -> Option<String> {
        let mut output = String::from_utf8(self.bytes(root, args, 4096)?).ok()?;
        if output.ends_with('\n') {
            output.pop();
        }
        Some(output)
    }

    pub(super) fn checkout(&self, root: &Path, source: bool) -> Option<Checkout> {
        let directory = files::root(root).ok()?;
        let identity = files::identity(&directory).ok()?;
        let top = self.text(root, &["rev-parse", "--show-toplevel"])?;
        if Path::new(&top) != root {
            return None;
        }
        let head = self.text(root, &["rev-parse", "--verify", "HEAD^{commit}"])?;
        if !hex_id(&head) {
            return None;
        }
        let origin = if source {
            let raw = self.text(
                root,
                &[
                    "config",
                    "--local",
                    "--no-includes",
                    "--get-all",
                    "remote.origin.url",
                ],
            )?;
            let remote = github_repo(&raw)?;
            if !remote.rsplit_once('/')?.1.eq_ignore_ascii_case("pivan") {
                let upstream = self.text(
                    root,
                    &[
                        "config",
                        "--local",
                        "--no-includes",
                        "--get-all",
                        "remote.upstream.url",
                    ],
                )?;
                if !github_repo(&upstream)?.eq_ignore_ascii_case("https://github.com/eye1/pivan") {
                    return None;
                }
            }
            Some(remote)
        } else {
            None
        };
        Some(Checkout {
            root: root.to_owned(),
            head,
            origin,
            identity,
        })
    }

    fn tree_blob(&self, repo: &Checkout, commit: &str, path: &str) -> Option<String> {
        let row = self.text(&repo.root, &["ls-tree", commit, "--", path])?;
        let (entry, name) = row.split_once('\t')?;
        let id = entry.strip_prefix("100644 blob ")?;
        (name == path && hex_id(id)).then(|| id.to_owned())
    }

    fn blob(&self, repo: &Checkout, id: &str) -> Option<Vec<u8>> {
        self.bytes(&repo.root, &["cat-file", "blob", id], files::LIMIT)
    }

    fn verified_blob(
        &self,
        repo: &Checkout,
        path: &str,
        worktree: &[u8],
    ) -> Option<(String, Vec<u8>)> {
        let base = self.tree_blob(repo, &repo.head, path)?;
        let index = self.text(&repo.root, &["ls-files", "--stage", "--", path])?;
        if index != format!("100644 {base} 0\t{path}") {
            return None;
        }
        let head = self.blob(repo, &base)?;
        (head == worktree).then_some((base, head))
    }

    pub(super) fn matches(&self, repo: &Checkout, path: &str, worktree: &[u8]) -> bool {
        self.verified_blob(repo, path, worktree).is_some()
    }

    pub(super) fn revisions(
        &self,
        repo: &Checkout,
        path: &str,
        worktree: &[u8],
    ) -> Option<Vec<Revision>> {
        let (base, head) = self.verified_blob(repo, path, worktree)?;
        let commits = self.text(
            &repo.root,
            &[
                "log",
                "--first-parent",
                "--format=%H",
                HISTORY_LIMIT,
                &repo.head,
                "--",
                path,
            ],
        )?;
        let mut revisions = vec![Revision {
            commit: repo.head.clone(),
            bytes: head,
        }];
        let mut previous = base;
        for commit in commits.lines() {
            if !hex_id(commit) {
                return None;
            }
            let Some(blob) = self.tree_blob(repo, commit, path) else {
                break;
            };
            if blob != previous {
                revisions.push(Revision {
                    commit: commit.to_owned(),
                    bytes: self.blob(repo, &blob)?,
                });
                previous = blob;
            }
        }
        Some(revisions)
    }
}

fn github_repo(remote: &str) -> Option<String> {
    let normalized = normalize_git_hub_remote(remote)?;
    let slug = normalized.strip_prefix("https://github.com/")?;
    let (owner, repo) = slug.split_once('/')?;
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    (valid(owner) && valid(repo) && remote.trim() == remote).then_some(normalized)
}

pub(super) fn patch(path: &str, before: &[u8], after: &[u8]) -> Result<String, String> {
    let staging = tempfile::tempdir().map_err(|error| error.to_string())?;
    let relative = scaffold_path(path);
    let a = format!("a/{relative}");
    let b = format!("b/{relative}");
    for (name, bytes) in [(&a, before), (&b, after)] {
        let target = staging.path().join(name);
        std::fs::create_dir_all(target.parent().ok_or("Missing staged patch parent")?)
            .and_then(|_| std::fs::File::create_new(target)?.write_all(bytes))
            .map_err(|error| format!("Could not prepare patch inputs: {error}"))?;
    }
    let mut cmd = command(staging.path());
    cmd.env(
        "GIT_CEILING_DIRECTORIES",
        staging.path().parent().ok_or("Missing temporary parent")?,
    )
    .args([
        "diff",
        "--no-index",
        "--no-prefix",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--binary",
        "--",
        &a,
        &b,
    ]);
    let bytes = run(
        &mut cmd,
        4 * files::LIMIT,
        Instant::now() + Duration::from_secs(3),
        1,
    )
    .ok_or("Git could not produce a bounded local scaffold patch")?;
    String::from_utf8(bytes).map_err(|error| {
        format!(
            "The resulting patch cannot be copied: {}",
            error.utf8_error()
        )
    })
}
