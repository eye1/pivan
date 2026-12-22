import subprocess
import sys

from scripts.check_script_test_enrollment import EXCEPTIONS, MANIFEST, PYTEST_TREE, TEST_PATH
from scripts.ci_path_classifier import git_output, hosted_source_domains, is_harness_path
from scripts.doc_test_inputs import registered_input_domains
from scripts.doc_test_readers import reader_domain
from scripts.local_full_ci_applicability import is_neutral_path

ALL_DOMAINS = {"node", "rust", "harness"}
ALL_CHECKS = ALL_DOMAINS | {"macos-selection", "release-notes", "script-enrollment", "test-inputs"}
MACOS_SELECTION_PATHS = {"scripts/nightly_macos_selection.py", "scripts/tests/test_nightly_macos_gate.py"}
TEST_INPUT_CHECK_PATHS = {
    ".github/workflows/ci.yaml",
    "scripts/check_doc_test_inputs.py",
    "scripts/ci_path_classifier.py",
    "scripts/doc-test-inputs.json",
    "scripts/doc_test_inputs.py",
    "scripts/doc_test_readers.py",
    "scripts/rust_source_syntax.py",
}


def changed_paths(updates):
    paths = set()
    for head, old in zip(updates[::2], updates[1::2]):
        base = old if old.strip("0") else git_output("merge-base", "origin/main", head).strip()
        paths.update(filter(None, git_output("diff", "--no-renames", "--name-only", "-z", base, head, "--").split("\0")))
    return paths


def repository_checks(path, registered_inputs):
    checks = set()
    if path.startswith("release-notes/") or path == "scripts/collect_release_note_fragments.py":
        checks.add("release-notes")
    if (path in {MANIFEST, EXCEPTIONS, "package.json", "scripts/check_script_test_enrollment.py"}
            or TEST_PATH.fullmatch(path)
            or (path.startswith(".github/workflows/") and path.endswith((".yaml", ".yml")))
            or (path.startswith(f"{PYTEST_TREE}/") and path.rsplit("/", 1)[-1].startswith("test_")
                and path.endswith(".py"))):
        checks.add("script-enrollment")
    if path in TEST_INPUT_CHECK_PATHS or path in registered_inputs or reader_domain(path):
        checks.add("test-inputs")
    if path in MACOS_SELECTION_PATHS or (path.startswith(("src-tauri/src/", "src-tauri/crates/")) and path.endswith(".rs")):
        checks.add("macos-selection")
    return checks


def selected_checks(paths):
    if not paths:
        return set()
    selected = set()
    try:
        registered_inputs = registered_input_domains(paths)
    except ValueError:
        selected.add("test-inputs")
        registered_inputs = {}
    for path in paths:
        checks = repository_checks(path, registered_inputs)
        selected.update(checks)
        if is_neutral_path(path):
            continue
        domains = hosted_source_domains(path)
        if not domains:
            if not checks:
                return ALL_CHECKS
            selected.update(ALL_DOMAINS)
        else:
            if not is_harness_path(path):
                domains.discard("harness")
            selected.update(domains)
    return selected


def main():
    try:
        checks = selected_checks(changed_paths(sys.argv[1:]))
    except (OSError, ValueError, subprocess.SubprocessError):
        print("Could not determine pushed paths; running all scoped pre-push checks.", file=sys.stderr)
        checks = ALL_CHECKS
    print(" ".join(sorted(checks)))


if __name__ == "__main__":
    main()
