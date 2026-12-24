#!/usr/bin/env python3
"""Fail-closed CI path classification for routine GitHub Actions pushes."""

from __future__ import annotations

import argparse
from dataclasses import dataclass, replace
from http.client import HTTPException
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path, PurePosixPath
from typing import Callable, Iterable, Mapping
from urllib.request import Request, urlopen

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.doc_test_inputs import is_doc_class, registered_input_domains


@dataclass(frozen=True)
class CiClassification:
    files: list[str]
    full_ci: bool
    docs_only: bool
    release_notes_changed: bool
    node_ci: bool
    rust_ci: bool
    harness_ci: bool
    reason: str
    release_metadata_only: bool = False
    feature_reuse: str = "none"
    routing_unavailable: bool = False

    def as_github_outputs(self) -> dict[str, str]:
        def truth(value: bool) -> str:
            return "true" if value else "false"

        return {
            "full_ci": truth(self.full_ci),
            "docs_only": truth(self.docs_only),
            "release_notes_changed": truth(self.release_notes_changed),
            "node_ci": truth(self.node_ci),
            "rust_ci": truth(self.rust_ci),
            "harness_ci": truth(self.harness_ci),
            "scaffold_changed": truth(has_scaffold_changes(self.files)),
            "release_metadata_only": truth(self.release_metadata_only),
            "feature_reuse": self.feature_reuse,
        }


def normalize_paths(paths: Iterable[str]) -> list[str]:
    normalized: set[str] = set()
    for raw in paths:
        path = raw.strip().replace("\\", "/")
        while path.startswith("./"):
            path = path[2:]
        if path and not path.startswith("/"):
            normalized.add(path)
    return sorted(normalized)


LOCKING_SHARED_PATHS = frozenset((
    "scripts/locking_contract.py",
    "scripts/locking-contract-exceptions.json",
))


RUST_EXACT_PATHS = LOCKING_SHARED_PATHS | frozenset((
    "scripts/check-rust-backend-guardrails.py",
    "scripts/rust_atomic_writes.py",
    "scripts/rust_layers.py",
    "scripts/rust_locking.py",
    "scripts/rust_source_syntax.py",
    "scripts/tests/test_rust_backend_guardrails.py",
    "scripts/tests/test_rust_layers.py",
    "docs/adr/0005-unsafe-ffi-invariants.md",
    "rust-toolchain.toml",
    "scripts/check_rust_lint.py",
    "scripts/rust-lint.json",
    "scripts/tests/test_check_rust_lint.py",
))


HARNESS_EXACT_PATHS = LOCKING_SHARED_PATHS | frozenset((
    "scripts/check_doc_budgets.py",
    "scripts/check_markdown_links.py",
    "scripts/check_harness_layers.py",
    "scripts/python_ast_paths.py",
    "scripts/python_locking.py",
    "scripts/python_test_separation.py",
    "scripts/tests/test_check_doc_budgets.py",
    "scripts/tests/test_check_markdown_links.py",
    "scripts/tests/test_check_harness_layers.py",
    "scripts/tests/test_python_test_separation.py",
    "scripts/python-dead-code.json",
    "scripts/check_production_file_sizes.py",
    "scripts/production-file-sizes.json",
    "scripts/tests/test_check_production_file_sizes.py",
    "ruff.toml",
    "scripts/check_python_lint.py",
    "scripts/python-lint-requirements.txt",
    "scripts/python-lint.json",
    "scripts/tests/test_check_python_lint.py",
))


def is_docs_or_release_asset(path: str) -> bool:
    return path not in RUST_EXACT_PATHS and is_doc_class(path)


def has_scaffold_changes(paths: Iterable[str]) -> bool:
    return any(path.startswith("src-tauri/workspace-scaffold/") for path in paths)


def is_frontend_path(path: str) -> bool:
    return path.startswith("src/") or path in {
        "frontend-tooling/frontend-decisions.json",
        "frontend-tooling/frontend-test-types.json",
        "index.html",
        "vite.config.ts",
        "vitest.config.ts",
        "eslint.config.js",
        "tsconfig.json",
        "tsconfig.app.json",
        "tsconfig.node.json",
    }


def is_rust_path(path: str) -> bool:
    return path.startswith("src-tauri/") or path in RUST_EXACT_PATHS


def is_harness_path(path: str) -> bool:
    return path.startswith("tools/pivan-harness/") or path in HARNESS_EXACT_PATHS


def is_rust_source_path(path: str) -> bool:
    return path.startswith(("src-tauri/src/", "src-tauri/crates/"))


def hosted_source_domains(path: str) -> set[str]:
    return {domain for domain, applies in (
        ("node", is_frontend_path(path)),
        ("rust", is_rust_path(path)),
        ("harness", is_harness_path(path) or is_rust_source_path(path)),
    ) if applies}


def classify_paths(paths: Iterable[str]) -> CiClassification:
    files = normalize_paths(paths)
    release_notes_changed = any(path.startswith("release-notes/") for path in files)

    if not files:
        return CiClassification(
            files=files,
            full_ci=True,
            docs_only=False,
            release_notes_changed=False,
            node_ci=True,
            rust_ci=True,
            harness_ci=True,
            reason="No changed files detected; fail closed to all heavyweight CI jobs.",
        )

    try:
        test_domains = registered_input_domains(files)
    except ValueError as exc:
        return replace(fail_closed(files, f"Test input routing unavailable ({exc}); validate all domains."),
                       routing_unavailable=True)

    source_domains = {path: hosted_source_domains(path) for path in files if not is_docs_or_release_asset(path)}
    if not test_domains and not source_domains:
        if release_notes_changed:
            reason = "All changed paths are docs/release-note allowlisted; run release-note validation and skip heavyweight CI jobs."
        else:
            reason = "All changed paths are docs/pr-asset allowlisted; skip heavyweight CI jobs."
        return CiClassification(
            files=files,
            full_ci=False,
            docs_only=True,
            release_notes_changed=release_notes_changed,
            node_ci=False,
            rust_ci=False,
            harness_ci=False,
            reason=reason,
        )

    ambiguous = [path for path, domains in source_domains.items() if not domains]

    if ambiguous:
        return CiClassification(
            files=files,
            full_ci=True,
            docs_only=False,
            release_notes_changed=release_notes_changed,
            node_ci=True,
            rust_ci=True,
            harness_ci=True,
            reason=(
                "At least one changed path is workflow, dependency/config, script, asset, or otherwise outside the "
                f"narrow frontend/Rust/harness allowlists; fail closed to all heavyweight CI jobs: {', '.join(ambiguous)}"
            ),
        )

    selected_domains = set().union(*source_domains.values(), *test_domains.values())
    node_ci = "node" in selected_domains
    rust_ci = "rust" in selected_domains
    harness_ci = "harness" in selected_domains
    selected = [label for active, label in ((node_ci, "Node/frontend"), (rust_ci, "Rust"),
                                           (harness_ci, "harness tooling")) if active]

    return CiClassification(
        files=files,
        full_ci=True,
        docs_only=False,
        release_notes_changed=release_notes_changed,
        node_ci=node_ci,
        rust_ci=rust_ci,
        harness_ci=harness_ci,
        reason=(
            "Changed paths match narrow allowlists; run only the relevant heavyweight jobs: "
            + ", ".join(selected)
            + ". Ambiguous or mixed config/workflow changes still fail closed to all jobs."
        ),
    )


def fail_closed(files: Iterable[str], reason: str) -> CiClassification:
    normalized = normalize_paths(files)
    return CiClassification(
        files=normalized,
        full_ci=True,
        docs_only=False,
        release_notes_changed=any(path.startswith("release-notes/") for path in normalized),
        node_ci=True,
        rust_ci=True,
        harness_ci=True,
        reason=reason,
    )

VERSION_FILES = frozenset(("package.json", "package-lock.json", "src-tauri/tauri.conf.json",
                           "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"))
MAX_METADATA_BYTES = 4 * 1024 * 1024
Tree = dict[str, tuple[str, str]]


def release_note_path(path: str) -> bool:
    return path == "RELEASE_NOTES.md" or (path.startswith("release-notes/") and path.endswith(".md"))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def reject_json_constant(value):
    raise ValueError("non-finite JSON")


def masked_version(path: str, text: str):
    if path.endswith(".json"):
        data = json.loads(text, object_pairs_hook=unique_object,
                          parse_constant=reject_json_constant)
        versions = [data["version"]]
        data["version"] = None
        if path == "package-lock.json":
            versions.append(data["packages"][""]["version"])
            data["packages"][""]["version"] = None
        return versions, json.dumps(data, sort_keys=True, ensure_ascii=True, allow_nan=False)
    import tomllib
    data = tomllib.loads(text)
    if path.endswith("Cargo.toml"):
        package = data["package"]
        if package["name"] != "pivan":
            raise ValueError("unexpected app package")
        version = package["version"]
        sections = list(re.finditer(r"(?m)^\[package\][ \t]*(?:#.*)?\r?$", text))
    else:
        packages = data["package"]
        if not isinstance(packages, list) or any(not isinstance(package, dict) for package in packages):
            raise ValueError("invalid Cargo package array")
        owned = [package for package in packages if package.get("name") == "pivan"]
        identities = [(package.get("name"), package.get("version"), package.get("source")) for package in packages]
        if len(owned) != 1 or len(set(identities)) != len(identities):
            raise ValueError("ambiguous Cargo package identity")
        version = owned[0]["version"]
        sections = [match for match in re.finditer(r"(?m)^\[\[package\]\][ \t]*(?:#.*)?\r?$", text)
                    if re.search(r'(?m)^name[ \t]*=[ \t]*"pivan"[ \t]*(?:#.*)?\r?$',
                                 text[match.end():next_section(text, match.end())])]
    if len(sections) != 1:
        raise ValueError("unsupported owned TOML section")
    start = sections[0].end()
    end = next_section(text, start)
    section = text[start:end]
    matches = list(re.finditer(r'(?m)^(version[ \t]*=[ \t]*)"([^"\n]+)"([ \t]*(?:#.*)?\r?)$', section))
    if len(matches) != 1 or matches[0][2] != version:
        raise ValueError("unsupported owned TOML version")
    match = matches[0]
    masked = text[:start + match.start(2)] + "<app-version>" + text[start + match.end(2):]
    return [version], masked


def next_section(text: str, start: int) -> int:
    match = re.search(r"(?m)^\[", text[start:])
    return start + match.start() if match else len(text)


def version_snapshot(tree: Tree, read_blob: Callable[[str], str]):
    versions, masked = [], {}
    for path in sorted(VERSION_FILES):
        if path not in tree or tree[path][0] != "100644":
            raise ValueError("missing or non-regular version mirror")
        values, masked[path] = masked_version(path, read_blob(tree[path][1]))
        versions.extend(values)
    if (not versions or any(not isinstance(value, str) or not re.fullmatch(
            r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", value) for value in versions)
            or len(set(versions)) != 1):
        raise ValueError("invalid or inconsistent all-five version mirrors")
    return tuple(map(int, versions[0].split("."))), masked


def classify_trees(old: Tree, new: Tree, read_blob: Callable[[str], str]) -> CiClassification:
    paths = sorted(path for path in old.keys() | new.keys() if old.get(path) != new.get(path))
    normal = classify_paths(paths)
    if (normal.routing_unavailable or not VERSION_FILES <= set(paths)
            or any(path not in VERSION_FILES and not release_note_path(path) for path in paths)):
        return normal
    for path in paths:
        before, after = old.get(path), new.get(path)
        if (path in VERSION_FILES and (not before or not after)
                or any(entry and entry[0] != "100644" for entry in (before, after))):
            return replace(normal, reason="Release metadata proof rejected: added/deleted/renamed or non-regular metadata; normal CI.")
    try:
        old_version, old_masked = version_snapshot(old, read_blob)
        new_version, new_masked = version_snapshot(new, read_blob)
    except (KeyError, TypeError, ImportError, ValueError) as exc:
        raise ValueError("release metadata mirror check failed: " + type(exc).__name__) from exc
    if old_masked != new_masked or new_version <= old_version:
        return replace(normal, reason="Release metadata proof rejected: substantive content or non-increasing version; normal CI.")
    return CiClassification(paths, False, False, normal.release_notes_changed, False, False, False,
                            "Content-proven release metadata only; all five version mirrors agree; skip heavyweight CI.", True)


def git_output(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, text=True, encoding="utf-8",
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60).stdout


def git_tree(revision: str) -> Tree:
    raw = git_output("ls-tree", "-rz", "--full-tree", revision)
    result = {}
    for record in raw.split("\0"):
        if not record:
            continue
        meta, path = record.split("\t", 1)
        mode, kind, sha = meta.split()
        if path in result or kind not in {"blob", "commit"}:
            raise ValueError("malformed Git tree")
        result[path] = (mode, sha)
    return result


def git_blob(sha: str) -> str:
    if not 0 < int(git_output("cat-file", "-s", sha)) <= MAX_METADATA_BYTES:
        raise ValueError("metadata blob exceeds supported bound")
    return subprocess.run(["git", "cat-file", "blob", sha], check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=60).stdout.decode("utf-8")


SHA = re.compile(r"[0-9a-f]{40}")
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
MAIN_REF = "refs/heads/main"
REQUIRED_CI_JOB = "Required CI"
GREEN_RUNS_PER_PAGE = 10
GREEN_RUN_PAGES = 2
LOOKUP_SECONDS = 60
REQUEST_SECONDS = 10
MAX_PROVIDER_BYTES = 4 * 1024 * 1024
SUMMARY_FILE_LIMIT = 100
ProviderQuery = Callable[[str], object]


class BaseUnavailable(Exception):
    pass


def github_query(repository: str, token: str, deadline: float) -> ProviderQuery:
    def query(path: str, graphql: dict | None = None) -> object:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise BaseUnavailable("provider lookup deadline exceeded")
        url = "https://api.github.com/graphql" if graphql is not None else f"https://api.github.com/repos/{repository}/{path}"
        request = Request(url, data=json.dumps(graphql).encode() if graphql is not None else None,
                          headers={"Authorization": "Bearer " + token,
                                   "Accept": "application/vnd.github+json",
                                   "Content-Type": "application/json",
                                   "X-GitHub-Api-Version": "2022-11-28"})
        try:
            with urlopen(request, timeout=min(REQUEST_SECONDS, remaining)) as response:
                raw = response.read(MAX_PROVIDER_BYTES + 1)
            if len(raw) > MAX_PROVIDER_BYTES:
                raise BaseUnavailable("provider response exceeds supported bound")
            return json.loads(raw)
        except (OSError, ValueError, HTTPException) as exc:
            raise BaseUnavailable("provider request failed: " + type(exc).__name__) from exc
    return query


def workflow_path(workflow_ref: str) -> str:
    match = re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/(\.github/workflows/[A-Za-z0-9_.-]+\.ya?ml)@\S+",
                         workflow_ref)
    if not match:
        raise BaseUnavailable("workflow identity unavailable")
    return match[1]


def green_candidate(run: object, workflow: str) -> bool:
    return (isinstance(run, dict) and type(run.get("id")) is int and run["id"] > 0
            and isinstance(run.get("head_sha"), str) and bool(SHA.fullmatch(run["head_sha"]))
            and type(run.get("run_attempt")) is int and run["run_attempt"] > 0
            and run.get("head_branch") == "main" and run.get("event") == "push"
            and run.get("path") == workflow and run.get("status") == "completed"
            and run.get("conclusion") == "success")


def required_ci_passed(run: dict, query: ProviderQuery) -> bool:
    raw = query(f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100")
    jobs = raw.get("jobs") if isinstance(raw, dict) else None
    count = raw.get("total_count") if isinstance(raw, dict) else None
    if (not isinstance(jobs, list) or type(count) is not int or len(jobs) != count
            or not all(isinstance(job, dict) for job in jobs)):
        raise BaseUnavailable("malformed job response")
    verdicts = [job for job in jobs if job.get("name") == REQUIRED_CI_JOB]
    return (len(verdicts) == 1 and verdicts[0].get("status") == "completed"
            and verdicts[0].get("conclusion") == "success" and verdicts[0].get("run_id") == run["id"]
            and verdicts[0].get("run_attempt") == run["run_attempt"]
            and verdicts[0].get("head_sha") == run["head_sha"])


def last_green_base(after: str, query: ProviderQuery, workflow: str,
                    is_ancestor: Callable[[str, str], bool]) -> tuple[str, int]:
    name = PurePosixPath(workflow).name
    for page in range(1, GREEN_RUN_PAGES + 1):
        raw = query(f"actions/workflows/{name}/runs?branch=main&event=push&status=success"
                    f"&per_page={GREEN_RUNS_PER_PAGE}&page={page}")
        runs = raw.get("workflow_runs") if isinstance(raw, dict) else None
        if (not isinstance(runs, list) or len(runs) > GREEN_RUNS_PER_PAGE
                or not all(green_candidate(run, workflow) for run in runs)):
            raise BaseUnavailable("malformed workflow-run response")
        for run in runs:
            if run["head_sha"] == after or not required_ci_passed(run, query):
                continue
            if not is_ancestor(run["head_sha"], after):
                raise BaseUnavailable(f"last green {run['head_sha'][:12]} (run {run['id']}) is not an ancestor of head")
            return run["head_sha"], run["id"]
        if len(runs) < GREEN_RUNS_PER_PAGE:
            break
    raise BaseUnavailable(f"no earlier Required CI-green main run among the newest "
                          f"{GREEN_RUNS_PER_PAGE * GREEN_RUN_PAGES} successful runs")


def git_is_ancestor(ancestor: str, descendant: str) -> bool:
    try:
        result = subprocess.run(["git", "merge-base", "--is-ancestor", ancestor, descendant],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
    except (OSError, subprocess.SubprocessError) as exc:
        raise BaseUnavailable("ancestry check failed") from exc
    if result.returncode not in (0, 1):
        raise BaseUnavailable("ancestry check failed")
    return result.returncode == 0


def main_base(after: str, environ: Mapping[str, str]) -> tuple[str, str]:
    repository, token = environ.get("GITHUB_REPOSITORY", ""), environ.get("GH_TOKEN", "")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository) or not token:
        raise BaseUnavailable("GitHub repository or token unavailable")
    workflow = workflow_path(environ.get("GITHUB_WORKFLOW_REF", ""))
    query = github_query(repository, token, time.monotonic() + LOOKUP_SECONDS)
    base, run_id = last_green_base(after, query, workflow, git_is_ancestor)
    return base, f"last-green run {run_id}"


def reuse_feature_ci(normal: CiClassification, after: str, base: str, environ: Mapping[str, str]) -> CiClassification:
    from scripts.ci_feature_reuse import REPOSITORY, ReuseUnavailable, full_run_path, proved_reuse

    if normal.routing_unavailable:
        miss = "test input routing unavailable"
    elif not normal.full_ci:
        miss = "normal routing selects no heavyweight work"
    elif changed := full_run_path(normal.files):
        miss = f"validation inputs changed: {changed}"
    else:
        try:
            query = github_query(REPOSITORY, environ["GH_TOKEN"], time.monotonic() + LOOKUP_SECONDS)
            outputs = {key: value == "true" for key, value in normal.as_github_outputs().items()}
            receipt = proved_reuse(after, base, outputs, environ, query, git_output)
        except (BaseUnavailable, ReuseUnavailable) as exc:
            miss = str(exc)
        else:
            _, pr, head, run, attempt, tree = receipt.split(":")
            reason = f"Reused feature CI: PR #{pr}, head {head}, run {run} attempt {attempt}, tree {tree}."
            return replace(normal, full_ci=False, node_ci=False, rust_ci=False, harness_ci=False,
                           feature_reuse=receipt, reason=reason)
    return replace(normal, reason=f"Feature CI not reused ({miss}). {normal.reason}")


def classify_push(after: str, ref: str, environ: Mapping[str, str]) -> tuple[CiClassification, str, str]:
    if not SHA.fullmatch(after):
        raise ValueError("unusable head SHA")
    if ref != MAIN_REF:
        try:
            git_output("fetch", "--no-tags", "origin", "main")
            base = git_output("merge-base", "origin/main", after).strip()
        except (OSError, subprocess.SubprocessError) as exc:
            raise BaseUnavailable("Cannot resolve branch merge-base with origin/main; check the fetch and full history.") from exc
        source = "merge-base with origin/main"
    else:
        try:
            base, source = main_base(after, environ)
        except BaseUnavailable as exc:
            reason = str(exc)
            everything = fail_closed(git_tree(after),
                                     f"Feature CI not reused: main last-green base unavailable ({reason}); validate all domains.")
            return everything, EMPTY_TREE, "fallback: " + reason
    if not SHA.fullmatch(base or "") or set(base) == {"0"}:
        raise ValueError("unusable base SHA")
    normal = classify_trees(git_tree(base), git_tree(after), git_blob)
    if ref == MAIN_REF:
        normal = reuse_feature_ci(normal, after, base, environ)
    return normal, base, source


def checkout_tree_for_receipt(after: str) -> str:
    try:
        head, tree = git_output("show", "-s", "--format=%H %T", "HEAD").split()
        return tree if head == after and SHA.fullmatch(tree) else ""
    except (OSError, ValueError, subprocess.SubprocessError):
        return ""


def write_github_outputs(classification: CiClassification, output_path: Path, summary_path: Path,
                         comparison: tuple[str, str] | None = None, *, branch_merge_base: str = "",
                         checkout_tree: str = "") -> None:
    with output_path.open("a", encoding="utf-8") as output:
        for key, value in classification.as_github_outputs().items():
            output.write(f"{key}={value}\n")
        if branch_merge_base:
            output.write(f"branch_merge_base={branch_merge_base}\n")
        if checkout_tree:
            output.write(f"checkout_tree={checkout_tree}\n")

    with summary_path.open("a", encoding="utf-8") as summary:
        summary.write("### CI path classification\n\n")
        summary.write(f"- Full CI: `{'yes' if classification.full_ci else 'no'}`\n")
        summary.write(f"- Docs/release-note only: `{'yes' if classification.docs_only else 'no'}`\n")
        summary.write(f"- Release notes changed: `{'yes' if classification.release_notes_changed else 'no'}`\n")
        summary.write(f"- Node/frontend jobs: `{'yes' if classification.node_ci else 'no'}`\n")
        summary.write(f"- Rust jobs: `{'yes' if classification.rust_ci else 'no'}`\n")
        summary.write(f"- Harness tooling job: `{'yes' if classification.harness_ci else 'no'}`\n")
        summary.write(f"- Release metadata only (all-five mirrors checked): `{classification.release_metadata_only}`\n")
        if comparison:
            summary.write(f"- Comparison: `{comparison[0]}`\n")
            summary.write(f"- Base source: {comparison[1]}\n")
        summary.write(f"- Reason: {classification.reason}\n")
        if classification.files:
            summary.write("\nChanged files:\n")
            for path in classification.files[:SUMMARY_FILE_LIMIT]:
                summary.write(f"- `{path}`\n")
            if len(classification.files) > SUMMARY_FILE_LIMIT:
                summary.write(f"- … {len(classification.files) - SUMMARY_FILE_LIMIT} more\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="*", help="Changed files to classify")
    parser.add_argument("--push", action="store_true", help="Classify exact AFTER/REF Git inputs, including content proof")
    parser.add_argument("--github-output", type=Path, help="Append GitHub Actions outputs to this file")
    parser.add_argument("--summary", type=Path, help="Append a GitHub Actions step summary to this file")
    args = parser.parse_args()

    status = 0
    comparison = None
    branch_merge_base = ""
    checkout_tree = ""
    classification = classify_paths(args.files)
    if args.push:
        try:
            after, ref = os.environ.get("AFTER", ""), os.environ.get("REF", "")
            classification, base, source = classify_push(after, ref, os.environ)
            if ref != MAIN_REF:
                branch_merge_base = base
                checkout_tree = checkout_tree_for_receipt(after)
            comparison = (f"{base}..{after}", source)
            print(f"CI comparison: {comparison[0]}")
            print(f"CI base source: {source}")
            print(f"CI classification: {classification.reason}")
        except (OSError, ValueError, subprocess.SubprocessError, BaseUnavailable) as exc:
            detail = str(exc) if isinstance(exc, BaseUnavailable) else type(exc).__name__
            classification = fail_closed([], "Git/content proof unavailable: " + detail + "; fail closed to all domains.")
            print(classification.reason)
            status = 1
    if args.github_output and args.summary:
        write_github_outputs(classification, args.github_output, args.summary, comparison,
                             branch_merge_base=branch_merge_base, checkout_tree=checkout_tree)
    else:
        for key, value in classification.as_github_outputs().items():
            print(f"{key}={value}")
        print(f"reason={classification.reason}")
    return status


if __name__ == "__main__":
    raise SystemExit(main())
