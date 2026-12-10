"""Record or correct one task PR's metadata (URL, state, CI); no lifecycle or worker effects."""
import argparse
import os
from pathlib import Path

import kanban_transition as transition


def nonempty(value, flag, parser):
    if value is not None and not value.strip():
        parser.error(f"{flag} must be nonempty when given")
    return value


def main(selected_workspace=None):
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-pr-record", description=__doc__)
    parser.add_argument("path", type=Path, help="canonical task directory or kanban.json")
    parser.add_argument("--pr-url", required=True, help="canonical GitHub PR URL (the identity)")
    parser.add_argument("--pr-state", help="PR state, e.g. OPEN or MERGED; required for a new PR record")
    parser.add_argument("--pr-ci", help="short CI summary, e.g. success or pending; omitted keeps the saved value")
    parser.add_argument("--repo", help="exact existing repository name, when matching is ambiguous")
    parser.add_argument("--feature-branch", help="literal feature branch selecting the repository row")
    args = parser.parse_args()
    if transition.PR_URL_RE.fullmatch(args.pr_url) is None:
        parser.error("--pr-url must be a canonical GitHub PR URL (https://github.com/<owner>/<repo>/pull/<number>)")
    for flag in ("pr_state", "pr_ci", "repo", "feature_branch"):
        nonempty(getattr(args, flag), "--" + flag.replace("_", "-"), parser)
    number = int(transition.PR_URL_RE.fullmatch(args.pr_url).group(1))
    if number < 1:
        parser.error("--pr-url must carry a positive PR number")
    path = args.path.absolute()
    if path.name == "kanban.json":
        path = path.parent
    pr = {"number": number, "url": args.pr_url, "state": args.pr_state.strip() if args.pr_state else None}
    try:
        if selected_workspace and transition.find_harness_workspace(path) != Path(selected_workspace).resolve():
            raise ValueError("task is outside the selected workspace; pass the matching --workspace")
        changed = transition.record_task_pull_request(
            path, pr, ci=args.pr_ci.strip() if args.pr_ci else None,
            repo=args.repo.strip() if args.repo else None,
            branch=args.feature_branch.strip() if args.feature_branch else None,
            require_kanban=True)
    except transition.PullRequestRecordError as error:
        raise SystemExit(f"kanban-pr-record: {error.reason}") from error
    except (ValueError, OSError) as error:
        raise SystemExit(f"kanban-pr-record: {error}") from error
    state = "updated" if changed else "unchanged"
    print(f"{state} {path / 'kanban.json'}: PR {args.pr_url} recorded; execution facts unchanged")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(os.environ.get("PIVAN_WORKSPACE_ROOT")))
