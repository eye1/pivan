import os
import subprocess


def run_git_probe(root, *args, env=None, timeout=None, text=False, stdin=None):
    input_args = {"input": stdin} if stdin is not None else {}
    return subprocess.run(
        ["git", "-C", str(root), *args],
        env=env,
        timeout=timeout,
        text=text,
        capture_output=True,
        check=False,
        **input_args,
    )


def _workspace_probe(root, *args, allowed=(0,)):
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env["GIT_OPTIONAL_LOCKS"] = "0"
    try:
        result = run_git_probe(root, "-c", "core.fsmonitor=false", *args, env=env, timeout=10)
    except subprocess.TimeoutExpired as exc:
        raise ValueError(f"workspace Git {args[0]} timed out") from exc
    if result.returncode not in allowed or result.stderr:
        detail = os.fsdecode(result.stderr).strip()[:300]
        raise ValueError(f"workspace Git {args[0]} could not verify storage: {detail or result.returncode}")
    return result


def require_worktree_root(root):
    prefix = _workspace_probe(root, "rev-parse", "--show-prefix").stdout
    if prefix != b"\n":
        raise ValueError(f"selected workspace is not the Git worktree root: {root}")


def require_ignored_untracked(root, path):
    relative = str(path.relative_to(root))
    if _workspace_probe(root, "ls-files", "-z", "--", f":(icase,literal){relative}").stdout:
        raise ValueError(f"tracked destination: {path}")
    if _workspace_probe(root, "check-ignore", "-q", "--no-index", "--", relative, allowed=(0, 1)).returncode:
        raise ValueError(f"destination is not Git-ignored: {path}")
