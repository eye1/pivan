from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from atomic_write import write_atomic
from change_size_rules import (
    MAX_RULES_BYTES, RULES_PATH, RULES_SCHEMA, MeasureError, PatchTally, Rules, aggregate,
    apply_script_output, default_rules, parse_raw, parse_rules_file,
    COMMENT_MARKER as COMMENT_MARKER,
    format_character_delta as format_character_delta,
    render_markdown as render_markdown,

)

MAX_PATCH_BYTES = 64 * 1024 * 1024
MAX_FILES = 20000
SCRIPT_TIMEOUT_SECONDS = 20
GIT_TIMEOUT_SECONDS = 120

EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"


def git_env(home: str, git_dir: str | None = None) -> dict[str, str]:
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": home, "LC_ALL": "C",
           "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0", "GIT_ATTR_SOURCE": EMPTY_TREE}
    if git_dir:
        env["GIT_DIR"] = git_dir
    return env


GIT_CONFIG_OVERRIDES = ("core.autocrlf=false", "core.safecrlf=false", "core.quotepath=off",
                        "core.attributesFile=" + os.devnull, "diff.external=", "diff.noprefix=false",
                        "diff.mnemonicPrefix=false", "diff.algorithm=myers", "diff.renames=true",
                        "diff.renameLimit=2000", "diff.ignoreSubmodules=none", "diff.context=0",
                        "diff.interHunkContext=0", "diff.indentHeuristic=true")


def git_command(repo: Path, *args: str) -> list[str]:
    command = ["git", "-C", str(repo)]
    for override in GIT_CONFIG_OVERRIDES:
        command += ["-c", override]
    return command + list(args)


def run_git(repo: Path, args: list[str], env: dict[str, str], *, binary: bool = False, check: bool = True):
    try:
        result = subprocess.run(git_command(repo, *args), env=env, capture_output=True, check=False,
                                timeout=GIT_TIMEOUT_SECONDS, text=not binary)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise MeasureError(f"git {args[0]} unavailable or timed out: {exc}") from exc
    if check and result.returncode:
        detail = result.stderr if isinstance(result.stderr, str) else result.stderr.decode("utf-8", "replace")
        raise MeasureError(f"git {args[0]} failed: {detail.strip()[:300]}")
    return result


def resolve_commit(repo: Path, rev: str, env: dict[str, str]) -> str:
    return run_git(repo, ["rev-parse", "--verify", "--quiet", rev + "^{commit}"], env).stdout.strip()


def read_blob(repo: Path, treeish: str, path: str, env: dict[str, str], limit: int) -> bytes | None:
    spec = f"{treeish}:{path}"
    probe = run_git(repo, ["cat-file", "-e", spec], env, check=False)
    if probe.returncode:
        return None
    size = int(run_git(repo, ["cat-file", "-s", spec], env).stdout.strip())
    if size > limit:
        raise MeasureError(f"{path} exceeds {limit} bytes")
    return run_git(repo, ["cat-file", "blob", spec], env, binary=True).stdout


def load_rules(repo: Path, head_tree: str, label: str, env: dict[str, str]) -> Rules:
    try:
        raw = read_blob(repo, head_tree, RULES_PATH, env, MAX_RULES_BYTES)
    except MeasureError as exc:
        return default_rules(str(exc))
    if raw is None:
        return default_rules()
    source, version = f"repo@{label}:{RULES_PATH}", f"{RULES_SCHEMA}"
    try:
        rules, exclude, script = parse_rules_file(raw)
    except MeasureError as exc:
        return default_rules(f"{RULES_PATH}: {exc}")
    return Rules(source, version, rules, exclude, script, {"used": False, "reason": None})


def run_rules_script(repo: Path, rules: Rules, base: str, head_tree: str, label: str, paths: list[str],
                     env: dict[str, str]) -> str | None:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-") as tmp:
        checkout = Path(tmp) / "tree"
        checkout.mkdir()
        try:
            archive = subprocess.run(git_command(repo, "archive", "--format=tar", head_tree), env=env,
                                     capture_output=True, timeout=GIT_TIMEOUT_SECONDS, check=False)
            if archive.returncode:
                return "rules script: could not extract the head tree"
            subprocess.run(["tar", "-x", "-C", str(checkout)], input=archive.stdout, check=True,
                           capture_output=True, timeout=GIT_TIMEOUT_SECONDS)
            script = checkout / rules.script
            if not script.is_file() or script.is_symlink():
                return "rules script: file missing or not a regular file"
            interpreter = [sys.executable, "-I"] if script.suffix == ".py" else ["/bin/bash"]
            command = interpreter + [str(script), base, label]
            sandbox = shutil.which("sandbox-exec")
            if sandbox:
                command = [sandbox, "-p", "(version 1)(allow default)(deny network*)"] + command
            clean = {"PATH": "/usr/bin:/bin", "HOME": tmp, "LC_ALL": "C"}
            done = subprocess.run(command, cwd=checkout, env=clean, capture_output=True,
                                  timeout=SCRIPT_TIMEOUT_SECONDS, check=False)
        except subprocess.TimeoutExpired:
            return "rules script: timed out"
        except (OSError, subprocess.SubprocessError) as exc:
            return f"rules script: could not run ({exc.__class__.__name__})"
    if done.returncode:
        return f"rules script: exited with status {done.returncode}"
    return apply_script_output(rules, paths, done.stdout)


def read_patch(repo: Path, args: list[str], env: dict[str, str], files: list[dict], *, listed_all: bool) -> bool:
    proc = subprocess.Popen(git_command(repo, *args), env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)
    truncated, total = False, 0
    tally = PatchTally(files)
    try:
        for raw_line in proc.stdout:
            total += len(raw_line)
            if total > MAX_PATCH_BYTES:
                truncated = True
                break
            tally.accept(raw_line)
    finally:
        proc.stdout.close()
        if truncated:
            proc.kill()
        if proc.wait() not in (0, -9) and not truncated:
            raise MeasureError("git diff patch failed")
    if not truncated and listed_all and tally.index + 1 != len(files):
        raise MeasureError("diff file list and patch disagree")
    return truncated


def measure_trees(repo: Path, base_commit: str, head_tree: str, head_commit: str | None, label: str,
                  env: dict[str, str], *, include_files: bool = False) -> dict:
    diff = ["--no-ext-diff", "--no-textconv", "--no-color", "-M", "-w"]
    raw = run_git(repo, ["diff", "--raw", "-z", *diff, base_commit, head_tree], env, binary=True).stdout
    entries = parse_raw(raw)
    total_entries = len(entries)
    truncated = total_entries > MAX_FILES
    entries = entries[:MAX_FILES]
    rules = load_rules(repo, head_tree, label, env)
    if rules.script and not rules.fallback["used"]:
        reason = run_rules_script(repo, rules, base_commit, head_tree, label, [e["path"] for e in entries], env)
        if reason:
            rules = default_rules(reason)
    files = []
    for entry in entries:
        submodule = "160000" in (entry["oldMode"], entry["newMode"])
        category, language = rules.classify(entry["old"] if entry["kind"] == "D" else entry["path"])
        files.append({**entry, "category": category, "language": language, "binary": submodule,
                      "linesAdded": 0, "linesRemoved": 0, "charsAdded": 0, "charsRemoved": 0})
    if files and read_patch(repo, ["diff", "-U0", *diff, base_commit, head_tree], env, files,
                            listed_all=len(entries) == total_entries):
        truncated = True
    meta = {"baseCommit": base_commit, "mergeCommit": head_commit, "rulesSource": rules.source,
            "rulesVersion": rules.version, "fallback": rules.fallback}
    result = aggregate(files, truncated, meta)
    if include_files:
        result["files"] = files
    return result


def isolated_git_dir(root: str, *object_dirs: Path) -> str:
    git_dir = Path(root) / "iso.git"
    subprocess.run(["git", "init", "-q", "--bare", str(git_dir)], check=True, capture_output=True,
                   env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": root,
                        "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}, timeout=GIT_TIMEOUT_SECONDS)
    (git_dir / "objects" / "info").mkdir(parents=True, exist_ok=True)
    write_atomic(git_dir / "objects" / "info" / "alternates", "".join(f"{path}\n" for path in object_dirs))
    return str(git_dir)


def common_objects(repo: Path) -> Path:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        out = run_git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"], git_env(home)).stdout.strip()
    return Path(out) / "objects"


def measure_commits(repo: Path, base: str, head: str, *, include_files: bool = False) -> dict:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        probe = git_env(home)
        base_commit, head_commit = resolve_commit(repo, base, probe), resolve_commit(repo, head, probe)
        env = git_env(home, isolated_git_dir(home, common_objects(repo)))
        return measure_trees(repo, base_commit, head_commit, head_commit, head_commit[:12], env,
                             include_files=include_files)


def measure_worktree(repo: Path, base_ref: str, *, include_files: bool = False) -> dict:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        probe = git_env(home)
        head = resolve_commit(repo, "HEAD", probe)
        base_commit = run_git(repo, ["merge-base", base_ref, head], probe).stdout.strip()
        objects = common_objects(repo)
        scratch_objects = Path(home) / "objects"
        scratch_objects.mkdir()
        build = {**probe, "GIT_INDEX_FILE": str(Path(home) / "index"),
                 "GIT_OBJECT_DIRECTORY": str(scratch_objects), "GIT_ALTERNATE_OBJECT_DIRECTORIES": str(objects)}
        run_git(repo, ["read-tree", head], build)
        run_git(repo, ["add", "-A"], build)
        tree = run_git(repo, ["write-tree"], build).stdout.strip()
        env = git_env(home, isolated_git_dir(home, objects, scratch_objects))
        return measure_trees(repo, base_commit, tree, None, "worktree", env, include_files=include_files)
