"""Conservative input proof for the supported Pivan push workflow.

The classifier is a byte-identical packaged copy of scripts/ci_path_classifier.py,
not fetched executable code. Unknown versions/topologies fail closed.
"""
from __future__ import annotations

import hashlib
import importlib.util
from pathlib import Path
import sys
from typing import Callable

# Git blob identities bind the mapping to reviewed source, including all commands,
# conditional expressions, dependencies and the classifier's fail-closed policy.
SUPPORTED_INPUTS = {
    "scripts/ci_path_classifier.py": "5b52032009d2ac749aab7507e78a8ecb07d179b7",
    ".github/workflows/ci.yaml": "d28335c43431f861f1b29965229b022f1ab2f795",
}
_CLASSIFIER = Path(__file__).with_name("ci_path_classifier.py")
_content = _CLASSIFIER.read_bytes()
_blob = hashlib.sha1(b"blob " + str(len(_content)).encode() + b"\0" + _content).hexdigest()
if _blob != SUPPORTED_INPUTS["scripts/ci_path_classifier.py"]:
    raise RuntimeError("incremental CI proof unavailable: unsupported packaged classifier")
_spec = importlib.util.spec_from_file_location("pivan_incremental_classifier", _CLASSIFIER)
assert _spec and _spec.loader
_classifier = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = _classifier
_spec.loader.exec_module(_classifier)

DOMAINS = {
    "Lint / Format / TS Build": "node_ci",
    "Frontend Tests (Vitest 1/2)": "node_ci",
    "Frontend Tests (Vitest 2/2)": "node_ci",
    "Dead Code Check (knip)": "node_ci",
    "Rust Format / Backend Guardrails": "rust_ci",
    "Rust Build": "rust_ci",
    "Rust Tests": "rust_ci",
    "Rust Clippy": "rust_ci",
    "Harness tooling (Linux)": "harness_ci",
}


def complete_tree(query: Callable, repository: dict, revision: str) -> dict[str, str]:
    raw = query(["api", f"repos/{repository['owner']}/{repository['name']}/git/trees/{revision}?recursive=1"])
    if not isinstance(raw, dict) or raw.get("truncated") is not False or not isinstance(raw.get("tree"), list):
        raise RuntimeError("incremental CI proof unavailable: incomplete provider input tree")
    result = {}
    for item in raw["tree"]:
        if not isinstance(item, dict) or not item.get("path") or not item.get("sha") or item.get("type") not in {"tree", "blob", "commit"}:
            raise RuntimeError("incremental CI proof unavailable: malformed provider input tree")
        if item["type"] != "tree":
            if item["path"] in result:
                raise RuntimeError("incremental CI proof unavailable: duplicate provider input path")
            result[item["path"]] = item["sha"]
    if not all(result.get(path) == sha for path, sha in SUPPORTED_INPUTS.items()):
        raise RuntimeError("incremental CI proof unavailable: unsupported workflow/classifier inputs")
    return result


def unchanged_inputs(query: Callable, repository: dict, before: str, after: str, name: str) -> bool:
    """Complete trees prove input equality even across verified squash bridges.

    Inclusion, contract and provider order are caller-owned. This function proves
    only source/config/dependency applicability, never revision inclusion or pass.
    Net unchanged inputs can inherit a prior actual pass; missing/failed checks
    are handled separately by the effective-check owner.
    """
    if not before or not after or (name not in DOMAINS and name not in {"Scaffold ownership", "Release-note fragments"}):
        return False
    old = complete_tree(query, repository, before)
    new = complete_tree(query, repository, after)
    paths = sorted(path for path in old.keys() | new.keys() if old.get(path) != new.get(path))
    # Same trees need no classifier invocation (empty classifier input means
    # failed discovery, not a positive unchanged-input witness).
    if not paths:
        return True
    classification = _classifier.classify_paths(paths)
    if name in DOMAINS:
        return not getattr(classification, DOMAINS[name])
    # These conditional jobs also depend on their scripts/configuration. Unknown
    # inputs select every domain and must not authorize a conditional skip.
    if classification.node_ci and classification.rust_ci and classification.harness_ci:
        return False
    if name == "Scaffold ownership":
        return not _classifier.has_scaffold_changes(paths)
    return not classification.release_notes_changed
