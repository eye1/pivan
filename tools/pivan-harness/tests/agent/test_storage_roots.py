import re
from pathlib import Path

import pytest

import storage_roots
from harness_kit import build_task, build_workspace, write_raw
from task_scratch import WORKSPACE_SCRATCH_DIR

SOURCE = Path(__file__).resolve().parents[4] / "src-tauri/src/storage_usage"
CATALOG = SOURCE / "scan/incremental/roots/catalog.rs"
SCAN = SOURCE / "scan.rs"
DOMAIN = SOURCE.parents[1] / "crates/pivan-domain/src/workspace/mod.rs"
IDENTITY = SOURCE.parents[1] / "crates/pivan-domain/src/task/identity.rs"


def squash(text):
    return re.sub(r"\s+", " ", text)


@pytest.fixture
def layout(tmp_path):
    roots = storage_roots.Roots(tmp_path / "workspace", tmp_path / "repositories", tmp_path / "worktrees")
    epic = build_workspace(roots.workspace, "E0005-demo")
    build_task(epic / "T0001-task")
    directories = [
        "repositories/checkout/.git", "repositories/plain-directory",
        "worktrees/repo/checkout", "worktrees/repo/not-a-checkout",
        "workspace/artifacts/E0005/T0001",
        "workspace/.tools/charts-python/bin",
        "workspace/scratch.noindex/E0005/T0001/disposable/nested/target", "workspace/scratch.noindex/E0005/T0001/evidence",
        "workspace/scratch.noindex/E0005-pivan/session", "workspace/scratch.noindex/loose-directory/deep",
    ]
    for directory in directories:
        (tmp_path / directory).mkdir(parents=True)
    write_raw(tmp_path / "worktrees/repo/checkout/.git", "gitdir: elsewhere\n")
    (tmp_path / "worktrees/stray.log").write_text("x")
    (tmp_path / "workspace/artifacts/loose-file.txt").write_text("x")
    (tmp_path / "workspace/scratch.noindex/loose-file.log").write_text("x")
    return tmp_path, roots


CONTRACT = [
    ("repositories/checkout", "mainRepos", "repositories/checkout"),
    ("repositories/checkout/src-tauri/target", "mainRepos", "repositories/checkout"),
    ("repositories/plain-directory", "mainRepos", None),
    ("worktrees/repo/checkout/node_modules", "worktrees", "worktrees/repo/checkout"),
    ("worktrees/repo/not-a-checkout", "worktrees", None),
    ("worktrees/repo", "worktrees", None),
    ("worktrees/stray.log", "worktrees", None),
    ("workspace/epics/E0005-demo/T0001-task/plan.md", "taskFiles", "workspace/epics/E0005-demo"),
    ("workspace/epics/E0005-demo", "taskFiles", "workspace/epics/E0005-demo"),
    ("workspace/epics/loose.md", "taskFiles", None),
    ("workspace/artifacts/E0005/T0001", "artifacts", "workspace/artifacts/E0005"),
    ("workspace/artifacts/loose-file.txt", "artifacts", None),
    ("workspace/.tools/charts-python/bin", "artifacts", "workspace/.tools/charts-python"),
    ("workspace/scratch.noindex/E0005/T0001", "otherScratch", "workspace/scratch.noindex/E0005/T0001"),
    ("workspace/scratch.noindex/E0005/T0001/disposable/nested/target", "disposableScratch", "workspace/scratch.noindex/E0005/T0001"),
    ("workspace/scratch.noindex/E0005/T0001/evidence", "otherScratch", "workspace/scratch.noindex/E0005/T0001"),
    ("workspace/scratch.noindex/E0005", "otherScratch", None),
    ("workspace/scratch.noindex/E0005-pivan/session", "otherScratch", "workspace/scratch.noindex/E0005-pivan"),
    ("workspace/scratch.noindex/loose-directory/deep", "otherScratch", "workspace/scratch.noindex/loose-directory"),
    ("workspace/scratch.noindex/loose-file.log", "otherScratch", None),
]


def mismatches(base, roots, locate):
    found = []
    for relative, category, measured in CONTRACT:
        location = locate(roots, base / relative)
        actual = (location.native_category,
                  str(location.measured_root.relative_to(base)) if location.measured_root else None)
        if actual != (category, measured):
            found.append((relative, actual))
    return found


def test_measured_root_mapping_matches_native_catalog_cases(layout):
    base, roots = layout
    assert mismatches(base, roots, storage_roots.locate) == []
    assert storage_roots.locate(roots, base / "elsewhere") is None


def test_deliberately_broken_mapping_fails_the_contract(layout, monkeypatch):
    base, roots = layout
    original = storage_roots.measured_root

    def epic_container_is_measured(category, root, relative):
        if category == "otherScratch" and relative:
            return root / relative[0], root
        return original(category, root, relative)

    monkeypatch.setattr(storage_roots, "measured_root", epic_container_is_measured)
    assert mismatches(base, roots, storage_roots.locate)


def test_native_catalog_rules_this_mapping_mirrors_are_unchanged():
    catalog = squash(CATALOG.read_text())
    assert ('(workspace.join(WORKSPACE_SCRATCH_DIR), OtherScratch), (workspace.join("artifacts"), Artifacts), '
            '(workspace.join("epics"), TaskFiles),') in catalog
    domain = squash(DOMAIN.read_text())
    assert f'pub const WORKSPACE_SCRATCH_DIR: &str = "{WORKSPACE_SCRATCH_DIR}";' in domain
    assert "container: category != TaskFiles || level == 0," in catalog
    assert "if frame.indexing_tasks() { self.index_task(&name, &mut result)?; return Ok(result); }" in catalog
    assert "(category == OtherScratch && selector(name, b'E', false).is_some())" in catalog
    category = squash((SOURCE / "scan/incremental/category.rs").read_text())
    assert "Self::MainRepos => 1, Self::Worktrees => 2," in category
    assert 'category.checkout_levels()' in catalog
    assert 'Node::at(child.as_raw_fd(), c".git") .is_ok_and(|git| git.directory || git.regular)' in catalog
    assert "path.strip_prefix(tmp).is_ok_and(is_disposable_scratch_path)" in squash(SCAN.read_text())
    identity = squash(IDENTITY.read_text())
    assert "bytes.len() == 5 && first == prefix && rest.iter().all(u8::is_ascii_digit)" in identity
    assert ("component_is_id(parts.next(), b'E') && component_is_id(parts.next(), b'T') && parts.next() == "
            'Some(Component::Normal("disposable".as_ref())) && parts.next().is_none()') in identity
