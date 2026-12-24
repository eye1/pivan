from __future__ import annotations

import json
import os
import stat
from pathlib import Path

import pytest
from harness_kit import (
    build_task, build_workspace, cli, git, init_repository, isolated_env, pull_request_record,
    repository_record, saved_ci_record, seeded_remote_checkout, write_kanban, write_raw,
)
from saved_ci_fixtures import router


def catalog_json(*names):
    return json.dumps(router(*names))

ROOT = Path(__file__).resolve().parents[4]
CLI = ROOT / "tools" / "pivan-harness" / "cli.py"


TASK_PATH = "epics/E0005-pivan/T0825-model-proof-task-source-setup"


def workspace(root: Path, *, catalog=None, metadata=None) -> tuple[Path, Path]:
    build_workspace(root, "E0005-pivan", catalog=catalog)
    task = build_task(root / TASK_PATH, status="🟡 In progress", metadata=metadata)
    return root, task


def overlay_legacy_board(task, **fields):
    path = task / "kanban.json"
    write_raw(path, json.dumps({**json.loads(path.read_text()), **fields}) + "\n")


def real_allocator_env(tmp_path, ws):
    return isolated_env({
        "PIVAN_REPOSITORIES_ROOT": str(tmp_path / "repositories"),
        "PIVAN_WORKTREE_ROOT": str(tmp_path / "worktrees"),
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
    }, workspace=ws, drop_prefixes=("GIT_",))


def run_setup(ws: Path, task: Path, env: dict[str, str], *args: str):
    return cli(CLI.parent / "tests/fixtures/fixture_git_cli.py", CLI.parent,
               "--workspace", ws, "task-source-setup", task, *args, cwd=ws, env=env, workspace=ws)


def test_task_source_setup_resolves_repo_creates_alias_and_updates_state(tmp_path: Path):
    sentinel = tmp_path / "must-not-be-created"
    document = router("ai-garmin-connect-trainer")
    document["repositories"][0]["path"] = f"/inert/$(touch {sentinel})"
    ws, task = workspace(tmp_path / "workspace", metadata={"modeType": "Dispatcher-managed", "autonomyLevel": "A3"})
    write_raw(task.parent / "repos.json", json.dumps(document))
    scheduler = {"runState": "running", "stopRequested": True, "futureClock": {"deadline": 42}}
    overlay_legacy_board(task, scheduler=dict(scheduler))
    primary, _ = seeded_remote_checkout(tmp_path / "repositories", "ai-garmin-connect-trainer", seed_source)
    env = real_allocator_env(tmp_path, ws)
    env["PIVAN_WORKTREE_ROOT"] = str(tmp_path / "real worktrees with spaces")
    worktree = tmp_path / "real worktrees with spaces/ai-garmin-connect-trainer/e0005-t0825-model-proof-task-source-setup"

    result = run_setup(ws, task, env)

    assert result.returncode == 0, result.stderr
    assert not (task / 'tmp').exists()
    assert stat.S_IMODE((ws / 'scratch.noindex/E0005/T0825').stat().st_mode) == 0o700
    assert (ws / "scratch.noindex/E0005/T0825" / "source-worktree").resolve(strict=True) == worktree.resolve(strict=True)
    assert (ws / "scratch.noindex/E0005/T0825" / "source-worktrees" / "ai-garmin-connect-trainer").resolve(strict=True) == worktree.resolve(strict=True)
    assert not sentinel.exists()
    assert git(worktree, "rev-parse", "HEAD").stdout == git(primary, "rev-parse", "origin/main").stdout
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert kanban["scheduler"] == scheduler and kanban["autonomyLevel"] == "A3"
    assert kanban["repositories"] == [
        {
            "name": "ai-garmin-connect-trainer",
            "baseBranch": "origin/main",
            "featureBranch": "e0005-t0825-model-proof-task-source-setup",
            "deployTarget": None,
            "pullRequests": [],
        }
    ]
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert "Task source setup" in trace
    assert "Source setup resolved repo ai-garmin-connect-trainer" in trace
    assert f"root scratch default alias {ws}/scratch.noindex/E0005/T0825/source-worktree created alias" in trace
    assert f"named alias {ws}/scratch.noindex/E0005/T0825/source-worktrees/ai-garmin-connect-trainer created alias" in trace


@pytest.fixture
def catalog_parser():
    from source_setup_io import repos_from_catalog
    return repos_from_catalog


@pytest.mark.parametrize("names", [(), ("pivan",), ("pivan", "second")])
def test_catalog_declarations(catalog_parser, tmp_path, names):
    (tmp_path / "repos.json").write_text(catalog_json(*names))
    assert catalog_parser(tmp_path) == list(names)


def test_missing_catalog(catalog_parser, tmp_path):
    assert catalog_parser(tmp_path) == []


@pytest.mark.parametrize("name", ["", " ", ".", "..", "../pivan", "a/b", "a\\b", "$HOME", "-option", "repo..name"])
def test_catalog_unsafe_names_refuse(catalog_parser, tmp_path, name):
    (tmp_path / "repos.json").write_text(catalog_json(name))
    with pytest.raises(ValueError, match="repository catalog"):
        catalog_parser(tmp_path)


@pytest.mark.parametrize("catalog,diagnostic", [
    (catalog_json("pivan", "second"), "source repo is ambiguous in epic repos.json (pivan, second); pass --repo <name>"),
    (catalog_json("../pivan"), "repository catalog"),
    ("{invalid", "repository catalog"),
    (catalog_json(), "could not resolve"),
    (None, "could not resolve"),
])
def test_catalog_refusal_does_not_mutate_state_or_aliases(tmp_path, catalog, diagnostic):
    ws, task = workspace(tmp_path / "workspace", metadata={"autonomyLevel": "A3"})
    if catalog is None:
        (task.parent / "repos.json").unlink()
    else:
        write_raw(task.parent / "repos.json", catalog)
    overlay_legacy_board(task, scheduler={"runId": "retained"})
    scratch = ws / "scratch.noindex/E0005/T0825"
    scratch.mkdir(parents=True)
    target = tmp_path / "retained worktree"
    target.mkdir()
    alias = scratch / "source-worktree"
    alias.symlink_to(target)
    sentinel = scratch / "sentinel"
    sentinel.write_bytes(b"retained")
    before = {p: (p.read_bytes(), preserved_entry_metadata(p)) for p in task.iterdir()}
    alias_before = preserved_entry_metadata(alias)
    scratch_before = sorted(scratch.iterdir())
    env = real_allocator_env(tmp_path, ws)
    result = run_setup(ws, task, env)
    assert result.returncode == 1
    assert diagnostic in result.stderr
    assert not (tmp_path / "worktrees").exists()
    assert {p: (p.read_bytes(), preserved_entry_metadata(p)) for p in task.iterdir()} == before
    assert preserved_entry_metadata(alias) == alias_before and alias.readlink() == target
    assert sorted(scratch.iterdir()) == scratch_before and sentinel.read_bytes() == b"retained"


def preserved_entry_metadata(path: Path):
    status = path.lstat()
    fields = (
        "st_dev", "st_ino", "st_mode", "st_nlink", "st_uid", "st_gid",
        "st_size", "st_mtime_ns", "st_ctime_ns",
    )
    return tuple(getattr(status, field) for field in fields)


@pytest.mark.parametrize("mode", [0o755, 0o700])
def test_task_source_setup_is_idempotent_for_existing_alias_and_preserves_prs(tmp_path: Path, mode):
    pr = pull_request_record("https://github.com/eye1/pivan/pull/7", state="OPEN")
    ws, task = workspace(tmp_path / "workspace", catalog=router("pivan"), metadata={"repositories": [
        repository_record("pivan", base="old", feature="custom-branch", deploy="local", pull_requests=[pr]),
    ]})
    primary, _ = seeded_remote_checkout(tmp_path / "repositories", "pivan", seed_source)
    git(primary, "branch", "custom-branch")
    git(primary, "switch", "-c", "dev")
    git(primary, "push", "-u", "origin", "dev")
    env = real_allocator_env(tmp_path, ws)
    allocated = run_setup(ws, task, env, "--branch", "custom-branch", "--base", "origin/dev")
    assert allocated.returncode == 0, allocated.stderr
    scratch = ws / "scratch.noindex/E0005/T0825"
    worktree = tmp_path / "worktrees/pivan/custom-branch"
    scratch.chmod(mode)
    sentinel = scratch / "sentinel"
    sentinel.write_bytes(b"retained")
    alias = scratch / "source-worktree"
    os.utime(alias, ns=(1_000_000_000, alias.lstat().st_mtime_ns), follow_symlinks=False)
    before = scratch.stat(), preserved_entry_metadata(sentinel), preserved_entry_metadata(alias)

    result = run_setup(ws, task, env, "--branch", "custom-branch", "--base", "origin/dev")

    assert result.returncode == 0, result.stderr
    assert stat.S_IMODE(scratch.stat().st_mode) == mode
    assert scratch.stat().st_ino == before[0].st_ino
    assert preserved_entry_metadata(sentinel) == before[1] and sentinel.read_bytes() == b"retained"
    assert preserved_entry_metadata(alias) == before[2]
    assert alias.readlink() == worktree
    named = scratch / "source-worktrees/pivan"
    os.utime(named, ns=(1_000_000_000, named.lstat().st_mtime_ns), follow_symlinks=False)
    named_before = preserved_entry_metadata(named)
    again = run_setup(ws, task, env, "--branch", "custom-branch", "--base", "origin/dev")
    assert again.returncode == 0, again.stderr
    assert preserved_entry_metadata(named) == named_before
    assert named.readlink() == worktree
    assert preserved_entry_metadata(alias) == before[2]
    assert preserved_entry_metadata(sentinel) == before[1] and sentinel.read_bytes() == b"retained"
    assert stat.S_IMODE(scratch.stat().st_mode) == mode
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert kanban["repositories"][0]["deployTarget"] == "local"
    assert kanban["repositories"][0]["pullRequests"][0]["number"] == 7
    assert kanban["repositories"][0]["baseBranch"] == "origin/dev"
    assert kanban["repositories"][0]["featureBranch"] == "custom-branch"
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert f"root scratch default alias {ws}/scratch.noindex/E0005/T0825/source-worktree reused existing alias" in trace
    assert f"named alias {ws}/scratch.noindex/E0005/T0825/source-worktrees/pivan created alias" in trace


def test_task_source_setup_adds_named_alias_without_repointing_existing_default_alias(tmp_path: Path):
    ws, task = workspace(tmp_path / "workspace", catalog=router("pivan", "workspace-source"), metadata={
        "repositories": [repository_record("pivan", base="origin/main", feature="pivan-branch")],
    })
    primary, _ = seeded_remote_checkout(tmp_path / "repositories", "pivan", seed_source)
    git(primary, "branch", "pivan-branch")
    env = real_allocator_env(tmp_path, ws)
    first = run_setup(ws, task, env, "--repo", "pivan")
    assert first.returncode == 0, first.stderr
    first_worktree = tmp_path / "worktrees/pivan/pivan-branch"
    second_primary, _ = seeded_remote_checkout(tmp_path / "alternate", "pivan-workspace", seed_source)
    second_worktree = tmp_path / "worktrees/pivan-workspace/e0005-t0825-model-proof-task-source-setup"

    result = run_setup(ws, task, env, "--repo", "pivan-workspace", "--repo-path", str(second_primary))

    assert result.returncode == 0, result.stderr
    assert (ws / "scratch.noindex/E0005/T0825" / "source-worktree").resolve(strict=True) == first_worktree.resolve(strict=True)
    assert (ws / "scratch.noindex/E0005/T0825" / "source-worktrees" / "pivan-workspace").resolve(strict=True) == second_worktree.resolve(strict=True)
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert [repository["name"] for repository in kanban["repositories"]] == ["pivan", "pivan-workspace"]
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert "source-worktree left existing alias for another repo" in trace
    assert f"named alias {ws}/scratch.noindex/E0005/T0825/source-worktrees/pivan-workspace created alias" in trace


@pytest.mark.parametrize("catalog", ["unsupported catalog format\n", None,
    catalog_json("pivan", "decoy")])
def test_explicit_primary_allocates_from_requested_origin_and_preserves_controls(tmp_path, catalog):
    ws, task = workspace(tmp_path / "workspace", metadata={"autonomyLevel": "A3"})
    if catalog is None:
        (task.parent / "repos.json").unlink()
    else:
        write_raw(task.parent / "repos.json", catalog)
    primary, _ = seeded_remote_checkout(tmp_path / "explicit", "authorized primary's (雪) checkout", seed_source)
    git(primary, "branch", "task/explicit")
    git(primary, "switch", "-c", "dev")
    git(primary, "push", "-u", "origin", "dev")
    scratch = ws / "scratch.noindex/E0005/T0825"
    overlay_legacy_board(task, hitlGates={"reviewPr": True}, scheduler={"runId": "retained"},
                         transitions=[{"reason": "retained"}], repositories=[repository_record(
                             "selected", base="old", feature="task/explicit", deploy="local",
                             pull_requests=[pull_request_record("https://github.com/eye1/pivan/pull/7", state="OPEN")],
                         )])
    before = json.loads((task / "kanban.json").read_text())
    env = real_allocator_env(tmp_path, ws)
    result = run_setup(ws, task, env, "--repo", "selected.git", "--repo-path", str(primary),
                       "--branch", "task/explicit", "--base", "origin/dev")
    assert result.returncode == 0, result.stderr
    worktree = (scratch / "source-worktrees/selected").resolve(strict=True)
    assert (scratch / "source-worktree").resolve(strict=True) == worktree
    assert git(worktree, "rev-parse", "--path-format=absolute", "--git-common-dir").stdout.strip() == str(primary / ".git")
    assert git(worktree, "branch", "--show-current").stdout.strip() == "task/explicit"
    after = json.loads((task / "kanban.json").read_text())
    for key in ("autonomyLevel", "hitlGates", "scheduler", "transitions"):
        assert after[key] == before[key]
    assert after["repositories"] == [{**before["repositories"][0],
                                      "baseBranch": "origin/dev", "featureBranch": "task/explicit"}]
    assert str(primary) in (task / "trace.md").read_text()


@pytest.mark.parametrize("args,diagnostic", [
    (["--repo-path", "/absolute/primary"], "--repo-path requires explicit --repo"),
    (["--repo", "", "--repo-path", "/absolute/primary"], "--repo-path requires explicit --repo"),
    (["--repo", "   ", "--repo-path", "/absolute/primary"], "--repo-path requires explicit --repo"),
    (["--repo", ".git", "--repo-path", "/absolute/primary"], "--repo must be nonempty"),
    (["--repo", "pivan", "--repo-path", ""], "--repo-path must be a nonempty absolute path"),
    (["--repo", "pivan", "--repo-path", "relative/primary"], "--repo-path must be a nonempty absolute path"),
])
def test_explicit_primary_invalid_arguments_preserve_metadata_and_aliases(tmp_path, args, diagnostic):
    ws, task = workspace(tmp_path / "workspace", catalog=router("pivan"))
    before = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()
    env = real_allocator_env(tmp_path, ws)
    result = run_setup(ws, task, env, *args)
    assert result.returncode != 0
    assert diagnostic in result.stderr
    assert not (ws / "scratch.noindex/E0005/T0825/source-worktree").exists()
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()) == before


def test_explicit_primary_conflicting_named_alias_is_not_repointed(tmp_path):
    ws, task = workspace(tmp_path / "workspace")
    write_raw(task.parent / "repos.json", "")
    foreign, _ = seeded_remote_checkout(tmp_path / "foreign", "primary", seed_source)
    primary, _ = seeded_remote_checkout(tmp_path / "selected", "primary", seed_source)
    first = tmp_path / "original worktree"
    git(foreign, "worktree", "add", "-b", "foreign", first)
    aliases = ws / "scratch.noindex/E0005/T0825/source-worktrees"
    aliases.mkdir(parents=True)
    (aliases / "selected").symlink_to(first, target_is_directory=True)
    before = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()
    env = real_allocator_env(tmp_path, ws)
    result = run_setup(ws, task, env, "--repo", "selected", "--repo-path", str(primary))
    assert result.returncode != 0
    assert "source alias repository identity conflicts with selected primary" in result.stderr
    assert not (tmp_path / "worktrees").exists()
    assert (aliases / "selected").resolve() == first
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()) == before


@pytest.mark.parametrize("setup_state,warning_target", [
    ("exact-no", None),
    ("exact-yes", None),
    ("wrong-repo", "actual/source@release/v1"),
    ("wrong-base", "actual/source@release/v1"),
    ("invalid", "actual/source@release/v1"),
    ("missing", "actual/source@release/v1"),
    ("dirty", "actual/source@release/v1"),
    ("unresolved", "logical@release/v1"),
])
def test_operator_wording(tmp_path, setup_state, warning_target):
    repository, base = "actual/source", "release/v1"
    record = saved_ci_record(repository="other/source" if setup_state == "wrong-repo" else repository,
                             base="main" if setup_state == "wrong-base" else base,
                             hosted=setup_state == "exact-yes")
    ws, task = workspace(tmp_path / "workspace", catalog=router("decoy", ci_expectations=[record]))
    catalog = task.parent / "repos.json"
    if setup_state == "invalid":
        write_raw(catalog, "{invalid\n")
    elif setup_state == "missing":
        catalog.unlink()
    init_repository(ws, name="Fixture", email="fixture@example.invalid")
    git(ws, "add", ".")
    git(ws, "commit", "-m", "Reviewed fixture")
    if setup_state == "dirty":
        write_raw(catalog, catalog.read_text() + "\n")
    before = catalog.read_bytes() if catalog.exists() else None
    worktree = tmp_path / "selected-worktree"
    init_repository(worktree)
    remote = ("https://fake-token@github.com/Actual/Source.git" if setup_state == "unresolved"
              else "https://github.com/Actual/Source.git")
    git(worktree, "remote", "add", "origin", remote)
    from source_setup import warn_if_ci_setup_missing
    warnings = []
    warn_if_ci_setup_missing(task, ws, "logical", worktree, "origin/" + base, warnings.append)
    output = "\n".join(warnings)

    assert (catalog.read_bytes() if catalog.exists() else None) == before
    assert remote not in output
    if warning_target is None:
        assert warnings == []
    else:
        discovery_repo = "OWNER/REPO" if setup_state == "unresolved" else repository
        assert warning_target in output and str(catalog) in output
        assert f"pivan-harness task-ci-wait --discover-setup --repository {discovery_repo} --base {base}" in output
        if setup_state == "unresolved":
            assert "identify the GitHub owner/name" in output and "fake-token" not in output


def seed_selected_workspace(ws):
    _, task = workspace(ws, metadata={"modeType": "Dispatcher-managed", "autonomyLevel": "A3"})
    write_raw(task.parent / "repos.json", "unsupported catalog\n")
    write_raw(ws / ".gitignore", "scratch.noindex/\n.pivan/\n")
    write_raw(ws / "source.txt", "selected primary source\n")


@pytest.mark.parametrize("decoy,initial_branch", [
    pytest.param(True, None, id="default-decoy"),
    pytest.param(False, "t0825-old-source", id="legacy-no-clone"),
    pytest.param(True, "custom/no-task-token", id="custom-decoy"),
])
def test_real_explicit_selected_workspace_primary_success_reuse_and_refusals(tmp_path, decoy, initial_branch):
    ws, origin = seeded_remote_checkout(tmp_path, "selected workspace's (雪)", seed_selected_workspace)
    task = ws / TASK_PATH
    env = real_allocator_env(tmp_path, ws)
    if decoy:
        clone = tmp_path / "repositories/selected"
        clone.parent.mkdir()
        git(ws, "clone", origin, clone, env=env)
        (clone / "source.txt").write_text("decoy must not be selected\n")
    dirty = ws / "unrelated.bin"
    dirty.write_bytes(b"preserved\0\xff")
    before = (ws / ".git/index").read_bytes(), git(ws, "rev-parse", "HEAD", env=env).stdout
    args = ("--repo", "selected", "--repo-path", str(ws))
    expected_branch = initial_branch or "e0005-" + task.name.lower()
    for iteration in range(2):
        choice = ("--branch", initial_branch, "--base", "main") if iteration == 0 and initial_branch else ()
        result = run_setup(ws, task, env, *args, *choice)
        assert result.returncode == 0, result.stderr
        alias = ws / "scratch.noindex/E0005/T0825/source-worktrees/selected"
        assert alias.is_symlink()
        assert (ws / "scratch.noindex/E0005/T0825/source-worktree").resolve() == alias.resolve()
        assert (alias / "source.txt").read_text() == "selected primary source\n"
        assert not (alias / dirty.name).exists()
        assert ((ws / ".git/index").read_bytes(), git(ws, "rev-parse", "HEAD", env=env).stdout) == before
        assert dirty.read_bytes() == b"preserved\0\xff"
        assert git(ws, "branch", "--show-current", env=env).stdout.strip() == "main"
        metadata = json.loads((task / "kanban.json").read_text())
        assert metadata["repositories"][0]["name"] == "selected"
        assert metadata["repositories"][0]["featureBranch"] == expected_branch
        assert metadata["repositories"][0]["baseBranch"] == ("main" if initial_branch else "origin/main")
        if iteration == 0:
            metadata["repositories"][0]["pullRequests"] = [pull_request_record(
                "https://github.com/example/selected/pull/7", state="OPEN", ci="pending", task=task,
            )]
            write_kanban(task, metadata)
            alias_identity = preserved_entry_metadata(alias)
        else:
            assert metadata["repositories"][0]["pullRequests"][0]["ci"] == "pending"
            assert preserved_entry_metadata(alias) == alias_identity
    retained = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)
    conflict = run_setup(ws, task, env, *args, "--branch", "competing-source")
    assert conflict.returncode == 0, conflict.stderr
    records = json.loads((task / "kanban.json").read_text())["repositories"]
    assert [row["featureBranch"] for row in records] == [expected_branch, "competing-source"]
    assert records[0]["pullRequests"][0]["number"] == 7
    assert os.readlink(alias) == retained[2]
    retained = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)
    non_git = tmp_path / "not a repository"
    non_git.mkdir()
    for primary in (tmp_path / "missing", non_git):
        result = run_setup(ws, task, env, "--repo", "selected", "--repo-path", str(primary))
        assert result.returncode != 0
        assert f"primary repo is not a git checkout: {primary}" in result.stderr
        assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)) == retained
    (ws / "source.txt").write_text("unsafe tracked edit\n")
    result = run_setup(ws, task, env, *args)
    assert result.returncode != 0 and "tracked-unclassified=1" in result.stderr
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)) == retained
    (ws / "source.txt").write_text("selected primary source\n")
    git(ws, "switch", "-c", "wrong-primary", env=env)
    result = run_setup(ws, task, env, *args)
    assert result.returncode != 0 and "primary" in result.stderr.lower()
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)) == retained


def seed_source(repo):
    write_raw(repo / "source.txt", "committed source\n")


def test_real_source_setup_preserves_untracked_and_forwards_preflight_diagnostics(tmp_path):
    ws, task = workspace(tmp_path / "workspace", catalog=router("pivan"),
                         metadata={"modeType": "Dispatcher-managed", "autonomyLevel": "A3"})
    repo, _ = seeded_remote_checkout(tmp_path / "repositories", "pivan", seed_source)
    env = real_allocator_env(tmp_path, ws)
    dirty = repo / 'unrelated 雪 "quote"\tline\nend.bin'
    dirty.write_bytes(b"synthetic\x00\xff")
    before = ((repo / ".git/index").read_bytes(), git(repo, "rev-parse", "HEAD", env=env).stdout)
    result = run_setup(ws, task, env)
    assert result.returncode == 0, result.stderr
    assert "untracked=1" in result.stderr
    assert "\\n" in result.stderr and "\\t" in result.stderr
    assert dirty.read_bytes() == b"synthetic\x00\xff"
    assert ((repo / ".git/index").read_bytes(), git(repo, "rev-parse", "HEAD", env=env).stdout) == before
    alias = ws / "scratch.noindex/E0005/T0825/source-worktrees/pivan"
    assert alias.is_symlink()
    assert not (alias / dirty.name).exists()
    assert git(repo, "branch", "--show-current", env=env).stdout.strip() == "main"
    assert json.loads((task / "kanban.json").read_text())["repositories"][0]["featureBranch"] == "e0005-" + task.name.lower()

    (repo / "source.txt").write_text("unclassified tracked edit\n")
    result = run_setup(ws, task, env)
    assert result.returncode != 0
    assert "tracked-unclassified=1" in result.stderr
    assert "source.txt" in result.stderr
    assert alias.is_symlink()
