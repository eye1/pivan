import subprocess
import sys

from scripts.ci_path_classifier import git_output, hosted_source_domains, is_harness_path
from scripts.local_full_ci_applicability import is_neutral_path

ALL_DOMAINS = {"node", "rust", "harness"}


def changed_paths(updates):
    paths = set()
    for head, old in zip(updates[::2], updates[1::2]):
        base = old if old.strip("0") else git_output("merge-base", "origin/main", head).strip()
        paths.update(filter(None, git_output("diff", "--no-renames", "--name-only", "-z", base, head, "--").split("\0")))
    return paths


def ratchet_domains(paths):
    selected = set()
    for path in paths:
        if is_neutral_path(path):
            continue
        domains = hosted_source_domains(path)
        if not domains:
            return ALL_DOMAINS
        if not is_harness_path(path):
            domains.discard("harness")
        selected.update(domains)
    return selected


def main():
    try:
        domains = ratchet_domains(changed_paths(sys.argv[1:]))
    except (OSError, ValueError, subprocess.SubprocessError):
        print("Could not determine pushed paths; running all language ratchets.", file=sys.stderr)
        domains = ALL_DOMAINS
    print(" ".join(sorted(domains)))


if __name__ == "__main__":
    main()
